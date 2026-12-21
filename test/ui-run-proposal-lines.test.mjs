// test/ui-run-proposal-lines.test.mjs — plan 05 (05-3, C10, C11, Δ2-Δ4): the one line a run proposal card becomes after
// an answer. Started (the run's dot and word, View run), Declined (Undo), Superseded (See newer), Scheduled (Edit opens
// its row on the Schedules page), Not started. The card keeps its element through every state (statesInPlace), and the panel's
// cache rule, revealCard and openSchedules.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

import { buildRunProposalCard, registerRunProposalCard } from '../ui/public/chat/run-proposal-card.mjs';
import { registerChatCard, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { makePanel, openChat } from './helpers/ask-panel-harness.mjs';
import { stampFrames } from './helpers/ask-frames.mjs';
import { applyFlags } from '../ui/public/flags.mjs';
import { IMPLEMENT_REVIEW, PROJECT_CARD, SCHEDULED_CARD, proposalBlock } from './fixtures/run-proposal-card.mjs';

const TID = 'ask_00000001';
const MID = 'askm_00000001';
const RUN_ID = '0f0f0f0f-0000-4000-8000-000000000001';
const PID = 'p_line_0001';
const DEFAULTS = Object.freeze({ engine: 'claude', execEnv: 'local', prOpen: 'draft', guardrails: 'normal',
  chatSourceBranch: { mode: 'current', source: 'default', needs: [] } });
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));
const REPEAT_CARD = Object.freeze({ ...SCHEDULED_CARD, schedule: { ...SCHEDULED_CARD.schedule, sentence: 'every weekday at 02:00' } });
const ONCE_CARD = Object.freeze({ ...SCHEDULED_CARD, schedule: { kind: 'once', runAt: '2026-12-04T02:00:00.000Z', when: 'Fri Dec 4, 04:00', timeZone: 'Europe/Sofia' } });

beforeEach(() => _resetChatExtensions());

/** A live run as app.js's askRunStore hands it out: the raw run rides on `run`. */
function liveSnap(status = 'running', extra = {}) {
  return { source: 'live', runId: RUN_ID, pipelineId: PID, title: 'Fix duplicate invites on the share sheet', status,
    terminal: status !== 'running', run: { status, active: status === 'running' ? [{ nodeId: 'n_impl' }] : [] }, ...extra };
}

/** A stub card ctx with a fake run store and a recording fetch. */
function makeCtx(over = {}) {
  const dom = new JSDOM('<!doctype html><html><body><main id="m"></main><textarea id="composer"></textarea></body></html>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  const rec = { posts: [], announced: [], opened: [], revealed: [], schedules: [], fetches: [], subs: 0, unsubs: 0, intervals: [], cleared: [] };
  const listeners = new Set();
  const runs = over.runs || new Map();
  const runStore = {
    get: (id) => runs.get(id) || null,
    byPipeline: (pid) => [...runs.values()].find((s) => s.pipelineId === pid) || null,
    subscribe: (fn) => { rec.subs += 1; listeners.add(fn); return () => { rec.unsubs += 1; listeners.delete(fn); }; },
  };
  dom.window.setInterval = (fn, ms) => { rec.intervals.push({ fn, ms }); return rec.intervals.length; };
  dom.window.clearInterval = (n) => { rec.cleared.push(n); };
  const ctx = {
    doc, win: dom.window,
    threadId: () => TID,
    announce: (t) => rec.announced.push(t),
    focusComposer: () => doc.getElementById('composer').focus(),
    postCard: async (block, body) => { rec.posts.push({ id: block.id, body }); if (over.postCard) return over.postCard(body); return { ok: true }; },
    startRun: async () => ({ ok: true }),
    runDefaults: async () => DEFAULTS,
    tagRules: async () => ({ dims: [], enforce: false }),
    branchesOf: async () => ({ status: 'ok', branches: ['main'], current: 'main' }),
    cardOptions: async () => ({ projects: [{ path: '/repos/shareloom-app', name: 'shareloom-app', vcs: 'git' }], workflows: [IMPLEMENT_REVIEW], guardrails: [], workspaces: [] }),
    cardExtras: async () => ({ extras: [] }),
    requirementsFor: () => [],
    openNewRun: () => {},
    confirm: async () => true,
    runStore,
    runLinkFor: () => (over.link === undefined ? { runId: RUN_ID, pipelineId: PID } : over.link),
    openRun: (ref, opts) => rec.opened.push({ ref, opts }),
    revealCard: (id) => { rec.revealed.push(id); return true; },
    openSchedules: (ref) => rec.schedules.push(ref),
    fetch: async (url) => { rec.fetches.push(url); const r = over.fetch ? over.fetch(url) : { status: 404, body: {} };
      return { ok: r.status < 400, status: r.status, json: async () => r.body }; },
  };
  return { ctx, rec, doc, dom, runs, poke: (id, type) => { for (const fn of [...listeners]) fn(id, type); } };
}

async function paint(card, blockOpts = {}, over = {}) {
  const t = makeCtx(over);
  const block = proposalBlock(card, blockOpts);
  const made = buildRunProposalCard(block, t.ctx);
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  const line = () => made.el.querySelector('.rpc-line');
  return { ...t, block, made, el: made.el, line, q: (s) => made.el.querySelector(s) };
}
const lineWords = (c) => [c.line().dataset.line, c.q('.rpc-line-word').textContent, c.q('.rpc-line-title').textContent];
/** How a started line's run ended or what it waits for ('' while it works): the anchor's end word. */
const endWord = (c) => { const e = c.q('.rpc-line-end'); return e && !e.hidden ? e.textContent : ''; };

test('the handle takes a state change in place (statesInPlace)', async () => {
  const c = await paint(PROJECT_CARD);
  assert.equal(c.made.handle.statesInPlace, true);
  assert.equal(typeof c.made.handle.blockChanged, 'function');
  assert.equal(c.line(), null, 'a proposed card has no line');
});

test('started: the anchor (Started run, the dot of runModel, the title), View run calls openRun with runId and pipelineId', async () => {
  const runs = new Map([[RUN_ID, liveSnap('running')]]);
  const c = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { runs });
  assert.equal(c.el.dataset.state, 'started');
  const line = c.line();
  assert.ok(line);
  assert.equal(line.tagName, 'P');
  assert.deepEqual(lineWords(c), ['started', 'Started run', 'Fix duplicate invites on the share sheet']);
  assert.ok(line.classList.contains('rpc-anchor'));
  assert.equal(line.dataset.state, 'working');
  assert.equal(line.dataset.text, 'Started run');
  assert.equal(endWord(c), '', 'nothing while it works');
  const dot = line.querySelector('.status-dot');
  assert.ok(dot && dot.classList.contains('is-peach'), dot && dot.className);
  assert.equal(c.q('.rpc-full').hidden, true, 'the four lines are gone');
  const act = c.q('.rpc-line-act');
  assert.equal(act.textContent, 'View run');
  assert.ok(act.classList.contains('link-btn'));
  click(act);
  assert.deepEqual(c.rec.opened, [{ ref: { runId: RUN_ID, pipelineId: PID, projectKey: PROJECT_CARD.projectKey, workspaceId: null }, opts: {} }]);
});

