// test/ui-run-line.test.mjs — the run page's one-line status bar painter (ui/public/run-line.mjs, run page restyle
// plan 1, slice 4): the geometry (C13), the skeleton and its values (C12, C14), the class table and the motion (C15),
// the width, narrowness and fonts, the line cache, and what a screen reader reads (C16). The painter alone, in its own
// JSDOM (frames run: pretendToBeVisual), no app boot. Layout and motion a browser draws are proved by
// tools/verify-run-line-cdp.mjs (npm run verify:run-line).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { runLine } from '../src/shared/run-line.mjs';
import { cssRules } from './helpers/css-rules.mjs';
import { pipeline, at, moment, chain, ledger, shipped, fixerFirst } from './helpers/run-line-fixtures.mjs';

// Loaded per test, so each test reports a missing module itself.
const painter = () => import('../ui/public/run-line.mjs');

const nine = (v, n) => Array.from({ length: n }, () => v);

// ---- the lines (test/run-line.test.mjs's constructions)
const act = (...ids) => ids.map((executionId) => ({ nodeId: executionId.split(':')[1], executionId }));
const L = (run, over = {}) => runLine({ run, ...over });
const M = (n, over) => L(moment(n), over);
/** The fix in flight with no row of its own (the scheduler lists it in `active` first), with moment 5's facts. */
function gapFrame() {
  const p = pipeline();
  const since = Date.parse(p.steps.find((r) => r.executionId === 'x:n_reviewer:1').startedAt);
  return L(at(p, 'x:n_reviewer:1', { row: 'done', active: act('x:n_implementer:2'),
    tokens: { 'n_reviewer.review': { firedAt: since + 30000 } }, progressFacts: moment(5).progressFacts }));
}
const lastRound = () => L(at(pipeline(), 'x:n_implementer:3'));
const taskDone = () => L(at(pipeline(), 'x:n_implementer:1:p2t1', { progressFacts: { tasks: { n_implementer: 8 } } }));
const SHEET = ['Plan', 'Plan Review', 'Decompose', 'Implementation', 'Review Implementation', 'Verifier'];
const chainLine = (n = 6, labels = SHEET) => L(at({ stepper: chain(n, labels), steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' },
  { node: 'n_s3' }]) }, 'x:n_s3:1'));
/** Impl, Fix, Review: the ink passes Fix, which never ran. */
const skipLine = () => L(at({ stepper: fixerFirst(), steps: ledger([{ node: 'n_task' }, { node: 'n_impl' }, { node: 'n_review' }]) },
  'x:n_review:1'));
/** Promo: explore carries the bubble, Promo: voice runs beside it (Q1), Promo: voices finished ahead of the bubble. */
function alsoLine(narrate = false) {
  const specs = [{ node: 'n_setup' }, { node: 'n_explore', status: 'start' }, { node: 'n_voices' }, { node: 'n_voice', status: 'start' },
    ...(narrate ? [{ node: 'n_narrate', status: 'start' }] : [])];
  return L({ stepper: shipped('wf_promo_video'), status: 'running', steps: ledger(specs),
    active: act('x:n_voice:1', 'x:n_explore:1', ...(narrate ? ['x:n_narrate:1'] : [])) });
}
/** Moment 3's line, the implementer fanned out to 40 tasks: the strip merges. */
function mergedLine() {
  const l = M(3);
  const cells = [...nine('done', 20), 'fail', 'fail', 'now', ...nine('todo', 17)];
  return { ...l, steps: l.steps.map((s, i) => (i === 2 ? { ...s, tasks: { total: 40, done: 20, cells } } : s)) };
}

// ---- a host, frames and what the painter wrote
const tw = (s, where) => s.length * (where === 'nm' ? 7.5 : 6.5);
const WIDE = { width: 1150, textWidth: tw };
const CARD = { width: 350, narrow: true, textWidth: tw };
function mount() {
  const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  const doc = dom.window.document;
  const host = doc.body.appendChild(doc.createElement('div'));
  const mo = new dom.window.MutationObserver(() => {});
  mo.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  return { dom, win: dom.window, doc, host, records: () => mo.takeRecords() };
}
/** Two animation frames: the still paint's release has run. */
const settle = (win) => new Promise((r) => win.requestAnimationFrame(() => win.requestAnimationFrame(() => setTimeout(r, 0))));
const all = (host, sel) => [...host.querySelectorAll(sel)];
const cls = (host, sel) => all(host, sel).map((e) => e.className);
const has = (el, c) => el.classList.contains(c);

test('layoutRunLine: names fit by their boxes (the check reserved, 12px apart, inside the zone), never narrow', async () => {
  const { layoutRunLine } = await painter();
  const L = (over) => layoutRunLine({ n: 4, W: 1150, narrow: false, nameW: nine(90, over.n || 4), nmW: nine(90, over.n || 4),
    cur: 0, parked: [], arrow: null, tasks: 0, ...over });
  assert.equal(L({}).names, true, '4 steps at 1150');
  assert.equal(L({ n: 6 }).names, true, '6 steps at 1150');
  assert.equal(L({ n: 11 }).names, false, '11 steps at 1150');
  assert.equal(L({ W: 350, narrow: true }).names, false, '4 steps on a narrow card');
  assert.equal(L({ narrow: true }).names, false, 'narrow, even where they would fit');
  assert.equal(L({ nameW: [300, 90, 90, 90] }).names, false, 'a 300px name at the first of 4 stops leaves the zone');
  assert.equal(L({ nameW: [90, 90, 90, 300] }).names, false, 'and at the last');
  // The limit per name at 1150px for 4 steps is 258.5px: the boxes (name + 17) must stay 12px apart.
  assert.equal(L({ nameW: nine(258, 4) }).names, true, '258px names fit');
  assert.equal(L({ nameW: nine(260, 4) }).names, false, '260px names come within 12px of each other');
});

test('layoutRunLine: a waiting bubble keeps its name only where it has room (the canvas rule)', async () => {
  const { layoutRunLine } = await painter();
  // A 214px bubble at the last of 4 stops on a 350px card starts left of 14px past its target's dot: compact.
  const card = layoutRunLine({ n: 4, W: 350, narrow: true, nameW: nine(90, 4), nmW: [90, 90, 90, 166], cur: 2,
    parked: [{ j: 3, t: 2 }], arrow: { j: 3, t: 2 }, tasks: 0 });
  assert.deepEqual(card.compact, [3]);
  const wide = layoutRunLine({ n: 4, W: 1150, narrow: false, nameW: nine(90, 4), nmW: [90, 90, 90, 166], cur: 2,
    parked: [{ j: 3, t: 2 }], arrow: { j: 3, t: 2 }, tasks: 0 });
  assert.deepEqual(wide.compact, [], 'room enough at 1150');
  // Two waiting bubbles 4px apart both go compact; 16px apart, neither.
  const two = (nm) => layoutRunLine({ n: 8, W: 1150, narrow: false, nameW: nine(60, 8), nmW: nine(nm, 8), cur: 1,
    parked: [{ j: 5, t: 1 }, { j: 6, t: 1 }], arrow: null, tasks: 0 });
  assert.deepEqual(two(91.75).compact, [5, 6]);
  assert.deepEqual(two(80).compact, []);
  // The name is capped at 260 before the bubble's width is taken (a 400px name is a 308px bubble).
  const capped = layoutRunLine({ n: 4, W: 1150, narrow: false, nameW: nine(90, 4), nmW: [90, 90, 90, 400], cur: 2,
    parked: [{ j: 3, t: 2 }], arrow: { j: 3, t: 2 }, tasks: 0 });
  assert.deepEqual(capped.compact, [], 'a 308px bubble starts at 842, clear of 732.75 (448px wide, it would start at 702)');
  // On a 700px zone, the last stop's bubble is held inside the zone (left = W - w), and goes compact when that left edge
  // is under 14px past its target's dot (437.5 + 14).
  const edge = (nm) => layoutRunLine({ n: 4, W: 700, narrow: false, nameW: nine(60, 4), nmW: [60, 60, 60, nm], cur: 2,
    parked: [{ j: 3, t: 2 }], arrow: { j: 3, t: 2 }, tasks: 0 }).compact;
  assert.deepEqual(edge(150), [], 'a 198px bubble starts at 502');
  assert.deepEqual(edge(210), [3], 'a 258px bubble starts at 442: within 14px of the target\'s dot');
  assert.deepEqual(edge(252), [3], 'a 300px bubble starts at 400, not 462.5: held inside the zone');
  // A compact bubble is 32px wide: a name 6px clear of it stays (n 8 at 1150, the bubble at stop 5 spans 774.6 to 806.6).
  const gone6 = (w6) => layoutRunLine({ n: 8, W: 1150, narrow: false, nameW: [60, 60, 60, 60, 60, 60, w6, 60],
    nmW: [60, 60, 60, 60, 60, 220, 60, 60], cur: 4, parked: [{ j: 5, t: 4 }], arrow: { j: 5, t: 4 }, tasks: 0 });
  assert.deepEqual(gone6(220).compact, [5]);
  assert.equal(gone6(220).gone[6], false, 'its box starts at 815.9, 9px clear');
  assert.equal(gone6(230).gone[6], true, 'its box starts at 810.9, within 6px');
});

