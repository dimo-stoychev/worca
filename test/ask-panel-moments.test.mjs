// test/ask-panel-moments.test.mjs — the moment track in the Chat page (ask-panel.mjs over chat/moments.mjs): which
// moments a chat gets, jumping and pinning, the [ and ] keys, Escape. jsdom lays nothing out, so the boxes are stubbed:
// every element sits 10px further down than the one before it in the transcript.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, key, userScroll } from './helpers/ask-panel-harness.mjs';
import { applyFlags } from '../ui/public/flags.mjs';

const TID = 'ask_00000001';
const LIVE = 'askm_00000009';
const AT = new Date(1_000_000 - 120_000).toISOString();
const cmd = (n, over = {}) => ({ kind: 'card', id: `card_0000000${n}`, state: 'command', textAt: 0,
  card: { type: 'command', blockId: `t-000000000${n}:${n}`, sessionId: `t-000000000${n}`, seq: n, command: `step ${n}`, folder: 'demo', cwd: '/w', warning: null }, ...over });
const model = (id, state, summary) => ({ kind: 'card', id, state, card: { type: 'model', summary } });
const row = (id, seq, role, text, blocks = [], over = {}) => ({ id, threadId: TID, seq, role, text, blocks, status: role === 'user' ? null : 'done', createdAt: AT, ...over });
/** Two messages. The first turn holds a waiting card, commands, a card that is done, a declined one, and the event turn
 *  a card button started (a user row nobody typed, and its reply); the second turn's reply failed. */
const CHAT = () => [
  row('askm_u0000001', 1, 'user', 'Run the tests'),
  row('askm_00000001', 2, 'assistant', 'ok then', [model('card_000000aa', 'proposed', 'Add a model'), cmd(1), cmd(2),
    model('card_000000ab', 'applied', 'Save a model'), model('card_000000bb', 'declined', 'Not that one')]),
  row('askm_u00000e1', 3, 'user', '[worca event] model saved', [{ kind: 'notice', text: 'Saved the model.', synthetic: true }]),
  row('askm_000000e2', 4, 'assistant', 'It is saved.'),
  row('askm_u0000002', 5, 'user', 'And again'),
  row('askm_00000002', 6, 'assistant', '', [{ kind: 'notice', text: 'The endpoint was unreachable.', errorClass: 'network' }], { status: 'error' }),
];
const NAMES = ['Run the tests, Waiting for you', 'And again, Failed'];

const opened = [];
afterEach(() => { for (const c of opened.splice(0)) { try { c.panel.destroy(); } catch { /* gone */ } c.window.close(); } });

const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });

async function openMoments({ messages = CHAT(), threadOver = {}, deps = {}, flags = null, scrollHeight = 1000 } = {}) {
  const thread = { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {}, ...threadOver };
  const snap = { thread, messages, attachments: [], runLinks: [], worktrees: [], inFlight: null };
  const ctx = makePanel({ resizeObserver: true, deps, fetchHandler: (url, opts) => {
    if (url === `/api/ask/threads/${TID}` && (opts.method || 'GET') === 'GET') return { ok: true, status: 200, json: async () => snap };
    if (url.includes('/commands/')) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({}) };
  } });
  opened.push(ctx);
  if (flags) applyFlags(flags, ctx.doc);
  const geo = { scrollHeight, top: 0, writes: [], jumps: [] };
  const win = ctx.window;
  win.Element.prototype.getBoundingClientRect = function box() {
    if (this.classList.contains('chat-convo')) return rect(100, 50, 1000, 700);
    if (this.classList.contains('ask-transcript')) return rect(100, 102, 1000, 560);
    if (this.classList.contains('ask-transcript-col')) return rect(220, 102, 760, 1000);
    if (this.classList.contains('chat-dock')) return rect(100, 662, 1000, 88);
    const all = [...ctx.doc.querySelectorAll('.ask-transcript-col *')];
    const i = all.indexOf(this);
    return i < 0 ? rect(0, 0, 0, 0) : rect(220, 102 + i * 10 - geo.top, 760, 10);
  };
  win.Element.prototype.scrollIntoView = function into(opts) { geo.jumps.push({ el: this, opts }); };
  const t = ctx.doc.querySelector('.ask-transcript');
  Object.defineProperty(t, 'scrollHeight', { get: () => geo.scrollHeight, configurable: true });
  Object.defineProperty(t, 'clientHeight', { value: 200, configurable: true });
  Object.defineProperty(t, 'scrollTop', { get: () => geo.top, set: (v) => { geo.writes.push(v); geo.top = Math.min(v, geo.scrollHeight - 200); }, configurable: true });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  const settle = async () => { for (let i = 0; i < 8; i++) await ctx.tick(); ctx.flush(); };
  await settle();
  const $ = (s) => ctx.doc.querySelector(s);
  const track = () => $('.chat-moments');
  const ticks = () => [...ctx.doc.querySelectorAll('.chat-moments button.chat-moment')];
  const names = () => ticks().map((b) => b.getAttribute('aria-label'));
  const tones = () => ticks().map((b) => b.dataset.tone ?? null);
  const sent = () => [...ctx.doc.querySelectorAll('.ask-transcript-col .ask-msg-user')].filter((n) => !n.querySelector('.ask-notice') && !n.hidden);
  let seq = 0;
  const push = (bare) => { seq += 1; ctx.panel.pushServerFrame({ ...bare, threadId: TID, messageId: LIVE, seq }); ctx.flush(); };
  const start = () => push({ type: 'ask-start', userMessageId: 'askm_u0000009', model: 'm', effort: 'high', startedAt: AT });
  const press = (k, target = ctx.doc.body, init = {}) => key(win, target, k, init);
  return { ...ctx, geo, t, $, track, ticks, names, tones, sent, push, start, press, settle };
}

test('moments are the messages you sent, in order: no tick for a card, a command, an event turn or a reply', async () => {
  const c = await openMoments();
  assert.equal(c.track().hidden, false);
  assert.deepEqual(c.names(), NAMES);
  assert.deepEqual(c.tones(), ['wait', 'fail']);
  c.panel.onHello([]);                                              // a structural repaint
  await c.settle();
  assert.equal(c.track().parentNode, c.$('.chat-convo'), 'the track stays in the conversation, never in the column');
  assert.equal(c.$('.ask-transcript-col .chat-moments'), null);
  assert.deepEqual(c.names(), NAMES);
});

test('the card: your message, the first reply\'s words, the waiting card\'s line', async () => {
  const c = await openMoments();
  c.ticks()[0].dispatchEvent(new c.window.Event('pointerover', { bubbles: true }));
  assert.equal(c.$('.chat-moment-title').textContent, 'Run the tests');
  assert.equal(c.$('.chat-moment-desc').textContent, 'ok then', 'the event turn\'s reply never stands in for the first one');
  assert.equal(c.$('.chat-moment-status').textContent, 'Add a model · Waiting for you');
  c.ticks()[1].dispatchEvent(new c.window.Event('pointerover', { bubbles: true }));
  assert.equal(c.$('.chat-moment-desc').textContent, 'The endpoint was unreachable.');
  assert.equal(c.$('.chat-moment-status').textContent, 'Failed');
});

test('a starting card is not "Waiting for you": its turn gets no waiting tick; once held it waits (chat flow C4)', async () => {
  const run = (over) => ({ kind: 'card', id: 'card_000000cc', state: 'proposed', card: { title: 'Add search', brief: 'Add search' }, ...over });
  // The track shows from two messages on: the second one's reply is plain words.
  const chat = (over) => [row('askm_u0000001', 1, 'user', 'Add search to the list'), row('askm_00000001', 2, 'assistant', 'Starting it.', [run(over)]),
    row('askm_u0000002', 3, 'user', 'Thanks'), row('askm_00000002', 4, 'assistant', 'You are welcome.')];
  const c = await openMoments({ messages: chat({ starting: true }) });
  assert.equal(c.ticks().length, 2);
  assert.notEqual(c.tones()[0], 'wait');
  assert.doesNotMatch(c.names()[0], /Waiting for you/);
  const h = await openMoments({ messages: chat({ starting: null, held: { code: 'refused', why: 'Not started by itself: total cost limit reached' } }) });
  assert.equal(h.tones()[0], 'wait');
  assert.equal(h.names()[0], 'Add search to the list, Waiting for you');
});

