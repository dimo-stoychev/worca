// test/pr-status-cache.test.mjs
// The PR-status store every Worca process on the machine shares (src/core/pr-status-cache.mjs). The store lives in a
// temp dir (useDir) and the clock is faked (setNow); nothing here talks to a host.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  prStatusPath, prStatusKey, readPrStatus, writePrStatus, markUnread, forgetPrStatus, entryFresh, singleFlight, derivePr,
  stamp, _testing as store,
} from '../src/core/pr-status-cache.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-15T12:00:00Z');
const dirs = [];
const tmp = () => { const d = tmpDir('worca-prstatus-'); dirs.push(d); return d; };
afterEach(() => {
  store.reset();
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});
/** A store in a fresh dir with the clock at NOW. */
const use = () => { const d = tmp(); store.useDir(d); store.setNow(() => NOW); return d; };

const OPEN = { state: 'OPEN', url: 'https://github.com/o/r/pull/3', number: 3, isDraft: false, mergeable: 'MERGEABLE' };
const MERGED = { state: 'MERGED', url: 'https://github.com/o/r/pull/2', number: 2, isDraft: false, mergeable: 'UNKNOWN' };
const CLOSED = { state: 'CLOSED', url: 'https://github.com/o/r/pull/1', number: 1, isDraft: true, mergeable: 'UNKNOWN' };
const VERDICT = { draft: false, reviewDecision: null, mergeable: 'MERGEABLE', checks: { state: 'passing', total: 1, failed: 0, pending: 0 } };
const entry = (over = {}) => ({ checkedAt: NOW, live: null, closed: null, ...over });
const KEY = prStatusKey({ projectDir: '/r', head: 'feat/a' });
const file = () => JSON.parse(readFileSync(prStatusPath(), 'utf8'));

test('the store path and key', async () => {
  await checkRows([
    { name: 'the file is <dir>/status.json', run: () => { const d = use(); assert.equal(prStatusPath(), join(d, 'status.json')); } },
    { name: 'without a test dir it is <worcaHome>/pr/status.json', run: () => {
      store.reset();
      const prev = process.env.WORCA_HOME;
      process.env.WORCA_HOME = tmp();
      try { assert.equal(prStatusPath(), join(resolve(process.env.WORCA_HOME), '.worca-cc', 'pr', 'status.json')); }
      finally { if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev; }
    } },
    { name: 'without a Worca home there is no path', run: () => {
      store.reset();
      const prev = process.env.WORCA_HOME;
      delete process.env.WORCA_HOME;
      try { assert.equal(prStatusPath(), null); }
      finally { if (prev !== undefined) process.env.WORCA_HOME = prev; }
    } },
    { name: 'the key is the resolved project dir, the head and the PR URL', run: () => {
      assert.equal(prStatusKey({ projectDir: '/r/x/..', head: 'feat/X' }), `${resolve('/r')}#feat/X#`);
      assert.equal(prStatusKey({ projectDir: '/r', head: 'b', prUrl: OPEN.url }), `${resolve('/r')}#b#${OPEN.url}`);
    } },
    { name: 'no key without a project dir or a head', run: () => {
      assert.equal(prStatusKey({ projectDir: null, head: 'b' }), null);
      assert.equal(prStatusKey({ projectDir: '/r', head: '' }), null);
    } },
  ]);
});

test('holding times follow item 2', async () => {
  const at = (e, age, opts = {}) => entryFresh(e, { now: NOW + age, ...opts });
  const ended = (ago) => ({ runEndedAt: NOW - ago });
  await checkRows([
    { name: 'MERGED is final', run: () => assert.equal(at(entry({ live: MERGED }), 400 * DAY), true) },
    { name: 'OPEN holds 10 min whatever the age', run: () => {
      assert.equal(at(entry({ live: OPEN }), 9 * MIN, ended(60 * DAY)), true);
      assert.equal(at(entry({ live: OPEN }), 10 * MIN, ended(60 * DAY)), false);
    } },
    { name: 'no PR, run ended under a day ago: 10 min', run: () => {
      assert.equal(at(entry(), 9 * MIN, ended(HOUR)), true);
      assert.equal(at(entry(), 10 * MIN, ended(HOUR)), false);
    } },
    { name: 'no PR, run ended 1 to 7 days ago: 1 h', run: () => {
      assert.equal(at(entry(), 59 * MIN, ended(3 * DAY)), true);
      assert.equal(at(entry(), HOUR, ended(3 * DAY)), false);
    } },
    { name: 'no PR, older run: a day', run: () => {
      assert.equal(at(entry(), 23 * HOUR, ended(8 * DAY)), true);
      assert.equal(at(entry(), DAY, ended(8 * DAY)), false);
    } },
    { name: 'no PR on a live run (no end): 10 min', run: () => {
      assert.equal(at(entry(), 9 * MIN), true);
      assert.equal(at(entry(), 10 * MIN, { runEndedAt: null }), false);
    } },
    { name: 'closed only: a day', run: () => {
      assert.equal(at(entry({ closed: CLOSED }), 23 * HOUR, ended(HOUR)), true);
      assert.equal(at(entry({ closed: CLOSED }), DAY, ended(HOUR)), false);
    } },
    { name: 'a never-pushed branch: a day, on a recent run too', run: () => {
      assert.equal(at(entry({ noRemote: true }), 23 * HOUR, ended(HOUR)), true);
      assert.equal(at(entry({ noRemote: true }), DAY, ended(HOUR)), false);
      assert.equal(at(entry(), 23 * HOUR, { noRemote: true }), true);
    } },
    { name: 'an unanswered entry is never fresh', run: () => {
      assert.equal(entryFresh({ unreadSince: NOW }, { now: NOW }), false);
      assert.equal(entryFresh(null, { now: NOW }), false);
    } },
  ]);
});

