// test/ui-chat-widget-pieces.test.mjs — the four pictures a chat-written widget row can carry (chat flow plan C20, D21):
// cells, ring, changes and clock, each drawn as the card's figure (the square cards of the redesign, 2026-12-09). jsdom,
// `paintPiece` alone and through `paintWidget`; the clock's own tick on mocked timers. The view is built by hand in
// widgetView's shape (src/shared/chat-widgets/view.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { paintPiece, clockText, MINUS, grouped } from '../ui/public/chat/widget-pieces.mjs';
import { paintWidget } from '../ui/public/chat/widget-card.mjs';
import { cssRules } from './helpers/css-rules.mjs';

const fresh = () => new JSDOM('<!doctype html><body></body>').window.document;
const host = (doc) => {
  const el = doc.createElement('span');
  el.className = 'chat-widget-piece';
  doc.body.append(el);
  return el;
};
const AT = Date.parse('2026-12-05T10:00:00.000Z');
const iso = (ms) => new Date(ms).toISOString();

test('pieces: cells, the count of the done ones written large over one cell per item, each with its state, named by what is done', () => {
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'cells', cells: ['done', 'done', 'done', 'work', 'work', 'failed', 'wait', 'wait'] });
  const box = el.querySelector(':scope > span.chat-cells');
  assert.ok(box, 'the run card\'s cells (C12)');
  assert.deepEqual([...el.children].map((n) => n.className), ['chat-piece-figure', 'chat-cells'], 'the count, then the cells under it');
  // The count is the cells' own name written large: the cells carry the name, so the count is not read twice.
  const figure = el.firstElementChild;
  assert.equal(figure.tagName, 'SPAN');
  assert.equal(figure.getAttribute('aria-hidden'), 'true');
  assert.deepEqual([...figure.children].map((n) => [n.tagName, n.className, n.textContent]),
    [['SPAN', 'chat-piece-num', '3'], ['SPAN', 'chat-piece-of', '/8']]);
  assert.equal(box.getAttribute('role'), 'img');
  assert.equal(box.getAttribute('aria-label'), '3 of 8 done, 2 working, 1 failed');
  const cells = [...box.children];
  assert.ok(cells.every((c) => c.tagName === 'SPAN' && c.className === 'chat-cell'));
  assert.deepEqual(cells.map((c) => c.dataset.state), ['done', 'done', 'done', 'work', 'work', 'failed', 'wait', 'wait']);
  const first = cells[0];
  const num = figure.firstElementChild;
  paintPiece(doc, el, { kind: 'cells', cells: ['done', 'done'] });
  assert.equal(box.children.length, 2, 'cells that went are removed');
  assert.equal(box.children[0], first, 'a cell that stays is the same node');
  assert.equal(box.getAttribute('aria-label'), '2 of 2 done');
  assert.equal(el.firstElementChild, figure, 'the same figure');
  assert.equal(figure.firstElementChild, num);
  assert.equal(figure.textContent, '2/2', 'the count follows the cells');
  paintPiece(doc, el, { kind: 'cells', cells: ['wait', 'wait', 'wait'] });
  assert.equal(box.getAttribute('aria-label'), '0 of 3 done');
  assert.equal(figure.textContent, '0/3', 'nothing done reads 0, the total still said');
  // Working and failed cells are not done: the large count says the done ones alone, the name says the rest.
  paintPiece(doc, el, { kind: 'cells', cells: ['work', 'failed', 'done'] });
  assert.equal(figure.textContent, '1/3');
  assert.equal(box.getAttribute('aria-label'), '1 of 3 done, 1 working, 1 failed');
});