test('a tick jumps to its message: the top of the view, the bubble focused and ringed for 1.4s', async (t) => {
  const c = await openMoments();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rows = c.sent();
  assert.equal(rows.length, 2);
  c.ticks()[0].click();
  assert.equal(c.geo.jumps.at(-1).el, rows[0], 'the message row scrolls');
  assert.deepEqual(c.geo.jumps.at(-1).opts, { block: 'start', behavior: 'smooth' });
  const bubble = rows[0].querySelector('.ask-user-bubble');
  assert.equal(c.doc.activeElement, bubble);
  assert.equal(bubble.getAttribute('tabindex'), '-1');
  assert.equal(bubble.classList.contains('chat-moment-hit'), true);
  t.mock.timers.tick(1399);
  assert.equal(bubble.classList.contains('chat-moment-hit'), true);
  t.mock.timers.tick(1);
  assert.equal(bubble.classList.contains('chat-moment-hit'), false);
  c.ticks()[0].click();
  c.ticks()[1].click();
  assert.equal(c.doc.querySelectorAll('.chat-moment-hit').length, 1, 'one ring at a time');
  assert.equal(c.geo.jumps.at(-1).el, rows[1]);
});

test('reduced motion jumps without a smooth scroll', async () => {
  const c = await openMoments();
  c.window.matchMedia = (q) => ({ matches: /reduce/.test(q) });
  c.ticks()[0].click();
  assert.equal(c.geo.jumps.at(-1).opts.behavior, 'auto');
});

test('a message with no bubble (only a quote) is named by the quote, and the jump rings its row', async () => {
  const c = await openMoments({ messages: [row('askm_u0000001', 1, 'user', '> use a cursor\n> and a limit'), row('askm_00000001', 2, 'assistant', 'Agreed.'),
    row('askm_u0000002', 3, 'user', 'And again'), row('askm_00000002', 4, 'assistant', 'Done.')] });
  assert.deepEqual(c.names(), ['use a cursor', 'And again']);
  const first = c.sent()[0];
  assert.equal(first.querySelector('.ask-user-bubble'), null);
  c.ticks()[0].click();
  assert.equal(c.geo.jumps.at(-1).el, first);
  assert.equal(c.doc.activeElement, first);
  assert.equal(first.classList.contains('chat-moment-hit'), true);
});

test('a tick click unpins: streaming does not snap back, Jump to latest shows', async () => {
  const c = await openMoments();
  c.start();
  assert.equal(c.geo.top, 800, 'pinned at the end');
  c.ticks()[0].click();
  assert.equal(c.$('.ask-jump').hidden, false);
  c.geo.top = 300;                                                  // the smooth scroll, part way
  c.t.dispatchEvent(new c.window.Event('scroll'));
  c.geo.scrollHeight = 1400;
  c.geo.writes.length = 0;
  c.push({ type: 'ask-delta', text: 'more words' });
  assert.deepEqual(c.geo.writes, []);
  assert.equal(c.geo.top, 300);
  assert.equal(c.$('.ask-jump').hidden, false);
});

test('a wheel over the track scrolls the transcript as the reader\'s own scroll', async () => {
  const c = await openMoments();
  c.start();
  assert.equal(c.geo.top, 800, 'pinned at the end');
  c.ticks()[0].dispatchEvent(new c.window.WheelEvent('wheel', { deltaY: -120, bubbles: true }));   // the group lets the pointer through: a wheel lands on a tick
  assert.equal(c.geo.top, 680);
  c.t.dispatchEvent(new c.window.Event('scroll'));
  assert.equal(c.$('.ask-jump').hidden, false, 'unpinned');
  c.track().dispatchEvent(new c.window.WheelEvent('wheel', { deltaY: 3, deltaMode: 1, bubbles: true }));
  assert.equal(c.geo.top, 728, 'a line-mode wheel counts 16px a line');
  c.track().dispatchEvent(new c.window.WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true }));
  assert.equal(c.geo.top, 728, 'a pinch zoom is not a scroll');
});

