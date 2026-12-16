// test/ui-running-detail.test.mjs
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { confirmDialog } from './helpers/confirm-modal.mjs';
import { useSharedApp, restoreAfter } from './helpers/shared-app-boot.mjs';
import { lastToast } from './helpers/feedback.mjs';
import { checkRows as checkEachRow } from './helpers/rows.mjs';
import { openTab } from './helpers/run-tabs.mjs';
import { useAppTimers } from './helpers/app-timers.mjs';
import { ICONS } from '../ui/public/icons.mjs';
/** The `careRun` a run started by the old Shaper's Care stored in its manifest (careRunPlan('balanced', { runRoles }),
 *  as feature-record.mjs wrote it before it left in plan 08, 08-12a). */
const careRunPlan = (position, { runRoles }) => ({ position, testWriter: true, planReviewers: [...runRoles], challenger: false,
  secondOpinion: null, fixCycles: 2, modelRoles: { deep: 'deep', everyday: 'everyday', quick: 'quick' } });

// The Running detail screen's body: live pipeline graph, banners, question panel.
//
// The app is booted once for the whole file (test/helpers/shared-app-boot.mjs) and reset before each test. boot()
// keeps its name and its { window, calls, recv } shape: it resets the app with the test's fetch handler. Each test,
// and each later boot inside a test, mints its own run and pipeline ids, so no id of an earlier one meets the app's
// private run state.
// The reset lands on Chat, so entering Runs reloads History as a first boot did.

const PROJECT = '/tmp/proj';

// The boot's own answers: the project list, and a benign default for everything else.
const bootFetch = (u) => Promise.resolve(String(u).includes('/api/projects')
  ? { ok: true, status: 200, json: async () => ({ projects: [{ name: 'proj', path: PROJECT, exists: true }] }) }
  : { ok: true, status: 200,
    json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [], pipelines: 0, projects: 0, workspaces: 0 }) });

const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: bootFetch });

// Per-test ids (D3): the app keeps runs, PR states and slice answers by id for the life of the file.
let ID, R1, R2, R3, P1, P2;
const mintIds = () => {
  ID = app.uid('auth-fix-');
  R1 = app.uid('r1-'); R2 = app.uid('r2-'); R3 = app.uid('r3-');
  P1 = app.uid('p1-'); P2 = app.uid('p2-');
};
let bootedInTest = false;
beforeEach(() => { mintIds(); bootedInTest = false; });

const STEPPER2 = { steps: [{ label: 'Plan', nodes: [{ id: 'a', label: 'Planner' }] },
                           { label: 'Build', nodes: [{ id: 'b', label: 'Implementer' }] }] };

// A table row starts like a test of its own: fresh ids before the row builds its fixtures.
const checkRows = (rows) => checkEachRow(rows.map((row) => ({ ...row, run: () => { mintIds(); bootedInTest = false; return row.run(); } })));

async function boot({ fetchHandler } = {}) {
  // A second boot in one test (a table row, a loop, a reboot) is a new app as far as ids go (C3).
  if (bootedInTest) mintIds();
  bootedInTest = true;
  await app.fresh(fetchHandler ? { fetchHandler } : {});
  return { window: app.window, calls: app.calls, recv: app.recv };
}

async function settle(window, n = 3) {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
}

function go(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event('hashchange'));
}

const live = (runId, extra = {}) => ({
  runId, title: runId, projectDir: PROJECT, status: 'running', kind: 'run',
  startedAt: '10:00:00', pendingQuestion: null, ...extra,
});

// Boot -> hello -> open the detail on ID.
async function openDetail(extra = {}) {
  const ctx = await boot(extra.bootOpts || {});
  ctx.recv({ type: 'hello', runs: [live(ID, extra.run || {})] });
  await settle(ctx.window);
  go(ctx.window, `running/${ID}`);
  await settle(ctx.window);
  ctx.screen = ctx.window.document.querySelector('#run-detail');
  return ctx;
}

// ---------------------------------------------------------------------------
// T7 helpers (appended to the header above — nothing here re-declares one of its
// names). `frame(ctx, msg)` is the alias Tasks 7-9 use for the ctx.recv it returns.
// ---------------------------------------------------------------------------
const KEY = 'proj-alpha-abcd1234';

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
const DAY = 86400000;
const okBudget = (over = {}) => ({
  pipelineLimitUsd: 5, totalLimitUsd: 50, resetPeriod: 'monthly',
  windowStartMs: Date.now() - 3 * DAY, windowEndMs: Date.now() + 4 * DAY,
  msUntilReset: 4 * DAY, windowSpendUsd: 12.5, allTimeSpendUsd: 12.5,
  remainingUsd: 37.5, blocked: false, ...over,
});

// One History row for the SAME project, so the View-in-History link can resolve a
// projectKey for a live run (see historyKeyForRun in Task 9). listAllPipelines
// (src/core/artifacts.mjs:1521, filtered only by `archived_at IS NULL` on 1527)
// tags every row with {id, projectKey, projectName, projectDir}.
const HISTORY_ROW = {
  id: 'older1', projectKey: KEY, projectName: 'Alpha', projectDir: PROJECT,
  title: 'An older pipeline', status: 'done', startedAt: '2026-08-18T10:00:00Z',
  mtime: 1, totalCostUsd: 1, totalActiveMs: 1000,
};

async function bootRunning({ budget = okBudget(), rows = [HISTORY_ROW], projects = null } = {}) {
  const box = { budget, rows, chains: [], schedulesFail: false, groups: null, projects };
  // boot(): ({url, fetchHandler}) -> {window, calls, recv}, socket already open.
  const ctx = await boot({
    fetchHandler: (url) => {
      if (url.endsWith('/api/schedules')) {
        return box.schedulesFail
          ? Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) })
          : ok({ schedules: [], tickets: [], counts: {}, chains: box.chains });
      }
      if (url.endsWith('/api/history/pr')) return ok({ ok: true });
      if (url.endsWith('/api/history')) return ok({ pipelines: box.rows, ghAvailable: false });
      if (url.endsWith('/api/budget')) return ok(box.budget);
      // Run page restyle 11: projects with their store keys (the Memory tab's links), only when a test sets them; a
      // promise holds the load.
      if (box.projects && url.endsWith('/api/projects')) return Promise.resolve(box.projects).then((list) => ({ ok: true, status: 200, json: async () => ({ projects: list }) }));
      // Runs redesign slice 4: the groups the Group row reads, only when a test sets box.groups.
      if (box.groups && url.includes('/api/run-groups')) return ok({ groups: box.groups });
      // The run's saved state (rdLoadData), only when a test sets box.runData.
      if (box.runData && url.startsWith(`/api/runs/${P1}?`)) return ok(box.runData);
      // s5: one saved run's detail ({id, body}), only when a test sets box.detail.
      if (box.detail && url.endsWith(`/api/history/${KEY}/${box.detail.id}`)) return ok(box.detail.body);
      // C5: the run's PR-when-done answer, only when a test sets box.prAuto.
      if (box.prAuto && url.endsWith('/api/pipelines/p-verify/pr-auto')) return ok({ prAuto: box.prAuto });
      // Save as preset's read of the run's setup, only when a test sets box.setup (else the carrier stays hidden).
      if (box.setup && url.endsWith(`/api/pipelines/${P1}/setup`)) return ok({ setup: box.setup });
      return null;
    },
  });
  ctx.box = box;
  // onHello background-loads /api/history on the FIRST connect, which is what
  // fills state.historyAll for Task 9's link resolution.
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  return ctx;
}

// One WS frame, through the header's recv.
const frame = (ctx, msg) => ctx.recv(msg);

const STEPS = () => ([
  { key: 'plan#1', nodeId: 'plan', cycle: 1, status: 'done',
    activeMs: 65000, costUsd: 0.5, skills: ['skill:brainstorming'] },
  { key: 'implement#1', nodeId: 'implement', cycle: 1, status: 'start',
    activeMs: 30000, costUsd: 1.0, graphifyCount: 2 },
]);

const SUBS = () => ([
  { id: 'a1', label: 'Explore repo', nodeId: 'implement', cycle: 1,
    status: 'running', subagentType: 'Explore', startedAt: '2026-08-19T10:01:00Z' },
  { id: 'a2', label: 'Write tests', nodeId: 'implement', cycle: 1,
    status: 'finished', durationMs: 124000, costUsd: 0.0421 },
]);

// Seed one live pipeline and open its detail screen. `logs` are framed BEFORE the
// screen opens on purpose: until Task 8 lands there is no live appender, so a line
// that arrives after the open cannot reach the pane — buildRdLogs hydrates from
// r.logLines, which is exactly what §5.6 says it does.
async function openRun(ctx, over = {}, logs = []) {
  frame(ctx, {
    type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT,
    status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run',
  });
  // `phase` rides on the STATE frame, deliberately. onState calls the same
  // `advanceRun(r, msg)` when `msg.phase` is set, so r.phaseKey / r.cycle /
  // r.maxCellIdx / r.nodeStatus come out identical — but it mints NO log record,
  // whereas a standalone `{type:'phase'}` frame goes through `onPhase`, which
  // writes `onLog(r, { source:'phase', level:'phase', … })`. That synthetic line
  // would land in `r.logLines` before the detail mounts and silently break every
  // `.log-line` count and every source-facet list in Tasks 7, 8 and 9.
  // `nodeKindFor(r, 'running')` returns 'now' exactly as `'start'` does, so the
  // frontier node still glows. `id:'p1'` is what onState turns into r.pipelineId.
  frame(ctx, {
    type: 'state', runId: R1, id: P1, status: 'running',
    phase: 'implement', cycle: 1,
    steps: STEPS(), subAgents: SUBS(), totalCostUsd: 1.5,
    branch: { source: 'main', feature: 'worca-cc/dark-p1', worktreeDir: '/tmp/wt' },
    prompt: 'Add a dark mode toggle to the settings page.',
    ...over,
  });
  for (const l of logs) frame(ctx, { type: 'log', runId: R1, ...l });
  // The tab tests below drive Details › Live log, so they land there directly; the
  // glance itself is covered by the glance tests further down.
  go(ctx.window, `running/${R1}/details/logs`);
  await settle(ctx.window, 6);
  return ctx.window.document.querySelector('#run-detail .rd-header');
}

const secOf = (window, key) => window.document.querySelector(`#run-detail .rd-sec[data-sec="${key}"]`);
const tabOf = (window, key) => window.document.querySelector(`#run-detail .rd-tab[data-sec="${key}"]`);
const rdBox = (window) => window.document.querySelector('#run-detail .rd-sec[data-sec="logs"] .log');
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true }));

// ---------- graph ----------



// ---------- banners ----------

// Run page restyle run 07: the banners are cases of the Progress card's row that needs you (C5).
const needRow = (window) => window.document.querySelector('#run-detail .rd-sheet.rov > .rov-lead > .rov-need');
const needAct = (window, id) => [...needRow(window).querySelectorAll('[data-act]')].find((el) => el.dataset.act === id) || null;

test('a cost-paused run is the row\'s cost case, and a plain repaint keeps the same button node', async () => {
  await checkRows([
    { name: 'a cost-paused run is the Progress card\'s row, with no banner', run: async () => {
      const { window, recv } = await openDetail();
      // onDone is the ONLY writer of r.pauseReason: `r.pauseReason = msg.reason ||
      // null;`. onState never sets it, so a `state` frame cannot drive this case.
      recv({ type: 'done', runId: ID, status: 'paused', reason: 'cost_pipeline' });
      await settle(window);
      const row = needRow(window);
      assert.equal(row.hidden, false);
      assert.equal(row.dataset.need, 'cost');
      assert.equal(row.querySelector('.rov-need-text').textContent, 'Pipeline cost limit reached');
      assert.ok(needAct(window, 'cost-override'), 'the override is offered');
      assert.equal(window.document.querySelector('#run-detail .rd-banners, #run-detail .cost-banner'), null, 'no banner left');
    } },
    { name: 'the row is rebuilt only when what it says changes', run: async () => {
      const { window, recv } = await openDetail();
      recv({ type: 'done', runId: ID, status: 'paused', reason: 'cost_pipeline' });
      await settle(window);
      const first = needAct(window, 'cost-override');
      recv({ type: 'state', runId: ID, status: 'paused', steps: [] });     // plain repaint
      await settle(window);
      assert.equal(needAct(window, 'cost-override'), first,
        'an unchanged need must not detach the node the override click is mid-flight on');
    } },
  ]);
});

test('"Continue without cap" confirms, then resumes with ignoreCostCap', async () => {
  const posts = [];
  const ctx = await openDetail({
    bootOpts: {
      fetchHandler: (u, opts) => {
        if (u.includes('/api/resume')) {
          posts.push(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, runId: `${ID}-2`, pipelineId: P1 }) });
        }
        return null;
      },
    },
  });
  const { window } = ctx;
  window.__np.getRun(ID).pipelineId = P1;
  ctx.recv({ type: 'done', runId: ID, status: 'paused', reason: 'cost_pipeline' });
  await settle(window);

  const override = needAct(window, 'cost-override');
  assert.ok(override, 'the row offers the override button');
  override.dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(window);

  const modal = window.document.querySelector('#confirm-modal');
  assert.equal(modal.classList.contains('hidden'), false, 'confirmModal asks first');
  assert.equal(window.document.querySelector('#confirm-title').textContent, 'Continue without cap?');
  window.document.querySelector('#confirm-ok').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(window, 5);

  assert.deepEqual(posts, [{ pipelineId: P1, baseCheck: true, ignoreCostCap: true }],
    'POST /api/resume carries the cap override');
});

/** The words a person can see: the text of `el` without its hidden parts (a hidden card keeps its last words). */
const shownText = (el) => { const c = el.cloneNode(true); for (const h of c.querySelectorAll('[hidden]')) h.remove(); return c.textContent; };
const KEPT_LINE = 'Needs you · the changes could not be committed';
// Run page restyle run 07 (S16): Discard and Apply to branch are the row that needs you's (case 2), not the head's.
const DISCARD_KEPT = '#run-detail .rov-lead > .rov-need[data-need="kept"] [data-act="discard-kept"]';
const APPLY_KEPT = '#run-detail .rov-lead > .rov-need[data-need="kept"] [data-act="apply-kept"]';

test('retained work renders from branch.commitFailed and binds Discard exactly once', async () => {
  const posts = [];
  const ctx = await openDetail({
    bootOpts: {
      fetchHandler: (u, opts) => {
        if (u.includes('/discard-worktree')) {
          posts.push(u);
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ remaining: 0, patches: [] }) });
        }
        return null;
      },
    },
  });
  const { window, recv } = ctx;
  window.__np.getRun(ID).pipelineId = P1;
  const RETAINED = {
    type: 'state', runId: ID, status: 'done', steps: [],
    branch: { source: 'main', feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
              commitFailed: { code: 'dirty', step: 'commit', message: 'nothing staged' } },
  };
  recv(RETAINED);
  await settle(window);

  // No banner; the card head says it and the row that needs you carries Discard · Apply to branch (run 07).
  assert.equal(window.document.querySelector('#run-detail .retained-banner'), null);
  assert.equal(window.document.querySelector('#run-detail .rd-header > .run-state-line').dataset.text, KEPT_LINE);
  assert.doesNotMatch(shownText(window.document.querySelector('#run-detail .rd-sheet')), /worktree/i);

  // Repaint several times — setupDiscardWorktreeButton adds a listener on EVERY
  // call and gives no removal handle, so an unguarded re-bind would fire one POST
  // per paint.
  recv(RETAINED);
  recv(RETAINED);
  await settle(window);

  const btn = window.document.querySelector(DISCARD_KEPT);
  assert.ok(btn);
  btn.dispatchEvent(new window.Event('click', { bubbles: true }));
  await confirmDialog(window);
  await settle(window, 5);
  assert.equal(posts.length, 1, 'exactly one POST per click, after three paints');
  assert.deepEqual(lastToast(window.document), { tone: 'ok', title: 'Retained worktree discarded',
    detail: 'Nothing uncommitted needed saving.', action: '' }, 'no Details when no patch was saved');
});

test('07-3 C18.11: a live run whose steps do not change the project reads the left-uncommitted line, and so does the row that needs you', async () => {
  const { window, recv } = await openDetail();
  window.__np.getRun(ID).pipelineId = P1;
  recv({ type: 'state', runId: ID, status: 'done', steps: [],
    branch: { source: 'main', feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
      commitFailed: { code: 'not_written', step: 'not-written', message: "This run's steps do not change the project." } } });
  await settle(window);
  assert.equal(window.document.querySelector('#run-detail .rd-header > .run-state-line').dataset.text,
    'Needs you · the changes were left uncommitted: this run\'s steps do not change the project');
  // 11b: the row that needs you (run 07: it carries Discard and Apply to branch) says the same, never "could not be committed".
  const row = window.document.querySelector('#run-detail .rov-lead > .rov-need[data-need="kept"]');
  assert.equal(row.querySelector('.rov-need-text').textContent, 'The changes were left uncommitted: this run\'s steps do not change the project.');
  assert.ok(window.document.querySelector(DISCARD_KEPT) && window.document.querySelector(APPLY_KEPT), 'Discard and Apply to branch');
});

// The success path of setupDiscardWorktreeButton was written for History, which
// rebuilds its whole screen afterwards. The Running detail reuses the button and
// derives retention from r.branch.commitFailed — which the server clears only in
// the DB — so without a run-side clear the banner comes back on the next frame,
// now claiming work is retained for a worktree that is gone.
test('a successful discard clears the Running kept head for good and re-arms the button', async () => {
  const ctx = await openDetail({
    bootOpts: {
      fetchHandler: (u) => (u.includes('/discard-worktree')
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({ remaining: 0, patches: ['/tmp/x.patch'] }) })
        : null),
    },
  });
  const { window, recv } = ctx;
  window.__np.getRun(ID).pipelineId = P1;
  const RETAINED = {
    type: 'state', runId: ID, status: 'done', steps: [],
    branch: { source: 'main', feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
              commitFailed: { code: 'dirty', step: 'commit', message: 'nothing staged' } },
  };
  recv(RETAINED);
  await settle(window);

  const btn = window.document.querySelector(DISCARD_KEPT);
  const before = btn.textContent;
  btn.dispatchEvent(new window.Event('click', { bubbles: true }));
  await confirmDialog(window);
  await settle(window, 6);

  assert.notEqual(window.document.querySelector('#run-detail .rd-header > .run-state-line').dataset.text, KEPT_LINE,
    'the kept status goes away on this screen, not just on History');
  assert.equal(window.document.querySelector(DISCARD_KEPT), null, 'and so does the action');
  assert.equal(btn.disabled, false, 'the control is not left permanently disabled');
  assert.equal(btn.textContent, before, 'nor stuck reading "Saving patch…"');
  assert.deepEqual(lastToast(window.document), { tone: 'ok', title: 'Retained worktree discarded',
    detail: '1 recovery patch saved.', action: 'Details' }, 'the result is a toast, not a viewer');

  // The orchestrator keeps stamping commitFailed in its in-memory state; the next
  // frame must NOT resurrect the kept head for a worktree that no longer exists.
  recv(RETAINED);
  await settle(window);
  assert.equal(window.document.querySelector(DISCARD_KEPT), null, 'a later state frame does not re-render a now-false retention claim');
});

test('a recovery-patch artifact adds the alternate-recovery link once', async () => {
  const { window, recv } = await openDetail();
  window.__np.getRun(ID).pipelineId = P1;
  recv({ type: 'artifact', runId: ID, kind: 'retained-work-patch', path: '/tmp/x.patch' });
  recv({
    type: 'state', runId: ID, status: 'done', steps: [],
    branch: { feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
              commitFailed: { code: 'dirty', step: 'commit', message: 'nope' } },
  });
  await settle(window);

  // The facts list's Kept work row carries the recovery patch.
  const patchLinks = () => [...window.document.querySelectorAll('#run-detail .rd-route .rd-route-second a.rd-fact-link')].filter((a) => a.textContent === 'Download patch');
  let links = patchLinks();
  assert.equal(links.length, 1, 'the link renders off the recorded artifact');
  assert.match(links[0].getAttribute('href'), new RegExp(`/api/runs/${P1}/recovery-patch`));

  recv({ type: 'state', runId: ID, status: 'done', steps: [],
         branch: { feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
                   commitFailed: { code: 'dirty', step: 'commit', message: 'nope' } } });
  await settle(window);
  links = patchLinks();
  assert.equal(links.length, 1, 'and self-guards against duplicates on repaint');
});

// ---------- question panel ----------

const clarify = (id = 'q1') => ({
  id, kind: 'clarify',
  questions: [
    { id: 'q1a', question: 'Which auth flow?', options: ['OAuth', 'Magic link', ''] },
    { id: 'q1b', question: 'Anything else?', options: [] },
  ],
});

test('the gate and recovery bodies render on the detail page too (D6)', async () => {
  const gate = await openDetail();
  gate.recv({ type: 'question', runId: ID, id: 'g1', kind: 'gate',
              issues: [{ severity: 'major', title: 'Missing test', detail: 'x' }] });
  await settle(gate.window);
  const gpanel = gate.window.document.querySelector('#run-detail .rd-questions .qpanel');
  assert.ok(gpanel.querySelector('.gate-another'), 'the gate body renders');
  assert.equal(gpanel.querySelectorAll('.issues .issue').length, 1);

  const rec = await openDetail();
  rec.recv({ type: 'question', runId: ID, id: R1, kind: 'recovery',
             recovery: { cls: 'auth', message: 'token expired' } });
  await settle(rec.window);
  const rpanel = rec.window.document.querySelector('#run-detail .rd-questions .qpanel');
  assert.ok(rpanel.querySelector('.recovery-retry'), 'the recovery body renders');
  assert.match(rpanel.textContent, /token expired/);
  const pauseBtn = rpanel.querySelector('.recovery-pause');
  assert.ok(pauseBtn, 'the give-up button is "Pause"');
  assert.equal(pauseBtn.textContent, 'Pause');
  assert.equal(rpanel.querySelector('.recovery-abort'), null, 'no Abort control remains');
});

test('waiting for the network: a hello paints the row naming the host; a state frame with networkWait null clears it', async () => {
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const nw = { node: 'implementer', host: 'api.anthropic.com', since: new Date().toISOString(), until };
  const { window, recv } = await openDetail({ run: { networkWait: nw } });
  const row = needRow(window);
  assert.equal(row.dataset.need, 'network', 'the row renders from the first hello (makeRun keeps networkWait)');
  const hhmm = new Date(until).toTimeString().slice(0, 5);
  assert.equal(row.querySelector('.rov-need-text').textContent,
    `Waiting for the network. api.anthropic.com is unreachable; Worca retries the step by itself until ${hhmm}.`);
  recv({ type: 'state', runId: ID, status: 'running', steps: [], networkWait: null });
  await settle(window);
  assert.notEqual(needRow(window).dataset.need, 'network', 'the network is back: no such row');
});

test('an E2B run lists the files from the sandbox to review before running them here; a state frame adds to the list', async () => {
  const one = [{ path: 'package.json', why: 'npm scripts postinstall added or changed' }];
  const { window, recv } = await openDetail({ run: { execEnv: 'e2b', execEnvReview: one } });
  const row = needRow(window);
  assert.equal(row.dataset.need, 'sandbox-review', 'the row renders from the first hello');
  assert.match(row.querySelector('.rov-need-text').textContent, /changed 1 file that run on this machine.*Review them before running them here/);
  const items = () => { click(window, needAct(window, 'details')); return [...row.querySelectorAll('.rov-need-details li')].map((li) => li.textContent); };
  assert.deepEqual(items(), ['package.json: npm scripts postinstall added or changed'], 'the list is under Details');
  recv({ type: 'state', runId: ID, status: 'running', steps: [], execEnv: 'e2b',
    execEnvReview: [...one, { path: '.vscode/tasks.json', why: 'VS Code workspace config' }] });
  await settle(window);
  assert.match(row.querySelector('.rov-need-text').textContent, /changed 2 files/);
  assert.deepEqual(items(), ['package.json: npm scripts postinstall added or changed', '.vscode/tasks.json: VS Code workspace config']);
});

test('the recovery body carries the network note only when the prompt waits for the network', async () => {
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const net = await openDetail();
  net.recv({ type: 'question', runId: ID, id: 'n1', kind: 'recovery',
             recovery: { cls: 'network', message: 'ECONNRESET', network: { host: 'api.anthropic.com', since: new Date().toISOString(), until } } });
  await settle(net.window);
  const npanel = net.window.document.querySelector('#run-detail .rd-questions .qpanel');
  assert.match(npanel.querySelector('.recovery-network').textContent, /api\.anthropic\.com is unreachable/);
  assert.ok(npanel.querySelector('.recovery-retry'), 'Retry is still offered');
  assert.ok(npanel.querySelector('.recovery-pause'), 'Pause is still offered');

  const plain = await openDetail();
  plain.recv({ type: 'question', runId: ID, id: 'n2', kind: 'recovery', recovery: { cls: 'network', message: 'HTTP 500' } });
  await settle(plain.window);
  assert.equal(plain.window.document.querySelector('#run-detail .rd-questions .qpanel .recovery-network'), null);
});