test('started: the line is the anchor alone: who works now is the chat\'s agents line, never the card', async () => {
  const run = { status: 'running', active: [{ nodeId: 'n_impl', executionId: 'x:n_impl:1' }],
    steps: [{ executionId: 'x:n_impl:1', nodeId: 'n_impl', kind: 'cycle', ordinal: 1, cycle: 1, status: 'start' }],
    activity: { 'x:n_impl:1': { text: 'Edit src/share.mjs', desc: '', at: 1 } } };
  const c = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { runs: new Map([[RUN_ID, liveSnap('running', { run })]]) });
  assert.equal(c.q('.rpc-agents, .rpc-agent'), null);
  assert.equal(c.line().nextElementSibling, null, 'nothing under the line');
  assert.equal(c.line().dataset.liveRun, RUN_ID, 'it names its run for the agents line\'s jump');
});

test('a failed run reads Failed; a failed start with no run reads Not started with the error as its title', async () => {
  const runs = new Map([[RUN_ID, liveSnap('error')]]);
  const c = await paint(PROJECT_CARD, { state: 'failed', runId: RUN_ID }, { runs });
  assert.deepEqual(lineWords(c), ['started', 'Started run', 'Fix duplicate invites on the share sheet']);
  assert.equal(endWord(c), 'Failed');
  assert.ok(c.q('.rpc-line .status-dot').classList.contains('is-red'));
  const n = await paint(PROJECT_CARD, { state: 'failed', error: 'sourceBranch "main" exists neither locally nor on origin' });
  assert.deepEqual(lineWords(n), ['failed', 'Not started', 'Fix duplicate invites on the share sheet']);
  assert.equal(n.line().title, 'sourceBranch "main" exists neither locally nor on origin');
  assert.equal(n.q('.rpc-line-act'), null, 'no action');
  assert.equal(n.q('.rpc-line .status-dot'), null, 'no mark');
});

test('until a run is known the line is starting; one GET /api/ask/runs/<id> with the envelope checked; pokes repaint', async () => {
  let answer = { status: 200, body: { state: { id: 'p_other', status: 'done' } } };
  const c = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { fetch: () => answer });
  assert.deepEqual(c.rec.fetches, [`/api/ask/runs/${PID}`]);
  assert.equal(c.line().dataset.state, 'starting', 'another run\'s state is not this run');
  // The store learns the run: a poke of it repaints the line from the store.
  c.runs.set(RUN_ID, liveSnap('running'));
  c.poke(RUN_ID, 'log');
  assert.equal(c.line().dataset.state, 'starting', 'a log poke is not a state change');
  c.poke(RUN_ID, 'state');
  assert.equal(c.line().dataset.state, 'working');
  // A REST answer for this run.
  answer = { status: 200, body: { state: { id: PID, status: 'error' } } };
  const r = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { fetch: () => answer });
  assert.equal(endWord(r), 'Failed');
});

