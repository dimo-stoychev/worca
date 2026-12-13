import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROGRESS_VERSION, countsFile, createProgress, notification, openProgressFile, progressDir, progressOptions, readCounts, saveCounts, sendNotification } from '../tools/test-progress.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const rmOpts = { recursive: true, force: true, maxRetries: 10, retryDelay: 50 };
const withDir = async (fn) => { const d = tmpDir('worca-cc-progress-'); try { return await fn(d); } finally { rmSync(d, rmOpts); } };
const gonePid = () => spawnSync(process.execPath, ['-e', '']).pid;

test('progressOptions: each switch is its own, off by default, in CI and for a file list', () => {
  const suite = { files: [] };
  assert.deepEqual(progressOptions(suite, {}), { progress: false, notify: false });
  assert.deepEqual(progressOptions(suite, { WORCA_TEST_PROGRESS: '1' }), { progress: true, notify: false });
  assert.deepEqual(progressOptions(suite, { WORCA_TEST_NOTIFY: '1' }), { progress: false, notify: true });
  assert.deepEqual(progressOptions(suite, { WORCA_TEST_PROGRESS: '0', WORCA_TEST_NOTIFY: '0' }), { progress: false, notify: false });
  const both = { WORCA_TEST_PROGRESS: '1', WORCA_TEST_NOTIFY: '1' };
  assert.deepEqual(progressOptions(suite, { ...both, CI: 'true' }), { progress: false, notify: false });
  assert.deepEqual(progressOptions({ files: ['test/a.test.mjs'] }, both), { progress: false, notify: false });
});

test('progressDir: one folder per user whatever TMPDIR says; the override wins', () => {
  assert.equal(progressDir({ TMPDIR: '/elsewhere' }, 'darwin', 501), '/tmp/test-progress-501');
  assert.equal(progressDir({ WORCA_TEST_PROGRESS_DIR: '/x' }, 'darwin', 501), '/x');
});

test('createProgress: percent follows the expected seconds, the total follows earlier counts until the exact one is in', () => {
  const p = createProgress({ files: ['long', 'a', 'b'], weights: { long: 80, a: 10, b: 10 }, counts: { long: 5, a: 100 } });
  assert.deepEqual(p.snapshot(0), { percent: 0, done: 0, total: 105, failed: 0, etaSec: null });
  p.fileDone('a', true);
  assert.deepEqual(p.snapshot(10_000), { percent: 10, done: 100, total: 105, failed: 0, etaSec: 90 });
  p.fileDone('b', false); // its counts still wait behind `long`
  assert.deepEqual(p.snapshot(20_000), { percent: 20, done: 100, total: 105, failed: 1, etaSec: 80 });
  p.fileCounts('b', { tests: 7, failed: 3 });
  assert.deepEqual(p.snapshot(20_000), { percent: 20, done: 107, total: 112, failed: 3, etaSec: 80 });
  p.fileDone('long', true);
  p.fileCounts('long', { tests: 6, skipped: 2 });
  p.fileCounts('a', { tests: 100 });
  assert.deepEqual(p.snapshot(30_000), { percent: 100, done: 113, total: 113, failed: 3, etaSec: 0 });
  assert.deepEqual(p.result().failedFiles, ['b']);
  assert.equal(p.result().skipped, 2);
  assert.deepEqual(p.result().counts, { b: 7, long: 6, a: 100 });
});

test('createProgress: no total without any earlier count, and never 100% while a file runs', () => {
  const p = createProgress({ files: ['a', 'b'], weights: { a: 999, b: 0.5 } });
  p.fileDone('a', true);
  assert.equal(p.snapshot(1000).total, null);
  assert.equal(p.snapshot(1000).percent, 99);
});

test('openProgressFile: drops files of dead runs, keeps live ones, and refuses a link in place of the folder', () => withDir((d) => {
  const dir = join(d, 'p');
  mkdirSync(dir);
  const dead = gonePid();
  writeFileSync(join(dir, `${dead}.json`), '{}');
  writeFileSync(join(dir, `${process.pid}.json`), '{}');
  assert.equal(openProgressFile(dir, 99_999_999), join(dir, '99999999.json'));
  assert.deepEqual(readdirSync(dir), [`${process.pid}.json`]);
  symlinkSync(dir, join(d, 'link'), 'junction');
  assert.equal(openProgressFile(join(d, 'link')), null);
}));

