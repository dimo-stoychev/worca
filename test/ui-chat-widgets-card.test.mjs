// test/ui-chat-widgets-card.test.mjs — one widget card on screen (plan 02 C5, 02-2a1; buttons, 02-4; the square card of
// the redesign, 2026-12-09; the tighter card, 2026-12-11: the count in the head's sub-line, the segments under the head,
// each row saying its mark, a file row's name giving way in its middle, the main button last). jsdom, `paintWidget` alone:
// the view is built by hand in widgetView's shape (src/shared/chat-widgets/view.mjs), its count (`hero`) by the view's own
// rule over the rows, as widgetView gives it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { paintWidget, paintButtonFace, buttonLabel, buttonPressable } from '../ui/public/chat/widget-card.mjs';
import { rowsHero } from '../src/shared/chat-widgets/view.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;

const fileRow = (text, mark = null, end = '') => ({ mark, text, end, child: false, opens: { file: { run: 'p_1', path: `${text}.md` } } });
const line = (mark, text, end = '', opens = null) => ({ mark, text, end, child: false, opens });
/** A Plans card's view. `hero` is what widgetView gives for the rows (rowsHero), unless the test names one. */
const plans = (extra = {}) => {
  const rows = extra.rows || ['Roles and permissions', 'Audit trail', 'Search', 'Exports'].map((t) => fileRow(t, 'done'));
  return { id: 'plans', title: 'Plans', sub: '4 files', folded: false, hero: rowsHero(rows), rows, more: 0, moreOpens: null, buttons: [], ...extra };
};
const calls = () => {
  const log = [];
  return {
    log,
    handlers: {
      open: (target, view) => log.push(['open', target, view.id]),
      fold: (view) => log.push(['fold', view.id]),
      hide: (view) => log.push(['hide', view.id]),
      press: (view, button) => log.push(['press', view.id, button]),
    },
  };
};
const rowsOf = (el) => [...el.querySelectorAll('ul.chat-widget-rows > li > .chat-widget-row')];
const segsOf = (el) => el.querySelector(':scope > .chat-widget-segs');
const foldOf = (el) => el.querySelector('.chat-widget-head > h3.chat-widget-title > button.chat-widget-fold');
const subOf = (el) => foldOf(el).querySelector(':scope > .chat-widget-sub');

test('card: the DOM of a Plans card', () => {
  const { log, handlers } = calls();
  const el = paintWidget(doc, null, plans(), handlers);
  assert.equal(el.tagName, 'SECTION');
  assert.ok(el.classList.contains('chat-widget'));
  assert.equal(el.dataset.widget, 'plans');
  assert.equal(el.getAttribute('aria-label'), 'Plans');
  assert.equal(el.hasAttribute('data-folded'), false);
  assert.equal(el.hasAttribute('data-btns'), false, 'no buttons in 02-2a1');
  assert.equal(el.hasAttribute('data-enter'), false, 'data-enter is the column\'s (C8)');
  assert.equal(el.dataset.hero, 'count', 'four marked rows: the card has a count');
  assert.deepEqual([...el.children].map((n) => n.className), ['chat-widget-head', 'chat-widget-segs', 'chat-widget-rows'],
    'the head, the segments, the rows');
  for (const gone of ['.chat-widget-hero', '.chat-widget-figure', '.chat-widget-num', '.chat-widget-of']) {
    assert.equal(el.querySelector(gone), null, `${gone}: the count figure left the card`);
  }

  const fold = el.querySelector('.chat-widget-head > h3.chat-widget-title > button.chat-widget-fold');
  assert.ok(fold, 'the head is an h3 holding one button');
  assert.equal(fold.type, 'button');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  const ul = el.querySelector('ul.chat-widget-rows');
  assert.ok(ul.id && fold.getAttribute('aria-controls') === ul.id, 'the fold controls the rows');
  assert.ok(fold.id && fold.id !== ul.id);
  assert.equal(fold.querySelector('.chat-widget-name').textContent, 'Plans');
  // The head says the count in its sub-line: the name, the count, then the chevron.
  assert.deepEqual([...fold.children].map((n) => n.className), ['chat-widget-name', 'chat-widget-sub', 'ic chat-widget-chev']);
  assert.equal(subOf(el).textContent, '4 of 4');
  const chev = fold.lastElementChild;
  assert.equal(chev.getAttribute('aria-hidden'), 'true');
  assert.ok(chev.querySelector('svg'), 'the chevron');
  assert.equal(chev.style.width, '14px');
  assert.equal(fold.textContent, 'Plans4 of 4', 'the fold button says the title and the count');
  assert.equal(el.querySelectorAll('button button').length, 0, 'never a button inside a button');

  const hide = el.querySelector('.chat-widget-head > button.chat-widget-hide');
  assert.equal(hide.className, 'btn btn-sm btn-quiet btn-icon chat-widget-hide');
  assert.equal(hide.getAttribute('aria-label'), 'Hide Plans');
  assert.equal(hide.title, 'Hide');
  assert.ok(hide.querySelector('svg'), 'the × icon');
  assert.equal(hide.querySelector('.ic').style.width, '14px');

  // One segment per row, under the head.
  const segs = segsOf(el);
  assert.equal(segs.tagName, 'DIV');
  assert.equal(segs.hidden, false);
  assert.equal(segs.getAttribute('aria-hidden'), 'true', 'the segments say nothing the name does not');
  assert.deepEqual([...segs.children].map((s) => [s.tagName, s.className, s.dataset.state]),
    Array.from({ length: 4 }, () => ['SPAN', 'chat-widget-seg', 'done']));

  const rows = rowsOf(el);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((r) => r.getAttribute('aria-label')),
    ['Open Roles and permissions', 'Open Audit trail', 'Open Search', 'Open Exports']);
  for (const r of rows) {
    assert.equal(r.tagName, 'BUTTON');
    assert.equal(r.type, 'button');
    assert.ok(r.classList.contains('row-btn') && r.classList.contains('chat-widget-row'));
    assert.equal(r.dataset.mark, 'done', 'the row says its mark');
    assert.ok(r.querySelector('.chat-widget-end .ic svg'), 'a chevron after the end text');
    assert.equal(r.querySelector('.chat-widget-end .ic').style.width, '14px');
  }
  assert.equal(rows[0].querySelector('.chat-widget-text').textContent, 'Roles and permissions');

  rows[1].click();
  fold.click();
  hide.click();
  assert.deepEqual(log, [
    ['open', { file: { run: 'p_1', path: 'Audit trail.md' } }, 'plans'],
    ['fold', 'plans'],
    ['hide', 'plans'],
  ]);

  const other = paintWidget(doc, null, plans({ id: 'other' }), handlers);
  assert.notEqual(other.querySelector('.chat-widget-fold').id, fold.id, 'each card its own ids');
  assert.notEqual(other.querySelector('.chat-widget-rows').id, ul.id);
});

// ---- the count (the tighter card, 2026-12-11): `view.hero`, said in the head, its segments between the head and the rows ----

