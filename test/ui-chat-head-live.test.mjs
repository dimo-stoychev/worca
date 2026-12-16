// test/ui-chat-head-live.test.mjs — the chat head's live label (chat flow plan C19, D22): a 28px outlined label with the
// status dot that says, first match, how many followed runs need the person, that one is starting, or how many runs and
// agents are working. Hidden when nothing is live. Not a control. jsdom: the painter, then the widget column.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { headLiveOf, paintHeadLive } from '../ui/public/chat/live-strip.mjs';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const A = 'ask_0000000a';
const NOW = Date.parse('2026-12-05T12:00:00.000Z');
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };

const live = (state, agentCount = 1) => ({ follow: { key: `k-${state}-${agentCount}`, ended: false }, card: { state, agentCount } });

test('the head says, first match: needs you, then starting, then runs and agents working; nothing live: none', () => {
  assert.deepEqual(headLiveOf([live('needs-you'), live('working')]), { kind: 'needs-you', text: '1 run needs you' });
  assert.deepEqual(headLiveOf([live('needs-you'), live('needs-you')]), { kind: 'needs-you', text: '2 runs need you' });
  assert.deepEqual(headLiveOf([live('starting', 0), live('working')]), { kind: 'starting', text: '1 run starting' });
  assert.deepEqual(headLiveOf([live('working'), live('working')]), { kind: 'working', text: '2 runs · 2 agents working' });
  assert.deepEqual(headLiveOf([live('working', 1)]), { kind: 'working', text: '1 run · 1 agent working' });
  assert.deepEqual(headLiveOf([live('paused', 0), live('working', 3)]), { kind: 'working', text: '2 runs · 3 agents working' });
  // A follow with no facts yet is starting; an ended follow, or a card that ended before its follow says so, is not live.
  assert.deepEqual(headLiveOf([{ follow: { key: 'k', ended: false }, card: null }]), { kind: 'starting', text: '1 run starting' });
  assert.equal(headLiveOf([{ follow: { key: 'k', ended: true }, card: { state: 'working', agentCount: 1 } }]), null);
  assert.equal(headLiveOf([live('ready'), live('failed'), live('stopped'), live('merged')]), null);
  assert.equal(headLiveOf([]), null);
});

test('the label paints the dot and the words, hides with none, and is no control', () => {
  const { window } = new JSDOM('<!doctype html><span class="chat-head-live" hidden></span>');
  const doc = window.document;
  const el = doc.querySelector('.chat-head-live');
  paintHeadLive(doc, el, { kind: 'needs-you', text: '1 run needs you' });
  assert.equal(el.hidden, false);
  assert.equal(el.textContent, '1 run needs you');
  const dot = el.querySelector(':scope > .status-dot');
  assert.ok(dot.classList.contains('is-amber'), 'amber while a run needs you');
  assert.equal(dot.getAttribute('aria-hidden'), 'true', 'the words say it');
  paintHeadLive(doc, el, { kind: 'working', text: '2 runs · 2 agents working' });
  assert.equal(el.querySelector(':scope > .status-dot'), dot, 'one dot, repainted');
  assert.ok(dot.classList.contains('is-peach') && dot.classList.contains('is-pulse'), 'peach and pulsing while agents work');
  assert.equal(el.querySelector('.chat-head-live-text').textContent, '2 runs · 2 agents working');
  paintHeadLive(doc, el, { kind: 'starting', text: '1 run starting' });
  assert.ok(dot.classList.contains('is-peach'));
  paintHeadLive(doc, el, null);
  assert.equal(el.hidden, true, 'nothing live: hidden');
  assert.equal(el.tagName, 'SPAN');
  assert.equal(el.querySelector('button, a, [tabindex]'), null, 'not a control');
});

