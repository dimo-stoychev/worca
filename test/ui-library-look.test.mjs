// test/ui-library-look.test.mjs — feature CSS may place a library component; it may not change how it looks
// (tools/kit/look-rules.mjs). Samples pin each detection rule; the real tree must match the list of known offenders
// in test/fixtures/ui-debt/, which only shrinks. No DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENTS, PATTERNS } from '../tools/kit/registry.mjs';
import { libraryClasses, describe } from '../tools/kit/describe.mjs';
import { LOOK_EXCEPTIONS } from '../tools/kit/exceptions.mjs';
import { cssRules } from '../tools/kit/css-rules.mjs';
import { subjects, markupIndex, findOffenders, entryKey, debtKey, explain, isLibraryFile, inlineLooks, drawsBox, declarations } from '../tools/kit/look-rules.mjs';
import { collect, baselineKeys, runDebt, folderOf, addedSinceBase, GUIDE } from '../tools/kit/debt.mjs';
import { resolveBase } from '../tools/suite-guard.mjs';
import { execFileSync } from 'node:child_process';
import { ratchet } from './helpers/ratchet.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEBT_DIR = join(ROOT, 'test/fixtures/ui-debt');

// ---- samples -----------------------------------------------------------------------------------------------------
const FEATURE = 'ui/public/runs/run-detail.css';
const offenders = (css, js = '', html = '', file = FEATURE) => {
  const markup = markupIndex([{ file: 'ui/public/x.mjs', text: js }, { file: 'ui/public/x.html', text: html }], COMPONENTS);
  return findOffenders({ sheets: [{ file, text: css }], markup, components: COMPONENTS, exceptions: [] });
};
const keys = (r) => [...r.outside, ...r.local].map(entryKey).sort();
const flagged = (css, js, html, file) => keys(offenders(css, js, html, file));
const clean = (css, js, html, file) => assert.deepEqual(flagged(css, js, html, file), []);

test('subjects: descendant, compound, :is() / :where(), :not(), :has(), states and pseudo-elements', () => {
  assert.deepEqual(subjects('.run-head .btn'), ['.btn']);
  assert.deepEqual(subjects('.a.btn.b'), ['.a.btn.b']);
  assert.deepEqual(subjects('.a > .b + .c'), ['.c']);
  assert.deepEqual(subjects('.x:is(.btn,.y):hover').sort(), ['.x.btn', '.x.y']);
  assert.deepEqual(subjects(':where(.a, .b) .c:is(.d, :is(.e, .f))').sort(), ['.c.d', '.c.e', '.c.f']);
  assert.deepEqual(subjects('.btn:not(.on):hover'), ['.btn']);
  assert.deepEqual(subjects('.card:has(> .btn)'), ['.card']);
  assert.deepEqual(subjects('.btn::before'), ['.btn']);
  assert.deepEqual(subjects('.rd-row button:focus-visible'), ['button']);
  assert.deepEqual(subjects('.a .b, .c').sort(), ['.b', '.c']);
});

test('subjects: a weak last compound stands for the compound to its left', () => {
  assert.deepEqual(subjects('.seg .on'), ['.on', '.seg']);
  assert.deepEqual(subjects('.x .btn svg'), ['svg', '.btn']);
  assert.deepEqual(subjects('.x .btn > *'), ['*', '.btn']);
  assert.deepEqual(subjects('.x .is-active'), ['.is-active', '.x']);
});

test('outside override: a look property on a library class or a bare native control fails', () => {
  assert.deepEqual(flagged('.run-head .btn{height:30px;}'), [`${FEATURE} | .run-head .btn | height`]);
  assert.deepEqual(flagged('.x:is(.btn,.y):hover{background:red;}'), [`${FEATURE} | .x:is(.btn,.y):hover | background`]);
  assert.deepEqual(flagged('.panel button{padding:0 4px;}'), [`${FEATURE} | .panel button | padding`]);
  assert.deepEqual(flagged('.seg .on{background:red;}'), [`${FEATURE} | .seg .on | background`]);
  assert.deepEqual(flagged('.x .btn svg{color:red;}'), [`${FEATURE} | .x .btn svg | color`]);
  assert.deepEqual(flagged('.x .btn{border-top-color:red;font-variant-numeric:tabular-nums;outline:0;}'),
    [`${FEATURE} | .x .btn | border-top-color`, `${FEATURE} | .x .btn | font-variant-numeric`, `${FEATURE} | .x .btn | outline`]);
  assert.deepEqual(flagged('.x input{box-shadow:none}'), [`${FEATURE} | .x input | box-shadow`]);
  assert.equal(offenders('.run-head .btn{height:30px;}').outside[0].component, 'button');
});

test('outside override: placement passes, and so do the cases the rules exempt', () => {
  clean('.run-head .btn{margin:0 0 0 auto;width:120px;flex:1 1 auto;gap:4px;display:flex;position:relative;}');
  clean('.card{padding:20px;}');          // height / min-height / padding do not count on a surface (D4)
  clean('.card .on{color:red;}');         // a weak subject stands for a control, field or chip only
  clean('.acc.green{background:red;}');   // `green` is a Badge tone only beside a badge base class
  clean('.nstat.done{color:red;}');
  clean('.x:not(.btn){background:red;}');
  clean('.a:has(.btn){background:red;}');
  clean('.btn{background:red;}', '', '', 'ui/public/design-system/buttons-component.css'); // a library file
  clean('.btn{background:red;}', '', '', 'ui/public/shell/self-hosted.css');
});