test('layoutRunLine: the zone height, the dots of many steps, the strip and when it merges', async () => {
  const { layoutRunLine } = await painter();
  const L = (over) => layoutRunLine({ n: 4, W: 1150, narrow: false, nameW: nine(90, over.n || 4), nmW: nine(90, over.n || 4),
    cur: 1, parked: [], arrow: null, tasks: 0, ...over });
  assert.equal(L({}).zoneH, 84, 'names show');
  assert.equal(L({ n: 11 }).zoneH, 52, 'no names');
  assert.equal(L({ n: 11, parked: [{ j: 3, t: 1 }] }).zoneH, 84, 'a step waits');
  assert.deepEqual([24, 45, 60, 100].map((n) => L({ n, W: 316, narrow: true }).dense), [0, 1, 1, 2], '13.2, 7.0, 5.3 and 3.2px a step');
  assert.equal(L({ n: 78, W: 316, narrow: true }).dense, 1, '78 steps on a 316px card: 2px dots, nothing folds');
  assert.equal(L({ tasks: 8 }).cellsW, 149);
  assert.equal(L({ tasks: 2 }).cellsW, 35);
  assert.equal(L({ tasks: 8, W: 350, narrow: true }).cellsW, 54);
  assert.deepEqual([25, 26, 40].map((tasks) => L({ tasks }).merged), [false, true, true]);
  assert.deepEqual([9, 10].map((tasks) => L({ tasks, W: 350, narrow: true }).merged), [false, true]);
  assert.equal(L({ tasks: 1 }).merged, false, 'one task draws no strip');
});

test('layoutRunLine: names that go', async () => {
  const { layoutRunLine } = await painter();
  const L = (over) => layoutRunLine({ n: 6, W: 1150, narrow: false, nameW: nine(60, 6), nmW: nine(60, 6), cur: 0, parked: [],
    arrow: null, tasks: 0, ...over });
  assert.deepEqual(L({ cur: 2 }).gone, [false, false, true, false, false, false], 'the bubble\'s step');
  assert.deepEqual(L({ cur: 1, parked: [{ j: 3, t: 1 }] }).gone, [false, true, false, true, false, false], 'the waiting step\'s');
  // Strictly between the arrow's ends: 3 and 4 go, not 2 or 5 (here neither waits nor carries the bubble).
  assert.deepEqual(L({ arrow: { j: 5, t: 2 } }).gone, [true, false, false, true, true, false]);
  // A name whose box comes within 6px of a waiting bubble's span goes: the bubble at 81.25% of 1150 spans 870 to 998.
  const near = (w5) => layoutRunLine({ n: 8, W: 1150, narrow: false, nameW: [60, 60, 60, 60, 60, w5, 60, 60], nmW: nine(80, 8),
    cur: 1, parked: [{ j: 6, t: 1 }], arrow: null, tasks: 0 }).gone[5];
  assert.equal(near(120), false, 'a 137px box ends at 859: 11px clear');
  assert.equal(near(140), true, 'a 157px box ends at 869: within 6px');
});

test('a null host does nothing; a null line hides the host, and a line after it shows it again', async () => {
  const { paintRunLine } = await painter();
  assert.doesNotThrow(() => paintRunLine(null, M(3), WIDE));
  const m = mount();
  paintRunLine(m.host, null);
  assert.equal(m.host.hidden, true);
  paintRunLine(m.host, M(3), WIDE);
  assert.equal(m.host.hidden, false);
  assert.ok(m.host.querySelector('.rl'));
  paintRunLine(m.host, { ...M(3), steps: [] });
  assert.equal(m.host.hidden, true, 'a line with no steps');
  paintRunLine(m.host, M(3), WIDE);
  assert.equal(m.host.hidden, false);
});

test('the skeleton: one dot, name, hover slot and bubble box per step; the tone, the count and the names on the bar', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  const rl = m.host.querySelector('.rl');
  assert.equal(rl.getAttribute('role'), 'group');
  assert.equal(rl.getAttribute('aria-label'), 'Run progress');
  assert.equal(m.host.querySelector('.rl-zone').getAttribute('aria-hidden'), 'true');
  for (const sel of ['.rl-dot', '.rl-name', '.rl-hit', '.rl-box', '.rl-pill']) assert.equal(all(m.host, sel).length, 4, sel);
  assert.equal(rl.dataset.tone, 'running');
  assert.equal(rl.style.getPropertyValue('--rl-n'), '4');
  assert.equal(rl.dataset.names, '1');
  assert.equal(rl.dataset.dense, '0');
  assert.deepEqual(all(m.host, '.rl-dot').map((d) => d.style.left), ['12.5%', '37.5%', '62.5%', '87.5%']);
  assert.deepEqual(all(m.host, '.rl-name').map((d) => d.style.left), ['12.5%', '37.5%', '62.5%', '87.5%']);
  assert.deepEqual(all(m.host, '.rl-hit').map((d) => [d.style.left, d.style.width, d.title]),
    [['0%', '25%', 'Refine Plan · done'], ['25%', '25%', 'Decompose · done'], ['50%', '25%', 'Implementation · running, task 3 of 8'],
      ['75%', '25%', 'Review Implementation · not started']]);
  assert.deepEqual(all(m.host, '.rl-box').map((b) => [b.style.left, b.style.width, b.style.flexDirection]),
    [['0%', '25%', 'row'], ['0%', '75%', 'row'], ['25%', '75%', 'row-reverse'], ['75%', '25%', 'row-reverse']]);
  assert.equal(m.host.querySelector('.rl-ink').style.width, '62.5%');
  assert.equal(m.host.querySelector('.rl-soft').style.width, '62.5%');
  assert.equal(m.host.querySelector('.rl-knob').style.left, '62.5%');
  assert.equal(has(m.host.querySelector('.rl-knob'), 'is-gone'), false);
  assert.equal(m.host.querySelector('.rl-zone').style.height, '84px');
  // The bubble's step's name goes (C13.5): the layout's `gone` reaches the paint.
  assert.deepEqual(cls(m.host, '.rl-name'), ['rl-name is-done', 'rl-name is-done', 'rl-name is-gone', 'rl-name is-up']);
  assert.deepEqual(all(m.host, '.rl-lb').map((e) => e.textContent), ['Refine Plan', 'Decompose', 'Implementation', 'Review Implementation']);
  assert.deepEqual(all(m.host, '.rl-pill').map((p) => p.title), all(m.host, '.rl-hit').map((h) => h.title));
  // The name's check folds to 0 in the stylesheet: no inline size of its own.
  for (const ck of all(m.host, '.rl-ck')) assert.deepEqual([ck.style.width, ck.style.height, !!ck.querySelector('svg')], ['', '', true]);
  // Each step's own icon in its colour pair; the refiner's family is green, the implementer's peach.
  assert.deepEqual(cls(m.host, '.rl-ava'), ['rl-ava h-green', 'rl-ava h-blue', 'rl-ava h-peach', 'rl-ava h-blue']);
  assert.ok(all(m.host, '.rl-ava').every((a) => a.firstElementChild?.tagName.toLowerCase() === 'svg' && a.querySelector('path, circle, rect')));
});

