// test/ui-run-line-page.test.mjs — run page restyle, run 04 (plan 1 slice 5): the one-line status bar on both run
// screens. The live screen (`#running/<id>`, `.rd`) and the saved one (`#history/<key>/<id>`, `.hd`) paint the line
// from paintRunHead into the Progress card's `.rov-lead > .rov-line`; the old stage bar sits under it (`.rov-oldbar`), hidden while
// the line has steps (R1, D23), and the Details strip's Sandbox cell says where the agents run (run 08, C9). One app for the whole file: the line cache lives as
// long, so every saved case has its own pipeline id and every live case `app.uid('p')`.
// jsdom has no ResizeObserver and no layout: the bar's width is 0. Cases read classes, attributes, counts and text.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { runPageOn, helloRun } from './helpers/run-page-boot.mjs';
import { detailOn, historyFetch, ok, KEY, ROW, DETAIL } from './helpers/history-detail-boot.mjs';
import { at, moment, pipeline } from './helpers/run-line-fixtures.mjs';

const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: historyFetch() });
const openRunPage = runPageOn(app);
const openSavedPage = detailOn(app).detail;

// Registered after the helper's before(): every case ends with no page error.
const errors = [];
before(() => { app.window.addEventListener('error', (e) => { errors.push(e.message); }); });
const noErrors = () => assert.deepEqual(errors.splice(0), []);

const PROJECT = '/tmp/p';
/** The card's line host: the Progress card's `.rov-line`, under its head row. */
const lineHost = (screen) => screen.querySelector('.rov-lead > .rov-line');
const failedCut = (over = {}) => at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [], ...over });

/** A live screen: no History row (a finished run would hand off to the saved screen), `runData` the saved states.
 *  `rows`: History rows that are still live (no hand-off while a row is). */
async function openLive({ runData = {}, hold = null, rows = [] } = {}) {
  return openRunPage({
    fetchHandler: (url) => {
      if (url.endsWith('/api/history')) return ok({ pipelines: rows.map((x) => ({ ...x })), ghAvailable: false });
      const m = /^\/api\/runs\/([^/?]+)\?/.exec(url);
      if (m && runData[m[1]]) return hold && hold.pid === m[1] ? hold.gate.then(() => ok(runData[m[1]])) : ok(runData[m[1]]);
      return null;
    },
  });
}

test('rdGlanceRun: the copy takes the saved facts and no decor cache', async () => {
  const pid = app.uid('p');
  const runId = app.uid('r');
  const savedState = { ...failedCut({ progressFacts: { tasks: { n_implementer: 8 } } }),
    tokens: { 'n_reviewer.review': { firedAt: 1 } }, warnings: [{ kind: 'note', message: 'a warning' }],
    scopeNotices: [{ scope: 'project', text: 'a notice' }] };
  const pid2 = app.uid('p');
  const runId2 = app.uid('r');
  const ctx = await openLive({ runData: { [pid]: { state: savedState }, [pid2]: { state: savedState } } });
  helloRun(ctx, { runId, pipelineId: pid, status: 'error', stepper: savedState.stepper });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  const np = ctx.window.__np;
  const run = np.getRun(runId);
  assert.ok(run._rdData && run._rdData.data && run._rdData.data.state, 'the saved state landed');
  assert.ok('_decorCache' in run && '_progressMemo' in run, 'the live run was painted');
  // A run seen only through hello has had no frame: give it a generation, as a frame would.
  run._decorSeq = (run._decorSeq || 0) + 3;
  const copy = np.rdGlanceRun(run);
  assert.notEqual(copy, run);
  const facts = (x) => ({ progressFacts: x.progressFacts, wireDeliveries: x.wireDeliveries, tokens: x.tokens,
    warnings: x.warnings, scopeNotices: x.scopeNotices });
  assert.deepEqual(facts(copy), facts(savedState));
  assert.equal('_decorCache' in copy, false);
  assert.equal('_progressMemo' in copy, false);
  assert.equal(copy._decorSeq, run._decorSeq);

  // A run whose ledger rows came by frame is its own glance run, even once its saved state has landed.
  helloRun(ctx, { runId: runId2, pipelineId: pid2 });
  ctx.dispatch({ type: 'state', runId: runId2, id: pid2, ...savedState });
  ctx.go(`running/${runId2}`);
  await ctx.settle(8);
  const run2 = np.getRun(runId2);
  assert.ok(run2._rdData && run2._rdData.data && run2._rdData.data.state, 'its saved state landed too');
  assert.equal(np.rdGlanceRun(run2), run2);
  noErrors();
});

