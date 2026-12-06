// test/ask-panel-history.test.mjs — the panel's chats lists (#948, #952, the sidebar merge): the sidebar's list
// (#side-chats, live on every page) and the side column's dropdown (aside.chat-history, made on the first dock host,
// an overlay with a scrim: Escape, a pick and the scrim close it). The Chat page has no chats column (its toggle hides,
// setHistoryOpen does nothing there). A pick that loads and routes once, delete through confirm, the keyboard focus
// around deletes and refreshes, refreshes that wait while the dropdown is hidden, the unread dot and the sidebar's
// seams (goChat, closeSideNav). The lists' own rows, views and keys: test/ui-chats-column.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, key, deleteFromList, SIDE } from './helpers/ask-panel-harness.mjs';
import { notify, chatSubject } from '../ui/public/feedback.mjs';

const NOW = Date.parse('2026-10-11T12:00:00');   // local noon: the groups follow the browser's own day
const iso = (ms) => new Date(ms).toISOString();
const row = (id, title, at, extra = {}) => ({ id, title, createdAt: at, updatedAt: at, model: null, effort: null, sessionId: null, context: null, totals: {}, runLinks: 0, inFlight: false, tracking: false, waiting: false, ...extra });
const LIST = {
  threads: [
    row('ask_00000001', 'Fix the login bug', iso(NOW - 3600e3), { inFlight: true }),
    row('ask_00000002', 'Offline sync banner', iso(NOW - 26 * 3600e3), { tracking: true, waiting: true }),
    row('ask_00000003', 'Build the header', iso(NOW - 5 * 86400e3), { tracking: true }),
  ],
  total: 3,
};
function api(rec, list = LIST) {
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    (rec.calls ||= []).push(`${method} ${url}`);
    if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => list };
    if (/^\/api\/ask\/threads\/ask_[0-9a-f]{8}$/.test(url) && method === 'DELETE') return { ok: true, status: 200, json: async () => ({ ok: true }) };
    const m = url.match(/^\/api\/ask\/threads\/(ask_[0-9a-f]{8})$/);
    if (m) return { ok: true, status: 200, json: async () => ({ thread: { ...list.threads.find((t) => t.id === m[1]) }, messages: [], attachments: [], runLinks: [], inFlight: null }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
}
const ticks = async (ctx, n = 3) => { for (let i = 0; i < n; i += 1) await ctx.tick(); };
const listFetches = (rec) => rec.calls.filter((c) => c.startsWith('GET /api/ask/threads?')).length;
/** The list a person uses on the panel's host: the sidebar's on the Chat page, the dropdown beside another page. */
const listSel = (ctx) => (ctx.panel.host() === 'dock' ? '[data-chat-history]' : SIDE);
/** Chat `id`'s row link in that list; a row in the folded Older section unfolds it first. */
function rowOf(ctx, id) {
  const sel = `${listSel(ctx)} a.runs-row[data-row-key="chat:${id}"]`;
  if (!ctx.doc.querySelector(sel)) ctx.doc.querySelector(`${listSel(ctx)} [data-section="older"] .runs-sec-head`)?.click();
  return ctx.doc.querySelector(sel);
}
const moreOf = (ctx, id) => rowOf(ctx, id).closest('.runs-item').querySelector('.runs-more');
const inColumn = (ctx) => ctx.doc.querySelector(listSel(ctx)).contains(ctx.doc.activeElement);
/** Ask worca beside a page: the panel on the dock host, shown (its dropdown's list reads on this first show). */
async function onDock(ctx, req) { ctx.panel.setHost('dock'); ctx.panel.open(req); await ticks(ctx); ctx.flush(); }
const dockToggle = (ctx) => ctx.doc.querySelector('[data-ask-side-thread]');
const del = (ctx, id) => deleteFromList(ctx, id, { host: ctx.panel.host() === 'dock' ? 'dock' : 'side' });

test('the page host never shows the aside: no rows in [data-chat-history], data-history closed, toggle hidden, setHistoryOpen a no-op; beside a page the dropdown opens and closes and refreshes on open', async () => {
  const rec = {};
  const ctx = makePanel({ fetchHandler: api(rec), innerWidth: 1600, sideHost: false });
  ctx.panel.open();
  await ticks(ctx);
  const page = ctx.panel.root;
  const btn = ctx.doc.querySelector('[data-ask-threads-btn]');
  assert.equal(page.dataset.history, 'closed', 'the chats live in the sidebar');
  assert.equal(btn.hidden, true, 'the page\'s History toggle is gone');
  assert.equal(ctx.panel.setHistoryOpen(true), false, 'P4 and the rest: a no-op on the page');
  assert.equal(page.dataset.history, 'closed');
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null, 'nothing stored');
  assert.equal(ctx.doc.querySelectorAll('[data-chat-history] a.runs-row').length, 0, 'no rows in the aside');
  assert.equal(listFetches(rec), 0, 'and no list read for it');
  ctx.panel.close();
  await onDock(ctx);
  const toggle = dockToggle(ctx);
  assert.equal(page.dataset.history, 'closed', 'the dropdown starts closed');
  const before = listFetches(rec);
  toggle.click();
  assert.equal(page.dataset.history, 'open');
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  await ticks(ctx);
  assert.equal(listFetches(rec), before + 1, 'opening refreshed the rows');
  assert.ok(ctx.doc.querySelectorAll('[data-chat-history] a.runs-row').length > 0);
  toggle.click();
  assert.equal(page.dataset.history, 'closed');
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(ctx.panel.setHistoryOpen(true, { persist: false }), true, 'beside a page it opens');
  assert.equal(page.dataset.history, 'open');
  ctx.panel.setHistoryOpen(false, { persist: false });
  assert.equal(page.dataset.history, 'closed');
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null, 'persist:false leaves the stored choice alone');
  ctx.panel.close();
  ctx.panel.setHost('page');
  assert.equal(btn.hidden, true);
  assert.equal(page.dataset.history, 'closed');
});

