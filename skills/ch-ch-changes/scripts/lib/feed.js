// feed: copies rendered episodes into docs/ and rebuilds docs/feed.xml and docs/index.html.
// RSS 2.0 + the itunes namespace Apple reads (https://podcasters.apple.com/support/823-podcast-requirements)
// + Podcasting 2.0 podcast:transcript (https://podcastindex.org/namespace/1.0#transcript).
// docs/episodes/<slug>/episode.json is the source of truth, so old episodes survive even
// when episodes/ is not committed.
import { existsSync, mkdirSync, readdirSync, copyFileSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { escapeXml, escapeHtml, hms, parseRepoSlug } from './util.js';

const COPY = ['episode.mp3', 'transcript.html', 'episode.json', 'facts.json', 'script.verified.md'];
const PAGES_LIMIT = 1024 ** 3; // GitHub Pages: published sites may be no larger than 1 GB

export function pagesUrl(slug) {
  const m = String(slug || '').match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m) return null;
  const owner = m[1].toLowerCase();
  return m[2].toLowerCase() === `${owner}.github.io` ? `https://${owner}.github.io/` : `https://${owner}.github.io/${m[2]}/`;
}

export function defaultBaseUrl({ env = process.env, git } = {}) {
  if (env.CCCC_BASE_URL) return env.CCCC_BASE_URL;
  if (env.GITHUB_REPOSITORY) return pagesUrl(env.GITHUB_REPOSITORY);
  if (git) {
    try { return pagesUrl(parseRepoSlug(git(['remote', 'get-url', 'origin']))); } catch { /* no remote */ }
  }
  return null;
}

// ---------- cover art: a 1400x1400 PNG drawn with zlib only ----------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