test('the bubble: the running step\'s pill, its strip of 8 tasks, no round chip', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  const pills = all(m.host, '.rl-pill');
  assert.deepEqual(pills.map((p) => p.className), ['rl-pill is-off', 'rl-pill is-off', 'rl-pill is-cur', 'rl-pill is-off']);
  const cells = all(pills[2], '.rl-cell').map((c) => c.className.replace('rl-cell ', ''));
  assert.deepEqual(cells, ['is-done', 'is-done', 'is-now', ...nine('is-todo', 5)]);
  assert.equal(pills[2].querySelector('.rl-cells').hidden, false);
  assert.equal(pills[2].querySelector('.rl-cells').style.width, '149px');
  assert.equal(pills[2].querySelector('.rl-rc').hidden, true, 'round 1: no chip');
  for (const i of [0, 1, 3]) {
    assert.equal(pills[i].querySelector('.rl-cells').hidden, true, `pill ${i}: no strip`);
    assert.equal(pills[i].querySelector('.rl-rc').hidden, true, `pill ${i}: no chip`);
  }
  assert.equal(pills[2].querySelector('.rl-nm').textContent, 'Implementation');
  // One task draws no strip.
  const l = M(3);
  const one = { ...l, steps: l.steps.map((s, i) => (i === 2 ? { ...s, tasks: { total: 1, done: 0, cells: ['now'] } } : s)) };
  paintRunLine(m.host, one, WIDE);
  assert.equal(pills[2].querySelector('.rl-cells').hidden, true);
  // Moment 4: Implementation still holds its 8 tasks, but the bubble moved on to the review: no strip anywhere.
  paintRunLine(m.host, M(4), WIDE);
  assert.deepEqual(all(m.host, '.rl-cells').map((s) => s.hidden), [true, true, true, true], 'the strip on the bubble\'s pill only');
});

test('"3 · last": the last allowed round\'s chip, its glyph kept', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, lastRound(), WIDE);
  const pill = all(m.host, '.rl-pill')[2];
  assert.equal(pill.className, 'rl-pill is-cur has-rc');
  const rc = pill.querySelector('.rl-rc');
  assert.equal(rc.hidden, false);
  assert.equal(has(rc, 'is-last'), true);
  assert.equal(rc.querySelector('.rl-rn').textContent, '3 · last');
  assert.ok(rc.querySelector('.ic svg path'), 'the rotate-ccw glyph is still there');
  assert.equal(pill.querySelector('.rl-cells').hidden, true, 'a fix run never fans out');
  // Moment 5: round 2, not the last.
  paintRunLine(m.host, M(5), WIDE);
  assert.equal(rc.querySelector('.rl-rn').textContent, '2');
  assert.equal(has(rc, 'is-last'), false);
  assert.deepEqual(all(m.host, '.rl-rc').map((r) => r.hidden), [true, true, false, true], 'the chip on the bubble only, not the waiting review');
});

test('each tone: the live tones keep the bubble; the full tones have none, the knob gone, the ink at 100%', async () => {
  const { paintRunLine } = await painter();
  for (const [state, tone] of [['needs-you', 'asking'], ['paused', 'paused'], ['failed', 'failed'], ['stopped', 'stopped']]) {
    const m = mount();
    paintRunLine(m.host, M(3, { model: { state } }), WIDE);
    assert.equal(m.host.querySelector('.rl').dataset.tone, tone);
    assert.equal(has(all(m.host, '.rl-pill')[2], 'is-cur'), true, tone);
    assert.equal(has(m.host.querySelector('.rl-knob'), 'is-gone'), false, tone);
  }
  for (const [state, tone] of [['ready', 'done'], ['in-review', 'review'], ['merged', 'merged']]) {
    const m = mount();
    paintRunLine(m.host, M(7, { model: { state } }), WIDE);
    assert.equal(m.host.querySelector('.rl').dataset.tone, tone);
    assert.equal(all(m.host, '.rl-pill.is-cur').length, 0, tone);
    assert.equal(has(m.host.querySelector('.rl-knob'), 'is-gone'), true, tone);
    assert.equal(m.host.querySelector('.rl-ink').style.width, '100%', tone);
    assert.equal(m.host.querySelector('.rl-knob').style.left, '100%', tone);
  }
  // Starting: no bubble yet, so no knob either.
  const s = mount();
  paintRunLine(s.host, M(1, { model: { state: 'starting' } }), WIDE);
  assert.equal(all(s.host, '.rl-pill.is-cur').length, 0);
  assert.equal(has(s.host.querySelector('.rl-knob'), 'is-gone'), true, 'starting');
});

test('a step the ink passed without running: a to-go dot on the ink, no check on its name', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, skipLine(), WIDE);
  assert.deepEqual(cls(m.host, '.rl-dot'), ['rl-dot is-on', 'rl-dot is-skip', 'rl-dot is-on']);
  assert.equal(has(all(m.host, '.rl-name')[1], 'is-done'), false);
  assert.equal(has(all(m.host, '.rl-name')[0], 'is-done'), true);
  // Finished, Fix never ran (`skipped`): the whole line is on the ink, and its dot still reads as never run.
  const run = at({ stepper: fixerFirst(), steps: ledger([{ node: 'n_task' }, { node: 'n_impl' }, { node: 'n_review' }]) }, 'x:n_review:1',
    { row: 'done', status: 'done', active: [], endReached: true });
  const d = mount();
  paintRunLine(d.host, L(run, { model: { state: 'ready' } }), WIDE);
  assert.deepEqual(cls(d.host, '.rl-dot'), ['rl-dot is-on', 'rl-dot is-skip', 'rl-dot is-on']);
});

test('Q1 on the line: another running step shows the knob\'s look on its dot, a step done ahead an ink dot', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, alsoLine(), WIDE);
  const dots = cls(m.host, '.rl-dot');
  assert.equal(dots[4], 'rl-dot is-run', 'Promo: voice');
  assert.equal(dots[2], 'rl-dot is-ahead', 'Promo: voices');
  assert.equal(dots[3], 'rl-dot is-todo', 'Promo: script');
  assert.deepEqual(dots.slice(0, 2), ['rl-dot is-on', 'rl-dot is-on']);
  assert.equal(has(all(m.host, '.rl-name')[4], 'is-also'), true);
  assert.equal(all(m.host, '.rl-pill.is-cur').length, 1, 'one bubble');
  // Another step starts beside the bubble: the snapshot (bubble, waits, arrow, tone) is the same, the dot and name are not.
  paintRunLine(m.host, alsoLine(true), WIDE);
  assert.equal(cls(m.host, '.rl-dot')[5], 'rl-dot is-run', 'Promo: narrate');
  assert.equal(has(all(m.host, '.rl-name')[5], 'is-also'), true);
});

test('a finished line: every dot on the ink, every name done (the model\'s cur -1 read as n)', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(7), WIDE);
  assert.deepEqual(cls(m.host, '.rl-dot'), nine('rl-dot is-on', 4));
  assert.deepEqual(cls(m.host, '.rl-name'), nine('rl-name is-done', 4));
  assert.deepEqual(cls(m.host, '.rl-pill'), nine('rl-pill is-off', 4));
});

