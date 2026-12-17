// Synthetic MP3 pieces: MPEG-1 Layer III, 128 kbps, 44.1 kHz, joint stereo, no CRC.
// Header FF FB 90 64 -> frame length floor(144 * 128000 / 44100) = 417 bytes, 1152 samples.
export const FRAME_LEN = 417;

export function frame(fill = 0x55) {
  const b = Buffer.alloc(FRAME_LEN, fill);
  b.set([0xff, 0xfb, 0x90, 0x64], 0);
  return b;
}

export function infoFrame(tag = 'Info') {
  const b = frame(0);
  b.write(tag, 4 + 32, 'latin1'); // after the 32-byte side info of an MPEG-1 stereo frame
  return b;
}

export function id3v2(size = 64) {
  const b = Buffer.alloc(10 + size);
  b.write('ID3', 0, 'latin1');
  b[3] = 4;
  b[6] = (size >> 21) & 0x7f;
  b[7] = (size >> 14) & 0x7f;
  b[8] = (size >> 7) & 0x7f;
  b[9] = size & 0x7f;
  b.write('TIT2 fake title', 10, 'latin1');
  return b;
}

export function id3v1() {
  const b = Buffer.alloc(128);
  b.write('TAG', 0, 'latin1');
  return b;
}

// What an API response looks like: ID3v2 tag, Xing/Info frame, audio frames, ID3v1 tag.
export function fakeMp3(frames = 5, { tag = 'Info', fill = 0x55 } = {}) {
  return Buffer.concat([id3v2(), infoFrame(tag), ...Array.from({ length: frames }, () => frame(fill)), id3v1()]);
}
