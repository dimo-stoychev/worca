// test/ui-status-ring.test.mjs — the status ring's painter (ui/public/status-ring.mjs): one drawing per form of
// src/shared/run-ring.mjs, the arc's length from the fill, a name for screen readers, and a repaint that keeps its nodes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderStatusRing, paintStatusRing, ringDash } from '../ui/public/status-ring.mjs';
import { RING_FORMS } from '../src/shared/run-ring.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const ring = (form, over = {}) => ({ form, fraction: 0, pulse: false, label: form, ...over });

test('ringDash: the arc of a fill on the r=6 circle, its round ends inside the fill', () => {
  // The lengths the design draws: 12.5%, 37.5%, 56.25%, 62.5% and 87.5% of 2π·6, less the two round ends (2.5).
  assert.equal(ringDash(0.125), '2.21 37.70');
  assert.equal(ringDash(0.375), '11.64 37.70');
  assert.equal(ringDash(0.5625), '18.71 37.70');
  assert.equal(ringDash(0.625), '21.06 37.70');
  assert.equal(ringDash(0.875), '30.49 37.70');
  assert.equal(ringDash(0), '0.00 37.70', 'nothing finished: the round end alone, a dot at the top');
  assert.equal(ringDash(2), ringDash(1));
  assert.equal(ringDash(NaN), '0.00 37.70');
});

test('a working ring: a track and a peach arc from the top, pulsing, named for a screen reader', () => {
  const el = renderStatusRing(doc, ring('working', { fraction: 0.5625, pulse: true, label: 'Working, 56% of its steps done' }));
  assert.equal(el.tagName, 'SPAN');
  assert.equal(el.className, 'status-ring is-working is-pulse');
  assert.equal(el.dataset.form, 'working');
  assert.equal(el.getAttribute('role'), 'img');
  assert.equal(el.getAttribute('aria-label'), 'Working, 56% of its steps done');
  assert.equal(el.title, 'Working, 56% of its steps done');
  const svg = el.querySelector('svg');
  assert.equal(svg.getAttribute('viewBox'), '0 0 16 16');
  assert.equal(svg.getAttribute('aria-hidden'), 'true');
  assert.ok(svg.querySelector('circle.ring-track'));
  const arc = svg.querySelector('circle.ring-arc');
  assert.equal(arc.getAttribute('stroke-dasharray'), '18.71 37.70');
  assert.equal(arc.getAttribute('transform'), 'rotate(-90 8 8)', 'it starts at the top');
});

test('every form has its own drawing', () => {
  const marks = {
    starting: ['circle.ring-track', 'circle.ring-mark'],
    working: ['circle.ring-track', 'circle.ring-arc'],
    paused: ['circle.ring-track', 'circle.ring-arc', 'rect.ring-mark + rect.ring-mark'],
    stopped: ['circle.ring-track', 'circle.ring-arc', 'rect.ring-mark'],
    waiting: ['circle.ring-dash'],
    finished: ['circle.ring-full', '.ring-glyph path'],
    'in-review': ['.ring-glyph circle', '.ring-glyph path'],
    merged: ['.ring-glyph circle', '.ring-glyph path'],
  };
  assert.deepEqual(Object.keys(marks), [...RING_FORMS], 'one drawing per form of the model');
  for (const [form, sels] of Object.entries(marks)) {
    const el = renderStatusRing(doc, ring(form, { fraction: 0.5 }));
    assert.equal(el.className, `status-ring is-${form}`, form);
    for (const sel of sels) assert.ok(el.querySelector(sel), `${form}: ${sel}`);
    assert.equal(!!el.querySelector('.ring-arc'), ['working', 'paused', 'stopped'].includes(form), `${form}: an arc only where the run is under way`);
  }
  // In review and Merged are the pull request's glyphs, with no ring around them.
  assert.equal(renderStatusRing(doc, ring('in-review')).querySelector('.ring-track, .ring-full'), null);
  assert.equal(renderStatusRing(doc, ring('merged')).querySelector('.ring-track, .ring-full'), null);
});

test('a repaint moves the arc in place and redraws only when the form changes', () => {
  const el = renderStatusRing(doc, ring('working', { fraction: 0.125, pulse: true, label: 'Working, 13% of its steps done' }));
  const arc = el.querySelector('.ring-arc');
  paintStatusRing(el, ring('working', { fraction: 0.625, pulse: true, label: 'Working, 63% of its steps done' }));
  assert.equal(el.querySelector('.ring-arc'), arc, 'the same node, so its length can glide');
  assert.equal(arc.getAttribute('stroke-dasharray'), '21.06 37.70');
  assert.equal(el.getAttribute('aria-label'), 'Working, 63% of its steps done');
  paintStatusRing(el, ring('finished', { fraction: 1, label: 'Finished' }));
  assert.equal(el.className, 'status-ring is-finished');
  assert.equal(el.querySelector('.ring-arc'), null);
  assert.ok(el.querySelector('.ring-full'));
  // A paused or stopped run with nothing known to be finished draws no arc (its round end alone would be a stray dot);
  // a working one keeps that dot at the top.
  const arcOf = (form, fraction) => renderStatusRing(doc, ring(form, { fraction })).querySelector('.ring-arc');
  assert.equal(arcOf('paused', 0).getAttribute('visibility'), 'hidden');
  assert.equal(arcOf('stopped', 0).getAttribute('visibility'), 'hidden');
  assert.equal(arcOf('stopped', 0.5).hasAttribute('visibility'), false);
  assert.equal(arcOf('working', 0).hasAttribute('visibility'), false);
  const back = renderStatusRing(doc, ring('paused', { fraction: 0 }));
  paintStatusRing(back, ring('paused', { fraction: 0.375 }));
  assert.equal(back.querySelector('.ring-arc').hasAttribute('visibility'), false, 'it shows again once something finished');
  // Nothing to paint: the element is left as it is.
  paintStatusRing(el, null);
  assert.equal(el.className, 'status-ring is-finished');
  assert.doesNotThrow(() => paintStatusRing(null, ring('working')));
});

test('the stylesheet colours every form from tokens and stops the motion when asked to', () => {
  const css = readStyleCss();
  for (const form of RING_FORMS) assert.ok(css.includes(`.status-ring.is-${form}`), `a rule for ${form}`);
  assert.match(css, /\.status-ring\.is-working \.ring-arc\{stroke:var\(--peach\);\}/);
  // The finished ring is a thin line (1.5 of 16), drawn a little wider (r 6.5) so its outer edge is the other rings'.
  assert.match(css, /\.status-ring\.is-finished \.ring-full\{stroke:var\(--green\);stroke-width:1\.5;\}/);
  assert.equal(renderStatusRing(doc, ring('finished', { fraction: 1 })).querySelector('.ring-full').getAttribute('r'), '6.5');
  assert.match(css, /\.status-ring\.is-pulse\{animation:ring-pulse /);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\{\.status-ring\.is-pulse\{animation:none;\}\.status-ring \.ring-arc\{transition:none;\}\}/);
});