test('pieces: the ring is a 168px inline svg named "6 of 8" with "6/8" inside, its arc in proportion', () => {
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'ring', done: 6, total: 8 });
  const svg = el.querySelector(':scope > svg');
  assert.ok(svg);
  assert.equal(svg.getAttribute('class'), 'chat-piece-ring');
  assert.equal(svg.getAttribute('role'), 'img');
  assert.equal(svg.getAttribute('aria-label'), '6 of 8');
  assert.deepEqual(['width', 'height', 'viewBox'].map((a) => svg.getAttribute(a)), ['168', '168', '0 0 168 168']);
  assert.equal(el.children.length, 1, 'the ring alone: its count is inside it');
  const [trk, arc] = svg.querySelectorAll('circle');
  assert.equal(trk.getAttribute('class'), 'trk');
  assert.equal(arc.getAttribute('class'), 'arc');
  for (const c of [trk, arc]) assert.deepEqual(['cx', 'cy', 'r'].map((a) => c.getAttribute(a)), ['84', '84', '67']);
  const circ = 2 * Math.PI * 67;
  assert.equal(arc.getAttribute('stroke-dasharray'), `${(0.75 * circ).toFixed(2)} ${circ.toFixed(2)}`);
  assert.equal(arc.getAttribute('transform'), 'rotate(-90 84 84)', 'it starts at the top');
  assert.equal(arc.getAttribute('visibility'), 'visible');
  const text = svg.querySelector('text');
  assert.equal(text.textContent, '6/8');
  assert.deepEqual(['x', 'y', 'text-anchor', 'dominant-baseline'].map((a) => text.getAttribute(a)), ['84', '84', 'middle', 'central'],
    'the count in the ring\'s middle');
  assert.equal(text.getAttribute('data-fit'), 'l');
  // Repainted in place; nothing round in CSS (no class has to pass the round rule).
  paintPiece(doc, el, { kind: 'ring', done: 0, total: 12 });
  assert.equal(el.querySelector('svg'), svg, 'the same svg');
  assert.equal(svg.getAttribute('aria-label'), '0 of 12');
  assert.equal(text.textContent, '0/12');
  assert.equal(arc.getAttribute('visibility'), 'hidden', 'nothing done draws no arc (a round cap would draw a dot)');
  paintPiece(doc, el, { kind: 'ring', done: 12, total: 12 });
  assert.equal(arc.getAttribute('stroke-dasharray'), `${circ.toFixed(2)} ${circ.toFixed(2)}`);
  assert.equal(arc.getAttribute('visibility'), 'visible');
  // The count's size steps down with its length: up to 5 characters the largest, up to 7 the middle one, then the
  // small one, held to the ring's inner width.
  const fit = (done, total) => {
    paintPiece(doc, el, { kind: 'ring', done, total });
    return [text.textContent, text.getAttribute('data-fit'), text.getAttribute('textLength'), text.getAttribute('lengthAdjust')];
  };
  assert.deepEqual(fit(12, 24), ['12/24', 'l', null, null], 'five characters still take the largest size');
  assert.deepEqual(fit(12, 240), ['12/240', 'm', null, null]);
  assert.deepEqual(fit(120, 250), ['120/250', 'm', null, null], 'seven characters: the middle size');
  assert.deepEqual(fit(120, 2500), ['120/2500', 's', '108', 'spacingAndGlyphs'], 'a long count takes the small size, and is held inside the ring');
  assert.deepEqual(fit(1200, 2500), ['1200/2500', 's', '108', 'spacingAndGlyphs']);
  assert.deepEqual(fit(120, 250), ['120/250', 'm', null, null], 'shorter again: the hold goes with the small size');
  assert.deepEqual(fit(6, 8), ['6/8', 'l', null, null]);
  assert.equal(el.querySelector('svg'), svg, 'still the same svg');
});

