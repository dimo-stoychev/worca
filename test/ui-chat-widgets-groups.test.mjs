// test/ui-chat-widgets-groups.test.mjs — the runs a chat follows, beside it (chat flow plan C10, C11, C12): each RUN is a
// group named by its title (no project line: a chat works in one project) with the run's card and the widgets about that run, in the follows' order,
// before the loose widgets (a run sequence's runs are groups of their own, never one group); it folds (stored, posted), is said once, and its card's actions reach the run's controls.
// The group has no head of its own (the square cards of the redesign, 2026-12-09): the run's card is its first child,
// there from the first paint (its top row alone until the run's facts come), and the card's top row, the run's name, is
// the group's fold.
// jsdom, a fake `fetch` (the widgets read, the follows read, the run reads), a fake run store and a fake panel ctx.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { BUTTON_SPEC, STRAY_SPEC } from '../tools/button-audit.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const A = 'ask_0000000a';
const B = 'ask_0000000b';
const P = '3f9a1c2e';
const Q = 'c3d4e5f6';
const M = 'abcd1234';
const SEQ = 'seq_5b7c9d1e0f12';

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const deferred = () => { let release; const p = new Promise((r) => { release = r; }); return { p, release }; };
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };
const flush = async (n = 30) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

const doc0 = (widgets, extra = {}) => ({ rev: 1, widgets, folded: [], hidden: [], holds: {}, groupFold: {}, writers: {}, ...extra });
/** C10's Follow. */
const follow = (over = {}) => ({ key: 'card:card_1a2b3c4d', kind: 'run', run: P, liveId: 'r7', sequence: null, title: 'Team invites',
  project: 'worca', origin: 'card', cardId: 'card_1a2b3c4d', ended: false, at: '2026-12-05T11:00:00.000Z', ...over });
const ENDED = follow({ key: `run:${Q}`, run: Q, liveId: null, title: 'Fix the login', project: 'app', origin: 'track', cardId: null, ended: true });
/** A sequence's run, as the server lists it: a run like any other, keyed by its sequence and position. */
const memberF = (position, over = {}) => follow({ key: `seq:${SEQ}:${position}`, run: M, liveId: null, sequence: SEQ, title: 'Roles',
  origin: 'sequence', cardId: null, ...over });

/** A live snapshot as app.js askRunSnapshot gives it. A run that ended settled long ago (its `settled` flag, set by the
 *  hello or the settle frame) unless the case says otherwise (`run.settled: false`): its card is the tab's copy. */
const held = (runId, pipelineId, run, over = {}) => {
  const ended = ['done', 'stopped', 'error'].includes(run.status);
  const r = ended && run.settled === undefined ? { ...run, settled: true } : run;
  return { source: 'live', runId, pipelineId, title: 'Team invites', projectKey: null,
    workspaceId: null, projectDir: '/w/app', status: r.status, pendingQuestion: r.pendingQuestion || null,
    terminal: ended, branch: 'feat/invites', run: r, ...over };
};
const ASKING = { ...moment(3), pendingQuestion: { id: 'q1', nodeId: 'n_plan', kind: 'question', questions: [{ question: 'Which database?' }] } };

function store(snaps = []) {
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const subs = new Set();
  return {
    byRun, subs,
    get: (id) => byRun.get(id) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    poke(id, type) { for (const fn of [...subs]) fn(id, type); },
  };
}

const fileRow = (path) => ({ label: path, state: 'done', open: { artifact: { run: P, path } } });
const PLANS = { id: 'plans', title: 'Plans', about: { run: P }, rows: [fileRow('p1-plan.md'), fileRow('p2-plan.md')] };
const TESTS = { id: 'tests', title: 'Tests', about: { run: P }, rows: [{ label: '212 of 214 pass', state: 'done' }] };
const NOTES = { id: 'notes', title: 'Notes', rows: [{ label: 'Remember the invites' }] };
const BUILD = { id: 'build', title: 'Build', rows: [{ label: 'Build it', bind: { run: Q } }] };

/** A group's run card: its first child. */
const cardOf = (g) => g.querySelector(':scope > section.chat-run-card');
/** A group's fold: the top row of its run card, the run's name. */
const foldOf = (g) => g.querySelector(':scope > section.chat-run-card > .chat-run-top > h3.chat-run-title > button.chat-run-fold');
/** Which of a run card's parts under its top row are hidden: the state's word, the sub-line, the status line, the foot. */
const UNDER = ['.chat-run-state', '.chat-run-change', '.chat-run-line', '.chat-run-foot'];
const hiddenUnder = (card) => UNDER.map((sel) => card.querySelector(sel).hidden);
/** The old head's parts: a group has none of them. */
const OLD_HEAD = '.chat-run-group-head, .chat-run-group-names, .chat-run-group-title, .chat-run-group-fold';

/**
 * The page, the column mounted with a fake ctx. `docs[thread]` answers the widgets read and `follows[thread]` the
 * follows read (an array, a response, or a function of the call count); `other(url)` any other GET (else 404).
 */
function rig({ docs = {}, follows = {}, snaps = [], other = () => null, post = () => json(200, { rev: 2 }), pageW = 1216,
  chatsW = 340, thread = A, revealQuestion = null, controls = null, now = () => Date.parse('2026-12-05T12:00:00.000Z') } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<aside class="chat-history"></aside><div class="chat-convo"><textarea class="ask-input"></textarea></div>'
    + '<aside class="chat-widgets" id="chat-widgets"></aside></div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  const page = doc.querySelector('.chat-page');
  const width = { page: pageW };
  Object.defineProperty(page, 'clientWidth', { get: () => width.page, configurable: true });
  const column = doc.querySelector('.chat-widgets');
  const calls = [];
  const count = (url) => calls.filter((c) => c.method === 'GET' && c.url === url).length;
  const answer = async (src, n, fallback) => {
    const a = typeof src === 'function' ? await src(n) : src;
    if (a && typeof a.status === 'number') return a;
    return fallback(a);
  };
  const fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const call = { url: String(url), method, body: opts.body ? JSON.parse(opts.body) : null };
    calls.push(call);
    if (method === 'POST') return post(call);
    const w = call.url.match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/widgets$/);
    if (w) return answer(docs[w[1]], count(call.url), (a) => json(200, a || doc0([])));
    const f = call.url.match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})\/follows$/);
    if (f) return answer(follows[f[1]], count(call.url), (a) => json(200, { follows: a || [] }));
    return other(call.url) || json(404, { error: 'not found' });
  };
  const runStore = store(snaps);
  const opened = [];
  const said = [];
  const toasts = [];
  const asked = [];
  const state = { thread };
  const ctx = {
    doc, win,
    threadId: () => state.thread,
    view: () => (state.thread ? 'thread' : 'home'),
    host: () => 'page',
    chatsPushWidth: () => chatsW,
    watch: () => () => {},
    announce: (text) => said.push(text),
    attachment: () => null,
    revealCard: () => {},
    revealQuestion: revealQuestion ? (ref) => { asked.push(ref); return revealQuestion(ref); } : undefined,
  };
  const host = createChatWidgets({
    fetch, storage: null, now, runStore, controls,
    openFile: (run, path, ...list) => opened.push(['file', run, path, ...list]),
    openRun: (ref) => opened.push(['run', ref]),
    openGroup: (id) => opened.push(['group', id]),
    openAttachment: () => {},
    notify: (o) => { toasts.push(o); return { el: null, close() {} }; },
  });
  const handle = host.mount({ page, column, scrim: null, chip: null, head: null }, ctx);
  const kids = () => [...column.children].map((n) => (n.matches('.chat-run-group') ? `group:${n.dataset.key}` : `widget:${n.dataset.widget}`));
  const group = (key) => column.querySelector(`:scope > .chat-run-group[data-key="${key}"]`);
  const docked = (key) => [...group(key).querySelectorAll(':scope > section.chat-widget')].map((s) => s.dataset.widget);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const followsRead = (id = A) => count(`/api/ask/threads/${id}/follows`);
  return { win, doc, page, column, calls, handle, host, opened, said, toasts, asked, runStore, width, kids, group, docked, click,
    followsRead, go: (id) => { state.thread = id; } };
}

