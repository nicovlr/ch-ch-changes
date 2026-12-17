#!/usr/bin/env node
// ch-ch-changes: release, PR or week of commits to a podcast episode.
// collect -> (your coding agent writes script.md) -> verify -> render -> feed
import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, gitRunner, ghRunner, loadConfig, run } from './lib/util.js';
import { collectRelease, collectPr, collectWeek, writeFacts } from './lib/collect.js';
import { verifyScript, formatReport } from './lib/verify.js';
import { render, resolveHostNames } from './lib/render.js';
import { publish, defaultBaseUrl } from './lib/feed.js';

const HELP = `ch-ch-changes (alias cccc): turn a release, a PR or your week into a two-host podcast episode.

  cccc collect release <tag> [--from <tag>] [--repo owner/name] [--no-gh]
  cccc collect pr <number|url> [--repo owner/name]
  cccc collect week [--repos dir1,dir2] [--author me|<name>] [--since "7 days ago"] [--no-gh]
      -> episodes/<slug>/facts.json            (--out <dir> to change "episodes")

  (your coding agent writes episodes/<slug>/script.md from facts.json)

  cccc verify <script.md> [--facts facts.json] [--allow Word,Word] [--strict]
      -> script.verified.md + verify-report.json, lines that facts.json does not back are cut

  cccc render <script.verified.md> --dry-run      characters and estimated cost, no API call
  cccc render <script.verified.md> [--engine dialogue|studio] [--voice-a id] [--voice-b id]
      [--model eleven_v3] [--seed n] [--language en] [--max-usd 1] [--stitch]
      -> episode.mp3 + transcript.html + episode.json   (needs ELEVENLABS_API_KEY)

  cccc feed [--episodes episodes] [--docs docs] [--base-url https://you.github.io/repo/]
      [--title T] [--description D] [--author A] [--email E] [--image cover.png]
      -> docs/feed.xml + docs/index.html + docs/episodes/<slug>/

Settings can also live in ./ch-ch-changes.json (title, author, baseUrl, hosts.HOST_A.voice, ...).
`;

const BOOLEANS = ['dryRun', 'gh', 'strict', 'unverified', 'help', 'explicit', 'stitch'];

function ghAvailable(cwd) {
  try { run('gh', ['--version'], { cwd }); return ghRunner(cwd); } catch { return null; }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const log = io.log || console.log;
  const cwd = io.cwd || process.cwd();
  const env = io.env || process.env;
  const a = parseArgs(argv, BOOLEANS);
  const [cmd, ...rest] = a._;
  const config = loadConfig(cwd);
  const at = (p) => resolve(cwd, p);

  if (!cmd || a.help || cmd === 'help') { log(HELP); return 0; }

  if (cmd === 'collect') {
    const [kind, target] = rest;
    const gh = a.gh === false ? null : (io.gh || ghAvailable(cwd));
    const git = io.git || gitRunner(cwd);
    let facts;
    if (kind === 'release') facts = collectRelease({ tag: target, from: a.from, repo: a.repo, dir: cwd, git, gh });
    else if (kind === 'pr') facts = collectPr({ pr: target, repo: a.repo, dir: cwd, git, gh });
    else if (kind === 'week') {
      const repos = a.repos ? String(a.repos).split(',').map((d) => at(d.trim())) : [cwd];
      facts = collectWeek({ repos, author: a.author, since: a.since || '7 days ago', until: a.until, repo: a.repo, gh, gitFor: io.gitFor || ((d) => gitRunner(d)) });
    } else throw new Error('collect what? release <tag> | pr <n|url> | week');
    const { path, existed } = writeFacts(facts, at(a.out || 'episodes'));
    for (const w of facts.warnings) log(`warning: ${w}`);
    log(`${existed ? 'Updated' : 'Wrote'} ${path}`);
    log(`${facts.stats.commits} commits, ${facts.stats.prs} PRs, ${facts.stats.authors} authors. Next: write ${join(dirname(path), 'script.md')}, then run verify.`);
    return 0;
  }

  if (cmd === 'verify') {
    const script = rest[0];
    if (!script) throw new Error('verify <script.md>');
    const scriptPath = at(script);
    const factsPath = a.facts ? at(a.facts) : join(dirname(scriptPath), 'facts.json');
    const hosts = Object.values(resolveHostNames(config));
    const allow = [...hosts, ...(config.allow || []), ...(a.allow ? String(a.allow).split(',') : [])];
    const result = verifyScript(readFileSync(scriptPath, 'utf8'), readFileSync(factsPath, 'utf8'), { allow });
    const out = scriptPath.replace(/(\.verified)?\.md$/, '') + '.verified.md';
    writeFileSync(out, result.output);
    writeFileSync(join(dirname(scriptPath), 'verify-report.json'), `${JSON.stringify(result.report, null, 2)}\n`);
    log(formatReport(result));
    log(`Wrote ${out}`);
    if (!result.kept.length) { log('Nothing left to voice.'); return 2; }
    return a.strict && result.dropped.length ? 1 : 0;
  }

  if (cmd === 'render') {
    const script = rest[0];
    if (!script) throw new Error('render <script.verified.md>');
    await render(at(script), {
      dryRun: a.dryRun, engine: a.engine, voiceA: a.voiceA, voiceB: a.voiceB, model: a.model, seed: a.seed,
      language: a.language, maxUsd: a.maxUsd, stitch: a.stitch, unverified: a.unverified, durationScale: a.durationScale,
      factsPath: a.facts ? at(a.facts) : undefined, config, env, log, fetchImpl: io.fetch, sleep: io.sleep,
    });
    return 0;
  }

  if (cmd === 'feed') {
    publish({
      episodesDir: at(a.episodes || 'episodes'),
      docsDir: at(a.docs || config.docs || 'docs'),
      baseUrl: a.baseUrl || config.baseUrl || defaultBaseUrl({ env, git: gitRunner(cwd) }),
      title: a.title || config.title,
      description: a.description || config.description,
      author: a.author || config.author,
      email: a.email || config.email,
      image: a.image || config.image,
      category: a.category || config.category,
      language: a.language || config.language,
      explicit: a.explicit ?? config.explicit ?? false,
      log,
    });
    return 0;
  }

  throw new Error(`unknown command "${cmd}". Try --help.`);
}

const self = fileURLToPath(import.meta.url);
let invoked = '';
try { invoked = realpathSync(process.argv[1] || ''); } catch { /* not a file */ }
if (invoked === self) {
  main().then((code) => { process.exitCode = code; }, (err) => {
    console.error(`ch-ch-changes: ${err.message}`);
    process.exitCode = 1;
  });
}