test('pieces: changes, +added over −removed, a two-part bar under them, then the files', () => {
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'changes', added: 822, removed: 120, files: 14 });
  assert.deepEqual([...el.children].map((n) => [n.tagName, n.className]),
    [['SPAN', 'chat-piece-nums'], ['SPAN', 'chat-piece-bar'], ['SPAN', 'chat-piece-files']], 'the numbers, the bar, the files');
  const [nums, bar, files] = el.children;
  assert.deepEqual([...nums.children].map((n) => [n.className, n.textContent]),
    [['chat-piece-add', '+822'], ['chat-piece-del', '−120']], 'the two numbers alone: the files stand after the bar');
  assert.equal(files.textContent, '14 files');
  assert.equal(files.hidden, false);
  assert.equal(bar.getAttribute('aria-hidden'), 'true', 'the bar says nothing the numbers do not');
  const [add, del] = bar.children;
  assert.deepEqual([add.className, del.className], ['chat-piece-bar-add', 'chat-piece-bar-del']);
  assert.deepEqual([add.style.flexGrow, del.style.flexGrow], ['822', '120'], 'in the same proportion');
  assert.deepEqual([add.hidden, del.hidden, bar.hasAttribute('data-empty')], [false, false, false]);
  paintPiece(doc, el, { kind: 'changes', added: 12345, removed: 0, files: 1 });
  assert.ok(el.children[0] === nums && el.children[1] === bar && el.children[2] === files, 'repainted in place');
  assert.deepEqual([...nums.children].map((n) => n.textContent), ['+12,345', '−0']);
  assert.equal(files.textContent, '1 file');
  assert.deepEqual([add.hidden, del.hidden], [false, true], 'a part with nothing in it is not drawn');
  paintPiece(doc, el, { kind: 'changes', added: 0, removed: 0, files: null });
  assert.equal(files.hidden, true, 'no files: no files word');
  assert.equal(files.textContent, '');
  assert.equal(el.children[2], files, 'its place is kept for when the files come');
  assert.deepEqual([add.hidden, del.hidden, bar.hasAttribute('data-empty')], [true, true, true], 'nothing changed: the empty track');
  paintPiece(doc, el, { kind: 'changes', added: 3, removed: 40, files: 0 });
  assert.deepEqual([files.hidden, files.textContent], [false, '0 files'], 'no file touched is still a count');
  assert.deepEqual([add.hidden, del.hidden, bar.hasAttribute('data-empty')], [false, false, false]);
});

// Chat widgets fixes C5: the run card's change line writes its numbers as this picture does, from the same two exports.
test('pieces: MINUS is the minus sign (U+2212) and grouped writes a number with commas, as the changes picture uses them', () => {
  assert.equal(MINUS, '\u2212');
  assert.equal(grouped(1204), '1,204');
  assert.equal(grouped(0), '0');
  assert.equal(grouped(12345678), '12,345,678');
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'changes', added: 1204, removed: 318, files: 14 });
  assert.deepEqual([...el.children[0].children].map((n) => n.textContent), [`+${grouped(1204)}`, `${MINUS}${grouped(318)}`]);
});

test('pieces: the clock says the time since, or until; until stops at 0:00', () => {
  const since = (ms) => clockText({ kind: 'clock', since: iso(AT) }, AT + ms);
  assert.equal(since(0), '0:00');
  assert.equal(since(200_000), '3:20');
  assert.equal(since(59 * 60_000 + 59_000), '59:59');
  assert.equal(since(72 * 60_000), '1h 12m', 'an hour or more: the run card\'s words (C12)');
  assert.equal(since(-5000), '0:00', 'a time still to come reads 0:00, never a minus');
  const until = (ms) => clockText({ kind: 'clock', until: iso(AT) }, AT - ms);
  assert.equal(until(200_000), '3:20');
  assert.equal(until(134 * 60_000), '2h 14m');
  assert.equal(until(500), '0:01', 'counts down to the second it is due');
  assert.equal(until(0), '0:00');
  assert.equal(until(-90_000), '0:00', 'and stops there');
  assert.equal(clockText({ kind: 'clock', since: 'never' }, AT), '');
  assert.equal(clockText(null, AT), '');
});

