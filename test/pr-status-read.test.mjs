// test/pr-status-read.test.mjs
// The one read-through behind every list and run PR read (src/core/pr-status-read.mjs): recorded merged, stored
// answers, one lookup in flight, the host limit and "PR status unknown", with exact request counts. No host is ever
// called: git-info's test runner counts gh argv, the Bitbucket and Azure DevOps fake fetches count requests, and both
// stores live in a temp dir with a faked clock.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { readPrStatusFor, lookupHostOf, prUnknownFromStore, onRunEnded } from '../src/core/pr-status-read.mjs';
import { pushBranch, createPr, markPrReady, closePr, lookupPrForBranch, _testing as gitInfo } from '../src/core/git-info.mjs';
import { _testing as store } from '../src/core/pr-status-cache.mjs';
import { noteLimited, _testing as limits } from '../src/core/host-rate-limit.mjs';
import * as azurePr from '../src/core/pr/azure.mjs';
import * as bitbucketPr from '../src/core/pr/bitbucket.mjs';
import { checkRows } from './helpers/rows.mjs';
import { withEnv } from './helpers/with-env.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NOW = Date.parse('2026-11-15T12:00:00Z');
const NO_REST = { WORCA_ADO_TOKEN: undefined, WORCA_ADO_READ_TOKEN: undefined, WORCA_ADO_WRITE_TOKEN: undefined, AZURE_DEVOPS_EXT_PAT: undefined,
  WORCA_BB_TOKEN: undefined, WORCA_BB_READ_TOKEN: undefined, WORCA_BB_WRITE_TOKEN: undefined };
const URL_ = 'https://github.com/o/r/pull/3';
const OPEN = { number: 3, state: 'OPEN', url: URL_, isDraft: false, mergeable: 'MERGEABLE' };
const MERGED = { number: 2, state: 'MERGED', url: 'https://github.com/o/r/pull/2', isDraft: false, mergeable: 'UNKNOWN' };
const CLOSED = { number: 1, state: 'CLOSED', url: 'https://github.com/o/r/pull/1', isDraft: false, mergeable: 'UNKNOWN' };
const PR_FIELDS = 'number,state,url,isDraft,mergeable';

const dirs = [];
let clock = NOW;
function reset() {
  gitInfo.reset(); store.reset(); limits.reset(); azurePr._testing.reset(); bitbucketPr._testing.reset();
  while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
}
afterEach(reset);

/**
 * A scripted host and checkout. `list` / `view` answer `gh pr list` / `gh pr view` (an array / object, or a runner
 * result); `pushed` says whether the branch has a remote-tracking ref; `logins` are the hosts gh holds a login for
 * besides github.com. Every gh call but --version lands in `gh`.
 */
