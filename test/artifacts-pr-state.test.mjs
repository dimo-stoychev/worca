// test/artifacts-pr-state.test.mjs
// Phase 3.6 — withPr enrichment is unchanged (still shells out via git-info), now
// fed DB rows. Fixtures seed pipelines rows via the production writers (seedPipeline
// -> createPipeline + writeState) + store_meta instead of state.json + meta.json.
// seedPipeline mints the id; look up by the RETURNED id (A15(3)).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { _testing as gitInfo } from '../src/core/git-info.mjs';
import { _resetForTests, getDb } from '../src/core/db.mjs';
import { _testing as prStore } from '../src/core/pr-status-cache.mjs';
import { _testing as hostLimits } from '../src/core/host-rate-limit.mjs';
import { seedPipeline, seedWorkspacePipeline } from './helpers/db-seed.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

let home, prevHome, repo;

before(async () => {
  home = tmpDir('worca-cc-prs-');
  prevHome = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests(); // open the DB under this temp home
  repo = tmpDir('worca-cc-prs-repo-');
});
after(async () => {
  gitInfo.reset();
  _resetForTests();
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rm(home, { recursive: true, force: true });
  await rm(repo, { recursive: true, force: true });
});
beforeEach(() => gitInfo.reset());

// Fake runner: gh present, branch survives, and a PR (state/url, plus the draft and
// mergeability fields when given) exists for the head. Every `gh pr …` argv lands in `prCalls`.
function stubGh({ state = 'OPEN', url = 'https://gh/x/pull/5', number = 5, ...more } = {}, prCalls = []) {
  gitInfo.setRunner((cmd, args) => {
    if (cmd === 'gh' && args[0] === '--version') return Promise.resolve({ ok: true, stdout: 'gh 2.x', stderr: '', code: 0 });
    if (cmd === 'gh' && args[0] === 'pr') prCalls.push(args);
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list')
      return Promise.resolve({ ok: true, stdout: JSON.stringify([{ number, state, url, ...more }]), stderr: '', code: 0 });
    if (cmd === 'git' && args[0] === 'rev-parse') return Promise.resolve({ ok: true, stdout: 'ref\n', stderr: '', code: 0 });
    return Promise.resolve({ ok: true, stdout: '', stderr: '', code: 0 });
  });
}

// Seed one finished pipeline (branch points at worca-cc/feat-1) via the production
// writers and return its MINTED id for lookups (A15(3)).
async function seed() {
  const { id } = await seedPipeline(repo, {
    title: 'Feat', status: 'done', startedAt: '2026-06-01T00:00:00Z',
    branch: { source: 'main', feature: 'worca-cc/feat-1', branchKept: true },
  });
  return id;
}

test('withPr: live state when on, absent (no gh) when off, null when gh is missing or the PR closed', async () => {
  await checkRows([
    { name: 'withPr:true attaches the live PR state to each row', run: async () => {
      const { listPipelines } = await import('../src/core/artifacts.mjs');
      stubGh({ state: 'MERGED', url: 'https://gh/x/pull/5', number: 5 });
      const id = await seed();
      const row = (await listPipelines(repo, { withPr: true })).find((r) => r.id === id);
      assert.deepEqual(row.pr, { state: 'MERGED', url: 'https://gh/x/pull/5', number: 5, isDraft: false, mergeable: 'UNKNOWN' });
    } },
    { name: 'withPr defaults off: no pr field, no gh call', run: async () => {
      gitInfo.reset(); // the beforeEach this row had as its own test
      const { listPipelines } = await import('../src/core/artifacts.mjs');
      let ghCalled = false;
      gitInfo.setRunner((cmd) => {
        if (cmd === 'gh') ghCalled = true;
        return Promise.resolve({ ok: true, stdout: '', stderr: '', code: 0 });
      });
      const id = await seed();
      const row = (await listPipelines(repo)).find((r) => r.id === id);
      assert.equal(row.pr, undefined);
      assert.equal(ghCalled, false);
    } },
    { name: 'withPr:true yields pr=null when gh is unavailable or the PR is closed', run: async () => {
      gitInfo.reset(); // the beforeEach this row had as its own test
      await checkRows([
        { name: 'withPr:true but gh unavailable -> pr is null, never throws', run: async () => {
          const { listPipelines } = await import('../src/core/artifacts.mjs');
          gitInfo.setRunner((cmd, args) =>
            Promise.resolve(cmd === 'gh' && args[0] === '--version'
              ? { ok: false, stdout: '', stderr: 'not found', code: 127 }
              : { ok: true, stdout: '', stderr: '', code: 0 }));
          const id = await seed();
          const row = (await listPipelines(repo, { withPr: true })).find((r) => r.id === id);
          assert.equal(row.pr, null);
        } },
        { name: 'withPr:true with only a closed PR -> pr is null (button re-appears)', run: async () => {
          gitInfo.reset(); // the beforeEach this row had as its own test
          const { listPipelines } = await import('../src/core/artifacts.mjs');
          stubGh({ state: 'CLOSED', url: 'https://gh/x/pull/6', number: 6 });
          const id = await seed();
          const row = (await listPipelines(repo, { withPr: true })).find((r) => r.id === id);
          assert.equal(row.pr, null);
        } },
      ]);
    } },
  ]);
});

