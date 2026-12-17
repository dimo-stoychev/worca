// test/ui-chats-column.test.mjs — the Chats column (issue #948 slice 2), mounted by the real panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, SIDE } from './helpers/ask-panel-harness.mjs';
import { applyFlags } from '../ui/public/flags.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const NOW = new Date(2026, 9, 25, 12, 0, 0).getTime();
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const DAY = 86400e3;
const T = (id, o = {}) => ({ id, title: `Chat ${id}`, createdAt: iso(30 * DAY), updatedAt: iso(3600e3), totals: { costUsd: 0.4 },
  scope: null, inFlight: false, waiting: false, tracking: false, trackingRuns: 0, commands: 0, archived: false, ...o });
const LIST = [T('ask_0000000a', { pinnedAt: iso(20 * DAY), updatedAt: iso(20 * DAY) }), T('ask_00000001', { inFlight: true }), T('ask_00000002'),
  // 1–10 days ago fill Yesterday, Previous 7 days and Previous 30 days; the last 4 (40+ days) are Older.
  ...Array.from({ length: 14 }, (_, i) => T(`ask_1000000${i.toString(16)}`, { updatedAt: iso((i < 10 ? i + 1 : i + 30) * DAY) }))];
// The message row shape of test/ask-panel-page.test.mjs:13.
const msg = (threadId) => ({ id: 'askm_u0000001', threadId, seq: 1, role: 'user', text: 'hi', blocks: [], status: null, reason: null,
  model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: iso(0) });
const ticks = async (ctx, n = 4) => { for (let i = 0; i < n; i += 1) await ctx.tick(); ctx.flush(); };

// `list` may be a caller's array: splicing it changes the next answer. `cursor` makes the list answer say "more".
function api(rec, { list = LIST, failList = false, cursor = null, totals = null } = {}) {
  return (url, opts = {}) => {
    const m = (opts.method || 'GET').toUpperCase();
    rec.calls.push(`${m} ${url}`);
    if (m === 'PATCH') {
      rec.patches.push([url, JSON.parse(opts.body)]);
      const busy = /ask_00000001/.test(url) && JSON.parse(opts.body).archived === true;
      return { ok: !busy, status: busy ? 409 : 200, json: async () => (busy ? { error: 'busy', code: 'CHAT_BUSY' } : { thread: {} }) };
    }
    // #948 s3: the topic groups. GET lists rec.groups; every other group call is recorded and answers a group.
    if (url === '/api/ask/groups' && m === 'GET') return { ok: true, status: 200, json: async () => ({ groups: rec.groups || [] }) };
    if (url.startsWith('/api/ask/groups')) {
      const b = opts.body ? JSON.parse(opts.body) : undefined;
      rec.groupCalls.push(b === undefined ? [m, url] : [m, url, b]);
      // Add to group: a test's onGroupCall moves the chats in its list (the next GET reads them); the answer carries Undo.
      const out = rec.onGroupCall ? rec.onGroupCall(m, url, b) : undefined;
      if (out) return { ok: true, status: 200, json: async () => out };
      return { ok: true, status: 200, json: async () => ({ group: { id: 'askg_00000009', name: b && b.name } }) };
    }
    if (url.startsWith('/api/ask/threads?')) {
      if (failList || rec.failList) return { ok: false, status: 503, json: async () => ({}) };
      const paged = url.includes('cursor=');
      const page = paged ? (rec.nextPage || []) : list.filter((t) => !(url.includes('designs=1') || url.includes('show=designs')) || t.designId);
      return { ok: true, status: 200, json: async () => ({ threads: page, cursor: paged ? null : cursor,
        total: list.length, counts: { all: list.length, needs: 0, archived: 3 } }) };
    }
    const hit = /^\/api\/ask\/threads\/(ask_[0-9a-f]{8})$/.exec(url);
    if (hit) {
      const row = list.find((t) => t.id === hit[1]) || T(hit[1]);
      return { ok: true, status: 200, json: async () => ({ thread: { ...row, ...(totals ? { totals } : {}), model: null, effort: null, sessionId: null, context: null },
        messages: [msg(hit[1])], attachments: [], runLinks: [], inFlight: null }) };
    }
    return { ok: true, status: 200, json: async () => ({}) };
  };
}
// The sidebar's list (the panel's side instance) with a stored Date view: most rows here are about the day sections
// (Project is the default since the sidebar merge, D5).
function dateStore(view = { show: 'all', sort: 'activity', groupBy: 'date', runs: 'nested' }) {
  const m = new Map([['worca-cc.chats.view.v2', JSON.stringify(view)]]);
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, _map: m };
}
async function bootOn(opts = {}) {
  const rec = { calls: [], patches: [], groupCalls: [], groups: opts.groups || [], onGroupCall: opts.onGroupCall || null };
  const ctx = makePanel({ innerWidth: 1600, now: () => NOW, platform: 'MacIntel', fetchHandler: api(rec, opts), deps: opts.deps,
    ...(opts.confirm ? { confirm: opts.confirm } : {}), storage: opts.storage || dateStore() });
  applyFlags({ ...(opts.flags || {}) }, ctx.doc);
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  return { ctx, rec, doc: ctx.doc, col: ctx.doc.querySelector(SIDE) };
}
const rowLink = (col, id) => col.querySelector(`a.runs-row[data-row-key="chat:${id}"]`);
const key = (doc, target, init) => target.dispatchEvent(new doc.defaultView.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
const toastTitles = (doc) => [...doc.querySelectorAll('.toast .tt')].map((n) => n.textContent);
const listGets = (rec) => rec.calls.filter((c) => c.startsWith('GET /api/ask/threads?'));

// app.js hands the page's How it works button over as chatDeps.howtoButton (how-it-works.mjs makes one per call).
const howtoDeps = (made) => ({ chatDeps: { howtoButton: (d) => { const b = d.createElement('button'); b.className = 'page-howto'; b.textContent = '?'; made.push(b); return b; } } });

test('the sidebar\'s list has no How it works: the Chat page\'s own head carries it as its last control; beside another page neither shows', async () => {
  const made = [];
  const { ctx, doc, col } = await bootOn({ deps: howtoDeps(made) });
  assert.equal(col.querySelector('.page-howto'), null, 'the sidebar is no page');
  assert.equal(made.length, 1, 'only the chat head asks for one: the dropdown\'s list is not made yet');
  const [inHead] = made;
  const chatHead = doc.querySelector('.chat-head');
  assert.equal(inHead.parentElement, chatHead);
  assert.equal(chatHead.lastElementChild, inHead, 'the far corner: the last thing on the row');
  assert.ok(inHead.previousElementSibling.matches('[data-tool-icons]'), 'after the tool icons, which come after the meter');
  assert.equal(doc.querySelector('.chat-page').dataset.history, 'closed', 'the page has no chats column');
  assert.equal(inHead.hidden, false, 'the Chat page always has one');
  ctx.panel.setHost('dock');
  assert.equal(made.length, 2, 'the dropdown\'s list asks for its own on the first trip beside a page');
  assert.deepEqual([made[1].hidden, inHead.hidden], [true, true], 'Ask worca beside a page: that page has its own');
  ctx.panel.setHost('page');
  assert.equal(inHead.hidden, false);
  assert.equal(chatHead.lastElementChild, inHead, 'still the last after the trip beside a page');
});

test('the sidebar\'s head is Chats, search, View, + New; Pinned, then the Runs day sections (a stored Date view); no trash', async () => {
  const { col } = await bootOn();
  const head = col.querySelector('.runs-head');
  assert.ok(head.classList.contains('side-chats-head'));
  assert.deepEqual([...head.children].map((n) => n.getAttribute('aria-label') || n.textContent.trim()), ['Chats', 'Search chats', 'View', 'New chat']);
  const view = head.querySelector('.runs-view-btn');
  assert.equal(view.textContent.trim(), '', 'the View trigger shows no text, only an icon');
  assert.ok(view.querySelector('svg'), 'the sliders icon');
  assert.ok(view.classList.contains('btn-icon'), 'same square hit area as the other header icons');
  assert.equal(view.getAttribute('aria-label'), 'View');
  assert.equal(view.title, 'View');
  assert.equal(view.getAttribute('aria-haspopup'), 'menu');
  assert.equal(view.getAttribute('aria-expanded'), 'false');
  const last = head.lastElementChild;
  assert.ok(last.matches('[data-side-new].side-chats-new'), 'the sidebar\'s New ends the head');
  assert.equal(last.textContent.trim(), 'New', 'its + is an icon, never a typed character');
  assert.ok(last.querySelector('svg'), 'the plus icon');
  assert.equal(last.title, 'New chat');
  assert.equal(last.hasAttribute('data-ask-new-btn'), false, 'never one of the panel\'s own New buttons (the intent and home-flip hooks)');
  assert.equal(last.classList.contains('chat-new-plus'), false);
  assert.deepEqual([...col.querySelectorAll('.runs-sec-head .runs-sec-title')].map((n) => n.textContent),
    ['Pinned', 'Today', 'Yesterday', 'Previous 7 days', 'Previous 30 days', 'Older']);
  assert.deepEqual(['today', 'yesterday', 'week', 'month'].map((id) => col.querySelectorAll(`[data-section="${id}"] .runs-item`).length), [2, 1, 6, 3]);
  assert.equal(col.querySelector('[data-section="older"] .runs-sec-head').getAttribute('aria-expanded'), 'false');
  assert.equal(col.querySelectorAll('.chat-history-search-input, .chat-history-new, .ask-thread-trash').length, 0);
});

test('a chat row has no leading mark: no dot, bubble, design or platform glyph before the title, and the box shows only while selecting', async () => {
  const list = [T('ask_000000c1'), T('ask_000000c2', { hasWorkflowCard: true }), T('ask_000000c3', { designId: 'd_0000000000a1' }),
    T('ask_000000c5', { origin: 'discord' }), T('ask_000000c4', { startedRuns: 1, trackedRuns: 1, startedRunRefs: [{ runId: 'run-1', pipelineId: 'pa' }] })];
  const { col } = await bootOn({ list, flags: { design: true } });
  for (const t of list) {
    const item = col.querySelector(`.runs-item[data-row-key="chat:${t.id}"]`);
    assert.ok(item.classList.contains('is-bare'), `${t.id} is bare`);
    assert.equal(item.querySelector('.runs-pick .status-dot, .runs-pick svg'), null, `${t.id}: nothing leads the row`);
    assert.equal(item.querySelector('a.runs-row .runs-row-title svg, a.runs-row .runs-row-title .chat-origin'), null, `${t.id}: no mark in the title`);
  }
});

test('a chat with runs keeps its trailing chevron (aria-expanded) and a plain click on the row still opens the chat', async () => {
  const { runItemRow } = await import('../ui/public/runs-list.mjs');
  const row = runItemRow({ live: { runId: 'run-1', pipelineId: 'pa', title: 'Pager', status: 'running', startedAt: iso(60e3) } }, NOW);
  const list = [T('ask_000000c4', { startedRuns: 1, startedRunRefs: [{ runId: 'run-1', pipelineId: 'pa' }] })];
  const { col, doc, ctx } = await bootOn({ list, deps: { chatDeps: { chatRunRows: (rs) => rs.map(() => row) } } });
  const exp = col.querySelector('.runs-item[data-row-key="chat:ask_000000c4"] .runs-expand');
  assert.ok(exp, 'the chevron is there');
  assert.ok(exp.hasAttribute('aria-expanded'));
  assert.equal(exp.tagName, 'BUTTON');
  mclick(doc, rowLink(col, 'ask_000000c4'));
  await ticks(ctx);
  assert.equal(ctx.panel.threadId(), 'ask_000000c4', 'a plain click opens the chat');
});

test('a chat inside a topic group is bare too and keeps its member indent', async () => {
  const { col } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', nameSource: 'user', createdAt: iso(5 * DAY), count: 2 }] });
  col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-expand`).click();
  const members = [...col.querySelectorAll(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members > .runs-item`)];
  assert.equal(members.length, 2);
  for (const m of members) {
    assert.ok(m.classList.contains('is-bare'), 'a member chat is bare');
    assert.equal(m.querySelector('.runs-pick .status-dot, .runs-pick svg'), null);
  }
  const css = (await import('node:fs')).readFileSync(new URL('../ui/public/runs/running-redesign.css', import.meta.url), 'utf8');
  assert.match(css, /\.runs-members > \.runs-item\.is-bare > a\.runs-row \.runs-row-title\{padding-left:44px;\}/, 'the member indent survives the bare rule');
});

