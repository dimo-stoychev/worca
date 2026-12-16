// test/ui-chat-run-line-row.test.mjs — chat flow plan C18: a run's anchor in the conversation. The word that never
// changes (Started run, Tracking run, Started runs), the whole name, how the run ended or what it waits for, the dot
// (a check once finished), Stop by the old card's rule (a run this tab has live while it works, asks or is paused; any
// other run only while paused; never an interrupted one), View run, a sequence's View runs, a run that is gone, the
// run it stamps for the agents line's jump, and the three data attributes the moment track reads. Also the run source
// the line reads (run-source.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { createRunLineRow, buildRunLineCard } from '../ui/public/chat/run-line-row.mjs';
import { progressIdent, runRefOf, resolveRun, adoptLink, createRunSource } from '../ui/public/chat/run-source.mjs';
import { cardStatus } from '../ui/public/chat/moments.mjs';
import { NO_PROJECT_KEY, NO_PROJECT_NAME } from '../src/shared/no-project.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';

const RUN_ID = '0f0f0f0f-0000-4000-8000-0000000000aa';
const PID = 'a1b2c3d4';
const SEQ_ID = 'seq_0123456789ab';
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));

// ---- the planning run of a growing sequence: Read → Write the plans (fans out over plans) → Check
const port = (id, extra = {}) => ({ id, type: 'md', required: false, loop: false, expands: false, ...extra });
const node = (id, label, x, inputs = [port('in')]) => ({ id, kind: 'agent', key: id.slice(2), label, x, y: 0, ports: { inputs, outputs: [], await: false } });
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
const PLANNER = { version: 2, graph: {
  nodes: [{ id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 }, node('n_read', 'Read the task', 200),
    node('n_write', 'Write the plans', 400, [port('in'), port('plan', { type: 'json', expands: true })]),
    node('n_check', 'Check', 600), { id: 'n_end', kind: 'end', label: 'End', x: 800, y: 0 }],
  wires: [wire('w1', 'n_task', 'task', 'n_read', 'in'), wire('w2', 'n_read', 'plans', 'n_write', 'plan'),
    wire('w3', 'n_write', 'out', 'n_check', 'in'), wire('w4', 'n_check', 'pass', 'n_end', 'result')],
} };
const TITLES = ['Roles and permissions', 'Invites', 'Billing data', 'Billing page'];
const row = (nodeId, n, over = {}) => ({ executionId: `x:${nodeId}:${n}`, nodeId, kind: 'cycle', ordinal: n, cycle: n, status: 'done', ...over });
const slice = (t, status) => row('n_write', 1, { executionId: `x:n_write:1:p1t${t}`, kind: 'task', taskId: `t${t}`, title: TITLES[t - 1],
  phaseOrdinal: 1, taskIndex: t, taskTotal: 4, parentExecutionId: 'x:n_write:1', status });

/** A run as app.js's askRunStore hands it out (`source: 'live'`), or as a REST read gives it (`source: 'rest'`). */
function snap(status, { source = 'live', run = {}, ...extra } = {}) {
  return { source, runId: RUN_ID, pipelineId: PID, title: 'Fix the login bug', status, projectKey: 'acme-0001', workspaceId: null,
    projectDir: '/repos/acme', branch: 'worca-cc/fix-login', terminal: ['done', 'stopped', 'error', 'interrupted'].includes(status),
    run: { status, active: status === 'running' ? [{ nodeId: 'n_impl' }] : [], ...run }, ...extra };
}

function makeCtx({ runs = new Map(), fetch = null, readSequence = null } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><main id="m"></main></body></html>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  const rec = { opened: [], stops: [], fetches: [], reads: [], subs: 0, unsubs: 0 };
  const listeners = new Set();
  const runStore = {
    get: (id) => runs.get(id) || null,
    byPipeline: (pid) => [...runs.values()].find((s) => s.pipelineId === pid) || null,
    subscribe: (fn) => { rec.subs += 1; listeners.add(fn); return () => { rec.unsubs += 1; listeners.delete(fn); }; },
  };
  const ctx = {
    doc, win: dom.window, runStore,
    openRun: (ref, opts) => rec.opened.push({ ref, opts }),
    fetch: async (url) => { rec.fetches.push(url); const r = fetch ? fetch(url) : { status: 404, body: {} };
      return { ok: r.status < 400, status: r.status, json: async () => r.body }; },
    readSequence: async (id) => { rec.reads.push(id); return readSequence ? readSequence(id) : null; },
  };
  const controls = { stop: (ref, onStopped) => rec.stops.push({ ref, onStopped }) };
  return { dom, doc, ctx, rec, runs, controls, poke: (id, type) => { for (const fn of [...listeners]) fn(id, type); } };
}

