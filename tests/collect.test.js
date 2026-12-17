import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeFixtureRepo } from './helpers/fixture.js';
import { collectRelease, collectWeek, collectPr, prNumbersFrom } from '../skills/ch-ch-changes/scripts/lib/collect.js';
import { verifyScript } from '../skills/ch-ch-changes/scripts/lib/verify.js';
import { gitRunner } from '../skills/ch-ch-changes/scripts/lib/util.js';
import { main } from '../skills/ch-ch-changes/scripts/cccc.js';

let repo;
before(() => { repo = makeFixtureRepo(); });

test('PR numbers come from squash and merge subjects only', () => {
  assert.deepEqual(prNumbersFrom('Fix flaky upload test (#212)'), [212]);
  assert.deepEqual(prNumbersFrom('Merge pull request #7 from a/b'), [7]);
  assert.deepEqual(prNumbersFrom('Fixes #12 in the parser'), []);
});

test('collect release reads the range between the two tags, no gh', () => {
  const f = collectRelease({ tag: 'v1.4.0', repo: 'acme/tiny-http', dir: repo.dir, git: gitRunner(repo.dir), gh: null });
  assert.equal(f.kind, 'release');
  assert.deepEqual(f.range, { from: 'v1.3.0', to: 'v1.4.0' });
  assert.equal(f.stats.commits, 47);
  assert.equal(f.stats.authors, 3);
  assert.equal(f.stats.prs, 4);
  assert.deepEqual(f.prs.map((p) => p.number), [205, 209, 212, 214]);
  assert.equal(f.release.notes, 'tiny-http 1.4.0: HTTP/2 behind a flag, streaming bodies, no more Node 16.');
  const flaky = f.commits.find((c) => c.prs.includes(212));
  assert.equal(flaky.sha, repo.shas[20]);
  assert.equal(flaky.author, 'Lin Okafor');
  assert.match(flaky.body, /raced the server shutdown/);
  assert.equal(f.slug, '2026-12-03-release-v1-4-0');
  assert.deepEqual(f.people.map((p) => p.name).sort(), ['Ada Park', 'Lin Okafor', 'Sam Rivera']);
  assert.ok(!JSON.stringify(f).includes('@example.com'), 'emails must not reach facts.json');
});

test('collect release enriches PRs and the release with gh when it can', () => {
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'release') return JSON.stringify({ tagName: 'v1.4.0', name: 'tiny-http 1.4', body: 'Notes from GitHub', url: 'https://github.com/acme/tiny-http/releases/tag/v1.4.0', publishedAt: '2026-12-03T12:00:00Z' });
    const n = Number(args[2]);
    if (n === 209) throw Object.assign(new Error('boom'), { stderr: 'GraphQL: Could not resolve' });
    return JSON.stringify({ number: n, title: `PR ${n} from gh`, author: { login: 'lin-o', name: 'Lin Okafor' }, url: `https://github.com/acme/tiny-http/pull/${n}`, additions: 10, deletions: 2, changedFiles: 1, labels: [{ name: 'bug' }], body: 'b' });
  };
  const f = collectRelease({ tag: 'v1.4.0', repo: 'acme/tiny-http', dir: repo.dir, git: gitRunner(repo.dir), gh });
  assert.ok(calls.every((c) => c.includes('--repo acme/tiny-http')));
  assert.equal(f.release.name, 'tiny-http 1.4');
  assert.equal(f.prs.find((p) => p.number === 212).author, 'lin-o');
  assert.equal(f.prs.find((p) => p.number === 209).source, 'commit'); // gh failed: falls back
  assert.equal(f.warnings.length, 1);
  assert.equal(f.people.find((p) => p.name === 'Lin Okafor').login, 'lin-o');
});

test('collect week --author me keeps only my commits', () => {
  const f = collectWeek({ repos: [repo.dir], author: 'me', since: '2026-11-30', until: '2026-12-31', repo: 'acme/tiny-http' });
  const mine = execFileSync('git', ['log', '--author=ada@example.com', '--format=%H'], { cwd: repo.dir, encoding: 'utf8' }).trim().split('\n');
  assert.equal(f.kind, 'week');
  assert.equal(f.stats.commits, mine.length);
  assert.ok(f.commits.every((c) => c.author === 'Ada Park'));
  assert.equal(f.slug, '2026-12-31-week-me');
});

test('collect week across two repos qualifies refs that collide', () => {
  const other = makeFixtureRepo(); // same history, so same SHAs and PR numbers
  const f = collectWeek({ repos: [repo.dir, other.dir], since: '2026-11-30', until: '2026-12-31' });
  assert.equal(f.repos.length, 2);
  assert.equal(f.stats.commits, 100);
  const [a] = f.repos.map((r) => r.name);
  const script = [
    'HOST_A: PR #212 fixed the flaky test. [refs: #212]',
    `HOST_B: PR #212 fixed the flaky test. [refs: ${a}#212]`,
  ].join('\n');
  const r = verifyScript(script, JSON.stringify(f));
  assert.equal(r.kept.length, 1);
  assert.match(r.dropped[0].reasons.join(), /ambiguous/);
});

test('collect pr maps gh pr view output', () => {
  const pr = {
    number: 212, title: 'Fix flaky upload test', body: 'Races no more.', author: { login: 'lin-o', name: 'Lin Okafor' },
    url: 'https://github.com/acme/tiny-http/pull/212', state: 'MERGED', createdAt: '2026-12-01T10:00:00Z', mergedAt: '2026-12-02T08:00:00Z',
    additions: 12, deletions: 3, changedFiles: 2, labels: [], baseRefName: 'main', headRefName: 'fix-flaky',
    commits: [{ oid: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', messageHeadline: 'Wait for server close', messageBody: '', authoredDate: '2026-12-01T11:00:00Z', authors: [{ login: 'lin-o', name: 'Lin Okafor' }] }],
    files: [{ path: 'test/upload.test.js', additions: 12, deletions: 3 }],
  };
  let args;
  const f = collectPr({ pr: 'https://github.com/acme/tiny-http/pull/212', dir: repo.dir, git: gitRunner(repo.dir), gh: (a) => { args = a; return JSON.stringify(pr); } });
  assert.ok(args.includes('--repo') && args.includes('acme/tiny-http') && args[2] === '212');
  assert.equal(f.kind, 'pr');
  assert.equal(f.slug, '2026-12-02-pr-212');
  assert.equal(f.commits[0].short, 'a1b2c3d');
  assert.equal(f.stats.insertions, 12);
  assert.deepEqual(f.people, [{ name: 'Lin Okafor', login: 'lin-o' }]);
});

test('cli collect writes episodes/<slug>/facts.json', async () => {
  const logs = [];
  await main(['collect', 'release', 'v1.4.0', '--repo', 'acme/tiny-http', '--no-gh'], { cwd: repo.dir, log: (s) => logs.push(s) });
  const p = join(repo.dir, 'episodes', '2026-12-03-release-v1-4-0', 'facts.json');
  assert.ok(existsSync(p));
  assert.equal(JSON.parse(readFileSync(p, 'utf8')).stats.commits, 47);
  assert.match(logs.join('\n'), /47 commits, 4 PRs, 3 authors/);
});