// ── the live screen ─────────────────────────────────────────────────────────────────────────────────────────────────
const liveScreen = () => app.document.querySelector('#run-detail');
const savedScreen = () => app.document.querySelector('#hist-detail');
const bubbleName = (screen) => screen.querySelector('.rov-lead > .rov-line .rl-pill.is-cur .rl-nm')?.textContent ?? null;
const bubbles = (screen) => screen.querySelectorAll('.rov-lead > .rov-line .rl-pill.is-cur').length;
const toneOf = (screen) => screen.querySelector('.rov-lead > .rov-line .rl[data-tone]')?.dataset.tone ?? null;
const cells = (screen) => screen.querySelectorAll('.rov-lead > .rov-line .rl-pill.is-cur .rl-cell').length;
const stepTexts = (screen) => [...screen.querySelectorAll('.rov-lead > .rov-line .rl-steps li')].map((li) => li.textContent);
const oldBar = (screen) => screen.querySelector('.rd-sheet.rov > .rov-lead > .rov-oldbar');   // R1 (D23)
const clarify = () => ({ id: 'q1', kind: 'clarify', questions: [{ id: 'q1a', question: 'Which auth flow?', options: ['OAuth', 'Magic link', ''] }] });

/** Hello a running run, send its state frame, open its live screen. */
async function live(state) {
  const pid = app.uid('p');
  const runId = app.uid('r');
  const ctx = await openLive();
  helloRun(ctx, { runId, pipelineId: pid });
  ctx.dispatch({ type: 'state', runId, id: pid, ...state });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  return { ctx, runId, pid, screen: liveScreen() };
}

test('live: the line leads the run card, the old bar is hidden and takes no focus', async () => {
  const { screen } = await live(moment(3));
  const slot = lineHost(screen);
  assert.ok(slot, 'the card has its slot');
  assert.equal(slot.hidden, false);
  assert.ok(slot.previousElementSibling.matches('.rov-head'), 'under the Progress card\'s head row');
  assert.ok(slot.parentElement.matches('.rov-lead'));
  assert.ok(slot.querySelector(':scope > .rl'), 'the line is painted into it');
  const head = screen.querySelector('.rd-sheet-main > .rd-sheet-head');
  assert.ok(head.nextElementSibling.matches('.rd-route'), 'the route still follows the head (I8)');
  assert.equal(head.querySelector('.run-status'), null, 'the head has no status block (D6)');
  assert.equal(oldBar(screen).hidden, true, 'the old bar is hidden by attribute');
  assert.equal(oldBar(screen).hasAttribute('tabindex'), false, 'nothing in the bar takes focus');
  assert.equal(bubbleName(screen), 'Implementation');
  const labelled = screen.querySelectorAll('[aria-label="Run progress"]');
  assert.equal(labelled.length, 1, 'one element is the run\'s progress');
  assert.ok(labelled[0].matches('.rl[role="group"]'));
  noErrors();
});

test('live: a failed and a finished run keep the bar', async () => {
  const failed = await live(failedCut());
  assert.equal(lineHost(failed.screen).hidden, false);
  assert.equal(toneOf(failed.screen), 'failed');
  assert.equal(bubbles(failed.screen), 1);
  assert.equal(bubbleName(failed.screen), 'Implementation');
  const done = await live(moment(7));
  assert.equal(lineHost(done.screen).hidden, false);
  assert.equal(toneOf(done.screen), 'done');
  assert.equal(bubbles(done.screen), 0, 'a finished line has no bubble');
  noErrors();
});

