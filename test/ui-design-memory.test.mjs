// test/ui-design-memory.test.mjs — the bounded localStorage memory of a design chat's seen markers and stage views
// (ui/public/design/design-memory.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDesignMemory, DESIGN_KEY, MAX_SEEN, MAX_VIEWS } from '../ui/public/design/design-memory.mjs';
import { checkRows } from './helpers/rows.mjs';

const memStore = (init = {}) => {
  const m = new Map(Object.entries(init));
  const s = { writes: 0, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { s.writes += 1; m.set(k, String(v)); }, map: m };
  return s;
};
const T = 'ask_0000000a';
const T2 = 'ask_0000000b';
const A = 'd_00000000000a';
const B = 'd_00000000000b';
const view = (over = {}) => ({ sig: { kind: 'web', version: 2, canvasW: 1280, sections: 3 }, viewport: 'phone', scale: 0.8, y: 640, hud: false, slide: null, filmT: null, at: 5, ...over });
const stored = (s) => JSON.parse(s.map.get(DESIGN_KEY));

test('seen and views round-trip through storage; a new memory over the same storage reads them back', async () => {
  const s = memStore();
  const m = createDesignMemory({ storage: s });
  assert.equal(m.seen(T, A), false);
  m.markSeen(T, A);
  m.saveView(A, view());
  const again = createDesignMemory({ storage: s });
  assert.equal(again.seen(T, A), true);
  assert.equal(again.seen(T2, A), false);
  assert.deepEqual(again.viewOf(A), view());
  assert.equal(again.viewOf(B), null);
});

test('refused ids and invalid views write nothing', async () => {
  const s = memStore();
  const m = createDesignMemory({ storage: s });
  await checkRows([
    { name: 'bad thread', run: () => { m.markSeen('chat_1', A); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'bad design', run: () => { m.markSeen(T, 'a b'); m.markSeen(T, ''); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'null view', run: () => { m.saveView(A, null); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'bad viewport', run: () => { m.saveView(A, view({ viewport: 'tv' })); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'negative y', run: () => { m.saveView(A, view({ y: -1 })); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'scale out of range', run: () => { m.saveView(A, view({ scale: 12 })); m.saveView(A, view({ scale: 0 })); assert.equal(s.map.has(DESIGN_KEY), false); } },
    { name: 'bad design id for a view', run: () => { m.saveView('x y', view()); assert.equal(s.map.has(DESIGN_KEY), false); } },
  ]);
});

test('load sanitises junk JSON and bad entries', async () => {
  await checkRows([
    { name: 'junk json', run: () => { const m = createDesignMemory({ storage: memStore({ [DESIGN_KEY]: '{nope' }) }); assert.equal(m.seen(T, A), false); } },
    { name: 'bad entries are dropped, good kept', run: () => {
      const raw = { v: 1, seen: [`${T}|${A}`, 'junk', 5, `${T}|${A}`, `bad|${B}`], views: { [A]: view(), [B]: view({ y: -3 }), 'x y': view(), C: 'no' } };
      const m = createDesignMemory({ storage: memStore({ [DESIGN_KEY]: JSON.stringify(raw) }) });
      assert.equal(m.seen(T, A), true);
      assert.equal(m.seen(T, B), false);
      assert.deepEqual(m.viewOf(A), view());
      assert.equal(m.viewOf(B), null);
    } },
    { name: 'a storage whose getItem throws', run: () => {
      const m = createDesignMemory({ storage: { getItem() { throw new Error('x'); }, setItem() {} } });
      assert.equal(m.seen(T, A), false);
    } },
    { name: 'caps on load keep the newest', run: () => {
      const seen = Array.from({ length: MAX_SEEN + 5 }, (_, i) => `${T}|d_${i}`);
      const views = Object.fromEntries(Array.from({ length: MAX_VIEWS + 4 }, (_, i) => [`d_${i}`, view({ at: i })]));
      const m = createDesignMemory({ storage: memStore({ [DESIGN_KEY]: JSON.stringify({ v: 1, seen, views }) }) });
      assert.equal(m.seen(T, 'd_0'), false);
      assert.equal(m.seen(T, `d_${MAX_SEEN + 4}`), true);
      assert.equal(m.viewOf('d_0'), null);
      assert.ok(m.viewOf(`d_${MAX_VIEWS + 3}`));
    } },
  ]);
});

test('MAX_SEEN and MAX_VIEWS keep the newest on write', async () => {
  const s = memStore();
  const m = createDesignMemory({ storage: s });
  for (let i = 0; i < MAX_SEEN + 3; i += 1) m.markSeen(T, `d_${i}`);
  for (let i = 0; i < MAX_VIEWS + 3; i += 1) m.saveView(`d_${i}`, view({ at: i + 1 }));
  assert.equal(stored(s).seen.length, MAX_SEEN);
  assert.equal(m.seen(T, 'd_0'), false);
  assert.equal(m.seen(T, `d_${MAX_SEEN + 2}`), true);
  assert.equal(Object.keys(stored(s).views).length, MAX_VIEWS);
  assert.equal(m.viewOf('d_0'), null);
  assert.ok(m.viewOf(`d_${MAX_VIEWS + 2}`));
});

test('forget drops the view and every marker of that design, in two chats; dropView drops only the view', async () => {
  const s = memStore();
  const m = createDesignMemory({ storage: s });
  m.markSeen(T, A); m.markSeen(T2, A); m.markSeen(T, B);
  m.saveView(A, view()); m.saveView(B, view());
  m.dropView(B);
  assert.equal(m.viewOf(B), null);
  assert.equal(m.seen(T, B), true);
  m.forget(A);
  assert.equal(m.seen(T, A), false);
  assert.equal(m.seen(T2, A), false);
  assert.equal(m.viewOf(A), null);
  assert.equal(m.seen(T, B), true);
});

test('keepInChat drops only this chat\'s unlisted markers and their views; an empty list drops all of the chat', async () => {
  const s = memStore();
  const m = createDesignMemory({ storage: s });
  m.markSeen(T, A); m.markSeen(T, B); m.markSeen(T2, B);
  m.saveView(A, view()); m.saveView(B, view());
  m.keepInChat(T, [B]);
  assert.equal(m.seen(T, A), false);
  assert.equal(m.viewOf(A), null);
  assert.equal(m.seen(T, B), true);
  assert.ok(m.viewOf(B));
  m.keepInChat(T, []);
  assert.equal(m.seen(T, B), false);
  assert.equal(m.viewOf(B), null);
  assert.equal(m.seen(T2, B), true, 'another chat is untouched');
});

test('a throwing setItem keeps the state in memory; an unchanged write does not save', async () => {
  const bad = { getItem: () => null, setItem() { throw new Error('quota'); } };
  const m = createDesignMemory({ storage: bad });
  m.markSeen(T, A);
  m.saveView(A, view());
  assert.equal(m.seen(T, A), true);
  assert.ok(m.viewOf(A));
  const s = memStore();
  const n = createDesignMemory({ storage: s });
  n.markSeen(T, A);
  n.saveView(A, view());
  const w = s.writes;
  n.markSeen(T, A);
  n.saveView(A, view());
  n.dropView(B);
  n.forget(B);
  n.keepInChat(T, [A]);
  assert.equal(s.writes, w);
});
