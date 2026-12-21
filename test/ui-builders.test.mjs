// test/ui-builders.test.mjs — the library's builders (ui/public/button.mjs, badge.mjs, field.mjs): each exports the frozen
// vocabulary it accepts and it equals the registry's (tools/kit/registry.mjs; the builders ship in ui/public and cannot
// import it), an unknown value throws a RangeError that names the allowed ones, text goes in as textContent, and `hook`
// takes layout classes only. jsdom, because the builders make DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { COMPONENTS } from '../tools/kit/registry.mjs';
import { makeButton, BUTTON_OPTIONS, BUTTON_CLASSES } from '../ui/public/button.mjs';
import { makeBadge, BADGE_OPTIONS, BADGE_CLASSES } from '../ui/public/badge.mjs';
import { makeField, FIELD_OPTIONS, FIELD_CLASSES } from '../ui/public/field.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const component = (id) => COMPONENTS.find((c) => c.id === id);
const names = (list) => list.map((e) => e.name);
const classesOf = (c) => [...c.base, ...c.parts, ...['variants', 'sizes', 'shapes', 'tones', 'states'].flatMap((g) => c[g].map((e) => e.class).filter(Boolean))].sort();
const HOSTILE = '<img src=x onerror=alert(1)>';

// ---- vocabulary equals the registry (D2) -------------------------------------------------------------------------
test('the vocabularies are frozen and equal the registry', () => {
  const button = component('button'); const badge = component('badge'); const field = component('field');
  assert.ok(Object.isFrozen(BUTTON_OPTIONS) && Object.isFrozen(BADGE_OPTIONS) && Object.isFrozen(FIELD_OPTIONS));
  for (const o of [BUTTON_OPTIONS, BADGE_OPTIONS, FIELD_OPTIONS]) for (const list of Object.values(o)) assert.ok(Object.isFrozen(list));
  assert.deepEqual({ ...BUTTON_OPTIONS }, { variant: names(button.variants), size: names(button.sizes), shape: names(button.shapes), tone: names(button.tones) });
  assert.deepEqual({ ...BADGE_OPTIONS }, { tone: names(badge.tones) });
  assert.deepEqual({ ...FIELD_OPTIONS }, { kind: ['text', 'number', 'select', 'textarea'], size: names(field.sizes) });
});

test('the classes a hook may not name are the component\'s own, as the registry lists them', () => {
  assert.deepEqual([...BUTTON_CLASSES].sort(), classesOf(component('button')));
  assert.deepEqual([...BADGE_CLASSES].sort(), classesOf(component('badge')));
  assert.deepEqual([...FIELD_CLASSES].sort(), classesOf(component('field')));
});

test('the registry names the three builders', () => {
  assert.deepEqual(component('button').builder, { file: 'button.mjs', export: 'makeButton' });
  assert.deepEqual(component('badge').builder, { file: 'badge.mjs', export: 'makeBadge' });
  assert.deepEqual(component('field').builder, { file: 'field.mjs', export: 'makeField' });
});

// ---- button ------------------------------------------------------------------------------------------------------
test('makeButton: the default is the secondary 32px button with its label in its own span', () => {
  const b = makeButton(doc, { label: 'Save' });
  assert.equal(b.tagName, 'BUTTON');
  assert.equal(b.type, 'button');
  assert.equal(b.className, 'btn');
  assert.equal(b.children.length, 1);
  assert.equal(b.firstElementChild.tagName, 'SPAN');
  assert.equal(b.firstElementChild.textContent, 'Save');
});

test('makeButton: every variant, size, shape and tone maps to its class', () => {
  const cls = (o) => makeButton(doc, { label: 'x', ...o }).className.split(' ');
  assert.ok(cls({ variant: 'primary' }).includes('btn-primary'));
  assert.ok(cls({ variant: 'quiet' }).includes('btn-quiet'));
  assert.ok(cls({ variant: 'danger' }).includes('btn-danger'));
  assert.deepEqual(cls({ variant: 'secondary', size: 'medium', shape: 'rect', tone: 'neutral' }), ['btn']);
  assert.ok(cls({ size: 'small' }).includes('btn-sm'));
  assert.ok(cls({ size: 'large' }).includes('btn-lg'));
  assert.ok(cls({ shape: 'block' }).includes('btn-block'));
  assert.ok(cls({ shape: 'pill' }).includes('btn-pill'));
  assert.ok(cls({ tone: 'soft' }).includes('btn-soft'));
  assert.ok(cls({ tone: 'accent', variant: 'primary' }).includes('btn-accent'));
});

