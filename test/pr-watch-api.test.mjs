// test/pr-watch-api.test.mjs — Watch PR routes (#619): GET/POST /api/pr/watch, the optional
// `watch` flag on POST /api/pr, and the server's watcher wiring (origin, branch-busy check).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { rm } from 'node:fs/promises';
import { app, runs, _testing as server } from '../ui/server.mjs';
import { _testing as gitInfo } from '../src/core/git-info.mjs';
import * as azurePr from '../src/core/pr/azure.mjs';
import * as serverPr from '../src/core/pr/bitbucket-server.mjs';
import { noteLimited, limitBlocked, _testing as hostLimits } from '../src/core/host-rate-limit.mjs';
import { _testing as gitSync } from '../src/core/git-sync.mjs';
import { _resetForTests, getDb } from '../src/core/db.mjs';
import { writeStoreMeta, persistPrState, persistMemberPrState } from '../src/core/artifacts.mjs';
import { getWatch, updateWatch, setWatch, reserveBatch, watchRun, FIX_WORKFLOW_ID, _testing as watcherTesting } from '../src/core/pr-watch.mjs';
import { seedPipeline, seedWorkspacePipeline } from './helpers/db-seed.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { editRunLabels } from '../src/core/run-labels-store.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const GH = 'https://github.com/me/repo/pull/7';
const WK = 'wks-team-w-00000001';
const KEY = `workspaces/${WK}`;
let srv, base, home, prevHome, repo, seeded, wsId, apiDir, webDir;

async function seedRun(title, extra = {}) {
  const s = await seedPipeline(repo, { title, status: 'done', startedAt: '2026-06-01T00:00:00Z',
    branch: { source: 'main', feature: 'worca-cc/watch-me', branchKept: true },
    stepper: { version: 2, template: { id: 'wf_default', name: 'Default' } }, ...extra });
  writeStoreMeta(s.key, 'project', { key: s.key, name: 'Repo', path: repo });
  return s;
}

before(async () => {
  home = tmpDir('worca-cc-prwatch-');
  prevHome = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests();
  repo = tmpDir('worca-cc-prwatch-repo-');
  seeded = await seedRun('Watch me');
  apiDir = tmpDir('worca-cc-prwatch-api-');
  webDir = tmpDir('worca-cc-prwatch-web-');
  const members = [
    { projectKey: 'api-00000001', projectDir: apiDir, projectName: 'api' },
    { projectKey: 'web-00000002', projectDir: webDir, projectName: 'web' },
  ];
  const branches = {
    'api-00000001': { source: 'main', feature: 'worca-cc/feat-api', branchKept: true },
    'web-00000002': { source: 'dev', feature: 'worca-cc/feat-web', branchKept: true },
  };
  ({ id: wsId } = await seedWorkspacePipeline(apiDir, WK, { title: 'Cross repo', status: 'done', workspaceName: 'Team W',
    projects: members, projectKeys: members.map((m) => m.projectKey), branches, branch: { ...branches['api-00000001'] },
    stepper: { version: 2, template: { id: 'wf_default' } } }, members));
  persistMemberPrState(wsId, 'api-00000001', { url: 'https://github.com/o/api/pull/1', number: 1, state: 'OPEN' });
  persistMemberPrState(wsId, 'web-00000002', { url: 'https://github.com/o/web/pull/2', number: 2, state: 'MERGED' });
  srv = appServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});

after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  gitInfo.reset(); gitSync.reset();
  _resetForTests();
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rm(home, { recursive: true, force: true });
});

beforeEach(() => {
  gitInfo.reset(); gitSync.reset();
  getDb().exec('DELETE FROM pr_watch_runs; DELETE FROM pr_watches');
  persistPrState(seeded.id, { url: GH, number: 7, state: 'OPEN' });
});

const get = (q) => fetch(`${base}/api/pr/watch?${new URLSearchParams(q)}`);
const post = (path, body) => fetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const scope = () => ({ id: seeded.id, projectKey: seeded.key });

test('GET answers the defined shape for an unwatched open PR', async () => {
  const r = await get(scope());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { watching: false, status: null, reason: null, activePipelineId: null, resolving: false, mergingBase: null, fixRuns: 0 });
});