test('groups come first, in the follows\' order, then the loose widgets in their stored order', async () => {
  const r = rig({ docs: { [A]: doc0([NOTES, PLANS, BUILD]) }, follows: { [A]: [follow(), ENDED] },
    snaps: [held('r7', P, moment(3)), held('r9', Q, moment(7), { title: 'Fix the login' })] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d', `group:run:${Q}`, 'widget:notes']);
  assert.deepEqual(r.docked('card:card_1a2b3c4d'), ['plans'], 'about its run');
  const g = r.group('card:card_1a2b3c4d');
  assert.equal(g.getAttribute('role'), 'group');
  assert.deepEqual([...g.children].map((n) => n.className.split(' ')[0]), ['chat-run-card', 'chat-widget'],
    'no head of its own: the run\'s card first, then the widget about the run');
  const card = cardOf(g);
  assert.equal(card.getAttribute('aria-label'), 'Team invites');
  assert.equal(card.querySelector('.chat-run-name').textContent, 'Team invites', 'the card carries the run\'s name');
  assert.equal(card.querySelector('.chat-run-word').textContent, 'Building', 'the held run\'s card');
  assert.equal(r.page.dataset.widgets, 'column');
  r.handle.destroy();
  assert.equal(r.runStore.subs.size, 0, 'destroy lets the store go');
});

test('a group shows while the widgets read is still out, and when it fails', async () => {
  const out = deferred();
  const r = rig({ docs: { [A]: () => out.p }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d']);
  assert.equal(r.page.dataset.widgets, 'column', 'a group alone opens the column');
  out.release(doc0([NOTES]));
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d', 'widget:notes']);
  r.handle.destroy();
  const r2 = rig({ docs: { [A]: json(500, { error: 'boom' }) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r2.handle.relayout();
  await settle();
  assert.deepEqual(r2.kids(), ['group:card:card_1a2b3c4d']);
  assert.equal(r2.page.dataset.widgets, 'column');
  r2.handle.destroy();
});

test('a widget with about docks in that run\'s group; one whose rows all bind one run docks there too', async () => {
  const r = rig({ docs: { [A]: doc0([TESTS, BUILD, NOTES]) }, follows: { [A]: [follow(), ENDED] },
    snaps: [held('r7', P, moment(3)), held('r9', Q, moment(7))], other: () => null });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.docked('card:card_1a2b3c4d'), ['tests'], '{ about: { run } }');
  assert.deepEqual(r.docked(`run:${Q}`), ['build'], 'every row bound to that run');
  assert.deepEqual(r.kids().slice(2), ['widget:notes']);
  // A run followed by its live id only (no pipeline id yet) is found through the held run.
  const r2 = rig({ docs: { [A]: doc0([TESTS]) }, follows: { [A]: [follow({ run: null })] }, snaps: [held('r7', P, moment(3))] });
  r2.handle.relayout();
  await settle();
  assert.deepEqual(r2.docked('card:card_1a2b3c4d'), ['tests']);
  r.handle.destroy();
  r2.handle.destroy();
  // A widget about the live id itself, the run not held in this tab: it docks too.
  const live = { id: 'live', title: 'Live', about: { run: 'r7' }, rows: [{ label: 'x' }] };
  const r3 = rig({ docs: { [A]: doc0([live]) }, follows: { [A]: [follow({ run: null })] } });
  r3.handle.relayout();
  await settle();
  assert.deepEqual(r3.docked('card:card_1a2b3c4d'), ['live']);
  r3.handle.destroy();
  // One run followed twice (its card's link and a track_run of it): a widget about it docks in the first group only.
  const r4 = rig({ docs: { [A]: doc0([TESTS]) }, follows: { [A]: [follow(), follow({ key: `run:${P}`, cardId: null, origin: 'track' })] },
    snaps: [held('r7', P, moment(3))] });
  r4.handle.relayout();
  await settle();
  assert.deepEqual(r4.docked('card:card_1a2b3c4d'), ['tests']);
  assert.deepEqual(r4.docked(`run:${P}`), []);
  r4.handle.destroy();
});

test('every run of a sequence is a group of its own; a widget about one docks in it, one about the whole sequence stays outside', async () => {
  const member = { id: 'member', title: 'Member', about: { run: M }, rows: [{ label: 'x' }] };
  const whole = { id: 'whole', title: 'Whole', about: { group: SEQ }, rows: [{ label: 'y' }] };
  const r = rig({ docs: { [A]: doc0([member, whole, NOTES]) },
    follows: { [A]: [memberF(2, { title: 'Invites' }), memberF(1, { run: Q, title: 'Roles', ended: true })] },
    snaps: [held('r5', M, moment(3)), held('r9', Q, moment(7))] });
  r.handle.relayout();
  await settle(10);
  assert.deepEqual(r.kids(), [`group:seq:${SEQ}:2`, `group:seq:${SEQ}:1`, 'widget:whole', 'widget:notes'],
    'one group per run, the one at work first; about several runs: loose');
  assert.deepEqual(r.docked(`seq:${SEQ}:2`), ['member']);
  assert.deepEqual(r.docked(`seq:${SEQ}:1`), []);
  assert.deepEqual([...r.column.querySelectorAll(':scope > .chat-run-group > .chat-run-card .chat-run-name')].map((n) => n.textContent),
    ['Invites', 'Roles'], "each card names its own run");
  assert.equal(r.group(`seq:${SEQ}:1`).dataset.folded, 'true', 'the finished run folds by itself');
  assert.ok(!r.calls.some((c) => c.url.startsWith('/api/run-sequences/')), 'no sequence is read');
  r.handle.destroy();
});

test('a follow that is not one run paints no group', async () => {
  const old = follow({ key: `seq:${SEQ}`, kind: 'sequence', run: null, liveId: null, sequence: SEQ, title: 'Roles and invites' });
  const r = rig({ docs: { [A]: doc0([NOTES]) }, follows: { [A]: [old, follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d', 'widget:notes']);
  r.handle.destroy();
});

test('a widget about no followed run stays outside', async () => {
  const stray = { id: 'stray', title: 'Stray', about: { run: 'ffffffff' }, rows: [{ label: 'z' }] };
  const r = rig({ docs: { [A]: doc0([stray, NOTES]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d', 'widget:stray', 'widget:notes']);
  assert.deepEqual(r.docked('card:card_1a2b3c4d'), []);
  r.handle.destroy();
});

test('folded, the docked widgets are hidden and nothing in the card names them', async () => {
  // The widgets answer after the follows, so the docked ones never show loose first.
  const widgets = deferred();
  const r = rig({ docs: { [A]: () => widgets.p },
    follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  widgets.release(doc0([PLANS, TESTS], { groupFold: { 'card:card_1a2b3c4d': 'folded' } }));
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  assert.equal(g.dataset.folded, 'true');
  const card = cardOf(g);
  const cardText = () => card.textContent;
  assert.equal(g.querySelector('.chat-run-sum'), null, 'no line of the widgets\' names');
  assert.ok(!cardText().includes('Plans') && !cardText().includes('Tests'), 'the card does not name them');
  assert.deepEqual([...g.querySelectorAll(':scope > section.chat-widget')].map((s) => s.hidden), [true, true]);
  assert.equal(card.hidden, false, 'the card stays');
  assert.equal(g.firstElementChild, card, 'and stays first: the widgets that came after it dock under it');
  // Folded, the card is one row: the state's mark, the run's name and the state's short word.
  assert.equal(card.dataset.folded, 'true', 'the card folds with its group');
  assert.deepEqual(hiddenUnder(card), [true, true, true, true], 'no state line, no facts line, no status line, no foot');
  assert.equal(card.querySelector('.chat-run-time').hidden, true, 'no clock');
  assert.equal(card.querySelector('.chat-run-mark').hidden, false);
  assert.equal(card.querySelector('.chat-run-mark > .status-dot').dataset.state, 'working', 'the run\'s state as a mark');
  assert.equal(card.querySelector('.chat-run-name').textContent, 'Team invites');
  assert.equal(card.querySelector('.chat-run-short').hidden, false);
  assert.equal(card.querySelector('.chat-run-short').textContent, 'Working', 'the state\'s short word');
  assert.deepEqual(r.said, ['Shown beside the chat: Team invites'], 'a hidden docked widget is not said');
  const fold = foldOf(g);
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(fold.getAttribute('aria-label'), 'Unfold Team invites and its 2 cards', 'the fold says how many cards it hides');
  assert.equal(card.querySelector('.chat-run-hides').textContent, '+2');
  // Opened: the docked widgets show, and the card is whole again.
  r.click(fold);
  await settle();
  assert.equal(g.dataset.folded, 'false');
  assert.deepEqual([...g.querySelectorAll(':scope > section.chat-widget')].map((s) => s.hidden), [false, false]);
  assert.equal(foldOf(g), fold, 'the same button: the card is repainted in place');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  assert.equal(fold.getAttribute('aria-label'), 'Fold Team invites and its 2 cards');
  assert.equal(card.hasAttribute('data-folded'), false);
  assert.deepEqual(hiddenUnder(card), [false, true, false, false], 'the state line, the status line and the foot are back (a live run has no facts line)');
  assert.equal(card.querySelector('.chat-run-word').textContent, 'Building');
  assert.equal(card.querySelector('.chat-run-mark').hidden, true, 'open: the word says the state, no mark');
  assert.equal(card.querySelector('.chat-run-short').hidden, true);
  assert.deepEqual(r.said, ['Shown beside the chat: Team invites', 'Shown beside the chat: Plans', 'Shown beside the chat: Tests'],
    'said once they show');
  r.handle.destroy();
});

test('an ended run is folded until the person opens it; a stored choice wins', async () => {
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow(), ENDED] },
    snaps: [held('r7', P, moment(3)), held('r9', Q, moment(7))] });
  r.handle.relayout();
  await settle();
  assert.equal(r.group('card:card_1a2b3c4d').dataset.folded, 'false', 'going: open');
  assert.equal(r.group(`run:${Q}`).dataset.folded, 'true', 'ended: folded');
  const fold = foldOf(r.group(`run:${Q}`));
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(fold.getAttribute('aria-label'), 'Unfold Fix the login');
  r.click(fold);
  await settle();
  assert.equal(r.group(`run:${Q}`).dataset.folded, 'false');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  const posts = r.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(posts.map((c) => [c.url, c.body]), [[`/api/ask/threads/${A}/widgets/groups/run:${Q}`, { folded: false }]]);
  r.handle.destroy();
  const r2 = rig({ docs: { [A]: doc0([], { groupFold: { [`run:${Q}`]: 'open', 'card:card_1a2b3c4d': 'folded' } }) },
    follows: { [A]: [follow(), ENDED] }, snaps: [held('r7', P, moment(3)), held('r9', Q, moment(7))] });
  r2.handle.relayout();
  await settle();
  assert.equal(r2.group(`run:${Q}`).dataset.folded, 'false');
  assert.equal(r2.group('card:card_1a2b3c4d').dataset.folded, 'true');
  r2.handle.destroy();
});

test('the fold is the run card\'s top row: a press is posted to …/widgets/groups/card:card_1a2b3c4d as { folded: true }; a refusal puts it back', async () => {
  let fail = false;
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))],
    post: () => (fail ? json(400, { error: 'invalid group key' }) : json(200, { rev: 2 })) });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  const card = cardOf(g);
  const fold = foldOf(g);
  assert.ok(fold, 'the card\'s heading holds the fold');
  assert.equal(fold.type, 'button');
  assert.equal(fold.querySelector('.chat-run-name').textContent, 'Team invites', 'the run\'s name is what is pressed');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  assert.equal(fold.getAttribute('aria-label'), 'Fold Team invites');
  fold.focus();
  r.click(fold);
  assert.equal(g.dataset.folded, 'true', 'at once');
  assert.equal(card.dataset.folded, 'true', 'the card with its group');
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(fold.getAttribute('aria-label'), 'Unfold Team invites');
  assert.equal(foldOf(g), fold, 'the same button, repainted in place');
  assert.equal(r.doc.activeElement, fold, 'so the focus stays on it');
  await settle();
  const posts = () => r.calls.filter((c) => c.method === 'POST');
  assert.equal(posts().length, 1, 'one press, one post');
  assert.equal(posts()[0].url, `/api/ask/threads/${A}/widgets/groups/card:card_1a2b3c4d`);
  assert.deepEqual(posts()[0].body, { folded: true });
  assert.equal(g.dataset.folded, 'true', 'kept after the answer');
  fail = true;
  r.click(fold);
  assert.equal(g.dataset.folded, 'false');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  await settle();
  assert.deepEqual(posts().at(-1).body, { folded: false });
  assert.equal(g.dataset.folded, 'true', 'refused: back as it was');
  assert.equal(card.dataset.folded, 'true');
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(fold.getAttribute('aria-label'), 'Unfold Team invites');
  assert.equal(r.toasts.at(-1).title, 'Could not open the run.');
  assert.equal(r.toasts.at(-1).detail, 'invalid group key');
  r.handle.destroy();
  // A fold the server refuses is put back too: the group is open again.
  const r2 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))],
    post: () => json(500, { error: 'disk full' }) });
  r2.handle.relayout();
  await settle();
  const g2 = r2.group('card:card_1a2b3c4d');
  r2.click(foldOf(g2));
  assert.equal(g2.dataset.folded, 'true');
  await settle();
  assert.equal(g2.dataset.folded, 'false', 'refused: open again');
  assert.equal(foldOf(g2).getAttribute('aria-expanded'), 'true');
  assert.equal(cardOf(g2).hasAttribute('data-folded'), false);
  assert.equal(r2.toasts.at(-1).title, 'Could not fold the run.');
  assert.equal(r2.toasts.at(-1).detail, 'disk full');
  r2.handle.destroy();
});

test('the group is named "Team invites": it has no head of its own, its card is its first child and carries the name and the fold, no project line even when the follow names one', async () => {
  const r = rig({ docs: { [A]: doc0([TESTS]) }, follows: { [A]: [follow(), follow({ key: `run:${Q}`, run: Q, liveId: null, project: null, title: 'Loose run' })] },
    snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  assert.equal(follow().project, 'worca', 'the follow names its project');
  assert.equal(g.getAttribute('aria-label'), 'Team invites', 'the title alone');
  assert.equal(g.querySelector('.chat-run-group-project, .chat-run-group-project-name'), null, 'no project line');
  assert.equal(r.column.querySelector(OLD_HEAD), null, 'no head, no title and no fold button of the group\'s own');
  assert.ok(g.firstElementChild.matches('section.chat-run-card'), 'its first child is the run\'s card');
  assert.deepEqual([...g.children].map((n) => n.className.split(' ')[0]), ['chat-run-card', 'chat-widget']);
  // The card's top row: the heading, which is the fold and holds the name, then the clock. Nothing else.
  const card = cardOf(g);
  const top = card.firstElementChild;
  assert.equal(top.className, 'chat-run-top');
  assert.deepEqual([...top.children].map((n) => `${n.tagName.toLowerCase()}.${n.className}`), ['h3.chat-run-title', 'span.chat-run-time']);
  assert.equal(g.querySelectorAll('h3.chat-run-title').length, 1, 'one heading for the run');
  const h3 = top.querySelector('h3.chat-run-title');
  assert.deepEqual([...h3.children].map((n) => `${n.tagName.toLowerCase()}.${n.className}`), ['button.chat-run-fold'], 'the heading is the fold');
  const fold = foldOf(g);
  assert.deepEqual([...fold.children].map((n) => n.className.split(' ').at(-1)),
    ['chat-run-mark', 'chat-run-name', 'chat-run-short', 'chat-run-hides', 'chat-run-chev'],
    'the mark, the name, the short word, the count of the cards it hides and the chevron');
  assert.equal(fold.querySelector('.chat-run-name').textContent, 'Team invites');
  assert.equal(fold.querySelectorAll('svg').length - fold.querySelectorAll('.chat-run-mark svg').length, 1, 'the chevron is its one icon: no folder icon');
  assert.ok(fold.querySelector('.chat-run-chev svg'));
  assert.ok(!top.textContent.includes('worca'), 'the project is not written');
  // The fold is a control the button audit knows by its exact name (it is no .btn: it reads as the card's name).
  assert.equal(fold.type, 'button');
  assert.equal(fold.classList.contains('btn'), false);
  assert.ok(BUTTON_SPEC.controls.includes('button.chat-run-fold'));
  assert.ok(STRAY_SPEC.allow.includes('button.chat-run-fold'));
  const bare = r.group(`run:${Q}`);
  assert.equal(bare.getAttribute('aria-label'), 'Loose run');
  assert.equal(bare.querySelector('.chat-run-group-project'), null);
  assert.ok(bare.firstElementChild.matches('section.chat-run-card'));
  assert.equal(foldOf(bare).querySelector('.chat-run-name').textContent, 'Loose run');
  r.handle.destroy();
});

test('every button of a group is a .btn or a control the button audit knows', async () => {
  const controls = { resume() {}, openShipIt() {}, prHost: () => true };
  const r = rig({ docs: { [A]: doc0([PLANS, TESTS], { groupFold: { [`run:${Q}`]: 'open' } }) }, follows: { [A]: [follow(), ENDED] }, controls,
    snaps: [held('r7', P, ASKING), held('r9', Q, moment(7), { title: 'Fix the login' })] });
  r.handle.relayout();
  await settle();
  const buttons = [...r.column.querySelectorAll(':scope > .chat-run-group button')];
  assert.ok(buttons.length > 8, 'the folds, the file, the actions, the docked cards\' own');
  assert.equal(buttons.filter((b) => b.matches('button.chat-run-fold')).length, 2, 'one fold per group');
  const known = BUTTON_SPEC.controls.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.closest(known)).map((b) => b.className), []);
  const allow = STRAY_SPEC.allow.join(',');
  assert.deepEqual(buttons.filter((b) => !b.classList.contains('btn') && !b.matches(allow)).map((b) => b.className), [],
    'a live audit counts no stray');
  assert.deepEqual(buttons.filter((b) => b.type !== 'button').map((b) => b.className), [], 'none submits');
  r.handle.destroy();
});

test('a re-read moves the groups: one that left goes, a kept group keeps its title for a name, a failure keeps them, a 404 clears them', async () => {
  const answers = [[follow(), ENDED], [follow({ project: null })], json(500, { error: 'boom' }), json(404, { error: 'thread not found' })];
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: (n) => answers[n - 1] },
    snaps: [held('r7', P, moment(3)), held('r9', Q, moment(7))] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d', `group:run:${Q}`]);
  const g = r.group('card:card_1a2b3c4d');
  assert.equal(g.querySelector('.chat-run-group-project'), null, 'a project in the follow: no project line');
  assert.equal(g.getAttribute('aria-label'), 'Team invites');
  r.handle.reload();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d'], 'the ended run left the follows');
  assert.equal(r.group('card:card_1a2b3c4d'), g, 'the same group, kept');
  assert.equal(g.querySelector('.chat-run-group-project'), null, 'no project now: still no project line');
  assert.equal(g.getAttribute('aria-label'), 'Team invites');
  r.handle.reload();
  await settle();
  assert.deepEqual(r.kids(), ['group:card:card_1a2b3c4d'], 'a failed read keeps what is shown');
  r.handle.reload();
  await settle();
  assert.deepEqual(r.kids(), [], 'the chat is gone: no group');
  r.handle.destroy();
});

test('an older follows answer paints nothing over a newer one', async () => {
  const first = deferred();
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: (n) => (n === 1 ? first.p : []) }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  r.handle.reload();
  await settle();
  assert.deepEqual(r.kids(), []);
  first.release(json(200, { follows: [follow()] }));
  await settle();
  assert.deepEqual(r.kids(), [], 'the first read answered last: dropped');
  r.handle.destroy();
});

