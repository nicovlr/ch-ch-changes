// Splits a script into Text to Dialogue requests.
// ElevenLabs: "keep the total character count across all inputs[].text values at or below
// 2,000 characters per request" (https://elevenlabs.io/docs/api-reference/text-to-dialogue/convert).
// Chunks break at speaker turns; a single turn longer than the limit breaks at sentences.
import { spokenText } from './script.js';

export const MAX_CHARS = 2000;

export function splitLongText(text, max = MAX_CHARS) {
  if (text.length <= max) return [text];
  const parts = [];
  let cur = '';
  const pieces = text.split(/(?<=[.!?…])\s+/);
  for (const piece of pieces) {
    const words = piece.length > max ? piece.split(/\s+/) : [piece];
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length <= max) cur = next;
      else {
        if (cur) parts.push(cur);
        cur = w.length > max ? w.slice(0, max) : w;
      }
    }
  }
  if (cur) parts.push(cur);
  return parts;
}

export function toTurns(lines, voices) {
  const turns = [];
  for (const l of lines) {
    const voice_id = voices[l.speaker];
    if (!voice_id) throw new Error(`no voice for speaker ${l.speaker}`);
    for (const text of splitLongText(spokenText(l.text))) turns.push({ speaker: l.speaker, text, voice_id });
  }
  return turns;
}

export function chunkTurns(turns, max = MAX_CHARS) {
  const chunks = [];
  let cur = [];
  let size = 0;
  for (const t of turns) {
    if (cur.length && size + t.text.length > max) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(t);
    size += t.text.length;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

export const countChars = (turns) => turns.reduce((s, t) => s + t.text.length, 0);
