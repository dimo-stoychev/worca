// test/pr-status-hour.test.mjs
// The measured cost of PR status refresh (#1727): 500 runs in one repository, a refresh every 5 minutes for an hour
// (History's enrich, then a GET /api/runs row read), nothing changing. gh is never spawned: git-info's test runner
// counts every host call; both stores live in a temp dir and run on a faked clock.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { enrichPipelinesPr, listPipelines, persistPrState, writeStoreMeta } from '../src/core/artifacts.mjs';
import { projectKey } from '../src/core/store.mjs';
import { _testing as gitInfo } from '../src/core/git-info.mjs';
import { _testing as store } from '../src/core/pr-status-cache.mjs';
import { _testing as limits } from '../src/core/host-rate-limit.mjs';
import { withEnv } from './helpers/with-env.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const home = useTempHome(after, 'worca-cc-prhour-');
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const NO_REST = { WORCA_ADO_TOKEN: undefined, WORCA_ADO_READ_TOKEN: undefined, WORCA_ADO_WRITE_TOKEN: undefined, AZURE_DEVOPS_EXT_PAT: undefined,
  WORCA_BB_TOKEN: undefined, WORCA_BB_READ_TOKEN: undefined, WORCA_BB_WRITE_TOKEN: undefined };
const BUDGET = 200;
after(() => { gitInfo.reset(); });

/** 200 runs with a recorded PR (15 open, 180 merged, 5 closed) and 300 without (5 + 20 + 275 by age; 3 never pushed). */
function seed(repo, now) {
  const key = projectKey(repo);
  writeStoreMeta(key, 'project', { key, path: repo, name: 'Repo' });
  const prs = new Map();         // PR URL -> state
  const unpushed = new Set();
  let n = 0;
  const run = (endedAgo, { state = null, pushed = true } = {}) => {
    const id = (++n).toString(16).padStart(8, '0');
    const feature = `worca-cc/hour-${n}`;
    const at = new Date(now - endedAgo).toISOString();
    seedPipelineRow({ id, projectKey: key, title: feature, status: 'done', startedAt: at, updatedAt: at, branch: { source: 'main', feature } });
    if (!pushed) unpushed.add(feature);
    if (state) {
      const url = `https://github.com/o/r/pull/${n}`;
      prs.set(url, state);
      persistPrState(id, { url, number: n, state });
    }
  };
  for (let i = 0; i < 200; i++) run(30 * DAY, { state: i < 15 ? 'OPEN' : i < 195 ? 'MERGED' : 'CLOSED' });
  for (let i = 0; i < 5; i++) run(2 * HOUR);
  for (let i = 0; i < 20; i++) run(3 * DAY);
  for (let i = 0; i < 275; i++) run(30 * DAY, { pushed: i >= 3 });
  return { prs, unpushed };
}

/** Warm the store at t=0, then refresh every 5 minutes for an hour. → { warmUp, hour, byCause } host request counts. */
async function measure(repo, { prs, unpushed }, now) {
  const dir = tmpDir('worca-cc-prhour-store-');
  let clock = now;
  let calls = [];
  const ok = (v) => ({ ok: true, stdout: typeof v === 'string' ? v : JSON.stringify(v), stderr: '', code: 0 });
  gitInfo.reset();
  gitInfo.setRunner(async (cmd, args) => {
    if (cmd === 'git' && args[0] === 'remote') return ok('origin\tgit@github.com:o/r.git (fetch)\norigin\tgit@github.com:o/r.git (push)\n');
    if (cmd === 'git' && args[0] === 'for-each-ref') {
      if (args[2]?.startsWith('refs/remotes/*/')) {
        const branch = args[2].slice('refs/remotes/*/'.length);
        return ok(unpushed.has(branch) ? '' : `refs/remotes/origin/${branch}\n`);
      }
      // A listing's one read of every ref: the pushed branches of the fixture.
      return ok(getDb().prepare("SELECT json_extract(branch, '$.feature') AS f FROM pipelines").all()
        .filter(({ f }) => f && !unpushed.has(f)).map(({ f }) => `refs/heads/${f} a1\nrefs/remotes/origin/${f} a1\n`).join(''));
    }
    if (cmd !== 'gh' || args[0] === '--version') return ok('');
    calls.push(args);
    if (args[1] === 'view') return ok({ number: 1, state: prs.get(args[2]), url: args[2], isDraft: false, mergeable: 'MERGEABLE', statusCheckRollup: [] });
    return ok([]);
  });
  store.useDir(dir); limits.useDir(dir);
  store.setNow(() => clock); limits.setNow(() => clock);
  try {
    await enrichPipelinesPr(() => {});
    const warmUp = calls.length;
    calls = [];
    for (let t = 5; t <= 60; t += 5) {
      clock = now + t * MIN;
      await enrichPipelinesPr(() => {});
      await listPipelines(repo, { withPr: true });
    }
    const byCause = {};
    for (const a of calls) {
      const cause = a[1] === 'view' ? `view of a recorded ${prs.get(a[2])} PR` : 'branch list (a run without a live PR)';
      byCause[cause] = (byCause[cause] || 0) + 1;
    }
    return { warmUp, hour: calls.length, byCause };
  } finally { gitInfo.reset(); await rm(dir, { recursive: true, force: true }); }
}

test(`an hour of refreshes over 500 runs costs at most ${BUDGET} host requests after warm-up`, { timeout: 300000 }, async (t) => {
  await withEnv(NO_REST, async () => {
    const repo = await mkdtemp(join(home, 'repo-'));
    const now = Date.now();
    const fixture = seed(repo, now);
    const r = await measure(repo, fixture, now);
    t.diagnostic(`first fill of an empty store: ${r.warmUp} requests`);
    t.diagnostic(`the hour after it: ${r.hour} requests ${JSON.stringify(r.byCause)}`);
    // 15 open PRs and 5 no-PR runs under a day old, each 6 times (10 min holds); 20 runs 1 to 7 days old, once (1 h).
    assert.equal(r.warmUp, 15 + 2 * 5 + 300);
    assert.ok(r.hour <= BUDGET, `${r.hour} requests; by cause ${JSON.stringify(r.byCause)}`);
    assert.equal(r.hour, 15 * 6 + 5 * 6 + 20);

    // The worst case, reported and not asserted: all 300 runs without a PR ended under a day ago.
    const recent = new Date(now - 2 * HOUR).toISOString();
    getDb().prepare('UPDATE pipelines SET updated_at = ? WHERE pr_url IS NULL').run(recent);
    const worst = await measure(repo, { ...fixture, unpushed: new Set() }, now);
    t.diagnostic(`worst case (300 runs without a PR, all ended under a day ago): ${worst.hour} requests ${JSON.stringify(worst.byCause)}`);
  });
});