async function line(t, { ident = { runId: RUN_ID, pipelineId: PID, projectKey: 'acme-0001' }, link = null, controls = t.controls, now, asked, title = 'Fix the login bug' } = {}) {
  const r = createRunLineRow({ doc: t.doc, win: t.dom.window, ctx: t.ctx, controls, ident, link, title, ...(asked ? { asked } : {}), ...(now ? { now } : {}) });
  t.doc.getElementById('m').appendChild(r.el);
  await settle();
  const q = (s) => r.el.querySelector(s);
  /** The anchor's words: the fixed word, then how the run ended ('' while it works). */
  return { row: r, el: r.el, q, words: () => [q('.rpc-line-word').textContent, q('.rpc-line-end').hidden ? '' : q('.rpc-line-end').textContent],
    dot: () => q('.status-dot').className };
}
const shown = (b) => !!b && !b.hidden;

test('the markup: p.rpc-line.rpc-anchor[data-line=started] with the dot, the word, the name, the end, Stop and View run', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  assert.equal(l.el.tagName, 'P');
  assert.equal(l.el.className, 'rpc-line rpc-anchor');
  assert.equal(l.el.dataset.line, 'started');
  assert.deepEqual([...l.el.children].map((c) => c.className.split(' ').find((k) => k.startsWith('rpc-line') || k === 'status-dot')),
    ['status-dot', 'rpc-line-word', 'rpc-line-title', 'rpc-line-end', 'rpc-line-stop', 'rpc-line-act']);
  assert.equal(l.q('.rpc-line-title').textContent, 'Fix the login bug');
  assert.equal(l.q('.rpc-line-stop').textContent, 'Stop');
  assert.equal(l.q('.rpc-line-act').textContent, 'View run');
  assert.ok(l.q('.rpc-line-stop').classList.contains('link-btn') && l.q('.rpc-line-act').classList.contains('link-btn'));
  assert.equal(l.q('.rpc-line-stop').type, 'button');
  assert.equal(l.el.querySelector('.rpc-line-step, .rpc-line-time, .rpc-agents'), null, 'no step, no time, no agents: the card and the agents line say them');
});

test('the word is what was asked here and never changes: Started run, Tracking run, Started runs', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  assert.deepEqual(l.words(), ['Started run', '']);
  assert.equal(l.el.dataset.text, 'Started run');
  for (const status of ['paused', 'done', 'error', 'stopped']) {
    t.runs.set(RUN_ID, snap(status));
    t.poke(RUN_ID, 'state');
    assert.equal(l.words()[0], 'Started run', status);
  }
  const tracked = await line(makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) }), { asked: 'tracking' });
  assert.deepEqual(tracked.words(), ['Tracking run', '']);
  assert.equal(tracked.el.dataset.text, 'Tracking run');
  // A step with a manifest, tasks and a clock: the anchor says none of it.
  const planning = { stepper: PLANNER, status: 'running', steps: [row('n_read', 1), slice(1, 'done'), slice(2, 'start')],
    active: [{ nodeId: 'n_write', executionId: 'x:n_write:1' }], elapsedMs: 200_000 };
  const busy = await line(makeCtx({ runs: new Map([[RUN_ID, snap('running', { run: planning })]]) }));
  assert.equal(busy.el.textContent, 'Started runFix the login bugStopView run');
  const view = { id: SEQ_ID, title: 'Team accounts', state: 'working', members: [{ position: 1, title: 'Roles', state: 'working', run: 'p_m1' }] };
  const seq = await line(makeCtx({ readSequence: () => view }), { ident: { sequenceId: SEQ_ID } });
  assert.deepEqual(seq.words(), ['Started runs', '']);
});

test('only the dot is live: it breathes while the run works, stands still when it needs you, and is a check once finished', async () => {
  const of = async (status, extra = {}) => line(makeCtx({ runs: new Map([[RUN_ID, snap(status, extra)]]) }));
  const working = await of('running');
  assert.match(working.dot(), /\bis-pulse\b/);
  assert.equal(working.q('.status-dot').childElementCount, 0, 'a plain dot');
  const asks = await of('running', { pendingQuestion: { id: 'q1' } });
  assert.doesNotMatch(asks.dot(), /is-pulse|has-sym/, 'still, and plain: the end word says Needs you');
  assert.match(asks.dot(), /\bis-amber\b/);
  const failed = await of('error');
  assert.doesNotMatch(failed.dot(), /is-pulse|has-sym/);
  assert.match(failed.dot(), /\bis-red\b/);
  const done = await of('done');
  assert.match(done.dot(), /\bis-check\b.*\bhas-ic\b/);
  assert.ok(done.q('.status-dot > svg'), 'the check');
  // A finished run whose pull request was never read keeps the muted look: never a check.
  const unknown = await of('done', { prUnknown: true });
  assert.doesNotMatch(unknown.dot(), /\bis-check\b/);
});