// THE repaint-storm regression. paintRunDetail runs on EVERY ws frame — including
// log lines belonging to a DIFFERENT run — and renderQpanel is destructive. An
// unconditional rebuild silently discards a half-finished answer.
test('an unrelated live frame does not wipe the answers already picked on the detail panel', async () => {
  const posts = [];
  const ctx = await openDetail({
    bootOpts: {
      fetchHandler: (u, opts) => {
        if (u.includes('/api/answer')) {
          posts.push(JSON.parse(opts.body));
          return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
        }
        return null;
      },
    },
  });
  const { window, recv } = ctx;
  recv({ type: 'question', runId: ID, ...clarify() });
  await settle(window);

  const panel = () => window.document.querySelector('#run-detail .rd-questions .qpanel');
  const node = panel();
  // Pick an option on question 1, and type free text into question TWO's field.
  // Both questions get a `.qfree` (renderClarifyBody adds one unless
  // `allowFreeText === false`), and its `input` handler CLEARS the selected
  // option **of its own block** (and only when the typed value is non-empty).
  // Typing into `querySelector('.qfree')` — q1a's — would therefore wipe the very
  // selection this test is about to assert survived, and rewrite
  // answers[0].choice to 'typed by hand'. Index [1] is q1b's field, which owns no
  // picked option.
  panel().querySelectorAll('.qopt')[0].dispatchEvent(new window.Event('click', { bubbles: true }));
  const free = panel().querySelectorAll('.qfree')[1];
  assert.ok(free, 'the second question ships a free-text field');
  free.value = 'typed by hand';
  free.dispatchEvent(new window.Event('input', { bubbles: true }));
  assert.equal(panel().querySelectorAll('.qopt.sel').length, 1, 'one option is picked');

  // A second run's log line, then this run's own state frame: both reach
  // handleServerMessage's tail and repaint the open detail.
  recv({ type: 'run-created', runId: 'other', title: 'Other', projectDir: PROJECT,
         status: 'running', startedAt: '2026-08-19T11:00:00Z', kind: 'run' });
  recv({ type: 'log', runId: 'other', source: 'planner', level: 'info', text: 'noise', ts: 0, stepIndex: 0, cycle: 1 });
  recv({ type: 'state', runId: ID, status: 'running', steps: [], stepper: null });
  await settle(window, 4);

  assert.equal(panel(), node, 'the panel node itself is not replaced');
  assert.equal(panel().querySelectorAll('.qopt.sel').length, 1,
    'the picked option survives an unrelated repaint');
  assert.equal(panel().querySelectorAll('.qfree')[1].value, 'typed by hand',
    'and so does the free text being typed');

  panel().querySelector('.btn-primary').dispatchEvent(new window.Event('click', { bubbles: true }));
  await settle(window, 5);
  assert.equal(posts.length, 1);
  assert.equal(posts[0].payload.answers[0].choice, 'OAuth',
    'the slots the clicks wrote into were not rebuilt out from under them');
  assert.equal(posts[0].payload.answers[1].choice, 'typed by hand',
    'and the typed slot posted its own text');
});

test('a NEW question replaces the panel even though one was already painted', async () => {
  const { window, recv } = await openDetail();
  recv({ type: 'question', runId: ID, ...clarify('q1') });
  await settle(window);
  recv({ type: 'question-resolved', runId: ID, id: 'q1' });
  await settle(window);
  recv({ type: 'question', runId: ID, ...clarify('q2') });
  await settle(window);
  const panel = window.document.querySelector('#run-detail .rd-questions .qpanel');
  assert.equal(window.document.querySelector('#run-detail .rd-questions').hidden, false);
  assert.equal(panel.querySelectorAll('.qblock').length, 2, 'the identity guard let the new question through');
  // The stamp is `<id>|<kind>|<count>` — assert the id half, not the whole key,
  // so adding a discriminator to it later does not red this case.
  assert.match(panel.dataset.qid, /^q2\|/);
});

// --- T7: tabs ---------------------------------------------------------------

test('Details has nine tabs on one line in table order; no More while unmeasured; the route picks the open one', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  const tabs = [...window.document.querySelectorAll('#run-detail .rd-tab')];
  assert.deepEqual(tabs.map((b) => b.dataset.sec), ['overview', 'task', 'diff', 'artifacts', 'actions', 'workflow', 'qa', 'logs', 'agents']);
  assert.match(tabs[0].textContent, /Overview/);
  assert.match(tabs[1].textContent, /Task/);
  assert.match(tabs[4].textContent, /Actions/);
  assert.match(tabs[7].textContent, /Logs/);
  assert.match(tabs[6].textContent, /Q&A/);
  assert.equal(window.document.querySelector('#run-detail .rd-tabs > .tab-more'), null);
  // openRun lands on #running/r1/details/logs.
  assert.equal(window.document.querySelector('#run-detail .rd').dataset.mode, 'details');
  assert.ok(tabOf(window, 'logs').classList.contains('active'), 'the routed tab is open');
  assert.equal(tabOf(window, 'logs').getAttribute('aria-selected'), 'true');
  assert.equal(secOf(window, 'logs').hidden, false);
  assert.equal(secOf(window, 'workflow').hidden, true);
  assert.equal(secOf(window, 'overview').hidden, true);
  // No Clarify tab: a waiting question renders above the tabs; Q&A is the record.
  assert.equal(window.document.querySelector('#run-detail .rd-tab[data-sec="clarify"]'), null);
  // The Agents pill carries the live sub-agent count.
  assert.equal(tabOf(window, 'agents').querySelector('.rd-tab-badge').textContent, '2');
  // A tab click rewrites the address in place (no extra history entry).
  click(window, tabOf(window, 'overview'));
  await settle(window);
  assert.equal(window.location.hash, `#running/${R1}/details/overview`);
});

test('the Live log tab is the CARD pipeline: bar, switch, hydrated lines, shared filter', async () => {
  const ctx = await bootRunning();
  await openRun(ctx, {}, [
    { source: 'planner', level: 'info', text: 'pass one', ts: 0, stepIndex: 0, cycle: 1 },
    { source: 'implementer', level: 'warn', text: '429, retrying', ts: 0, stepIndex: 1, cycle: 1 },
  ]);
  const { window } = ctx;
  await settle(window);

  const sec = secOf(window, 'logs');
  assert.ok(sec.classList.contains('rd-sec-logs'));
  // D9: the shared bar, cloned from #log-bar-tpl — same controls in the same
  // order. Every control carries BOTH `log-f` and its specific class, so
  // classList[1] is the specific one.
  const bar = sec.querySelector('.log-filters');
  assert.ok(bar, 'the detail carries the shared filter bar');
  assert.deepEqual(
    [...bar.querySelectorAll('.log-f')].map((n) => n.classList[1]),
    ['log-f-source', 'log-f-level', 'log-f-step', 'log-f-cycle', 'log-f-exec', 'log-f-session', 'log-search', 'log-copy']);
  assert.ok(sec.querySelector('.switch.autoscroll'), 'the auto-scroll switch rides along');
  // Lines come from r.logLines, not from a fetch: no /log request was made.
  assert.equal(ctx.calls.filter((c) => c.url.endsWith('/log')).length, 0);
  // Exactly the two seeded lines. `openRun` deliberately carries `phase` on the
  // STATE frame rather than firing a separate `{type:'phase'}` one: `onPhase`
  // synthesizes a log record of its own, which would put a third, `source:'phase'`
  // line in this pane and a third entry in the facet list below.
  assert.equal(sec.querySelectorAll('.log .log-line').length, 2);
  // Facets are populated from the lines seen so far.
  assert.deepEqual([...bar.querySelector('.log-f-source').options].map((o) => o.value),
    ['', 'implementer', 'planner']);

  // The filter is the RUN's own object, so the card and the detail share one.
  const source = bar.querySelector('.log-f-source');
  source.value = 'planner';
  source.dispatchEvent(new window.Event('change', { bubbles: true }));
  await settle(window);
  const r = window.__np.getRun(R1);
  assert.equal(r.logFilter.source, 'planner');
  assert.equal(sec.querySelectorAll('.log .log-line').length, 1);
  assert.match(sec.querySelector('.log .log-line').textContent, /pass one/);
});

// --- T7: Agents -------------------------------------------------------------


// Sub-agent labels come from attacker-influenced task descriptions, node labels
// from the workflow manifest, and subagentType straight off the `subagent`
// stream — all three are interpolated into innerHTML by rdAgentsBody, so they
// MUST be HTML-escaped. This replaces the two renderSubsTree guards the C9 sweep
// deleted: the painter changed, the sink did not.
test('the Agents tab escapes sub-agent labels, group labels and the type pill', async () => {
  const EVIL = '<img src=x onerror=alert(1)>';
  const EVIL_NODE = '<svg onload=alert(2)>';
  const ctx = await bootRunning();
  await openRun(ctx, {
    stepper: { version: 1, steps: [
      { kind: 'preflight', nodes: [{ id: 'preflight', label: 'Preflight' }] },
      { kind: 'agents', nodes: [{ id: 'implement', key: 'implement', uiPhase: 'implement', label: EVIL_NODE }] },
      { kind: 'done', nodes: [{ id: 'done', label: 'Done' }] },
    ], feedbacks: [] },
    steps: [{ key: 'implement#1', nodeId: 'implement', cycle: 1, status: 'start' }],
    subAgents: [{ id: 'a1', label: EVIL, nodeId: 'implement', cycle: 1,
      status: 'running', subagentType: '<b>type</b>' }],
  });
  const { window } = ctx;
  click(window, tabOf(window, 'agents'));
  await settle(window);
  const sec = secOf(window, 'agents');

  assert.equal(sec.querySelectorAll('img, svg').length, 0, 'no markup was parsed out of any label');
  const label = sec.querySelector('.rd-ag-label');
  assert.equal(label.textContent, EVIL, 'the sub-agent label is inert text');
  assert.match(label.innerHTML, /&lt;img/, 'and is stored escaped, not parsed');
  const head = sec.querySelector('.rd-ag-head b');
  assert.equal(head.textContent, EVIL_NODE, 'the group label is inert text');
  assert.match(head.innerHTML, /&lt;svg/);
  const pill = sec.querySelector('.agent-type-pill');
  assert.equal(pill.textContent, '<b>type</b>', 'the type pill is inert text');
  assert.equal(pill.querySelector('b'), null, 'the type pill parsed no element');
});

// --- T8: live repaint contract ---------------------------------------------

// Lives HERE, not in Task 7, because every assertion after the first depends on a
// live frame reaching sec.__update — and rdUpdateSections, the only thing that
// ever calls it, is this task's.


test('a state frame for the open run repaints the ACTIVE section only', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  click(window, tabOf(window, 'overview'));
  await settle(window);
  const ov = secOf(window, 'overview');
  const agents = secOf(window, 'agents');
  assert.equal(agents.dataset.loaded, undefined, 'Agents was never activated, so never built');
  // Activate Agents once so it IS built, then go back to Overview.
  click(window, tabOf(window, 'agents'));
  await settle(window);
  assert.equal(agents.dataset.loaded, '1');
  click(window, tabOf(window, 'overview'));
  await settle(window);

  frame(ctx, {
    type: 'state', runId: R1, id: P1, status: 'running',
    steps: STEPS(), totalCostUsd: 9.75,
    subAgents: [...SUBS(), { id: 'a3', label: 'Third', nodeId: 'implement', cycle: 1, status: 'running' }],
    branch: { source: 'main', feature: 'worca-cc/dark-p1', worktreeDir: '/tmp/wt' },
  });
  await settle(window);

  // Active section updated in place: the Overview is the run card, its Cost numeral in the Progress card (run 06).
  assert.equal(ov.querySelector('.rd-glance .rov-lead .rov-num[data-num="cost"] > dd.rov-num-v').dataset.text, '$9.75');
  // Hidden section: not repainted, but re-armed so activation rebuilds it.
  assert.equal(agents.dataset.loaded, undefined, 'the hidden section was re-armed');
  // The badge tracks the live count even while its tab is hidden.
  assert.equal(tabOf(window, 'agents').querySelector('.rd-tab-badge').textContent, '3');
  openTab(window, tabOf(window, 'agents'));
  await settle(window);
  assert.equal(agents.querySelectorAll('.rd-ag-row').length, 3, 'rebuilt against current data');
});

test('a log frame appends into the open pane without rebuilding it', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  const sec = secOf(window, 'logs');
  frame(ctx, { type: 'log', runId: R1, source: 'planner', level: 'info', text: 'one', ts: 0, stepIndex: 0, cycle: 1 });
  await settle(window);
  const box = rdBox(window);
  assert.equal(box.querySelectorAll('.log-line').length, 1);

  frame(ctx, { type: 'log', runId: R1, source: 'planner', level: 'info', text: 'two', ts: 0, stepIndex: 0, cycle: 1 });
  await settle(window);
  assert.equal(rdBox(window), box, 'the pane node survives — no full rebuild');
  assert.equal(box.querySelectorAll('.log-line').length, 2);

  // Facets GROW as new sources/steps/cycles appear (History's build-once fill is
  // the bug being avoided), and a new cycle still draws its separator.
  frame(ctx, { type: 'log', runId: R1, source: 'reviewer', level: 'error', text: 'boom', ts: 0, stepIndex: 5, cycle: 2 });
  await settle(window);
  const bar = sec.querySelector('.log-filters');
  assert.deepEqual([...bar.querySelector('.log-f-source').options].map((o) => o.value),
    ['', 'planner', 'reviewer']);
  assert.deepEqual([...bar.querySelector('.log-f-cycle').options].map((o) => o.value), ['', '1', '2']);
  assert.equal(box.querySelectorAll('.log-sep').length, 1);
  assert.equal(box.querySelector('.log-sep').textContent, 'Cycle 2');
  assert.equal(box.querySelectorAll('.log-line').length, 3);
});

test('frames for another run reach the run model but never touch the open detail', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  frame(ctx, { type: 'log', runId: R1, source: 'planner', level: 'info', text: 'mine', ts: 0, stepIndex: 0, cycle: 1 });
  await settle(window);
  frame(ctx, {
    type: 'run-created', runId: R2, title: 'Other run', projectDir: PROJECT,
    status: 'running', startedAt: '2026-08-19T11:00:00Z', kind: 'run',
  });
  frame(ctx, { type: 'log', runId: R2, source: 'planner', level: 'info', text: 'theirs', ts: 0, stepIndex: 0, cycle: 1 });
  frame(ctx, { type: 'state', runId: R2, id: P2, status: 'running', steps: STEPS(), totalCostUsd: 99 });
  await settle(window);

  const box = rdBox(window);
  assert.equal(box.querySelectorAll('.log-line').length, 1, `${R2}'s lines stay out of ${R1}'s pane`);
  assert.match(box.textContent, /mine/);
  assert.doesNotMatch(box.textContent, /theirs/);
  assert.equal(window.document.querySelector('#run-detail .rd-header .rd-title').textContent, 'Add dark mode');
  // The page DID learn about r2.
  assert.ok(window.__np.getRun(R2), `${R2} is in the run model`);
});

test('the existing 1 s interval ticks the open detail', async () => {
  const ctx = await bootRunning();
  await openRun(ctx, {
    steps: [
      { key: 'plan#1', nodeId: 'plan', cycle: 1, status: 'done', activeMs: 65000, costUsd: 0.5 },
      { key: 'implement#1', nodeId: 'implement', cycle: 1, status: 'start',
        activeMs: 30000, runningSince: Date.now(), costUsd: 1.0 },
    ],
  });
  const { window } = ctx;
  // ONE timer: the detail screen joins the existing interval's host list rather
  // than getting an interval of its own.
  const r = window.__np.getRun(R1);
  const hosts = window.__np.rdTickHosts(r);
  assert.equal(hosts.length, 1, 'only the open detail screen (the list card is gone; r.el is null)');
  assert.ok(hosts[0].contains(window.document.querySelector('#run-detail .rd-header')),
    'the host is the mounted detail screen');

  click(window, tabOf(window, 'overview'));
  await settle(window);
  const time = () => secOf(window, 'overview').querySelector('.rd-glance .rov-lead dd.rov-num-v.rov-time');
  const value = () => time().dataset.text;
  const before = value();
  const realNow = Date.now;
  const t0 = realNow();
  Date.now = () => t0 + 1500;
  try {
    window.__np.timerTick();
  } finally {
    Date.now = realNow;
  }
  assert.notEqual(value(), before, 'the card\'s Time numeral ticks without a full repaint');
  assert.ok(time().querySelector(':scope > .rov-num-n') && time().querySelector(':scope > .rov-num-u'), 'as number and unit spans');
});

// --- T9: terminal state -----------------------------------------------------

test('a run that finishes while its page is open keeps the page, goes terminal, and Overview reads the terminal state', async () => {
  await checkRows([
    { name: 'a run that finishes while its detail is open keeps the page and goes terminal', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      frame(ctx, { type: 'log', runId: R1, source: 'planner', level: 'info', text: 'one', ts: 0, stepIndex: 0, cycle: 1 });
      await settle(window);
      assert.equal(rdBox(window).querySelectorAll('.log-line').length, 1);
      // The graph is built when Workflow first opens (Overview leads the tabs): visit it, then
      // come back to Logs so the address below still reads details/logs.
      click(window, tabOf(window, 'workflow'));
      click(window, tabOf(window, 'logs'));
      await settle(window);
      // MAJ-30: the LIVE half of `.rd-graph.settled`. Only the terminal half was
      // pinned, so a paintRdTerminal that stamped `settled` unconditionally killed
      // the marching ants on every running graph with the suite still green — the
      // ants themselves are asserted only by verify-run-monitor-cdp.mjs check(4a/4b).
      assert.equal(window.document.querySelector('#run-detail .rd-graph').classList.contains('settled'), false,
        'a live run never carries .settled');

      frame(ctx, { type: 'done', runId: R1, status: 'done' });
      await settle(window, 6);

      // History has no finished row for p1 yet: the page stays exactly where it was.
      assert.equal(window.location.hash, `#running/${R1}/details/logs`);
      assert.ok(window.document.getElementById('run-shell').classList.contains('detail-open'));
      assert.ok(window.document.querySelector('#run-detail .rd-header'), 'the screen is still mounted');

      const header = window.document.querySelector('#run-detail .rd-header');
      const bar = window.document.querySelector('#run-detail .rd-header .rd-row1 > .rd-bar-end');   // the bar's controls end the title row
      assert.equal(bar.querySelector('.rd-pause').hidden, true);
      assert.equal(bar.querySelector('.rd-stop').hidden, true);
      const pill = header.querySelector('.rd-status');   // the bar names the run; Details' header carries the status
      assert.ok(pill.classList.contains('green'), 'the pill takes the terminal family');
      assert.ok(pill.classList.contains('parked'), 'and its dot stops pulsing');
      assert.ok(window.document.querySelector('#run-detail .rd-graph').classList.contains('settled'));
      assert.equal(header.querySelector('.rd-history-link'), null, 'no link to click: the hand-over is automatic');

      // The log stops growing: a stray late frame lands on a finished run and the
      // pane is unchanged.
      frame(ctx, { type: 'log', runId: R1, source: 'planner', level: 'info', text: 'late', ts: 0, stepIndex: 0, cycle: 1 });
      await settle(window);
      assert.doesNotMatch(rdBox(window).textContent, /late/);
    } },
    { name: 'Overview reads the terminal state once the run has finished', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      click(window, tabOf(window, 'overview'));
      await settle(window);
      frame(ctx, { type: 'done', runId: R1, status: 'stopped' });
      await settle(window, 6);
      // The row's case 8 says it: the finish this tab saw as 24-hour HH:MM, and no step chip.
      const row = secOf(window, 'overview').querySelector('.rov-lead > .rov-need');
      assert.equal(row.dataset.need, 'stopped');
      assert.match(row.querySelector('.rov-need-text').textContent, /^Stopped\. Finished at \d\d:\d\d\.$/);
      assert.equal(secOf(window, 'overview').querySelector('.rd-ov-chip, .rd-ov-state'), null, 'no state banner, no chip');
    } },
  ]);
});

test('a run that finished while open moves to its saved run on the same tab once History has it — not while its History row is still live', async () => {
  await checkRows([
    { name: 'a run that finishes while open moves to its saved run, on the same tab, once History has it', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      click(window, tabOf(window, 'logs'));
      await settle(window);
      assert.equal(ctx.box.rows.some((p) => p.id === P1), false, `History loaded before ${P1} was saved`);
      // The refetch after the finish brings its finished row: the page hands over.
      ctx.box.rows = [HISTORY_ROW, { ...HISTORY_ROW, id: P1, status: 'done' }];
      frame(ctx, { type: 'done', runId: R1, status: 'done' });
      await settle(window, 8);
      assert.equal(window.location.hash, `#history/${KEY}/${P1}/details/logs`, 'the same tab, on the saved run');
    } },
    { name: 'a History row that is still live is not the saved run yet', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      ctx.box.rows = [HISTORY_ROW, { ...HISTORY_ROW, id: P1, status: 'running', live: true }];
      frame(ctx, { type: 'done', runId: R1, status: 'done' });
      await settle(window, 8);
      assert.equal(window.location.hash, `#running/${R1}/details/logs`, 'its final state may not be on disk yet');
    } },
  ]);
});

test('opening a finished run goes straight to its saved run (glance or tab); with no saved row it stays on the Running page', async () => {
  await checkRows([
    { name: 'opening a finished run goes straight to its saved run (glance or tab)', run: async () => {
      const ctx = await bootRunning({ rows: [HISTORY_ROW, { ...HISTORY_ROW, id: P1, status: 'done' }] });
      await openRun(ctx);
      const { window } = ctx;
      frame(ctx, { type: 'done', runId: R1, status: 'done' });
      await settle(window, 6);
      assert.equal(window.location.hash, `#history/${KEY}/${P1}/details/logs`);
      go(window, `running/${R1}`);
      await settle(window, 6);
      assert.equal(window.location.hash, `#history/${KEY}/${P1}`, 'the glance opens the saved glance');
      go(window, `running/${R1}/details/diff`);
      await settle(window, 6);
      assert.equal(window.location.hash, `#history/${KEY}/${P1}/details/diff`, 'a tab opens the same tab');
    } },
    { name: 'a finished run with no saved row stays on the Running page', run: async () => {
      // No pipeline id, or History without its row (an older run from the same dir does not count).
      const ctx = await bootRunning({ rows: [HISTORY_ROW] });
      frame(ctx, {
        type: 'run-created', runId: R3, title: 'No id yet', projectDir: PROJECT,
        status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run',
      });
      go(ctx.window, `running/${R3}`);
      await settle(ctx.window, 6);
      // onError (app.js) routes straight to finishRun(r, 'error').
      frame(ctx, { type: 'error', runId: R3 });
      await settle(ctx.window, 6);
      assert.equal(ctx.window.location.hash, `#running/${R3}`, 'no pipelineId: nothing to hand over to');
      await openRun(ctx);
      frame(ctx, { type: 'done', runId: R1, status: 'done' });
      await settle(ctx.window, 6);
      assert.equal(ctx.window.location.hash, `#running/${R1}/details/logs`, `${P1} has no row yet`);
    } },
  ]);
});

// --- P6b Task 14: the Agents tab names v2 groups from the ledger -------------
// C3: cycleAwareLabel's 4th parameter is only reachable through rdAgentsBody's
// call site — a unit test that passes the ledger directly leaves the app arm
// dead. This drives the REAL path: WS frames -> run model -> detail -> tab.

const V2_MANIFEST = {
  version: 2,
  template: { id: 'wf', name: 'WF' },
  graph: {
    nodes: [
      { id: 'n_impl', kind: 'agent', key: 'implementer', label: 'Implementer', color: 'blue', x: 0, y: 0, model: 'claude-fable-5-1', effort: 'max', ports: { inputs: [], outputs: [], await: true } },
      { id: 'n_or', kind: 'or', key: null, label: 'OR', x: 0, y: 0, ports: { inputs: [], outputs: [], await: false } },
    ],
    wires: [],
  },
};

const V2_STEPS = () => ([
  { key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 1000, costUsd: 0.1 },
  { key: 'x:n_impl:1:p1t3', executionId: 'x:n_impl:1:p1t3', nodeId: 'n_impl', ordinal: 1, kind: 'task', title: 'Add schema', cycle: 1, status: 'done', activeMs: 2000, costUsd: 0.2 },
  { key: 'x:n_impl:2', executionId: 'x:n_impl:2', nodeId: 'n_impl', ordinal: 2, kind: 'cycle', cycle: 2, status: 'start', activeMs: 500, costUsd: 0.05 },
  { key: 'x:n_or:1', executionId: 'x:n_or:1', nodeId: 'n_or', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 1, costUsd: 0 },
]);

const V2_SUBS = () => ([
  { id: 'v1', label: 'Slice worker', nodeId: 'n_impl', cycle: 1, stepKey: 'x:n_impl:1:p1t3', status: 'finished', durationMs: 2000, costUsd: 0.2 },
]);

test('Agents: a v2 run names its groups from the ledger (rdAgentsBody passes r.steps)', async () => {
  const ctx = await bootRunning();
  await openRun(ctx, { stepper: V2_MANIFEST, steps: V2_STEPS(), subAgents: V2_SUBS() });
  const { window } = ctx;
  click(window, tabOf(window, 'agents'));
  await settle(window);
  const sec = secOf(window, 'agents');

  const heads = [...sec.querySelectorAll('.rd-ag-group .rd-ag-head b')].map((b) => b.textContent);
  // The OR node writes a ledger row too and must NOT become an Agents group
  // (agentNodeIdSet's v2 arm); every surviving group wears its ledger label.
  assert.deepEqual(heads, ['Implementer #1', 'Implementer #1 · Add schema', 'Implementer #2'],
    'the 4th argument (r.steps) reaches cycleAwareLabel — without it every head reads a bare "Implementer"');
  // The slice's sub-agent row landed in the slice group, not the cycle group.
  const groups = [...sec.querySelectorAll('.rd-ag-group')];
  assert.equal(groups[1].querySelectorAll('.rd-ag-row').length, 1);
  assert.equal(groups[1].querySelector('.rd-ag-label').textContent, 'Slice worker');
  // The manifest node's model/effort selection reaches every group head as a
  // pill. state.models is unseeded here, so the RAW id prints (the fallback arm
  // of stepModelPillHtml; the label arm is covered by ui-history-detail).
  for (const g of groups) {
    assert.equal(g.querySelector('.rd-ag-head .sub-model-pill').textContent, 'claude-fable-5-1 · max');
  }
});

// --- script nodes P1b: the live line of a running script card (S4) ----------
const SCRIPT_MANIFEST = {
  version: 2, template: { id: 'wf', name: 'WF' },
  graph: {
    nodes: [
      { id: 'n_impl', kind: 'agent', key: 'implementer', label: 'Implementer', color: 'blue', x: 0, y: 0, ports: { inputs: [], outputs: [], await: true } },
      { id: 'n_tests', kind: 'script', key: 'runTests', label: 'Run tests', color: 'violet', runtime: 'node', x: 300, y: 0, ports: { inputs: [], outputs: [], await: true } },
    ],
    wires: [],
  },
};

