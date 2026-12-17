// MP3 joining without ffmpeg. Every chunk is requested in the same output format
// (mp3_44100_128 by default), so the frames can be laid end to end once each chunk's
// ID3v2 tag, ID3v1 tag and Xing/Info (or VBRI) header frame are removed. Those headers
// describe one chunk's length; left in the middle of a file they confuse some players.
// Frame layout: MPEG-1/2 Layer III, ISO/IEC 11172-3 and 13818-3.

const V1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const V2L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

export function parseFrameHeader(buf, i) {
  if (i + 4 > buf.length) return null;
  if (buf[i] !== 0xff || (buf[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (buf[i + 1] >> 3) & 3;
  const layer = (buf[i + 1] >> 1) & 3;
  const brIdx = buf[i + 2] >> 4;
  const srIdx = (buf[i + 2] >> 2) & 3;
  if (ver === 1 || layer !== 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) return null;
  const mpeg1 = ver === 3;
  const bitrate = (mpeg1 ? V1L3 : V2L3)[brIdx] * 1000;
  const sampleRate = RATES[ver][srIdx];
  const samples = mpeg1 ? 1152 : 576;
  const padding = (buf[i + 2] >> 1) & 1;
  const mono = ((buf[i + 3] >> 6) & 3) === 3;
  return {
    mpeg1, bitrate, sampleRate, samples, padding, mono,
    length: Math.floor(((samples / 8) * bitrate) / sampleRate) + padding,
    sideInfo: mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17),
  };
}

export function stripId3v2(buf) {
  let b = buf;
  while (b.length >= 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) { // "ID3"
    const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
    const footer = b[5] & 0x10 ? 10 : 0;
    b = b.subarray(Math.min(b.length, 10 + size + footer));
  }
  return b;
}

export function stripId3v1(buf) {
  const n = buf.length;
  if (n >= 128 && buf[n - 128] === 0x54 && buf[n - 127] === 0x41 && buf[n - 126] === 0x47) return buf.subarray(0, n - 128); // "TAG"
  return buf;
}

export function isInfoFrame(buf, i, h) {
  const at = (off, s) => buf.toString('latin1', i + off, i + off + 4) === s;
  const x = 4 + h.sideInfo;
  return at(x, 'Xing') || at(x, 'Info') || at(36, 'VBRI');
}

function firstFrame(buf) {
  for (let i = 0; i + 4 <= buf.length; i++) {
    const h = parseFrameHeader(buf, i);
    if (!h) continue;
    const next = i + h.length;
    if (next === buf.length || next + 4 > buf.length || parseFrameHeader(buf, next)) return { i, h };
  }
  return null;
}

// Returns the bare audio frames of one MP3 file.
export function cleanMp3(buf) {
  let b = stripId3v1(stripId3v2(Buffer.from(buf)));
  const f = firstFrame(b);
  if (!f) throw new Error('no MPEG audio frame found in chunk');
  b = b.subarray(f.i);
  if (isInfoFrame(b, 0, f.h)) b = b.subarray(f.h.length);
  return b;
}

export function scanMp3(buf) {
  let i = 0;
  let frames = 0;
  let samples = 0;
  let skipped = 0;
  let first = null;
  while (i + 4 <= buf.length) {
    const h = parseFrameHeader(buf, i);
    if (!h) { i++; skipped++; continue; }
    first ||= h;
    frames++;
    samples += h.samples;
    i += h.length;
  }
  return {
    frames,
    skipped,
    bitrate: first?.bitrate ?? 0,
    sampleRate: first?.sampleRate ?? 0,
    mono: first?.mono ?? false,
    durationSec: first ? samples / first.sampleRate : 0,
  };
}

export function concatMp3(buffers) {
  const parts = buffers.map(cleanMp3);
  const fmt = parts.map((p) => parseFrameHeader(p, 0));
  for (const h of fmt.slice(1)) {
    if (h.sampleRate !== fmt[0].sampleRate || h.mono !== fmt[0].mono || h.mpeg1 !== fmt[0].mpeg1) {
      throw new Error('chunks have different MP3 formats; request the same output_format for every chunk');
    }
  }
  return Buffer.concat(parts);
}

// Constant bitrate: duration = bytes x 8 / bitrate (bits per second).
export const cbrDuration = (bytes, bitrate = 128000) => (bytes * 8) / bitrate;