test('the end word: Needs you, Paused, Finished, Failed, Stopped; nothing while the run starts or works', async () => {
  const of = async (status, extra = {}) => {
    const l = await line(makeCtx({ runs: new Map([[RUN_ID, snap(status, extra)]]) }));
    return [l.words()[1], l.q('.rpc-line-end').dataset.tone, l.el.dataset.text];
  };
  assert.deepEqual(await of('starting'), ['', '', 'Started run']);
  assert.deepEqual(await of('running'), ['', '', 'Started run']);
  assert.deepEqual(await of('running', { pendingQuestion: { id: 'q1' } }), ['Needs you', 'ask', 'Started run · Needs you']);
  assert.deepEqual(await of('paused'), ['Paused', 'quiet', 'Started run · Paused']);
  assert.deepEqual(await of('done'), ['Finished', 'done', 'Started run · Finished']);
  assert.deepEqual(await of('error'), ['Failed', 'failed', 'Started run · Failed']);
  assert.deepEqual(await of('stopped'), ['Stopped', 'quiet', 'Started run · Stopped']);
  assert.deepEqual(await of('done', { prUnknown: true }), ['Finished', 'quiet', 'Started run · Finished'], 'never read as ready');
});

test('the name is whole: the row writes it as it is, and update() can rename it', async () => {
  const long = 'Combined run cards redesign: the group page card, the line of runs and the group row in the Runs list';
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t, { title: long });
  assert.equal(l.q('.rpc-line-title').textContent, long);
  l.row.update({ title: 'Renamed' });
  assert.equal(l.q('.rpc-line-title').textContent, 'Renamed');
});

test('it stamps its run for the jump from the agents line: the pipeline, the live run, a sequence', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  assert.deepEqual([l.el.dataset.run, l.el.dataset.liveRun], [PID, RUN_ID]);
  // Before its pipeline is known: the live run alone; the link brings the pipeline.
  const u = makeCtx();
  const n = await line(u, { ident: { runId: RUN_ID, pipelineId: null } });
  assert.deepEqual([n.el.dataset.run, n.el.dataset.liveRun], [undefined, RUN_ID]);
  n.row.update({ link: { runId: RUN_ID, pipelineId: PID } });
  assert.equal(n.el.dataset.run, PID);
  const seq = await line(makeCtx({ readSequence: () => null }), { ident: { sequenceId: SEQ_ID } });
  assert.deepEqual([seq.el.dataset.sequence, seq.el.dataset.run], [SEQ_ID, undefined]);
});

test("Stop shows while a run this tab has live works, asks or is paused, and calls the stop control with the run's ref (its project and branch)", async () => {
  for (const [status, extra] of [['running', {}], ['running', { pendingQuestion: { id: 'q1' } }], ['paused', {}], ['starting', {}], ['pausing', {}]]) {
    const t = makeCtx({ runs: new Map([[RUN_ID, snap(status, extra)]]) });
    const l = await line(t);
    assert.equal(shown(l.q('.rpc-line-stop')), true, `${status} ${JSON.stringify(extra)}`);
  }
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  click(l.q('.rpc-line-stop'));
  assert.equal(t.rec.stops.length, 1);
  assert.deepEqual(t.rec.stops[0].ref, { runId: RUN_ID, pipelineId: PID, projectKey: 'acme-0001', workspaceId: null,
    projectDir: '/repos/acme', title: 'Fix the login bug', branch: 'worca-cc/fix-login', status: 'running' });
  // Once stopped, the line reads its run again.
  t.ctx.fetch = async (url) => { t.rec.fetches.push(url); return { ok: false, status: 500, json: async () => ({}) }; };
  t.rec.stops[0].onStopped();
  await settle();
  assert.ok(t.rec.fetches.includes(`/api/ask/runs/${PID}`), 'the stop reads the run again');
  // No controls: no Stop.
  const none = await line(makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) }), { controls: null });
  assert.equal(shown(none.q('.rpc-line-stop')), false);
});

test('a working run this tab does not have live has no Stop, a paused one has', async () => {
  const working = makeCtx({ runs: new Map([[RUN_ID, snap('running', { source: 'rest' })]]) });
  assert.equal(shown((await line(working)).q('.rpc-line-stop')), false);
  const asking = makeCtx({ runs: new Map([[RUN_ID, snap('running', { source: 'rest', pendingQuestion: { id: 'q' } })]]) });
  assert.equal(shown((await line(asking)).q('.rpc-line-stop')), false);
  const paused = makeCtx({ runs: new Map([[RUN_ID, snap('paused', { source: 'rest' })]]) });
  const l = await line(paused);
  assert.equal(shown(l.q('.rpc-line-stop')), true);
  click(l.q('.rpc-line-stop'));
  assert.equal(paused.rec.stops[0].ref.status, 'paused');
  // A REST read of the run (the tab holds nothing) answers the same way.
  const t = makeCtx({ fetch: () => ({ status: 200, body: { state: { id: PID, status: 'paused' } } }) });
  const r = await line(t);
  assert.deepEqual(t.rec.fetches, [`/api/ask/runs/${PID}`]);
  assert.equal(shown(r.q('.rpc-line-stop')), true);
});

