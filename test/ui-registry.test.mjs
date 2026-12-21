// test/ui-registry.test.mjs — the registry (tools/kit/registry.mjs) describes the library in both directions: every class
// it names has a rule in its owner file, and every class or id in a design-system/*.css file is one it names (a library
// class, a state or a guest), so moving a feature look into the library folder cannot hide it. Its examples parse
// and use only styled classes; its audit selectors and exceptions are the button audit's lists (tools/button-audit.mjs);
// every guide heading under "Components" is a component or a pattern. Node only, plus jsdom to parse the examples.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { COMPONENTS, PATTERNS, CONTROL_EXCEPTIONS } from '../tools/kit/registry.mjs';
import { libraryClasses } from '../tools/kit/describe.mjs';
import { cssRules } from '../tools/kit/css-rules.mjs';
import { BUTTON_SPEC, STRAY_SPEC } from '../tools/button-audit.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UP = join(ROOT, 'ui/public');
const read = (rel) => readFileSync(join(UP, rel), 'utf8');
const KINDS = ['control', 'field', 'chip', 'surface', 'text', 'mark'];
const GROUPS = ['variants', 'sizes', 'shapes', 'tones'];

/** Class and id names a selector names, outside attribute brackets (`[class*="chip"]` names none). */
function names(selector) {
  const s = selector.replace(/\[[^\]]*\]/g, ' ');
  return { classes: [...s.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]), ids: [...s.matchAll(/#([_a-zA-Z][\w-]*)/g)].map((m) => m[1]) };
}
const used = (rel) => {
  const classes = new Set(); const ids = new Set();
  for (const r of cssRules(read(rel), { file: rel })) {
    const n = names(r.sel);
    n.classes.forEach((c) => classes.add(c)); n.ids.forEach((i) => ids.add(i));
  }
  return { classes, ids };
};
const library = libraryClasses(COMPONENTS);
const component = (id) => COMPONENTS.find((c) => c.id === id);
const stateClasses = new Set(COMPONENTS.flatMap((c) => c.states.map((s) => s.class).filter(Boolean)));
const guestNames = new Set(COMPONENTS.flatMap((c) => c.guests.map((g) => g.class)));
const hookNames = new Set(COMPONENTS.flatMap((c) => c.hooks));
const designFiles = readdirSync(join(UP, 'design-system')).filter((f) => f.endsWith('.css')).map((f) => `design-system/${f}`);

/** The library class set of the registry's first step. It may grow; a class leaves it only when it left the CSS. */
const STEP1_CLASSES = [
  'amber', 'badge', 'blue', 'btn', 'btn-accent', 'btn-block', 'btn-danger', 'btn-ic', 'btn-icon', 'btn-lg',
  'btn-pill', 'btn-primary', 'btn-quiet', 'btn-sm', 'btn-soft', 'btn-spin',
  'btn-split', 'btn-split-menu', 'ca-body', 'ca-detail', 'ca-ic', 'ca-title', 'card', 'card-alert', 'card-head',
  'check-row', 'chip', 'copy-btn', 'copy-btn-action', 'copy-btn-msg', 'copy-btn-text', 'copy-btn-words',
  'disclosure', 'dlg', 'dlg-body', 'dlg-foot', 'dlg-head', 'done', 'drow', 'drow-control', 'drow-help', 'drow-label',
  'drow-stack', 'drow-wide', 'drows', 'el-acts', 'el-t', 'empty-line', 'err', 'error', 'fe-ic', 'field-clear',
  'field-error', 'filter-chip', 'flag-chip', 'form-msg', 'green', 'grey', 'ic', 'info', 'info-tip', 'input',
  'input-sm', 'is-amber', 'is-ask', 'is-check', 'is-dark-grey', 'is-done-check', 'is-finished', 'is-green',
  'is-grey', 'is-grey-ring', 'is-in-review', 'is-merged', 'is-paused', 'is-peach', 'is-red', 'is-starting',
  'is-stopped', 'is-todo', 'is-violet', 'is-waiting', 'is-working', 'issue-sev', 'kbd', 'kind-chip', 'link-btn',
  'linkish', 'md-code-copy', 'menu', 'menu-h', 'menu-item', 'menu-sep', 'n', 'num', 'ok', 'opt-name', 'opt-row',
  'opt-sub', 'page-intro', 'page-title', 'paused', 'red', 'ring-arc', 'ring-dash', 'ring-full', 'ring-glyph',
  'ring-mark', 'ring-track', 'row-btn', 'run-ic', 'running', 'section-title', 'seg', 'seg-sm', 'select',
  'select-fit', 'select-sm', 'select-wrap', 'slate', 'status-dot', 'status-ring', 'stopped', 'subpage-title',
  'subsection-title', 'sw-input', 'sw-item', 'switch', 'switch-drow', 'tab', 'tab-more', 'table', 'table-main',
  'table-wrap', 'tabs', 'tag-chip', 'tag-x', 'tb', 'td', 'textarea', 'ti', 'toast', 'toast-act', 'toast-x', 'toasts',
  'tsearch-kbd', 'tt', 'violet', 'waiting', 'warn',
];

// ---- shape -------------------------------------------------------------------------------------------------------
test('registry: plain data, JSON-safe, frozen, no imports, under the size cap', () => {
  assert.ok(Object.isFrozen(COMPONENTS) && Object.isFrozen(PATTERNS) && Object.isFrozen(CONTROL_EXCEPTIONS));
  assert.deepEqual(JSON.parse(JSON.stringify(COMPONENTS)), COMPONENTS);
  assert.deepEqual(JSON.parse(JSON.stringify({ PATTERNS, CONTROL_EXCEPTIONS })), { PATTERNS, CONTROL_EXCEPTIONS });
  const src = readFileSync(join(ROOT, 'tools/kit/registry.mjs'), 'utf8');
  assert.ok(!/^\s*import\s/m.test(src), 'the registry imports nothing');
  assert.ok(src.split('\n').length < 1000, 'tools/kit/registry.mjs stays under the 1,000-line cap');
});

test('registry: shape and uniqueness of every component', () => {
  const parts = new Set(JSON.parse(read('parts.json')).css);
  assert.deepEqual([...new Set(COMPONENTS.map((c) => c.id))].length, COMPONENTS.length, 'ids are unique');
  assert.equal(new Set(COMPONENTS.map((c) => c.name)).size, COMPONENTS.length, 'names are unique');
  const patternHeads = new Set(PATTERNS.map((p) => p.heading));
  for (const c of COMPONENTS) {
    const at = `component ${c.id}`;
    assert.match(c.id, /^[a-z][a-z-]*$/, at);
    assert.ok(c.name && c.purpose && c.purpose.length > 20, `${at}: name and purpose`);
    assert.ok(KINDS.includes(c.kind), `${at}: kind ${c.kind}`);
    assert.ok(c.css.length > 0 && c.css.every((f) => parts.has(f)), `${at}: every css is a part of parts.json`);
    assert.ok(c.css.every((f) => f.startsWith('design-system/')), `${at}: every css is in design-system/ (a base rule outside it is debt, Step 4.1)`);
    assert.ok(c.base.length > 0 && Array.isArray(c.elements) && Array.isArray(c.parts), `${at}: base, elements, parts`);
    for (const g of GROUPS) {
      assert.ok(Array.isArray(c[g]), `${at}.${g}`);
      assert.ok(c[g].filter((e) => e.class === '').length <= 1, `${at}.${g}: one default`);
      assert.equal(new Set(c[g].map((e) => e.name)).size, c[g].length, `${at}.${g}: names are unique`);
      for (const e of c[g]) assert.ok(e.name && typeof e.class === 'string', `${at}.${g}: name and class`);
    }
    for (const s of c.states) assert.ok(s.name && (s.class || s.attrs || s.pseudo), `${at}: state ${s.name} names a class, attrs or pseudo`);
    for (const g of c.guests) assert.ok(g.class && g.why && g.why.length > 10, `${at}: a guest has a class and a reason`);
    assert.ok(Array.isArray(c.hooks), `${at}.hooks`);
    assert.ok(typeof c.example === 'string' || c.examples?.length, `${at}: the kit has markup to draw`);
    assert.ok(c.builder === null || (c.builder.file && c.builder.export), `${at}: builder is null or { file, export }`);
    assert.ok(Array.isArray(c.audit?.controls) && Array.isArray(c.audit?.stray), `${at}: audit lists`);
    assert.ok(!patternHeads.has(c.name), `${at}: a component is not also a pattern`);
  }
});

test('registry: a class belongs to one component (the first to name it owns it, so a second is a mistake)', () => {
  const seen = new Map();
  for (const c of COMPONENTS) {
    const cls = [...c.base, ...GROUPS.flatMap((g) => c[g].map((e) => e.class)), ...c.parts].filter(Boolean);
    for (const k of cls) {
      assert.ok(!seen.has(k) || seen.get(k) === c.id, `.${k} is named by ${seen.get(k)} and ${c.id}`);
      seen.set(k, c.id);
    }
    assert.equal(new Set(cls).size, cls.length, `${c.id} names a class twice`);
  }
});

// ---- both directions ---------------------------------------------------------------------------------------------
test('every registered class has a rule in one of its component\'s css files', () => {
  const sheets = new Map(COMPONENTS.flatMap((c) => c.css).map((f) => [f, used(f)]));
  const missing = [];
  for (const [cls, info] of library) {
    const c = COMPONENTS.find((x) => x.id === info.component);
    if (!c.css.some((f) => sheets.get(f).classes.has(cls))) missing.push(`.${cls} (${c.id}) has no rule in ${c.css.join(' or ')}`);
  }
  assert.deepEqual(missing, []);
});

test('every class or id in a design-system/*.css file is a library class, a state or a guest', () => {
  const unknown = [];
  for (const file of designFiles) {
    const { classes, ids } = used(file);
    for (const c of classes) if (!library.has(c) && !stateClasses.has(c) && !guestNames.has(c)) unknown.push(`${file}: .${c}`);
    for (const i of ids) if (!guestNames.has(`#${i}`)) unknown.push(`${file}: #${i}`);
  }
  assert.deepEqual(unknown, [], 'register the class as a component part, or name it as a guest with the reason');
});

test('a guest is still named by one of its component\'s css files (a stale guest fails)', () => {
  const stale = [];
  for (const c of COMPONENTS) {
    const seen = { classes: new Set(), ids: new Set() };
    for (const f of c.css) { const u = used(f); u.classes.forEach((x) => seen.classes.add(x)); u.ids.forEach((x) => seen.ids.add(x)); }
    for (const g of c.guests) {
      const id = g.class.startsWith('#');
      if (!(id ? seen.ids : seen.classes).has(id ? g.class.slice(1) : g.class)) stale.push(`${c.id}: guest ${g.class} is in none of ${c.css.join(', ')}`);
    }
  }
  assert.deepEqual(stale, []);
});

test('a guest is not a library class, and a hook is a class a feature file may keep for layout', () => {
  for (const g of guestNames) assert.ok(!library.has(g), `${g} is a guest and a library class`);
  for (const h of hookNames) assert.ok(!library.has(h), `${h} is a hook and a library class`);
});

test('a library class leaves the registry only when it left the CSS (the class set does not shrink)', () => {
  const css = JSON.parse(read('parts.json')).css.map((f) => read(f)).join('\n');
  const inCss = (cls) => new RegExp(`\\.${cls.replace(/[-]/g, '\\-')}(?![\\w-])`).test(css);
  const lost = STEP1_CLASSES.filter((c) => !library.has(c) && inCss(c));
  assert.deepEqual(lost, [], 'these classes are still in the CSS but no longer in the registry');
});

// ---- guide -------------------------------------------------------------------------------------------------------
test('every ### heading under the guide\'s Components is a component name or a pattern', () => {
  const guide = readFileSync(join(ROOT, 'docs/design-system.md'), 'utf8');
  const section = guide.split(/^## Components\s*$/m)[1]?.split(/^## /m)[0];
  assert.ok(section, 'docs/design-system.md has a "## Components" section');
  const headings = [...section.matchAll(/^### (.+)$/gm)].map((m) => m[1].replace(/\s*\((?:checked|\d{4}-\d{2}-\d{2})\)\s*$/, '').trim());
  assert.ok(headings.length > 30);
  const known = new Set([...COMPONENTS.map((c) => c.name), ...PATTERNS.map((p) => p.heading)]);
  assert.deepEqual(headings.filter((h) => !known.has(h)), [], 'add each to registry.mjs COMPONENTS or PATTERNS');
  assert.deepEqual(PATTERNS.map((p) => p.heading).filter((h) => !headings.includes(h)), [], 'a pattern the guide no longer has');
  for (const p of PATTERNS) assert.ok(p.why && p.why.length > 5, `pattern ${p.heading} has a reason`);
  assert.equal(new Set(PATTERNS.map((p) => p.heading)).size, PATTERNS.length);
});

// ---- examples and builders ---------------------------------------------------------------------------------------
const render = (c) => (c.example ? [{ name: 'example', html: c.example.replace('{class}', c.base[0]).replace('{attrs}', '').replace('{label}', 'Label').replace(/\{icon:[\w-]+\}/g, '') }] : [])
  .concat(c.examples ?? []);

test('examples parse and use only styled classes (a library class, a state, a guest or a hook)', () => {
  const generic = new Set(COMPONENTS.flatMap((c) => c.states.map((s) => s.class).filter(Boolean)));
  for (const c of COMPONENTS) {
    const doc = new JSDOM('<!doctype html><body></body>').window.document;
    for (const ex of render(c)) {
      assert.ok(ex.name && ex.html.trim(), `${c.id}: an example has a name and markup`);
      doc.body.innerHTML = ex.html;
      assert.ok(doc.body.firstElementChild, `${c.id}/${ex.name}: parses to an element`);
      assert.equal(doc.body.innerHTML.replace(/\s+/g, '').length > 0, true);
      const own = new Set([...c.base, ...c.parts]);
      let hasOwn = false;
      for (const el of doc.body.querySelectorAll('[class]')) {
        for (const cls of el.classList) {
          if (own.has(cls)) hasOwn = true;
          assert.ok(library.has(cls) || generic.has(cls) || guestNames.has(cls) || hookNames.has(cls), `${c.id}/${ex.name}: .${cls} is not styled by the library`);
        }
      }
      assert.ok(hasOwn || c.elements.length, `${c.id}/${ex.name}: shows the component itself`);
    }
  }
});

test('a builder is a real export of its file', () => {
  for (const c of COMPONENTS.filter((x) => x.builder)) {
    const path = join(UP, c.builder.file);
    assert.ok(existsSync(path) && statSync(path).isFile(), `${c.id}: ${c.builder.file} exists`);
    assert.match(readFileSync(path, 'utf8'), new RegExp(`^export (?:async )?(?:function|const) ${c.builder.export}\\b`, 'm'), `${c.id}: ${c.builder.file} exports ${c.builder.export}`);
  }
  assert.ok(COMPONENTS.filter((x) => x.builder).length >= 5, 'the existing builders are registered');
});

test('the button\'s sizes carry the numbers the button audit checks', () => {
  const button = COMPONENTS.find((c) => c.id === 'button');
  for (const s of button.sizes) {
    assert.equal(s.height, BUTTON_SPEC.heights[s.class], `${s.name} height`);
    assert.equal(s.fontSize, BUTTON_SPEC.fontSizes[s.class], `${s.name} font size`);
  }
});

// ---- audit selectors and exceptions ------------------------------------------------------------------------------
test('CONTROL_EXCEPTIONS: every entry has a reason and a verdict, and none repeats', () => {
  assert.ok(CONTROL_EXCEPTIONS.length > 0);
  assert.equal(new Set(CONTROL_EXCEPTIONS.map((e) => e.selector)).size, CONTROL_EXCEPTIONS.length, 'a selector is listed once');
  for (const e of CONTROL_EXCEPTIONS) {
    assert.ok(e.selector && typeof e.control === 'boolean' && typeof e.stray === 'boolean', e.selector);
    assert.ok(e.control || e.stray, `${e.selector}: an exception that excuses nothing`);
    assert.ok(e.why && e.why.length > 15, `${e.selector}: needs a reason`);
  }
});

test('the components\' audit selectors and CONTROL_EXCEPTIONS are exactly the button audit\'s controls and stray allow lists', () => {
  const ex = (key) => CONTROL_EXCEPTIONS.filter((e) => e[key]).map((e) => e.selector);
  const fromRegistry = (key) => [...COMPONENTS.flatMap((c) => c.audit[key]), ...ex(key === 'controls' ? 'control' : 'stray')];
  assert.deepEqual([...fromRegistry('controls')].sort(), [...BUTTON_SPEC.controls].sort());
  assert.deepEqual([...fromRegistry('stray')].sort(), [...STRAY_SPEC.allow].sort());
  for (const key of ['controls', 'stray']) assert.equal(new Set(fromRegistry(key)).size, fromRegistry(key).length, `${key}: no selector twice`);
});

// Two selectors that BUTTON_SPEC.controls (tools/button-audit.mjs) lists although no file in ui/public names them; the
// 'Chat › Plans row' case in test/button-audit.test.mjs still pins them, so they stay until that case goes.
const STALE_IN_AUDIT = new Set(['button.chat-home-plan-open', '.plan-persp-edit']);

test('an exception is not stale: each class it names is still in ui/public (but the audit\'s two known stale ones)', () => {
  const files = [];
  const walk = (dir) => { for (const f of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, f.name); if (f.isDirectory()) walk(p); else if (/\.(css|mjs|js|html)$/.test(f.name)) files.push(p); } };
  walk(UP);
  const text = files.map((f) => readFileSync(f, 'utf8')).join('\n');
  const stale = [];
  for (const e of CONTROL_EXCEPTIONS.filter((x) => !STALE_IN_AUDIT.has(x.selector))) for (const cls of names(e.selector).classes) if (!new RegExp(`(?<![\\w-])${cls}(?![\\w-])`).test(text)) stale.push(`${e.selector} (.${cls})`);
  assert.deepEqual(stale, []);
  for (const s of STALE_IN_AUDIT) assert.ok(CONTROL_EXCEPTIONS.some((e) => e.selector === s), `${s} is gone from the registry: drop it from STALE_IN_AUDIT`);
});

// ---- badge tones (Step 4.3) --------------------------------------------------------------------------------------
// Eight tones, the state names as aliases of them, and `.is-strong` for the -ink-strong text. No tone changed colour:
// every alias draws its tone's fill and ink, and `.badge.violet` still draws the slate pair (the guide records it).
const BADGE_TONES = { grey: 'field/ink-2', slate: 'slate-bg/slate-ink', green: 'green-bg/green-ink', amber: 'amber-bg/amber-ink',
  red: 'red-bg/red-ink', blue: 'blue-bg/blue-ink', peach: 'peach-bg/peach-ink', violet: 'slate-bg/slate-ink' };
const BADGE_ALIASES = { done: 'green', running: 'peach', error: 'red', stopped: 'red', waiting: 'amber', paused: 'amber' };
const badgeDraw = (cls) => {
  const hit = cssRules(read('design-system/badges.css')).filter((r) => r.sel.split(',').map((s) => s.trim()).includes(`.badge.${cls}`));
  assert.equal(hit.length, 1, `.badge.${cls} has one rule in badges.css`);
  const bg = /background:var\(--([\w-]+)\)/.exec(hit[0].body)?.[1]; const ink = /(?:^|;)color:var\(--([\w-]+)\)/.exec(hit[0].body)?.[1];
  return `${bg}/${ink}`;
};

test('badge tones: the eight tones and the state aliases are registered, each drawn with its colours', () => {
  const tones = new Set(component('badge').tones.map((t) => t.class));
  for (const [tone, draw] of Object.entries(BADGE_TONES)) {
    assert.ok(tones.has(tone), `.badge.${tone} is a registered tone`);
    assert.equal(badgeDraw(tone), draw, `.badge.${tone} colours`);
  }
  for (const [alias, tone] of Object.entries(BADGE_ALIASES)) {
    assert.ok(tones.has(alias), `.badge.${alias} stays a registered tone`);
    assert.equal(badgeDraw(alias), BADGE_TONES[tone], `.badge.${alias} draws as .badge.${tone}`);
  }
});

test('badge tones: .is-strong takes the -ink-strong shade of each tone, and is a registered state', () => {
  assert.ok(component('badge').states.some((s) => s.class === 'is-strong'), '.is-strong is a badge state');
  const rules = cssRules(read('design-system/badges.css')).filter((r) => r.sel.includes('.is-strong'));
  const text = rules.map((r) => `${r.sel}{${r.body}}`).join('\n');
  for (const t of ['green', 'amber', 'red', 'blue', 'peach', 'slate']) {
    assert.match(text, new RegExp(`\\.badge\\.${t}\\.is-strong[^{]*\\{[^}]*color:var\\(--${t}-ink-strong\\)`), `.badge.${t}.is-strong`);
  }
});

test('badge tones: peach is the badge\'s, not a card guest', () => {
  assert.ok(!component('card').guests.some((g) => g.class === 'peach'));
  assert.ok(library.get('peach')?.component === 'badge');
});
