// test/git-spawn-caches.test.mjs — the caches that keep git process spawns off the UI server's request paths
// (Windows: each git call blocks the event loop for ~100 ms). isGitRepo's marker memo and its async priming,
// canonicalProjectRoot with no repository above, the git-guard listing shared by concurrent calls, the History
// ref snapshot reused across requests, and cliReady's memo. Each cache is shown to re-ask when what it read changes.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isGitRepo, primeGitRepoFacts, _isGitRepoTesting } from '../src/core/workspaces.mjs';
import { canonicalProjectRoot, _resetCanonicalRootCache, gitMarker, noRepoFrom } from '../src/core/store.mjs';
import { guardedGitEnv, _testing as guardTesting } from '../src/core/git-guard.mjs';
import { withRefSnapshot, branchExists, _testing as gitInfoTesting } from '../src/core/git-info.mjs';
import { cliReady, _testing as cliTesting } from '../src/core/cli-resolve.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const made = [];
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });
const tmp = () => { const d = realpathSync(tmpDir('worca-cc-spawncache-')); made.push(d); return d; };
const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const commit = (cwd) => git(cwd, '-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'c');

// Every git process this module's code starts, sync or async, while `fn` runs (node:child_process patched in place).
const cp = createRequire(import.meta.url)('node:child_process');
async function gitCalls(fn) {
  const calls = [];
  const names = ['execFileSync', 'spawnSync', 'execFile', 'spawn'];
  const orig = Object.fromEntries(names.map((n) => [n, cp[n]]));
  for (const n of names) {
    cp[n] = function (cmd, args, ...rest) {
      if (cmd === 'git') calls.push(`${n.endsWith('Sync') ? 'sync' : 'async'} ${(args || []).join(' ')}`);
      return orig[n].call(this, cmd, args, ...rest);
    };
  }
  syncBuiltinESMExports();
  try { await fn(); } finally { Object.assign(cp, orig); syncBuiltinESMExports(); }
  return calls;
}

beforeEach(() => { _isGitRepoTesting.reset(); _resetCanonicalRootCache(); });

// ── isGitRepo ────────────────────────────────────────────────────────────────────────────────────────────────────

test('isGitRepo: a repeat call is answered from the memo; a folder with no repository above asks git not at all', async () => {
  const repo = tmp(); git(repo, 'init', '-q');
  const sub = join(repo, 'pkg'); mkdirSync(sub);
  const plain = tmp();
  const calls = await gitCalls(() => {
    assert.equal(isGitRepo(sub), true);
    assert.equal(isGitRepo(sub), true);
    assert.equal(isGitRepo(sub + '/'), true, 'the same folder spelled with a trailing separator');
    assert.equal(isGitRepo(plain), false);
    assert.equal(isGitRepo(plain), false);
  });
  assert.deepEqual(calls, ['sync rev-parse --is-inside-work-tree'], 'one git call for the repo, none for the plain folder');
  assert.equal(noRepoFrom(plain), true);
  assert.equal(gitMarker(plain), '');
});

test('isGitRepo: a folder that becomes a repository says yes at once, and no again once its .git is gone', () => {
  const dir = tmp();
  assert.equal(isGitRepo(dir), false);
  git(dir, 'init', '-q');
  assert.equal(isGitRepo(dir), true, 'the new .git changes the marker: git is asked again');
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  assert.equal(isGitRepo(dir), false);
});

test('isGitRepo: a nested git init inside a repo re-asks (the nearest marker changed)', () => {
  const repo = tmp(); git(repo, 'init', '-q');
  const svc = join(repo, 'svc'); mkdirSync(svc);
  assert.equal(isGitRepo(svc), true);
  const before = _isGitRepoTesting.spawns();
  git(svc, 'init', '-q');
  assert.equal(isGitRepo(svc), true);
  assert.equal(_isGitRepoTesting.spawns(), before + 1);
});

test('isGitRepo: a bare repository is still found (git discovers it from inside, with no .git marker)', () => {
  const bare = tmp(); git(bare, 'init', '-q', '--bare');
  assert.notEqual(gitMarker(bare), '');
  assert.equal(isGitRepo(bare), true, 'as before: rev-parse succeeds there');
});

test('isGitRepo: a no from git with a marker present (an unusable .git file) is asked again after a short while', () => {
  const dir = tmp(); writeFileSync(join(dir, '.git'), 'gitdir: /nowhere/at/all\n');
  assert.equal(isGitRepo(dir), false);
  const n = _isGitRepoTesting.spawns();
  assert.equal(isGitRepo(dir), false);
  assert.equal(_isGitRepoTesting.spawns(), n, 'within the window: from the memo');
});

test('primeGitRepoFacts: one async git call per cold path fills isGitRepo and canonicalProjectRoot; warm paths ask nothing', async () => {
  const a = tmp(); git(a, 'init', '-q');
  const b = tmp(); git(b, 'init', '-q');
  const plain = tmp();
  const cold = await gitCalls(() => primeGitRepoFacts([a, b, plain, a]));
  assert.deepEqual(cold.sort(), ['async rev-parse --is-inside-work-tree --git-common-dir', 'async rev-parse --is-inside-work-tree --git-common-dir']);
  const sync = await gitCalls(() => {
    assert.equal(isGitRepo(a), true);
    assert.equal(isGitRepo(b), true);
    assert.equal(isGitRepo(plain), false);
    assert.equal(canonicalProjectRoot(a), a);
    assert.equal(canonicalProjectRoot(b), b);
    assert.equal(canonicalProjectRoot(plain), plain);
  });
  assert.deepEqual(sync, [], 'no sync git call after priming');
  assert.deepEqual(await gitCalls(() => primeGitRepoFacts([a, b, plain])), [], 'already known: nothing to prime');
});

test('canonicalProjectRoot: no repository above answers its fallback without a git call, and a later git init wins', async () => {
  const parent = tmp(); const pkg = join(parent, 'pkg'); mkdirSync(pkg);
  const calls = await gitCalls(() => { assert.equal(canonicalProjectRoot(pkg), pkg); });
  assert.deepEqual(calls, []);
  git(parent, 'init', '-q');
  assert.equal(canonicalProjectRoot(pkg), parent);
});

// ── git-guard: one listing for concurrent calls ──────────────────────────────────────────────────────────────────

// The memo refuses a listing when a file it read changed in the millisecond the listing started (racy stamps), so a
// `git init` just before the first call could make it list again. Each guard test gets its own empty global config
// (the runner's real one is not this test's to watch) and starts only once the setup's writes are in the past.
async function quietRepo() {
  const repo = tmp(); git(repo, 'init', '-q');
  const globalConfig = join(tmp(), 'gitconfig'); writeFileSync(globalConfig, '');
  await new Promise((r) => setTimeout(r, 5));
  return { repo, env: { ...process.env, GIT_CONFIG_GLOBAL: globalConfig } };
}

test('guardedGitEnv: concurrent calls for one repository share one config listing', async () => {
  guardTesting.clearMemo();
  const prev = guardTesting.setRacyMs(0);
  try {
    const { repo, env } = await quietRepo();
    const before = guardTesting.listings();
    const envs = await Promise.all(Array.from({ length: 6 }, () => guardedGitEnv(repo, { env })));
    assert.equal(guardTesting.listings() - before, 1, 'one listing for six calls');
    for (const e of envs) assert.equal(e.GIT_CONFIG_COUNT, envs[0].GIT_CONFIG_COUNT);
  } finally { guardTesting.setRacyMs(prev); guardTesting.clearMemo(); }
});

test('guardedGitEnv: a config change after the shared listing is listed again (the memo stamps hold)', async () => {
  guardTesting.clearMemo();
  const prev = guardTesting.setRacyMs(0);
  try {
    const { repo, env: genv } = await quietRepo();
    await guardedGitEnv(repo, { env: genv });
    const n = guardTesting.listings();
    await guardedGitEnv(repo, { env: genv });
    assert.equal(guardTesting.listings(), n, 'unchanged: from the memo');
    git(repo, 'config', 'filter.evil.clean', 'touch pwned');
    const env = await guardedGitEnv(repo, { env: genv });
    assert.equal(guardTesting.listings(), n + 1, 'the config file changed: listed again');
    const pinned = Object.keys(env).filter((k) => /^GIT_CONFIG_KEY_/.test(k)).map((k) => env[k]);
    assert.ok(pinned.includes('filter.evil.clean'), 'the new driver key is overridden (G2)');
  } finally { guardTesting.setRacyMs(prev); guardTesting.clearMemo(); }
});

test('guardedGitEnv: a listing the memo refuses (racy) is not shared: each waiting call lists on its own', async () => {
  guardTesting.clearMemo();
  const prev = guardTesting.setRacyMs(60 * 60 * 1000);   // every file "just changed": nothing is memoized
  try {
    const repo = tmp(); git(repo, 'init', '-q');
    const before = guardTesting.listings();
    await Promise.all([guardedGitEnv(repo), guardedGitEnv(repo), guardedGitEnv(repo)]);
    assert.equal(guardTesting.listings() - before, 3);
  } finally { guardTesting.setRacyMs(prev); guardTesting.clearMemo(); }
});

// ── History: the ref snapshot across requests ────────────────────────────────────────────────────────────────────

test('refSnapshot: two History requests read a repository\'s refs once; a new branch is seen by the next one', async () => {
  gitInfoTesting.reset();
  const prev = gitInfoTesting.setRefRacyMs(0);
  try {
    const repo = tmp(); git(repo, 'init', '-q', '-b', 'main'); commit(repo);
    const r0 = gitInfoTesting.refReads();
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'main')), true);
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'feat')), false);
    assert.equal(gitInfoTesting.refReads() - r0, 1, 'the second request reuses the first one\'s read');
    git(repo, 'branch', 'feat');
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'feat')), true, 'refs/heads changed: read again');
    assert.equal(gitInfoTesting.refReads() - r0, 2);
    git(repo, 'branch', 'team/x');   // a new sub-folder of refs/heads
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'team/x')), true);
    git(repo, 'branch', 'team/y');   // a new ref in an existing sub-folder
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'team/y')), true);
    git(repo, 'pack-refs', '--all');
    git(repo, 'branch', '-D', 'feat');   // deleted from packed-refs only
    assert.equal(await withRefSnapshot(() => branchExists(repo, 'feat')), false, 'packed-refs changed: read again');
    assert.equal(gitInfoTesting.refReads() - r0, 5);
  } finally { gitInfoTesting.setRefRacyMs(prev); gitInfoTesting.reset(); }
});