test('pieces: the clock says its size: the largest up to five characters, one step down for longer words', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: AT });
  const doc = fresh();
  const fitOf = (piece) => {
    const el = host(doc);
    paintPiece(doc, el, piece);
    const time = el.querySelector('.chat-piece-clock');
    return [time.textContent, time.dataset.fit];
  };
  assert.deepEqual(fitOf({ kind: 'clock', since: iso(AT - 200_000) }), ['3:20', 'l']);
  assert.deepEqual(fitOf({ kind: 'clock', since: iso(AT - (38 * 60_000 + 12_000)) }), ['38:12', 'l'], 'five characters: the card\'s largest type');
  assert.deepEqual(fitOf({ kind: 'clock', since: iso(AT - 72 * 60_000) }), ['1h 12m', 'm'], 'six: one step down, so it stays on one line');
  assert.deepEqual(fitOf({ kind: 'clock', until: iso(AT + 134 * 60_000) }), ['2h 14m', 'm']);
  // The size follows the words as the clock ticks: 59:59 is five characters, an hour and ten minutes is six.
  const el = host(doc);
  paintPiece(doc, el, { kind: 'clock', since: iso(AT - (59 * 60_000 + 59_000)) });
  const time = el.querySelector('.chat-piece-clock');
  assert.deepEqual([time.textContent, time.dataset.fit], ['59:59', 'l']);
  t.mock.timers.tick(10 * 60_000 + 1000);
  assert.deepEqual([time.textContent, time.dataset.fit], ['1h 10m', 'm'], 'the tick writes the size with the words');
  for (const n of [...doc.querySelectorAll('.chat-widget-piece')]) paintPiece(doc, n, null);
});

test('pieces: the clock ticks once a second while shown, and stops when it goes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: AT });
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'clock', since: iso(AT - 200_000) });
  const time = el.querySelector(':scope > span.chat-piece-clock');
  assert.ok(time);
  assert.equal(time.getAttribute('role'), 'timer');
  assert.equal(time.textContent, '3:20', 'painted at once');
  t.mock.timers.tick(1000);
  assert.equal(time.textContent, '3:21');
  t.mock.timers.tick(1000);
  assert.equal(time.textContent, '3:22');

  const down = host(doc);
  paintPiece(doc, down, { kind: 'clock', until: iso(AT + 2000 + 2000) });
  const left = down.querySelector('.chat-piece-clock');
  assert.equal(left.textContent, '0:02');
  t.mock.timers.tick(1000);
  assert.deepEqual([time.textContent, left.textContent], ['3:23', '0:01'], 'one tick moves every clock');
  t.mock.timers.tick(3000);
  assert.equal(left.textContent, '0:00');
  t.mock.timers.tick(5000);
  assert.equal(left.textContent, '0:00', 'until stops at 0:00');

  // A hidden page or card does not tick (the Chat page is hidden with the .hidden class, a folded card's rows with
  // the hidden attribute); shown again, the next tick catches up.
  doc.body.classList.add('hidden');
  const before = time.textContent;
  t.mock.timers.tick(2000);
  assert.equal(time.textContent, before);
  doc.body.classList.remove('hidden');
  t.mock.timers.tick(1000);
  assert.equal(time.textContent, '3:34');

  // A clock that becomes another piece, or goes, stops ticking; with none left the timer ends.
  paintPiece(doc, down, null);
  assert.equal(down.children.length, 0, 'no piece: the host is empty');
  el.remove();
  t.mock.timers.tick(1000);
  assert.equal(time.textContent, '3:34', 'a removed clock is not painted');
  const again = host(doc);
  paintPiece(doc, again, { kind: 'clock', since: iso(Date.now()) });
  paintPiece(doc, again, { kind: 'ring', done: 1, total: 2 });
  t.mock.timers.tick(1000);
  assert.ok(again.querySelector('svg.chat-piece-ring'), 'the ring took its place');
  assert.equal(again.querySelector('.chat-piece-clock'), null);
});

test('pieces: an unknown or missing piece paints nothing; a new kind replaces the old one', () => {
  const doc = fresh();
  const el = host(doc);
  paintPiece(doc, el, { kind: 'stack', items: [] });
  assert.equal(el.children.length, 0);
  paintPiece(doc, el, { kind: 'cells', cells: ['done'] });
  assert.ok(el.querySelector('.chat-cells'));
  paintPiece(doc, el, { kind: 'changes', added: 1, removed: 1, files: null });
  assert.equal(el.querySelector('.chat-cells'), null);
  assert.ok(el.querySelector('.chat-piece-nums'));
  paintPiece(doc, el, undefined);
  assert.equal(el.children.length, 0);
});