test('the dock instance mounts only on the first dock host; no /api/ask/threads read from it before', async () => {
  const rec = {};
  const ctx = makePanel({ fetchHandler: api(rec), innerWidth: 1600, sideHost: false });
  ctx.panel.open();
  await ticks(ctx);
  ctx.panel.close();
  await new Promise((r) => setTimeout(r, 320));
  ctx.panel.open();
  await ticks(ctx);
  assert.equal(ctx.doc.querySelector('[data-chat-history] .runs-head'), null, 'no list in the aside on the page');
  assert.equal(listFetches(rec), 0, 'nothing read for it');
  ctx.panel.close();
  ctx.panel.setHost('dock');
  assert.ok(ctx.doc.querySelector('[data-chat-history] .runs-head'), 'made on the first dock host');
  assert.equal(listFetches(rec), 0, 'hidden: not read yet');
  ctx.panel.open();
  await ticks(ctx);
  assert.equal(listFetches(rec), 1, 'its first show reads it');
  ctx.panel.close();
  ctx.panel.setHost('page');
  ctx.panel.open();
  await ticks(ctx);
  assert.ok(ctx.doc.querySelector('[data-chat-history] .runs-head'), 'kept afterwards');
  assert.equal(listFetches(rec), 1);
});

test('an ask-done frame on Runs (panel closed) refreshes the side list once after 250ms; the dock list stays stale until the dock shows', async () => {
  const rec = {};
  const ctx = makePanel({ fetchHandler: api(rec) });
  await ticks(ctx);
  assert.equal(listFetches(rec), 1, 'the sidebar\'s list reads at boot, Chat hidden');
  ctx.panel.pushServerFrame({ type: 'ask-done', threadId: 'ask_00000002', messageId: 'askm_00000009', seq: 4 });
  ctx.panel.pushServerFrame({ type: 'ask-run-status', threadId: 'ask_00000003' });
  await ticks(ctx);
  assert.equal(listFetches(rec), 1, 'debounced');
  await new Promise((r) => setTimeout(r, 320));
  await ticks(ctx);
  assert.equal(listFetches(rec), 2, 'once, while Chat is hidden');
  const drec = {};
  const dock = makePanel({ fetchHandler: api(drec), sideHost: false });
  await onDock(dock);
  assert.equal(listFetches(drec), 1, 'the dropdown read on its first show');
  dock.panel.close();
  dock.panel.pushServerFrame({ type: 'ask-done', threadId: 'ask_00000002', messageId: 'askm_00000009', seq: 4 });
  await new Promise((r) => setTimeout(r, 320));
  await ticks(dock);
  assert.equal(listFetches(drec), 1, 'hidden: the frame only marks the dropdown stale');
  dock.panel.open();
  await ticks(dock);
  assert.equal(listFetches(drec), 2, 'refetched on show');
});

test('beside a page the dropdown is an overlay: a scrim shows, a pick closes it (never a stored choice), Escape and the scrim close it', async () => {
  const rec = {};
  const routes = [];
  const ctx = makePanel({ fetchHandler: api(rec), innerWidth: 1600, deps: { onRoute: (id, o) => routes.push([id, o]) } });
  await onDock(ctx);
  const page = ctx.panel.root;
  const btn = dockToggle(ctx);
  const scrim = ctx.doc.querySelector('[data-chat-scrim]');
  btn.click();
  assert.equal(page.dataset.history, 'open');
  assert.equal(scrim.hidden, false);
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null, 'an overlay is never a stored choice');
  assert.equal(ctx.doc.activeElement, ctx.doc.querySelector('[data-chat-history]'), 'focus moves into the overlay');
  await ticks(ctx);
  rowOf(ctx, 'ask_00000002').click();
  assert.equal(page.dataset.history, 'closed', 'a pick gives the chat its room');
  assert.equal(scrim.hidden, true);
  assert.deepEqual(routes, [['ask_00000002', { replace: false }]]);
  assert.equal(ctx.doc.activeElement, ctx.doc.querySelector('textarea.ask-input'), 'the picked row is hidden now: focus goes to the chat');
  btn.click();
  const e = key(ctx.window, ctx.doc.querySelector('textarea.ask-input'), 'Escape');
  assert.equal(e.defaultPrevented, true);
  assert.equal(page.dataset.history, 'closed', 'Escape closed the overlay');
  assert.equal(ctx.doc.activeElement, btn, 'focus back on the toggle');
  btn.click();
  scrim.click();
  assert.equal(page.dataset.history, 'closed', 'the scrim closes it');
  assert.equal(ctx.doc.activeElement, btn, 'focus back on the toggle, as with Escape');
});

test('beside a page Escape over a row\'s ⋯ menu closes the menu only; the dropdown stays', async () => {
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1600 });
  await onDock(ctx);
  const page = ctx.panel.root;
  dockToggle(ctx).click();
  await ticks(ctx);
  const more = moreOf(ctx, 'ask_00000001');
  more.focus();
  more.click();
  const item = ctx.doc.querySelector('.wfv-menu [role="menuitem"]');
  item.focus();
  key(ctx.window, item, 'Escape');
  assert.equal(ctx.doc.querySelector('.wfv-menu'), null, 'the menu closed');
  assert.equal(page.dataset.history, 'open', 'one Escape closes one thing');
  key(ctx.window, ctx.doc.activeElement, 'Escape');
  assert.equal(page.dataset.history, 'closed', 'the next Escape closes the overlay');
});