test('a running script card shows its last captured line; agent lines never repaint the graph', async (t) => {
  const ctx = await bootRunning();
  const { window } = ctx;
  window.document.documentElement.dataset.level = 'expert';        // footers are expert detail (docs/ui-levels.md)
  await openRun(ctx, {
    stepper: SCRIPT_MANIFEST, active: [{ nodeId: 'n_tests', executionId: 'x:n_tests:1' }],
    steps: [
      { key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 1000, costUsd: 0.1 },
      { key: 'x:n_tests:1', executionId: 'x:n_tests:1', nodeId: 'n_tests', ordinal: 1, kind: 'cycle', cycle: 1, status: 'start', activeMs: 10, costUsd: 0, nodeKey: 'runTests', runtime: 'node' },
    ],
    subAgents: [],
  });
  click(window, tabOf(window, 'workflow'));   // the graph is built when Workflow first opens
  await settle(window);
  const liveOf = () => window.document.querySelector('#run-detail .rd-graph .node[data-node-id="n_tests"] .xfoot .xlive');
  assert.equal(liveOf(), null, 'no line captured yet');
  const timers = useAppTimers(t);
  try {
    frame(ctx, { type: 'log', runId: R1, source: 'implementer', level: 'info', text: 'agent chatter', nodeId: 'n_impl' });
    frame(ctx, { type: 'log', runId: R1, source: 'runTests', level: 'info', text: '  212 passing  ', nodeId: 'n_tests', executionId: 'x:n_tests:1' });
    frame(ctx, { type: 'log', runId: R1, source: 'runTests', level: 'info', text: '3 failing', nodeId: 'n_tests', executionId: 'x:n_tests:1' });
    assert.equal(liveOf(), null, 'coalesced: nothing repaints synchronously on a log frame');
    await timers.advance(320);   // > LIVE_LINE_MS (250)
    assert.equal(liveOf().textContent, '3 failing', 'one repaint carries the newest line');
    assert.equal(window.document.querySelector('#run-detail .rd-graph .node[data-node-id="n_impl"] .xfoot .xlive'), null, 'agents have no live band');
    // A loop re-runs the card: execution 2 is active and has captured nothing yet. A line stands only for the
    // execution that wrote it, so execution 1's last line must not be shown as execution 2's.
    frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: SCRIPT_MANIFEST,
      active: [{ nodeId: 'n_tests', executionId: 'x:n_tests:2' }],
      steps: [
        { key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 1000, costUsd: 0.1 },
        { key: 'x:n_tests:1', executionId: 'x:n_tests:1', nodeId: 'n_tests', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 900, costUsd: 0, nodeKey: 'runTests', runtime: 'node', exitCode: 1 },
        { key: 'x:n_tests:2', executionId: 'x:n_tests:2', nodeId: 'n_tests', ordinal: 2, kind: 'cycle', cycle: 2, status: 'start', activeMs: 5, costUsd: 0, nodeKey: 'runTests', runtime: 'node' },
      ],
      subAgents: [] });
    await timers.settle(6);
    assert.equal(liveOf(), null, 'the previous execution\'s last line is not the new execution\'s');
    frame(ctx, { type: 'log', runId: R1, source: 'runTests', level: 'info', text: 'retrying', nodeId: 'n_tests', executionId: 'x:n_tests:2' });
    await timers.advance(320);
    assert.equal(liveOf().textContent, 'retrying');
    // One ellipsised line: the band never carries a 64 KiB log line (the runner's cap) into the DOM, and the
    // trailing-blank cut is linear (a /\s+$/ regex is quadratic on a long blank run that is not at the end).
    frame(ctx, { type: 'log', runId: R1, source: 'runTests', level: 'info', text: `x${' '.repeat(70000)}y   `, nodeId: 'n_tests', executionId: 'x:n_tests:2' });
    await timers.advance(320);
    assert.equal(liveOf().textContent.length, 240);
    assert.ok(liveOf().textContent.startsWith('x '));
  } finally {
    t.mock.timers.reset();
  }
});

// --- the glance (status line, trail, sheet) and the two modes ---------------

const GLANCE_MANIFEST = {
  version: 2, template: { id: 'wf', name: 'WF' },
  graph: {
    nodes: ['plan', 'impl', 'docs'].map((k, i) => ({
      id: `n_${k}`, kind: 'agent', key: k, label: { plan: 'Plan', impl: 'Implement', docs: 'Docs' }[k],
      color: 'blue', x: i * 300, y: 0, ports: { inputs: [], outputs: [], await: true },
    })),
    wires: [],
  },
};
const T = (m) => `2026-08-19T10:0${m}:00Z`;
const GLANCE_STEPS = () => ([
  { key: 'x:n_plan:1', executionId: 'x:n_plan:1', nodeId: 'n_plan', ordinal: 1, cycle: 1, kind: 'cycle', status: 'done', startedAt: T(0), endedAt: T(1), activeMs: 60000, costUsd: 0.2 },
  { key: 'x:n_plan:2', executionId: 'x:n_plan:2', nodeId: 'n_plan', ordinal: 2, cycle: 2, kind: 'cycle', status: 'done', startedAt: T(1), endedAt: T(2), activeMs: 60000, costUsd: 0.2 },
  { key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, cycle: 1, kind: 'cycle', status: 'start', startedAt: T(2), endedAt: null, activeMs: 1000, runningSince: T(2), costUsd: 0.1 },
  { key: 'x:n_docs:1', executionId: 'x:n_docs:1', nodeId: 'n_docs', ordinal: 1, cycle: 1, kind: 'cycle', status: 'start', startedAt: T(2), endedAt: null, activeMs: 1000, runningSince: T(2), costUsd: 0 },
]);

async function openGlance(ctx, hash = `running/${R1}`, over = {}) {
  frame(ctx, { type: 'run-created', runId: R1, title: 'Rate limit uploads', projectDir: PROJECT,
    status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: GLANCE_MANIFEST,
    active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }, { nodeId: 'n_docs', executionId: 'x:n_docs:1' }],
    steps: GLANCE_STEPS(), subAgents: [], totalCostUsd: 0.5, ...over });
  go(ctx.window, hash);
  await settle(ctx.window, 6);
  return ctx.window.document.querySelector('#run-detail .rd');
}

test('Details is a route: the run route opens Overview with the card; a Now row opens its tab; Escape steps back to the list in the slide only', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  // One level: #running/<id> is Details on its Overview tab, the run card that tab's body.
  assert.equal(window.location.hash, `#running/${R1}`);
  assert.equal(rd.dataset.mode, 'details');
  assert.equal(rd.querySelector('.rd-details').hidden, false);
  assert.ok(tabOf(window, 'overview').classList.contains('active'), 'the glance route opens Overview');
  assert.ok(secOf(window, 'overview').querySelector('.rd-glance .rd-sheet'), 'the run card is the Overview body');
  assert.equal(rd.querySelector('.rd-to-run'), null, 'no ‹ Run: there is no glance to go back to');
  assert.equal(rd.querySelector('.rd-back').hidden, false);
  assert.equal(rd.querySelector('.rd-result [data-rd-tab]'), null, 'the card lists no tab-opening rows');

  // A Now row deep-links to its tab.
  click(window, rd.querySelector('.rov-now [data-rd-tab="workflow"]'));
  window.dispatchEvent(new window.Event('hashchange'));
  await settle(window, 4);
  assert.equal(window.location.hash, `#running/${R1}/details/workflow`);
  assert.equal(rd.dataset.mode, 'details');
  assert.ok(tabOf(window, 'workflow').classList.contains('active'), 'the row\'s tab is open');
  assert.ok(secOf(window, 'workflow').querySelector('.rd-graph .run-flow'), 'the graph lives in Workflow');
  assert.equal(rd.querySelector('.rd-mini'), null, 'no bottom bar: the shared bar carries the way back');

  // Escape: side by side the list is already there, so the pane stays (D16).
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  window.dispatchEvent(new window.Event('hashchange'));
  await settle(window, 4);
  assert.equal(window.location.hash, `#running/${R1}/details/workflow`, 'side by side, Escape keeps the pane and its tab');
  // Narrow (slide) layout: Escape goes back to the list.
  window.document.getElementById('runs-shell').dataset.layout = 'slide';
  window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  window.dispatchEvent(new window.Event('hashchange'));
  await settle(window, 4);
  assert.equal(window.location.hash, '#runs');
});

test('a finished run: its headline, the facts, what to check, Create pull request', async () => {
  const results = {
    summary: { filesNew: 1, filesChanged: 1, filesDeleted: 0, linesAdded: 12, linesRemoved: 3, blockingIssues: 1, nitpicks: 0 },
    newFiles: [{ path: 'src/limiter.js', status: 'A', added: 10, removed: 0 }],
    changedFiles: [{ path: 'src/upload.js', status: 'M', added: 2, removed: 3, issues: [] }],
    keyThingsToCheck: [{ id: 'c1', severity: 'major', title: 'Unauthenticated uploads fall back to IP' }],
    nitpicks: [],
  };
  // Still `live` in History (the refetch after the finish has not landed), so the Running
  // page shows the result itself rather than handing over to the saved run.
  const row = { ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main', pr: null };
  const ctx = await boot({
    fetchHandler: (url) => {
      if (url.endsWith('/api/history/pr')) return ok({ ok: true });
      if (url.endsWith('/api/history')) return ok({ pipelines: [row], ghAvailable: true });
      if (url.endsWith('/api/budget')) return ok(okBudget());
      if (url.includes(`/api/runs/${P1}?projectDir=`)) return ok({ state: { status: 'done' }, results, clarify: { questions: [], answers: [] } });
      return null;
    },
  });
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  const { window } = ctx;
  const rd = await openGlance(ctx);
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(window, 10);
  assert.equal(rd.dataset.glance, 'done');
  // No PR yet: the one run model's state and line (runs redesign slice 4), the same words as the Runs list.
  const st = rd.querySelector('.rd-header > .run-state-line');
  assert.equal(st.dataset.state, 'ready');
  // Slice 3 (D5): the page's own detail; the Runs list keeps "Ready to ship".
  assert.equal(st.dataset.text, 'Ready to ship · not in main yet');
  assert.equal(rd.querySelector('.rd-orb'), null, 'no glance orb: the status dot says it');
  // Time · Cost · Changes, each labelled once: the Progress card's numerals (run 06).
  assert.equal(rd.querySelector('.rd-stats'), null, 'no tiles');
  const nums = [...rd.querySelectorAll('.rov-lead .rov-nums > .rov-num')];
  assert.deepEqual(nums.map((n) => n.querySelector('dt').textContent), ['Time', 'Cost', 'Changes']);
  const filesLink = rd.querySelector('.rov-lead .rov-num[data-num="changes"] > dd > a.rov-num-link');
  assert.equal(filesLink.dataset.text, '2 files');
  assert.match(filesLink.getAttribute('href'), /\/details\/diff$/, 'F-22: the Changes numeral opens the diff');
  assert.match(rd.querySelector('.rd-clock') ? rd.querySelector('.rd-clock').textContent : 'started 00:00', /^started (\d{2}:\d{2}|[A-Z][a-z]{2}(, \d{2}:\d{2}| \d+, \d{2}:\d{2}))/, 'F-9: the Runs list time style');
  const result = rd.querySelector('.rd-result');
  assert.equal(result.hidden, false);
  assert.equal(result.querySelector('.issues'), null, 'the things to check live in Overview only');
  assert.equal(result.querySelector('[data-rd-tab]'), null, 'one level: no tab rows on the card (the files tile and the Diff tab have the files)');
  const pr = rd.querySelector('.rd-bar-result .rd-pr-slot .rd-create-pr');
  assert.ok(pr, 'an eligible run offers Create pull request');
  assert.equal(pr.textContent, 'Create PR');
  // Run page restyle 10 (C6): the header's group is Try it, then the pull request as the one primary, between Stop and ⋯;
  // following up is the bar's Run after.
  const group = rd.querySelector('.rd-header .rd-row1 > .rd-bar-end > .rd-bar-result');
  assert.equal(group.hidden, false);
  assert.equal(pr.closest('.rd-bar-result'), group, 'the control is in the header');
  assert.deepEqual([...group.children].map((b) => b.dataset.head || b.className), ['try', 'rd-pr-slot']);
  assert.equal(group.querySelectorAll('.btn-primary').length, 1);
  assert.deepEqual([...rd.querySelectorAll('.rd-pr-slot > *')].map((b) => b.querySelector(':scope > .ic svg').innerHTML),
    [ICONS['pr-create']]);
  // PR controls (design system): a 32px primary at its natural width, 16px glyph.
  assert.deepEqual([...pr.classList], ['btn', 'btn-primary', 'rd-create-pr']);
  assert.equal(pr.querySelector('.ic').style.width, '16px');
  const route = rd.querySelector('.rd-route');
  const acts = rd.querySelector('.rd-head-acts');
  assert.equal(acts.hidden, true, 'the branch has no button of its own');
  assert.equal(acts.parentElement, rd.querySelector('.rd-sheet-head'), 'so its group stays home');
  assert.equal(route.querySelector('.rd-route-row[aria-current="step"]').className, 'rd-route-row is-done', 'the branch row: the last place the work reached, no button on it');
  assert.equal(rd.querySelector('.rd-sheet-head').classList.contains('is-bare'), true, 'the card keeps no head row');
  assert.deepEqual([...route.querySelectorAll('.rd-route-row .rd-route-dot')].map((d) => d.getAttribute('aria-label')), ['Done', 'Not yet', 'Not yet']);
  assert.equal(route.querySelectorAll('.rd-route-row')[1].querySelector('.rd-route-second').textContent, 'Not opened yet');
  assert.equal(rd.querySelector('.rd-actions [data-model-action="ship"]'), null, 'no second Create PR in the bar');
  assert.equal(result.querySelector('.rd-follow-up'), null, 'no follow-up CTA on the card');
  const after = rd.querySelector('.rd-header .rd-row1 > .rd-bar-end .rd-after');
  assert.equal(after.hidden, false, 'a finished run keeps Run after in the bar\'s controls (the header\'s title row)');
  assert.equal(after.title, 'Start a follow-up run');
  assert.equal(after.getAttribute('aria-label'), 'Start a follow-up run');
  click(window, pr);
  assert.equal(window.location.hash, `#history/${KEY}/${P1}`, 'it hands over to the ship-it flow');
});

test('a finished run whose branch has only a closed pull request: Create pull request opens Ship it', async () => {
  // The history-pr rows carry a CLOSED PR (the Runs list draws its glyph). It must not
  // block the hand-over: only an open or merged PR does, as on the saved run's header.
  const row = { ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main',
    pr: { state: 'CLOSED', url: 'https://github.com/o/r/pull/7', number: 7 } };
  const ctx = await boot({
    fetchHandler: (url) => {
      if (url.endsWith('/api/history/pr')) return ok({ ok: true });
      if (url.endsWith('/api/history')) return ok({ pipelines: [row], ghAvailable: true });
      if (url.endsWith('/api/budget')) return ok(okBudget());
      if (url.includes(`/api/history/${KEY}/${P1}`)) return ok({ state: { status: 'done', steps: [] }, results: null });
      if (url.includes(`/api/runs/${P1}?projectDir=`)) return ok({ state: { status: 'done' }, results: null, clarify: { questions: [], answers: [] } });
      return null;
    },
  });
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  const { window } = ctx;
  const rd = await openGlance(ctx);
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(window, 10);
  const pr = rd.querySelector('.rd-bar-result .rd-pr-slot .rd-create-pr');
  assert.ok(pr, 'a closed PR still offers Create pull request');
  assert.equal(rd.querySelector('.rd-header > .run-state-line').dataset.text, 'Ready to ship · the PR was closed');
  // Run page restyle run 08 (C8): the run pages never fold; the closed pull request is its stop, the current one. Run 10
  // (C6): Try it and Create PR are the header's, so nothing ends that row.
  assert.equal(rd.querySelector('.rd-route .rd-route-fold'), null, 'never folded');
  const closed = rd.querySelector('.rd-route .rd-route-row.is-closed');
  assert.equal(closed.querySelector('.rd-route-second').textContent, 'Closed without merging');
  assert.equal(closed.getAttribute('aria-current'), 'step');
  assert.equal(pr.closest('.rd-bar-result').parentElement, rd.querySelector('.rd-header .rd-row1 > .rd-bar-end'), 'the control is in the header');
  assert.equal(closed.classList.contains('has-acts'), false, 'no button ends the current row');
  click(window, pr);
  assert.equal(window.location.hash, `#history/${KEY}/${P1}`);
  window.dispatchEvent(new window.Event('hashchange'));
  await settle(window, 10);
  assert.equal(window.document.getElementById('shipit-modal').classList.contains('hidden'), false,
    'the Ship it dialog opens on arrival');
});

// Slice 3: the run's own PR is View PR │ ▾ (its ▾ holds Watch, Copy PR link and Fix conflicts; the header group's since run
// page restyle 10) and the tracker's PR step; no PR bar, no View PR in the bar's state buttons.
const PR_URL = 'https://github.com/o/r/pull/781';
const prRow = (state, extra = {}) => ({ ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main',
  pr: { state, url: PR_URL, number: 781, ...extra } });
// The server's own shape (git-info.mjs rollupChecks / prMergeStatus): failing checks ARE the verdict, so no detail.
const CHECKS = { checks: { state: 'failing', failed: 1, pending: 0, total: 15 }, mergeable: 'MERGEABLE',
  status: { tone: 'bad', label: '1 of 15 checks failed', detail: '' }, watch: { watching: false, status: 'idle' } };
async function prGlance({ row = prRow('OPEN'), level = 'advanced', checks = () => ok(CHECKS), watch = () => ok({ watching: true, status: 'idle' }),
  more = () => null } = {}) {
  const calls = { checks: [], watch: [] };
  const ctx = await boot({
    fetchHandler: (u, opts) => {
      if (u.includes('/api/pr/checks')) { calls.checks.push(u); return checks(u); }
      if (u.endsWith('/api/pr/watch')) { calls.watch.push(JSON.parse(opts.body)); return watch(); }
      if (u.endsWith('/api/history/pr')) return ok({ ok: true });
      if (u.endsWith('/api/history')) return ok({ pipelines: [row], ghAvailable: true });
      if (u.endsWith('/api/budget')) return ok(okBudget());
      if (u.includes(`/api/runs/${P1}?projectDir=`)) return ok({ state: { status: 'done' }, results: null, clarify: { questions: [], answers: [] } });
      return more(u, opts);
    },
  });
  ctx.window.document.documentElement.dataset.level = level;
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  await openGlance(ctx);
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(ctx.window, 10);
  const scr = ctx.window.document.querySelector('#run-detail');
  const caret = () => scr.querySelector('.rd-bar-result .rd-pr-split .rd-pr-more');
  const menu = () => scr.querySelector('.rd-pr-menu');
  const openMenu = async () => { click(ctx.window, caret()); await settle(ctx.window, 6); return menu(); };
  return { ctx, calls, scr, doc: ctx.window.document, caret, menu, openMenu };
}
const fail500 = () => Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
const itemsOf = (menu) => [...menu.querySelectorAll('[role^="menuitem"]')];
const labelOf = (b) => (b.querySelector('b') || b.querySelector('.wfv-menu-l') || b).textContent;

test('slice 3: an open PR is View PR │ ▾ in the header group and the route\'s pull request row; no PR bar, no View PR in the bar', async () => {
  const { scr, calls } = await prGlance();
  assert.equal(scr.querySelector('.rd-pr-box'), null, 'no PR bar');
  const main = scr.querySelector('.rd-bar-result .rd-pr-slot .btn-split.mini.rd-pr-split > a[data-rd-cta]');
  assert.ok(main, 'the split button');
  assert.equal(main.getAttribute('href'), PR_URL);
  assert.equal(main.textContent, 'View PR');
  // PR controls: View PR is navigation, a secondary .btn led by the 16px pull-request glyph.
  assert.equal(main.classList.contains('btn-primary'), false);
  assert.equal(main.querySelector(':scope > .ic svg').innerHTML, ICONS['pull-request']);
  assert.equal(main.querySelector('.ic').style.width, '16px');
  const caret = scr.querySelector('.rd-pr-split > button.rd-pr-more');
  assert.equal(caret.getAttribute('aria-haspopup'), 'menu');
  assert.equal(caret.getAttribute('aria-expanded'), 'false');
  assert.equal(scr.querySelector('.rd-bar-end .rd-actions [data-model-action="open-pr"]'), null, 'the bar has no View PR');
  const rows = [...scr.querySelectorAll('.rd-route .rd-route-row')];
  assert.deepEqual(rows.map((x) => x.className.replace('rd-route-row ', '').replace(' is-linked', '')), ['is-done', 'is-review', 'is-future']);
  assert.equal(rows[1].getAttribute('aria-current'), 'step');
  const link = rows[1].querySelector('.rd-route-place a.rd-fact-link');
  assert.match(link.textContent, /#\d+$/);
  assert.equal(link.target, '_blank');
  assert.match(rows[1].querySelector('.rd-route-second').textContent, /1 of 15 checks failed/);
  assert.ok(calls.checks.length >= 1, 'the feed read the PR status');
  assert.equal(scr.querySelector('.rd-result [data-rd-cta]'), null, 'nothing PR-shaped under Results');
});

test('a live run\'s route ends at its base branch, where the work lands once the pull request is merged; no fold', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx, `running/${R1}`, { branch: { source: 'main', feature: 'worca-cc/rate-p1', worktreeDir: '/tmp/wt' } });
  const R = rd.querySelector('.rd-route');
  const rows = R.querySelectorAll('.rd-route-row');
  assert.equal(rows.length, 3, 'a live git run paints the route');
  assert.equal(rows[2].querySelector('.rd-route-place').textContent, 'main');
  assert.equal(rows[2].querySelector('.rd-route-second').textContent, 'Lands here when a pull request is merged', 'no pull request yet (C8)');
  assert.equal(R.querySelector('.rd-route-fold'), null);
});

test('needle (c): at Advanced and Expert the ▾ lists one Watch switch, whose click POSTs /api/pr/watch', async () => {
  await checkRows(['advanced', 'expert'].map((level) => ({ name: level, run: async () => {
    const { ctx, calls, menu, openMenu } = await prGlance({ level });
    const m = await openMenu();
    assert.ok(m && m.matches('.menu.btn-split-menu.rd-pr-menu'), 'the menu opens inside the split');
    assert.equal(m.querySelector('.menu-h').textContent, 'Pull request #781');
    const sw = m.querySelectorAll('[role="menuitemcheckbox"]');
    assert.equal(sw.length, 1);
    assert.deepEqual(itemsOf(m).map(labelOf), ['Watch', 'Copy PR link']);
    click(ctx.window, sw[0]);
    await settle(ctx.window, 6);
    assert.deepEqual(calls.watch, [{ id: P1, projectKey: KEY, watch: true }]);
    assert.equal(sw[0].getAttribute('aria-checked'), 'true');
    assert.ok(menu() && menu().isConnected, 'a toggle keeps the menu open');
  } })));
});

test('slice 3: at Simple an in-review run still shows View PR, the ▾ has no Watch, and the route has 3 rows', async () => {
  // Passing checks, waiting for a review: the run is In review (failing checks would make it Needs you).
  const review = { checks: { state: 'success', failed: 0, total: 15 }, mergeable: 'MERGEABLE',
    status: { tone: 'wait', label: 'Review required' }, watch: { watching: false, status: 'idle' } };
  const { scr, openMenu } = await prGlance({ level: 'simple', row: prRow('OPEN'), checks: () => ok(review) });
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.state, 'in-review');
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'In review · waiting for a review');
  assert.ok(scr.querySelector('.rd-bar-result .rd-pr-split a[data-rd-cta]'), 'View PR at Simple');
  assert.equal(scr.querySelectorAll('.rd-route .rd-route-row').length, 3);
  assert.equal(scr.querySelector('.rd-route').hidden, false);
  assert.equal(scr.querySelector('.rd-actions [data-model-action="open-pr"]'), null);
  const m = await openMenu();
  assert.equal(m.querySelectorAll('[role="menuitemcheckbox"]').length, 0);
  assert.equal([...m.querySelectorAll('button')].some((b) => /Watch/.test(b.textContent)), false);
});

test('slice 3: a failed checks read: the ▾ still opens with Copy PR link, and Watch unavailable at Advanced', async () => {
  const { openMenu } = await prGlance({ checks: fail500 });
  const m = await openMenu();
  assert.ok(m, 'it opens at once');
  assert.equal(m.querySelectorAll('[role="menuitemcheckbox"]').length, 0);
  assert.ok(itemsOf(m).some((b) => labelOf(b) === 'Copy PR link'));
  const na = itemsOf(m).find((b) => labelOf(b) === 'Watch unavailable');
  assert.ok(na && na.disabled, 'a disabled Watch unavailable');
  assert.equal(na.title, "Could not read this pull request's status");
});

test('slice 3: a read that lands while the ▾ is open adds Watch and keeps the focused item', async () => {
  const held = [];
  let hold = true;
  const { ctx, doc, menu, openMenu } = await prGlance({ checks: () => (hold ? new Promise((r) => held.push(() => r(ok(CHECKS)))) : ok(CHECKS)) });
  const m = await openMenu();
  assert.equal(m.querySelectorAll('[role="menuitemcheckbox"]').length, 0, 'no answer yet: no Watch');
  const copy = itemsOf(m).find((b) => labelOf(b) === 'Copy PR link');
  m.dispatchEvent(new ctx.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(doc.activeElement, copy);
  hold = false;
  while (held.length) held.shift()();
  await settle(ctx.window, 10);
  assert.equal(menu().querySelectorAll('[role="menuitemcheckbox"]').length, 1, 'rebuilt with Watch');
  assert.equal(doc.activeElement.textContent, 'Copy PR link', 'the keyboard user stays on their item');
});

// Run page restyle run 07 (S16): Fix conflicts is the row that needs you's (case 11); the ▾ menu keeps its own.
const ROW_FIX = '.rov-lead > .rov-need[data-need="conflicts"] [data-act="fix-conflicts"]';
test('slice 3: turning Watch on from the open ▾ drops Fix conflicts from the row and the menu, and the switch keeps focus', async () => {
  const conflicts = { ...CHECKS, mergeable: 'CONFLICTING', status: { tone: 'bad', label: 'Merge conflicts' } };
  const { ctx, doc, scr, menu, openMenu } = await prGlance({ row: prRow('OPEN', { mergeable: 'CONFLICTING' }), checks: () => ok(conflicts) });
  assert.ok(scr.querySelector(ROW_FIX), 'Watch off: the row offers Fix conflicts');
  assert.equal(scr.querySelector('.rd-head-acts [data-head="fix-conflicts"]'), null, 'never the head');
  const m = await openMenu();
  assert.ok(itemsOf(m).some((b) => labelOf(b) === 'Fix conflicts'));
  const sw = m.querySelector('[role="menuitemcheckbox"]');
  sw.focus();
  click(ctx.window, sw);
  await settle(ctx.window, 6);
  assert.equal(scr.querySelector(ROW_FIX), null, 'a watch now fixes it: no Fix conflicts in the row');
  assert.ok(menu() && menu().isConnected, 'the menu stays open');
  assert.equal(itemsOf(menu()).some((b) => labelOf(b) === 'Fix conflicts'), false, 'the menu follows the row');
  assert.equal(doc.activeElement.getAttribute('role'), 'menuitemcheckbox', 'the Watch switch keeps the focus');
  assert.equal(doc.activeElement.getAttribute('aria-checked'), 'true');
});

test('slice 3: a second ▾ click closes the menu; Escape closes it and focuses ▾', async () => {
  const { ctx, doc, caret, menu, openMenu } = await prGlance();
  await openMenu();
  assert.equal(caret().getAttribute('aria-expanded'), 'true');
  click(ctx.window, caret());
  await settle(ctx.window, 2);
  assert.equal(doc.querySelectorAll('#run-detail .rd-pr-menu').length, 0);
  assert.equal(caret().getAttribute('aria-expanded'), 'false');
  const m = await openMenu();
  m.dispatchEvent(new ctx.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle(ctx.window, 2);
  assert.equal(menu(), null);
  assert.equal(doc.activeElement, caret());
});

test('slice 3: a failed Watch POST keeps the menu open and says why on the item', async () => {
  const { ctx, menu, openMenu } = await prGlance({ watch: () => Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'disk full' }) }) });
  const m = await openMenu();
  const sw = m.querySelector('[role="menuitemcheckbox"]');
  click(ctx.window, sw);
  await settle(ctx.window, 6);
  assert.equal(sw.title, 'Could not change Watch: disk full');
  assert.equal(sw.querySelector('small').textContent, 'Could not change Watch: disk full');
  assert.equal(sw.getAttribute('aria-checked'), 'false');
  assert.ok(menu() && menu().isConnected);
});

