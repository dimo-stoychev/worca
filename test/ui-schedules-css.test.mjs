// test/ui-schedules-css.test.mjs — the Schedules page's own part (schedules page plan, 2026-12-12, Task 4): the mockup
// boards' values mapped to the app's tokens (docs/design-system.md › Schedules page), the phone width that puts the
// calendar in the flow, no colour literal and no [hidden] rule of its own, its place in parts.json, and the old tabbed
// page's block gone from scheduled-runs.css.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules } from './helpers/css-rules.mjs';

const PART = 'scheduled-runs/schedules-page.css';
const part = readFileSync(`ui/public/${PART}`, 'utf8');
const RULES = cssRules(part);
const PHONE = '@media (max-width:760px)';
const REDUCE = '@media (prefers-reduced-motion:reduce)';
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
/** A library part's rules: 4.4 moved these looks there (docs/design-system.md › Schedules page). */
const lib = (file) => cssRules(readFileSync(`ui/public/design-system/${file}`, 'utf8'));
const libHas = (file, sel, decls, media = '') => {
  const r = lib(file).find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${file}: ${sel} ${media}`);
  for (const d of decls) assert.match(r.body, new RegExp(`(?:^|;)${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:;|$)`), `${sel} ${media}: ${d}`);
};
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

test('the page part carries the boards\' values in tokens', () => {
  has('.view[data-view="schedules"]', ['max-width:860px']);
  has('.sx-headline', ['font-size:var(--fs-display)', 'color:var(--ink)']);
  for (const gone of ['.sx-pill', '.sx-new', '.sx-pill svg']) assert.equal(RULES.some((r) => r.sel === gone), false, `${gone}: the pill is the library's .btn-pill`);
  // The picked Any day is the library's `.btn.is-picked`: the house's pressed look, never solid ink. The need card's
  // buttons are plain library pills: no tone of their own.
  libHas('buttons-component.css', '.btn.is-picked', ['background:var(--field)', 'border-color:var(--ink)', 'color:var(--ink)', 'font-weight:600']);
  has('.sx-need', ['border:1px solid var(--amber-line)', 'border-radius:var(--r-lg)', 'background:var(--amber-wash)']);
  has('.sx-needs', ['color:var(--amber-ink-strong)']);
  for (const gone of ['.sx-day-btn[data-picked]', '.sx-need-acts > .btn:not(.btn-primary)', '.sx-danger', '.sx-chip', '.sx-chip:first-child', '.sx-cal-day']) assert.equal(RULES.some((r) => r.sel === gone), false, `${gone} is a library look now`);
  // The empty state is compact (2026-12-12): one 40px line per example, title and sub-line side by side.
  has('.sx-empty', ['gap:8px', 'padding:16px 20px']);
  has('.sx-empty h2', ['font-size:var(--fs-section)']);
  has('.sx-example', ['min-height:40px', 'background:var(--field)']);
  has('.sx-ex-text', ['display:flex', 'flex-wrap:wrap', 'align-items:baseline']);
  has('.sx-ex-sub', ['color:var(--ink-2)']);
  assert.ok(!/\.sx-example\s*>\s*span:last-child/.test(part), 'the text span is named, not found by position');
  has('.sx-example:hover', ['background:var(--hover)']);
  has('.sx-done-head', ['display:flex', 'align-items:center']);
  has('.sx-done-head .sx-mark-read', ['margin-left:auto']);
  has('.sx-more', ['align-self:center']);
  assert.ok(!/\.sx-earlier/.test(part), 'the Earlier strip is gone');
  has('.sx-row', ['border-radius:var(--r-lg)', 'background:var(--panel)']);
  has('.sx-row-btn', ['display:flex', 'flex-wrap:wrap', 'align-items:center']);
  libHas('buttons-component.css', '.row-btn-card', ['min-height:68px', 'padding:12px 18px', 'border-radius:var(--r-lg)']);
  has('.sx-row-static', ['min-height:68px']);
  has('.sx-row.is-rail::before', ['left:-11px', 'background:var(--sess-line)']);
  has('.sx-rail-dot', ['left:-15px', 'top:29px', 'border:2px solid var(--group-line)', 'border-radius:50%', 'box-shadow:0 0 0 2px var(--bg)']);
  has('.sx-t1', ['font-size:var(--fs-subpage)']);
  has('.sx-title', ['font-size:var(--fs-section)']);
  has('.sx-t2', ['font-size:var(--fs-meta)']);
  has('.sx-meta', ['font-size:var(--fs-body)', 'color:var(--ink-2)']);
  has('.sx-out-dot.is-green', ['background:var(--green)']);
  has('.sx-out-dot.is-red', ['background:var(--red-ink)']);
  has('.sx-out-dot.is-amber', ['background:var(--peach-ink)']);
  libHas('buttons-component.css', '.btn-quiet.is-danger', ['color:var(--red-ink-strong)']);
  libHas('buttons-component.css', '.btn-quiet.is-danger:hover:not(:disabled)', ['color:var(--red-ink-strong)']);
  has('.sx-open', ['border-top:1px solid var(--line)']);
  has('.sx-sentence', ['font-size:var(--fs-page)']);
  libHas('badges.css', '.time-pill', ['border-radius:var(--r-pill)']);
  has('.sx-note', ['background:var(--green-bg)', 'color:var(--green-ink-strong)']);
  has('.sx-cal', ['position:absolute', 'width:340px', 'border:1px solid var(--line-2)', 'box-shadow:var(--shadow-pop)']);
  has('.sx-cal-wd', ['font-size:var(--fs-caption)']);
  libHas('design-system.css', '.day-cell', ['height:40px', 'border-radius:var(--r-lg)']);
  // The picked day is a selected filter, not the board's solid ink (the house's pressed-toggle rule, guide-rules.json).
  libHas('design-system.css', '.day-cell[aria-pressed="true"]', ['border:1px solid var(--ink)', 'background:var(--field)', 'color:var(--ink)']);
  has('.sx-kv', ['grid-template-columns:minmax(0,160px) minmax(0,1fr)']);
  // Cards rest flat: the one shadow is the calendar's pop-over (the rail dot's ring is a 0-blur outline in --bg).
  assert.deepEqual(RULES.filter((r) => /box-shadow:(?!none|var\(--shadow-pop\)|0 0 0 2px var\(--bg\))/.test(r.body)).map((r) => r.sel), []);
  // A plain comment first: a `/* ---`, `/* ===` or `/* ###` heading is read as a section by split-by-feature.
  assert.equal(part.split('\n')[0], '/* Schedules page (docs/scheduled-runs.md): the page\'s own .sx- rules. */');
  assert.ok(part.endsWith('}\n'), 'the part ends with a newline: parts are joined with nothing between them');
});

