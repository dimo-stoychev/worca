// test/ui-design-tabs.test.mjs — one Design tab per design (ui/public/design/design-tabs.mjs): which tab a design shows
// in, and the tabs of designs that left the chat or were renamed. A fake panel and tab model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesignTabs } from '../ui/public/design/design-tabs.mjs';
import { createDesignMemory, DESIGN_KEY } from '../ui/public/design/design-memory.mjs';
import { checkRows } from './helpers/rows.mjs';

const T = 'ask_0000000a';
const A = 'd_00000000000a';
const B = 'd_00000000000b';
const C = 'd_00000000000c';
/** A close for another window's delete: the keyboard focus stays where the person is typing. */
const NO_FOCUS = { focus: false };
const chat = (id = T) => ({ type: 'chat', id });
/** A fake panel recording what it is asked, over a fake model holding `tabs`. */
function rig(tabs, { front = null, state, memory = null } = {}) {
  const calls = [];
  const model = { tabs: () => tabs.map((t) => ({ ...t })), active: (view) => (view === 'chat' && tabs.find((t) => t.id === front)) || null };
  const panel = {
    openIn: async (kind, scope, state, opts) => {
      calls.push(['openIn', kind, scope, state, opts.match ? tabs.filter((t) => opts.match(t)).map((t) => t.id) : null]);
      return { id: 'tab_new' };
    },
    closeTab: async (id, opts) => { calls.push(['close', id, opts]); return true; },
    setTabState: (id, patch) => { calls.push(['state', id, patch]); },
    focusTab: async (id) => { calls.push(['focus', id]); return true; },
    view: () => 'chat',
    stateIn: (scope) => { calls.push(['stateIn', scope]); return state === undefined ? null : state; },
  };
  return { calls, tabs: createDesignTabs({ panel: () => panel, model: () => model, memory }) };
}
const tab = (id, state, scope = chat(), kind = 'design') => ({ id, kind, scope, state, at: 1 });

test('show: the design\'s own tab, else one with no design yet, else a new tab with the design and its title', async () => {
  const r = rig([tab('tab_x', {}, chat('ask_0000000b')), tab('tab_f', {}, chat(), 'files'), tab('tab_b', { designId: B }), tab('tab_plain', {}), tab('tab_a', { designId: A })]);
  await r.tabs.show(T, A, 'Page');
  await r.tabs.show(T, C, 'Film');
  const s = rig([tab('tab_b', { designId: B }), tab('tab_x', {}, chat('ask_0000000b'))]);
  await s.tabs.show(T, A, 'Page');
  assert.deepEqual(r.calls, [
    ['openIn', 'design', chat(), { designId: A, title: 'Page' }, ['tab_a']],
    ['openIn', 'design', chat(), { designId: C, title: 'Film' }, ['tab_plain']],
  ]);
  assert.deepEqual(s.calls, [['openIn', 'design', chat(), { designId: A, title: 'Page' }, null]], 'no tab of it: a new one (match null)');
});

test('sync: a deleted design\'s tab closes, a renamed one is retitled; other chats, other kinds, keep and unstamped tabs are left alone', async () => {
  const r = rig([
    tab('tab_a', { designId: A, title: 'Page' }), tab('tab_b', { designId: B, title: 'Old deck' }), tab('tab_c', { designId: C, title: 'Film' }),
    tab('tab_plain', {}), tab('tab_other', { designId: B }, chat('ask_0000000b')), tab('tab_files', { designId: B }, chat(), 'files'),
  ]);
  assert.deepEqual(r.tabs.sync(T, [{ id: A, title: 'Page' }, { id: B, title: 'Launch deck' }], { keep: C }), [], 'it answers the tabs it closed: none');
  assert.deepEqual(r.calls, [['state', 'tab_b', { title: 'Launch deck' }]], 'C is the active design (keep): never closed');
  r.calls.length = 0;
  assert.deepEqual(r.tabs.sync(T, [{ id: A, title: 'Page' }]), ['tab_b', 'tab_c'], 'the tabs it closed');
  assert.deepEqual(r.calls, [['close', 'tab_b', NO_FOCUS], ['close', 'tab_c', NO_FOCUS]]);
});

test('sync ignores an empty list unless cleared; no panel or no model does nothing', async () => {
  const r = rig([tab('tab_a', { designId: A }), tab('tab_b', { designId: B })]);
  assert.deepEqual(r.tabs.sync(T, []), []);
  r.tabs.sync(T, undefined);
  assert.deepEqual(r.calls, [], 'a thread answer without designs');
  r.tabs.sync(T, [], { cleared: true });
  assert.deepEqual(r.calls, [['close', 'tab_a', NO_FOCUS], ['close', 'tab_b', NO_FOCUS]]);
  const none = createDesignTabs({ panel: () => null, model: () => null });
  assert.equal(await none.show(T, A, 'x'), null);
  assert.deepEqual(none.sync(T, [], { cleared: true }), []);
});