test('a jump that cannot move the view keeps the reader at the latest: no Jump to latest, the chat still follows', async () => {
  const c = await openMoments({ scrollHeight: 200 });               // the whole chat fits the view
  assert.equal(c.$('.ask-jump').hidden, true);
  c.ticks()[0].click();
  assert.equal(c.geo.jumps.length, 1);
  assert.equal(c.$('.ask-jump').hidden, true, 'already at the latest: nothing to jump to');
  c.start();
  c.geo.scrollHeight = 600;                                         // the reply grows the chat
  c.geo.writes.length = 0;
  c.push({ type: 'ask-delta', text: 'more words' });
  assert.equal(c.geo.top, 400, 'still pinned: the view follows the reply');
});

test('a jump to a message of the last screenful keeps the pin; one further up leaves the bottom', async () => {
  const c = await openMoments();
  const last = c.sent()[1].getBoundingClientRect().top - 102 + c.geo.top;   // the second message's place in the content
  c.geo.scrollHeight = last + 200;                                  // so it can only land at the very end
  c.t.scrollTop = c.geo.scrollHeight;
  c.t.dispatchEvent(new c.window.Event('scroll'));
  c.ticks()[1].click();
  assert.equal(c.$('.ask-jump').hidden, true, 'its landing place is the bottom');
  c.ticks()[0].click();
  assert.equal(c.$('.ask-jump').hidden, false, 'the first message is a screen away');
});

test('the dark tick follows the reader\'s scroll', async () => {
  const c = await openMoments();
  const current = () => c.ticks().findIndex((b) => b.getAttribute('aria-current') === 'true');
  assert.equal(current(), 1, 'a chat opens at its end: the last moment');
  userScroll(c, c.t, 0);
  assert.equal(current(), 0);
  userScroll(c, c.t, 800);
  assert.equal(current(), 1);
});

test('] and [ step through the moments', async () => {
  const c = await openMoments({ messages: [...CHAT(), row('askm_u0000003', 7, 'user', 'A third one'), row('askm_00000003', 8, 'assistant', 'Sure.')] });
  Object.defineProperty(c.t, 'clientHeight', { value: 5000, configurable: true });   // every message on screen
  c.geo.top = 0;
  const rows = c.sent();
  const last = () => c.geo.jumps.at(-1).el;
  c.ticks()[1].click();
  assert.equal(c.press(']').defaultPrevented, true);
  assert.equal(last(), rows[2], '] goes one message on from the last jump');
  assert.equal(c.press(']').defaultPrevented, false, 'nothing after the last');
  assert.equal(c.press('[').defaultPrevented, true);
  assert.equal(last(), rows[1]);
  assert.equal(c.press('[').defaultPrevented, true);
  assert.equal(last(), rows[0]);
  assert.equal(c.press('[').defaultPrevented, false, 'nothing before the first');
});

test('[ typed in the composer types', async () => {
  const c = await openMoments();
  const input = c.$('.ask-input');
  input.focus();
  for (const k of ['[', ']']) assert.equal(c.press(k, input).defaultPrevented, false, k);
  assert.equal(c.geo.jumps.length, 0);
});

test('modifier combos are ignored', async () => {
  const c = await openMoments();
  for (const m of ['metaKey', 'ctrlKey', 'altKey']) assert.equal(c.press('[', c.doc.body, { [m]: true }).defaultPrevented, false, m);
  assert.equal(c.geo.jumps.length, 0);
});

test('Esc dismisses the card first; the Chat page has no chats overlay, so the next Escape is not the panel\'s', async () => {
  const c = await openMoments();
  c.ticks()[0].dispatchEvent(new c.window.Event('pointerover', { bubbles: true }));
  assert.ok(c.$('.chat-moment-card.is-open'));
  const esc = () => new c.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  assert.equal(c.panel.ownsKey(esc()), true);
  assert.equal(c.press('Escape').defaultPrevented, true);
  assert.equal(c.$('.chat-moment-card.is-open'), null, 'one Escape closes one thing');
  assert.equal(c.$('.chat-page').dataset.history, 'closed');
  assert.equal(c.panel.ownsKey(esc()), false);
  assert.equal(c.press('Escape').defaultPrevented, false, 'the page\'s own Escape arms get it');
});