test('a run the column knows no facts of yet shows its card\'s top row alone (data-empty): the name and the fold are there from the first paint', async () => {
  const read = deferred();
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow({ run: 'deadbeef', liveId: null })] },
    other: (url) => (url === '/api/ask/runs/deadbeef' ? read.p : null) });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  const card = cardOf(g);
  assert.ok(card, 'its read still out: the card is in the group all the same');
  assert.equal(g.firstElementChild, card);
  assert.equal(card.hidden, false, 'never hidden: it carries the run\'s name and the fold');
  assert.equal(card.dataset.empty, 'true', 'no facts yet');
  assert.equal(card.dataset.state, '');
  assert.equal(card.hasAttribute('data-folded'), false, 'empty is not folded');
  assert.equal(card.getAttribute('aria-label'), 'Team invites');
  assert.equal(card.querySelector('.chat-run-name').textContent, 'Team invites', 'the name, from the follow');
  assert.deepEqual(hiddenUnder(card), [true, true, true, true], 'the top row alone');
  assert.deepEqual(['.chat-run-mark', '.chat-run-short', '.chat-run-time', '.chat-run-strip', '.chat-run-wait'].map((sel) => card.querySelector(sel).hidden),
    [true, true, true, true, true], 'no mark, no word, no clock: nothing is known');
  const fold = foldOf(g);
  assert.equal(fold.getAttribute('aria-expanded'), 'true', 'the group is open');
  assert.equal(fold.getAttribute('aria-label'), 'Fold Team invites');
  // The read answers (no row yet, the run has not ended): the same card, now the starting run's.
  read.release(json(404, { error: 'not found' }));
  await settle();
  assert.equal(cardOf(g), card, 'the same card, painted in place');
  assert.equal(card.hidden, false);
  assert.equal(card.hasAttribute('data-empty'), false, 'read: the card is whole');
  assert.equal(card.dataset.state, 'starting');
  assert.equal(card.querySelector('.chat-run-word').hidden, false);
  assert.equal(card.querySelector('.chat-run-word').textContent, 'Starting');
  assert.equal(card.querySelector('.chat-run-foot').hidden, false, 'the foot shows who gets it ready');
  assert.equal(card.querySelector('.chat-run-agent-name').textContent, 'Worca');
  // A run that only starts has no status line yet: the line's host holds nothing, so it does not show (its painter
  // hides a host it has no line for).
  assert.equal(card.querySelector('.chat-run-line').children.length, 0, 'no line is drawn yet');
  assert.equal(card.querySelector('.chat-run-line').hidden, true, 'no line, no host');
  r.handle.destroy();
  // The fold works before the facts come: it is the card's own top row, and the card is there.
  const read2 = deferred();
  const r2 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow({ run: 'deadbeef', liveId: null })] },
    other: (url) => (url === '/api/ask/runs/deadbeef' ? read2.p : null) });
  r2.handle.relayout();
  await settle();
  const g2 = r2.group('card:card_1a2b3c4d');
  r2.click(foldOf(g2));
  await settle();
  assert.equal(g2.dataset.folded, 'true');
  assert.equal(foldOf(g2).getAttribute('aria-expanded'), 'false');
  assert.deepEqual(r2.calls.filter((c) => c.method === 'POST').map((c) => [c.url, c.body]),
    [[`/api/ask/threads/${A}/widgets/groups/card:card_1a2b3c4d`, { folded: true }]]);
  assert.equal(cardOf(g2).dataset.empty, 'true', 'still no facts');
  // Its facts come while it is folded: one row, with the state's mark and short word now.
  read2.release(json(404, { error: 'not found' }));
  await settle();
  assert.equal(cardOf(g2).hasAttribute('data-empty'), false);
  assert.equal(cardOf(g2).dataset.folded, 'true');
  assert.deepEqual(hiddenUnder(cardOf(g2)), [true, true, true, true]);
  assert.equal(cardOf(g2).querySelector('.chat-run-short').hidden, false);
  assert.equal(cardOf(g2).querySelector('.chat-run-short').textContent, 'Starting');
  r2.handle.destroy();
});