test('slice 3: conflicts offer Fix conflicts in the row and the ▾; Watch stopped offers Ask for changes in the row and no Fix conflicts', async () => {
  const conflicts = { ...CHECKS, mergeable: 'CONFLICTING', status: { tone: 'bad', label: 'Merge conflicts' } };
  await checkRows([
    { name: 'conflicts, Watch off', run: async () => {
      const { scr, openMenu } = await prGlance({ row: prRow('OPEN', { mergeable: 'CONFLICTING' }), checks: () => ok(conflicts) });
      assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you · conflicts with main');
      const fix = scr.querySelector(ROW_FIX);
      assert.ok(fix && fix.classList.contains('btn-primary'));
      assert.equal(scr.querySelector('.rd-head-acts [data-head="fix-conflicts"]'), null);
      assert.ok(scr.querySelectorAll('.rd-route .rd-route-row')[1].classList.contains('is-problem'));
      const m = await openMenu();
      assert.ok(itemsOf(m).some((b) => labelOf(b) === 'Fix conflicts'));
    } },
    { name: 'Watch stopped with conflicts', run: async () => {
      const stopped = { watching: true, status: 'needs-person', fixRuns: 3, reason: 'cap' };
      const row = { ...prRow('OPEN', { mergeable: 'CONFLICTING' }), watch: stopped };
      const { ctx, scr, openMenu } = await prGlance({ row, checks: () => ok({ ...conflicts, watch: stopped }) });
      await settle(ctx.window, 6);
      assert.equal(scr.querySelector('.rd-head-acts [data-head="ask-changes"]'), null, 'not in the head');
      const ask = scr.querySelector('.rov-lead > .rov-need[data-need="watch-stopped"] [data-act="ask-changes"]');
      assert.ok(ask && ask.disabled, 'no chat follows this run: the row\'s Ask for changes is disabled');
      assert.equal(ask.title, 'No chat follows this run');
      assert.equal(scr.querySelector('[data-act="fix-conflicts"], [data-head="fix-conflicts"]'), null);
      assert.equal(scr.querySelector('.rd-route .rd-route-second .is-line'), null, 'no "Ask for changes from the run\'s chat" line');
      const m = await openMenu();
      assert.equal(itemsOf(m).some((b) => labelOf(b) === 'Fix conflicts'), false);
    } },
  ]);
});

test('run 07: Escape in the row\'s Ask for changes field is the field\'s, in the slide layout too', async () => {
  const stopped = { watching: true, status: 'needs-person', fixRuns: 1, reason: 'cap' };
  // The History row carries no watch (C13): the page reads the stopped watch from the PR status.
  const { ctx, scr } = await prGlance({ row: prRow('OPEN'), checks: () => ok({ ...CHECKS, watch: stopped }),
    // The chat that follows the run, as findFollowingThread reads it: the chat list, then that chat's run links.
    more: (u) => (u === '/api/ask/threads?limit=50' ? ok({ threads: [{ id: 'ask_0000abcf', runLinks: 1 }] })
      : u === '/api/ask/threads/ask_0000abcf' ? ok({ runLinks: [{ pipelineId: P1 }] }) : null) });
  await settle(ctx.window, 6);
  const ask = scr.querySelector('.rov-lead > .rov-need[data-need="watch-stopped"] [data-act="ask-changes"]');
  assert.equal(ask.disabled, false, 'a chat follows the run');
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you', 'the live page model reads the watch (C13)');
  frame(ctx, { type: 'pipelines-changed' });                 // a later repaint of the whole page (paintRdStatus's model)
  await settle(ctx.window, 8);
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you', 'and keeps reading it');
  click(ctx.window, ask);
  const input = scr.querySelector('.rov-lead > .rov-need .ask-changes input');
  input.value = 'Rename it';
  const shell = ctx.window.document.getElementById('runs-shell');
  const layout = shell.dataset.layout;
  shell.dataset.layout = 'slide';
  const hash = ctx.window.location.hash;
  try {
    input.dispatchEvent(new ctx.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle(ctx.window, 2);
  } finally { if (layout === undefined) delete shell.dataset.layout; else shell.dataset.layout = layout; }
  assert.equal(ctx.window.location.hash, hash, 'the page stays');
  assert.equal(input.value, 'Rename it');
});

test('slice 3: a merged PR is View PR │ ▾ with the merge glyph, no checks fetch and no Watch', async () => {
  const { ctx, scr, calls, openMenu } = await prGlance({ row: prRow('MERGED') });
  const main = scr.querySelector('.rd-bar-result .rd-pr-split > a[data-rd-cta]');
  assert.equal(main.textContent, 'View PR');
  assert.equal(main.querySelector(':scope > .ic svg').innerHTML, ICONS.merge);
  assert.deepEqual(calls.checks, [], 'no checks fetch');
  // Run page restyle run 08 (C8): never folded, whatever the remembered choice; the merged PR's stop is violet's state.
  ctx.window.localStorage.removeItem('worca-cc.run.showRoute');
  assert.equal(scr.querySelector('.rd-route .rd-route-fold'), null, 'never folded');
  const stops = scr.querySelectorAll('.rd-route .rd-route-row');
  assert.ok(stops[1].classList.contains('is-merged'), 'the merged pull request');
  assert.equal(stops[1].querySelector('.rd-route-second').textContent, 'Merged');
  assert.ok(stops[2].classList.contains('is-merged'));
  assert.equal(stops[2].querySelector('.rd-route-second').textContent, 'Merged here');
  const m = await openMenu();
  assert.equal(m.querySelectorAll('[role="menuitemcheckbox"]').length, 0, 'no Watch on a merged PR');
  assert.equal(itemsOf(m).some((b) => /Watch/.test(b.textContent)), false);
});

test('slice 3: a PR that merges while its page is open never gets its checks words or Watch back', async () => {
  const url = 'https://github.com/o/r/pull/790';
  const row = { ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main',
    pr: { state: 'OPEN', url, number: 790, checks: { state: 'pending', total: 15, failed: 0, pending: 3 } } };
  const ANSWER = { checks: { state: 'pending', total: 15, failed: 0, pending: 3 }, mergeable: 'MERGEABLE',
    status: { tone: 'run', label: 'Checks running', detail: '3 of 15 checks running' }, watch: { watching: true, status: 'idle' } };
  const held = [];
  let hold = false;
  let reads = 0;
  const ctx = await boot({
    fetchHandler: (u) => {
      if (u.includes('/api/pr/checks')) {
        reads += 1;
        if (!hold) return ok(ANSWER);
        return new Promise((resolve) => held.push(() => resolve(ok(ANSWER))));
      }
      if (u.endsWith('/api/history/pr')) return ok({ ok: true });
      if (u.endsWith('/api/history')) return ok({ pipelines: [structuredClone(row)], ghAvailable: true });
      if (u.endsWith('/api/budget')) return ok(okBudget());
      if (u.includes(`/api/runs/${P1}?projectDir=`)) return ok({ state: { status: 'done' }, results: null, clarify: { questions: [], answers: [] } });
      return null;
    },
  });
  ctx.window.document.documentElement.dataset.level = 'advanced';
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  const rd = await openGlance(ctx);
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(ctx.window, 10);
  const R = rd.querySelector('.rd-route');
  const rows = () => R.querySelectorAll('.rd-route-row');
  assert.ok(rows()[1].querySelector('button.rd-fact-watch'), 'the open PR reads Watching');
  assert.match(rows()[1].querySelector('.rd-route-second').textContent, /3 of 15 checks running/);
  hold = true;
  frame(ctx, { type: 'pr-watch-changed', projectKey: row.projectKey, pipelineId: P1 });
  await settle(ctx.window, 4);
  assert.equal(held.length, 1, 'the refresh read is in flight');
  row.pr = { state: 'MERGED', url, number: 790 };
  frame(ctx, { type: 'pipelines-changed' });
  await settle(ctx.window, 10);
  assert.equal(R.querySelector('.rd-route-fold'), null, 'merged: never folded (C8)');
  assert.deepEqual([...rows()].slice(1).map((r) => [r.querySelector('.rd-route-place').textContent, r.querySelector('.rd-route-second').textContent]),
    [['o/r#790', 'Merged'], ['main', 'Merged here']], 'merged: the stops name the base');
  assert.equal(R.querySelector('button.rd-fact-watch'), null, 'merged: no Watch');
  assert.doesNotMatch(R.textContent, /checks running/, 'merged: no checks words');
  held.shift()();
  await settle(ctx.window, 10);
  assert.equal(R.querySelector('button.rd-fact-watch'), null, 'the late answer paints no Watch');
  assert.doesNotMatch(R.textContent, /checks running/, 'the late answer paints no checks words');
  hold = false;
  const before = reads;
  frame(ctx, { type: 'pr-watch-changed', projectKey: row.projectKey, pipelineId: P1 });
  await settle(ctx.window, 10);
  assert.equal(reads, before, 'a refresh reads no checks for a merged PR');
});

test('slice 3: a pr-watch-changed frame re-reads the PR and the route\'s pull request row shows it fixing', async () => {
  let answer = { ...CHECKS, watch: { watching: true, status: 'idle' } };
  const { ctx, scr } = await prGlance({ checks: () => ok(answer) });
  const watch = () => scr.querySelectorAll('.rd-route .rd-route-row')[1].querySelector('.rd-route-second');
  assert.equal(watch().querySelector('button.rd-fact-watch').textContent, 'Watching');
  answer = { ...CHECKS, watch: { watching: true, status: 'fixing', activePipelineId: 'fx1' } };
  frame(ctx, { type: 'pr-watch-changed', projectKey: KEY, pipelineId: P1 });
  await settle(ctx.window, 10);
  assert.equal(watch().querySelector('.rd-fact-watch.is-run').textContent, 'Fixing');
  const fix = [...watch().querySelectorAll('a.rd-fact-link')].find((a) => a.textContent === 'View fix run');
  assert.equal(fix.getAttribute('href'), `#history/${KEY}/fx1`);
});

test('slice 3 (D12): How to merge on the live page opens the merge commands in the viewer', async () => {
  const row = { ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/feat-ps', sourceBranch: 'main', pr: null, sameAsSource: true,
    mergeBack: { merged: false, members: [{ projectKey: KEY, source: 'main', branch: 'worca-cc/feat-ps', merged: false, kind: 'dirty',
      reason: 'main is checked out with 2 uncommitted change(s)' }] } };
  const { ctx, scr, doc } = await prGlance({ row });
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you · not merged back into main');
  assert.doesNotMatch(scr.querySelector('.rd-sheet').textContent, /worktree/i);
  click(ctx.window, scr.querySelector('.rd-head-acts [data-head="how-to-merge"]'));
  assert.equal(doc.getElementById('viewer-card').classList.contains('hidden'), false);
  assert.equal(doc.getElementById('viewer-title').textContent, 'How to merge');
  assert.match(doc.getElementById('viewer').textContent, /git merge --ff-only --no-overwrite-ignore/);
});

// Run page restyle 10 (C6): the finished run's buttons are the header's (.rd-bar-result, between Stop and ⋯); the branch's
// own buttons (.rd-head-acts) end the route's current row. A head with both splits them.
// A function: P1 is minted per test.
const notMergedBack = () => ({ ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/feat-ps', sourceBranch: 'main', pr: null, sameAsSource: true,
  mergeBack: { merged: false, members: [{ projectKey: KEY, source: 'main', branch: 'worca-cc/feat-ps', merged: false, kind: 'dirty',
    reason: 'main is checked out with 2 uncommitted change(s)' }] } });
test('run page restyle 10, C6: a not-merged-back run: Create PR in the header group, How to merge ends the route\'s current row', async () => {
  const { scr } = await prGlance({ row: notMergedBack() });
  assert.equal(scr.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you · not merged back into main');
  const group = scr.querySelector('.rd-header .rd-row1 > .rd-bar-end > .rd-bar-result');
  assert.equal(group.hidden, false);
  assert.deepEqual([...group.children].map((b) => b.dataset.head || b.className), ['rd-pr-slot']);
  assert.equal(group.querySelector('.rd-pr-slot .rd-create-pr')?.textContent, 'Create PR');
  const acts = scr.querySelector('.rd-head-acts');
  assert.equal(acts.hidden, false);
  assert.deepEqual([...acts.children].map((b) => b.dataset.head), ['how-to-merge'], 'only the branch\'s button; never the control');
  const current = scr.querySelector('.rd-route .rd-route-row[aria-current="step"]');
  assert.equal(acts.parentElement, current, 'How to merge ends the route\'s current row');
  assert.ok(current.classList.contains('has-acts'));
  assert.equal(scr.querySelector('.rd-sheet-head').classList.contains('is-bare'), true, 'the card keeps no head row');
  assert.equal(group.querySelector('[data-head="how-to-merge"]'), null);
});

test('run page restyle 10, C6: an in-review run that can be checked out: Try it, then View PR │ ▾, in the header group', async () => {
  const { scr } = await prGlance();
  const group = scr.querySelector('.rd-header .rd-row1 > .rd-bar-end > .rd-bar-result');
  assert.deepEqual([...group.children].map((b) => b.dataset.head || b.className), ['try', 'rd-pr-slot']);
  assert.equal(group.querySelector('[data-head="try"]').title, 'Check out the branch on this machine');
  assert.equal(group.querySelector('.btn-primary'), null, 'View PR is a plain .btn: no primary');
  assert.equal(scr.querySelector('.rd-head-acts').hidden, true, 'the branch has no button of its own');
});

test('run page restyle 10, C6: the route\'s Watching opens the View PR ▾ menu inside the header\'s split', async () => {
  const { ctx, scr, menu } = await prGlance({ checks: () => ok({ ...CHECKS, watch: { watching: true, status: 'idle' } }) });
  const watching = scr.querySelector('.rd-route .rd-route-row.is-review button.rd-fact-watch');
  assert.equal(watching.textContent, 'Watching');
  click(ctx.window, watching);
  await settle(ctx.window, 6);
  assert.ok(menu(), 'the menu opens');
  assert.ok(menu().closest('.rd-bar-result .rd-pr-split'), 'in the header group\'s split');
  assert.equal(scr.querySelector('.rd-bar-result .rd-pr-more').getAttribute('aria-expanded'), 'true');
});

test('run page restyle 10, C6: a busy Try it (Checking out…) sits in the header group, aria-disabled', async () => {
  let release = null;
  const { ctx, scr } = await prGlance({ row: { ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main', pr: null },
    more: (u, o) => (u.includes(`/api/runs/${P1}/checkout`) && o && o.method === 'POST' ? new Promise((r) => { release = r; }) : null) });
  click(ctx.window, scr.querySelector('.rd-bar-result [data-head="try"]'));
  await settle(ctx.window, 2);
  const wait = scr.querySelector('.rd-bar-result [data-head="try-wait"]');
  assert.equal(wait && wait.textContent, 'Checking out…');
  assert.equal(wait.getAttribute('aria-disabled'), 'true');
  assert.equal(wait.nextElementSibling, scr.querySelector('.rd-bar-result > .rd-pr-slot'), 'left of the control');
  assert.equal(scr.querySelector('.rd-head-acts [data-head^="try"]'), null, 'never on the route');
  release(ok({ members: [], warnings: [] }));
  await settle(ctx.window, 4);
});

test('Details › Diff reads the live worktree while the run goes', async () => {
  const patch = 'diff --git a/src/limiter.js b/src/limiter.js\nnew file mode 100644\n--- /dev/null\n+++ b/src/limiter.js\n@@ -0,0 +1,2 @@\n+export const a = 1;\n+export const b = 2;\n';
  const ctx = await boot({
    fetchHandler: (url) => {
      if (url.endsWith(`/api/runs/${R1}/live-diff`)) {
        return ok({ results: { summary: { filesNew: 1, filesChanged: 0, linesAdded: 2, linesRemoved: 0 },
          newFiles: [{ path: 'src/limiter.js', status: 'A', added: 2, removed: 0 }], changedFiles: [] }, patch, untrackedCapped: false });
      }
      if (url.endsWith('/api/history')) return ok({ pipelines: [], ghAvailable: false });
      if (url.endsWith('/api/budget')) return ok(okBudget());
      return null;
    },
  });
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  const { window } = ctx;
  await openGlance(ctx, `running/${R1}/details/diff`);
  await settle(window, 8);
  const sec = secOf(window, 'diff');
  assert.equal(sec.hidden, false);
  assert.match(sec.querySelector('.rd-diff-note').textContent, /^Live:/);
  assert.equal(sec.querySelector('.rd-diff-refresh').hidden, false, 'a live diff refreshes on demand');
  assert.deepEqual([...sec.querySelectorAll('.rd-diff-row-path')].map((n) => n.textContent), ['src/limiter.js']);
  assert.equal(sec.querySelectorAll('.hd-dl-row.hd-dl-add').length, 2, 'the patch lines render');
  assert.equal(tabOf(window, 'diff').querySelector('.rd-tab-badge').textContent, '1');
  assert.equal(ctx.calls.filter((c) => c.url.endsWith('/live-diff')).length, 1, 'fetched once, not per frame');
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: GLANCE_MANIFEST, steps: GLANCE_STEPS() });
  await settle(window, 4);
  assert.equal(ctx.calls.filter((c) => c.url.endsWith('/live-diff')).length, 1);
});

// --- Diff: open the run's changes in the editor (diff-open-editor.mjs) ------------
const OPEN_PATCH = 'diff --git a/src/limiter.js b/src/limiter.js\n--- a/src/limiter.js\n+++ b/src/limiter.js\n@@ -3,2 +5,2 @@\n-a\n+b\n'
  + 'diff --git a/.env b/.env\nnew file mode 100644\n--- /dev/null\n+++ b/.env\n@@ -0,0 +1 @@\n+K=v\n';
const liveModel = (builtins = [{ key: 'editor', label: 'Cursor' }], over = {}) => ({ enabled: true, finished: false, workspace: false,
  checkoutBlocked: 'Check out is available once the run has finished',
  members: [{ projectKey: KEY, state: 'not-checked-out', builtins }], ...over });
async function openLiveDiff({ model }) {
  const posts = [];
  const box = { model };
  const ctx = await boot({ fetchHandler: (url, opts) => {
    if (url.endsWith(`/api/runs/${R1}/live-diff`)) {
      return ok({ results: { summary: { filesNew: 1, filesChanged: 1, linesAdded: 2, linesRemoved: 1 },
        newFiles: [{ path: '.env', status: 'A', added: 1, removed: 0 }],
        changedFiles: [{ path: 'src/limiter.js', status: 'M', added: 1, removed: 1 }] },
        patch: OPEN_PATCH, untrackedCapped: false, protectedPaths: ['.env'] });
    }
    if (url.startsWith(`/api/runs/${P1}/actions?`)) return ok(typeof box.model === 'function' ? box.model() : box.model);
    if (url.startsWith(`/api/runs/${P1}/open-in-editor?`)) { posts.push({ url, body: JSON.parse(opts.body) }); return ok({ ok: true }); }
    if (url.endsWith('/api/history')) return ok({ pipelines: [], ghAvailable: false });
    if (url.endsWith('/api/budget')) return ok(okBudget());
    return null;
  } });
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  await openGlance(ctx, `running/${R1}/details/diff`);
  await settle(ctx.window, 8);
  return { ctx, window: ctx.window, sec: secOf(ctx.window, 'diff'), posts, box };
}
const rowOf = (sec, path) => [...sec.querySelectorAll('.rd-diff-row')].find((b) => b.dataset.path === path);

test('Diff: a live run offers Open in Cursor and opens its worktree', async () => {
  const { window, sec, posts } = await openLiveDiff({ model: liveModel() });
  const note = sec.querySelector('.rd-diff-note');
  assert.equal(note.firstElementChild.textContent, 'Live: edits you make there go into the run.');
  const end = note.querySelector('.rd-diff-note-end');
  assert.deepEqual([...end.children].map((b) => b.className), ['btn btn-sm rd-diff-refresh', 'btn btn-sm rd-diff-open']);
  const open = end.querySelector('.rd-diff-open');
  assert.equal(open.textContent, 'Open in Cursor');
  assert.equal(sec.textContent.split('Cursor').length - 1, 1, 'the editor name shows once (the icon carries it only in its tooltip)');
  open.click();
  await settle(window, 4);
  assert.deepEqual(posts.map((p) => p.body), [{}], 'the whole worktree: no member, no file');
  assert.match(posts[0].url, new RegExp(`^/api/runs/${P1}/open-in-editor\\?`));
});

test('Diff: the file head icon opens the file at its first changed line; a protected file gets none', async () => {
  const { window, sec, posts } = await openLiveDiff({ model: liveModel() });
  rowOf(sec, 'src/limiter.js').click();
  await settle(window, 2);
  const icon = sec.querySelector('.hd-diff-pane-head .hd-diff-head-end > .hd-diff-open');
  assert.equal(icon.title, 'Open limiter.js in Cursor', 'a live run opens its worktree: no checkout first');
  icon.click();
  await settle(window, 4);
  assert.deepEqual(posts.map((p) => p.body), [{ file: 'src/limiter.js', line: 5 }]);
  rowOf(sec, '.env').click();
  await settle(window, 2);
  assert.equal(sec.querySelector('.hd-diff-pane-head .hd-diff-path').textContent, '.env');
  assert.equal(sec.querySelector('.hd-diff-open'), null, 'the protected floor refuses it, so no icon');
});

test("Diff: no editor → no Open button and today's hint", async () => {
  const { sec } = await openLiveDiff({ model: liveModel([{ key: 'terminal', label: 'Terminal' }]) });
  assert.equal(sec.querySelector('.rd-diff-note').firstElementChild.textContent, 'Live: the worktree right now, against where the run started.');
  assert.equal(sec.querySelector('.rd-diff-refresh').hidden, false);
  assert.equal(sec.querySelector('.rd-diff-open'), null);
  assert.equal(sec.querySelector('.hd-diff-open'), null);
  const off = await openLiveDiff({ model: liveModel(undefined, { enabled: false }) });
  assert.equal(off.sec.querySelector('.rd-diff-open'), null, 'actions off (hosted): neither control');
  assert.equal(off.sec.querySelector('.hd-diff-open'), null);
});

test('Diff: the Open button goes when the run finishes', async () => {
  const { ctx, window, sec, box } = await openLiveDiff({ model: liveModel() });
  assert.ok(sec.querySelector('.rd-diff-open'));
  box.model = liveModel(undefined, { finished: true, checkoutBlocked: null });
  const reads = () => ctx.calls.filter((c) => c.url.startsWith(`/api/runs/${P1}/actions?`)).length;
  const before = reads();
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(window, 10);
  assert.equal(secOf(window, 'diff').querySelector('.rd-diff-open'), null);
  assert.ok(reads() > before, 'the stale live model is read again');
});

// --- Run page restyle 12 (C10-C12): the Live workflow card, the Overview's last card ------------------------------

/** The card's parts on the live screen. */
const rwfOf = (rd) => {
  const card = rd.querySelector('.rd-glance > .rwf');
  return { card, well: card.querySelector('.rwf-well'), body: card.querySelector('.rwf-body'), input: card.querySelector('input.rwf-toggle'),
    stages: () => card.querySelectorAll('.gv-stage').length };
};
/** A ResizeObserver the test drives (ui-run-tabs-more's fakeLayout, the class alone: this file shares one window). */
const recordObservers = (t) => {
  const observers = [];
  restoreAfter(t, app.window, 'ResizeObserver');
  app.window.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.targets = []; this.live = true; observers.push(this); }
    observe(el) { this.targets.push(el); }
    unobserve() {}
    disconnect() { this.live = false; }
  };
  return observers;
};
const glanceFrame = (over = {}) => ({ type: 'state', runId: R1, id: P1, status: 'running', stepper: GLANCE_MANIFEST,
  active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }, { nodeId: 'n_docs', executionId: 'x:n_docs:1' }], steps: GLANCE_STEPS(), subAgents: [],
  totalCostUsd: 0.6, ...over });