test('card: the count is in the head; the segments under it', () => {
  const steps = (...marks) => ['Split', 'Plan', 'Build', 'Review', 'Ship'].map((t, i) => line(marks[i], t));
  const el = paintWidget(doc, null, plans({ title: 'Steps', sub: 'Step 3 of 5', rows: steps('done', 'done', 'work', 'wait', 'wait') }), calls().handlers);
  assert.equal(el.dataset.hero, 'count');
  assert.equal(subOf(el).textContent, '2 of 5', 'the count, not the view\'s sub-line');
  const segs = segsOf(el);
  assert.equal(segs.previousElementSibling.className, 'chat-widget-head');
  assert.equal(segs.nextElementSibling, el.querySelector('ul.chat-widget-rows'), 'between the head and the rows');
  assert.equal(segs.hidden, false);
  assert.equal(segs.getAttribute('aria-hidden'), 'true');
  assert.ok([...segs.children].every((x) => x.tagName === 'SPAN' && x.className === 'chat-widget-seg'));
  assert.deepEqual([...segs.children].map((x) => x.dataset.state), ['done', 'done', 'work', 'todo', 'todo']);

  // A step ends and the next one works: the same nodes, moved on.
  const kept = [...segs.children];
  paintWidget(doc, el, plans({ title: 'Steps', sub: 'Step 4 of 5', rows: steps('done', 'done', 'done', 'work', 'wait') }), calls().handlers);
  assert.equal(subOf(el).textContent, '3 of 5');
  assert.ok(kept.every((x, i) => segs.children[i] === x), 'the same segments');
  assert.deepEqual([...segs.children].map((x) => x.dataset.state), ['done', 'done', 'done', 'work', 'todo']);
  // A failed step has a segment of its own.
  paintWidget(doc, el, plans({ title: 'Steps', rows: steps('done', 'done', 'done', 'failed', 'wait') }), calls().handlers);
  assert.deepEqual([...segs.children].map((x) => x.dataset.state), ['done', 'done', 'done', 'failed', 'todo']);
  // Rows go and come: a segment for each, the ones that stay kept.
  paintWidget(doc, el, plans({ title: 'Steps', rows: steps('done', 'work') }), calls().handlers);
  assert.deepEqual([subOf(el).textContent, segs.children.length], ['1 of 2', 2]);
  assert.ok(segs.children[0] === kept[0] && segs.children[1] === kept[1]);

  // Folded: the segments go with the rows, the count stays in the head.
  paintWidget(doc, el, plans({ title: 'Steps', rows: steps('done', 'work'), folded: true }), calls().handlers);
  assert.equal(segs.hidden, true, 'folded: no segments');
  assert.equal(subOf(el).textContent, '1 of 2', 'folded: the count kept');
  paintWidget(doc, el, plans({ title: 'Steps', rows: steps('done', 'work') }), calls().handlers);
  assert.equal(segs.hidden, false);

  // Past 24 rows the view gives no segments (`segs: null`): the count stands alone in the head.
  paintWidget(doc, el, plans({ title: 'Steps', hero: { kind: 'count', done: 3, total: 30, segs: null } }), calls().handlers);
  assert.equal(subOf(el).textContent, '3 of 30');
  assert.equal(segs.hidden, true, 'no line of segments');
  assert.equal(segs.children.length, 0);
  paintWidget(doc, el, plans({ title: 'Steps', hero: { kind: 'count', done: 0, total: 2, segs: [] } }), calls().handlers);
  assert.equal(segs.hidden, true, 'an empty list is none');
  paintWidget(doc, el, plans({ title: 'Steps', rows: steps('done', 'work', 'wait') }), calls().handlers);
  assert.equal(segs.hidden, false, 'and the line comes back with its segments');
  assert.equal(segs.children.length, 3);
});

test('card: a card of files says "6 files" in its head, with no segments', () => {
  const files = (n) => Array.from({ length: n }, (_, i) => fileRow(`notes-${i + 1}`));
  const el = paintWidget(doc, null, plans({ title: 'Files', sub: '', rows: files(6) }), calls().handlers);
  assert.equal(el.dataset.hero, 'files');
  assert.equal(subOf(el).textContent, '6 files');
  const segs = segsOf(el);
  assert.equal(segs.hidden, true);
  assert.equal(segs.children.length, 0);
  paintWidget(doc, el, plans({ title: 'Files', sub: '', rows: files(1) }), calls().handlers);
  assert.equal(subOf(el).textContent, '1 file', 'one file is "1 file"');

  // The rows get marks: the same card turns to a count, with its segments; and back.
  paintWidget(doc, el, plans({ title: 'Files', rows: [fileRow('a', 'done'), fileRow('b', 'work')] }), calls().handlers);
  assert.equal(el.dataset.hero, 'count');
  assert.equal(subOf(el).textContent, '1 of 2');
  assert.deepEqual([segs.hidden, ...[...segs.children].map((x) => x.dataset.state)], [false, 'done', 'work']);
  paintWidget(doc, el, plans({ title: 'Files', rows: files(3) }), calls().handlers);
  assert.equal(el.dataset.hero, 'files');
  assert.equal(subOf(el).textContent, '3 files');
  assert.deepEqual([segs.hidden, segs.children.length], [true, 0], 'the segments go with the count');
});

test('card: with no count the segments are hidden and the head says the view\'s sub-line; a count comes and goes in place', () => {
  const one = [line('work', 'Build it', 'Working · Implement', { run: 'p_1' })];
  const el = paintWidget(doc, null, plans({ sub: '', rows: one }), calls().handlers);
  assert.equal(el.hasAttribute('data-hero'), false);
  const segs = segsOf(el);
  assert.ok(segs, 'the box is there');
  assert.equal(segs.hidden, true);
  assert.equal(subOf(el), null, 'no count and no sub-line: nothing to say');
  // A view with no `hero` at all (a card drawn by hand) is a card with no count.
  const { hero: _none, ...bare } = plans();
  const old = paintWidget(doc, null, bare, calls().handlers);
  assert.equal(old.hasAttribute('data-hero'), false);
  assert.equal(segsOf(old).hidden, true);
  assert.equal(subOf(old).textContent, '4 files', '…and its sub-line stands in the head');
  // Anything that is not a count reads as none.
  const notOne = paintWidget(doc, null, plans({ hero: '2 of 5' }), calls().handlers);
  assert.equal(notOne.hasAttribute('data-hero'), false);
  assert.equal(subOf(notOne).textContent, '4 files');

  paintWidget(doc, el, plans({ sub: '' }), calls().handlers);
  assert.equal(segsOf(el), segs, 'the same box');
  assert.equal(segs.hidden, false);
  assert.equal(el.dataset.hero, 'count');
  assert.equal(subOf(el).textContent, '4 of 4');
  paintWidget(doc, el, plans({ sub: '', rows: one }), calls().handlers);
  assert.equal(segs.hidden, true, 'the count goes with its rows');
  assert.equal(el.hasAttribute('data-hero'), false);
  assert.equal(subOf(el), null);
});