test('a row opens its chat once and routes there; picking the open chat again reloads nothing', async () => {
  const rec = {};
  const routes = [];
  const ctx = makePanel({ fetchHandler: api(rec), deps: { onRoute: (id, o) => routes.push([id, o]) } });
  ctx.panel.open();
  await ticks(ctx);
  const pick = () => rowOf(ctx, 'ask_00000003');
  const loads = () => rec.calls.filter((c) => c === 'GET /api/ask/threads/ask_00000003').length;
  pick().click();
  await ticks(ctx);
  ctx.flush();
  assert.equal(loads(), 1);
  assert.deepEqual(routes, [['ask_00000003', { replace: false }]]);
  assert.equal(pick().getAttribute('aria-current'), 'true');
  ctx.panel.open({ threadId: 'ask_00000003' });                       // the address echo
  pick().click();
  await ticks(ctx);
  assert.equal(loads(), 1, 'no reload');
});

test('⋯ › Delete… asks first; a confirmed delete refetches the column; deleting the open chat goes home and swaps the address', async () => {
  const rec = {};
  const routes = [];
  const confirms = [];
  const closed = [];
  const ctx = makePanel({ fetchHandler: api(rec), confirm: async (o) => { confirms.push(o); return true; },
    deps: { onRoute: (id, o) => routes.push([id, o]), onChatsClosed: (ids) => closed.push(ids) } });
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  const before = listFetches(rec);
  await del(ctx, 'ask_00000001');
  await ticks(ctx, 5);
  assert.deepEqual(closed, [['ask_00000001']], 'the tool panel closes the chat\'s tabs (issue 1064)');
  assert.equal(confirms[0].title, 'Delete this chat?');
  assert.equal(confirms[0].confirmLabel, 'Delete');
  assert.equal(confirms[0].danger, true);
  assert.ok(rec.calls.includes('DELETE /api/ask/threads/ask_00000001'));
  assert.equal(listFetches(rec), before + 1, 'the column refetched');
  assert.deepEqual(routes.at(-1), [null, { replace: true }]);
  assert.equal(ctx.panel.root.dataset.view, 'home');
});

test('a dropdown refresh still pending when the column is left (inside its debounce) runs on the next show', async () => {
  const rec = {};
  const ctx = makePanel({ fetchHandler: api(rec), sideHost: false });
  await onDock(ctx);
  assert.equal(listFetches(rec), 1);
  ctx.panel.pushServerFrame({ type: 'ask-title', threadId: 'ask_00000002', title: 'Renamed' });
  ctx.panel.close();                                                  // inside the 250 ms debounce
  await new Promise((r) => setTimeout(r, 320));
  assert.equal(listFetches(rec), 1, 'nothing while hidden');
  ctx.panel.open();
  await ticks(ctx);
  assert.equal(listFetches(rec), 2, 'the refresh that was due ran on show');
});

test('a dropdown fetch that failed shows the offline note and is tried again on the next show', async () => {
  const rec = { calls: [] };
  const live = api(rec);
  let down = true;
  const ctx = makePanel({
    sideHost: false,
    fetchHandler: (url, opts) => {
      if (down && url.startsWith('/api/ask/threads?')) { rec.calls.push(`GET ${url}`); return { ok: false, status: 500, json: async () => ({}) }; }
      return live(url, opts);
    },
  });
  await onDock(ctx);
  assert.ok(ctx.doc.querySelector(`${listSel(ctx)} .runs-offline`));
  down = false;
  ctx.panel.close();
  ctx.panel.open();
  await ticks(ctx);
  assert.equal(listFetches(rec), 2, 'tried again');
  assert.equal(ctx.doc.querySelectorAll(`${listSel(ctx)} a.runs-row`).length, 3);
});

test('the dropdown starts closed even when "open" is the stored choice', async () => {
  const storage = { m: new Map(), getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }, setItem(k, v) { this.m.set(k, String(v)); }, removeItem(k) { this.m.delete(k); } };
  storage.setItem('worca-cc.chat.history', 'open');
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1600, storage });
  assert.equal(ctx.panel.root.dataset.history, 'closed', 'the page has no column');
  await onDock(ctx);
  assert.equal(ctx.panel.root.dataset.history, 'closed', 'an overlay never opens by itself');
  assert.equal(ctx.doc.querySelector('[data-chat-scrim]').hidden, true);
});

test('leaving the side column closes its dropdown (never a stored choice)', async () => {
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1600 });
  await onDock(ctx);
  dockToggle(ctx).click();
  assert.equal(ctx.panel.root.dataset.history, 'open');
  ctx.panel.close();
  assert.equal(ctx.panel.root.dataset.history, 'closed', 'the overlay closed with the page');
  assert.equal(ctx.doc.querySelector('[data-chat-scrim]').hidden, true);
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null);
});

// ---- deleting from the column; the overlay and the keyboard ----
const LA_A = 'ask_0000000a';
const LA_X = 'ask_0000000b';
const laRow = (id, title, at = Date.now() - 60e3) => ({ id, title, createdAt: 't', updatedAt: new Date(at).toISOString(), model: null, effort: null, sessionId: null, context: null, totals: {} });
const laUser = (tid) => ({ id: 'askm_u0000001', threadId: tid, seq: 1, role: 'user', text: 'hi', blocks: [], status: null, reason: null, model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: 't' });
const laSnap = (id, title, extra = {}) => ({ thread: laRow(id, title), messages: [laUser(id)], attachments: [], runLinks: [], inFlight: null, ...extra });

