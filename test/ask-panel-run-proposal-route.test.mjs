// test/ask-panel-run-proposal-route.test.mjs — plan 05 (05-2b, C9 routing, C11): which card a run proposal draws in
// the Ask panel. A plain card goes to the registered four-line card in every state (05-3: its one line after an
// answer); unregistered (the panel harness), a plain card that is not a progress block draws the four-line card too
// (05-7). A card with shape or nudge is one closed line, a track_run card and a started card draw the progress drawer (since
// chat flow C18 the run's one line, .rpc-run-line, never the large run card), and a type with no builder draws the stub.
// And the card ctx's 05-2b members.
import fs from 'node:fs';
import path from 'node:path';
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { makePanel } from './helpers/ask-panel-harness.mjs';
import { stampFrames } from './helpers/ask-frames.mjs';
import { registerChatCard, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { RUN_PROPOSAL_BUILDER, registerRunProposalCard } from '../ui/public/chat/run-proposal-card.mjs';

const TID = 'ask_00000001';
const MID = 'askm_00000001';
const THREAD = { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} };
const CARD = {
  target: 'project', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj',
  workspaceId: null, workspaceName: null, members: null,
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal',
  brief: 'Fix the login bug', title: 'Fix login', sourceBranch: 'dev', featureBranch: 'worca/fix-login', sourceBranchByKey: null,
  note: '', attachments: [],
};
const NUDGE = { reason: 'decisions', size: 'large', openDecisions: ['Storage engine'], perspectives: ['qa'], estimates: { asIs: null, shaped: null }, asIsAuto: false };

beforeEach(() => _resetChatExtensions());

function api(rec) {
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    const path = url.split('?')[0];
    (rec.calls ||= []).push(`${method} ${url}`);
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (path === '/api/run-defaults') return json({ engine: { value: 'codex', source: 'user' }, execEnv: { value: 'local', source: 'default' },
      pr: { scope: 'project', open: { value: 'draft', source: 'default' }, slices: null },
      chatSourceBranch: { mode: 'current', source: 'default', branch: null, needs: [] } });
    if (url === '/api/guardrails') return json({ guardrails: [{ id: 'normal', name: 'Normal' }, { id: 'secure', name: 'Strict' }], default: 'secure' });
    if (url === '/api/projects') return json({ projects: [{ name: 'proj', path: '/repos/proj', exists: true }] });
    if (url === '/api/workflows') return json({ workflows: [{ id: 'wf_default', name: 'Default' }] });
    if (url === '/api/workspaces') return json({ workspaces: [] });
    if (path === '/api/tag-dimensions') return json({ dims: [{ key: 'team', label: 'Team', values: [], required: true }], enforce: false });
    if (path === '/api/branches') return json({ branches: ['main', 'dev'], current: 'main' });
    if (path.startsWith(`/api/ask/threads/${TID}/attachments/`)) return { ok: true, status: 200, arrayBuffer: async () => new TextEncoder().encode(rec.attBody ?? 'hello').buffer, json: async () => ({}) };
    if (url === '/api/run' && method === 'POST') { (rec.runBodies ||= []).push(JSON.parse(opts.body)); return json({ runId: 'run-uuid-1' }); }
    if (/\/cards\/card_/.test(url) && method === 'POST') { (rec.cardBodies ||= []).push(JSON.parse(opts.body)); return json({ ok: true }); }
    if (url.startsWith(`/api/ask/threads/${TID}`) && method === 'GET') return json({ thread: THREAD, messages: [], attachments: [], runLinks: [], inFlight: null });
    return json({});
  };
}

