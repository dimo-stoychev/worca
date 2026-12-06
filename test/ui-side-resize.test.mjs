// test/ui-side-resize.test.mjs — the left menu's resize handle (ui/public/side-resize.mjs) on a bare aside: the width
// helpers, the separator, the live drag with its snap to the icon rail, the keys, the lock, the Ask column's room cap.
// The rail state is a fake here (a flag plus a call log); the real app.js wiring is pinned in ui-sidebar-collapse.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { pointer } from './helpers/ask-panel-harness.mjs';
import {
  SIDE_W_KEY, SIDE_W_MIN, SIDE_W_MAX, SIDE_W_DEFAULT, SIDE_SNAP, SIDE_RAIL_W, SIDE_KEY_STEP,
  clampSideWidth, storedSideWidth, dragTarget, mountSideResize,
} from '../ui/public/side-resize.mjs';

const trackDom = useDomRelease(afterEach);

const memStorage = (seed = {}) => {
  const m = new Map(Object.entries(seed));
  const writes = [];
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { writes.push(['set', k, String(v)]); m.set(k, String(v)); },
    removeItem: (k) => { writes.push(['remove', k]); m.delete(k); },
    m, writes,
  };
};
const throwing = () => ({
  getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); },
});

function setup({ seed = {}, storage = null, rail = false, isLocked = false, roomW = Infinity, trackListeners = false } = {}) {
  const dom = trackDom(new JSDOM('<!doctype html><body><div class="app"><aside class="sidebar" id="side-rail"><div id="brand"></div><div id="side-foot"></div></aside><main></main></div></body>'));
  const win = dom.window;
  const doc = win.document;
  const live = { doc: new Map(), win: new Map() };
  if (trackListeners) {
    for (const [name, target] of [['doc', doc], ['win', win]]) {
      const add = target.addEventListener.bind(target);
      const rem = target.removeEventListener.bind(target);
      target.addEventListener = (t, fn, o) => { (live[name].get(t) || live[name].set(t, new Set()).get(t)).add(fn); return add(t, fn, o); };
      target.removeEventListener = (t, fn, o) => { live[name].get(t)?.delete(fn); return rem(t, fn, o); };
    }
  }
  const aside = doc.querySelector('.sidebar');
  aside.getBoundingClientRect = () => ({ left: 0, right: 224, top: 0, bottom: 900, width: 224, height: 900 });
  const st = storage || memStorage(seed);
  const state = { rail, locked: isLocked, room: roomW, setRail: [] };
  const api = mountSideResize({
    doc, win, storage: st, aside,
    isRail: () => state.rail,
    setRail: (on) => { state.setRail.push(on); state.rail = !!on; api?.paint(); },
    locked: () => state.locked,
    room: () => state.room,
  });
  const handle = aside.querySelector('.side-resize');
  const sideW = () => aside.style.getPropertyValue('--side-w');
  const noInline = () => {
    assert.equal(aside.style.width, '', 'never an inline width');
    assert.equal(aside.style.flexBasis, '', 'never an inline flex-basis');
  };
  const down = (x, init = {}) => { const e = pointer(win, 'pointerdown', { clientX: x, ...init }); handle.dispatchEvent(e); return e; };
  const move = (x, init = {}) => doc.dispatchEvent(pointer(win, 'pointermove', { clientX: x, ...init }));
  const up = () => doc.dispatchEvent(pointer(win, 'pointerup', {}));
  const key = (k, init = {}) => {
    const e = new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
    handle.dispatchEvent(e);
    return e;
  };
  return { win, doc, aside, handle, storage: st, state, api, sideW, noInline, down, move, up, key, live };
}