test('the header\'s buttons wrap: at 290 px Any day, New schedule and the how-to button fit no line', () => {
  // .topbar-actions is flex:none with no wrap (interface-mode.css): 315 px wide, it scrolled the page sideways
  // (npm run verify:schedules check 14). Here it may shrink and wrap.
  has('.view[data-view="schedules"] .topbar-actions', ['flex:0 1 auto', 'flex-wrap:wrap', 'min-width:0']);
});

test('a row of runs and Done space their rows as the table does (8px), so the rail\'s top:-8px meets the row above', () => {
  // Both wrappers sit inside .sx-table (gap:8px) but hold their own head, rows and foot: without a rule they stack flush.
  has('.sx-chain,.sx-done', ['display:flex', 'flex-direction:column', 'gap:8px']);
  has('.sx-table', ['gap:8px']);
  has('.sx-row.is-rail::before', ['top:-8px']);
});

test('the phone width puts the calendar in the flow', () => {
  has('.sx-cal', ['position:static', 'order:0', 'width:100%', 'box-shadow:none'], PHONE);
  has('.sx-kv', ['grid-template-columns:minmax(0,1fr)'], PHONE);
  // Board 8: 26px from the page's edge to the cards', so the head marks (18px left of a card) stay on screen. The shell
  // pads .main by --main-pad-x (32px, 16px under 640px): the page adds only the difference.
  has('.view[data-view="schedules"]', ['padding-left:max(0px,calc(26px - var(--main-pad-x)))'], PHONE);
  assert.deepEqual([...new Set(RULES.map((r) => r.media).filter(Boolean))].sort(), [PHONE, REDUCE].sort(), 'the app\'s phone line, 760, and reduced motion');
});

