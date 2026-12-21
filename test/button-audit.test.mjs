// test/button-audit.test.mjs — the one-button-style audit (tools/button-audit.mjs) on hand-built DOM; the CDP proofs
// run the same function over every real view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { auditButtons, auditSizes, auditStray, auditSurface, auditType, BUTTON_SPEC, SIZE_SPEC, STRAY_SPEC, SURFACE_SPEC, TYPE_SPEC } from '../tools/button-audit.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

const OK = { borderTopLeftRadius: '6px', borderTopRightRadius: '6px', borderBottomRightRadius: '6px', borderBottomLeftRadius: '6px',
  backgroundImage: 'none', boxShadow: 'none' };
const PILL_CORNERS = { borderTopLeftRadius: '999px', borderTopRightRadius: '999px', borderBottomRightRadius: '999px', borderBottomLeftRadius: '999px' };
function run(html, styles = {}, { height = 32, coarse = false } = {}) {
  const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
  const env = {
    coarse,
    rect: (el) => ({ width: el.hasAttribute('data-hidden') ? 0 : 80, height: Number(el.dataset.h || height) }),
    style: (el) => ({ ...OK, ...(el.classList.contains('btn-pill') ? PILL_CORNERS : {}), fontSize: el.classList.contains('btn-sm') ? '12px' : '13px',
      fontWeight: ['btn-primary', 'btn-soft', 'btn-accent'].some((c) => el.classList.contains(c)) ? '600' : '500', ...(styles[el.id] || {}) }),
  };
  return auditButtons(doc.body, BUTTON_SPEC, env);
}

test('the 3 sizes x 4 variants pass', () => {
  assert.deepEqual(run(`<button class="btn">a</button><button class="btn btn-sm btn-quiet" data-h="28">b</button>
    <button class="btn btn-lg btn-primary" data-h="40">c</button><button class="btn btn-danger">d</button>`), []);
});

test('the Start run split button counts as one primary beside a secondary (D11)', () => {
  assert.deepEqual(run(`<div><div class="btn-split"><button class="btn btn-lg btn-primary" data-h="40">Start run</button>
    <button class="btn btn-lg btn-primary btn-icon btn-split-more" data-h="40" aria-label="More ways to start"></button></div>
    <button class="btn btn-lg" data-h="40">Save</button></div>`), []);
});

test('Memory\'s Defragment │ ▾ split (the health card\'s mini split) passes the audit', () => {
  assert.deepEqual(run(`<div class="mem-health-head"><span class="badge">Healthy</span><div class="btn-split mini mem-defrag-split">
    <button class="btn btn-sm mem-defrag" data-h="28">Defragment</button>
    <button class="btn btn-sm btn-icon mem-defrag-more" data-h="28" aria-label="Defragment options" aria-haspopup="menu"></button></div></div>`), []);
});

test('a button that is not .btn fails as not-the-component (known bug 4)', () => {
  assert.deepEqual(run('<button class="btn-go">Go</button>').map((v) => v.rule), ['not-the-component']);
});

test('a wrong height, a pill corner, a gradient and a resting shadow each fail', () => {
  const rules = run('<button id="p" class="btn" data-h="38">x</button>', {
    p: { borderTopLeftRadius: '999px', backgroundImage: 'linear-gradient(red, blue)', boxShadow: '0 6px 28px #000' } }).map((v) => v.rule);
  assert.deepEqual(rules, ['height', 'corner', 'gradient', 'shadow-at-rest']);
});

test('two size or two variant classes fail', () => {
  assert.deepEqual(run('<button class="btn btn-sm btn-lg btn-primary btn-quiet" data-h="28">x</button>').map((v) => v.rule).slice(0, 2), ['two-sizes', 'two-variants']);
});

test('two primaries in one group of actions fail once', () => {
  assert.deepEqual(run('<div><button class="btn btn-primary">a</button><button class="btn btn-primary">b</button></div>').map((v) => v.rule), ['two-primaries']);
});

test('controls (tabs, nav rows, chips, role=button rows) and hidden buttons are skipped', () => {
  assert.deepEqual(run(`<nav class="nav"><button>Runs</button></nav><button role="tab">Logs</button>
    <button class="filter-chip">All</button><div role="button" class="run-row">Row</div><button class="btn-go" data-hidden>x</button>`), []);
});

test('a made .btn-sm action on the run page bar (.rd-bar-end) is the bar\'s medium size; elsewhere .btn-sm stays 28px/12px', () => {
  const sm13 = { m: { fontSize: '13px' }, p: { fontSize: '13px' } };
  assert.deepEqual(run(`<span class="rd-bar-end"><button class="btn rd-after">Run after</button><span class="rd-actions">
    <button id="p" class="btn btn-sm btn-primary">Answer</button><button id="m" class="btn btn-sm">Archive</button></span></span>`, sm13), []);
  assert.deepEqual(run('<div class="chat-rc-factions"><button id="m" class="btn btn-sm">Archive</button></div>', sm13).map((v) => v.rule), ['height', 'font-size']);
});