test('live workflow card: the last card of the Overview, open while the run goes; its link opens Workflow', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const { card, well, body, input, stages } = rwfOf(rd);
  assert.equal(rd.querySelector('.rd-glance').lastElementChild, card, 'the glance\'s last card');
  assert.ok(card.classList.contains('rov-card'), 'the card shell');
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('.rwf-head .rov-title').textContent, 'Live workflow');
  const status = card.querySelector('.rwf-status');
  assert.equal(status.textContent, 'Implement and 1 more are running · step 2 of 3');
  assert.equal(status.hidden, false);
  assert.equal(card.dataset.open, '1');
  assert.equal(card.dataset.view, 'whole', 'jsdom reads wide');
  assert.equal(body.hidden, false);
  assert.ok(well.classList.contains('gv-wrap-static'), 'the whole graph: the static host');
  assert.equal(stages(), 1, 'one graph');
  assert.equal(well.getAttribute('role'), 'img');
  assert.equal(well.getAttribute('tabindex'), '-1', 'the well is no tab stop');
  assert.equal(well.getAttribute('aria-label'), 'Workflow graph. Implement and 1 more are running · step 2 of 3');
  assert.equal(well.querySelector(':scope > .run-flow').hasAttribute('inert'), true, 'look-only: its cards are no tab stops');
  assert.equal(input.checked, true);
  assert.equal(input.getAttribute('role'), 'switch');
  assert.equal(input.getAttribute('aria-label'), 'Show the live workflow');
  assert.equal(card.querySelector('.rwf-foot').hidden, true, 'the step view\'s foot only');
  assert.equal(rd.querySelector('.rd-live'), null, 'no fogged graphic');
  const link = card.querySelector('.rwf-link-head');
  assert.equal(link.hidden, false);
  assert.equal(link.getAttribute('href'), `#running/${R1}/details/workflow`, 'the Workflow tab\'s address');
  assert.ok(link.querySelector(':scope > .ic svg'), 'its chevron, in its own span');
  click(window, link);
  await settle(window, 4);
  assert.match(window.location.hash, /\/details\/workflow$/, 'a click opens the Workflow tab');
  assert.ok(secOf(window, 'workflow').querySelector('.rd-graph .run-flow.gv-host'), 'the full graph lives in Workflow');
  assert.ok(well.classList.contains('gv-wrap-static'), 'the card keeps its own host');
  const meta = new window.MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
  link.dispatchEvent(meta);
  assert.equal(meta.defaultPrevented, false, 'a modified click opens natively (a new tab)');
});

test('live workflow card: the switch closes it, and the choice holds for the next run screen', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const one = rwfOf(rd);
  one.input.click();
  assert.equal(one.body.hidden, true, 'closed');
  assert.equal(one.card.dataset.open, '0');
  assert.equal(one.stages(), 0, 'no graph left in the card');
  assert.equal(one.card.querySelector('.rwf-link-head').hidden, true, 'no link while closed');
  assert.equal(window.localStorage.getItem('worca-cc.run.showWorkflow'), '0', '"off" is stored');
  go(window, 'new');
  await settle(window, 4);
  go(window, `running/${R1}`);
  await settle(window, 6);
  const rd2 = window.document.querySelector('#run-detail .rd');
  assert.notEqual(rd2, rd, 'a fresh screen');
  const two = rwfOf(rd2);
  assert.equal(two.card.dataset.open, '0', 'it starts closed');
  assert.equal(two.body.hidden, true);
  assert.equal(two.input.checked, false);
  assert.equal(two.stages(), 0);
  two.input.click();
  assert.equal(window.localStorage.getItem('worca-cc.run.showWorkflow'), '1');
  assert.equal(two.body.hidden, false);
  assert.equal(two.stages(), 1, 'switched on, the graph mounts');
});

test('live workflow card: nothing stored, a paused run starts closed and a failed one open', async () => {
  for (const [status, open, title] of [['paused', '0', 'Live workflow'], ['error', '1', 'Workflow']]) {
    const ctx = await bootRunning();
    const rd = await openGlance(ctx, `running/${R1}`, { status, active: [] });
    const { card, body, stages } = rwfOf(rd);
    assert.equal(card.hidden, false, status);
    assert.equal(card.dataset.open, open, status);
    assert.equal(body.hidden, open === '0', status);
    assert.equal(stages(), open === '1' ? 1 : 0, status);
    assert.equal(card.querySelector('.rov-title').textContent, title, status);
  }
});

test('live workflow card: the screen dragged across 760px swaps the view, one graph and one observer at a time', async (t) => {
  const observers = recordObservers(t);
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const { card, well, input, stages } = rwfOf(rd);
  const live = () => observers.filter((o) => o.live && o.targets.includes(rd));
  const resize = (w) => {
    rd.getBoundingClientRect = () => ({ width: w, height: 600, top: 0, left: 0, right: w, bottom: 600 });
    for (const o of live()) o.cb([]);
  };
  assert.equal(live().length, 1, 'one observer on the run screen');
  resize(800);
  assert.ok(well.classList.contains('gv-wrap-static'));
  assert.equal(stages(), 1);
  resize(700);
  assert.equal(card.dataset.view, 'step', 'under 760px: the running step');
  assert.ok(well.classList.contains('gv-wrap-focus'), 'the focus host');
  assert.equal(well.classList.contains('gv-wrap-static'), false, 'the whole graph\'s host is gone');
  assert.equal(stages(), 1, 'one graph');
  assert.equal(card.querySelector('.rwf-foot').hidden, false);
  assert.equal(card.querySelector('.rwf-caption').textContent, 'After Plan · next Docs');
  assert.equal(card.querySelector('.rwf-link-head').hidden, true, 'the step view has its own link');
  assert.equal(card.querySelector('.rwf-link').getAttribute('href'), `#running/${R1}/details/workflow`);
  assert.equal(input.checked, true, 'the switch as it was');
  assert.equal(well.hasAttribute('data-placed'), false, 'a new mount: its first fit jumps');
  frame(ctx, glanceFrame());
  await settle(window, 6);
  assert.equal(well.hasAttribute('data-placed'), true, 'a repaint over the same mount: later camera moves glide');
  assert.ok(well.classList.contains('gv-wrap-focus'));
  assert.equal(stages(), 1);
  const stage = card.querySelector('.gv-stage');
  resize(0);
  assert.equal(card.querySelector('.gv-stage'), stage, 'a hidden screen (width 0) remounts nothing');
  assert.equal(card.dataset.view, 'step', 'and keeps its view');
  resize(800);
  assert.equal(card.dataset.view, 'whole');
  assert.ok(well.classList.contains('gv-wrap-static'));
  assert.equal(well.classList.contains('gv-wrap-focus'), false);
  assert.equal(stages(), 1);
  assert.equal(live().length, 1, 'still one observer');
  // A screen taken out of the page without a teardown: its observer's next answer releases it.
  const watching = live();
  rd.remove();
  for (const o of watching) o.cb([]);
  assert.equal(live().length, 0, 'a screen gone releases its observer');
});

test('live workflow card: a tab rebuild keeps it mounted, with one graph and one observer', async (t) => {
  const observers = recordObservers(t);
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const { card, well, stages } = rwfOf(rd);
  const live = () => observers.filter((o) => o.live && o.targets.includes(rd));
  assert.equal(live().length, 1);
  const sec = secOf(window, 'overview');
  // The run turns out to work on a folder: the tabs are built again, and the sections' graphs destroyed.
  frame(ctx, glanceFrame({ workMode: 'folder', branch: { workMode: 'folder', copyDir: '/tmp/worca/runs/x/repos/tax' } }));
  await settle(window, 6);
  assert.notEqual(secOf(window, 'overview'), sec, 'the tabs were built again');
  assert.equal(rd.querySelector('.rd-glance > .rwf'), card, 'the same card');
  assert.ok(well.classList.contains('gv-wrap-static'), 'mounted again');
  assert.equal(stages(), 1, 'one graph');
  assert.equal(live().length, 1, 'one observer: the rebuild released the old one');
  go(window, 'new');
  await settle(window, 4);
  assert.equal(live().length, 0, 'closing the screen releases it');
});

/** Implement finished, Docs runs on alone. */
const implDoneFrame = () => glanceFrame({ active: [{ nodeId: 'n_docs', executionId: 'x:n_docs:1' }],
  steps: GLANCE_STEPS().map((s) => (s.nodeId === 'n_impl' ? { ...s, status: 'done', endedAt: T(3), runningSince: null } : s)) });

test('live workflow card: the open card follows the run on the graph it mounted (C12 step 4: every paint repaints it)', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const { card } = rwfOf(rd);
  const stage = card.querySelector('.gv-stage');
  const node = (id) => stage.querySelector(`.node[data-node-id="${id}"]`);
  assert.ok(node('n_impl').classList.contains('is-active'), 'Implement runs');
  frame(ctx, implDoneFrame());
  await settle(window, 6);
  assert.equal(card.querySelector('.gv-stage'), stage, 'the same graph: no remount');
  assert.ok(node('n_impl').classList.contains('is-done'), 'the card\'s graph shows Implement done');
  assert.equal(node('n_impl').classList.contains('is-active'), false);
  assert.ok(node('n_docs').classList.contains('is-active'), 'and Docs running');
  assert.equal(card.querySelector('.rwf-status').textContent, 'Docs is running · step 3 of 3');
});

test('live workflow card: the step view frames the step running now, and moves on with the run', async (t) => {
  const observers = recordObservers(t);
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const { card, well } = rwfOf(rd);
  rd.getBoundingClientRect = () => ({ width: 700, height: 600, top: 0, left: 0, right: 700, bottom: 600 });
  for (const o of observers.filter((x) => x.live && x.targets.includes(rd))) o.cb([]);
  assert.ok(well.classList.contains('gv-wrap-focus'), 'under 760px: the step view');
  const stage = card.querySelector('.gv-stage');
  // jsdom lays nothing out: give the well's stage a box, so the camera has something to frame into.
  stage.getBoundingClientRect = () => ({ width: 600, height: 260, top: 0, left: 0, right: 600, bottom: 260 });
  // The world x the camera centres (the view writes `translate(x, y) scale(z)` on .gv-world); none yet: 300.
  const centre = () => {
    const m = /translate\(([-\d.e]+)px, [-\d.e]+px\) scale\(([-\d.e]+)\)/.exec(card.querySelector('.gv-world').style.transform || '');
    return m ? (300 - Number(m[1])) / Number(m[2]) : 300;
  };
  const span = (id) => { const el = stage.querySelector(`.node[data-node-id="${id}"]`); const x = { n_plan: 0, n_impl: 300, n_docs: 600 }[id];
    return [x, x + parseFloat(el.style.width)]; };
  frame(ctx, glanceFrame());
  await settle(window, 6);
  const [implLo] = span('n_impl');
  const [docsLo, docsHi] = span('n_docs');
  const both = centre();
  assert.ok(both > implLo && both < docsLo, `Implement and Docs run: the camera frames both (${both})`);
  frame(ctx, implDoneFrame());
  await settle(window, 6);
  assert.equal(card.querySelector('.gv-stage'), stage, 'the same mount');
  const docs = centre();
  assert.ok(docs > docsLo && docs < docsHi, `Docs alone runs: the camera frames Docs (${docs})`);
});

test('live workflow card: its switch and links are bound once, whatever the frames', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  for (const cost of [0.7, 0.8, 0.9]) {
    frame(ctx, glanceFrame({ totalCostUsd: cost }));
    await settle(window, 2);
  }
  const { card, body } = rwfOf(rd);
  assert.equal(card.querySelectorAll('.rwf-acts > .switch-row').length, 1, 'one switch');
  assert.equal(card.querySelectorAll('input.rwf-toggle').length, 1);
  const links = [...card.querySelectorAll('.rwf-link-head, .rwf-link')];
  assert.equal(links.length, 2);
  for (const a of links) assert.equal(a.querySelectorAll(':scope > .ic').length, 1, 'one chevron per link');
  card.querySelector('input.rwf-toggle').click();
  assert.equal(window.localStorage.getItem('worca-cc.run.showWorkflow'), '0', 'one press stores "off"');
  assert.equal(body.hidden, true, 'and closes');
  assert.equal(card.dataset.open, '0');
});

test('live workflow card: a plain click on its link is the card\'s; a modified or other-button click is the browser\'s', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx);
  const link = rwfOf(rd).card.querySelector('.rwf-link-head');
  const press = (init) => {
    const e = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    link.dispatchEvent(e);
    return e.defaultPrevented;
  };
  assert.equal(press({}), true, 'a plain click: the card opens the tab in place, the href is not followed');
  await settle(window, 4);
  assert.match(window.location.hash, /\/details\/workflow$/);
  for (const init of [{ ctrlKey: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { button: 1 }]) {
    assert.equal(press(init), false, `${JSON.stringify(init)}: opens natively`);
  }
});

test('live workflow card: a run still starting says no status yet', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx, `running/${R1}`, { active: [], steps: [] });
  const { card } = rwfOf(rd);
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector('.rwf-status').textContent, '');
  assert.equal(card.querySelector('.rwf-status').hidden, true, 'an empty status takes no place');
  assert.equal(card.querySelector('.rwf-well').getAttribute('aria-label'), 'Workflow graph.');
});

test('live workflow card: a run without a graph manifest has no card', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx, `running/${R1}`, { stepper: STEPPER2 });
  const { card, stages } = rwfOf(rd);
  assert.equal(card.hidden, true);
  assert.equal(stages(), 0);
});

// #555: a run-page action that fails is said where the user is — a toast — not only in the run log.
const fail = (status, body) => Promise.resolve({ ok: false, status, json: async () => body });
const clickToastAction = (window) => {
  const all = window.document.querySelectorAll('#toasts > .toast');
  all[all.length - 1].querySelector('.toast-act').click();
};

test('a failed resume raises an error toast whose Retry replays the same options; a run with no pipeline id says so in a toast', async () => {
  await checkRows([
    { name: 'a failed resume raises an error toast whose Retry replays the same options', run: async () => {
      const bodies = [];
      const ctx = await openDetail({
        bootOpts: { fetchHandler: (u, opts) => {
          if (!u.includes('/api/resume')) return null;
          bodies.push(JSON.parse(opts.body));
          return fail(400, { error: 'pipeline not found' });
        } },
      });
      const { window, recv } = ctx;
      window.__np.getRun(ID).pipelineId = P1;
      recv({ type: 'state', runId: ID, status: 'paused', steps: [] });
      await settle(window);
      await window.__np.resumeRunFromCard(ID, null, { ignoreCostCap: true });
      assert.deepEqual(lastToast(window.document), { tone: 'err', title: 'Could not resume the run',
        detail: 'pipeline not found', action: 'Retry' });
      assert.ok(window.__np.getRun(ID).logLines.some((l) => /resume failed: pipeline not found/.test(String(l.text))),
        'the run-log line stays');
      clickToastAction(window);
      await settle(window, 5);
      assert.equal(bodies.length, 2, 'Retry resumes again');
      assert.equal(bodies[1].ignoreCostCap, true, 'with the same options');
    } },
    { name: 'a resume of a run with no pipeline id says so in a toast', run: async () => {
      const ctx = await openDetail();
      const { window, recv } = ctx;
      recv({ type: 'state', runId: ID, status: 'paused', steps: [] });
      await settle(window);
      window.__np.getRun(ID).pipelineId = '';
      await window.__np.resumeRunFromCard(ID, null);
      const t = lastToast(window.document);
      assert.equal(t.tone, 'err');
      assert.equal(t.title, 'Could not resume the run');
      assert.match(t.detail, /no pipeline id/);
    } },
  ]);
});

test('a refused pause raises an error toast; a refused Away-mode change puts the select back and toasts', async () => {
  await checkRows([
    { name: 'a refused pause on the run page raises an error toast', run: async () => {
      const ctx = await openDetail({
        bootOpts: { fetchHandler: (u) => (u.includes('/api/pause') ? fail(409, { error: 'run is not live' }) : null) },
      });
      const { window, screen } = ctx;
      const btn = screen.querySelector('.rd-pause');
      assert.notEqual(btn.dataset.action, 'resume');
      btn.click();
      await settle(window, 5);
      assert.deepEqual(lastToast(window.document), { tone: 'err', title: 'Could not pause the run',
        detail: 'run is not live', action: '' });
      assert.equal(btn.disabled, false, 'Pause can be tried again');
    } },
    { name: 'a refused Away-mode change puts the select back and raises a toast', run: async () => {
      const ctx = await openDetail({
        bootOpts: { fetchHandler: (u) => (u.includes('/api/run/night') ? fail(400, { error: 'run is over' }) : null) },
      });
      const { window, screen } = ctx;
      const sel = screen.querySelector('.rd-night');
      assert.equal(sel.value, 'auto');
      sel.value = 'on';
      sel.dispatchEvent(new window.Event('change', { bubbles: true }));
      await settle(window, 5);
      assert.equal(sel.value, 'auto', 'the select reverts to what the run still has');
      assert.deepEqual(lastToast(window.document), { tone: 'err', title: 'Could not change Away mode for this run',
        detail: 'run is over', action: '' });
      assert.ok(window.__np.getRun(ID).logLines.some((l) => /Away mode: run is over/.test(String(l.text))),
        'the run-log line stays');
    } },
  ]);
});

test('Escape typed in the terminal pane belongs to the shell: the run screen stays (#573)', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const rd = await openGlance(ctx, `running/${R1}/details/workflow`);
  assert.equal(window.location.hash, `#running/${R1}/details/workflow`);
  // The slide layout, where the page's own Escape would step back to the list.
  window.document.getElementById('runs-shell').dataset.layout = 'slide';
  const pane = window.document.querySelector('body > .term-pane');
  assert.ok(pane, 'the terminal pane is mounted');
  const input = window.document.createElement('textarea');            // xterm's hidden input is a textarea
  pane.appendChild(input);
  input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  window.dispatchEvent(new window.Event('hashchange'));
  await settle(window, 4);
  assert.equal(window.location.hash, `#running/${R1}/details/workflow`);
  assert.equal(rd.dataset.mode, 'details');
});

test("Task (live): worca's own AI calls are not counted as the run's sub-agents; Overview has no task card", async () => {
  const ctx = await bootRunning();
  await openRun(ctx, { subAgents: [...SUBS(),
    { id: 'run-title-0a0b0c0d', label: 'Run title', subagentType: 'run-title', nodeId: 'preflight', stepKey: 'x:preflight:1', status: 'finished', costUsd: 0.0021 },
    { id: 'night-decider-ab12cd34', label: 'Away mode review (questions)', subagentType: 'night-decider', nodeId: 'implement', status: 'finished', costUsd: 0.05 },
  ] });
  const { window } = ctx;
  click(window, tabOf(window, 'task'));
  await settle(window);
  assert.deepEqual([...secOf(window, 'task').querySelectorAll('.run-task .hd-ov-tag')].map((c) => c.textContent),
    ['proj', 'main', '2 sub-agents'], 'the run title and the Away mode review are worca\'s, not the agents\'');
  click(window, tabOf(window, 'overview'));
  await settle(window);
  assert.equal(secOf(window, 'overview').querySelector('.run-task, .hd-ov-task, .hd-ov-tag'), null,
    'the task card and its chips live in the Task tab only');
});

test('Task (live): a run that sent no prompt yet (parked on a question) reads it from its saved state', async () => {
  const ctx = await bootRunning();
  ctx.box.runData = { state: { prompt: 'Sign **webhook** payloads.', branch: { source: 'dev' } } };
  await openRun(ctx, { prompt: undefined, branch: { feature: 'worca-cc/dark-p1' } });
  const { window } = ctx;
  click(window, tabOf(window, 'task'));
  await settle(window, 6);
  const sec = secOf(window, 'task');
  assert.match(sec.querySelector('.run-task-body').textContent, /Sign \*{0,2}webhook\*{0,2} payloads\./, 'the saved prompt');
  assert.deepEqual([...sec.querySelectorAll('.run-task .hd-ov-tag')].map((c) => c.textContent).slice(0, 2), ['proj', 'dev']);
});

test('Agents (live): a sub-agent type named like an Object member keeps its own type pill', async () => {
  const ctx = await bootRunning();
  const row = (id, subagentType) => ({ id, label: id, subagentType, nodeId: 'n_impl', stepKey: 'x:n_impl:1', status: 'finished' });
  await openRun(ctx, {
    stepper: V2_MANIFEST,
    steps: [{ key: 'x:n_impl:1', executionId: 'x:n_impl:1', nodeId: 'n_impl', ordinal: 1, kind: 'cycle', cycle: 1, status: 'done', activeMs: 500, costUsd: 0.4 }],
    subAgents: [row('s1', 'constructor'), row('s2', 'toString'), row('s3', '__proto__')],
  });
  const { window } = ctx;
  openTab(window, tabOf(window, 'agents'));
  await settle(window);
  assert.deepEqual([...secOf(window, 'agents').querySelectorAll('.rd-ag-row .agent-type-pill')].map((p) => p.textContent),
    ['constructor', 'toString', '__proto__']);
});

// --- run progress (P5) and the state line (runs redesign slice 4, D19, D20; run page restyle run 08: no status block) ----
const statusOf = (screen) => screen.querySelector('.rd-header > .run-state-line');
// R1 (D23): the old stage bar under the line, for a line with no steps.
const runBarOf = (screen) => screen.querySelector('.rd-glance .rov-lead > .rov-oldbar');
// Run page restyle run 04: the card's one-line status bar (ui/public/run-line.mjs), in the Progress card's .rov-line (run 06).
const lineOf = (screen) => screen.querySelector('.rd-glance .rov-lead > .rov-line > .rl');

test('the run page carries the status line in its card, the old bar hidden under it, and no chain bar or slice line', async () => {
  const ctx = await bootRunning();
  frame(ctx, { type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: V2_MANIFEST, steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 1 });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 6);
  const screen = ctx.window.document.querySelector('#run-detail');
  const line = lineOf(screen);
  assert.ok(line, 'the status line is painted into the card\'s slot');
  assert.equal(line.parentElement.hidden, false);
  const bar = runBarOf(screen);
  assert.ok(bar, 'the old bar\'s node stays in the Progress card');
  assert.equal(bar.hidden, true, 'hidden while the line has steps');
  assert.equal(bar.hasAttribute('tabindex'), false, 'nothing in the bar takes focus');
  assert.equal(line.getAttribute('aria-label'), 'Run progress', 'the line is the run\'s progress');
  assert.equal(screen.querySelectorAll('[aria-label="Run progress"]').length, 1);
  assert.equal(screen.querySelector('.rd-prog-chain'), null, 'a run page draws only its own bar (D19)');
  assert.equal(screen.querySelector('.rd-slice-line'), null);
  assert.equal(statusOf(screen).dataset.state, 'working');
  assert.match(statusOf(screen).dataset.text, /^Working · .*Implementer/, 'the model line, word first');
  assert.doesNotMatch(statusOf(screen).dataset.text, /· step ·|(^|· )(Plan|Build|Review|Ready) ·/,
    'beside the stage bar the live page names only the step');
  assert.equal(statusOf(screen).dataset.text, 'Working · Implementer', 'a nodes-mode run (V2_MANIFEST has no stages): no "Step ·" either');
  assert.equal(screen.querySelector('.rd-meta .rd-step').textContent, 'Implementer', 'the header step segment keeps the P5 text');
});

test('a failed run hides the old bar, its line reads failed, and the status draws the "!" symbol (D20)', async () => {
  const ctx = await bootRunning();
  frame(ctx, { type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'error', stepper: V2_MANIFEST, steps: V2_STEPS(), subAgents: [], totalCostUsd: 1 });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 6);
  const screen = ctx.window.document.querySelector('#run-detail');
  assert.equal(runBarOf(screen).hidden, true);
  assert.equal(lineOf(screen).dataset.tone, 'failed');
  assert.equal(statusOf(screen).dataset.state, 'failed');
  assert.equal(statusOf(screen).querySelector('.status-dot').dataset.symbol, 'alert');
});

async function openProgressRun(over = {}) {
  const ctx = await bootRunning();
  frame(ctx, { type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: V2_MANIFEST, steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 1, ...over });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 6);
  return { ctx, screen: ctx.window.document.querySelector('#run-detail') };
}

test('a question turns the run page line to asking and the status line says what needs you (P4/P5)', async () => {
  const { ctx, screen } = await openProgressRun();
  assert.equal(lineOf(screen).dataset.tone, 'running');
  frame(ctx, { type: 'question', runId: R1, ...clarify() });
  await settle(ctx.window, 6);
  assert.equal(lineOf(screen).dataset.tone, 'asking');
  assert.equal(statusOf(screen).dataset.state, 'needs-you');
  assert.match(statusOf(screen).dataset.text, /needs you/i);
  assert.equal(statusOf(screen).querySelector('.status-dot').getAttribute('aria-label'), 'Needs you');
});

test('a finished run that reached the end reads Ready, hides the old bar and fills its line (D20)', async () => {
  const { ctx, screen } = await openProgressRun();
  const steps = V2_STEPS().map((s) => ({ ...s, status: 'done' }));
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'done', endReached: true, stepper: V2_MANIFEST, steps, active: [], subAgents: [], totalCostUsd: 1 });
  await settle(ctx.window, 6);
  assert.equal(statusOf(screen).dataset.state, 'ready');
  assert.equal(runBarOf(screen).hidden, true, 'a finished run states its end once, in the status line');
  assert.equal(lineOf(screen).dataset.tone, 'done');
  assert.equal(screen.querySelector('.rov-lead > .rov-line .rl-pill.is-cur'), null, 'a finished line has no bubble');
});

test('the progress tone equals the status family for every status, with and without a question', async () => {
  for (const status of ['running', 'paused', 'pausing', 'interrupted', 'done', 'stopped', 'error']) {
    const { ctx } = await openProgressRun();
    const np = ctx.window.__np;
    // A question frame sticks to the run, so each status is checked without it first, then with it.
    for (const pendingQuestion of [false, true]) {
      frame(ctx, { type: 'state', runId: R1, id: P1, status, stepper: V2_MANIFEST, steps: V2_STEPS(), active: [], subAgents: [], totalCostUsd: 1 });
      if (pendingQuestion) frame(ctx, { type: 'question', runId: R1, ...clarify() });
      const r = np.getRun(R1);
      assert.equal(Boolean(r.pendingQuestion), pendingQuestion, `${status}: the question frame reached the run`);
      assert.equal(np.runDecorFor(r).stageProgress.tone, np.runStatusMeta(r).family, `${status} ${pendingQuestion ? '+ question' : ''}`);
    }
  }
});

test('a staged manifest: the status line names the step, the header "<Stage> · …", never "Step:" (P5)', async () => {
  const staged = JSON.parse(JSON.stringify(V2_MANIFEST));
  staged.graph.nodes[0].progressStage = 'build';
  const { screen } = await openProgressRun({ stepper: staged });
  const line = statusOf(screen).dataset.text;
  assert.equal(line, 'Working · Implementer', 'the state line names the step where the stage was (C18)');
  assert.ok(!/Step/.test(line));
  assert.equal(screen.querySelector('.rd-meta .rd-step').textContent, 'Build · Implementer');
  assert.equal(runBarOf(screen).hidden, true, 'the line has steps: no old bar (R1)');
});

