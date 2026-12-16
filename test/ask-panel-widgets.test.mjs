// test/ask-panel-widgets.test.mjs — the panel's seam for a chat's widgets (plan 02 C7, 02-2a2): the aside beside the
// conversation, the mount and its ctx, the `ask-widgets` signal for the chat on screen, relayout on every change of
// the page's width, a reload after a reconnect, destroy. `makePanel` with a stub `chatWidgets`; the column module
// itself is test/ui-chat-widgets-column.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, openChat } from './helpers/ask-panel-harness.mjs';
import { registerRunQuestionCard } from '../ui/public/chat/run-question-card.mjs';
import { _resetChatExtensions } from '../ui/public/chat/extensions.mjs';

const CHAT_A = 'ask_0000000a';
const CHAT_B = 'ask_0000000b';
const reply = (status, body = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const chatRow = (id) => ({ id, title: id, createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} });
const said = (id) => ({ id: `askm_u${id.slice(-7)}0`, threadId: id, seq: 1, role: 'user', text: 'hello', blocks: [], status: null, createdAt: 't' });
const ATT = { id: 'att_00000001', name: 'brief.md', bytes: 12, kind: 'text', mime: 'text/markdown' };

/** A stub `chatWidgets` host that records its mount and every call on the handle; `sheet.open` is what `sheetOpen()` answers. */
function stubWidgets() {
  const log = { mounts: [], calls: [] };
  const sheet = { open: false };
  const host = {
    mount(slots, ctx) {
      log.mounts.push({ slots, ctx });
      return {
        onSignal: (frame) => log.calls.push(['onSignal', frame]),
        relayout: () => log.calls.push(['relayout']),
        reload: () => log.calls.push(['reload']),
        destroy: () => log.calls.push(['destroy']),
        sheetOpen: () => sheet.open,
        closeSheet: () => { log.calls.push(['closeSheet']); sheet.open = false; },
      };
    },
  };
  const count = (name) => log.calls.filter((c) => c[0] === name).length;
  return { host, log, count, sheet };
}

/** `more[threadId]`: rows the chat's GET answers after its first message (a card a press posted, 02-4). */
function rig({ widgets = stubWidgets(), innerWidth = 1440, resizeObserver = false, now = undefined, more = {} } = {}) {
  const ctx = makePanel({
    innerWidth,
    resizeObserver,
    ...(now ? { now } : {}),
    deps: widgets ? { chatWidgets: widgets.host } : {},
    fetchHandler: (url, opts) => {
      const method = (opts.method || 'GET').toUpperCase();
      const id = url.match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})$/)?.[1];
      if (id && method === 'GET') {
        return reply(200, { thread: chatRow(id), messages: [said(id), ...(more[id] || [])], attachments: id === CHAT_A ? [ATT] : [], runLinks: [], inFlight: null });
      }
      if (url.startsWith('/api/ask/threads')) return reply(200, { threads: [chatRow(CHAT_A), chatRow(CHAT_B)] });
      return reply(200);
    },
  });
  return Object.assign(ctx, { widgets });
}
const pageOf = (ctx) => ctx.doc.querySelector('[data-chat-page]');