test('the chat head\'s tool icons (.chat-tool-icons) are the bar\'s joined group: made .btn-sm, medium there (32px, body size)', () => {
  const icons = (h) => `<span class="tool-icons chat-tool-icons"><button id="t" class="btn btn-sm btn-quiet btn-icon tool-icon" data-h="${h}" aria-label="Terminal"></button></span>`;
  assert.deepEqual(run(icons(32), { t: { fontSize: '13px' } }), []);
  assert.deepEqual(run(icons(28)).map((v) => v.rule), ['height', 'font-size'], 'left at .btn-sm\'s own size it is flagged');
});

test('under a coarse pointer every button must be at least 40px', () => {
  assert.deepEqual(run('<button class="btn">a</button>', {}, { coarse: true }).map((v) => v.rule), ['height']);
  assert.deepEqual(run('<button class="btn">a</button>', {}, { coarse: true, height: 40 }), []);
});

test('auditButtons and auditSurface are self-contained: their source runs after a round-trip through Function', () => {
  const fn = new Function(`return (${auditButtons})`)();
  const doc = new JSDOM('<body><button>x</button></body>').window.document;
  assert.equal(fn(doc.body, JSON.parse(JSON.stringify(BUTTON_SPEC)), { rect: () => ({ width: 1, height: 1 }), style: () => ({}) })[0].rule, 'not-the-component');
  const surf = new Function(`return (${auditSurface})`)();
  const d2 = new JSDOM('<body><button class="tab">x</button></body>').window.document;
  assert.equal(surf(d2.body, JSON.parse(JSON.stringify(SURFACE_SPEC)), { rect: () => ({ width: 1, height: 36 }), style: () => ({}) })[0].rule, 'control-height');
});

test('corners are the 6px control token (decided 2026-10-19)', () => {
  assert.deepEqual(BUTTON_SPEC.corners, ['6px', '0px']);
});

// The specs are drawn from the registry (tools/kit/registry.mjs); the numbers are written out here so that a wrong
// registry value cannot agree with itself.
test('the specs read the registry and keep the literal sizes: 28 / 32 / 40, 12 / 13px, the 6px corner and the pill', () => {
  assert.deepEqual(BUTTON_SPEC.sizes, ['btn-sm', 'btn-lg']);
  assert.deepEqual(BUTTON_SPEC.variants, ['btn-primary', 'btn-quiet', 'btn-danger']);
  assert.deepEqual(BUTTON_SPEC.heights, { 'btn-sm': 28, '': 32, 'btn-lg': 40 });
  assert.deepEqual(BUTTON_SPEC.fontSizes, { 'btn-sm': '12px', '': '13px', 'btn-lg': '13px' });
  assert.deepEqual(BUTTON_SPEC.corners, ['6px', '0px']);
  assert.deepEqual(BUTTON_SPEC.shapes, { 'btn-pill': { height: 40, corner: '999px', fontSize: '13px' } });
  assert.deepEqual(BUTTON_SPEC.tones, { 'btn-soft': { weight: '600' }, 'btn-accent': { weight: '600' } });
  assert.deepEqual(SURFACE_SPEC.heights, [28, 32, 40]);
  assert.deepEqual(SIZE_SPEC.chips.split(',').sort(), ['.badge', '.flag-chip', '.issue-sev', '.tp-kind', '.sk-kind', '.team-chip .kind',
    '.hd-ov-file-kind', '.ask-mcard-kind', '.wf-log-live', '.kind-chip'].sort());
  for (const spec of [BUTTON_SPEC, SURFACE_SPEC, SIZE_SPEC, STRAY_SPEC, TYPE_SPEC]) assert.deepEqual(JSON.parse(JSON.stringify(spec)), spec, 'JSON-safe: the CDP proofs pass them into the page');
});

test('the controls and stray lists hold each selector once, and the library\'s own selectors are in them', () => {
  for (const list of [BUTTON_SPEC.controls, STRAY_SPEC.allow]) assert.equal(new Set(list).size, list.length);
  for (const sel of ['.tab', '.seg button', '.switch', '.info-tip', '.row-btn', '.link-btn', '.btn-split-menu button', '.hd-tab', '.pd-tab']) assert.ok(BUTTON_SPEC.controls.includes(sel), sel);
  for (const sel of ['.tab', '.seg button', '.switch', '.info-tip', '.row-btn', '.filter-chip']) assert.ok(STRAY_SPEC.allow.includes(sel), sel);
});

test('a .tab button is a control, not a stray button (D4)', () => {
  assert.deepEqual(run('<div class="tabs"><button class="tab on">General</button></div>'), []);
});