// --- where the run sits (runs redesign slice 4, D18): the kind chip links the group, instead of the chain bar and the slice line ----
const STAGED_V2 = () => {
  const m = JSON.parse(JSON.stringify(V2_MANIFEST));
  m.graph.nodes[0].progressStage = 'build';
  return m;
};
const CHAIN_OF_THREE = () => [{ id: 'p:p0', title: 'Chain', members: [
  { pipelineId: 'p0', ticketId: null, state: 'done', title: 'Zero', projectDir: PROJECT },
  { pipelineId: P1, ticketId: null, state: 'current', title: 'Add dark mode', projectDir: PROJECT },
  { pipelineId: null, ticketId: 'tick3', state: 'waiting', title: 'Third', projectDir: PROJECT },
] }];
const FEATURE_OF_THREE = () => [{ id: 'feat_1', kind: 'feature', title: 'Charts', projectKey: null, planning: null, cost: { usd: 0, byPipeline: {} },
  members: [1, 2, 3].map((i) => ({ position: i, title: `Slice ${i}`, pipelineId: i === 2 ? P1 : `p${i - 1}`, ticketId: null, status: i === 1 ? 'done' : 'running', pr: null, ticket: null, adhoc: false, after: null })) }];
// A run in a group has no group row in its facts block and no kind chip: the breadcrumb names its place and links the group.
const groupLineOf = (screen) => screen.querySelector('.rd-glance .rd-sheet .rd-kv [data-fact="group"]');
const headChip = (screen) => screen.querySelector('.rd-glance .rd-page-head .kind-chip');
const crumbs = (screen) => [...screen.querySelectorAll('.rd-bar .rd-crumbs .rd-crumb')].map((c) => [c.textContent, c.getAttribute('href')]);
const groupCrumbHref = (screen) => (crumbs(screen)[1] || [])[1] || null;

async function openChainRun(ctx) {
  frame(ctx, { type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: STAGED_V2(), steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 1 });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 8);
  return ctx.window.document.querySelector('#run-detail');
}

test('a run in a chain of three: its breadcrumb links the chain\'s group page; no group row, no chip, no chain bar', async () => {
  const ctx = await bootRunning();
  ctx.box.chains = CHAIN_OF_THREE();
  const screen = await openChainRun(ctx);
  assert.equal(groupLineOf(screen).hidden, true);
  assert.equal(headChip(screen), null);
  assert.equal(groupCrumbHref(screen), '#group/p%3Ap0');
  assert.equal(crumbs(screen).at(-1)[0], 'Run 2');
  assert.equal(screen.querySelector('.rd-prog-chain'), null);
  assert.equal(runBarOf(screen).hidden, true, 'the old bar is hidden (it keeps its sections while hidden)');
  assert.equal(screen.querySelectorAll('.rov-lead > .rov-line .rl-dot').length, lineOf(screen).style.getPropertyValue('--rl-n') * 1,
    'the line draws one stop per step of its own run');
  assert.equal(screen.querySelectorAll('.rov-lead > .rov-line .rl-dot').length, 1);
});

test('a live slice\'s breadcrumb links its group page (#feature left in plan 08, slice 08-7a); no chip; a repaint keeps one breadcrumb', async () => {
  const ctx = await bootRunning();
  frame(ctx, { type: 'hello', runs: [] });
  ctx.box.groups = FEATURE_OF_THREE();
  frame(ctx, { type: 'run-groups-changed' });
  await settle(ctx.window, 4);
  const screen = await openChainRun(ctx);
  assert.equal(groupLineOf(screen).hidden, true);
  assert.equal(headChip(screen), null);
  assert.equal(groupCrumbHref(screen), '#group/feat_1');
  assert.equal(screen.querySelector('.rd-slice-line'), null, 'no slice line');
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: STAGED_V2(), steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 2 });
  await settle(ctx.window, 4);
  assert.equal(headChip(screen), null);
  assert.equal(screen.querySelectorAll('.rd-bar .rd-crumbs .rd-crumb').length, 3, 'painting twice leaves one breadcrumb');
});

test('chain freshness: no group at first, a schedules-changed frame then links the breadcrumb', async () => {
  const ctx = await bootRunning();
  const screen = await openChainRun(ctx);
  assert.equal(headChip(screen), null);
  assert.equal(screen.querySelector('.rd-bar .rd-crumbs').hidden, true);
  ctx.box.chains = CHAIN_OF_THREE();
  frame(ctx, { type: 'schedules-changed' });
  await settle(ctx.window, 8);
  assert.equal(groupCrumbHref(screen), '#group/p%3Ap0');
});

test('a failing /api/schedules is not refetched by repaints; the run reads as in no group', async () => {
  const ctx = await bootRunning();
  ctx.box.schedulesFail = true;
  const screen = await openChainRun(ctx);
  const asked = ctx.calls.filter((c) => c.url.endsWith('/api/schedules')).length;
  assert.ok(asked >= 1, 'the chain lookup asked');
  for (let i = 0; i < 3; i++) {
    frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: STAGED_V2(), steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 1 + i });
    await settle(ctx.window, 4);
  }
  assert.equal(ctx.calls.filter((c) => c.url.endsWith('/api/schedules')).length, asked, 'repaints do not refetch a failing lookup');
  assert.equal(headChip(screen), null);
  assert.equal(screen.querySelector('.rd-bar .rd-crumbs').hidden, true);
});

test('run page: Apply to branch clears the kept head, and a later state frame does not bring it back', async () => {
  const ctx = await openDetail({
    bootOpts: {
      fetchHandler: (u) => (u.includes('/apply-retained')
        ? Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true, applied: [{ projectKey: null, branch: 'worca-cc/auth', sha: 'abcdef0123456789', committed: true }], failed: [], remaining: 0 }) })
        : null),
    },
  });
  const { window, recv } = ctx;
  window.__np.getRun(ID).pipelineId = P1;
  const RETAINED = {
    type: 'state', runId: ID, status: 'done', steps: [],
    branch: { source: 'main', feature: 'worca-cc/auth', worktreeDir: '/tmp/wt',
              commitFailed: { code: 'commit_failed', step: 'commit', message: 'hook failed' } },
  };
  recv(RETAINED);
  await settle(window);
  window.document.querySelector(APPLY_KEPT).dispatchEvent(new window.Event('click', { bubbles: true }));
  await confirmDialog(window);
  await settle(window, 6);
  assert.equal(window.document.querySelector(APPLY_KEPT), null, 'applied: the kept head goes on this screen too');
  recv(RETAINED);
  await settle(window);
  assert.equal(window.document.querySelector(APPLY_KEPT), null, 'the finished orchestrator\'s stale commitFailed stamp does not resurrect it');
});

// A checkout made "now": whenLabel then reads HH:MM. `level` is set before the glance opens (the activity rows read it).
// `actions`: the Actions model (a function reads it per request), or 'fail'; `arms(url, opts)` answers other calls first.
async function checkoutGlance(level, { actions = null, arms = null } = {}) {
  const CO = { members: [{ projectKey: KEY, worktreeDir: '/tmp/co', branch: 'worca-cc/dark-p1', at: new Date().toISOString(), policy: 'on-demand' }] };
  const box = { rows: [{ ...HISTORY_ROW, id: P1, live: true, survived: true, branch: 'worca-cc/dark-p1', sourceBranch: 'main', pr: null, checkout: CO }] };
  const ctx = await boot({
    fetchHandler: (url, opts) => {
      const armed = arms && arms(url, opts);
      if (armed) return armed;
      if (actions && url.includes(`/api/runs/${P1}/actions?`)) {
        if (actions === 'fail') return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
        return ok(typeof actions === 'function' ? actions() : actions);
      }
      if (url.endsWith('/api/history/pr')) return ok({ ok: true });
      if (url.endsWith('/api/history')) return ok({ pipelines: box.rows, ghAvailable: true });
      if (url.endsWith('/api/budget')) return ok(okBudget());
      if (url.includes(`/api/runs/${P1}?projectDir=`)) return ok({ state: { status: 'done' }, results: null, clarify: { questions: [], answers: [] } });
      return null;
    },
  });
  ctx.window.document.documentElement.dataset.level = level;
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  await openGlance(ctx);
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(ctx.window, 10);
  const discard = async () => {
    box.rows = [{ ...box.rows[0], checkout: null }];
    frame(ctx, { type: 'pipelines-changed' });
    await settle(ctx.window, 12);
  };
  return { ctx, doc: ctx.window.document, discard };
}

test('run page: a checkout on History\'s row is the Local copy row, never a box; a row without it offers the try in the head', async () => {
  const { doc, discard } = await checkoutGlance('advanced');
  const row = () => doc.querySelector('#run-detail .rd-result .rd-srow-checkout');
  assert.equal(doc.querySelector('#run-detail .retained-banner'), null);
  assert.equal(doc.querySelector('#run-detail .rd-bar-result [data-head="try"]'), null, 'a local copy is open: no Try it');
  assert.equal(doc.querySelector('#run-detail .rd-result [data-rd-tab]'), null, 'one level: no Actions tab row on the card');
  assert.match(row().textContent, /^Local copy open · since \d{1,2}:\d{2}/);
  assert.deepEqual([...row().querySelectorAll('button')].map((b) => b.textContent), ['Discard']);
  assert.doesNotMatch(doc.querySelector('#run-detail .rd-glance').textContent, /worktree/i);
  await discard();
  assert.equal(row(), null, 'a checkout discarded elsewhere clears the row here (rdRepaintOpenGlance repaints the banners)');
  assert.ok(doc.querySelector('#run-detail .rd-bar-result [data-head="try"]'), 'and the head offers Try it again');
});

test('run page, Simple: a checkout gets a plain row with Discard, gone once the checkout clears', async () => {
  const { doc, discard } = await checkoutGlance('simple');
  const row = () => doc.querySelector('#run-detail .rd-result .rd-srow-checkout');
  assert.equal(doc.querySelector('#run-detail .rd-result .rd-srow[data-rd-tab="actions"]'), null);
  assert.match(row().textContent, /^Local copy open · since /);
  assert.deepEqual([...row().querySelectorAll('button')].map((b) => b.textContent), ['Discard']);
  assert.doesNotMatch(doc.querySelector('#run-detail .rd-glance').textContent, /worktree/i);
  await discard();
  assert.equal(row(), null);
});

const GLANCE_MODEL = { enabled: true, finished: true, workspace: false, stacks: [], stackStates: [], instances: [],
  members: [{ projectKey: KEY, branch: 'worca-cc/dark-p1', setup: null, setupQueued: false,
    actions: [{ id: 'test', label: 'Test', kind: 'task' }, { id: 'web', label: 'Web', kind: 'service' }], builtins: [] }] };
// Run page restyle 10 (C6): the Try it step is the header group's.
const runHead = (doc, id) => doc.querySelector(`#run-detail .rd-bar-result [data-head="${id}"]`);

test('run page card head, Simple: a checked-out run shows Start <first service>, not an empty head', async () => {
  const { doc, discard } = await checkoutGlance('simple', { actions: GLANCE_MODEL });
  assert.equal(runHead(doc, 'try'), null);
  assert.equal(runHead(doc, 'try-start')?.textContent, 'Start Web');
  assert.equal(runHead(doc, 'try-actions'), null, 'no tab link at Simple');
  await discard();
  assert.ok(runHead(doc, 'try'), 'a checkout discarded elsewhere offers Try it again');
});

test('run page card head: an Actions model that cannot be read says Checked out and is not asked for on every paint', async () => {
  const { ctx, doc } = await checkoutGlance('advanced', { actions: 'fail' });
  for (let i = 0; i < 3; i++) { frame(ctx, { type: 'done', runId: R1, status: 'done' }); await settle(ctx.window, 4); }
  assert.equal(runHead(doc, 'try-note')?.textContent, 'Checked out');
  const reads = ctx.calls.filter((c) => c.url.includes(`/api/runs/${P1}/actions?`)).length;
  assert.ok(reads >= 1 && reads <= 2, `one read (two with the Overview strip), not one per paint: ${reads}`);
});

const GLANCE_WEB_READY = () => ({ instanceId: `act:${P1}:${KEY}:web`, runId: P1, member: KEY, actionId: 'web', label: 'Web', kind: 'service',
  status: 'ready', ports: { PORT: 4417 }, url: 'http://localhost:4417', startedAt: 1, readyError: null });

test('run page card head: a project with no service links its Actions tab', async () => {
  const model = { ...GLANCE_MODEL, members: [{ ...GLANCE_MODEL.members[0], actions: [{ id: 'test', label: 'Test', kind: 'task' }] }] };
  const { ctx, doc } = await checkoutGlance('advanced', { actions: model });
  assert.equal(runHead(doc, 'try-start'), null);
  runHead(doc, 'try-actions').dispatchEvent(new ctx.window.Event('click', { bubbles: true }));
  await settle(ctx.window, 4);
  assert.match(ctx.window.location.hash, /^#running\/.+\/details\/actions$/);
});

test('run page card head: Start <first service> starts it, then Open :port and Stop', async () => {
  const posts = [];
  let model = GLANCE_MODEL;
  const { ctx, doc } = await checkoutGlance('advanced', {
    actions: () => model,
    arms: (url, opts) => {
      if (!url.includes(`/api/runs/${P1}/actions/web/start`) || opts.method !== 'POST') return null;
      posts.push(JSON.parse(opts.body));
      model = { ...GLANCE_MODEL, instances: [GLANCE_WEB_READY()] };
      return ok(GLANCE_WEB_READY());
    },
  });
  runHead(doc, 'try-start').dispatchEvent(new ctx.window.Event('click', { bubbles: true }));
  await settle(ctx.window, 6);
  assert.deepEqual(posts, [{ member: KEY }]);
  assert.equal(runHead(doc, 'try-open')?.textContent, 'Open :4417');
  assert.equal(runHead(doc, 'try-open').getAttribute('href'), 'http://localhost:4417');
  assert.ok(runHead(doc, 'try-stop'), 'Stop beside Open');
});

test('run page card head, Simple: a service started elsewhere shows Open here once actions-changed lands', async () => {
  let model = GLANCE_MODEL;
  const { ctx, doc } = await checkoutGlance('simple', { actions: () => model });
  assert.equal(runHead(doc, 'try-start')?.textContent, 'Start Web');
  // Only the head reads the model here: drop the Overview strip and the Actions tab's controller (each refetches on the
  // frame too), as on a screen whose Details tabs never opened.
  for (const el of doc.querySelectorAll('#run-detail *')) el.__actionsCtl?.destroy();
  for (const el of doc.querySelectorAll('#run-detail .act-strip')) el.remove();
  model = { ...GLANCE_MODEL, instances: [GLANCE_WEB_READY()] };
  frame(ctx, { type: 'actions-changed' });
  await settle(ctx.window, 6);
  assert.equal(runHead(doc, 'try-open')?.textContent, 'Open :4417');
});

// Its only pin left with the removed chat run panel's tests (review cycle 3 M2): the header pill opens the Actions tab.
test('the live header\'s running-service pill opens the Actions tab on the run\'s address', async () => {
  const svc = [{ instanceId: `act:${P1}:${KEY}:run`, runId: P1, member: KEY, actionId: 'run', label: 'Run', kind: 'service',
    status: 'ready', ports: { PORT: 4417 }, url: 'http://localhost:4417', startedAt: Date.now(), histKey: KEY, workspaceId: null,
    runTitle: 'Rate limit uploads' }];
  const ctx = await boot({ fetchHandler: (url) => (url.endsWith('/api/actions/running') ? ok(svc) : null) });
  frame(ctx, { type: 'hello', runs: [] });
  await settle(ctx.window, 6);
  const rd = await openGlance(ctx);
  frame(ctx, { type: 'actions-changed', action: 'start' });
  await settle(ctx.window, 6);
  assert.ok(tabOf(ctx.window, 'overview').classList.contains('active'), 'precondition: on Overview');
  const pill = rd.querySelector('.rd-row1 .act-pill');
  assert.equal(pill && pill.textContent, 'Run :4417');
  click(ctx.window, pill);
  await settle(ctx.window, 6);
  assert.equal(ctx.window.location.hash, `#running/${R1}/details/actions`);
  assert.equal(rd.querySelector('.rd-tab.active').dataset.sec, 'actions');
});

// ---------------------------------------------------------------------------
// Slice 2: the run page's one ⋯ (needle test e, live page). openGlance's run is r1 / pipeline p1.
// ---------------------------------------------------------------------------
// `live: true`: History has not caught up with the stop yet. A terminal row hands the page off to the saved run
// (rdSavedRow), so the live page shows a finished run only in that window.
const liveRow = (over = {}) => ({ ...HISTORY_ROW, id: P1, title: 'Rate limit uploads', status: 'stopped', live: true, ...over });
const liveCheckout = () => ({ members: [{ projectKey: KEY, worktreeDir: '/tmp/co', branch: `worca/${P1}`,
  at: new Date().toISOString(), policy: 'on-demand', setup: { status: 'ok' } }] });
const openRdMore = (ctx) => {
  const doc = ctx.window.document;
  doc.querySelector('#run-detail .rd-bar-more').dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
  return [...doc.querySelectorAll('body > .wfv-menu .menu-item')];
};
const rdLabel = (b) => b.querySelector('.wfv-menu-l').textContent;

test('Rerun, live page: greyed with its visible hint while the run runs, enabled once it has ended; inert when greyed', async () => {
  const ctx = await bootRunning({ rows: [liveRow()] });
  await openGlance(ctx, `running/${R1}`, { status: 'running' });
  const runItems = openRdMore(ctx);
  const running = runItems.find((b) => rdLabel(b) === 'Rerun');
  assert.ok(running, 'offered on a run with a pipeline id');
  // Run page restyle 09 (C5, D8): Rerun comes before Away mode.
  assert.ok(runItems.map(rdLabel).indexOf('Rerun') < runItems.map(rdLabel).indexOf('As set up'), runItems.map(rdLabel).join(', '));
  assert.equal(running.disabled, true);
  assert.equal(running.querySelector('.wfv-menu-hint').textContent, 'after it ends');
  assert.equal(running.title, 'Rerun is available once the run has ended.');
  running.click();
  await settle(ctx.window, 4);
  assert.equal(ctx.calls.filter((c) => /\/rerun$/.test(c.url)).length, 0, 'nothing is fetched');
  ctx.window.document.querySelector('body > .wfv-menu')?.remove();

  const ended = await bootRunning({ rows: [liveRow()] });
  await openGlance(ended, `running/${R1}`, { status: 'stopped', active: [] });
  const items = openRdMore(ended);
  const rerun = items.find((b) => rdLabel(b) === 'Rerun');
  assert.equal(rerun.disabled, false);
  assert.equal(rerun.querySelector('.wfv-menu-hint'), null);
  assert.equal(items.map(rdLabel).includes('Terminal'), false, 'a wide screen lists no tool: the bar shows them (C5)');
  assert.deepEqual(items.map(rdLabel).slice(-2), ['Report this run', 'Archive']);
});

// Run page restyle 09 (C5, D8): ⋯'s groups in the canvas's order, a separator only between two groups that both have
// items: Save as preset and Rerun, Away mode, then the run-scope items. The tools are never ⋯ items: the bar's group
// shows at every width. jsdom reads every width as 0 (wide); a stubbed 700px root is a narrow screen.
const rdMenuParts = (ctx) => [...ctx.window.document.querySelectorAll('body > .wfv-menu > *')]
  .map((n) => (n.matches('.menu-sep') ? '|' : n.matches('.menu-h') ? `# ${n.textContent}` : rdLabel(n)));
const AWAY_PARTS = ['# Away mode on this run', 'As set up', 'Answer for me now', 'Never on this run'];
test('run page restyle 09, C5: ⋯ reads Save as preset, Rerun, Away mode, then the run scope; no tool at any width', async () => {
  const ctx = await bootRunning({ rows: [liveRow({ status: 'running' })] });
  ctx.box.setup = { workflowId: 'wf' };                           // the run's setup is known: Save as preset is offered
  const rd = await openGlance(ctx, `running/${R1}`, { status: 'running' });
  openRdMore(ctx);
  assert.deepEqual(rdMenuParts(ctx), ['Save as preset', 'Rerun', '|', ...AWAY_PARTS], 'wide: no tool, no run scope while it runs');
  openRdMore(ctx);                                                // the toggle closes it
  rd.getBoundingClientRect = () => ({ width: 700, height: 600, top: 0, left: 0, right: 700, bottom: 600 });
  assert.ok(rd.querySelector('.rd-bar-end > .tool-icons > .tool-icon[data-tool-kind="terminal"]'), 'the bar keeps its tools');
  openRdMore(ctx);
  assert.deepEqual(rdMenuParts(ctx), ['Save as preset', 'Rerun', '|', ...AWAY_PARTS], 'narrow: still no tool, the bar shows them');
  openRdMore(ctx);
});

// Run page restyle 09 (D4): Run after is a header button on every run, a shaped run's too, and never a ⋯ item.
test('run page restyle 09, D4: a shaped run shows Run after in its bar at Advanced; no data-shaped; ⋯ has no Run after', async () => {
  const ctx = await bootRunning();
  ctx.window.document.documentElement.dataset.level = 'advanced';
  frame(ctx, { type: 'hello', runs: [live(R1, { pipelineId: P1, shaping: { perspectives: ['ux'], rounds: [], approved: null, savedTo: null } })] });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 6);
  const end = ctx.window.document.querySelector('#run-detail .rd-header .rd-row1 > .rd-bar-end');
  assert.equal(end.hasAttribute('data-shaped'), false, 'no shaped fold');
  const after = end.querySelector('.rd-after');
  assert.equal(after.hidden, false, 'a shaped run can be followed too');
  assert.equal(after.dataset.minLevel, 'advanced', 'its level stays (Q12)');
  assert.equal(after.title, 'Schedule a run after this');
  const labels = openRdMore(ctx).map(rdLabel);
  assert.ok(labels.length, 'the menu opened');
  assert.ok(!labels.includes('Run after'), labels.join(', '));
});

test('Rerun of …: the live page links the run it was copied from (from its state, no saved-run read), or says it is gone, as text only', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx, `running/${R1}`, { rerunOf: { id: 'src00001', key: KEY, title: 'Old <b>run</b>', exists: true } });
  assert.equal(ctx.calls.filter((c) => c.url.startsWith(`/api/runs/${P1}?`)).length, 0, 'a live run never reads its saved run for the link');
  const row = rd.querySelector('.rd-kv [data-fact="rerun"]');
  assert.equal(row.hidden, false);
  const a = row.querySelector('a');
  assert.equal(a.getAttribute('href'), `#history/${KEY}/src00001`);
  assert.equal(a.textContent, 'Rerun of Old <b>run</b>');
  assert.equal(row.querySelector('b'), null);

  const gone = await bootRunning();
  const rd2 = await openGlance(gone, `running/${R1}`, { rerunOf: { id: 'src00001', key: null, title: null, exists: false } });
  const row2 = rd2.querySelector('.rd-kv [data-fact="rerun"]');
  assert.equal(row2.hidden, false);
  assert.equal(row2.querySelector('a'), null);
  assert.equal(row2.querySelector('.rd-kv-v').textContent, 'Copied from a run that no longer exists');

  const plain = await bootRunning();
  const rd3 = await openGlance(plain, `running/${R1}`);
  assert.equal(rd3.querySelector('.rd-kv [data-fact="rerun"]').hidden, true, 'a run that is no rerun has no row');
});

test('needle (e), live: a stopped run has one Archive, in ⋯; confirming archives it and shows the list', async () => {
  const ctx = await bootRunning({ rows: [liveRow()] });
  const rd = await openGlance(ctx, `running/${R1}`, { status: 'stopped', active: [] });
  const doc = ctx.window.document;
  assert.equal([...rd.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'Archive' && !b.closest('[hidden]')).length, 0);
  assert.equal(rd.querySelectorAll('.rd-actions [data-model-action="archive"], .rd-actions [data-model-action="report"], .rd-actions [data-model-action="resume"]').length, 0);
  const items = openRdMore(ctx);
  assert.equal(items.filter((b) => rdLabel(b) === 'Archive').length, 1);
  assert.equal(items.filter((b) => rdLabel(b) === 'Report this run').length, 1);
  assert.deepEqual(items.map(rdLabel).slice(-2), ['Report this run', 'Archive']);
  assert.ok(doc.querySelector('body > .wfv-menu .menu-sep'), 'after a separator');
  items.find((b) => rdLabel(b) === 'Archive').click();
  await settle(ctx.window, 4);
  assert.equal(doc.getElementById('confirm-title').textContent, 'Archive this run?');
  doc.querySelector('#confirm-ok').click();
  await settle(ctx.window, 6);
  assert.equal(ctx.calls.filter((c) => c.opts.method === 'DELETE' && new RegExp(`/api/runs/${P1}\\?`).test(c.url)).length, 1);
  assert.equal(lastToast(doc).title, 'Run archived');
  assert.equal(ctx.window.location.hash, '#runs');
  assert.equal(doc.querySelector('#run-shell').classList.contains('detail-open'), false);
});

test('needle (e), live: checked out, the ⋯ Archive is disabled with "Close the local copy in Actions first"', async () => {
  const ctx = await bootRunning({ rows: [liveRow({ checkout: liveCheckout() })] });
  await openGlance(ctx, `running/${R1}`, { status: 'stopped', active: [] });
  const archive = openRdMore(ctx).find((b) => rdLabel(b) === 'Archive');
  assert.equal(archive.disabled, true);
  assert.equal(archive.title, 'Close the local copy in Actions first');
});

test('slice 2, live: a finished run History has not listed yet still offers Archive, addressed by the run itself', async () => {
  const ctx = await bootRunning({ rows: [] });
  await openGlance(ctx, `running/${R1}`, { status: 'stopped', active: [] });
  const doc = ctx.window.document;
  const archive = openRdMore(ctx).find((b) => rdLabel(b) === 'Archive');
  assert.ok(archive, 'no History row is needed to offer Archive');
  assert.equal(archive.disabled, false);
  archive.click();
  await settle(ctx.window, 4);
  assert.equal(doc.getElementById('confirm-title').textContent, 'Archive this run?');
  doc.querySelector('#confirm-ok').click();
  await settle(ctx.window, 6);
  const del = ctx.calls.filter((c) => c.opts.method === 'DELETE' && new RegExp(`/api/runs/${P1}\\?`).test(c.url));
  assert.equal(del.length, 1);
  assert.equal(new URL(del[0].url, 'http://x').searchParams.get('projectDir'), PROJECT);
  assert.equal(lastToast(doc).title, 'Run archived');
});