test('loading, then offline with Try again; Try again re-fetches and paints the rows', async () => {
  const rec = { calls: [], patches: [], failList: true };
  const ctx = makePanel({ innerWidth: 1600, now: () => NOW, fetchHandler: api(rec), storage: dateStore() });
  const col = ctx.doc.querySelector(SIDE);
  assert.equal(col.querySelector('.runs-loading')?.textContent, 'Loading chats…', 'before any answer');
  assert.equal(col.querySelector('.runs-note:not(.runs-loading)'), null, 'never "No chats yet." while loading');
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  assert.equal(col.querySelector('.runs-offline').firstChild.textContent, "The chats show here once Worca's server is reachable again.");
  rec.failList = false;
  const before = listGets(rec).length;
  col.querySelector('.runs-offline [data-runs-retry]').click();
  await ticks(ctx);
  assert.ok(listGets(rec).length > before);
  assert.equal(col.querySelectorAll('a.runs-row').length, LIST.length - 4, 'Older stays folded');
  assert.equal(col.querySelector('.runs-offline'), null);
});

test('the sidebar\'s list is live on every page: it reads at boot with Chat hidden, and a frame while hidden refreshes it once (debounced)', async () => {
  const rec = { calls: [], patches: [] };
  const ctx = makePanel({ innerWidth: 1600, now: () => NOW, fetchHandler: api(rec), storage: dateStore() });
  await ticks(ctx);
  assert.equal(listGets(rec).length, 1, 'a boot on another page reads the sidebar\'s list once');
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  assert.equal(listGets(rec).length, 1, 'showing Chat asks nothing more');
  ctx.panel.close();
  ctx.panel.pushServerFrame({ type: 'ask-command', threadId: 'ask_00000002', command: { blockId: 'sess:1', status: 'running' } });
  ctx.panel.pushServerFrame({ type: 'ask-command', threadId: 'ask_00000002', command: { blockId: 'sess:2', status: 'running' } });
  await ticks(ctx);
  assert.equal(listGets(rec).length, 1, 'debounced');
  await new Promise((r) => setTimeout(r, 300));
  await ticks(ctx);
  assert.equal(listGets(rec).length, 2, 'Chat hidden: the sidebar\'s list reads once');
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  assert.equal(listGets(rec).length, 2, 'the next show asks nothing: the list is fresh');
});

test('a failed Show older keeps the rows and shows one err toast', async () => {
  const { ctx, rec, doc, col } = await bootOn({ cursor: 'c1' });
  col.querySelector('[data-section="older"] .runs-sec-head').click();
  ctx.flush();
  const shown = col.querySelectorAll('a.runs-row').length;
  rec.failList = true;
  col.querySelector('.runs-older').click();
  await ticks(ctx);
  assert.equal(col.querySelectorAll('a.runs-row').length, shown);
  assert.deepEqual(toastTitles(doc), ['Could not load the chats']);
});

test('a busy chat: ⋯ › Archive is disabled with the reason; E toasts it; bulk Archive counts only idle chats', async () => {
  const { doc, col, rec, ctx } = await bootOn();
  col.querySelector('.runs-item[data-row-key="chat:ask_00000001"] .runs-more').click();
  const arch = [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Archive');
  assert.equal(arch.disabled, true);
  assert.equal(arch.getAttribute('aria-disabled'), 'true');
  assert.equal(arch.title, "Can't archive while this chat is replying. Wait for the reply or stop it.");
  key(doc, doc.body, { key: 'Escape' });
  const busyRow = rowLink(col, 'ask_00000001');
  busyRow.focus();
  key(doc, busyRow, { key: 'e' });
  await ticks(ctx);
  assert.equal(rec.patches.length, 0, 'E on a busy row PATCHes nothing');
  assert.ok(toastTitles(doc).includes("Can't archive while this chat is replying. Wait for the reply or stop it."));
  for (const id of ['ask_00000001', 'ask_00000002']) col.querySelector(`.runs-item[data-row-key="chat:${id}"] .runs-check`).click();
  assert.equal(col.querySelector('#side-chats-bulk [data-bulk="archive"] .runs-bulk-c').textContent, '1');
  assert.equal(col.querySelector('#side-chats-bulk [data-bulk="archive"]').title, 'Skipped 1 busy chat: Chat ask_00000001.');
});

test('E on an idle row archives with Undo; Undo restores; the focus lands on the row that took its place', async () => {
  const list = LIST.filter((t) => t.id !== 'ask_00000001');
  const { doc, col, rec, ctx } = await bootOn({ list });
  const rows = () => [...col.querySelectorAll('[data-section="week"] a.runs-row')];   // inside one section: heads take focus too
  const second = rows()[1];
  const gone = second.dataset.rowKey.slice('chat:'.length);
  const third = rows()[2].dataset.rowKey;
  second.focus();
  list.splice(list.findIndex((t) => t.id === gone), 1);   // the next list answer leaves the archived chat out
  key(doc, second, { key: 'e' });
  await ticks(ctx, 6);
  assert.deepEqual(rec.patches, [[`/api/ask/threads/${gone}`, { archived: true }]]);
  assert.ok(toastTitles(doc).includes('Archived 1 chat'));
  assert.equal(doc.activeElement.dataset.rowKey, third, 'the row that took its place holds the focus');
  doc.querySelector('.toast .toast-act').click();
  await ticks(ctx);
  assert.deepEqual(rec.patches.at(-1), [`/api/ask/threads/${gone}`, { archived: false }]);
});

test('New chat after the list toggle carries data-ask-new-btn and starts a new chat; it says New chat, like the Runs page\'s New run', async () => {
  const { ctx, doc } = await bootOn();
  const head = doc.querySelector('.chat-head');
  const plus = head.querySelector('[data-ask-new-btn]');
  // Ask worca beside the page: the side column's own New chat (style.css shows it only there) is the head's other one.
  assert.equal(head.querySelectorAll('[data-ask-new-btn]:not([data-ask-side-new])').length, 1);
  assert.equal(head.querySelectorAll('[data-ask-new-btn]').length, 2);
  assert.equal(plus.previousElementSibling, head.querySelector('[data-ask-threads-btn]'));
  assert.match(plus.getAttribute('aria-label'), /^New chat /);
  assert.equal(plus.textContent.trim(), 'New chat', 'its words beside the plus');
  assert.ok(plus.classList.contains('btn-primary') && plus.classList.contains('btn-sm'), 'a small primary button, as New run');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  assert.equal(ctx.panel.root.dataset.view, 'thread', 'a real chat is open before the click');
  let hooked = 0;
  doc.querySelector('[data-chat-page]').addEventListener('click', (e) => { if (e.target.closest('[data-ask-new-btn]')) hooked += 1; }, true);
  plus.click();
  await ticks(ctx);
  assert.equal(hooked, 1, 'the capture hook (intent.mjs, home-flip.mjs) sees the click');
  assert.equal(ctx.panel.root.dataset.view, 'home');
  assert.equal(ctx.panel.threadId(), null);
});

test('Chat page keys: ⌥⌘N starts a new chat through the +, ⌘\\ folds the sidebar, ⌥↓ opens the next sidebar chat, ⌘⇧L reveals and focuses it, ? opens the Chat sheet', async () => {
  const { ctx, doc, col } = await bootOn();
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  let hooked = 0;
  doc.querySelector('[data-chat-page]').addEventListener('click', (e) => { if (e.target.closest('[data-ask-new-btn]')) hooked += 1; }, true);
  key(doc, doc.body, { key: '˜', code: 'KeyN', metaKey: true, altKey: true });
  await ticks(ctx);
  assert.equal(hooked, 1);
  assert.equal(ctx.panel.threadId(), null);
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  const keysShown = [...col.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey);
  const next = keysShown[keysShown.indexOf('chat:ask_00000002') + 1].slice('chat:'.length);
  key(doc, doc.body, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
  await ticks(ctx);
  assert.equal(ctx.panel.threadId(), next, 'the next chat of the sidebar\'s list');
  const page = doc.querySelector('[data-chat-page]');
  ctx.calls.length = 0;
  key(doc, doc.body, { key: '\\', code: 'Backslash', metaKey: true });
  assert.deepEqual(ctx.calls, [['toggleSideRail']], 'the list is the sidebar\'s: ⌘\\ folds the menu to its rail');
  assert.equal(page.dataset.history, 'closed', 'the page grows no column');
  ctx.calls.length = 0;
  key(doc, doc.body, { key: 'L', code: 'KeyL', metaKey: true, shiftKey: true });
  assert.deepEqual(ctx.calls, [['revealSideList']]);
  ctx.flush();
  assert.ok(col.contains(doc.activeElement) && doc.activeElement.matches('a.runs-row'), 'a sidebar row has the focus (the next frame)');
  key(doc, doc.body, { key: '?', code: 'Slash', shiftKey: true });
  assert.equal(doc.querySelectorAll('.keys-modal').length, 1);
  assert.ok([...doc.querySelectorAll('.keys-modal h3.keys-h')].some((n) => n.textContent === 'Chat page'));
  key(doc, doc.body, { key: 'Escape' });
  const composer = doc.querySelector('.chat-page textarea');
  key(doc, composer, { key: '?', code: 'Slash', shiftKey: true });
  assert.equal(doc.querySelectorAll('.keys-modal').length, 0, '? typed in the composer opens nothing');
});

test('J moves to the next row and Enter opens it; exactly one Tab stop, inner controls out of the Tab order', async () => {
  const { ctx, doc, col } = await bootOn();
  const rows = [...col.querySelectorAll('[data-section="week"] a.runs-row')];   // inside one section: heads take focus too
  assert.equal([...col.querySelectorAll('a.runs-row, button.runs-sec-head')].filter((n) => n.tabIndex === 0).length, 1);
  for (const b of col.querySelectorAll('.runs-more, .runs-check')) assert.equal(b.tabIndex, -1);
  rows[0].focus();
  key(doc, rows[0], { key: 'j' });
  assert.equal(doc.activeElement, rows[1]);
  key(doc, rows[1], { key: 'Enter' });
  await ticks(ctx);
  assert.equal(ctx.panel.threadId(), rows[1].dataset.rowKey.slice('chat:'.length));
});

test('R renames through chatDeps.prompt, P pins, . opens the row menu with its key hints', async () => {
  const prompts = [];
  const { ctx, doc, col, rec } = await bootOn({ deps: { chatDeps: { prompt: async (o) => { prompts.push(o); return { title: 'Renamed' }; } } } });
  const row = rowLink(col, 'ask_00000002');
  row.focus();
  key(doc, row, { key: 'r' });
  await ticks(ctx);
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].fields[0].label, 'Title');
  assert.deepEqual(rec.patches.at(-1), ['/api/ask/threads/ask_00000002', { title: 'Renamed' }]);
  const again = rowLink(col, 'ask_00000002');
  again.focus();
  key(doc, again, { key: 'p' });
  await ticks(ctx);
  assert.deepEqual(rec.patches.at(-1), ['/api/ask/threads/ask_00000002', { pinned: true }]);
  const third = rowLink(col, 'ask_00000002');
  third.focus();
  key(doc, third, { key: '.' });
  assert.equal(doc.querySelectorAll('.wfv-menu').length, 1);
  assert.deepEqual([...doc.querySelectorAll('.wfv-menu .wfv-menu-hint')].map((n) => n.textContent), ['Space', 'R', 'P', 'G', 'E', '⌫']);
});