test('live: a question turns the line to asking', async () => {
  const { ctx, runId, screen } = await live(moment(3));
  assert.equal(toneOf(screen), 'running');
  ctx.dispatch({ type: 'question', runId, ...clarify() });
  await ctx.settle(6);
  assert.equal(toneOf(screen), 'asking');
  noErrors();
});

// ── the saved screen ────────────────────────────────────────────────────────────────────────────────────────────────
/** A saved run of its own pipeline id: its History row, its detail arm and its route. */
async function saved(state, row = {}, { before: beforeRoute = null } = {}) {
  const pid = app.uid('p');
  const url = `/api/history/${KEY}/${pid}`;
  const detail = { ...DETAIL, state: { ...DETAIL.state, id: pid, ...state } };
  const rec = { ...ROW, id: pid, status: state.status, ...row };
  const ctx = await openSavedPage({ rows: [rec], detail, arms: (u) => (u.split('?')[0].endsWith(url) ? ok(detail) : null) });
  if (beforeRoute) beforeRoute(pid);
  app.go(`history/${KEY}/${pid}/details/overview`);
  await app.settle(10);
  /** History's row changes (a pull request opens, merges) while the page is open. */
  const rowLands = async (over) => {
    ctx.box.rows = [{ ...rec, ...over }];
    app.dispatch({ type: 'pipelines-changed' });
    await app.settle(10);
  };
  return { pid, screen: savedScreen(), rowLands };
}
const pausedCut = (id, over = {}) => at(pipeline(), id, { row: 'paused', status: 'paused', active: [], ...over });

test('saved: a paused run draws its task cells from the saved facts, a merged one reads merged', async () => {
  const facts = await saved(pausedCut('x:n_implementer:1:p1t3', { progressFacts: { tasks: { n_implementer: 8 } } }));
  assert.equal(lineHost(facts.screen).hidden, false);
  assert.equal(toneOf(facts.screen), 'paused');
  assert.equal(bubbleName(facts.screen), 'Implementation');
  assert.equal(cells(facts.screen), 8, 'the saved task count');
  const seen = await saved(pausedCut('x:n_implementer:1:p1t3'));
  assert.equal(cells(seen.screen), 3, 'no saved count: the tasks the ledger has seen');
  const merged = await saved(moment(7), { status: 'done', pr: { state: 'MERGED', url: 'https://github.com/o/r/pull/5', number: 5 } });
  assert.equal(toneOf(merged.screen), 'merged');
  assert.equal(bubbles(merged.screen), 0);
  noErrors();
});

test('saved: a pull request that lands after the page re-colours the line, and the bubble stays gone', async () => {
  const { screen, rowLands } = await saved(moment(7), { status: 'done' });
  assert.equal(toneOf(screen), 'done', 'finished, no pull request: ink');
  const pr = { url: 'https://github.com/o/r/pull/7', number: 7 };
  await rowLands({ pr: { ...pr, state: 'OPEN' } });
  assert.equal(toneOf(screen), 'review', 'the pull request opened: green');
  assert.equal(bubbles(screen), 0);
  await rowLands({ pr: { ...pr, state: 'MERGED' } });
  assert.equal(toneOf(screen), 'merged');
  assert.equal(bubbles(screen), 0);
  noErrors();
});

test('saved: an old saved run opens with rounds and no send-backs', async () => {
  const old = pausedCut('x:n_implementer:2');
  for (const r of old.steps) delete r.trigger;
  delete old.progressFacts;
  delete old.wireDeliveries;
  const { screen } = await saved(old);
  assert.equal(bubbleName(screen), 'Implementation');
  const rc = screen.querySelector('.rov-lead > .rov-line .rl-pill.is-cur .rl-rc');
  assert.equal(rc.hidden, false, 'the round chip shows');
  assert.equal(rc.querySelector('.rl-rn').textContent, '2');
  assert.equal(screen.querySelectorAll('.rov-lead > .rov-line .rl-pill.is-park').length, 0, 'nothing waits under the line');
  assert.equal(screen.querySelectorAll('.rov-lead > .rov-line .rl-dot.is-held').length, 0);
  assert.equal(screen.querySelector('.rov-lead > .rov-line .rl-arrow.is-on'), null, 'no send-back');
  // The same save with its triggers draws the send-back, so the case above is not vacuous.
  const kept = await saved(pausedCut('x:n_implementer:2'));
  assert.ok(kept.screen.querySelector('.rov-lead > .rov-line .rl-arrow.is-on'), 'triggers kept: the arrow');
  // The loop counts saved with the run (C3) tell its last allowed round.
  const third = await saved(pausedCut('x:n_implementer:3'));
  assert.equal(third.screen.querySelector('.rov-lead > .rov-line .rl-pill.is-cur .rl-rn').textContent, '3 · last');
  noErrors();
});