test('an interrupted run never has Stop', async () => {
  for (const source of ['live', 'rest']) {
    const t = makeCtx({ runs: new Map([[RUN_ID, snap('interrupted', { source })]]) });
    const l = await line(t);
    assert.equal(shown(l.q('.rpc-line-stop')), false, source);
    click(l.q('.rpc-line-stop'));
    assert.equal(t.rec.stops.length, 0);
  }
});

test('View run calls openRun with the run, its pipeline, its project and its workspace', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  click(l.q('.rpc-line-act'));
  assert.deepEqual(t.rec.opened, [{ ref: { runId: RUN_ID, pipelineId: PID, projectKey: 'acme-0001', workspaceId: null }, opts: {} }]);
  // Before anything is known: the identity's ids.
  const u = makeCtx();
  const n = await line(u, { ident: { runId: RUN_ID, pipelineId: null, projectKey: NO_PROJECT_KEY } });
  click(n.q('.rpc-line-act'));
  assert.deepEqual(u.rec.opened[0].ref, { runId: RUN_ID, pipelineId: null, projectKey: NO_PROJECT_KEY, workspaceId: null });
});

test('a finished run has no Stop and reads Finished; its owner stops its re-reads', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('done', { run: { elapsedMs: 31 * 60_000 + 2000 } })]]) });
  const l = await line(t);
  assert.deepEqual(l.words(), ['Started run', 'Finished']);
  assert.equal(shown(l.q('.rpc-line-stop')), false);
  assert.equal(l.row.finished(), true);
});

test("a sequence's row says View runs and opens `#group/<id>`; its Stop stops the working member", async () => {
  const view = { id: SEQ_ID, title: 'Team', state: 'working', members: [{ position: 1, title: 'Roles', state: 'working', run: 'p_m1' }, { position: 2, title: 'Invites', state: 'waiting', run: null }] };
  const member = { source: 'live', runId: 'r-m1', pipelineId: 'p_m1', status: 'running', terminal: false, projectKey: 'acme-0001', branch: 'worca-cc/roles', run: { status: 'running', active: [{ nodeId: 'n' }] } };
  const t = makeCtx({ runs: new Map([['r-m1', member]]), readSequence: () => view });
  const l = await line(t, { ident: { sequenceId: SEQ_ID } });
  const act = l.q('.rpc-line-act');
  assert.equal(act.tagName, 'A');
  assert.equal(act.textContent, 'View runs');
  assert.equal(act.getAttribute('href'), `#group/${SEQ_ID}`);
  assert.deepEqual(t.rec.reads, [SEQ_ID]);
  assert.deepEqual(l.words(), ['Started runs', '']);
  assert.equal(l.el.dataset.state, 'working');
  assert.match(l.dot(), /\bis-pulse\b/);
  assert.equal(shown(l.q('.rpc-line-stop')), true);
  click(l.q('.rpc-line-stop'));
  assert.equal(t.rec.stops[0].ref.pipelineId, 'p_m1');
  assert.equal(t.rec.stops[0].ref.branch, 'worca-cc/roles');
  // A member's frame reads the sequence again; another run's does not.
  t.poke('r-other', 'state');
  await settle();
  assert.equal(t.rec.reads.length, 1);
  t.poke('r-m1', 'state');
  await settle();
  assert.equal(t.rec.reads.length, 2);
  // A paused member this tab does not hold: Stop, with the paused status the stop dialog reads.
  const paused = { ...view, state: 'needs-you', members: [{ position: 1, title: 'Roles', state: 'paused', run: 'p_m9' }] };
  const p = makeCtx({ readSequence: () => paused });
  const pl = await line(p, { ident: { sequenceId: SEQ_ID } });
  assert.deepEqual(pl.words(), ['Started runs', 'Needs you']);
  assert.doesNotMatch(pl.dot(), /is-pulse/, 'it stands still');
  assert.equal(shown(pl.q('.rpc-line-stop')), true);
  click(pl.q('.rpc-line-stop'));
  assert.equal(p.rec.stops[0].ref.status, 'paused');
  assert.equal(p.rec.stops[0].ref.pipelineId, 'p_m9');
});

test("a sequence's end: Stopped when it stopped or was canceled, Finished with a check once every run is built", async () => {
  const of = async (state) => {
    const view = { id: SEQ_ID, title: 'Team', state, members: [{ position: 1, title: 'Roles', state: state === 'done' ? 'done' : 'stopped', run: 'p_m1' }] };
    const l = await line(makeCtx({ readSequence: () => view }), { ident: { sequenceId: SEQ_ID } });
    return [l.words()[1], l.el.dataset.state, /\bis-check\b/.test(l.dot()), l.row.finished()];
  };
  assert.deepEqual(await of('stopped'), ['Stopped', 'stopped', false, false]);
  assert.deepEqual(await of('canceled'), ['Stopped', 'canceled', false, true]);
  assert.deepEqual(await of('done'), ['Finished', 'done', true, true]);
  assert.deepEqual(await of('waiting'), ['', 'waiting', false, false]);
});