test('the strip, merged: four joined parts sized by the counts, never one cell per task', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, mergedLine(), WIDE);
  const strip = all(m.host, '.rl-pill')[2].querySelector('.rl-cells');
  assert.equal(has(strip, 'is-merged'), true);
  const parts = all(strip, '.rl-cell');
  assert.deepEqual(parts.map((p) => [p.className, p.style.flexGrow]),
    [['rl-cell is-done', '20'], ['rl-cell is-fail', '2'], ['rl-cell is-now', '1'], ['rl-cell is-todo', '17']]);
  // No task failed: three parts, none for the count of 0.
  const l = mergedLine();
  const cells = [...nine('done', 10), 'now', ...nine('todo', 19)];
  paintRunLine(m.host, { ...l, steps: l.steps.map((s, i) => (i === 2 ? { ...s, tasks: { total: 30, done: 10, cells } } : s)) }, WIDE);
  assert.deepEqual(all(strip, '.rl-cell').map((p) => [p.className, p.style.flexGrow]),
    [['rl-cell is-done', '10'], ['rl-cell is-now', '1'], ['rl-cell is-todo', '19']]);
  // Back to 8 tasks: one cell each, not merged.
  paintRunLine(m.host, M(3), WIDE);
  assert.equal(has(strip, 'is-merged'), false);
  assert.equal(all(strip, '.rl-cell').length, 8);
  assert.ok(all(strip, '.rl-cell').every((c) => c.style.flexGrow === ''));
});

test('the footer: hidden while names show; the previous step with its check, the next step; also running', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  const foot = () => m.host.querySelector('.rl-foot');
  const half = (sel) => m.host.querySelector(sel);
  paintRunLine(m.host, M(3), WIDE);
  assert.equal(foot().hidden, true, 'names show');
  paintRunLine(m.host, M(3), CARD);
  assert.equal(foot().hidden, false);
  assert.equal(half('.rl-prev').textContent, 'Decompose');
  assert.ok(half('.rl-prev .ic svg'), 'its check');
  assert.equal(half('.rl-next').textContent, 'Next: Review Implementation');
  assert.equal(half('.rl-next .rl-fw').textContent.trim(), 'Next:');
  assert.equal(half('.rl-next .rl-fl').textContent, 'Review Implementation');
  assert.deepEqual([has(half('.rl-prev'), 'is-gone'), has(half('.rl-next'), 'is-gone')], [false, false]);
  // A failed run: the next step was not reached.
  paintRunLine(m.host, M(3, { model: { state: 'failed' } }), CARD);
  assert.equal(half('.rl-next').textContent, 'Not reached: Review Implementation');
  const s = mount();
  paintRunLine(s.host, skipLine(), CARD);
  assert.deepEqual([has(s.host.querySelector('.rl-prev'), 'is-gone'), has(s.host.querySelector('.rl-next'), 'is-gone')], [true, true],
    'Fix is not done; nothing follows Review');
  assert.equal(s.host.querySelector('.rl-fw').textContent, '', 'no word: not even its space');
  const a = mount();
  paintRunLine(a.host, alsoLine(), CARD);
  assert.equal(a.host.querySelector('.rl-next').textContent, 'Also running: Promo: voice');
  paintRunLine(a.host, alsoLine(true), CARD);
  assert.equal(a.host.querySelector('.rl-next').textContent, 'Also running: 2 steps');
  // Finished: the last step on the left, nothing on the right.
  const f = mount();
  paintRunLine(f.host, M(7), CARD);
  assert.equal(f.host.querySelector('.rl-prev').textContent, 'Review Implementation');
  assert.equal(has(f.host.querySelector('.rl-next'), 'is-gone'), true);
});

test('no markup from a name: labels are text; an icon that is not an icon falls back to the agent glyph', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, L(at({ stepper: chain(2, ['<img src=x>']), steps: ledger([{ node: 'n_s1' }]) }, 'x:n_s1:1')), CARD);
  assert.equal(m.host.querySelector('.rl-lb').textContent, '<img src=x>');
  assert.equal(m.host.querySelector('.rl-nm').textContent, '<img src=x>');
  assert.equal(m.host.querySelector('.rl-steps li').textContent, '<img src=x> · running');
  assert.equal(m.host.querySelector('img'), null);
  const bad = M(3);
  const line = { ...bad, steps: bad.steps.map((s, i) => (i === 0 ? { ...s, icon: '<img src=x onerror=alert(1)>' } : s)) };
  const h = mount();
  paintRunLine(h.host, line, WIDE);
  assert.equal(h.host.querySelector('img'), null);
  const { USER_AGENT_ICON } = await import('../ui/public/graph/view.mjs');
  const glyph = new JSDOM(`<svg>${USER_AGENT_ICON}</svg>`).window.document.querySelector('svg').innerHTML;
  assert.equal(h.host.querySelector('.rl-ava svg').innerHTML, glyph);
  // A script with no icon and a colour the stylesheet does not know: the script glyph, in amber (an agent's is blue).
  const { SCRIPT_GLYPH } = await import('../src/shared/graph/script-icons.mjs');
  const odd = { ...bad, steps: bad.steps.map((s, i) => (i === 0 ? { ...s, kind: 'script', icon: '', fam: 'nope' }
    : i === 1 ? { ...s, fam: 'nope' } : s)) };
  const sc = mount();
  paintRunLine(sc.host, odd, WIDE);
  assert.deepEqual(cls(sc.host, '.rl-ava').slice(0, 2), ['rl-ava h-amber', 'rl-ava h-blue']);
  assert.equal(sc.host.querySelector('.rl-ava svg').innerHTML,
    new JSDOM(`<svg>${SCRIPT_GLYPH}</svg>`).window.document.querySelector('svg').innerHTML);
});

test('the stylesheet: tokens only, one reduced-motion block, the containers, the still paint, the z-order, the glide rank', () => {
  const src = readFileSync(new URL('../ui/public/runs/run-line.css', import.meta.url), 'utf8');
  const bare = src.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![-\w])(?:white|black)(?![-\w])/i.test(bare), false, 'no colour literal');
  const rules = cssRules(src);
  const body = (sel) => rules.filter((r) => !r.media && r.sel.split(',').map((x) => x.trim()).includes(sel)).map((r) => r.body).join(';');
  assert.equal((bare.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)/g) || []).length, 1);
  const reduced = rules.filter((r) => /prefers-reduced-motion/.test(r.media));
  assert.ok(reduced.some((r) => ['.rl', '.rl *'].every((s) => r.sel.split(',').map((x) => x.trim()).includes(s))
    && /transition:\s*none\s*!important/.test(r.body) && /animation:\s*none\s*!important/.test(r.body)), 'reduced motion: .rl and every part');
  assert.match(body('.rl-zone'), /container:\s*rl\s*\/\s*inline-size/);
  const still = rules.find((r) => r.sel.split(',').map((x) => x.trim()).includes('.rl.is-still *'));
  assert.ok(still && /transition:\s*none\s*!important/.test(still.body) && /animation:\s*none\s*!important/.test(still.body));
  assert.ok(still.sel.split(',').map((x) => x.trim()).includes('.rl.is-still'));
  assert.match(body('.rl-box'), /z-index:\s*3/);
  assert.match(body('.rl-name'), /display:\s*flex/);
  const glides = rules.filter((r) => /\.in-[lr]\b/.test(r.sel));
  assert.ok(glides.length >= 2);
  for (const r of glides) for (const s of r.sel.split(',')) assert.match(s.trim(), /^\.rl\[data-tone/, s);
  // One halo, with or without a glide class: the class goes when its glide ends (glideEnded), and Chrome keeps the
  // running `rl-halo` with the new rule's delay, so a different delay there jumps the ring by that much in one frame.
  const halo = (sel) => (body(sel).match(/rl-halo\s+[^,;]+/) || [''])[0].trim();
  const plain = halo('.rl[data-tone="running"] .rl-pill.is-cur');
  assert.equal(plain, 'rl-halo 2s ease-in-out .65s infinite', 'the halo starts once a glide is over');
  for (const g of ['in-l', 'in-r']) assert.equal(halo(`.rl[data-tone="running"] .rl-pill.is-cur.${g}`), plain, g);
  assert.ok(src.endsWith('\n'), 'parts are joined with nothing between them');
  const parts = JSON.parse(readFileSync(new URL('../ui/public/parts.json', import.meta.url), 'utf8')).css;
  assert.equal(parts[parts.indexOf('runs/run-card.css') + 1], 'runs/run-line.css');
});