test('a live line re-reads every 30s; dispose clears the timer and the subscription', async () => {
  const runs = new Map([[RUN_ID, liveSnap('running')]]);
  const c = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { runs });
  assert.equal(c.rec.subs, 1);
  assert.deepEqual(c.rec.intervals.map((i) => i.ms), [30_000]);
  runs.set(RUN_ID, liveSnap('error'));
  c.rec.intervals[0].fn();
  await settle();
  assert.equal(endWord(c), 'Failed');
  assert.deepEqual(c.rec.cleared, [], 'a failed run may be resumed: the re-read goes on');
  runs.set(RUN_ID, liveSnap('done'));
  c.rec.intervals[0].fn();
  await settle();
  assert.deepEqual(c.rec.cleared, [1], 'a finished run stops the 30s re-read (review cycle 1, issue 8d)');
  c.made.dispose();
  assert.equal(c.rec.unsubs, 1);
  assert.deepEqual(c.rec.cleared, [1]);
});

test('the 30s re-read skips while the page is hidden by the .hidden class or the hidden attribute (review cycle 1, issue 8e)', async () => {
  for (const hide of [(m) => m.classList.add('hidden'), (m) => { m.hidden = true; }]) {
    const runs = new Map([[RUN_ID, liveSnap('running')]]);
    const c = await paint(PROJECT_CARD, { state: 'started', runId: RUN_ID }, { runs });
    const m = c.doc.getElementById('m');
    hide(m);
    runs.set(RUN_ID, liveSnap('error'));
    c.rec.intervals[0].fn();
    await settle();
    assert.equal(endWord(c), '', 'no repaint off screen');
    m.classList.remove('hidden');
    m.hidden = false;
    c.rec.intervals[0].fn();
    await settle();
    assert.equal(endWord(c), 'Failed');
    c.made.dispose();
  }
});

test('declined: Declined, Undo posts proposed and focus goes to Start', async () => {
  const c = await paint(PROJECT_CARD, { state: 'dismissed' });
  assert.equal(c.el.dataset.state, 'dismissed');
  assert.deepEqual(lineWords(c), ['dismissed', 'Declined', 'Fix duplicate invites on the share sheet']);
  assert.equal(c.q('.rpc-line .status-dot'), null);
  const undo = c.q('.rpc-line-act');
  assert.equal(undo.textContent, 'Undo');
  undo.focus();
  click(undo);
  click(undo);   // a second press while the first is out posts nothing
  await settle();
  assert.deepEqual(c.rec.posts, [{ id: c.block.id, body: { state: 'proposed' } }]);
  c.made.handle.blockChanged({ ...c.block, state: 'proposed' });
  await settle();
  assert.equal(c.el.dataset.state, 'proposed');
  assert.equal(c.line(), null);
  assert.equal(c.q('.rpc-full').hidden, false);
  assert.equal(c.doc.activeElement, c.q('.rpc-start'));
});

test('Decline, then Undo on the same element: the card is live again (Start posts one run, Decline posts again)', async () => {
  const c = await paint(PROJECT_CARD);
  let starts = 0;
  c.ctx.startRun = async () => { starts += 1; return { ok: true }; };
  click(c.q('.rpc-decline'));
  await settle();
  assert.deepEqual(c.rec.posts, [{ id: c.block.id, body: { state: 'dismissed' } }]);
  c.made.handle.blockChanged({ ...c.block, state: 'dismissed' });
  await settle();
  assert.equal(c.line().dataset.line, 'dismissed');
  c.made.handle.blockChanged({ ...c.block, state: 'proposed' });
  await settle();
  assert.equal(c.line(), null);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(starts, 1, 'Start posts once after Undo');
  const again = await paint(PROJECT_CARD);
  click(again.q('.rpc-decline'));
  await settle();
  again.made.handle.blockChanged({ ...again.block, state: 'dismissed' });
  again.made.handle.blockChanged({ ...again.block, state: 'proposed' });
  await settle();
  click(again.q('.rpc-decline'));
  await settle();
  assert.equal(again.rec.posts.length, 2, 'a second Decline after Undo posts');
});

test('an Undo refused 409 keeps the line and announces the error', async () => {
  const c = await paint(PROJECT_CARD, { state: 'dismissed' }, {
    postCard: () => { const e = new Error('a newer proposal replaced this card'); e.status = 409; e.body = { error: e.message }; throw e; },
  });
  click(c.q('.rpc-line-act'));
  await settle();
  assert.equal(c.line().dataset.line, 'dismissed');
  assert.equal(c.q('.rpc-line-act').textContent, 'Undo');
  assert.equal(c.line().title, 'a newer proposal replaced this card');
  assert.ok(c.rec.announced.includes('a newer proposal replaced this card'), c.rec.announced.join('|'));
});