test('a line with no steps keeps the old bar (a v1 manifest, an Auto run choosing its workflow)', async () => {
  const v1 = { version: 1, steps: [{ label: 'Plan', nodes: [{ id: 'a', label: 'Planner' }] }, { label: 'Build', nodes: [{ id: 'b', label: 'Implementer' }] }] };
  const rows = [{ executionId: 'x:a:1', nodeId: 'a', status: 'done' }, { executionId: 'x:b:1', nodeId: 'b', status: 'paused' }];
  const old = await saved({ status: 'paused', stepper: v1, steps: rows });
  assert.equal(lineHost(old.screen).hidden, true, 'no steps: the slot stays hidden');
  assert.equal(oldBar(old.screen).hidden, false, 'the old bar shows');
  const sl = old.screen.querySelector('.run-state-line');
  assert.equal(sl.dataset.text, 'Paused', 'the state line as today (a v1 manifest has no graph: no stage either)');
  assert.equal(oldBar(old.screen).hasAttribute('tabindex'), false, 'the saved page\'s bar never had a focus stop');
  // A real manifest carries its bookend cells, and the client swaps a run's stepper only when that cell list changes
  // (manifestSig), so the workflow Auto chooses below replaces this one.
  const choosing = { version: 2, graph: { nodes: [], wires: [] }, auto: { status: 'deciding' },
    steps: [{ kind: 'preflight', nodes: [{ id: 'preflight', label: 'Preflight' }] }, { kind: 'done', nodes: [{ id: 'done', label: 'Done' }] }] };
  const deciding = await live({ status: 'running', stepper: choosing, steps: [], active: [] });
  assert.equal(lineHost(deciding.screen).hidden, true);
  assert.equal(oldBar(deciding.screen).hidden, false, 'Auto while it chooses keeps "Plan · choosing the workflow"');
  assert.equal(deciding.screen.querySelector('.run-state-line').dataset.text, 'Starting', 'its state line as today');
  // Paused while it chooses, its state line keeps the stage (no step to stand in for it).
  deciding.ctx.dispatch({ type: 'state', runId: deciding.runId, id: deciding.pid, status: 'paused', stepper: choosing,
    steps: [], active: [] });
  await deciding.ctx.settle(6);
  assert.equal(deciding.screen.querySelector('.run-state-line').dataset.text, 'Paused · Plan');
  const bar = oldBar(deciding.screen);
  assert.equal(bar.hidden, false);
  // While it shows, the live page's old bar keeps its focus stop (it opens the Advanced breakdown from the keyboard)
  // and is the page's one "Run progress".
  assert.equal(bar.getAttribute('tabindex'), '0', 'the old bar keeps its focus stop');
  assert.equal(bar.getAttribute('aria-label'), 'Run progress');
  assert.equal(deciding.screen.querySelectorAll('[aria-label="Run progress"]').length, 1);
  // The workflow chosen, the line takes over: the old bar is hidden and gives up the stop and the name.
  deciding.ctx.dispatch({ type: 'state', runId: deciding.runId, id: deciding.pid, ...moment(3) });
  await deciding.ctx.settle(6);
  assert.equal(lineHost(deciding.screen).hidden, false);
  assert.equal(bar.hidden, true);
  assert.equal(bar.hasAttribute('tabindex'), false, 'nothing in the bar takes focus once the line shows');
  assert.equal(bar.hasAttribute('aria-label'), false);
  const named = deciding.screen.querySelectorAll('[aria-label="Run progress"]');
  assert.equal(named.length, 1);
  assert.ok(named[0].matches('.rl[role="group"]'));
  noErrors();
});