test('POST validates watch, turns it on and off, and the stored watch keeps its history', async () => {
  let r = await post('/api/pr/watch', { ...scope(), watch: 'yes' });
  assert.equal(r.status, 400); await r.json();
  r = await post('/api/pr/watch', { ...scope(), watch: true });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { watching: true, status: 'watching', reason: null, activePipelineId: null, resolving: false, mergingBase: null, fixRuns: 0 });
  assert.equal(getWatch(GH).pipelineId, seeded.id);
  updateWatch(GH, { status: 'fixing', activeRunId: 'r1', activePipelineId: 'fixp' });
  r = await post('/api/pr/watch', { ...scope(), watch: false });
  // Active work drains: only `enabled` flips.
  assert.deepEqual(await r.json(), { watching: false, status: 'fixing', reason: null, activePipelineId: 'fixp', resolving: false, mergingBase: null, fixRuns: 0 });
  r = await get(scope());
  assert.deepEqual(await r.json(), { watching: false, status: 'fixing', reason: null, activePipelineId: 'fixp', resolving: false, mergingBase: null, fixRuns: 0 });
  // A merge-first fix (behind its base) is no conflict resolution: it names the base it merges.
  updateWatch(GH, { pending: { conflict: { base: 'main', baseSha: 'B1', why: 'behind' } } });
  assert.deepEqual(await (await get(scope())).json(),
    { watching: false, status: 'fixing', reason: null, activePipelineId: 'fixp', resolving: false, mergingBase: 'main', fixRuns: 0 });
  updateWatch(GH, { pending: { conflict: { base: 'main', baseSha: 'B1' } } });
  assert.equal((await (await get(scope())).json()).resolving, true);
  updateWatch(GH, { pending: null });
});

// Run page restyle plan 2 (C13): the row that needs you counts the watch's fix runs ("Watch stopped after 2 fix runs").
test('watchView carries fixRuns', async () => {
  let r = await post('/api/pr/watch', { ...scope(), watch: true });
  assert.equal((await r.json()).fixRuns, 0);
  getDb().prepare("UPDATE pr_watches SET fix_runs=2 WHERE pr_url=?").run(GH);
  assert.equal((await (await get(scope())).json()).fixRuns, 2);
  updateWatch(GH, { status: 'needs-person', reason: 'cap' });
  r = await post('/api/pr/watch', { ...scope(), watch: false });
  assert.deepEqual(await r.json(), { watching: false, status: 'needs-person', reason: 'cap', activePipelineId: null, resolving: false,
    mergingBase: null, fixRuns: 2 });
});

const AZ = 'https://dev.azure.com/a/b/_git/c/pullrequest/3';
/** An Azure DevOps PR as the REST API answers it: open, conflicting, one failed blocking build and a rejecting vote. */
function fakeAzure() {
  const res = (body) => ({ status: 200, ok: true, json: async () => body, text: async () => JSON.stringify(body) });
  azurePr._testing.setFetch(async (url) => {
    const u = String(url);
    if (/\/pullRequests\/3\?/.test(u)) return res({ pullRequestId: 3, status: 'active', mergeStatus: 'conflicts', isDraft: false,
      sourceRefName: 'refs/heads/worca-cc/watch-me', targetRefName: 'refs/heads/main', lastMergeSourceCommit: { commitId: 'h1' },
      lastMergeTargetCommit: { commitId: 'b0' }, createdBy: { uniqueName: 'me@a.com' }, repository: { project: { id: 'pid' } },
      reviewers: [{ id: 'r1', uniqueName: 'rev@a.com', displayName: 'Rev', vote: -10 }] });
    if (/\/policy\/evaluations\?/.test(u)) return res({ value: [{ evaluationId: '11111111-2222-3333-4444-555555555555', status: 'rejected',
      context: { buildId: 9 }, configuration: { isEnabled: true, isBlocking: true, type: { id: '0609b952-1397-4640-95ec-e00a01b2c241' },
        settings: { displayName: 'PR build', buildDefinitionId: 4 } } }] });
    if (/\/refs\?/.test(u)) return res({ value: [{ name: 'refs/heads/main', objectId: 'b1' }] });
    if (/\/diffs\/commits\?/.test(u)) return res({ behindCount: 2, aheadCount: 1 });
    return res({ value: [] });
  });
}