test('enrichPipelinesPr batches {projectKey,id,pr} with a final done; one empty batch without gh', async () => {
  await checkRows([
    { name: 'enrichPipelinesPr emits {projectKey,id,pr} batches; pr says draft and mergeability from the one gh call; final done=true', run: async () => {
      const { enrichPipelinesPr, writeStoreMeta } = await import('../src/core/artifacts.mjs');
      const { projectKey } = await import('../src/core/store.mjs');
      const prCalls = [];
      stubGh({ state: 'OPEN', url: 'https://gh/x/pull/7', number: 7, isDraft: false, mergeable: 'CONFLICTING' }, prCalls);
      const idA = await seed();
      await seed();
      // listAllPipelines derives each row's projectDir from the store_meta row; pin it
      // to the literal `repo` so the rows are PR-enrich targets.
      writeStoreMeta(projectKey(repo), 'project', { key: projectKey(repo), path: repo, name: 'Repo' });
      const collected = [];
      let finalDone = null;
      await enrichPipelinesPr((items, done) => { collected.push(...items); finalDone = done; }, { batchSize: 1 });
      const a = collected.find((x) => x.id === idA);
      assert.ok(a, 'seeded branch row was enriched');
      assert.deepEqual(Object.keys(a).sort(), ['id', 'pr', 'projectKey'], 'only {projectKey,id,pr}');
      assert.deepEqual(a.pr, { state: 'OPEN', url: 'https://gh/x/pull/7', number: 7, isDraft: false, mergeable: 'CONFLICTING' });
      const lists = prCalls.filter((a) => a[1] === 'list');
      assert.equal(lists.length, collected.length, 'one lookup per PR: no separate mergeability read');
      assert.ok(lists.every((args) => args.includes('number,state,url,isDraft,mergeable')));
      assert.ok(prCalls.filter((a) => a[1] !== 'list').every((a) => a[1] === 'view' && a[4] === 'isDraft,reviewDecision,mergeable,statusCheckRollup'),
        'the only other call is the OPEN PR’s CI verdict (D31)');
      assert.equal(finalDone, true, 'the final batch flags done=true');
    } },
    { name: 'enrichPipelinesPr sends a closed-only PR (the Runs list draws it) but never records it', run: async () => {
      gitInfo.reset(); // the beforeEach this row had as its own test
      const { enrichPipelinesPr, readPrState } = await import('../src/core/artifacts.mjs');
      stubGh({ state: 'CLOSED', url: 'https://gh/x/pull/8', number: 8 });
      const id = await seed();
      const collected = [];
      await enrichPipelinesPr((items) => { collected.push(...items); });
      const it = collected.find((x) => x.id === id);
      assert.ok(it, 'the new row was enriched');
      assert.equal(it.pr.state, 'CLOSED');
      assert.equal(it.pr.url, 'https://gh/x/pull/8');
      assert.equal(readPrState(id), null, 'pr_url keeps naming an open or merged PR only');
    } },
    { name: 'enrichPipelinesPr records the recorded PR itself closing, so it stops counting as open', run: async () => {
      gitInfo.reset();
      const { enrichPipelinesPr, readPrState, persistPrState } = await import('../src/core/artifacts.mjs');
      const id = await seed();
      persistPrState(id, { url: 'https://gh/x/pull/9', number: 9, state: 'OPEN' });
      stubGh({ state: 'CLOSED', url: 'https://gh/x/pull/9', number: 9 });
      await enrichPipelinesPr(() => {});
      assert.equal(readPrState(id).state, 'CLOSED');
      assert.equal(readPrState(id).url, 'https://gh/x/pull/9');
    } },
    { name: 'enrichPipelinesPr with gh unavailable emits exactly one empty final batch', run: async () => {
      gitInfo.reset(); // the beforeEach this row had as its own test
      const { enrichPipelinesPr } = await import('../src/core/artifacts.mjs');
      gitInfo.setRunner((cmd, args) =>
        Promise.resolve(cmd === 'gh' && args[0] === '--version'
          ? { ok: false, stdout: '', stderr: 'not found', code: 127 }
          : { ok: true, stdout: '', stderr: '', code: 0 }));
      await seed();
      const batches = [];
      await enrichPipelinesPr((items, done) => batches.push({ items, done }));
      assert.equal(batches.length, 1, 'exactly one batch when gh is unavailable');
      assert.deepEqual(batches[0], { items: [], done: true });
    } },
  ]);
});

