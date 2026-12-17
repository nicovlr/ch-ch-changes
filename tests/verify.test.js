import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { verifyScript } from '../skills/ch-ch-changes/scripts/lib/verify.js';
import { parseScript } from '../skills/ch-ch-changes/scripts/lib/script.js';
import { sha256 } from '../skills/ch-ch-changes/scripts/lib/util.js';

// examples/ facts come from tests/helpers/fixture.js: 47 commits, PRs 205 209 212 214.
const factsText = readFileSync(new URL('../examples/tiny-http-v1.4.0/facts.json', import.meta.url), 'utf8');
const facts = JSON.parse(factsText);
const flaky = facts.commits.find((c) => c.prs.includes(212));

function one(line, opts) {
  const r = verifyScript(line, factsText, opts);
  return { kept: r.kept.length === 1, reasons: r.dropped[0]?.reasons || [], warnings: r.warnings };
}

test('keeps lines whose refs, numbers and names are all in facts.json', () => {
  assert.ok(one('HOST_A: 47 commits from 3 people since v1.3.0. [refs: v1.3.0, v1.4.0]').kept);
  assert.ok(one('HOST_B: [laughs] PR #212! Lin Okafor fixed the flaky test. [refs: #212]').kept);
  assert.ok(one(`HOST_A: ${flaky.short}. [refs: ${flaky.short}]`).kept);
  assert.ok(one(`HOST_A: The fix is one commit. [refs: acme/tiny-http@${flaky.sha}]`).kept);
});

test('drops an invented PR number', () => {
  const r = one('HOST_A: PR #999 adds WebSockets. [refs: #999]');
  assert.ok(!r.kept);
  assert.ok(r.reasons.some((x) => x.includes('unknown ref "#999"')));
});

test('drops an inline PR that is not cited and not in facts', () => {
  const r = one('HOST_A: It builds on PR #998. [refs: #212]');
  assert.ok(!r.kept);
  assert.ok(r.reasons.some((x) => x.includes('unknown PR "#998"')));
});

test('drops an invented SHA, cited or spoken', () => {
  assert.ok(!one('HOST_A: The fix landed. [refs: 9f8e7d6]').kept);
  const r = one('HOST_B: See commit 9f8e7d6 for that. [refs: #212]');
  assert.ok(!r.kept);
  assert.ok(r.reasons.some((x) => x.includes('unknown commit')));
});

test('drops an invented name, keeps real ones', () => {
  const bob = one('HOST_B: Thanks to Bob for the review. [refs: #214]');
  assert.ok(!bob.kept);
  assert.deepEqual(bob.reasons, ['unknown name "Bob"']);
  assert.ok(one("HOST_B: Thanks to Sam Rivera's patience. [refs: #209]").kept);
  assert.ok(!one('HOST_B: Ask @mallory about it. [refs: #209]').kept);
});

test('drops a number that the cited refs and stats do not contain', () => {
  const r = one('HOST_A: Uploads are 40% faster now. [refs: #214]');
  assert.ok(!r.kept);
  assert.deepEqual(r.reasons, ['number 40 is not in facts for the cited refs']);
  assert.ok(one('HOST_A: It failed one run in twenty. [refs: #212]').kept, 'numbers in words are not checked');
  assert.ok(one('HOST_A: Node 16 is gone. [refs: #209]').kept, '16 is in the release notes');
});

test('a claim needs refs; banter does not', () => {
  const r = one('HOST_A: 47 commits this time.');
  assert.ok(!r.kept);
  assert.match(r.reasons.join(), /cites no refs/);
  assert.ok(one('HOST_B: [sighs] Receipts, please.', { allow: ['Receipts'] }).kept);
  assert.ok(one("HOST_B: Fine. What's the headline? [refs: none]").kept);
});

test('drops unknown speakers and keeps the title', () => {
  const r = verifyScript('# Ep. 1: tiny-http\nGUEST: hello [refs: none]\nHOST_A: Hi. [refs: none]', factsText);
  assert.equal(r.title, 'Ep. 1: tiny-http');
  assert.equal(r.kept.length, 1);
  assert.match(r.dropped[0].reasons[0], /unknown speaker/);
});

test('unknown words at the start of a sentence warn but stay', () => {
  const r = one('HOST_A: Zanzibar? No idea. [refs: none]');
  assert.ok(r.kept);
  assert.match(r.warnings.map((w) => w.message).join(), /Zanzibar/);
});

test('writes a marker with the facts hash, and verified output verifies again', () => {
  const script = readFileSync(new URL('../examples/tiny-http-v1.4.0/script.md', import.meta.url), 'utf8');
  const r = verifyScript(script, factsText, { allow: ['Hype', 'Receipts'] });
  assert.equal(r.dropped.length, 3);
  const parsed = parseScript(r.output);
  assert.equal(parsed.marker.facts, sha256(factsText).slice(0, 16));
  assert.equal(parsed.marker.dropped, '3');
  const again = verifyScript(r.output, factsText);
  assert.equal(again.dropped.length, 0);
  assert.equal(again.kept.length, r.kept.length);
});

test('examples/script.verified.md matches what verify produces today', () => {
  const script = readFileSync(new URL('../examples/tiny-http-v1.4.0/script.md', import.meta.url), 'utf8');
  const committed = readFileSync(new URL('../examples/tiny-http-v1.4.0/script.verified.md', import.meta.url), 'utf8');
  assert.equal(verifyScript(script, factsText, { allow: ['Hype', 'Receipts'] }).output, committed);
});