test('height, min-height and padding count on a control, field and chip; opacity, filter and text-decoration too', () => {
  assert.equal(flagged('.x .badge{height:20px;}').length, 1);
  assert.equal(flagged('.x .input{min-height:20px;}').length, 1);
  assert.equal(flagged('.x .btn{opacity:.5;}').length, 1);
  assert.equal(flagged('.x .btn{text-decoration:none;}').length, 1);
  assert.equal(flagged('.x .btn{filter:blur(1px);}').length, 1);
  clean('.x .menu{padding:20px;opacity:.5;}');
  assert.equal(flagged('.x .menu{background:red;}').length, 1);
});

test('local look: one failing sample per rule', () => {
  // beside: in one class string with a library control, field or chip class
  assert.deepEqual(flagged('.rd-go{height:20px;}', 'const e = h("div", "btn rd-go");'), [`${FEATURE} | .rd-go | height`]);
  assert.deepEqual(flagged('.pp-send{color:red;}', '', '<span class="badge pp-send">x</span>'), [`${FEATURE} | .pp-send | color`]);
  // control: on a button, select, textarea, input or summary, or role=button|tab|option|switch|menuitem
  assert.deepEqual(flagged('.zz{color:red;}', '', '<button class="zz">x</button>'), [`${FEATURE} | .zz | color`]);
  assert.deepEqual(flagged('.zq{color:red;}', '', '<input class="zq">'), [`${FEATURE} | .zq | color`]);
  assert.deepEqual(flagged('.zs{color:red;}', '', '<summary class="zs">x</summary>'), [`${FEATURE} | .zs | color`]);
  assert.deepEqual(flagged('.zr{color:red;}', '', '<div role="tab" class="zr">x</div>'), [`${FEATURE} | .zr | color`]);
  assert.deepEqual(flagged('.zr{color:red;}', '', '<div class="zr" role="menuitem">x</div>'), [`${FEATURE} | .zr | color`]);
  // named: the last word is btn, button, badge, pill or chip
  for (const w of ['btn', 'button', 'badge', 'pill', 'chip']) assert.deepEqual(flagged(`.my-${w}{color:red;}`), [`${FEATURE} | .my-${w} | color`], w);
  // a local look keeps its component for the message
  assert.equal(offenders('.my-pill{color:red;}').local[0].rule, 'named');
  assert.equal(offenders('.zz{color:red;}', '', '<button class="zz">x</button>').local[0].component, 'button');
  assert.equal(offenders('.rd-go{color:red;}', 'h("div", "btn rd-go")').local[0].component, 'button');
});

test('local look: every JS shape that puts a class on a control', () => {
  const shapes = {
    'helper with a tag and a class string': "const b = h('button', 'zz');",
    'helper with doc first': "const b = make(doc, 'button', 'zz', 'Save');",
    'helper with an options object': "const b = el('button', { className: 'zz', onclick });",
    'options object with class:': "const b = node('button', { class: 'zz' });",
    'ternary literals': "const b = h('button', ok ? 'zz' : 'other');",
    'createElement then .className': "const b = doc.createElement('button');\n  b.className = 'zz';",
    'createElement then classList.add': "const b = document.createElement('button');\n  b.classList.add('zz');",
    'Object.assign': "const b = Object.assign(document.createElement('button'), { className: 'zz', type: 'button' });",
    'btn wrapper, class first': "const b = btn('zz', 'Save', fn);",
    'btn wrapper, label first': "const b = btn('Save', fn, 'zz');",
    'button wrapper': "const b = button(doc, 'zz', onClick);",
    'select tag': "const s = h('select', 'zz');",
    'textarea in doc.createElement': "const s = Object.assign(doc.createElement('textarea'), { className: 'zz' });",
  };
  for (const [name, js] of Object.entries(shapes)) assert.deepEqual(flagged('.zz{color:red;}', js), [`${FEATURE} | .zz | color`], name);
});

test('local look: a btn(…) wrapper\'s label and title words are not classes', () => {
  clean('.view{padding:0;}.stack{color:red;}.run{color:red;}', "const btn = (doc, cls, text) => h(doc, 'button', cls, text);\nbtn(doc, 'btn btn-sm cr-delete-view', 'Delete view');\nbtn(doc, 'btn', 'Stop stack');");
  clean('.view{padding:0;}.stack{color:red;}', "btn('Fit workflow to view', '+', fit); btn('Stop stack', go); btn(doc, 'btn', 'view');");
  // a local definition says which parameters are classes: here the second one
  const js = "function button(doc, cls, label, title) { return h(doc, 'button', cls, label); }\nbutton(doc, 'zz', 'view', 'stack');";
  assert.deepEqual(flagged('.zz{color:red;}.view{color:red;}.stack{color:red;}', js), [`${FEATURE} | .zz | color`]);
});