test('View › Archived re-fetches with show=archived, loads, then shows the chip; × resets; the view is kept per browser', async () => {
  const { ctx, doc, col, rec } = await bootOn();
  col.querySelector('#side-chats-view-btn').click();
  const pick = [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Archived');
  pick.click();
  assert.equal(col.querySelector('.runs-loading')?.textContent, 'Loading chats…');
  await ticks(ctx);
  assert.ok(listGets(rec).at(-1).includes('show=archived'));
  const chip = col.querySelector('#side-chats-view-chip');
  assert.equal(chip.hidden, false);
  assert.equal(chip.querySelector('.runs-view-chip-t').textContent, `Archived · ${LIST.length} chats`);
  assert.equal(JSON.parse(ctx.storage.getItem('worca-cc.chats.view.v2')).show, 'archived');
  chip.querySelector('.runs-view-reset').click();
  await ticks(ctx);
  assert.equal(chip.hidden, true);
  assert.ok(listGets(rec).at(-1).includes('show=all'));
});

test('Older unfolds on its head; Show older pages by cursor and appends without duplicates; folded, no Show older', async () => {
  const { ctx, col, rec } = await bootOn({ cursor: 'c1' });
  assert.equal(col.querySelector('.runs-older'), null, 'folded Older draws no Show older');
  col.querySelector('[data-section="older"] .runs-sec-head').click();
  const older = col.querySelector('[data-section="older"]');
  assert.equal(older.querySelector('.runs-sec-head').getAttribute('aria-expanded'), 'true');
  assert.equal(older.querySelectorAll('.runs-item').length, 4);
  const more = col.querySelectorAll('.runs-older');
  assert.equal(more.length, 1);
  assert.equal(more[0].textContent, 'Show older');
  rec.nextPage = [T('ask_2000000a', { updatedAt: iso(40 * DAY) }), LIST.at(-1)];
  more[0].click();
  await ticks(ctx);
  assert.ok(listGets(rec).at(-1).includes('cursor=c1'));
  const keys = [...col.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey);
  assert.equal(new Set(keys).size, keys.length, 'no duplicates');
  assert.ok(keys.includes('chat:ask_2000000a'));
});

test('an ask-command frame with a new status refetches the list once; the same status again does not', async () => {
  const { ctx, rec } = await bootOn();
  const wait = async () => { await new Promise((r) => setTimeout(r, 300)); await ticks(ctx); };
  const before = listGets(rec).length;
  const frame = { type: 'ask-command', threadId: 'ask_00000002', command: { blockId: 'sess:1', status: 'running' } };
  ctx.panel.pushServerFrame(frame);
  await wait();
  assert.equal(listGets(rec).length, before + 1);
  ctx.panel.pushServerFrame(frame);
  await wait();
  assert.equal(listGets(rec).length, before + 1);
});

test('ask-history-cleared: a full clear empties the column at once; a scoped clear drops the named rows and refetches', async () => {
  const list = [...LIST];
  const closed = [];
  const { ctx, rec, col } = await bootOn({ list, deps: { onChatsClosed: (ids) => closed.push(ids) } });
  const wait = async () => { await new Promise((r) => setTimeout(r, 300)); await ticks(ctx); };
  assert.ok(rowLink(col, 'ask_00000002'));
  // Scoped: only the named chat goes, before the refetch answers.
  list.splice(list.findIndex((t) => t.id === 'ask_00000002'), 1);
  const before = listGets(rec).length;
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared', threadIds: ['ask_00000002'] });
  ctx.flush();
  assert.equal(rowLink(col, 'ask_00000002'), null);
  assert.ok(rowLink(col, 'ask_10000000'));
  await wait();
  assert.ok(listGets(rec).length > before);
  // Full: every row goes with no reload.
  list.length = 0;
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  ctx.flush();
  assert.deepEqual(closed, [['ask_00000002'], null], 'the tool panel closes the cleared chats\' tabs (null: every chat)');
  assert.equal(col.querySelectorAll('a.runs-row').length, 0);
  assert.match(col.textContent, /No chats yet\./);
});

test('the head meter is a block, start-aligned, so its ellipsis applies (a flex .btn clips both ends)', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readStyleCss();
  const rule = /\.btn\.chat-head-meter\{([^}]*)\}/.exec(css);
  assert.ok(rule, '.btn.chat-head-meter rule');
  assert.match(rule[1], /display:block;/);
  assert.match(rule[1], /text-align:left;/);
  assert.match(rule[1], /text-overflow:ellipsis;/);
});

test('the head meter reads "34% · $1.84 · 3 agents", opens the context popover, and the composer meter hides by the flag rule', async () => {
  const { readFileSync } = await import('node:fs');
  const { ctx, doc } = await bootOn({ totals: { ctx: 34000, ctxWindow: 100000, costUsd: 1.84, agents: 3, turns: 1 } });
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  const meter = doc.querySelector('.chat-head button.chat-head-meter');
  assert.equal(meter.textContent, '34% · $1.84 · 3 agents');
  assert.equal(meter.getAttribute('aria-label'), 'Context window, 34% full');
  meter.click();
  assert.equal(doc.querySelectorAll('.ask-pop-ctx').length, 1);
  assert.equal(meter.getAttribute('aria-expanded'), 'true');
  assert.equal(doc.querySelector('[data-chat-page]').dataset.chats, 'on');
  const css = readStyleCss();
  assert.ok(css.includes('.chat-page[data-chats="on"] [data-ask-meter]{display:none;}'));
});

// ── #948 s3: topic groups ──
const GID = 'askg_00000001';
// T defaults scope: null, and a chat with no project adds no project to the group line, so both members name one.
const GROUPED = [T('ask_00000003', { groupId: GID, title: 'Fix the login', scope: { projectKey: 'worka-1' } }),
  T('ask_00000004', { groupId: GID, title: 'SSO', scope: { projectKey: 'other' } }), ...LIST];

test('⌥↓ / ⌥↑ step over a topic group row to the next chat, never open the group as a chat', async () => {
  const { ctx, doc, col, rec } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', nameSource: 'user', createdAt: iso(5 * DAY), count: 2 }] });
  const keys = [...col.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey);
  const g = keys.findIndex((k, i) => k.startsWith('cgroup:') && i > 0 && keys[i - 1].startsWith('chat:'));
  assert.ok(g > 0, 'precondition: a chat row right before a group row');
  const before = keys[g - 1].slice('chat:'.length);
  const after = keys.slice(g + 1).find((k) => k.startsWith('chat:')).slice('chat:'.length);
  ctx.panel.open({ threadId: before });
  await ticks(ctx);
  key(doc, doc.body, { key: 'ArrowDown', code: 'ArrowDown', altKey: true });
  await ticks(ctx);
  assert.equal(ctx.panel.threadId(), after);
  key(doc, doc.body, { key: 'ArrowUp', code: 'ArrowUp', altKey: true });
  await ticks(ctx);
  assert.equal(ctx.panel.threadId(), before);
  assert.ok(!rec.calls.some((c) => /\/api\/ask\/threads\/[^/?]*askg_/.test(c)), 'a group id is never fetched as a chat');
});