test('the constants and the width helpers', () => {
  assert.deepEqual([SIDE_W_KEY, SIDE_W_MIN, SIDE_W_MAX, SIDE_W_DEFAULT, SIDE_SNAP, SIDE_RAIL_W, SIDE_KEY_STEP],
    ['worca-cc.sidebar.width', 180, 400, 224, 140, 60, 16]);
  for (const v of [null, undefined, '', 'x', NaN]) assert.equal(clampSideWidth(v), 224, `${String(v)}: the default`);
  assert.equal(clampSideWidth(100), 180);
  assert.equal(clampSideWidth(900), 400);
  assert.equal(clampSideWidth(251.6), 252);
  assert.equal(clampSideWidth('300'), 300);
  assert.equal(clampSideWidth(350, 300), 300, 'the room caps it');
  assert.equal(clampSideWidth(350, 150), 180, 'never under the minimum, whatever the room');
  assert.equal(storedSideWidth(null), null, 'nothing stored: nothing chosen');
  assert.equal(storedSideWidth('abc'), null);
  assert.equal(storedSideWidth('260'), 260);
  assert.equal(storedSideWidth('9999'), 400);
  assert.equal(storedSideWidth('12'), 180);
  assert.deepEqual(dragTarget(139), { rail: true });
  assert.deepEqual(dragTarget(0), { rail: true });
  assert.deepEqual(dragTarget(140), { rail: false, width: 180 }, 'from 140 up the full menu, at least 180');
  assert.deepEqual(dragTarget(179), { rail: false, width: 180 });
  assert.deepEqual(dragTarget(250), { rail: false, width: 250 });
  assert.deepEqual(dragTarget(450), { rail: false, width: 400 });
  assert.deepEqual(dragTarget(350, 300), { rail: false, width: 300 });
});

test('the handle: one focusable vertical separator, appended last, with its value', () => {
  const s = setup();
  assert.equal(s.aside.querySelectorAll('.side-resize').length, 1);
  assert.equal(s.aside.lastElementChild, s.handle, 'after the bands');
  assert.equal(s.handle.tagName, 'DIV', 'not a button');
  assert.deepEqual(['role', 'aria-orientation', 'aria-controls', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']
    .map((a) => s.handle.getAttribute(a)), ['separator', 'vertical', 'side-rail', 'Resize the menu', '60', '400', '224', '224 pixels']);
  assert.equal(s.handle.tabIndex, 0);
  assert.equal(s.handle.hidden, false);
  assert.equal(s.sideW(), '', 'the default width writes no property');
  assert.equal(s.api.width(), 224);
  s.noInline();
});

test('a stored width paints at mount; a value that does not parse reads as the default', () => {
  const a = setup({ seed: { [SIDE_W_KEY]: '300' } });
  assert.equal(a.sideW(), '300px');
  assert.equal(a.api.width(), 300);
  assert.equal(a.handle.getAttribute('aria-valuenow'), '300');
  a.noInline();
  const b = setup({ seed: { [SIDE_W_KEY]: 'yes' } });
  assert.equal(b.sideW(), '');
  assert.equal(b.api.width(), 224);
  const c = setup({ seed: { [SIDE_W_KEY]: '9999' } });
  assert.equal(c.sideW(), '400px', 'clamped');
});

test('a drag is live: each move sets the width, nothing is stored until the release', () => {
  const s = setup();
  const e = s.down(224);
  assert.equal(e.defaultPrevented, true, 'no text selection or focus change');
  assert.ok(s.aside.classList.contains('is-resizing'));
  assert.ok(s.doc.body.classList.contains('side-resizing'));
  s.move(260);
  assert.equal(s.sideW(), '260px');
  s.move(300);
  assert.equal(s.sideW(), '300px');
  assert.equal(s.handle.getAttribute('aria-valuenow'), '300');
  assert.deepEqual(s.storage.writes, [], 'nothing stored mid-drag');
  s.up();
  assert.deepEqual(s.storage.writes, [['set', SIDE_W_KEY, '300']], 'stored on release');
  assert.equal(s.aside.classList.contains('is-resizing'), false);
  assert.equal(s.doc.body.classList.contains('side-resizing'), false);
  assert.deepEqual(s.state.setRail, [], 'no rail change');
  s.move(350);
  assert.equal(s.sideW(), '300px', 'the drag is over');
  s.noInline();
});

test('the grab offset: the first move does not jump', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '300' } });
  s.down(297);                               // 3px inside the right edge
  s.move(297);
  assert.equal(s.sideW(), '300px');
  s.move(317);
  assert.equal(s.sideW(), '320px');
  s.up();
});


test('clamped: the full menu stays inside 180-400 while the pointer is past 140', () => {
  const s = setup();
  s.down(224);
  s.move(900);
  assert.equal(s.sideW(), '400px');
  s.move(160);
  assert.equal(s.sideW(), '180px', 'between 140 and 180: the full menu at 180, not the rail');
  assert.deepEqual(s.state.setRail, []);
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '180');
});

