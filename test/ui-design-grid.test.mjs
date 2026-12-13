// test/ui-design-grid.test.mjs — the designs list (designs-grid.mjs): the newest ten as tiles, More designs adding ten
// more in place, a search field the caller places that looks through every design by title and kind (shown only past
// ten designs), the "No designs yet" line, and the C-5 frames moving a tile in place or loading the list again. Plain
// DOM in jsdom, with a fake fetch and a fake clock; nothing here reaches a server.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { fakeClock } from './helpers/design-clock.mjs';
import { cssRules } from './helpers/css-rules.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { PAGE, filterDesigns, shownDesigns, createDesignsGrid } from '../ui/public/design/designs-grid.mjs';
import { KIND_ICONS } from '../ui/public/design/library.mjs';

const trackDom = useDomRelease(afterEach);
const made = [];
afterEach(() => { while (made.length) made.pop().destroy(); });

const flush = () => new Promise((resolve) => setImmediate(resolve));

function reply(status, body) {
  const text = JSON.stringify(body);
  return { ok: status >= 200 && status < 300, status, json: async () => JSON.parse(text), text: async () => text };
}

const NOW = new Date(2026, 10, 5, 14, 0).getTime();   // Thursday
const at = (...a) => new Date(2026, ...a).toISOString();
const ROWS = [{ id: 'd_000000000001', title: 'Apsida landing page', kind: 'web', status: 'done', updatedAt: at(10, 5, 12, 0), costUsd: 4.2, costKnown: true, thumb: '/api/design/d_000000000001/thumb?v=1' },
  { id: 'd_000000000002', title: 'Seed deck', kind: 'pitch', status: 'building', updatedAt: at(10, 5, 13, 0), costUsd: 0, costKnown: true, thumb: null }];

// rig({rows}) -> {grid, host, win, doc, clock, tick, gets, navs, scrolls, setRows, hold, find, tiles, more, foot, none, type}
// jsdom body: <div id="h"></div>. win.setTimeout / clearTimeout are fakeClock's set / clear.
// win.Element.prototype.scrollIntoView counts its calls: scrolls().
// fetch: GET /api/design answers `rows` (null: a 500) and counts in gets(); setRows(next) swaps the answer.
// hold() keeps the next GET until the returned release runs; that GET answers what was set when it was asked.
// grid = createDesignsGrid({doc, win, fetch, navigate: (h) => navs.push(h), now: () => NOW});
// host.append(grid.find, grid.el) (the caller places the field: the Escape row needs it in the document); made.push(grid).
// find = () => host.querySelector('input.dz-find'); tiles = () => [...host.querySelectorAll('a.dz-tile')];
// more = () => host.querySelector('[data-dz-more-designs]'); foot = () => host.querySelector('.dz-lib-foot');
// none = () => host.querySelector('.dz-find-none');
// type = (text) => { find().value = text; find().dispatchEvent(new win.Event('input', { bubbles: true })); };
// tick = async () => { clock.tick(250); await flush(); };
function rig({ rows = [] } = {}) {
  const clock = fakeClock();
  const dom = trackDom(new JSDOM('<!doctype html><html><body><div id="h"></div></body></html>', { url: 'http://localhost/' }));
  const win = dom.window;
  const doc = win.document;
  Object.assign(win, { setTimeout: clock.set, clearTimeout: clock.clear });
  let scrolled = 0;
  win.Element.prototype.scrollIntoView = function () { scrolled += 1; };
  const host = doc.getElementById('h');
  let answer = rows;
  let listed = 0;
  let holding = null;   // the promise the next GET waits for
  const navs = [];
  async function fetch(url, init = {}) {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (method === 'GET' && url === '/api/design') {
      listed += 1;
      const res = answer === null ? reply(500, { error: 'boom' }) : reply(200, answer);
      const held = holding;
      holding = null;
      if (held) await held;
      return res;
    }
    return reply(404, { error: 'not found' });
  }
  const hold = () => {
    let release;
    holding = new Promise((resolve) => { release = resolve; });
    return () => release();
  };
  const grid = createDesignsGrid({ doc, win, fetch, navigate: (h) => navs.push(h), now: () => NOW });
  host.append(grid.find, grid.el);
  made.push(grid);
  const find = () => host.querySelector('input.dz-find');
  const tiles = () => [...host.querySelectorAll('a.dz-tile')];
  const more = () => host.querySelector('[data-dz-more-designs]');
  const foot = () => host.querySelector('.dz-lib-foot');
  const none = () => host.querySelector('.dz-find-none');
  const type = (text) => { find().value = text; find().dispatchEvent(new win.Event('input', { bubbles: true })); };
  const tick = async () => { clock.tick(250); await flush(); };
  return { grid, host, win, doc, clock, tick, gets: () => listed, navs, scrolls: () => scrolled,
    setRows: (next) => { answer = next; }, hold, find, tiles, more, foot, none, type };
}
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `d_${String(i + 1).padStart(12, '0')}`, title: `Design ${i + 1}`,
  kind: i % 2 ? 'pitch' : 'web', status: 'done', updatedAt: at(10, 5, 12, 0), costUsd: 0, costKnown: true, thumb: null }));