test('library parts: a part with a name of its own is protected wherever it sits; a generic one only under its component', () => {
  const outside = (css) => offenders(css).outside.map((o) => `${o.selector} | ${o.property} | ${o.className}`);
  assert.deepEqual(outside('.x .tag-chip .tag-x{background:red;}'), ['.x .tag-chip .tag-x | background | tag-x']);
  assert.deepEqual(outside('.x .switch .sw-input{background:red;}'), ['.x .switch .sw-input | background | sw-input']);
  assert.deepEqual(outside('.wiz-proj.opt-row .opt-sub{color:red;}'), ['.wiz-proj.opt-row .opt-sub | color | opt-sub']);
  assert.deepEqual(outside('.x .ic{color:red;}'), [], 'a generic part alone is not the library');
  assert.deepEqual(outside('.x .btn .ic{color:red;}'), ['.x .btn .ic | color | ic']);
  assert.deepEqual(outside('.x .tag-x{margin:0;}'), [], 'placement stays free');
});

test('local look: layout-only hooks, shared state words, strings that are not classes and comments pass', () => {
  clean('.rd-go{margin-left:auto;flex:none;}', 'h("div", "btn rd-go")');
  clean('.is-hot{color:red;}', 'h("button", "is-hot")');
  clean('.bad{color:red;}.ok{color:red;}.err{color:red;}.warn{color:red;}', '', '<button class="bad ok err warn">x</button>');
  clean('.on{color:red;}.active{color:red;}.open{color:red;}.sel{color:red;}.hidden{color:red;}.mono{color:red;}.muted{color:red;}.has-x{color:red;}',
    '', '<button class="on active open sel hidden mono muted has-x is-y has-z">x</button>');
  clean('.zz{color:red;}', "const a = 'btn zz'; const b = ['btn', 'zz']; x.mode = 'zz'; const open = 'open';");
  // `/*` inside a string must not blank the lines after it
  const js = "const g = '**/secrets/** and /* x';\nconst b = h('button', 'zz');\n";
  assert.deepEqual(flagged('.zz{color:red;}', js), [`${FEATURE} | .zz | color`]);
  // a whole-line comment is not markup
  clean('.zz{color:red;}', "// h('button', 'zz');\n/* h('button', 'zz'); */\n * h('button', 'zz');");
  // a plain string that is a class name, outside a class context
  clean('.zz{color:red;}', "const k = 'zz'; const l = ['zz'];");
});

test('local look: the markup scan reads class contexts only', () => {
  assert.equal(flagged('.zz{color:red;}', 'e.classList.add("btn", "zz");').length, 1);
  assert.equal(flagged('.zz{color:red;}', "e.setAttribute('class', 'btn zz');").length, 1);
  assert.equal(flagged('.zz{color:red;}', 'const t = `<div class="btn ${x ? "zz" : ""}">`;').length, 1);
  assert.equal(flagged('.zz{color:red;}', 'm({ cls: "btn zz" });').length, 1);
  assert.equal(flagged('.zz{color:red;}', 'e.className = `btn ${on ? "zz" : ""}`;').length, 1);
  // a class that sits beside a library class that is not a control, field or chip is not local
  clean('.zz{color:red;}', 'h("div", "card zz")');
});

test('token override: feature CSS may not redefine --r-* or --h-*', () => {
  assert.deepEqual(flagged('.run-head{--h-md:36px;--r-sm:2px;--other:1;}'), [`${FEATURE} | .run-head | --h-md`, `${FEATURE} | .run-head | --r-sm`]);
  assert.equal(offenders('.run-head{--h-md:36px;}').local[0].rule, 'token');
  clean(':root{--h-md:36px;}', '', '', 'ui/public/shell/self-hosted.css');
});

test('entries: a selector list is one entry per selector, whitespace is normalised, a value in @media is its own entry', () => {
  assert.deepEqual(flagged('.a .btn,\n  .b   .btn{height:1px;}@media (max-width:1px){.a .btn{height:2px;}}'),
    [`${FEATURE} | .a .btn | height`, `${FEATURE} | .a .btn | height`, `${FEATURE} | .b .btn | height`]);
  assert.deepEqual(flagged('.a .btn{height:1px;}@media (max-width:1px){.a .btn{height:1px;}}'), [`${FEATURE} | .a .btn | height`], 'the same value again is one entry');
  assert.deepEqual(flagged('.a .btn,.b .btn{height:1px;color:red;}'), [`${FEATURE} | .a .btn | color`, `${FEATURE} | .a .btn | height`,
    `${FEATURE} | .b .btn | color`, `${FEATURE} | .b .btn | height`]);
  assert.deepEqual(flagged('@keyframes k{from{color:red}to{color:blue}}.x{margin:0}'), []);
});

test('the analyzer throws on a nested style rule instead of skipping it', () => {
  assert.throws(() => offenders('.a{color:red;.b{color:blue;}}'), /nested style rule/);
  assert.doesNotThrow(() => offenders('@media (min-width:1px){.a{margin:0;}}'));
  assert.throws(() => cssRules('.a{.b{color:red}}', { strict: true }), /nested/);
  assert.equal(cssRules('.a{.b{color:red}}').length, 2, 'the plain reader keeps its behaviour');
});