test('a run that is gone reads Not found, with nothing to open', async () => {
  const t = makeCtx();
  const l = await line(t, { link: { runId: RUN_ID, pipelineId: PID, status: 'done' } });
  assert.deepEqual(t.rec.fetches, [`/api/ask/runs/${PID}`]);
  assert.deepEqual(l.words(), ['Started run', 'Not found']);
  assert.equal(shown(l.q('.rpc-line-act')), false);
  assert.equal(shown(l.q('.rpc-line-stop')), false);
  // A link that has not ended: a run with no row yet, its link's own state.
  const w = await line(makeCtx(), { link: { runId: RUN_ID, pipelineId: PID, status: 'paused' } });
  assert.deepEqual(w.words(), ['Started run', 'Paused']);
  assert.equal(shown(w.q('.rpc-line-act')), true);
  const s = await line(makeCtx(), { link: { runId: RUN_ID, pipelineId: PID } });
  assert.deepEqual(s.words(), ['Started run', '']);
  assert.equal(s.el.dataset.state, 'starting');
});

test('a read that fails keeps the last words; a start that failed says why: Run failed: {error}', async () => {
  const t = makeCtx({ fetch: () => ({ status: 200, body: { state: { id: PID, status: 'paused' } } }) });
  const l = await line(t);
  assert.equal(l.words()[1], 'Paused');
  t.ctx.fetch = async () => { throw new Error('offline'); };
  l.row.update({ reread: true });
  await settle();
  assert.equal(l.words()[1], 'Paused');
  l.row.update({ block: { state: 'failed', runId: RUN_ID, error: 'the worktree is gone' } });
  assert.equal(l.words()[1], 'Run failed: the worktree is gone');
  assert.equal(l.q('.rpc-line-end').dataset.tone, 'failed');
  assert.equal(l.el.dataset.text, 'Started run · Run failed: the worktree is gone');
});

test('the moment track reads its state, its text and its unknown pull request from the row', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('done', { prUnknown: true })]]) });
  const l = await line(t);
  assert.equal(l.el.dataset.state, 'ready');
  assert.equal(l.el.dataset.prUnknown, 'true');
  const card = t.doc.createElement('div');
  card.appendChild(l.el);
  const block = { id: 'card_00000001', state: 'started', runId: RUN_ID, card: { title: 'Fix the login bug' } };
  const st = cardStatus({ block, el: card });
  assert.equal(st.tone, 'other', 'an unknown pull request never reads as done');
  assert.equal(st.line, l.el.dataset.text);
  const w = makeCtx({ runs: new Map([[RUN_ID, snap('running', { pendingQuestion: { id: 'q' } })]]) });
  const a = await line(w);
  const host = w.doc.createElement('div');
  host.appendChild(a.el);
  assert.equal(cardStatus({ block, el: host }).tone, 'wait');
  assert.equal(a.el.dataset.prUnknown, undefined);
});

test('frames of its run repaint it at once; a log frame does not; destroy ends the subscription', async () => {
  const t = makeCtx();
  const l = await line(t);
  assert.equal(t.rec.subs, 1);
  assert.equal(l.el.dataset.state, 'starting');
  t.runs.set(RUN_ID, snap('running'));
  t.poke(RUN_ID, 'log');
  assert.equal(l.el.dataset.state, 'starting');
  t.poke('another-run', 'state');
  assert.equal(l.el.dataset.state, 'starting');
  t.poke(RUN_ID, 'state');
  assert.equal(l.el.dataset.state, 'working');
  l.row.destroy();
  assert.equal(t.rec.unsubs, 1);
});

test('focusables() hands out the shown buttons; a repaint keeps them, so the focus stays', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  const l = await line(t);
  assert.deepEqual(l.row.focusables(), [l.q('.rpc-line-stop'), l.q('.rpc-line-act')]);
  l.q('.rpc-line-act').focus();
  t.runs.set(RUN_ID, snap('running', { run: { elapsedMs: 4000 } }));
  t.poke(RUN_ID, 'state');
  l.row.update();
  assert.equal(t.doc.activeElement, l.q('.rpc-line-act'));
  t.runs.set(RUN_ID, snap('done'));
  t.poke(RUN_ID, 'state');
  assert.deepEqual(l.row.focusables(), [l.q('.rpc-line-act')]);
});

test('a run this tab no longer holds keeps its words', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('paused')]]) });
  const l = await line(t);
  assert.equal(l.words()[1], 'Paused');
  t.runs.delete(RUN_ID);
  l.row.update();
  assert.equal(l.words()[1], 'Paused', 'the line keeps what it said');
});

