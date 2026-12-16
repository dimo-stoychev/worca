// test/bitbucket-server.test.mjs
// Self-hosted Bitbucket Server (Data Center) support: the shared URL parser, the credentials module
// (host allowlist, Bearer token → per-call git http.extraHeader, strip), the forge routing, host-credentials'
// gitEnvFor arm, and the PR REST client (via an injectable fetch) — create (reuse/fork/404), view, find-by-branch,
// available, the PR Watch snapshot + checks read (#1792, faked REST against the live contract we probed), and the
// explicit unsupported answers for comment/thread writes. Offline.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as shared from '../src/shared/bitbucket-server-remote.mjs';
import * as cred from '../src/core/bitbucket-server-credentials.mjs';
import * as forge from '../src/core/forge.mjs';
import { gitEnvFor, stripHostCredentials, hostLookupNeeded } from '../src/core/host-credentials.mjs';
import * as serverPr from '../src/core/pr/bitbucket-server.mjs';
import { collectTriggers } from '../src/core/pr-watch.mjs';
import { withEnv } from './helpers/with-env.mjs';

const HOSTS = { WORCA_BB_SERVER_HOSTS: 'bbs.example.com,bbs.test' };
const ENV = { WORCA_BB_SERVER_HOSTS: 'bbs.example.com', WORCA_BB_SERVER_TOKEN: 'tok' };
const REPO = { name: 'origin', host: 'bbs.example.com', owner: 'PROJ', repo: 'api' };
const PR_URL = 'https://bbs.example.com/projects/PROJ/repos/api/pull-requests/7';

const res = (status, body) => ({ status, ok: status >= 200 && status < 300,
  headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined, authorization: (init.headers || {}).authorization });
    for (const r of routes) if (r.match.test(u) && (!r.method || r.method === (init.method || 'GET'))) return typeof r.reply === 'function' ? r.reply(u, init) : r.reply;
    throw new Error(`unrouted ${init.method || 'GET'} ${u}`);
  };
  fn.calls = calls;
  return fn;
}
// Server PR objects carry fromRef/toRef (refs/heads/…) and a version; never a synchronous mergeability.
const prJson = (extra = {}) => ({ id: 7, state: 'OPEN', version: 1, title: 'T',
  fromRef: { id: 'refs/heads/feat/x', repository: { slug: 'api', project: { key: 'PROJ' } } },
  toRef: { id: 'refs/heads/main' }, ...extra });
const API = (tail = '') => `https://bbs.example.com/rest/api/1.0/projects/PROJ/repos/api${tail}`;
afterEach(() => { serverPr._testing.reset(); try { forge._testing?.reset?.(); } catch {} });

// ── shared parser ────────────────────────────────────────────────────────────
test('parseBitbucketServerPrUrl: web URL → coords + canonical', () => {
  assert.deepEqual(shared.parseBitbucketServerPrUrl(`${PR_URL}/`), { host: 'bbs.example.com', key: 'PROJ', slug: 'api', number: 7, url: PR_URL });
  assert.deepEqual(shared.parseBitbucketServerPrUrl(`${PR_URL}/diff`), shared.parseBitbucketServerPrUrl(PR_URL));
  assert.equal(shared.parseBitbucketServerPrUrl('https://bbs.example.com/projects/PROJ/repos/api/pull-requests/0'), null);
  assert.equal(shared.parseBitbucketServerPrUrl('https://bitbucket.org/acme/api/pull-requests/7'), null);
  assert.equal(shared.parseBitbucketServerPrUrl(''), null);
  assert.equal(shared.bitbucketServerPrUrl({ host: 'bbs.example.com', key: 'PROJ', slug: 'api' }, 7), PR_URL);
});

// ── credentials ──────────────────────────────────────────────────────────────
test('bitbucket-server credentials: allowlist, token roles, git env injection, strip', () => {
  assert.deepEqual([...cred.bitbucketServerHosts(HOSTS)], ['bbs.example.com', 'bbs.test']);
  assert.equal(cred.isBitbucketServerHost('BBS.EXAMPLE.com', HOSTS), true);
  assert.equal(cred.isBitbucketServerHost('bbs.example.com', {}), false);
  assert.equal(cred.isBitbucketServerHost(null, HOSTS), false);

  assert.deepEqual(cred.readBitbucketServerCredentials({ WORCA_BB_SERVER_TOKEN: 't' }), { mode: 'single', read: 't', write: 't' });
  assert.deepEqual(cred.readBitbucketServerCredentials({ WORCA_BB_SERVER_READ_TOKEN: 'r', WORCA_BB_SERVER_WRITE_TOKEN: 'w' }), { mode: 'split', read: 'r', write: 'w' });
  assert.equal(cred.readBitbucketServerCredentials({}).mode, 'none');

  const env = cred.bitbucketServerEnv('write', 'bbs.example.com', { WORCA_BB_SERVER_TOKEN: 'tok', GH_TOKEN: 'g', WORCA_BB_TOKEN: 'b', WORCA_ADO_TOKEN: 'a' });
  assert.equal(env.GIT_CONFIG_COUNT, '2');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.https://bbs.example.com/.extraHeader');
  assert.equal(env.GIT_CONFIG_VALUE_0, '', 'an empty value first resets a gitconfig-rendered Authorization header');
  assert.equal(env.GIT_CONFIG_KEY_1, 'http.https://bbs.example.com/.extraHeader');
  assert.equal(env.GIT_CONFIG_VALUE_1, 'Authorization: Bearer tok');
  assert.equal(env.GH_TOKEN, undefined); assert.equal(env.WORCA_BB_TOKEN, undefined); assert.equal(env.WORCA_ADO_TOKEN, undefined);

  assert.deepEqual(cred.stripBitbucketServerCredentials({ WORCA_BB_SERVER_TOKEN: 't', WORCA_BB_SERVER_READ_TOKEN: 'r', KEEP: '1' }), { KEEP: '1' });
});

test('stripHostCredentials and hostLookupNeeded cover Bitbucket Server', () => {
  assert.equal(stripHostCredentials({ WORCA_BB_SERVER_TOKEN: 't', GH_TOKEN: 'g' }).WORCA_BB_SERVER_TOKEN, undefined);
  assert.equal(hostLookupNeeded({ env: { WORCA_BB_SERVER_TOKEN: 't' } }), true);
  assert.equal(hostLookupNeeded({ env: {} }), false);
});

