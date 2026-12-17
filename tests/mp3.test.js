import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrameHeader, cleanMp3, concatMp3, scanMp3, stripId3v2, cbrDuration } from '../skills/ch-ch-changes/scripts/lib/mp3.js';
import { frame, infoFrame, id3v2, fakeMp3, FRAME_LEN } from './helpers/mp3.js';

test('parses an MPEG-1 Layer III 128 kbps header', () => {
  const h = parseFrameHeader(frame(), 0);
  assert.equal(h.bitrate, 128000);
  assert.equal(h.sampleRate, 44100);
  assert.equal(h.length, FRAME_LEN);
  assert.equal(h.samples, 1152);
  assert.equal(parseFrameHeader(Buffer.from([0, 1, 2, 3]), 0), null);
});

test('strips the ID3v2 tag, the Info frame and the ID3v1 tag', () => {
  const clean = cleanMp3(fakeMp3(4));
  assert.equal(clean.length, 4 * FRAME_LEN);
  assert.equal(clean.indexOf('ID3'), -1);
  assert.equal(clean.indexOf('Info'), -1);
  assert.equal(clean.indexOf('TAG'), -1);
  assert.equal(clean[0], 0xff);
});

test('strips a Xing frame too', () => {
  const clean = cleanMp3(fakeMp3(3, { tag: 'Xing' }));
  assert.equal(clean.length, 3 * FRAME_LEN);
  assert.equal(clean.indexOf('Xing'), -1);
});

test('stripId3v2 handles stacked tags', () => {
  const b = Buffer.concat([id3v2(20), id3v2(30), frame()]);
  assert.equal(stripId3v2(b).length, FRAME_LEN);
});

test('concatenates chunks into one stream of bare frames', () => {
  const out = concatMp3([fakeMp3(5), fakeMp3(7), fakeMp3(2)]);
  assert.equal(out.length, 14 * FRAME_LEN);
  assert.equal(out.indexOf('ID3'), -1);
  assert.equal(out.indexOf('Info'), -1);
  const scan = scanMp3(out);
  assert.equal(scan.frames, 14);
  assert.equal(scan.skipped, 0);
  assert.ok(Math.abs(scan.durationSec - (14 * 1152) / 44100) < 1e-9);
  // CBR rule of thumb: bytes x 8 / 128000 is within one frame of the frame count.
  assert.ok(Math.abs(cbrDuration(out.length) - scan.durationSec) < 0.03);
});

test('refuses chunks in different formats', () => {
  const mono22k = Buffer.alloc(261, 0x55); // 72 * 80000 / 22050
  mono22k.set([0xff, 0xf3, 0x90, 0xc4], 0); // MPEG-2, 80 kbps, 22.05 kHz, mono
  assert.throws(() => concatMp3([fakeMp3(2), Buffer.concat([mono22k, mono22k])]), /different MP3 formats/);
});

test('a chunk with no audio frame is an error', () => {
  assert.throws(() => cleanMp3(Buffer.from('not audio at all')), /no MPEG audio frame/);
});

test('keeps a stream that has no Info frame intact', () => {
  const b = Buffer.concat([frame(), frame(), frame()]);
  assert.equal(cleanMp3(b).length, 3 * FRAME_LEN);
  assert.equal(infoFrame().length, FRAME_LEN);
});