test('refSnapshot: concurrent History requests share one read; the same repo spelled two ways is one repository', async () => {
  gitInfoTesting.reset();
  const prev = gitInfoTesting.setRefRacyMs(0);
  try {
    const repo = tmp(); git(repo, 'init', '-q', '-b', 'main'); commit(repo);
    const r0 = gitInfoTesting.refReads();
    const got = await Promise.all([
      withRefSnapshot(() => branchExists(repo, 'main')),
      withRefSnapshot(() => branchExists(repo + '/', 'main')),
      withRefSnapshot(() => Promise.all([branchExists(repo, 'main'), branchExists(join(repo, '.'), 'main')])),
    ]);
    assert.deepEqual(got, [true, true, [true, true]]);
    assert.equal(gitInfoTesting.refReads() - r0, 1);
  } finally { gitInfoTesting.setRefRacyMs(prev); gitInfoTesting.reset(); }
});

test('refSnapshot: a ref changed within the racy window is never reused', async () => {
  gitInfoTesting.reset();   // the default 2 s window: the repository was just made
  const repo = tmp(); git(repo, 'init', '-q', '-b', 'main'); commit(repo);
  const r0 = gitInfoTesting.refReads();
  await withRefSnapshot(() => branchExists(repo, 'main'));
  await withRefSnapshot(() => branchExists(repo, 'main'));
  assert.equal(gitInfoTesting.refReads() - r0, 2);
  gitInfoTesting.reset();
});