test('long-label: more than 3 words of visible text fail; "Approve with N open issue(s)", "Browse these N plugins", "N notes from the manifest", "Enter an id instead", "Default for new runs", "Override a helper job" and long aria-labels pass (A14)', () => {
  assert.deepEqual(run('<button class="btn">Continue with what you have</button>').map((v) => [v.rule, v.got]),
    [['long-label', 'Continue with what you have']]);
  assert.deepEqual(run('<button class="btn">Approve with 1 open issue</button><button class="btn">Approve with 3 open issues</button><button class="btn">Browse these 3 plugins</button><button class="btn btn-sm btn-quiet" data-h="28">1 note from the manifest</button><button class="btn btn-sm btn-quiet" data-h="28">2 notes from the manifest</button><button class="btn btn-quiet">Enter an id instead</button>'), []);
  assert.deepEqual(run('<button class="btn btn-sm" data-h="28">Default for new runs</button><button class="btn btn-sm" data-h="28"><span class="ic" aria-hidden="true"></span>Override a helper job</button>'), []);
  assert.deepEqual(run('<button class="btn btn-quiet">Enter a model id instead</button>').map((v) => v.rule), ['long-label'], 'only the decided words');
  assert.deepEqual(run('<button class="btn btn-sm" data-h="28">Default for all new runs</button><button class="btn btn-sm" data-h="28">Override another helper job</button>').map((v) => v.rule),
    ['long-label', 'long-label'], 'only the decided words');
  assert.deepEqual(run('<button class="btn btn-icon" aria-label="Open the run in a new window right now"></button>'), []);
});

/** auditSurface on hand-built DOM: `rects` / `styles` by id; everything else is a visible 80x32 static box. */
function surface(html, { styles = {}, heights = {}, sizes = {} } = {}) {
  const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
  const env = {
    rect: (el) => ({ width: 80, height: heights[el.id] ?? 32 }),
    size: (el) => sizes[el.id] || { scroll: 0, client: 0 },
    style: (el) => ({ position: 'static', boxShadow: 'none', backgroundColor: 'rgba(0, 0, 0, 0)',
      borderTopWidth: '0px', borderRightWidth: '0px', borderBottomWidth: '0px', borderLeftWidth: '0px',
      borderTopStyle: 'none', borderRightStyle: 'none', borderBottomStyle: 'none', borderLeftStyle: 'none', ...(styles[el.id] || {}) }),
  };
  return auditSurface(doc.body, SURFACE_SPEC, env).map((v) => v.rule);
}
const BORDER = { borderTopWidth: '1px', borderRightWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px',
  borderTopStyle: 'solid', borderRightStyle: 'solid', borderBottomStyle: 'solid', borderLeftStyle: 'solid' };

test('auditSurface: each rule returns for its failing fixture (review A–C)', () => {
  assert.deepEqual(surface('<button class="tab" id="t">x</button>', { heights: { t: 36 } }), ['control-height']);
  assert.deepEqual(surface('<button class="chat-feat-tab" id="a">x</button>', { heights: { a: 36 } }), ['control-height']);
  assert.deepEqual(surface('<button class="info-tip" id="i">i</button>', { heights: { i: 16 } }), ['control-height']);
  assert.deepEqual(surface('<div id="d">x</div>', { styles: { d: { boxShadow: 'rgba(0, 0, 0, 0.1) 0px 6px 28px 0px' } } }), ['shadow-at-rest']);
  assert.deepEqual(surface('<button class="tab" id="t">x</button>', { styles: { t: { backgroundColor: 'rgb(25, 25, 27)' } } }), ['boxed-tab']);
  assert.deepEqual(surface('<div class="ask-card" id="c"><div id="n">x</div></div>', { styles: { c: BORDER, n: BORDER } }), ['nested-border']);
  assert.deepEqual(surface('<div class="run-prog-fill" id="b"></div>', { styles: { b: { backgroundColor: 'rgb(91, 166, 204)' } } }), ['blue-bar']);
  assert.deepEqual(surface('<div class="tabs"><span class="flag-chip">Beta</span></div>'), ['chip-outside-label']);
});

test('auditSurface: the passing fixture returns nothing', () => {
  assert.deepEqual(surface(`<div class="tabs"><button class="tab">General <span class="flag-chip">Beta</span></button></div>
    <button class="chat-feat-tab" id="a">Build</button><button class="info-tip" id="i">i</button>
    <div id="f">menu</div><section class="card" id="c"><div class="file" id="fz">Choose files</div></section>`, { heights: { a: 32, i: 28 },
    styles: { f: { position: 'fixed', boxShadow: 'rgba(0, 0, 0, 0.1) 0px 6px 28px 0px' }, c: BORDER, fz: BORDER } }), []);
});

// Static markup, without layout: every button in index.html, including the ones inside <template> (cloned at runtime,
// and invisible to querySelectorAll on the document), is the one component or a D10 control.
test('every button in ui/public/index.html is .btn or a control (D20, known bug 4)', () => {
  const html = readIndexHtml();
  const doc = new JSDOM(html).window.document;
  const roots = [];
  const collect = (root) => { roots.push(root); for (const t of root.querySelectorAll('template')) collect(t.content); };
  collect(doc);
  const controls = BUTTON_SPEC.controls.join(',');
  const bad = roots.flatMap((r) => [...r.querySelectorAll('button, input[type="button"], input[type="submit"]')])
    .filter((b) => !b.classList.contains('btn') && !b.closest(controls))
    .map((b) => `${b.id ? `#${b.id}` : b.tagName.toLowerCase()}${[...b.classList].map((c) => `.${c}`).join('')}`);
  assert.deepEqual(bad, []);
});

test('the Chat › Plans row and the release row links are controls, not §1.2 buttons (impl review 2)', () => {
  const doc = new JSDOM(`<ul><li class="chat-home-plan"><button class="chat-home-plan-open">Charts</button></li></ul>
    <div class="release-row"><button class="release-row-edit">Edit</button></div>`).window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.closest(controls)).map((b) => b.className), []);
});