test('deleting the chat that is still loading goes home; its late snapshot never shows', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  let deleted = false;
  const routes = [];
  const ctx = makePanel({
    innerWidth: 1700,
    fetchHandler: (url, opts) => {
      const m = (opts.method || 'GET').toUpperCase();
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: deleted ? [laRow(LA_A, 'Chat A')] : [laRow(LA_A, 'Chat A'), laRow(LA_X, 'Chat X')], total: deleted ? 1 : 2 }) };
      if (url === `/api/ask/threads/${LA_A}`) return { ok: true, status: 200, json: async () => laSnap(LA_A, 'Chat A') };
      if (url === `/api/ask/threads/${LA_X}` && m === 'GET') return held.then(() => ({ ok: true, status: 200, json: async () => laSnap(LA_X, 'Chat X') }));
      if (url === `/api/ask/threads/${LA_X}` && m === 'DELETE') { deleted = true; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
      return { ok: true, status: 200, json: async () => ({}) };
    },
    deps: { onRoute: (id, o) => routes.push([id, o]) },
  });
  ctx.panel.open({ threadId: LA_A });
  await ticks(ctx);
  ctx.flush();
  rowOf(ctx, LA_X).click();
  await del(ctx, LA_X);
  await ticks(ctx, 6);
  release();
  await ticks(ctx, 6);
  ctx.flush();
  assert.equal(ctx.panel.threadId(), null);
  assert.equal(ctx.doc.querySelector('.ask-title').textContent, 'New chat');
  assert.deepEqual(routes.at(-1), [null, { replace: true }]);
});

test('a delete from a list keeps keyboard focus in it, Cancel or not: the sidebar\'s on the Chat page; beside a page the dropdown stays and nothing is focused under its scrim', async () => {
  for (const host of ['side', 'dock']) {
    for (const answer of [false, true]) {
      let docRef = null;
      const ctx = makePanel({
        innerWidth: 1600,
        confirm: async () => {                                         // the real confirmModal (.viewer-modal) focuses its button, then hides
          const modal = docRef.createElement('div');
          modal.className = 'viewer-modal';
          const okBtn = docRef.createElement('button');
          modal.appendChild(okBtn);
          docRef.body.appendChild(modal);
          okBtn.focus();
          modal.remove();
          return answer;
        },
        fetchHandler: (url) => {
          if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: [laRow(LA_A, 'A'), laRow(LA_X, 'X')], total: 2 }) };
          if (url === `/api/ask/threads/${LA_A}`) return { ok: true, status: 200, json: async () => laSnap(LA_A, 'A') };
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
      });
      docRef = ctx.doc;
      if (host === 'dock') { await onDock(ctx, { threadId: LA_A }); dockToggle(ctx).click(); } else ctx.panel.open({ threadId: LA_A });
      await ticks(ctx);
      ctx.flush();
      moreOf(ctx, LA_X).focus();
      await del(ctx, LA_X);
      await ticks(ctx, 6);
      const label = `${host}, confirm ${answer}`;
      if (host === 'dock') assert.equal(ctx.panel.root.dataset.history, 'open', `${label}: the dropdown stays`);
      assert.ok(inColumn(ctx), `${label}: focus stays in the list`);
    }
  }
  // Deleting the OPEN chat from the dropdown: home, the overlay closes like a pick, the composer has the focus.
  const ctx = makePanel({ innerWidth: 1600, fetchHandler: (url) => {
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: [laRow(LA_A, 'A'), laRow(LA_X, 'X')], total: 2 }) };
      if (url === `/api/ask/threads/${LA_A}`) return { ok: true, status: 200, json: async () => laSnap(LA_A, 'A') };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    } });
  await onDock(ctx, { threadId: LA_A });
  dockToggle(ctx).click();
  await ticks(ctx);
  await del(ctx, LA_A);
  await ticks(ctx, 6);
  ctx.flush();
  assert.equal(ctx.panel.root.dataset.view, 'home');
  assert.equal(ctx.panel.root.dataset.history, 'closed', 'the overlay gives the new chat its room');
  assert.equal(ctx.doc.activeElement, ctx.doc.querySelector('textarea.ask-input'));
});

test('beside a page focus leaving the dropdown (Tab past the last row) closes it; a dialog it opens keeps it; the sidebar\'s list never closes on blur', async () => {
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1600 });
  await onDock(ctx);
  const page = ctx.panel.root;
  dockToggle(ctx).click();
  await ticks(ctx);
  assert.equal(page.dataset.history, 'open');
  const pick = rowOf(ctx, 'ask_00000001');
  pick.focus();
  const modal = ctx.doc.createElement('div');
  modal.className = 'viewer-modal';
  const okBtn = ctx.doc.createElement('button');
  modal.appendChild(okBtn);
  ctx.doc.body.appendChild(modal);
  okBtn.focus();
  assert.equal(page.dataset.history, 'open', 'a confirm opened from the column keeps it');
  pick.focus();
  ctx.doc.querySelector('textarea.ask-input').focus();
  assert.equal(page.dataset.history, 'closed', 'focus left for a control under the overlay: it closed');
  assert.equal(ctx.doc.querySelector('[data-chat-scrim]').hidden, true);
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null, 'never a stored choice');
  const wide = makePanel({ fetchHandler: api({}), innerWidth: 1280 });
  wide.panel.open();
  await ticks(wide);
  rowOf(wide, 'ask_00000001').focus();
  wide.doc.querySelector('textarea.ask-input').focus();
  assert.equal(wide.panel.root.dataset.history, 'closed', 'the page has no column to close');
  assert.ok(rowOf(wide, 'ask_00000001'), 'the sidebar\'s list stays');
});