test('slice 2, live: a checkout that arrives through a History refresh (no new frame) gates the next ⋯ open', async () => {
  const ctx = await bootRunning({ rows: [liveRow()] });
  await openGlance(ctx, `running/${R1}`, { status: 'stopped', active: [] });
  assert.equal(openRdMore(ctx).find((b) => rdLabel(b) === 'Archive').disabled, false);
  openRdMore(ctx);                                         // the toggle closes it
  ctx.box.rows = [liveRow({ checkout: liveCheckout() })];
  frame(ctx, { type: 'pipelines-changed' });
  await settle(ctx.window, 8);
  const archive = openRdMore(ctx).find((b) => rdLabel(b) === 'Archive');
  assert.equal(archive.disabled, true);
  assert.equal(archive.title, 'Close the local copy in Actions first');
});

test('slice 2, live: a running run lists Away mode in ⋯, and no Archive or Report', async () => {
  const ctx = await bootRunning({ rows: [liveRow({ status: 'running' })] });
  await openGlance(ctx);
  const doc = ctx.window.document;
  doc.querySelector('#run-detail .rd-bar-more').dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
  const menu = doc.querySelector('body > .wfv-menu');
  assert.match(menu.textContent, /Away mode on this run/);
  assert.deepEqual([...menu.querySelectorAll('.menu-item')].map(rdLabel).filter((l) => l === 'Archive' || l === 'Report this run'), []);
});

// s2 (D2, D7): the route of a live chain run lands in the chain's base, never in Run 1's branch; the route adds no
// second chain lookup, and a failed one ends the pending state.
const CHAIN_OF_TWO = () => [{ id: `p:${P1}`, title: 'Chain', members: [
  { pipelineId: P1, ticketId: null, state: 'done', title: 'One', projectDir: PROJECT },
  { pipelineId: P2, ticketId: null, state: 'current', title: 'Two', projectDir: PROJECT, stacks: true },
] }];
const RUN1_ROW = () => ({ ...HISTORY_ROW, id: P1, title: 'One', branch: 'feat/c1', sourceBranch: 'dev' });
async function openChainRoute(ctx) {
  frame(ctx, { type: 'run-created', runId: R2, title: 'Two', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R2, id: P2, status: 'running', stepper: GLANCE_MANIFEST, active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
    steps: GLANCE_STEPS(), subAgents: [], totalCostUsd: 0.5, branch: { source: 'feat/c1', feature: 'feat/c2', worktreeDir: '/tmp/wt' } });
  go(ctx.window, `running/${R2}`);
  await settle(ctx.window, 8);
  return ctx.window.document.querySelector('#run-detail .rd-route');
}

// 07-3 C14 reach: a run that changed nothing keeps its feature name in the state frame, but its branch was dropped at
// teardown. The live route never names it (nor offers to copy it) while no History row names a branch.
test('live: a finished run whose branch was dropped as unchanged names no branch on its route', async () => {
  const ctx = await bootRunning({ rows: [] });
  frame(ctx, { type: 'run-created', runId: R2, title: 'Two', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R2, id: P2, status: 'done', stepper: GLANCE_MANIFEST, active: [], steps: GLANCE_STEPS(), subAgents: [],
    totalCostUsd: 0.5, branch: { source: 'main', feature: 'feat/gone-c14', branchKept: false, worktreeRemoved: true,
      branchDeleted: { reason: 'unchanged', at: '2026-08-19T10:05:00Z' } } });
  go(ctx.window, `running/${R2}`);
  await settle(ctx.window, 8);
  const route = ctx.window.document.querySelector('#run-detail .rd-route');
  assert.ok(route && route.querySelector('.rd-route-row'), 'the route is painted');
  assert.doesNotMatch(route.textContent, /feat\/gone-c14/);
});

test('s2: a deep-linked live chain run builds on Run 1 and lands when the chain ships; one /api/schedules ask', async () => {
  const ctx = await bootRunning({ rows: [RUN1_ROW()] });
  ctx.box.chains = CHAIN_OF_TWO();
  const route = await openChainRoute(ctx);
  const rows = route.querySelectorAll('.rd-route-row');
  assert.equal(rows[0].querySelector('.rd-route-second').textContent, 'Builds on Run 1 · agents are working here');
  assert.equal(rows[2].querySelector('.rd-route-second').textContent, 'Lands here when the chain ships');
  assert.equal(rows[2].querySelector('.rd-route-place').textContent, 'dev');
  assert.ok(![...route.querySelectorAll('.rd-route-row:not(:first-child) .rd-route-place')].some((p) => p.textContent.includes('feat/c1')), 'Run 1\'s branch is never the target');
  const asked = () => ctx.calls.filter((c) => c.url.endsWith('/api/schedules')).length;
  assert.equal(asked(), 1, 'the Runs-section entry load only');
  for (let i = 0; i < 2; i++) {
    frame(ctx, { type: 'state', runId: R2, id: P2, status: 'running', stepper: GLANCE_MANIFEST, active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
      steps: GLANCE_STEPS(), subAgents: [], totalCostUsd: 1 + i });
    await settle(ctx.window, 4);
  }
  assert.equal(asked(), 1, 'state frames add no chain lookup');
});

test('s2: a failed chain load ends the pending state: the target names the base branch, not "The base branch"', async () => {
  const ctx = await bootRunning({ rows: [] });
  ctx.box.schedulesFail = true;
  const route = await openChainRoute(ctx);
  assert.equal(route.querySelectorAll('.rd-route-row')[2].querySelector('.rd-route-place').textContent, 'feat/c1');
});

// --- Pause / Resume show at the click (Pausing… / Resuming…) before the server answers ------------------------

// Hold one endpoint's reply until the test releases it; every other request goes to the boot's own stub.
function holdFetch(path) {
  const orig = globalThis.fetch;
  let release;
  const held = new Promise((r) => { release = r; });
  globalThis.fetch = (u, opts) => (String(u).includes(path) ? held : orig(u, opts));
  return { release: (res) => release(res), restore: () => { globalThis.fetch = orig; } };
}
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

async function openRunPage(status) {
  const ctx = await bootRunning();
  frame(ctx, { type: 'run-created', runId: R1, title: 'Add dark mode', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status, stepper: V2_MANIFEST, steps: V2_STEPS(), active: [], subAgents: [], totalCostUsd: 1 });
  go(ctx.window, `running/${R1}`);
  await settle(ctx.window, 6);
  ctx.screen = ctx.window.document.querySelector('#run-detail');
  return ctx;
}

// Run page restyle 09 (C1): the header row reads the tools, Run after, the run's state buttons, then ⋯ (D1). Stop keeps a
// red glyph and loses its red fill (D5). Run 10 (C1 row 9): the finished run's buttons (.rd-bar-result) before ⋯.
const RD_BAR_ORDER = ['rd-night-wrap', 'tool-icons', 'rd-after', 'rd-actions', 'rd-resume-split', 'rd-stop', 'rd-bar-result', 'rd-bar-more', 'run-menu-carriers'];
test('run page restyle 09, C1: the live bar\'s children in order; Stop is no danger button', async () => {
  const ctx = await openRunPage('running');
  const end = ctx.screen.querySelector('.rd-header .rd-row1 > .rd-bar-end');
  assert.deepEqual([...end.children].map((c) => RD_BAR_ORDER.find((k) => c.classList.contains(k)) || c.className), RD_BAR_ORDER);
  const stop = end.querySelector('.rd-stop');
  assert.equal(stop.hidden, false);
  assert.equal(stop.classList.contains('btn-danger'), false, 'no red fill');
  assert.ok(stop.classList.contains('btn') && stop.querySelector(':scope > svg'), 'a .btn with its glyph');
  assert.ok(end.querySelector(':scope > .tool-icons > .tool-icon[data-tool-kind="terminal"]'), 'the tool panel fills the strip');
});

// Run page restyle 09 (D5): Resume is the primary wherever it shows; the live split's one button flips between Pause
// and Resume, so paintRdHeader toggles the class (after the Pause guard, touching neither disabled nor the label, I1).
test('run page restyle 09, D5: a paused run\'s Resume and its caret are the primary; a running run\'s Pause is plain', async () => {
  const ctx = await openRunPage('paused');
  const pause = ctx.screen.querySelector('.rd-pause');
  const more = ctx.screen.querySelector('.rd-resume-more');
  assert.equal(pause.dataset.action, 'resume');
  assert.equal(pause.hidden, false);
  assert.ok(pause.classList.contains('btn-primary'), 'Resume is the primary');
  assert.ok(more.classList.contains('btn-primary'), 'its caret joins it');
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: V2_MANIFEST, steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }], subAgents: [], totalCostUsd: 1 });
  await settle(ctx.window, 6);
  assert.equal(pause.dataset.action, 'pause');
  assert.equal(pause.classList.contains('btn-primary'), false, 'Pause is plain');
  assert.equal(more.classList.contains('btn-primary'), false);
  const running = await openRunPage('running');
  assert.equal(running.screen.querySelector('.rd-pause').classList.contains('btn-primary'), false);
  assert.equal(running.screen.querySelector('.rd-resume-more').classList.contains('btn-primary'), false);
});

test('the run page shows Pausing… at the Pause click, keeps it through a stale reconnect, and a CANNOT_PAUSE refusal does not flash Running', async () => {
  await checkRows([
    { name: 'Pause: the status line says pausing before the server answers; a reconnect hello taken before the pause keeps it', run: async () => {
      const ctx = await openRunPage('running');
      const hold = holdFetch('/api/pause');
      try {
        const btn = ctx.screen.querySelector('.rd-pause');
        click(ctx.window, btn);
        await settle(ctx.window, 2);
        assert.match(statusOf(ctx.screen).dataset.text, /pausing/i, 'the run page says pausing at the click');
        assert.equal(btn.disabled, true, 'Pause stays disabled while the request runs');
        // The socket reconnects under load; the server took this snapshot before it handled the pause.
        frame(ctx, { type: 'hello', runs: [live(R1, { pipelineId: P1, status: 'running' })] });
        await settle(ctx.window, 2);
        assert.match(statusOf(ctx.screen).dataset.text, /pausing/i, 'a stale hello does not flip it back to Running');
        hold.release(reply(200, { ok: true }));
        await settle(ctx.window, 2);
        frame(ctx, { type: 'state', runId: R1, id: P1, status: 'paused' });
        await settle(ctx.window, 2);
        assert.equal(statusOf(ctx.screen).dataset.state, 'paused');
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /pausing/i, 'the server status takes over');
      } finally { hold.restore(); }
    } },
    { name: 'CANNOT_PAUSE (paused elsewhere first): the refusal\'s status shows at once, with no frame from the server', run: async () => {
      const ctx = await openRunPage('running');
      const hold = holdFetch('/api/pause');
      try {
        const btn = ctx.screen.querySelector('.rd-pause');
        click(ctx.window, btn);
        await settle(ctx.window, 2);
        hold.release(reply(400, { error: 'cannot pause in the current state', code: 'CANNOT_PAUSE', status: 'paused' }));
        await settle(ctx.window, 3);
        assert.equal(statusOf(ctx.screen).dataset.state, 'paused', 'the run reads Paused, not a Pausing… that waits on a frame');
        assert.equal(btn.dataset.action, 'resume');
        assert.equal(btn.disabled, false, 'Resume can be clicked');
        assert.notEqual(lastToast(ctx.window.document)?.title, 'Could not pause the run', 'not reported as a failure');
      } finally { hold.restore(); }
    } },
    { name: 'CANNOT_PAUSE (pausing elsewhere): Pausing… stays until the next status, which then wins', run: async () => {
      const ctx = await openRunPage('running');
      const hold = holdFetch('/api/pause');
      try {
        click(ctx.window, ctx.screen.querySelector('.rd-pause'));
        await settle(ctx.window, 2);
        hold.release(reply(400, { error: 'cannot pause in the current state', code: 'CANNOT_PAUSE', status: 'pausing' }));
        await settle(ctx.window, 3);
        assert.match(statusOf(ctx.screen).dataset.text, /pausing/i, 'no flash of Running');
        assert.notEqual(lastToast(ctx.window.document)?.title, 'Could not pause the run', 'not reported as a failure');
        // Any next status replaces it, even 'running' (nothing is left waiting on this tab's pause).
        frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: V2_MANIFEST, steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }] });
        await settle(ctx.window, 2);
        assert.equal(statusOf(ctx.screen).dataset.state, 'working');
      } finally { hold.restore(); }
    } },
    { name: 'CANNOT_PAUSE on a run that is not parked (still starting): back to Running, reported', run: async () => {
      const ctx = await openRunPage('running');
      const hold = holdFetch('/api/pause');
      try {
        click(ctx.window, ctx.screen.querySelector('.rd-pause'));
        await settle(ctx.window, 2);
        hold.release(reply(400, { error: 'cannot pause in the current state', code: 'CANNOT_PAUSE', status: 'starting' }));
        await settle(ctx.window, 3);
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /pausing/i, 'no Pausing… on a run that is not pausing');
        assert.equal(ctx.screen.querySelector('.rd-pause').disabled, false, 'Pause can be clicked again');
        assert.equal(lastToast(ctx.window.document)?.title, 'Could not pause the run');
      } finally { hold.restore(); }
    } },
    { name: 'a network error puts the run back to Running', run: async () => {
      const ctx = await openRunPage('running');
      const orig = globalThis.fetch;
      globalThis.fetch = (u, o) => (String(u).includes('/api/pause') ? Promise.reject(new Error('offline')) : orig(u, o));
      try {
        click(ctx.window, ctx.screen.querySelector('.rd-pause'));
        await settle(ctx.window, 3);
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /pausing/i);
        assert.equal(ctx.screen.querySelector('.rd-pause').disabled, false, 'Pause can be clicked again');
      } finally { globalThis.fetch = orig; }
    } },
  ]);
});

test('a CANNOT_PAUSE refusal keeps Pause disabled while it reads Pausing…, and the next status re-arms the control', async () => {
  // Refused (pausing elsewhere first), then a further frame while the run still reads pausing: Pause stays disabled.
  const refuse = async () => {
    const ctx = await openRunPage('running');
    const hold = holdFetch('/api/pause');
    try {
      click(ctx.window, ctx.screen.querySelector('.rd-pause'));
      await settle(ctx.window, 2);
      hold.release(reply(400, { error: 'cannot pause in the current state', code: 'CANNOT_PAUSE', status: 'pausing' }));
      await settle(ctx.window, 3);
    } finally { hold.restore(); }
    const btn = ctx.screen.querySelector('.rd-pause');
    assert.match(statusOf(ctx.screen).dataset.text, /pausing/i);
    assert.equal(btn.disabled, true, 'Pause is not clickable while the run reads Pausing…');
    frame(ctx, { type: 'cost', runId: R1, totalCostUsd: 2 });
    await settle(ctx.window, 2);
    assert.equal(btn.disabled, true, 'a frame landing before the status does not re-enable it');
    return { ctx, btn };
  };
  await checkRows([
    { name: 'the next status is paused: the control is Resume, enabled', run: async () => {
      const { ctx, btn } = await refuse();
      frame(ctx, { type: 'state', runId: R1, id: P1, status: 'paused' });
      await settle(ctx.window, 2);
      assert.equal(btn.dataset.action, 'resume');
      assert.equal(btn.querySelector('.rd-btn-label').textContent, 'Resume');
      assert.equal(btn.disabled, false);
    } },
    { name: 'the next status is running again: Pause, enabled, not stuck', run: async () => {
      const { ctx, btn } = await refuse();
      frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: V2_MANIFEST, steps: V2_STEPS(), active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:2' }] });
      await settle(ctx.window, 2);
      assert.equal(btn.dataset.action, 'pause');
      assert.equal(btn.disabled, false, 'Pause can be clicked again');
    } },
  ]);
});

test('the run page shows Resuming… at the Resume click, and a refusal that asks first puts Paused back while the question is open', async () => {
  await checkRows([
    { name: 'Resume: the status line says resuming before the server answers', run: async () => {
      const ctx = await openRunPage('paused');
      const hold = holdFetch('/api/resume');
      try {
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /resuming/i);
        click(ctx.window, ctx.screen.querySelector('.rd-pause'));   // the same control reads Resume on a paused run
        await settle(ctx.window, 2);
        assert.match(statusOf(ctx.screen).dataset.text, /resuming/i);
        hold.release(reply(500, { error: 'boom' }));
        await settle(ctx.window, 3);
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /resuming/i, 'a failure puts Paused back');
      } finally { hold.restore(); }
    } },
    { name: 'a base-moved refusal clears Resuming… before its confirm opens', run: async () => {
      const ctx = await openRunPage('paused');
      const hold = holdFetch('/api/resume');
      try {
        click(ctx.window, ctx.screen.querySelector('.rd-pause'));
        await settle(ctx.window, 2);
        hold.release(reply(409, { error: 'the base moved', code: 'base-moved', members: [] }));
        await settle(ctx.window, 3);
        assert.doesNotMatch(statusOf(ctx.screen).dataset.text, /resuming/i, 'nothing is resuming while the question is open');
      } finally { hold.restore(); }
    } },
  ]);
});

// ── Plan 08, 08-7b: the Shaper's Agents place, its run facts and its /slice reads left with the old Shaper ─────────────
const d2Agent = (id, key) => ({ id, kind: 'agent', key, x: 0, y: 0, label: key, ports: { inputs: [], outputs: [] } });
const d2Manifest = (careRun) => ({ version: 2, template: { id: 'wf_shape_slice_req' },
  graph: { nodes: [['n_clarify', 'clarify'], ['n_plan', 'planner'], ['n_refine', 'refiner'], ['n_impl', 'implementer'], ['n_review', 'reviewer'],
    ['n_roles', 'planReviewer'], ['n_tests', 'testWriter']].map(([id, key]) => d2Agent(id, key)), wires: [] }, ...(careRun ? { careRun } : {}) });
const d2Row = (nodeId, status = 'done') => ({ key: `x:${nodeId}:1`, executionId: `x:${nodeId}:1`, nodeId, ordinal: 1, cycle: 1, status, startedAt: '2026-11-21T10:00:00Z' });
const D2_CARE = careRunPlan('balanced', { runRoles: ['product', 'architect'] });
const d2Steps = (done = ['n_clarify', 'n_plan', 'n_roles', 'n_refine'], live = 'n_tests') => done.map((id) => d2Row(id)).concat(live ? [d2Row(live, 'start')] : []);

test('08-7b: a Care run, whatever the flags: dev\'s Agents tab and tab order, no .rd-run-agents, no facts, no Shaper read', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const asked = ctx.calls.length;
  frame(ctx, { type: 'run-created', runId: R1, title: 'Export', projectDir: PROJECT, status: 'running', startedAt: '2026-08-19T10:00:00Z', kind: 'run' });
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: d2Manifest(D2_CARE), steps: d2Steps(),
    active: [{ nodeId: 'n_tests', executionId: 'x:n_tests:1' }], subAgents: SUBS(), branch: { source: 'main', feature: 'f/2', worktreeDir: '/tmp/wt' } });
  go(window, `running/${R1}`);
  await settle(window, 8);
  const d = window.document;
  assert.equal(d.querySelector('#run-detail .rd-run-agents'), null);
  assert.equal(d.querySelector('#run-detail .rd-run-facts'), null);
  assert.equal(d.querySelector('#run-detail .run-agents-now'), null);
  assert.equal(tabOf(window, 'agents').hidden, false);
  assert.equal(tabOf(window, 'agents').dataset.minLevel, 'expert', 'dev\'s Agents tab, never the Shaper\'s Simple one');
  assert.deepEqual([...d.querySelectorAll('#run-detail .rd-tab')].map((x) => x.dataset.sec),
    ['overview', 'task', 'diff', 'artifacts', 'actions', 'workflow', 'qa', 'logs', 'agents']);
  assert.deepEqual(ctx.calls.slice(asked).filter((c) => c.url.includes('/api/shape/')), [], 'no Shaper read');
});

// --- The run time is the engine's elapsed clock; the summed step time is not shown on run cards ----
// A state frame carries `elapsedMs` (folded) + `elapsedSince` (the anchor). The header and the
// Overview's Time numeral read it and tick 1 s per second, however many steps run at once.

const rdHeadTime = (window) => window.document.querySelector('#run-detail .rd-header .rd-dur.run-time, #run-detail .rd-header .rd-dur');
/** The Progress card's Time item (run 06). */
const timeItem = (window) => secOf(window, 'overview').querySelector('.rd-glance .rov-lead .rov-nums > .rov-num[data-num="time"]');
const tileTime = (window) => timeItem(window).querySelector(':scope > dd.rov-num-v').dataset.text;
const numIds = (window) => [...secOf(window, 'overview').querySelectorAll('.rd-glance .rov-lead .rov-nums > .rov-num')].map((n) => n.dataset.num);
const running = (n, t0, activeMs = 5000) => Array.from({ length: n }, (_, i) => (
  { key: `implement#${i + 1}`, nodeId: 'implement', cycle: i + 1, status: 'start', activeMs, runningSince: t0, costUsd: 0.1 }));

/** Open the run's Overview with a pinned clock; `at(ms)` moves it and runs the 1 s tick. */
async function openClocked(state) {
  const ctx = await bootRunning();
  const realNow = Date.now;
  const t0 = realNow();
  Date.now = () => t0;
  const restore = () => { Date.now = realNow; };
  try {
    await openRun(ctx, state(t0));
    click(ctx.window, tabOf(ctx.window, 'overview'));
    await settle(ctx.window);
  } catch (err) { restore(); throw err; }
  const at = (ms, tick = true) => { Date.now = () => t0 + ms; if (tick) ctx.window.__np.timerTick(); };
  return { ctx, window: ctx.window, t0, at, restore };
}

test('two steps in parallel: the run time advances 1 s per second', async () => {
  const c = await openClocked((t0) => ({ elapsedMs: 10_000, elapsedSince: t0, steps: running(2, t0) }));
  try {
    const { window } = c;
    assert.equal(rdHeadTime(window).textContent, '10s');
    assert.equal(tileTime(window), '10s', 'header and Time numeral show the same text');
    c.at(1000);
    assert.equal(rdHeadTime(window).textContent, '11s', 'two running steps: 1 s, not 2 s');
    assert.equal(tileTime(window), '11s');
    c.at(2000);
    assert.equal(rdHeadTime(window).textContent, '12s');
    assert.equal(tileTime(window), '12s');
    // A third step joins: still one second per second.
    frame(c.ctx, { type: 'state', runId: R1, id: P1, status: 'running', elapsedMs: 10_000, elapsedSince: c.t0, steps: running(3, c.t0) });
    await settle(window);
    assert.equal(rdHeadTime(window).textContent, '12s');
    assert.equal(tileTime(window), '12s');
    c.at(3000);
    assert.equal(rdHeadTime(window).textContent, '13s');
    assert.equal(tileTime(window), '13s');
  } finally { c.restore(); }
});

test('the run time stands still while a question waits', async () => {
  const c = await openClocked((t0) => ({ elapsedMs: 10_000, elapsedSince: t0, steps: running(1, t0) }));
  try {
    const { window } = c;
    // The question frame can reach the browser before the parked state frame: no stale tick.
    c.at(4000, false);
    frame(c.ctx, { type: 'question', runId: R1, ...clarify() });
    await settle(window);
    c.at(9000);
    assert.equal(rdHeadTime(window).textContent, '10s', 'the anchor is ignored while a person must answer');
    assert.equal(tileTime(window), '10s');
    // The engine's parked frame: folded at the moment the question opened.
    frame(c.ctx, { type: 'state', runId: R1, id: P1, status: 'running', elapsedMs: 14_000, elapsedSince: null,
      steps: running(1, null) });
    await settle(window);
    c.at(60_000);
    assert.equal(rdHeadTime(window).textContent, '14s');
    assert.equal(tileTime(window), '14s');
  } finally { c.restore(); }
});

test('parallel work: no agent time, live; the Time numeral ticks and is not rebuilt in the same second', async () => {
  const c = await openClocked((t0) => ({ elapsedMs: 10_000, elapsedSince: t0, steps: running(2, t0, 20_000) }));
  try {
    const { window } = c;
    const noAgentTime = () => {
      assert.deepEqual(numIds(window), ['time', 'cost'], 'the summed time (40s) is larger than the run time (10s)');
      assert.equal(window.document.querySelector('#run-detail .rov-num[title]'), null, 'no tooltip');
    };
    noAgentTime();
    c.at(1000);
    assert.equal(tileTime(window), '11s');
    noAgentTime();
    // A frame in the same second does not rebuild the ticking numeral.
    const item = timeItem(window);
    frame(c.ctx, { type: 'state', runId: R1, id: P1, status: 'running', elapsedMs: 10_000, elapsedSince: c.t0, steps: running(2, c.t0, 20_000) });
    await settle(window);
    assert.equal(timeItem(window), item, 'the numeral is kept while only the ticking text moved');
    assert.equal(tileTime(window), '11s');
    noAgentTime();
  } finally { c.restore(); }

  const seq = await openClocked((t0) => ({ elapsedMs: 200_000, elapsedSince: t0 }));   // STEPS(): 95 s of step time
  try {
    assert.equal(seq.window.document.querySelector('#run-detail .rov-num[title]'), null, 'a sequential run');
    assert.equal(tileTime(seq.window), '3m 20s');
  } finally { seq.restore(); }
});

test('the finished run shows the engine\'s elapsed figure, same as the last live value', async () => {
  const c = await openClocked((t0) => ({ elapsedMs: 10_000, elapsedSince: t0, steps: running(2, t0, 20_000) }));
  try {
    const { window } = c;
    c.at(2000);
    assert.equal(rdHeadTime(window).textContent, '12s', 'the last live value');
    const done = running(2, null, 22_000).map((s) => ({ ...s, status: 'done' }));
    frame(c.ctx, { type: 'state', runId: R1, id: P1, status: 'done', elapsedMs: 12_000, elapsedSince: null, steps: done });
    await settle(window, 6);
    c.at(90_000);
    assert.equal(rdHeadTime(window).textContent, '12s', 'no jump at the end, and no tick after it');
    assert.equal(tileTime(window), '12s');
    assert.equal(window.document.querySelector('#run-detail .rov-num[title]'), null, 'the summed time (44s) is not shown');
    assert.equal(timeItem(window).querySelector(':scope > dd.rov-num-v').classList.contains('rov-time'), false, 'a finished Time does not tick');
  } finally { c.restore(); }
});