test('the snap: under 140 calls setRail(true) once per crossing; back out in the same drag expands again', () => {
  const s = setup();
  s.down(224);
  s.move(130);
  s.move(100);
  s.move(20);
  assert.deepEqual(s.state.setRail, [true], 'several moves under 140: one call');
  assert.equal(s.handle.getAttribute('aria-valuenow'), '60');
  assert.equal(s.handle.getAttribute('aria-valuetext'), 'Icons only');
  s.move(220);
  assert.deepEqual(s.state.setRail, [true, false], 'one call back out');
  assert.equal(s.sideW(), '220px');
  assert.equal(s.handle.getAttribute('aria-valuetext'), '220 pixels');
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '220', 'ended on the full menu: stored');
});

test('a drag that ends on the rail stores no width and gives back the width it started with', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '300' } });
  s.down(300);
  s.move(350);
  assert.equal(s.sideW(), '350px');
  s.move(100);
  assert.deepEqual(s.state.setRail, [true]);
  s.up();
  assert.deepEqual(s.storage.writes, [], 'nothing written');
  assert.equal(s.api.width(), 300, 'the width chosen before the drag');
  assert.equal(s.sideW(), '300px');
  assert.equal(s.state.rail, true, 'and the menu stays on the rail');
});

test('from the rail: past 140 expands at 180, then follows the pointer; the release stores it', () => {
  const s = setup({ rail: true });
  assert.equal(s.handle.getAttribute('aria-valuenow'), '60');
  s.down(60);
  s.move(120);
  assert.deepEqual(s.state.setRail, [], 'still under 140: no call');
  s.move(150);
  assert.deepEqual(s.state.setRail, [false]);
  assert.equal(s.sideW(), '180px');
  s.move(260);
  assert.equal(s.sideW(), '260px');
  assert.deepEqual(s.state.setRail, [false], 'one call per crossing');
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '260');
});

test('a release on the rail from the rail: no setRail, no write', () => {
  const s = setup({ rail: true });
  s.down(60);
  s.move(100);
  s.up();
  assert.deepEqual(s.state.setRail, []);
  assert.deepEqual(s.storage.writes, []);
});

test('the drag ends on a move with no button held, on pointercancel and on a window blur; only the primary button drags', () => {
  for (const ending of ['nobuttons', 'cancel', 'blur']) {
    const s = setup();
    const captured = [];
    s.handle.setPointerCapture = (id) => captured.push(id);
    s.down(224);
    assert.deepEqual(captured, [1], 'the pointer is captured');
    s.move(260);
    if (ending === 'nobuttons') s.move(300, { buttons: 0 });
    else if (ending === 'cancel') s.doc.dispatchEvent(pointer(s.win, 'pointercancel', {}));
    else s.win.dispatchEvent(new s.win.Event('blur'));
    assert.equal(s.aside.classList.contains('is-resizing'), false, `${ending}: over`);
    assert.equal(s.doc.body.classList.contains('side-resizing'), false);
    assert.equal(s.sideW(), '260px', `${ending}: the menu keeps the width it had`);
    assert.equal(s.storage.m.get(SIDE_W_KEY), '260', `${ending}: and stores it`);
    s.move(320);
    assert.equal(s.sideW(), '260px', `${ending}: and no longer follows`);
  }
  for (const button of [1, 2]) {
    const s = setup();
    const e = s.down(224, { button });
    assert.equal(e.defaultPrevented, false, `button ${button}: not ours`);
    assert.equal(s.aside.classList.contains('is-resizing'), false);
    s.move(300);
    assert.equal(s.sideW(), '');
  }
});

test('a setPointerCapture that throws (a synthetic pointer) still drags', () => {
  const s = setup();
  s.handle.setPointerCapture = () => { throw new Error('NotFoundError'); };
  s.down(224);
  s.move(280);
  assert.equal(s.sideW(), '280px');
  s.up();
});

test('a finished, cancelled or destroyed drag leaves no document or window listener and no class', () => {
  for (const ending of ['up', 'cancel', 'blur', 'destroy']) {
    const s = setup({ trackListeners: true });
    s.down(224);
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) assert.equal(s.live.doc.get(t)?.size, 1, `${t} while dragging`);
    assert.equal(s.live.win.get('blur')?.size, 1, 'blur while dragging');
    if (ending === 'up') s.up();
    else if (ending === 'cancel') s.doc.dispatchEvent(pointer(s.win, 'pointercancel', {}));
    else if (ending === 'blur') s.win.dispatchEvent(new s.win.Event('blur'));
    else s.api.destroy();
    for (const t of ['pointermove', 'pointerup', 'pointercancel']) assert.equal(s.live.doc.get(t)?.size, 0, `${ending}: ${t} released`);
    assert.equal(s.live.win.get('blur')?.size, 0, `${ending}: blur released`);
    assert.equal(s.aside.classList.contains('is-resizing'), false);
    assert.equal(s.doc.body.classList.contains('side-resizing'), false);
  }
});