test('panel: the aside sits after the conversation, last on the page (no run panel slot)', () => {
  const ctx = rig();
  const page = pageOf(ctx);
  assert.deepEqual([...page.children].map((c) => `${c.tagName.toLowerCase()}.${c.classList[0]}`).slice(-3),
    ['div.chat-convo', 'aside.chat-widgets', 'div.chat-widgets-scrim']);
  const aside = page.querySelector(':scope > aside.chat-widgets');
  assert.equal(aside.id, 'chat-widgets');
  assert.ok(aside.hasAttribute('data-chat-widgets'));
  assert.equal(aside.getAttribute('aria-label'), 'Widgets');
  assert.equal(page.dataset.widgets, 'none', 'the page starts with no widgets');

  assert.equal(ctx.widgets.log.mounts.length, 1, 'mounted once');
  const { slots, ctx: wctx } = ctx.widgets.log.mounts[0];
  assert.equal(slots.page, page);
  assert.equal(slots.column, aside);
  // 02-3: the sheet's scrim right after the aside, hidden; the chip in the dock before the queue; the head's slot after
  // the head's meter, before the tool icons.
  assert.equal(slots.scrim, page.querySelector(':scope > div.chat-widgets-scrim'));
  assert.equal(slots.scrim.hidden, true);
  const chip = slots.chip;
  assert.ok(chip.matches('div.chat-widgets-chip[data-chat-widgets-chip][role="group"][aria-label="Widgets"]'));
  assert.equal(chip.hidden, true);
  assert.equal(chip.parentElement, page.querySelector('.ask-composer'));
  assert.equal(chip.nextElementSibling, page.querySelector('.ask-composer > .ask-queue'), 'before the queue');
  assert.ok(slots.head.matches('span.chat-widgets-head'));
  assert.equal(slots.head.children.length, 0, 'empty until the column fills it');
  assert.equal(slots.head.previousElementSibling, page.querySelector('.chat-head > .chat-head-meter'), 'after the head\'s meter');
  assert.ok(slots.head.nextElementSibling.matches('[data-tool-icons]'), 'before the tool icons');
  assert.equal(wctx.doc, ctx.doc);
  assert.equal(wctx.win, ctx.window);
  for (const k of ['threadId', 'view', 'host', 'chatsPushWidth', 'watch', 'announce', 'attachment', 'revealCard', 'revealQuestion', 'closeChats']) {
    assert.equal(typeof wctx[k], 'function', k);
  }
  assert.equal(wctx.view(), 'home');
  assert.equal(wctx.host(), 'page');
  assert.equal(wctx.threadId(), null);
  ctx.panel.destroy();
});

test('panel: without chatWidgets the aside is still there, empty, and nothing is mounted', () => {
  const ctx = rig({ widgets: null });
  const aside = pageOf(ctx).querySelector(':scope > aside.chat-widgets');
  assert.ok(aside);
  assert.equal(aside.children.length, 0);
  assert.equal(pageOf(ctx).dataset.widgets, 'none');
  ctx.panel.pushServerFrame({ type: 'ask-widgets', threadId: CHAT_A, rev: 2 });
  ctx.panel.destroy();
});

test('panel: the ctx reads the open chat, its attachments, and the widths', async () => {
  const ctx = rig();
  await openChat(ctx, CHAT_A);
  const wctx = ctx.widgets.log.mounts[0].ctx;
  assert.equal(wctx.threadId(), CHAT_A);
  assert.equal(wctx.view(), 'thread');
  assert.deepEqual(wctx.attachment(ATT.id), ATT);
  assert.equal(wctx.attachment('att_99999999'), null);
  // jsdom lays nothing out: the widths read 0 until a box is faked.
  const page = pageOf(ctx);
  const hist = page.querySelector(':scope > [data-chat-history]');
  hist.getBoundingClientRect = () => ({ width: 340, height: 0, top: 0, left: 0, right: 340, bottom: 0 });
  ctx.panel.setHistoryOpen(true);
  assert.equal(wctx.chatsPushWidth(), 340, 'the Chats list pushes at 1440px');
  ctx.panel.setHistoryOpen(false);
  assert.equal(wctx.chatsPushWidth(), 0);
  ctx.panel.destroy();
});

test('panel: ask-widgets reaches the widgets only for the chat on screen', async () => {
  const ctx = rig();
  await openChat(ctx, CHAT_A);
  ctx.panel.pushServerFrame({ type: 'ask-widgets', threadId: CHAT_B, rev: 3 });
  assert.equal(ctx.widgets.count('onSignal'), 0, 'another chat\'s signal');
  const frame = { type: 'ask-widgets', threadId: CHAT_A, rev: 4 };
  ctx.panel.pushServerFrame(frame);
  assert.deepEqual(ctx.widgets.log.calls.filter((c) => c[0] === 'onSignal'), [['onSignal', frame]]);
  ctx.panel.destroy();
});

