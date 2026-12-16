// test/host-rate-limit.test.mjs
// The host limit windows every Worca process shares (src/core/host-rate-limit.mjs) and the gate git-info's read-only
// gh calls and ghApi GETs pass. gh is never spawned: git-info's test runner answers, and the windows live in a temp
// dir (useDir, after setRunner, which suspends the store).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  limitsPath, limitBlocked, noteLimited, parseRetryAfter, isRateLimitText, probeGhReset, RateLimitedError,
  _testing as limits,
} from '../src/core/host-rate-limit.mjs';
import { ghApi, pushBranch, createPr, markPrReady, prLifecycleState, prChecks, _testing as gitInfo } from '../src/core/git-info.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const SEC = 1000, MIN = 60 * SEC;
const NOW = Date.parse('2026-11-15T12:00:00Z');
const GQL = { host: 'github.com', resource: 'graphql' };
const PR = 'https://github.com/o/r/pull/3';
const dirs = [];
const tmp = () => { const d = tmpDir('worca-hostlimit-'); dirs.push(d); return d; };
afterEach(() => {
  gitInfo.reset(); limits.reset();
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
});
const use = () => { const d = tmp(); limits.useDir(d); limits.setNow(() => NOW); return d; };
const ok = (stdout = '') => Promise.resolve({ ok: true, stdout, stderr: '', code: 0 });
const limited = () => Promise.resolve({ ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded for user ID 1.', code: 1 });
const rateLimit = (resources) => ok(JSON.stringify({ resources }));

test('windows: path, clamp, never shortened, per host and resource', async () => {
  await checkRows([
    { name: 'the file is <dir>/host-limits.json', run: () => { const d = use(); assert.equal(limitsPath(), join(d, 'host-limits.json')); } },
    { name: 'without a test dir it is <worcaHome>/pr/host-limits.json', run: () => {
      limits.reset();
      const prev = process.env.WORCA_HOME;
      process.env.WORCA_HOME = tmp();
      try { assert.equal(limitsPath(), join(resolve(process.env.WORCA_HOME), '.worca-cc', 'pr', 'host-limits.json')); }
      finally { if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev; }
    } },
    { name: 'blocked until the window ends', run: () => {
      use();
      assert.deepEqual(noteLimited(GQL, { resetAt: NOW + 10 * MIN }), { until: NOW + 10 * MIN });
      assert.deepEqual(limitBlocked(GQL), { until: NOW + 10 * MIN });
      assert.equal(limitBlocked(GQL, { now: NOW + 10 * MIN }), null);
    } },
    { name: 'clamped to 5 s … 60 min', run: () => {
      use();
      assert.equal(noteLimited({ host: 'a', resource: 'core' }, { resetAt: NOW - MIN }).until, NOW + 5 * SEC);
      assert.equal(noteLimited({ host: 'b', resource: 'core' }, { resetAt: NOW + 600 * MIN }).until, NOW + 60 * MIN);
    } },
    { name: 'no reset known: 15 min, or the caller\'s fallback', run: () => {
      use();
      assert.equal(noteLimited({ host: 'a', resource: 'core' }).until, NOW + 15 * MIN);
      assert.equal(noteLimited({ host: 'b', resource: 'api' }, { fallbackMs: MIN }).until, NOW + MIN);
    } },
    { name: 'Retry-After wins over the reset', run: () => {
      use();
      assert.equal(noteLimited(GQL, { retryAfter: '120', resetAt: NOW + 30 * MIN }).until, NOW + 2 * MIN);
      assert.equal(noteLimited({ host: 'x', resource: 'api' }, { retryAfter: 'soon', resetAt: NOW + 3 * MIN }).until, NOW + 3 * MIN);
    } },
    { name: 'a longer window is never shortened', run: () => {
      use();
      noteLimited(GQL, { resetAt: NOW + 30 * MIN });
      assert.deepEqual(noteLimited(GQL, { resetAt: NOW + MIN }), { until: NOW + 30 * MIN });
      assert.deepEqual(limitBlocked(GQL), { until: NOW + 30 * MIN });
    } },
    { name: 'a GHE limit does not hold github.com, and resources are apart', run: () => {
      use();
      noteLimited({ host: 'ghe.corp', resource: 'graphql' }, { resetAt: NOW + 10 * MIN });
      assert.equal(limitBlocked(GQL), null);
      assert.ok(limitBlocked({ host: 'GHE.corp', resource: 'graphql' }), 'the host is case-blind');
      assert.equal(limitBlocked({ host: 'ghe.corp', resource: 'core' }), null);
    } },
    { name: 'bad JSON reads as no window', run: () => {
      const d = use();
      writeFileSync(join(d, 'host-limits.json'), '{nope');
      assert.equal(limitBlocked(GQL), null);
    } },
    { name: 'suspended: nothing read or written', run: () => {
      const d = use();
      limits.suspend();
      assert.deepEqual(noteLimited(GQL, { resetAt: NOW + MIN }), { until: NOW + MIN });
      assert.equal(existsSync(join(d, 'host-limits.json')), false);
      assert.equal(limitBlocked(GQL), null);
    } },
    { name: 'no host: never blocked, never stored', run: () => {
      const d = use();
      noteLimited({ host: null, resource: 'api' }, { resetAt: NOW + MIN });
      assert.equal(existsSync(join(d, 'host-limits.json')), false);
      assert.equal(limitBlocked({ host: null, resource: 'api' }), null);
    } },
    { name: 'a RateLimitedError names the window', run: () => {
      const e = new RateLimitedError({ host: 'github.com', resource: 'core', retryAt: NOW });
      assert.deepEqual([e.kind, e.host, e.resource, e.retryAt, e instanceof Error], ['rate-limited', 'github.com', 'core', NOW, true]);
      assert.match(e.message, /rate limit/i);
    } },
  ]);
});

test('parseRetryAfter and isRateLimitText', async () => {
  await checkRows([
    { name: 'delta seconds', run: () => assert.equal(parseRetryAfter('120', { now: NOW }), NOW + 2 * MIN) },
    { name: 'an HTTP date', run: () => assert.equal(parseRetryAfter('Sun, 15 Nov 2026 12:05:00 GMT', { now: NOW }), NOW + 5 * MIN) },
    { name: 'invalid is null', run: () => {
      for (const v of [null, undefined, '', 'soon', '-5', '1.5', '12abc']) assert.equal(parseRetryAfter(v, { now: NOW }), null, String(v));
    } },
    { name: 'rate-limit texts', run: () => {
      for (const t of ['API rate limit exceeded', 'You have exceeded a secondary rate limit', 'abuse detection', 'rate_limit']) assert.equal(isRateLimitText(t), true, t);
      for (const t of ['HTTP 502', '', null]) assert.equal(isRateLimitText(t), false);
    } },
  ]);
});

test('probeGhReset', async () => {
  const run = (answer, calls = []) => async (args) => { calls.push(args); return typeof answer === 'function' ? answer() : answer; };
  await checkRows([
    { name: 'a spent quota answers its reset', run: async () => {
      use();
      const calls = [];
      const at = await probeGhReset(GQL, run(await rateLimit({ graphql: { remaining: 0, reset: (NOW + 20 * MIN) / 1000 } }), calls));
      assert.equal(at, NOW + 20 * MIN);
      assert.deepEqual(calls, [['api', 'rate_limit', '--hostname', 'github.com']]);
    } },
    { name: 'quota left means a secondary limit: one minute', run: async () => {
      use();
      assert.equal(await probeGhReset(GQL, run(await rateLimit({ graphql: { remaining: 10, reset: 0 } }))), NOW + MIN);
    } },
    { name: 'unreadable: null (the caller falls back)', run: async () => {
      use();
      assert.equal(await probeGhReset(GQL, run({ ok: false, stdout: '' })), null);
      assert.equal(await probeGhReset(GQL, run({ ok: true, stdout: 'x' })), null);
      assert.equal(await probeGhReset(GQL, async () => { throw new Error('spawn'); }), null);
    } },
    { name: 'one probe in flight per host and resource', run: async () => {
      use();
      const calls = [];
      const slow = run(() => new Promise((r) => setTimeout(() => r({ ok: false }), 10)), calls);
      await Promise.all([probeGhReset(GQL, slow), probeGhReset(GQL, slow), probeGhReset({ host: 'ghe.corp', resource: 'graphql' }, slow)]);
      assert.equal(calls.length, 2);
      assert.deepEqual(calls[1], ['api', 'rate_limit', '--hostname', 'ghe.corp']);
    } },
  ]);
});

/** A gh runner that records argv and answers `rate_limit` with a spent graphql quota resetting in 20 min. */
function gh(answer, calls = []) {
  return (cmd, args) => {
    if (cmd !== 'gh') return ok('');
    if (args[0] === '--version') return ok('gh 2');
    calls.push(args.join(' '));
    if (args[0] === 'api' && args[1] === 'rate_limit') return rateLimit({ graphql: { remaining: 0, reset: (NOW + 20 * MIN) / 1000 } });
    return answer(args);
  };
}

test('the gh read gate', async () => {
  await checkRows([
    { name: 'a rate-limited read records the probe\'s reset; the next read spawns nothing', run: async () => {
      gitInfo.reset();
      const calls = [];
      gitInfo.setRunner(gh(limited, calls));
      use();
      assert.equal(await prLifecycleState({ projectDir: '/r', prUrl: PR }), null);
      assert.deepEqual(limitBlocked(GQL), { until: NOW + 20 * MIN });
      assert.equal(calls.length, 2, 'the view and one probe');
      assert.equal(await prLifecycleState({ projectDir: '/r', prUrl: PR }), null);
      assert.equal(await prChecks({ projectDir: '/r', prUrl: PR }), null);
      assert.equal(calls.length, 2, 'held reads make no request');
    } },
    { name: 'writes pass during a window', run: async () => {
      gitInfo.reset();
      const calls = [];
      gitInfo.setRunner((cmd, args) => { calls.push([cmd, ...args].join(' ')); return ok('https://github.com/o/r/pull/9\n'); });
      use();
      noteLimited(GQL, { resetAt: NOW + 20 * MIN });
      noteLimited({ host: 'github.com', resource: 'core' }, { resetAt: NOW + 20 * MIN });
      assert.equal((await pushBranch('/r', 'feat/x')).ok, true);
      assert.equal((await createPr({ projectDir: '/r', base: 'main', head: 'feat/x', title: 'T' })).ok, true);
      assert.equal((await markPrReady({ prUrl: PR })).ok, true);
      assert.equal((await ghApi({ method: 'POST', path: 'repos/o/r/issues', body: { a: 1 } })).status ?? null, null, 'it ran (no HTTP head in the fake)');
      assert.equal(calls.filter((c) => c.startsWith('git push')).length, 1);
      assert.equal(calls.filter((c) => c.startsWith('gh pr create')).length, 1);
      assert.equal(calls.filter((c) => c.startsWith('gh pr ready')).length, 1);
      assert.equal(calls.filter((c) => c.startsWith('gh api --include -X POST')).length, 1);
    } },
    { name: 'a ghApi GET is held, and its 429 records the window from the headers', run: async () => {
      gitInfo.reset();
      const calls = [];
      const head = (lines) => `HTTP/2.0 429 Too Many Requests\n${lines}\n\n{}`;
      gitInfo.setRunner(gh(() => Promise.resolve({ ok: false, stdout: head('retry-after: 90\nx-ratelimit-resource: core'), stderr: 'HTTP 429', code: 1 }), calls));
      use();
      const first = await ghApi({ path: 'repos/o/r' });
      assert.deepEqual([first.ok, first.class, first.resetAt], [false, 'rate-limit', NOW + 90 * SEC]);
      assert.deepEqual(limitBlocked({ host: 'github.com', resource: 'core' }), { until: NOW + 90 * SEC });
      const second = await ghApi({ path: 'repos/o/r' });
      assert.deepEqual([second.ok, second.class, second.resetAt], [false, 'rate-limit', NOW + 90 * SEC]);
      assert.equal(calls.length, 1);
    } },
    { name: 'a spent primary quota waits for x-ratelimit-reset', run: async () => {
      gitInfo.reset();
      const stdout = `HTTP/2.0 403 Forbidden\nx-ratelimit-remaining: 0\nx-ratelimit-reset: ${(NOW + 30 * MIN) / 1000}\n\n{}`;
      gitInfo.setRunner(gh(() => Promise.resolve({ ok: false, stdout, stderr: 'HTTP 403', code: 1 })));
      use();
      await ghApi({ path: 'repos/o/r' });
      assert.deepEqual(limitBlocked({ host: 'github.com', resource: 'core' }), { until: NOW + 30 * MIN });
    } },
    { name: 'a scripted runner sees no windows unless the test opts in', run: async () => {
      gitInfo.reset(); limits.reset();
      const prev = process.env.WORCA_HOME;
      process.env.WORCA_HOME = tmp();
      try {
        limits.setNow(() => NOW);
        noteLimited(GQL, { resetAt: NOW + 20 * MIN });
        assert.ok(limitBlocked(GQL), 'the window is on file');
        const calls = [];
        gitInfo.setRunner(gh(() => ok('{"state":"OPEN"}'), calls));
        assert.equal(await prLifecycleState({ projectDir: '/r', prUrl: PR }), 'OPEN');
        assert.equal(calls.length, 1);
      } finally { if (prev === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prev; }
    } },
  ]);
});