test('keys: ←/→ step 16px and store; ← at 180 snaps to the rail; → on the rail expands; Home and a double-click reset', () => {
  const s = setup();
  let e = s.key('ArrowRight');
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.sideW(), '240px');
  assert.equal(s.storage.m.get(SIDE_W_KEY), '240');
  e = s.key('ArrowLeft');
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.sideW(), '', '224: the default rendered');
  assert.equal(s.storage.m.get(SIDE_W_KEY), '224', 'a chosen 224 is stored');
  for (let i = 0; i < 30; i++) s.key('ArrowRight');
  assert.equal(s.sideW(), '400px');
  for (let i = 0; i < 20; i++) if (!s.state.rail) s.key('ArrowLeft');
  assert.deepEqual(s.state.setRail, [true], 'ArrowLeft at 180 folds to the rail');
  assert.equal(s.storage.m.get(SIDE_W_KEY), '180', 'and the width stays the last full one');
  const writes = s.storage.writes.length;
  e = s.key('ArrowLeft');
  assert.deepEqual(s.state.setRail, [true], 'ArrowLeft on the rail: nothing');
  assert.equal(s.storage.writes.length, writes);
  s.key('ArrowRight');
  assert.deepEqual(s.state.setRail, [true, false], 'ArrowRight on the rail expands, as the button does');
  assert.equal(s.api.width(), 180, 'to the width it had');
  assert.equal(s.storage.writes.length, writes, 'and writes no width');
  s.key('ArrowRight');
  e = s.key('Home');
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.sideW(), '');
  assert.equal(s.storage.m.has(SIDE_W_KEY), false, 'Home drops the key');
  s.key('ArrowRight');
  assert.equal(s.storage.m.get(SIDE_W_KEY), '240');
  s.handle.dispatchEvent(new s.win.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(s.sideW(), '');
  assert.equal(s.storage.m.has(SIDE_W_KEY), false, 'a double-click resets too');
  assert.equal(s.state.rail, false, 'a reset leaves the rail state alone');
  s.noInline();
});

test('keys: chords and other keys are not the handle\'s', () => {
  const s = setup();
  for (const [k, mod] of [['ArrowLeft', { altKey: true }], ['ArrowRight', { ctrlKey: true }], ['ArrowRight', { metaKey: true }], ['Tab', {}], ['Enter', {}]]) {
    const e = s.key(k, mod);
    assert.equal(e.defaultPrevented, false, `${k} ${JSON.stringify(mod)}: not prevented`);
  }
  assert.equal(s.sideW(), '');
  assert.deepEqual(s.storage.writes, []);
});

test('locked: the handle is hidden and refuses drags, keys and a double-click; a lock mid-drag ends the drag', () => {
  const s = setup({ isLocked: true, seed: { [SIDE_W_KEY]: '300' } });
  assert.equal(s.handle.hidden, true);
  const d = s.down(300);
  assert.equal(d.defaultPrevented, false);
  assert.equal(s.aside.classList.contains('is-resizing'), false);
  s.move(100);
  for (const k of ['ArrowLeft', 'ArrowRight', 'Home']) {
    const e = s.key(k);
    assert.equal(e.defaultPrevented, false, `${k}: refused`);
  }
  s.handle.dispatchEvent(new s.win.MouseEvent('dblclick', { bubbles: true }));
  assert.deepEqual(s.state.setRail, []);
  assert.deepEqual(s.storage.writes, []);
  assert.equal(s.sideW(), '300px');
  s.state.locked = false;
  s.api.paint();
  assert.equal(s.handle.hidden, false, 'unlocked: shown again');
  s.down(300);
  s.move(320);
  assert.equal(s.sideW(), '320px');
  s.state.locked = true;
  s.move(360);
  assert.equal(s.aside.classList.contains('is-resizing'), false, 'a lock that appears mid-drag ends it');
  assert.equal(s.sideW(), '320px');
});