test('B7: the run page\'s "Add tags" is a quiet sm button with a short label — no finding', () => {
  assert.deepEqual(run('<button class="btn btn-sm btn-quiet tag-line-btn" data-h="28">Add tags</button>'), []);
});

test('QA 1: a truncated badge fails the surface audit; a whole one passes', () => {
  assert.deepEqual(surface('<button class="btn" id="t"><span class="flag-badge" id="b">Labs</span></button>',
    { heights: { t: 60 }, sizes: { b: { scroll: 81, client: 59 } } }), ['badge-truncated']);
  assert.deepEqual(surface('<button class="btn" id="t"><span class="flag-badge" id="b">Labs</span></button>',
    { heights: { t: 60 }, sizes: { b: { scroll: 81, client: 81 } } }), []);
});

test('a label that types "+" fails as typed-plus; the plus icon passes; nothing is excused any more', () => {
  assert.deepEqual(run('<button class="btn">+ Add folder</button>').map((v) => v.rule), ['typed-plus']);
  assert.deepEqual(run('<button class="btn"><span class="ic"></span>Add folder</button>'), []);
  assert.deepEqual(run('<button class="btn">+ Add server</button>').map((v) => v.rule), ['typed-plus']);
  assert.deepEqual(run('<button class="btn">+3</button>'), []);
});

test('auditSizes: a 46px field, a 24px segment and a 21px chip fail; a listed debt field is skipped', () => {
  const doc = new JSDOM(`<body><select id="a"></select><div class="wm-filters"><select class="select" id="b"></select></div>
    <div class="seg"><button id="c">Day</button></div><span class="badge" id="d">Beta</span></body>`).window.document;
  const heights = { a: 46, b: 46, c: 24, d: 21 };
  const env = { rect: (el) => ({ width: 10, height: heights[el.id] ?? 0 }), style: () => ({ borderTopLeftRadius: '6px' }) };
  const got = auditSizes(doc.body, { ...SIZE_SPEC, debt: ['.wm-filters .select'] }, env).map((v) => v.rule);
  assert.deepEqual(got, ['field-height', 'seg-height', 'chip-height']);
  const ok = { a: 32, b: 46, c: 28, d: 18 };
  assert.deepEqual(auditSizes(doc.body, { ...SIZE_SPEC, debt: ['.wm-filters .select'] },
    { ...env, rect: (el) => ({ width: 10, height: ok[el.id] ?? 0 }) }), []);
  // An 18px chip whose label overflows its box fails as chip-truncated.
  const clipped = auditSizes(doc.body, { ...SIZE_SPEC, debt: ['.wm-filters .select'] },
    { ...env, rect: (el) => ({ width: 10, height: ok[el.id] ?? 0 }), over: (el) => el.id === 'd' });
  assert.deepEqual(clipped.map((v) => v.rule), ['chip-truncated']);
});

test('auditType: 12.5px and 13.33px text fail once per signature; steps, em code, a skipped graph and hidden text pass', () => {
  const doc = new JSDOM(`<body><p id="a" class="m">x</p><p id="b" class="m">y</p><button id="c">Go</button>
    <span id="d">ok</span><code id="h">npm test</code><div class="run-flow"><span id="e">node</span></div><span id="g">hid</span></body>`).window.document;
  const size = { a: '12.5px', b: '12.5px', c: '13.3333px', d: '12px', h: '11.96px', e: '9.5px', g: '10px' };
  const env = { style: (el) => ({ fontSize: size[el.id] || '13px' }),
    rect: (el) => (el.id === 'g' ? { width: 0, height: 0 } : { width: 10, height: 10 }) };
  assert.deepEqual(auditType(doc.body, TYPE_SPEC, env).map((v) => [v.sig, v.got]), [['p.m', '12.5px'], ['button', '13.3333px']]);
});

test('auditType: the Chat home hero (--fs-hero, 32px) is a step of the scale (docs/design-system.md › Type)', () => {
  const doc = new JSDOM('<body><h1 class="chat-home-title">What should worca do?</h1></body>').window.document;
  const env = { style: () => ({ fontSize: '32px' }), rect: () => ({ width: 10, height: 10 }) };
  assert.deepEqual(auditType(doc.body, TYPE_SPEC, env), []);
});

test('auditType: the run page\'s numerals (--fs-display, 28px) are a step of the scale (docs/design-system.md › Type)', () => {
  assert.ok(TYPE_SPEC.sizes.includes(28));
  const doc = new JSDOM('<body><dd class="rov-num-v"><span class="rov-num-n">58</span></dd></body>').window.document;
  const env = { style: () => ({ fontSize: '28px' }), rect: () => ({ width: 10, height: 10 }) };
  assert.deepEqual(auditType(doc.body, TYPE_SPEC, env), []);
});