test('gitEnvFor: a Bitbucket Server remote gets the Bearer extraHeader and no other host credential', async () => {
  await withEnv({ ...HOSTS }, async () => {
    const r = await gitEnvFor('read', 'https://bbs.example.com/scm/PROJ/api.git', {
      base: { WORCA_BB_SERVER_TOKEN: 'tok', GH_TOKEN: 'g', WORCA_BB_TOKEN: 'b', WORCA_ADO_TOKEN: 'a' },
    });
    assert.equal(r.error, null);
    assert.equal(r.env.GIT_CONFIG_VALUE_0, '', 'the empty reset entry comes first');
    assert.equal(r.env.GIT_CONFIG_VALUE_1, 'Authorization: Bearer tok');
    assert.equal(r.env.GH_TOKEN, undefined); assert.equal(r.env.WORCA_BB_TOKEN, undefined); assert.equal(r.env.WORCA_ADO_TOKEN, undefined);
  });
});

test('gitEnvFor: the Server token never rides a git call to github.com, Azure DevOps or bitbucket.org', async () => {
  await withEnv({ ...HOSTS }, async () => {
    const base = { WORCA_BB_SERVER_TOKEN: 'tok', WORCA_GH_READ_TOKEN: 'g', WORCA_BB_TOKEN: 'b', WORCA_ADO_TOKEN: 'a',
      WORCA_GH_APP_ID: '', WORCA_GH_INSTALLATION_ID: '', WORCA_GH_KEY_FILE: '' };
    for (const url of ['https://github.com/acme/api.git', 'https://dev.azure.com/org/proj/_git/repo', 'https://bitbucket.org/acme/api.git']) {
      const r = await gitEnvFor('read', url, { base });
      assert.equal(r.error, null);
      assert.equal(r.env.WORCA_BB_SERVER_TOKEN, undefined, `Server token stripped for ${url}`);
      assert.equal(r.env.WORCA_BB_SERVER_READ_TOKEN, undefined, `Server read token stripped for ${url}`);
    }
  });
});

// ── forge routing ────────────────────────────────────────────────────────────
test('forgeOf / forgeOfPrUrl / prIdentity route an allow-listed Bitbucket Server', async () => {
  await withEnv(HOSTS, () => {
    assert.equal(forge.forgeOf(REPO), 'bitbucket-server');
    assert.equal(forge.forgeOf({ host: 'github.com', owner: 'a', repo: 'b' }), 'github');
    assert.equal(forge.forgeOf({ host: 'bbs-else.com', owner: 'a', repo: 'b' }), null, 'non-allow-listed host stays plain git');
    assert.equal(forge.forgeOfPrUrl(PR_URL), 'bitbucket-server');
    assert.equal(forge.forgeOfPrUrl('https://bbs-else.com/projects/PROJ/repos/api/pull-requests/7'), null);
    const id = forge.prIdentity(PR_URL);
    assert.equal(id.forge, 'bitbucket-server');
    assert.equal(id.repo, 'api'); assert.equal(id.number, 7);
    assert.equal(id.key, 'bbs.example.com/proj/api/pull-requests/7');
  });
});

// ── PR REST client ───────────────────────────────────────────────────────────
test('pr client: createPr creates, reuses, refuses forks, surfaces a 404; Bearer auth', async () => {
  const f = fakeFetch([
    { match: /pull-requests\?state=OPEN/, reply: res(200, { values: [], isLastPage: true }) },
    { match: /pull-requests$/, method: 'POST', reply: res(201, prJson({ id: 9 })) },
  ]);
  serverPr._testing.setFetch(f);
  const r = await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', body: 'B', baseRepo: REPO, env: ENV });
  assert.deepEqual(r, { ok: true, url: PR_URL.replace('/7', '/9'), number: 9, existed: false });
  const post = f.calls.find((c) => c.method === 'POST');
  assert.equal(post.authorization, 'Bearer tok');
  assert.deepEqual(post.body.fromRef, { id: 'refs/heads/feat/x', repository: { slug: 'api', project: { key: 'PROJ' } } });
  assert.deepEqual(post.body.toRef, { id: 'refs/heads/main', repository: { slug: 'api', project: { key: 'PROJ' } } });
});

test('pr client: an already-open pair is reused, a fork/bad-remote is refused', async () => {
  const f = fakeFetch([{ match: /pull-requests\?state=OPEN/, reply: res(200, { values: [prJson()], isLastPage: true }) }]);
  serverPr._testing.setFetch(f);
  assert.deepEqual(await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', body: 'B', baseRepo: REPO, env: ENV }),
    { ok: true, url: PR_URL, number: 7, existed: true });
  assert.equal(f.calls.some((c) => c.method === 'POST'), false, 'no duplicate create');
  const fork = await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', body: 'B', baseRepo: REPO,
    pushRepo: { host: 'bbs.example.com', owner: 'OTHER', repo: 'fork' }, env: ENV });
  assert.equal(fork.ok, false); assert.equal(fork.kind, 'unsupported');
  const notServer = await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', body: 'B',
    baseRepo: { host: 'github.com', owner: 'a', repo: 'b' }, env: ENV });
  assert.equal(notServer.ok, false);
});

test('pr client: a branch 404 surfaces as { ok:false, kind: failed } and 401 as auth', async () => {
  const f = fakeFetch([
    { match: /pull-requests\?state=OPEN/, reply: res(404, { errors: [{ message: 'no such branch' }] }) },
  ]);
  serverPr._testing.setFetch(f);
  const r = await serverPr.createPr({ base: 'develop', head: 'nope', title: 'T', body: 'B', baseRepo: REPO, env: ENV });
  assert.equal(r.ok, false); assert.equal(r.kind, 'failed');
  assert.match(r.error, /404/);
});