const MOTION = ['in-l', 'in-r', 'out-l', 'out-r', 'tone-step'];
const moving = (host) => all(host, '.rl-pill').filter((p) => MOTION.some((c) => has(p, c))).map((p) => p.className);

test('a send-back: the sender drops under the line, the target rises with its round, the way back draws', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(4), CARD);
  await settle(m.win);
  paintRunLine(m.host, M(5), CARD);
  const pills = all(m.host, '.rl-pill');
  assert.equal(pills[3].className, 'rl-pill is-park is-compact', 'the review waits (a 214px bubble on a 350px card: compact)');
  assert.equal(pills[2].className, 'rl-pill is-cur has-rc');
  assert.equal(pills[2].querySelector('.rl-rn').textContent, '2');
  assert.equal(pills[2].querySelector('.rl-cells').hidden, true, 'a fix run never fans out');
  const arrow = m.host.querySelector('.rl-arrow');
  assert.equal(arrow.className, 'rl-arrow is-on');
  assert.deepEqual([arrow.style.left, arrow.style.width], ['calc(62.5% - 0.75px)', '25%']);
  assert.equal(m.host.querySelector('.rl-soft').style.width, '87.5%');
  assert.equal(m.host.querySelector('.rl-ink').style.width, '62.5%');
  assert.equal(all(m.host, '.rl-dot')[3].className, 'rl-dot is-held');
  assert.equal(m.host.querySelector('.rl-zone').style.height, '84px');
  assert.deepEqual(moving(m.host), [], 'a drop and a rise, no glide');
  // Frames missed (moment 2, then moment 5): the bubble moves one stop with the arrow up, which is no glide either.
  const j = mount();
  paintRunLine(j.host, M(2), WIDE);
  await settle(j.win);
  paintRunLine(j.host, M(5), WIDE);
  assert.deepEqual(moving(j.host), []);
  assert.equal(all(j.host, '.rl-pill')[2].className, 'rl-pill is-cur has-rc');
});

test('the return: the waiting step rises to run again, with its round; the arrow retracts where it stood', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(4), CARD);
  await settle(m.win);
  paintRunLine(m.host, M(5), CARD);
  paintRunLine(m.host, M(6), CARD);
  const pills = all(m.host, '.rl-pill');
  assert.equal(pills[3].className, 'rl-pill is-cur has-rc', 'moment 6 keeps the chip "2", and no glide: it was waiting');
  assert.equal(pills[3].querySelector('.rl-rn').textContent, '2');
  assert.equal(pills[2].className, 'rl-pill is-off', 'no slide out either');
  const arrow = m.host.querySelector('.rl-arrow');
  assert.equal(arrow.className, 'rl-arrow');
  assert.deepEqual([arrow.style.left, arrow.style.width], ['calc(62.5% - 0.75px)', '25%']);
  assert.equal(m.host.querySelector('.rl-zone').style.height, '52px');
});

test('a glide: any distance, either way, by a CSS distance of k stops over n', async () => {
  const { paintRunLine, lineClasses } = await painter();
  const glide = async (a, b) => {
    const m = mount();
    paintRunLine(m.host, a, WIDE);
    await settle(m.win);
    paintRunLine(m.host, b, WIDE);
    return all(m.host, '.rl-pill').map((p) => [p.className, p.style.getPropertyValue('--rl-d')]);
  };
  const one = await glide(M(1), M(2));
  assert.deepEqual(one.slice(0, 2), [['rl-pill is-off out-r', 'calc(100cqi * 1 / 4)'], ['rl-pill is-cur in-l', 'calc(100cqi * 1 / 4)']]);
  assert.deepEqual(one.slice(2).map(([c, d]) => [c, d]), [['rl-pill is-off', ''], ['rl-pill is-off', '']]);
  const two = await glide(M(1), M(3));
  assert.deepEqual([two[0], two[2]], [['rl-pill is-off out-r', 'calc(100cqi * 2 / 4)'], ['rl-pill is-cur in-l', 'calc(100cqi * 2 / 4)']]);
  const back = await glide(M(3), M(1));
  assert.deepEqual([back[0], back[2]], [['rl-pill is-cur in-r', 'calc(100cqi * 2 / 4)'], ['rl-pill is-off out-l', 'calc(100cqi * 2 / 4)']],
    'back: the stops moved, never a negative distance (the keyframes give the direction)');
  // From a starting line (no bubble), the first bubble rises: no glide.
  const rise = await glide(M(1, { model: { state: 'starting' } }), M(1));
  assert.deepEqual(rise.map(([c]) => c), ['rl-pill is-cur', 'rl-pill is-off', 'rl-pill is-off', 'rl-pill is-off']);
  // The pure table: another set of steps, or the same stop, glides nowhere.
  const layout = { gone: nine(false, 4), compact: [] };
  const snap = { key: M(1).key, cur: 0, parked: [], arrow: null, tone: 'running', full: false };
  assert.deepEqual(lineClasses(snap, M(2), layout).glide, { from: 0, to: 1, k: 1 });
  assert.deepEqual(lineClasses({ ...snap, cur: 2 }, M(1), layout).glide, { from: 2, to: 0, k: 2 });
  assert.equal(lineClasses({ ...snap, key: 'n_x,n_y,n_z,n_w' }, M(2), layout).glide, null);
  assert.equal(lineClasses({ ...snap, cur: 1 }, M(2), layout).glide, null);
});

test('each tone: a tone change on the same step fades the ring (tone-step); a drop and a rise never carry it', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  await settle(m.win);
  paintRunLine(m.host, M(3, { model: { state: 'paused' } }), WIDE);
  assert.equal(all(m.host, '.rl-pill')[2].className, 'rl-pill is-cur tone-step');
  assert.equal(m.host.querySelector('.rl').dataset.tone, 'paused');
  // It stays while nothing else changes, and goes with the next change.
  paintRunLine(m.host, M(3, { model: { state: 'paused' } }), WIDE);
  assert.equal(all(m.host, '.rl-pill')[2].className, 'rl-pill is-cur tone-step');
  paintRunLine(m.host, M(4), WIDE);
  assert.deepEqual(moving(m.host), ['rl-pill is-off out-r', 'rl-pill is-cur in-l'], 'the next change: a glide, no tone-step');
  // The same step, the same tone, only who waits changed (frames missed: moment 3, then moment 5): no tone-step.
  const w = mount();
  paintRunLine(w.host, M(3), WIDE);
  await settle(w.win);
  paintRunLine(w.host, M(5), WIDE);
  assert.deepEqual(moving(w.host), []);
  const d = mount();
  paintRunLine(d.host, M(4), CARD);
  await settle(d.win);
  paintRunLine(d.host, M(5, { model: { state: 'paused' } }), CARD);
  const pills = all(d.host, '.rl-pill');
  assert.deepEqual([pills[2].className, pills[3].className], ['rl-pill is-cur has-rc', 'rl-pill is-park is-compact']);
  // Only the way back changed (a hand-made line): a snapshot change all the same, so the tone-step goes.
  const a = mount();
  paintRunLine(a.host, M(5), WIDE);
  await settle(a.win);
  paintRunLine(a.host, M(5, { model: { state: 'paused' } }), WIDE);
  assert.deepEqual(moving(a.host), ['rl-pill is-cur has-rc tone-step']);
  paintRunLine(a.host, { ...M(5, { model: { state: 'paused' } }), arrow: null }, WIDE);
  assert.deepEqual(moving(a.host), []);
});