test('a line of runs: the head names the run the others wait for, its mark sits on the rail', () => {
  // The old row-of-runs head (title, rule, segment bar) is gone (runs wait in line, 2026-12-12).
  assert.deepEqual(RULES.filter((r) => /\.sx-(?:bar|chain-head|chain-rule)\b/.test(r.sel)).map((r) => r.sel), []);
  has('.sx-line-head', ['position:relative', 'display:flex', 'flex-wrap:wrap', 'align-items:center', 'min-height:20px', 'padding:14px 4px 2px']);
  // The head's rail runs from under its mark to the first card, whose own rail starts at top:-8px.
  has('.sx-line-head.has-rail::before', ['content:""', 'position:absolute', 'left:-11px', 'top:24px', 'bottom:-8px', 'width:2px', 'background:var(--sess-line)', 'pointer-events:none']);
  has('.sx-line-title', ['margin:0', 'font-size:var(--fs-body)', 'line-height:20px', 'font-weight:600', 'min-width:0', 'overflow-wrap:anywhere']);
  has('.sx-line-state', ['font-size:var(--fs-body)', 'line-height:20px', 'color:var(--ink-2)']);
  has('.sx-line-state.is-warn', ['color:var(--amber-ink-strong)']);
  // Open run is `.link-btn.link-btn-ink.link-btn-line`: ink, 600, underlined, 24px; the page only pulls it back into the 20px line.
  has('.sx-line-open', ['margin-block:-2px']);
  libHas('link-button.css', '.link-btn-line', ['min-height:24px', 'font-size:var(--fs-body)']);
  libHas('link-button.css', '.link-btn-ink', ['color:var(--ink)']);
  libHas('link-button.css', '.link-btn', ['font-weight:600', 'text-decoration:underline']);
  libHas('link-button.css', '.link-btn:focus-visible', ['outline:2px solid var(--ink)']);
  has('.sx-line-mark', ['position:absolute', 'pointer-events:none']);
  // A card with no eta (every card but a firing or blocked one): its empty span takes no gap in .sx-end (review cycle 1).
  has('.sx-eta:empty', ['display:none']);
  has('.sx-live-dot', ['left:-18px', 'top:16px', 'width:16px', 'height:16px', 'border-radius:50%', 'background:var(--bg)', 'color:var(--ink)', 'animation:sx-live-halo 2s ease-out infinite']);
  has('.sx-live-track', ['stroke:var(--sess-line)']);
  has('.sx-time-mark', ['left:-18px', 'top:16px', 'width:16px', 'height:16px', 'background:var(--bg)', 'color:var(--ink)']);
  has('.sx-bad-dot,.sx-done-dot,.sx-wait-dot', ['left:-16px', 'top:18px', 'box-sizing:border-box', 'width:12px', 'height:12px', 'border-radius:50%', 'box-shadow:0 0 0 2px var(--bg)']);
  has('.sx-bad-dot', ['background:var(--red-ink)']);
  has('.sx-done-dot', ['background:var(--green)']);
  has('.sx-wait-dot', ['border:2px solid var(--group-line)', 'background:var(--panel)']);
  // The halo is the page's one animation: its three frames, by name (cssRules skips @keyframes, so the box-shadow
  // allow-list above never reads them), and none under reduced motion.
  assert.deepEqual([...noComments(part).matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]), ['sx-live-halo']);
  assert.ok(noComments(part).includes('@keyframes sx-live-halo{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--ink) 30%,transparent)}70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}'), 'the halo frames');
  assert.deepEqual(RULES.filter((r) => /animation:(?!none)/.test(r.body)).map((r) => `${r.media} ${r.sel}`.trim()), ['.sx-live-dot'], 'one moving thing');
  has('.sx-live-dot', ['animation:none'], REDUCE);
  assert.deepEqual(RULES.filter((r) => r.media === REDUCE).map((r) => r.sel), ['.sx-live-dot']);
});

test('no colour literal and no [hidden] rule', () => {
  const src = noComments(part);
  assert.doesNotMatch(src, /#[0-9a-fA-F]{3,8}\b/, 'no hex');
  assert.doesNotMatch(src, /\b(?:rgba?|hsla?)\(/, 'no rgb( or hsl(');
  assert.doesNotMatch(src, /:\s*(?:white|black)\b|\s(?:white|black)\s*[;)}]/, 'no white or black');
  assert.deepEqual(RULES.filter((r) => /\[hidden/.test(r.sel)).map((r) => r.sel), [], 'the global [hidden] rule hides the page\'s parts');
  assert.doesNotMatch(src, /content:\s*["'][^"']*\+/, 'no typed "+": the plus marks are SVGs');
  for (const r of RULES) for (const m of r.body.matchAll(/(?:^|;)\s*(color|background|border-color|fill|stroke)\s*:\s*([^;]+)/g)) {
    assert.match(m[2], /^(?:var\(--[\w-]+\)|transparent|inherit|currentColor|none)$/, `${r.sel}: ${m[1]}:${m[2]}`);
  }
});

test('parts.json orders the part after scheduled-runs.css', () => {
  const list = JSON.parse(readFileSync('ui/public/parts.json', 'utf8')).css;
  const i = list.indexOf('scheduled-runs/scheduled-runs.css');
  assert.ok(i >= 0);
  assert.equal(list[i + 1], PART);
  assert.equal(list.filter((p) => p === PART).length, 1);
  assert.ok(list.indexOf(PART) < list.indexOf('chat/chat-home.css'), 'before chat-home.css, so its to-end-of-sheet bans do not reach it');
});

test('the old page block is gone from scheduled-runs.css', () => {
  const old = cssRules(readFileSync('ui/public/scheduled-runs/scheduled-runs.css', 'utf8'));
  assert.deepEqual(old.filter((r) => /\.sched-(?:tabs|feed|item|pane|head|foot|acts|more|details-body|kv)\b/.test(r.sel)).map((r) => r.sel), []);
  for (const kept of ['.sched-err', '.ask-card-sched', '.new-sched']) assert.ok(old.some((r) => r.sel === kept), `${kept} stays`);
  assert.equal(old.some((r) => r.sel === '.sched-warn'), false, '.sched-warn is the library .hint-box now (4.4)');
  // `.ask-card-task*` had no emitter in ui/public: the block is deleted (4.4).
  assert.deepEqual(old.filter((r) => /\.ask-card-task/.test(r.sel)).map((r) => r.sel), []);
});

test('the Needs you heading row holds Dismiss all at its end, as Done\'s heading holds Mark all read', () => {
  has('.sx-needs-head', ['display:flex', 'flex-wrap:wrap', 'align-items:center', 'gap:2px 8px']);
  has('.sx-needs-head .sx-dismiss-all', ['margin-left:auto']);
  has('.sx-needs', ['margin:0', 'color:var(--amber-ink-strong)']);
});