// A dark square, a red ON AIR dot and a waveform whose bars switch color every few
// bars, like two people taking turns. Apple wants 1400 to 3000 px square artwork.
export function makeCoverPng(size = 1400) {
  const bg = [20, 17, 15];
  const hostA = [245, 166, 35];
  const hostB = [46, 196, 182];
  const red = [229, 72, 77];
  const bars = 40;
  const margin = Math.round(size * 0.1);
  const inner = size - 2 * margin;
  const slot = inner / bars;
  const barW = Math.max(2, Math.round(slot * 0.6));
  const heights = Array.from({ length: bars }, (_, i) => 0.12 + 0.78 * Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.37)));
  const colors = Array.from({ length: bars }, (_, i) => (Math.floor(i / 5) % 2 ? hostB : hostA));
  const dot = { x: margin + Math.round(size * 0.03), y: margin + Math.round(size * 0.03), r: Math.round(size * 0.03) };
  const row = size * 3 + 1;
  const raw = Buffer.alloc(row * size);
  const mid = size / 2;
  for (let y = 0; y < size; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < size; x++) {
      let c = bg;
      const k = Math.floor((x - margin) / slot);
      const off = x - margin - k * slot - (slot - barW) / 2;
      if (k >= 0 && k < bars && off >= 0 && off < barW && Math.abs(y - mid) <= heights[k] * inner * 0.3) c = colors[k];
      if ((x - dot.x) ** 2 + (y - dot.y) ** 2 <= dot.r ** 2) c = red;
      const o = y * row + 1 + x * 3;
      raw[o] = c[0];
      raw[o + 1] = c[1];
      raw[o + 2] = c[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- feed ----------
// Episode numbers come from the feed's order, so drop any number the script title carried.
export const bareTitle = (t) => String(t || '').replace(/^\s*(ep\.?|episode)\s*\d+\s*[:.\-]\s*/i, '');
const enc = (slug) => slug.split('/').map(encodeURIComponent).join('/');

export function buildFeedXml({ channel, episodes }) {
  const base = channel.baseUrl;
  const items = [...episodes].reverse().map((e) => {
    const dir = `${base}episodes/${enc(e.slug)}/`;
    const desc = `${e.summary || ''}\n\nTranscript with links to every cited commit: ${dir}transcript.html`;
    return `    <item>
      <title>${escapeXml(`Ep. ${e.number}: ${bareTitle(e.title)}`)}</title>
      <description>${escapeXml(desc)}</description>
      <link>${escapeXml(`${dir}transcript.html`)}</link>
      <guid isPermaLink="false">${escapeXml(`ch-ch-changes:${(e.repos?.[0]?.name) || 'repo'}:${e.slug}`)}</guid>
      <pubDate>${new Date(e.published_at).toUTCString()}</pubDate>
      <enclosure url="${escapeXml(`${dir}episode.mp3`)}" length="${e.bytes}" type="audio/mpeg"/>
      <itunes:duration>${hms(e.duration_seconds)}</itunes:duration>
      <itunes:episode>${e.number}</itunes:episode>
      <itunes:episodeType>full</itunes:episodeType>
      <itunes:explicit>${channel.explicit ? 'true' : 'false'}</itunes:explicit>
      <podcast:transcript url="${escapeXml(`${dir}transcript.html`)}" type="text/html"/>
    </item>`;
  }).join('\n');
  const owner = channel.email
    ? `\n    <itunes:owner><itunes:name>${escapeXml(channel.author)}</itunes:name><itunes:email>${escapeXml(channel.email)}</itunes:email></itunes:owner>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(channel.title)}</title>
    <link>${escapeXml(base)}</link>
    <atom:link href="${escapeXml(`${base}feed.xml`)}" rel="self" type="application/rss+xml"/>
    <description>${escapeXml(channel.description)}</description>
    <language>${escapeXml(channel.language)}</language>
    <generator>ch-ch-changes</generator>
    <lastBuildDate>${(channel.now || new Date()).toUTCString()}</lastBuildDate>
    <image><url>${escapeXml(channel.image)}</url><title>${escapeXml(channel.title)}</title><link>${escapeXml(base)}</link></image>
    <itunes:author>${escapeXml(channel.author)}</itunes:author>${owner}
    <itunes:image href="${escapeXml(channel.image)}"/>
    <itunes:category text="${escapeXml(channel.category)}"/>
    <itunes:explicit>${channel.explicit ? 'true' : 'false'}</itunes:explicit>
    <itunes:type>episodic</itunes:type>
${items}
  </channel>
</rss>
`;
}

export function buildIndexHtml({ channel, episodes }) {
  const feedUrl = `${channel.baseUrl}feed.xml`;
  const list = [...episodes].reverse().map((e) => {
    const dir = `episodes/${enc(e.slug)}/`;
    const date = new Date(e.published_at).toISOString().slice(0, 10);
    return `<article><h2>Ep. ${e.number}: ${escapeHtml(bareTitle(e.title))}</h2>
<p class="meta">${date} · ${hms(e.duration_seconds).replace(/^00:/, '')} · <a href="${dir}transcript.html">transcript with commit links</a></p>
<audio controls preload="none" src="${dir}episode.mp3"></audio></article>`;
  }).join('\n');
  return `<!doctype html>
<html lang="${escapeHtml(channel.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(channel.title)}</title>
<link rel="alternate" type="application/rss+xml" title="${escapeHtml(channel.title)}" href="${escapeHtml(feedUrl)}">
<style>body{font:16px/1.55 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;background:#14110f;color:#eee}
a{color:#f5a623}h1{margin-bottom:.2rem}.meta{color:#aaa;font-size:.9rem}audio{width:100%}article{margin:2rem 0}
code{background:#2a2522;padding:.15rem .4rem;border-radius:4px;word-break:break-all}img{width:120px;height:120px;border-radius:8px}</style></head>
<body><img src="${escapeHtml(channel.image)}" alt="">
<h1>${escapeHtml(channel.title)}</h1><p>${escapeHtml(channel.description)}</p>
<p>Subscribe: paste <code>${escapeHtml(feedUrl)}</code> into your podcast app ("Follow a show by URL").</p>
${list || '<p>No episodes yet.</p>'}
<p class="meta">Made with ch-ch-changes. Voices by ElevenLabs.</p>
</body></html>
`;
}

function dirSize(p) {
  let total = 0;
  for (const name of readdirSync(p)) {
    const f = join(p, name);
    const s = statSync(f);
    total += s.isDirectory() ? dirSize(f) : s.size;
  }
  return total;
}

export function publish({ episodesDir = 'episodes', docsDir = 'docs', baseUrl, title, description, author, email, image,
  category = 'Technology', language = 'en', explicit = false, log = console.log, now = new Date() }) {
  if (!baseUrl) throw new Error('no base URL: pass --base-url https://<owner>.github.io/<repo>/ (or set CCCC_BASE_URL)');
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const outEpisodes = join(docsDir, 'episodes');
  mkdirSync(outEpisodes, { recursive: true });
  let copied = 0;
  if (existsSync(episodesDir)) {
    for (const slug of readdirSync(episodesDir)) {
      const src = join(episodesDir, slug);
      if (!existsSync(join(src, 'episode.json')) || !existsSync(join(src, 'episode.mp3'))) continue;
      const dst = join(outEpisodes, slug);
      mkdirSync(dst, { recursive: true });
      for (const f of COPY) if (existsSync(join(src, f))) copyFileSync(join(src, f), join(dst, f));
      copied++;
    }
  }
  const episodes = readdirSync(outEpisodes)
    .filter((slug) => existsSync(join(outEpisodes, slug, 'episode.json')))
    .map((slug) => ({ ...JSON.parse(readFileSync(join(outEpisodes, slug, 'episode.json'), 'utf8')), slug }))
    .sort((a, b) => a.published_at.localeCompare(b.published_at) || a.slug.localeCompare(b.slug))
    .map((e, i) => ({ ...e, number: i + 1 }));
  const repo = episodes.at(-1)?.repos?.[0]?.name || 'your repo';
  let imageUrl = image;
  if (!imageUrl) {
    const cover = join(docsDir, 'cover.png');
    if (!existsSync(cover)) writeFileSync(cover, makeCoverPng(1400));
    imageUrl = `${base}cover.png`;
  } else if (!/^https?:\/\//.test(imageUrl)) imageUrl = `${base}${imageUrl.replace(/^\.?\//, '')}`;
  const channel = {
    baseUrl: base,
    title: title || `${repo.split('/').pop()}: the changes`,
    description: description || `A two-host show about what changed in ${repo}. Written from git history; every line links to a commit or pull request.`,
    author: author || repo.split('/')[0],
    email,
    image: imageUrl,
    category,
    language,
    explicit,
    now,
  };
  writeFileSync(join(docsDir, 'feed.xml'), buildFeedXml({ channel, episodes }));
  writeFileSync(join(docsDir, 'index.html'), buildIndexHtml({ channel, episodes }));
  if (!existsSync(join(docsDir, '.nojekyll'))) writeFileSync(join(docsDir, '.nojekyll'), '');
  const size = dirSize(docsDir);
  if (size > PAGES_LIMIT * 0.8) log(`Warning: ${docsDir}/ is ${(size / 1e6).toFixed(0)} MB. GitHub Pages sites are limited to 1 GB. Remove old episodes.`);
  log(`Feed: ${episodes.length} episode${episodes.length === 1 ? '' : 's'} (${copied} copied from ${episodesDir}/). ${base}feed.xml`);
  return { episodes, channel, size };
}