test('idempotent: a frame that changes nothing writes nothing, and never restarts a glide', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  await settle(m.win);
  m.records();
  paintRunLine(m.host, M(3), WIDE);
  assert.deepEqual(m.records(), []);
  assert.deepEqual(moving(m.host), [], 'no glide from a step to itself');
  // A glide, then the same frame again: the glide's classes stay as they were (written once).
  paintRunLine(m.host, M(4), WIDE);
  assert.deepEqual(moving(m.host), ['rl-pill is-off out-r', 'rl-pill is-cur in-l']);
  await settle(m.win);
  m.records();
  paintRunLine(m.host, M(4), WIDE);
  assert.deepEqual(m.records(), []);
  assert.deepEqual(moving(m.host), ['rl-pill is-off out-r', 'rl-pill is-cur in-l']);
  const z = mount();
  paintRunLine(z.host, null);
  await settle(z.win);
  z.records();
  paintRunLine(z.host, null);
  assert.deepEqual(z.records(), []);
});

test('the awkward frame, then the next: one drop and one rise, no glide', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  const seen = [];
  const look = () => { const p = all(m.host, '.rl-pill'); seen.push([p[2].className, p[3].className]); };
  paintRunLine(m.host, M(4), WIDE);
  await settle(m.win);
  look();
  paintRunLine(m.host, gapFrame(), WIDE);
  look();
  m.records();
  paintRunLine(m.host, M(5), WIDE);
  look();
  assert.deepEqual(seen, [['rl-pill is-off', 'rl-pill is-cur'], ['rl-pill is-cur has-rc', 'rl-pill is-park'],
    ['rl-pill is-cur has-rc', 'rl-pill is-park']]);
  assert.deepEqual(m.records().filter((r) => r.target.classList?.contains('rl-pill')), [], 'moment 5 changes no pill');
  // A drop with no arrow (a hand-made line): the old bubble waits, so it is no glide either.
  const h = mount();
  paintRunLine(h.host, M(4), WIDE);
  await settle(h.win);
  paintRunLine(h.host, { ...M(5), arrow: null }, WIDE);
  assert.deepEqual(moving(h.host), []);
});

test('done, then review, then merged: only the fill\'s colour changes', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(6), WIDE);
  await settle(m.win);
  paintRunLine(m.host, M(7, { model: { state: 'ready' } }), WIDE);
  assert.equal(all(m.host, '.rl-pill.is-cur').length, 0);
  assert.deepEqual(moving(m.host), []);
  await settle(m.win);
  for (const state of ['in-review', 'merged']) {
    m.records();
    paintRunLine(m.host, M(7, { model: { state } }), WIDE);
    const recs = m.records();
    assert.deepEqual(recs.map((r) => [r.type, r.attributeName, r.target.className]), [['attributes', 'data-tone', 'rl']], state);
    assert.equal(all(m.host, '.rl-pill.is-cur').length, 0, state);
    assert.deepEqual(moving(m.host), [], state);
    assert.equal(has(m.host.querySelector('.rl-knob'), 'is-gone'), true, state);
    assert.equal(m.host.querySelector('.rl-ink').style.width, '100%', state);
  }
});

test('a new set of steps rebuilds, without motion; the first width lands without motion; a newer still paint re-arms', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  await settle(m.win);
  assert.equal(has(m.host.querySelector('.rl'), 'is-still'), false, 'released two frames later');
  paintRunLine(m.host, chainLine(), WIDE);
  assert.equal(all(m.host, '.rl-dot').length, 6);
  assert.equal(has(m.host.querySelector('.rl'), 'is-still'), true);
  assert.deepEqual(moving(m.host), []);
  await settle(m.win);
  assert.equal(has(m.host.querySelector('.rl'), 'is-still'), false);
  // A glide paint that is also the first with a width: still, no glide.
  const w = mount();
  paintRunLine(w.host, M(1));
  await settle(w.win);
  paintRunLine(w.host, M(2), WIDE);
  assert.equal(has(w.host.querySelector('.rl'), 'is-still'), true);
  assert.deepEqual(moving(w.host), []);
  // A newer still paint re-arms the release: the older one's frames lift nothing.
  const frame = (win) => new Promise((r) => win.requestAnimationFrame(r));
  const r = mount();
  paintRunLine(r.host, M(1));
  await frame(r.win);
  paintRunLine(r.host, M(1), WIDE);
  await frame(r.win);
  assert.equal(has(r.host.querySelector('.rl'), 'is-still'), true, 'two frames after the first still paint, one after the second');
  await frame(r.win);
  assert.equal(has(r.host.querySelector('.rl'), 'is-still'), false);
});

test('runScreenNarrow: the run screen under 760px is narrow; a zero width or no screen is not; the painter reads it', async () => {
  const { RUN_NARROW_W, runScreenNarrow } = await import('../ui/public/run-width.mjs');
  assert.equal(RUN_NARROW_W, 760);
  const el = (width) => ({ getBoundingClientRect: () => ({ width }) });
  assert.deepEqual([759, 760, 0].map((w) => runScreenNarrow(el(w))), [true, false, false]);
  assert.equal(runScreenNarrow(null), false);
  const { paintRunLine } = await painter();
  // opts.narrow replaces the read: names off, the strip 54px.
  const m = mount();
  paintRunLine(m.host, M(3), { ...WIDE, narrow: true });
  assert.equal(m.host.querySelector('.rl').dataset.names, '0');
  assert.equal(all(m.host, '.rl-pill')[2].querySelector('.rl-cells').style.width, '54px');
  // Without it, the painter asks for the host's run screen (.rd or .hd).
  for (const [width, names, strip] of [[500, '0', '54px'], [1150, '1', '149px']]) {
    const r = mount();
    const screen = r.doc.body.appendChild(r.doc.createElement('div'));
    screen.className = 'hd';
    let asked = 0;
    screen.getBoundingClientRect = () => { asked += 1; return { width, height: 400, top: 0, left: 0, right: width, bottom: 400 }; };
    screen.append(r.host);
    paintRunLine(r.host, M(3), WIDE);
    assert.equal(r.host.querySelector('.rl').dataset.names, names, `a ${width}px run screen`);
    assert.equal(all(r.host, '.rl-pill')[2].querySelector('.rl-cells').style.width, strip, `a ${width}px run screen`);
    paintRunLine(r.host, M(4), WIDE);
    assert.equal(asked, 1, 'read when the zone\'s width changes, never on every frame');
  }
});

test('a hidden host keeps its layout; the first width lands without motion; a name read as 0 is read again', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(3), WIDE);
  paintRunLine(m.host, M(3), { width: 0, textWidth: tw });
  assert.equal(m.host.querySelector('.rl').dataset.names, '1');
  assert.equal(m.host.querySelector('.rl-zone').style.height, '84px');
  const f = mount();
  paintRunLine(f.host, M(3), { textWidth: tw });
  assert.equal(f.host.querySelector('.rl').dataset.names, '0', 'no width yet');
  await settle(f.win);
  paintRunLine(f.host, M(3), WIDE);
  assert.equal(f.host.querySelector('.rl').dataset.names, '1');
  assert.equal(has(f.host.querySelector('.rl'), 'is-still'), true);
  const z = mount();
  let asked = 0;
  paintRunLine(z.host, M(3), { width: 1150, textWidth: () => 0 });
  assert.equal(z.host.querySelector('.rl').dataset.names, '0', 'not measured: names stay off');
  paintRunLine(z.host, M(3), { width: 1150, textWidth: (l, w) => { asked += 1; return tw(l, w); } });
  assert.equal(asked, 8, 'read again: 4 names and 4 bubbles');
  assert.equal(z.host.querySelector('.rl').dataset.names, '1');
  paintRunLine(z.host, M(3), { width: 1150, textWidth: (l, w) => { asked += 1; return tw(l, w); } });
  assert.equal(asked, 8, 'measured once');
  // A label of spaces draws nothing (Chrome reads 0 for it): it counts as empty, so the others are measured once.
  const sp = mount();
  let spaced = 0;
  const blank = (l, w) => { spaced += 1; return l.trim() ? tw(l, w) : 0; };
  const spaces = L(at({ stepper: chain(4, ['Plan', ' ', 'Build', 'Review']), steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' },
    { node: 'n_s3' }]) }, 'x:n_s3:1'));
  assert.equal(spaces.steps[1].label, ' ');
  paintRunLine(sp.host, spaces, { width: 1150, textWidth: blank });
  assert.equal(sp.host.querySelector('.rl').dataset.names, '1');
  paintRunLine(sp.host, spaces, { width: 1150, textWidth: blank });
  assert.equal(spaced, 8, 'not read again on every frame');
});