test('auditSurface: the run page\'s card shell (.rov-card) is a card, so a box bordered inside it fails; it is no control', () => {
  assert.ok(SURFACE_SPEC.cards.includes('.rov-card'));
  assert.deepEqual(surface('<section class="rov-card" id="c"><div class="hd-ov-verdict" id="n">x</div></section>', { styles: { c: BORDER, n: BORDER } }),
    ['nested-border']);
  assert.deepEqual(surface('<section class="rov-card" id="c"><div class="hd-ov-verdict" id="n">x</div></section>', { styles: { c: BORDER } }), []);
  assert.equal(BUTTON_SPEC.controls.some((c) => /rov/.test(c)), false, 'nothing of the run page\'s cards joins the controls');
});

test('auditStray: a button outside .btn and outside the shared controls is listed; .btn, chips, tabs and rows are not', () => {
  const { window } = new JSDOM(`<body><div id="v">
    <button class="btn btn-sm">Ok</button><button class="filter-chip" aria-pressed="true">All</button>
    <button class="tab" role="tab">A</button><button class="wfl-folder row-btn">F</button><div role="button" class="row-btn">R</div>
    <button class="linkish">Show all</button><button class="tp-chip-rm">x</button><div role="button" class="odd">r</div></div></body>`);
  const env = { rect: () => ({ width: 10, height: 10 }) };
  const got = auditStray(window.document.getElementById('v'), STRAY_SPEC, env).map((f) => f.sig);
  assert.deepEqual(got, ['button.linkish', 'button.tp-chip-rm', 'div.odd']);
});
test('auditStray is self-contained (it runs in the page as its source)', () => {
  assert.doesNotThrow(() => new Function(`return (${auditStray})`)());
});
test('typed-plus: no label is excused any more (slice 3 emptied plusDebt)', () => {
  assert.deepEqual(BUTTON_SPEC.plusDebt, []);
});

test('the Schedules page\'s pills (Load more too) are .btn-pill buttons the audit checks; its row toggles and calendar days are controls; "Cancel the N that wait" is a decided label (schedules page, 2026-12-12)', () => {
  // docs/design-system.md › Schedules page: the pills are `.btn.btn-pill` (40px, 999px corner), not controls: every audit
  // rule reaches them. The rows a person opens are the page's own controls. The theme proof (npm run verify:theme, state
  // `schedules`) audits document.body with BUTTON_SPEC as is.
  assert.ok(!BUTTON_SPEC.controls.includes('.sx-pill'), 'the pill excuse is gone: `.btn-pill` is a shape of the component');
  // The library's own selectors excuse them now (4.4): `.row-btn` for a row, `.day-cell` for a calendar day; no feature hook is left.
  for (const hook of ['.row-btn', '.day-cell']) assert.ok(BUTTON_SPEC.controls.includes(hook), hook);
  for (const gone of ['button.sx-row-btn', 'button.sx-cal-day']) assert.ok(!BUTTON_SPEC.controls.includes(gone), `${gone} is a library class now`);
  assert.ok(!BUTTON_SPEC.controls.includes('button.sx-earlier'), 'the Earlier strip is gone');
  assert.deepEqual(run(`<div class="topbar-actions"><button class="btn btn-pill sx-day-btn" data-h="40">Any day</button>
    <a class="btn btn-pill btn-primary" data-h="40" href="#new/schedule">New schedule</a></div>
    <section><button class="btn btn-pill sx-more" data-h="40">Load more</button><button class="row-btn row-btn-card sx-row-btn" data-h="68">Nightly audit</button>
    <button class="day-cell sx-cal-day" data-h="40">11</button><button class="btn btn-pill sx-back-days" data-h="40">Back to all days</button>
    <button class="btn btn-pill" data-h="40">Add a run after this one</button><button class="btn btn-pill btn-primary" data-h="40">Start the next anyway</button></section>
    <div><button class="btn btn-sm btn-quiet is-danger sx-cancel-waiting" data-h="28">Cancel the 4 that wait</button></div>
    <div><button class="btn btn-sm btn-quiet" data-h="28">Cancel the 1 that waits</button></div>`), []);
  // The pill is a shape, not an excuse: a plain .btn with that corner still fails, and so does a pill that is not 40px.
  const pill = { borderTopLeftRadius: '999px', borderTopRightRadius: '999px', borderBottomRightRadius: '999px', borderBottomLeftRadius: '999px' };
  assert.deepEqual([...new Set(run('<button id="p" class="btn">x</button>', { p: pill }).map((v) => v.rule))], ['corner']);
  assert.deepEqual(run('<button class="btn btn-pill" data-h="32">x</button>').map((v) => v.rule), ['height']);
  assert.deepEqual(run('<button id="p" class="btn btn-pill" data-h="40">x</button>', { p: { borderTopLeftRadius: '6px' } }).map((v) => v.rule), ['corner']);
  assert.deepEqual(run('<button id="p" class="btn btn-pill" data-h="40">x</button>', { p: { fontSize: '12px' } }).map((v) => v.rule), ['font-size']);
  assert.deepEqual(run('<button class="btn btn-pill" data-h="40">Four words are too many</button>').map((v) => v.rule), ['long-label'], 'the three-word rule now reaches the pills');
});