test('panel: a resize, the Chats list and a host change call relayout', async () => {
  const ctx = rig({ resizeObserver: true });
  await openChat(ctx, CHAT_A);   // onWinResize returns while the panel is closed
  const n = () => ctx.widgets.count('relayout');
  let before = n();
  ctx.window.dispatchEvent(new ctx.window.Event('resize'));
  assert.ok(n() > before, 'a window resize');
  before = n();
  const dockRo = ctx.resizeObservers.find((o) => o.targets.includes(pageOf(ctx).querySelector(':scope > .chat-convo')));
  dockRo.cb([]);
  assert.ok(n() > before, 'the conversation\'s own observer (the column showing resizes it)');
  before = n();
  ctx.panel.setHistoryOpen(true);
  assert.ok(n() > before, 'the Chats list opens');
  before = n();
  ctx.panel.setHistoryOpen(false);
  assert.ok(n() > before, 'the Chats list closes');
  before = n();
  ctx.panel.setHost('dock');
  assert.ok(n() > before, 'the side column');
  ctx.panel.destroy();
});

test('panel: a view change calls relayout', async () => {
  const ctx = rig();
  const before = ctx.widgets.count('relayout');
  await openChat(ctx, CHAT_A);
  assert.ok(ctx.widgets.count('relayout') > before, 'home to thread');
  ctx.panel.destroy();
});

test('panel: a reconnect reloads the widgets; a switch does not', async () => {
  const ctx = rig();
  await openChat(ctx, CHAT_A);
  assert.equal(ctx.widgets.count('reload'), 0, 'opening a chat emits the thread watch, no reload');
  await openChat(ctx, CHAT_B);
  assert.equal(ctx.widgets.count('reload'), 0, 'a switch emits the thread watch, no reload');
  ctx.panel.onHello([]);
  await ctx.tick(); await ctx.tick(); ctx.flush();
  assert.equal(ctx.widgets.count('reload'), 1, 'the same chat read again: no watch, so a reload');
  ctx.panel.destroy();
});

test('panel: destroy calls destroy', () => {
  const ctx = rig();
  ctx.panel.destroy();
  assert.equal(ctx.widgets.count('destroy'), 1);
  ctx.panel.destroy();
  assert.equal(ctx.widgets.count('destroy'), 1, 'once');
});

test('panel: opening the Chats overlay closes the sheet; closeChats closes only an overlay (Δ3)', async () => {
  const ctx = rig({ innerWidth: 900 });
  await openChat(ctx, CHAT_A);
  const page = pageOf(ctx);
  const wctx = ctx.widgets.log.mounts[0].ctx;
  ctx.widgets.sheet.open = true;
  ctx.panel.setHistoryOpen(true, { persist: false });
  assert.equal(page.dataset.history, 'open', 'the overlay opened');
  assert.equal(ctx.widgets.count('closeSheet'), 1, 'one overlay at a time: the sheet closes');
  wctx.closeChats();
  assert.equal(page.dataset.history, 'closed', 'the sheet\'s open closes the Chats overlay');
  ctx.panel.destroy();
  // At 1440 the Chats list pushes the page: opening it never closes the sheet, and closeChats leaves it open.
  const wide = rig({ innerWidth: 1440 });
  await openChat(wide, CHAT_A);
  wide.widgets.sheet.open = true;
  wide.panel.setHistoryOpen(true, { persist: false });
  assert.equal(wide.widgets.count('closeSheet'), 0, 'a push column is no overlay');
  wide.widgets.log.mounts[0].ctx.closeChats();
  assert.equal(pageOf(wide).dataset.history, 'open', 'a pushing list stays');
  wide.panel.destroy();
});

test('panel: Escape closes the sheet first, before the Chats overlay', async () => {
  const ctx = rig({ innerWidth: 900 });
  await openChat(ctx, CHAT_A);
  ctx.panel.open();
  const page = pageOf(ctx);
  ctx.panel.setHistoryOpen(true, { persist: false });
  ctx.widgets.sheet.open = true;   // (in the app the sheet's open closed the overlay; both open here to prove the order)
  const before = ctx.widgets.count('closeSheet');
  const esc = () => {
    const e = new ctx.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    ctx.doc.body.dispatchEvent(e);
    return e;
  };
  const e = esc();
  assert.equal(e.defaultPrevented, true);
  assert.equal(ctx.widgets.count('closeSheet'), before + 1, 'the sheet closed');
  assert.equal(page.dataset.history, 'open', 'one Escape closes one thing');
  esc();
  assert.equal(page.dataset.history, 'closed', 'the next Escape closes the overlay');
  ctx.panel.destroy();
});