function host({ remote = 'git@github.com:o/r.git', upstream = null, pushed = true, list = [], view = null, delay = 0, logins = [] } = {}) {
  const h = { gh: [], git: [], pushed, list, view, limited: false };
  const remotes = [['origin', remote], ...(upstream ? [['upstream', upstream]] : [])]
    .map(([name, url]) => `${name}\t${url} (fetch)\n${name}\t${url} (push)\n`).join('');
  const ok = (v) => ({ ok: true, stdout: typeof v === 'string' ? v : JSON.stringify(v), stderr: '', code: 0 });
  const answer = (v) => (v && typeof v === 'object' && 'code' in v ? v : ok(v));
  reset();
  clock = NOW;
  gitInfo.setRunner(async (cmd, args, opts = {}) => {
    if (cmd === 'git') {
      h.git.push(args.join(' '));
      if (args[0] === 'remote' && args[1] === '-v') return ok(remotes);
      if (args[0] === 'for-each-ref') return ok(h.pushed ? `refs/remotes/origin/${args[2].split('/*/')[1]}\n` : '');
      return ok('');
    }
    if (cmd !== 'gh') return ok('');
    if (args[0] === '--version') return ok('gh 2');
    h.gh.push(args.join(' '));
    if (delay) await new Promise((r) => setTimeout(r, delay));
    if (args[0] === 'auth') return logins.includes(args[3]) ? ok('a-token') : { ok: false, stdout: '', stderr: `no oauth token found for ${args[3]}`, code: 1 };
    if (args[0] === 'api' && args[1] === 'rate_limit') return ok({ resources: { graphql: { remaining: 0, reset: (clock + 20 * MIN) / 1000 } } });
    if (h.limited && args[1] !== 'create') return { ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded', code: 1 };
    if (args[1] === 'list') return answer(h.list);
    if (args[1] === 'view') return answer(h.view);
    if (args[1] === 'create') return ok(`${URL_}\n`);
    return ok('');
  });
  const dir = tmpDir('worca-prread-');
  dirs.push(dir);
  store.useDir(dir); limits.useDir(dir);
  store.setNow(() => clock); limits.setNow(() => clock);
  h.dir = dir;
  return h;
}
const read = (over = {}) => readPrStatusFor({ projectDir: '/r', head: 'feat/a', runEndedAt: NOW - 30 * DAY, ...over });
const lists = (h) => h.gh.filter((c) => c.startsWith('pr list')).length;
const views = (h) => h.gh.filter((c) => c.startsWith('pr view')).length;

test('a recorded MERGED PR is never asked', () => withEnv(NO_REST, async () => {
  const h = host();
  for (const at of [0, DAY, 400 * DAY]) {
    clock = NOW + at;
    assert.deepEqual(await read({ prUrl: MERGED.url, known: MERGED, withVerdict: true }), { ok: true, pr: MERGED, from: 'recorded' });
  }
  assert.deepEqual([h.gh, h.git], [[], []], 'nothing spawned');
}));

test('an immediate second refresh asks nothing; holding times then decide', () => withEnv(NO_REST, async () => {
  await checkRows([
    { name: 'no PR on an old run: one call, held a day', run: async () => {
      const h = host();
      assert.deepEqual(await read(), { ok: true, pr: null, from: 'host' });
      assert.deepEqual(await read(), { ok: true, pr: null, from: 'store' });
      clock = NOW + DAY - 1; await read();
      assert.equal(h.gh.length, 1);
      clock = NOW + DAY; await read();
      assert.equal(h.gh.length, 2);
    } },
    { name: 'no PR on a run that ended an hour ago: 10 min', run: async () => {
      const h = host();
      const recent = { runEndedAt: NOW - HOUR };
      await read(recent); clock = NOW + 9 * MIN; await read(recent);
      assert.equal(h.gh.length, 1);
      clock = NOW + 10 * MIN; await read(recent);
      assert.equal(h.gh.length, 2);
    } },
    { name: 'a closed PR: shown to includeClosed callers only, from one answer held a day', run: async () => {
      const h = host({ list: [CLOSED] });
      assert.equal((await read({ runEndedAt: NOW - HOUR })).pr, null);
      assert.deepEqual((await read({ includeClosed: true, runEndedAt: NOW - HOUR })).pr, CLOSED);
      clock = NOW + DAY - 1; await read({ runEndedAt: NOW - HOUR });
      assert.equal(h.gh.length, 1);
    } },
    { name: 'a verdict caller needs a verdict: an OPEN answer stored without one is asked again', run: async () => {
      const h = host({ list: [OPEN], view: { statusCheckRollup: [], isDraft: false, reviewDecision: null, mergeable: 'MERGEABLE' } });
      assert.equal((await read()).from, 'host');
      const asked = await read({ withVerdict: true });
      assert.equal(asked.from, 'host');
      assert.equal(asked.pr.verdict.checks.state, 'none');
      assert.equal((await read({ withVerdict: true })).from, 'store');
      assert.equal((await read()).from, 'store');
      assert.deepEqual([lists(h), views(h)], [2, 1]);
    } },
  ]);
}));

test('concurrent reads join one lookup', () => withEnv(NO_REST, async () => {
  const h = host({ list: [MERGED], delay: 20 });
  const all = await Promise.all([read(), read(), read()]);
  assert.deepEqual(all.map((r) => r.pr.state), ['MERGED', 'MERGED', 'MERGED']);
  assert.equal(h.gh.length, 1);
}));

test('no remote-tracking ref: asked once a day, reads no PR, never unknown', () => withEnv(NO_REST, async () => {
  await checkRows([
    { name: 'one call, then none for 24 h, on a recent run too', run: async () => {
      const h = host({ pushed: false });
      const recent = { runEndedAt: NOW - HOUR };
      assert.deepEqual(await read(recent), { ok: true, pr: null, from: 'host' });
      clock = NOW + DAY - 1;
      assert.deepEqual(await read(recent), { ok: true, pr: null, from: 'store' });
      assert.equal(h.gh.length, 1);
      clock = NOW + DAY; await read(recent);
      assert.equal(h.gh.length, 2);
    } },
    { name: 'a failure there reads pr:null, not unknown', run: async () => {
      host({ pushed: false, list: { ok: false, stdout: '', stderr: 'HTTP 502', code: 1 } });
      assert.deepEqual(await read(), { ok: false, reason: 'gh-failed', last: null, unknown: false });
      assert.equal(prUnknownFromStore({ projectDir: '/r', head: 'feat/a' }), false);
    } },
  ]);
}));

test('a failed read keeps what is known and never writes an answer', () => withEnv(NO_REST, async () => {
  const bad = { ok: false, stdout: '', stderr: 'HTTP 502', code: 1 };
  const at = { projectDir: '/r', head: 'feat/a' };
  await checkRows([
    { name: 'nothing known on a pushed branch: unknown, marked, and cleared by the next answer', run: async () => {
      const h = host({ list: bad });
      assert.deepEqual(await read(), { ok: false, reason: 'gh-failed', last: null, unknown: true });
      assert.equal(prUnknownFromStore(at), true);
      h.list = [];
      assert.deepEqual(await read(), { ok: true, pr: null, from: 'host' });
      assert.equal(prUnknownFromStore(at), false);
    } },
    { name: 'the recorded PR is the last status', run: async () => {
      host({ list: bad, view: bad });
      assert.deepEqual(await read({ prUrl: URL_, known: OPEN }), { ok: false, reason: 'gh-failed', last: OPEN, unknown: false });
    } },
    { name: 'else the stored answer, however old', run: async () => {
      const h = host({ list: [OPEN] });
      await read();
      clock = NOW + 3 * DAY; h.list = bad;
      assert.deepEqual(await read(), { ok: false, reason: 'gh-failed', last: OPEN, unknown: false });
      assert.equal((await read()).last.state, 'OPEN', 'the failure wrote nothing');
    } },
    { name: 'a stored "no PR" is known: not unknown', run: async () => {
      const h = host();
      await read();
      clock = NOW + 3 * DAY; h.list = bad;
      assert.deepEqual(await read(), { ok: false, reason: 'gh-failed', last: null, unknown: false });
    } },
    { name: 'no host for this project (gh missing, an Azure-only machine): not unknown', run: async () => {
      await withEnv({ WORCA_ADO_TOKEN: 'pat' }, async () => {
        host();
        gitInfo.setRunner(async (cmd, args) => (cmd === 'git' && args[0] === 'for-each-ref'
          ? { ok: true, stdout: 'refs/remotes/origin/feat/a\n', stderr: '', code: 0 } : { ok: false, stdout: '', stderr: 'no gh', code: -1 }));
        assert.deepEqual(await read(), { ok: false, reason: 'gh-unavailable', last: null, unknown: false });
      });
    } },
  ]);
}));

test('a project no PR host here reads (another forge, a local remote) is "no PR": never unknown, no mark, held', () => withEnv(NO_REST, async () => {
  const at = { projectDir: '/r', head: 'feat/a' };
  const noGhHost = { ok: false, stdout: '', stderr: 'none of the git remotes configured for this repository point to a known GitHub host', code: 1 };
  const recent = { runEndedAt: NOW - HOUR };
  const noPr = (name, opts, calls, env = {}) => ({ name, run: () => withEnv(env, async () => {
    const h = host({ list: noGhHost, ...opts });
    await onRunEnded(at);
    assert.equal(prUnknownFromStore(at), false, 'run end leaves no mark');
    h.gh.length = 0;
    assert.deepEqual(await read(recent), { ok: true, pr: null, from: 'host' });
    assert.equal(prUnknownFromStore(at), false);
    assert.deepEqual(await read(recent), { ok: true, pr: null, from: 'store' });
    assert.deepEqual(h.gh.map((c) => c.split(' ').slice(0, 2).join(' ')), calls);
  }) });
  const readable = (name, opts) => ({ name, run: async () => {
    host({ list: noGhHost, ...opts });
    await onRunEnded(at);
    assert.equal(prUnknownFromStore(at), true, 'run end marks it');
    assert.deepEqual(await read(recent), { ok: false, reason: 'gh-failed', last: null, unknown: true });
  } });
  await checkRows([
    noPr('GitLab with gh installed', { remote: 'git@gitlab.com:o/r.git' }, ['pr list', 'auth token']),
    noPr('a local bare remote', { remote: '/srv/git/r.git' }, ['pr list']),
    noPr('Bitbucket without its credential, on a machine with an Azure DevOps one', { remote: 'git@bitbucket.org:o/r.git' }, [],
      { WORCA_ADO_TOKEN: 'pat' }),
    noPr('Bitbucket without any credential: gh cannot read it', { remote: 'git@bitbucket.org:o/r.git' }, ['pr list']),
    readable('GitHub Enterprise gh is logged in to', { remote: 'git@ghe.corp:o/r.git', logins: ['ghe.corp'] }),
    readable('a GitHub remote beside another forge', { remote: 'git@github.com:o/r.git', upstream: 'git@gitlab.com:o/r.git' }),
  ]);
}));

test('at the limit at most one read per resource until reset, then one ask after it', () => withEnv(NO_REST, async () => {
  const h = host();
  h.limited = true;
  const heads = ['a', 'b', 'c', 'd'];
  const first = await read({ head: 'a' });
  assert.deepEqual(first, { ok: false, reason: 'rate-limited', retryAt: NOW + 20 * MIN, last: null, unknown: true });
  assert.deepEqual(h.gh.map((c) => c.split(' ').slice(0, 2).join(' ')), ['pr list', 'api rate_limit']);
  for (const at of [0, 10 * MIN, 20 * MIN - 1]) {
    clock = NOW + at;
    for (const head of heads) assert.equal((await read({ head })).reason, 'rate-limited');
    await read({ head: 'e', prUrl: URL_, known: OPEN });
  }
  assert.equal(h.gh.length, 2, 'held reads make no request');
  h.limited = false; clock = NOW + 20 * MIN;
  assert.deepEqual(await read({ head: 'a' }), { ok: true, pr: null, from: 'host' });
  assert.equal(h.gh.length, 3);
}));

test('a GHE limit does not hold github.com', () => withEnv(NO_REST, async () => {
  const h = host();
  noteLimited({ host: 'ghe.corp', resource: 'graphql' }, { resetAt: NOW + 20 * MIN });
  assert.equal((await read()).ok, true);
  assert.equal((await read({ head: 'x', prUrl: 'https://ghe.corp/o/r/pull/1' })).reason, 'rate-limited');
  assert.equal(h.gh.length, 1);
}));

test('lookupHostOf: the PR URL\'s host, else the base remote\'s, asked once per project', () => withEnv(NO_REST, async () => {
  const h = host({ remote: 'git@ghe.corp:o/r.git' });
  assert.equal(await lookupHostOf({ projectDir: '/r', prUrl: URL_ }), 'github.com');
  assert.deepEqual(await Promise.all([lookupHostOf({ projectDir: '/r' }), lookupHostOf({ projectDir: '/r' })]), ['ghe.corp', 'ghe.corp']);
  await lookupHostOf({ projectDir: '/r' });
  assert.equal(h.git.filter((c) => c === 'remote -v').length, 1);
}));

test('a 429 from Bitbucket or Azure DevOps keeps the recorded PR', () => withEnv({ ...NO_REST, WORCA_BB_TOKEN: 't', WORCA_ADO_TOKEN: 'pat' }, async () => {
  await checkRows([
    ['Bitbucket', bitbucketPr, 'https://bitbucket.org/acme/api/pull-requests/12'],
    ['Azure DevOps', azurePr, 'https://dev.azure.com/acme/Shop/_git/api/pullrequest/9'],
  ].map(([name, rest, prUrl]) => ({ name, run: async () => {
    host();
    let calls = 0;
    rest._testing.setFetch(async () => { calls++; return { status: 429, ok: false, headers: { get: (k) => (k === 'retry-after' ? '120' : null) }, json: async () => ({}) }; });
    const known = { url: prUrl, number: 9, state: 'OPEN' };
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(await read({ prUrl, known }), { ok: false, reason: 'rate-limited', retryAt: NOW + 2 * MIN, last: known, unknown: false });
    }
    assert.equal(calls, 1);
  } })));
}));