async function openWith(card, { state = 'proposed', rec = {}, overrides = {}, extra = {} } = {}) {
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
const q = (ctx, s) => ctx.doc.querySelector(s);
/** The progress drawer's run line (chat/run-line-row.mjs), and no large run card. */
const runLine = (ctx) => (q(ctx, '.ask-rc, .chat-rc') ? null : q(ctx, '.rpc-card.rpc-run-line .rpc-line[data-line="started"]'));

test('unregistered: a proposal draws the four-line card', async () => {
  const { ctx } = await openWith(CARD);
  const card = q(ctx, '.rpc-card');
  assert.ok(card);
  assert.equal(card.dataset.cardId, 'card_00000001');
  assert.equal(card.querySelector('.rpc-title').textContent, 'Fix login');
  assert.ok(card.querySelector('.rpc-start'));
  assert.equal(q(ctx, '.ask-rp'), null);
  ctx.panel.destroy();
});

test('unregistered: a started plain card is the progress drawer\'s run line', async () => {
  const { ctx } = await openWith(CARD, { state: 'started', extra: { runId: '0f0f0f0f-0000-4000-8000-000000000001' } });
  assert.ok(runLine(ctx));
  assert.equal(q(ctx, '.rpc-card:not(.rpc-run-line)'), null, 'not the four-line card');
  ctx.panel.destroy();
});

test('registered: a proposed plain card draws .rpc-card', async () => {
  registerRunProposalCard();
  const { ctx } = await openWith(CARD);
  const card = q(ctx, '.rpc-card');
  assert.ok(card);
  assert.equal(card.dataset.cardId, 'card_00000001');
  assert.equal(q(ctx, '.ask-rp'), null);
  assert.equal(card.querySelector('.rpc-title').textContent, 'Fix login');
  // The chips read the defaults of the moment through the ctx: the engine default is codex, the card names none.
  assert.equal(card.querySelector('.rpc-chips'), null);
  ctx.panel.destroy();
});

test('a card with shape or nudge is one closed line \'Not available any more · <title>\', no button', async () => {
  for (const registered of [true, false]) {
    _resetChatExtensions();
    if (registered) registerRunProposalCard();
    for (const state of ['proposed', 'dismissed', 'failed']) {
      for (const extra of [{ nudge: NUDGE }, { shape: { lead: 'qa', perspectives: [] } }]) {
        const label = `${registered ? 'registered' : 'unregistered'} ${state} ${Object.keys(extra)[0]}`;
        const { ctx } = await openWith({ ...CARD, ...extra }, { state });
        const stub = q(ctx, '.ask-card-stub');
        assert.ok(stub, label);
        assert.equal(stub.tagName, 'DIV', label);
        assert.equal(stub.className, 'ask-card-stub', label);
        assert.equal(stub.textContent, 'Not available any more · Fix login', label);
        assert.equal(stub.querySelector('button, a, textarea, select, input'), null, label);
        assert.equal(q(ctx, '.rpc-card'), null, label);
        assert.equal(q(ctx, '.ask-rp'), null, label);
        ctx.panel.destroy();
      }
    }
  }
});

test('a nudge card scheduled before the upgrade is still its pending run: the scheduled line, never the closed line (review cycle 2, M1)', async () => {
  // Dev's Schedule… on a nudge card stored the plain request; that ticket still fires, so the card keeps its line.
  for (const registered of [true, false]) {
    _resetChatExtensions();
    if (registered) registerRunProposalCard();
    const label = registered ? 'registered' : 'unregistered';
    const { ctx } = await openWith({ ...CARD, nudge: NUDGE }, { state: 'scheduled', extra: { runId: 'sch_0e0e0e0e', scheduledFor: '2026-12-04T02:00:00.000Z' } });
    assert.equal(q(ctx, '.ask-card-stub'), null, label);
    assert.equal(q(ctx, '.rpc-line')?.dataset.line, 'scheduled', label);
    ctx.panel.destroy();
  }
});

test('the closed line of a card with no title names its brief, else ends at the words (no bare separator)', async () => {
  for (const [over, want] of [[{ title: '', brief: 'Make the login work\nand more' }, 'Not available any more · Make the login work'],
    [{ title: '', brief: '', summary: '' }, 'Not available any more']]) {
    const { ctx } = await openWith({ ...CARD, ...over, shape: { lead: 'qa', perspectives: [] } });
    assert.equal(q(ctx, '.ask-card-stub').textContent, want);
    ctx.panel.destroy();
  }
});

test('a started shape card is the progress drawer\'s run line', async () => {
  for (const registered of [true, false]) {
    _resetChatExtensions();
    if (registered) registerRunProposalCard();
    for (const extra of [{ nudge: NUDGE }, { shape: { lead: 'qa', perspectives: [] } }]) {
      const label = `${registered ? 'registered' : 'unregistered'} ${Object.keys(extra)[0]}`;
      const { ctx } = await openWith({ ...CARD, ...extra }, { state: 'started', extra: { runId: '0f0f0f0f-0000-4000-8000-000000000001' } });
      assert.ok(runLine(ctx), label);
      assert.equal(q(ctx, '.ask-card-stub'), null, label);
      assert.equal(q(ctx, '.rpc-card:not(.rpc-run-line)'), null, label);
      ctx.panel.destroy();
    }
  }
});

test('an unregistered typed card draws the stub, never a form', async () => {
  const rows = [
    [{ type: 'run-question', title: 'Q title', summary: 'Q summary' }, 'Q summary'],
    [{ type: 'run-sequence', title: 'Three runs' }, 'Three runs'],
    [{ type: 'some-plugin-card' }, 'Card unavailable'],
  ];
  for (const [card, text] of rows) {
    const { ctx } = await openWith(card);
    const stub = q(ctx, '.ask-card-stub');
    assert.ok(stub, card.type);
    assert.equal(stub.textContent, text, card.type);
    assert.equal(stub.querySelector('button'), null, card.type);
    assert.equal(q(ctx, '.ask-rp'), null, card.type);
    assert.equal(q(ctx, '.rpc-card'), null, card.type);
    assert.equal(q(ctx, '[data-ask-card-start]'), null, card.type);
    ctx.panel.destroy();
  }
});

test('the form\'s functions are gone: no buildCardForm, collectCardBody or prefillFromCard in ui/public', () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'ui', 'public');
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.(m?js|html)$/.test(e.name)) continue;
      const text = fs.readFileSync(p, 'utf8');
      for (const name of ['buildCardForm', 'collectCardBody', 'prefillFromCard']) if (new RegExp(`\\b${name}\\b`).test(text)) hits.push(`${path.relative(root, p)}: ${name}`);
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