test('card: the sub-line says the count where there is one, else the view\'s own; the same open and folded', () => {
  const handlers = calls().handlers;
  const noFigure = [line('work', 'Build it', 'Working', { run: 'p_1' }), line(null, 'Note')];
  const five = ['done', 'done', 'work', 'wait', 'wait'].map((m, i) => line(m, `Step ${i + 1}`));
  const six = Array.from({ length: 6 }, (_, i) => fileRow(`notes-${i + 1}`));
  const head = (el) => [...foldOf(el).children].map((n) => n.className);
  const NAME_CHEV = ['chat-widget-name', 'ic chat-widget-chev'];
  const NAME_SUB_CHEV = ['chat-widget-name', 'chat-widget-sub', 'ic chat-widget-chev'];

  // No count: the view's sub-line, between the name and the chevron; none when it is "".
  const el = paintWidget(doc, null, plans({ sub: 'Step 2 of 3', rows: noFigure }), handlers);
  assert.equal(subOf(el).textContent, 'Step 2 of 3');
  assert.equal(subOf(el).tagName, 'SPAN');
  assert.deepEqual(head(el), NAME_SUB_CHEV, 'the chevron is always last');
  paintWidget(doc, el, plans({ sub: '', rows: noFigure }), handlers);
  assert.equal(subOf(el), null, 'no sub-line span when sub is ""');
  assert.deepEqual(head(el), NAME_CHEV);
  paintWidget(doc, el, plans({ sub: 'Step 3 of 3', rows: noFigure }), handlers);
  assert.equal(subOf(el).textContent, 'Step 3 of 3', 'it comes back with its text');
  assert.deepEqual(head(el), NAME_SUB_CHEV, '…before the chevron again');

  // A count, open or folded: the count's words first, not the view's sub-line.
  paintWidget(doc, el, plans({ sub: 'Step 3 of 5', rows: five }), handlers);
  assert.equal(subOf(el).textContent, '2 of 5');
  assert.deepEqual(head(el), NAME_SUB_CHEV);
  assert.equal(segsOf(el).hidden, false);
  paintWidget(doc, el, plans({ sub: 'Step 3 of 5', rows: five, folded: true }), handlers);
  assert.equal(subOf(el).textContent, '2 of 5');
  assert.equal(segsOf(el).hidden, true);
  paintWidget(doc, el, plans({ sub: '', rows: six, folded: true }), handlers);
  assert.equal(subOf(el).textContent, '6 files', 'else what the files say');
  paintWidget(doc, el, plans({ sub: '', rows: six.slice(0, 1) }), handlers);
  assert.equal(subOf(el).textContent, '1 file');
  paintWidget(doc, el, plans({ sub: '', rows: noFigure, folded: true }), handlers);
  assert.equal(subOf(el), null, 'no sub-line and no count: nothing to say');
  assert.deepEqual(head(el), NAME_CHEV);
  paintWidget(doc, el, plans({ sub: 'Step 2 of 3', rows: noFigure, folded: true }), handlers);
  assert.equal(subOf(el).textContent, 'Step 2 of 3', 'folded with no count: the sub-line as it is');
});

test('card: a row without opens is a div; no mark keeps an empty box', () => {
  const view = plans({ rows: [{ mark: null, text: 'Split', end: '…', child: false, opens: null }] });
  const el = paintWidget(doc, null, view, calls().handlers);
  const [row] = rowsOf(el);
  assert.equal(row.tagName, 'DIV');
  assert.ok(row.classList.contains('chat-widget-row'));
  assert.equal(row.classList.contains('row-btn'), false);
  assert.equal(row.hasAttribute('aria-label'), false);
  assert.equal(row.dataset.mark, 'none', 'the row says it has no mark');
  const box = row.querySelector('.chat-widget-mark');
  assert.ok(box, 'the box stays');
  assert.equal(box.children.length, 0, 'empty');
  assert.equal(box.childNodes.length, 0, 'nothing at all in it, so the stylesheet can leave it out (:empty)');
  assert.equal(row.querySelector('.chat-widget-end').textContent, '…');
  assert.equal(row.querySelector('.chat-widget-end svg'), null, 'no chevron on a row that opens nothing');
});

test('card: marks are the shared dot', () => {
  const marks = ['done', 'work', 'ask', 'wait', 'failed', 'todo'];
  const withWord = plans({ rows: marks.map((m) => ({ mark: m, text: m, end: '2 of 3', child: false, opens: null })) });
  const noWord = plans({ rows: marks.map((m) => ({ mark: m, text: m, end: '', child: false, opens: null })) });
  const painted = (view) => rowsOf(paintWidget(doc, null, view, calls().handlers));
  const dots = (rows) => rows.map((r) => r.querySelector('.chat-widget-mark > .status-dot'));

  const rows = painted(withWord);
  assert.deepEqual(rows.map((r) => r.dataset.mark), marks, 'each row says its mark, for the stylesheet');
  const a = dots(rows);
  assert.ok(a.every(Boolean), 'every mark is a status dot inside the box');
  assert.ok(rows.every((r) => r.querySelector('.chat-widget-mark').children.length === 1), 'and nothing else is in the box');
  assert.ok(a[0].classList.contains('is-done-check'));
  assert.ok(a[1].classList.contains('is-peach') && a[1].classList.contains('is-pulse'));
  assert.ok(a[2].classList.contains('is-amber') && a[2].classList.contains('has-sym'));
  assert.ok(a[3].classList.contains('is-grey-ring'));
  assert.ok(a[4].classList.contains('is-red') && a[4].classList.contains('has-sym'));
  assert.ok(a[5].classList.contains('is-todo') && !a[5].classList.contains('has-sym'), 'chat flow C9: todo is the dashed ring');
  assert.deepEqual(a.map((d) => d.dataset.state), ['ready', 'working', 'needs-you', 'waiting', 'failed', 'todo'], 'Δ1: a mark carries its state');
  // Followed by an end word: hidden, done included (Δ4a); ask and failed stay named.
  assert.deepEqual(a.map((d) => d.getAttribute('aria-hidden')), ['true', 'true', null, 'true', null, 'true']);
  assert.equal(a[2].getAttribute('role'), 'img');
  assert.equal(a[2].getAttribute('aria-label'), 'Needs you');
  assert.equal(a[4].getAttribute('role'), 'img');
  assert.equal(a[4].getAttribute('aria-label'), 'Failed');

  const b = dots(painted(noWord));
  assert.deepEqual(b.map((d) => d.getAttribute('aria-label')), ['Done', 'Working', 'Needs you', 'Waiting', 'Failed', 'Not started'],
    'a mark with end "" has a spoken name');
  assert.ok(b.every((d) => d.getAttribute('role') === 'img' && !d.hasAttribute('aria-hidden')));
  assert.deepEqual(b.map((d) => d.dataset.state), ['ready', 'working', 'needs-you', 'waiting', 'failed', 'todo']);

  const unknown = plans({ rows: [{ mark: 'odd', text: 'x', end: '', child: false, opens: null }] });
  const [odd] = painted(unknown);
  assert.equal(odd.querySelector('.chat-widget-mark').children.length, 0, 'an unknown mark draws no dot');
  assert.equal(odd.dataset.mark, 'none', '…and the row says none');
});