test('the run line is handed the column\'s width less 56 (the group\'s 9 and the card\'s 19, each side)', async () => {
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  const cw = { v: 0 };
  Object.defineProperty(r.column, 'clientWidth', { get: () => cw.v, configurable: true });
  r.handle.relayout();
  await settle();
  const card = cardOf(r.group('card:card_1a2b3c4d'));
  const n = card.querySelectorAll('.chat-run-line .rl-dot').length;
  assert.ok(n > 1, 'the line has its stops');
  // jsdom lays nothing out, but the line says how dense its stops are at the width it was given: 2 under 4px a stop,
  // 1 under 8px, else 0 (run-line.mjs layoutRunLine). So the width it got is read back from the line itself.
  const dense = (w) => {
    cw.v = w;
    r.handle.relayout();
    return card.querySelector('.chat-run-line .rl').getAttribute('data-dense');
  };
  assert.equal(dense(56 + 8 * n), '0', `${8 * n}px for the line: 8px a stop`);
  assert.equal(dense(56 + 8 * n - 1), '1', 'one pixel less');
  assert.equal(dense(56 + 4 * n), '1');
  assert.equal(dense(56 + 4 * n - 1), '2', 'under 4px a stop');
  assert.equal(dense(57), '2', 'one pixel is left for the line');
  assert.equal(dense(288), '0', 'the card\'s own width: 232px for the line');
  // A column no wider than the insets leaves the line no width: nothing is painted for it.
  let reads = 0;
  const get = r.runStore.get;
  r.runStore.get = (id) => { reads += 1; return get(id); };
  cw.v = 56;
  r.handle.relayout();
  assert.ok(reads > 0, '288 → 56: the width went');
  reads = 0;
  cw.v = 40;
  r.handle.relayout();
  assert.equal(reads, 0, '56 and 40 are both no width: no paint');
  cw.v = 57;
  r.handle.relayout();
  assert.ok(reads > 0, 'a pixel of width: painted again');
  r.handle.destroy();
});

test('a new column width paints the run cards again (their status lines take the width); the same width does not', async () => {
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  const cw = { v: 0 };
  Object.defineProperty(r.column, 'clientWidth', { get: () => cw.v, configurable: true });
  r.handle.relayout();
  await settle();
  // jsdom lays nothing out, so the line reads the same at any width: count the paints by the card's store reads.
  let reads = 0;
  const get = r.runStore.get;
  r.runStore.get = (id) => { reads += 1; return get(id); };
  r.handle.relayout();
  assert.equal(reads, 0, 'the same width: no paint');
  cw.v = 336;
  r.handle.relayout();
  assert.ok(reads > 0, 'a new width: painted again');
  reads = 0;
  r.handle.relayout();
  assert.equal(reads, 0);
  r.handle.destroy();
});