test('counts cache: merges by file, ignores junk', () => withDir((d) => {
  const f = countsFile({ XDG_CACHE_HOME: d });
  saveCounts(f, { a: 1, b: 2 });
  saveCounts(f, { b: 3 });
  assert.deepEqual(readCounts(f), { a: 1, b: 3 });
  writeFileSync(f, '{"a":"x","b":-1,"c":4}');
  assert.deepEqual(readCounts(f), { c: 4 });
  writeFileSync(f, 'junk');
  assert.deepEqual(readCounts(f), {});
}));

test('notification: the words for a pass, a failure, a time limit and a run with no details', () => {
  const result = { done: 32114, skipped: 45, failed: 0, failedFiles: [] };
  assert.deepEqual(notification({ code: 0, elapsedMs: 702_000, branch: 'dev', result }),
    { title: 'Worca tests passed', subtitle: 'dev · 11m 42s', body: '32,069 passed, 45 skipped', sound: null });
  const red = { ...result, failed: 9, failedFiles: ['test/a.test.mjs', 'test/b.test.mjs', 'test/c.test.mjs', 'test/d.test.mjs', 'test/e.test.mjs'] };
  assert.deepEqual(notification({ code: 1, elapsedMs: 8000, branch: null, result: red }),
    { title: 'Worca tests failed: 9', subtitle: '8s', body: 'a, b, c, +2 more', sound: 'Basso' });
  assert.equal(notification({ code: 1, timedOut: true, elapsedMs: 0, result: red }).title, 'Worca tests stopped at the time limit');
  assert.deepEqual(notification({ code: 1, elapsedMs: 0, branch: 'dev', result: null }),
    { title: 'Worca tests failed', subtitle: 'dev · 0s', body: 'See the test output', sound: 'Basso' });
});

test('sendNotification: macOS only, and the words are arguments, never script text', () => {
  const calls = [];
  const run = (cmd, args) => { calls.push([cmd, args]); return { status: 0 }; };
  const words = { title: 'T', subtitle: 'x" & do shell script "boom', body: 'B', sound: 'Basso' };
  assert.equal(sendNotification(words, { platform: 'linux', run }), false);
  assert.equal(calls.length, 0);
  assert.equal(sendNotification(words, { platform: 'darwin', run }), true);
  const [cmd, args] = calls[0];
  assert.equal(cmd, '/usr/bin/osascript');
  assert.deepEqual(args.slice(6), ['B', 'T', words.subtitle, 'Basso']);
  assert.ok(!args.slice(0, 6).join(' ').includes('boom'));
});