test('a failed run seen only through hello draws its saved ledger once it lands', async () => {
  const pid = app.uid('p');
  const runId = app.uid('r');
  const state = failedCut({ progressFacts: { tasks: { n_implementer: 8 } } });
  let release;
  const gate = new Promise((r) => { release = r; });
  const ctx = await openLive({ runData: { [pid]: { state } }, hold: { pid, gate } });
  helloRun(ctx, { runId, pipelineId: pid, projectDir: PROJECT, status: 'error', stepper: state.stepper });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  const screen = liveScreen();
  assert.equal(screen.querySelectorAll('.rov-lead > .rov-line .rl-dot').length, 4, 'one dot per step');
  assert.equal(bubbles(screen), 0);
  assert.ok(stepTexts(screen).every((t) => t.endsWith(' · not reached')), stepTexts(screen).join(' | '));
  release();
  await ctx.settle(8);
  assert.equal(toneOf(screen), 'failed');
  assert.equal(bubbleName(screen), 'Implementation');
  assert.equal(cells(screen), 8);
  assert.deepEqual(stepTexts(screen).map((t) => t.split(' · ').at(-1)), ['done', 'done', 'failed', 'not reached']);
  noErrors();
});

test('the same run on the saved screen draws the saved ledger, not the hello\'d run\'s', async () => {
  const state = failedCut({ progressFacts: { tasks: { n_implementer: 8 } } });
  const { screen } = await saved(state, { status: 'error' }, {
    before: (pid) => helloRun(app, { runId: app.uid('r'), pipelineId: pid, projectDir: PROJECT, status: 'error', stepper: state.stepper }),
  });
  assert.equal(toneOf(screen), 'failed');
  assert.equal(bubbleName(screen), 'Implementation');
  assert.equal(cells(screen), 8);
  noErrors();
});

test('the state line names the step where it named the stage', async () => {
  const { screen } = await live(at(pipeline(), 'x:n_implementer:1:p1t3', { row: 'paused', status: 'paused', active: [] }));
  const sl = screen.querySelector('.rd-header .run-state-line');
  // Exact: "Review Implementation" contains a stage word.
  assert.equal(sl.dataset.text, 'Paused · Implementation');
  noErrors();
});