test('card: an unmarked row that opens a file or an attachment draws a file in the mark\'s place', () => {
  const rows = [
    fileRow('Brief'),
    line(null, 'Photo', '', { attachment: 'att_1' }),
    line(null, 'The run', '', { run: 'p_1' }),
    line(null, 'The sequence', '', { group: 'seq_1' }),
    line(null, 'Note'),
    fileRow('Roles and permissions', 'done'),
  ];
  const el = paintWidget(doc, null, plans({ sub: '', rows }), calls().handlers);
  const boxes = () => rowsOf(el).map((r) => r.querySelector(':scope > .chat-widget-mark'));
  assert.deepEqual(rowsOf(el).map((r) => r.dataset.mark), ['file', 'file', 'none', 'none', 'none', 'done']);
  for (const box of boxes().slice(0, 2)) {
    assert.equal(box.children.length, 1);
    const ic = box.firstElementChild;
    assert.equal(ic.className, 'ic chat-widget-file-ic');
    assert.equal(ic.tagName, 'SPAN');
    assert.equal(ic.getAttribute('aria-hidden'), 'true', 'the row\'s name says what it opens');
    assert.ok(ic.querySelector('svg'), 'the file icon');
    assert.equal(ic.style.width, '15px', 'a 15px glyph in the 20px mark box');
    assert.equal(box.querySelector('.status-dot'), null, 'no dot: the row has no state');
  }
  for (const box of boxes().slice(2, 5)) assert.equal(box.childNodes.length, 0, 'a run, a sequence or nothing: no file to show');
  assert.ok(boxes()[5].querySelector(':scope > .status-dot.is-done-check'), 'a marked file keeps its mark');
  assert.equal(boxes()[5].querySelector('.chat-widget-file-ic'), null, '…and draws no file beside it');

  // An equal repaint keeps the glyph; a mark takes its place; the mark gone, the file is back.
  const glyph = boxes()[0].firstElementChild;
  paintWidget(doc, el, plans({ sub: '', rows }), calls().handlers);
  assert.equal(boxes()[0].firstElementChild, glyph, 'the same node');
  paintWidget(doc, el, plans({ sub: '', rows: [fileRow('Brief', 'work', 'Working'), ...rows.slice(1)] }), calls().handlers);
  assert.equal(rowsOf(el)[0].dataset.mark, 'work');
  assert.equal(boxes()[0].children.length, 1, 'one thing in the box');
  assert.ok(boxes()[0].querySelector(':scope > .status-dot.is-peach'));
  assert.equal(boxes()[0].querySelector('.chat-widget-file-ic'), null, 'the file went');
  paintWidget(doc, el, plans({ sub: '', rows }), calls().handlers);
  assert.equal(rowsOf(el)[0].dataset.mark, 'file');
  assert.equal(boxes()[0].children.length, 1);
  assert.equal(boxes()[0].firstElementChild.className, 'ic chat-widget-file-ic');
  assert.equal(boxes()[0].querySelector('.status-dot'), null, 'the dot went');
  // A mark the card does not know, on a row that opens a file: the file.
  paintWidget(doc, el, plans({ sub: '', rows: [fileRow('Brief', 'odd'), ...rows.slice(1)] }), calls().handlers);
  assert.equal(rowsOf(el)[0].dataset.mark, 'file');
  assert.equal(boxes()[0].firstElementChild.className, 'ic chat-widget-file-ic');
});

test('card: the end word sits in its own span beside the chevron', () => {
  const view = plans({ rows: [fileRow('Roles and permissions', 'work', 'Working · Plan')] });
  const el = paintWidget(doc, null, view, calls().handlers);
  const end = rowsOf(el)[0].querySelector('.chat-widget-end');
  assert.equal(end.textContent, 'Working · Plan');
  assert.equal(end.children.length, 2, 'the word span and the chevron');
  assert.equal(end.children[0].textContent, 'Working · Plan');
  assert.ok(end.children[1].querySelector('svg'), 'the chevron survives the word');
  paintWidget(doc, el, plans({ rows: [fileRow('Roles and permissions', 'work', 'Working · Build')] }), calls().handlers);
  assert.equal(end.textContent, 'Working · Build');
  assert.ok(end.children[1].querySelector('svg'), 'and survives a repaint of the word');
});

test('card: child rows and +N more', () => {
  const { log, handlers } = calls();
  const rows = [
    { mark: 'work', text: 'Sweep', end: '1 of 3', child: false, opens: null },
    { mark: 'done', text: 'Item one', end: '', child: true, opens: null },
    { mark: 'work', text: 'Item two', end: 'Working', child: true, opens: null },
  ];
  const el = paintWidget(doc, null, plans({ rows, more: 5, moreOpens: { run: 'p_9' } }), handlers);
  const lis = [...el.querySelectorAll('ul.chat-widget-rows > li')];
  assert.equal(lis.length, 4);
  const kids = el.querySelectorAll('.chat-widget-row.is-child');
  assert.equal(kids.length, 2);
  assert.equal(kids[0].tagName, 'DIV');
  assert.deepEqual([...kids].map((k) => k.dataset.mark), ['done', 'work'], 'a child row says its mark too');
  assert.equal(el.hasAttribute('data-hero'), false, 'one step and its items: no figure');
  const more = lis[3].firstElementChild;
  assert.equal(more.tagName, 'BUTTON');
  assert.equal(more.type, 'button');
  assert.equal(more.className, 'row-btn chat-widget-row chat-widget-more');
  assert.equal(more.textContent, '+5 more');
  more.click();
  assert.deepEqual(log, [['open', { run: 'p_9' }, 'plans']]);

  const none = paintWidget(doc, null, plans({ rows, more: 5, moreOpens: null }), handlers);
  const dead = none.querySelector('.chat-widget-more');
  assert.equal(dead.tagName, 'DIV');
  assert.equal(dead.textContent, '+5 more');
  assert.equal(dead.classList.contains('row-btn'), false);

  const noMore = paintWidget(doc, null, plans({ rows }), handlers);
  assert.equal(noMore.querySelector('.chat-widget-more'), null, 'no "+N more" row when more is 0');
});

test('card: the count counts the rows behind "+N more" too: it is the view\'s, never counted from the rows drawn', () => {
  // Thirteen plans, eleven drawn: the view's figure says 12 of 13.
  const all = Array.from({ length: 13 }, (_, i) => fileRow(`Plan ${i + 1}`, i < 12 ? 'done' : 'work'));
  const el = paintWidget(doc, null, plans({ sub: '13 files', hero: rowsHero(all), rows: all.slice(0, 11), more: 2 }), calls().handlers);
  assert.equal(rowsOf(el).length, 12, 'eleven rows and "+2 more"');
  assert.equal(subOf(el).textContent, '12 of 13');
  assert.equal(segsOf(el).children.length, 13, 'a segment for each row, shown or not');
  assert.equal(segsOf(el).lastElementChild.dataset.state, 'work');
});

test('card: folded', () => {
  const el = paintWidget(doc, null, plans({ folded: true }), calls().handlers);
  assert.equal(el.querySelector('ul.chat-widget-rows').hidden, true);
  const fold = el.querySelector('.chat-widget-fold');
  assert.equal(fold.getAttribute('aria-expanded'), 'false');
  assert.equal(el.hasAttribute('data-folded'), true);
  assert.equal(fold.querySelector('.chat-widget-name').textContent, 'Plans', 'the title still drawn');
  assert.equal(fold.querySelector('.chat-widget-sub').textContent, '4 of 4', 'the count stands in the head (not the view\'s "4 files")');
  assert.equal(segsOf(el).hidden, true, 'the segments are folded away with the rows');
  assert.equal(el.dataset.hero, 'count', 'the card still says what it counts');
  paintWidget(doc, el, plans(), calls().handlers);
  assert.equal(el.querySelector('ul.chat-widget-rows').hidden, false, 'unfolded again');
  assert.equal(fold.getAttribute('aria-expanded'), 'true');
  assert.equal(el.hasAttribute('data-folded'), false);
  assert.equal(segsOf(el).hidden, false, 'the segments are back');
  assert.equal(fold.querySelector('.chat-widget-sub').textContent, '4 of 4', '…and the count stays in the head');
});