test('a permanent exception removes its entries and is reported as used', () => {
  const markup = markupIndex([], COMPONENTS);
  const exceptions = [{ file: FEATURE, selector: '.a .btn', properties: ['height'], reason: 'sample' }];
  const r = findOffenders({ sheets: [{ file: FEATURE, text: '.a .btn{height:1px;color:red;}' }], markup, components: COMPONENTS, exceptions });
  assert.deepEqual(keys(r), [`${FEATURE} | .a .btn | color`]);
  assert.deepEqual([...r.usedExceptions], [0]);
});

// ---- messages ----------------------------------------------------------------------------------------------------
test('the message names file, selector, property and component, and never the list of known offenders', () => {
  const r = offenders('.run-head .btn{height:30px;}.my-btn{color:red;}');
  const text = explain([...r.outside, ...r.local]);
  assert.match(text, /New look on a library component in feature CSS\./);
  assert.match(text, /ui\/public\/runs\/run-detail\.css/);
  assert.match(text, /\.run-head \.btn \{ height \}/);
  assert.match(text, /\.btn is Button\. Use a variant or size it has \(btn-sm, btn-lg, btn-primary, …\)/);
  assert.match(text, /design-system\/buttons-component\.css and tools\/kit\/registry\.mjs\. See docs\/design-system\.md › The rule\./);
  assert.match(text, /\.my-btn \{ color \}/);
  assert.match(text, /`\.my-btn` draws its own button\. Use Button \(`\.btn`\)/);
  assert.doesNotMatch(text, /baseline|ui-debt|design-debt/i);
  const tok = explain(offenders('.x{--h-md:1px;}').local);
  assert.match(tok, /--h-md/);
  assert.doesNotMatch(tok, /baseline|ui-debt|design-debt/i);
});

test('a ratchet failure for a new entry carries the message, a stale one names the fix', () => {
  const found = ['a | .x | height'];
  assert.throws(() => ratchet(found, [], 'x', { extra: () => 'New look on a library component in feature CSS.' }), /New look on a library component/);
  assert.throws(() => ratchet([], found, 'x', { stale: (l) => `${l[0]}: no longer in the code: run \`npm run ui:debt -- --prune\`` }), /ui:debt -- --prune/);
  assert.doesNotThrow(() => ratchet(found, found, 'x'));
});

test('an entry that turns from local to outside is the same entry', () => {
  const css = '.btn-mine{height:20px;}';
  const before = keys(offenders(css, 'h("div", "btn btn-mine")'));
  assert.equal(offenders(css, 'h("div", "btn btn-mine")').local.length, 1);
  const registered = COMPONENTS.map((c) => (c.id === 'button' ? { ...c, parts: [...c.parts, 'btn-mine'] } : c));
  const markup = markupIndex([], registered);
  const after = findOffenders({ sheets: [{ file: FEATURE, text: css }], markup, components: registered, exceptions: [] });
  assert.deepEqual(keys(after), before);
  assert.equal(after.outside.length, 1);
});