test('the Sandbox cell says where the agents run, on both screens (C9)', async () => {
  // The first paint of the page already writes the cell (paintRdStatus); the card has no exec line under a status block.
  const pid = app.uid('p');
  const runId = app.uid('r');
  const ctx = await openLive();
  helloRun(ctx, { runId, pipelineId: pid });
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3) });
  ctx.go(`running/${runId}`);
  const cell = (screen) => screen.querySelector('.rd-sheet.rov > .rov-strip > .rd-kv-row[data-fact="sandbox"]');
  assert.equal(cell(liveScreen()).hidden, true, 'a Local run has no cell, from the first paint (#1805)');
  await ctx.settle(8);
  const screen = liveScreen();
  const dd = cell(screen).querySelector(':scope > .rd-kv-v');
  assert.equal(cell(screen).querySelector('.rd-kv-k').textContent, 'Sandbox');
  assert.equal(cell(screen).hidden, true, 'a Local run says nothing: New run said it');
  assert.equal(dd.textContent, '');
  assert.equal(screen.querySelector('.rd-exec-line'), null, 'no exec line');
  assert.equal(screen.querySelector('.rd-sheet-head').classList.contains('has-exec'), false);
  // A sandboxed run waiting for its slot: the segment's words, no link.
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3), execEnv: 'docker', execEnvWaiting: true });
  await ctx.settle(6);
  assert.equal(cell(screen).hidden, false, 'a sandboxed run shows the cell');
  assert.equal(dd.textContent, 'Waiting for a docker slot');
  assert.equal(dd.querySelector('a'), null);
  // A finished run whose work did not merge back: How to merge moves into the route, so the Where head goes bare; the
  // Sandbox cell is the strip's, whatever the head does.
  const nmPid = app.uid('p');
  const nmRun = app.uid('r');
  const nmRow = { ...ROW, id: nmPid, projectDir: PROJECT, status: 'done', live: true, survived: true, branch: 'worca-cc/nm', sourceBranch: 'main',
    pr: null, sameAsSource: true, mergeBack: { merged: false, members: [{ projectKey: KEY, source: 'main', branch: 'worca-cc/nm', merged: false,
      kind: 'dirty', reason: 'main is checked out with 2 uncommitted change(s)' }] } };
  const nm = await openLive({ rows: [nmRow] });
  helloRun(nm, { runId: nmRun, pipelineId: nmPid, projectDir: PROJECT });
  nm.dispatch({ type: 'state', runId: nmRun, id: nmPid, ...moment(7), status: 'done', execEnv: 'docker' });
  nm.go(`running/${nmRun}`);
  await nm.settle(10);
  const nmScreen = liveScreen();
  assert.equal(nmScreen.querySelector('.rd-header > .run-state-line').dataset.text, 'Needs you · not merged back into main');
  assert.ok(nmScreen.querySelector('.rd-route [data-head="how-to-merge"]'), 'How to merge moved into the route');
  assert.equal(nmScreen.querySelector('.rd-sheet-head').classList.contains('is-bare'), true, 'the head has nothing left');
  assert.equal(cell(nmScreen).hidden, false);
  // The saved page says it from the saved state, and nothing for a Local run.
  const old = await saved({ status: 'done', execEnv: 'docker' });
  assert.equal(cell(old.screen).hidden, false);
  assert.equal(cell(old.screen).querySelector('.rd-kv-v').textContent, 'Docker');
  const local = await saved({ status: 'done' });
  assert.equal(cell(local.screen).hidden, true, 'a saved Local run has no cell');
  noErrors();
});

// ── the line's cache (C17): a hit needs the pipeline id, the frame generation and the signature ─────────────────────
const dots = (screen) => screen.querySelectorAll('.rov-lead > .rov-line .rl-dot').length;
const stepWord = (screen, name) => stepTexts(screen).find((t) => t.startsWith(`${name} · `))?.split(' · ').at(-1) ?? null;

test('cache: a stepper that lands with the saved state draws the line (an ended run hello\'d without one)', async () => {
  // The server hellos an ended run with `stepper: null`; its saved state brings the stepper and no rows. The rows and
  // the generation stay as they were: only the graph's key tells the cache that the line changed.
  const pid = app.uid('p');
  const runId = app.uid('r');
  const state = { ...failedCut(), steps: [] };
  let release;
  const gate = new Promise((r) => { release = r; });
  const ctx = await openLive({ runData: { [pid]: { state } }, hold: { pid, gate } });
  helloRun(ctx, { runId, pipelineId: pid, projectDir: PROJECT, status: 'error', stepper: null });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  const screen = liveScreen();
  assert.equal(lineHost(screen).hidden, true, 'no stepper yet: no line');
  assert.equal(dots(screen), 0);
  release();
  await ctx.settle(8);
  assert.equal(lineHost(screen).hidden, false, 'the saved stepper landed: the line shows');
  assert.equal(dots(screen), 4);
  noErrors();
});

test('cache: a saved run whose last step finished between two visits reads it done', async () => {
  // A saved screen's run has no frame generation (always 0): a run driven elsewhere (the CLI) changes only its rows.
  const pid = app.uid('p');
  const url = `/api/history/${KEY}/${pid}`;
  const visit = async (state) => {
    const detail = { ...DETAIL, state: { ...DETAIL.state, id: pid, ...state } };
    await openSavedPage({ rows: [{ ...ROW, id: pid, status: 'paused' }], detail,
      arms: (u) => (u.split('?')[0].endsWith(url) ? ok(detail) : null) });
    app.go(`history/${KEY}/${pid}/details/overview`);
    await app.settle(10);
    return savedScreen();
  };
  assert.equal(stepWord(await visit(pausedCut('x:n_implementer:1:p1t3')), 'Implementation'), 'paused');
  await saved(pausedCut('x:n_implementer:1:p1t3'));   // another pipeline's saved page in between
  const later = pausedCut('x:n_implementer:1:p1t3');
  later.steps.at(-1).status = 'done';
  assert.equal(stepWord(await visit(later), 'Implementation'), 'done', 'the same rows, the last one now done');
  noErrors();
});

