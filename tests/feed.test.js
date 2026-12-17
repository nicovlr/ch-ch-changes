import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publish, pagesUrl, makeCoverPng, buildFeedXml } from '../skills/ch-ch-changes/scripts/lib/feed.js';
import { assertWellFormed } from './helpers/xml.js';
import { fakeMp3 } from './helpers/mp3.js';

function episode(root, slug, publishedAt, title) {
  const dir = join(root, 'episodes', slug);
  mkdirSync(dir, { recursive: true });
  const mp3 = fakeMp3(20);
  writeFileSync(join(dir, 'episode.mp3'), mp3);
  writeFileSync(join(dir, 'transcript.html'), '<!doctype html><p>hi</p>');
  writeFileSync(join(dir, 'episode.json'), JSON.stringify({
    schema: 1, slug, title, kind: 'release', repos: [{ name: 'acme/tiny-http', url: 'https://github.com/acme/tiny-http' }],
    published_at: publishedAt, bytes: mp3.length, duration_seconds: 245, summary: '47 commits & a fixed flaky test <finally>.',
  }));
  return mp3.length;
}

test('builds a well-formed RSS 2.0 feed with iTunes and Podcasting 2.0 tags', () => {
  const root = mkdtempSync(join(tmpdir(), 'cccc-feed-'));
  const bytes = episode(root, '2026-12-03-release-v1-4-0', '2026-12-03T12:00:00.000Z', 'Release v1.4.0');
  episode(root, '2026-12-10-week-me', '2026-12-10T12:00:00.000Z', 'Ep. 7: My week & more');
  const { episodes } = publish({ episodesDir: join(root, 'episodes'), docsDir: join(root, 'docs'), baseUrl: 'https://acme.github.io/tiny-http', log: () => {} });
  assert.equal(episodes.length, 2);
  const xml = readFileSync(join(root, 'docs', 'feed.xml'), 'utf8');
  assertWellFormed(xml);
  for (const ns of ['xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"', 'xmlns:podcast="https://podcastindex.org/namespace/1.0"', 'xmlns:atom="http://www.w3.org/2005/Atom"']) assert.ok(xml.includes(ns), ns);
  for (const tag of ['<title>', '<link>', '<description>', '<language>', '<itunes:author>', '<itunes:image href="https://acme.github.io/tiny-http/cover.png"/>',
    '<itunes:category text="Technology"/>', '<itunes:explicit>false</itunes:explicit>', 'rel="self"']) assert.ok(xml.includes(tag), tag);
  const items = xml.split('<item>').slice(1);
  assert.equal(items.length, 2);
  assert.match(items[0], /<title>Ep\. 2: My week &amp; more<\/title>/, 'newest first, numbered by date');
  const first = items[1];
  assert.ok(first.includes(`<enclosure url="https://acme.github.io/tiny-http/episodes/2026-12-03-release-v1-4-0/episode.mp3" length="${bytes}" type="audio/mpeg"/>`));
  assert.ok(first.includes('<guid isPermaLink="false">ch-ch-changes:acme/tiny-http:2026-12-03-release-v1-4-0</guid>'));
  assert.ok(first.includes('<pubDate>Thu, 03 Dec 2026 12:00:00 GMT</pubDate>'));
  assert.ok(first.includes('<itunes:duration>00:04:05</itunes:duration>'));
  assert.ok(first.includes('<podcast:transcript url="https://acme.github.io/tiny-http/episodes/2026-12-03-release-v1-4-0/transcript.html" type="text/html"/>'));
  assert.ok(first.includes('47 commits &amp; a fixed flaky test &lt;finally&gt;.'));
  assert.ok(existsSync(join(root, 'docs', 'episodes', '2026-12-03-release-v1-4-0', 'episode.mp3')));
  const index = readFileSync(join(root, 'docs', 'index.html'), 'utf8');
  assert.ok(index.includes('https://acme.github.io/tiny-http/feed.xml'));
  assert.ok(index.includes('episodes/2026-12-10-week-me/episode.mp3'));
  assert.ok(existsSync(join(root, 'docs', '.nojekyll')));
});

test('docs/ keeps old episodes when episodes/ is gone', () => {
  const root = mkdtempSync(join(tmpdir(), 'cccc-feed-'));
  episode(root, 'a', '2026-12-01T00:00:00.000Z', 'A');
  publish({ episodesDir: join(root, 'episodes'), docsDir: join(root, 'docs'), baseUrl: 'https://x.github.io/y/', log: () => {} });
  rmSync(join(root, 'episodes'), { recursive: true });
  episode(root, 'b', '2026-12-08T00:00:00.000Z', 'B');
  const { episodes } = publish({ episodesDir: join(root, 'episodes'), docsDir: join(root, 'docs'), baseUrl: 'https://x.github.io/y/', log: () => {} });
  assert.deepEqual(episodes.map((e) => `${e.number}:${e.slug}`), ['1:a', '2:b']);
});

test('the generated cover is a 1400 x 1400 PNG', () => {
  const png = makeCoverPng(1400);
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(png.toString('latin1', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), 1400);
  assert.equal(png.readUInt32BE(20), 1400);
  assert.ok(png.length < 200_000);
});

test('an empty feed is still valid XML', () => {
  assertWellFormed(buildFeedXml({ channel: { baseUrl: 'https://a.github.io/b/', title: 'T', description: 'D', language: 'en', author: 'a', image: 'https://a.github.io/b/cover.png', category: 'Technology' }, episodes: [] }));
});

test('GitHub Pages URLs', () => {
  assert.equal(pagesUrl('Acme/tiny-http'), 'https://acme.github.io/tiny-http/');
  assert.equal(pagesUrl('acme/acme.github.io'), 'https://acme.github.io/');
  assert.equal(pagesUrl('nope'), null);
});

test('feed needs a base URL', () => {
  assert.throws(() => publish({ episodesDir: 'nowhere', docsDir: mkdtempSync(join(tmpdir(), 'cccc-feed-')), log: () => {} }), /base URL/);
});