test('an open Azure DevOps PR is watchable, reads its checks line, and Resolve names Azure DevOps', async () => {
  const prev = process.env.WORCA_ADO_TOKEN; process.env.WORCA_ADO_TOKEN = 'pat';
  try {
    fakeAzure();
    persistPrState(seeded.id, { url: AZ, number: 3, state: 'OPEN' });
    let r = await get(scope());
    assert.equal(r.status, 200);
    r = await post('/api/pr/watch', { ...scope(), watch: true });
    assert.equal((await r.json()).watching, true);
    assert.equal(getWatch(AZ).pipelineId, seeded.id);
    r = await fetch(`${base}/api/pr/checks?${new URLSearchParams(scope())}`);
    const checks = await r.json();
    assert.equal(r.status, 200, JSON.stringify(checks));
    assert.deepEqual([checks.mergeable, checks.base, checks.checks.failed, checks.status.label, checks.watch.watching],
      ['CONFLICTING', 'main', 1, 'Merge conflicts', true]);
    await (await post('/api/pr/watch', { ...scope(), watch: false })).json();
    // No conflict now: the refusal names the PR's host.
    azurePr._testing.setFetch(async (url) => ({ status: 200, ok: true, json: async () => (/\/pullRequests\/3\?/.test(String(url))
      ? { pullRequestId: 3, status: 'active', mergeStatus: 'succeeded', sourceRefName: 'refs/heads/worca-cc/watch-me', targetRefName: 'refs/heads/main',
        lastMergeSourceCommit: { commitId: 'h1' }, repository: { project: { id: 'pid' } } } : { value: [] }) }));
    r = await post('/api/pr/resolve', scope());
    const out = await r.json();
    assert.deepEqual([r.status, out.code], [409, 'NO_CONFLICT']);
    assert.match(out.error, /^Azure DevOps reports no merge conflicts/);
  } finally {
    azurePr._testing.reset();
    if (prev === undefined) delete process.env.WORCA_ADO_TOKEN; else process.env.WORCA_ADO_TOKEN = prev;
  }
});

const SERVER = 'https://bbs.example.com/projects/PROJ/repos/api/pull-requests/7';
test('a Bitbucket Server PR reads its checks and is watchable (bb-server-pr follow-up)', async () => {
  const prevHosts = process.env.WORCA_BB_SERVER_HOSTS; process.env.WORCA_BB_SERVER_HOSTS = 'bbs.example.com';
  const prevTok = process.env.WORCA_BB_SERVER_TOKEN; process.env.WORCA_BB_SERVER_TOKEN = 'tok';
  // The Server client's REST reads, faked: the checks line reads a passing CI build, and Watch can turn on.
  serverPr._testing.setFetch(async (url) => {
    const u = String(url);
    const ok = (body) => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) });
    if (/\/pull-requests\/7$/.test(u)) return ok({ id: 7, state: 'OPEN', version: 1, title: 'T', draft: false,
      fromRef: { id: 'refs/heads/feat/x', latestCommit: 'a'.repeat(40), repository: { slug: 'api', project: { key: 'PROJ' } } },
      toRef: { id: 'refs/heads/main', latestCommit: 'b'.repeat(40) }, author: { user: { name: 'ann' } }, reviewers: [] });
    if (/\/pull-requests\/7\/merge$/.test(u)) return ok({ canMerge: true, conflicted: false, outcome: 'CLEAN', vetoes: [] });
    if (/rest\/build-status\/latest\/commits\//.test(u)) return ok({ values: [{ state: 'SUCCESSFUL', name: 'CI', key: 'k', url: 'https://j/x', description: 'ok', dateAdded: 1 }], isLastPage: true });
    if (/activities/.test(u)) return ok({ values: [], isLastPage: true });
    if (/compare/.test(u)) return ok({ size: 0, isLastPage: true });
    throw new Error(`unrouted ${u}`);
  });
  try {
    persistPrState(seeded.id, { url: SERVER, number: 7, state: 'OPEN' });
    // The checks read is a real Server snapshot now: a passing check, the merge check's verdict, a Watch switch
    // offered and off.
    let r = await fetch(`${base}/api/pr/checks?${new URLSearchParams(scope())}`);
    let out = await r.json();
    assert.equal(r.status, 200, JSON.stringify(out));
    assert.equal(typeof out.checks, 'object');
    assert.equal(out.checks.failed, 0);
    assert.equal(out.mergeable, 'MERGEABLE', 'the card reads the PR merge check');
    assert.equal(out.watch.watching, false);
    // Watch turns on for a Bitbucket Server PR (no more "not supported").
    r = await post('/api/pr/watch', { ...scope(), watch: true });
    out = await r.json();
    assert.deepEqual([r.status, out.watching, out.status], [200, true, 'watching']);
    assert.equal(getWatch(SERVER).pipelineId, seeded.id);
    await (await post('/api/pr/watch', { ...scope(), watch: false })).json();
  } finally {
    serverPr._testing.reset();
    if (prevHosts === undefined) delete process.env.WORCA_BB_SERVER_HOSTS; else process.env.WORCA_BB_SERVER_HOSTS = prevHosts;
    if (prevTok === undefined) delete process.env.WORCA_BB_SERVER_TOKEN; else process.env.WORCA_BB_SERVER_TOKEN = prevTok;
  }
});