// ---- 02-4: the wait inside revealCard (C7, README S10; Δ1) ----

const PROPOSAL = {
  target: 'project', projectKey: 'proj-00000001', projectName: 'proj', projectDir: '/repos/proj',
  workspaceId: null, workspaceName: null, members: null,
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal',
  brief: 'Build the plans', title: 'Build all', sourceBranch: 'dev', featureBranch: 'worca/build-all', sourceBranchByKey: null,
  note: '', attachments: [],
};
/** The assistant row a press posts (S11 step 5): one proposed card, marked with its button. */
const pressed = (threadId, cardId, n) => ({
  id: `askm_a${String(n).padStart(7, '0')}`, threadId, seq: 1 + n, role: 'assistant', text: '', status: 'done', createdAt: 't',
  blocks: [{ kind: 'card', id: cardId, state: 'proposed', card: PROPOSAL, from: { widget: 'plans', button: 'build-all' } }],
});
/** Records every scrollIntoView by the card id it was called on (jsdom draws nothing). */
function scrolls(ctx) {
  const seen = [];
  ctx.window.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { seen.push(this.dataset.cardId || this.className); };
  return seen;
}
const cardEl = (ctx, id) => ctx.doc.querySelector(`[data-card-id="${id}"]`);
async function post(ctx, message) {
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: message.threadId, message });
  ctx.flush();
  await ctx.tick(); await ctx.tick();
  ctx.flush();
}