const titles = (list) => list.map((t) => t.querySelector('.dz-tile-t').textContent);

test('filterDesigns: every word, in the title or the kind, any case; a blank query keeps all', () => {
  const rows = [{ id: 'a', title: 'Apsida landing page', kind: 'web' }, { id: 'b', title: 'Seed deck', kind: 'pitch' }, { id: 'c', title: '', kind: 'nope' }];
  const ids = (q) => filterDesigns(rows, q).map((r) => r.id);
  assert.deepEqual(ids(''), ['a', 'b', 'c']);
  assert.deepEqual(ids('   '), ['a', 'b', 'c']);
  assert.deepEqual(ids('APSIDA'), ['a']);
  assert.deepEqual(ids('pitch'), ['b'], 'the kind as people read it: Pitch deck');
  assert.deepEqual(ids('web page landing'), ['a'], 'every word must be there');
  assert.deepEqual(ids('seed  deck '), ['b']);
  assert.deepEqual(ids('untitled'), ['c'], 'a design with no title is Untitled design');
  assert.deepEqual(ids('.*'), [], 'plain text, never a pattern');
  assert.deepEqual(ids('('), [], 'and never a throw');
});
test('shownDesigns: the first `count` (ten by default), more when there are more; every match while searching', () => {
  const rows = many(12);
  const of = (r, o) => { const s = shownDesigns(r, o); return [s.list.length, s.more]; };
  assert.equal(PAGE, 10);
  assert.deepEqual(of(rows, {}), [10, true]);
  assert.deepEqual(of(rows), [10, true]);
  assert.deepEqual(of(rows, { count: 20 }), [12, false]);
  assert.deepEqual(of(many(10), {}), [10, false]);
  assert.deepEqual(of(many(11), {}), [10, true]);
  assert.deepEqual(of(many(0), {}), [0, false]);
  assert.deepEqual(of(rows, { query: '   ' }), [10, true], 'a blank query is no query');
  assert.deepEqual(of(rows, { query: 'design 1' }), [4, false], 'Design 1, 10, 11 and 12: past the ten too');
  assert.deepEqual(of(many(25), { query: 'design 1', count: 10 }), [12, false], 'every match, past the count (1, 10 to 19, 21)');
  assert.deepEqual(shownDesigns(rows).list.map((r) => r.id), rows.slice(0, 10).map((r) => r.id), 'the newest first, as sent');
});
test('ten tiles, then More designs; a click adds ten more; the click that shows the last ones takes the button away and the focus goes to the first tile it added', async () => {
  const { grid, host, doc, tiles, more, foot, scrolls, gets, tick } = rig({ rows: many(25) }); await grid.open(); await tick();
  assert.deepEqual(titles(tiles()).slice(0, 2), ['Design 1', 'Design 2'], 'the order the server sends: newest first');
  assert.equal(tiles().length, 10);
  assert.deepEqual([more().textContent, more().className, more().type, more().hasAttribute('aria-expanded'), foot().hidden],
    ['More designs', 'btn btn-sm', 'button', false, false]);
  assert.equal(more().getAttribute('aria-controls'), host.querySelector('.dz-grid').id);
  assert.equal(foot().previousElementSibling.className, 'dz-grid', 'the button sits under the tiles');
  assert.equal(host.querySelector('[data-dz-show-all]'), null, 'no show-all link');
  const n = gets();
  more().focus();
  more().click();
  assert.deepEqual([tiles().length, foot().hidden, doc.activeElement === more()], [20, false, true], 'ten more; the button stays and keeps the focus');
  assert.deepEqual(titles(tiles()).slice(10, 12), ['Design 11', 'Design 12']);
  more().click();
  assert.deepEqual([tiles().length, foot().hidden], [25, true], 'every design: the button goes');
  assert.equal(doc.activeElement, tiles()[20], 'the focus is on the first tile the click added, never on <body>');
  assert.deepEqual([gets(), scrolls()], [n, 0], 'no load, no scroll');
  // A click that moves no focus (Safari's mouse click; jsdom's click()): the first tile it added still takes it.
  const r = rig({ rows: many(15) }); await r.grid.open(); await r.tick();
  assert.equal(r.doc.activeElement, r.doc.body, 'precondition: the button does not hold the focus');
  r.more().click();
  assert.deepEqual([r.tiles().length, r.foot().hidden, r.doc.activeElement === r.tiles()[10]], [15, true, true]);
});
test('ten designs or fewer: no button and no search; eleven: both; the body shows once answered', async () => {
  for (const [n, few] of [[0, true], [1, true], [10, true], [11, false]]) {
    const r = rig({ rows: many(n) });
    assert.deepEqual([r.host.querySelector('.dz-lib-body').hidden, r.find().hidden], [true, true], `${n}: nothing before the answer`);
    await r.grid.open(); await r.tick();
    assert.equal(r.foot().hidden, few, String(n));
    assert.equal(r.find().hidden, few, String(n));
    assert.equal(r.host.querySelector('.dz-lib-body').hidden, false, String(n));
  }
});
test('a query shows every match and no More designs; clearing it gives the ten and the button back', async () => {
  const r = rig({ rows: many(25) }); await r.grid.open(); await r.tick();
  r.type('design 1');
  assert.deepEqual(titles(r.tiles()), ['Design 1', ...Array.from({ length: 10 }, (_, i) => `Design ${10 + i}`), 'Design 21'], 'twelve matches, past the ten');
  assert.equal(r.foot().hidden, true);
  r.type('');
  assert.deepEqual([r.tiles().length, r.foot().hidden], [10, false]);
});
test('the list falls to ten while a query is typed: the field hides, its query goes, and every tile shows', async () => {
  const r = rig({ rows: many(12) }); await r.grid.open(); await r.tick();
  r.type('design 1');
  assert.equal(r.tiles().length, 4);
  r.setRows(many(10)); await r.grid.open(); await r.tick();
  assert.deepEqual([r.find().hidden, r.find().value, r.tiles().length, r.foot().hidden, r.none()], [true, '', 10, true, null]);
  r.type('zzz');
  r.setRows(many(9)); await r.grid.open(); await r.tick();
  assert.deepEqual([r.find().value, r.tiles().length, r.none()], ['', 9, null], 'a hidden field never filters');
});
test('reset(): back to ten and no query at once, with no load; the same list answered again still shows ten', async () => {
  const r = rig({ rows: many(25) }); await r.grid.open(); await r.tick();
  r.more().click();
  r.type('design 2');
  assert.equal(r.tiles().length, 8, 'Design 2, 12 and 20 to 25');
  const n = r.gets();
  r.grid.reset();
  assert.deepEqual([r.tiles().length, r.find().value, r.foot().hidden, r.gets()], [10, '', false, n], 'painted at once');
  await r.grid.open(); await r.tick();
  assert.deepEqual([r.tiles().length, r.foot().hidden], [10, false], 'an equal answer keeps the reset count');
  r.more().click();
  assert.equal(r.tiles().length, 20, 'More designs counts from ten again');
});
test('the list comes again while searching: what is shown, the query and the focus stay; a reload keeps the count; an equal list repaints nothing', async () => {
  const r = rig({ rows: many(25) }); await r.grid.open(); await r.tick();
  r.more().click(); r.find().focus(); r.type('design 2');
  const before = r.tiles();
  r.grid.pushFrame({ type: 'design-build', designId: many(25)[0].id, status: 'done', stats: {} }); await r.tick();
  assert.ok(r.tiles().every((t, i) => t === before[i]), 'the same rows again: the same tiles');
  r.setRows(many(26));
  r.grid.pushFrame({ type: 'design-restored', designId: many(25)[0].id }); await r.tick();
  assert.deepEqual(titles(r.tiles()), ['Design 2', 'Design 12', 'Design 20', 'Design 21', 'Design 22', 'Design 23', 'Design 24', 'Design 25', 'Design 26']);
  assert.deepEqual([r.find().value, r.doc.activeElement === r.find()], ['design 2', true]);
  r.type('');
  assert.deepEqual([r.tiles().length, r.foot().hidden], [20, false], 'still twenty: the reload kept the count');
});
test('twenty shown, then the list shrinks to fifteen: every design and no button; twenty-five again is twenty and the button', async () => {
  const r = rig({ rows: many(25) }); await r.grid.open(); await r.tick();
  r.more().click();
  r.more().focus();
  r.setRows(many(15)); await r.grid.open(); await r.tick();
  assert.deepEqual([r.tiles().length, r.foot().hidden], [15, true]);
  assert.equal(r.doc.activeElement, r.tiles()[14], 'the button went under the focus: the last tile takes it, never <body>');
  r.setRows(many(25)); await r.grid.open(); await r.tick();
  assert.deepEqual([r.tiles().length, r.more().textContent, r.foot().hidden], [20, 'More designs', false]);
});
test('search looks through every design, not the ten; the button hides; no match says so in plain text; Escape clears', async () => {
  const { grid, host, doc, tiles, foot, type, find, win, tick } = rig({ rows: many(12) }); await grid.open(); await tick();
  assert.deepEqual([find().type, find().placeholder, find().getAttribute('aria-label'), find().className], ['search', 'Search designs', 'Search designs', 'input dz-find']);
  assert.equal(grid.el.contains(grid.find), false, 'the caller places the field');
  type('DESIGN 12');
  assert.deepEqual([titles(tiles()), foot().hidden], [['Design 12'], true]);
  type('  zzz  ');
  assert.equal(host.querySelector('.dz-find-none').textContent, 'No designs match “zzz”.', 'the query as trimmed');
  type('<img src=x onerror=alert(1)>');
  const none = host.querySelector('.dz-find-none');
  assert.deepEqual([tiles().length, none.tagName, none.textContent, none.querySelector('img')], [0, 'P', 'No designs match “<img src=x onerror=alert(1)>”.', null]);
  assert.equal(none.previousElementSibling.className, 'dz-grid');
  assert.equal(host.querySelector('.dz-lib-body').hidden, false, 'the search stays, to be changed');
  // Something before the search took the Escape (ask-panel's composer popover, an open flyout): one Escape closes one thing.
  const taken = (e) => { if (e.key === 'Escape') e.preventDefault(); };
  doc.addEventListener('keydown', taken, true);
  find().dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.deepEqual([find().value, tiles().length], ['<img src=x onerror=alert(1)>', 0], 'an Escape already taken leaves the search');
  doc.removeEventListener('keydown', taken, true);
  // The IME owns an Escape while it composes, and WebKit's committing keydown (keyCode 229): the search stays.
  for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
    const ime = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
    find().dispatchEvent(ime);
    assert.deepEqual([ime.defaultPrevented, find().value], [false, '<img src=x onerror=alert(1)>'], JSON.stringify(init));
  }
  const esc = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  find().dispatchEvent(esc);
  assert.deepEqual([esc.defaultPrevented, find().value, tiles().length, host.querySelector('.dz-find-none'), foot().hidden], [true, '', 10, null, false]);
  const idle = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  find().dispatchEvent(idle);
  assert.equal(idle.defaultPrevented, false, 'an empty search leaves Escape to the page');
});
test('a frame for a design that is not on screen is kept: it shows once the design does', async () => {
  const { grid, tiles, more, type, tick } = rig({ rows: many(12) }); await grid.open(); await tick();
  const last = many(12)[11].id;
  assert.equal(tiles().length, 10, 'precondition: Design 12 is past the first ten');
  grid.pushFrame({ type: 'design-build', designId: last, status: 'paused', stats: {} });
  grid.pushFrame({ type: 'design-thumb', designId: last, thumb: '/t?v=4' });
  more().click();
  assert.equal(tiles()[11].querySelector('.dz-tile-m').textContent, 'Pitch deck · Paused');
  assert.equal(tiles()[11].querySelector('.dz-thumb img').getAttribute('src'), '/t?v=4');
  type('design 12');
  assert.equal(tiles()[0].querySelector('.dz-tile-m').textContent, 'Pitch deck · Paused');
});
test('the designs block: five columns on the Chat home, two in its narrow step; the button centred under the tiles', () => {
  const all = cssRules(readStyleCss());
  const rules = all.filter((r) => !r.media);
  const body = (sel) => rules.filter((r) => r.sel === sel).map((r) => r.body).join(';');
  assert.match(body('.chat-feat-designs .dz-designs .dz-grid'), /grid-template-columns:repeat\(5,minmax\(0,1fr\)\);gap:16px 12px;/);
  const narrow = all.filter((r) => /@container chat-feat \(max-width:600px\)/.test(r.media) && r.sel === '.chat-feat-designs .dz-designs .dz-grid');
  assert.equal(narrow.length, 1, 'the narrow step');
  assert.match(narrow[0].body, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(body('.dz-lib-foot'), /justify-content:center/);
  assert.match(body('.dz-lib-foot[hidden]'), /display:none/);
});

// Ported from test/ui-design-library.test.mjs (the Library's grid): the same tiles, list, loading, failure and frames.
test('the grid is just the items', async () => {
  const { grid, host, tick } = rig({ rows: ROWS }); await grid.open(); await tick();
  assert.equal(host.querySelector('h2, .dz-lib-h, .dz-lib-head'), null, 'no heading, no head row');
  const tiles = [...host.querySelectorAll('a.dz-tile')];
  assert.deepEqual(tiles.map((t) => t.getAttribute('href')), ['#design/d_000000000001', '#design/d_000000000002']);
  assert.equal(tiles[0].querySelector('.dz-tile-t').textContent, 'Apsida landing page');
  assert.equal(tiles[0].querySelector('.dz-thumb img').getAttribute('src'), ROWS[0].thumb);
  assert.equal(tiles[0].querySelector('.dz-thumb img').getAttribute('alt'), '');
  assert.ok(tiles[1].querySelector('.dz-thumb .dz-thumb-none svg'), 'no picture: the kind icon');
  assert.equal(host.querySelectorAll('.dz-grid > *').length, 2, 'no stacked result cards');
});
test('the markup is the mockup\'s: the body; tile parts in order; meta from tileMeta', async () => {
  const { grid, host, tick } = rig({ rows: ROWS }); await grid.open(); await tick();
  assert.deepEqual([...grid.el.children].map((c) => c.className), ['dz-lib-body']);
  assert.deepEqual([...grid.el.querySelector('.dz-lib-body').children].map((c) => c.className), ['dz-grid', 'dz-lib-foot']);
  assert.ok(host.querySelector('div.dz-designs > .dz-lib-body > .dz-grid:first-child > a.dz-tile'));
  assert.match(host.querySelector('.dz-grid').id, /^dz-grid-\d+$/);
  const t = host.querySelector('a.dz-tile');
  assert.deepEqual([...t.children].map((c) => `${c.tagName} ${c.className}`), ['SPAN dz-thumb', 'SPAN dz-tile-t', 'SPAN dz-tile-m']);
  assert.equal(t.querySelector('.dz-tile-m').textContent, 'Web page · 2h ago · $4.20');
  assert.equal(t.querySelector('.dz-thumb img').getAttribute('loading'), 'lazy');
  assert.equal(host.querySelector('.dz-lib-body').hidden, false);
  assert.equal(host.querySelector('.dz-lib-load'), null);
  assert.equal(host.querySelector('.dz-lib-err'), null);
});
test('no designs: one line in place of tiles, no button, no search; before the first answer nothing at all', async () => {
  const r = rig({ rows: [] });
  const late = r.hold();
  const shown = r.grid.open();
  r.clock.tick(299);
  assert.deepEqual([r.host.querySelector('.dz-lib-body').hidden, r.none(), r.find().hidden], [true, null, true], 'nothing before the answer');
  late(); await shown; await r.tick();
  const body = r.host.querySelector('.dz-lib-body');
  assert.equal(body.hidden, false, 'never an empty region');
  assert.deepEqual([r.none().tagName, r.none().className, r.none().textContent], ['P', 'empty-line dz-find-none', 'No designs yet. Pick a format above to start one.']);
  assert.equal(r.none().previousElementSibling.className, 'dz-grid');
  assert.deepEqual([r.tiles().length, r.foot().hidden, r.find().hidden], [0, true, true]);
  r.setRows(ROWS); await r.grid.open(); await r.tick();
  assert.deepEqual([r.none(), r.tiles().length], [null, 2], 'the first design takes the line away');
});
test('a tile click navigates; a failed load says so and Try again refetches', async () => {
  const { grid, host, tick, navs, win } = rig({ rows: ROWS }); await grid.open(); await tick();
  host.querySelector('a.dz-tile').dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(navs, ['#design/d_000000000001']);
  const bad = rig({ rows: null }); await bad.grid.open(); await bad.tick();   // rows:null = GET /api/design answers 500
  assert.equal(bad.host.querySelector('.dz-lib-err').textContent.startsWith('Could not load designs'), true);
  const n = bad.gets(); [...bad.host.querySelectorAll('.dz-lib-err button')].find((b) => b.textContent === 'Try again').click(); await bad.tick();
  assert.equal(bad.gets(), n + 1);
});
test('a tile click: no modifier is the page\'s own route; a modifier or another button keeps the browser\'s', async () => {
  const { grid, host, tick, navs, win } = rig({ rows: ROWS }); await grid.open(); await tick();
  const t = host.querySelector('a.dz-tile');
  for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    const e = new win.MouseEvent('click', { bubbles: true, cancelable: true, ...init });
    t.dispatchEvent(e);
    assert.equal(e.defaultPrevented, false, JSON.stringify(init));
  }
  assert.deepEqual(navs, []);
  const plain = new win.MouseEvent('click', { bubbles: true, cancelable: true });
  t.dispatchEvent(plain);
  assert.equal(plain.defaultPrevented, true);
  assert.deepEqual(navs, ['#design/d_000000000001']);
});
test('a failure: the error sits outside the hidden body; a later answer clears it', async () => {
  const r = rig({ rows: null }); await r.grid.open(); await r.tick();
  const err = r.host.querySelector('.dz-lib-err');
  assert.equal(err.tagName, 'P');
  assert.equal(err.parentElement, r.host.querySelector('.dz-designs'));
  assert.equal(r.host.querySelector('.dz-lib-body').contains(err), false);
  assert.equal(r.host.querySelectorAll('a.dz-tile').length, 0);
  await r.grid.open(); await r.tick();
  assert.equal(r.host.querySelectorAll('.dz-lib-err').length, 1, 'one failure line, not two');
  // A list that comes in time (no loading line first) clears the failure itself.
  r.setRows(ROWS); await r.grid.open();
  assert.equal(r.host.querySelector('.dz-lib-err'), null, 'the answer clears the failure');
  assert.deepEqual(titles(r.tiles()), ['Apsida landing page', 'Seed deck']);
  assert.equal(r.clock.pending(), 0);
});
test('an older answer paints nothing: a failure or a list that lands after a newer list leaves the newer list', async () => {
  const r = rig({ rows: ROWS }); await r.grid.open(); await r.tick();
  // A hello's load fails as the server restarts, and lands after a round end's newer list.
  r.setRows(null);
  const late = r.hold();
  const older = r.grid.open();
  r.setRows([ROWS[0]]);
  await r.grid.open();
  late(); await older; await r.tick();
  assert.deepEqual(titles(r.tiles()), ['Apsida landing page'], 'an older failure does not paint over the newer list');
  assert.equal(r.host.querySelector('.dz-lib-err'), null);
  // An older list lands after a newer one: the newer one stays.
  r.setRows(ROWS);
  const late2 = r.hold();
  const older2 = r.grid.open();
  r.setRows(many(3));
  await r.grid.open();
  late2(); await older2; await r.tick();
  assert.deepEqual(titles(r.tiles()), ['Design 1', 'Design 2', 'Design 3'], 'an older list does not paint over the newer one');
  assert.deepEqual([r.host.querySelector('.dz-lib-load'), r.clock.pending()], [null, 0]);
});
test('loading: nothing for 300 ms, then one busy line after the body; the answer removes it', async () => {
  const { host, win, clock, doc } = rig({ rows: ROWS });
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const grid = createDesignsGrid({
    doc, win, now: () => NOW, navigate() {},
    fetch: async () => { await held; return reply(200, ROWS); },
  });
  doc.body.append(grid.el);
  made.push(grid);
  const shown = grid.open();
  clock.tick(299);
  assert.equal(doc.body.querySelector('.dz-lib-load'), null, 'nothing for 300 ms');
  clock.tick(1);
  const load = doc.body.querySelector('.dz-lib-load');
  assert.deepEqual([load.tagName, load.textContent, load.getAttribute('aria-busy')], ['P', 'Loading designs…', 'true']);
  assert.equal(load.previousElementSibling.className, 'dz-lib-body');
  clock.tick(1000);
  assert.equal(doc.body.querySelectorAll('.dz-lib-load').length, 1, 'one line');
  release(); await shown;
  assert.equal(doc.body.querySelector('.dz-lib-load'), null);
  assert.equal(clock.pending(), 0);
  assert.ok(host);
});
test('hostile title and a broken image', async () => {
  const { grid, host, tick, win } = rig({ rows: [{ ...ROWS[0], title: '<img src=x onerror=alert(1)>' }] }); await grid.open(); await tick();
  const t = host.querySelector('a.dz-tile');
  assert.equal(t.querySelector('.dz-tile-t img'), null);
  assert.equal(t.querySelector('.dz-tile-t').textContent, '<img src=x onerror=alert(1)>');
  t.querySelector('.dz-thumb img').dispatchEvent(new win.Event('error'));
  assert.ok(t.querySelector('.dz-thumb .dz-thumb-none svg'));
  assert.equal(t.querySelector('.dz-thumb img'), null);
});
test('a new picture from a frame: the old one\'s late error leaves it', async () => {
  const { grid, host, tick, win } = rig({ rows: ROWS }); await grid.open(); await tick();
  const t = host.querySelector('a.dz-tile');
  const old = t.querySelector('.dz-thumb img');
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[0].id, thumb: '/t?v=9' });
  old.dispatchEvent(new win.Event('error'));
  assert.equal(t.querySelector('.dz-thumb img').getAttribute('src'), '/t?v=9');
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[0].id, thumb: 7 });
  assert.equal(t.querySelector('.dz-thumb img').getAttribute('src'), '/t?v=9', 'a thumb that is not a string or null changes nothing');
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[0].id, thumb: null });
  assert.ok(t.querySelector('.dz-thumb .dz-thumb-none svg'), 'a frame with no picture shows the icon');
});
test('frames: status and thumb in place; an end or a restore refetches once; deltas do nothing', async () => {
  const { grid, host, tick, gets } = rig({ rows: ROWS }); await grid.open(); await tick();
  const n = gets(); const tile = host.querySelectorAll('a.dz-tile')[1];
  grid.pushFrame({ type: 'design-delta', designId: ROWS[1].id }); assert.equal(gets(), n);
  grid.pushFrame({ type: 'design-build', designId: ROWS[1].id, status: 'paused', stats: {} }); await tick();
  assert.ok(host.querySelectorAll('a.dz-tile')[1].querySelector('.dz-tile-m').textContent.includes('Paused'));
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[1].id, thumb: '/t?v=2' }); await tick();
  assert.equal(host.querySelectorAll('a.dz-tile')[1].querySelector('img').getAttribute('src'), '/t?v=2');
  grid.pushFrame({ type: 'design-build', designId: ROWS[1].id, status: 'done', stats: {} });
  grid.pushFrame({ type: 'design-restored', designId: ROWS[1].id }); await tick();
  assert.equal(gets(), n + 1); assert.ok(tile);
  // A reload queued while the list showed, then the list hid (closed, another tab, another page): it stays home; the
  // next show loads anyway.
  grid.pushFrame({ type: 'design-build', designId: ROWS[1].id, status: 'done', stats: {} });
  host.hidden = true;
  await tick();
  assert.equal(gets(), n + 1, 'hidden by the [hidden] attribute: no reload');
  host.hidden = false;
  host.classList.add('hidden');
  grid.pushFrame({ type: 'design-restored', designId: ROWS[1].id }); await tick();
  assert.equal(gets(), n + 1, 'hidden by the .hidden class (a page off screen): no reload');
});
test('frames: in place means the same tile; a live status refetches nothing; each end kind refetches; an unchanged list keeps its tiles', async () => {
  const { grid, host, tick, gets, clock } = rig({ rows: ROWS }); await grid.open(); await tick();
  const n = gets();
  const tile = host.querySelectorAll('a.dz-tile')[1];
  grid.pushFrame({ type: 'design-build', designId: ROWS[1].id, status: 'integrating', stats: {} });
  assert.equal(clock.pending(), 0, 'a live status schedules nothing');
  assert.equal(host.querySelectorAll('a.dz-tile')[1], tile, 'the same tile, updated in place');
  assert.equal(tile.querySelector('.dz-tile-m').textContent, 'Pitch deck · Building');
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[1].id, thumb: '/t?v=3' });
  assert.equal(host.querySelectorAll('a.dz-tile')[1], tile);
  grid.pushFrame({ type: 'design-thumb', designId: 'd_00000000ffff', thumb: '/x' });
  grid.pushFrame({ type: 'design-section', designId: ROWS[1].id });
  grid.pushFrame(null);
  assert.equal(clock.pending(), 0, 'other frames schedule nothing');
  await tick();
  assert.equal(gets(), n);
  for (const status of ['done', 'stopped', 'error', 'interrupted']) {
    const before = gets();
    grid.pushFrame({ type: 'design-build', designId: ROWS[0].id, status, stats: {} });
    clock.tick(199); await flush();
    assert.equal(gets(), before, `${status}: one 200 ms timer`);
    clock.tick(1); await flush();
    assert.equal(gets(), before + 1, status);
  }
  const second = host.querySelectorAll('a.dz-tile')[1];
  assert.equal(second.querySelector('.dz-tile-m').textContent, 'Pitch deck · Building', 'the answer replaces what the frames changed');
  assert.ok(second.querySelector('.dz-thumb-none svg'));
  const first = host.querySelector('a.dz-tile');
  grid.pushFrame({ type: 'design-restored', designId: ROWS[0].id }); await tick();
  assert.equal(host.querySelector('a.dz-tile'), first, 'the same rows again: no repaint');
});
test('a list holding one id twice: a frame still changes a tile', async () => {
  const { grid, host, tick } = rig({ rows: [ROWS[1], { ...ROWS[1], title: 'Seed deck copy' }] }); await grid.open(); await tick();
  grid.pushFrame({ type: 'design-build', designId: ROWS[1].id, status: 'paused', stats: {} });
  grid.pushFrame({ type: 'design-thumb', designId: ROWS[1].id, thumb: '/t?v=5' });
  const drawn = host.querySelectorAll('a.dz-tile')[1];
  assert.equal(drawn.querySelector('.dz-tile-m').textContent, 'Pitch deck · Paused');
  assert.equal(drawn.querySelector('.dz-thumb img').getAttribute('src'), '/t?v=5');
});
test('destroy: the designs go, their timers with them, and frames after it do nothing', async () => {
  const { grid, host, tick, gets, clock } = rig({ rows: ROWS }); await grid.open(); await tick();
  grid.pushFrame({ type: 'design-restored', designId: ROWS[0].id });
  assert.equal(clock.pending(), 1);
  const n = gets();
  made.splice(made.indexOf(grid), 1);
  grid.destroy();
  assert.equal(clock.pending(), 0);
  assert.equal(host.querySelector('.dz-designs'), null);
  assert.equal(host.querySelector('input.dz-find'), null, 'the search field goes too, wherever the caller put it');
  grid.pushFrame({ type: 'design-restored', designId: ROWS[0].id });
  await grid.open();
  grid.reset();
  await tick();
  assert.deepEqual([gets(), clock.pending()], [n, 0], 'open() after destroy loads nothing');
});
test('a load held across destroy(): its answer paints nothing and throws nothing', async () => {
  const r = rig({ rows: ROWS });
  const late = r.hold();
  const shown = r.grid.open();
  made.splice(made.indexOf(r.grid), 1);
  r.grid.destroy();
  late();
  await assert.doesNotReject(shown);
  await r.tick();
  assert.deepEqual([r.grid.el.querySelectorAll('a.dz-tile').length, r.grid.el.querySelector('.dz-lib-body').hidden, r.clock.pending()], [0, true, 0]);
  assert.equal(r.host.children.length, 0);
});
test('a document tile with no picture shows the document icon', async () => {
  const rows = [{ id: 'd_00000000000e', title: 'Q3 review', kind: 'document', status: 'done', updatedAt: at(10, 5, 12, 0), costUsd: 1, costKnown: true, thumb: null },
    { id: 'd_00000000000f', title: 'Site', kind: 'web', status: 'done', updatedAt: at(10, 5, 12, 0), costUsd: 1, costKnown: true, thumb: null }];
  const { grid, host, doc, tick } = rig({ rows }); await grid.open(); await tick();
  const [icon, web] = [...host.querySelectorAll('a.dz-tile .dz-thumb-none')].map((n) => n.innerHTML);
  assert.ok(icon.includes('<svg'));
  assert.notEqual(icon, web, 'its own icon, not the web page\'s');
  const ref = doc.createElement('span');
  ref.innerHTML = KIND_ICONS.document;
  assert.equal(icon, ref.innerHTML);
});