/** A host whose window has a ResizeObserver the test fires, and labels as wide as 7px a character. */
function observed() {
  const m = mount();
  const observers = [];
  m.win.ResizeObserver = class {
    constructor(cb) { this.cb = cb; this.targets = new Set(); this.observed = 0; observers.push(this); }
    observe(el) { this.targets.add(el); this.observed += 1; }
    unobserve(el) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); this.disconnected = true; }
  };
  let reads = 0;
  Object.defineProperty(m.win.HTMLElement.prototype, 'scrollWidth', { configurable: true,
    get() { reads += 1; return this.textContent.length * 7; } });
  const watching = () => observers.filter((o) => o.targets.size);
  const resize = (width) => {
    for (const o of watching()) o.cb([...o.targets].map((target) => ({ target, contentRect: { width, height: 6 } })), o);
  };
  return { ...m, observers, watching, resize, reads: () => reads };
}

test('the observer and the fonts: one observer on the track, a width read only when it changes, let go when done', async () => {
  const { paintRunLine } = await painter();
  const m = observed();
  let ready;
  Object.defineProperty(m.doc, 'fonts', { configurable: true, value: { ready: new Promise((r) => { ready = r; }) } });
  paintRunLine(m.host, M(3));
  paintRunLine(m.host, M(3));
  assert.equal(m.observers.length, 1);
  assert.deepEqual([...m.observers[0].targets].map((t) => t.className), ['rl-track']);
  assert.equal(m.observers[0].observed, 1, 'a second paint does not observe again');
  assert.equal(m.host.querySelector('.rl').dataset.names, '0', 'no width before the observer answers');
  assert.equal(m.host.querySelector('.rl').dataset.dense, '0', 'no width: not many steps either');
  assert.equal(m.reads(), 0, 'nothing measured before a width');
  m.resize(1150);
  assert.equal(m.host.querySelector('.rl').dataset.names, '1');
  const pills = cls(m.host, '.rl-pill');
  m.resize(200);
  assert.equal(m.host.querySelector('.rl').dataset.names, '0');
  assert.deepEqual(cls(m.host, '.rl-pill'), pills, 'a resize moves nothing else');
  await settle(m.win);
  m.records();
  // The same width does nothing, not even a repaint of the last line (its steps are not read).
  let reads = 0;
  const counted = M(3);
  const steps = counted.steps;
  Object.defineProperty(counted, 'steps', { get() { reads += 1; return steps; } });
  paintRunLine(m.host, counted);
  reads = 0;
  m.resize(200);
  assert.equal(reads, 0, 'no repaint');
  assert.deepEqual(m.records(), [], 'the same width writes nothing');
  // The fonts arrive: the names are read again.
  const before = m.reads();
  ready();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(m.reads() - before, 8);
  // A new set of steps at a width already known: its names are written, then measured, on that paint.
  m.resize(1150);
  paintRunLine(m.host, chainLine());
  assert.equal(m.host.querySelector('.rl').dataset.names, '1');
  assert.deepEqual(m.watching().map((o) => [...o.targets][0]), [m.host.querySelector('.rl-track')], 'the new track, alone');
  // A null line lets go of the observer; a line after it watches again.
  paintRunLine(m.host, null);
  assert.equal(m.watching().length, 0);
  paintRunLine(m.host, M(3));
  assert.equal(m.watching().length, 1);
  // A new set of steps painted at a given width: the old track's observer is let go (and none is made for that paint).
  paintRunLine(m.host, chainLine(), WIDE);
  assert.equal(m.watching().length, 0);
  paintRunLine(m.host, chainLine());
  assert.equal(m.watching().length, 1);
  // The host left the page: the next answer lets go.
  m.host.remove();
  m.resize(900);
  assert.equal(m.watching().length, 0);
});

test('after a null line: the fonts repaint nothing, the same steps are watched again; a glide before the first width never plays', async () => {
  const { paintRunLine } = await painter();
  // The fonts arrive after a null line: the old line is not painted again, so the host stays hidden.
  const f = mount();
  let ready;
  Object.defineProperty(f.doc, 'fonts', { configurable: true, value: { ready: new Promise((r) => { ready = r; }) } });
  paintRunLine(f.host, M(3), WIDE);
  paintRunLine(f.host, null);
  ready();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(f.host.hidden, true);
  // The same steps after a null line keep their skeleton: they are watched again, and the width still reaches them.
  const m = observed();
  paintRunLine(m.host, M(3));
  paintRunLine(m.host, null);
  paintRunLine(m.host, M(3));
  assert.equal(m.watching().length, 1);
  m.resize(1150);
  assert.equal(m.host.querySelector('.rl').dataset.names, '1');
  // A glide recorded before the first width (moment 1, then 2, both at width 0): the first width is still, so it never plays.
  const g = mount();
  paintRunLine(g.host, M(1));
  paintRunLine(g.host, M(2));
  paintRunLine(g.host, M(2), WIDE);
  assert.deepEqual(moving(g.host), []);
});

test('late fonts measure only the skeleton on the page: not one the steps replaced, not a host that left', async () => {
  const { paintRunLine } = await painter();
  const late = (m) => {
    let go;
    Object.defineProperty(m.doc, 'fonts', { configurable: true, value: { ready: new Promise((r) => { go = r; }) } });
    return async () => { go(); await new Promise((r) => setTimeout(r, 0)); };
  };
  const m = observed();
  const arrive = late(m);
  paintRunLine(m.host, M(3));
  m.resize(1150);
  paintRunLine(m.host, chainLine());
  const before = m.reads();
  await arrive();
  assert.equal(m.reads() - before, 12, 'the 6 names and bubbles on the page, read once');
  const g = observed();
  const arrives = late(g);
  paintRunLine(g.host, M(3));
  g.resize(1150);
  g.host.remove();
  const was = g.reads();
  await arrives();
  assert.equal(g.reads() - was, 0);
});

/** Split, Plan, Sweep and one plan's stop (a sequence's line in the chat card): the same step ids, the last name given. */
const planLine = (last) => L(at({ stepper: chain(4, ['Split', 'Plan', 'Sweep', last]), steps: ledger([{ node: 'n_s1' },
  { node: 'n_s2' }]) }, 'x:n_s2:1'));
const PLAN_TITLE = 'Remove worca levels and the leaderboard from the product';

test('a caller\'s width and narrowness hold when the painter repaints by itself: the fonts watch nothing, the names stay off', async () => {
  const { paintRunLine } = await painter();
  // The chat card's paint: a width and `narrow` given. Names this short would fit the run page's rule at 378px.
  const m = observed();
  let ready;
  Object.defineProperty(m.doc, 'fonts', { configurable: true, value: { ready: new Promise((r) => { ready = r; }) } });
  paintRunLine(m.host, planLine('Plan 1'), { width: 378, narrow: true });
  assert.equal(m.host.querySelector('.rl').dataset.names, '0');
  ready();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(m.watching().length, 0, 'a width was given: the fonts\' repaint watches nothing');
  m.resize(378);
  assert.equal(m.host.querySelector('.rl').dataset.names, '0', 'narrow holds');
  assert.equal(m.host.querySelector('.rl-foot').hidden, false, 'the footer stays');
  assert.equal(m.host.querySelector('.rl-zone').style.height, '52px');
  // The run page's paint (no width given) is still watched, and the fonts' repaint keeps it so.
  const p = observed();
  let go;
  Object.defineProperty(p.doc, 'fonts', { configurable: true, value: { ready: new Promise((r) => { go = r; }) } });
  paintRunLine(p.host, planLine('Plan 1'));
  go();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(p.watching().length, 1);
  p.resize(378);
  assert.equal(p.host.querySelector('.rl').dataset.names, '1');
});