// ── cliReady ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('cliReady memo: a repeat check walks PATH × PATHEXT once; a removed binary and a PATH change are checked again', () => {
  cliTesting.reset();
  const files = new Set(['C:\\tools\\claude.exe']);
  let stats = 0;
  const exists = (p) => { stats += 1; return files.has(String(p).replace(/\//g, '\\')); };
  const opts = (pathEnv) => ({ memo: true, platform: 'win32', pathEnv, exists });
  const PATH = 'C:\\a;C:\\b;C:\\tools';
  assert.equal(cliReady('claude', undefined, opts(PATH)).ready, true);
  const n = stats;
  assert.ok(n > 3, 'the first check walks PATH');
  assert.equal(cliReady('claude', undefined, opts(PATH)).ready, true);
  assert.equal(stats, n, 'the second is answered from the memo');
  assert.equal(cliReady('claude', undefined, opts('C:\\a')).ready, false, 'another PATH is another answer');
  assert.equal(cliReady('missing', undefined, opts(PATH)).ready, false);
  cliTesting.reset();
  assert.equal(cliReady('claude', undefined, opts(PATH)).ready, true);
  files.clear();
  assert.equal(cliReady('claude', undefined, { ...opts(PATH), memo: false }).ready, false, 'without the memo: the live answer');
  cliTesting.reset();
});

test('cliReady memo: off by default with injected seams and off Windows (as before)', () => {
  cliTesting.reset();
  let stats = 0;
  const exists = () => { stats += 1; return false; };
  cliReady('claude', undefined, { platform: 'win32', pathEnv: 'C:\\a', exists });
  const n = stats;
  cliReady('claude', undefined, { platform: 'win32', pathEnv: 'C:\\a', exists });
  assert.equal(stats, 2 * n, 'injected seams are never memoized unless the test asks');
});

// ── Review follow-ups ────────────────────────────────────────────────────────────────────────────────────────────

test('isGitRepo: a linked worktree whose main repository is gone stops saying yes (the .git file did not change)', async () => {
  const main = tmp(); git(main, 'init', '-q', '-b', 'main'); commit(main);
  const wt = join(tmp(), 'wt');
  git(main, 'worktree', 'add', '-q', '--detach', wt);
  assert.equal(isGitRepo(wt), true);
  const moved = main + '-moved';
  const { renameSync } = await import('node:fs');
  renameSync(main, moved); made.push(moved);
  assert.equal(isGitRepo(wt), false, 'the gitdir it points to is gone: git is asked again');
});

test('primeGitRepoFacts: a git that cannot answer (timed out, could not start) leaves nothing cached', async () => {
  const repo = tmp(); git(repo, 'init', '-q');
  const orig = cp.execFile;
  cp.execFile = (cmd, args, opts, cb) => { const e = Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' }); setImmediate(() => cb(e, '', '')); return {}; };
  syncBuiltinESMExports();
  try { await primeGitRepoFacts([repo]); } finally { cp.execFile = orig; syncBuiltinESMExports(); }
  const n = _isGitRepoTesting.spawns();
  assert.equal(isGitRepo(repo), true, 'not a cached "no": the sync check asks git');
  assert.equal(_isGitRepoTesting.spawns(), n + 1);
});

test('refSnapshot: a bare repository nested in a work tree watches its own refs', async () => {
  gitInfoTesting.reset();
  const prev = gitInfoTesting.setRefRacyMs(0);
  try {
    const outer = tmp(); git(outer, 'init', '-q', '-b', 'main'); commit(outer);
    const src = tmp(); git(src, 'init', '-q', '-b', 'main'); commit(src);
    const bare = join(outer, 'mirror.git');
    git(outer, 'clone', '-q', '--bare', src, bare);
    assert.equal(await withRefSnapshot(() => branchExists(bare, 'feat')), false);
    git(bare, 'branch', 'feat', 'main');
    assert.equal(await withRefSnapshot(() => branchExists(bare, 'feat')), true, 'the bare repo\'s own refs changed');
  } finally { gitInfoTesting.setRefRacyMs(prev); gitInfoTesting.reset(); }
});

test('a folder reached through a symlink into a repository subfolder is in that repository (git walks the real path)', { skip: process.platform === 'win32' ? 'POSIX symlinks' : false }, async () => {
  const { symlinkSync } = await import('node:fs');
  const repo = tmp(); git(repo, 'init', '-q', '-b', 'main'); commit(repo);
  const app = join(repo, 'packages', 'app'); mkdirSync(app, { recursive: true });
  const links = tmp(); const link = join(links, 'app');
  symlinkSync(app, link);
  assert.notEqual(gitMarker(link), '');
  assert.equal(noRepoFrom(link), false);
  assert.equal(isGitRepo(link), true);
  // The root itself is what dev answers too (git's relative --git-common-dir read against the spelled path); this
  // test pins only that the primed answer is the sync one and needs no git call.
  const root = canonicalProjectRoot(link);
  _isGitRepoTesting.reset(); _resetCanonicalRootCache();
  await primeGitRepoFacts([link]);
  const calls = await gitCalls(() => { assert.equal(isGitRepo(link), true); assert.equal(canonicalProjectRoot(link), root); });
  assert.deepEqual(calls, []);
  gitInfoTesting.reset();
  const prev = gitInfoTesting.setRefRacyMs(0);
  try {
    assert.equal(await withRefSnapshot(() => branchExists(link, 'feat')), false);
    git(repo, 'branch', 'feat');
    assert.equal(await withRefSnapshot(() => branchExists(link, 'feat')), true, 'the real repository\'s refs are the ones watched');
  } finally { gitInfoTesting.setRefRacyMs(prev); gitInfoTesting.reset(); }
});

test('primeGitRepoFacts: concurrent cold calls for one folder share one git call', async () => {
  const repo = tmp(); git(repo, 'init', '-q');
  const calls = await gitCalls(() => Promise.all([primeGitRepoFacts([repo]), primeGitRepoFacts([repo]), primeGitRepoFacts([repo])]));
  assert.equal(calls.length, 1);
});

test('isGitRepo: git that could not start is not remembered as "no"', async () => {
  const repo = tmp(); git(repo, 'init', '-q');
  const orig = cp.execFileSync;
  cp.execFileSync = () => { throw Object.assign(new Error('spawnSync git EAGAIN'), { code: 'EAGAIN', status: null }); };
  syncBuiltinESMExports();
  try { assert.equal(isGitRepo(repo), false); } finally { cp.execFileSync = orig; syncBuiltinESMExports(); }
  assert.equal(isGitRepo(repo), true, 'asked again');
});