test('superseded: See newer reveals the newer card', async () => {
  const c = await paint(PROJECT_CARD, { state: 'superseded', supersededBy: 'card_00b0c002' });
  assert.deepEqual(lineWords(c), ['superseded', 'Superseded', 'Fix duplicate invites on the share sheet']);
  const act = c.q('.rpc-line-act');
  assert.equal(act.textContent, 'See newer');
  click(act);
  assert.deepEqual(c.rec.revealed, ['card_00b0c002']);
});

test('scheduled repeat: Scheduled · Weekdays 02:00, Edit opens the series\' row; an edited series reads its sentence', async () => {
  const c = await paint(REPEAT_CARD, { state: 'scheduled', scheduleId: 'sch_0a0a0a0a', sentence: 'every weekday at 02:00' });
  assert.deepEqual(lineWords(c), ['scheduled', 'Scheduled · Weekdays 02:00', 'Bump dependencies and fix what breaks']);
  assert.ok(c.line().querySelector('.ic, svg'), 'the schedule icon');
  const edit = c.q('.rpc-line-act');
  assert.equal(edit.textContent, 'Edit');
  click(edit);
  assert.deepEqual(c.rec.schedules, [{ scheduleId: 'sch_0a0a0a0a', ticketId: null }], 'the series, never one occurrence');
  c.made.handle.blockChanged({ ...c.block, sentence: 'every Monday at 09:00' });
  assert.equal(c.q('.rpc-line-word').textContent, 'Scheduled · every Monday at 09:00');
});

test('scheduled once: Scheduled · Fri Dec 4, 04:00, Edit opens the ticket\'s row; a moved ticket repaints', async () => {
  const c = await paint(ONCE_CARD, { state: 'scheduled', runId: 'tk_0c0c0c0c', scheduledFor: '2026-12-04T02:00:00.000Z' });
  assert.equal(c.q('.rpc-line-word').textContent, 'Scheduled · Fri Dec 4, 04:00');
  click(c.q('.rpc-line-act'));
  assert.deepEqual(c.rec.schedules, [{ scheduleId: null, ticketId: 'tk_0c0c0c0c' }], 'a once card\'s runId is its ticket');
  c.made.handle.blockChanged({ ...c.block, scheduledFor: '2026-12-05T07:30:00.000Z' });
  assert.equal(c.q('.rpc-line-word').textContent, 'Scheduled · Sat Dec 5, 09:30');
});

test('statesInPlace: the card goes back and forth without a new element', async () => {
  const runs = new Map([[RUN_ID, liveSnap('running')]]);
  const c = await paint(PROJECT_CARD, {}, { runs });
  const start = c.q('.rpc-start');
  start.focus();
  c.made.handle.blockChanged({ ...c.block, state: 'started', runId: RUN_ID });
  assert.equal(c.el.dataset.state, 'started');
  assert.equal(c.q('.rpc-line-word').textContent, 'Started run');
  assert.ok(c.el.contains(c.doc.activeElement), 'the focus stays in the card');
  assert.equal(c.doc.activeElement, c.q('.rpc-line-act'));
  // Leaving the started state ends the subscription.
  c.made.handle.blockChanged({ ...c.block, state: 'dismissed' });
  assert.equal(c.rec.unsubs, 1);
  assert.equal(c.q('.rpc-line-word').textContent, 'Declined');
});

test('reduced motion: no veil animation', () => {
  const css = readFileSync(new URL('../ui/public/chat/run-proposal-card.css', import.meta.url), 'utf8');
  const reduce = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduce, /\.rpc-start\[data-busy\] \.rpc-progress\{animation:none;transform:scaleX\(1\);\}/);
  // The lines themselves never move.
  for (const rule of css.split('}').filter((r) => r.includes('.rpc-line'))) assert.doesNotMatch(rule, /animation|transition/, rule);
  assert.match(css, /\.rpc-line\{display:flex;align-items:center;gap:8px;min-height:40px;padding-inline:16px;margin:0;font-size:var\(--fs-body\);line-height:18px;\}/);
  assert.match(css, /\.rpc-line-word\{color:var\(--ink-2\);white-space:nowrap;flex-shrink:0;\}/);
  assert.match(css, /\.rpc-line-title\{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;\}/);
  assert.match(css, /\.rpc-line \.link-btn\{flex-shrink:0;\}/);
  assert.match(css, /\.rpc-card:is\(\[data-state="dismissed"\],\[data-state="superseded"\]\)\{background:transparent;box-shadow:none;\}/);
  assert.match(css, /\.rpc-card:is\(\[data-state="dismissed"\],\[data-state="superseded"\]\) \.rpc-line-title\{color:var\(--ink-2\);font-weight:400;\}/);
});

// ---- the panel: the cache rule, routing, revealCard, openSchedules ----

const CARD = {
  target: 'project', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj',
  workspaceId: null, workspaceName: null, members: null,
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal',
  brief: 'Fix the login bug', title: 'Fix login', sourceBranch: 'dev', featureBranch: 'worca/fix-login', sourceBranchByKey: null,
  note: '', attachments: [],
};
const SCHED = { ...CARD, schedule: { kind: 'once', runAt: '2026-12-04T02:00:00.000Z', when: 'x', timeZone: 'Europe/Sofia' } };
const THREAD = { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} };