test('pr client: viewPr and findPrForBranch (client-side source matching, state=ALL, includeClosed)', async () => {
  const open = prJson({ fromRef: { id: 'refs/heads/feat/x' } });                                  // id 7
  const merged = prJson({ id: 2, state: 'MERGED', fromRef: { id: 'refs/heads/feat/x' } });
  const declined = prJson({ id: 3, state: 'DECLINED', fromRef: { id: 'refs/heads/feat/x' } });
  const elsewhere = prJson({ id: 4, state: 'OPEN', fromRef: { id: 'refs/heads/elsewhere' } });
  // The fake honors Server's single-value state query (as a real Server would): repeated state= params are not a union.
  const byState = (u) => (/[?&]state=([^&]+)/.exec(String(u)) || [])[1] || 'OPEN';
  const f = fakeFetch([
    { match: /pull-requests\/7$/, reply: res(200, open) },
    { match: /pull-requests\?/, reply: (u) => {
      const state = byState(u).toUpperCase();
      const per = { OPEN: [open, elsewhere], MERGED: [merged], DECLINED: [declined], ALL: [open, elsewhere, merged, declined] };
      return res(200, { values: per[state] || [], isLastPage: true });
    } },
  ]);
  serverPr._testing.setFetch(f);
  const v = await serverPr.viewPr({ prUrl: PR_URL, env: ENV, withMergeable: true });
  assert.deepEqual(v, { state: 'OPEN', url: PR_URL, number: 7, isDraft: false, mergeable: 'UNKNOWN' });
  const found = await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV });
  assert.equal(found.state, 'OPEN');
  const closed = await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, includeClosed: true, env: ENV });
  assert.equal(closed.state, 'OPEN', 'OPEN still wins with includeClosed');
  assert.equal(await serverPr.findPrForBranch({ head: 'nope', baseRepo: REPO, env: ENV }), null, 'no PR for an unknown branch');
});

test('pr client: a merged-only branch is found via state=ALL — repeated state= params would lose it', async () => {
  const merged = prJson({ id: 2, state: 'MERGED', fromRef: { id: 'refs/heads/feat/x' }, toRef: { id: 'refs/heads/main' } });
  const f = fakeFetch([
    { match: /pull-requests\?/, reply: (u) => (/[?&]state=ALL\b/.test(String(u))
      ? res(200, { values: [merged], isLastPage: true }) : res(200, { values: [], isLastPage: true })) },
  ]);
  serverPr._testing.setFetch(f);
  const hit = await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV });
  assert.equal(hit && hit.state, 'MERGED');
  const listUrls = f.calls.filter((c) => /pull-requests\?/.test(c.url)).map((c) => c.url);
  assert.ok(listUrls.length > 0 && listUrls.every((u) => /[?&]state=ALL\b/.test(u)), `one state=ALL lookup, got: ${listUrls.join(' | ')}`);
  assert.ok(listUrls.every((u) => !/[?&]state=OPEN[^&]*&state=/.test(u)), 'never repeated state= parameters');
});

test('pr client: paging follows the server nextPageStart (a smaller limit than asked) until isLastPage', async () => {
  const merged = prJson({ id: 12, state: 'MERGED', fromRef: { id: 'refs/heads/feat/x' }, toRef: { id: 'refs/heads/main' } });
  // A real server may cap each page below the asked 100 and continue at nextPageStart; the old code stopped after
  // any page with fewer than 100 rows and guessed the next start = page*100, missing the branch PR on page 2.
  const filler = [prJson({ id: 1, fromRef: { id: 'refs/heads/other' } }), prJson({ id: 2, fromRef: { id: 'refs/heads/other' } })];
  const f = fakeFetch([
    { match: /pull-requests\?state=ALL&.*&start=0$/, reply: res(200, { values: filler, isLastPage: false, nextPageStart: 25 }) },
    { match: /pull-requests\?state=ALL&.*&start=25$/, reply: res(200, { values: [merged], isLastPage: true }) },
  ]);
  serverPr._testing.setFetch(f);
  const hit = await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV });
  assert.equal(hit && hit.state, 'MERGED');
  const urls = f.calls.filter((c) => /pull-requests\?/.test(c.url)).map((c) => c.url);
  assert.deepEqual(urls.map((u) => /start=(\d+)$/.exec(u)[1]), ['0', '25'], 'page 2 starts where the server said, not at 100');
});

test('pr client: branch lookups filter server-side (at + direction=OUTGOING) and read at most 5 pages', async () => {
  const f = fakeFetch([{ match: /pull-requests\?/, reply: res(200, { values: [], isLastPage: true }) }]);
  serverPr._testing.setFetch(f);
  assert.equal(await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV }), null);
  await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', baseRepo: REPO, env: ENV }).catch(() => null);
  const lists = f.calls.filter((c) => /pull-requests\?/.test(c.url)).map((c) => new URL(c.url).searchParams);
  assert.deepEqual(lists.map((q) => q.get('state')), ['ALL', 'OPEN'], 'lookup asks ALL, the create duplicate check OPEN');
  for (const q of lists) {
    assert.equal(q.get('at'), 'refs/heads/feat/x');
    assert.equal(q.get('direction'), 'OUTGOING');
  }

  // A server that ignores the filter and never says isLastPage costs at most 5 requests, not the whole history.
  let n = 0;
  const endless = fakeFetch([{ match: /pull-requests\?/, reply: () => {
    n += 1;
    return res(200, { values: [prJson({ id: 100 + n, fromRef: { id: 'refs/heads/other' } })], isLastPage: false, nextPageStart: n * 100 });
  } }]);
  serverPr._testing.setFetch(endless);
  assert.equal(await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV }), null);
  assert.equal(endless.calls.length, 5);
});

test('pr client: a same-named branch in another repository is never ours; own repo matches case-insensitively', async () => {
  const fork = prJson({ id: 5, fromRef: { id: 'refs/heads/feat/x', repository: { slug: 'api', project: { key: 'OTHER' } } } });
  const forkSlug = prJson({ id: 6, fromRef: { id: 'refs/heads/feat/x', repository: { slug: 'api-fork', project: { key: 'PROJ' } } } });
  const f = fakeFetch([
    { match: /pull-requests\?/, reply: res(200, { values: [fork, forkSlug], isLastPage: true }) },
    { match: /pull-requests$/, method: 'POST', reply: res(201, prJson({ id: 9 })) },
  ]);
  serverPr._testing.setFetch(f);
  assert.equal(await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV }), null, 'a fork PR is not this branch\'s PR');
  const r = await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', baseRepo: REPO, env: ENV });
  assert.deepEqual(r, { ok: true, url: PR_URL.replace('/7', '/9'), number: 9, existed: false }, 'a fork PR is not reused');

  const mixed = prJson({ fromRef: { id: 'refs/heads/feat/x', repository: { slug: 'API', project: { key: 'proj' } } } });
  serverPr._testing.setFetch(fakeFetch([{ match: /pull-requests\?/, reply: res(200, { values: [mixed], isLastPage: true }) }]));
  assert.equal((await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV }))?.number, 7);
});