test('a name that changes under the same steps is measured again: one that no longer fits takes the names off', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  let asked = 0;
  const opts = { width: 378, textWidth: (l, w) => { asked += 1; return tw(l, w); } };
  const short = planLine('Plan 1');
  const long = planLine(PLAN_TITLE);
  assert.equal(short.key, long.key, 'the same steps: one skeleton');
  paintRunLine(m.host, short, opts);
  assert.equal(m.host.querySelector('.rl').dataset.names, '1');
  assert.equal(asked, 8);
  paintRunLine(m.host, short, opts);
  assert.equal(asked, 8, 'the same names are not read again');
  paintRunLine(m.host, long, opts);
  assert.equal(asked, 16, 'a new name: read again');
  assert.equal(m.host.querySelector('.rl').dataset.names, '0', 'the plan\'s title does not fit under its dot');
  assert.equal(m.host.querySelector('.rl-foot').hidden, false);
  assert.equal(all(m.host, '.rl-lb')[3].textContent, PLAN_TITLE);
  paintRunLine(m.host, short, opts);
  assert.equal(m.host.querySelector('.rl').dataset.names, '1', 'and back');
});

test('a glide never replays: a host shown again lands still, and a glide\'s classes go once its own animation ended', async () => {
  const { paintRunLine } = await painter();
  // A glide, then the host hidden (the observer answers 0) and shown again: a CSS animation would start over on the show,
  // so the show is a still paint and the glide's classes go.
  const m = observed();
  paintRunLine(m.host, M(1));
  m.resize(1150);
  await settle(m.win);
  paintRunLine(m.host, M(2));
  assert.deepEqual(moving(m.host), ['rl-pill is-off out-r', 'rl-pill is-cur in-l']);
  m.resize(0);
  m.resize(1150);
  assert.deepEqual(moving(m.host), [], 'shown again: the glide does not play over');
  assert.equal(has(m.host.querySelector('.rl'), 'is-still'), true);
  await settle(m.win);
  assert.equal(has(m.host.querySelector('.rl'), 'is-still'), false);
  // A glide painted while the host is hidden does not play when it shows.
  m.resize(0);
  paintRunLine(m.host, M(3));
  m.resize(1150);
  assert.deepEqual(moving(m.host), []);
  assert.equal(all(m.host, '.rl-pill')[2].className, 'rl-pill is-cur');
  // A glide's own animation ends: that class goes from that pill (never earlier: a class removed mid-glide jumps the
  // bubble to its end), and the same frame after it writes nothing and brings no glide back.
  const g = mount();
  paintRunLine(g.host, M(1), WIDE);
  await settle(g.win);
  paintRunLine(g.host, M(2), WIDE);
  const pills = all(g.host, '.rl-pill');
  const ended = (el, animationName) => {
    const e = new el.ownerDocument.defaultView.Event('animationend', { bubbles: true });
    Object.defineProperty(e, 'animationName', { value: animationName });
    el.dispatchEvent(e);
  };
  ended(pills[1], 'rl-fade-in');
  ended(pills[1], 'rl-out-r');
  assert.deepEqual(moving(g.host), ['rl-pill is-off out-r', 'rl-pill is-cur in-l'], 'the fade ends first; out-r is not this pill\'s');
  ended(pills[1], 'rl-in-l');
  assert.deepEqual([pills[0].className, pills[1].className], ['rl-pill is-off out-r', 'rl-pill is-cur']);
  ended(pills[0], 'rl-out-r');
  assert.deepEqual(moving(g.host), []);
  g.records();
  paintRunLine(g.host, M(2), WIDE);
  assert.deepEqual(g.records(), []);
  assert.deepEqual(moving(g.host), []);
  // A null line mid-glide hides the host itself: the glide is cancelled (no end event) and the observer let go (no 0
  // width), so the same line after it lands still.
  const z = mount();
  paintRunLine(z.host, M(1), WIDE);
  await settle(z.win);
  paintRunLine(z.host, M(2), WIDE);
  paintRunLine(z.host, null);
  paintRunLine(z.host, M(2), WIDE);
  assert.deepEqual(moving(z.host), []);
  assert.equal(has(z.host.querySelector('.rl'), 'is-still'), true);
  // An end event from a skeleton new steps replaced touches nothing of the new one's glide.
  const o = mount();
  paintRunLine(o.host, M(1), WIDE);
  await settle(o.win);
  paintRunLine(o.host, M(2), WIDE);
  const old = all(o.host, '.rl-pill');
  paintRunLine(o.host, { ...M(1), key: 'other' }, WIDE);
  await settle(o.win);
  paintRunLine(o.host, { ...M(2), key: 'other' }, WIDE);
  ended(old[1], 'rl-in-l');
  paintRunLine(o.host, { ...M(2), key: 'other' }, WIDE);
  assert.equal(all(o.host, '.rl-pill')[1].className, 'rl-pill is-cur in-l');
});

test('lineCache: a hit needs the id, the generation and the signature; the least recently used goes past max', async () => {
  const { lineCache } = await painter();
  const cache = lineCache();
  let made = 0;
  const make = (v) => () => { made += 1; return { v }; };
  const first = cache.get('a', 1, 's', make(1));
  assert.equal(cache.get('a', 1, 's', make(2)), first);
  assert.equal(made, 1);
  assert.deepEqual(cache.get('a', 2, 's', make(3)), { v: 3 }, 'a new generation');
  assert.deepEqual(cache.get('a', 2, 't', make(4)), { v: 4 }, 'a new signature');
  assert.equal(made, 3);
  const lru = lineCache(8);
  const lines = new Map();
  for (let id = 1; id <= 8; id += 1) lines.set(id, lru.get(id, 0, '', make(id)));
  assert.equal(lru.get(1, 0, '', make(-1)), lines.get(1), 'a hit makes 1 the newest');
  lru.get(9, 0, '', make(9));
  made = 0;
  assert.equal(lru.get(1, 0, '', make(-1)), lines.get(1), '1 kept');
  assert.equal(made, 0);
  assert.notEqual(lru.get(2, 0, '', make(-2)), lines.get(2), '2 dropped');
  assert.equal(made, 1);
});

test('the list and the sentence: every step with its text, the bubble\'s current; one sentence when the bubble moves', async () => {
  const { paintRunLine } = await painter();
  const m = mount();
  paintRunLine(m.host, M(1), WIDE);
  const list = m.host.querySelector('ol.rl-steps');
  assert.ok(list.classList.contains('sr-only'));
  assert.deepEqual(all(list, 'li').map((li) => [li.textContent, li.getAttribute('aria-current')]),
    [['Refine Plan · running', 'step'], ['Decompose · not started', null], ['Implementation · not started', null],
      ['Review Implementation · not started', null]]);
  const say = m.host.querySelector('p.rl-say');
  assert.equal(say.getAttribute('role'), 'status');
  assert.ok(say.classList.contains('sr-only'));
  assert.equal(say.textContent, '', 'never on the first paint of a skeleton');
  paintRunLine(m.host, M(2), WIDE);
  assert.equal(say.textContent, 'Step 2 of 4: Decompose, running');
  assert.equal(all(list, 'li')[1].getAttribute('aria-current'), 'step');
  assert.equal(all(list, 'li')[0].getAttribute('aria-current'), null);
  // A task finishing does not speak: the same sayKey, another say.
  const t = mount();
  paintRunLine(t.host, M(3), WIDE);
  paintRunLine(t.host, taskDone(), WIDE);
  assert.equal(t.host.querySelector('.rl-say').textContent, '');
  assert.equal(all(t.host, '.rl-steps li')[2].textContent, 'Implementation · running, task 4 of 8');
  // The bar has nothing to operate: no Tab stop.
  assert.equal(m.host.querySelectorAll('[tabindex], a, button, input, select, textarea').length, 0);
});