test('one view answers a recorded open PR and its verdict (D7)', () => withEnv(NO_REST, async () => {
  const full = { ...OPEN, reviewDecision: 'APPROVED', statusCheckRollup: [{ __typename: 'CheckRun', name: 'u', status: 'COMPLETED', conclusion: 'SUCCESS' }] };
  await checkRows([
    { name: 'one call with both field sets', run: async () => {
      const h = host({ view: full });
      const r = await read({ prUrl: URL_, known: OPEN, withVerdict: true });
      assert.deepEqual(h.gh, [`pr view ${URL_} --json ${PR_FIELDS},reviewDecision,statusCheckRollup`]);
      assert.deepEqual(r.pr, { ...OPEN, verdict: { draft: false, reviewDecision: 'APPROVED', mergeable: 'MERGEABLE',
        checks: { state: 'passing', total: 1, failed: 0, pending: 0 } } });
    } },
    { name: 'a credential that cannot read checks: the PR is read alone, without a verdict', run: async () => {
      const h = host();
      const calls = [];
      gitInfo.setRunner(async (cmd, args) => {
        if (cmd !== 'gh') return { ok: true, stdout: '', stderr: '', code: 0 };
        calls.push(args.join(' '));
        return args[4] === PR_FIELDS ? { ok: true, stdout: JSON.stringify(OPEN), stderr: '', code: 0 }
          : { ok: false, stdout: '', stderr: 'Resource not accessible by integration', code: 1 };
      });
      const r = await lookupPrForBranch({ projectDir: h.dir, head: 'feat/a', prUrl: URL_, withVerdict: true });
      assert.deepEqual(r, { ok: true, pr: { ...OPEN, verdict: null } });
      assert.equal(calls.length, 2);
    } },
  ]);
}));

