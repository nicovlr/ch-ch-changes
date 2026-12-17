// render: verified script -> episode.mp3 + transcript.html + episode.json.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { parseScript, stripAudioTags, spokenText } from './script.js';
import { toTurns, chunkTurns, countChars } from './chunk.js';
import { concatMp3, scanMp3, cbrDuration } from './mp3.js';
import { textToDialogue, studioPodcast, DEFAULT_VOICES, DEFAULT_MODEL, DEFAULT_FORMAT, DEFAULT_USD_PER_1K } from './elevenlabs.js';
import { buildIndex } from './verify.js';
import { transcriptHtml } from './transcript.js';
import { sha256, formatUsd } from './util.js';

export const CHARS_PER_SECOND = 15; // about 150 spoken words a minute
export const DEFAULT_HOSTS = { HOST_A: 'Hype', HOST_B: 'Receipts' };

export function resolveVoices(opts = {}, env = process.env, config = {}) {
  return {
    HOST_A: opts.voiceA || env.CCCC_VOICE_A || config.hosts?.HOST_A?.voice || DEFAULT_VOICES.HOST_A,
    HOST_B: opts.voiceB || env.CCCC_VOICE_B || config.hosts?.HOST_B?.voice || DEFAULT_VOICES.HOST_B,
  };
}

export function resolveHostNames(config = {}) {
  return {
    HOST_A: config.hosts?.HOST_A?.name || DEFAULT_HOSTS.HOST_A,
    HOST_B: config.hosts?.HOST_B?.name || DEFAULT_HOSTS.HOST_B,
  };
}

export function plan({ lines, voices, engine = 'dialogue', usdPer1k = DEFAULT_USD_PER_1K }) {
  if (engine === 'studio') {
    // Studio writes and bills its own script; duration_scale "default" is "roughly between 3-7 minutes".
    const low = ((3 * 60 * CHARS_PER_SECOND) / 1000) * usdPer1k;
    const high = ((7 * 60 * CHARS_PER_SECOND) / 1000) * usdPer1k;
    return { engine, chunks: [], characters: null, estimatedUsd: high, estimatedUsdLow: low, seconds: null };
  }
  const turns = toTurns(lines, voices);
  const chunks = chunkTurns(turns);
  const characters = countChars(turns);
  return { engine, chunks, characters, estimatedUsd: (characters / 1000) * usdPer1k, seconds: characters / CHARS_PER_SECOND };
}

export function describePlan(p, { model, usdPer1k }) {
  if (p.engine === 'studio') {
    return `Engine studio: ElevenLabs writes its own script from your verified lines. Cost depends on the audio it makes: about ${formatUsd(p.estimatedUsdLow)} to ${formatUsd(p.estimatedUsd)} for 3 to 7 minutes (assumed ${formatUsd(usdPer1k)} per 1,000 characters). Faithfulness is not guaranteed with this engine.`;
  }
  const min = Math.floor(p.seconds / 60);
  const sec = Math.round(p.seconds % 60);
  return `Engine dialogue (${model}): ${p.chunks.length} request${p.chunks.length === 1 ? '' : 's'}, ${p.characters.toLocaleString('en-US')} characters, about ${min ? `${min} min ` : ''}${sec} s, estimated ${formatUsd(p.estimatedUsd)} (assumed ${formatUsd(usdPer1k)} per 1,000 characters).`;
}

