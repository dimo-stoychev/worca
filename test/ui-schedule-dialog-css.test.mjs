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

test('the part carries the plan\'s values in tokens', () => {
  has('.sx-ns-modal > .sx-ns', ['width:min(640px,100%)', 'padding:0', '--pad-card:0', 'background:var(--panel)', 'border-radius:var(--r-lg)',
    'box-shadow:var(--shadow-sheet)', 'animation:wr-rise .28s cubic-bezier(.2,.7,.3,1) backwards']);
  has('.sx-ns-modal .sx-ns > .dlg-head', ['display:flex', 'align-items:center', 'justify-content:space-between', 'gap:12px', 'padding:20px 28px 4px']);
  has('.sx-ns .sx-ns-title', ['margin:0', 'font-size:var(--fs-page)', 'font-weight:600', 'letter-spacing:-0.01em']);
  has('.sx-ns .sx-ns-close', ['margin-right:-10px', 'border-radius:var(--r-pill)', 'color:var(--ink-2)']);
  has('.sx-ns-modal .sx-ns > .dlg-body', ['padding:12px 28px 24px', 'display:flex', 'flex-direction:column', 'gap:26px']);
  has('.sx-ns .sx-ns-step', ['margin:0 0 10px', 'display:flex', 'gap:10px', 'font-size:var(--fs-section)', 'font-weight:600']);
  has('.sx-ns .sx-ns-num', ['width:24px', 'height:24px', 'border-radius:var(--r-pill)', 'background:var(--ink)', 'color:var(--on-ink)', 'font-size:var(--fs-meta)']);
  has('.sx-ns .sx-ns-task', ['border:1px solid var(--line-2)', 'border-radius:var(--r-lg)', 'background:var(--field)', 'resize:vertical', 'font-size:var(--fs-body)']);
  has('.sx-ns-pick', ['display:flex', 'flex-wrap:wrap', 'gap:12px', 'margin-top:10px']);
  has('.sx-ns-lab', ['flex:1 1 180px', 'min-width:0', 'font-size:var(--fs-meta)', 'color:var(--ink-2)']);
  // A scoped workflow's Memory row (Memory defragment): layout only, the chips are .sx-ns-chip.
  has('.sx-ns-scope', ['margin-top:12px', 'display:flex', 'flex-direction:column', 'gap:6px']);
  has('.sx-ns-scope-lab', ['font-size:var(--fs-meta)', 'font-weight:500', 'color:var(--ink-2)']);
  has('.sx-ns-scopes', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-presets,.sx-ns-quick', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-chip', ['min-height:40px', 'padding:0 14px', 'border:1px solid var(--line-2)', 'border-radius:var(--r-pill)', 'background:var(--panel)',
    'font-size:var(--fs-body)', 'font-weight:500']);
  has('.sx-ns-quick .sx-ns-chip', ['padding:0 16px']);
  // Decomposer finding 1: a pressed toggle is a selected filter (--field fill, 1px ink edge, ink text), not solid ink.
  has('.sx-ns-chip[aria-pressed="true"],.sx-ns-day[aria-pressed="true"]',
    ['border:1px solid var(--ink)', 'background:var(--field)', 'color:var(--ink)', 'font-weight:600']);
  has('.sx-ns-chip[aria-pressed="false"]:hover,.sx-ns-day[aria-pressed="false"]:hover', ['border-color:var(--hover-outline)']);
  has('.sx-ns-repeat,.sx-ns-once', ['margin-top:14px', 'display:flex', 'flex-direction:column', 'gap:12px']);
  has('.sx-ns-after', ['margin-top:14px', 'display:flex', 'flex-direction:column', 'gap:8px']);
  has('.sx-ns-days', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-day', ['width:40px', 'height:40px', 'border:1px solid var(--line-2)', 'border-radius:var(--r-pill)', 'background:var(--panel)']);
  has('.sx-ns-line', ['display:flex', 'align-items:center', 'flex-wrap:wrap', 'gap:10px']);
  has('#sx-ns-at,#sx-ns-date-time', ['font-size:var(--fs-section)', 'font-weight:600']);
  has('.sx-ns-more', ['min-height:40px', 'padding:0 6px', 'color:var(--ink-2)', 'text-decoration:underline']);
  has('.sx-ns-opt', ['min-height:56px', 'padding:8px 14px', 'border:1px solid var(--line-2)', 'border-radius:var(--r-lg)', 'background:var(--panel)']);
  has('.sx-ns-opt.is-on', ['border-color:var(--ink)', 'background:var(--field)']);
  has('.sx-ns-opt > input', ['width:18px', 'height:18px', 'accent-color:var(--ink)']);
  has('.sx-ns-check', ['display:flex', 'flex-direction:column', 'gap:10px', 'padding:16px 18px 8px', 'border-radius:var(--r-lg)', 'background:var(--field)']);
  has('.sx-ns-sentence', ['margin:0', 'font-size:var(--fs-subpage)', 'line-height:1.4']);
  has('.sx-ns-next', ['display:flex', 'flex-wrap:wrap', 'gap:6px']);
  has('.sx-ns-pill', ['padding:4px 12px', 'border-radius:var(--r-pill)', 'font-size:var(--fs-meta)', 'background:var(--panel)', 'color:var(--ink)']);
  has('.sx-ns-pill.is-first', ['background:var(--ink)', 'color:var(--on-ink)']);
  has('.sx-ns-fine', ['display:flex', 'flex-wrap:wrap', 'gap:0 12px', 'font-size:var(--fs-body)', 'color:var(--ink-2)']);
  has('.sx-ns-change', ['min-height:40px', 'padding:0 4px', 'color:var(--ink)', 'font-weight:600', 'text-decoration:underline']);
  // The timezone line's Change and the list's Try again: the same text-button look (no UA button look).
  has('.sx-ns-tz-change,.sx-ns-retry', ['min-height:40px', 'padding:0 4px', 'border:0', 'background:none', 'color:var(--ink)', 'font-weight:600',
    'text-decoration:underline', 'cursor:pointer']);
  has('.sx-ns-rules', ['display:grid', 'gap:12px', 'padding:4px 0 10px']);
  has('.sx-ns .sx-ns-rules .field', ['margin:0']);
  has('.sx-ns-warn', ['padding:10px 13px', 'border-radius:var(--r-sm)', 'background:var(--amber-wash)', 'border:1px solid var(--amber-line)']);
  has('.sx-ns-err', ['margin:0', 'color:var(--red-ink)']);
  has('.sx-ns-modal .sx-ns > .dlg-foot', ['display:flex', 'flex-wrap:wrap', 'justify-content:flex-end', 'gap:8px', 'padding:16px 28px 24px',
    'border-top:1px solid var(--line)']);
  has('.sx-ns .sx-ns-cancel', ['padding:0 20px', 'border-color:var(--line-2)', 'border-radius:var(--r-pill)', 'font-weight:500']);
  has('.sx-ns .sx-ns-ok', ['padding:0 24px', 'border-radius:var(--r-pill)', 'font-weight:500']);
  has('.sx-ns-modal > .sx-ns', ['animation:none'], CALM);
  // Keyboard focus rings on the dialog's own controls, on :focus-visible only.
  const ring = RULES.find((r) => /:focus-visible/.test(r.sel) && /\.sx-ns-chip/.test(r.sel));
  assert.ok(ring, 'a :focus-visible ring rule');
  for (const c of ['.sx-ns-chip', '.sx-ns-day', '.sx-ns-opt', '.sx-ns-change', '.sx-ns-more', '.sx-ns-tz-change', '.sx-ns-retry']) assert.ok(splitTop(ring.sel).some((s) => s.startsWith(c)), c);
  assert.match(ring.body, /(?:^|;)outline:2px solid var\(--ink\);outline-offset:2px(?:;|$)/);
  // A plain comment first: a `/* ---`, `/* ===` or `/* ###` heading is read as a section by split-by-feature.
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

test('the task field outranks the global textarea min-height and focus look', () => {
  const all = cssRules(readStyleCss());
  const sel = '.sx-ns .sx-ns-task';
  has(sel, ['width:100%', 'min-height:84px', 'padding:12px 14px', 'font:inherit', 'line-height:1.45']);
  const mine = specificity(sel);
  const globals = all.filter((r) => !r.media && /(?:^|;)\s*min-height\s*:/.test(r.body) && splitTop(r.sel).some((s) => /^(?:\.textarea|textarea)$/.test(s)));
  assert.ok(globals.length, 'the global textarea min-height rule');
  for (const g of globals) for (const s of splitTop(g.sel)) assert.ok(beats(mine, specificity(s)), `${sel} beats ${s}`);
  // textarea:focus / :focus-visible are (0,1,1); the task's own base look is (0,2,0), so the focus look is restated.
  has('.sx-ns .sx-ns-task:focus', ['outline:none', 'background:var(--field-focus)', 'border-color:var(--ink)']);
  has('.sx-ns .sx-ns-task:focus-visible', ['outline:2px solid var(--ink)', 'outline-offset:2px']);
});

test('the time range wraps: the box takes its own line, the times keep 7.5em', () => {
  has('.sx-ns-range', ['display:flex', 'flex-wrap:wrap', 'align-items:center', 'gap:6px 9px']);
  has('.sx-ns-range > input[type="time"]', ['flex:1 1 0', 'min-width:7.5em']);
  has('.sx-ns-range > .sx-ns-between', ['flex:1 0 100%', 'display:flex', 'gap:6px', 'align-items:center', 'font-size:var(--fs-body)', 'color:var(--ink-2)']);
  has('.sx-ns-range > .sx-ns-range-dash', ['flex:0 0 auto']);
});

test('at 560 px and below the dialog fills the screen', () => {
  has('.sx-ns-modal', ['padding:0'], PHONE);
  // (0,3,0), so it beats the short-window `.viewer-modal .card.dlg{max-height:…}` (dialog-anatomy.css, also (0,3,0), earlier).
  const card = '.sx-ns-modal > .card.sx-ns';
  has(card, ['width:100%', 'height:100%', 'max-height:100%', 'border-radius:0', 'box-shadow:none'], PHONE);
  assert.ok(!beats([0, 3, 0], specificity(card)), `${card} is at least (0,3,0)`);
  assert.doesNotMatch(card, /\.dlg\b/, 'no .dlg in a rule that could carry a shadow');
  has('.sx-ns-modal .sx-ns > .dlg-head', ['padding:16px 16px 4px'], PHONE);
  has('.sx-ns-modal .sx-ns > .dlg-body', ['padding:12px 16px 20px'], PHONE);
  has('.sx-ns-modal .sx-ns > .dlg-foot', ['padding:12px 16px 16px'], PHONE);
  // Equal paddings, so the flex:1 1 0 buttons share the foot (the 390 px proof read 170 and 178 px with 20/24).
  has('.sx-ns .sx-ns-cancel,.sx-ns .sx-ns-ok', ['flex:1 1 0', 'padding:0 20px'], PHONE);
  assert.deepEqual([...new Set(RULES.map((r) => r.media).filter(Boolean))].sort(), [PHONE, CALM].sort(), 'the dialog\'s phone line, 560, and reduced motion');
});
