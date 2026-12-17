import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render } from '../skills/ch-ch-changes/scripts/lib/render.js';
import { DEFAULT_VOICES } from '../skills/ch-ch-changes/scripts/lib/elevenlabs.js';
import { fakeMp3, FRAME_LEN } from './helpers/mp3.js';

const EX = new URL('../examples/tiny-http-v1.4.0/', import.meta.url).pathname;
const env = { ELEVENLABS_API_KEY: 'test-key-not-real' };
const quiet = () => {};

function workdir() {
  const d = mkdtempSync(join(tmpdir(), 'cccc-render-'));
  copyFileSync(join(EX, 'facts.json'), join(d, 'facts.json'));
  copyFileSync(join(EX, 'script.verified.md'), join(d, 'script.verified.md'));
  return d;
}

function mockFetch(frames = 5) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    return new Response(fakeMp3(frames), { status: 200, headers: { 'content-type': 'audio/mpeg', 'request-id': `req-${calls.length}` } });
  };
  return { calls, fetchImpl };
}

test('dry run prints characters and cost and never calls the API', async () => {
  const d = workdir();
  const logs = [];
  const { calls, fetchImpl } = mockFetch();
  const r = await render(join(d, 'script.verified.md'), { dryRun: true, env: {}, fetchImpl, log: (s) => logs.push(s) });
  assert.equal(calls.length, 0);
  assert.ok(r.plan.characters > 500);
  assert.ok(Math.abs(r.plan.estimatedUsd - (r.plan.characters / 1000) * 0.08) < 1e-9);
  assert.match(logs[0], /1 request, [\d,]+ characters, about \d+ s, estimated \$0\.0\d/);
  assert.ok(!existsSync(join(d, 'episode.mp3')));
});

test('a 4-minute script costs about $0.29', async () => {
  const d = workdir();
  const line = 'HOST_A: This line has exactly sixty characters of filler text, okay? [refs: none]';
  const lines = Array.from({ length: 60 }, (_, i) => line.replace('HOST_A', i % 2 ? 'HOST_B' : 'HOST_A'));
  writeFileSync(join(d, 'long.md'), lines.join('\n'));
  const r = await render(join(d, 'long.md'), { dryRun: true, unverified: true, env: {}, log: quiet });
  assert.equal(r.plan.characters, 3600);
  assert.equal(r.plan.estimatedUsd.toFixed(2), '0.29');
  assert.equal(r.plan.chunks.length, 2);
  assert.equal(Math.round(r.plan.seconds), 240);
});

test('render calls Text to Dialogue, joins the chunks, writes mp3, transcript and episode.json', async () => {
  const d = workdir();
  const line = 'HOST_A: This line has exactly sixty characters of filler text, okay? [refs: none]';
  const extra = Array.from({ length: 40 }, (_, i) => line.replace('HOST_A', i % 2 ? 'HOST_B' : 'HOST_A'));
  writeFileSync(join(d, 'script.verified.md'), `${readFileSync(join(d, 'script.verified.md'), 'utf8')}${extra.join('\n')}\n`);
  const { calls, fetchImpl } = mockFetch(5);
  const r = await render(join(d, 'script.verified.md'), { env, fetchImpl, log: quiet, now: new Date('2026-12-17T08:00:00Z') });
  assert.equal(calls.length, 2);
  for (const c of calls) {
    assert.equal(c.url, 'https://api.elevenlabs.io/v1/text-to-dialogue?output_format=mp3_44100_128');
    assert.equal(c.init.method, 'POST');
    assert.equal(c.init.headers['xi-api-key'], 'test-key-not-real');
    assert.equal(c.body.model_id, 'eleven_v3');
    assert.equal(c.body.seed, 4242);
    assert.equal(c.body.previous_request_ids, undefined, 'no request stitching with eleven_v3');
    const chars = c.body.inputs.reduce((s, x) => s + x.text.length, 0);
    assert.ok(chars <= 2000);
    assert.ok(c.body.inputs.every((x) => Object.keys(x).join() === 'text,voice_id'));
    assert.ok(!c.body.inputs.some((x) => x.text.includes('[refs')));
  }
  assert.equal(calls[0].body.inputs[0].voice_id, DEFAULT_VOICES.HOST_A);
  assert.equal(calls[0].body.inputs[1].voice_id, DEFAULT_VOICES.HOST_B);
  const mp3 = readFileSync(join(d, 'episode.mp3'));
  assert.equal(mp3.length, 10 * FRAME_LEN);
  assert.equal(mp3.indexOf('ID3'), -1);
  const ep = JSON.parse(readFileSync(join(d, 'episode.json'), 'utf8'));
  assert.equal(ep.bytes, mp3.length);
  assert.equal(ep.duration_seconds, Math.round((10 * 1152) / 44100));
  assert.equal(ep.published_at, '2026-12-17T08:00:00.000Z');
  assert.equal(ep.dropped_lines, 3);
  const html = readFileSync(join(d, 'transcript.html'), 'utf8');
  const flaky = JSON.parse(readFileSync(join(d, 'facts.json'), 'utf8')).commits.find((c) => c.prs.includes(212));
  assert.ok(html.includes(`https://github.com/acme/tiny-http/commit/${flaky.sha}`));
  assert.ok(html.includes('https://github.com/acme/tiny-http/pull/212'));
  assert.ok(html.includes('https://github.com/acme/tiny-http/releases/tag/v1.4.0'));
  assert.match(html, /3 lines failed the check/);
  assert.equal(r.episode.slug, '2026-12-03-release-v1-4-0');
});