test('pr client: strict lookups throw classified errors; without strict a failure reads null; 404 is always null', async () => {
  const fail500 = fakeFetch([{ match: /./, reply: res(500, { errors: [{ message: 'boom' }] }) }]);
  serverPr._testing.setFetch(fail500);
  assert.equal(await serverPr.viewPr({ prUrl: PR_URL, env: ENV }), null);
  assert.equal(await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV }), null);
  await assert.rejects(serverPr.viewPr({ prUrl: PR_URL, env: ENV, strict: true }), { kind: 'failed', status: 500 });
  await assert.rejects(serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV, strict: true }), { kind: 'failed' });

  serverPr._testing.setFetch(fakeFetch([{ match: /./, reply: res(404, { errors: [{ message: 'gone' }] }) }]));
  assert.equal(await serverPr.viewPr({ prUrl: PR_URL, env: ENV, strict: true }), null, 'a 404 is "no PR"');

  serverPr._testing.setFetch(fakeFetch([{ match: /./, reply: res(401, {}) }]));
  await assert.rejects(serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV, strict: true }), { kind: 'auth' });

  serverPr._testing.setFetch(async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(serverPr.viewPr({ prUrl: PR_URL, env: ENV, strict: true }), { kind: 'network' });

  serverPr._testing.setFetch(fakeFetch([{ match: /./, reply: res(200, { id: 7 }) }]));
  await assert.rejects(serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV, strict: true }), { kind: 'failed' },
    'a listing without values is a failure, not "no PR"');
  await assert.rejects(serverPr.viewPr({ prUrl: PR_URL, env: ENV, strict: true }), { kind: 'failed' }, 'a PR without a state too');

  const before = Date.now();
  serverPr._testing.setFetch(async () => ({ status: 429, ok: false, headers: { get: (k) => (k === 'retry-after' ? '120' : null) },
    json: async () => ({}) }));
  await assert.rejects(serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV, strict: true }), (e) => {
    assert.equal(e.kind, 'rate-limited');
    assert.ok(e.retryAt >= before + 119_000, `retryAt honours Retry-After, got ${e.retryAt - before} ms`);
    return true;
  });
});

test('git-info: a failed Bitbucket Server lookup is a failure, never "no PR" (the PR status store keeps its answer)', async () => {
  const gi = await import('../src/core/git-info.mjs');
  await withEnv(ENV, async () => {
    serverPr._testing.setFetch(fakeFetch([{ match: /./, reply: res(503, {}) }]));
    assert.deepEqual(await gi.lookupPrForBranch({ projectDir: '/nonexistent', head: 'feat/x', prUrl: PR_URL }), { ok: false, reason: 'failed' });
    serverPr._testing.setFetch(async () => ({ status: 429, ok: false, headers: { get: () => null }, json: async () => ({}) }));
    const limited = await gi.lookupPrForBranch({ projectDir: '/nonexistent', head: 'feat/x', prUrl: PR_URL });
    assert.equal(limited.ok, false);
    assert.equal(limited.reason, 'rate-limited');
    assert.ok(Number.isFinite(limited.retryAt));
    serverPr._testing.setFetch(fakeFetch([
      { match: /pull-requests\/7$/, reply: res(200, prJson({ state: 'MERGED' })) },
    ]));
    assert.deepEqual(await gi.lookupPrForBranch({ projectDir: '/nonexistent', head: 'feat/x', prUrl: PR_URL }),
      { ok: true, pr: { state: 'MERGED', url: PR_URL, number: 7, isDraft: false, mergeable: 'UNKNOWN' } });
  });
});

test('pr client: a personal repository (~owner) is refused with a clear message, no REST call leaves', async () => {
  const personal = { host: 'bbs.example.com', owner: '~jdoe', repo: 'api' };
  const f = fakeFetch([]);
  serverPr._testing.setFetch(f);
  assert.deepEqual(await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', baseRepo: personal, env: ENV }),
    { ok: false, kind: 'unsupported', error: 'Bitbucket Server personal repositories (~<name>) are not supported for pull requests: use a project repository' });
  assert.equal(await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: personal, env: ENV }), null);
  assert.equal(f.calls.length, 0, 'a personal repository never touches the server');
});