test('a new group is said once per chat; a re-read or a chat switch does not say it again', async () => {
  const r = rig({ docs: { [A]: doc0([]), [B]: doc0([]) }, follows: { [A]: [follow()], [B]: [] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.said, ['Shown beside the chat: Team invites']);
  r.handle.reload();
  await settle();
  r.go(B);
  r.handle.relayout();
  await settle();
  r.go(A);
  r.handle.relayout();
  await settle();
  assert.deepEqual(r.said, ['Shown beside the chat: Team invites']);
  r.handle.destroy();
});

test('hiding a docked widget moves the focus to its neighbour in the group, else to the group\'s fold: the run card\'s top row', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS, TESTS, NOTES]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  const hideOf = (id) => g.querySelector(`section.chat-widget[data-widget="${id}"] .chat-widget-hide`);
  r.click(hideOf('plans'));
  assert.equal(r.doc.activeElement, g.querySelector('section.chat-widget[data-widget="tests"] .chat-widget-fold'), 'the next card in the group');
  await settle();
  r.click(hideOf('tests'));
  assert.ok(foldOf(g), 'the run card\'s fold');
  assert.equal(r.doc.activeElement, foldOf(g), 'none left in the group: the run card\'s fold (its name), not the loose card');
  assert.notEqual(r.doc.activeElement, r.column.querySelector(':scope > section.chat-widget[data-widget="notes"] .chat-widget-fold'));
  assert.deepEqual([...g.children].map((n) => n.className.split(' ')[0]), ['chat-run-card'], 'the group is its card alone now');
  r.handle.destroy();
  // The last card of a group hidden: the card before it in the group, not the loose card after the group.
  const r2 = rig({ docs: { [A]: doc0([PLANS, TESTS, NOTES]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r2.handle.relayout();
  await settle();
  const g2 = r2.group('card:card_1a2b3c4d');
  r2.click(g2.querySelector('section.chat-widget[data-widget="tests"] .chat-widget-hide'));
  assert.equal(r2.doc.activeElement, g2.querySelector('section.chat-widget[data-widget="plans"] .chat-widget-fold'));
  r2.handle.destroy();
});

test('Answer reveals the run\'s question card, and opens the run when the chat holds none', async () => {
  let shows = true;
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, ASKING)], revealQuestion: () => shows });
  r.handle.relayout();
  await settle();
  // What the run waits on is said in the card; its action is a full button at the card's foot.
  const g = r.group('card:card_1a2b3c4d');
  assert.equal(g.querySelector('.chat-run-wait').hidden, false);
  assert.equal(g.querySelector('.chat-run-wait-text').textContent, 'Which database?');
  assert.equal(g.querySelector('.chat-run-wait button'), null, 'the wait block holds no button');
  const btn = g.querySelector('.chat-run-foot > .chat-run-acts > button.chat-run-act-main');
  assert.equal(btn.hidden, false);
  assert.equal(btn.textContent, 'Answer');
  r.click(btn);
  assert.equal(r.asked.length, 1);
  assert.equal(r.asked[0].pipelineId, P);
  assert.equal(r.asked[0].runId, 'r7');
  assert.deepEqual(r.opened, [], 'revealed: nothing opens');
  shows = false;
  r.click(btn);
  assert.equal(r.opened.length, 1);
  assert.equal(r.opened[0][0], 'run');
  assert.equal(r.opened[0][1].pipelineId, P);
  assert.equal(r.opened[0][1].projectDir, '/w/app', 'the fullest reference');
  r.handle.destroy();
});

test('the card\'s actions reach the run\'s controls: Resume, Create PR, Open; a sequence\'s run opens itself', async () => {
  const done = [];
  const controls = { resume: (ref) => done.push(['resume', ref.pipelineId]), openShipIt: (ref) => done.push(['ship', ref.pipelineId]),
    prHost: () => true };
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow(), ENDED] }, controls,
    snaps: [held('r7', P, { ...moment(3), status: 'paused', lastAction: { kind: 'pause', by: 'person' } }),
      held('r9', Q, moment(7), { title: 'Fix the login' })] });
  r.handle.relayout();
  await settle();
  // The actions are the card's foot: `.chat-run-acts` holds Open, the main action and the pull request's link.
  const actsOf = (g) => g.querySelector(':scope > section.chat-run-card > .chat-run-foot > .chat-run-acts');
  const shownActs = (g) => [...actsOf(g).children].filter((n) => !n.hidden).map((n) => n.textContent);
  /** A folded card is one row, its foot and so its actions are not on show: the person opens the group first. */
  const unfold = async (rg, g) => {
    assert.equal(g.dataset.folded, 'true', 'an ended run folds by itself');
    assert.equal(g.querySelector('.chat-run-foot').hidden, true, 'folded: the foot, and the actions in it, are not on show');
    rg.click(foldOf(g));
    await settle();
    assert.equal(g.dataset.folded, 'false');
    assert.equal(g.querySelector('.chat-run-foot').hidden, false, 'opened: the actions are back');
  };
  const going = r.group('card:card_1a2b3c4d');
  assert.equal(going.querySelector('.chat-run-wait button'), null, 'the wait block holds no button');
  assert.deepEqual(shownActs(going), ['Resume'], 'what the run waits on has the card\'s one action');
  const resume = actsOf(going).querySelector(':scope > button.chat-run-act-main');
  assert.equal(resume.textContent, 'Resume');
  r.click(resume);
  const ended = r.group(`run:${Q}`);
  await unfold(r, ended);
  assert.equal(actsOf(ended).dataset.act, 'create-pr');
  assert.deepEqual(shownActs(ended), ['Open', 'Create PR'], 'Open stands beside an Advanced action, the main one last');
  const create = actsOf(ended).querySelector(':scope > button.chat-run-act-main');
  assert.equal(create.textContent, 'Create PR');
  assert.equal(create.dataset.minLevel, 'advanced');
  r.click(create);
  r.click(actsOf(ended).querySelector(':scope > button.chat-run-act-open'));
  assert.deepEqual(done, [['resume', P], ['ship', Q]]);
  assert.deepEqual(r.opened.map((o) => [o[0], o[1].pipelineId]), [['run', Q]], 'Open opens the run');
  r.handle.destroy();
  // No pull request host: no Create PR, the card only opens.
  const r2 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [ENDED] }, controls: { ...controls, prHost: () => false },
    snaps: [held('r9', Q, moment(7))] });
  r2.handle.relayout();
  await settle();
  await unfold(r2, r2.group(`run:${Q}`));
  assert.equal(actsOf(r2.group(`run:${Q}`)).dataset.act, 'open');
  assert.deepEqual(shownActs(r2.group(`run:${Q}`)), ['Open'], 'no Create PR');
  r2.handle.destroy();
  // A sequence's finished run: its Open opens that run, as any run's does.
  const r3 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [memberF(1, { ended: true })] }, snaps: [held('r5', M, moment(7))] });
  r3.handle.relayout();
  await settle(10);
  await unfold(r3, r3.group(`seq:${SEQ}:1`));
  assert.deepEqual(shownActs(r3.group(`seq:${SEQ}:1`)), ['Open']);
  const open = actsOf(r3.group(`seq:${SEQ}:1`)).querySelector(':scope > button.chat-run-act-open');
  assert.equal(open.textContent, 'Open');
  r3.click(open);
  assert.deepEqual(r3.opened.map((o) => [o[0], o[1].pipelineId]), [['run', M]]);
  r3.handle.destroy();
  // View PR opens the pull request in a new tab, away from the chat.
  const PR = { url: 'https://github.com/acme/app/pull/12', number: 12, state: 'open' };
  const r4 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [ENDED] }, controls, snaps: [held('r9', Q, moment(7), { pr: PR })] });
  const tabs = [];
  r4.win.open = (...a) => { tabs.push(a); return null; };
  r4.handle.relayout();
  await settle();
  await unfold(r4, r4.group(`run:${Q}`));
  assert.equal(actsOf(r4.group(`run:${Q}`)).dataset.act, 'view-pr');
  assert.deepEqual(shownActs(r4.group(`run:${Q}`)), ['View PR'], 'the link alone');
  const link = actsOf(r4.group(`run:${Q}`)).querySelector(':scope > a.chat-run-act-link');
  assert.equal(link.hidden, false);
  assert.equal(link.getAttribute('href'), PR.url);
  r4.click(link);
  assert.deepEqual(tabs, [[PR.url, '_blank', 'noopener']]);
  assert.deepEqual(r4.opened, [], 'the chat stays');
  r4.handle.destroy();
});