test('another host or a closed PR, a scope mismatch and an archived origin are refused', async () => {
  persistPrState(seeded.id, { url: 'https://gitlab.com/me/repo/-/merge_requests/7', number: 7, state: 'OPEN' });
  let r = await get(scope());
  assert.equal(r.status, 400); await r.json();
  persistPrState(seeded.id, { url: 'https://ghe.corp/me/repo/pull/7', number: 7, state: 'OPEN' });
  r = await get(scope());
  assert.equal(r.status, 400); await r.json();
  persistPrState(seeded.id, { url: GH, number: 7, state: 'MERGED' });
  r = await post('/api/pr/watch', { ...scope(), watch: true });
  assert.equal(r.status, 400); await r.json();
  persistPrState(seeded.id, { url: GH, number: 7, state: 'OPEN' });
  r = await get({ id: seeded.id, projectKey: 'other-00000009' });
  assert.equal(r.status, 404); await r.json();
  const archived = await seedRun('Archived');
  persistPrState(archived.id, { url: 'https://github.com/me/repo/pull/8', number: 8, state: 'OPEN' });
  getDb().prepare("UPDATE pipelines SET archived_at='2026-06-02T00:00:00Z' WHERE id=?").run(archived.id);
  r = await get({ id: archived.id, projectKey: archived.key });
  assert.equal(r.status, 404); await r.json();
});

test('workspace: memberKey is required and each member PR is watched on its own', async () => {
  let r = await get({ id: wsId, projectKey: KEY });
  assert.equal(r.status, 400); await r.json();
  r = await post('/api/pr/watch', { id: wsId, projectKey: KEY, memberKey: 'api-00000001', watch: true });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).watching, true);
  assert.equal(getWatch('https://github.com/o/api/pull/1').memberKey, 'api-00000001');
  r = await get({ id: wsId, projectKey: KEY, memberKey: 'web-00000002' });   // merged member
  assert.equal(r.status, 400); await r.json();
});

test('a fix row carrying the same PR URL addresses the existing watch', async () => {
  await (await post('/api/pr/watch', { ...scope(), watch: true })).json();
  const fix = await seedRun('Fix PR #7 feedback');
  persistPrState(fix.id, { url: GH, number: 7, state: 'OPEN' });
  const r = await get({ id: fix.id, projectKey: fix.key });
  assert.equal((await r.json()).watching, true);
});