function api(rec) {
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    const path = url.split('?')[0];
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (path === '/api/run-defaults') return json({ engine: { value: 'claude' }, execEnv: { value: 'local' }, pr: { open: { value: 'draft' } }, chatSourceBranch: rec.gate || { mode: 'current', needs: [] } });
    if (/\/cards\/card_/.test(url) && method === 'POST') { (rec.cardBodies ||= []).push(JSON.parse(opts.body)); return json({ ok: true }); }
    if (url.startsWith(`/api/ask/threads/${TID}`) && method === 'GET') return json({ thread: THREAD, messages: [], attachments: [], runLinks: [], inFlight: null });
    return json({});
  };
}

/** A live turn (ask-start, then the card): `ask-card` frames go through renderTail and its tailSignature. */
async function openWith(card, { state = 'proposed', extra = {}, overrides = {}, rec = {} } = {}) {
  const ctx = makePanel({ fetchHandler: api(rec), ...overrides });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  ctx.flush();
  const frames = stampFrames([
    { type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't' },
    { type: 'ask-card', block: { kind: 'card', id: 'card_00000001', state, card, ...extra } },
  ], { threadId: TID, messageId: MID });
  for (const f of frames) ctx.panel.pushServerFrame(f);
  ctx.flush();
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  return { ctx, rec };
}
let seq = 3;
async function frame(ctx, block) {
  ctx.panel.pushServerFrame({ type: 'ask-card', threadId: TID, messageId: MID, seq: seq++, block: { kind: 'card', id: 'card_00000001', ...block } });
  ctx.flush();
  await ctx.tick(); await ctx.tick();
  ctx.flush();
}
const q = (ctx, s) => ctx.doc.querySelector(s);

test('cache rule: a same-state frame with a new scheduledFor repaints the same element (tailSignature on a live turn)', async () => {
  registerRunProposalCard();
  seq = 3;
  const { ctx } = await openWith(SCHED, { state: 'scheduled', extra: { scheduledFor: '2026-12-04T02:00:00.000Z' } });
  const el = q(ctx, '.rpc-card');
  assert.equal(q(ctx, '.rpc-line-word').textContent, 'Scheduled · Fri Dec 4, 04:00');
  await frame(ctx, { state: 'scheduled', scheduledFor: '2026-12-05T07:30:00.000Z', card: SCHED });
  assert.equal(q(ctx, '.rpc-card'), el, 'the element stays');
  assert.equal(q(ctx, '.rpc-line-word').textContent, 'Scheduled · Sat Dec 5, 09:30');
  ctx.panel.destroy();
});

test('cache rule: proposed → dismissed → proposed keeps the element and the focus', async () => {
  registerRunProposalCard();
  seq = 3;
  const { ctx } = await openWith(CARD);
  const el = q(ctx, '.rpc-card');
  q(ctx, '.rpc-decline').focus();
  await frame(ctx, { state: 'dismissed', card: CARD });
  assert.equal(q(ctx, '.rpc-card'), el);
  assert.equal(q(ctx, '.rpc-line-word').textContent, 'Declined');
  assert.ok(el.contains(ctx.doc.activeElement), 'the focus stays in the card');
  await frame(ctx, { state: 'proposed', card: CARD });
  assert.equal(q(ctx, '.rpc-card'), el);
  assert.equal(q(ctx, '.rpc-line'), null);
  assert.ok(el.contains(ctx.doc.activeElement));
  ctx.panel.destroy();
});

test('cache rule: a same-state frame that changes only the series sentence repaints the line (review cycle 1, issue 8b)', async () => {
  registerRunProposalCard();
  seq = 3;
  const REPEAT = { ...CARD, schedule: { kind: 'repeat', rule: { freq: 'weekly', weekdays: ['mo'], time: '09:00', tz: 'UTC' }, sentence: 'every Monday at 09:00' } };
  const { ctx } = await openWith(REPEAT, { state: 'scheduled', extra: { scheduleId: 'sch_0a0a0a0a', sentence: 'every Monday at 09:00' } });
  const el = q(ctx, '.rpc-card');
  await frame(ctx, { state: 'scheduled', scheduleId: 'sch_0a0a0a0a', sentence: 'every Tuesday at 10:00', card: REPEAT });
  assert.equal(q(ctx, '.rpc-card'), el);
  assert.equal(q(ctx, '.rpc-line-word').textContent, 'Scheduled · every Tuesday at 10:00');
  ctx.panel.destroy();
});

