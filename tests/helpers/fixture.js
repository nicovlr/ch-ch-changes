// Builds a small, deterministic git repo: tags v1.3.0 and v1.4.0, 47 commits between them,
// a few with PR numbers in the subject. Same input -> same SHAs, so examples/ stays stable.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const AUTHORS = {
  ada: ['Ada Park', 'ada@example.com'],
  lin: ['Lin Okafor', 'lin@example.com'],
  sam: ['Sam Rivera', 'sam@example.com'],
};
const ROUTINE = [
  ['Tidy router', 'src/router.js'],
  ['Refactor header parsing', 'src/headers.js'],
  ['Update docs', 'docs/guide.md'],
  ['Add keep-alive test', 'test/keepalive.test.js'],
  ['Clean up error messages', 'src/errors.js'],
  ['Rename internal helper', 'src/util.js'],
  ['Fix typo in README', 'README.md'],
];
const SPECIAL = {
  3: ['ada', 'Add HTTP/2 support (#205)', 'src/http2.js', 'Behind a flag for now.'],
  10: ['sam', 'Drop Node 16 support (#209)', 'package.json', ''],
  20: ['lin', 'Fix flaky upload test (#212)', 'test/upload.test.js', 'The test raced the server shutdown. It failed about one run in twenty.'],
  30: ['ada', 'Stream large bodies instead of buffering (#214)', 'src/body.js', ''],
};

export function makeFixtureRepo(dir = mkdtempSync(join(tmpdir(), 'cccc-fixture-'))) {
  const git = (args, env = {}) => execFileSync('git', args, {
    cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...env },
  });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.name', 'Ada Park']);
  git(['config', 'user.email', 'ada@example.com']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'tag.gpgsign', 'false']);
  let n = 0;
  const commit = (who, subject, file, body = '') => {
    n++;
    const date = new Date(Date.UTC(2026, 11, 1, 9) + n * 3600_000).toISOString();
    const [name, email] = AUTHORS[who];
    const path = join(dir, file);
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `change ${n}\n`.repeat((n % 4) + 1));
    git(['add', '-A']);
    git(['commit', '-q', '-m', subject, ...(body ? ['-m', body] : [])], {
      GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date,
      GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date,
    });
    return git(['rev-parse', 'HEAD']).trim();
  };
  const tag = (name, msg) => {
    const date = new Date(Date.UTC(2026, 11, 1, 9) + n * 3600_000 + 60_000).toISOString();
    git(['tag', '-a', name, '-m', msg], { GIT_COMMITTER_NAME: 'Ada Park', GIT_COMMITTER_EMAIL: 'ada@example.com', GIT_COMMITTER_DATE: date });
  };
  commit('ada', 'Initial server', 'src/server.js');
  commit('ada', 'Add router', 'src/router.js');
  commit('sam', 'Add CI workflow', '.github/workflows/ci.yml');
  tag('v1.3.0', 'tiny-http 1.3.0');
  const shas = {};
  const who = ['ada', 'lin', 'sam'];
  for (let i = 1; i <= 47; i++) {
    const s = SPECIAL[i];
    if (s) shas[i] = commit(s[0], s[1], s[2], s[3]);
    else {
      const [subject, file] = ROUTINE[i % ROUTINE.length];
      shas[i] = commit(who[i % 3], subject, file);
    }
  }
  tag('v1.4.0', 'tiny-http 1.4.0: HTTP/2 behind a flag, streaming bodies, no more Node 16.');
  return { dir, shas, git };
}