test('pr client: markReady PUT and closePr decline/comment request shapes; request() allowlists the host', async () => {
  const draft = prJson({ draft: true, reviewers: [{ user: { name: 'ann' } }] });
  const f = fakeFetch([
    { match: /pull-requests\/7$/, method: 'GET', reply: res(200, draft) },
    { match: /pull-requests\/7$/, method: 'PUT', reply: res(200, prJson()) },
  ]);
  serverPr._testing.setFetch(f);
  assert.deepEqual(await serverPr.markReady({ prUrl: PR_URL, env: ENV }), { ok: true });
  const put = f.calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.version, 1, 'the PUT carries the version so the update is not refused as out of date');
  assert.equal(put.body.draft, false);
  assert.deepEqual(put.body.reviewers, [{ user: { name: 'ann' } }]);

  // closePr: a comment is POSTed first (like Cloud), the decline sends the version in the URL and the body.
  const f2 = fakeFetch([
    { match: /pull-requests\/7$/, reply: res(200, prJson()) },
    { match: /pull-requests\/7\/comments$/, method: 'POST', reply: res(201, {}) },
    { match: /pull-requests\/7\/decline/, method: 'POST', reply: res(200, {}) },
  ]);
  serverPr._testing.setFetch(f2);
  assert.deepEqual(await serverPr.closePr({ prUrl: PR_URL, comment: 'superseded by #9', env: ENV }), { ok: true });
  const decline = f2.calls.find((c) => /\/decline/.test(c.url));
  assert.match(decline.url, /decline\?version=1$/, 'the decline names the version as a query parameter too');
  assert.deepEqual(decline.body, { version: 1 });
  const comment = f2.calls.find((c) => /\/comments$/.test(c.url));
  assert.deepEqual(comment.body, { text: 'superseded by #9' });
  // A comment that fails refuses the close instead of losing the reason: the PR GET answers, the comment POST is
  // refused, and no decline is sent.
  const f3 = fakeFetch([
    { match: /pull-requests\/7$/, method: 'GET', reply: res(200, prJson()) },
    { match: /pull-requests\/7\/comments$/, method: 'POST', reply: res(500, { errors: [{ message: 'nope' }] }) },
    { match: /pull-requests\/7\/decline/, method: 'POST', reply: res(200, {}) },
  ]);
  serverPr._testing.setFetch(f3);
  const refused = await serverPr.closePr({ prUrl: PR_URL, comment: 'why', env: ENV });
  assert.equal(refused.ok, false);
  assert.match(refused.error, /close comment/, 'the refusal names the comment, not an unrouted request');
  assert.ok(f3.calls.some((c) => /\/comments$/.test(c.url)), 'the comment POST was attempted');
  assert.equal(f3.calls.some((c) => /\/decline/.test(c.url)), false, 'no decline after a failed comment');

  // request() refuses a host outside the allowlist even when a URL is handed in directly (defense in depth).
  const f4 = fakeFetch([{ match: /bbs-else\.example|bbs\.example/, reply: res(200, prJson()) }]);
  serverPr._testing.setFetch(f4);
  const offList = await serverPr.viewPr({ prUrl: 'https://bbs-else.example.com/projects/PROJ/repos/api/pull-requests/7', env: ENV });
  assert.equal(offList, null, 'a non-allow-listed host answers like an auth failure: no request leaves');
  assert.equal(f4.calls.length, 0, 'no network call to a host outside WORCA_BB_SERVER_HOSTS');
});

