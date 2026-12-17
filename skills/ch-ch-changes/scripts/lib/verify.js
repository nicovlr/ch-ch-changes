// verify: keeps only the script lines that facts.json backs up.
// A line is dropped when it cites a ref that is not in facts.json, mentions a PR or SHA
// that is not there, says a number (in digits) that neither the cited refs nor the
// global stats contain, or names someone mid-sentence who is not in facts.json.
import { parseScript, stripAudioTags, SPEAKERS } from './script.js';
import { sha256 } from './util.js';

// Common sentence starters. Unknown capitalized words at the start of a sentence
// only raise a warning, since "Honestly" and "Alice" look the same to a regex.
const COMMON = new Set(`a an the and but so or yes yeah yep no nope ok okay well wait hold right sure now then also plus
just oh ah huh hmm wow whoa hey hi hello welcome thanks thank great good nice cool fine fair true exactly honestly
seriously really actually basically meanwhile finally first second third next last lastly after before since because
if when while what why how who which where whose that this these those there here it its it's i i'm we we're you
you're they they're he she let's let don't didn't doesn't isn't wasn't can't won't is was are were do does did has
have had can could should would will may might must not never every each all some most many more less one two
three four five six seven eight nine ten any still even only quick big small short long today tonight tomorrow
yesterday my our your their his her in on at for from to with without by of about over under into out up down back
than as like look see check listen imagine remember think guess speaking apparently anyway alright sounds sound love
nobody someone somebody everyone everybody something nothing everything wild classic bold brave translation meaning
fun spoiler bonus rest again episode says said busy define welcome previously coming stay tune tuned meet folks friends hype skeptic
receipts proof show prove source citation cite sha commit commits pull request release tag tests test docs bug bugs
fix fixes fixed fixing feature features small huge tiny`.split(/\s+/));

const ALWAYS = new Set(`i i'm i've i'd i'll ok okay github git monday tuesday wednesday thursday friday saturday sunday
january february march april may june july august september october november december`.split(/\s+/));

function normNum(s) {
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (/^\d+$/.test(s)) return String(Number(s));
  return s;
}

function addNumbersFromText(text, set) {
  for (const m of String(text).matchAll(/\d+(?:[.,]\d+)*/g)) {
    const raw = m[0];
    if (/^\d{1,3}(,\d{3})+$/.test(raw)) set.add(normNum(raw));
    for (const part of raw.split(',')) {
      if (!part) continue;
      set.add(normNum(part));
      if (part.includes('.')) for (const p of part.split('.')) if (p) set.add(normNum(p));
    }
  }
}

function numbersIn(value, set = new Set()) {
  if (value == null) return set;
  if (typeof value === 'number') set.add(normNum(String(value)));
  else if (typeof value === 'string') addNumbersFromText(value, set);
  else if (Array.isArray(value)) value.forEach((v) => numbersIn(v, set));
  else if (typeof value === 'object') Object.values(value).forEach((v) => numbersIn(v, set));
  return set;
}

