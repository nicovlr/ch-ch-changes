import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, cpSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BIN = new URL('../bin/cccc.js', import.meta.url).pathname;
const SKILL_CLI = new URL('../skills/ch-ch-changes/scripts/cccc.js', import.meta.url).pathname;
const EX = new URL('../examples/tiny-http-v1.4.0/', import.meta.url).pathname;
const env = { ...process.env, ELEVENLABS_API_KEY: '' };

test('--help works from bin/ and from the skill folder', () => {
  for (const f of [BIN, SKILL_CLI]) assert.match(execFileSync('node', [f, '--help'], { encoding: 'utf8' }), /collect release <tag>/);
});

test('verify then render --dry-run on the example, offline', () => {
  const d = mkdtempSync(join(tmpdir(), 'cccc-cli-'));
  cpSync(EX, d, { recursive: true });
  const v = execFileSync('node', [BIN, 'verify', 'script.md'], { cwd: d, encoding: 'utf8', env });
  assert.match(v, /Kept 18 of 21 lines/);
  assert.ok(existsSync(join(d, 'verify-report.json')));
  assert.equal(JSON.parse(readFileSync(join(d, 'verify-report.json'), 'utf8')).dropped.length, 3);
  const r = execFileSync('node', [BIN, 'render', 'script.verified.md', '--dry-run'], { cwd: d, encoding: 'utf8', env });
  assert.match(r, /estimated \$0\.\d\d/);
  assert.ok(!existsSync(join(d, 'episode.mp3')));
});

test('errors exit non-zero with a message', () => {
  const d = mkdtempSync(join(tmpdir(), 'cccc-cli-'));
  cpSync(EX, d, { recursive: true });
  const r = spawnSync('node', [BIN, 'render', 'script.verified.md'], { cwd: d, encoding: 'utf8', env });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /ELEVENLABS_API_KEY is not set/);
  const s = spawnSync('node', [BIN, 'verify', 'script.md', '--strict'], { cwd: d, encoding: 'utf8', env });
  assert.equal(s.status, 1);
});
