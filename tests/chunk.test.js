import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLongText, toTurns, chunkTurns, countChars, MAX_CHARS } from '../skills/ch-ch-changes/scripts/lib/chunk.js';
import { spokenText, parseScript } from '../skills/ch-ch-changes/scripts/lib/script.js';

const voices = { HOST_A: 'va', HOST_B: 'vb' };
const sentence = 'This sentence is filler for the chunking test and it is about sixty chars. ';

test('chunks break at speaker turns and stay under 2,000 characters', () => {
  const lines = Array.from({ length: 40 }, (_, i) => ({ speaker: i % 2 ? 'HOST_B' : 'HOST_A', text: sentence.repeat(2).trim() }));
  const turns = toTurns(lines, voices);
  const chunks = chunkTurns(turns);
  assert.ok(chunks.length >= 3);
  for (const c of chunks) assert.ok(countChars(c) <= MAX_CHARS, `chunk of ${countChars(c)}`);
  assert.deepEqual(chunks.flat(), turns); // order kept, nothing lost or split
  assert.equal(chunks.flat()[1].voice_id, 'vb');
});

test('one very long turn is split at sentence ends', () => {
  const long = sentence.repeat(80).trim();
  const parts = splitLongText(long);
  assert.ok(parts.length >= 3);
  for (const p of parts) assert.ok(p.length <= MAX_CHARS);
  assert.equal(parts.join(' '), long);
  for (const p of parts.slice(0, -1)) assert.ok(p.endsWith('.'));
});

test('a turn with no sentence breaks is split at words', () => {
  const parts = splitLongText('word '.repeat(1000).trim(), 300);
  for (const p of parts) assert.ok(p.length <= 300);
  assert.equal(parts.join(' ').split(' ').length, 1000);
});

test('spoken text reads PR numbers and handles aloud, keeps audio tags', () => {
  assert.equal(spokenText('[laughs] PR #212 by @lin-o!'), '[laughs] PR number 212 by lin-o!');
});

test('the refs tag is never sent to the voice model', () => {
  const { lines } = parseScript('HOST_A: 47 commits. [refs: v1.4.0, #212]');
  const [turn] = toTurns(lines, voices);
  assert.equal(turn.text, '47 commits.');
  assert.deepEqual(lines[0].refs, ['v1.4.0', '#212']);
});

test('unknown speakers have no voice', () => {
  assert.throws(() => toTurns([{ speaker: 'HOST_C', text: 'hi' }], voices), /no voice/);
});