// Quota stub: gh is present, but every `gh pr …` call fails as an exhausted GraphQL quota does.
function stubQuota() {
  gitInfo.setRunner((cmd, args) => {
    if (cmd === 'gh' && args[0] === '--version') return Promise.resolve({ ok: true, stdout: 'gh 2.x', stderr: '', code: 0 });
    if (cmd === 'gh' && args[0] === 'pr') return Promise.resolve({ ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded', code: 1 });
    if (cmd === 'git' && args[0] === 'rev-parse') return Promise.resolve({ ok: true, stdout: 'ref\n', stderr: '', code: 0 });
    return Promise.resolve({ ok: true, stdout: '', stderr: '', code: 0 });
  });
}

// gh answers: the recorded PR reads CLOSED and the branch has no PR, so the lookup worked and found none.
function stubClosedView(url, number) {
  gitInfo.setRunner((cmd, args) => {
    if (cmd === 'gh' && args[0] === '--version') return Promise.resolve({ ok: true, stdout: 'gh 2.x', stderr: '', code: 0 });
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return Promise.resolve({ ok: true, stdout: JSON.stringify({ number, state: 'CLOSED', url }), stderr: '', code: 0 });
    if (cmd === 'gh' && args[0] === 'pr') return Promise.resolve({ ok: true, stdout: '[]', stderr: '', code: 0 });
    if (cmd === 'git' && args[0] === 'rev-parse') return Promise.resolve({ ok: true, stdout: 'ref\n', stderr: '', code: 0 });
    return Promise.resolve({ ok: true, stdout: '', stderr: '', code: 0 });
  });
}

test('enrichPipelinesPr: a failed lookup never clears a known PR', async () => {
  const { enrichPipelinesPr, readPrState, persistPrState, writeStoreMeta } = await import('../src/core/artifacts.mjs');
  const { projectKey } = await import('../src/core/store.mjs');
  writeStoreMeta(projectKey(repo), 'project', { key: projectKey(repo), path: repo, name: 'Repo' });
  const url = 'https://gh/x/pull/5';
  const run = async () => {
    const batches = [];
    await enrichPipelinesPr((items, done) => batches.push({ items, done }), { batchSize: 1 });
    return batches;
  };
  const itemOf = (batches, id) => batches.flatMap((b) => b.items).find((x) => x.id === id);
  await checkRows([
    { name: 'a stored OPEN PR comes back stale on a quota failure, and the DB keeps it', run: async () => {
      gitInfo.reset();
      const id = await seed();
      persistPrState(id, { url, number: 5, state: 'OPEN' });
      const before = readPrState(id);
      stubQuota();
      const it = itemOf(await run(), id);
      assert.ok(it, 'the row is sent');
      assert.equal(it.pr.state, 'OPEN');
      assert.equal(it.pr.url, url);
      assert.equal(it.pr.stale, true);
      assert.deepEqual(readPrState(id), before, 'a failed lookup writes nothing');
    } },
    { name: 'a failed lookup with nothing stored omits the row; the final batch still says done', run: async () => {
      gitInfo.reset();
      const id = await seed();
      stubQuota();
      const batches = await run();
      assert.equal(itemOf(batches, id), undefined, 'never a null for a failed lookup');
      assert.equal(batches.at(-1).done, true);
      assert.equal(batches.filter((b) => b.done).length, 1, 'exactly one final batch');
    } },
    { name: 'a successful empty list after a stored OPEN PR reads closed sends the closed PR; a fresh row sends null', run: async () => {
      gitInfo.reset();
      const id = await seed();
      persistPrState(id, { url, number: 5, state: 'OPEN' });
      stubClosedView(url, 5);
      const it = itemOf(await run(), id);
      assert.ok(it);
      // includeClosed: the recorded PR, now closed, is the last resort — a known answer, never stale.
      assert.equal(it.pr?.state ?? null, 'CLOSED');
      assert.equal('stale' in it.pr, false);
      const fresh = await seed();
      assert.equal(itemOf(await run(), fresh).pr, null, 'a genuine no PR still clears');
    } },
    { name: 'a successful lookup carries no stale key', run: async () => {
      gitInfo.reset();
      const id = await seed();
      stubGh({ state: 'MERGED', url, number: 5 });
      const it = itemOf(await run(), id);
      assert.equal(it.pr.state, 'MERGED');
      assert.equal('stale' in it.pr, false);
    } },
  ]);
});

test('withPr: a failed lookup keeps the stored PR, stale', async () => {
  const { listPipelines, readPrState, persistPrState } = await import('../src/core/artifacts.mjs');
  const url = 'https://gh/x/pull/5';
  const rowOf = async (id) => (await listPipelines(repo, { withPr: true })).find((r) => r.id === id);
  await checkRows([
    { name: 'a stored OPEN PR and a quota failure: the row keeps it, stale, and the DB is unchanged', run: async () => {
      gitInfo.reset();
      const id = await seed();
      persistPrState(id, { url, number: 5, state: 'OPEN' });
      const before = readPrState(id);
      stubQuota();
      const row = await rowOf(id);
      assert.equal(row.pr.state, 'OPEN');
      assert.equal(row.pr.url, url);
      assert.equal(row.pr.stale, true);
      assert.deepEqual(readPrState(id), before, 'a failed lookup writes nothing');
    } },
    { name: 'nothing stored and a quota failure: pr is null', run: async () => {
      gitInfo.reset();
      const id = await seed();
      stubQuota();
      assert.equal((await rowOf(id)).pr, null);
    } },
    { name: 'a lookup that worked and found the recorded PR closed: pr is null', run: async () => {
      gitInfo.reset();
      const id = await seed();
      persistPrState(id, { url, number: 5, state: 'OPEN' });
      stubClosedView(url, 5);
      assert.equal((await rowOf(id)).pr, null);
    } },
  ]);
});

// ── The shared PR-status read under the list and run paths (#1727) ──────────

/**
 * A scripted gh/git for runs on `repo`, with both stores in a temp dir. `gh.calls` records every `gh pr|api` argv;
 * `gh.fail` makes every one fail ('limit' or 'down'); branches in `gh.unpushed` have no remote-tracking ref.
 * `gh.refReads` records every `git for-each-ref` argv: one branch's remote refs, or a listing's read of every ref.
 */
async function stored() {
  const gh = { calls: [], fail: null, unpushed: new Set(), list: [], refReads: [] };
  const ok = (v) => ({ ok: true, stdout: typeof v === 'string' ? v : JSON.stringify(v), stderr: '', code: 0 });
  gitInfo.reset();
  gitInfo.setRunner(async (cmd, args) => {
    if (cmd === 'git' && args[0] === 'remote') return ok('origin\tgit@github.com:o/r.git (fetch)\norigin\tgit@github.com:o/r.git (push)\n');
    if (cmd === 'git' && args[0] === 'for-each-ref') {
      gh.refReads.push(args.slice(2));
      if (args[2]?.startsWith('refs/remotes/*/')) {
        const branch = args[2].slice('refs/remotes/*/'.length);
        return ok(gh.unpushed.has(branch) ? '' : `refs/remotes/origin/${branch}\n`);
      }
      // Every ref: each seeded run's branch, a workspace run's members included.
      const rows = getDb().prepare('SELECT branch, workspace_meta FROM pipelines').all();
      const features = new Set(rows.flatMap((r) => [...`${r.branch} ${r.workspace_meta}`.matchAll(/"feature":"([^"]+)"/g)].map((m) => m[1])));
      return ok([...features].filter((f) => !gh.unpushed.has(f)).map((f) => `refs/heads/${f} a1\nrefs/remotes/origin/${f} a1\n`).join(''));
    }
    if (cmd === 'git') return ok('ref\n');
    if (cmd !== 'gh' || args[0] === '--version') return ok('gh 2.x');
    gh.calls.push(args);
    if (gh.fail === 'limit') return { ok: false, stdout: '', stderr: 'GraphQL: API rate limit exceeded', code: 1 };
    if (gh.fail === 'down') return { ok: false, stdout: '', stderr: 'HTTP 502', code: 1 };
    if (args[1] === 'list') return ok(gh.list);
    if (args[1] === 'view') return ok({ number: 5, state: 'OPEN', url: args[2], isDraft: false, mergeable: 'MERGEABLE', statusCheckRollup: [] });
    return ok('');
  });
  const dir = tmpDir('worca-cc-prs-store-');
  prStore.useDir(dir); hostLimits.useDir(dir);
  const { writeStoreMeta } = await import('../src/core/artifacts.mjs');
  const { projectKey } = await import('../src/core/store.mjs');
  writeStoreMeta(projectKey(repo), 'project', { key: projectKey(repo), path: repo, name: 'Repo' });
  getDb().exec('DELETE FROM pipeline_member_prs; DELETE FROM pipelines');
  gh.done = () => rm(dir, { recursive: true, force: true });
  return gh;
}
let branches = 0;
async function seedOn(extra = {}) {
  const feature = `worca-cc/stored-${++branches}`;
  const { id } = await seedPipeline(repo, { title: 'Stored', status: 'done', startedAt: '2026-06-01T00:00:00Z',
    branch: { source: 'main', feature, branchKept: true }, ...extra });
  return { id, feature };
}
async function seedWs() {
  const WK = `wks-stored-${++branches}-00000001`;
  const members = ['api', 'web'].map((n, i) => ({ projectKey: `${n}-0000000${i + 1}`, projectDir: join(repo, n), projectName: n }));
  const wsBranches = Object.fromEntries(members.map((m) => [m.projectKey, { source: 'main', feature: `worca-cc/ws-${branches}-${m.projectName}`, branchKept: true }]));
  const { id } = await seedWorkspacePipeline(repo, WK, { title: 'WS', status: 'done', projects: members, projectKeys: members.map((m) => m.projectKey),
    branches: wsBranches, branch: { ...wsBranches[members[0].projectKey] } }, members);
  const { writeStoreMeta } = await import('../src/core/artifacts.mjs');
  writeStoreMeta(WK, 'workspace', { key: WK, name: 'WS', projectPaths: members.map((m) => m.projectDir), projectKeys: members.map((m) => m.projectKey) });
  return { id, members };
}
async function refresh() {
  const { enrichPipelinesPr } = await import('../src/core/artifacts.mjs');
  const items = [];
  await enrichPipelinesPr((batch) => { items.push(...batch); });
  return (id) => items.find((x) => x.id === id);
}

test('a History refresh reads remote branches once per batch of runs, not once per run (#1728)', async () => {
  const gh = await stored();
  try {
    const runs = [];
    for (let i = 0; i < 40; i++) runs.push(await seedOn());
    for (const r of runs.slice(0, 3)) gh.unpushed.add(r.feature);
    gh.fail = 'down';
    const sent = await refresh();
    const perBranch = gh.refReads.filter((a) => a[0].startsWith('refs/remotes/*/'));
    assert.deepEqual(perBranch, [], 'no process per run');
    assert.ok(gh.refReads.length <= 1 + Math.ceil(runs.length / 16), `the list read plus one per batch, got ${gh.refReads.length}`);
    assert.equal(runs.slice(0, 3).some((r) => sent(r.id)?.prUnknown), false, 'a never-pushed branch is not unknown');
    assert.equal(runs.slice(3).every((r) => sent(r.id)?.prUnknown === true), true, 'a pushed branch with a failed read is unknown');
  } finally { await gh.done(); }
});

test('the stored PR read under enrich and GET /api/runs rows', async () => {
  const { listPipelines, listAllPipelines, persistPrState, persistMemberPrState, readPrState } = await import('../src/core/artifacts.mjs');
  const url = 'https://github.com/o/r/pull/5';
  const rowOf = async (id) => (await listPipelines(repo, { withPr: true })).find((r) => r.id === id);
  const withStore = (fn) => async () => { const gh = await stored(); try { await fn(gh); } finally { await gh.done(); } };
  await checkRows([
    { name: 'a recorded MERGED PR is never asked on enrich, GET /api/runs rows or members', run: withStore(async (gh) => {
      const { id } = await seedOn();
      persistPrState(id, { url, number: 5, state: 'MERGED' });
      const ws = await seedWs();
      for (const [i, m] of ws.members.entries()) persistMemberPrState(ws.id, m.projectKey, { url: `https://github.com/o/${m.projectName}/pull/${i + 1}`, number: i + 1, state: 'MERGED' });
      const item = await refresh();
      assert.equal(item(id).pr.state, 'MERGED');
      assert.deepEqual(item(ws.id).members.map((m) => m.pr.state), ['MERGED', 'MERGED']);
      assert.equal((await rowOf(id)).pr.state, 'MERGED');
      const all = await listAllPipelines({ withPr: true });
      assert.equal(all.find((r) => r.id === id).pr.state, 'MERGED');
      assert.deepEqual(all.find((r) => r.id === ws.id).members.map((m) => m.pr.state), ['MERGED', 'MERGED']);
      assert.deepEqual(gh.calls, []);
    }) },
    { name: 'an immediate second refresh asks nothing', run: withStore(async (gh) => {
      await seedOn(); await seedOn();
      const open = await seedOn();
      persistPrState(open.id, { url, number: 5, state: 'OPEN' });
      await seedWs();
      await refresh();
      assert.ok(gh.calls.length > 0);
      const asked = gh.calls.length;
      const item = await refresh();
      assert.equal(gh.calls.length, asked);
      assert.equal(item(open.id).pr.state, 'OPEN');
    }) },
    { name: 'GET /api/runs after a refresh asks nothing', run: withStore(async (gh) => {
      const a = await seedOn();
      const open = await seedOn();
      persistPrState(open.id, { url, number: 5, state: 'OPEN' });
      await refresh();
      const asked = gh.calls.length;
      assert.equal((await rowOf(a.id)).pr, null);
      assert.equal((await rowOf(open.id)).pr.state, 'OPEN');
      assert.equal(gh.calls.length, asked);
    }) },
    { name: 'a failed lookup with nothing known and a pushed branch sends prUnknown', run: withStore(async (gh) => {
      const pushed = await seedOn();
      const local = await seedOn();
      gh.unpushed.add(local.feature);
      const ws = await seedWs();
      gh.fail = 'down';
      const item = await refresh();
      assert.deepEqual(item(pushed.id), { projectKey: item(pushed.id).projectKey, id: pushed.id, pr: null, prUnknown: true });
      assert.equal(item(local.id), undefined, 'a never-pushed branch is left out, not unknown');
      assert.equal(item(ws.id).prUnknown, true);
      assert.deepEqual(item(ws.id).members.map((m) => [m.pr, m.prUnknown]), [[null, true], [null, true]]);
      const row = await rowOf(pushed.id);
      assert.deepEqual([row.pr, row.prUnknown], [null, true]);
      const localRow = await rowOf(local.id);
      assert.deepEqual([localRow.pr, 'prUnknown' in localRow], [null, false]);
      const wsRow = (await listAllPipelines({ withPr: true })).find((r) => r.id === ws.id);
      assert.deepEqual([wsRow.pr, wsRow.prUnknown, wsRow.members.map((m) => m.prUnknown)], [null, true, [true, true]]);
    }) },
    { name: 'a held read keeps the stored PR stale', run: withStore(async (gh) => {
      const { id } = await seedOn();
      persistPrState(id, { url, number: 5, state: 'OPEN' });
      const before = readPrState(id);
      gh.fail = 'limit';
      await refresh();
      const asked = gh.calls.length;
      const item = await refresh();
      assert.equal(gh.calls.length, asked, 'held');
      assert.deepEqual([item(id).pr.state, item(id).pr.stale, 'prUnknown' in item(id)], ['OPEN', true, false]);
      assert.equal((await rowOf(id)).pr.stale, true);
      assert.deepEqual(readPrState(id), before);
    }) },
    { name: 'a closed PR known only to the store stays, stale, when a later read fails', run: withStore(async (gh) => {
      const { id } = await seedOn();
      gh.list = [{ number: 8, state: 'CLOSED', url: 'https://github.com/o/r/pull/8' }];
      await refresh();
      gh.fail = 'down';
      prStore.setNow(() => Date.now() + 2 * 86_400_000);
      const item = await refresh();
      assert.deepEqual([item(id).pr.state, item(id).pr.stale], ['CLOSED', true]);
      assert.equal(readPrState(id), null);
    }) },
    { name: 'MERGED never reads OPEN again', run: withStore(async (gh) => {
      const { id } = await seedOn();
      gh.list = [{ number: 5, state: 'OPEN', url }];
      await refresh();                                  // the store holds OPEN
      persistPrState(id, { url, number: 5, state: 'MERGED' });
      const item = await refresh();
      assert.equal(item(id).pr.state, 'MERGED');
      assert.equal((await rowOf(id)).pr.state, 'MERGED');
      assert.equal(readPrState(id).state, 'MERGED');
    }) },
  ]);
});