test('POST /api/pr rejects a non-boolean watch before doing any work', async () => {
  const seen = [];
  gitInfo.setRunner(async (cmd, args) => { seen.push([cmd, ...args]); return { ok: true, stdout: '', stderr: '', code: 0 }; });
  const r = await post('/api/pr', { ...scope(), watch: 'on' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /watch must be a boolean/);
  assert.equal(seen.filter((c) => c[1] === 'push').length, 0);
});

test('the watcher origin is the run\'s member project, branch, guardrails, engine and mock flag; archived means gone', async () => {
  const o = server.prWatchOrigin({ pipelineId: seeded.id, memberKey: '' });
  assert.equal(o.projectDir, repo);
  assert.equal(o.branch, 'worca-cc/watch-me');
  assert.equal(o.sourceBranch, 'main');
  assert.equal(o.baseRemote, 'origin', 'the conflict fix fetches the base from the project sync remote');
  assert.deepEqual([o.engine, o.mock, Object.hasOwn(o, 'stepper')], ['claude', false, false]);
  editRunLabels(seeded.id, ['hotfix']);   // s2: the fix run carries the watched run's labels
  assert.deepEqual(server.prWatchOrigin({ pipelineId: seeded.id, memberKey: '' }).labels, ['hotfix']);
  const w = server.prWatchOrigin({ pipelineId: wsId, memberKey: 'web-00000002' });
  assert.deepEqual([w.projectDir, w.branch, w.sourceBranch], [webDir, 'worca-cc/feat-web', 'dev']);
  // The engine the origin ran on, and a mock origin's persisted flag, carry over to its fix runs.
  const codex = await seedRun('Codex mock', { runEngine: 'codex', resumePoint: { mock: true } });
  getDb().prepare("UPDATE pipelines SET guardrails_id='g-strict' WHERE id=?").run(codex.id);   // set at creation only
  const c = server.prWatchOrigin({ pipelineId: codex.id, memberKey: '' });
  assert.deepEqual([c.engine, c.mock, c.guardrailsId], ['codex', true, 'g-strict']);
  const gone = await seedRun('Gone');
  getDb().prepare("UPDATE pipelines SET archived_at='2026-06-02T00:00:00Z' WHERE id=?").run(gone.id);
  assert.equal(server.prWatchOrigin({ pipelineId: gone.id, memberKey: '' }), null);
});

test('a paused run on the exact project and branch makes the branch busy; another branch does not', async () => {
  assert.equal(server.liveRunOnBranch({ projectDir: repo, branch: 'worca-cc/watch-me' }), false);
  const paused = await seedRun('Paused', { status: 'paused' });
  assert.equal(server.liveRunOnBranch({ projectDir: repo, branch: 'worca-cc/watch-me' }), true);
  assert.equal(server.liveRunOnBranch({ projectDir: repo, branch: 'worca-cc/other' }), false);
  assert.equal(server.liveRunOnBranch({ projectDir: apiDir, branch: 'worca-cc/watch-me' }), false);
  getDb().prepare("UPDATE pipelines SET status='done' WHERE id=?").run(paused.id);
  // A paused workspace run holds only its own members' branches.
  assert.equal(server.liveRunOnBranch({ projectDir: webDir, branch: 'worca-cc/feat-web' }), false);
  getDb().prepare("UPDATE pipelines SET status='paused' WHERE id=?").run(wsId);
  try {
    assert.equal(server.liveRunOnBranch({ projectDir: webDir, branch: 'worca-cc/feat-web' }), true);
    assert.equal(server.liveRunOnBranch({ projectDir: webDir, branch: 'worca-cc/feat-api' }), false);
  } finally { getDb().prepare("UPDATE pipelines SET status='done' WHERE id=?").run(wsId); }
});

test('the background loop is not started by importing the server; kicks are no-ops then', async () => {
  const seen = [];
  gitInfo.setRunner(async (cmd, args) => { seen.push([cmd, ...args]); return { ok: false, stdout: '', stderr: '', code: 1 }; });
  await (await post('/api/pr/watch', { ...scope(), watch: true })).json();
  await server.prWatcher.runner.kick();
  assert.deepEqual(seen, []);
});

test('shutdown awaits an in-flight watcher stop step', async () => {
  let release; let done = false;
  const slow = () => new Promise((r) => { release = () => { done = true; r(); }; });
  const p = server.settleShutdownSteps({ prWatch: slow }, { timeoutMs: 2000, log: () => {} });
  setTimeout(() => release(), 20);
  assert.deepEqual(await p, []);
  assert.equal(done, true);
});

test('POST /api/pr: watch:true watches the new github.com PR; omitting watch keeps the response shape', async () => {
  gitSync.setRunner((args) => Promise.resolve(args[0] === 'remote' && args[1] === 'get-url'
    ? { ok: true, stdout: 'https://github.com/me/repo.git\n', stderr: '', code: 0 }
    : args[0] === 'rev-parse' ? { ok: false, stdout: '', stderr: '', code: 1 } : { ok: true, stdout: '0\n', stderr: '', code: 0 }));
  let n = 20;
  gitInfo.setRunner(async (cmd, args) => {
    const ok = (stdout = '') => ({ ok: true, stdout, stderr: '', code: 0 });
    if (cmd === 'gh' && args[0] === '--version') return ok('gh 2.x');
    if (cmd === 'git' && args[0] === 'remote') return ok('origin\thttps://github.com/me/repo.git (fetch)\norigin\thttps://github.com/me/repo.git (push)\n');
    if (cmd === 'git' && args[0] === 'for-each-ref') return ok('refs/remotes/origin/main\n');
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'create') return ok(`https://github.com/me/repo/pull/${n++}\n`);
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return ok('MERGEABLE\n');
    return ok();
  });
  const a = await seedRun('Ship watched');
  let r = await post('/api/pr', { id: a.id, projectKey: a.key, watch: true });
  let body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.watching, true);
  assert.equal(getWatch(body.url).pipelineId, a.id);
  const b = await seedRun('Ship plain');
  r = await post('/api/pr', { id: b.id, projectKey: b.key });
  body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(Object.hasOwn(body, 'watching'), false);
  assert.equal(getWatch(body.url), null);
});

