// test/ui-chat-progress-line.test.mjs — a run in the chat is one line (chat flow plan C18): every drawer of a progress
// block (a started proposal, a track_run card) draws chat/run-line-row.mjs, the panel's built-in one (no builder
// registered: makePanel) and the registered one (the real app); the line's Stop reaches the app's run controls; and
// no page holds the old large run card any more. The real-app rows boot app.js once each (one booting test, rows).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { makePanel } from './helpers/ask-panel-harness.mjs';
import { bootChat, ok, hello, liveRun } from './helpers/chat-panel-boot.mjs';
import { chatCardBuilder } from '../ui/public/chat/extensions.mjs';
import { PROGRESS_CARD_TYPE } from '../ui/public/ask-run-card.mjs';

const TID = 'ask_00000001';
const MID = 'askm_00000001';
const PID = 'abcd1234';
const PID2 = 'beef0001';
const PROJECT_CARD = { target: 'project', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj', workspaceId: null,
  workspaceName: null, members: null, workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', brief: 'Fix the login bug',
  title: 'Fix login', sourceBranch: '', featureBranch: 'worca/fix-login', sourceBranchByKey: null, note: '', attachments: [] };
/** A run proposal the person started, and a run the chat tracks (track_run). */
const STARTED = { kind: 'card', id: 'card_00000001', state: 'started', runId: 'r1', card: PROJECT_CARD };
const TRACKED = { kind: 'card', id: 'card_00000002', state: 'tracked',
  card: { type: PROGRESS_CARD_TYPE, pipelineId: PID2, runId: 'r2', projectKey: 'proj-00000001', title: 'Tidy the docs', label: 'proj' } };
const OLD_CARD = '.chat-rc, .ask-rc, .ask-card.ask-rc, .chat-rc-well, .ask-rc-graph';

const threadSnap = (blocks, runLinks = []) => ({
  thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
  messages: [{ id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'hi', blocks: [], status: null, createdAt: 't' },
    { id: MID, threadId: TID, seq: 2, role: 'assistant', text: 'ok', blocks, status: 'done', createdAt: 't' }],
  attachments: [], runLinks, worktrees: [], inFlight: null });

/** A run store holding one run this tab has live. */
function liveStore(snap) {
  const subs = new Set();
  return { get: (id) => (id === snap.runId ? snap : null), byPipeline: (pid) => (pid === snap.pipelineId ? snap : null),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); } };
}
const LIVE = { source: 'live', runId: 'r2', pipelineId: PID2, status: 'running', title: 'Tidy the docs', projectKey: 'proj-00000001',
  projectDir: '/repos/proj', branch: 'worca/tidy', terminal: false, run: { status: 'running', elapsedMs: 65_000, elapsedSince: null } };