test('cache: a saved paused run that ends while its page is open reads its unreached step as not run', async () => {
  // Hello'd paused with no rows, the page reads the saved state; History's row then says the run ended. The model
  // still reads the hello'd run: only the run's status tells the cache that the line changed.
  const state = pausedCut('x:n_implementer:1:p1t3');
  const { screen, rowLands } = await saved(state, { status: 'paused' }, {
    before: (pid) => helloRun(app, { runId: app.uid('r'), pipelineId: pid, projectDir: PROJECT, status: 'paused', stepper: state.stepper }),
  });
  assert.equal(stepWord(screen, 'Review Implementation'), 'not started');
  await rowLands({ status: 'done' });
  assert.equal(stepWord(screen, 'Review Implementation'), 'not run');
  noErrors();
});

test('the saved screen reads the tab\'s run while it has ledger rows, not an older save', async () => {
  // The frame carries the task count; the save on disk is older and has none.
  const frame = failedCut({ progressFacts: { tasks: { n_implementer: 8 } } });
  const { screen } = await saved(failedCut(), { status: 'error' }, {
    before: (pid) => {
      const runId = app.uid('r');
      helloRun(app, { runId, pipelineId: pid, projectDir: PROJECT, status: 'error', stepper: frame.stepper });
      app.dispatch({ type: 'state', runId, id: pid, ...frame });
    },
  });
  assert.equal(bubbleName(screen), 'Implementation');
  assert.equal(cells(screen), 8, 'the frame\'s task count');
  noErrors();
});

test('live: a run that finishes says the card head\'s words on the line', async () => {
  const { ctx, runId, pid, screen } = await live(moment(3));
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(7) });
  await ctx.settle(8);
  assert.equal(toneOf(screen), 'done');
  assert.equal(screen.querySelector('.rov-lead > .rov-line .rl-say').textContent, 'Ready to ship. All 4 steps passed');
  noErrors();
});

test('repaint: a resumed run\'s loop counts, landing on a later frame alone, repaint the line', async () => {
  // A resumed live run has no loop counts until the scheduler's first event: only the frame's generation changes.
  const third = at(pipeline(), 'x:n_implementer:3');
  const { ctx, runId, pid, screen } = await live({ ...third, wireDeliveries: {} });
  const rn = () => screen.querySelector('.rov-lead > .rov-line .rl-pill.is-cur .rl-rn').textContent;
  assert.equal(rn(), '3');
  ctx.dispatch({ type: 'state', runId, id: pid, ...third });
  await ctx.settle(6);
  assert.equal(rn(), '3 · last');
  noErrors();
});

test('repaint: a frame that changes nothing writes nothing in the slot', async () => {
  const { ctx, runId, pid, screen } = await live(moment(3));
  const slot = lineHost(screen);
  const rl = slot.querySelector('.rl');
  await new Promise((r) => setTimeout(r, 40));   // the first paint's is-still drops two 16 ms timers later
  assert.equal(rl.classList.contains('is-still'), false);
  const records = [];
  const mo = new ctx.window.MutationObserver((list) => { records.push(...list); });
  mo.observe(slot, { subtree: true, attributes: true, childList: true, characterData: true });
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3) });
  records.push(...mo.takeRecords());
  await ctx.settle(8);
  records.push(...mo.takeRecords());
  mo.disconnect();
  assert.equal(slot.querySelector('.rl'), rl, 'the same node');
  assert.deepEqual(records.map((r) => `${r.type} ${r.target.className || r.target.nodeName} ${r.attributeName || ''}`), []);
  noErrors();
});