test('a group row: count, ⌄ expands to indented members, "2 projects"; ↵ folds it again', async () => {
  const { col, doc } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', nameSource: 'user', createdAt: iso(5 * DAY), count: 2 }] });
  const g = col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"]`);
  assert.equal(g.querySelector('.runs-count').textContent, '2');
  assert.match(g.querySelector('.runs-row-sub').textContent, /^2 projects$/);
  const exp = g.querySelector('.runs-expand');
  assert.equal(exp.getAttribute('aria-label'), 'Show the 2 chats in Release prep');
  exp.click();
  const open = col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"]`);
  assert.equal(open.querySelectorAll('.runs-members > .runs-item').length, 2);
  const row = open.querySelector('a.runs-row');
  row.focus();
  key(doc, row, { key: 'Enter' });
  assert.equal(col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members`), null);
});

test('⋯ › Add to group… lists the groups in the picker; a pick moves the chat', async () => {
  const { col, doc, rec, ctx } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  col.querySelector('.runs-item[data-row-key="chat:ask_00000002"] .runs-more').click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Add to group…').click();
  const pick = doc.querySelector(`.group-picker .gp-row[data-group-id="${GID}"]`);
  assert.equal(pick.querySelector('.gp-title').textContent, 'Release prep');
  pick.click();
  await ticks(ctx);
  assert.deepEqual(rec.groupCalls[0], ['POST', `/api/ask/groups/${GID}/threads`, { threadIds: ['ask_00000002'] }]);
});

test('Select 2 › Group 2 › New group opens the dialog; smartRunNaming off: plain field, ⌘↵ creates', async () => {
  const { col, doc, rec, ctx } = await bootOn({ flags: { smartRunNaming: false } });
  for (const id of ['ask_00000002', 'ask_10000000']) col.querySelector(`.runs-item[data-row-key="chat:${id}"] .runs-check`).click();
  const groupBtn = col.querySelector('#side-chats-bulk [data-bulk="group"]');
  assert.equal(groupBtn.querySelector('.runs-bulk-c').textContent, '2');
  groupBtn.click();
  doc.querySelector('.group-picker .gp-new').click();
  const input = doc.getElementById('chat-group-name');
  assert.equal(doc.querySelector('.chat-group-modal .sn-chip, .chat-group-modal .sn-actions'), null);
  assert.ok(!rec.groupCalls.some((c) => c[1].endsWith('suggest-name')));
  input.value = 'Login work';
  input.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  key(doc, input, { key: 'Enter', metaKey: true });
  await ticks(ctx);
  assert.deepEqual(rec.groupCalls.at(-1), ['POST', '/api/ask/groups', { name: 'Login work', nameSource: 'user', threadIds: ['ask_00000002', 'ask_10000000'] }]);
});

test('View › Group by › Topic: one section per group, then Ungrouped', async () => {
  const { col, doc, ctx } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  col.querySelector('#side-chats-view-btn').click();
  [...doc.querySelectorAll('.wfv-menu [role^="menuitem"]')].find((b) => b.textContent.includes('Topic')).click();
  await ticks(ctx);
  assert.deepEqual([...col.querySelectorAll('.runs-sec-head .runs-sec-title')].map((n) => n.textContent), ['Release prep', 'Ungrouped']);
});

test('a group with a busy chat: ⋯ › Archive group is disabled with the reason', async () => {
  const list = [T('ask_00000003', { groupId: GID, title: 'Ship notes', inFlight: true }), T('ask_00000004', { groupId: GID }), ...LIST];
  const { col, doc } = await bootOn({ list, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-more`).click();
  const arch = [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Archive group');
  assert.equal(arch.disabled, true);
  assert.equal(arch.title, "Can't archive while “Ship notes” is busy. Wait for it to finish or stop it.");
});

test('Delete group… confirms the server total (archived included), not the loaded members', async () => {
  let asked = null;
  const { col, doc } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2, total: 3 }],
    confirm: async (o) => { asked = o; return false; } });
  col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-more`).click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Delete group…').click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(asked.message, '“Release prep” and its 3 chats (1 archived) are removed. This cannot be undone.');
});

test('Archive group and Delete group… tell the tool panel (issue 1064): onChatsClosed gets the ids the server changed', async () => {
  const closed = [];
  const groupMenu = (col, doc, label) => {
    col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-more`).click();
    [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === label).click();
  };
  const a = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2, total: 2 }], deps: { onChatsClosed: (ids) => closed.push(ids) },
    onGroupCall: (m, url) => (m === 'POST' && url.endsWith('/archive') ? { threadIds: ['ask_00000003'] } : undefined) });
  groupMenu(a.col, a.doc, 'Archive group');
  await ticks(a.ctx, 8);
  assert.deepEqual(closed, [['ask_00000003']]);
  const d = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2, total: 2 }], deps: { onChatsClosed: (ids) => closed.push(ids) },
    confirm: async () => true, onGroupCall: (m) => (m === 'DELETE' ? { threadIds: ['ask_00000004'] } : undefined) });
  groupMenu(d.col, d.doc, 'Delete group…');
  await ticks(d.ctx, 8);
  assert.deepEqual(closed, [['ask_00000003'], ['ask_00000004']]);
});

test('a group opened because a chat needed you stays open after the chat stops needing you', async () => {
  const list = [T('ask_00000003', { groupId: GID, waiting: true }), T('ask_00000004', { groupId: GID }), ...LIST];
  const { col, ctx } = await bootOn({ list, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  assert.ok(col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members`));
  list[0] = T('ask_00000003', { groupId: GID });          // the caller's array: the next list answer reads it
  ctx.panel.pushServerFrame({ type: 'ask-groups-changed', action: 'moved' });
  await new Promise((r) => setTimeout(r, 300));
  await ticks(ctx);
  assert.ok(col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members`));
});

const mclick = (doc, node, init = {}) => node.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }));
const checkedKeys = (col) => [...col.querySelectorAll('.runs-item.is-checked')].map((n) => n.dataset.rowKey);
const opened = (rec, from) => rec.calls.slice(from).some((c) => /^GET \/api\/ask\/threads\/ask_/.test(c));

test('A11 in Chats: ⌘-click selects without opening; Shift-click adds the range; Ctrl-click toggles; Cancel drops the anchor', async () => {
  const { col, doc, rec, ctx } = await bootOn();
  const from = rec.calls.length;
  assert.equal(mclick(doc, rowLink(col, 'ask_10000000'), { metaKey: true }), false, 'the browser never follows the link');
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_10000000']);
  assert.ok(col.querySelector('#side-chats-list').classList.contains('is-selecting'));
  assert.equal(col.querySelector('#side-chats-bulk').hidden, false);
  mclick(doc, rowLink(col, 'ask_10000002'), { shiftKey: true });
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_10000000', 'chat:ask_10000001', 'chat:ask_10000002']);
  mclick(doc, rowLink(col, 'ask_10000001'), { ctrlKey: true });
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_10000000', 'chat:ask_10000002']);
  assert.equal(mclick(doc, rowLink(col, 'ask_10000005'), { metaKey: true, button: 1 }), true, 'a middle click is left to the browser');
  assert.equal(opened(rec, from), false, 'no chat opened');
  col.querySelector('#side-chats-bulk [data-bulk="cancel"]').click();
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), []);
  mclick(doc, rowLink(col, 'ask_10000003'), { shiftKey: true });
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_10000003'], 'Cancel dropped the anchor: a Shift-click toggles one chat');
});

test('A11 in Chats: a touch long-press starts selecting and its click opens nothing', async () => {
  const { col, doc, rec, ctx } = await bootOn();
  rowLink(col, 'ask_00000002').dispatchEvent(new doc.defaultView.PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
  await new Promise((r) => setTimeout(r, 550));
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_00000002']);
  const from = rec.calls.length;
  assert.equal(mclick(doc, rowLink(col, 'ask_00000002')), false, 'the click after the press is swallowed');
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), ['chat:ask_00000002'], 'and does not toggle it back');
  assert.equal(opened(rec, from), false);
});

test('A11 in Chats: ⌘-click on a topic group row selects it; the bar counts its chats', async () => {
  const { col, doc, ctx } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  const g = col.querySelector(`a.runs-row[data-row-key="cgroup:${GID}"]`);
  assert.equal(mclick(doc, g, { metaKey: true }), false);
  await ticks(ctx);
  assert.deepEqual(checkedKeys(col), [`cgroup:${GID}`]);
  assert.equal(col.querySelector('#side-chats-bulk [data-bulk="group"] .runs-bulk-c').textContent, '2');
});

test('View: Sort by and Group by are segmented rows; a segment pick repaints and keeps the menu open', async () => {
  const { col, doc, ctx } = await bootOn({ list: GROUPED, groups: [{ id: GID, name: 'Release prep', count: 2 }] });
  col.querySelector('#side-chats-view-btn').click();
  assert.ok(doc.querySelector('.wfv-menu').classList.contains('wfv-view-menu'));
  [...doc.querySelectorAll('.wfv-menu .wfv-seg [role="menuitemradio"]')].find((b) => b.textContent === 'Topic').click();
  await ticks(ctx);
  assert.ok(doc.querySelector('.wfv-menu'), 'the segment pick kept the menu open');
  assert.deepEqual([...col.querySelectorAll('.runs-sec-head .runs-sec-title')].map((n) => n.textContent), ['Release prep', 'Ungrouped']);
  assert.equal([...doc.querySelectorAll('.wfv-menu .wfv-menu-item')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Select')
    .querySelector('.wfv-menu-hint').textContent, '⌘ click');
});

// ── Add to group (the shared picker, group-add.mjs): focus on the moved chat, Undo, G with a selection ──
const pickerKey = (doc, k) => key(doc, doc.querySelector('.group-picker input.gp-search'), { key: k });
const pickerType = (doc, v) => { const q = doc.querySelector('.group-picker input.gp-search'); q.value = v; q.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true })); };

