// ElevenLabs calls. Field names checked against the public OpenAPI spec
// (https://api.elevenlabs.io/openapi.json) on 2026-12-17.

export const API = 'https://api.elevenlabs.io';

// Default voices: the two used in ElevenLabs' own Text to Dialogue quickstart
// (https://elevenlabs.io/docs/eleven-api/guides/cookbooks/text-to-dialogue).
// ElevenLabs says its Default voices expire on 2026-12-31 and are being replaced by
// "Infinity" voices (https://elevenlabs.io/docs/overview/capabilities/voices).
// Voice Library voices are not available through the API on the free tier.
// Override with --voice-a/--voice-b, CCCC_VOICE_A/CCCC_VOICE_B or ch-ch-changes.json.
export const DEFAULT_VOICES = { HOST_A: '9BWtsMINqrJLrRacOk9x', HOST_B: 'IKne3meq5aSn9XLyUdCD' };
export const DEFAULT_MODEL = 'eleven_v3';
export const DEFAULT_FORMAT = 'mp3_44100_128';

// Assumed price: about $0.08 per 1,000 characters for v3 speech on the API pricing page;
// Text to Dialogue is assumed to bill the same. Override with CCCC_USD_PER_1K.
export const DEFAULT_USD_PER_1K = 0.08;

async function fail(res, what) {
  let body = '';
  try { body = (await res.text()).slice(0, 400); } catch { /* ignore */ }
  const err = new Error(`${what} failed: HTTP ${res.status} ${body}`);
  err.status = res.status;
  return err;
}

const toBuffer = async (res) => Buffer.from(await res.arrayBuffer());

// POST /v1/text-to-dialogue
// https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert
// Body: inputs [{text, voice_id}], model_id (default eleven_v3), seed (0..4294967295),
// language_code, apply_text_normalization; query: output_format.
// previous_request_ids (max 3, read from the "request-id" response header) exists for
// continuity, but request stitching "is not available for the eleven_v3 model"
// (https://elevenlabs.io/docs/developers/guides/cookbooks/text-to-speech/request-stitching),
// so it is off by default and never sent with eleven_v3 (render --stitch turns it on).
export async function textToDialogue({
  apiKey, inputs, modelId = DEFAULT_MODEL, outputFormat = DEFAULT_FORMAT, seed, languageCode,
  previousRequestIds, fetchImpl = globalThis.fetch, baseUrl = API, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const body = { inputs: inputs.map(({ text, voice_id }) => ({ text, voice_id })), model_id: modelId };
  if (seed != null) body.seed = Number(seed);
  if (languageCode) body.language_code = languageCode;
  if (previousRequestIds?.length && modelId !== 'eleven_v3') body.previous_request_ids = previousRequestIds.slice(-3);
  const url = `${baseUrl}/v1/text-to-dialogue?output_format=${encodeURIComponent(outputFormat)}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify(body),
    });
    // 429 = rate limited, nothing generated: wait and retry twice. Other errors are not retried,
    // so a failure never bills twice.
    if (res.status === 429 && attempt < 2) { await sleep(2000 * (attempt + 1)); continue; }
    if (!res.ok) throw await fail(res, 'text-to-dialogue');
    return { audio: await toBuffer(res), requestId: res.headers?.get?.('request-id') || null };
  }
}

// POST /v1/studio/podcasts, then poll the project, then stream its latest snapshot.
// https://elevenlabs.io/docs/api-reference/studio/create-podcast
// Studio writes its own script from the source text: nothing we verified reaches the
// listener word for word, so faithfulness is not guaranteed with this engine.
export async function studioPodcast({
  apiKey, sourceText, hostVoiceId, guestVoiceId, modelId = 'eleven_multilingual_v2', durationScale = 'default',
  language, instructions, fetchImpl = globalThis.fetch, baseUrl = API,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = 10000, timeoutMs = 15 * 60 * 1000, log = () => {},
}) {
  const headers = { 'xi-api-key': apiKey, 'content-type': 'application/json' };
  const body = {
    model_id: modelId,
    mode: { type: 'conversation', conversation: { host_voice_id: hostVoiceId, guest_voice_id: guestVoiceId } },
    source: { type: 'text', text: sourceText },
    quality_preset: 'standard',
    duration_scale: durationScale,
    instructions_prompt: (instructions || 'Only state facts that appear in the source text. Do not invent numbers, names or events.').slice(0, 3000),
  };
  if (language) body.language = language;
  let res = await fetchImpl(`${baseUrl}/v1/studio/podcasts`, { method: 'POST', headers, body: JSON.stringify(body) });
  if (!res.ok) throw await fail(res, 'studio/podcasts');
  const projectId = (await res.json()).project.project_id;
  log(`Studio project ${projectId} created, waiting for conversion...`);
  const started = Date.now();
  for (;;) {
    res = await fetchImpl(`${baseUrl}/v1/studio/projects/${projectId}`, { headers });
    if (!res.ok) throw await fail(res, 'studio/projects');
    const p = await res.json();
    if (p.can_be_downloaded && p.state === 'default') break;
    if (Date.now() - started > timeoutMs) throw new Error(`Studio project ${projectId} not ready after ${timeoutMs / 60000} min`);
    await sleep(pollMs);
  }
  res = await fetchImpl(`${baseUrl}/v1/studio/projects/${projectId}/snapshots`, { headers });
  if (!res.ok) throw await fail(res, 'studio/snapshots');
  const snaps = (await res.json()).snapshots || [];
  if (!snaps.length) throw new Error(`Studio project ${projectId} has no snapshot`);
  const latest = snaps.sort((a, b) => (b.created_at_unix || 0) - (a.created_at_unix || 0))[0];
  res = await fetchImpl(`${baseUrl}/v1/studio/projects/${projectId}/snapshots/${latest.project_snapshot_id}/stream`, {
    method: 'POST', headers, body: JSON.stringify({ convert_to_mpeg: true }),
  });
  if (!res.ok) throw await fail(res, 'studio/stream');
  return { audio: await toBuffer(res), projectId };
}