test('derivePr and singleFlight', async () => {
  await checkRows([
    { name: 'derivePr keeps the lookup shape (includeClosed, withVerdict)', run: () => {
      assert.deepEqual(derivePr(entry({ live: MERGED }), { withVerdict: true }), MERGED, 'no verdict on a merged PR');
      assert.deepEqual(derivePr(entry({ live: OPEN, verdict: VERDICT }), { withVerdict: true }), { ...OPEN, verdict: VERDICT });
      assert.deepEqual(derivePr(entry({ live: OPEN }), { withVerdict: true }), { ...OPEN, verdict: null });
      assert.deepEqual(derivePr(entry({ live: OPEN, verdict: VERDICT })), OPEN);
      assert.equal(derivePr(entry({ closed: CLOSED })), null);
      assert.deepEqual(derivePr(entry({ closed: CLOSED }), { includeClosed: true }), CLOSED);
      assert.equal(derivePr(entry(), { includeClosed: true }), null);
      assert.equal(derivePr(null), null);
    } },
    { name: 'singleFlight: one call per key at a time; a null key runs alone', run: async () => {
      let n = 0;
      const fn = () => new Promise((r) => setTimeout(() => r(++n), 10));
      const [a, b] = await Promise.all([singleFlight('k', fn), singleFlight('k', fn)]);
      assert.deepEqual([a, b], [1, 1]);
      assert.equal(await singleFlight('k', fn), 2, 'settled flights are forgotten');
      const [c, d] = await Promise.all([singleFlight(null, fn), singleFlight(null, fn)]);
      assert.notEqual(c, d);
    } },
    { name: 'singleFlight forgets a flight that threw', run: async () => {
      await assert.rejects(singleFlight('boom', async () => { throw new Error('x'); }), /x/);
      assert.equal(await singleFlight('boom', async () => 7), 7);
    } },
  ]);
});

test('writing: merge, prune, cap and skips', async () => {
  await checkRows([
    { name: 'the newer checkedAt wins and another process\'s entries survive', run: async () => {
      use();
      await writePrStatus(KEY, entry({ live: OPEN }));
      const f = file();
      f.entries['/other#b#'] = entry({ live: MERGED });
      writeFileSync(prStatusPath(), JSON.stringify(f));
      await writePrStatus(KEY, entry({ checkedAt: NOW - MIN, closed: CLOSED }));
      assert.deepEqual(readPrStatus(KEY).live, OPEN, 'an older answer never overwrites a newer one');
      assert.deepEqual(readPrStatus('/other#b#').live, MERGED);
    } },
    { name: 'entries older than 35 days are pruned, unread marks too', run: async () => {
      use();
      await writePrStatus(KEY, entry());
      const f = file();
      f.entries['/old#a#'] = entry({ checkedAt: NOW - 36 * DAY });
      f.entries['/old#b#'] = { unreadSince: NOW - 36 * DAY };
      f.entries['/new#c#'] = { unreadSince: NOW - DAY };
      writeFileSync(prStatusPath(), JSON.stringify(f));
      await writePrStatus(KEY, entry());
      assert.deepEqual(Object.keys(file().entries).sort(), ['/new#c#', KEY].sort());
    } },
    { name: 'at most 5000 entries: the oldest go first', run: async () => {
      use();
      await writePrStatus(KEY, entry());
      const big = { v: 1, entries: {} };
      for (let i = 0; i < 5_000; i++) big.entries[`/k${i}#b#`] = entry({ checkedAt: NOW - 1000 + (i % 500) });
      big.entries['/k0#b#'].checkedAt = NOW - DAY;
      writeFileSync(prStatusPath(), JSON.stringify(big));
      await writePrStatus(KEY, entry());
      assert.equal(Object.keys(file().entries).length, 5_000);
      assert.equal(file().entries['/k0#b#'], undefined);
      assert.ok(file().entries[KEY]);
    } },
    { name: 'a busy lock skips the write, never throws', run: async () => {
      use();
      writeFileSync(`${prStatusPath()}.lock`, JSON.stringify({ pid: process.pid, token: 'x', at: new Date().toISOString() }));
      await writePrStatus(KEY, entry({ live: OPEN }));
      assert.equal(existsSync(prStatusPath()), false);
    } },
    { name: 'writes queued behind a busy lock give up together: one wait, not one each', run: async () => {
      use();
      writeFileSync(`${prStatusPath()}.lock`, JSON.stringify({ pid: process.pid, token: 'x', at: new Date().toISOString() }));
      const began = Date.now();
      await Promise.all(Array.from({ length: 8 }, (_, i) => writePrStatus(`/r#b${i}#`, entry())));
      assert.ok(Date.now() - began < 6_000, `${Date.now() - began} ms`);
    } },
    { name: 'bad JSON reads as empty', run: () => {
      use();
      writeFileSync(prStatusPath(), '{not json');
      assert.equal(readPrStatus(KEY), null);
    } },
    { name: 'many writes at once all land (one process queues them)', run: async () => {
      use();
      await Promise.all(Array.from({ length: 64 }, (_, i) => writePrStatus(`/r#b${i}#`, entry())));
      assert.equal(Object.keys(file().entries).length, 64);
    } },
    { name: 'suspended: no read, no write', run: async () => {
      const d = use();
      store.suspend();
      await writePrStatus(KEY, entry());
      await markUnread(KEY);
      assert.equal(existsSync(join(d, 'status.json')), false);
      assert.equal(readPrStatus(KEY), null);
    } },
  ]);
});