test('pr client: an open limit window holds lookups, never the reads inside a write (create, mark ready, close)', async () => {
  const limits = await import('../src/core/host-rate-limit.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'bbs-limits-'));
  try {
    const f = fakeFetch([
      { match: /pull-requests\?state=OPEN&/, reply: res(200, { values: [], isLastPage: true }) },
      { match: /pull-requests$/, method: 'POST', reply: res(201, prJson({ id: 8 })) },
      { match: /pull-requests\/7$/, method: 'GET', reply: res(200, prJson({ draft: true })) },
      { match: /pull-requests\/7$/, method: 'PUT', reply: res(200, prJson()) },
      { match: /pull-requests\/7\/comments$/, method: 'POST', reply: res(201, {}) },
      { match: /pull-requests\/7\/decline/, method: 'POST', reply: res(200, {}) },
    ]);
    serverPr._testing.setFetch(f);
    limits._testing.useDir(dir);
    limits.noteLimited(limits.readLimitKey('bbs.example.com'), { retryAfter: '600' });

    await assert.rejects(serverPr.viewPr({ prUrl: PR_URL, env: ENV, strict: true }), { kind: 'rate-limited' });
    assert.equal(f.calls.length, 0, 'a lookup waits for the window: no request leaves');

    const created = await serverPr.createPr({ base: 'main', head: 'feat/x', title: 'T', baseRepo: REPO, env: ENV });
    assert.equal(created.ok, true, `createPr is not held: ${created.error || ''}`);
    assert.ok(f.calls.some((c) => c.method === 'GET' && /state=OPEN&/.test(c.url)), 'the duplicate check still ran');
    assert.deepEqual(await serverPr.markReady({ prUrl: PR_URL, env: ENV }), { ok: true });
    assert.ok(f.calls.some((c) => c.method === 'PUT'), 'mark ready read the PR and sent the PUT');
    assert.deepEqual(await serverPr.closePr({ prUrl: PR_URL, comment: 'why', env: ENV }), { ok: true });
    assert.ok(f.calls.some((c) => /\/decline/.test(c.url)), 'close read the PR and declined it');
  } finally {
    limits._testing.reset();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pr client: available mirrors config; comment/thread writes answer unsupported, not a crash', async () => {
  assert.equal((await serverPr.available({ env: ENV })).ok, true);
  assert.equal((await serverPr.available({ env: { WORCA_BB_SERVER_TOKEN: 't' } })).ok, false);
  assert.equal((await serverPr.available({ env: { WORCA_BB_SERVER_HOSTS: 'bbs.example.com' } })).ok, false);
  assert.equal((await serverPr.failedBuildLog()).ok, false);
  assert.equal((await serverPr.replyToThread()).ok, false);
  assert.equal((await serverPr.prComment()).ok, false);
  await withEnv(ENV, async () => assert.equal((await serverPr.available()).ok, true));
});

// ── PR Watch + checks (#1792): the live REST contract, faked ────────────────
// PR detail: /pull-requests/7 (fromRef/toRef carry latestCommit); head/base build status on
// /rest/build-status/latest/commits/{sha}; comments+approvals on /pull-requests/7/activities; behind on
// /compare/commits?from=BASE&to=HEAD (the base commits the head lacks); mergeability on /pull-requests/7/merge.
const HEAD = 'a'.repeat(40); const BASE = 'b'.repeat(40);
const watchPr = (extra = {}) => ({ id: 7, state: 'OPEN', version: 3, title: 'T', draft: false,
  fromRef: { id: 'refs/heads/feat/x', latestCommit: HEAD, repository: { slug: 'api', project: { key: 'PROJ' } } },
  toRef: { id: 'refs/heads/main', latestCommit: BASE }, author: { user: { name: 'JDOE', slug: 'jdoe' } },
  reviewers: [], ...extra });
const status = (state, name = 'CI') => ({ state, name, key: `${name}-k`, url: `https://jenkins.example/job/${name}`,
  description: `${name} ${state}`, dateAdded: 1_700_000_000_000 });
const page = (values) => ({ values, isLastPage: true, size: values.length, start: 0 });
const commit = (n) => ({ id: String(n).repeat(40).slice(0, 40) });
const WATCH_ROUTES = [
  { match: /pull-requests\/7$/, reply: res(200, watchPr()) },
  { match: /pull-requests\/7\/merge$/, reply: res(200, { canMerge: true, conflicted: false, outcome: 'CLEAN', vetoes: [] }) },
  { match: /rest\/build-status\/latest\/commits\/aaaa/, reply: res(200, page([status('FAILED')])) },
  { match: /rest\/build-status\/latest\/commits\/bbbb/, reply: res(200, page([status('SUCCESSFUL')])) },
  // The base commits the head lacks: from=BASE&to=HEAD. The other direction (the head's own commits) answers
  // differently, so a swapped query shows in behindBy.
  { match: new RegExp(`compare/commits\\?from=${BASE}&to=${HEAD}&`), reply: res(200, page([commit(1), commit(2)])) },
  { match: /compare\/commits/, reply: res(200, page([commit(3), commit(4), commit(5), commit(6), commit(7)])) },
  { match: /pull-requests\/7\/activities/, reply: res(200, page([
    { id: 11, action: 'COMMENTED', createdAt: 1_700_000_000_000, user: { name: 'reviewbot' },
      comment: { id: 21, version: 1, text: 'please fix the widget',
        author: { name: 'reviewbot', user: { name: 'reviewbot' } }, createdDate: 1_700_000_000_000, updatedDate: 1_700_000_000_000 } },
    { id: 12, action: 'APPROVED', createdAt: 1_700_000_000_000, user: { name: 'ann' } },
  ])) },
];

test('prWatchSnapshot: PR detail + build status + activities feed the gh snapshot shape', async () => {
  serverPr._testing.setFetch(fakeFetch(WATCH_ROUTES));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  const pr = snap.pr;
  assert.deepEqual(
    { state: pr.state, branch: pr.branch, headSha: pr.headSha, base: pr.base, baseSha: pr.baseSha,
      author: pr.author.login, mergeable: pr.mergeable, behindBy: pr.behindBy },
    { state: 'OPEN', branch: 'feat/x', headSha: HEAD, base: 'main', baseSha: BASE,
      author: 'JDOE', mergeable: 'MERGEABLE', behindBy: 2 });
  assert.deepEqual(pr.baseFailing, [], 'the base head passes, so nothing is inherited');
  assert.deepEqual(pr.basePassing, ['CI']);
  assert.equal(pr.baseSettled, true);
  assert.equal(pr.contexts.length, 1);
  const c = pr.contexts[0];
  assert.deepEqual(
    { type: c.type, context: c.context, state: c.state, isRequired: c.isRequired, headSha: c.headSha, targetUrl: c.targetUrl },
    { type: 'status', context: 'CI', state: 'FAILURE', isRequired: false, headSha: HEAD, targetUrl: 'https://jenkins.example/job/CI' });
  assert.equal(pr.comments.length, 1, 'the COMMENTED activity becomes one PR comment (the APPROVED one does not)');
  assert.deepEqual(
    { id: pr.comments[0].databaseId, body: pr.comments[0].body, login: pr.comments[0].author.login, association: pr.comments[0].authorAssociation },
    { id: 21, body: 'please fix the widget', login: 'reviewbot', association: 'MEMBER' });
  assert.equal(pr.threads.length, 0);
  assert.equal(pr.reviews.length, 0, 'Server has no changes-requested, so a review never fires on its own');
});

// The AI-PR-reviewer contract seen on a live Server: the author's own tool posts two PR-level comments as the author
// account — a "/ai-review" command and an "## AI Review - <sha>" report (markdown body, no anchor/thread). Both
// are COMMENTED activities, so both arrive as PR comments; they trigger a fix run only through the project's
// trusted-reviewer allowlist (a PR-level comment the author's account posts is discussion by default).
const AI_REVIEW_COMMENT = (id, text) => ({ action: 'COMMENTED', createdAt: 1_700_000_010_000,
  user: { name: 'JDOE', slug: 'jdoe' },
  comment: { id, version: 0, text, author: { name: 'JDOE', slug: 'jdoe', user: { name: 'JDOE', slug: 'jdoe' } },
    createdDate: 1_700_000_010_000, updatedDate: 1_700_000_010_000 } });

test('prWatchSnapshot: the AI-PR-reviewer comments (posted as the author) stay readable and reach the allowlisted triage', async () => {
  const review = '## AI Review - 51515151\n\n### Issues found\n\n1. handle the missing edge case in `parse()`';
  serverPr._testing.setFetch(fakeFetch([
    { match: /pull-requests\/7$/, reply: res(200, watchPr()) },
    { match: /rest\/build-status\//, reply: res(200, page([])) },
    { match: /\/activities/, reply: res(200, page([AI_REVIEW_COMMENT(501, review), AI_REVIEW_COMMENT(502, '/ai-review')])) },
  ]));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  // Both the command and the report arrive as PR comments, authored as the PR author (normLogin folds the case).
  assert.deepEqual(snap.pr.comments.map((c) => [c.databaseId, c.author.login, c.authorAssociation]), [
    [501, 'JDOE', 'MEMBER'], [502, 'JDOE', 'MEMBER']]);
  assert.equal(snap.pr.comments[0].body, review, 'markdown body passes through untouched');
  // Default (no allowlist): the author's own PR-level comments are discussion — nothing fires.
  assert.equal(collectTriggers(snap.pr, []).fire, false, 'unlisted by default');
  // Option 2: the user's Server login on watch.trustedReviewers — each comment goes to the change-request triage.
  const allowed = collectTriggers(snap.pr, [], { trustedLogins: ['JDOE'] });
  assert.equal(allowed.fire, true);
  assert.deepEqual(allowed.comments.map((c) => c.databaseId), [501, 502]);
  assert.deepEqual(collectTriggers(snap.pr, [], { trustedLogins: ['jdoe'] }).comments.map((c) => c.databaseId),
    [501, 502], 'Server slugs/names compare case-insensitively');
});

test('prWatchSnapshot: a closed PR answers minimal facts; the checks read refuses it', async () => {
  serverPr._testing.setFetch(fakeFetch([
    { match: /pull-requests\/7$/, reply: res(200, { ...watchPr(), state: 'MERGED', fromRef: { ...watchPr().fromRef }, toRef: { ...watchPr().toRef } }) },
  ]));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.equal(snap.pr.state, 'MERGED');
  assert.deepEqual(snap.pr.contexts, []);
  assert.deepEqual(snap.pr.comments, []);
  assert.equal(await serverPr.prCheckFacts({ prUrl: PR_URL, env: ENV }), null, 'a closed PR has no checks');
});

test('prCheckFacts: the card rolls up build statuses; draft and base are named', async () => {
  const calls = fakeFetch(WATCH_ROUTES);
  serverPr._testing.setFetch(calls);
  const f = await serverPr.prCheckFacts({ prUrl: PR_URL, env: ENV });
  assert.equal(calls.calls.some((c) => /\/activities/.test(c.url)), false, 'the card does not page the comment feed');
  assert.deepEqual(
    { mergeable: f.mergeable, mergeState: f.mergeState, reviewDecision: f.reviewDecision, draft: f.draft, base: f.base },
    { mergeable: 'MERGEABLE', mergeState: null, reviewDecision: null, draft: false, base: 'main' });
  assert.deepEqual(f.baseFailing, []);
  assert.equal(f.items.length, 1);
  assert.equal(f.items[0].state, 'FAILURE');
});

// Routes with one route replaced (same `match` source) or added in front.
const watchRoutes = (...over) => [...over, ...WATCH_ROUTES.filter((r) => !over.some((o) => String(o.match) === String(r.match)))];
const MERGE = /pull-requests\/7\/merge$/;

test('prWatchSnapshot: a conflicted merge check is CONFLICTING and fires the conflict trigger; the verdict is kept per commit pair', async () => {
  const f = fakeFetch(watchRoutes({ match: MERGE, reply: res(200, { canMerge: false, conflicted: true, outcome: 'CONFLICTED', vetoes: [] }) }));
  serverPr._testing.setFetch(f);
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.equal(snap.pr.mergeable, 'CONFLICTING');
  const t = collectTriggers(snap.pr, []);
  assert.equal(t.fire, true);
  assert.deepEqual(t.conflict, { base: 'main', baseSha: BASE });
  await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(f.calls.filter((c) => /\/merge$/.test(c.url)).length, 1, 'the same head and base are not asked twice');
  assert.equal((await serverPr.viewPr({ prUrl: PR_URL, env: ENV, withMergeable: true })).mergeable, 'CONFLICTING',
    'prMergeable (create and Resolve) reads the same verdict');
});

test('mergeability: vetoes alone are not a conflict; a refused or failed check is UNKNOWN; a 429 is not swallowed', async () => {
  const outcome = async (reply) => {
    serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: MERGE, reply })));
    return (await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).pr?.mergeable;
  };
  assert.equal(await outcome(res(200, { canMerge: false, conflicted: false, outcome: 'CLEAN', vetoes: [{ summaryMessage: 'needs 2 approvals' }] })),
    'MERGEABLE', 'a missing approval is a veto, not a conflict');
  assert.equal(await outcome(res(200, { canMerge: false, conflicted: false, outcome: 'UNKNOWN' })), 'UNKNOWN');
  assert.equal(await outcome(res(409, { errors: [{ message: 'not open' }] })), 'UNKNOWN');
  assert.equal(await outcome(res(500, {})), 'UNKNOWN');
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: MERGE, reply: res(429, {}) })));
  assert.equal((await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).class, 'rate-limit');
  // findPrForBranch reads it from the listing row's commits, like viewPr.
  serverPr._testing.setFetch(fakeFetch(watchRoutes(
    { match: /pull-requests\?state=ALL&/, reply: res(200, page([watchPr()])) },
    { match: MERGE, reply: res(200, { canMerge: false, conflicted: true, outcome: 'CONFLICTED' }) })));
  assert.equal((await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV, withMergeable: true })).mergeable, 'CONFLICTING');
  assert.equal((await serverPr.findPrForBranch({ head: 'feat/x', baseRepo: REPO, env: ENV })).mergeable, 'UNKNOWN', 'only when asked');
});