test('--stitch sends previous request ids, but only for models that support it', async () => {
  const d = workdir();
  const line = 'HOST_A: This line has exactly sixty characters of filler text, okay? [refs: none]';
  writeFileSync(join(d, 'long.md'), Array.from({ length: 70 }, () => line).join('\n'));
  const { calls, fetchImpl } = mockFetch(1);
  await render(join(d, 'long.md'), { unverified: true, stitch: true, model: 'eleven_multilingual_v2', env, fetchImpl, log: quiet, maxUsd: 5 });
  assert.equal(calls[0].body.previous_request_ids, undefined);
  assert.deepEqual(calls[1].body.previous_request_ids, ['req-1']);
  assert.deepEqual(calls[2].body.previous_request_ids, ['req-1', 'req-2']);
});

test('voices come from flags, then env, then config, then defaults', async () => {
  const d = workdir();
  const { calls, fetchImpl } = mockFetch(1);
  await render(join(d, 'script.verified.md'), { env: { ...env, CCCC_VOICE_B: 'envB' }, voiceA: 'flagA', fetchImpl, log: quiet });
  const ids = new Set(calls[0].body.inputs.map((x) => x.voice_id));
  assert.deepEqual([...ids].sort(), ['envB', 'flagA']);
});

test('refuses to spend more than --max-usd', async () => {
  const d = workdir();
  const { calls, fetchImpl } = mockFetch();
  await assert.rejects(render(join(d, 'script.verified.md'), { env, fetchImpl, log: quiet, maxUsd: 0.01 }), /over the \$0\.01 limit/);
  assert.equal(calls.length, 0);
});

test('needs a key, a verified script and unchanged facts', async () => {
  const d = workdir();
  await assert.rejects(render(join(d, 'script.verified.md'), { env: {}, log: quiet }), /ELEVENLABS_API_KEY/);
  copyFileSync(join(EX, 'script.md'), join(d, 'script.md'));
  await assert.rejects(render(join(d, 'script.md'), { env, log: quiet }), /has not been through verify/);
  writeFileSync(join(d, 'facts.json'), readFileSync(join(d, 'facts.json'), 'utf8').replace('"commits": 47', '"commits": 470'));
  await assert.rejects(render(join(d, 'script.verified.md'), { env, log: quiet }), /facts.json changed after verify/);
});

test('API errors surface with the status and are not retried (no double billing)', async () => {
  const d = workdir();
  let n = 0;
  const fetchImpl = async () => { n++; return new Response('{"detail":"quota_exceeded"}', { status: 401 }); };
  await assert.rejects(render(join(d, 'script.verified.md'), { env, fetchImpl, log: quiet }), /HTTP 401 .*quota_exceeded/);
  assert.equal(n, 1);
});

test('429 is retried after a pause', async () => {
  const d = workdir();
  let n = 0;
  const fetchImpl = async () => (++n === 1 ? new Response('slow down', { status: 429 }) : new Response(fakeMp3(2), { status: 200 }));
  await render(join(d, 'script.verified.md'), { env, fetchImpl, sleep: async () => {}, log: quiet });
  assert.equal(n, 2);
});

test('studio engine: create podcast, poll, stream the latest snapshot', async () => {
  const d = workdir();
  const calls = [];
  let polls = 0;
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (url.endsWith('/v1/studio/podcasts')) return json({ project: { project_id: 'p1', state: 'creating' } });
    if (url.endsWith('/v1/studio/projects/p1')) return json(++polls < 3 ? { state: 'converting', can_be_downloaded: false } : { state: 'default', can_be_downloaded: true });
    if (url.endsWith('/snapshots')) return json({ snapshots: [{ project_snapshot_id: 's1', created_at_unix: 1 }, { project_snapshot_id: 's2', created_at_unix: 2 }] });
    if (url.endsWith('/snapshots/s2/stream')) return new Response(fakeMp3(3), { status: 200 });
    return new Response('not found', { status: 404 });
  };
  await render(join(d, 'script.verified.md'), { engine: 'studio', env, fetchImpl, sleep: async () => {}, log: quiet });
  const create = calls[0].body;
  assert.equal(create.mode.type, 'conversation');
  assert.equal(create.mode.conversation.host_voice_id, DEFAULT_VOICES.HOST_A);
  assert.equal(create.source.type, 'text');
  assert.match(create.source.text, /Hype: /);
  assert.equal(create.duration_scale, 'default');
  assert.equal(polls, 3);
  assert.deepEqual(calls.at(-1).body, { convert_to_mpeg: true });
  assert.match(readFileSync(join(d, 'transcript.html'), 'utf8'), /writes its own script/);
  assert.equal(JSON.parse(readFileSync(join(d, 'episode.json'), 'utf8')).engine, 'studio');
});