test('the follows are read again 400 ms after a run of this chat moves, a card of it starts, a group changes or a reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await flush();
  assert.equal(r.followsRead(), 1);
  const later = async (frame, n) => {
    r.handle.onFrame(frame);
    r.handle.onFrame(frame);   // frames close together read once
    t.mock.timers.tick(399);
    await flush();
    assert.equal(r.followsRead(), n - 1, `${frame.type}: not before 400 ms`);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(r.followsRead(), n, frame.type);
  };
  await later({ type: 'ask-run-status', threadId: A, runId: 'r7', status: 'running' }, 2);
  // Another chat's frames, a card already followed, a group edit while no sequence is followed: no read.
  for (const frame of [{ type: 'ask-run-status', threadId: B, runId: 'x' },
    { type: 'ask-card', threadId: A, block: { kind: 'card', id: 'card_1a2b3c4d', state: 'started' } },
    { type: 'ask-card', threadId: A, block: { kind: 'card', id: 'card_99999999', state: 'proposed' } },
    { type: 'run-groups-changed' }]) r.handle.onFrame(frame);
  t.mock.timers.tick(500);
  await flush();
  assert.equal(r.followsRead(), 2, 'nothing new to follow');
  // The person moved to another chat before the 400 ms: the old chat is not read (the column hears of it later).
  r.handle.onFrame({ type: 'ask-run-status', threadId: A, runId: 'r7' });
  r.go(B);
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.followsRead(), 2, 'not read for a chat no longer shown');
  r.go(A);
  // Away and back within the 400 ms: the read the switch made is the one read.
  r.handle.onFrame({ type: 'ask-run-status', threadId: A, runId: 'r7' });
  r.go(B);
  r.handle.relayout();
  await flush();
  r.go(A);
  r.handle.relayout();
  await flush();
  assert.equal(r.followsRead(), 3, 'the switch back read it');
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.followsRead(), 3, 'the frame before the switch reads nothing more');
  await later({ type: 'ask-card', threadId: A, block: { kind: 'card', id: 'card_99999999', state: 'started' } }, 4);
  await later({ type: 'ask-message', threadId: A, message: { blocks: [{ kind: 'card', id: 'card_88888888', state: 'started' }] } }, 5);
  r.handle.destroy();
  // A sequence's run followed: a group edit reads again (its next run is a new follow). A reconnect (the panel's
  // reload) reads at once.
  const r2 = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [memberF(1)] } });
  r2.handle.relayout();
  await flush();
  assert.equal(r2.followsRead(), 1);
  await (async () => {
    r2.handle.onFrame({ type: 'run-groups-changed' });
    t.mock.timers.tick(400);
    await flush();
    assert.equal(r2.followsRead(), 2);
  })();
  r2.handle.reload();
  await flush();
  assert.equal(r2.followsRead(), 3);
  r2.handle.destroy();
});

test('the host hands each frame to every mounted column; a destroyed one takes none', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await flush();
  r.host.onFrame({ type: 'ask-run-status', threadId: A, runId: 'r7' });
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.followsRead(), 2);
  r.handle.destroy();
  r.host.onFrame({ type: 'ask-run-status', threadId: A, runId: 'r7' });
  t.mock.timers.tick(400);
  await flush();
  assert.equal(r.followsRead(), 2);
});

// Chat widgets fixes C2, C3: a run's settle, pull request and watch frames name no chat; each reads the run's card
// again, so an ended run's card moves on with no new run frame.
test('a settle, a pull request and a watch frame read the run\'s card again; the card says Done with no new run frame', async () => {
  const RUN_Q = `/api/ask/runs/${Q}`;
  const DROPPED = { source: 'main', feature: 'f', branchDeleted: { reason: 'unchanged', at: 'x' } };
  let finishing = true;
  const body = () => json(200, { state: { id: Q, title: 'Fix the login', projectKey: 'app-0001', target: 'project', ...moment(7), branch: DROPPED },
    live: null, extras: null, finishing });
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [ENDED] }, other: (url) => (url === RUN_Q ? body() : null),
    snaps: [held('r9', Q, { ...moment(7), settled: false }, { title: 'Fix the login' })] });
  const reads = () => r.calls.filter((c) => c.method === 'GET' && c.url === RUN_Q).length;
  r.handle.relayout();
  await settle();
  assert.equal(reads(), 1);
  const short = () => r.group(`run:${Q}`).querySelector('.chat-run-short').textContent;
  assert.equal(short(), 'Finishing');
  finishing = false;
  r.handle.onFrame({ type: 'pipelines-changed', settledRunId: 'r9' });   // the settle frame names the live id
  await settle();
  assert.equal(reads(), 2, 'the settle frame reads it again');
  assert.equal(short(), 'Done', 'repainted by the read');
  r.handle.onFrame({ type: 'run-pr-changed', pipelineId: Q });
  await settle();
  assert.equal(reads(), 3, 'a pull request frame');
  r.host.onFrame({ type: 'pr-watch-changed', pipelineId: Q, projectKey: 'app-0001' });
  await settle();
  assert.equal(reads(), 4, 'a watch frame, through the host');
  for (const frame of [{ type: 'pipelines-changed' }, { type: 'pipelines-changed', settledRunId: 'zz' }, { type: 'run-pr-changed', pipelineId: P }]) {
    r.handle.onFrame(frame);
  }
  await settle();
  assert.equal(reads(), 4, 'a frame for no run the chat follows reads nothing');
  r.go(null);
  r.handle.onFrame({ type: 'run-pr-changed', pipelineId: Q });
  await settle();
  assert.equal(reads(), 4, 'no chat on screen');
  r.handle.destroy();
});

test('Create PR that answers an error says it with the app\'s title; a Cancel says nothing', async () => {
  let answer = { opened: false, error: 'This run is not in History yet.' };
  const shipped = [];
  const controls = { resume() {}, openShipIt: async (ref) => { shipped.push(ref.pipelineId); return answer; }, prHost: () => true };
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [ENDED] }, controls, snaps: [held('r9', Q, moment(7), { title: 'Fix the login' })] });
  r.handle.relayout();
  await settle();
  const g = r.group(`run:${Q}`);
  r.click(foldOf(g));
  await settle();
  const create = g.querySelector('.chat-run-foot .chat-run-act-main');
  assert.equal(create.textContent, 'Create PR');
  r.click(create);
  await settle();
  assert.deepEqual(shipped, [Q]);
  assert.deepEqual(r.toasts.map((o) => [o.tone, o.title, o.detail]), [['err', 'Could not create PR', 'This run is not in History yet.']]);
  answer = { opened: false };
  r.click(create);
  await settle();
  assert.equal(r.toasts.length, 1, 'a Cancel is no failure');
  answer = { opened: true, url: 'https://github.com/acme/app/pull/3' };
  r.click(create);
  await settle();
  assert.equal(r.toasts.length, 1);
  // A dialog that throws is a failure too: said once, with its message.
  controls.openShipIt = async () => { throw new Error('The dialog could not load.'); };
  r.click(create);
  await settle();
  assert.deepEqual(r.toasts.slice(1).map((o) => [o.tone, o.title, o.detail]), [['err', 'Could not create PR', 'The dialog could not load.']]);
  r.handle.destroy();
});

test('a group\'s clock ticks while it shows, and stands still while the column is folded to the chip', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let clock = Date.parse('2026-12-05T12:00:00.000Z');
  const run = { ...moment(3), elapsedMs: 60_000, elapsedSince: new Date(clock).toISOString() };
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, run)], now: () => clock });
  r.handle.relayout();
  await flush();
  const time = () => r.group('card:card_1a2b3c4d').querySelector('.chat-run-time').textContent;
  assert.equal(time(), '1:00');
  clock += 2000;
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(time(), '1:02', 'shown: it ticks');
  r.width.page = 900;                 // no room: the chip (no sheet open)
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'none');
  const before = time();
  clock += 5000;
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(time(), before, 'not shown: no tick repaints it');
  // The column back, but the Chat page hidden (the app hides a page with the class; the attribute counts too).
  r.width.page = 1216;
  r.handle.relayout();
  assert.equal(r.page.dataset.widgets, 'column');
  clock += 1000;
  t.mock.timers.tick(1000);
  await flush();
  const shown = time();
  assert.notEqual(shown, before, 'the column back: it ticks again');
  for (const hide of [(on) => r.page.classList.toggle('hidden', on), (on) => r.page.toggleAttribute('hidden', on)]) {
    hide(true);
    clock += 3000;
    t.mock.timers.tick(3000);
    await flush();
    assert.equal(time(), shown, 'the page hidden: no tick repaints it');
    hide(false);
  }
  r.handle.destroy();
});