test('buildRunLineCard: a track_run card is the anchor alone in an .rpc-card, and reads Tracking run; its tick and its link', async () => {
  const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
  let link = null;
  t.ctx.runLinkFor = () => link;
  const block = { kind: 'card', id: 'card_00000002', state: 'started', card: { type: 'progress', pipelineId: PID, runId: null, projectKey: 'acme-0001', title: 'Tracked' } };
  const made = buildRunLineCard(block, t.ctx, { controls: t.controls });
  assert.ok(made.el.classList.contains('rpc-card'));
  assert.deepEqual([...made.el.children].map((c) => `${c.tagName.toLowerCase()}.${c.className}`), ['p.rpc-line rpc-anchor']);
  assert.equal(made.el.querySelector('.rpc-line[data-line="started"] .rpc-line-title').textContent, 'Tracked');
  assert.equal(made.el.querySelector('.rpc-line-word').textContent, 'Tracking run');
  assert.equal(typeof made.handle.tick, 'function');
  link = { runId: 'another-live-id', pipelineId: PID };
  made.handle.linkChanged();
  made.dispose();
  assert.equal(t.rec.unsubs, 1);
});

test('buildRunLineCard: a run the app started from here (a fix, a feature, a proposal, a Changes card) reads Started run', async () => {
  const word = (card, extra = {}) => {
    const t = makeCtx({ runs: new Map([[RUN_ID, snap('running')]]) });
    const made = buildRunLineCard({ kind: 'card', id: 'card_00000004', state: 'started', card, ...extra }, t.ctx, { controls: t.controls });
    const w = made.el.querySelector('.rpc-line-word').textContent;
    made.dispose();
    return w;
  };
  const tracked = { type: 'progress', pipelineId: PID, runId: null, projectKey: 'acme-0001', title: 'T' };
  assert.equal(word({ ...tracked, fix: { pr: 3 } }), 'Started run');
  assert.equal(word({ ...tracked, feature: { seq: 1, id: 'f', title: 'Seats' } }), 'Started run');
  assert.equal(word({ ...tracked, changes: { cardId: 'card_00000009', kind: 'round' } }), 'Started run', 'a Changes card\'s Start');
  assert.equal(word({ title: 'Fix', projectKey: 'acme-0001' }, { runId: RUN_ID }), 'Started run', 'a proposal that started');
});

// ---- the anchor's look (run-proposal-card.css, beside the line's own rules) ----

const CARD_CSS = readFileSync(new URL('../ui/public/chat/run-proposal-card.css', import.meta.url), 'utf8');
const CSS_RULES = cssRules(CARD_CSS);
const cssBody = (sel, media = '') => {
  const r = CSS_RULES.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};
const hasDecl = (b, decl) => assert.match(b, new RegExp(`(?:^|;)${decl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`), decl);

test("css: the anchor's card is flat: the hairline and the 12px corner, no shadow; lit, the strong line and a ring", () => {
  hasDecl(cssBody('.rpc-card:has(> .rpc-anchor)'), 'box-shadow:none');
  hasDecl(cssBody('.rpc-card'), 'border:1px solid var(--line)');
  hasDecl(cssBody('.rpc-card'), 'border-radius:var(--r-lg)');
  const lit = cssBody('.rpc-card[data-lit]:has(> .rpc-anchor)');
  hasDecl(lit, 'border-color:var(--ink)');
  assert.match(lit, /box-shadow:0 0 0 3px color-mix\(in srgb,var\(--ink\) 10%,transparent\);/);
  hasDecl(cssBody('.rpc-card:has(> .rpc-anchor)', '@media (prefers-reduced-motion: reduce)'), 'transition:none');
  assert.ok(readStyleCss().includes('.rpc-anchor{'), 'assembled into style.css');
});

test('css: the name wraps and is never cut; the end word is 12px in its state\'s ink; a finished dot is green', () => {
  hasDecl(cssBody('.rpc-line'), 'min-height:40px');
  for (const d of ['padding:6px 14px', 'line-height:20px']) hasDecl(cssBody('.rpc-anchor'), d);
  const name = cssBody('.rpc-anchor > .rpc-line-title');
  for (const d of ['overflow:visible', 'text-overflow:clip', 'white-space:normal', 'overflow-wrap:anywhere']) hasDecl(name, d);
  const end = cssBody('.rpc-line-end');
  for (const d of ['font-size:var(--fs-meta)', 'font-weight:500', 'color:var(--ink-2)']) hasDecl(end, d);
  hasDecl(cssBody('.rpc-line-end[data-tone="ask"]'), 'color:var(--amber-ink-strong)');
  hasDecl(cssBody('.rpc-line-end[data-tone="done"]'), 'color:var(--green-ink)');
  hasDecl(cssBody('.rpc-line-end[data-tone="failed"]'), 'color:var(--red-ink)');
  for (const d of ['color:var(--green-ink)', 'width:8px', 'height:8px']) hasDecl(cssBody('.rpc-anchor > .status-dot.is-check'), d);
  for (const d of ['width:12px', 'height:12px', 'margin:-2px']) hasDecl(cssBody('.rpc-anchor > .status-dot.is-check > svg'), d);
  for (const r of CSS_RULES.filter((x) => /\.rpc-anchor|\.rpc-line-end/.test(x.sel))) {
    assert.doesNotMatch(r.body, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|!important/i, r.sel);
  }
  assert.equal(CSS_RULES.some((x) => /\.rpc-agent|\.rpc-line-step|\.rpc-line-time/.test(x.sel)), false, 'the agents and the step left the line');
});

