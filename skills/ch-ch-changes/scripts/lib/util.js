// Small helpers shared by every command. No dependencies.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';

export function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

export const gitRunner = (cwd) => (args) => run('git', args, { cwd });
export const ghRunner = (cwd) => (args) => run('gh', args, { cwd });

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function slugify(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'episode';
}

// Removes characters that are not allowed in XML 1.0, then escapes.
export function escapeXml(s) {
  return String(s ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// "git@github.com:owner/repo.git" or "https://github.com/owner/repo" -> "owner/repo"
export function parseRepoSlug(url) {
  const m = String(url || '').trim().match(/github\.com[:/]+([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function isGithubSlug(slug) {
  return /^[\w.-]+\/[\w.-]+$/.test(slug || '') && !String(slug).startsWith('local/');
}

// Minimal flag parser: --key value, --key=value, --flag (booleans listed in `booleans`).
export function parseArgs(argv, booleans = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = (eq > 0 ? a.slice(2, eq) : a.slice(2)).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (eq > 0) out[key] = a.slice(eq + 1);
      else if (booleans.includes(key)) out[key] = true;
      else if (key.startsWith('no') && booleans.includes(key[2].toLowerCase() + key.slice(3))) {
        out[key[2].toLowerCase() + key.slice(3)] = false;
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
      else out[key] = true;
    } else out._.push(a);
  }
  return out;
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Optional per-repo config: ./ch-ch-changes.json
export function loadConfig(cwd = process.cwd()) {
  const p = `${cwd}/ch-ch-changes.json`;
  return existsSync(p) ? readJson(p) : {};
}

export function formatUsd(n) {
  return `$${n.toFixed(2)}`;
}

export function hms(seconds) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return [h, m, r].map((x) => String(x).padStart(2, '0')).join(':');
}