// ---- through paintWidget: the piece is the row's first part ----

const rowOf = (piece, extra = {}) => ({ mark: null, text: 'Tasks', end: '', child: false, opens: null, piece, ...extra });
const view = (rows) => ({ id: 'pics', title: 'Pictures', sub: '', folded: false, hero: null, rows, more: 0, moreOpens: null, buttons: [] });
const rowsOf = (el) => [...el.querySelectorAll('ul.chat-widget-rows > li > .chat-widget-row')];

test('pieces in a card: the cells come before their label and value; the row says which piece it holds', () => {
  const doc = fresh();
  const el = paintWidget(doc, null, view([rowOf({ kind: 'cells', cells: ['done', 'work'] }, { end: '1 of 2' }), rowOf(null, { text: 'Plain' })]), {});
  const [cells, plain] = rowsOf(el);
  assert.equal(cells.dataset.piece, 'cells');
  const parts = [...cells.children].map((n) => n.className);
  assert.deepEqual(parts, ['chat-widget-piece', 'chat-widget-mark', 'chat-widget-text', 'chat-widget-end']);
  assert.equal(cells.firstElementChild.tagName, 'SPAN', 'a span: a row that opens is a button');
  assert.ok(cells.firstElementChild.querySelector('.chat-cells'));
  assert.deepEqual([...cells.firstElementChild.children].map((n) => n.className), ['chat-piece-figure', 'chat-cells'],
    'in the box: the count, then the cells');
  assert.equal(cells.querySelector('.chat-piece-figure').textContent, '1/2');
  assert.ok(cells.querySelector('.chat-cells').compareDocumentPosition(cells.querySelector('.chat-widget-text')) & 4,
    'the label comes after the cells');
  assert.equal(cells.querySelector('.chat-widget-text').textContent, 'Tasks');
  assert.equal(cells.querySelector('.chat-widget-end').textContent, '1 of 2');
  assert.equal(plain.hasAttribute('data-piece'), false);
  assert.equal(plain.querySelector('.chat-widget-piece'), null, 'a row without a piece has no piece box');
  // The picture is the card's figure: the card draws no count of its own over it.
  assert.equal(el.hasAttribute('data-hero'), false);
  assert.equal(el.querySelector(':scope > .chat-widget-segs').hidden, true, 'a piece row: no segments shown');
  // An unmarked picture row says so, and its mark box holds nothing: the stylesheet starts its label at the card's edge.
  assert.equal(cells.dataset.mark, 'none');
  assert.equal(cells.querySelector(':scope > .chat-widget-mark').childNodes.length, 0);
});

test('pieces in a card: each picture\'s parts stand in the row\'s piece box, before its own line', () => {
  const doc = fresh();
  const at = new Date().toISOString();
  const el = paintWidget(doc, null, view([
    rowOf({ kind: 'ring', done: 6, total: 8 }, { text: 'Tasks built', mark: 'done' }),
    rowOf({ kind: 'changes', added: 822, removed: 120, files: 14 }, { text: 'Changes' }),
    rowOf({ kind: 'clock', since: at }, { text: 'Running', mark: 'work' }),
  ]), {});
  const [ring, changes, clock] = rowsOf(el);
  const inBox = (row) => [...row.querySelector(':scope > .chat-widget-piece').children].map((n) => n.getAttribute('class'));
  assert.deepEqual([ring.dataset.piece, changes.dataset.piece, clock.dataset.piece], ['ring', 'changes', 'clock']);
  assert.deepEqual(inBox(ring), ['chat-piece-ring']);
  assert.deepEqual(inBox(changes), ['chat-piece-nums', 'chat-piece-bar', 'chat-piece-files']);
  assert.deepEqual(inBox(clock), ['chat-piece-clock']);
  assert.equal(clock.querySelector('.chat-piece-clock').dataset.fit, 'l');
  for (const row of [ring, changes, clock]) {
    assert.deepEqual([...row.children].map((n) => n.className), ['chat-widget-piece', 'chat-widget-mark', 'chat-widget-text', 'chat-widget-end']);
  }
  assert.deepEqual([ring.dataset.mark, changes.dataset.mark, clock.dataset.mark], ['done', 'none', 'work'], 'a picture row keeps its mark');
  assert.ok(ring.querySelector(':scope > .chat-widget-mark > .status-dot.is-done-check'));
  for (const n of [...el.querySelectorAll('.chat-widget-piece')]) paintPiece(doc, n, null);
});