test('card: repaint keeps the element', () => {
  const first = calls();
  const el = paintWidget(doc, null, plans(), first.handlers);
  const all = [...el.querySelectorAll('*')];
  const keptText = rowsOf(el)[0].querySelector('.chat-widget-text').firstChild;
  const keptSub = subOf(el).firstChild;
  const keptSegs = [...segsOf(el).children];
  const ids = [el.querySelector('.chat-widget-fold').id, el.querySelector('.chat-widget-rows').id];
  const changed = plans();
  changed.rows = changed.rows.map((r, i) => (i === 2 ? fileRow('Search, again', 'done') : r));
  const second = calls();
  const back = paintWidget(doc, el, changed, second.handlers);
  assert.equal(back, el, 'the same element back');
  assert.equal(rowsOf(el)[2].querySelector('.chat-widget-text').textContent, 'Search, again');
  assert.equal(rowsOf(el)[2].getAttribute('aria-label'), 'Open Search, again');
  const now = [...el.querySelectorAll('*')];
  assert.equal(now.length, all.length);
  assert.ok(all.every((n, i) => now[i] === n), 'no other node replaced');
  assert.equal(rowsOf(el)[0].querySelector('.chat-widget-text').firstChild, keptText, 'an unchanged text is not rewritten');
  assert.equal(subOf(el).firstChild, keptSub, 'nor an unchanged count');
  assert.ok(keptSegs.every((x, i) => segsOf(el).children[i] === x), 'the segments kept');
  assert.deepEqual([el.querySelector('.chat-widget-fold').id, el.querySelector('.chat-widget-rows').id], ids, 'the ids kept');
  assert.equal(el.querySelector('.chat-widget-fold').getAttribute('aria-controls'), ids[1]);

  rowsOf(el)[2].click();
  el.querySelector('.chat-widget-fold').click();
  assert.deepEqual(first.log, [], 'the old handlers are not called');
  assert.deepEqual(second.log, [['open', { file: { run: 'p_1', path: 'Search, again.md' } }, 'plans'], ['fold', 'plans']],
    'the newest view and handlers answer');

  const fewer = plans({ rows: plans().rows.slice(0, 2) });
  paintWidget(doc, el, fewer, second.handlers);
  assert.equal(rowsOf(el).length, 2, 'rows that went are removed');
  assert.equal(subOf(el).textContent, '2 of 2', 'the count follows the rows');
  assert.equal(segsOf(el).children.length, 2, 'a segment goes with its row');
  paintWidget(doc, el, plans(), second.handlers);
  assert.equal(rowsOf(el).length, 4);
  assert.equal(subOf(el).textContent, '4 of 4');
  assert.equal(segsOf(el).children.length, 4);

  // A mark that went, on a row that opens a file: the file's glyph stands in its place.
  const unloaded = plans();
  unloaded.rows = unloaded.rows.map((r, i) => (i === 0 ? { ...r, mark: null } : r));
  paintWidget(doc, el, unloaded, second.handlers);
  const box = rowsOf(el)[0].querySelector('.chat-widget-mark');
  assert.equal(box.querySelector('.status-dot'), null, 'a mark that went leaves no dot');
  assert.equal(box.children.length, 1);
  assert.ok(box.firstElementChild.classList.contains('chat-widget-file-ic'));
  assert.equal(rowsOf(el)[0].dataset.mark, 'file');

  // A "+N more" slot that becomes a plain row of the same tag is rebuilt as a row.
  const plain = (t) => ({ mark: 'wait', text: t, end: '', child: false, opens: null });
  paintWidget(doc, el, plans({ rows: [plain('a')], more: 3, moreOpens: null }), second.handlers);
  assert.equal(el.querySelector('.chat-widget-more').tagName, 'DIV');
  paintWidget(doc, el, plans({ rows: [plain('a'), plain('b')] }), second.handlers);
  assert.equal(el.querySelector('.chat-widget-more'), null);
  assert.equal(rowsOf(el)[1].querySelector('.chat-widget-text').textContent, 'b');
  assert.ok(rowsOf(el)[1].querySelector('.chat-widget-mark > .status-dot.is-grey-ring'));
  assert.equal(rowsOf(el)[1].dataset.mark, 'wait');
  // On a row that opens nothing, a mark that went leaves the box empty.
  paintWidget(doc, el, plans({ rows: [plain('a'), { ...plain('b'), mark: null }] }), second.handlers);
  assert.equal(rowsOf(el)[1].querySelector('.chat-widget-mark').childNodes.length, 0, 'a mark that went leaves the box empty');
  assert.equal(rowsOf(el)[1].dataset.mark, 'none');
});

test('card: text is text', () => {
  const evil = '<img src=x onerror=1>';
  const view = plans({ title: evil, sub: evil, rows: [{ mark: 'wait', text: evil, end: evil, child: false, opens: { run: 'p_1' } }] });
  const el = paintWidget(doc, null, view, calls().handlers);
  assert.equal(el.querySelector('img'), null, 'no element is made from it');
  assert.equal(el.getAttribute('aria-label'), evil);
  assert.equal(el.querySelector('.chat-widget-name').textContent, evil);
  assert.equal(el.querySelector('.chat-widget-sub').textContent, evil);
  assert.equal(el.querySelector('.chat-widget-text').textContent, evil);
  assert.equal(el.querySelector('.chat-widget-end').textContent, evil);
  assert.equal(el.querySelector('.chat-widget-hide').getAttribute('aria-label'), `Hide ${evil}`);
  // The count's numbers and its segments' states, a file row's two parts and a button's words are text too.
  const odd = paintWidget(doc, null, plans({ hero: { kind: 'count', done: evil, total: evil, segs: [evil, 'done'] },
    rows: [fileRow(`${evil}-and-a-tail.md`)], buttons: [{ id: evil, label: evil, state: 'ready' }] }), calls().handlers);
  assert.equal(odd.querySelector('img'), null);
  assert.equal(odd.querySelector('.chat-widget-sub').textContent, `${evil} of ${evil}`);
  assert.equal(odd.querySelector('.chat-widget-name').textContent, 'Plans');
  assert.equal(odd.querySelector('.chat-widget-row[data-mark="file"] .chat-widget-text').textContent, `${evil}-and-a-tail.md`);
  assert.equal(odd.querySelector('.chat-widget-seg').dataset.state, evil);
  assert.equal(odd.querySelector('.chat-widget-btn-label').textContent, evil);
  assert.equal(odd.querySelector('.chat-widget-btns > button').dataset.button, evil);
});

test('card: a file row\'s name gives way in its middle', () => {
  const name = '10-12-26-tracker-runs-chat-outside-review.md';
  const el = paintWidget(doc, null, plans({ sub: '', rows: [fileRow(name)] }), calls().handlers);
  const [row] = rowsOf(el);
  assert.equal(row.dataset.mark, 'file');
  const text = row.querySelector('.chat-widget-text');
  assert.deepEqual([...text.children].map((n) => [n.tagName, n.className, n.textContent]),
    [['SPAN', 'chat-widget-text-head', '10-12-26-tracker-runs-chat-outside'], ['SPAN', 'chat-widget-text-tail', '-review.md']]);
  assert.equal(text.textContent, name, 'the two parts are the whole name');
  assert.equal(text.getAttribute('title'), name);
  assert.equal(row.querySelector('.chat-widget-mark > .chat-widget-file-ic').style.width, '15px');
  assert.equal(row.getAttribute('aria-label'), `Open ${name}`);
  // A short name is all head; an equal paint keeps both nodes.
  const [head, tail] = text.children;
  paintWidget(doc, el, plans({ sub: '', rows: [fileRow('a')] }), calls().handlers);
  assert.deepEqual([text.children[0], text.children[1]], [head, tail], 'the same two spans');
  assert.deepEqual([head.textContent, tail.textContent], ['a', '']);
  // A marked row that opens a file is a plain row: no split.
  const marked = rowsOf(paintWidget(doc, null, plans({ sub: '', rows: [fileRow(name, 'done')] }), calls().handlers))[0];
  assert.equal(marked.querySelector('.chat-widget-text').children.length, 0);
  assert.equal(marked.querySelector('.chat-widget-text').textContent, name);
});

