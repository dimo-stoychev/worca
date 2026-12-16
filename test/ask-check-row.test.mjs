// test/ask-check-row.test.mjs (was test/ui-shape-check-row.test.mjs) — the ONE check-row component and the ONE fold() (shaper-cards D7): a check line
// that unfolds neutral ✓ / ✕ rows; and the scan that keeps every other copy out of ui/public.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { fold, swapOpen, buildCheckRows, buildCheckFold } from '../ui/public/ask/check-row.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const ROOT = fileURLToPath(new URL('..', import.meta.url));

const item = (id, pass, detail) => ({ id, label: `Label ${id}`, pass, ...(detail ? { detail } : {}) });
const CHECK = { passed: 4, total: 5, ok: false, items: [
  item('sections', true), item('testable', true), item('decisions', true), item('paths', false, '1 path not found'), item('tests', true),
] };

test('buildCheckFold: one line "Shape 4/5 · 1 to fix" that unfolds 5 neutral rows', () => {
  const f = buildCheckFold(doc, CHECK);
  assert.equal(f.line.querySelector('.plan-fold-text').textContent, 'Shape 4/5 · 1 to fix');
  assert.ok(f.line.classList.contains('plan-check-line'));
  assert.equal(f.line.type, 'button');
  assert.equal(f.rows.hidden, true);
  const rows = [...f.rows.querySelectorAll('.plan-check-row')];
  assert.equal(rows.length, 5);
  assert.equal(rows.filter((r) => r.classList.contains('ok')).length, 4);
  const bad = rows.find((r) => !r.classList.contains('ok'));
  assert.ok(bad.querySelector('.plan-check-mark svg'), 'the x icon (icons.mjs), not a glyph');
  assert.equal(bad.querySelector('.plan-check-mark').textContent, '');
  assert.equal(bad.querySelector('.plan-check-mark').getAttribute('aria-label'), 'unmet');
  assert.equal(bad.querySelector('.plan-check-detail').textContent, '1 path not found');
  assert.equal(rows[0].querySelector('.plan-check-detail'), null, 'a met row carries no detail');
  assert.equal(buildCheckFold(doc, CHECK, 'Outline').line.textContent.replace('›', ''), 'Outline 4/5 · 1 to fix');
});

test('update() repaints in place and an open fold stays open', () => {
  const f = buildCheckFold(doc, CHECK);
  f.line.click();
  assert.equal(f.rows.hidden, false);
  f.update({ passed: 5, total: 5, ok: true, items: CHECK.items.map((it) => ({ ...it, pass: true })) });
  assert.equal(f.rows.hidden, false);
  assert.equal(f.line.querySelector('.plan-fold-text').textContent, 'Shape 5/5');
  assert.equal(f.rows.querySelectorAll('.plan-check-row.ok').length, 5);
});

test('buildCheckRows: nothing for a check without items', () => {
  assert.deepEqual(buildCheckRows(doc, null), []);
  assert.deepEqual(buildCheckRows(doc, { items: 'x' }), []);
});

test('buildCheckFold with no opts matches today; opts.text, rows and open replace them; update keeps it open', () => {
  const html = (f) => f.line.outerHTML + f.rows.outerHTML;
  assert.equal(html(buildCheckFold(doc, CHECK, 'Shape', {})), html(buildCheckFold(doc, CHECK)));
  const closed = buildCheckFold(doc, CHECK, 'Shape', { text: () => 'x' });
  assert.deepEqual([closed.line.querySelector('.plan-fold-text').textContent, closed.line.getAttribute('aria-expanded'), closed.rows.hidden], ['x', 'false', true]);
  assert.equal(closed.rows.querySelectorAll('.plan-check-row').length, 5, 'no opts.rows: the rows of the check');
  const opts = { text: (c) => `${c.items.length} things`, rows: (d, c) => [d.createElement('dl'), ...c.items.slice(0, 1).map(() => d.createElement('p'))], open: true };
  const f = buildCheckFold(doc, CHECK, 'Shape', opts);
  assert.equal(f.line.querySelector('.plan-fold-text').textContent, '5 things');
  assert.deepEqual([...f.rows.children].map((e) => e.tagName), ['DL', 'P']);
  assert.deepEqual([f.line.getAttribute('aria-expanded'), f.rows.hidden], ['true', false]);
  f.update({ items: [] });
  assert.equal(f.line.querySelector('.plan-fold-text').textContent, '0 things');
  assert.deepEqual([...f.rows.children].map((e) => e.tagName), ['DL']);
  assert.deepEqual([f.line.getAttribute('aria-expanded'), f.rows.hidden], ['true', false], 'update keeps it open');
  f.line.click();
  assert.deepEqual([f.line.getAttribute('aria-expanded'), f.rows.hidden], ['false', true], 'an open fold still closes');
});