test('a shared "Delete all" naming the open chat refetches the column (other chats stay listed)', async () => {
  const L = 'ask_0000000f';
  let cleared = false;
  const ctx = makePanel({
    innerWidth: 1700,
    fetchHandler: (url) => {
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: cleared ? [laRow(L, 'Legacy')] : [laRow(LA_A, 'Mine'), laRow(L, 'Legacy')], total: cleared ? 1 : 2 }) };
      if (url === `/api/ask/threads/${LA_A}`) return { ok: true, status: 200, json: async () => laSnap(LA_A, 'Mine') };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  ctx.panel.open({ threadId: LA_A });
  await ticks(ctx);
  ctx.flush();
  cleared = true;
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared', threadIds: [LA_A] });
  assert.equal(ctx.doc.querySelector('.ask-title').textContent, 'New chat', 'the open chat was one of them: home');
  await new Promise((r) => setTimeout(r, 400));                        // past THREADS_REFRESH_MS
  await ticks(ctx);
  assert.deepEqual([...ctx.doc.querySelectorAll(`${listSel(ctx)} a.runs-row`)].map((a) => a.dataset.rowKey), [`chat:${L}`]);
});

test('a chat deleted while its reply was still running never lights the Chat row when that reply ends', async () => {
  const calls = [];
  let deleted = false;
  const ctx = makePanel({
    innerWidth: 1700,
    fetchHandler: (url, opts) => {
      const m = (opts.method || 'GET').toUpperCase();
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: deleted ? [] : [laRow(LA_A, 'A')], total: deleted ? 0 : 1 }) };
      if (url === '/api/ask/threads' && m === 'POST') return { ok: true, status: 201, json: async () => ({ thread: laRow(LA_A, null) }) };
      if (url === `/api/ask/threads/${LA_A}/messages` && m === 'POST') return { ok: true, status: 202, json: async () => ({ userMessageId: 'askm_u0000001', attachments: [], contexts: [] }) };
      if (url === `/api/ask/threads/${LA_A}` && m === 'DELETE') { deleted = true; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
      return { ok: true, status: 200, json: async () => ({}) };
    },
    deps: { onUnread: (on) => calls.push(on) },
  });
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  ctx.doc.querySelector('textarea.ask-input').value = 'hello';
  ctx.doc.querySelector('[data-ask-send]').click();                   // this tab asked in chat A
  await ticks(ctx, 5);
  ctx.flush();
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: LA_A, message: { id: 'askm_00000009', role: 'system', text: 'x' } });
  await new Promise((r) => setTimeout(r, 320));                        // the column lists A
  await ticks(ctx);
  await del(ctx, LA_A);
  await ticks(ctx, 6);
  assert.equal(ctx.panel.threadId(), null, 'deleted: home');
  ctx.panel.close();
  ctx.panel.pushServerFrame({ type: 'ask-error', threadId: LA_A, messageId: 'askm_0000000a', seq: 3, error: 'stopped' });
  assert.deepEqual(calls, [], 'no dot for a chat that is gone');
});

test('beside a page a "Delete all" from another tab keeps the focus in the open dropdown, never on the composer under its scrim', async () => {
  const ctx = makePanel({ innerWidth: 1600, fetchHandler: (url) => {
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: [laRow(LA_A, 'A'), laRow(LA_X, 'X')], total: 2 }) };
      if (url === `/api/ask/threads/${LA_A}`) return { ok: true, status: 200, json: async () => laSnap(LA_A, 'A') };
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    } });
  await onDock(ctx, { threadId: LA_A });
  dockToggle(ctx).click();
  await ticks(ctx);
  rowOf(ctx, LA_X).focus();
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  assert.equal(ctx.panel.root.dataset.view, 'home');
  assert.equal(ctx.panel.root.dataset.history, 'open', 'the overlay stays');
  assert.ok(inColumn(ctx), 'the emptied column keeps the focus');
});