/** The panel's head and composer with every slot; the column mounted with a fake ctx and a fake run store. */
function rig({ follows = [], snaps = [], pageW = 1216 } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><header class="chat-head"><span class="chat-head-live" hidden></span>'
    + '<span class="chat-widgets-head"></span></header>'
    + '<div class="ask-composer"><div class="chat-live-strip" hidden></div><div class="chat-widgets-chip" hidden></div>'
    + '<textarea class="ask-input"></textarea></div></div><aside class="chat-widgets" id="chat-widgets"></aside>'
    + '</div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const fetch = async (url) => {
    const u = String(url);
    if (/\/widgets$/.test(u)) return json(200, { rev: 1, widgets: [], folded: [], hidden: [], holds: {} });
    if (/\/follows$/.test(u)) return json(200, { follows });
    return json(404, { error: 'not found' });
  };
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const subs = new Set();
  const runStore = {
    get: (id) => byRun.get(id) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    set(s) { byRun.set(s.runId, s); for (const fn of [...subs]) fn(s.runId, 'state'); },
  };
  const ctx = {
    doc, win, threadId: () => A, view: () => 'thread', host: () => 'page', chatsPushWidth: () => 340,
    watch: () => () => {}, announce: () => {}, attachment: () => null, revealCard: () => {}, closeChats: () => {},
  };
  const host = createChatWidgets({ fetch, storage: null, now: () => NOW, runStore,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {}, notify() {} });
  const live = doc.querySelector('.chat-head-live');
  const handle = host.mount({ page, column: doc.querySelector('.chat-widgets'), scrim: null, chip: doc.querySelector('.chat-widgets-chip'),
    head: doc.querySelector('.chat-widgets-head'), strip: doc.querySelector('.chat-live-strip'), live }, ctx);
  return { page, handle, width, live, runStore };
}

const P = (i) => `0000000${i}`;
const follow = (i, over = {}) => ({ key: `run:${P(i)}`, kind: 'run', run: P(i), liveId: `r${i}`, sequence: null, title: `Run ${i}`,
  project: 'worca', origin: 'track', cardId: null, ended: false, at: '2026-12-05T11:00:00.000Z', ...over });
const held = (i, run) => ({ source: 'live', runId: `r${i}`, pipelineId: P(i), title: `Run ${i}`, projectKey: null, workspaceId: null,
  projectDir: '/w/app', status: run.status, pendingQuestion: run.pendingQuestion || null,
  terminal: ['done', 'stopped', 'error'].includes(run.status), branch: 'feat/x', run });
const ASKING = { ...moment(3), pendingQuestion: { id: 'q1', nodeId: 'n_plan', kind: 'question', questions: [{ question: 'Which database?' }] } };

test('in the column: `2 runs · 2 agents working`, then `1 run needs you`, then `1 run starting`; hidden with none', async () => {
  const r = rig({ follows: [follow(1), follow(2), follow(3, { ended: true })], snaps: [held(1, moment(3)), held(2, moment(6)), held(3, moment(7))] });
  r.handle.relayout();
  await settle();
  assert.equal(r.page.dataset.widgets, 'column', 'the label shows on every width');
  assert.equal(r.live.hidden, false);
  assert.equal(r.live.textContent, '2 runs · 2 agents working');
  r.runStore.set(held(2, ASKING));
  await settle();
  assert.equal(r.live.textContent, '1 run needs you');
  assert.ok(r.live.querySelector('.status-dot').classList.contains('is-amber'));
  // No room: the strip shows, and the label still does.
  r.width.page = 1056;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'chip');
  assert.equal(r.live.hidden, false);
  r.handle.destroy();
  assert.equal(r.live.hidden, true, 'destroy hides it');
  // A follow whose run has no row yet: starting.
  const r2 = rig({ follows: [follow(4)] });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.live.textContent, '1 run starting');
  r2.handle.destroy();
  // Only ended runs: hidden.
  const r3 = rig({ follows: [follow(3, { ended: true })], snaps: [held(3, moment(7))] });
  r3.handle.relayout();
  await settle();
  assert.equal(r3.live.hidden, true);
  r3.handle.destroy();
});