test('makeButton: danger is the red text of a quiet button, and only of that', () => {
  assert.deepEqual(makeButton(doc, { label: 'x', variant: 'quiet', danger: true }).className.split(' '), ['btn', 'btn-quiet', 'is-danger']);
  assert.throws(() => makeButton(doc, { label: 'x', danger: true }), /danger/);
  assert.throws(() => makeButton(doc, { label: 'x', variant: 'danger', danger: true }), /danger/);
  assert.throws(() => makeButton(doc, { label: 'x', hook: 'is-danger' }), /library class/);
});

test('makeButton: shape may be a list; a pill has no padding step', () => {
  const cls = (shape) => makeButton(doc, { label: 'x', shape }).className.split(' ');
  assert.deepEqual(cls('pill'), ['btn', 'btn-pill']);
  assert.deepEqual(cls(['pill', 'icon']), ['btn', 'btn-pill', 'btn-icon']);
  assert.throws(() => cls('pill-snug'), RangeError);
  assert.throws(() => cls('pill-wide'), RangeError);
});

test('makeButton: a pill replaces the size', () => {
  assert.throws(() => makeButton(doc, { label: 'x', shape: 'pill', size: 'small' }), /pill.*size/);
  assert.doesNotThrow(() => makeButton(doc, { label: 'x', shape: 'pill', size: 'medium' }));
});

test('makeButton: an unknown value throws a RangeError that lists the allowed ones', () => {
  for (const [key, bad] of [['variant', 'loud'], ['size', 'huge'], ['shape', 'blob'], ['tone', 'neon']]) {
    assert.throws(() => makeButton(doc, { label: 'x', [key]: bad }), (e) => e instanceof RangeError
      && e.message.startsWith(`button: unknown ${key} "${bad}" (`) && BUTTON_OPTIONS[key].every((v) => e.message.includes(v)), key);
  }
  assert.throws(() => makeButton(doc, { label: 'x', shape: ['pill', 'blob'] }), /unknown shape "blob"/);
});

test('makeButton: textContent only', () => {
  const b = makeButton(doc, { label: HOSTILE, ariaLabel: HOSTILE, data: { x: HOSTILE } });
  assert.equal(b.querySelector('img'), null);
  assert.equal(b.firstElementChild.textContent, HOSTILE);
  assert.equal(b.getAttribute('aria-label'), HOSTILE);
  assert.equal(b.dataset.x, HOSTILE);
});

test('makeButton: an icon-only button needs an ariaLabel and is square', () => {
  assert.throws(() => makeButton(doc, { icon: 'copy' }), /aria/i);
  const b = makeButton(doc, { icon: 'copy', ariaLabel: 'Copy' });
  assert.ok(b.classList.contains('btn-icon'));
  assert.equal(b.getAttribute('aria-label'), 'Copy');
  assert.equal(b.querySelector('.ic svg') !== null, true);
  assert.equal(b.querySelector('span:not(.ic)'), null);
  assert.throws(() => makeButton(doc, {}), /label or an icon/);
});

test('makeButton: an icon leads the label', () => {
  const b = makeButton(doc, { label: 'Run', icon: 'run-start' });
  assert.ok(b.firstElementChild.classList.contains('ic'));
  assert.equal(b.lastElementChild.textContent, 'Run');
  assert.ok(!b.classList.contains('btn-icon'));
});

test('makeButton: href makes a link; pressed, disabled, data and onClick', () => {
  const a = makeButton(doc, { label: 'Open', href: '#runs', variant: 'quiet' });
  assert.equal(a.tagName, 'A');
  assert.equal(a.getAttribute('href'), '#runs');
  assert.equal(a.getAttribute('type'), null);
  const off = makeButton(doc, { label: 'Open', href: '#runs', disabled: true });
  assert.equal(off.getAttribute('aria-disabled'), 'true');
  assert.equal(off.getAttribute('tabindex'), '-1');
  const p = makeButton(doc, { label: 'x', pressed: true });
  assert.equal(p.getAttribute('aria-pressed'), 'true');
  assert.equal(makeButton(doc, { label: 'x', pressed: false }).getAttribute('aria-pressed'), 'false');
  assert.equal(makeButton(doc, { label: 'x' }).hasAttribute('aria-pressed'), false);
  assert.equal(makeButton(doc, { label: 'x', disabled: true }).disabled, true);
  let n = 0;
  makeButton(doc, { label: 'x', onClick: () => { n += 1; } }).click();
  assert.equal(n, 1);
});