test('a typed card never draws the run proposal card', async () => {
  const seen = [];
  registerChatCard(RUN_PROPOSAL_BUILDER, (block, c) => { seen.push(block.id); return { el: c.doc.createElement('div') }; });
  const { ctx } = await openWith({ type: 'workspace', title: 'W', summary: 's' });
  assert.deepEqual(seen, []);
  ctx.panel.destroy();
});

test('registered: every state of a plain card draws .rpc-card', async () => {
  registerRunProposalCard();
  const states = [
    ['proposed', {}, null],
    ['started', { runId: '0f0f0f0f-0000-4000-8000-000000000001' }, 'started'],
    ['failed', { runId: '0f0f0f0f-0000-4000-8000-000000000001' }, 'started'],
    ['failed', { error: 'no such branch' }, 'failed'],
    ['scheduled', { scheduledFor: '2026-12-04T02:00:00.000Z' }, 'scheduled'],
    ['dismissed', {}, 'dismissed'],
    ['superseded', { supersededBy: 'card_00000002' }, 'superseded'],
  ];
  for (const [state, extra, line] of states) {
    const { ctx } = await openWith(CARD, { state, extra });
    const card = q(ctx, '.rpc-card');
    assert.ok(card, state);
    assert.equal(card.dataset.state, state);
    assert.equal(q(ctx, '.ask-rc'), null, `${state}: no progress card`);
    assert.equal(q(ctx, '.ask-rp'), null, `${state}: no form`);
    assert.equal(q(ctx, '.rpc-line')?.dataset.line ?? null, line, state);
    ctx.panel.destroy();
  }
});

test('a track_run card is the progress drawer\'s run line', async () => {
  registerRunProposalCard();
  const { ctx } = await openWith({ type: 'progress', pipelineId: 'aaaa1111', title: 'A' });
  assert.equal(q(ctx, '.rpc-card:not(.rpc-run-line)'), null);
  assert.ok(runLine(ctx));
  assert.equal(runLine(ctx).querySelector('.rpc-line-title').textContent, 'A');
  ctx.panel.destroy();
});

test('a proposed card flipping to started becomes its one line in place, never the progress card', async () => {
  registerRunProposalCard();
  const { ctx } = await openWith(CARD);
  assert.ok(q(ctx, '.rpc-card'));
  ctx.panel.pushServerFrame({ type: 'ask-card', threadId: TID, messageId: MID, seq: 3,
    block: { kind: 'card', id: 'card_00000001', state: 'started', runId: '0f0f0f0f-0000-4000-8000-000000000001', card: CARD } });
  const before = q(ctx, '.rpc-card');
  ctx.flush();
  await ctx.tick(); await ctx.tick();
  ctx.flush();
  assert.equal(q(ctx, '.rpc-card'), before, 'the same element');
  assert.equal(q(ctx, '.rpc-line').dataset.line, 'started');
  assert.equal(q(ctx, '.ask-rc'), null);
  ctx.panel.destroy();
});

