// test/ui-schedule-dialog-css.test.mjs — the New schedule dialog's own part (new schedule dialog plan, 2026-12-12,
// Task 4): the boards' values (boards 6-8) mapped to the app's tokens (docs/design-system.md › Schedules page › New
// schedule dialog), the 560 px phone layout, the rules that must beat the global field and dialog rules, no colour
// literal and no [hidden] rule of its own, and its place in parts.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules } from './helpers/css-rules.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const PART = 'scheduled-runs/schedule-dialog.css';
const part = readFileSync(`ui/public/${PART}`, 'utf8');
const RULES = cssRules(part);
const PHONE = '@media (max-width:560px)';
const CALM = '@media (prefers-reduced-motion:reduce)';
const body = (sel, media = '') => {
  const r = RULES.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};
/** Each `prop:value` is a whole declaration of the rule's body. */
const has = (sel, decls, media = '') => {
  const b = body(sel, media);
  for (const d of decls) assert.match(b, new RegExp(`(?:^|;)${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:;|$)`), `${sel} ${media}: ${d}`);
};
/** A library part's rules: the dialog's look moved there in 4.4 (docs/design-system.md › Schedules page › New schedule dialog). */
const lib = (file) => cssRules(readFileSync(`ui/public/design-system/${file}`, 'utf8'));
const libHas = (rules, sel, decls, media = '') => {
  const r = rules.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  for (const d of decls) assert.match(r.body, new RegExp(`(?:^|;)${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:;|$)`), `${sel} ${media}: ${d}`);
};
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
const splitTop = (sel) => {
  const out = []; let depth = 0; let cur = '';
  for (const ch of sel) {
    if (ch === '(') depth += 1; else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  return [...out, cur.trim()];
};
/** [ids, classes/attributes/pseudo-classes, types] of one simple selector list part (enough for these rules). */
const specificity = (s) => {
  const ids = (s.match(/#[\w-]+/g) || []).length;
  const cls = (s.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) || []).length;
  const types = (s.replace(/\[[^\]]+\]|:[\w-]+(?:\([^)]*\))?|[.#][\w-]+/g, ' ').match(/[a-z][\w-]*/gi) || []).length;
  return [ids, cls, types];
};
const beats = (a, b) => { for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i]; return false; };

test('the part keeps layout only: the card\'s width, the title, the steps and the blocks', () => {
  has('.sx-ns-modal > .sx-ns', ['width:min(640px,100%)']);
  has('.sx-ns .sx-ns-title', ['margin:0', 'font-size:var(--fs-page)', 'font-weight:600', 'letter-spacing:-0.01em']);
  has('.sx-ns .sx-ns-close', ['flex:none', 'margin-right:-10px']);
  has('.sx-ns .sx-ns-step', ['margin:0 0 10px', 'display:flex', 'gap:10px', 'font-size:var(--fs-section)', 'font-weight:600']);
  has('.sx-ns .sx-ns-num', ['width:24px', 'height:24px', 'border-radius:var(--r-pill)', 'background:var(--ink)', 'color:var(--on-ink)', 'font-size:var(--fs-meta)']);
  has('.sx-ns-pick', ['display:flex', 'flex-wrap:wrap', 'gap:12px', 'margin-top:10px']);
  has('.sx-ns-lab', ['flex:1 1 180px', 'min-width:0', 'font-size:var(--fs-meta)', 'color:var(--ink-2)']);
  // A scoped workflow's Memory row (Memory defragment): layout only, the chips are the library's Filter chips.
  has('.sx-ns-scope', ['margin-top:12px', 'display:flex', 'flex-direction:column', 'gap:6px']);
  has('.sx-ns-scope-lab', ['font-size:var(--fs-meta)', 'font-weight:500', 'color:var(--ink-2)']);
  has('.sx-ns-scopes', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-presets,.sx-ns-quick', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-repeat,.sx-ns-once', ['margin-top:14px', 'display:flex', 'flex-direction:column', 'gap:12px']);
  has('.sx-ns-after', ['margin-top:14px', 'display:flex', 'flex-direction:column', 'gap:8px']);
  has('.sx-ns-days', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-line', ['display:flex', 'align-items:center', 'flex-wrap:wrap', 'gap:10px']);
  has('.sx-ns-more', ['align-self:flex-start']);
  has('.sx-ns-opt', ['min-height:56px', 'padding:8px 14px', 'border:1px solid var(--line-2)', 'border-radius:var(--r-lg)', 'background:var(--panel)']);
  has('.sx-ns-opt.is-on', ['border-color:var(--ink)', 'background:var(--field)']);
  has('.sx-ns-check', ['display:flex', 'flex-direction:column', 'gap:10px', 'padding:16px 18px 8px', 'border-radius:var(--r-lg)', 'background:var(--field)']);
  has('.sx-ns-sentence', ['margin:0', 'font-size:var(--fs-subpage)', 'line-height:1.4']);
  has('.sx-ns-next', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-fine', ['display:flex', 'flex-wrap:wrap', 'gap:0 12px', 'font-size:var(--fs-body)', 'color:var(--ink-2)']);
  has('.sx-ns-rules', ['display:grid', 'gap:12px', 'padding:4px 0 10px']);
  has('.sx-ns .sx-ns-rules .field', ['margin:0']);
  has('.sx-ns-warn', ['padding:10px 13px', 'border-radius:var(--r-sm)', 'background:var(--amber-wash)', 'border:1px solid var(--amber-line)']);
  has('.sx-ns-err', ['margin:0', 'color:var(--red-ink)']);
  has('.sx-ns-opt:has(> input:focus-visible)', ['outline:2px solid var(--ink)', 'outline-offset:2px']);
  // Cancel is the library's .btn-pill whole; Schedule is a plain primary pill: only the phone flex is the dialog's.
  for (const gone of ['.sx-ns .sx-ns-cancel', '.sx-ns .sx-ns-ok']) assert.equal(RULES.some((r) => r.sel === gone && r.media === ''), false, `${gone} has no rule off the phone`);
  // 4.4: the looks that were local are gone from this part: task field, chips, days, text buttons, pills, regions, input sizes.
  assert.deepEqual(RULES.filter((r) => /sx-ns-(?:task|chip|day|more|change|tz-change|retry|pill)\b|#sx-ns|dlg-(?:head|body|foot)|sx-ns-(?:opt|branch) > input/.test(r.sel)
    && !/^\.sx-ns-(?:more|opt:has)/.test(r.sel)).map((r) => r.sel), [], 'no local look on a library component');
});

test('the library draws the sheet, its chips, text buttons, task field and time pills (4.4)', () => {
  const anatomy = lib('dialog-anatomy.css'); const sys = lib('design-system.css'); const fields = lib('fields.css'); const links = lib('link-button.css'); const badges = lib('badges.css');
  libHas(anatomy, '.dlg.dlg-sheet', ['--pad-card:0', 'padding:0', 'background:var(--panel)', 'border-radius:var(--r-lg)', 'box-shadow:var(--shadow-sheet)', 'animation:wr-rise .28s cubic-bezier(.2,.7,.3,1) backwards']);
  libHas(anatomy, '.dlg-sheet > .dlg-head', ['display:flex', 'align-items:center', 'justify-content:space-between', 'gap:12px', 'padding:20px 28px 4px']);
  libHas(anatomy, '.dlg-sheet > .dlg-body', ['padding:12px 28px 24px', 'display:flex', 'flex-direction:column', 'gap:26px']);
  libHas(anatomy, '.dlg-sheet > .dlg-foot', ['display:flex', 'flex-wrap:wrap', 'justify-content:flex-end', 'gap:8px', 'padding:16px 28px 24px', 'border-top:1px solid var(--line)']);
  libHas(sys, '.filter-chip-pill', ['height:var(--h-lg)', 'padding:0 14px', 'border-radius:var(--r-pill)', 'background:var(--panel)', 'color:var(--ink)', 'font-size:var(--fs-body)']);
  libHas(sys, '.filter-chip-pill:is([aria-pressed="true"],.on)', ['font-weight:600']);
  libHas(sys, '.filter-chip-round', ['width:40px', 'padding:0']);
  libHas(fields, '.textarea-lg', ['min-height:84px', 'padding:12px 14px', 'border-color:var(--line-2)', 'border-radius:var(--r-lg)', 'line-height:1.45']);
  libHas(fields, '.input-strong', ['font-size:var(--fs-section)', 'font-weight:600']);
  libHas(fields, '.select-strong', ['font-weight:600']);
  libHas(links, '.link-btn-ink', ['color:var(--ink)']);
  libHas(links, '.link-btn-tall', ['min-height:40px', 'padding:0 4px', 'font-size:var(--fs-body)']);
  libHas(badges, '.time-pill', ['padding:4px 12px', 'border-radius:var(--r-pill)', 'background:var(--bg)', 'color:var(--ink)', 'font-size:var(--fs-meta)', 'font-weight:500']);
  libHas(badges, '.time-pill.on-field', ['background:var(--panel)']);
  libHas(badges, '.time-pill.is-next', ['background:var(--ink)', 'color:var(--on-ink)']);
  // After the base rules they refine, at the same specificity: the textarea's min-height, the chip, the on-field fill.
  const order = (rules, a, b) => assert.ok(rules.findIndex((r) => r.sel === a) < rules.findIndex((r) => r.sel === b), `${a} before ${b}`);
  order(fields, '.textarea,textarea', '.textarea-lg');
  order(badges, '.time-pill.on-field', '.time-pill.is-next');
  assert.equal(part.split('\n')[0], '/* New schedule dialog (docs/scheduled-runs.md): the dialog\'s own .sx-ns- rules. */');
  assert.ok(part.endsWith('}\n'), 'the part ends with a newline: parts are joined with nothing between them');
});

test('no colour literal, no [hidden] rule, no off-scale px font size, every radius selector starts with .sx-', () => {
  const src = noComments(part);
  assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b(?!-)/, 'no hex');
  assert.doesNotMatch(src, /\b(?:rgba?|hsla?)\(/, 'no rgb( or hsl(');
  assert.doesNotMatch(src, /:\s*(?:white|black)\b|\s(?:white|black)\s*[;)}]/, 'no white or black');
  assert.doesNotMatch(src, /!important/, 'no !important');
  assert.deepEqual(RULES.filter((r) => /\[hidden/.test(r.sel)).map((r) => r.sel), [], 'the global [hidden] rule hides the dialog\'s parts');
  assert.deepEqual(RULES.filter((r) => /\{/.test(r.body)).map((r) => r.sel), [], 'no nesting');
  for (const r of RULES) for (const m of r.body.matchAll(/(?:^|;)\s*(color|background|border-color|fill|stroke|accent-color)\s*:\s*([^;]+)/g)) {
    assert.match(m[2], /^(?:var\(--[\w-]+\)|transparent|inherit|currentColor|none)$/, `${r.sel}: ${m[1]}:${m[2]}`);
  }
  for (const r of RULES) for (const m of r.body.matchAll(/(?:^|;)\s*font-size\s*:\s*([^;]+)/g)) {
    assert.match(m[1], /^var\(--fs-[a-z]+\)$/, `${r.sel}: font-size:${m[1]} is a --fs- token`);
  }
  for (const r of RULES.filter((x) => /(?:^|;)\s*border-radius\s*:/.test(x.body))) {
    for (const s of splitTop(r.sel)) assert.match(s, /^\.sx-/, `${r.sel}: every part of a corner rule starts with .sx-`);
  }
});

test('parts.json lists the part right after scheduled-runs/schedules-page.css', () => {
  const list = JSON.parse(readFileSync('ui/public/parts.json', 'utf8')).css;
  const i = list.indexOf('scheduled-runs/schedules-page.css');
  assert.ok(i >= 0);
  assert.equal(list[i + 1], PART);
  assert.equal(list.filter((p) => p === PART).length, 1);
  assert.ok(list.indexOf(PART) > list.indexOf('design-system/dialog-anatomy.css'), 'after the dialog anatomy, so its (0,3,0) ties go to the dialog');
  assert.ok(list.indexOf(PART) > list.indexOf('shell/views.css'));
  assert.ok(readStyleCss().includes(part), 'the assembled stylesheet carries the part');
});

test('the task field is the library\'s .textarea-lg: its min-height beats the global one by order, its focus look is the field\'s own', () => {
  const all = cssRules(readStyleCss());
  const at = (sel) => all.findIndex((r) => !r.media && r.sel === sel);
  // `.textarea,textarea{min-height:120px}` and `.textarea-lg{min-height:84px}` are both (0,1,0): the later one wins.
  assert.ok(at('.textarea,textarea') >= 0 && at('.textarea-lg') > at('.textarea,textarea'), '.textarea-lg follows the global textarea rule');
  // The focus rule (0,2,0) outranks .textarea-lg (0,1,0), so the ink edge stays without a restated focus look.
  const focus = all.find((r) => !r.media && splitTop(r.sel).includes('.textarea:focus'));
  assert.ok(focus && /border-color:var\(--ink\)/.test(focus.body), 'the field focus look');
  assert.ok(beats(specificity('.textarea:focus'), specificity('.textarea-lg')));
  assert.equal(RULES.some((r) => /sx-ns-task/.test(r.sel)), false, 'no local rule for the task field');
});

test('the time range wraps: the box takes its own line, the times keep 7.5em', () => {
  has('.sx-ns-range', ['display:flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px 9px']);
  has('.sx-ns-range > input[type="time"]', ['flex:1 1 0', 'min-width:7.5em']);
  has('.sx-ns-range > .sx-ns-between', ['flex:1 0 100%', 'display:flex', 'gap:6px', 'align-items:center', 'font-size:var(--fs-body)', 'color:var(--ink-2)']);
  has('.sx-ns-range > .sx-ns-range-dash', ['flex:0 0 auto']);
});

test('at 560 px and below the sheet fills the screen', () => {
  has('.sx-ns-modal', ['padding:0'], PHONE);
  // The sheet's phone rule is the library's: (0,3,0) after the short-window `.viewer-modal .card.dlg{max-height:…}`, so it wins by order.
  const anatomy = readFileSync('ui/public/design-system/dialog-anatomy.css', 'utf8');
  const lib = cssRules(anatomy);
  const card = '.viewer-modal .card.dlg-sheet';
  const phone = lib.find((r) => r.sel === card && r.media === PHONE);
  assert.ok(phone, `${card} ${PHONE}`);
  for (const d of ['width:100%', 'height:100%', 'max-height:100%', 'border-radius:0', 'box-shadow:none']) assert.ok(phone.body.split(';').includes(d), d);
  assert.ok(!beats([0, 3, 0], specificity(card)), `${card} is at least (0,3,0)`);
  assert.ok(anatomy.indexOf(`${card}{`) > anatomy.indexOf('.viewer-modal .card.dlg{max-height:calc(100dvh - 24px)}'), 'after the short-window block');
  for (const [sel, pad] of [['.dlg-sheet > .dlg-head', '16px 16px 4px'], ['.dlg-sheet > .dlg-body', '12px 16px 20px'], ['.dlg-sheet > .dlg-foot', '12px 16px 16px']]) {
    assert.ok(lib.some((r) => r.sel === sel && r.media === PHONE && r.body.split(';').includes(`padding:${pad}`)), `${sel} ${pad}`);
  }
  // Equal paddings, so the flex:1 1 0 buttons share the foot (the 390 px proof read 170 and 178 px with 20/24).
  has('.sx-ns .sx-ns-cancel', ['flex:1 1 0'], PHONE);
  has('.sx-ns .sx-ns-ok', ['flex:1 1 0'], PHONE);
  assert.deepEqual([...new Set(RULES.map((r) => r.media).filter(Boolean))].sort(), [PHONE], 'the dialog\'s phone line, 560');
});

test('the dialog\'s markup wears the library classes (4.4), and keeps the old names only as hooks the tests and proofs query', () => {
  const src = readFileSync('ui/public/scheduled-runs/schedule-dialog.mjs', 'utf8');
  for (const piece of ["class: 'textarea textarea-lg sx-ns-task'", "class: 'filter-chip filter-chip-pill sx-ns-chip'", "class: 'filter-chip filter-chip-pill filter-chip-round sx-ns-day'",
    "class: 'link-btn link-btn-quiet link-btn-tall sx-ns-more'", "class: 'link-btn link-btn-ink link-btn-tall sx-ns-change'", "class: 'link-btn link-btn-ink link-btn-tall sx-ns-retry'",
    "class: 'link-btn link-btn-ink link-btn-tall sx-ns-tz-change'", "class: 'input input-strong'", "class: 'card sx-ns dlg-sheet'", 'time-pill on-field sx-ns-pill', "mdaySel.classList.add('select-strong')"]) {
    assert.ok(src.includes(piece), piece);
  }
  assert.ok(src.includes("class: 'btn btn-primary btn-pill sx-ns-ok'"));
});
