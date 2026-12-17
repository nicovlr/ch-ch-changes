// Script format, one spoken line per markdown line:
//   HOST_A: 47 commits went into v1.4.0. [refs: v1.4.0]
//   HOST_B: [laughs] And someone fixed the flaky test? [refs: #212, 3f2a9c1]
// "# Title" lines are kept as the episode title. Everything else is ignored.

export const SPEAKERS = ['HOST_A', 'HOST_B'];
const LINE_RE = /^\s*([A-Z][A-Z0-9_]*)\s*:\s*(.+?)\s*$/;
const REFS_RE = /\[\s*refs?\s*:\s*([^\]]*)\]/gi;
export const MARKER_RE = /^<!--\s*ch-ch-changes verified (.*?)-->\s*$/;

export function parseScript(text) {
  const lines = [];
  let title = null;
  let marker = null;
  text.split(/\r?\n/).forEach((raw, i) => {
    const m = raw.match(MARKER_RE);
    if (m) {
      marker = Object.fromEntries(m[1].trim().split(/\s+/).map((kv) => kv.split('=')));
      return;
    }
    const h = raw.match(/^#\s+(.+?)\s*$/);
    if (h) { if (!title) title = h[1]; return; }
    const l = raw.match(LINE_RE);
    if (!l) return;
    const refs = [];
    let hasRefsTag = false;
    const body = l[2].replace(REFS_RE, (_, list) => {
      hasRefsTag = true;
      for (const r of list.split(/[,\s]+/)) if (r.trim()) refs.push(r.trim());
      return ' ';
    }).replace(/\s+/g, ' ').trim();
    lines.push({ lineNo: i + 1, speaker: l[1], text: body, refs, hasRefsTag, raw: raw.trim() });
  });
  return { title, marker, lines };
}

// Audio tags such as [laughs] or [excited] are delivery hints for eleven_v3.
export function stripAudioTags(text) {
  return text.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// What is sent to the voice model: tags kept, "#212" spoken as "number 212", "@ada" as "ada".
export function spokenText(text) {
  return text
    .replace(/(^|[\s(])#(\d+)\b/g, '$1number $2')
    .replace(/(^|[\s(])@([\w-]+)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatLine({ speaker, text, refs }) {
  return `${speaker}: ${text}${refs.length ? ` [refs: ${refs.join(', ')}]` : ''}`;
}