// A throwaway repo with a copy of the runner: a whole suite there is three tiny files.
const suiteRepo = (d) => {
  const root = join(d, 'repo');
  mkdirSync(join(root, 'test', 'helpers'), { recursive: true });
  cpSync(join(ROOT, 'tools'), join(root, 'tools'), { recursive: true, filter: (p) => !p.includes('node_modules') });
  symlinkSync(join(ROOT, 'src'), join(root, 'src'), 'junction');
  cpSync(join(ROOT, 'test', 'helpers', 'no-real-claude'), join(root, 'test', 'helpers', 'no-real-claude'), { recursive: true });
  writeFileSync(join(root, 'test', 'slow.test.mjs'), "import { test } from 'node:test';\ntest('slow', () => new Promise((r) => setTimeout(r, 5000)));\n");
  writeFileSync(join(root, 'test', 'red.test.mjs'), "import { test } from 'node:test';\ntest('one', () => {});\ntest('two', () => { throw new Error('no'); });\n");
  writeFileSync(join(root, 'test', 'env.test.mjs'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('env', () => assert.deepEqual(Object.keys(process.env).filter((k) => /^WORCA_TEST_(PROGRESS|NOTIFY)/.test(k)), []));\n");
  writeFileSync(join(root, 'test', 'timings.json'), JSON.stringify({ 'test/slow.test.mjs': 5, 'test/red.test.mjs': 0, 'test/env.test.mjs': 0 }));
  const env = { ...process.env, WORCA_TEST_NO_LOCK: '1', WORCA_TEST_PROGRESS_DIR: join(d, 'p'), XDG_CACHE_HOME: join(d, 'cache') };
  for (const k of ['CI', 'NODE_TEST_CONTEXT', 'WORCA_TEST_SHARD', 'WORCA_TEST_NOTIFY', 'WORCA_TEST_PROGRESS']) delete env[k];
  return { root, env, dir: join(d, 'p') };
};

test('a real suite run: the file appears while it runs, names the failure early, goes at the end; the counts are kept; unset writes nothing', () => withDir(async (d) => {
  const { root, env, dir } = suiteRepo(d);
  const child = spawn(process.execPath, [join(root, 'tools', 'test.mjs'), '--concurrency', '3'], { cwd: root, env: { ...env, WORCA_TEST_PROGRESS: '1' }, stdio: 'ignore' });
  const closed = new Promise((r) => child.on('close', r));
  const seen = [];
  const poll = setInterval(() => { try { seen.push(JSON.parse(readFileSync(join(dir, `${child.pid}.json`), 'utf8'))); } catch { /* not there yet */ } }, 100);
  const code = await closed;
  clearInterval(poll);
  assert.equal(code, 1);
  assert.ok(seen.length, 'the progress file was there during the run');
  assert.equal(seen[0].v, PROGRESS_VERSION);
  assert.equal(seen[0].pid, child.pid);
  assert.equal(seen[0].percent, 0);
  // The red file ends while the slow one, listed first, still runs.
  const late = seen.at(-1);
  assert.equal(late.failed, 1);
  assert.ok(late.percent > 0 && late.percent < 100, String(late.percent));
  assert.deepEqual(readdirSync(dir), []);
  assert.deepEqual(readCounts(countsFile(env)), { 'test/slow.test.mjs': 1, 'test/red.test.mjs': 2, 'test/env.test.mjs': 1 });

  rmSync(dir, rmOpts);
  const off = spawnSync(process.execPath, [join(root, 'tools', 'test.mjs')], { cwd: root, env, encoding: 'utf8' });
  assert.equal(off.status, 1, off.stdout + off.stderr);
  assert.equal(existsSync(dir), false);
}));

const canRunSnippet = process.platform !== 'win32' && spawnSync('jq', ['--version']).status === 0 && spawnSync('bash', ['--version']).status === 0;
test('the status line snippet: formats a live run, hides dead and quiet ones, says when it is out of date', { skip: !canRunSnippet && 'needs bash and jq' }, () => withDir((d) => {
  const show = (...runs) => {
    for (const n of readdirSync(d)) rmSync(join(d, n));
    runs.forEach((r, i) => writeFileSync(join(d, `${i}.json`), typeof r === 'string' ? r : JSON.stringify({ v: PROGRESS_VERSION, label: 'worca', pid: process.pid, percent: 62, done: 19840, total: 32114, failed: 1, etaSec: 240, updatedAt: Date.now(), ...r })));
    const r = spawnSync('bash', ['-c', `. "$1"; echo -e "left\${test_progress}"`, 'bash', join(ROOT, 'tools', 'statusline-test-progress.sh')], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', WORCA_TEST_PROGRESS_DIR: d } });
    assert.equal(r.stderr, '');
    return r.stdout.replace(/\x1b\[\d+m/g, '').trimEnd();
  };
  assert.equal(show(), 'left');
  assert.equal(show({}), 'left  worca tests 62% ▓▓▓▓▓▓░░░░ 19,840/~32,114 1 failed ~4m left');
  assert.equal(show({ total: null, done: 0, failed: 0, etaSec: null, percent: 0 }), 'left  worca tests 0% ░░░░░░░░░░');
  assert.equal(show({ total: null, done: 999, failed: 0, etaSec: 20, percent: 100 }), 'left  worca tests 100% ▓▓▓▓▓▓▓▓▓▓ 999 <1m left');
  assert.equal(show({ pid: gonePid() }), 'left');
  assert.equal(show({ updatedAt: Date.now() - 180_000 }), 'left');
  assert.equal(show('junk'), 'left');
  assert.equal(show({ v: PROGRESS_VERSION + 1 }), 'left  tests: update the status line snippet');
  assert.equal(show({ label: 'a\\033[31m$(x)' }), 'left  a03331mx tests 62% ▓▓▓▓▓▓░░░░ 19,840/~32,114 1 failed ~4m left');
}));