test('a reserved fix run id reaches its new pipeline: the start links it inside pipeline creation', async () => {
  const prUrl = 'https://github.com/me/repo/pull/99';
  setWatch({ prUrl, pipelineId: seeded.id, enabled: true });
  assert.ok(reserveBatch(prUrl, { fixRuns: 0, handled: [] }, { version: 1, handledKeys: ['comment:1'] }, 'run-wire-1'));
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { out = { status: this.statusCode, body: b }; return this; } };
  await server.startRunHandler({ body: { prompt: 'fix', projectDir: gitDir('prwatch-wire'), workflowId: 'wf_default', mock: true },
    headers: {}, _startedBy: 'pr-watch', _runId: 'run-wire-1', _prWatchRunId: 'run-wire-1' }, res);
  try {
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const t0 = Date.now();
    while (!watchRun('run-wire-1').pipelineId && Date.now() - t0 < 60_000) await new Promise((r) => setTimeout(r, 25));
    const pid = watchRun('run-wire-1').pipelineId;
    assert.ok(pid, 'the pipeline was linked to its reservation');
    assert.deepEqual([getWatch(prUrl).status, getWatch(prUrl).activePipelineId], ['fixing', pid]);
  } finally { await stopAndSettle(runs, (e) => e.id === 'run-wire-1'); }
});

test('a fix-run start body (as prepareAndStart builds it) is accepted on a home with no saved workflows', async () => {
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM workflows WHERE id = ?').get(FIX_WORKFLOW_ID).n, 0);
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { out = { status: this.statusCode, body: b }; return this; } };
  const body = { prompt: 'Fix the failing check', title: 'Fix PR #7 feedback', projectDir: gitDir('prwatch-builtin'),
    workflowId: FIX_WORKFLOW_ID, humanInLoop: false, mock: true, syncBeforeStart: false };
  await server.startRunHandler({ body, headers: {}, _startedBy: 'pr-watch', _runId: 'run-builtin-1' }, res);
  try {
    assert.equal(out.status, 200, JSON.stringify(out.body));
  } finally { await stopAndSettle(runs, (e) => e.id === 'run-builtin-1'); }
});

