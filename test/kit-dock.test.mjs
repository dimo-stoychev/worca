// test/kit-dock.test.mjs — the jig's token dock (tools/kit/dock.mjs) in jsdom: sliders write --r-* / --h-* to the root's
// inline style, Reset removes exactly what the dock set, Copy puts :root{…} with the changed tokens only, and the dock's
// events are hidden from a document-capture listener (without preventDefault) while its buttons still work. Plan Step 5c.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createDock, TOKENS, HIDDEN, COLLAPSED_KEY } from '../tools/kit/dock.mjs';

const tick = () => new Promise((r) => setImmediate(r));

function page({ clipboard, url, stored } = {}) {
  const dom = new JSDOM('<body><button id="app">app</button></body>', { pretendToBeVisual: true, ...(url ? { url } : {}) });
  if (stored) dom.window.localStorage.setItem(COLLAPSED_KEY, stored);
  const win = dom.window;
  win.document.documentElement.style.setProperty('--h-md', '33px'); // an inline value the dock did not set
  const copied = [];
  const clip = clipboard ?? { writeText: async (t) => { copied.push(t); } };
  const dock = createDock({ win, clipboard: clip });
  const root = win.document.documentElement;
  const shadow = dock.host.shadowRoot;
  const slider = (name) => shadow.querySelector(`input[type=range][data-token="${name}"]`);
  const move = (name, value) => {
    const s = slider(name);
    s.value = String(value);
    s.dispatchEvent(new win.Event('input', { bubbles: true, composed: true }));
  };
  const press = (action) => {
    const b = shadow.querySelector(`button[data-action="${action}"]`);
    const e = new win.MouseEvent('click', { bubbles: true, cancelable: true, composed: true });
    b.dispatchEvent(e);
    return e;
  };
  return { win, dock, root, shadow, slider, move, press, copied };
}

test('one slider per token, starting at the current value, the host on top of everything', () => {
  const { slider, dock, win } = page();
  assert.deepEqual(TOKENS.map((t) => t.name), ['--r-xs', '--r-sm', '--r-md', '--r-lg', '--h-sm', '--h-md', '--h-lg']);
  for (const t of TOKENS) assert.ok(slider(t.name), t.name);
  assert.equal(slider('--h-md').value, '33'); // read from the root, not from a table
  assert.equal(slider('--r-sm').value, '6');  // jsdom has no stylesheet: the documented default
  assert.match(dock.host.shadowRoot.querySelector('style').textContent, /z-index:\s*2147483647/);
  assert.equal(dock.host.parentNode, win.document.documentElement);
});

test('moving a slider writes the token to the root inline style', () => {
  const { move, root, slider } = page();
  move('--r-sm', 10);
  assert.equal(root.style.getPropertyValue('--r-sm'), '10px');
  assert.equal(slider('--r-sm').nextElementSibling?.textContent ?? '', '10px');
});

test('Reset removes exactly the properties the dock set, and the sliders go back', () => {
  const { move, press, root, slider } = page();
  move('--r-sm', 10);
  move('--h-md', 40);
  press('reset');
  assert.equal(root.style.getPropertyValue('--r-sm'), '');
  assert.equal(root.style.getPropertyValue('--h-md'), '');
  assert.equal(root.style.getPropertyValue('--r-lg'), '');
  assert.equal(slider('--r-sm').value, '6');
});

test('Reset leaves an inline property the dock never set alone', () => {
  const { press, root } = page();
  root.style.setProperty('--r-lg', '20px');
  press('reset');
  assert.equal(root.style.getPropertyValue('--r-lg'), '20px');
  assert.equal(root.style.getPropertyValue('--h-md'), '33px');
});

test('Copy puts :root{…} with only the changed tokens on the clipboard', async () => {
  const { move, press, copied } = page();
  move('--r-sm', 10);
  move('--h-lg', 44);
  move('--r-md', 8); // moved back to its start value: not a change
  press('copy');
  await tick();
  assert.deepEqual(copied, [':root{--r-sm:10px;--h-lg:44px}']);
});