test('prWatchSnapshot: behindBy counts the base commits the head lacks (from=base&to=head), one page at most', async () => {
  const f = fakeFetch(WATCH_ROUTES);
  serverPr._testing.setFetch(f);
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.pr.behindBy, 2, 'the base commits, not the head\'s own');
  const compare = f.calls.find((c) => /compare\/commits/.test(c.url));
  assert.match(compare.url, new RegExp(`from=${BASE}&to=${HEAD}&limit=100$`));
  // An up-to-date head lacks no base commit: behindBy 0, so the "merge the base in first" path stays quiet.
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: new RegExp(`compare/commits\\?from=${BASE}&to=${HEAD}&`), reply: res(200, page([])) })));
  assert.equal((await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).pr.behindBy, 0);
});

test('prWatchSnapshot: a network failure is a failed read; a 429 is a rate limit; a bad URL is refused', async () => {
  serverPr._testing.setFetch(fakeFetch([{ match: /pull-requests\/7$/, reply: () => { throw new Error('boom'); } }]));
  const net = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(net.ok, false);
  assert.equal(net.class, 'failed');
  serverPr._testing.setFetch(fakeFetch([{ match: /pull-requests\/7$/, reply: res(429, { errors: [{ message: 'slow down' }] }) }]));
  const lim = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(lim.ok, false);
  assert.equal(lim.class, 'rate-limit');
  const bad = await serverPr.prWatchSnapshot({ prUrl: 'https://bitbucket.org/x/y/pull-requests/7', env: ENV });
  assert.equal(bad.ok, false);
  assert.equal(bad.class, 'failed');
});

const HEAD_STATUS = /rest\/build-status\/latest\/commits\/aaaa/;
const BASE_STATUS = /rest\/build-status\/latest\/commits\/bbbb/;

test('build statuses: one per build key, the newest; a status without a name still counts', async () => {
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: HEAD_STATUS, reply: res(200, page([
    { state: 'INPROGRESS', name: 'CI', key: 'CI-k', url: 'https://ci.example/1', dateAdded: 1 },
    { state: 'SUCCESSFUL', name: 'CI', key: 'CI-k', url: 'https://ci.example/2', dateAdded: 2 },
    { state: 'FAILED', key: 'lint-42', url: 'https://ci.example/lint', dateAdded: 1 },
    { state: 'FAILED', name: 'CI', key: 'CI-nightly', url: 'https://ci.example/n', dateAdded: 1 },
  ])) })));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.deepEqual(snap.pr.contexts.map((c) => [c.context, c.state]), [['CI', 'SUCCESS'], ['lint-42', 'FAILURE'], ['CI', 'FAILURE']],
    'a re-reported key keeps its newest state; a key-only status and a second build sharing a name are both kept');
  assert.equal(collectTriggers(snap.pr, []).fire, true, 'the nameless failure reaches Watch');
});