test('DELETE /api/workflows refuses the reserved PR fix workflow', async () => {
  const r = await fetch(`${base}/api/workflows/${FIX_WORKFLOW_ID}`, { method: 'DELETE' });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /PR fix workflow cannot be deleted/);
});

test('pr-watch-changed frames carry the store key History uses: a workspace run\'s is workspaces/<wk>', () => {
  assert.deepEqual(server.prWatchFrame(wsId, 'web-00000002'),
    { type: 'pr-watch-changed', projectKey: KEY, pipelineId: wsId, memberKey: 'web-00000002' });
  assert.deepEqual(server.prWatchFrame(seeded.id, ''),
    { type: 'pr-watch-changed', projectKey: seeded.key, pipelineId: seeded.id, memberKey: null });
});

test('POST /api/pr/resolve: refuses with no conflict, while a fix runs, and a workspace without its member', async () => {
  const prevTok = process.env.WORCA_GH_READ_TOKEN; process.env.WORCA_GH_READ_TOKEN = 'read-token';
  try {
    gitInfo.setRunner(async (cmd) => (cmd === 'gh'
      ? { ok: true, code: 0, stderr: '', stdout: JSON.stringify({ data: { repository: { pullRequest: {
        url: GH, state: 'OPEN', headRefName: 'worca-cc/watch-me', headRefOid: 'h1', baseRefName: 'main', baseRefOid: 'b1',
        mergeable: 'MERGEABLE', author: { login: 'me' }, statusCheckRollup: null,
        reviewThreads: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
        reviews: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } } }) }
      : { ok: false, code: 1, stdout: '', stderr: 'no' }));
    let r = await post('/api/pr/resolve', scope());
    const out = await r.json();
    assert.deepEqual([r.status, out.code, out.watch.watching], [409, 'NO_CONFLICT', false]);
    assert.equal(getWatch(GH).enabled, false, 'a switched-off watch row owns any later Resolve run');

    updateWatch(GH, { status: 'fixing' });
    r = await post('/api/pr/resolve', scope());
    assert.deepEqual([r.status, (await r.json()).code], [409, 'BUSY']);

    r = await post('/api/pr/resolve', { id: wsId, projectKey: KEY });
    assert.equal(r.status, 400);
  } finally { if (prevTok === undefined) delete process.env.WORCA_GH_READ_TOKEN; else process.env.WORCA_GH_READ_TOKEN = prevTok; }
});

test('a held host skips the watch tick and makes no request', async () => {
  const dir = tmpDir('worca-cc-prwatch-limits-');
  const seen = [];
  gitInfo.setRunner(async (cmd, args) => { if (cmd === 'gh' && args[0] !== '--version') seen.push(args); return { ok: false, code: 1, stdout: '', stderr: 'HTTP 502' }; });
  hostLimits.useDir(dir);
  try {
    watcherTesting.resetRateLimitPause();
    setWatch({ prUrl: GH, pipelineId: seeded.id, enabled: true });
    noteLimited({ host: 'github.com', resource: 'graphql' }, { fallbackMs: 60_000 });
    await server.prWatcher.tickOne(getWatch(GH));
    assert.deepEqual(seen, [], 'no host request');
    assert.deepEqual([getWatch(GH).status, getWatch(GH).retryState?.read], ['watching', undefined], 'nothing counted as a failure');
    assert.equal((await server.prWatcher.resolveOnce(getWatch(GH))).code, 'RATE_LIMITED');
    assert.deepEqual(seen, []);
    watcherTesting.resetRateLimitPause();                       // the window is over
    await server.prWatcher.tickOne(getWatch(GH));
    assert.equal(seen.length, 1, 'the next tick reads');
  } finally { hostLimits.reset(); watcherTesting.resetRateLimitPause(); await rm(dir, { recursive: true, force: true }); }
});

test('a rate limit the watcher sees records the shared window', async () => {
  const dir = tmpDir('worca-cc-prwatch-limits-');
  gitInfo.setRunner(async (cmd) => (cmd === 'gh' ? { ok: false, code: 1, stdout: '', stderr: 'GraphQL: API rate limit exceeded' } : { ok: true, code: 0, stdout: '', stderr: '' }));
  try {
    watcherTesting.resetRateLimitPause();
    setWatch({ prUrl: GH, pipelineId: seeded.id, enabled: true });
    hostLimits.useDir(dir);
    await server.prWatcher.tickOne(getWatch(GH));
    assert.equal(getWatch(GH).retryState.read.class, 'rate-limit');
    assert.ok(limitBlocked({ host: 'github.com', resource: 'graphql' }));
  } finally { hostLimits.reset(); watcherTesting.resetRateLimitPause(); await rm(dir, { recursive: true, force: true }); }
});

test('GET /api/pr/checks: a held read answers checks:null with rateLimitedUntil', async () => {
  const dir = tmpDir('worca-cc-prwatch-limits-');
  const seen = [];
  gitInfo.setRunner(async (cmd, args) => { if (cmd === 'gh' && args[0] !== '--version') seen.push(args); return { ok: false, code: 1, stdout: '', stderr: 'HTTP 502' }; });
  hostLimits.useDir(dir);
  try {
    const checks = () => fetch(`${base}/api/pr/checks?${new URLSearchParams(scope())}`);
    let r = await checks();
    let out = await r.json();
    assert.deepEqual([r.status, out.checks, 'rateLimitedUntil' in out], [200, null, false], 'a plain failure says nothing new');
    const asked = seen.length;
    const { until } = noteLimited({ host: 'github.com', resource: 'graphql' }, { fallbackMs: 60_000 });
    r = await checks();
    out = await r.json();
    assert.equal(r.status, 200);
    assert.deepEqual({ ...out, watch: undefined }, { checks: null, mergeable: 'UNKNOWN', rateLimitedUntil: new Date(until).toISOString(), watch: undefined });
    assert.equal(seen.length, asked, 'no request while held');
  } finally { hostLimits.reset(); await rm(dir, { recursive: true, force: true }); }
});

test('POST /api/pr/resolve: a base that was not fetched is refused in words', async () => {
  const prevTok = process.env.WORCA_GH_READ_TOKEN; process.env.WORCA_GH_READ_TOKEN = 'read-token';
  const deps = server.prWatcherDeps;
  const saved = { git: { ...deps.git }, freeCheckout: deps.freeCheckout, liveOnBranch: deps.liveOnBranch };
  try {
    gitInfo.setRunner(async (cmd) => (cmd === 'gh'
      ? { ok: true, code: 0, stderr: '', stdout: JSON.stringify({ data: { repository: { pullRequest: {
        url: GH, state: 'OPEN', headRefName: 'worca-cc/watch-me', headRefOid: 'h1', baseRefName: 'main', baseRefOid: 'b1',
        mergeable: 'CONFLICTING', author: { login: 'me' }, statusCheckRollup: null,
        reviewThreads: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
        reviews: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } } }) }
      : { ok: false, code: 1, stdout: '', stderr: 'no' }));
    deps.liveOnBranch = async () => false;
    deps.freeCheckout = async () => ({ released: false });
    Object.assign(deps.git, {
      fetch: async () => ({ ok: true }),
      status: async () => ({ ok: true, hasLocal: true, hasRemote: true, headSha: 'h1', remoteSha: 'h1', ahead: 0, behind: 0, checkedOutElsewhere: [] }),
      baseRemote: async () => 'upstream',
      baseContains: async () => ({ ok: true, holds: false }),
    });
    const r = await post('/api/pr/resolve', scope());
    const out = await r.json();
    assert.deepEqual([r.status, out.code, out.watch.reason], [409, 'NEEDS_PERSON', 'base-not-fetched:upstream/main']);
    assert.match(out.error, /\(the pull request's base commit is not in upstream\/main: fetch main from its repository\)$/);
  } finally {
    Object.assign(deps.git, saved.git); deps.freeCheckout = saved.freeCheckout; deps.liveOnBranch = saved.liveOnBranch;
    if (prevTok === undefined) delete process.env.WORCA_GH_READ_TOKEN; else process.env.WORCA_GH_READ_TOKEN = prevTok;
  }
});
