// collect: builds facts.json from git (and optionally gh). No LLM, no guessing.
// Everything a script may claim has to come from this file.
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { gitRunner, ghRunner, parseRepoSlug, isGithubSlug, slugify } from './util.js';

const REC = '\x1e';
const FLD = '\x1f';
const END = '\x1d';
const MAX_COMMITS = 400;
const MAX_BODY = 600;
const MAX_PR_BODY = 1200;
const MAX_GH_PRS = 40;

const clip = (s, n) => {
  const t = String(s || '').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export function prNumbersFrom(subject, body = '') {
  const nums = new Set();
  // "Fix thing (#212)" (squash merges) and "Merge pull request #212 from x/y"
  for (const m of subject.matchAll(/\(#(\d+)\)/g)) nums.add(Number(m[1]));
  const merge = subject.match(/^Merge pull request #(\d+)/);
  if (merge) nums.add(Number(merge[1]));
  return [...nums];
}

export function readCommits(git, rangeArgs = []) {
  const out = git([
    'log', '--no-color', '--numstat',
    `--format=${REC}%H${FLD}%an${FLD}%ae${FLD}%aI${FLD}%P${FLD}%s${FLD}%b${END}`,
    ...rangeArgs,
  ]);
  const commits = [];
  for (const rec of out.split(REC)) {
    if (!rec.trim()) continue;
    const [header, numstat = ''] = rec.split(END);
    const [sha, author, email, date, parents, subject, body] = header.split(FLD);
    let insertions = 0;
    let deletions = 0;
    const files = [];
    for (const line of numstat.split('\n')) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) continue;
      const add = m[1] === '-' ? 0 : Number(m[1]);
      const del = m[2] === '-' ? 0 : Number(m[2]);
      insertions += add;
      deletions += del;
      files.push({ path: m[3], changes: add + del });
    }
    commits.push({
      sha,
      short: sha.slice(0, 7),
      author,
      email, // used for --author me matching only; removed before writing facts.json
      date,
      merge: parents.trim().split(/\s+/).length > 1,
      subject,
      body: clip(body, MAX_BODY),
      files: files.length,
      insertions,
      deletions,
      paths: files,
      prs: prNumbersFrom(subject, body),
    });
  }
  return commits;
}

export function repoSlug(git, override, dir) {
  if (override) return override;
  try {
    const slug = parseRepoSlug(git(['remote', 'get-url', 'origin']));
    if (slug) return slug;
  } catch { /* no remote */ }
  return `local/${basename(resolve(dir || '.'))}`;
}

function topPaths(commits, n = 8) {
  const byDir = new Map();
  for (const c of commits) {
    for (const f of c.paths) {
      const parts = f.path.split('/');
      const key = parts.length > 1 ? `${parts[0]}/` : parts[0];
      byDir.set(key, (byDir.get(key) || 0) + f.changes);
    }
  }
  return [...byDir.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([path, changes]) => ({ path, changes }));
}

function statsFor(commits, prs) {
  const nonMerge = commits.filter((c) => !c.merge);
  const files = new Set();
  for (const c of nonMerge) for (const f of c.paths) files.add(`${c.repo}:${f.path}`);
  return {
    commits: nonMerge.length,
    merges: commits.length - nonMerge.length,
    authors: new Set(commits.map((c) => c.author)).size,
    files_changed: files.size,
    insertions: nonMerge.reduce((s, c) => s + c.insertions, 0),
    deletions: nonMerge.reduce((s, c) => s + c.deletions, 0),
    prs: prs.length,
  };
}

function ghJson(gh, args, warnings) {
  if (!gh) return null;
  try {
    return JSON.parse(gh(args));
  } catch (e) {
    warnings.push(`gh ${args.slice(0, 3).join(' ')} failed: ${String(e.stderr || e.message).split('\n')[0]}`);
    return null;
  }
}

const PR_FIELDS = 'number,title,author,url,mergedAt,additions,deletions,changedFiles,labels,body';

function normalizePr(p, repo) {
  return {
    number: p.number,
    repo,
    title: p.title,
    author: p.author?.login || null,
    author_name: p.author?.name || null,
    url: p.url || (isGithubSlug(repo) ? `https://github.com/${repo}/pull/${p.number}` : null),
    merged_at: p.mergedAt || null,
    additions: p.additions ?? null,
    deletions: p.deletions ?? null,
    changed_files: p.changedFiles ?? null,
    labels: (p.labels || []).map((l) => l.name),
    body: clip(p.body, MAX_PR_BODY),
  };
}

// PRs referenced by commit subjects; enriched with gh when available.
function prsFromCommits(commits, gh, warnings) {
  const seen = new Map();
  for (const c of commits) {
    for (const n of c.prs) {
      const key = `${c.repo}#${n}`;
      if (!seen.has(key)) seen.set(key, { number: n, repo: c.repo, title: c.subject.replace(/\s*\(#\d+\)\s*$/, ''), source: 'commit' });
    }
  }
  const prs = [];
  let calls = 0;
  for (const pr of seen.values()) {
    let full = null;
    if (gh && isGithubSlug(pr.repo) && calls < MAX_GH_PRS) {
      calls++;
      full = ghJson(gh, ['pr', 'view', String(pr.number), '--repo', pr.repo, '--json', PR_FIELDS], warnings);
    }
    prs.push(full ? normalizePr(full, pr.repo) : { ...pr, url: isGithubSlug(pr.repo) ? `https://github.com/${pr.repo}/pull/${pr.number}` : null });
  }
  if (seen.size > MAX_GH_PRS && gh) warnings.push(`only the first ${MAX_GH_PRS} PRs were looked up with gh`);
  return prs.sort((a, b) => a.number - b.number);
}

function people(commits, prs) {
  const map = new Map();
  for (const c of commits) if (c.author && !map.has(c.author)) map.set(c.author, { name: c.author });
  for (const p of prs) {
    if (!p.author) continue;
    const existing = [...map.values()].find((x) => p.author_name && x.name === p.author_name);
    if (existing) existing.login = p.author;
    else if (![...map.values()].some((x) => x.login === p.author)) map.set(`@${p.author}`, { name: p.author_name || p.author, login: p.author });
  }
  return [...map.values()];
}

function finalize(commits) {
  // Emails stay out of facts.json: it can end up on a public Pages site.
  return commits.slice(0, MAX_COMMITS).map(({ email, paths, ...c }) => ({
    ...c,
    top_files: paths.sort((a, b) => b.changes - a.changes).slice(0, 5).map((f) => f.path),
  }));
}

export function collectRelease({ tag, from, repo, dir = '.', git = gitRunner(dir), gh = null }) {
  if (!tag) throw new Error('collect release needs a tag, e.g. collect release v1.4.0');
  const warnings = [];
  const slug = repoSlug(git, repo, dir);
  let prev = from;
  if (!prev) {
    try { prev = git(['describe', '--tags', '--abbrev=0', `${tag}^`]).trim(); } catch { prev = null; }
  }
  const range = prev ? `${prev}..${tag}` : tag;
  const commits = readCommits(git, [range]).map((c) => ({ ...c, repo: slug }));
  const tagDate = git(['log', '-1', '--format=%aI', tag]).trim();
  let release = { tag, name: tag, date: tagDate, notes: '', url: isGithubSlug(slug) ? `https://github.com/${slug}/releases/tag/${tag}` : null };
  try {
    if (git(['cat-file', '-t', tag]).trim() === 'tag') release.notes = clip(git(['tag', '-l', '--format=%(contents)', tag]), MAX_PR_BODY);
  } catch { /* lightweight tag */ }
  if (gh && isGithubSlug(slug)) {
    const r = ghJson(gh, ['release', 'view', tag, '--repo', slug, '--json', 'tagName,name,body,url,publishedAt'], warnings);
    if (r) release = { tag, name: r.name || tag, date: r.publishedAt || tagDate, notes: clip(r.body, MAX_PR_BODY), url: r.url };
  }
  const prs = prsFromCommits(commits, gh, warnings);
  if (commits.length > MAX_COMMITS) warnings.push(`only the newest ${MAX_COMMITS} of ${commits.length} commits are listed; stats count all of them`);
  return {
    schema: 1,
    kind: 'release',
    title: `Release ${release.name}`,
    slug: `${tagDate.slice(0, 10)}-release-${slugify(tag)}`,
    date: release.date,
    repos: [{ name: slug, url: isGithubSlug(slug) ? `https://github.com/${slug}` : null }],
    range: { from: prev, to: tag },
    release,
    stats: statsFor(commits, prs),
    top_paths: topPaths(commits),
    people: people(commits, prs),
    prs,
    commits: finalize(commits),
    warnings,
  };
}

export function collectPr({ pr, repo, dir = '.', git = gitRunner(dir), gh = ghRunner(dir) }) {
  if (!pr) throw new Error('collect pr needs a PR number or URL');
  if (!gh) throw new Error('collect pr needs the GitHub CLI (gh), logged in');
  const warnings = [];
  const fromUrl = String(pr).match(/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/);
  let slug = repo || (fromUrl && fromUrl[1]);
  if (!slug) {
    try { slug = repoSlug(git, null, dir); } catch { slug = null; }
  }
  const args = ['pr', 'view', fromUrl ? fromUrl[2] : String(pr).replace(/^#/, ''), '--json',
    `${PR_FIELDS},state,createdAt,commits,files,baseRefName,headRefName`];
  if (slug && isGithubSlug(slug)) args.push('--repo', slug);
  const p = JSON.parse(gh(args));
  if (!slug || !isGithubSlug(slug)) slug = parseRepoSlug(p.url?.replace(/\/pull\/\d+$/, '')) || slug;
  const prFacts = { ...normalizePr(p, slug), state: p.state, created_at: p.createdAt, base: p.baseRefName, head: p.headRefName,
    commits: (p.commits || []).length };
  const commits = (p.commits || []).map((c) => ({
    sha: c.oid,
    short: c.oid.slice(0, 7),
    repo: slug,
    author: c.authors?.[0]?.name || c.authors?.[0]?.login || null,
    login: c.authors?.[0]?.login || null,
    date: c.authoredDate || c.committedDate,
    merge: false,
    subject: c.messageHeadline,
    body: clip(c.messageBody, MAX_BODY),
    prs: [p.number],
  }));
  const files = (p.files || []).map((f) => ({ path: f.path, changes: (f.additions || 0) + (f.deletions || 0), additions: f.additions, deletions: f.deletions }));
  const top = topPaths([{ paths: files }]);
  const date = (p.mergedAt || p.createdAt || new Date().toISOString());
  const ppl = people(commits, [prFacts]);
  for (const c of commits) {
    if (c.login && !ppl.some((x) => x.login === c.login)) {
      const byName = ppl.find((x) => x.name === c.author);
      if (byName) byName.login = c.login; else ppl.push({ name: c.author || c.login, login: c.login });
    }
  }
  return {
    schema: 1,
    kind: 'pr',
    title: `PR #${p.number}: ${p.title}`,
    slug: `${date.slice(0, 10)}-pr-${p.number}`,
    date,
    repos: [{ name: slug, url: `https://github.com/${slug}` }],
    range: null,
    release: null,
    stats: {
      commits: commits.length,
      merges: 0,
      authors: new Set(commits.map((c) => c.author)).size,
      files_changed: p.changedFiles ?? files.length,
      insertions: p.additions ?? null,
      deletions: p.deletions ?? null,
      prs: 1,
    },
    top_paths: top,
    files: files.sort((a, b) => b.changes - a.changes).slice(0, 25),
    people: ppl,
    prs: [prFacts],
    commits: commits.map(({ login, ...c }) => c),
    warnings,
  };
}

export function collectWeek({ repos = ['.'], author, since = '7 days ago', until, repo, gh = null, gitFor = (d) => gitRunner(d), now = new Date() }) {
  const warnings = [];
  const all = [];
  const repoList = [];
  for (const dir of repos) {
    const git = gitFor(dir);
    const slug = repoSlug(git, repos.length === 1 ? repo : null, dir);
    const args = [`--since=${since}`];
    if (until) args.push(`--until=${until}`);
    if (author) {
      let who = author;
      if (author === 'me') {
        try { who = git(['config', 'user.email']).trim(); } catch { throw new Error(`--author me: no git user.email in ${dir}`); }
      }
      args.push(`--author=${who}`);
    }
    const commits = readCommits(git, args).map((c) => ({ ...c, repo: slug }));
    all.push(...commits);
    repoList.push({ name: slug, url: isGithubSlug(slug) ? `https://github.com/${slug}` : null, commits: commits.filter((c) => !c.merge).length });
  }
  all.sort((a, b) => b.date.localeCompare(a.date));
  const prs = prsFromCommits(all, gh, warnings);
  const day = (until ? new Date(until) : now).toISOString().slice(0, 10);
  const who = author === 'me' ? 'my' : author ? `${author}'s` : 'the';
  return {
    schema: 1,
    kind: 'week',
    title: `${who[0].toUpperCase()}${who.slice(1)} week, until ${day}`,
    slug: `${day}-week${author ? `-${slugify(author)}` : ''}`,
    date: (until ? new Date(until) : now).toISOString(),
    repos: repoList,
    range: { since, until: until || null },
    release: null,
    stats: statsFor(all, prs),
    top_paths: topPaths(all),
    people: people(all, prs),
    prs,
    commits: finalize(all),
    warnings,
  };
}

export function writeFacts(facts, outBase = 'episodes') {
  const dir = join(outBase, facts.slug);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'facts.json');
  const existed = existsSync(path);
  writeFileSync(path, `${JSON.stringify(facts, null, 2)}\n`);
  return { dir, path, existed };
}