// ---- the registry (the parts the checks rely on) -----------------------------------------------------------------
test('every guide heading under Components is a component or a pattern', () => {
  const guide = readFileSync(join(ROOT, 'docs/design-system.md'), 'utf8');
  const section = guide.slice(guide.indexOf('\n## Components\n'), guide.indexOf('\n## Patterns\n'));
  const headings = [...section.matchAll(/^### (.+)$/gm)].map((m) => m[1].replace(/\s*\((?:checked|20\d\d-[\d-]+)\)\s*$/, ''));
  const known = new Set([...COMPONENTS.map((c) => c.name), ...PATTERNS.map((p) => p.heading)]);
  assert.deepEqual(headings.filter((h) => !known.has(h)), [], 'a guide heading with no component or pattern');
  for (const p of PATTERNS) assert.ok(p.why, p.heading);
  for (const name of ['Button', 'Split button', 'Copy button', 'Link button', 'Row button', 'Info tip', 'Menu', 'Tabs', 'Segmented control', 'Switch',
    'Checkbox and radio', 'Field', 'Filter chip', 'Chips and badges', 'Tags', 'Key chip', 'Divided rows', 'Table', 'Card', 'Modals', 'Toasts',
    'Empty, loading, error', 'Status dot and symbols', 'Status ring', 'Disclosure', 'Titles and page intro', 'Form message']) {
    assert.ok(COMPONENTS.some((c) => c.name === name), `component ${name}`);
  }
});

test('the registry has unique ids and classes, JSON-safe data, and stays under the size cap', () => {
  assert.equal(new Set(COMPONENTS.map((c) => c.id)).size, COMPONENTS.length);
  assert.deepEqual(JSON.parse(JSON.stringify(COMPONENTS)), COMPONENTS);
  const seen = new Map();
  for (const c of COMPONENTS) {
    assert.ok(['control', 'field', 'chip', 'surface', 'text', 'mark'].includes(c.kind), c.id);
    assert.ok(c.base.length && c.css.length && c.purpose, c.id);
    for (const cls of libraryClasses([c]).keys()) { assert.ok(!seen.has(cls), `${cls} in ${c.id} and ${seen.get(cls)}`); seen.set(cls, c.id); }
  }
  assert.ok(readFileSync(join(ROOT, 'tools/kit/registry.mjs'), 'utf8').split('\n').length < 1000);
});

test('libraryClasses and describe: scoped classes, and the names of what a class list is', () => {
  const lib = libraryClasses(COMPONENTS);
  assert.deepEqual(lib.get('btn'), { component: 'button', role: 'base', scoped: false });
  assert.equal(lib.get('btn-sm').scoped, false);
  assert.deepEqual([lib.get('green').component, lib.get('green').scoped], ['badge', true]);
  assert.equal(lib.get('n').scoped, true);
  assert.equal(lib.has('on'), false, 'a generic state token is never a library class');
  assert.deepEqual(describe('btn btn-sm btn-primary rd-go', COMPONENTS), { component: 'button', variant: 'primary', size: 'small', shape: 'rect', tone: 'neutral' });
  assert.equal(describe('acc green', COMPONENTS), null);
  assert.equal(describe(['badge', 'green'], COMPONENTS).tone, 'green');
});

test('a class attribute selector names its classes: [class~="btn"], and a part match names every library class it can be', () => {
  assert.deepEqual(flagged('.run [class~="btn"]{height:30px;}'), [`${FEATURE} | .run [class~="btn"] | height`]);
  assert.deepEqual(flagged('.run [class="btn btn-sm"]{background:red;}'), [`${FEATURE} | .run [class="btn btn-sm"] | background`]);
  assert.deepEqual(flagged('.run [class*="btn-pri"]{color:red;}'), [`${FEATURE} | .run [class*="btn-pri"] | color`]);
  assert.deepEqual(flagged('.run [class^="badge"]{background:red;}'), [`${FEATURE} | .run [class^="badge"] | background`]);
  clean('.run [class*="zzz-nothing"]{color:red;}');
  clean('.run [data-kind="btn"]{color:red;}');
});

test('a link drawn as a button: a fixed control height, side padding, a fill or an edge and a corner on an <a> or <label> class', () => {
  const box = (css) => drawsBox(declarations(css));
  assert.ok(box('height:32px;padding:0 12px;background:var(--ink);border-radius:6px'));
  assert.ok(box('min-height:40px;padding:0 12px;border:1px solid var(--line-2);border-radius:var(--r-sm)'));
  assert.ok(!box('padding:12px 14px;border-radius:8px;background:var(--field)'), 'a row: its height comes from vertical padding');
  assert.ok(!box('min-height:56px;padding:8px 14px;border:1px solid var(--line-2);border-radius:12px'), 'an option card');
  assert.ok(!box('height:32px;padding:0 12px;border-radius:6px;background:transparent'), 'no fill, no edge');
  assert.ok(!box('height:26px;border-radius:6px;background:var(--ink)'), 'a logo: no side padding');
  const css = '.foo-link{display:inline-flex;height:32px;padding:0 12px;border-radius:6px;background:var(--ink);color:var(--on-ink)}';
  assert.deepEqual(flagged(css, "h('a', { class: 'foo-link', href: '#' })"),
    ['background', 'border-radius', 'color', 'height', 'padding'].map((p) => `${FEATURE} | .foo-link | ${p}`));
  assert.deepEqual(flagged(css, '', '<a class="foo-link" href="#">Go</a>').length, 5);
  clean(css, "h('div', { class: 'foo-link' })");
  clean('.foo-link{color:var(--ink);text-decoration:underline}', "h('a', { class: 'foo-link' })");
});

test('a class name held in a string constant of the same file is read', () => {
  const css = '.foo-go{background:var(--ink);height:32px}';
  assert.deepEqual(flagged(css, "const GO = 'btn foo-go';\nb.classList.add(GO);").length, 2);
  assert.deepEqual(flagged(css, "const GO = 'foo-go';\nconst b = document.createElement('div');\nb.className = GO;\nwrap.append(h('button', { class: GO }));").length, 2);
  clean(css, "const GO = 'foo-go';\nconsole.log(GO);");
});

test('inline paint: a fixed colour, fill, edge or font in a style attribute or a style assignment', () => {
  const look = (text) => inlineLooks([{ file: 'ui/public/x.mjs', text }]).map((o) => `${o.property}: ${o.value}`);
  assert.deepEqual(look('<div style="margin:4px;color:var(--red-ink)"></div>'), ['color: var(--red-ink)']);
  assert.deepEqual(look("el.style.fontFamily = 'var(--mono)';"), ['font-family: var(--mono)']);
  assert.deepEqual(look("el.style.setProperty('background', 'var(--blue)');"), ['background: var(--blue)']);
  assert.deepEqual(look("h('i', { style: 'background: var(--green); width: 4px' })"), ['background: var(--green)']);
  assert.deepEqual(look('el.style.height = `${h}px`; el.style.color = series.color; el.style.background = color;'), [], 'sizes and data colours are content');
  assert.deepEqual(look('<span style="width:${s}px;height:${s}px"></span>'), []);
  assert.deepEqual(look('const g = `background-size:${g}px ${g}px`; el.style.cssText = `background-position:0 0`;'), []);
});

test('the list freezes values: a listed rule whose value changes is a new entry', () => {
  const at = (css) => [...offenders(css).outside].map(debtKey);
  assert.deepEqual(at('.run-head .btn{height:30px;}'), [`${FEATURE} | .run-head .btn | height: 30px`]);
  assert.notDeepEqual(at('.run-head .btn{height:30px;}'), at('.run-head .btn{height:44px;}'));
  assert.deepEqual(at('.run-head .btn{height:30px;}@media (max-width:600px){.run-head .btn{height:40px;}}').length, 2, 'each value is its own entry');
});

test('addedSinceBase: an entry added, swapped in or changed fails; a moved stylesheet and a removed entry pass', () => {
  const root = tmpDir('ui-debt-base-'); const dir = join(root, 'test/fixtures/ui-debt'); mkdirSync(dir, { recursive: true });
  const base = { 'test/fixtures/ui-debt/runs.json': { 'ui/public/runs/a.css': { '.a .btn': ['height: 30px', 'padding: 0 4px'] } },
    [`test/fixtures/ui-debt/${GUIDE}`]: { solidPressed: ['.x.on'] } };
  const git = (args) => {
    if (args[0] === 'ls-tree') return 'runs.json\nstart-counts.json\n' + GUIDE + '\n';
    const path = args[1].split(':')[1]; if (base[path]) return JSON.stringify(base[path]); throw new Error('no such path');
  };
  const write = (runs, guide = { solidPressed: ['.x.on'] }) => {
    for (const f of readdirSync(dir)) writeFileSync(join(dir, f), '{}');
    for (const [k, v] of Object.entries(runs)) writeFileSync(join(dir, `${k}.json`), JSON.stringify(v));
    writeFileSync(join(dir, GUIDE), JSON.stringify(guide));
  };
  write({ runs: { 'ui/public/runs/a.css': { '.a .btn': ['height: 30px'] } } });
  assert.deepEqual(addedSinceBase(root, 'B', git).added, [], 'a removed entry passes');
  write({ chat: { 'ui/public/chat/b.css': { '.a .btn': ['height: 30px', 'padding: 0 4px'] } } });
  assert.deepEqual(addedSinceBase(root, 'B', git).added, [], 'a moved stylesheet passes');
  write({ runs: { 'ui/public/runs/a.css': { '.a .btn': ['height: 44px', 'padding: 0 4px'] } } });
  assert.deepEqual(addedSinceBase(root, 'B', git).added, ['.a .btn | height: 44px'], 'a changed value fails');
  write({ runs: { 'ui/public/runs/a.css': { '.a .btn': ['height: 30px'], '.z .btn': ['color: red'] } } });
  assert.deepEqual(addedSinceBase(root, 'B', git).added, ['.z .btn | color: red'], 'a swap fails');
  write({ runs: {} }, { solidPressed: ['.y.on'] });
  assert.deepEqual(addedSinceBase(root, 'B', git).added, [`${GUIDE} solidPressed | .y.on`], 'a guide list entry swapped in fails');
  assert.ok(addedSinceBase(root, 'B', () => { throw new Error('no dir'); }).skip, 'a base with no lists is skipped');
});

// ---- the real tree -----------------------------------------------------------------------------------------------
const real = collect(ROOT);
const found = [...real.outside, ...real.local].map(debtKey).sort();
const listed = baselineKeys(DEBT_DIR);

test('the tree reads without a nested rule and the library files own no feature selector', () => {
  assert.ok(real.sheets > 100, 'sheets read');
  assert.ok(isLibraryFile('ui/public/design-system/card-lists.css') && isLibraryFile('ui/public/shell/self-hosted.css'));
  assert.ok(!isLibraryFile('ui/public/shell/sidebar.css'));
});

test('no new look on a library component in feature CSS: the tree matches the list of known offenders', () => {
  const byKey = new Map([...real.outside, ...real.local].map((o) => [debtKey(o), o]));
  ratchet(found, listed, 'look on a library component', {
    extra: (list) => explain(list.map((k) => byKey.get(k))),
    stale: (list) => `${list.join('\n')}\nno longer in the code: run \`npm run ui:debt -- --prune\``,
  });
});

test('ceilings: every feature is at or under its ceiling, the ceiling is what is listed, and it is never above the start', () => {
  const file = JSON.parse(readFileSync(join(DEBT_DIR, 'start-counts.json'), 'utf8'));
  assert.match(file.commit, /^[0-9a-f]{40}$/);
  const sum = (c) => c.outside + c.local;
  const now = {}; const listedBy = {};
  for (const k of found) { const f = folderOf(k.split(' | ')[0]); now[f] = (now[f] ?? 0) + 1; }
  for (const k of listed) { const f = folderOf(k.split(' | ')[0]); listedBy[f] = (listedBy[f] ?? 0) + 1; }
  for (const [folder, n] of Object.entries(now)) {
    assert.ok(file.counts[folder], `${folder} has ${n} entries and no ceiling`);
    assert.ok(n <= sum(file.counts[folder]), `${folder}: ${n} entries, ceiling ${sum(file.counts[folder])}`);
  }
  for (const [folder, c] of Object.entries(file.counts)) {
    const n = listedBy[folder] ?? 0;
    assert.ok(n <= sum(c), `${folder}: ${n} are listed but the ceiling is ${sum(c)}: the list was edited by hand. Fix the new offender in the CSS and take its entry out; --prune does not raise a ceiling.`);
    assert.ok(n >= sum(c), `${folder}: the ceiling is ${sum(c)} but ${n} are listed: run \`npm run ui:debt -- --prune\``);
    assert.ok(file.start[folder] && sum(c) <= sum(file.start[folder]), `${folder}: the ceiling is above the start`);
  }
});

test('scheduled-runs is cleared: no baseline file and no known offender in its folder', () => {
  assert.ok(!existsSync(join(DEBT_DIR, 'scheduled-runs.json')));
  assert.deepEqual(found.filter((k) => folderOf(k.split(' | ')[0]) === 'scheduled-runs'), []);
});

test('baseline files: sorted, one folder per file, entries only for existing stylesheets', () => {
  const files = readdirSync(DEBT_DIR).filter((f) => f.endsWith('.json') && f !== 'start-counts.json' && f !== GUIDE);
  assert.ok(files.length > 5);
  for (const f of files) {
    const data = JSON.parse(readFileSync(join(DEBT_DIR, f), 'utf8'));
    assert.deepEqual(Object.keys(data), Object.keys(data).sort(), f);
    for (const [file, sels] of Object.entries(data)) {
      assert.equal(`${folderOf(file)}.json`, f);
      assert.ok(existsSync(join(ROOT, file)), `${file} is listed and gone`);
      assert.deepEqual(Object.keys(sels), Object.keys(sels).sort(), file);
      for (const props of Object.values(sels)) assert.deepEqual(props, [...props].sort());
    }
  }
});

test('the lists only lose entries against the base branch: nothing is added, swapped in or changed by hand', (t) => {
  const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 << 20 });
  const base = resolveBase(process.env, git);
  if (base.skip) { t.skip(base.skip); return; }
  const r = addedSinceBase(ROOT, base.ref, git);
  if (r.skip) { t.skip(r.skip); return; }
  assert.deepEqual(r.added, [], 'These entries are not on the list at the base commit. The list only shrinks: fix the CSS instead of listing it.');
});