test('deleting the last listed chat keeps the focus in the emptied list, never <body>: the sidebar\'s, and the open dropdown', async () => {
  for (const host of ['side', 'dock']) {
    let deleted = false;
    const ctx = makePanel({
      innerWidth: 1600,
      fetchHandler: (url, opts) => {
        const m = (opts.method || 'GET').toUpperCase();
        if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => (deleted ? { threads: [], total: 0 } : { threads: [laRow(LA_X, 'X')], total: 1 }) };
        if (url === `/api/ask/threads/${LA_X}` && m === 'DELETE') { deleted = true; return { ok: true, status: 200, json: async () => ({ ok: true }) }; }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    if (host === 'dock') { await onDock(ctx, { threadId: null }); dockToggle(ctx).click(); } else ctx.panel.open({ threadId: null });
    await ticks(ctx);
    moreOf(ctx, LA_X).focus();
    await del(ctx, LA_X);
    await ticks(ctx, 8);
    assert.equal(ctx.doc.querySelectorAll(`${listSel(ctx)} a.runs-row`).length, 0, `${host}: the list emptied`);
    if (host === 'dock') assert.equal(ctx.panel.root.dataset.history, 'open');
    assert.ok(inColumn(ctx), host);
  }
});

test('a refresh that reorders the rows keeps keyboard focus on the same chat', async () => {
  const LA_C = 'ask_0000000d';
  const t0 = Date.now();
  let order = [laRow(LA_A, 'A', t0 - 60e3), laRow(LA_X, 'X', t0 - 120e3), laRow(LA_C, 'C', t0 - 180e3)];
  const ctx = makePanel({
    innerWidth: 1700,
    fetchHandler: (url) => {
      if (url.startsWith('/api/ask/threads?')) return { ok: true, status: 200, json: async () => ({ threads: order, total: 3 }) };
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  ctx.panel.open();
  await ticks(ctx);
  const pickOf = (id) => rowOf(ctx, id);
  pickOf(LA_C).focus();
  order = [laRow(LA_C, 'C', t0), laRow(LA_A, 'A', t0 - 60e3), laRow(LA_X, 'X', t0 - 120e3)];
  ctx.panel.pushServerFrame({ type: 'ask-title', threadId: LA_C, title: 'C' });   // a refresh frame (C moved to the top)
  await new Promise((r) => setTimeout(r, 320));                        // past THREADS_REFRESH_MS
  await ticks(ctx);
  assert.equal(ctx.doc.querySelector(`${listSel(ctx)} a.runs-row`).dataset.rowKey, `chat:${LA_C}`, 'precondition: C leads now');
  assert.equal(ctx.doc.activeElement, pickOf(LA_C));
});

test('beside a page ⌥⌘N (the head\'s New chat) closes the dropdown, as a pick does (never a stored choice): the new chat has its room', async () => {
  const routes = [];
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1600, platform: 'MacIntel', deps: { onRoute: (id, o) => routes.push([id, o]) } });
  await onDock(ctx, { threadId: 'ask_00000002' });
  const page = ctx.panel.root;
  dockToggle(ctx).click();
  assert.equal(page.dataset.history, 'open');
  key(ctx.window, ctx.doc.querySelector('textarea.ask-input'), '˜', { code: 'KeyN', metaKey: true, altKey: true });
  assert.equal(page.dataset.history, 'closed', 'the overlay gives the new chat its room');
  assert.equal(ctx.doc.querySelector('[data-chat-scrim]').hidden, true);
  assert.equal(ctx.storage.getItem('worca-cc.chat.history'), null, 'never a stored choice');
  assert.equal(ctx.doc.querySelector('.ask-title').textContent, 'New chat');
  assert.deepEqual(routes.at(-1), [null, { replace: false }]);
});

// ---- a chat's composer draft goes with the chat -----------------------------------------------------------------
const DRAFTS_KEY = 'worca-cc.ask.drafts';
const GONE = LIST.threads.map((t) => t.id);
const savedKeys = (ctx) => Object.keys(JSON.parse(ctx.storage.getItem(DRAFTS_KEY) || '{}')).sort();
const box = (ctx) => ctx.doc.querySelector('textarea.ask-input');
function typeIn(ctx, text) {
  box(ctx).value = text;
  box(ctx).dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
}
/** Every chat of LIST and New chat hold a draft "draft <key>"; the panel ends on `open`. */
async function withDrafts({ open = GONE[0], fetchHandler = api({}), ...overrides } = {}) {
  const ctx = makePanel({ fetchHandler, innerWidth: 1700, ...overrides });
  ctx.panel.open({ threadId: null });
  await ticks(ctx);
  typeIn(ctx, 'draft new');
  for (const id of GONE) {
    ctx.panel.open({ threadId: id });
    await ticks(ctx);
    typeIn(ctx, `draft ${id}`);
  }
  ctx.panel.open({ threadId: open });
  await ticks(ctx);
  ctx.flush();
  assert.equal(savedKeys(ctx).length, 4, 'precondition');
  return ctx;
}

test('deleting a chat removes its draft: the open chat and a chat not open', async () => {
  const ctx = await withDrafts();
  await del(ctx, GONE[1]);
  await ticks(ctx, 5);
  assert.deepEqual(savedKeys(ctx), [GONE[0], GONE[2], 'new']);
  assert.equal(box(ctx).value, `draft ${GONE[0]}`, 'the open chat keeps its draft');
  await del(ctx, GONE[0]);
  await ticks(ctx, 5);
  assert.deepEqual(savedKeys(ctx), [GONE[2], 'new'], 'going home never writes the deleted chat\'s draft back');
  assert.equal(box(ctx).value, 'draft new');
});

test('a refused delete keeps the draft', async () => {
  const live = api({});
  const ctx = await withDrafts({ fetchHandler: (url, opts) => (opts.method === 'DELETE' ? { ok: false, status: 500, json: async () => ({}) } : live(url, opts)) });
  await del(ctx, GONE[0]);
  await ticks(ctx, 5);
  assert.deepEqual(savedKeys(ctx), [...GONE, 'new']);
  assert.equal(box(ctx).value, `draft ${GONE[0]}`);
});

test('Delete group removes the drafts of its chats', async () => {
  const GID = 'askg_00000001';
  const grouped = { threads: LIST.threads.map((t, i) => (i < 2 ? { ...t, groupId: GID } : t)), total: 3 };
  const live = api({}, grouped);
  const ctx = await withDrafts({ fetchHandler: (url, opts) => {
    if (url === '/api/ask/groups') return { ok: true, status: 200, json: async () => ({ groups: [{ id: GID, name: 'Release prep', count: 2, total: 2 }] }) };
    if (url === `/api/ask/groups/${GID}?deleteChats=true` && opts.method === 'DELETE') return { ok: true, status: 200, json: async () => ({ threadIds: GONE.slice(0, 2) }) };
    return live(url, opts);
  } });
  await ticks(ctx, 4);
  ctx.doc.querySelector(`${listSel(ctx)} .runs-item[data-row-key="cgroup:${GID}"] .runs-more`).click();
  [...ctx.doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Delete group…').click();
  await ticks(ctx, 10);
  assert.deepEqual(savedKeys(ctx), [GONE[2], 'new']);
  assert.equal(box(ctx).value, 'draft new', 'the open chat was in the group');
});

test('clearing all chats removes every chat draft and keeps New chat\'s', async () => {
  const ctx = await withDrafts();
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  await ticks(ctx);
  assert.deepEqual(savedKeys(ctx), ['new']);
  assert.equal(box(ctx).value, 'draft new');
});

test('clearing all chats from New chat keeps its draft on screen', async () => {
  const ctx = await withDrafts({ open: null });
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  assert.deepEqual([savedKeys(ctx), box(ctx).value], [['new'], 'draft new']);
});

test('a clear that names only chats not open removes their drafts and leaves the open chat alone', async () => {
  const ctx = await withDrafts();
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared', threadIds: [GONE[1], GONE[2]] });
  assert.deepEqual(savedKeys(ctx), [GONE[0], 'new']);
  assert.equal(box(ctx).value, `draft ${GONE[0]}`);
});

test('a chat gone elsewhere (404 on open) loses its draft', async () => {
  const live = api({});
  let gone = false;
  const ctx = await withDrafts({ fetchHandler: (url, opts) => (gone && url === `/api/ask/threads/${GONE[1]}` ? { ok: false, status: 404, json: async () => ({}) } : live(url, opts)) });
  gone = true;
  ctx.panel.open({ threadId: GONE[1] });
  await ticks(ctx, 5);
  assert.deepEqual(savedKeys(ctx), [GONE[0], GONE[2], 'new']);
  assert.equal(box(ctx).value, 'draft new');
});

// ---- toasts about a chat leave with it ------------------------------------------------------------------------------
const toastNames = (doc) => [...doc.querySelectorAll('#toasts > .toast .tt')].map((n) => n.textContent);
const raiseChatToasts = (doc) => {
  const raise = (title, subject) => notify({ tone: 'err', title, subject, timeout: 0 }, { doc });
  raise('about A', chatSubject(LA_A));
  raise('about X', chatSubject(LA_X));
  raise('untagged');
};

test('ask-thread-deleted drops that chat\'s toasts, keeps others, and touches nothing else in the panel', async () => {
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1700 });
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  ctx.flush();
  raiseChatToasts(ctx.doc);
  const state = () => [ctx.panel.threadId(), ctx.panel.root.dataset.view, ctx.panel.root.dataset.history, ctx.fetchCalls.length];
  const before = state();
  ctx.panel.pushServerFrame({ type: 'ask-thread-deleted', threadIds: [LA_A] });
  assert.deepEqual(toastNames(ctx.doc), ['about X', 'untagged']);
  // Even for the open chat the frame only takes its toasts along.
  ctx.panel.pushServerFrame({ type: 'ask-thread-deleted', threadIds: ['ask_00000001'] });
  await new Promise((r) => setTimeout(r, 320));                        // past THREADS_REFRESH_MS
  await ticks(ctx);
  assert.deepEqual(state(), before);
});

test('ask-history-cleared without ids drops every chat toast; with ids, only theirs', async () => {
  const ctx = makePanel({ fetchHandler: api({}), innerWidth: 1700 });
  ctx.panel.open();
  await ticks(ctx);
  raiseChatToasts(ctx.doc);
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared', threadIds: [LA_X] });
  assert.deepEqual(toastNames(ctx.doc), ['about A', 'untagged']);
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared' });
  assert.deepEqual(toastNames(ctx.doc), ['untagged']);
});

test('a failed rename raises an err toast tagged with the chat', async () => {
  const base = api({});
  const ctx = makePanel({
    innerWidth: 1700,
    fetchHandler: (url, opts) => ((opts.method || 'GET') === 'PATCH' ? { ok: false, status: 500, json: async () => ({ error: 'boom' }) } : base(url, opts)),
    deps: { chatDeps: { prompt: async () => ({ title: 'Renamed chat' }) } },
  });
  ctx.panel.open();
  await ticks(ctx);
  ctx.flush();
  moreOf(ctx, 'ask_00000002').click();
  [...ctx.doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Rename…').click();
  await ticks(ctx, 6);
  const toast = ctx.doc.querySelector('#toasts > .toast.err');
  assert.equal(toast.querySelector('.tt').textContent, 'Could not rename the chat');
  assert.equal(toast.dataset.subject, 'chat:ask_00000002');
});

// ---- the sidebar's list: picks off the Chat page, the unread dot, the View it shares with the dropdown ----------------
const dotRows = (ctx) => [...ctx.doc.querySelectorAll(`${SIDE} .chat-unread-dot`)].map((d) => d.closest('a.runs-row').dataset.rowKey);

test('picking a sidebar chat off the Chat page calls goChat(id) and closeSideNav; on the Chat page it opens in place and still calls closeSideNav', async () => {
  const rec = {};
  const routes = [];
  const ctx = makePanel({ fetchHandler: api(rec), deps: { onRoute: (id, o) => routes.push([id, o]) } });
  await ticks(ctx);
  rowOf(ctx, 'ask_00000002').click();
  assert.deepEqual(ctx.calls, [['goChat', 'ask_00000002'], ['closeSideNav']], 'Chat hidden: a route to it');
  assert.deepEqual(routes, [], 'the panel itself routes nothing there');
  assert.equal(rec.calls.filter((c) => c === 'GET /api/ask/threads/ask_00000002').length, 0, 'nor loads the chat');
  assert.equal(rowOf(ctx, 'ask_00000002').hasAttribute('aria-current'), false, 'D9: off the Chat page no row is "you are here"');
  ctx.calls.length = 0;
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  ctx.flush();
  assert.equal(rowOf(ctx, 'ask_00000001').getAttribute('aria-current'), 'true', 'on the Chat page the open chat is marked');
  rowOf(ctx, 'ask_00000002').click();
  await ticks(ctx);
  assert.deepEqual(ctx.calls, [['closeSideNav']], 'in place: no goChat');
  assert.deepEqual(routes.at(-1), ['ask_00000002', { replace: false }]);
  assert.equal(ctx.panel.threadId(), 'ask_00000002');
  ctx.calls.length = 0;
  rowOf(ctx, 'ask_00000002').click();
  assert.deepEqual(ctx.calls, [['closeSideNav']], 'the chat already open: the drawer still closes');
  ctx.panel.close();
  assert.equal(rowOf(ctx, 'ask_00000002').hasAttribute('aria-current'), false, 'left the Chat page: unmarked');
});

test('a run under a sidebar chat off the Chat page opens through openRunPanel with its chat; the drawer closes', async () => {
  const opened = [];
  const threads = LIST.threads.map((t, i) => (i === 1 ? { ...t, startedRunRefs: [{ runId: 'r1', pipelineId: 'p1' }] } : t));
  const ctx = makePanel({ fetchHandler: api({}, { threads, total: 3 }), chatDeps: {
    chatRunRows: (refs) => refs.map((r) => ({ key: `run:${r.runId}`, runId: r.runId, pipelineId: r.pipelineId, projectKey: 'k', kind: 'run', title: 'A run', href: '#running/r1',
      labels: [], model: { state: 'running', dot: 'green', line: 'Running' } })),
    openRunPanel: (ref, opts) => opened.push([ref.runId, opts || null]) } });
  await ticks(ctx);
  const run = ctx.doc.querySelector(`${SIDE} a.runs-row[data-row-key="chatrun:ask_00000002/p1"]`);
  assert.ok(run, 'the run sits under its chat');
  run.click();
  assert.deepEqual(opened, [['r1', { threadId: 'ask_00000002' }]], 'the run panel opens with its chat (app.js routes to Chat)');
  assert.deepEqual(ctx.calls, [['closeSideNav']]);
});

test('the unread dot follows setUnread: lit by an ask-message unread frame for another chat, cleared when that chat opens', async () => {
  const ctx = makePanel({ fetchHandler: api({}) });
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  ctx.flush();
  assert.deepEqual(dotRows(ctx), []);
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: 'ask_00000003', unread: true, message: { id: 'askm_00000009', role: 'system', text: 'x' } });
  assert.deepEqual(dotRows(ctx), ['chat:ask_00000003'], 'at once, before any refresh');
  assert.equal(ctx.panel.unreadThreadId(), 'ask_00000003');
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: 'ask_00000002', unread: true, message: { id: 'askm_0000000a', role: 'system', text: 'y' } });
  assert.deepEqual(dotRows(ctx), ['chat:ask_00000002'], 'the newest moves it: one row only');
  ctx.panel.open({ threadId: 'ask_00000002' });
  await ticks(ctx);
  ctx.flush();
  assert.deepEqual(dotRows(ctx), [], 'that chat opened: gone');
});