test('makeButton: hook takes layout classes and refuses a library class', () => {
  const b = makeButton(doc, { label: 'x', hook: 'sx-row run-head-actions' });
  assert.deepEqual(b.className.split(' '), ['btn', 'sx-row', 'run-head-actions']);
  assert.deepEqual(makeButton(doc, { label: 'x', hook: ['a', 'b'] }).className.split(' '), ['btn', 'a', 'b']);
  for (const lib of ['btn-primary', 'btn-sm', 'btn', 'btn-pill', 'is-busy', 'btn-soft']) {
    assert.throws(() => makeButton(doc, { label: 'x', hook: `ok ${lib}` }), (e) => e instanceof RangeError && e.message.includes(`"${lib}"`), lib);
  }
});

// ---- badge -------------------------------------------------------------------------------------------------------
test('makeBadge: a span.badge with a tone, strong ink, a title and a hook', () => {
  const b = makeBadge(doc, { label: 'Done', tone: 'green', strong: true, title: 'All good', hook: 'row-state' });
  assert.equal(b.tagName, 'SPAN');
  assert.deepEqual(b.className.split(' '), ['badge', 'green', 'is-strong', 'row-state']);
  assert.equal(b.textContent, 'Done');
  assert.equal(b.title, 'All good');
  assert.equal(makeBadge(doc, { label: 'Idle' }).className, 'badge');
  assert.equal(makeBadge(doc, { label: 0 }).textContent, '0');
});

test('makeBadge: every tone of the registry is accepted, others throw', () => {
  for (const tone of BADGE_OPTIONS.tone) assert.ok(makeBadge(doc, { label: 'x', tone }).classList.contains(tone), tone);
  assert.throws(() => makeBadge(doc, { label: 'x', tone: 'neon' }), (e) => e instanceof RangeError
    && e.message.startsWith('badge: unknown tone "neon" (') && BADGE_OPTIONS.tone.every((v) => e.message.includes(v)));
  assert.throws(() => makeBadge(doc, {}), /label/);
});

test('makeBadge: textContent only; hook refuses a library class', () => {
  const b = makeBadge(doc, { label: HOSTILE, title: HOSTILE });
  assert.equal(b.querySelector('img'), null);
  assert.equal(b.textContent, HOSTILE);
  for (const lib of ['badge', 'green', 'is-strong', 'chip', 'beta-badge']) {
    assert.throws(() => makeBadge(doc, { label: 'x', hook: lib }), (e) => e instanceof RangeError && e.message.includes(`"${lib}"`), lib);
  }
});

// ---- field -------------------------------------------------------------------------------------------------------
test('makeField: text, number and textarea', () => {
  const t = makeField(doc, { kind: 'text', label: 'Name', value: 'abc', hint: 'Shown in lists' });
  assert.equal(t.row.tagName, 'DIV');
  assert.ok(t.row.classList.contains('field'));
  assert.equal(t.input.tagName, 'INPUT');
  assert.equal(t.input.type, 'text');
  assert.equal(t.input.className, 'input');
  assert.equal(t.input.value, 'abc');
  const label = t.row.querySelector('label');
  assert.equal(label.textContent, 'Name');
  assert.equal(label.htmlFor, t.input.id);
  assert.ok(t.input.id);
  const hint = t.row.querySelector('.hint');
  assert.equal(hint.textContent, 'Shown in lists');
  assert.ok(t.input.getAttribute('aria-describedby').split(' ').includes(hint.id));
  const n = makeField(doc, { kind: 'number', label: 'Count', value: 3 });
  assert.equal(n.input.type, 'number');
  assert.equal(n.input.value, '3');
  const ta = makeField(doc, { kind: 'textarea', label: 'Notes', value: 'x\ny' });
  assert.equal(ta.input.tagName, 'TEXTAREA');
  assert.equal(ta.input.className, 'textarea');
  assert.equal(ta.input.value, 'x\ny');
});