test('Start and Decline go through the panel: POST /api/run with the card\'s body, POST the card route', async () => {
  registerRunProposalCard();
  const { ctx, rec } = await openWith(CARD);
  q(ctx, '.rpc-start').click();
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  assert.deepEqual(rec.runBodies, [{ prompt: 'Fix the login bug', workflowId: 'wf_default', title: 'Fix login', mock: false,
    askThreadId: TID, askCardId: 'card_00000001', projectDir: '/repos/proj', sourceBranch: 'dev', featureBranch: 'worca/fix-login' }]);
  ctx.panel.destroy();
  _resetChatExtensions();
  registerRunProposalCard();
  const second = await openWith(CARD);
  q(second.ctx, '.rpc-decline').click();
  for (let i = 0; i < 4; i += 1) await second.ctx.tick();
  assert.deepEqual(second.rec.cardBodies, [{ state: 'dismissed' }]);
  second.ctx.panel.destroy();
});

test('Start with a 0-byte attached file posts extras [{ name: \'empty.md\', dataBase64: \'\' }]', async () => {
  let cctx = null;
  registerChatCard(RUN_PROPOSAL_BUILDER, (block, c) => { cctx = c; return { el: c.doc.createElement('div') }; });
  const { ctx } = await openWith(CARD, { rec: { attBody: '' } });
  assert.deepEqual(await cctx.cardExtras([{ id: 'att_00000002', name: 'empty.md', bytes: 0 }]), { extras: [{ name: 'empty.md', dataBase64: '' }] });
  ctx.panel.destroy();
});

test('the card ctx\'s 05-2b members', async () => {
  let cctx = null;
  registerChatCard(RUN_PROPOSAL_BUILDER, (block, c) => { cctx = c; return { el: c.doc.createElement('div') }; });
  const opened = [];
  const t = 1_000_000;
  let clock = t;
  const { ctx, rec } = await openWith(CARD, { overrides: { deps: { openNewPipeline: (p) => opened.push(p), now: () => clock } } });
  assert.ok(cctx, 'the builder got the ctx');
  // runDefaults: the run-defaults values and /api/guardrails' default, kept 60s per target (the gate's Fixed branch
  // rides along since the #1820 merge: null outside `fixed`).
  const want = { engine: 'codex', execEnv: 'local', prOpen: 'draft', guardrails: 'secure',
    chatSourceBranch: { mode: 'current', source: 'default', branch: null, needs: [] } };
  assert.deepEqual(await cctx.runDefaults({ projectDir: '/repos/proj' }), want);
  const reads = () => rec.calls.filter((c) => c.startsWith('GET /api/run-defaults')).length;
  const before = reads();
  assert.deepEqual(await cctx.runDefaults({ projectDir: '/repos/proj' }), want);
  assert.equal(reads(), before, 'kept for 60s');
  await cctx.runDefaults({ workspaceId: 'wks-1' });
  assert.ok(rec.calls.includes('GET /api/run-defaults?workspaceId=wks-1'), 'per target');
  clock = t + 61_000;
  await cctx.runDefaults({ projectDir: '/repos/proj' });
  assert.equal(reads(), before + 2, 'read again after 60s');
  assert.ok(rec.calls.includes('GET /api/run-defaults?projectDir=%2Frepos%2Fproj'));
  // tagRules, branchesOf, cardOptions (with the guardrails default).
  assert.equal((await cctx.tagRules({ projectDir: '/repos/proj' })).dims[0].key, 'team');
  assert.ok(rec.calls.includes('GET /api/tag-dimensions?projectDir=%2Frepos%2Fproj'));
  assert.deepEqual(await cctx.branchesOf('/repos/proj'), { status: 'ok', branches: ['main', 'dev'], current: 'main' });
  const opts = await cctx.cardOptions();
  assert.equal(opts.guardrailsDefault, 'secure');
  assert.deepEqual(opts.guardrails.map((g) => g.id), ['normal', 'secure']);
  // cardExtras reads the thread's attachments; requirementsFor answers the features (none here).
  assert.deepEqual(await cctx.cardExtras([{ id: 'att_00000001', name: 'notes.md', bytes: 5 }]), { extras: [{ name: 'notes.md', dataBase64: 'aGVsbG8=' }] });
  assert.deepEqual(cctx.requirementsFor('card_00000001'), []);
  // startRun posts through postRunStart; openNewRun is the panel's openNewPipeline dep.
  assert.deepEqual(await cctx.startRun({ prompt: 'x', askThreadId: TID, askCardId: 'card_00000001' }), { ok: true, data: { runId: 'run-uuid-1' } });
  assert.deepEqual(rec.runBodies, [{ prompt: 'x', askThreadId: TID, askCardId: 'card_00000001' }]);
  cctx.openNewRun({ target: 'project' });
  assert.deepEqual(opened, [{ target: 'project' }]);
  ctx.panel.destroy();
});