// ---- the pieces' look (ui/public/chat/chat-widgets.css; tokens only is test/ui-chat-widgets-css.test.mjs's) ----

const RULES = cssRules(readFileSync('ui/public/chat/chat-widgets.css', 'utf8'));
const body = (sel) => {
  const r = RULES.find((x) => x.sel === sel && x.media === '');
  assert.ok(r, sel);
  return r.body;
};
const ROOT = readFileSync('ui/public/shell/self-hosted.css', 'utf8');
/** A root token's value (ui/public/shell/self-hosted.css). */
const token = (name) => {
  const m = ROOT.match(new RegExp(`(?:^|[;{\\s])${name}:([^;]+);`));
  assert.ok(m, `${name} is a root token`);
  return m[1];
};

test('pieces: the look is the square card\'s: the picture is the card\'s figure, above the row\'s own line, in the large type, in tokens', () => {
  // The piece's box right over the row's line: a card is as tall as what it holds, so no row takes room that is left.
  const row = body('.chat-widget-row[data-piece]');
  assert.match(row, /(?:^|;)display:grid;/);
  assert.match(row, /grid-template-areas:"piece piece piece" "mark text end";/, 'the piece above the row\'s line');
  assert.match(row, /grid-template-rows:auto auto;/);
  assert.doesNotMatch(row, /1fr auto;|"\. \. \."/, 'no row between them that stretches');
  assert.match(row, /grid-template-columns:auto minmax\(0,1fr\) auto;/);
  assert.match(body('.chat-widget-row[data-piece] > .chat-widget-piece'), /^grid-area:piece;?$/);
  assert.match(body('.chat-widget-row[data-piece] > .chat-widget-mark'), /^grid-area:mark;?$/);
  assert.match(body('.chat-widget-row[data-piece] > .chat-widget-text'), /^grid-area:text;?$/);
  assert.match(body('.chat-widget-row[data-piece] > .chat-widget-end'), /^grid-area:end;?$/);
  assert.match(body('.chat-widget-row[data-piece][data-mark="none"] > .chat-widget-text'), /^grid-column:1 \/ 3;?$/,
    'with no mark the label starts at the card\'s edge');
  assert.equal(RULES.some((r) => r.sel.includes(':only-child')), false, 'the only row is as tall as it is: nothing fills the card');
  assert.match(body('.chat-widget-piece'), /(?:^|;)flex-direction:column;/);
  // The ring is no longer beside its label: it is centred over it, as every picture is over its line.
  assert.equal(RULES.some((r) => r.sel.includes('[data-piece="ring"]')), false, 'no rule of its own for a ring row');
  assert.match(body('.chat-piece-ring'), /(?:^|;)align-self:center;/);
  assert.match(body('.chat-piece-ring circle'), /stroke-width:9;/);
  assert.match(body('.chat-piece-ring circle'), /fill:none;/);
  assert.match(body('.chat-piece-ring .trk'), /^stroke:var\(--line-2\);?$/, 'the accent on --line-2');
  assert.match(body('.chat-piece-ring .arc'), /stroke:var\(--cwg-accent\);/);
  assert.match(body('.chat-piece-ring .arc'), /stroke-linecap:round;/);
  // The ring's count: 32px, then 22 and 18 as it grows (widget-pieces.mjs writes data-fit).
  assert.match(body('.chat-piece-ring text'), /font-size:var\(--fs-hero\);/);
  assert.match(body('.chat-piece-ring text'), /fill:var\(--ink\);/);
  assert.match(body('.chat-piece-ring text'), /font-weight:600;/);
  assert.match(body('.chat-piece-ring text[data-fit="m"]'), /^font-size:var\(--fs-page\);?$/);
  assert.match(body('.chat-piece-ring text[data-fit="s"]'), /^font-size:var\(--fs-subpage\);?$/);
  assert.deepEqual(['--fs-hero', '--fs-page', '--fs-subpage'].map(token), ['32px', '22px', '18px']);
  // The cells' count is in the figure's type; the cells under it are 36px high with the 8px corner. The card's own
  // figure is gone (its count is in the head), so the pieces' rules stand alone.
  const num = body('.chat-piece-num');
  assert.match(num, /font-size:var\(--fs-figure\);/);
  assert.match(num, /font-weight:600;/);
  assert.match(num, /font-variant-numeric:tabular-nums;/);
  assert.match(num, /color:var\(--ink\);/);
  const of = body('.chat-piece-of');
  assert.equal(RULES.some((r) => /chat-widget-(?:num|of|figure|hero)/.test(r.sel)), false, 'no rule for the card\'s old figure');
  assert.match(of, /font-size:var\(--fs-stat\);/);
  assert.match(of, /color:var\(--cwg-mid\);/, 'the total is the quiet half');
  assert.deepEqual(['--fs-figure', '--fs-stat'].map(token), ['44px', '22px']);
  assert.match(body('.chat-widget-piece > .chat-cells > .chat-cell'), /(?:^|;)height:36px;/);
  assert.match(body('.chat-widget-piece > .chat-cells > .chat-cell'), /border-radius:var\(--r-md\);/);
  // Changes: added over removed, 32px each; removed in the accent's ink; a 16px bar of ink and accent; the files small.
  const nums = body('.chat-piece-nums');
  assert.match(nums, /(?:^|;)flex-direction:column;/, 'each number on its own line');
  assert.match(nums, /font-size:var\(--fs-hero\);/);
  assert.match(nums, /font-weight:600;/);
  assert.match(nums, /font-variant-numeric:tabular-nums;/);
  assert.match(body('.chat-piece-add'), /^color:var\(--ink\);?$/);
  assert.match(body('.chat-piece-del'), /^color:var\(--cwg-accent-ink\);?$/);
  assert.match(body('.chat-piece-bar'), /height:16px;/);
  assert.match(body('.chat-piece-bar-add'), /^background:var\(--ink\);?$/);
  assert.match(body('.chat-piece-bar-del'), /^background:var\(--cwg-accent\);?$/);
  assert.match(body('.chat-piece-bar > span'), /border-radius:var\(--r-pill\);/, 'pill ends');
  assert.match(body('.chat-piece-bar[data-empty]'), /background:var\(--line-2\);/, 'nothing changed: the track');
  assert.match(body('.chat-piece-files'), /font-size:var\(--fs-caption\);/, '11px');
  assert.match(body('.chat-piece-files'), /color:var\(--cwg-ink-3\);/);
  // The clock is the card's largest type; longer words take the figure's.
  const clock = body('.chat-piece-clock');
  assert.match(clock, /font-size:var\(--fs-clock\);/);
  assert.match(clock, /line-height:68px;/);
  assert.match(clock, /font-weight:600;/);
  assert.match(clock, /font-variant-numeric:tabular-nums;/);
  assert.match(clock, /white-space:nowrap;/);
  assert.match(clock, /color:var\(--ink\);/);
  assert.match(body('.chat-piece-clock[data-fit="m"]'), /font-size:var\(--fs-figure\);/);
  assert.equal(token('--fs-clock'), '64px');
  // One accent on the grey scale: no piece is green, amber or red. Nothing is a circle in CSS (the ring is an svg);
  // the only pills are the bar's.
  const pieces = RULES.filter((r) => /chat-piece/.test(r.sel));
  assert.equal(pieces.some((r) => /var\(--(?:green|red|amber|peach|violet)/.test(r.body)), false, 'no signal colour');
  assert.equal(pieces.some((r) => /border-radius:50%/.test(r.body)), false, 'nothing round');
  assert.deepEqual(pieces.filter((r) => /--r-pill/.test(r.body)).map((r) => r.sel), ['.chat-piece-bar > span', '.chat-piece-bar[data-empty]']);
});