test('a live run whose state carries no elapsed figure still shows the summed time (fallback)', async () => {
  const c = await openClocked((t0) => ({ steps: running(2, t0) }));
  try {
    const { window } = c;
    assert.equal(rdHeadTime(window).textContent, '10s');
    assert.equal(tileTime(window), '10s');
    assert.equal(timeItem(window).hasAttribute('title'), false);
    c.at(1000);
    assert.equal(rdHeadTime(window).textContent, '12s', 'as before: the sum of the running steps');
    assert.equal(tileTime(window), '12s');
  } finally { c.restore(); }
});

// --- the header state line -------------------------------------------------

const stateLine = (window) => window.document.querySelector('#run-detail .rd-header > .run-state-line');
const questionHost = (window) => window.document.querySelector('#run-detail .rd-questions');

test('the state line sits under the title and says the state on every tab, and the reason; the card repeats none of it', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  await openGlance(ctx);
  const line = stateLine(window);
  assert.ok(line, 'the state line is a direct child of the header');
  assert.equal(line.previousElementSibling.className, 'rd-row1', 'right under the title row');
  for (const key of ['overview', 'task', 'diff', 'qa', 'logs', 'workflow']) {
    click(window, tabOf(window, key));
    await settle(window);
    assert.match(stateLine(window).dataset.text, /^Working( · .+)?$/, `${key}: the state line`);
    assert.equal(stateLine(window).closest('.rd-sec'), null, `${key}: outside the tab bodies`);
  }
  assert.equal(line.dataset.state, 'working');
  assert.ok(line.querySelector('.status-dot'), 'its own dot');
  assert.equal(window.document.querySelector('#run-detail .rd-glance .run-status'), null, 'the card has no status block (D6)');
  const step = line.querySelector('.run-state-step').textContent.replace(' · ', '');
  assert.ok(step, 'a working run names its step or stage');
  // A paused frame updates the line live; the line says the reason too (run 06, D6), the card says nothing.
  frame(ctx, { type: 'done', runId: R1, status: 'paused', reason: 'cost_pipeline' });
  await settle(window, 6);
  assert.equal(stateLine(window), line, 'the same node');
  assert.match(line.dataset.text, /^Paused( · .+)? · cost limit$/);
  assert.equal(window.document.querySelector('#run-detail .rd-glance .run-status'), null);
});

// Run page restyle 09 (C4, S17): the line under the title names the project and the start time (data-text keeps the
// state words only), and carries the run-kind chip (folder and no-project runs only); the strip has no Project cell.
test('run page restyle 09, C4: the state line\'s facts say the project and the start; a no-project run names none and wears its chip', async () => {
  const { whenLabel } = await import('../ui/public/runs-list.mjs');
  const ctx = await bootRunning();
  await openGlance(ctx);
  const line = stateLine(ctx.window);
  assert.equal(line.querySelector('.run-state-facts').textContent, ` · proj · started ${whenLabel('2026-08-19T10:00:00Z')}`);
  assert.doesNotMatch(line.dataset.text, /proj|started/, 'data-text keeps the state words only');
  assert.equal(line.querySelector('.run-state-chips').children.length, 0, 'a git run has no kind chip');
  const doc = ctx.window.document;
  assert.equal(doc.querySelector('#run-detail [data-fact="project"]'), null, 'no Project cell');
  assert.equal(doc.querySelector('#run-detail .rd-page-meta'), null);
  const np = await bootRunning();
  await openGlance(np, `running/${R1}`, { workMode: 'none', projectDir: '/h/.worca-cc/runs/abcd1234/work' });
  const npLine = stateLine(np.window);
  assert.equal(npLine.querySelector('.run-state-facts').textContent, ` · started ${whenLabel('2026-08-19T10:00:00Z')}`, 'no project named');
  assert.deepEqual([...npLine.querySelectorAll('.run-state-chips > .kind-chip')].map((c) => c.textContent), ['No project']);
  frame(np, { type: 'state', runId: R1, id: P1, status: 'running', workMode: 'none', totalCostUsd: 0.7 });   // a repaint
  await settle(np.window, 6);
  assert.equal(npLine.querySelectorAll('.run-state-chips > .kind-chip').length, 1, 'one chip after a repaint');
});

// Run page restyle 09 (D23, I15) and #1747: the question card above the tabs holds the view's one primary.
test('run page restyle 09, D23, #1747: the bar has no Answer while a question waits; Stop stays; the card holds the one primary', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx);
  frame(ctx, { type: 'question', runId: R1, ...clarify() });
  await settle(ctx.window, 6);
  assert.equal(rd.querySelector('.rd-questions').hidden, false, 'the question card shows');
  assert.equal(rd.querySelector('.rd-bar-end [data-model-action="answer"]'), null, 'no Answer in the bar');
  assert.deepEqual([...rd.querySelectorAll('.rd-actions [data-model-action="answer"]')].filter((b) => !b.closest('[hidden], .hidden')), [], 'no Answer among the actions either');
  assert.equal(!rd.querySelector('.rd-stop').closest('[hidden], .hidden'), true, 'Stop stays');
  const primaries = [...rd.querySelectorAll('.btn-primary')].filter((b) => !b.closest('[hidden]'));
  assert.equal(primaries.length, 1, primaries.map((b) => `${b.className}: ${b.textContent.trim()}`).join(' | '));
  assert.ok(primaries[0].closest('.rd-questions'), 'the card\'s own');
});

// U8 (moved from the removed run panel's view test): the only dotted graph wells are the Workflow tab's and the Live
// workflow card's.
test('U8: the only graph wells (dotted) are in the Workflow tab or the Live workflow card', async () => {
  const ctx = await bootRunning();
  const rd = await openGlance(ctx);
  click(ctx.window, rd.querySelector('.rd-tab[data-sec="workflow"]'));
  await settle(ctx.window, 6);
  const wells = [...rd.querySelectorAll('.run-flow-wrap')];
  assert.ok(wells.some((w) => w.closest('.rd-sec[data-sec="workflow"]')), 'the Workflow tab has its graph well');
  assert.ok(wells.some((w) => w.closest('.rwf')), 'the Live workflow card has its well');
  for (const w of wells) assert.ok(w.closest('.rd-sec[data-sec="workflow"], .rwf'), 'no dotted well outside the Workflow tab and the card');
});

test('the state line keeps focus across frames and jumps to the question', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  await openGlance(ctx);
  const line = stateLine(window);
  assert.equal(line.classList.contains('is-link'), false);
  assert.equal(line.getAttribute('role'), null);
  assert.equal(line.hasAttribute('tabindex'), false);
  frame(ctx, { type: 'question', runId: R1, ...clarify() });
  await settle(window, 6);
  assert.equal(line.classList.contains('is-link'), true);
  assert.equal(line.getAttribute('role'), 'button');
  assert.equal(line.getAttribute('tabindex'), '0');
  assert.match(line.getAttribute('aria-label'), /^Needs you( · .+)?\. Go to the questions$/, 'the name still says the state');
  assert.equal(line.getAttribute('aria-label'), `${line.dataset.text}. Go to the questions`);
  assert.doesNotMatch(line.getAttribute('aria-label'), /proj/, 'the name says the state, never the facts (I5)');
  const kids = [...line.children];
  line.focus();
  assert.equal(window.document.activeElement, line);
  frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', stepper: GLANCE_MANIFEST, steps: GLANCE_STEPS(), subAgents: [], totalCostUsd: 0.9 });
  await settle(window, 6);
  assert.deepEqual([...line.children], kids, 'a repaint never rebuilds the line');
  assert.equal(window.document.activeElement, line, 'and never drops its focus');
  // Click, Enter and Space all go to the question.
  let jumps = 0;
  window.Element.prototype.scrollIntoView = function () { if (questionHost(window).contains(this)) jumps += 1; };
  click(window, tabOf(window, 'logs'));
  await settle(window);
  click(window, line);
  assert.equal(jumps, 1, 'click');
  assert.ok(questionHost(window).contains(window.document.activeElement), 'focus lands in the question');
  for (const key of ['Enter', ' ']) {
    const ev = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    line.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.equal(jumps, 3, 'Enter and Space');
  // Answered: the line is plain text again.
  frame(ctx, { type: 'question-resolved', runId: R1, id: clarify().id });
  await settle(window, 6);
  assert.equal(line.classList.contains('is-link'), false);
  assert.equal(line.getAttribute('role'), null);
  assert.equal(line.hasAttribute('tabindex'), false);
  click(window, line);
  assert.equal(jumps, 3, 'no jump without a question');
});

test('the tour\'s card stop looks at the header state line first, then the card', async () => {
  const ctx = await bootRunning();
  await openGlance(ctx);
  const [card] = ctx.window.__np.gsRunPageHops('hi');
  assert.equal(card.target[0], '#run-detail .rd .rd-header .run-state-line');
  assert.equal(card.target[1], '#run-detail .rd .rd-glance .rov-lead');
  assert.ok(ctx.window.document.querySelector(card.target[0]), 'it resolves');
});

// Run page restyle plan 2 (T7): the "0s" fix. The harness writes a step's start as an epoch number (runningSince); the
// Now card's rows (run 08, form 3: two steps side by side) tick from it, each its own step's time (stepRunMs).
test('a Now row whose runningSince is an epoch number ticks', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const realNow = Date.now;
  const t0 = realNow();
  const steps = GLANCE_STEPS().map((s) => (s.runningSince ? { ...s, runningSince: t0 - 5000 } : s));
  const rd = await openGlance(ctx, `running/${R1}`, { steps });
  const vals = () => [...rd.querySelectorAll('.rov-now [data-step-time]')];
  assert.deepEqual(vals().map((v) => v.dataset.stepTime), ['n_impl', 'n_docs'], 'two steps in flight: two Now rows');
  Date.now = () => t0 + 65000;
  try {
    window.__np.timerTick();
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(vals().map((v) => v.textContent), ['1m 11s', '1m 11s'], 'each row counts up from its start (1s already spent)');
});

// The Actions tab's elapsed time (actions-view.mjs) is an epoch too, with a ticker of its own that floors: the run
// ticker must not become its second writer.
test('a tick leaves the Actions view\'s elapsed time alone', async () => {
  const ctx = await bootRunning();
  const { window } = ctx;
  const realNow = Date.now;
  const t0 = realNow();
  const steps = GLANCE_STEPS().map((s) => (s.runningSince ? { ...s, runningSince: t0 - 5000 } : s));
  const rd = await openGlance(ctx, `running/${R1}`, { steps });
  const span = window.document.createElement('span');
  span.className = 'act-elapsed';
  span.dataset.since = String(t0 - 3000);
  span.textContent = 'keep';
  rd.append(span);
  Date.now = () => t0 + 65000;
  try {
    window.__np.timerTick();
  } finally {
    Date.now = realNow;
  }
  assert.equal(span.textContent, 'keep');
  assert.equal(rd.querySelector('.rov-now [data-step-time]').textContent, '1m 11s', 'while the run\'s own rows tick');
});

// ── Run page restyle 11 (C9): the Memory tab — its rebuild keeps the open tab and the focus; its body ───────────────
const MEM_PROJECTS = [{ name: 'proj', key: KEY, path: PROJECT, exists: true }];
const memEntry = (over = {}) => ({ executionId: 'x:n_impl:1', nodeId: 'n_impl', agentKey: 'implementer', at: '2026-12-01T10:00:00Z',
  added: [], modified: [], deleted: [], rejected: [], failed: [], ...over });
const memOf = (...entries) => ({ changes: entries, totals: {} });
const memNotes = (...names) => memOf(memEntry({ added: names.map((name) => ({ scope: 'global', name })) }));
const memFrame = (ctx, memory, over = {}) => frame(ctx, { type: 'state', runId: R1, id: P1, status: 'running', memory, ...over });
const rdTabKeys = (window) => [...window.document.querySelectorAll('#run-detail .rd-tab')].map((b) => b.dataset.sec);
const memRows = (window) => [...secOf(window, 'memory').querySelectorAll('.rmem-list > li > .rmem-row')];
/** The shared app read /api/projects once, at its first boot (no store keys): a projects-changed frame reads them again. */
async function withKeyedProjects(ctx) { frame(ctx, { type: 'projects-changed' }); await settle(ctx.window, 6); }
/** Back to the file's projects (no keys), so later tests see the app as they always did. */
async function unkeyProjects(ctx) { ctx.box.projects = [{ name: 'proj', path: PROJECT, exists: true }]; await withKeyedProjects(ctx); }

test('C9: a state frame with memory adds the Memory tab after Artifacts, with its count; its body lists one row per note', async () => {
  await checkRows([
    { name: 'the tab, its place, count, icon and level; the body\'s card, count line and rows; a project row links with the store key', run: async () => {
      const ctx = await bootRunning({ projects: MEM_PROJECTS });
      await withKeyedProjects(ctx);
      await openRun(ctx);
      const { window } = ctx;
      assert.equal(tabOf(window, 'memory'), null, 'no memory yet: no tab');
      memFrame(ctx, memOf(memEntry({ added: [{ scope: 'global', name: 'testing' }], modified: [{ scope: 'project', name: 'conv' }],
        rejected: [{ scope: 'global', name: 'huge', reason: 'over the 32768-byte cap' }] })));
      await settle(window);
      const keys = rdTabKeys(window);
      assert.equal(keys[keys.indexOf('artifacts') + 1], 'memory', keys.join());
      const btn = tabOf(window, 'memory');
      assert.equal(btn.querySelector('.rd-tab-badge').textContent, '2', 'the refused write is listed but not counted');
      assert.equal(btn.dataset.minLevel, 'advanced');
      assert.ok(btn.querySelector('svg'), 'the brain icon');
      assert.match(btn.textContent, /Memory/);
      openTab(window, btn);
      await settle(window);
      const card = secOf(window, 'memory').querySelector(':scope > .rov-card.rmem');
      assert.ok(card, 'one card, the plan 2 shell');
      assert.equal(card.querySelector(':scope > header.rov-card-head > h2.rov-title').textContent, 'Memory changes');
      assert.equal(card.querySelector(':scope > header.rov-card-head > span.rov-count').textContent, '2 notes written by this run · 1 refused');
      const rows = memRows(window);
      assert.deepEqual(rows.map((a) => [a.tagName, a.getAttribute('href'), a.querySelector('.rmem-path').textContent, a.querySelector('.rmem-state')?.textContent ?? null,
        a.querySelector('.rmem-agent').textContent]), [
        ['A', '#settings/memory/testing', 'global/testing.md', null, 'implementer'],
        ['A', `#projects/${KEY}/memory/conv`, 'project/conv.md', 'updated', 'implementer'],
        ['A', '#settings/memory/huge', 'global/huge.md', 'refused', 'implementer'],
      ]);
      assert.ok(rows.every((a) => a.classList.contains('row-btn')), 'the product\'s row button');
      assert.equal(rows[0].querySelector('.rmem-path').title, 'global/testing.md');
      assert.deepEqual(rows.map((a) => a.querySelector('.rmem-state')?.classList.contains('is-bad') ?? null), [null, false, true]);
      assert.equal(rows[2].querySelector('.rmem-state').title, 'over the 32768-byte cap');
      assert.equal(rows[1].dataset.key, '0 mod project/conv.md');
      await unkeyProjects(ctx);
    } },
    { name: 'at Simple the Memory button is built, tagged Advanced (a level-hidden tab keeps its button)', run: async () => {
      const ctx = await bootRunning();
      ctx.window.document.documentElement.dataset.level = 'simple';
      await openRun(ctx);
      memFrame(ctx, memNotes('a'));
      await settle(ctx.window);
      assert.equal(tabOf(ctx.window, 'memory')?.dataset.minLevel, 'advanced');
    } },
    { name: 'a run whose only memory events are a refused and a failed write gets no tab, also when the bar is rebuilt for another reason', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const refused = memOf(memEntry({ rejected: [{ scope: 'global', name: 'huge', reason: 'big' }], failed: [{ scope: 'project', name: 'trap', reason: 'refused' }] }));
      memFrame(ctx, refused);
      await settle(ctx.window);
      assert.equal(tabOf(ctx.window, 'memory'), null);
      memFrame(ctx, refused, { sessionHosts: { s1: {} } });   // a session: the bar is rebuilt
      await settle(ctx.window);
      assert.ok(tabOf(ctx.window, 'sessions'), 'precondition: rebuilt');
      assert.equal(tabOf(ctx.window, 'memory'), null, 'the tab is for changes only');
    } },
    { name: 'a finished run no frame described (hello only, no saved row yet) reads its saved detail; a frame\'s memory, null too, is the truth', run: async () => {
      const ctx = await bootRunning();
      ctx.box.runData = { state: { id: P1, status: 'done', steps: [] }, memory: memNotes('a') };
      frame(ctx, { type: 'hello', runs: [live(R1, { pipelineId: P1, status: 'done' })] });
      await settle(ctx.window, 4);
      go(ctx.window, `running/${R1}`);
      await settle(ctx.window, 8);
      assert.equal(tabOf(ctx.window, 'memory')?.querySelector('.rd-tab-badge').textContent, '1', 'from the saved detail');
      memFrame(ctx, null, { status: 'done' });
      await settle(ctx.window, 6);
      assert.equal(tabOf(ctx.window, 'memory'), null, 'the harness says nothing changed');
    } },
    { name: 'a saved detail whose memory is only in results.json: the tab and its rows', run: async () => {
      const ctx = await bootRunning();
      ctx.box.runData = { state: { id: P1, status: 'done', steps: [] }, results: { memory: memNotes('a', 'b') } };
      frame(ctx, { type: 'hello', runs: [live(R1, { pipelineId: P1, status: 'done' })] });
      await settle(ctx.window, 4);
      go(ctx.window, `running/${R1}/details/memory`);
      await settle(ctx.window, 8);
      assert.equal(tabOf(ctx.window, 'memory')?.querySelector('.rd-tab-badge').textContent, '2');
      assert.deepEqual(memRows(ctx.window).map((a) => a.getAttribute('href')), ['#settings/memory/a', '#settings/memory/b']);
    } },
  ]);
});

test('C9 review focus 1: the first note lands while the person reads another tab — one rebuild, the open tab stays, the focus goes back', async () => {
  await checkRows([
    { name: 'Logs open, its button focused: the first memory frame keeps Logs open and focused and adds Memory; a second does not rebuild', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      tabOf(window, 'logs').focus();
      memFrame(ctx, memNotes('a'));
      await settle(window);
      assert.ok(tabOf(window, 'memory'), 'Memory was added');
      assert.ok(tabOf(window, 'logs').classList.contains('active'), 'Logs stays open');
      assert.equal(window.document.activeElement, tabOf(window, 'logs'), 'the focus is on the new Logs button');
      const logs = tabOf(window, 'logs');
      memFrame(ctx, memNotes('a', 'b'));
      await settle(window);
      assert.equal(tabOf(window, 'logs'), logs, 'the same button: no second rebuild');
      assert.equal(tabOf(window, 'memory').querySelector('.rd-tab-badge').textContent, '2', 'the count follows');
    } },
    { name: 'a focused tab that is not the open one (Task, Logs open): its new button gets the focus', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      tabOf(window, 'task').focus();
      memFrame(ctx, memNotes('a'));
      await settle(window);
      assert.ok(tabOf(window, 'memory') && tabOf(window, 'logs').classList.contains('active'));
      assert.equal(window.document.activeElement, tabOf(window, 'task'));
    } },
    { name: 'Overview open, a button in the run card focused: the first memory frame leaves the focus on that button', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      click(window, tabOf(window, 'overview'));
      await settle(window);
      const btn = [...secOf(window, 'overview').querySelectorAll('.rd-glance button')].find((b) => !b.disabled);
      assert.ok(btn, 'a button in the card');
      btn.focus();
      assert.equal(window.document.activeElement, btn, 'precondition');
      memFrame(ctx, memNotes('a'));
      await settle(window);
      assert.ok(tabOf(window, 'memory') && tabOf(window, 'overview').classList.contains('active'));
      assert.ok(btn.isConnected, 'the card was re-adopted');
      assert.equal(window.document.activeElement, btn);
    } },
    { name: 'the focus in the open body (the Logs filter): it lands on the open tab\'s button, never <body>', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      const inner = secOf(window, 'logs').querySelector('input, button, select');
      assert.ok(inner, 'a control in the Logs body');
      inner.focus();
      memFrame(ctx, memNotes('a'));
      await settle(window);
      assert.equal(window.document.activeElement, tabOf(window, 'logs'));
    } },
    { name: 'the focus outside the bar and the body is left alone', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx);
      const { window } = ctx;
      const outside = window.document.createElement('button');
      window.document.body.appendChild(outside);
      outside.focus();
      memFrame(ctx, memNotes('a'));
      await settle(window);
      assert.equal(window.document.activeElement, outside);
      outside.remove();
    } },
    { name: 'a run without a project (workMode none) with Logs open: the memory frame keeps Logs', run: async () => {
      const ctx = await bootRunning();
      await openRun(ctx, { workMode: 'none' });
      const { window } = ctx;
      assert.ok(tabOf(window, 'logs').classList.contains('active'), 'precondition: the route opened Logs');
      memFrame(ctx, memNotes('a'), { workMode: 'none' });
      await settle(window);
      assert.ok(tabOf(window, 'memory'));
      assert.ok(tabOf(window, 'logs').classList.contains('active'), 'not Artifacts: the mode did not turn none on this rebuild');
    } },
  ]);
});

test('C9: the open Memory body repaints only when its rows change, keeps the focused row, and links a project row on the first frame after the projects load', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const ctx = await bootRunning({ projects: held });
  frame(ctx, { type: 'projects-changed' });   // its read waits on `held`
  await openRun(ctx);
  const { window } = ctx;
  memFrame(ctx, memOf(memEntry({ added: [{ scope: 'global', name: 'a' }, { scope: 'project', name: 'p' }] })));
  await settle(window);
  openTab(window, tabOf(window, 'memory'));
  await settle(window);
  assert.deepEqual(memRows(window).map((r) => r.tagName), ['A', 'DIV'], 'the project row before the projects load: no link');
  const list = secOf(window, 'memory').querySelector('.rmem-list');
  const first = memRows(window)[0];
  first.focus();
  memFrame(ctx, memOf(memEntry({ added: [{ scope: 'global', name: 'a' }, { scope: 'project', name: 'p' }] })));
  await settle(window);
  assert.equal(secOf(window, 'memory').querySelector('.rmem-list'), list, 'the same rows: the list is left as it was');
  assert.equal(memRows(window)[0], first, 'and its rows');
  memFrame(ctx, memOf(memEntry({ added: [{ scope: 'global', name: 'a' }, { scope: 'project', name: 'p' }] }), memEntry({ nodeId: 'n_rev', agentKey: 'reviewer', modified: [{ scope: 'global', name: 'a' }] })));
  await settle(window);
  assert.equal(memRows(window).length, 3, 'a row was added');
  assert.equal(window.document.activeElement?.dataset?.key, '0 add global/a.md', 'the focused row keeps the focus');
  assert.equal(tabOf(window, 'memory').querySelector('.rd-tab-badge').textContent, '3');
  release(MEM_PROJECTS);
  await settle(window, 6);
  assert.equal(memRows(window)[1].tagName, 'DIV', 'precondition: no frame yet since the projects loaded');
  memFrame(ctx, memOf(memEntry({ added: [{ scope: 'global', name: 'a' }, { scope: 'project', name: 'p' }] }), memEntry({ nodeId: 'n_rev', agentKey: 'reviewer', modified: [{ scope: 'global', name: 'a' }] })));
  await settle(window);
  assert.equal(memRows(window)[1].getAttribute('href'), `#projects/${KEY}/memory/p`, 'the store key landed: the row links');
  await unkeyProjects(ctx);
});

// The deep link to …/details/memory before the hello is in test/ui-run-tabs-more.test.mjs: this file's shared app is always
// hello-seeded, so an unknown run's link is bounced to #runs.

test('C9: a finished run with Memory open hands over to its saved run on …/details/memory, Memory open', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  memFrame(ctx, memNotes('a'));
  await settle(window);
  click(window, tabOf(window, 'memory'));
  await settle(window);
  assert.equal(window.location.hash, `#running/${R1}/details/memory`);
  ctx.box.detail = { id: P1, body: { state: { id: P1, status: 'done', steps: [] }, results: null, artifacts: [], memory: memNotes('a') } };
  ctx.box.rows = [HISTORY_ROW, { ...HISTORY_ROW, id: P1, status: 'done' }];
  frame(ctx, { type: 'done', runId: R1, status: 'done' });
  await settle(window, 10);
  assert.equal(window.location.hash, `#history/${KEY}/${P1}/details/memory`);
  assert.ok(window.document.querySelector('#hist-detail .hd-tab[data-sec="memory"]')?.classList.contains('active'), 'the saved Memory tab is open');
  assert.equal(window.document.querySelectorAll('#hist-detail .hd-sec[data-sec="memory"] .rmem-row').length, 1);
});

test('C9: Q&A counts the questions while they wait, in amber (is-attn); a rebuilt bar keeps the mark; answered, the count goes', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  const qa = () => tabOf(window, 'qa').querySelector('.rd-tab-badge');
  assert.equal(qa(), null, 'no question, no count');
  frame(ctx, { type: 'question', runId: R1, ...clarify() });
  await settle(window);
  assert.equal(qa()?.textContent, '2', 'two questions wait');
  assert.equal(qa().classList.contains('is-attn'), true);
  memFrame(ctx, memNotes('a'));
  await settle(window);
  assert.ok(tabOf(window, 'memory'), 'precondition: the bar was rebuilt');
  assert.equal(qa()?.classList.contains('is-attn'), true, 'the rebuilt bar keeps the mark');
  assert.equal(tabOf(window, 'memory').querySelector('.rd-tab-badge').classList.contains('is-attn'), false, 'only Q&A');
  frame(ctx, { type: 'question-resolved', runId: R1, id: 'q1' });
  await settle(window);
  assert.equal(qa(), null, 'answered: the resolve frame alone takes the count away');
});

test('C9: a gate question counts its issues on Q&A, in amber', async () => {
  const ctx = await bootRunning();
  await openRun(ctx);
  const { window } = ctx;
  frame(ctx, { type: 'question', runId: R1, id: 'g1', kind: 'gate', issues: [{ severity: 'major', title: 'Missing test', detail: 'x' }, { severity: 'critical', title: 'Bug', detail: 'y' }, { severity: 'major', title: 'Docs', detail: 'z' }] });
  await settle(window);
  const badge = tabOf(window, 'qa').querySelector('.rd-tab-badge');
  assert.equal(badge?.textContent, '3');
  assert.ok(badge.classList.contains('is-attn'));
});