test('css: Stop shows only while the pointer or the focus is on the anchor, where there is a pointer to hover with', () => {
  const hidden = cssBody('.rpc-anchor:not(:hover):not(:focus-within) > .rpc-line-stop', '@media (hover: hover)');
  for (const d of ['position:absolute', 'opacity:0', 'pointer-events:none']) hasDecl(hidden, d);
  assert.doesNotMatch(hidden, /display:none|visibility:hidden/, 'the keyboard still reaches it: the focus shows it');
  assert.equal(CSS_RULES.some((x) => x.sel.includes('.rpc-line-stop') && x.media !== '@media (hover: hover)'), false);
});

// ---- the run source (moved from the large card: its identity, its ref, its resolver) ----

test('progressIdent: a track_run card names its run; a started proposal its live run; No project its reserved key', () => {
  assert.deepEqual(progressIdent({ id: 'c1', card: { type: 'progress', pipelineId: PID, runId: 'r', projectKey: 'k', workspaceId: null, title: 'T', label: 'L' } }),
    { cardId: 'c1', pipelineId: PID, runId: 'r', projectKey: 'k', workspaceId: null, title: 'T', label: 'L' });
  assert.deepEqual(progressIdent({ id: 'c2', runId: RUN_ID, card: { title: 'Fix', projectKey: 'k', projectName: 'acme' } }),
    { cardId: 'c2', pipelineId: null, runId: RUN_ID, projectKey: 'k', workspaceId: null, title: 'Fix', label: 'acme' });
  const none = progressIdent({ id: 'c3', runId: RUN_ID, card: { target: 'none', brief: 'Look around' } });
  assert.equal(none.projectKey, NO_PROJECT_KEY);
  assert.equal(none.label, NO_PROJECT_NAME);
  assert.equal(none.title, 'Look around');
  assert.deepEqual(progressIdent({ id: 'c4', card: { type: 'progress', pipelineId: PID, fix: { pr: 3 }, feature: { title: 'F' } } }).fix, { pr: 3 });
});

test("runRefOf: the snapshot's ids first, else the identity's, with the folder, the branch and the status", () => {
  assert.deepEqual(runRefOf({ runId: 'old', pipelineId: PID, projectKey: 'k', title: 'T' }, null),
    { runId: 'old', pipelineId: PID, projectKey: 'k', workspaceId: null, projectDir: '', title: 'T', branch: '', status: '' });
  assert.deepEqual(runRefOf({ runId: 'old', pipelineId: PID }, snap('paused')),
    { runId: RUN_ID, pipelineId: PID, projectKey: 'acme-0001', workspaceId: null, projectDir: '/repos/acme', title: 'Fix the login bug', branch: 'worca-cc/fix-login', status: 'paused' });
});

test('adoptLink: the pipeline id; a live run id, never a pipeline-id-shaped one', () => {
  const id = { runId: RUN_ID, pipelineId: null };
  adoptLink(id, { runId: PID, pipelineId: PID });
  assert.deepEqual(id, { runId: RUN_ID, pipelineId: PID });
  adoptLink(id, { runId: 'new-live-run-id' });
  assert.equal(id.runId, 'new-live-run-id');
  adoptLink(id, null);
  assert.equal(id.runId, 'new-live-run-id');
});

test("resolveRun: the store's live lineage by pipeline id; a finished run's server facts laid over it; the server's alone", () => {
  const live = snap('running');
  const store = { byPipeline: (p) => (p === PID ? live : null), get: () => null };
  const ident = { runId: 'gone', pipelineId: PID };
  assert.equal(resolveRun({ store, ident, rest: null }), live);
  assert.equal(ident.runId, RUN_ID, 'a resume moves the live id');
  const rest = { source: 'rest', pipelineId: PID, status: 'done', terminal: true, results: { filesChanged: 3 }, pr: { url: 'u' }, prUnknown: false, branch: 'b-rest', rounds: [1], watch: null, labels: ['x'] };
  const merged = resolveRun({ store, ident, rest });
  assert.equal(merged.source, 'live');
  assert.deepEqual([merged.results, merged.pr, merged.branch, merged.labels], [{ filesChanged: 3 }, { url: 'u' }, 'worca-cc/fix-login', ['x']]);
  // Both finished the same way: the server's state paints, with the live id.
  const done = { ...snap('done'), terminal: true };
  const same = resolveRun({ store: { byPipeline: () => done, get: () => null }, ident: { pipelineId: PID }, rest });
  assert.equal(same.source, 'rest');
  assert.equal(same.runId, RUN_ID);
  // A read taken before a resume never paints over the new lineage's end.
  const older = resolveRun({ store: { byPipeline: () => done, get: () => null }, ident: { pipelineId: PID }, rest: { ...rest, status: 'interrupted' } });
  assert.equal(older.source, 'live');
  assert.equal(resolveRun({ store: null, ident: { pipelineId: PID }, rest }), rest);
  assert.equal(resolveRun({ store, ident: { pipelineId: 'other' }, rest: null }), null);
});