// The three paths that remove chats without deleteThread (the chats-column-host-seams note) each clear the dot.
async function litOn(id, fetchHandler = api({})) {
  const ctx = makePanel({ fetchHandler });
  ctx.panel.open({ threadId: 'ask_00000001' });
  await ticks(ctx);
  ctx.flush();
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: id, unread: true, message: { id: 'askm_00000009', role: 'system', text: 'x' } });
  assert.deepEqual(dotRows(ctx), [`chat:${id}`], 'precondition');
  return ctx;
}

test('the unread dot is cleared on delete', async () => {
  const ctx = await litOn('ask_00000003');
  await del(ctx, 'ask_00000003');
  await ticks(ctx, 5);
  assert.equal(ctx.panel.unreadThreadId(), null);
  assert.deepEqual(dotRows(ctx), []);
});

test('the unread dot is cleared on Delete group (onChatsGone)', async () => {
  const GID = 'askg_00000001';
  const grouped = { threads: LIST.threads.map((t, i) => (i > 0 ? { ...t, groupId: GID } : t)), total: 3 };
  const live = api({}, grouped);
  const ctx = await litOn('ask_00000003', (url, opts) => {
    if (url === '/api/ask/groups') return { ok: true, status: 200, json: async () => ({ groups: [{ id: GID, name: 'Release prep', count: 2, total: 2 }] }) };
    if (url === `/api/ask/groups/${GID}?deleteChats=true` && opts.method === 'DELETE') return { ok: true, status: 200, json: async () => ({ threadIds: ['ask_00000002', 'ask_00000003'] }) };
    return live(url, opts);
  });
  ctx.doc.querySelector(`${SIDE} .runs-item[data-row-key="cgroup:${GID}"] .runs-more`).click();
  [...ctx.doc.querySelectorAll('.wfv-menu [role="menuitem"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Delete group…').click();
  await ticks(ctx, 10);
  assert.equal(ctx.panel.unreadThreadId(), null);
  assert.deepEqual(dotRows(ctx), []);
});

test('the unread dot is cleared on history clear', async () => {
  const ctx = await litOn('ask_00000003');
  ctx.panel.pushServerFrame({ type: 'ask-history-cleared', threadIds: ['ask_00000003'] });
  assert.equal(ctx.panel.unreadThreadId(), null);
  assert.deepEqual(dotRows(ctx), []);
});