export async function render(scriptPath, opts = {}) {
  const env = opts.env || process.env;
  const config = opts.config || {};
  const log = opts.log || console.log;
  const engine = opts.engine || 'dialogue';
  if (!['dialogue', 'studio'].includes(engine)) throw new Error(`unknown engine "${engine}" (dialogue or studio)`);
  const model = opts.model || (engine === 'studio' ? 'eleven_multilingual_v2' : DEFAULT_MODEL);
  const outputFormat = opts.outputFormat || DEFAULT_FORMAT;
  if (!/^mp3_/.test(outputFormat)) throw new Error('podcast episodes need an mp3_* output format');
  const usdPer1k = opts.usdPer1k ?? (Number(env.CCCC_USD_PER_1K) || DEFAULT_USD_PER_1K);
  const maxUsd = Number(opts.maxUsd ?? env.CCCC_MAX_USD ?? 1);

  const scriptText = readFileSync(scriptPath, 'utf8');
  const parsed = parseScript(scriptText);
  if (!parsed.marker && !opts.unverified) throw new Error(`${scriptPath} has not been through verify. Run: verify <script.md>`);
  const factsPath = opts.factsPath || join(dirname(scriptPath), 'facts.json');
  const factsText = readFileSync(factsPath, 'utf8');
  if (parsed.marker?.facts && sha256(factsText).slice(0, 16) !== parsed.marker.facts) {
    throw new Error('facts.json changed after verify. Run verify again.');
  }
  const facts = JSON.parse(factsText);
  if (!parsed.lines.length) throw new Error('no spoken lines in the script');
  const voices = resolveVoices(opts, env, config);
  const p = plan({ lines: parsed.lines, voices, engine, usdPer1k });
  log(describePlan(p, { model, usdPer1k }));
  if (opts.dryRun) return { dryRun: true, plan: p };
  if (p.estimatedUsd > maxUsd) throw new Error(`estimated ${formatUsd(p.estimatedUsd)} is over the ${formatUsd(maxUsd)} limit. Pass --max-usd ${Math.ceil(p.estimatedUsd)} to allow it.`);
  const apiKey = opts.apiKey || env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error('ELEVENLABS_API_KEY is not set');

  const common = { apiKey, fetchImpl: opts.fetchImpl, sleep: opts.sleep };
  let mp3;
  if (engine === 'dialogue') {
    const audios = [];
    const ids = [];
    for (const [i, chunk] of p.chunks.entries()) {
      log(`Request ${i + 1}/${p.chunks.length} (${countChars(chunk)} characters)...`);
      const r = await textToDialogue({ ...common, inputs: chunk, modelId: model, outputFormat, seed: opts.seed ?? 4242, languageCode: opts.language, previousRequestIds: opts.stitch ? ids : undefined });
      audios.push(r.audio);
      if (r.requestId) ids.push(r.requestId);
    }
    mp3 = concatMp3(audios);
  } else {
    const names = resolveHostNames(config);
    const notes = parsed.lines.map((l) => `${names[l.speaker] || l.speaker}: ${stripAudioTags(spokenText(l.text))}`).join('\n');
    const r = await studioPodcast({ ...common, sourceText: `${parsed.title || facts.title}\n\n${notes}`, hostVoiceId: voices.HOST_A, guestVoiceId: voices.HOST_B,
      modelId: model, durationScale: opts.durationScale || 'default', language: opts.language, log, pollMs: opts.pollMs });
    mp3 = r.audio;
  }

  const outDir = opts.outDir || dirname(scriptPath);
  mkdirSync(outDir, { recursive: true });
  const scan = scanMp3(mp3);
  const kbps = Number(outputFormat.split('_')[2]) || 128;
  const duration = scan.frames ? scan.durationSec : cbrDuration(mp3.length, kbps * 1000);
  const title = parsed.title || facts.title;
  const hostNames = resolveHostNames(config);
  writeFileSync(join(outDir, 'episode.mp3'), mp3);
  writeFileSync(join(outDir, 'transcript.html'), transcriptHtml({
    title, facts, index: buildIndex(facts), lines: parsed.lines, hostNames, engine, dropped: Number(parsed.marker?.dropped || 0),
  }));
  const summary = parsed.lines.slice(0, 3).map((l) => stripAudioTags(spokenText(l.text))).join(' ').slice(0, 400);
  const episode = {
    schema: 1,
    slug: facts.slug || basename(outDir),
    title,
    kind: facts.kind,
    repos: (facts.repos || []).map((r) => ({ name: r.name, url: r.url })),
    published_at: (opts.now || new Date()).toISOString(),
    facts_date: facts.date || null,
    engine,
    model,
    voices,
    characters: p.characters,
    estimated_usd: Number(p.estimatedUsd.toFixed(3)),
    bytes: mp3.length,
    duration_seconds: Math.round(duration),
    lines: parsed.lines.length,
    dropped_lines: Number(parsed.marker?.dropped || 0),
    summary,
  };
  writeFileSync(join(outDir, 'episode.json'), `${JSON.stringify(episode, null, 2)}\n`);
  log(`Wrote ${join(outDir, 'episode.mp3')} (${(mp3.length / 1e6).toFixed(1)} MB, ${Math.round(duration)} s) and transcript.html.`);
  return { episode, plan: p, outDir };
}