test('Copy with nothing changed writes nothing', async () => {
  const { press, copied, shadow } = page();
  press('copy');
  await tick();
  assert.deepEqual(copied, []);
  assert.match(shadow.querySelector('.status').textContent, /nothing/i);
});

test('a failing clipboard is reported, not thrown', async () => {
  const { move, press, shadow } = page({ clipboard: { writeText: async () => { throw new Error('denied'); } } });
  move('--r-sm', 9);
  press('copy');
  await tick();
  assert.match(shadow.querySelector('.status').textContent, /denied|failed/i);
});

test('dock events are hidden from a document-capture listener, and never default-prevented', () => {
  const { win, shadow, slider, press } = page();
  const seen = [];
  // a fixed list, not HIDDEN: dropping a type from HIDDEN must fail this test, not silence its own listener
  const TYPES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'focusin', 'keydown', 'keyup'];
  for (const t of TYPES) win.document.addEventListener(t, (e) => seen.push(e.type), true);
  const fire = (target, type, Ctor = win.MouseEvent) => {
    const e = new Ctor(type, { bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(e);
    return e;
  };
  for (const type of TYPES.slice(0, 8)) {
    const e = fire(slider('--r-sm'), type);
    assert.equal(e.defaultPrevented, false, `${type} is not default-prevented`);
  }
  fire(shadow.querySelector('button'), 'focusin', win.FocusEvent);
  fire(slider('--r-sm'), 'keydown', win.KeyboardEvent);
  fire(slider('--r-sm'), 'keyup', win.KeyboardEvent);
  assert.deepEqual(seen, [], 'the app saw nothing');
  assert.equal(press('reset').defaultPrevented, false);
  assert.deepEqual(seen, []);
  // an event outside the dock still reaches the app
  fire(win.document.getElementById('app'), 'click');
  assert.deepEqual(seen, ['click']);
});

test('destroy removes the host, the listeners and what the dock set on the root', () => {
  const { dock, move, root, win } = page();
  move('--r-sm', 12);
  dock.destroy();
  assert.equal(win.document.querySelector('[data-kit-dock]'), null);
  assert.equal(root.style.getPropertyValue('--r-sm'), '', 'destroy resets what it set');
  const seen = [];
  win.document.addEventListener('click', () => seen.push(1), true);
  win.document.getElementById('app').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  assert.equal(seen.length, 1);
});

test('the header collapses the dock and opens it again, remembers it, and counts changed tokens while collapsed', () => {
  const { dock, shadow, press, move, win } = page({ url: 'http://x/' });
  const panel = shadow.querySelector('.dock');
  const toggle = shadow.querySelector('button[data-action="toggle"]');
  assert.equal(dock.isCollapsed(), false);
  assert.equal(toggle.getAttribute('aria-expanded'), 'true');
  move('--r-md', 14);
  press('toggle');
  assert.equal(dock.isCollapsed(), true);
  assert.ok(panel.classList.contains('collapsed'));
  assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  assert.equal(shadow.querySelector('h2').textContent, 'tokens · 1 changed', 'a collapsed dock still says a change is in force');
  assert.equal(win.localStorage.getItem(COLLAPSED_KEY), '1');
  press('reset');
  assert.equal(shadow.querySelector('h2').textContent, 'tokens');
  press('toggle');
  assert.equal(dock.isCollapsed(), false);
  assert.equal(win.localStorage.getItem(COLLAPSED_KEY), null);
  dock.destroy();
});

test('a dock remembered as collapsed opens collapsed; no storage means open', () => {
  const a = page({ url: 'http://x/', stored: '1' });
  assert.equal(a.dock.isCollapsed(), true);
  a.dock.destroy();
  const b = page();
  assert.equal(b.dock.isCollapsed(), false);
  b.press('toggle');
  assert.equal(b.dock.isCollapsed(), true, 'works without storage');
  b.dock.destroy();
});