test('card: a row that stops opening a file keeps its element and gets its plain text back (and back again)', () => {
  const name = '10-12-26-tracker-runs-chat-outside-review.md';
  const el = paintWidget(doc, null, plans({ sub: '', rows: [fileRow(name)] }), calls().handlers);
  const [row] = rowsOf(el);
  const text = row.querySelector('.chat-widget-text');
  // The same row element (a button: it opens the run), now a plain row: its text is the name again, one text node.
  paintWidget(doc, el, plans({ sub: '', rows: [line(null, name, '', { run: 'p_1' })] }), calls().handlers);
  assert.equal(rowsOf(el)[0], row, 'the same row');
  assert.equal(row.querySelector('.chat-widget-text'), text, 'the same text element');
  assert.equal(row.dataset.mark, 'none');
  assert.equal(text.children.length, 0, 'no parts');
  assert.equal(text.textContent, name);
  // And back to a file: the parts again, in the same element.
  paintWidget(doc, el, plans({ sub: '', rows: [fileRow(name)] }), calls().handlers);
  assert.equal(rowsOf(el)[0], row);
  assert.equal(row.querySelector('.chat-widget-text'), text);
  assert.deepEqual([...text.children].map((n) => n.className), ['chat-widget-text-head', 'chat-widget-text-tail']);
  assert.equal(text.textContent, name);
  // A mark comes on the file row: plain text again.
  paintWidget(doc, el, plans({ sub: '', rows: [fileRow(name, 'done')] }), calls().handlers);
  assert.equal(text.children.length, 0);
  assert.equal(text.textContent, name);
});

// ---- buttons (02-4, C12; Δ2: a button that cannot be pressed stays focusable, aria-disabled, never `disabled`) ----

const btn = (id, label, state = 'ready', extra = {}) => ({ id, label, state, ...extra });
/** The card's buttons as they stand in the row, left to right. */
const buttonsOf = (el) => [...el.querySelectorAll(':scope > .chat-widget-btns > button')];
const buttonOf = (el, id) => el.querySelector(`:scope > .chat-widget-btns > button[data-button="${id}"]`);
const dotsOf = (b) => b.querySelector(':scope > .chat-widget-btn-dots');
const clockOf = (b) => b.querySelector(':scope > .chat-widget-btn-ic');

test('card: a folded card keeps its buttons, enabled (W39)', () => {
  const { log, handlers } = calls();
  const el = paintWidget(doc, null, plans({ folded: true, buttons: [btn('build-all', 'Build all in a row')] }), handlers);
  assert.equal(el.querySelector('ul.chat-widget-rows').hidden, true);
  const [b] = buttonsOf(el);
  assert.ok(b, 'the button is drawn below the folded rows');
  assert.equal(b.dataset.button, 'build-all');
  assert.equal(b.type, 'button');
  assert.equal(b.textContent, 'Build all in a row');
  assert.equal(b.querySelector(':scope > span.chat-widget-btn-label').textContent, 'Build all in a row', 'its words in a span of their own');
  assert.equal(b.dataset.state, 'ready');
  assert.equal(b.disabled, false);
  assert.equal(b.hasAttribute('aria-disabled'), false);
  b.click();
  assert.deepEqual(log, [['press', 'plans', btn('build-all', 'Build all in a row')]]);
});

test('card: buttons in their states', () => {
  const { log, handlers } = calls();
  const view = (a, b) => plans({ buttons: [btn('build-all', 'Build all in a row', a), btn('one', 'Build one', b)] });
  const el = paintWidget(doc, null, view('ready', 'ready'), handlers);
  assert.equal(el.hasAttribute('data-btns'), true, 'a card with buttons');
  const box = el.querySelector(':scope > .chat-widget-btns');
  assert.equal(box.previousElementSibling, el.querySelector('ul.chat-widget-rows'), 'after the rows');
  assert.equal(el.lastElementChild, box, 'at the card\'s foot');
  let first = buttonOf(el, 'build-all');
  let second = buttonOf(el, 'one');
  assert.equal(first.className, 'btn btn-primary btn-pill btn-accent');
  assert.equal(second.className, 'btn btn-pill btn-soft');
  assert.deepEqual([first.textContent, second.textContent], ['Build all in a row', 'Build one']);
  assert.deepEqual([first.dataset.state, second.dataset.state], ['ready', 'ready']);
  for (const [state, label] of [['waiting', 'Waiting for your answer'], ['starting', 'Starting'], ['scheduled', 'Scheduled']]) {
    const again = paintWidget(doc, el, view(state, 'ready'), handlers);
    assert.equal(again, el);
    assert.equal(buttonOf(el, 'build-all'), first, `${state}: the same element`);
    assert.equal(first.textContent, label, state);
    assert.equal(first.dataset.state, state, `${state}: said in data-state`);
    assert.equal(first.className, 'btn btn-primary btn-pill btn-accent', `${state}: the same class`);
    assert.equal(first.getAttribute('aria-disabled'), 'true', `${state}: not pressable`);
    assert.equal(first.disabled, false, `${state}: focusable, never disabled (Δ2)`);
    assert.equal(first.hasAttribute('aria-busy'), false);
    assert.equal(!!dotsOf(first), state === 'starting', `${state}: three dots only while it starts`);
    assert.equal(!!clockOf(first), state === 'scheduled', `${state}: a clock only while it is scheduled`);
    assert.equal(buttonOf(el, 'one'), second);
    assert.equal(second.hasAttribute('aria-disabled'), false, 'the other button stays ready');
    assert.equal(second.dataset.state, 'ready');
    assert.equal(second.children.length, 1, '…its words alone');
  }
  // A press in flight (the column's guard): aria-busy, aria-disabled, the label kept, the dots after it.
  paintWidget(doc, el, plans({ buttons: [btn('build-all', 'Build all in a row', 'ready', { busy: true })] }), handlers);
  assert.equal(buttonsOf(el).length, 1, 'a button that went is removed');
  [first] = buttonsOf(el);
  assert.equal(first.dataset.button, 'build-all');
  assert.equal(first.className, 'btn btn-primary btn-pill btn-accent', 'the one left is the main one');
  assert.equal(first.textContent, 'Build all in a row');
  assert.equal(first.dataset.state, 'ready', 'busy is not a state of the button: its press is out');
  assert.equal(first.getAttribute('aria-busy'), 'true');
  assert.equal(first.getAttribute('aria-disabled'), 'true');
  assert.equal(first.disabled, false);
  assert.equal(first.lastElementChild, dotsOf(first), 'the dots after the button\'s own label');
  // Ready again: both attributes go, and the dots.
  paintWidget(doc, el, view('ready', 'ready'), handlers);
  first = buttonOf(el, 'build-all');
  second = buttonOf(el, 'one');
  assert.equal(first.hasAttribute('aria-busy'), false);
  assert.equal(first.hasAttribute('aria-disabled'), false);
  assert.equal(dotsOf(first), null);
  second.click();
  assert.deepEqual(log, [['press', 'plans', btn('one', 'Build one')]], 'the press names its own button');
  // No buttons: the box and data-btns go.
  paintWidget(doc, el, plans(), handlers);
  assert.equal(el.querySelector('.chat-widget-btns'), null);
  assert.equal(el.hasAttribute('data-btns'), false);
});