// Chat flow D23, C9's planRowsOf: a planning run's group has a Plans card of its own, docked first. Its rows are the
// plans that run writes: the tasks of its step with task cells (read by the column's facts). A written plan is done,
// while and after another run builds it: that run has its own group.
test('a planning run\'s group has a Plans card first, with a row per plan; a written plan is done', async () => {
  const tasks = [
    { node: 'n_implementer', id: 't1', title: 'Data model and roles', status: 'done' },
    { node: 'n_implementer', id: 't2', title: 'Invite emails', status: 'running' },
    { node: 'n_reviewer', id: 'x1', title: 'Another step\'s task', status: 'pending' },
    { node: 'n_implementer', id: 't3', title: 'Accept page', status: 'pending' },
    { node: 'n_implementer', id: 't4', title: 'Seat limits', status: 'error' },
  ];
  const listed = deferred();
  const runTests = { id: 'tests', title: 'Tests', about: { run: M }, rows: [{ label: '212 of 214 pass', state: 'done' }] };
  const planF = memberF(1, { title: 'Plan: Team invites', plans: true });
  const buildF = memberF(2, { run: Q, title: 'Data model and roles' });
  let fl = [planF];
  const r = rig({ docs: { [A]: doc0([runTests, NOTES]) }, follows: { [A]: () => fl }, snaps: [held('r5', M, moment(3)), held('r9', Q, moment(3))],
    other: (url) => (url === `/api/runs/${M}/tasks` ? listed.p.then(() => json(200, { tasks })) : null) });
  r.handle.relayout();
  await settle(10);
  const key = `seq:${SEQ}:1`;
  assert.deepEqual(r.docked(key), ['tests'], 'no plans known yet: no Plans card');
  listed.release();
  await settle(10);
  assert.deepEqual(r.docked(key), [`plans:${key}`, 'tests'], 'the Plans card first, then the widgets about the run');
  const g = r.group(key);
  assert.deepEqual([...g.children].map((n) => n.className.split(' ')[0]),
    ['chat-run-card', 'chat-widget', 'chat-widget'], 'the run\'s card, the Plans card, the widget about the run');
  const plans = g.querySelector(':scope > section.chat-widget');
  assert.equal(plans.getAttribute('aria-label'), 'Plans');
  assert.equal(plans.querySelector('.chat-widget-name').textContent, 'Plans');
  // The head's sub-line says how many plans are written (rowsHero of the plans' rows), with one segment per plan under
  // the head.
  const segs = () => [...plans.querySelectorAll(':scope > .chat-widget-segs > .chat-widget-seg')].map((s) => s.dataset.state);
  assert.equal(plans.dataset.hero, 'count');
  assert.equal(plans.querySelector(':scope > .chat-widget-segs').hidden, false);
  assert.equal(plans.querySelector('.chat-widget-hero'), null, 'no figure');
  assert.deepEqual(segs(), ['done', 'work', 'todo', 'failed'], 'written, being planned, not started, failed');
  assert.equal(plans.querySelector('.chat-widget-sub').textContent, '1 of 4', 'the head says the count');
  assert.equal(plans.querySelector('.chat-widget-hide'), null, 'no ×: it leaves with its group');
  const rows = () => [...plans.querySelectorAll('.chat-widget-row')].map((row) => [row.querySelector('.status-dot').dataset.state,
    row.querySelector('.chat-widget-text').textContent, row.querySelector('.chat-widget-word').textContent]);
  assert.deepEqual(rows(), [
    ['ready', 'Data model and roles', 'Done'],
    ['working', 'Invite emails', 'Planning'],
    ['todo', 'Accept page', ''],
    ['failed', 'Seat limits', 'Failed'],
  ]);
  assert.ok(plans.querySelector('.status-dot.is-todo'), 'a plan not planned yet: the dashed ring');
  assert.deepEqual([...plans.querySelectorAll('.chat-widget-row')].map((row) => row.dataset.mark), ['done', 'work', 'todo', 'failed'],
    'each row names its mark, as its segment does');
  assert.ok(r.said.includes('Shown beside the chat: Plans'));
  // Its own fold stays in this tab: nothing is posted for it.
  const posts = () => r.calls.filter((c) => c.method === 'POST').length;
  const fold = plans.querySelector('.chat-widget-fold');
  r.click(fold);
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(plans.querySelector('.chat-widget-rows').hidden, true);
  assert.equal(plans.querySelector(':scope > .chat-widget-segs').hidden, true, 'folded: no segments');
  assert.equal(plans.querySelector('.chat-widget-sub').textContent, '1 of 4', 'the head keeps the count');
  r.click(fold);
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  assert.equal(plans.querySelector('.chat-widget-rows').hidden, false);
  assert.equal(plans.querySelector(':scope > .chat-widget-segs').hidden, false);
  assert.equal(plans.querySelector('.chat-widget-sub').textContent, '1 of 4');
  assert.equal(posts(), 0);
  // The group folded (by its run card's top row): the Plans card hides, and the run's card does not name it.
  r.click(foldOf(g));
  await settle();
  assert.equal(posts(), 1, 'the group\'s fold is posted');
  assert.equal(plans.hidden, true);
  assert.equal(g.querySelector('.chat-run-sum'), null);
  assert.ok(!cardOf(g).textContent.includes('1 of 4 done'));
  assert.equal(cardOf(g).dataset.folded, 'true', 'the folded card is one row: the mark, the run\'s name, the short word');
  assert.equal(cardOf(g).querySelector('.chat-run-name').textContent, 'Plan: Team invites');
  r.click(foldOf(g));
  await settle();
  assert.equal(plans.hidden, false);
  // A run builds the first plan now: that run is a group of its own, with no Plans card, and the plans' rows do not
  // move: the plan is done, the building is the other group's to say.
  fl = [buildF, planF];
  r.handle.reload();
  await settle(10);
  assert.deepEqual(r.kids(), [`group:seq:${SEQ}:2`, `group:${key}`, 'widget:notes']);
  assert.deepEqual(r.docked(`seq:${SEQ}:2`), [], 'a build run has no Plans card');
  assert.equal(r.group(key).querySelector(':scope > section.chat-widget'), plans, 'the same card');
  assert.equal(plans.querySelector('.chat-widget-sub').textContent, '1 of 4');
  assert.deepEqual(segs(), ['done', 'work', 'todo', 'failed']);
  assert.equal(rows()[0].join('|'), 'ready|Data model and roles|Done');
  assert.ok(!plans.textContent.includes('Build'), 'no row says building or built');
  assert.equal(r.said.filter((t) => t === 'Shown beside the chat: Plans').length, 1, 'said once');
  // The planning run is no longer followed: its group goes, and its Plans card with it.
  fl = [buildF];
  r.handle.reload();
  await settle(10);
  assert.deepEqual(r.kids(), [`group:seq:${SEQ}:2`, 'widget:tests', 'widget:notes']);
  assert.equal(plans.isConnected, false);
  r.handle.destroy();
});

// Chat widgets fixes C3: a pipelines-changed frame reads the follows again (an ended flag, an archived or deleted run),
// but only while the chat follows a run.
test('a pipelines-changed frame reads the follows again 400 ms later when the chat follows a run, not when it follows none', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))] });
  r.handle.relayout();
  await flush();
  assert.equal(r.followsRead(), 1);
  r.handle.onFrame({ type: 'pipelines-changed' });
  r.handle.onFrame({ type: 'pipelines-changed', settledRunId: 'r7' });   // frames close together read once
  t.mock.timers.tick(399);
  await flush();
  assert.equal(r.followsRead(), 1, 'not before 400 ms');
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.followsRead(), 2);
  r.handle.destroy();
  const r2 = rig({ docs: { [A]: doc0([NOTES]) }, follows: { [A]: [] } });
  r2.handle.relayout();
  await flush();
  assert.equal(r2.followsRead(), 1);
  r2.handle.onFrame({ type: 'pipelines-changed' });
  t.mock.timers.tick(500);
  await flush();
  assert.equal(r2.followsRead(), 1, 'no run followed: nothing to read');
  r2.handle.destroy();
});

// Chat widgets fixes C13 (D12): a run's end folds its own card only; the person's fold hides the docked cards too and
// the folded row says how many; a docked card with a ready button is never hidden.
test('the fold: an ended run folds its card alone, its Plans card and widgets stay; the person\'s fold hides them and says +2', async () => {
  const tasks = [{ node: 'n_implementer', id: 't1', title: 'Data model and roles', status: 'done' }];
  const runTests = { id: 'tests', title: 'Tests', about: { run: M }, rows: [{ label: '212 of 214 pass', state: 'done' }] };
  const planF = memberF(1, { title: 'Plan: Team invites', plans: true, ended: true });
  const r = rig({ docs: { [A]: doc0([runTests]) }, follows: { [A]: [planF] }, snaps: [held('r5', M, moment(3))],
    other: (url) => (url === `/api/runs/${M}/tasks` ? json(200, { tasks }) : null) });
  r.handle.relayout();
  await settle(10);
  const key = `seq:${SEQ}:1`;
  const g = r.group(key);
  const card = cardOf(g);
  const docked = () => [...g.querySelectorAll(':scope > section.chat-widget')];
  const hides = () => card.querySelector('.chat-run-hides');
  assert.deepEqual(r.docked(key), [`plans:${key}`, 'tests']);
  assert.equal(g.dataset.folded, 'true', 'the ended run folds its own card');
  assert.equal(card.dataset.folded, 'true');
  assert.deepEqual(docked().map((s) => s.hidden), [false, false], 'its Plans card and its widget stay shown');
  assert.equal(foldOf(g).getAttribute('aria-label'), 'Unfold Plan: Team invites', 'the run\'s end hides nothing');
  assert.equal(hides().hidden, true);
  r.click(foldOf(g));   // open it
  await settle();
  assert.equal(g.dataset.folded, 'false');
  assert.equal(foldOf(g).getAttribute('aria-label'), 'Fold Plan: Team invites and its 2 cards', 'what a fold would hide');
  assert.equal(hides().hidden, true, 'open: no count');
  r.click(foldOf(g));   // the person's fold
  await settle();
  assert.equal(g.dataset.folded, 'true');
  assert.deepEqual(docked().map((s) => s.hidden), [true, true], 'the person\'s fold hides them');
  assert.equal(foldOf(g).getAttribute('aria-label'), 'Unfold Plan: Team invites and its 2 cards');
  assert.equal(hides().hidden, false);
  assert.equal(hides().textContent, '+2');
  r.handle.destroy();
});