test('buildCheckRows: tip sets the row title and an sr-only id; no tip leaves the markup unchanged', () => {
  const [row] = buildCheckRows(doc, { items: [{ id: 'R-po-1', label: 'Export', pass: true, tip: 'R-po-1' }] });
  assert.equal(row.title, 'R-po-1');
  assert.equal(row.querySelector('.sr-only').textContent, 'R-po-1');
  assert.equal(row.querySelector('.plan-check-label').textContent, 'Export');
  assert.equal(row.querySelector('.sr-only').compareDocumentPosition(row.querySelector('.plan-check-label')) & 4, 4, 'the id is read before the label');
  assert.equal(row.querySelectorAll(':is(button, [tabindex])').length, 0, 'no tab stop');
  const [bare] = buildCheckRows(doc, { items: [{ id: 'R-po-1', label: 'Export', pass: true }] });
  assert.equal(bare.outerHTML.includes('sr-only'), false);
  assert.equal(bare.hasAttribute('title'), false);
  assert.deepEqual([...bare.children].map((e) => e.className), ['plan-check-mark', 'plan-check-label']);
});

test('swapOpen: onClose runs before the button takes focus; without it Cancel behaves as today', () => {
  const rig = (onClose) => {
    const b = doc.createElement('button'); const region = doc.createElement('div'); region.hidden = true;
    const cancel = doc.createElement('button');
    const foot = doc.createElement('div'); foot.appendChild(b);
    doc.body.append(foot, region, cancel);
    swapOpen(b, region, cancel, () => { if (onClose) foot.hidden = true; }, onClose && (() => onClose(foot)));
    return { b, region, cancel, foot };
  };
  const order = [];
  const r = rig((foot) => { order.push('close'); foot.hidden = false; });
  r.b.addEventListener('focus', () => order.push(`focus foot-hidden=${r.foot.hidden} region-hidden=${r.region.hidden}`));
  r.b.click();
  assert.deepEqual([r.region.hidden, r.b.hidden, r.b.getAttribute('aria-expanded')], [false, true, 'true']);
  r.cancel.click();
  assert.deepEqual(order, ['close', 'focus foot-hidden=false region-hidden=true']);
  const plain = rig();
  plain.b.click();
  plain.cancel.click();
  assert.deepEqual([plain.region.hidden, plain.b.hidden, plain.b.getAttribute('aria-expanded'), doc.activeElement === plain.b], [true, false, 'false', true]);
});

test('fold() toggles the region and aria-expanded, and calls onOpen only on open', () => {
  const b = doc.createElement('button');
  const region = doc.createElement('div'); region.hidden = true;
  let opened = 0;
  fold(b, region, () => { opened += 1; });
  assert.equal(b.getAttribute('aria-expanded'), 'false');
  b.click();
  assert.equal(region.hidden, false);
  assert.equal(b.getAttribute('aria-expanded'), 'true');
  b.click();
  assert.equal(region.hidden, true);
  assert.equal(b.getAttribute('aria-expanded'), 'false');
  assert.equal(opened, 1);
});