test('card: the main button stands last in the row, at the right; a click finds its button by its id, not by its place', () => {
  const { log, handlers } = calls();
  const all = btn('build-all', 'Build all in a row');
  const one = btn('one', 'Build one');
  const el = paintWidget(doc, null, plans({ buttons: [all, one] }), handlers);
  assert.deepEqual(buttonsOf(el).map((b) => b.dataset.button), ['one', 'build-all'], 'the view\'s buttons, its first one last');
  assert.deepEqual(buttonsOf(el).map((b) => b.className), ['btn btn-pill btn-soft', 'btn btn-primary btn-pill btn-accent'],
    'the view\'s first is still the primary');
  assert.ok(buttonsOf(el).every((b) => b.type === 'button'));
  buttonsOf(el)[1].click();
  buttonsOf(el)[0].click();
  assert.deepEqual(log, [['press', 'plans', all], ['press', 'plans', one]], 'each press is its own button\'s, whatever its place');
  // A press on a part of the face is the button's.
  log.length = 0;
  buttonsOf(el)[1].querySelector('.chat-widget-btn-label').click();
  assert.deepEqual(log, [['press', 'plans', all]]);
  // The view turns its buttons round: each element now draws the other button, and its click follows what it shows.
  log.length = 0;
  paintWidget(doc, el, plans({ buttons: [one, all] }), handlers);
  assert.deepEqual(buttonsOf(el).map((b) => [b.dataset.button, b.textContent, b.className]), [
    ['build-all', 'Build all in a row', 'btn btn-pill btn-soft'], ['one', 'Build one', 'btn btn-primary btn-pill btn-accent']]);
  buttonsOf(el)[0].click();
  assert.deepEqual(log, [['press', 'plans', all]]);
  // A button the view does not hold (its id is not one of the view's) presses nothing.
  log.length = 0;
  buttonsOf(el)[0].setAttribute('data-button', 'gone');
  buttonsOf(el)[0].click();
  assert.deepEqual(log, []);
  // One button alone is the main one.
  paintWidget(doc, el, plans({ buttons: [all] }), handlers);
  assert.deepEqual(buttonsOf(el).map((b) => [b.dataset.button, b.className]), [['build-all', 'btn btn-primary btn-pill btn-accent']]);
  // A hole in the view's list is passed over.
  paintWidget(doc, el, plans({ buttons: [null, all, undefined, one] }), handlers);
  assert.deepEqual(buttonsOf(el).map((b) => b.dataset.button), ['one', 'build-all']);
});

test('card: the main button keeps its element, and the focus on it, when the second button goes and comes', () => {
  // A repaint keeps the nodes so the focus stays (Δ2). The main button stands last, so the button that goes or comes is
  // the one before it: the element the person is in must still be "Build all in a row" afterwards, never the other one.
  const all = btn('build-all', 'Build all in a row');
  const one = btn('one', 'Build one');
  const el = paintWidget(doc, null, plans({ buttons: [all, one] }), calls().handlers);
  doc.body.append(el);
  try {
    const main = buttonOf(el, 'build-all');
    main.focus();
    assert.equal(doc.activeElement, main);
    paintWidget(doc, el, plans({ buttons: [all] }), calls().handlers);
    assert.equal(buttonOf(el, 'build-all'), main, 'the second button went: the main one is the same element');
    assert.equal(doc.activeElement, main, 'the focus stays on it, never <body>');
    paintWidget(doc, el, plans({ buttons: [all, one] }), calls().handlers);
    assert.equal(buttonOf(el, 'build-all'), main, 'the second button came: the element in focus is still the main one');
    assert.equal(doc.activeElement, main);
  } finally {
    el.remove();
  }
});

test('card: a held button still reports its click; the column decides (Δ2)', () => {
  const { log, handlers } = calls();
  const el = paintWidget(doc, null, plans({ buttons: [btn('build-all', 'Build all in a row', 'waiting')] }), handlers);
  buttonsOf(el)[0].click();
  assert.deepEqual(log, [['press', 'plans', btn('build-all', 'Build all in a row', 'waiting')]]);
});

// ---- a button's face (`paintButtonFace`): the card's and the chip's one painter ----

test('button face: the words in their own span; a clock while scheduled; three dots while it starts or its press is out', () => {
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = 'btn btn-sm';
  b.textContent = 'left over';
  const face = () => [...b.children].map((n) => n.className);
  const build = (state, extra) => btn('build-all', 'Build all in a row', state, extra);

  paintButtonFace(doc, b, build('ready'));
  assert.deepEqual(face(), ['chat-widget-btn-label'], 'the words alone; whatever the button held is gone');
  const label = b.firstElementChild;
  assert.equal(label.tagName, 'SPAN');
  assert.equal(b.textContent, 'Build all in a row');
  assert.equal(b.dataset.button, 'build-all');
  assert.equal(b.dataset.state, 'ready');
  assert.equal(b.hasAttribute('aria-disabled'), false);
  assert.equal(b.hasAttribute('aria-busy'), false);
  assert.equal(b.className, 'btn btn-sm', 'the caller owns the class');
  const words = label.firstChild;
  paintButtonFace(doc, b, build('ready'));
  assert.equal(b.firstElementChild, label, 'an equal repaint keeps the span');
  assert.equal(label.firstChild, words, '…and does not rewrite its text');

  // Waiting: held by its card. The held words, grey; nothing beside them.
  paintButtonFace(doc, b, build('waiting'));
  assert.deepEqual(face(), ['chat-widget-btn-label']);
  assert.equal(b.firstElementChild, label, 'the same span in every state');
  assert.equal(label.textContent, 'Waiting for your answer');
  assert.equal(b.dataset.state, 'waiting');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.hasAttribute('aria-busy'), false);

  // Starting: "Starting" and three dots after it. The dots are drawn, so the words carry no "…".
  paintButtonFace(doc, b, build('starting'));
  assert.deepEqual(face(), ['chat-widget-btn-label', 'chat-widget-btn-dots']);
  assert.equal(label.textContent, 'Starting');
  assert.equal(b.textContent, 'Starting', 'the dots add no text');
  assert.equal(b.dataset.state, 'starting');
  const dots = dotsOf(b);
  assert.equal(dots.tagName, 'SPAN');
  assert.equal(dots.getAttribute('aria-hidden'), 'true');
  assert.deepEqual([...dots.children].map((d) => [d.tagName, d.childNodes.length]), [['SPAN', 0], ['SPAN', 0], ['SPAN', 0]]);
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(b.hasAttribute('aria-busy'), false, 'starting is the card\'s hold, not a press in flight');
  paintButtonFace(doc, b, build('starting'));
  assert.equal(dotsOf(b), dots, 'an equal repaint keeps the dots');

  // Scheduled: a clock before the words, no dots.
  paintButtonFace(doc, b, build('scheduled'));
  assert.deepEqual(face(), ['ic chat-widget-btn-ic', 'chat-widget-btn-label']);
  assert.equal(label.textContent, 'Scheduled');
  assert.equal(b.dataset.state, 'scheduled');
  const clock = clockOf(b);
  assert.equal(clock.getAttribute('aria-hidden'), 'true');
  assert.ok(clock.querySelector('svg'), 'the clock icon');
  assert.equal(clock.style.width, '16px');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  paintButtonFace(doc, b, build('scheduled'));
  assert.equal(clockOf(b), clock, 'an equal repaint keeps the clock');

  // Its press is out (ready, busy): its own words, the dots after them, aria-busy.
  paintButtonFace(doc, b, build('ready', { busy: true }));
  assert.deepEqual(face(), ['chat-widget-btn-label', 'chat-widget-btn-dots'], 'the clock went, the dots came');
  assert.equal(label.textContent, 'Build all in a row');
  assert.equal(b.dataset.state, 'ready');
  assert.equal(b.getAttribute('aria-busy'), 'true');
  assert.equal(b.getAttribute('aria-disabled'), 'true');
  assert.equal(dotsOf(b).children.length, 3);
  // Starting with its press still out: one set of dots.
  paintButtonFace(doc, b, build('starting', { busy: true }));
  assert.deepEqual(face(), ['chat-widget-btn-label', 'chat-widget-btn-dots']);
  assert.equal(b.getAttribute('aria-busy'), 'true');

  // Ready again: the words alone, pressable.
  paintButtonFace(doc, b, build('ready'));
  assert.deepEqual(face(), ['chat-widget-btn-label']);
  assert.equal(b.firstElementChild, label);
  assert.equal(b.textContent, 'Build all in a row');
  assert.equal(b.dataset.state, 'ready');
  assert.equal(b.hasAttribute('aria-disabled'), false);
  assert.equal(b.hasAttribute('aria-busy'), false);
  assert.equal(b.disabled, false, 'never `disabled` in any state (Δ2)');
  assert.equal(b.className, 'btn btn-sm');

  // Another button on the same element: its id and its words.
  paintButtonFace(doc, b, btn('one', 'Build one'));
  assert.equal(b.dataset.button, 'one');
  assert.equal(label.textContent, 'Build one');
});