test('the room cap: the menu renders at most the room, never under 180, and the stored width is kept', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '400' }, roomW: 320 });
  assert.equal(s.api.width(), 400);
  assert.equal(s.api.shown(), 320);
  assert.equal(s.sideW(), '320px');
  assert.equal(s.handle.getAttribute('aria-valuenow'), '320');
  s.state.room = Infinity;
  s.api.paint();
  assert.equal(s.sideW(), '400px', 'the room back: the chosen width back');
  assert.equal(s.storage.m.get(SIDE_W_KEY), '400');
  s.state.room = 100;
  s.api.paint();
  assert.equal(s.api.shown(), 180);
  assert.equal(s.sideW(), '180px');
  s.state.room = 300;
  s.api.paint();
  s.down(300);
  s.move(380);
  assert.equal(s.sideW(), '300px', 'a drag never renders past the room');
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '400', 'a drag that ends past the room keeps the wider choice');
  s.down(300);
  s.move(301);
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '400', 'a jiggle at the cap keeps the wider choice');
  s.down(300);
  s.move(260);
  assert.equal(s.sideW(), '260px');
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '260', 'a drag inside the room chooses that width');
  s.state.room = Infinity;
  s.api.paint();
  assert.equal(s.sideW(), '260px');
});

test('the room cap and the keys: → at the cap writes nothing, the wider choice comes back with the room', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '400' }, roomW: 320 });
  const e = s.key('ArrowRight');
  assert.equal(e.defaultPrevented, true);
  assert.equal(s.sideW(), '320px');
  assert.deepEqual(s.storage.writes, [], 'nothing stored');
  s.state.room = Infinity;
  s.api.paint();
  assert.equal(s.sideW(), '400px', 'the room back: the chosen 400 back');
  const t = setup({ roomW: 320 });
  t.key('ArrowRight');
  assert.equal(t.sideW(), '240px', 'under the cap → still steps');
  assert.equal(t.storage.m.get(SIDE_W_KEY), '240');
  const d = setup({ roomW: 200 });
  d.down(200);
  d.move(201);
  d.up();
  assert.deepEqual(d.storage.writes, [], 'the default capped: a jiggle stores nothing');
});

test('the room cap and a narrower choice: a drag past the room follows the pointer to the cap and stores it', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '260' }, roomW: 320 });
  assert.equal(s.sideW(), '260px');
  s.down(260);
  s.move(380);
  assert.equal(s.sideW(), '320px', 'the menu sits at the cap, not back at 260');
  s.up();
  assert.equal(s.storage.m.get(SIDE_W_KEY), '320', 'the release stores the capped width the person dragged to');
  const t = setup({ roomW: 320 });
  assert.equal(t.api.shown(), 224);
  t.down(224);
  t.move(400);
  assert.equal(t.sideW(), '320px', 'nothing stored: the default 224 follows the pointer to the cap');
  t.up();
  assert.equal(t.storage.m.get(SIDE_W_KEY), '320');
});

test('ARIA: the rail reads "Icons only" at 60; a focus repaints', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '260' } });
  assert.equal(s.handle.getAttribute('aria-valuetext'), '260 pixels');
  s.state.rail = true;
  s.handle.dispatchEvent(new s.win.FocusEvent('focus'));
  assert.equal(s.handle.getAttribute('aria-valuenow'), '60');
  assert.equal(s.handle.getAttribute('aria-valuetext'), 'Icons only');
  s.state.rail = false;
  s.handle.dispatchEvent(new s.win.FocusEvent('focus'));
  assert.equal(s.handle.getAttribute('aria-valuenow'), '260');
});

test('a storage that throws (private mode): boots at 224, drags and keys still work in memory', () => {
  const s = setup({ storage: throwing() });
  assert.equal(s.api.width(), 224);
  s.down(224);
  s.move(300);
  s.up();
  assert.equal(s.sideW(), '300px');
  s.key('ArrowRight');
  assert.equal(s.sideW(), '316px');
  s.key('Home');
  assert.equal(s.sideW(), '');
});

test('destroy: the handle and the property go, a drag in flight ends', () => {
  const s = setup({ seed: { [SIDE_W_KEY]: '300' } });
  s.down(300);
  s.api.destroy();
  assert.equal(s.aside.querySelector('.side-resize'), null);
  assert.equal(s.sideW(), '');
  assert.equal(s.aside.classList.contains('is-resizing'), false);
  s.move(350);
  assert.equal(s.sideW(), '');
});