function wordsIn(value, set = new Set()) {
  if (value == null) return set;
  if (typeof value === 'string') {
    for (const w of value.toLowerCase().split(/[^\p{L}\p{N}'’]+/u)) {
      const t = w.replace(/^['’]+|['’]+$/g, '').replace(/['’]s$/, '');
      if (t) set.add(t);
    }
  } else if (Array.isArray(value)) value.forEach((v) => wordsIn(v, set));
  else if (typeof value === 'object') Object.values(value).forEach((v) => wordsIn(v, set));
  return set;
}

export function buildIndex(facts) {
  const commits = facts.commits || [];
  const prs = [...(facts.prs || [])];
  for (const c of commits) {
    for (const n of c.prs || []) {
      if (!prs.some((p) => p.number === n && p.repo === c.repo)) prs.push({ number: n, repo: c.repo, title: c.subject });
    }
  }
  const tags = new Set([facts.release?.tag, facts.range?.from, facts.range?.to].filter((t) => typeof t === 'string' && t));
  const logins = new Set();
  const names = new Set();
  for (const p of facts.people || []) {
    if (p.login) logins.add(p.login.toLowerCase());
    if (p.name) for (const part of p.name.toLowerCase().split(/\s+/)) names.add(part);
  }
  const global = new Set();
  numbersIn([facts.stats, facts.range, facts.release, facts.title, facts.date, facts.top_paths, facts.files,
    (facts.repos || []).map((r) => r.commits)], global);
  return { facts, commits, prs, tags, logins, names, vocab: wordsIn(facts), text: JSON.stringify(facts).toLowerCase(), global };
}

// Returns { kind, entity } or { error }.
export function resolveRef(index, raw) {
  const ref = String(raw).trim();
  if (/^(none|-)$/i.test(ref)) return { kind: 'none' };
  let m = ref.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/);
  if (m) {
    const n = Number(m[2]);
    const hits = index.prs.filter((p) => p.number === n && (!m[1] || p.repo === m[1]));
    if (hits.length === 1) return { kind: 'pr', entity: hits[0] };
    if (hits.length > 1) return { error: `ambiguous ref "${ref}": use owner/repo#${n}` };
    return { error: `unknown ref "${ref}"` };
  }
  m = ref.match(/^(?:([\w.-]+\/[\w.-]+)@)?([0-9a-f]{7,40})$/i);
  if (m) {
    const sha = m[2].toLowerCase();
    const hits = index.commits.filter((c) => c.sha.startsWith(sha) && (!m[1] || c.repo === m[1]));
    if (hits.length === 1) return { kind: 'commit', entity: hits[0] };
    if (hits.length > 1) return { error: `ambiguous ref "${ref}": use more characters` };
    if (!index.tags.has(ref)) return { error: `unknown ref "${ref}"` };
  }
  if (index.tags.has(ref)) return { kind: 'tag', entity: index.facts.release || { tag: ref } };
  return { error: `unknown ref "${ref}"` };
}

function entityNumbers(index, hit, set) {
  if (!hit?.entity) return;
  numbersIn(hit.entity, set);
  if (hit.kind === 'commit') {
    for (const n of hit.entity.prs || []) numbersIn(index.prs.filter((p) => p.number === n && p.repo === hit.entity.repo), set);
  }
  if (hit.kind === 'pr') {
    numbersIn(index.commits.filter((c) => (c.prs || []).includes(hit.entity.number) && c.repo === hit.entity.repo), set);
  }
}

const NUMBER_SHAPES = [
  /^v?(\d+(?:\.\d+)+)$/, // 1.4.0, v1.4.0, 3.5
  /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:%|st|nd|rd|th|s|x|k|ms)?$/i, // 47, 1,200, 50%, 3rd, 10x
  /^(\d+)-[a-z]+$/i, // 4-minute
];

export function checkLine(index, line, opts = {}) {
  const reasons = [];
  const warnings = [];
  const allow = new Set([...ALWAYS, ...(opts.allow || []).map((w) => w.toLowerCase())]);
  if (!SPEAKERS.includes(line.speaker)) reasons.push(`unknown speaker "${line.speaker}" (use ${SPEAKERS.join(' or ')})`);

  const allowed = new Set(index.global);
  const citedHits = [];
  for (const r of line.refs) {
    const hit = resolveRef(index, r);
    if (hit.error) reasons.push(hit.error);
    else if (hit.kind !== 'none') { citedHits.push(hit); entityNumbers(index, hit, allowed); }
  }
  // An inline "#212" or SHA that matches a cited ref is that ref (matters when two repos share numbers).
  const fromCited = (word) => citedHits.find((h) => (h.kind === 'pr' && `#${h.entity.number}` === word)
    || (h.kind === 'commit' && h.entity.sha.startsWith(word.toLowerCase())));

  let claims = 0;
  const tokens = stripAudioTags(line.text).split(/\s+/).filter(Boolean);
  let sentenceStart = true;
  const pendingNumbers = [];
  for (const tok of tokens) {
    const core = tok.replace(/^[("'“‘[{<*_]+/, '').replace(/[)"'”’\]}>*_.,!?;:…]+$/, '');
    const startHere = sentenceStart;
    sentenceStart = /[.!?:;…]["'”’)\]]*$/.test(tok) || tok === '—' || tok === '-';
    if (!core) continue;
    const word = core.replace(/['’]s$/, '');

    let m = word.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/);
    if (m) {
      claims++;
      const hit = fromCited(word) || resolveRef(index, word);
      if (hit.error) reasons.push(`text mentions ${hit.error.replace(/^unknown ref/, 'unknown PR')}`);
      else entityNumbers(index, hit, allowed);
      continue;
    }
    m = word.match(/^@([\w-]+)$/);
    if (m) {
      claims++;
      if (!index.logins.has(m[1].toLowerCase())) reasons.push(`unknown person "@${m[1]}"`);
      continue;
    }
    if (/^[0-9a-f]{7,40}$/i.test(word) && /\d/.test(word) && /[a-f]/i.test(word)) {
      claims++;
      const hit = fromCited(word) || resolveRef(index, word);
      if (hit.error) reasons.push(`text mentions ${hit.error.replace(/^unknown ref/, 'unknown commit')}`);
      else entityNumbers(index, hit, allowed);
      continue;
    }
    if (/\d/.test(word)) {
      const shape = NUMBER_SHAPES.map((re) => word.match(re)).find(Boolean);
      if (shape) { claims++; pendingNumbers.push(normNum(shape[1])); }
      else if (!index.vocab.has(word.toLowerCase()) && !index.text.includes(word.toLowerCase())) warnings.push(`term "${word}" is not in facts.json`);
      continue;
    }
    if (/^\p{Lu}/u.test(word) && /^[\p{L}'’.-]+$/u.test(word)) {
      const lower = word.toLowerCase();
      if (index.names.has(lower)) claims++;
      if (/^\p{Lu}{2,5}$/u.test(word)) continue; // PR, CI, API, RSS
      if (index.vocab.has(lower) || allow.has(lower) || index.names.has(lower)) continue;
      if (startHere) {
        if (!COMMON.has(lower)) warnings.push(`"${word}" at the start of a sentence is not in facts.json`);
      } else {
        reasons.push(`unknown name "${word}"`);
      }
    }
  }
  // Numbers are checked last, so an inline "#212" anywhere in the line counts as context.
  for (const n of pendingNumbers) if (!allowed.has(n)) reasons.push(`number ${n} is not in facts for the cited refs`);
  const citesSomething = line.refs.some((r) => !/^(none|-)$/i.test(r));
  if (!citesSomething && claims > 0) reasons.push('makes a claim but cites no refs');
  return { reasons: [...new Set(reasons)], warnings: [...new Set(warnings)] };
}

export function verifyScript(scriptText, factsText, opts = {}) {
  const facts = JSON.parse(factsText);
  const index = buildIndex(facts);
  const parsed = parseScript(scriptText);
  const kept = [];
  const dropped = [];
  const warnings = [];
  for (const line of parsed.lines) {
    const r = checkLine(index, line, opts);
    for (const w of r.warnings) warnings.push({ lineNo: line.lineNo, speaker: line.speaker, message: w });
    if (r.reasons.length) dropped.push({ lineNo: line.lineNo, speaker: line.speaker, text: line.raw, reasons: r.reasons });
    else kept.push(line);
  }
  const chars = kept.reduce((s, l) => s + stripAudioTags(l.text).length, 0);
  if (kept.length && chars < 1200) warnings.push({ lineNo: 0, message: `only ${chars} characters kept: under 1.5 minutes of audio` });
  if (chars > 6000) warnings.push({ lineNo: 0, message: `${chars} characters: over 6 minutes of audio, consider cutting` });
  if (kept.length && new Set(kept.map((l) => l.speaker)).size < 2) warnings.push({ lineNo: 0, message: 'only one host speaks' });
  const title = parsed.title || facts.title || 'Episode';
  const header = `<!-- ch-ch-changes verified facts=${sha256(factsText).slice(0, 16)} kept=${kept.length} dropped=${dropped.length} -->`;
  const output = `${header}\n# ${title}\n\n${kept.map((l) => l.raw).join('\n')}\n`;
  return { title, kept, dropped, warnings, output, report: { title, kept: kept.length, dropped, warnings, characters: chars } };
}

export function formatReport(result) {
  const out = [`Kept ${result.kept.length} of ${result.kept.length + result.dropped.length} lines.`];
  if (result.dropped.length) {
    out.push(`Dropped ${result.dropped.length}:`);
    for (const d of result.dropped) out.push(`  line ${d.lineNo} ${d.speaker}: ${d.reasons.join('; ')}\n    ${d.text}`);
  }
  if (result.warnings.length) {
    out.push('Warnings (lines kept):');
    for (const w of result.warnings) out.push(`  ${w.lineNo ? `line ${w.lineNo}: ` : ''}${w.message}`);
  }
  return out.join('\n');
}