test('the fold never hides a docked card with a ready button, also while its press is out; a stored open shows all', async () => {
  const NEXT = { id: 'next', title: 'Next', about: { run: P }, rows: [{ label: 'Ready to build' }],
    buttons: [{ id: 'go', label: 'Build it', propose: { title: 'Build it' } }] };
  const WAITING = { id: 'later', title: 'Later', about: { run: P }, rows: [{ label: 'Queued' }],
    buttons: [{ id: 'go', label: 'Build later', propose: { title: 'Build later' } }] };
  const press = deferred();
  const r = rig({ docs: { [A]: doc0([NEXT, TESTS, WAITING], { groupFold: { 'card:card_1a2b3c4d': 'folded' },
    holds: { 'later/go': { card: 'card_00000077', state: 'waiting' } } }) },
  follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))],
  post: (call) => (call.url.endsWith('/press') ? press.p.then(() => json(200, { cardId: 'card_00000088' })) : json(200, { rev: 2 })) });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  const shown = () => Object.fromEntries([...g.querySelectorAll(':scope > section.chat-widget')].map((s) => [s.dataset.widget, !s.hidden]));
  assert.equal(g.dataset.folded, 'true');
  assert.deepEqual(shown(), { next: true, tests: false, later: false }, 'a ready button stays; a held one does not');
  assert.equal(foldOf(g).getAttribute('aria-label'), 'Unfold Team invites and its 2 cards');
  assert.equal(cardOf(g).querySelector('.chat-run-hides').textContent, '+2');
  const btn = g.querySelector('section.chat-widget[data-widget="next"] button[data-button="go"]');
  r.click(btn);
  await settle();
  assert.equal(btn.getAttribute('aria-busy'), 'true', 'its press is out');
  assert.deepEqual(shown(), { next: true, tests: false, later: false }, 'the card does not blink away during its own press');
  press.release();
  await settle();
  r.handle.destroy();
  const r2 = rig({ docs: { [A]: doc0([{ ...TESTS, about: { run: Q } }], { groupFold: { [`run:${Q}`]: 'open' } }) },
    follows: { [A]: [ENDED] }, snaps: [held('r9', Q, moment(7))] });
  r2.handle.relayout();
  await settle();
  const g2 = r2.group(`run:${Q}`);
  assert.equal(g2.dataset.folded, 'false', 'a stored open: the ended run\'s card is open');
  assert.deepEqual([...g2.querySelectorAll(':scope > section.chat-widget')].map((s) => s.hidden), [false]);
  assert.equal(foldOf(g2).getAttribute('aria-label'), 'Fold Fix the login and its 1 card');
  r2.handle.destroy();
});

// ---- the run card's file (chat widgets fixes C8, C9)

/** The run's artifacts read (C7's rows): its plan, and Worca's own results. */
const PLAN_FILES = [
  { kind: 'prompt', stepKey: null, nodeId: null, cycle: null, relPath: 'prompt.md', bytes: 10, createdAt: 1 },
  { kind: 'plan', stepKey: 'x:n_plan:1:p1t1', nodeId: 'n_plan', cycle: 1, relPath: 'p1t1-plan.md', bytes: 10, createdAt: 2 },
  { kind: 'results', stepKey: null, nodeId: null, cycle: null, relPath: 'results.json', bytes: 10, createdAt: 3 },
];
const artifactsOf = (url) => (url === `/api/runs/${P}/artifacts` ? json(200, { artifacts: PLAN_FILES, truncated: false }) : null);
const fileBtn = (g) => cardOf(g).querySelector('.chat-run-foot > button.chat-run-file');

test('the run card\'s file: its plan, never Worca\'s records; a press hands the viewer the files it counted, each with its step', async () => {
  const r = rig({ docs: { [A]: doc0([NOTES]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))], other: artifactsOf });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  const btn = fileBtn(g);
  assert.equal(btn.hidden, false);
  assert.equal(btn.querySelector('.chat-run-file-name').textContent, 'p1t1-plan.md', 'not results.json');
  r.click(btn);
  assert.deepEqual(r.opened, [['file', P, 'p1t1-plan.md',
    [{ relPath: 'p1t1-plan.md', kind: 'plan', nodeId: 'n_plan', stepKey: 'x:n_plan:1:p1t1', cycle: 1 }]]]);
  r.handle.destroy();
});

test('a docked widget that opens a file of the run takes the card\'s file row; one that opens another run\'s file does not', async () => {
  const r = rig({ docs: { [A]: doc0([PLANS]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))], other: artifactsOf });
  r.handle.relayout();
  await settle();
  const g = r.group('card:card_1a2b3c4d');
  assert.deepEqual(r.docked('card:card_1a2b3c4d'), ['plans']);
  assert.equal(fileBtn(g).hidden, true, 'the widget lists the run\'s files: the card shows none of its own');
  r.handle.destroy();
  const other = { ...PLANS, rows: [{ label: 'q.md', open: { artifact: { run: Q, path: 'q.md' } } }] };
  const r2 = rig({ docs: { [A]: doc0([other]) }, follows: { [A]: [follow()] }, snaps: [held('r7', P, moment(3))], other: artifactsOf });
  r2.handle.relayout();
  await settle();
  const g2 = r2.group('card:card_1a2b3c4d');
  assert.deepEqual(r2.docked('card:card_1a2b3c4d'), ['plans']);
  assert.equal(fileBtn(g2).hidden, false, 'a file of another run: the card keeps its own');
  assert.equal(fileBtn(g2).querySelector('.chat-run-file-name').textContent, 'p1t1-plan.md');
  r2.handle.destroy();
});

// Chat widgets fixes C10: a plan row whose task has a file of its own is a button that opens it; the Plans card's rows
// count for C9, so the planning run's card then shows no file of its own.
test('a plan row opens its plan in the viewer; a plan with no file is no button; the run\'s card leaves its file to the Plans card', async () => {
  const tasks = [
    { node: 'n_implementer', id: 't1', title: 'Data model and roles', status: 'done' },
    { node: 'n_implementer', id: 't2', title: 'Invite emails', status: 'running' },
  ];
  const files = [
    { kind: 'prompt', stepKey: null, nodeId: null, cycle: null, relPath: 'prompt.md' },
    { kind: 'plan', stepKey: 'x:n_implementer:2:t1', nodeId: 'n_implementer', cycle: 2, relPath: 't1-plan.md' },
  ];
  const other = (url) => (url === `/api/runs/${M}/tasks` ? json(200, { tasks })
    : url === `/api/runs/${M}/artifacts` ? json(200, { artifacts: files, truncated: false }) : null);
  const planF = memberF(1, { title: 'Plan: Team invites', plans: true });
  const r = rig({ docs: { [A]: doc0([]) }, follows: { [A]: [planF] }, snaps: [held('r5', M, moment(3))], other });
  r.handle.relayout();
  await settle(10);
  const key = `seq:${SEQ}:1`;
  const g = r.group(key);
  assert.deepEqual(r.docked(key), [`plans:${key}`]);
  const plans = g.querySelector(':scope > section.chat-widget');
  const rows = [...plans.querySelectorAll('.chat-widget-row')];
  assert.deepEqual(rows.map((row) => row.tagName), ['BUTTON', 'DIV'], 'a plan still being written is not a button');
  assert.equal(rows[0].getAttribute('aria-label'), 'Open Data model and roles');
  assert.equal(rows[1].hasAttribute('aria-label'), false);
  assert.equal(fileBtn(g).hidden, true, 'the Plans card opens the run\'s file: the run\'s card shows none of its own');
  r.click(rows[0]);
  assert.deepEqual(r.opened, [['file', M, 't1-plan.md']], 'the column\'s own openTarget: openFile(run, path)');
  r.handle.destroy();
});