test('permanent exceptions: each has a reason and still matches code', () => {
  const used = real.usedExceptions;
  LOOK_EXCEPTIONS.forEach((e, i) => {
    assert.ok(e.file && e.selector && e.properties?.length && e.reason, `exception ${i} has file, selector, properties and a reason`);
    assert.ok(used.has(i), `exception ${i} (${e.selector}) matches no code any more: remove it`);
  });
});

// ---- the debt tool -----------------------------------------------------------------------------------------------
function fixtureRoot(css, js = '') {
  const root = tmpDir('kit-debt-');
  mkdirSync(join(root, 'ui/public/runs'), { recursive: true });
  mkdirSync(join(root, 'ui/public/chat'), { recursive: true });
  mkdirSync(join(root, 'test/fixtures/ui-debt'), { recursive: true });
  writeFileSync(join(root, 'ui/public/parts.json'), JSON.stringify({ version: 1, css: Object.keys(css), html: [], dirs: [] }));
  for (const [f, t] of Object.entries(css)) writeFileSync(join(root, 'ui/public', f), t);
  writeFileSync(join(root, 'ui/public/app.js'), js);
  return root;
}
const run = (root, ...argv) => { const out = []; const code = runDebt(argv, { root, log: (l) => out.push(l) }); return { code, text: out.join('\n') }; };
const files = (root) => readdirSync(join(root, 'test/fixtures/ui-debt')).sort();

