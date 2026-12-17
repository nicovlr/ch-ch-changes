// transcript.html: every line, who said it, and links to the commits and PRs it cites.
import { escapeHtml, isGithubSlug } from './util.js';
import { resolveRef } from './verify.js';

export function refLink(index, ref) {
  const hit = resolveRef(index, ref);
  if (hit.error || hit.kind === 'none') return null;
  const repo = hit.entity.repo || index.facts.repos?.[0]?.name;
  const gh = isGithubSlug(repo) ? `https://github.com/${repo}` : null;
  if (hit.kind === 'commit') return { label: hit.entity.short || hit.entity.sha.slice(0, 7), title: hit.entity.subject, href: gh && `${gh}/commit/${hit.entity.sha}` };
  if (hit.kind === 'pr') return { label: `#${hit.entity.number}`, title: hit.entity.title, href: hit.entity.url || (gh && `${gh}/pull/${hit.entity.number}`) };
  return { label: ref, title: hit.entity.name || ref, href: hit.entity.url || (gh && `${gh}/releases/tag/${encodeURIComponent(ref)}`) };
}

const PAGE_CSS = `body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1b1b1f;background:#fbfaf7}
h1{font-size:1.5rem;margin-bottom:.25rem}.meta{color:#666;font-size:.9rem}audio{width:100%;margin:1rem 0}
.line{margin:.9rem 0}.who{font-weight:600;margin-right:.4rem}.HOST_A .who{color:#b5530a}.HOST_B .who{color:#0f7a72}
.tag{color:#888;font-style:italic}.refs{font-size:.85rem;margin-left:.3rem}.refs a,.refs span{font-family:ui-monospace,monospace;margin-right:.35rem}
.note{border-left:3px solid #ccc;padding:.4rem .8rem;color:#555;font-size:.9rem}a{color:#1d4ed8}`;

export function transcriptHtml({ title, facts, index, lines, hostNames, engine = 'dialogue', audioSrc = 'episode.mp3', dropped = 0 }) {
  const body = lines.map((l) => {
    const text = escapeHtml(l.text).replace(/\[([^\]]*)\]/g, '<span class="tag">[$1]</span>');
    const refs = l.refs.map((r) => {
      const link = refLink(index, r);
      if (!link) return '';
      return link.href
        ? `<a href="${escapeHtml(link.href)}" title="${escapeHtml(link.title || '')}">${escapeHtml(link.label)}</a>`
        : `<span title="${escapeHtml(link.title || '')}">${escapeHtml(link.label)}</span>`;
    }).join('');
    return `<p class="line ${l.speaker}"><span class="who">${escapeHtml(hostNames[l.speaker] || l.speaker)}</span> ${text}${refs ? `<span class="refs">${refs}</span>` : ''}</p>`;
  }).join('\n');
  const repos = (facts.repos || []).map((r) => (r.url ? `<a href="${escapeHtml(r.url)}">${escapeHtml(r.name)}</a>` : escapeHtml(r.name))).join(', ');
  const note = engine === 'studio'
    ? '<p class="note">Audio made with ElevenLabs Studio, which writes its own script from these notes. The audio may say things that are not below. Only the notes were checked against git.</p>'
    : `<p class="note">Every line was checked against facts collected from git before it was voiced. ${dropped} line${dropped === 1 ? '' : 's'} failed the check and ${dropped === 1 ? 'was' : 'were'} cut. Links go to the cited commits and pull requests.</p>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>${PAGE_CSS}</style></head>
<body><h1>${escapeHtml(title)}</h1><p class="meta">${repos}</p>
<audio controls preload="none" src="${escapeHtml(audioSrc)}"></audio>
${note}
${body}
<p class="meta">Made with ch-ch-changes. Voices by ElevenLabs.</p>
</body></html>
`;
}