test('Decline on the panel: the dismissed line\'s Undo takes the focus, whether the POST or the frame lands first (C9g, issue 7)', async () => {
  for (const frameFirst of [false, true]) {
    registerRunProposalCard();
    seq = 3;
    let release = null;
    const rec = {};
    const base = api(rec);
    const { ctx } = await openWith(CARD, { rec, overrides: { fetchHandler: (url, opts) => {
      if (/\/cards\/card_/.test(url) && (opts.method || '').toUpperCase() === 'POST') return new Promise((r) => { release = () => r(base(url, opts)); });
      return base(url, opts);
    } } });
    const decline = q(ctx, '.rpc-decline');
    decline.focus();
    decline.click();
    await ctx.tick(); await ctx.tick();
    if (frameFirst) { await frame(ctx, { state: 'dismissed', card: CARD }); release(); }
    else { release(); await ctx.tick(); await ctx.tick(); await frame(ctx, { state: 'dismissed', card: CARD }); }
    for (let i = 0; i < 4; i += 1) await ctx.tick();
    assert.equal(q(ctx, '.rpc-line-word').textContent, 'Declined');
    assert.equal(ctx.doc.activeElement, q(ctx, '.rpc-line-act'), `Undo has the focus (frame first: ${frameFirst})`);
    assert.equal(q(ctx, '.rpc-line-act').textContent, 'Undo');
    ctx.panel.destroy();
  }
});

test('cardRunDefaults carries the Fixed branch: the card names it (#1820)', async () => {
  registerRunProposalCard();
  seq = 3;
  const { ctx } = await openWith({ ...CARD, sourceBranch: null }, { rec: { gate: { mode: 'fixed', source: 'project', branch: 'release/x', needs: [] } } });
  assert.equal(q(ctx, '.rpc-branch-from').textContent, 'Fixed branch: release/x');
  assert.equal(q(ctx, '.rpc-pick-branch').textContent, 'Fixed branch: release/x', 'the source is a button: it can still be changed');
  ctx.panel.destroy();
});

test('routing: a started plain card is the one line in place, not the progress card', async () => {
  registerRunProposalCard();
  seq = 3;
  const { ctx } = await openWith(CARD);
  const el = q(ctx, '.rpc-card');
  await frame(ctx, { state: 'started', runId: RUN_ID, card: CARD });
  assert.equal(q(ctx, '.rpc-card'), el);
  assert.equal(q(ctx, '.rpc-line').dataset.line, 'started');
  assert.equal(q(ctx, '.ask-rc'), null);
  ctx.panel.destroy();
});

test('revealCard focuses the card\'s first button and returns true; a card not on screen returns false', async () => {
  registerRunProposalCard();
  const { ctx } = await openWith(CARD, { state: 'dismissed' });
  assert.equal(ctx.panel.revealCard('card_00000001'), true);
  assert.equal(ctx.doc.activeElement, q(ctx, '.rpc-line-act'));
  assert.equal(ctx.panel.revealCard('card_0badbeef'), false);
  ctx.panel.destroy();
});

test('revealCard is on the panel\'s API and on cardCtx; openSchedules steps the side column aside first', async () => {
  let seen = null;
  registerChatCard('run-proposal', (block, c) => { seen = c; const el = c.doc.createElement('div'); el.dataset.cardId = block.id; return { el }; });
  const uncovered = [];
  const { ctx } = await openWith(CARD, { overrides: { deps: { sideActions: { uncover: () => uncovered.push(ctx.window.location.hash) } } } });
  assert.equal(typeof ctx.panel.revealCard, 'function');
  assert.equal(typeof seen.revealCard, 'function');
  assert.equal(seen.revealCard('card_0badbeef'), false);
  seen.openSchedules({ scheduleId: 'sch_0a0a0a0a', ticketId: null });
  assert.deepEqual(uncovered, [''], 'the column steps aside before the route');
  assert.equal(ctx.window.location.hash, '#schedules/s:sch_0a0a0a0a');
  seen.openSchedules({ scheduleId: null, ticketId: 'tk_0c0c0c0c' });
  assert.equal(ctx.window.location.hash, '#schedules/t:tk_0c0c0c0c');
  seen.openSchedules();
  assert.equal(ctx.window.location.hash, '#schedules', 'no ref: the page');
  ctx.panel.destroy();
});