test('Add to group: a pick from ⋯ lands the focus on the moved chat, inside its opened group, never on the next row', async () => {
  const list = [...GROUPED];
  const groups = [{ id: GID, name: 'Release prep', nameSource: 'user', createdAt: iso(5 * DAY), count: 2 }];
  const { col, doc, ctx } = await bootOn({ list, groups, onGroupCall: (m, url, b) => {
    if (m !== 'POST' || !url.endsWith('/threads')) return undefined;
    for (const id of b.threadIds) { const i = list.findIndex((t) => t.id === id); list[i] = { ...list[i], groupId: GID }; }
    groups[0].count = 3;
    return { group: { id: GID, name: 'Release prep' }, undo: 'undo_x' };
  } });
  assert.equal(col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members`), null, 'the group starts folded');
  const keys = [...col.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey);
  const next = keys[keys.indexOf('chat:ask_00000002') + 1];
  col.querySelector('.runs-item[data-row-key="chat:ask_00000002"] .runs-more').click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Add to group…').click();
  pickerKey(doc, 'ArrowDown');   // New group…
  pickerKey(doc, 'ArrowDown');   // Release prep
  pickerKey(doc, 'Enter');
  await ticks(ctx, 8);
  const moved = col.querySelector(`.runs-item[data-row-key="cgroup:${GID}"] .runs-members a.runs-row[data-row-key="chat:ask_00000002"]`);
  assert.ok(moved, 'the target group is open with the moved chat');
  assert.equal(doc.activeElement, moved);
  assert.ok(moved.classList.contains('is-landed'));
  assert.notEqual(doc.activeElement, rowLink(col, next.slice('chat:'.length)), 'the row that slid up keeps no focus');
  assert.ok(toastTitles(doc).includes('Added to Release prep'));
});

test('Add to group: ⌘-click two chats, G, Create; Undo on the toast calls the undo route and restores the selection', async () => {
  const { col, doc, rec, ctx } = await bootOn({ onGroupCall: (m, url, b) => {
    if (url === '/api/ask/groups/undo') return { ok: true };
    if (m === 'POST' && url === '/api/ask/groups') return { group: { id: 'askg_00000009', name: b.name }, undo: 'undo_x' };
    return undefined;
  } });
  doc.documentElement.dataset.level = 'advanced';
  for (const id of ['ask_00000002', 'ask_10000000']) { mclick(doc, rowLink(col, id), { metaKey: true }); await ticks(ctx); }
  assert.equal(col.querySelectorAll('.runs-item.is-checked').length, 2);
  rowLink(col, 'ask_00000002').focus();
  key(doc, rowLink(col, 'ask_00000002'), { key: 'g' });
  assert.ok(doc.querySelector('.group-picker'), 'G with a selection opens the picker');
  pickerType(doc, 'Login work');
  pickerKey(doc, 'Enter');
  await ticks(ctx, 8);
  assert.deepEqual(rec.groupCalls.at(-1), ['POST', '/api/ask/groups', { name: 'Login work', nameSource: 'user', threadIds: ['ask_00000002', 'ask_10000000'] }]);
  assert.equal(col.querySelectorAll('.runs-item.is-checked').length, 0);
  assert.ok(toastTitles(doc).includes('Added to Login work'));
  doc.querySelector('.toast .toast-act').click();
  await ticks(ctx, 8);
  assert.deepEqual(rec.groupCalls.at(-1), ['POST', '/api/ask/groups/undo', { token: 'undo_x' }]);
  assert.equal(col.querySelectorAll('.runs-item.is-checked').length, 2, 'the selection is back');
});

test('⋯ › Add to group… on a selected chat adds the whole selection', async () => {
  const { col, doc, rec, ctx } = await bootOn();
  doc.documentElement.dataset.level = 'advanced';
  for (const id of ['ask_00000002', 'ask_10000000']) { mclick(doc, rowLink(col, id), { metaKey: true }); await ticks(ctx); }
  col.querySelector('.runs-item[data-row-key="chat:ask_10000000"] .runs-more').click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Add to group…').click();
  pickerType(doc, 'Pair');
  pickerKey(doc, 'Enter');
  await ticks(ctx, 8);
  assert.deepEqual(rec.groupCalls.at(-1)[2].threadIds, ['ask_00000002', 'ask_10000000']);
});

test('G with a selection opens the picker for the selection, anchored at the bar\'s Group button', async () => {
  const { col, doc, rec, ctx } = await bootOn();
  doc.documentElement.dataset.level = 'advanced';
  for (const id of ['ask_00000002', 'ask_10000000']) col.querySelector(`.runs-item[data-row-key="chat:${id}"] .runs-check`).click();
  rowLink(col, 'ask_00000002').focus();
  key(doc, rowLink(col, 'ask_00000002'), { key: 'g' });
  assert.ok(doc.querySelector('.group-picker'));
  assert.equal(doc.querySelector('.wfv-menu'), null);
  pickerType(doc, 'Pair');
  pickerKey(doc, 'Enter');
  await ticks(ctx, 8);
  assert.deepEqual(rec.groupCalls.at(-1)[2].threadIds, ['ask_00000002', 'ask_10000000']);
});

test('archiving a chat tells the tool panel (issue 1064): onChatsClosed gets the archived ids, never on Undo', async () => {
  const closed = [];
  const list = LIST.filter((t) => t.id !== 'ask_00000001');
  const { doc, col, ctx } = await bootOn({ list, deps: { onChatsClosed: (ids) => closed.push(ids) } });
  const row = [...col.querySelectorAll('[data-section="week"] a.runs-row')][1];
  const gone = row.dataset.rowKey.slice('chat:'.length);
  row.focus();
  list.splice(list.findIndex((t) => t.id === gone), 1);
  key(doc, row, { key: 'e' });
  await ticks(ctx, 6);
  assert.deepEqual(closed, [[gone]]);
  doc.querySelector('.toast .toast-act').click();
  await ticks(ctx);
  assert.deepEqual(closed, [[gone]], 'Undo (unarchive) closes nothing');
});

test('the head\'s New chat hides on a new chat (it is what New chat would make); the page has no chats column to hide it', async () => {
  const { ctx, doc } = await bootOn();
  const page = doc.querySelector('[data-chat-page]');
  const css = (await import('node:fs')).readFileSync('ui/public/chat/chat-shell.css', 'utf8');
  assert.match(css, /\.chat-page:is\(\[data-history="open"\],\[data-fresh="yes"\]\) \.chat-head > \.chat-new-plus\{display:none;\}/);
  assert.match(css, /\.chat-page\[data-host="page"\] \.chat-history,\.chat-page\[data-host="page"\] \.chat-history-toggle\{display:none;\}/,
    'the Chat page never shows the aside or its toggle');
  assert.equal(page.dataset.fresh, 'yes', 'a new chat');
  assert.equal(page.dataset.history, 'closed', 'so the head\'s New chat shows once the chat has messages');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  assert.equal(page.dataset.fresh, 'no', 'a chat with its messages');
});

const pickShow = async (ctx, col, doc, label) => {
  col.querySelector('.runs-view-btn').click();   // the sidebar's #side-chats-view-btn or the dropdown's #chats-view-btn
  [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === label).click();
  await ticks(ctx);
};

test('View › Show › Designs: the list asks show=designs and holds design chats only; All brings every chat back', async () => {
  const list = [T('ask_00000001', { designId: 'd_0000000000a1' }), T('ask_00000002'), T('ask_00000003')];
  const { ctx, rec, col, doc } = await bootOn({ list, flags: { design: true } });
  const title = () => col.querySelector('.runs-head-title').textContent;
  const rows = () => [...col.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey);
  assert.equal(title(), 'Chats');
  assert.equal(rows().length, 3, 'every chat');
  await pickShow(ctx, col, doc, 'Designs');
  assert.match(listGets(rec).at(-1), /[?&]show=designs(&|$)/, 'the list asks for design chats only');
  assert.doesNotMatch(listGets(rec).at(-1), /designs=1/);
  assert.equal(title(), 'Chats', 'the title stays');
  assert.deepEqual(rows(), ['chat:ask_00000001'], 'the chat with a design, alone');
  await pickShow(ctx, col, doc, 'All');
  assert.match(listGets(rec).at(-1), /[?&]show=all(&|$)/, 'back to every chat');
  assert.equal(rows().length, 3);
});

test('View › Show has no Designs row while the design flag is off; a stored Designs view reads as All, is kept, and returns with the flag', async () => {
  const mem = new Map([['worca-cc.chats.view.v2', JSON.stringify({ show: 'designs', sort: 'activity', groupBy: 'date', runs: 'nested' })]]);
  const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); }, removeItem: (k) => { mem.delete(k); } };
  const before = mem.get('worca-cc.chats.view.v2');
  const list = [T('ask_00000001', { designId: 'd_0000000000a1' }), T('ask_00000002')];
  const { ctx, col, doc, rec } = await bootOn({ list, flags: { design: false }, storage });
  col.querySelector('#side-chats-view-btn').click();
  const labels = [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].map((b) => b.querySelector('.wfv-menu-l')?.textContent);
  assert.ok(labels.includes('Archived') && !labels.includes('Designs'), 'no Designs row');
  assert.match(listGets(rec).at(-1), /[?&]show=all(&|$)/, 'the stored Designs view reads as All');
  assert.equal(mem.get('worca-cc.chats.view.v2'), before, 'storage is not overwritten');
  applyFlags({ design: true }, ctx.doc);
  ctx.panel.refreshChatFlags();
  await ticks(ctx);
  assert.match(listGets(rec).at(-1), /[?&]show=designs(&|$)/, 'the pick returns with the flag');
  applyFlags({ design: false }, ctx.doc);
  ctx.panel.refreshChatFlags();
  await ticks(ctx);
  assert.match(listGets(rec).at(-1), /[?&]show=all(&|$)/, 'and goes again with it');
});

test('Designs view with no design chat yet: the list says so', async () => {
  const { ctx, col, doc } = await bootOn({ list: [T('ask_00000002')], flags: { design: true } });
  await pickShow(ctx, col, doc, 'Designs');
  assert.equal(col.querySelector('#side-chats-list').textContent.trim(), 'No design chats yet.');
});

test('designChatLoading: a chat not on screen yet whose row has a design; never the chat on screen or one the list lacks', async () => {
  const list = [T('ask_00000001', { designId: 'd_0000000000a1' }), T('ask_00000002')];
  const { ctx } = await bootOn({ list });
  assert.equal(ctx.panel.designChatLoading('ask_00000001'), true, 'its row has a design');
  assert.equal(ctx.panel.designChatLoading('ask_00000002'), false, 'its row has none');
  assert.equal(ctx.panel.designChatLoading('ask_00000009'), false, 'the list does not hold it');
  assert.equal(ctx.panel.designChatLoading(''), false);
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  assert.equal(ctx.panel.designChatLoading('ask_00000001'), false, 'the chat on screen answers through its mounted design');
});

test('under View › Show › Designs the sidebar\'s New is New design: on the Chat page it asks for the Chat home\'s Design tab and makes no chat; under All it is New chat again', async () => {
  const routes = [];
  const { ctx, rec, col, doc } = await bootOn({ list: [T('ask_00000001', { designId: 'd_0000000000a1' })], flags: { design: true }, deps: { onRoute: (id, o) => routes.push([id, o]) } });
  const btn = col.querySelector('.runs-head > .side-chats-new');
  assert.equal(btn.getAttribute('aria-label'), 'New chat');
  await pickShow(ctx, col, doc, 'Designs');
  assert.equal(btn.getAttribute('aria-label'), 'New design');
  assert.equal(btn.title, 'New design');
  assert.equal(btn.textContent.trim(), 'New', 'the words stay');
  const posts = () => rec.calls.filter((c) => c === 'POST /api/ask/threads').length;
  const before = posts();
  routes.length = 0;
  ctx.calls.length = 0;
  btn.click();
  await ticks(ctx);
  assert.deepEqual(routes, [[null, { replace: false, design: true }]], 'the Chat home\'s Design tab, by its address (#chat/new/design)');
  assert.equal(posts(), before, 'no chat is made');
  assert.deepEqual(ctx.calls, [['closeSideNav']], 'in place on the Chat page; the phone drawer closes');
  await pickShow(ctx, col, doc, 'All');
  assert.equal(btn.getAttribute('aria-label'), 'New chat', 'New chat again');
  routes.length = 0;
  btn.click();
  await ticks(ctx);
  assert.deepEqual(routes.at(-1), [null, { replace: false }], 'a new chat');
});

test('the sidebar\'s New off the Chat page routes through goChat: a new chat, or under View › Designs a new design; the drawer closes', async () => {
  const routes = [];
  const { ctx, col, doc } = await bootOn({ list: [T('ask_00000001', { designId: 'd_0000000000a1' })], flags: { design: true }, deps: { onRoute: (id, o) => routes.push([id, o]) } });
  ctx.panel.close();
  const btn = col.querySelector('.runs-head > .side-chats-new');
  routes.length = 0;
  ctx.calls.length = 0;
  btn.click();
  assert.deepEqual(ctx.calls, [['goChat', null, { design: false }], ['closeSideNav']]);
  await pickShow(ctx, col, doc, 'Designs');
  ctx.calls.length = 0;
  btn.click();
  assert.deepEqual(ctx.calls, [['goChat', null, { design: true }], ['closeSideNav']]);
  assert.deepEqual(routes, [], 'the panel routes nothing itself off the Chat page');
});

// ── Runs under chats (View › Runs › Under chats): the Runs list's rows under the chat that started them ──
test('runs a chat started sit under it with the Runs rings; a double click folds them; a run opens its page; Separate drops them', async () => {
  const { runItemRow } = await import('../ui/public/runs-list.mjs');
  const refs = [{ runId: 'run-1', pipelineId: 'pa' }, { runId: 'run-2', pipelineId: 'pb' }];
  const rowsFor = {
    'run-1': runItemRow({ live: { runId: 'run-1', pipelineId: 'pa', title: 'Pager between runs', status: 'running', startedAt: iso(60e3) } }, NOW),
    'run-2': runItemRow({ hist: { id: 'pb', projectKey: 'worka-1', title: 'Trail in the top bar', status: 'done', startedAt: iso(3600e3) } }, NOW),
  };
  const opened = [];
  const list = [T('ask_000000d1', { title: 'Plan the API rewrite', startedRuns: 2, startedRunRefs: refs }), T('ask_000000d2')];
  const { col, doc, ctx } = await bootOn({ list, deps: { chatDeps: {
    chatRunRows: (rs) => rs.map((r) => rowsFor[r.runId] || null),
    openRun: (ref) => { opened.push(ref); },
  } } });
  const members = () => [...col.querySelectorAll('.runs-item[data-row-key="chat:ask_000000d1"] > .runs-members-chat > .runs-item')];
  assert.deepEqual(members().map((n) => n.querySelector('.runs-row-title').textContent), ['Pager between runs', 'Trail in the top bar']);
  assert.deepEqual(members().map((n) => n.querySelector('a.runs-row').dataset.state),
    [rowsFor['run-1'].model.state, rowsFor['run-2'].model.state], 'each run wears its Runs list state');
  assert.deepEqual(members().map((n) => n.querySelector('.runs-pick > .status-ring').dataset.form), [rowsFor['run-1'].ring.form, rowsFor['run-2'].ring.form],
    'and its Runs list ring');
  assert.equal(col.querySelector('.runs-item[data-row-key="chat:ask_000000d2"] .runs-members'), null, 'a chat with no runs has none');
  assert.deepEqual(members().map((n) => n.querySelector('a.runs-row > .runs-row-sub')), [null, null], 'a run under its chat has no status text');
  const { prChip } = await import('../ui/public/runs-list.mjs');
  const chip = prChip(doc, { id: 'closed', icon: 'git-pull-request-closed', word: 'Closed', title: 'PR #7 closed' }, { word: false });
  assert.equal(chip.querySelector('.runs-pr-word'), null, 'its PR chip is the icon alone');
  assert.equal(chip.getAttribute('aria-label'), 'Closed');
  // Select mode picks chats only: the chat gets a box, its runs keep their ring with none.
  col.querySelector('.runs-item[data-row-key="chat:ask_000000d1"] > .runs-pick .runs-check').click();
  await ticks(ctx);
  assert.ok(col.querySelector('.runs-list').classList.contains('is-selecting'));
  assert.deepEqual(members().map((n) => !!n.querySelector('.runs-check')), [false, false], 'a run has no box');
  assert.deepEqual(members().map((n) => n.classList.contains('is-checked')), [false, false]);
  key(doc, rowLink(col, 'ask_000000d1'), { key: 'Escape' });
  await ticks(ctx);
  assert.equal(col.querySelector('.runs-item[data-row-key="chat:ask_000000d1"] > a.runs-row .runs-count'), null, 'no count on a chat');
  const chatRow = () => rowLink(col, 'ask_000000d1');
  chatRow().dispatchEvent(new doc.defaultView.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await ticks(ctx);
  assert.equal(members().length, 0, 'the double click folded them');
  assert.equal(col.querySelector('.runs-item[data-row-key="chat:ask_000000d1"] .runs-expand').getAttribute('aria-expanded'), 'false');
  chatRow().dispatchEvent(new doc.defaultView.MouseEvent('dblclick', { bubbles: true, cancelable: true }));
  await ticks(ctx);
  assert.equal(members().length, 2, 'and a second one unfolds them');
  mclick(doc, members()[0].querySelector('a.runs-row'));
  await ticks(ctx);
  assert.deepEqual(opened, [{ runId: 'run-1', pipelineId: 'pa', projectKey: '' }]);
  assert.equal(ctx.panel.threadId(), 'ask_000000d1', 'its chat opened first');
  col.querySelector('#side-chats-view-btn').click();
  [...doc.querySelectorAll('.wfv-menu .wfv-seg [role="menuitemradio"]')].find((b) => b.textContent === 'Separate').click();
  await ticks(ctx);
  assert.equal(col.querySelectorAll('.runs-members-chat').length, 0, 'Separate keeps the column to chats');
});

test('a run under its chat repaints on runsChanged; the chat alone is the selected row (no run opens beside it, C14)', async () => {
  const { runItemRow } = await import('../ui/public/runs-list.mjs');
  const hist = (id, title) => runItemRow({ hist: { id, projectKey: 'worka-1', title, status: 'done', startedAt: iso(3600e3) } }, NOW);
  const live = (title) => runItemRow({ live: { runId: 'run-1', pipelineId: 'pa', title, status: 'running', startedAt: iso(60e3) } }, NOW);
  const rowsFor = { 'run-1': live('Pager between runs'), 'run-2': hist('pb', 'Trail in the top bar') };
  const list = [T('ask_000000d1', { startedRuns: 2, startedRunRefs: [{ runId: 'run-1', pipelineId: 'pa' }, { runId: 'run-2', pipelineId: 'pb' }] })];
  const { col, doc, ctx } = await bootOn({ list, deps: { chatDeps: {
    chatRunRows: (rs) => rs.map((r) => rowsFor[r.runId] || null),
  } } });
  mclick(doc, rowLink(col, 'ask_000000d1'));
  await ticks(ctx);
  // Every lit row as [key, aria-current]; no other row may carry aria-current.
  const lit = () => {
    const rows = [...col.querySelectorAll('a.runs-row.selected')];
    assert.equal(col.querySelectorAll('a.runs-row[aria-current]').length, rows.length);
    return rows.map((a) => [a.dataset.rowKey, a.getAttribute('aria-current')]);
  };
  const chatOnly = [['chat:ask_000000d1', 'true']];
  assert.deepEqual(lit(), chatOnly, 'the chat alone');
  rowsFor['run-1'] = live('Pager, renamed');
  ctx.panel.runsChanged();
  await ticks(ctx);
  assert.equal(col.querySelector('a.runs-row[data-pipeline-id="pa"] .runs-row-title').textContent, 'Pager, renamed', 'repainted');
  assert.deepEqual(lit(), chatOnly, 'a repaint keeps the chat row lit, and lights no run');
});

// ── The sidebar merge, Step 2: mountChatsColumn on a bare host (two instances, the side variant, search, unread, syncView) ──
import { JSDOM } from 'jsdom';
import { mountChatsColumn } from '../ui/public/chats-column.mjs';
import { CHATS_VIEW_KEY } from '../ui/public/chats-list.mjs';

/** A bare mount: fake timers (`run()` fires the due ones), a fetch that can HOLD an answer, and a memory storage. */
function bare({ list = LIST, view = null, cursor = null, ...opts } = {}) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  const timers = [];
  const win = { navigator: { platform: 'MacIntel' }, location: { hash: '' },
    setTimeout: (fn, ms) => { const t = { fn, ms }; timers.push(t); return t; },
    clearTimeout: (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); } };
  const store = new Map(view ? [[CHATS_VIEW_KEY, JSON.stringify(view)]] : []);
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const calls = [];
  const holds = new Map();   // a q value whose GET waits for release(q)
  const answer = (url) => {
    const q = new URL(url, 'http://x').searchParams.get('q') || '';
    const rows = q ? list.filter((t) => t.title.toLowerCase().includes(q.toLowerCase())) : list;
    // `cursor`: a first page says "more" (a cursor page never does).
    return { ok: true, status: 200, json: async () => ({ threads: rows, cursor: url.includes('cursor=') ? null : cursor, total: rows.length, counts: {} }) };
  };
  const fetch = (url) => {
    calls.push(url);
    if (url === '/api/ask/groups') return Promise.resolve({ ok: true, status: 200, json: async () => ({ groups: [] }) });
    const q = new URL(url, 'http://x').searchParams.get('q') || '';
    if (holds.has(q)) return new Promise((res) => { holds.get(q).push(() => res(answer(url))); });
    return Promise.resolve(answer(url));
  };
  const host = doc.createElement('section');
  doc.body.append(host);
  const seen = { threads: [], views: [], opened: [] };
  const col = mountChatsColumn({ host, fetch, storage, win, now: () => NOW, onOpen: (id) => seen.opened.push(id), onRename() {}, onDelete() {},
    onThreads: (t) => seen.threads.push(t), onViewChange: (v) => seen.views.push(v), ...opts });
  void col.refresh();   // the panel asks for the first read (ask-panel.mjs loadHistory)
  const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setImmediate(r)); };
  const run = async () => { const due = timers.splice(0); for (const t of due) t.fn(); await settle(); };
  return { dom, doc, host, col, calls, holds, seen, store, timers, settle, run,
    hold: (q) => holds.set(q, []), release: async (q) => { for (const f of holds.get(q) || []) f(); holds.delete(q); await settle(); },
    gets: () => calls.filter((u) => u.startsWith('/api/ask/threads?')) };
}
const qOf = (u) => new URL(u, 'http://x').searchParams.get('q');
const typeQ = (b, text) => { const i = b.host.querySelector('.side-chats-q'); i.value = text; i.dispatchEvent(new b.dom.window.Event('input', { bubbles: true })); };
const escape = (b, target) => target.dispatchEvent(new b.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

test('idPrefix names every id; two instances in one document have no duplicate ids', async () => {
  const a = bare({ idPrefix: 'side-chats', variant: 'side', search: true });
  await a.settle();
  for (const id of ['side-chats-view-btn', 'side-chats-view-chip', 'side-chats-list', 'side-chats-bulk', 'side-chats-q']) {
    assert.ok(a.doc.getElementById(id), id);
  }
  const host2 = a.doc.createElement('aside');
  a.doc.body.append(host2);
  const b = mountChatsColumn({ host: host2, fetch: async () => ({ ok: false }), storage: { getItem: () => null, setItem() {} },
    win: { navigator: {}, location: {}, setTimeout: () => 0, clearTimeout() {} }, now: () => NOW, onOpen() {}, onRename() {}, onDelete() {} });
  for (const id of ['chats-view-btn', 'chats-view-chip', 'chats-list', 'chats-bulk']) assert.ok(host2.querySelector(`#${id}`), `the default prefix keeps ${id}`);
  const ids = [...a.doc.querySelectorAll('[id]')].map((n) => n.id);
  assert.deepEqual(ids.filter((x, i) => ids.indexOf(x) !== i), [], 'no id twice');
  assert.equal(a.doc.querySelector('.side-chats-search-btn').getAttribute('aria-controls'), 'side-chats-q');
  b.destroy();
});

test('side variant: head order title, search, View, New; no resize handle', async () => {
  const nb = new JSDOM('').window.document;
  const newBtn = (doc) => { const b = doc.createElement('button'); b.className = 'side-chats-new'; b.textContent = '+ New'; return b; };
  const how = (doc) => { const b = doc.createElement('button'); b.className = 'page-howto'; b.textContent = '?'; return b; };
  void nb;
  const probe = bare();
  const s = bare({ idPrefix: 'side-chats', variant: 'side', search: true, newButton: newBtn(probe.doc), howtoButton: how(probe.doc) });
  await s.settle();
  const head = s.host.querySelector('.runs-head');
  assert.ok(head.classList.contains('side-chats-head'));
  assert.ok(s.host.classList.contains('side-chats-col'));
  assert.deepEqual([...head.children].map((n) => n.className.split(' ').find((c) => /^(runs-head-title|side-chats-search-btn|runs-view-btn|side-chats-new|page-howto)$/.test(c))),
    ['runs-head-title', 'side-chats-search-btn', 'runs-view-btn', 'side-chats-new'], 'no How it works in the sidebar');
  assert.deepEqual([...s.host.children].map((n) => n.className.split(' ')[0]), ['runs-head', 'side-chats-qrow', 'runs-view-chip', 'runs-list', 'runs-bulk']);
  assert.equal(s.host.querySelector('.runs-resize'), null);
  assert.equal(s.host.querySelector('.side-chats-qrow').hidden, true);
  const c = bare();
  await c.settle();
  assert.equal(c.host.querySelector('.runs-resize'), null, 'the column has no handle either (D4)');
  assert.equal(c.host.querySelector('.side-chats-search-btn'), null, 'no search unless asked');
});

test('search: toggle opens and focuses; typing sends q after 250ms and keeps project sections; Escape clears, closes, refocuses, and re-reads without q', async () => {
  const list = [T('ask_000000a1', { title: 'Alpha one', scope: { projectKey: 'p1' } }), T('ask_000000a2', { title: 'Beta', scope: { projectKey: 'p1' } }),
    T('ask_000000a3', { title: 'Alpha two', scope: { projectKey: 'p2' } })];
  const s = bare({ list, idPrefix: 'side-chats', variant: 'side', search: true, scopeName: (sc) => sc.projectKey });
  await s.settle();
  const btn = s.host.querySelector('.side-chats-search-btn');
  const input = s.host.querySelector('.side-chats-q');
  btn.click();
  assert.equal(s.host.querySelector('.side-chats-qrow').hidden, false);
  assert.equal(btn.getAttribute('aria-expanded'), 'true');
  assert.equal(s.doc.activeElement, input);
  const before = s.gets().length;
  typeQ(s, 'alpha');
  await s.settle();
  assert.equal(s.gets().length, before, 'nothing before the 250ms debounce');
  assert.equal(s.timers.at(-1).ms, 250);
  await s.run();
  const sent = s.gets().at(-1);
  assert.equal(qOf(sent), 'alpha');
  assert.deepEqual([...s.host.querySelectorAll('.runs-sec')].map((n) => n.dataset.section), ['project:p1', 'project:p2'], 'Group by stays');
  assert.equal(s.host.querySelectorAll('a.runs-row').length, 2);
  escape(s, input);
  assert.equal(input.value, '');
  assert.equal(s.host.querySelector('.side-chats-qrow').hidden, true);
  assert.equal(btn.getAttribute('aria-expanded'), 'false');
  assert.equal(s.doc.activeElement, btn);
  await s.settle();
  assert.equal(qOf(s.gets().at(-1)), null, 're-read without q');
  assert.equal(s.host.querySelectorAll('a.runs-row').length, 3);
  // A second press of the toggle also clears and closes.
  btn.click();
  typeQ(s, 'zzz');
  await s.run();
  assert.match(s.host.querySelector('.runs-note').textContent, /^No chats match “zzz”\.$/);
  btn.click();
  await s.settle();
  assert.equal(s.host.querySelector('.side-chats-qrow').hidden, true);
  assert.equal(qOf(s.gets().at(-1)), null);
  assert.equal(s.host.querySelectorAll('a.runs-row').length, 3);
});

test('search: a held older answer does not paint over a newer one', async () => {
  const list = [T('ask_000000b1', { title: 'a match' }), T('ask_000000b2', { title: 'ab match' }), T('ask_000000b3', { title: 'other' })];
  const s = bare({ list, idPrefix: 'side-chats', variant: 'side', search: true });
  await s.settle();
  s.host.querySelector('.side-chats-search-btn').click();
  s.hold('a');
  typeQ(s, 'a');
  await s.run();
  typeQ(s, 'ab');
  await s.run();
  assert.deepEqual([...s.host.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey), ['chat:ask_000000b2']);
  await s.release('a');
  assert.deepEqual([...s.host.querySelectorAll('a.runs-row')].map((a) => a.dataset.rowKey), ['chat:ask_000000b2'], 'the older q=a answer paints nothing');
});

test('search: onThreads is not called while q is set', async () => {
  const s = bare({ idPrefix: 'side-chats', variant: 'side', search: true });
  await s.settle();
  const n = s.seen.threads.length;
  assert.ok(n > 0, 'an unfiltered list is handed on');
  s.host.querySelector('.side-chats-search-btn').click();
  typeQ(s, 'Chat ask_0000000');
  await s.run();
  assert.ok(qOf(s.gets().at(-1)));
  assert.equal(s.seen.threads.length, n, 'a filtered list never reaches onThreads');
  escape(s, s.host.querySelector('.side-chats-q'));
  await s.settle();
  assert.ok(s.seen.threads.length > n, 'cleared: handed on again');
});

test('unreadId: dot on exactly that row, moves when the id changes, gone when null, survives a repaint', async () => {
  let un = 'ask_00000002';
  const s = bare({ unreadId: () => un });
  await s.settle();
  const dots = () => [...s.host.querySelectorAll('.chat-unread-dot')].map((d) => d.closest('a.runs-row').dataset.rowKey);
  assert.deepEqual(dots(), ['chat:ask_00000002']);
  const d = s.host.querySelector('.chat-unread-dot');
  assert.equal(d.getAttribute('role'), 'img');
  assert.equal(d.getAttribute('aria-label'), 'New reply');
  assert.ok(d.parentElement.classList.contains('runs-row-title'));
  assert.deepEqual([...s.host.querySelectorAll('a.is-unread')].map((a) => a.dataset.rowKey), ['chat:ask_00000002']);
  un = 'ask_00000001';
  s.col.paintCurrent();
  assert.deepEqual(dots(), ['chat:ask_00000001']);
  assert.deepEqual([...s.host.querySelectorAll('a.is-unread')].map((a) => a.dataset.rowKey), ['chat:ask_00000001']);
  s.col.paintCurrent();
  assert.equal(s.host.querySelectorAll('.chat-unread-dot').length, 1, 'never two');
  await s.col.refresh();
  assert.deepEqual(dots(), ['chat:ask_00000001'], 'a repaint keeps it');
  un = null;
  s.col.paintCurrent();
  assert.deepEqual(dots(), []);
  assert.equal(s.host.querySelectorAll('a.is-unread').length, 0);
});

test('syncView: a groupBy change re-reads; a runs-only change only paints; an equal view does nothing', async () => {
  const s = bare({ view: { show: 'all', sort: 'activity', groupBy: 'project', runs: 'nested' } });
  await s.settle();
  const n = s.gets().length;
  s.col.syncView({ show: 'all', sort: 'activity', groupBy: 'project', runs: 'nested' });
  await s.settle();
  assert.equal(s.gets().length, n, 'an equal view: no read');
  s.col.syncView({ show: 'all', sort: 'activity', groupBy: 'project', runs: 'separate' });
  await s.settle();
  assert.equal(s.gets().length, n, 'Runs only: a paint, no read');
  s.col.syncView({ show: 'all', sort: 'activity', groupBy: 'date', runs: 'separate' });
  await s.settle();
  assert.equal(s.gets().length, n + 1, 'Group by: a re-read');
  assert.ok(s.host.querySelector('[data-section="today"]'), 'the new grouping shows');
  assert.deepEqual(s.seen.views, [], 'a synced view is never handed back (no loop between the two lists)');
  assert.equal(s.store.get(CHATS_VIEW_KEY), JSON.stringify({ show: 'all', sort: 'activity', groupBy: 'project', runs: 'nested' }), 'and never stored');
  // A pick of its own is stored and handed on.
  s.host.querySelector('.runs-view-btn').click();
  [...s.doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].find((n) => n.textContent.trim().startsWith('Project')).click();
  await s.settle();
  assert.equal(s.seen.views.at(-1).groupBy, 'project');
  assert.equal(JSON.parse(s.store.get(CHATS_VIEW_KEY)).groupBy, 'project');
});

// ── The side column's dropdown (the dock host): its own branches of the kept code, which the sidebar's rows never run ──
/** Ask worca beside a page: the panel moved to the dock host showing `threadId`, its dropdown open. `col` = the dropdown. */
async function bootDock({ threadId = null, ...opts } = {}) {
  const b = await bootOn(opts);
  b.ctx.panel.close();
  b.ctx.panel.setHost('dock');
  b.ctx.panel.open({ threadId });
  await ticks(b.ctx);
  b.doc.querySelector('[data-ask-side-thread]').click();
  await ticks(b.ctx);
  assert.equal(b.ctx.panel.root.dataset.history, 'open', 'the dropdown is open');
  return { ...b, col: b.doc.querySelector('[data-chat-history]'), side: b.doc.querySelector(SIDE) };
}

test('dock: a run under ANOTHER chat opens that chat first, then the run', async () => {
  const { runItemRow } = await import('../ui/public/runs-list.mjs');
  const refs = [{ runId: 'run-1', pipelineId: 'pa' }];
  const rowsFor = { 'run-1': runItemRow({ live: { runId: 'run-1', pipelineId: 'pa', title: 'Pager between runs', status: 'running', startedAt: iso(60e3) } }, NOW) };
  const opened = [];
  const list = [T('ask_000000d1', { title: 'Plan the API rewrite', startedRuns: 1, startedRunRefs: refs }), T('ask_000000d2')];
  const { ctx, col, doc } = await bootDock({ list, threadId: 'ask_000000d2', deps: { chatDeps: {
    chatRunRows: (rs) => rs.map((r) => rowsFor[r.runId] || null),
    openRun: (ref) => { opened.push(ref); },
  } } });
  assert.equal(ctx.panel.threadId(), 'ask_000000d2');
  const run = col.querySelector('.runs-item[data-row-key="chat:ask_000000d1"] > .runs-members-chat > .runs-item a.runs-row');
  assert.ok(run, 'the run sits under its chat in the dropdown');
  mclick(doc, run);
  await ticks(ctx);
  assert.deepEqual(opened, [{ runId: 'run-1', pipelineId: 'pa', projectKey: '' }]);
  assert.equal(ctx.panel.threadId(), 'ask_000000d1', 'its chat opened first');
});

test('dock: under View › Show › Designs the dropdown\'s New is New design and asks for a design\'s start; under All it is New chat again', async () => {
  const routes = [];
  const { ctx, rec, col, doc } = await bootDock({ list: [T('ask_00000001', { designId: 'd_0000000000a1' })], flags: { design: true },
    deps: { onRoute: (id, o) => routes.push([id, o]) } });
  const btn = col.querySelector('.runs-head > .chat-list-new');
  const chatName = btn.getAttribute('aria-label');
  assert.match(chatName, /^New chat /);
  await pickShow(ctx, col, doc, 'Designs');
  assert.equal(btn.getAttribute('aria-label'), 'New design');
  assert.equal(btn.title, 'New design');
  const posts = () => rec.calls.filter((c) => c === 'POST /api/ask/threads').length;
  const before = posts();
  routes.length = 0;
  btn.click();
  await ticks(ctx);
  assert.deepEqual(routes, [[null, { replace: false, design: true }]], 'the new design\'s start, by its address');
  assert.equal(posts(), before, 'no chat is made');
  await pickShow(ctx, ctx.doc.querySelector('[data-chat-history]'), doc, 'All');
  assert.equal(btn.getAttribute('aria-label'), chatName, 'New chat again');
});

test('dock: ⌥⌘N pressed in the dropdown closes it first, so the new chat\'s composer takes the focus', async () => {
  const { ctx, col, doc } = await bootDock({ threadId: 'ask_00000002' });
  rowLink(col, 'ask_00000002').focus();
  assert.ok(col.contains(doc.activeElement));
  key(doc, doc.activeElement, { key: '˜', code: 'KeyN', metaKey: true, altKey: true });
  await ticks(ctx);
  assert.equal(ctx.panel.root.dataset.history, 'closed');
  assert.equal(ctx.panel.threadId(), null);
  assert.equal(doc.activeElement, doc.querySelector('textarea.ask-input'), 'the composer, never the closed dropdown\'s row or <body>');
});

test('dock: ⌘\\ inside the dropdown closes it (the sidebar\'s rail is the Chat page\'s)', async () => {
  const { ctx, col, doc } = await bootDock({ threadId: 'ask_00000002' });
  rowLink(col, 'ask_00000002').focus();
  key(doc, doc.activeElement, { key: '\\', code: 'Backslash', metaKey: true });
  assert.equal(ctx.panel.root.dataset.history, 'closed');
  assert.deepEqual(ctx.calls.filter((c) => c[0] === 'toggleSideRail'), [], 'the sidebar is not folded');
});

test('dock: a WS frame reaches the open dropdown as well as the sidebar (ask-history-cleared empties both at once)', async () => {
  const { ctx, col, side } = await bootDock({ threadId: 'ask_00000002' });
  assert.ok(col.querySelectorAll('a.runs-row').length > 0 && side.querySelectorAll('a.runs-row').length > 0);
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  assert.equal(col.querySelectorAll('a.runs-row').length, 0, 'the dropdown');
  assert.equal(side.querySelectorAll('a.runs-row').length, 0, 'the sidebar');
});

test('dock: a design-flag flip reaches both lists (a stored Designs view comes back in each)', async () => {
  const store = dateStore({ show: 'designs', sort: 'activity', groupBy: 'date', runs: 'nested' });
  const { ctx, rec } = await bootDock({ storage: store, threadId: 'ask_00000002' });
  const designs = () => listGets(rec).filter((u) => /[?&]show=designs(&|$)/.test(u)).length;
  assert.equal(designs(), 0, 'flag off: both read All');
  applyFlags({ design: true }, ctx.doc);
  ctx.panel.refreshChatFlags();
  await ticks(ctx);
  assert.equal(designs(), 2, 'each list re-reads its Designs view');
});

test('dock: destroy() tears down the dropdown\'s list as well as the sidebar\'s', async () => {
  const { ctx, col, side } = await bootDock({ threadId: 'ask_00000002' });
  ctx.panel.destroy();
  assert.equal(col.children.length, 0, 'the dropdown\'s list is gone');
  assert.equal(col.classList.contains('chats-col'), false);
  assert.equal(side.children.length, 0, 'and the sidebar\'s');
});

test('dock: a rename refreshes both lists', async () => {
  const { ctx, rec, side } = await bootDock({ threadId: 'ask_00000002', deps: { chatDeps: { prompt: async () => ({ title: 'Renamed' }) } } });
  const n = listGets(rec).length;
  side.querySelector('a.runs-row[data-row-key="chat:ask_00000002"]').focus();
  key(ctx.doc, ctx.doc.activeElement, { key: 'r' });
  await ticks(ctx, 8);
  assert.ok(rec.patches.some(([u, b]) => u.endsWith('/ask_00000002') && b.title === 'Renamed'), 'the PATCH went out');
  assert.equal(listGets(rec).length, n + 2, 'one read per list');
});

test('dock: a view picked in the dropdown is synced into the sidebar\'s list', async () => {
  const { ctx, rec, col, doc } = await bootDock({ threadId: 'ask_00000002' });
  const n = listGets(rec).length;
  await pickShow(ctx, col, doc, 'Archived');
  const archived = listGets(rec).slice(n).filter((u) => /[?&]show=archived(&|$)/.test(u)).length;
  assert.equal(archived, 2, 'the dropdown and the sidebar read Archived');
});

test('dock: the dropdown\'s show reads only its own list; the sidebar\'s, live on every page, is not read again', async () => {
  const { ctx, rec } = await bootOn();
  ctx.panel.close();
  const n = listGets(rec).length;
  ctx.panel.setHost('dock');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  assert.equal(listGets(rec).length, n + 1, 'one read: the dropdown\'s first show');
});

test('after a dock trip the Chat page\'s keys still act on the sidebar\'s list (⌘⇧L focuses a sidebar row)', async () => {
  const { ctx, doc } = await bootDock({ threadId: 'ask_00000002' });
  ctx.panel.close();
  ctx.panel.setHost('page');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  key(doc, doc.body, { key: 'l', code: 'KeyL', metaKey: true, shiftKey: true });
  ctx.flush();
  assert.ok(doc.querySelector(SIDE).contains(doc.activeElement), 'a sidebar row, never the hidden dropdown\'s');
});

test('reopening the chat already open on the Chat page marks its sidebar row again (D9)', async () => {
  const { ctx, doc } = await bootOn();
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  const current = () => [...doc.querySelectorAll(`${SIDE} a.runs-row[aria-current]`)].map((a) => a.dataset.rowKey);
  assert.deepEqual(current(), ['chat:ask_00000002']);
  ctx.panel.close();
  await ticks(ctx);
  assert.deepEqual(current(), [], 'off the Chat page no row is "you are here"');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  assert.deepEqual(current(), ['chat:ask_00000002'], 'the same chat again: its row is marked again');
});

test('search: Show more during a search keeps q on the cursor page', async () => {
  const s = bare({ idPrefix: 'side-chats', variant: 'side', search: true, cursor: 'c1', view: { show: 'all', sort: 'activity', groupBy: 'project', runs: 'nested' } });
  await s.settle();
  s.host.querySelector('.side-chats-search-btn').click();
  typeQ(s, 'Chat');
  await s.run();
  const more = s.host.querySelector('.runs-older');
  assert.ok(more, 'a Show more control while the search answer has more');
  more.click();
  await s.settle();
  const last = s.gets().at(-1);
  assert.match(last, /cursor=c1/);
  assert.equal(qOf(last), 'Chat', 'the next page is still the search');
});

test('search: Escape in the search box is claimed (preventDefault), so the phone drawer\'s Escape stands down', async () => {
  const s = bare({ idPrefix: 'side-chats', variant: 'side', search: true });
  await s.settle();
  s.host.querySelector('.side-chats-search-btn').click();
  const input = s.host.querySelector('.side-chats-q');
  const e = new s.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  input.dispatchEvent(e);
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.host.querySelector('.side-chats-qrow').hidden, true);
});