test('BUTTON_SPEC.shapes and .tones: the pill is 40px, 999px, 13px; the soft and accent tones weigh 600 (registry, step 1b)', async () => {
  assert.deepEqual(BUTTON_SPEC.shapes, { 'btn-pill': { height: 40, corner: '999px', fontSize: '13px' } });
  assert.deepEqual(BUTTON_SPEC.tones, { 'btn-soft': { weight: '600' }, 'btn-accent': { weight: '600' } });
  const { COMPONENTS } = await import('../tools/kit/registry.mjs');
  const button = COMPONENTS.find((c) => c.id === 'button');
  const shape = button.shapes.find((x) => x.class === 'btn-pill');
  assert.deepEqual([shape.height, shape.corner, shape.fontSize], [40, '999px', '13px']);
  for (const t of ['btn-soft', 'btn-accent']) assert.equal(button.tones.find((x) => x.class === t).weight, '600', t);
});

test('a tone sets the weight: a soft or accent button at 500 fails, at 600 passes; a plain primary stays 600', () => {
  assert.deepEqual(run('<button id="a" class="btn btn-pill btn-soft" data-h="40">Later</button>', { a: { fontWeight: '500' } }).map((v) => v.rule), ['font-weight']);
  assert.deepEqual(run('<button class="btn btn-primary btn-pill btn-accent" data-h="40">Start</button>'), []);
  assert.deepEqual(run('<button id="a" class="btn btn-primary btn-pill btn-accent" data-h="40">Start</button>', { a: { fontWeight: '500' } }).map((v) => v.rule), ['font-weight']);
});

test('the three-word rule: the Schedules labels are decided; widget, chip and run-card buttons skip it, a pill elsewhere does not', () => {
  for (const label of ['Back to all days', 'Add a run after this one', 'Start the next anyway']) {
    assert.deepEqual(run(`<button class="btn btn-pill" data-h="40">${label}</button>`), [], label);
  }
  assert.deepEqual(BUTTON_SPEC.longLabelIn, ['.chat-widget-btns', '.chat-widgets-chip', '.chat-run-acts']);
  assert.deepEqual(run('<div class="chat-widget-btns"><button class="btn btn-pill btn-soft" data-h="40">Waiting for your answer</button></div>'), []);
  assert.deepEqual(run('<div class="chat-run-acts"><button class="btn btn-pill btn-soft" data-h="40">Open the finished run</button></div>'), []);
  assert.deepEqual(run('<div class="topbar"><button class="btn btn-pill btn-soft" data-h="40">Waiting for your answer</button></div>').map((v) => v.rule), ['long-label']);
  // The skip is for that one rule: a wrong height in the same row is still found.
  assert.deepEqual(run('<div class="chat-widget-btns"><button class="btn btn-pill btn-soft" data-h="32">Waiting for your answer</button></div>').map((v) => v.rule), ['height']);
});

test('.sx-ns-ok is a plain primary pill since the cleanup (decision D8): weight 600, no exemption left', () => {
  assert.deepEqual(BUTTON_SPEC.weightExempt, []);
  assert.deepEqual(run('<button id="o" class="btn btn-primary btn-pill sx-ns-ok" data-h="40">Schedule</button>', { o: { fontWeight: '500' } }).map((v) => v.rule), ['font-weight']);
  assert.deepEqual(run('<button class="btn btn-primary btn-pill sx-ns-ok" data-h="40">Schedule</button>'), []);
  assert.deepEqual(run('<button id="o" class="btn btn-primary btn-pill" data-h="40">Schedule</button>', { o: { fontWeight: '500' } }).map((v) => v.rule), ['font-weight']);
});

test('a line head\'s Open run is a Link button (.link-btn.link-btn-line), a library control (4.4)', () => {
  assert.ok(BUTTON_SPEC.controls.includes('.link-btn'));
  assert.ok(!BUTTON_SPEC.controls.includes('button.sx-line-open'), 'no feature hook: the library class excuses it');
  const html = '<div class="sx-line-head"><h3 class="sx-line-title">Defragment: store</h3><button class="link-btn link-btn-ink link-btn-line sx-line-open" data-h="24">Open run</button></div>';
  assert.deepEqual(run(html), []);
  // Without the library class it is a button outside the one component.
  const doc = new JSDOM('<!doctype html><body><div class="sx-line-head"><button class="sx-line-open">Open run</button></div></body>').window.document;
  const env = { rect: () => ({ width: 60, height: 24 }), style: () => OK };
  assert.deepEqual(auditButtons(doc.body, BUTTON_SPEC, env).map((v) => [v.sig, v.rule]), [['button.sx-line-open', 'not-the-component']]);
});