test('panel: revealCard waits for the card\'s first paint', async () => {
  const clock = { t: 1_000_000 };
  const ctx = rig({ now: () => clock.t });
  await openChat(ctx, CHAT_A);
  const seen = scrolls(ctx);
  const reveal = ctx.widgets.log.mounts[0].ctx.revealCard;
  assert.equal(reveal('card_1a2b3c4d'), false, 'the card\'s frame has not come yet');
  ctx.flush();
  assert.deepEqual(seen, []);
  await post(ctx, pressed(CHAT_A, 'card_1a2b3c4d', 1));
  assert.deepEqual(seen, ['card_1a2b3c4d'], 'scrolled to after the flush that built it');
  const card = cardEl(ctx, 'card_1a2b3c4d');
  const first = [...card.querySelectorAll('button')].find((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true' && !b.closest('[hidden]'));
  assert.ok(first, 'the card has a control to focus');
  assert.equal(ctx.doc.activeElement, first, 'its first button focused');
  ctx.doc.querySelector('textarea')?.focus();
  await post(ctx, { ...said(CHAT_A), id: 'askm_u0000009', seq: 9, text: 'later' });
  assert.deepEqual(seen, ['card_1a2b3c4d'], 'once: a later flush does not scroll to it again');

  // A card built after 5,000ms is not revealed.
  assert.equal(reveal('card_2b3c4d5e'), false);
  clock.t += 5001;
  await post(ctx, pressed(CHAT_A, 'card_2b3c4d5e', 2));
  assert.ok(cardEl(ctx, 'card_2b3c4d5e'), 'built');
  assert.deepEqual(seen, ['card_1a2b3c4d'], 'too late: not scrolled to');

  // Within the window still: 4,999ms later it is.
  assert.equal(reveal('card_3c4d5e6f'), false);
  clock.t += 4999;
  await post(ctx, pressed(CHAT_A, 'card_3c4d5e6f', 3));
  assert.deepEqual(seen, ['card_1a2b3c4d', 'card_3c4d5e6f']);

  // A second call replaces the first.
  reveal('card_4d5e6f70');
  reveal('card_5e6f7081');
  await post(ctx, pressed(CHAT_A, 'card_4d5e6f70', 4));
  await post(ctx, pressed(CHAT_A, 'card_5e6f7081', 5));
  assert.deepEqual(seen, ['card_1a2b3c4d', 'card_3c4d5e6f', 'card_5e6f7081'], 'only the newer call is kept');
  // A card already painted is revealed at once and ends any wait.
  reveal('card_6f708192');
  assert.equal(reveal('card_1a2b3c4d'), true);
  await post(ctx, pressed(CHAT_A, 'card_6f708192', 6));
  assert.deepEqual(seen, ['card_1a2b3c4d', 'card_3c4d5e6f', 'card_5e6f7081', 'card_1a2b3c4d'], 'the wait ended with it');
  ctx.panel.destroy();
});

test('panel: a waiting reveal ends on a switch to another chat and survives a reload of the same chat (Δ1)', async () => {
  const more = {};
  const ctx = rig({ more });
  await openChat(ctx, CHAT_A);
  const seen = scrolls(ctx);
  const reveal = ctx.widgets.log.mounts[0].ctx.revealCard;
  // Press, switch, release: chat A's card is in its snapshot when A opens again, and is not scrolled to.
  reveal('card_1a2b3c4d');
  await openChat(ctx, CHAT_B);
  more[CHAT_A] = [pressed(CHAT_A, 'card_1a2b3c4d', 1)];
  await openChat(ctx, CHAT_A);
  assert.ok(cardEl(ctx, 'card_1a2b3c4d'), 'the card is painted');
  assert.deepEqual(seen, [], 'the switch ended the wait');
  // Press, reload, release: the same chat read again (a reconnect) keeps the wait.
  reveal('card_2b3c4d5e');
  more[CHAT_A].push(pressed(CHAT_A, 'card_2b3c4d5e', 2));
  ctx.panel.onHello([]);
  await ctx.tick(); await ctx.tick(); ctx.flush();
  await ctx.tick(); ctx.flush();
  assert.deepEqual(seen, ['card_2b3c4d5e'], 'revealed after the reload painted it');
  ctx.panel.destroy();
});

// ---- chat flow C12: a run card's Answer reveals that run's open question ----

/** An assistant row holding one run question card. */
const asks = (threadId, cardId, n, { run = '3f9a1c2e', runId = 'r7', state = 'proposed' } = {}) => ({
  id: `askm_a${String(n).padStart(7, '0')}`, threadId, seq: 1 + n, role: 'assistant', text: '', status: 'done', createdAt: 't',
  blocks: [{ kind: 'card', id: cardId, state, card: { type: 'run-question', run, runId, questionId: `q${n}`, summary: `Question ${n}` } }],
});

test('panel: revealQuestion reveals the newest open question card of the run, by pipeline or run id; none → false', async (t) => {
  registerRunQuestionCard();
  t.after(() => _resetChatExtensions());
  const more = { [CHAT_A]: [
    asks(CHAT_A, 'card_0a0a0a01', 1),
    asks(CHAT_A, 'card_0a0a0a02', 2),
    asks(CHAT_A, 'card_0a0a0a03', 3, { run: 'c3d4e5f6', runId: 'r9' }),
    asks(CHAT_A, 'card_0a0a0a04', 4, { run: 'abcd1234', runId: 'r5', state: 'answered' }),
  ] };
  const ctx = rig({ more });
  await openChat(ctx, CHAT_A);
  ctx.flush();
  const seen = scrolls(ctx);
  const revealQuestion = ctx.widgets.log.mounts[0].ctx.revealQuestion;
  assert.equal(revealQuestion({ pipelineId: '3f9a1c2e', runId: null }), true);
  assert.deepEqual(seen, ['card_0a0a0a02'], 'the newest of the two');
  assert.equal(cardEl(ctx, 'card_0a0a0a02').getAttribute('aria-label'), 'Question 2', 'the question card itself, named by its id');
  assert.equal(revealQuestion({ pipelineId: null, runId: 'r9' }), true, 'by the live id');
  assert.deepEqual(seen, ['card_0a0a0a02', 'card_0a0a0a03']);
  assert.equal(revealQuestion({ pipelineId: 'abcd1234', runId: 'r5' }), false, 'answered: no open question');
  assert.equal(revealQuestion({ pipelineId: 'ffffffff', runId: null }), false, 'another run');
  assert.equal(revealQuestion({}), false);
  assert.equal(seen.length, 2);
  ctx.panel.destroy();
});