// Review cycle 1, issue 6: the press's hold lives in the panel by card id. A chat switch prunes and rebuilds the card
// while its POST is out: the rebuilt card paints busy, a press posts nothing, and the late outcome reaches it.
const TID2 = 'ask_00000002';
function switchApi(rec) {
  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
  const held = (key) => new Promise((r) => { rec[key] = (status, body) => r(json(body, status)); });
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    const path = url.split('?')[0];
    if (path === '/api/run-defaults') return json({ engine: { value: 'claude' }, execEnv: { value: 'local' }, pr: { open: { value: 'draft' } }, chatSourceBranch: { mode: 'current', needs: [] } });
    if (path === '/api/run' && method === 'POST') { (rec.runs ||= []).push(JSON.parse(opts.body)); return held('runAnswer'); }
    if (path === '/api/run-sequences' && method === 'POST') { (rec.seqs ||= []).push(JSON.parse(opts.body)); return held('seqAnswer'); }
    if (/\/cards\/card_/.test(url) && method === 'POST') { (rec.cardBodies ||= []).push(JSON.parse(opts.body)); return held('cardAnswer'); }
    if (/\/attachments\/att_/.test(path)) {
      (rec.files ||= []).push(path);
      const answer = { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode('x').buffer };
      return rec.filesHeld ? rec.filesHeld.then(() => answer) : answer;
    }
    if (path === `/api/ask/threads/${TID}`) return json({ thread: THREAD, attachments: [], runLinks: [], inFlight: null, messages: [
      ...(rec.before || []),
      { id: MID, threadId: TID, seq: 2, role: 'assistant', text: '', status: 'done', createdAt: 't',
        blocks: [{ kind: 'card', id: 'card_00000001', state: rec.state || 'proposed', card: rec.card || CARD }] }] });
    if (path === `/api/ask/threads/${TID2}`) return json({ thread: { ...THREAD, id: TID2 }, messages: [], attachments: [], runLinks: [], inFlight: null });
    return json({});
  };
}
async function openSwitch(rec) {
  registerRunProposalCard();
  const ctx = makePanel({ fetchHandler: switchApi(rec) });
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  return ctx;
}
async function away(ctx) {
  await openChat(ctx, TID2);
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
}
const pressRaw = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));

test('hold: a Start held across a chat switch: the rebuilt card reads busy, a press posts nothing, a late 422 shows its text', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  const first = q(ctx, '.rpc-card');
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.runs.length, 1);
  await away(ctx);
  const card = q(ctx, '.rpc-card');
  assert.notEqual(card, first, 'the chat switch rebuilt the card');
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Starting…');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), 'true');
  pressRaw(q(ctx, '.rpc-start'));
  pressRaw(q(ctx, '.rpc-decline'));
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.runs.length, 1, 'a press posts nothing');
  assert.equal((rec.cardBodies || []).length, 0, 'nor a Decline');
  rec.runAnswer(422, { error: 'the workflow is gone' });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.match(q(ctx, '.rpc-extra').textContent, /the workflow is gone/);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), null);
  ctx.panel.destroy();
});

test('hold: a refusal that lands while the chat is away shows on the card when it comes back', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.runAnswer(422, { error: 'the workflow is gone' });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.match(q(ctx, '.rpc-extra').textContent, /the workflow is gone/);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start');
  ctx.panel.destroy();
});

test('hold: a Decline held across a chat switch keeps Start refused; its failure reaches the rebuilt card', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-decline').click();
  await ctx.tick(); await ctx.tick();
  await away(ctx);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal((rec.runs || []).length, 0);
  rec.cardAnswer(500, { error: 'boom' });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.match(q(ctx, '.rpc-extra').textContent, /^Could not decline the proposal/);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal((rec.runs || []).length, 1, 'the card is live again');
  ctx.panel.destroy();
});

test('hold: an accepted start keeps its hold until the server\'s copy of the card lands', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  rec.runAnswer(200, { runId: RUN_ID });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.runs.length, 1, 'no second POST before the flip lands');
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Starting…');
  // The server's copy (here: the card handed back to proposed, as a cancelled ticket does) ends the hold.
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: { id: MID, threadId: TID, seq: 1, role: 'assistant', text: '', status: 'done', createdAt: 't',
    blocks: [{ kind: 'card', id: 'card_00000001', state: 'proposed', card: CARD }] } });
  for (let i = 0; i < 4; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start', 'the card is live again');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), null);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.runs.length, 2);
  ctx.panel.destroy();
});

test('hold: a resync after an accepted start is the server\'s copy too (the card handed back while this tab was offline)', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  rec.runAnswer(200, { runId: RUN_ID });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Starting…');
  ctx.panel.onHello([]);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start');
  ctx.panel.destroy();
});

// Review cycle 2, major 2: a press accepted while the chat is away, and the card handed back to proposed meanwhile (an Undo
// elsewhere, a cancelled ticket). The tab learns it on its way back: the rebuilt card takes the hold's end.
test('hold: Decline accepted while the chat is away, Undo elsewhere, back: the card is live and a press posts', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-decline').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.cardAnswer(200, { ok: true });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  rec.state = 'proposed';   // declined, then undone, while this tab showed another chat
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-line'), null);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), null);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal((rec.runs || []).length, 1, 'a press posts');
  ctx.panel.destroy();
});

test('hold: Start accepted while the chat is away, the card handed back to proposed, back: Start is live again', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.runAnswer(200, { runId: RUN_ID });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  rec.state = 'proposed';   // its ticket was cancelled: the server handed the card back
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start', 'never Starting… for good');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), null);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.runs.length, 2, 'a press posts');
  ctx.panel.destroy();
});