test('github.com and GHE lookups keep gh pr list / gh pr view (D14)', () => withEnv(NO_REST, async () => {
  for (const [remote, prUrl] of [['git@github.com:o/r.git', URL_], ['git@ghe.corp:o/r.git', 'https://ghe.corp/o/r/pull/3']]) {
    const h = host({ remote, view: { ...OPEN, url: prUrl } });
    await read();
    await read({ head: 'b', prUrl, known: { ...OPEN, url: prUrl } });
    assert.deepEqual(h.gh, [`pr list --head feat/a --state all --json ${PR_FIELDS} --limit 30`, `pr view ${prUrl} --json ${PR_FIELDS}`], remote);
  }
}));

test('after createPr, push, ready and close the next read asks', () => withEnv(NO_REST, async () => {
  const other = (h) => read({ head: 'other' }).then(() => h.gh.length);
  const writes = [
    ['createPr', () => createPr({ projectDir: '/r', base: 'main', head: 'feat/a', title: 'T' }), {}],
    ['pushBranch', () => pushBranch('/r', 'feat/a'), {}],
    ['markPrReady', () => markPrReady({ prUrl: URL_ }), { prUrl: URL_, known: OPEN }],
    ['closePr', () => closePr({ prUrl: URL_ }), { prUrl: URL_, known: OPEN }],
  ];
  await checkRows(writes.map(([name, write, opts]) => ({ name: `after ${name}`, run: async () => {
    const h = host({ view: OPEN });
    await read(opts);
    await read({ head: 'other' });
    assert.equal((await read(opts)).from, 'store');
    assert.equal((await write()).ok, true);
    const before = h.gh.length;
    assert.equal((await read(opts)).from, 'host');
    assert.equal(h.gh.length, before + 1);
    assert.equal(await other(h), before + 1, 'another branch keeps its answer');
  } })));
}));