// ---- the scan: ui/public .mjs/.js only, comments stripped
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(mjs|js)$/.test(name)) out.push(p);
  }
  return out;
}
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const FILES = walk(join(ROOT, 'ui/public')).map((p) => ({ rel: relative(ROOT, p).split('\\').join('/'), src: strip(readFileSync(p, 'utf8')) }));
const hits = (re, files = FILES) => files.filter((f) => re.test(f.src)).map((f) => f.rel);

test('scan: plan-check-row is drawn only by ui/public/ask/check-row.mjs', () => {
  assert.deepEqual(hits(/plan-check-row/), ['ui/public/ask/check-row.mjs']);
});

test('scan: under ui/public/ask/ fold() is defined only in check-row.mjs', () => {
  const shape = FILES.filter((f) => f.rel.startsWith('ui/public/ask/'));
  assert.deepEqual(hits(/function fold\(|const fold = \(/, shape), ['ui/public/ask/check-row.mjs']);
});

test('scan: no held layout, no chip check row, no "Run this plan" anywhere', () => {
  for (const re of [/renderHeld/, /paintChecks/, /buildCheckRow\(/, /Run this plan/]) assert.deepEqual(hits(re), [], String(re));
});

test('scan: the gate-another button is created only in ui/public/ask/gate-card.mjs (the delegate only names it)', () => {
  // D19: question-delegate.mjs keeps its DECISIONS map and Q_BUTTONS, which the run page's one delegate still uses.
  assert.deepEqual(hits(/(?<![.\w-])gate-another\b/), ['ui/public/ask/gate-card.mjs', 'ui/public/question-delegate.mjs']);
});

// Shaper requirements s3 (D10): the ledger's item states. A marked item passes the count; not met keeps its ✕ and
// dropped draws the `none` icon; an item's own ariaLabel names its mark.
test('buildCheckRows: state dropped draws the none icon with aria-label dropped; not-met keeps the ✕; ariaLabel overrides', () => {
  const ledger = { passed: 3, total: 4, items: [
    { id: 'R-po-1', label: 'R-po-1 · Export', pass: true, ariaLabel: 'met' },
    { id: 'R-sec-2', label: 'R-sec-2 · Sign · moved to Run 5', pass: true, state: 'not-met', ariaLabel: 'not met' },
    { id: 'R-ux-1', label: 'R-ux-1 · Dark theme · out of budget', pass: true, state: 'dropped', ariaLabel: 'dropped' },
    { id: 'R-ops-1', label: 'R-ops-1 · Alert', pass: false, ariaLabel: 'not marked', detail: 'covered by the diff' },
  ] };
  const rows = buildCheckRows(doc, ledger);
  const mark = (r) => r.querySelector('.plan-check-mark');
  assert.deepEqual(rows.map((r) => mark(r).getAttribute('aria-label')), ['met', 'not met', 'dropped', 'not marked']);
  assert.deepEqual(rows.map((r) => r.classList.contains('ok')), [true, false, false, false]);
  assert.equal(mark(rows[2]).innerHTML.includes('stroke-dasharray'), true, 'the none icon');
  assert.equal(mark(rows[1]).innerHTML, mark(rows[3]).innerHTML, 'not met draws the same ✕ as unmarked');
  assert.equal(rows[1].querySelector('.plan-check-detail'), null, 'a marked row carries no detail');
  assert.equal(rows[3].querySelector('.plan-check-detail').textContent, 'covered by the diff');
  assert.equal(buildCheckFold(doc, ledger, 'Requirements').line.textContent.replace('›', ''), 'Requirements 3/4 · 1 to fix');
});

// Small runs B3 (D19): a row's `note` (its example) shows on a passing row too; the screen reader then hears the id only.
test('buildCheckRows note: shown on a passing row; .sr-only is the id only; without note the rows are unchanged', () => {
  const [row] = buildCheckRows(doc, { items: [{ id: 'R-po-1', label: 'Export runs', pass: true, note: 'e.g. Ana exports 3 runs', tip: 'R-po-1 · e.g. Ana exports 3 runs' }] });
  assert.equal(row.querySelector('.plan-check-detail').textContent, 'e.g. Ana exports 3 runs');
  assert.equal(row.querySelector('.sr-only').textContent, 'R-po-1');
  assert.equal(row.title, 'R-po-1 · e.g. Ana exports 3 runs');
  const plain = { id: 'R-po-1', label: 'Export runs', pass: true, detail: 'ignored on a pass', tip: 'R-po-1' };
  const [a] = buildCheckRows(doc, { items: [plain] });
  assert.equal(a.querySelector('.plan-check-detail'), null);
  assert.equal(a.querySelector('.sr-only').textContent, 'R-po-1');
  const [q] = buildCheckRows(doc, { items: [{ id: 'R-sec-1', label: 'x', pass: true, note: 'in question: the decision above', mark: '?' }] });
  assert.equal(q.querySelector('.plan-check-mark').textContent, '?');
});

test('a row item with an `action` ends with that button; a row without one is unchanged', () => {
  const action = doc.createElement('button');
  action.textContent = 'Ask the role to confirm';
  const [withAction, plain] = buildCheckRows(doc, { items: [{ ...item('a', false, 'why'), action }, item('b', false, 'why')] });
  assert.equal(withAction.lastElementChild, action);
  const [ref] = buildCheckRows(doc, { items: [item('b', false, 'why')] });
  assert.equal(plain.outerHTML, ref.outerHTML);
  assert.equal(plain.querySelector('button'), null);
});

test('checkMark wait: the box holds one wrapped dev status dot (the grey waiting ring), no own ring and no text', async () => {
  const { checkMark } = await import('../ui/public/ask/check-row.mjs');
  const mark = checkMark(doc, 'wait');
  assert.ok(mark.matches('.plan-check-mark.is-wait'));
  assert.equal(mark.children.length, 1);
  assert.ok(mark.firstElementChild.matches('span.status-dot.is-grey-ring'));
  assert.equal(mark.firstElementChild.dataset.state, 'waiting');
  assert.equal(mark.textContent, '');
});

// Shaper ask screens, slice 7: a Guide row's mark is an image with a name (`open`, `covered`).
test('buildCheckRows markRole: the mark takes it as its role; an item without one has no role and is unchanged', () => {
  const [gap, covered, plain] = buildCheckRows(doc, { items: [
    { id: 'who', label: 'Who is it for', pass: false, mark: 'wait', markRole: 'img', ariaLabel: 'open' },
    { id: 'what', label: 'What they get', pass: true, markRole: 'img', ariaLabel: 'covered' },
    item('c', true),
  ] });
  const mark = (r) => r.querySelector('.plan-check-mark');
  assert.ok(mark(gap).matches('.plan-check-mark.is-wait'));
  assert.deepEqual([mark(gap).getAttribute('role'), mark(gap).getAttribute('aria-label')], ['img', 'open']);
  assert.deepEqual([mark(covered).getAttribute('role'), mark(covered).getAttribute('aria-label')], ['img', 'covered']);
  assert.ok(mark(covered).querySelector('svg'), 'the tick');
  assert.equal(mark(plain).hasAttribute('role'), false, 'every other caller is as before');
  const [ref] = buildCheckRows(doc, { items: [item('c', true)] });
  assert.equal(plain.outerHTML, ref.outerHTML);
});

// The feature page's Requirements rows: their hooks and the run link come from the builder, never from a post-pass.
test('buildCheckRows: data fills the row\'s dataset, without the null and undefined ones', () => {
  const [row, bare] = buildCheckRows(doc, { items: [{ ...item('a', true), data: { key: 'R-po-1', owner: 'run 2', role: null, x: undefined } }, item('a', true)] });
  assert.deepEqual({ ...row.dataset }, { key: 'R-po-1', owner: 'run 2' });
  for (const k of ['key', 'owner']) delete row.dataset[k];
  assert.equal(row.outerHTML, bare.outerHTML, 'without data the row is as before');
});

test('buildCheckRows: noteLead starts the note with a link, then the note', () => {
  const [row] = buildCheckRows(doc, { items: [{ ...item('a', true), idCol: true, note: 'met', noteLead: { text: 'run 2', href: '#running/r2' } }] });
  assert.equal(row.querySelector('.plan-check-detail').outerHTML, '<span class="plan-check-detail"><a class="rd-fact-link" href="#running/r2">run 2</a> · met</span>');
  const [plain] = buildCheckRows(doc, { items: [{ ...item('a', true), idCol: true, note: 'run 2 · met' }] });
  assert.equal(plain.querySelector('.plan-check-detail').outerHTML, '<span class="plan-check-detail">run 2 · met</span>');
});

// ---- Run 12 (the Ship card on one row grid): an optional role icon after the mark ----
const ROLE_ROW = () => ({ id: 'R-comp-4', idCol: true, label: 'The data stays in the EU', pass: false, ariaLabel: 'waiting' });
// A row without `icon`, as buildCheckRows drew it before the field existed (taken before the change).
const ROLE_ROW_HTML = '<div class="plan-check-row"><span class="plan-check-mark" aria-label="waiting"><span class="ic" aria-hidden="true" style="width: 12px; height: 12px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"></path></svg></span></span><span class="plan-check-id">R-comp-4</span><span class="plan-check-text"><span class="plan-check-label">The data stays in the EU</span></span></div>';

test('buildCheckRows icon: the role icon follows the mark, an image named by the role, holding one 14px icon', async () => {
  const { icon } = await import('../ui/public/icons.mjs');
  const [row] = buildCheckRows(doc, { items: [{ ...ROLE_ROW(), icon: { name: 'scale', label: 'Compliance' } }] });
  const el = row.querySelector('.plan-check-mark').nextElementSibling;
  assert.ok(el, 'something follows the mark');
  assert.equal(el.className, 'plan-check-icon');
  assert.deepEqual([el.getAttribute('role'), el.getAttribute('aria-label'), el.getAttribute('title')], ['img', 'Compliance', 'Compliance']);
  assert.equal(el.querySelectorAll('svg').length, 1);
  assert.equal(el.innerHTML, icon(doc, 'scale', 14).outerHTML, 'the 14px icon of icons.mjs');
  assert.equal(el.nextElementSibling.className, 'plan-check-id', 'before the id column');
  assert.equal(row.querySelectorAll(':is(button, [tabindex])').length, 0, 'no tab stop');
});

test('buildCheckRows icon: "" keeps an empty, hidden column', () => {
  const [row] = buildCheckRows(doc, { items: [{ ...ROLE_ROW(), icon: '' }] });
  const el = row.querySelector('.plan-check-mark').nextElementSibling;
  assert.ok(el.matches('span.plan-check-icon[aria-hidden="true"]'), el.outerHTML);
  assert.equal(el.textContent, '');
  assert.equal(el.children.length, 0);
  assert.equal(el.hasAttribute('role'), false);
});

test('buildCheckRows icon: a row without it is byte for byte as before (R-arch-9)', () => {
  const [row] = buildCheckRows(doc, { items: [ROLE_ROW()] });
  assert.equal(row.outerHTML, ROLE_ROW_HTML);
});

// ---- Run 13 (the Requirements tab on the Ship grid): the icon cell as one helper, a note at the row's end, a tooltip
// with no screen-reader copy ----
// A row with a role icon, as buildCheckRows drew it before the icon moved into iconCell (taken before the change).
const ICON_ROW_HTML = '<div class="plan-check-row"><span class="plan-check-mark" aria-label="waiting"><span class="ic" aria-hidden="true" style="width: 12px; height: 12px;"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M7 7l10 10M17 7 7 17"></path></svg></span></span><span class="plan-check-icon" role="img" aria-label="Compliance" title="Compliance"><span class="ic" aria-hidden="true" style="width: 14px; height: 14px;"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 4v16M8 20h8M5 7h14"></path><path d="M5 7l-2.5 6a2.6 2.6 0 0 0 5 0zM19 7l-2.5 6a2.6 2.6 0 0 0 5 0z"></path></svg></span></span><span class="plan-check-id">R-comp-4</span><span class="plan-check-text"><span class="plan-check-label">The data stays in the EU</span></span></div>';

test('s13: an icon item\'s row is byte-identical through iconCell', () => {
  const [row] = buildCheckRows(doc, { items: [{ ...ROLE_ROW(), icon: { name: 'scale', label: 'Compliance' } }] });
  assert.equal(row.outerHTML, ICON_ROW_HTML);
});

test('s13 iconCell: the one helper draws the role icon cell, the empty column for "", and nothing for anything else', async () => {
  const { iconCell } = await import('../ui/public/ask/check-row.mjs');
  assert.equal(typeof iconCell, 'function', 'check-row.mjs exports iconCell');
  const icon = { name: 'scale', label: 'Compliance' };
  const [row] = buildCheckRows(doc, { items: [{ ...ROLE_ROW(), icon }] });
  assert.equal(iconCell(doc, icon).outerHTML, row.querySelector('.plan-check-icon').outerHTML, 'the row\'s own cell');
  const [empty] = buildCheckRows(doc, { items: [{ ...ROLE_ROW(), icon: '' }] });
  assert.equal(iconCell(doc, '').outerHTML, empty.querySelector('.plan-check-icon').outerHTML);
  for (const none of [undefined, null, {}]) assert.equal(iconCell(doc, none), null, JSON.stringify(none));
});

test('s13: noteEnd puts the note, link first, as the row\'s last child', () => {
  const lead = { text: 'run 4', href: '#running/r4' };
  const items = [
    { ...ROLE_ROW(), icon: '', noteEnd: true, note: 'met', noteLead: lead },
    { id: 'R-comp-4', label: 'The data stays in the EU', pass: true, textWrap: true, icon: '', noteEnd: true, note: 'met', noteLead: lead },
    { ...ROLE_ROW(), icon: '', noteEnd: true, note: 'waiting for you to confirm' },
  ];
  const [tech, plain, bare] = buildCheckRows(doc, { items });
  for (const [row, name] of [[tech, 'with an id column'], [plain, 'without one'], [bare, 'with no link']]) {
    const note = row.querySelector('.plan-check-detail');
    assert.ok(note, `${name}: a note`);
    assert.equal(note.parentElement, row, `${name}: a direct child of the row, outside .plan-check-text`);
    assert.equal(row.lastElementChild, note, `${name}: the last child`);
    assert.equal(note.previousElementSibling.className, 'plan-check-text', `${name}: right after the text`);
    assert.equal(row.querySelectorAll('.plan-check-detail').length, 1, `${name}: drawn once`);
  }
  for (const row of [tech, plain]) {
    const a = row.querySelector('.plan-check-detail').firstElementChild;
    assert.ok(a.matches('a.rd-fact-link'), a.outerHTML);
    assert.deepEqual([a.textContent, a.getAttribute('href')], ['run 4', '#running/r4']);
    // The joint between the link and the word is the Requirements tab's contract (test/ui-shape-feature-view.test.mjs).
    assert.match(row.querySelector('.plan-check-detail').textContent, /^run 4\s*(?:·\s*)?met$/);
  }
  assert.equal(bare.querySelector('.plan-check-detail').textContent, 'waiting for you to confirm');
});

test('s13: quietTip sets the title and adds no sr-only copy', () => {
  const item0 = { id: 'R-po-1', label: 'People see it', pass: true, textWrap: true, tip: 'People see it · run 1 · met' };
  const [loud, quiet] = buildCheckRows(doc, { items: [item0, { ...item0, quietTip: true }] });
  assert.equal(loud.querySelector('.sr-only').textContent, item0.tip, 'without it the sr-only copy stays');
  assert.equal(quiet.title, item0.tip);
  assert.equal(quiet.querySelectorAll('.sr-only').length, 0);
});