// Review cycle 2, minor: a refusal parked for a card that then drew its line is old news.
test('hold: a refusal parked while away is dropped once the card draws its line; an Undo and a switch never show it', async () => {
  const rec = {};
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.runAnswer(422, { error: 'the workflow is gone' });   // parked: no card of it is shown
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  rec.state = 'dismissed';   // declined in another window
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-line-word').textContent, 'Declined');
  rec.state = 'proposed';    // Undo
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: { id: MID, threadId: TID, seq: 2, role: 'assistant', text: '', status: 'done', createdAt: 't',
    blocks: [{ kind: 'card', id: 'card_00000001', state: 'proposed', card: CARD }] } });
  for (let i = 0; i < 4; i += 1) await ctx.tick();
  ctx.flush();
  await away(ctx);
  assert.equal(q(ctx, '.rpc-line'), null);
  assert.doesNotMatch((q(ctx, '.rpc-extra') || { textContent: '' }).textContent, /the workflow is gone/);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start');
  ctx.panel.destroy();
});

// M3 review cycle 1, M11: the sequence card keeps the same panel hold (createCardHolds) as the run card.
const SEQ_CARD = Object.freeze({
  type: 'run-sequence', title: 'Two in a row', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj',
  workflowId: 'wf_default', workflowName: 'Default', steps: ['Implementer'], sourceBranch: 'dev', pr: { open: null, mode: 'one' }, named: [],
  members: [{ position: 1, title: 'One', brief: 'Do one', dependsOn: [] }, { position: 2, title: 'Two', brief: 'Do two', dependsOn: [1] }],
});

test('sequence hold: a Start held across a chat switch: the rebuilt card reads busy and a press posts nothing (M11)', async () => {
  const rec = { card: SEQ_CARD };
  const ctx = await openSwitch(rec);
  const first = q(ctx, '.rpc-seq');
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start 2 runs');
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.seqs.length, 1);
  await away(ctx);
  assert.notEqual(q(ctx, '.rpc-seq'), first, 'the chat switch rebuilt the card');
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Starting…');
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), 'true');
  pressRaw(q(ctx, '.rpc-start'));
  pressRaw(q(ctx, '.rpc-decline'));
  await ctx.tick(); await ctx.tick();
  assert.equal(rec.seqs.length, 1, 'a press posts nothing');
  assert.equal((rec.cardBodies || []).length, 0, 'nor a Decline');
  rec.seqAnswer(409, { error: 'the plans moved on' });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.match(q(ctx, '.rpc-extra').textContent, /the plans moved on/);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start 2 runs');
  ctx.panel.destroy();
});

test('sequence hold: a refusal that lands while the chat is away shows on the card when it comes back (M11)', async () => {
  const rec = { card: SEQ_CARD };
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.seqAnswer(409, { error: 'the plans moved on' });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.match(q(ctx, '.rpc-extra').textContent, /the plans moved on/);
  assert.equal(q(ctx, '.rpc-start-label').textContent, 'Start 2 runs');
  ctx.panel.destroy();
});

test('sequence hold: Decline accepted while the chat is away, Undo elsewhere, back: the card is live and a press posts (M11)', async () => {
  const rec = { card: SEQ_CARD };
  const ctx = await openSwitch(rec);
  q(ctx, '.rpc-decline').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  rec.cardAnswer(200, { ok: true });
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  rec.state = 'proposed';   // declined, then undone, while this tab showed another chat
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-line'), null);
  assert.equal(q(ctx, '.rpc-start').getAttribute('aria-disabled'), null);
  pressRaw(q(ctx, '.rpc-start'));
  await ctx.tick(); await ctx.tick();
  assert.equal((rec.seqs || []).length, 1, 'a press posts');
  ctx.panel.destroy();
});

// Review cycle 2, major 1: the Start goes on after a chat switch, so what it reads from the open chat is read at the press.
test('Start across a chat switch: the requirements and every attachment come from the card\'s chat, not the one opened', async () => {
  const rec = {};
  let release = null;
  rec.filesHeld = new Promise((r) => { release = r; });
  rec.card = { ...CARD, attachments: [{ id: 'att_00000001', name: 'a.txt', bytes: 1 }, { id: 'att_00000002', name: 'b.txt', bytes: 1 }] };
  rec.before = [{ id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'do it', status: null, createdAt: 't',
    blocks: [{ kind: 'feature', seq: 7, id: 'FEAT-7', title: 'Checkout', version: 2, criteriaCount: 2, ready: true }] }];
  registerRunProposalCard();
  const ctx = makePanel({ fetchHandler: switchApi(rec) });
  applyFlags({ requirements: true }, ctx.doc);
  await openChat(ctx, TID);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  q(ctx, '.rpc-start').click();
  await ctx.tick(); await ctx.tick();
  await openChat(ctx, TID2);
  release();
  for (let i = 0; i < 8; i += 1) await ctx.tick();
  assert.deepEqual(rec.files, [`/api/ask/threads/${TID}/attachments/att_00000001`, `/api/ask/threads/${TID}/attachments/att_00000002`]);
  assert.equal(rec.runs.length, 1);
  assert.deepEqual(rec.runs[0].requirements, [{ seq: 7 }]);
  assert.equal(rec.runs[0].askThreadId, TID);
  assert.equal(rec.runs[0].extras.length, 2);
  ctx.panel.destroy();
});