test('C1: a lookup in flight while Worca writes does not store its older answer', () => withEnv(NO_REST, async () => {
  const h = host({ delay: 30 });
  const slow = read();
  await new Promise((r) => setTimeout(r, 5));
  await createPr({ projectDir: '/r', base: 'main', head: 'feat/a', title: 'T' });
  await slow;
  assert.equal((await read()).from, 'host');
  assert.equal(lists(h), 2);
}));

test('after run end the next read asks and the CLI reads unknown until answered', () => withEnv(NO_REST, async () => {
  const at = { projectDir: '/r', head: 'feat/a' };
  await checkRows([
    { name: 'a pushed branch with no PR', run: async () => {
      const h = host();
      await read();
      await onRunEnded(at);
      assert.equal(prUnknownFromStore(at), true);
      assert.equal((await read()).from, 'host');
      assert.equal(h.gh.length, 2);
      assert.equal(prUnknownFromStore(at), false);
    } },
    { name: 'a never-pushed branch: no mark', run: async () => {
      host({ pushed: false });
      await onRunEnded(at);
      assert.equal(prUnknownFromStore(at), false);
    } },
    { name: 'a recorded PR: its answer is dropped, no mark', run: async () => {
      const h = host({ view: OPEN });
      await read({ prUrl: URL_, known: OPEN });
      await onRunEnded({ ...at, prUrl: URL_ });
      assert.equal(prUnknownFromStore(at), false);
      assert.equal((await read({ prUrl: URL_, known: OPEN })).from, 'host');
      assert.equal(h.gh.length, 2);
    } },
    { name: 'without a PR host: no mark', run: async () => {
      host();
      gitInfo.setRunner(async (cmd, args) => (cmd === 'git' && args[0] === 'for-each-ref'
        ? { ok: true, stdout: 'refs/remotes/origin/feat/a\n', stderr: '', code: 0 } : { ok: false, stdout: '', stderr: 'no gh', code: -1 }));
      await onRunEnded(at);
      assert.equal(prUnknownFromStore(at), false);
    } },
  ]);
}));

test('without an opted-in store every read asks, with today\'s calls', () => withEnv(NO_REST, async () => {
  const h = host({ list: [MERGED] });
  store.suspend(); limits.suspend();
  await read(); await read();
  assert.deepEqual([h.gh.length, h.git.length], [2, 0]);
}));