test('createRunSource: one read per finished status; a done frame re-arms it; a wrong envelope paints nothing', async () => {
  const fetches = [];
  let answer = { status: 200, body: { state: { id: 'other', status: 'done' } } };
  const fetch = async (url) => { fetches.push(url); return { ok: answer.status < 400, status: answer.status, json: async () => answer.body }; };
  const ident = { runId: RUN_ID, pipelineId: PID };
  let changes = 0;
  const src = createRunSource({ store: null, fetch, ident, onChange: () => { changes += 1; } });
  await src.read();
  assert.equal(src.snap(), null, 'another run\'s state is not this run');
  answer = { status: 200, body: { state: { id: PID, status: 'done' }, live: { runId: 'resumed-id' } } };
  await src.read();
  assert.equal(src.snap().status, 'done');
  assert.equal(ident.runId, 'resumed-id');
  src.settle();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetches.length, 2, 'the finished status was read already');
  src.frame('resumed-id', 'done');
  src.settle();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetches.length, 3, 'a done frame re-arms the read');
  assert.equal(changes, 3);
  src.destroy();
  await src.read();
  assert.equal(fetches.length, 3, 'a destroyed source reads nothing');
});

test('createRunSource: a run going on elsewhere is read every 30 s; a live one never; a 404 is gone', async () => {
  let at = 0;
  const fetches = [];
  let status = 200;
  const fetch = async (url) => { fetches.push(url); return { ok: status < 400, status, json: async () => ({ state: { id: PID, status: 'running' } }) }; };
  const src = createRunSource({ fetch, ident: { runId: null, pipelineId: PID }, now: () => at });
  src.tick(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetches.length, 1);
  at = 10_000;
  src.tick(true);
  assert.equal(fetches.length, 1, 'not yet due');
  at = 31_000;
  src.tick(false);
  assert.equal(fetches.length, 1, 'off screen');
  src.tick(true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetches.length, 2);
  const live = createRunSource({ store: { byPipeline: () => snap('running'), get: () => null }, fetch, ident: { pipelineId: PID }, now: () => at });
  live.tick(true);
  assert.equal(fetches.length, 2, 'a live run moves with its frames');
  status = 404;
  const gone = createRunSource({ fetch, ident: { pipelineId: 'deadbeef' } });
  await gone.read();
  assert.equal(gone.gone, true);
});

test('createRunSource: a frame while a read is out reads once more after it; a finished run with no results is read once more, never polled; an artifact frame re-arms a finished run with no project', async () => {
  const turn = () => new Promise((r) => setTimeout(r, 0));
  const answer = (state) => ({ ok: true, status: 200, json: async () => ({ state }) });
  // A done frame lands while a read is out: that read may predate the run's end, so one more read follows it.
  const held = [];
  let release = null;
  const heldFetch = (url) => { held.push(url); return new Promise((r) => { release = () => r(answer({ id: PID, status: 'done' })); }); };
  const src = createRunSource({ fetch: heldFetch, ident: { runId: RUN_ID, pipelineId: PID } });
  const first = src.read();
  assert.equal(src.reading, true);
  src.frame(RUN_ID, 'done');
  release();
  await first;
  assert.equal(held.length, 2, 'once more after the read that was out');
  release();
  await turn();
  assert.equal(held.length, 2, 'and only once');
  // A finished run whose results did not make it (a read that raced results.json): one more read when due, then none.
  let at = 0;
  const late = [];
  const lateSrc = createRunSource({ fetch: async (url) => { late.push(url); return answer({ id: PID, status: 'done' }); },
    ident: { runId: RUN_ID, pipelineId: PID }, now: () => at });
  await lateSrc.read();
  assert.equal(lateSrc.snap().results, null);
  at = 31_000;
  lateSrc.tick(true);
  await turn();
  assert.equal(late.length, 2, 'read one more time');
  at = 62_000;
  lateSrc.tick(true);
  await turn();
  assert.equal(late.length, 2, 'never polled');
  // A finished run with no project indexes its files at teardown: its artifact frame re-arms the one-shot read.
  const reads = (state) => {
    const urls = [];
    const s = createRunSource({ fetch: async (url) => { urls.push(url); return answer(state); }, ident: { runId: RUN_ID, pipelineId: PID } });
    return { s, urls };
  };
  const none = reads({ id: PID, status: 'done', projectKey: NO_PROJECT_KEY });
  await none.s.read();
  none.s.settle();
  await turn();
  assert.equal(none.urls.length, 1, 'the finished status was read already');
  none.s.frame(RUN_ID, 'artifact');
  none.s.settle();
  await turn();
  assert.equal(none.urls.length, 2, 'an artifact frame re-arms it');
  const project = reads({ id: PID, status: 'done', projectKey: 'proj-00000001' });
  await project.s.read();
  project.s.frame(RUN_ID, 'artifact');
  project.s.settle();
  await turn();
  assert.equal(project.urls.length, 1, 'a project run\'s artifact frame does not');
});