test('button face: the one wording of the card and the chip; pressable only while ready with no press out', () => {
  assert.equal(buttonLabel(btn('a', 'Build')), 'Build', 'ready reads the button\'s own label');
  assert.equal(buttonLabel(btn('a', 'Build', 'waiting')), 'Waiting for your answer');
  assert.equal(buttonLabel(btn('a', 'Build', 'starting')), 'Starting', 'no "…": the three dots are drawn beside it');
  assert.equal(buttonLabel(btn('a', 'Build', 'scheduled')), 'Scheduled');
  assert.equal(buttonLabel(btn('a', 'Build', 'toString')), 'Build', 'a state that is no state reads the label');
  assert.equal(buttonLabel(null), '');
  assert.equal(buttonPressable(btn('a', 'Build')), true);
  assert.equal(buttonPressable({ id: 'a', label: 'Build' }), true, 'no state is ready');
  assert.equal(buttonPressable(btn('a', 'Build', 'ready', { busy: true })), false);
  for (const state of ['waiting', 'starting', 'scheduled']) assert.equal(buttonPressable(btn('a', 'Build', state)), false, state);
  assert.equal(buttonPressable(null), false);
});

// ---- a row's piece (chat flow C20): painted by chat/widget-pieces.mjs, the box the row's first part ----

const pieceRow = (piece, extra = {}) => ({ mark: null, text: 'Tasks', end: '', child: false, opens: null, piece, ...extra });

test('card: a row\'s piece (chat flow C20) is its first part; a repaint keeps it in place, swaps its kind, and drops it', () => {
  const ring = (done) => plans({ sub: '', rows: [pieceRow({ kind: 'ring', done, total: 8 }, { opens: { run: 'p_1' }, text: 'Built' })] });
  const opened = [];
  const el = paintWidget(doc, null, ring(5), { open: (target) => opened.push(target) });
  const [row] = rowsOf(el);
  assert.equal(row.tagName, 'BUTTON');
  assert.equal(row.dataset.piece, 'ring');
  assert.equal(row.dataset.mark, 'none');
  assert.equal(row.getAttribute('aria-label'), 'Open Built');
  assert.equal(el.hasAttribute('data-hero'), false, 'the picture is the card\'s figure: no count of its own');
  assert.equal(segsOf(el).hidden, true);
  const svg = row.querySelector('.chat-widget-piece > svg');
  assert.equal(svg.getAttribute('aria-label'), '5 of 8');
  paintWidget(doc, el, ring(6), { open: (target) => opened.push(target) });
  assert.equal(rowsOf(el)[0], row, 'the same row');
  assert.equal(row.querySelector('svg'), svg, 'the same svg');
  assert.equal(svg.getAttribute('aria-label'), '6 of 8');
  svg.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true }));
  assert.deepEqual(opened, [{ run: 'p_1' }], 'a press on the picture opens what the row opens');
  paintWidget(doc, el, plans({ sub: '', rows: [pieceRow({ kind: 'clock', since: new Date().toISOString() }, { opens: { run: 'p_1' }, text: 'Built' })] }), {});
  assert.equal(row.dataset.piece, 'clock');
  assert.equal(row.querySelector('.chat-piece-ring'), null, 'the ring went');
  assert.ok(row.querySelector('.chat-widget-end .ic svg'), 'the chevron stays');
  assert.equal(row.querySelector('.chat-piece-clock').textContent, '0:00');
  paintWidget(doc, el, plans({ sub: '', rows: [pieceRow(null, { opens: { run: 'p_1' }, text: 'Built' })] }), {});
  assert.equal(rowsOf(el)[0], row);
  assert.equal(row.hasAttribute('data-piece'), false);
  assert.equal(row.querySelector('.chat-widget-piece'), null);
  assert.deepEqual([...row.children].map((n) => n.className), ['chat-widget-mark', 'chat-widget-text', 'chat-widget-end']);
});

test('card: a picture row that opens a file shows the file in its mark box, under the picture', () => {
  const view = plans({ sub: '', rows: [pieceRow({ kind: 'changes', added: 12, removed: 3, files: 2 }, { text: 'Changes', opens: { attachment: 'att_1' } })] });
  const [row] = rowsOf(paintWidget(doc, null, view, {}));
  assert.equal(row.dataset.piece, 'changes');
  assert.equal(row.dataset.mark, 'file');
  assert.deepEqual([...row.children].map((n) => n.className), ['chat-widget-piece', 'chat-widget-mark', 'chat-widget-text', 'chat-widget-end']);
  assert.ok(row.querySelector(':scope > .chat-widget-mark > .chat-widget-file-ic'));
});

// Chat widgets fixes C12: the card's name and a row's text take two lines at most; the whole text is their title.
test('card: the name and each row\'s text carry their whole text as a title, written only when it changes', () => {
  const long = 'Plan: tracker runs mark the chat as outside, and the follows line says so';
  const view = (title, texts) => plans({ title, rows: texts.map((t) => fileRow(t, 'done')) });
  const el = paintWidget(doc, null, view(long, ['Roles and permissions for every workspace member', 'Audit trail']), {});
  const name = el.querySelector('.chat-widget-name');
  assert.equal(name.getAttribute('title'), long);
  assert.deepEqual(rowsOf(el).map((r) => r.querySelector('.chat-widget-text').getAttribute('title')),
    ['Roles and permissions for every workspace member', 'Audit trail']);
  // The marks' dots write their own title on every paint (status-dot.mjs): only the name's and the texts' count here.
  const named = (r) => r.attributeName === 'title' && /^chat-widget-(?:name|text)$/.test(r.target.className);
  const mo = new doc.defaultView.MutationObserver(() => {});
  mo.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  paintWidget(doc, el, view(long, ['Roles and permissions for every workspace member', 'Audit trail']), {});
  assert.deepEqual(mo.takeRecords().filter(named), [], 'an equal paint writes no title');
  paintWidget(doc, el, view('Plans', ['Roles and permissions for every workspace member', 'Search']), {});
  const titled = mo.takeRecords().filter(named).map((r) => r.target);
  const texts = rowsOf(el).map((r) => r.querySelector('.chat-widget-text'));
  assert.deepEqual(titled, [name, texts[1]], 'the name and the changed row alone');
  assert.equal(name.getAttribute('title'), 'Plans');
  assert.equal(texts[1].getAttribute('title'), 'Search');
  // A row with no text has an empty title, not "undefined".
  paintWidget(doc, el, plans({ rows: [{ mark: 'wait', text: undefined, end: '', child: false, opens: null }] }), {});
  assert.equal(rowsOf(el)[0].querySelector('.chat-widget-text').getAttribute('title'), '');
});