test('dock host and design threads draw no track', async () => {
  const c = await openMoments();
  c.panel.setHost('dock');
  c.flush();
  assert.equal(c.track().hidden, true);
  assert.equal(c.press(']', c.$('.ask-transcript')).defaultPrevented, false);
  assert.equal(c.geo.jumps.length, 0);
  c.panel.setHost('page');
  c.flush();
  assert.equal(c.track().hidden, false);

  const d = await openMoments({ threadOver: { designId: 'd_00000000000a' },
    deps: { designChat: { enabled: () => true, mount() {}, unmount() {} } } });
  assert.equal(d.track().hidden, true);
  assert.equal(d.press(']').defaultPrevented, false);
});

test('a new chat, and a chat with one message, draw no track', async () => {
  const c = await openMoments({ messages: [row('askm_u0000001', 1, 'user', 'Go'),
    row('askm_00000001', 2, 'assistant', 'ok', [cmd(1), model('card_000000aa', 'proposed', 'Add a model'), model('card_000000ab', 'applied', 'Save a model')])] });
  assert.equal(c.track().hidden, true, 'two cards are not two moments');
  const d = await openMoments();
  d.panel.open({ threadId: null });
  await d.settle();
  assert.equal(d.track().hidden, true);
});

test('a chat Worca opened: a card before your first message has no tick', async () => {
  const c = await openMoments({ messages: [row('askm_00000000', 1, 'system', '', [model('card_000000aa', 'proposed', 'Add a model')]), ...CHAT().map((r) => ({ ...r, seq: r.seq + 1 }))] });
  assert.deepEqual(c.names(), NAMES);
});

test('a sent message adds its tick without moving the scroll', async () => {
  const c = await openMoments();
  userScroll(c, c.t, 120);
  assert.equal(c.$('.ask-jump').hidden, false);
  c.geo.writes.length = 0;
  const before = c.ticks();
  c.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: row('askm_u0000003', 7, 'user', 'A third one') });
  c.flush();
  assert.deepEqual(c.names(), [...NAMES, 'A third one']);
  assert.ok(before.every((n, i) => c.ticks()[i] === n), 'the ticks before it keep their buttons');
  assert.deepEqual(c.geo.writes, []);
  assert.equal(c.geo.top, 120);
});

test('a reply being written: the card reads Working…, then its words', async () => {
  const c = await openMoments();
  c.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: row('askm_u0000009', 7, 'user', 'Try the tests again') });
  c.start();
  c.ticks()[2].dispatchEvent(new c.window.Event('pointerover', { bubbles: true }));
  assert.equal(c.$('.chat-moment-title').textContent, 'Try the tests again');
  assert.equal(c.$('.chat-moment-desc').textContent, 'Working…');
  c.push({ type: 'ask-delta', text: 'All **green** now.' });
  assert.equal(c.$('.chat-moment-desc').textContent, 'All green now.');
});

test('the same chat after a reload has the same moments', async () => {
  const card = (c, i) => {
    c.ticks()[i].dispatchEvent(new c.window.Event('pointerover', { bubbles: true }));
    return ['title', 'desc', 'status'].map((part) => c.$(`.chat-moment-${part}`).textContent);
  };
  const a = await openMoments();
  const b = await openMoments();                                    // a second panel on the same saved rows
  assert.deepEqual(b.names(), NAMES);
  assert.deepEqual([b.names(), b.tones()], [a.names(), a.tones()]);
  for (const i of [0, 1]) assert.deepEqual(card(b, i), card(a, i), `moment ${i}`);
  assert.deepEqual(card(b, 0), ['Run the tests', 'ok then', 'Add a model · Waiting for you']);
});

test('a conversation resize redraws the track; destroy disconnects', async () => {
  const c = await openMoments();
  const ro = c.resizeObservers.find((r) => r.targets.includes(c.$('.chat-convo')) && r.targets.includes(c.t));
  assert.ok(ro, 'the track observes the conversation');
  c.window.Element.prototype.getBoundingClientRect = () => rect(0, 0, 0, 0);
  c.geo.writes.length = 0;
  ro.cb([]);
  c.flush();
  assert.equal(c.track().hidden, true);
  assert.deepEqual(c.geo.writes, []);
  c.panel.destroy();
  assert.equal(ro.disconnected, true);
});