test('markUnread marks only an unanswered key, and the next answer clears it', async () => {
  use();
  await markUnread(KEY, { at: NOW - MIN });
  assert.deepEqual(readPrStatus(KEY), { unreadSince: NOW - MIN });
  await markUnread(KEY, { at: NOW });
  assert.deepEqual(readPrStatus(KEY), { unreadSince: NOW - MIN }, 'the first mark stays');
  await writePrStatus(KEY, entry({ live: OPEN }));
  assert.equal(readPrStatus(KEY).unreadSince, undefined);
  await markUnread(KEY, { at: NOW });
  assert.deepEqual(readPrStatus(KEY), entry({ live: OPEN }), 'an answer is never overwritten');
});

test('forgetPrStatus drops by URL or by project and head', async () => {
  const other = prStatusKey({ projectDir: '/r', head: 'feat/b' });
  const byUrl = prStatusKey({ projectDir: '/r', head: 'feat/c', prUrl: OPEN.url });
  const elsewhere = prStatusKey({ projectDir: '/s', head: 'feat/a' });
  const seed = async () => {
    use();
    await writePrStatus(KEY, entry());
    await writePrStatus(other, entry({ live: OPEN }));
    await writePrStatus(byUrl, entry());
    await writePrStatus(elsewhere, entry());
  };
  const keys = () => Object.keys(file().entries).sort();
  await checkRows([
    { name: 'by URL: entries holding it and keys naming it', run: async () => {
      await seed();
      await forgetPrStatus({ url: OPEN.url });
      assert.deepEqual(keys(), [KEY, elsewhere].sort());
    } },
    { name: 'by project and head: only that branch of that project', run: async () => {
      await seed();
      await forgetPrStatus({ projectDir: '/r', head: 'feat/a' });
      assert.deepEqual(keys(), [other, byUrl, elsewhere].sort());
    } },
    { name: 'C1: a lookup that started before the forget does not store its answer', run: async () => {
      await seed();
      const startedAt = stamp();
      await forgetPrStatus({ projectDir: '/r', head: 'feat/a' });
      await writePrStatus(KEY, entry(), { startedAt });
      assert.equal(readPrStatus(KEY), null);
      await writePrStatus(KEY, entry(), { startedAt: stamp() });
      assert.ok(readPrStatus(KEY), 'a lookup started after it stores');
    } },
    { name: 'C1: by URL too, for the recorded PR and for the answer\'s PR', run: async () => {
      await seed();
      const startedAt = stamp();
      await forgetPrStatus({ url: OPEN.url });
      await writePrStatus(byUrl, entry(), { startedAt });
      await writePrStatus(other, entry({ live: OPEN }), { startedAt });
      assert.equal(readPrStatus(byUrl), null);
      assert.equal(readPrStatus(other), null);
    } },
  ]);
});

test('two processes share answers', async () => {
  const dir = use();
  await writePrStatus(KEY, entry({ live: MERGED }));
  const url = pathToFileURL(fileURLToPath(new URL('../src/core/pr-status-cache.mjs', import.meta.url))).href;
  const script = `
    const c = await import(${JSON.stringify(url)});
    c._testing.useDir(${JSON.stringify(dir)});
    process.stdout.write(JSON.stringify(c.readPrStatus(${JSON.stringify(KEY)})));`;
  const out = await new Promise((done, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let s = '', e = '';
    child.stdout.on('data', (b) => (s += b)); child.stderr.on('data', (b) => (e += b));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? done(s) : reject(new Error(`child exited ${code}: ${e}`))));
  });
  assert.deepEqual(JSON.parse(out), entry({ live: MERGED }));
});