test('the New schedule dialog\'s Close, Cancel and Schedule are .btn-pill buttons; its chips and text buttons are library controls (new schedule dialog, 4.4)', () => {
  // docs/design-system.md › Schedules page › New schedule dialog: Close, Cancel and Schedule are 40px pills (999px
  // corner) the audit checks; the presets and days are Filter chips and the More / Change buttons are Link buttons, so no
  // feature hook is left in the controls list. Task 8's check 19 audits #schedule-dialog with BUTTON_SPEC as is.
  for (const hook of ['button.sx-ns-day', 'button.sx-ns-more', 'button.sx-ns-change', 'button.sx-ns-tz-change', 'button.sx-ns-retry']) {
    assert.ok(!BUTTON_SPEC.controls.includes(hook), `${hook} is a library class now`);
  }
  for (const hook of ['.link-btn', '[class*="chip"]']) assert.ok(BUTTON_SPEC.controls.includes(hook), hook);
  for (const gone of ['.sx-ns-close', '.sx-ns-cancel', '.sx-ns-ok']) assert.ok(!BUTTON_SPEC.controls.includes(gone), `${gone} is a pill the audit reaches`);
  const pill = { borderTopLeftRadius: '999px', borderTopRightRadius: '999px', borderBottomRightRadius: '999px', borderBottomLeftRadius: '999px' };
  assert.deepEqual(run(`<div id="schedule-dialog" class="viewer-modal sx-ns-modal"><div class="card sx-ns dlg dlg-sheet">
    <div class="dlg-head"><button class="btn btn-quiet btn-pill btn-icon sx-ns-close" data-h="40" aria-label="Close"></button></div>
    <div class="dlg-body"><button class="filter-chip filter-chip-pill sx-ns-chip" aria-pressed="true" data-h="40">Every day</button>
    <button id="d" class="filter-chip filter-chip-pill filter-chip-round sx-ns-day" aria-pressed="false" data-h="40" aria-label="Monday">Mo</button>
    <button class="link-btn link-btn-quiet link-btn-tall sx-ns-more" data-h="40">More than once a day</button><button class="link-btn link-btn-ink link-btn-tall sx-ns-change" data-h="40">Change</button>
    <button class="link-btn link-btn-ink link-btn-tall sx-ns-tz-change" data-h="40">Change</button><button class="link-btn link-btn-ink link-btn-tall sx-ns-retry" data-h="40">Try again</button></div>
    <div class="dlg-foot"><button class="btn btn-pill sx-ns-cancel" data-h="40">Cancel</button>
    <button class="btn btn-primary btn-pill sx-ns-ok" data-h="40">Schedule</button></div></div></div>`, { d: pill }), []);
  // The excuse is the pill's own: a plain .btn with that corner still fails.
  assert.deepEqual([...new Set(run('<button id="p" class="btn btn-lg" data-h="40">x</button>', { p: pill }).map((v) => v.rule))], ['corner']);
});

test('the setup guide\'s nav, tiles, list rows and role triggers are controls; its four long labels are decided (setup guide)', () => {
  // docs/design-system.md: the guide's own controls (ui/public/setup-assistant/*.mjs). npm run verify:setup-guide
  // (check C7) audits the card with BUTTON_SPEC as is.
  for (const hook of ['button.sg-nav-step', 'button.sg-tile', 'button.sg-missing', 'button.sg-role-pick', 'button.sg-src', 'button.sg-add-tile']) {
    assert.ok(BUTTON_SPEC.controls.includes(hook) && STRAY_SPEC.allow.includes(hook), hook);
  }
  const html = `<div id="setup-modal" class="viewer-modal confirm-modal setup-modal"><div class="card setup-card sg-card">
    <div class="card-head sg-head"><nav class="sg-nav"><button class="sg-nav-step" data-step="welcome" aria-current="step"><span class="sg-nav-bar"></span><span class="sg-nav-label">Welcome</span></button>
    <button class="sg-nav-step" data-step="network"><span class="sg-nav-bar"></span><span class="sg-nav-label">Network</span></button></nav></div>
    <div class="sg-body"><button class="sg-tile sg-harness" aria-pressed="true" data-h="120">Claude Code</button>
    <button class="sg-list-head sg-missing" aria-expanded="false" data-h="56">Not on this machine</button>
    <button class="sg-role-pick" aria-haspopup="menu" data-h="48">Haiku 5.5</button>
    <button class="sg-list-head sg-src" aria-expanded="false" data-h="56">GitHub Copilot 2 of 12 added</button>
    <button class="sg-tile sg-add-tile" data-h="70">OpenAI-compatible</button>
    <button class="btn btn-sm" data-h="28">Sign in with GitHub</button><button class="btn btn-sm" data-h="28">Switch and sign in</button>
    <button class="btn btn-sm" data-h="28">Sign out and sign in again</button></div>
    <div class="confirm-actions sg-foot"><button class="btn btn-quiet sg-second sg-share">Share as team setup</button>
    <button class="btn btn-primary sg-primary sg-finish">Finish</button></div></div></div>`;
  assert.deepEqual(run(html), []);
  const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document;
  assert.deepEqual(auditStray(doc.body, STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }), []);
  // A five-word label that is not on the list still fails.
  assert.deepEqual(run('<button class="btn btn-sm" data-h="28">Sign in with GitHub now</button>').map((v) => v.rule), ['long-label']);
});