test('a progress block draws the line: the panel\'s built-in drawer (no builder registered), with chatDeps.runControls behind its Stop', async () => {
  const stops = [];
  const opened = [];
  const ctx = makePanel({
    deps: { runStore: liveStore(LIVE) },
    chatDeps: { runControls: { stop: (ref) => stops.push(ref) }, openRun: (ref) => opened.push(ref) },
    fetchHandler: (url) => {
      if (url.startsWith(`/api/ask/threads/${TID}`)) return { ok: true, status: 200, json: async () => threadSnap([TRACKED]) };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  for (let i = 0; i < 6; i++) await ctx.tick();
  ctx.flush();
  const card = ctx.doc.querySelector('.rpc-card.rpc-run-line');
  assert.ok(card, 'the line\'s card');
  const line = card.querySelector('p.rpc-line[data-line="started"]');
  assert.ok(line, 'one line');
  assert.equal(line.querySelector('.rpc-line-title').textContent, 'Tidy the docs');
  assert.equal(ctx.doc.querySelector(OLD_CARD), null, 'no large run card');
  const stop = line.querySelector('.rpc-line-stop');
  assert.equal(stop.hidden, false, 'a run this tab has live, at work: Stop');
  stop.click();
  assert.equal(stops.length, 1, 'Stop calls the controls the panel was handed');
  assert.equal(stops[0].pipelineId, PID2);
  assert.equal(stops[0].branch, 'worca/tidy', 'the run\'s fullest ref');
  ctx.panel.destroy();
});

test('in the real app: the registered builder draws the line; a run this tab started shows Stop on its line, for a proposal card\'s line and for a tracked run\'s; the page holds no large run card', async () => {
  const threadArm = (href, opts) => {
    const path = href.split('?')[0];
    if (path.endsWith(`/api/ask/threads/${TID}`) && (opts.method || 'GET').toUpperCase() === 'GET') {
      return ok(threadSnap([STARTED, TRACKED], [{ runId: 'r1', cardId: STARTED.id, pipelineId: PID, status: 'running' },
        { runId: 'r2', cardId: TRACKED.id, pipelineId: PID2, status: 'running' }]));
    }
    return null;
  };
  /** The app booted on the open chat, both runs live in this tab. */
  async function openChat() {
    const ctx = await bootChat({ arms: threadArm });
    hello(ctx, [liveRun({ runId: 'r1', pipelineId: PID, title: 'Fix login' }), liveRun({ runId: 'r2', pipelineId: PID2, title: 'Tidy the docs' })]);
    await ctx.settle(6);
    ctx.go(`chat/${TID}`);
    await ctx.settle(10);
    return ctx;
  }
  const lineOf = (ctx, cardId) => ctx.window.document.querySelector(`[data-ask-card-id="${cardId}"] .rpc-line[data-line="started"]`)
    || [...ctx.window.document.querySelectorAll('.rpc-line[data-line="started"]')]
      .find((l) => l.querySelector('.rpc-line-title').textContent === (cardId === STARTED.id ? 'Fix login' : 'Tidy the docs'));
  const stopOpensModal = (ctx, line, title) => {
    const stop = line.querySelector('.rpc-line-stop');
    assert.equal(stop.hidden, false, 'a run this tab has live, at work: Stop');
    const modal = ctx.window.document.getElementById('stop-modal');
    assert.equal(modal.classList.contains('hidden'), true);
    stop.click();
    assert.equal(modal.classList.contains('hidden'), false, 'Stop opens the run page\'s own warning (app.js chatRunControls)');
    assert.equal(modal.querySelector('.stop-ident-title').textContent, title);
    modal.querySelector('.stop-cancel').click();
  };
  await checkRows([
    { name: 'the registered builder: a progress block is one line, no large card', run: async () => {
      const ctx = await bootChat();
      const build = chatCardBuilder(PROGRESS_CARD_TYPE);
      assert.equal(typeof build, 'function', 'app.js registered the run line');
      const doc = ctx.window.document;
      const built = build(TRACKED, { doc, win: ctx.window, fetch: (...a) => ctx.window.fetch(...a), openRun: () => {}, announce: () => {} });
      doc.body.append(built.el);
      assert.ok(built.el.matches('.rpc-card.rpc-run-line'));
      assert.ok(built.el.querySelector('p.rpc-line[data-line="started"]'));
      assert.equal(built.el.querySelector(OLD_CARD), null);
      built.dispose();
    } },
    { name: 'a proposal card\'s line: Stop shows and opens #stop-modal', run: async () => {
      const ctx = await openChat();
      const line = lineOf(ctx, STARTED.id);
      assert.ok(line, 'the started proposal is its line');
      assert.ok(line.closest('.rpc-card'));
      stopOpensModal(ctx, line, 'Fix login');
    } },
    { name: 'a tracked run\'s line: Stop shows and opens #stop-modal', run: async () => {
      const ctx = await openChat();
      const line = lineOf(ctx, TRACKED.id);
      assert.ok(line, 'the track_run card is its line');
      stopOpensModal(ctx, line, 'Tidy the docs');
    } },
    { name: 'the page holds no large run card', run: async () => {
      const ctx = await openChat();
      const doc = ctx.window.document;
      assert.equal(doc.querySelectorAll('[data-chat-page] .rpc-line[data-line="started"]').length, 2, 'two runs, two lines');
      assert.equal(doc.querySelector(OLD_CARD), null);
      assert.equal(doc.querySelector('.ask-transcript .chat-run-card'), null, 'the cards beside the chat stay in the column');
    } },
  ]);
});