test('sync: a closed tab that was in front hands over to the active design\'s tab (keep), never to its neighbour', async () => {
  const three = () => [tab('tab_a', { designId: A }), tab('tab_b', { designId: B }), tab('tab_c', { designId: C })];
  const r = rig(three(), { front: 'tab_b' });
  assert.deepEqual(r.tabs.sync(T, [{ id: A }, { id: C }], { keep: A }), ['tab_b']);
  assert.deepEqual(r.calls, [['close', 'tab_b', NO_FOCUS], ['focus', 'tab_a']], 'in the same task, after the close');
  const other = rig(three(), { front: 'tab_c' });
  other.tabs.sync(T, [{ id: A }, { id: C }], { keep: A });
  assert.deepEqual(other.calls, [['close', 'tab_b', NO_FOCUS]], 'a tab closed behind the one in front: what shows stays');
  const lone = rig([tab('tab_b', { designId: B }), tab('tab_c', { designId: C })], { front: 'tab_b' });
  lone.tabs.sync(T, [{ id: A }, { id: C }], { keep: A });
  assert.deepEqual(lone.calls, [['close', 'tab_b', NO_FOCUS]], 'the active design has no tab: nothing to bring forward');
});

const memStore = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m }; };
const mem = (store = memStore()) => createDesignMemory({ storage: store });
const names = (r) => r.calls.map((c) => c[0]);

test('remember: a design nothing is remembered of opens, and is marked seen', async () => {
  const store = memStore();
  const memory = mem(store);
  const r = rig([], { memory });
  assert.equal(await r.tabs.remember(T, A, 'Page'), 'opened');
  assert.deepEqual(r.calls, [['openIn', 'design', chat(), { designId: A, title: 'Page' }, null]]);
  assert.equal(memory.seen(T, A), true);
  assert.ok(store.map.has(DESIGN_KEY));
});

test('remember: a remembered design (marker or tab) makes no panel open; the head switch hands the front over', async () => {
  await checkRows([
    { name: 'marker, no tab: no panel call', run: async () => {
      const memory = mem(); memory.markSeen(T, A);
      const r = rig([], { memory, state: { open: false, front: null } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'kept');
      assert.ok(!names(r).includes('openIn') && !names(r).includes('focus'), JSON.stringify(r.calls));
    } },
    { name: 'a tab, no marker: no panel call, and the marker is set', run: async () => {
      const memory = mem();
      const r = rig([tab('tab_a', { designId: A })], { memory, state: { open: true, front: tab('tab_a', { designId: A }) } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'kept');
      assert.ok(!names(r).includes('openIn'));
      assert.equal(memory.seen(T, A), true);
    } },
    { name: 'panel open, another design\'s tab in front: its tab comes forward', run: async () => {
      const memory = mem(); memory.markSeen(T, B);
      const r = rig([tab('tab_a', { designId: A }), tab('tab_b', { designId: B })], { memory, state: { open: true, front: tab('tab_b', { designId: B }) } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'opened');
      assert.deepEqual(r.calls.filter((c) => c[0] === 'openIn'), [['openIn', 'design', chat(), { designId: A, title: 'Page' }, ['tab_a']]]);
    } },
    { name: 'panel closed, another design\'s tab in front, ours exists: focusTab, no openIn', run: async () => {
      const memory = mem();
      const r = rig([tab('tab_a', { designId: A }), tab('tab_b', { designId: B })], { memory, state: { open: false, front: tab('tab_b', { designId: B }) } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'front');
      assert.deepEqual(r.calls.filter((c) => c[0] !== 'stateIn'), [['focus', 'tab_a']]);
    } },
    { name: 'panel closed, another design\'s tab in front, ours missing: kept', run: async () => {
      const memory = mem(); memory.markSeen(T, A);
      const r = rig([tab('tab_b', { designId: B })], { memory, state: { open: false, front: tab('tab_b', { designId: B }) } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'kept');
      assert.deepEqual(r.calls.filter((c) => c[0] !== 'stateIn'), []);
    } },
    { name: 'a front tab of another kind is not a hand-over', run: async () => {
      const memory = mem(); memory.markSeen(T, A);
      const r = rig([], { memory, state: { open: true, front: tab('tab_f', {}, chat(), 'files') } });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'kept');
      assert.deepEqual(r.calls.filter((c) => c[0] !== 'stateIn'), []);
    } },
    { name: 'stateIn null (the view moved on): kept', run: async () => {
      const memory = mem(); memory.markSeen(T, A);
      const r = rig([tab('tab_b', { designId: B })], { memory, state: null });
      assert.equal(await r.tabs.remember(T, A, 'Page'), 'kept');
      assert.deepEqual(r.calls.filter((c) => c[0] !== 'stateIn'), []);
    } },
  ]);
});

test('sync and memory: a design that left drops its marker and view; an empty list touches no memory; cleared drops the chat', async () => {
  const view = { sig: { kind: 'web', version: 1, canvasW: null, sections: 1 }, viewport: null, scale: null, y: 0, hud: true, slide: null, filmT: null, at: 1 };
  const memory = mem();
  memory.markSeen(T, A); memory.markSeen(T, B); memory.saveView(A, view); memory.saveView(B, view);
  const r = rig([tab('tab_a', { designId: A }), tab('tab_b', { designId: B })], { memory });
  r.tabs.sync(T, []);
  assert.equal(memory.seen(T, B), true, 'an empty list without cleared touches nothing');
  r.tabs.sync(T, [{ id: A, title: 'Page' }]);
  assert.equal(memory.seen(T, B), false);
  assert.equal(memory.viewOf(B), null);
  assert.equal(memory.seen(T, A), true);
  assert.ok(memory.viewOf(A));
  r.tabs.sync(T, [], { cleared: true });
  assert.equal(memory.seen(T, A), false);
  assert.equal(memory.viewOf(A), null);
  const k = rig([], { memory });
  memory.markSeen(T, C);
  k.tabs.sync(T, [{ id: A }], { keep: C });
  assert.equal(memory.seen(T, C), true, 'keep is never dropped');
});