test('a failed head build-status read fails the snapshot and the card; the base read stays best-effort', async () => {
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: HEAD_STATUS, reply: res(500, {}) })));
  const failed = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.deepEqual([failed.ok, failed.class], [false, 'failed'], 'never "no checks"');
  assert.equal(await serverPr.prCheckFacts({ prUrl: PR_URL, env: ENV }), null, 'the card reads unavailable');
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: HEAD_STATUS, reply: res(403, {}) })));
  assert.equal((await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).class, 'auth');
  // A later page failing is a failure too, not a partial list.
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: HEAD_STATUS, reply: (u) => (/start=0$/.test(u)
    ? res(200, { values: [status('SUCCESSFUL')], isLastPage: false, nextPageStart: 25 }) : res(500, {})) })));
  assert.equal((await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).ok, false);
  // The base tip only sorts a failure: its failed read leaves the snapshot whole.
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: BASE_STATUS, reply: res(500, {}) })));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.deepEqual([snap.pr.contexts.length, snap.pr.baseFailing, snap.pr.basePassing, snap.pr.baseSettled], [1, [], [], true]);
});

test('a fork PR or a malformed commit id is never watched or checked', async () => {
  const fork = watchPr({ fromRef: { ...watchPr().fromRef, repository: { slug: 'api', project: { key: '~JDOE' } } } });
  const f = fakeFetch(watchRoutes({ match: /pull-requests\/7$/, reply: res(200, fork) }));
  serverPr._testing.setFetch(f);
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.deepEqual([snap.ok, snap.class], [false, 'failed']);
  assert.equal(await serverPr.prCheckFacts({ prUrl: PR_URL, env: ENV }), null);
  assert.equal(f.calls.some((c) => /build-status|\/merge$|activities/.test(c.url)), false, 'nothing past the PR detail');
  // A head commit id that is not a SHA is malformed; a bad base id only skips the base reads.
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: /pull-requests\/7$/,
    reply: res(200, watchPr({ fromRef: { ...watchPr().fromRef, latestCommit: '../../admin' } })) })));
  assert.equal((await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV })).ok, false);
  const g = fakeFetch(watchRoutes({ match: /pull-requests\/7$/, reply: res(200, watchPr({ toRef: { id: 'refs/heads/main', latestCommit: 'main?x=1' } })) }));
  serverPr._testing.setFetch(g);
  const noBase = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(noBase.ok, true, noBase.error);
  assert.deepEqual([noBase.pr.baseSha, noBase.pr.mergeable, noBase.pr.behindBy], [null, 'UNKNOWN', 0]);
  assert.equal(g.calls.some((c) => /compare|\/merge$|commits\/main/.test(c.url)), false, 'no URL is built from the bad id');
});

test('a comment with a DELETED activity is gone; its sibling stays', async () => {
  const row = (id, commentAction, text) => ({ action: 'COMMENTED', commentAction, user: { name: 'reviewbot' },
    comment: { id, version: 0, text, author: { name: 'reviewbot' }, createdDate: 1_700_000_000_000, updatedDate: 1_700_000_000_000 } });
  serverPr._testing.setFetch(fakeFetch(watchRoutes({ match: /pull-requests\/7\/activities/, reply: res(200, page([
    row(21, 'DELETED', 'please fix the widget'), row(21, 'ADDED', 'please fix the widget'), row(22, 'ADDED', 'and the gadget'),
  ])) })));
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.deepEqual(snap.pr.comments.map((c) => c.databaseId), [22]);
});

test('activities: a poll reads at most 5 pages, newest first', async () => {
  const f = fakeFetch(watchRoutes({ match: /pull-requests\/7\/activities/, reply: (u) => {
    const start = Number(new URL(u).searchParams.get('start'));
    return res(200, { values: [{ id: start, action: 'APPROVED', user: { name: 'ann' } }], isLastPage: false, nextPageStart: start + 100 });
  } }));
  serverPr._testing.setFetch(f);
  const snap = await serverPr.prWatchSnapshot({ prUrl: PR_URL, env: ENV });
  assert.equal(snap.ok, true, snap.error);
  assert.equal(f.calls.filter((c) => /activities/.test(c.url)).length, 5);
});


// ── git-info dispatch ────────────────────────────────────────────────────────
test('git-info: a server remote dispatches createPr into the Bitbucket Server client (key = bitbucket-server)', async () => {
  const gi = await import('../src/core/git-info.mjs');
  await withEnv({ WORCA_BB_SERVER_HOSTS: 'bbs.example.com', WORCA_BB_SERVER_TOKEN: 'tok' }, async () => {
    assert.equal(gi.prProviderFor({ name: 'origin', host: 'bbs.example.com', owner: 'PROJ', repo: 'api' }).forge, 'bitbucket-server');
    assert.equal(gi.prProviderFor({ name: 'origin', host: 'github.com', owner: 'a', repo: 'b' }).forge, 'github');
  });
  const post = { body: null, auth: null };
  serverPr._testing.setFetch(async (url, init = {}) => {
    if ((init.method || 'GET') === 'GET') return res(200, { values: [], isLastPage: true });   // no open PR to reuse
    post.body = init.body ? JSON.parse(init.body) : null; post.auth = init.headers?.authorization;
    return { status: 201, ok: true, headers: { get: () => null }, json: async () => prJson({ id: 9 }) };
  });
  const r = await withEnv({ WORCA_BB_SERVER_HOSTS: 'bbs.example.com', WORCA_BB_SERVER_TOKEN: 'tok' }, () =>
    gi.createPr({ base: 'main', head: 'feat/x', title: 'T', body: 'B', baseRemote: REPO }));
  assert.deepEqual(r, { ok: true, url: PR_URL.replace('/7', '/9'), number: 9, existed: false });
  assert.equal(post.auth, 'Bearer tok');
  assert.deepEqual(post.body.fromRef, { id: 'refs/heads/feat/x', repository: { slug: 'api', project: { key: 'PROJ' } } });
});