test('ui:debt --init writes the first list per folder and start counts, and refuses to overwrite', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;color:red;}.my-pill{color:red;}', 'chat/b.css': '.b select{color:red;}' });
  assert.equal(run(root, '--init').code, 0);
  assert.deepEqual(files(root), ['chat.json', 'runs.json', 'start-counts.json']);
  const runs = JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/runs.json'), 'utf8'));
  assert.deepEqual(runs, { 'ui/public/runs/a.css': { '.a .btn': ['color: red', 'height: 1px'], '.my-pill': ['color: red'] } });
  const start = JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/start-counts.json'), 'utf8'));
  assert.deepEqual(start.counts, { chat: { outside: 1, local: 0 }, runs: { outside: 2, local: 1 } });
  assert.deepEqual(start.start, start.counts, 'the start and the first ceiling are the same');
  const before = readFileSync(join(root, 'test/fixtures/ui-debt/runs.json'), 'utf8');
  writeFileSync(join(root, 'ui/public/runs/a.css'), '.zz .btn{height:1px;}');
  const again = run(root, '--init');
  assert.notEqual(again.code, 0);
  assert.match(again.text, /refus/);
  assert.equal(readFileSync(join(root, 'test/fixtures/ui-debt/runs.json'), 'utf8'), before);
});