test('makeField: a select wraps in .select-wrap and takes strings or { value, label } options', () => {
  const s = makeField(doc, { kind: 'select', label: 'Mode', options: ['a', { value: 'b', label: 'Bee' }], value: 'b' });
  assert.equal(s.input.tagName, 'SELECT');
  assert.equal(s.input.className, 'select');
  assert.equal(s.input.parentElement.className, 'select-wrap');
  assert.deepEqual([...s.input.options].map((o) => [o.value, o.textContent]), [['a', 'a'], ['b', 'Bee']]);
  assert.equal(s.input.value, 'b');
});

test('makeField: sizes', () => {
  assert.ok(makeField(doc, { kind: 'text', label: 'x', size: 'small-input' }).input.classList.contains('input-sm'));
  assert.ok(makeField(doc, { kind: 'textarea', label: 'x', size: 'small-input' }).input.classList.contains('input-sm'));
  assert.ok(makeField(doc, { kind: 'select', label: 'x', options: [], size: 'small-select' }).input.classList.contains('select-sm'));
  assert.throws(() => makeField(doc, { kind: 'select', label: 'x', options: [], size: 'small-input' }), RangeError);
  assert.throws(() => makeField(doc, { kind: 'text', label: 'x', size: 'small-select' }), RangeError);
});

test('makeField: unknown values throw a RangeError that lists the allowed ones', () => {
  assert.throws(() => makeField(doc, { kind: 'date', label: 'x' }), (e) => e instanceof RangeError
    && e.message.startsWith('field: unknown kind "date" (') && FIELD_OPTIONS.kind.every((v) => e.message.includes(v)));
  assert.throws(() => makeField(doc, { kind: 'text', label: 'x', size: 'tiny' }), /field: unknown size "tiny" \(/);
  assert.throws(() => makeField(doc, { kind: 'text' }), /label or an ariaLabel/);
  assert.doesNotThrow(() => makeField(doc, { kind: 'text', ariaLabel: 'Search' }));
});

test('makeField: ariaLabel, data, textContent only', () => {
  const f = makeField(doc, { kind: 'text', ariaLabel: HOSTILE, data: { k: HOSTILE }, hint: HOSTILE, value: HOSTILE });
  assert.equal(f.input.getAttribute('aria-label'), HOSTILE);
  assert.equal(f.input.dataset.k, HOSTILE);
  assert.equal(f.row.querySelector('img'), null);
  assert.equal(f.row.querySelector('.hint').textContent, HOSTILE);
  assert.equal(f.input.value, HOSTILE);
  assert.equal(f.row.querySelector('label'), null);
  const l = makeField(doc, { kind: 'text', label: HOSTILE });
  assert.equal(l.row.querySelector('img'), null);
});

test('makeField: setHint sets, replaces and removes the hint', () => {
  const f = makeField(doc, { kind: 'text', label: 'x' });
  assert.equal(f.row.querySelector('.hint'), null);
  f.setHint('first');
  assert.equal(f.row.querySelectorAll('.hint').length, 1);
  f.setHint('second');
  assert.equal(f.row.querySelectorAll('.hint').length, 1);
  assert.equal(f.row.querySelector('.hint').textContent, 'second');
  assert.ok(f.input.getAttribute('aria-describedby').includes(f.row.querySelector('.hint').id));
  f.setHint('');
  assert.equal(f.row.querySelector('.hint'), null);
  assert.equal(f.input.hasAttribute('aria-describedby'), false);
});

test('makeField: hook goes on the row and refuses a library class', () => {
  const f = makeField(doc, { kind: 'text', label: 'x', hook: 'sx-name' });
  assert.deepEqual(f.row.className.split(' '), ['field', 'sx-name']);
  for (const lib of ['input', 'select', 'textarea', 'input-sm', 'select-wrap', 'field-invalid']) {
    assert.throws(() => makeField(doc, { kind: 'text', label: 'x', hook: lib }), (e) => e instanceof RangeError && e.message.includes(`"${lib}"`), lib);
  }
});

test('makeField: two fields get distinct ids', () => {
  const a = makeField(doc, { kind: 'text', label: 'a' }); const b = makeField(doc, { kind: 'text', label: 'b' });
  assert.notEqual(a.input.id, b.input.id);
});