test('the Marketplace tile and facet rows are controls, not §1.2 buttons (marketplace L10)', () => {
  const doc = new JSDOM('<div id="v"><button class="mk-tile" data-key="off/a">a</button><button class="mk-facet" aria-pressed="true">All plugins</button></div>').window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.closest(controls)).map((b) => b.className), []);
  assert.deepEqual(auditStray(doc.getElementById('v'), STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }), []);
});

test('the Jobs tab\'s harness tiles, role tiles and model pickers are controls, not §1.2 buttons or strays (models-menu P6)', () => {
  for (const hook of ['button.mdl-hx-t', 'button.mdl-tile', 'button.mdl-pick']) {
    assert.ok(BUTTON_SPEC.controls.includes(hook) && STRAY_SPEC.allow.includes(hook), hook);
  }
  const doc = new JSDOM('<div id="v"><button class="mdl-hx-t best on" data-engine="claude" aria-pressed="true">Claude Code</button><button class="mdl-tile" aria-haspopup="menu">Deep thinking</button><button class="mdl-pick inherit" aria-haspopup="menu">From Deep thinking</button></div>').window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.closest(controls)).map((b) => b.className), []);
  assert.deepEqual(auditStray(doc.getElementById('v'), STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }), []);
});

test('the agent icon picker\'s trigger, gallery tiles and tile remove are controls, not §1.2 buttons or strays', () => {
  for (const hook of ['button.aip-preview', 'button.aip-tile', 'button.aip-tile-x']) {
    assert.ok(BUTTON_SPEC.controls.includes(hook) && STRAY_SPEC.allow.includes(hook), hook);
  }
  const doc = new JSDOM('<div id="v"><button class="aip-preview aip-transient" aria-haspopup="true">Default icon</button><button class="aip-tile aip-default" aria-pressed="true"></button><button class="aip-tile" aria-pressed="false"></button><button class="aip-tile-x" aria-label="Remove My logo from the gallery"></button><button class="btn btn-sm aip-upload">Upload image</button></div>').window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.classList.contains('btn') && !b.closest(controls)).map((b) => b.className), []);
  assert.deepEqual(auditStray(doc.getElementById('v'), STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }), []);
});

test('the model picker\'s inherit row is a control; its rows are options and Add model a quiet button', () => {
  assert.ok(BUTTON_SPEC.controls.includes('button.mdl-cols-inherit') && STRAY_SPEC.allow.includes('button.mdl-cols-inherit'));
  const doc = new JSDOM('<div id="v"><button class="menu-item mdl-cols-inherit">inherit</button><button class="menu-item mdl-cols-row" role="option">Opus 5.5</button><button class="btn btn-sm btn-quiet mdl-cols-add">Add model</button></div>').window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.classList.contains('btn') && !b.closest(controls)).map((b) => b.className), []);
  assert.deepEqual(auditStray(doc.getElementById('v'), STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }), []);
});

test('the Update review card\'s commits row is a disclosure control, not a §1.2 button (marketplace P6)', () => {
  assert.ok(BUTTON_SPEC.controls.includes('.mk-upd > button.mk-disc') && STRAY_SPEC.allow.includes('.mk-upd > button.mk-disc'));
  const doc = new JSDOM('<section class="mk-upd"><button type="button" class="mk-disc" aria-expanded="false">2 commits 2441b36 → 735b354</button></section>').window.document;
  const controls = BUTTON_SPEC.controls.join(',');
  assert.deepEqual([...doc.querySelectorAll('button')].filter((b) => !b.classList.contains('btn') && !b.closest(controls)).map((b) => b.className), []);
});

test('slice 3: the facts list\'s Watching and Commit it yourself are controls; a plain button in the card is still a stray', () => {
  assert.ok(BUTTON_SPEC.controls.includes('button.rd-fact-act') && STRAY_SPEC.allow.includes('button.rd-fact-act'));
  const doc = new JSDOM(`<div id="v" class="rd-sheet"><div class="rd-kv"><button type="button" class="rd-fact-act rd-fact-watch">Watching</button>
    <button type="button" class="rd-fact-act">Commit it yourself</button></div><button type="button" class="odd">x</button></div>`).window.document;
  const got = auditStray(doc.getElementById('v'), STRAY_SPEC, { rect: () => ({ width: 10, height: 10 }) }).map((f) => f.sig);
  assert.deepEqual(got, ['button.odd']);
});

test('a state that sets its own weight is read from the registry: the picked button reads 600, like a tone', () => {
  assert.deepEqual(BUTTON_SPEC.states['is-picked'], { weight: '600' });
  const css = readFileSync(new URL('../ui/public/design-system/buttons-component.css', import.meta.url), 'utf8');
  assert.match(css, /\.btn\.is-picked\{[^}]*font-weight:600/, 'the CSS and the registry agree');
});