test('ui:debt prints counts per feature', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;}.my-pill{color:red;}' });
  run(root, '--init');
  const { code, text } = run(root);
  assert.equal(code, 0);
  assert.match(text, /runs\s+outside\s+1\s+local\s+1\s+total\s+2\s+start 2/);
});

test('ui:debt --prune removes stale entries and never adds one', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;color:red;}' });
  run(root, '--init');
  writeFileSync(join(root, 'ui/public/runs/a.css'), '.a .btn{height:1px;}.new .btn{height:3px;}');
  assert.equal(run(root, '--prune').code, 0);
  const runs = JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/runs.json'), 'utf8'));
  assert.deepEqual(runs, { 'ui/public/runs/a.css': { '.a .btn': ['height: 1px'] } });
  writeFileSync(join(root, 'ui/public/runs/a.css'), '.new .btn{height:3px;}');
  run(root, '--prune');
  assert.deepEqual(files(root), ['start-counts.json'], 'an emptied folder has no file');
});

test('ui:debt --prune lowers a folder\'s ceiling to what is left, so a cleared folder cannot grow back', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;color:red;}.my-pill{color:red;}' });
  run(root, '--init');
  writeFileSync(join(root, 'ui/public/runs/a.css'), '.a .btn{height:1px;}');
  run(root, '--prune');
  const read = () => JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/start-counts.json'), 'utf8'));
  assert.deepEqual(read().counts, { runs: { outside: 1, local: 0 } });
  assert.deepEqual(read().start, { runs: { outside: 2, local: 1 } }, 'the start stays');
  writeFileSync(join(root, 'ui/public/runs/a.css'), '');
  run(root, '--prune');
  assert.deepEqual(read().counts, {}, 'a cleared folder has no ceiling');
});

test('ui:debt --prune never raises a ceiling: an entry added by hand keeps the old one', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;}' });
  run(root, '--init');
  writeFileSync(join(root, 'ui/public/runs/a.css'), '.a .btn{height:1px;}.new .btn{height:3px;}');
  const file = join(root, 'test/fixtures/ui-debt/runs.json');
  const list = JSON.parse(readFileSync(file, 'utf8'));
  list['ui/public/runs/a.css']['.new .btn'] = ['height: 3px'];
  writeFileSync(file, JSON.stringify(list));
  assert.equal(run(root, '--prune').code, 0);
  const start = JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/start-counts.json'), 'utf8'));
  assert.deepEqual(start.counts, { runs: { outside: 1, local: 0 } }, 'the ceiling stays at one');
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(Object.keys(kept['ui/public/runs/a.css']).length, 2, 'the hand-added entry is still listed, so the ceiling test fails');
});

test('ui:debt --move renames a file\'s entries, and their start count when the folder changes', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;}' });
  run(root, '--init');
  writeFileSync(join(root, 'ui/public/chat/a.css'), '.a .btn{height:1px;}');
  writeFileSync(join(root, 'ui/public/parts.json'), JSON.stringify({ version: 1, css: ['chat/a.css'], html: [], dirs: [] }));
  const moved = run(root, '--move', 'runs/a.css', 'chat/a.css');
  assert.equal(moved.code, 0, moved.text);
  assert.deepEqual(files(root), ['chat.json', 'start-counts.json']);
  const start = JSON.parse(readFileSync(join(root, 'test/fixtures/ui-debt/start-counts.json'), 'utf8'));
  assert.deepEqual(start.counts, { chat: { outside: 1, local: 0 } });
  assert.deepEqual(start.start, { chat: { outside: 1, local: 0 } });
  // an entry the new file does not hold stops the move
  const root2 = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;}' });
  run(root2, '--init');
  writeFileSync(join(root2, 'ui/public/chat/a.css'), '.other .btn{height:1px;}');
  const bad = run(root2, '--move', 'runs/a.css', 'chat/a.css');
  assert.notEqual(bad.code, 0);
  assert.deepEqual(files(root2), ['runs.json', 'start-counts.json']);
});

test('ui:debt --move keeps the total: an entry that changed label since the start does not grow the ceiling', () => {
  const root = fixtureRoot({ 'runs/a.css': '.a .btn{height:1px;}' });
  run(root, '--init');
  const file = join(root, 'test/fixtures/ui-debt/start-counts.json');
  const start = JSON.parse(readFileSync(file, 'utf8'));
  start.counts = { runs: { outside: 0, local: 1 } };                                   // it was `local` at the start; it is `outside` now
  writeFileSync(file, JSON.stringify(start));
  writeFileSync(join(root, 'ui/public/chat/a.css'), '.a .btn{height:1px;}');
  writeFileSync(join(root, 'ui/public/parts.json'), JSON.stringify({ version: 1, css: ['chat/a.css'], html: [], dirs: [] }));
  assert.equal(run(root, '--move', 'runs/a.css', 'chat/a.css').code, 0);
  const after = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(after.counts, { chat: { outside: 0, local: 1 } });
});
