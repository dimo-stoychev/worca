// test/ui-design-language.test.mjs — runs-redesign spec §1 and §5.1: radius tokens, the one button component, no
// removed button skins, hooks without skins, no uppercase tracked labels, no glyph icons, no resting shadows,
// gradients or accent borders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { cssRules as rules } from './helpers/css-rules.mjs';
import { ratchet } from './helpers/ratchet.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { COMPONENTS, CONTROL_EXCEPTIONS } from '../tools/kit/registry.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// The library's own vocabulary (tools/kit/registry.mjs): the lists below read it, so a class added there is checked here.
const component = (id) => COMPONENTS.find((c) => c.id === id);
const guestClasses = (c) => c.guests.map((g) => g.class);
// Comments blanked but newlines kept, so a rule's line number is its real line.
const css = readStyleCss().replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

/** Split on top-level commas only: commas inside color-mix(…), var(…) or :is(…) stay. */
function splitTop(v) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of v) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}
// Control heights are tokens (--h-sm/md/lg, :root in shell/self-hosted.css). The tests below keep their literal numbers:
// this one helper resolves the three tokens in every rule body before they look.
const H_TOKENS = { sm: '28px', md: '32px', lg: '40px' };
const withHeights = (body) => body.replace(/var\(--h-(sm|md|lg)\)/g, (_, k) => H_TOKENS[k]);
const ALL = rules(css).map((r) => ({ ...r, body: withHeights(r.body) }));
const decls = (body, prop) => [...body.matchAll(new RegExp(`(?:^|;)\\s*(${prop})\\s*:\\s*([^;]+)`, 'g'))].map((m) => [m[1], m[2].replace(/!important/, '').trim()]);
const where = (r, v) => `style.css:${r.line} ${r.sel.slice(0, 80)} → ${v}`;

const TOKEN = /^(?:var\(--r-(?:xs|sm|md|lg|pill|card|ctrl|widget)\)|0|inherit)$/;
// D2: the five round kinds. Extend only with a selector of one of these kinds.
// Dots: nav-rollup, tl-mark.is-open, tl-pr-start, hd-base-pill::before, rg-td, ask-rp-kicker::before, npip/nwarn,
// mdl-st::before (the Models page's state word).
// Knobs: .wz .tog::after. Spinners: the busy::after rings. Radios: .qopt::before (the pick-one option mark).
const ROUND = /dot|\bava\b|-ava\b|avatar|person-ini|knob|switch::after|tog::after|spin|busy::after|\bled\b|radio|status-word::before|nav-rollup|tl-mark\.is-open|tl-pr-start|hd-base-pill::before|rg-td|kicker::before|npip|nwarn|mdl-st::before|qopt::before|rom-run\.is-lit::before/;

test('radius tokens (decided 2026-10-19): xs 4, sm 6, md 8, lg 12, pill; card = md, ctrl = sm; the chat widget card\'s 28 (2026-12-11)', () => {
  const root = ALL.find((r) => r.sel === ':root').body;   // the first :root (line 14) is the token block
  for (const re of [/--r-xs:4px;/, /--r-sm:6px;/, /--r-md:8px;/, /--r-lg:12px;/, /--r-pill:999px;/,
    /--r-card:var\(--r-md\);/, /--r-ctrl:var\(--r-sm\);/, /--r-widget:28px;/]) assert.match(root, re);
  assert.doesNotMatch(root, /--r-xl:/, 'no 20px corner: the run group beside a chat lost its outline (2026-12-07)');
});

test('height tokens: --h-sm 28, --h-md 32, --h-lg 40 in :root, and the library rules use them', () => {
  const rawRoot = rules(css).find((r) => r.sel === ':root').body;
  for (const [k, px] of Object.entries(H_TOKENS)) assert.match(rawRoot, new RegExp(`--h-${k}:${px};`), `--h-${k}`);
  const raw = (sel) => rules(css).filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  for (const [sel, tok] of [['.btn', 'md'], ['.btn-sm', 'sm'], ['.btn-lg', 'lg'], ['.btn-pill', 'lg'], ['.tab', 'md'],
    ['.filter-chip', 'sm'], ['select', 'md'], ['.select-sm', 'sm'], ['.input-sm', 'sm']]) assert.match(raw(sel), new RegExp(`height:var\\(--h-${tok}\\)`), `${sel} uses --h-${tok}`);
  assert.match(rules(css).filter((r) => /\.seg button$/.test(r.sel)).map((r) => r.body).join(';'), /height:var\(--h-sm\)/, '.seg button');
  assert.match(css, /@media \(pointer:coarse\)\{\.btn\{min-height:40px;\}/, 'the touch floor stays a literal');
});

test('the ask tokens exist in :root with light-dark arms (group card, design 2026-12)', () => {
  const root = ALL.find((r) => r.sel === ':root').body;
  for (const t of ['ask', 'ask-bg', 'ask-ink', 'ask-disc']) assert.match(root, new RegExp(`--${t}:light-dark\\(#[0-9A-Fa-f]{6},#[0-9A-Fa-f]{6}\\);`), t);
  assert.match(readFileSync(new URL('../docs/design-system.md', import.meta.url), 'utf8'), /`--ask`, `--ask-bg`, `--ask-ink`, `--ask-disc`/);
});

// The run page's status line (`.rl-`, docs/design-system.md › Corners) draws its track, fills, bubble, task cells and
// round chip as pills too (Q4): a part passes when its last compound carries an `.rl-` class of its own (not one named
// inside `:not/:has/:is/:where(…)` or an attribute value).
const rlPart = (s) => /\.rl-[\w-]/.test(s.replace(/:(?:not|has|is|where)\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\]/g, '')
  .split(/\s*[>+~]\s*|\s+/).at(-1));
// --r-lg (run page restyle C14, S13): the chat composer shell and the run page's cards, by exact name: every top-level part
// ENDS in `.ask-composer-box`, `.rov-card` or `.rov-strip` (`.rov .rov-card` passes; `.rov-card.rov-extra`, `.rov-card:hover`
// and `:is(.rov-card, .rov-strip)` do not). Chat flow C11: the conversation's live strip (`.chat-live-strip`) too.
const lgPart = (s) => /(?:\.ask-composer-box|\.rov-card|\.rov-strip|\.chat-live-strip|\.gcard|\.gruns)$/.test(s);
// The chat's widget cards (docs/design-system.md › Chat widgets, redesign 2026-12-09) draw their buttons, bars, round
// marks, the file row and the chip as pills: a part passes when the selector STARTS with a class of the widget column's
// own (`.chat-widget…`, `.chat-widgets-chip…`, `.chat-run-…`, `.chat-piece-…`), so `.card .chat-widget-seg` does not.
const wgPart = (s) => /^\.(?:chat-widget|chat-widgets-chip|chat-run-|chat-piece-)/.test(s.trim());
// The Schedules page (docs/design-system.md › Schedules page, schedules page plan 2026-12-12) draws the boards' pills and
// 12-20 px corners: a part passes when the selector STARTS with the page's own `.sx-` class, so `.card .sx-row` does not.
const sxPart = (s) => /^\.sx-/.test(s.trim());
// --r-widget, the one large corner: a widget card and a followed run's card, by exact selector.
const WIDGET_CORNER = ['.chat-widget', '.chat-run-card'];
// The library's pill: `.btn-pill` takes --r-pill by exact selector (design-system/buttons-component.css).
const PILL_SELECTORS = ['.btn-pill', '.filter-chip-pill', '.time-pill'];
// The Schedules dialog's step number is the one pill the page still draws itself (a 24px disc); every other pill is the library's.
const sxPill = (s) => /^(?:\.sx-ns )?\.sx-ns-num$/.test(s.trim());
// --r-lg on a library selector, by exact name (the sheet card, the card-sized row button, the calendar day, the large textarea).
const LG_SELECTORS = ['.dlg.dlg-sheet', '.row-btn-card', '.day-cell', '.textarea-lg'];
// The two tones draw the cards' own accent and greys (--cwg-*), by exact selector: every rule of them, held and starting too.
const TONE_SELECTORS = ['.btn-soft', '.btn-accent', '.btn-accent:hover:not(:disabled)', '.btn:is(.btn-soft,.btn-accent)[aria-disabled="true"]',
  '.btn:is(.btn-soft,.btn-accent):is([data-state="starting"],[aria-busy="true"])'];
test('--r-pill only on the switch track, the run status line (.rl-) and the chat widget cards\' pills; --r-lg only on the chat composer shell, the raised chat card and the run page\'s cards; --r-widget only on the cards beside a chat', () => {
  const uses = (tok) => ALL.filter((r) => decls(r.body, 'border-radius').some(([, v]) => v.includes(`var(--r-${tok})`)));
  assert.deepEqual(uses('pill').filter((r) => !splitTop(r.sel).every((s) => /^\.switch$/.test(s) || PILL_SELECTORS.includes(s.trim()) || rlPart(s) || wgPart(s) || sxPill(s))).map((r) => where(r, 'pill')), []);
  assert.deepEqual(['.chat-widget-seg', '.chat-widget-btns > .btn-x', '.chat-widgets-chip', '.chat-run-file', '.chat-piece-bar > span',
    '.card .chat-widget-seg', '.btn', '.chat-home-preset', '.chat-live-row'].map(wgPart), [true, true, true, true, true, false, false, false, false]);
  assert.deepEqual(['.sx-row', '.sx-ns-chip', ' .sx-chip', '.card .sx-row', '.btn'].map(sxPart), [true, true, true, false, false]);
  assert.deepEqual(['.sx-ns .sx-ns-num', '.sx-ns-num', '.sx-ns-chip', '.sx-chip', '.card .sx-ns-num'].map(sxPill), [true, true, false, false, false], 'the .sx- pill allowance is the step number only');
  assert.deepEqual(uses('widget').map((r) => r.sel).filter((sel) => !WIDGET_CORNER.includes(sel)), [], '--r-widget on the cards beside a chat only');
  for (const sel of WIDGET_CORNER) assert.ok(uses('widget').some((r) => r.sel === sel), `${sel} has the large corner`);
  for (const sel of PILL_SELECTORS) assert.ok(uses('pill').some((r) => r.sel === sel), `${sel} is a pill`);
  assert.equal(PILL_SELECTORS.some((sel) => ['.btn', '.btn-soft', '.btn-accent'].includes(sel)), false, 'by exact selector: only the one pill class');
  assert.deepEqual(['.rl-track', '.rl[data-tone="x"] .rl-ink', '.rl-cell.is-now', '.rl .bar', '.rl-x .bar', '.btn:not(.rl-x)',
    '.card:has(.rl-pill)', '.chip:is(.rl-a, .x)', '.mk-tile[data-x=".rl-a"]'].map(rlPart), [true, true, true, false, false, false, false,
    false, false]);
  // Raised chat cards (design-system › Raised chat cards): the run proposal's shell, exactly `.rpc-card`.
  assert.deepEqual(uses('lg').filter((r) => !splitTop(r.sel).every((s) => s === '.rpc-card' || LG_SELECTORS.includes(s.trim()) || lgPart(s) || sxPart(s))).map((r) => where(r, 'lg')), []);
  assert.deepEqual(['.rov .rov-card', '.rov-card.rov-extra', '.rov-card:hover', ':is(.rov-card, .rov-strip)'].map((s) => splitTop(s).every(lgPart)),
    [true, false, false, false]);
  for (const end of ['.rov-card', '.rov-strip', '.chat-live-strip']) {
    assert.ok(uses('lg').some((r) => splitTop(r.sel).some((s) => s.endsWith(end))), `a rule ending in ${end} has border-radius:var(--r-lg)`);
  }
  // The run group beside a chat draws no line and no corner of its own (its dotted outline left, 2026-12-07).
  assert.doesNotMatch(ALL.find((r) => r.sel === '.chat-run-group').body, /border|outline/);
});

test('every border-radius in style.css is a token, 0, inherit, or 50% on a dot/avatar/knob/spinner/radio', () => {
  const bad = [];
  for (const r of ALL) {
    for (const [, v] of decls(r.body, 'border(?:-(?:top|bottom)-(?:left|right))?-radius')) {
      const parts = v.split(/\s+/);
      const round = parts.length === 1 && parts[0] === '50%' && splitTop(r.sel).every((s) => ROUND.test(s));
      if (!round && !parts.every((p) => TOKEN.test(p))) bad.push(where(r, v));
    }
  }
  assert.deepEqual(bad, []);
});

test('the one button: 32px default, 28px small, 40px large, 40px minimum under a coarse pointer', () => {
  const body = (sel) => (ALL.find((r) => r.sel === sel) || {}).body || '';
  assert.match(body('.btn'), /height:32px;/);
  assert.match(body('.btn'), /border-radius:var\(--r-sm\);/);
  assert.match(body('.btn-sm'), /height:28px;/);
  assert.match(body('.btn-lg'), /height:40px;/);
  assert.match(css, /@media \(pointer:coarse\)\{\.btn\{min-height:40px;\}\.btn-icon\{min-width:40px;\}\}/);
  assert.match(body('.confirm-modal .btn-danger:hover:not(:disabled)'), /var\(--danger-solid-hover\)/, 'solid red stays solid on hover');
  assert.match(css, /--danger-solid-hover:color-mix\(in srgb,var\(--ink\) 12%,var\(--red-ink-strong\)\)/, 'the shared hover recipe is on the solid red');
  for (const sel of ['.btn:hover:not(:disabled)', '.btn-primary:hover:not(:disabled)']) {
    assert.doesNotMatch(body(sel), /transform|box-shadow/, `${sel} lifts or washes`);
  }
});

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'fonts', 'assets']);
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(mjs|js|css|html)$/.test(name)) out.push(full);
  }
  return out;
}
/** Block comments (newlines kept, so hit line numbers are real), then whole-line and trailing `// ` comments. */
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ''))
  .split('\n').map((l) => (/^\s*\/\//.test(l) ? '' : l.replace(/\s\/\/\s.*$/, ''))).join('\n');
const FILES = [...walk(join(ROOT, 'ui/public')), join(ROOT, 'tools/kit/registry.mjs'), join(ROOT, 'tools/kit/specimens.mjs')];
const rel = (f) => relative(ROOT, f).split(sep).join('/');
function scan(re, files = FILES) {
  const hits = [];
  for (const f of files) code(readFileSync(f, 'utf8')).split('\n').forEach((l, i) => { if (re.test(l)) hits.push(`${rel(f)}:${i + 1}: ${l.trim().slice(0, 120)}`); });
  return hits;
}

// D4: shared skin vocabularies, folded into .btn.
const REMOVED = ['btn-go', 'btn-ghost', 'btn-mini', 'btn-clear', 'btn-expand', 'icon-btn', 'rd-cta', 'ask-card-start',
  'wfv-btn', 'wfv-btn-primary', 'wfv-icon-btn', 'apv-btn', 'apv-btn-primary', 'pp-btn', 'chat-rc-btn', 'ask-icon-btn'];
// A whole class token: not part of a longer class or of a data- attribute (data-ask-card-start stays).
const classRe = (c) => new RegExp(`(?<![\\w-])${c}(?![\\w-])`);

test('no removed button skin class anywhere in ui/ (known bug 4, spec §5.2)', () => {
  assert.deepEqual(REMOVED.flatMap((c) => scan(classRe(c)).map((h) => `${c} — ${h}`)), []);
});

test('no inline padding on a .btn: the three sizes own it (spec §5.1)', () => {
  const btn = /class="(?:[^"]*\s)?btn(?:\s[^"]*)?"/;
  const padded = /style="[^"]*padding/;
  assert.deepEqual(scan({ test: (l) => btn.test(l) && padded.test(l) }), []);
});

test('no uppercase tracked micro-labels (spec §1.3)', () => {
  const bad = [];
  for (const r of ALL) {
    for (const [, v] of decls(r.body, 'text-transform')) if (v === 'uppercase') bad.push(where(r, v));
    for (const [, v] of decls(r.body, 'letter-spacing')) { const n = parseFloat(v); if (/em$/.test(v) && n >= 0.03) bad.push(where(r, v)); }
  }
  assert.deepEqual(bad, []);
});

// The spec's list (⌄ ⌃ ⋯ ▾ ✓ × ▷) plus the other glyph icons in today's tree: ▴ ▸ ✕ ✗, the port-order ▲ ▼ and
// the env-copy ⧉ buttons. CSS content also carries ↻ (loop mark) and ❚❚ (paused node badge).
const GLYPHS = '⌄⌃⋯▾▴▸▷▲▼✓✕✗×⧉';
const GLYPH_ESC = '\\\\u(?:2304|2303|22ef|25be|25b4|25b8|25b7|25b2|25bc|2713|2715|2717|00d7|29c9)';
const GLYPH_ONLY = new RegExp(`(['"\`>])\\s*(?:[${GLYPHS}]|${GLYPH_ESC})\\s*(['"\`<])`, 'i');
// CSS escapes in content: '\25BE', '\00d7', '\d7'.
const CSS_GLYPH = new RegExp(`[${GLYPHS}↻❚]|\\\\0{0,2}(?:2304|2303|22ef|25be|25b4|25b8|25b7|25b2|25bc|2713|2715|2717|29c9|21bb|275a)(?![0-9a-f])|\\\\0{0,4}d7(?![0-9a-f])`, 'i');

test('no text character used as an icon: a string or element text that is only a glyph (spec §1.3)', () => {
  assert.deepEqual(scan(GLYPH_ONLY), []);
  const bad = ALL.flatMap((r) => decls(r.body, 'content').filter(([, v]) => CSS_GLYPH.test(v)).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
});

const RING = /^(?:none|inset .+|0 0 0 [\d.]+px .+|var\(--(?:shadow-pop|shadow-menu|shadow-sheet|shadow-dock|knob-shadow)\))$/;
/** A raised chat card that holds only a run's anchor (run-proposal-card.css): flat, no resting shadow. */
const ANCHOR_CARD = '.rpc-card:has(> .rpc-anchor)';
test('no resting drop shadows: rings, insets and the floating tokens only (spec §1.3, D14)', () => {
  // Definitions and uses, @keyframes included.
  assert.deepEqual(css.match(/--shadow(?:-soft|-hover|-card|-glass)?(?![\w-])/g) || [], []);
  // The two resting shadows, each by exact selector: --shadow-raised on the raised chat card's shell (`.rpc-card`) and
  // --shadow-widget on the cards beside a chat (`.chat-widget`, `.chat-run-card`; the owner's call, 2026-12-10).
  const raised = (r, v) => v === 'var(--shadow-raised)' && splitTop(r.sel).every((s) => s === '.rpc-card');
  const widget = (r, v) => v === 'var(--shadow-widget)' && splitTop(r.sel).every((s) => s === '.chat-widget' || s === '.chat-run-card');
  const bad = ALL.flatMap((r) => decls(r.body, 'box-shadow').filter(([, v]) => !raised(r, v) && !widget(r, v) && !splitTop(v).every((p) => RING.test(p))).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
  assert.deepEqual(ALL.filter((r) => /var\(--shadow-raised\)/.test(r.body)).map((r) => r.sel), ['.rpc-card'], '--shadow-raised on the raised card only');
  assert.deepEqual(ALL.filter((r) => /var\(--shadow-widget\)/.test(r.body)).map((r) => r.sel).sort(), ['.chat-run-card', '.chat-widget'], '--shadow-widget on the two cards beside a chat only');
  // A card that is a run's anchor gives the shadow up: one flat line in the conversation.
  const flat = ALL.find((r) => r.sel === ANCHOR_CARD);
  assert.match(flat ? flat.body : '', /(?:^|;)box-shadow:none;/, 'the card of a run\'s anchor has no shadow');
  const lift = ALL.filter((r) => /:hover/.test(r.sel) && /transform:\s*translateY\(-/.test(r.body)).map((r) => where(r, 'translateY'));
  assert.deepEqual(lift, []);
});

// D15: functional textures, by exact selector. Dot grids, loading shimmers and sweeps, hatching, scroll fades.
const GRADIENT_OK = new Set(['.wf-pop-canvas', '.run-flow-wrap', '.ask-wfcard-graph', '.ask-rc-graph', '.gv-canvas',
  '.skel', '.ws-sum-pending', '.shipit-desc-field.is-generating .shipit-desc-busy::before',
  '.shipit-desc-busy-label', '.ask-thinking-label', '.ask-wfcard-step.is-live .st-label', '.wfc-act-l', '.pp-shimmer',
  '.chat-agents-main', '.chat-agents-does',   // the chat's agents line: its count and what an agent does now, the same sweep
  '.ask-ctx-bar-buffer', '.ask-ctx-stat[data-stat="buffer"] .ask-ctx-swatch', '.chat-dock::before',
  '.plan-md.collapsed::after', '.sn-adorn.sn-loading .input', '.rs-hand', '.dz-trail',
  // The Live workflow card's step view: the dotted ground under its host, faded as drawn (run page restyle 12).
  '.rwf[data-view="step"] .rwf-well::before',
  '[data-view="settings"] > .settings-tabs::before', '[data-view="settings"] > .settings-tabs::after',
  // Brand gradients, not textures: the Models page's own/plugin mark tile and its Best chip.
  '.mdl-mark.own', '.mdl-best']);
test('gradients only as functional textures (D15)', () => {
  const bad = ALL.flatMap((r) => decls(r.body, 'background(?:-image)?')
    .filter(([, v]) => /gradient\(/.test(v) && !GRADIENT_OK.has(r.sel)).map(([, v]) => where(r, v.slice(0, 40))));
  assert.deepEqual(bad, []);
});

test('no coloured left-border accent cards (D16)', () => {
  const zeroWidth = (body) => /(?:^|;)\s*width:0(?:px)?\s*(?:;|$)/.test(body);   // CSS triangles and hairline markers
  const bad = ALL.filter((r) => !/blockquote/.test(r.sel) && !zeroWidth(r.body))
    .flatMap((r) => decls(r.body, 'border-left').filter(([, v]) => parseFloat(v) >= 2).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
});

// Chips and badges, then the tag chip: the badge's base classes (not the generic `chip`), the guests that wear its look
// (`posture-badge` only takes its ink, `team-chip` is the box around `.kind`) and the tag chip.
const KIND_CHIPS = [...component('badge').base.filter((b) => b !== 'chip'),
  ...guestClasses(component('badge')).filter((g) => !['posture-badge', 'team-chip', 'kind'].includes(g)),
  ...component('tag-chip').base].map((c) => `.${c}`).concat('.team-chip .kind');
test('kind and state chips are one 11px sans chip with 4px corners (D13)', () => {
  const group = ALL.find((r) => r.sel.startsWith(':is(.badge,'));
  assert.ok(group, 'the grouped chip rule');
  for (const k of KIND_CHIPS) assert.ok(group.sel.includes(k), `${k} is in the grouped chip rule`);
  assert.match(group.body, /border-radius:var\(--r-xs\);/);
  assert.match(group.body, /font:500 11px\/1 var\(--sans\);/);
  const own = ALL.filter((r) => r !== group && splitTop(r.sel).some((s) => KIND_CHIPS.includes(s)));
  const bad = own.flatMap((r) => decls(r.body, 'font(?:-family|-size|-weight)?|border-radius|text-transform|letter-spacing').map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(bad, []);
});

test('radii in JS-built CSS and inline styles (c4 shadow DOM, the guide spotlight) use the tokens too (D17)', () => {
  const re = /border-?radius\s*[:=]\s*(?!['"`]?\s*(?:var\(--r-(?:xs|sm)\)|0[;'"`\s}]|50%))/i;
  assert.deepEqual(scan(re, FILES.filter((f) => !f.endsWith('.css'))), []);
});

test('the scan helpers: comments are stripped, data- attributes and longer classes do not count', () => {
  assert.equal(classRe('btn-go').test('class="btn btn-go"'), true);
  assert.equal(classRe('ask-card-start').test('data-ask-card-start'), false);
  assert.equal(classRe('icon-btn').test('wfv-icon-btn'), false);
  assert.equal(classRe('wfv-btn').test('wfv-btn-primary'), false);
  assert.equal(GLYPH_ONLY.test("b.textContent = '×';"), true);
  assert.equal(GLYPH_ONLY.test('`${n}× faster`'), false);
  assert.equal(CSS_GLYPH.test("'\\25BE'"), true);
  assert.equal(CSS_GLYPH.test('"❚❚"'), true);
  assert.equal(GLYPH_ONLY.test("fmMini('pf-up', '▲', 'Move this port up')"), true);
  assert.equal(rules('@media (x){.a{b:1}}.c{d:2}').map((r) => r.sel).join(), '.a,.c');
  assert.deepEqual(splitTop('0 0 0 1px color-mix(in srgb, var(--c) 5%, red),var(--shadow-pop)'),
    ['0 0 0 1px color-mix(in srgb, var(--c) 5%, red)', 'var(--shadow-pop)']);
});

// Known bug 10 (spec): rules slices 3 and 4 removed must not come back with a merge. Classes deleted from style.css
// by d9a6ba81 (the Runs list) and 67f3eca8 (the run page), and ids deleted from index.html.
const REMOVED_RUNS = [
  'hist-filter', 'pal-filter', 'pill-count', 'runs-chain', 'runs-chain-glyph', 'runs-chain-member', 'runs-chain-members',
  'runs-chain-pr', 'runs-chain-toggle', 'runs-chev', 'runs-filter', 'runs-glyph', 'runs-group', 'runs-group-btn',
  'runs-group-head', 'runs-group-rows', 'runs-group-wrap', 'runs-head-tools', 'runs-ic', 'runs-ic-ask', 'runs-ic-done',
  'runs-ic-fail', 'runs-ic-paused', 'runs-ic-run', 'runs-ic-scheduled', 'runs-ic-start', 'runs-ic-stop', 'runs-needs',
  'runs-needs-head', 'runs-people', 'runs-row-body', 'runs-row-tags', 'runs-search', 'runs-search-btn', 'runs-search-row',
  'runs-tag-wrap',
  'rd-now-elapsed', 'rd-now-state', 'rd-now-sub', 'rd-now-text', 'rd-now-title', 'rd-orb', 'rd-prog', 'rd-prog-chain',
  'rd-slice-line', 'rd-slice-link',
  // ids removed from index.html that are not also class names above
  'historyFilter', 'runs-archived-btn', 'runs-tag',
];
test('no Runs list or run page rule removed by the redesign comes back (Known bug 10)', () => {
  assert.deepEqual([...new Set(REMOVED_RUNS)].flatMap((c) => scan(classRe(c)).map((h) => `${c} — ${h}`)), []);
});
// Slice 3: the four one-off filter chips are gone; .filter-chip is the only one (docs/design-system.md › Filter chip).
const REMOVED_CHIPS = ['mv-filter', 'wfl-chip', 'proj-fchip', 'mcp-chip'];
test('ui/public no longer defines or uses mv-filter, wfl-chip, proj-fchip or mcp-chip', () => {
  assert.deepEqual(REMOVED_CHIPS.flatMap((c) => scan(classRe(c)).map((h) => `${c} — ${h}`)), []);
});
test('the removed-selector scan flags a reappearance (self-test)', () => {
  const dir = tmpDir('wdl-');
  const f = join(dir, 'x.css');
  writeFileSync(f, '/* .runs-search in a comment is fine */\n.runs-search { display: flex; }\n.run-prog { }\n');
  try {
    assert.deepEqual(scan(classRe('runs-search'), [f]).map((h) => h.replace(/^.*x\.css:/, '')), ['2: .runs-search { display: flex; }']);
    assert.deepEqual(scan(classRe('rd-prog'), [f]), [], 'run-prog is a live class, not rd-prog');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('the Runs header holds no search field or filter row (spec §3.1, Known bug 10 layout)', () => {
  const doc = new JSDOM(readIndexHtml()).window.document;
  const head = doc.querySelector('.runs-head');
  assert.ok(head, 'the Runs header exists');
  // Slice 3's select-all checkbox (input.runs-check.runs-all, ui/public/index.html:671) belongs there; any other
  // input (text, search, a bare <input>) is the old search field coming back.
  assert.deepEqual([...head.querySelectorAll('input:not([type="checkbox"]), .runs-filter, .runs-search-row')].map((e) => e.outerHTML.slice(0, 80)), []);
  assert.equal(doc.querySelector('#runs-search, #runs-filter, #historyFilter'), null);
});

// Floating surfaces may cast a shadow; anything else at rest may not (review A2, spec §1.3). A selector floats when
// FLOATING names it or some rule for its last compound positions it fixed/absolute/sticky.
// drop-label: the drag-and-drop overlay label; sheet-card: the card inside the absolute .wfv-sheet overlay;
// apv-card: the preview modal; [data-open: the expanded chat composer floats over the page.
const FLOATING = /menu|pop|modal|dialog|bubble|balloon|toast|drawer|dock|tip|picker|dropdown|overlay|fly|tsearch-(?:list|panel)|confirm|knob|switch::after|tog::after|drop-label|sheet-card|dlg-sheet|apv-card|\[data-open/;
const lastCompound = (s) => s.split(/\s*[>+~]\s*|\s+/).at(-1).replace(/:(?:hover|focus(?:-visible)?|active)\b/g, '');
const POSITIONED = new Set(ALL.filter((r) => decls(r.body, 'position').some(([, v]) => /^(?:fixed|absolute|sticky)$/.test(v)))
  .flatMap((r) => splitTop(r.sel).map(lastCompound)));
test('the floating shadow tokens only on floating surfaces (A2)', () => {
  const floats = (s) => FLOATING.test(s) || POSITIONED.has(lastCompound(s));
  const bad = ALL.filter((r) => !/:hover|:focus|:active|\.is-open|\[open\]|\.open\b/.test(r.sel))
    .flatMap((r) => decls(r.body, 'box-shadow').filter(([, v]) => /var\(--shadow-(?:pop|sheet|menu|dock)\)/.test(v)
      && !splitTop(r.sel).every(floats)).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
  assert.doesNotMatch(css, /gs-pill-glow/);
  for (const r of ALL.filter((x) => splitTop(x.sel).includes('.tsearch-field'))) assert.doesNotMatch(r.body, /box-shadow/, where(r, 'ring'));
});

// One tab style (review A3, B4): .tab is underline; per-view tab classes keep spacing only.
// Per-view tab classes: the tabs hooks that reach the DOM through initDetailTabs, and every feature tab class the
// registry lists as an exception.
const TAB_HOOKS = [...component('tabs').hooks, ...CONTROL_EXCEPTIONS.filter((e) => /^a per-view tab class/.test(e.why)).map((e) => e.selector.slice(1)), 'mdl-tab'];
const TAB_SKIN = /^(?:height|min-height|border(?:-[a-z]+)*|background(?:-[a-z]+)?|color|font(?:-[a-z]+)?|box-shadow|letter-spacing|text-transform|line-height)$/;
test('tabs: one underline .tab at 32px; no boxed or per-view tab skin (A3)', () => {
  const tab = (ALL.find((r) => r.sel === '.tab') || {}).body || '';
  assert.match(tab, /height:32px;/);
  assert.match(tab, /font:500 13px\/1 var\(--sans\);/);
  assert.match(tab, /border:0;/);
  assert.match(tab, /background:none;/);
  const bad = [];
  for (const r of ALL) {
    for (const s of splitTop(r.sel)) {
      const last = s.split(/\s*[>+~]\s*|\s+/).at(-1);
      if (last.includes('::') || !TAB_HOOKS.some((c) => new RegExp(`\\.${c}(?![\\w-])`).test(last))) continue;
      for (const [p, v] of decls(r.body, '[\\w-]+')) if (TAB_SKIN.test(p)) bad.push(where(r, `${p}:${v}`));
    }
  }
  assert.deepEqual(bad, []);
  assert.doesNotMatch(css, /\.chat-home-ink\b/);
});

// Every tab emitter wears the one skin (impl review 1): a role="tab" names .tab (or sits in a .seg), a
// role="tablist" names .tabs, within the few lines that build it. Allowed, each with its reason:
const TABLIST_OK = [
  /class="(?:rd|hd|pd|tp)-tabs"/,   // initDetailTabs hosts: `bar.classList.add('tabs')` when the screen renders
  /make\('div', 'tool-tabs'\)/,       // tool-panel.mjs: the tool strip is a browser-style tab row, not the underline
];
const TAB_OK = [/make\('button', 'tool-tab'\)/];   // the tool panel's own tabs, same reason
const ROLE_TAB = /role(?:'\s*,\s*'|=")(tab|tablist)['"]/;
const classTok = (w) => new RegExp(`['"\`][^'"\`\\n]*(?<![\\w-])(?:${w})(?![\\w-])[^'"\`\\n]*['"\`]`);
function tabEmitterHits(files) {
  const hits = [];
  for (const f of files.filter((x) => !x.endsWith('.css'))) {
    const lines = code(readFileSync(f, 'utf8')).split('\n');
    lines.forEach((l, i) => {
      const m = l.match(ROLE_TAB);
      if (!m || /closest\(|querySelector/.test(l)) return;
      const near = lines.slice(Math.max(0, i - 6), i + 1).join('\n').replace(new RegExp(ROLE_TAB.source, 'g'), '');
      const list = m[1] === 'tablist';
      if ((list ? TABLIST_OK : TAB_OK).some((re) => re.test(lines.slice(Math.max(0, i - 6), i + 1).join('\n')))) return;
      if (!classTok(list ? 'tabs|seg' : 'tab|seg').test(near)) hits.push(`${rel(f)}:${i + 1}: ${l.trim().slice(0, 100)}`);
    });
  }
  return hits;
}
test('every role="tab" / role="tablist" emitter adds .tab / .tabs (impl review 1)', () => {
  assert.deepEqual(tabEmitterHits(FILES), []);
});
test('the tab-emitter scan flags a bare per-view tab (self-test)', () => {
  const dir = tmpDir('tab-emit-');
  try {
    const f = join(dir, 'x.mjs');
    writeFileSync(f, "const bar = h(doc, 'div', 'tp-tabs tp-edit-tabs'); bar.setAttribute('role', 'tablist');\n"
      + "const btn = h(doc, 'button', 'tp-tab'); btn.setAttribute('role', 'tab');\n");
    assert.equal(tabEmitterHits([f]).length, 2);
    writeFileSync(f, "const bar = h(doc, 'div', 'tp-tabs tabs'); bar.setAttribute('role', 'tablist');\n"
      + "const btn = h(doc, 'button', 'tp-tab tab'); btn.setAttribute('role', 'tab');\n");
    assert.deepEqual(tabEmitterHits([f]), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// Size scale (review A5, C): controls at 28/32/40, tiles 56-64, an info tip's hit target at least 24.
// The selector of each component comes from the registry; the numbers stay here, so a wrong registry cannot agree with itself.
const firstSelector = (id) => component(id).audit.controls[0] ?? `.${component(id).base[0]}`;
// `.chat-home-preset` is a guest of the button; `.wfl-folder` is a feature control the registry does not list.
const CONTROL_HEIGHTS = { [firstSelector('tabs')]: 32, [firstSelector('segmented-control')]: 28, '.chat-home-preset': 28,
  [firstSelector('filter-chip')]: 28, '.wfl-folder': 32, [firstSelector('info-tip')]: 28 };
const OFF_SCALE = [26, 31, 34, 36, 43, 44, 55, 78];
const CONTROL_WORD = /^(?:tab|tabs|seg|btn|chip|preset|act|folder|switch|button)$/;
// Rows, not controls (spec §1.2): allowed at their own height. Each entry names its reason.
const ROW_OK = ['.act-srow'];                          // activity list row, 26px dense row (spec §3.1)
// Ticket updates' phone targets, 36px chips and 44px controls (ticket-updates board 6): only inside its phone @media block, so an off-scale desktop height is still caught
const rowOk = (r, s) => ROW_OK.some((ok) => s.includes(ok)) || (!!r.media && /max-width:\s*600px/.test(r.media) && /\.mk-tu/.test(s));
const classWords = (s) => (s.match(/\.[\w-]+/g) || []).flatMap((c) => c.slice(1).split('-'));
test('control heights on the scale (A5)', () => {
  assert.ok(guestClasses(component('button')).includes('chat-home-preset'), 'the registry still lists the preset as a button guest');
  for (const [sel, h] of Object.entries(CONTROL_HEIGHTS)) {
    const body = ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
    assert.match(body, new RegExp(`(?:^|;)\\s*(?:min-)?height\\s*:\\s*${h}px`), `${sel} is ${h}px`);
  }
  const off = ALL.flatMap((r) => decls(r.body, '(?:min-)?height')
    .filter(([, v]) => /^\d+px$/.test(v) && OFF_SCALE.includes(parseInt(v, 10))
      && splitTop(r.sel).some((s) => !rowOk(r, s)
        && (/\bbutton\b/.test(s) || classWords(lastCompound(s)).some((w) => CONTROL_WORD.test(w)))))
    .map(([, v]) => where(r, v)));
  assert.deepEqual(off, []);
});

test('switch: one 32x18 pill track and a round knob (B6)', () => {
  const sw = (ALL.find((r) => r.sel === '.switch') || {}).body || '';
  assert.match(sw, /width:32px;height:18px;border-radius:var\(--r-pill\);/);
  const sized = ALL.filter((r) => r.sel !== '.switch' && splitTop(r.sel).some((s) => /\.switch(?![\w-])/.test(lastCompound(s)) && !s.includes('::')))
    .flatMap((r) => decls(r.body, '(?:width|height|transform)').map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(sized, []);
});

// One border level per card (B2). Inputs, buttons and segments keep theirs.
const CARD_HOSTS = /\.(?:ask-card|chat-rc|chat-widget)(?![\w-])/;
const OWN_BORDER = /\b(?:btn|seg|textarea|input|select|field|switch|kbd)\b|input|textarea|select|:focus/;
// M5: the old Shaper's nested boxes (.shape-plan-notes, .outline-slice, .shape-plan-outline-change, .shape-card) left.
const IN_CARD = ['.qpanel', '.qblock', '.af-choice', '.af-form', '.issue-detail', '.opt-row', '.chat-rc-result'];
test('no bordered box inside a bordered card (B2)', () => {
  const bad = ALL.filter((r) => splitTop(r.sel).some((s) => CARD_HOSTS.test(s) && s.trim().split(/\s+/).length > 1
      && !OWN_BORDER.test(s.trim().split(/\s+/).at(-1))))
    .flatMap((r) => decls(r.body, 'border').filter(([, v]) => !/^(?:0|none)\b/.test(v)).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
  // The one in-card override (D16) names every nested box and drops its border.
  const ov = ALL.find((r) => r.sel.startsWith(':is(.ask-card,.chat-rc) :is('));
  assert.ok(ov, 'the in-card override rule exists');
  for (const c of IN_CARD) assert.ok(ov.sel.includes(`${c},`) || ov.sel.includes(`${c})`), `${c} is in the override`);
  assert.match(ov.body, /border:0;/);
});

test('chat widgets: square cards (redesign 2026-12-09, tighter 2026-12-11) — one soft shadow on the two card rules (--shadow-widget), a 1px line, the 28px corner, as tall as what they hold, --panel on a --panel column, quiet 13px titles', () => {
  // docs/design-system.md › Chat widgets: the cards beside a chat have a look of their own, stated there and pinned here.
  const widget = ALL.filter((r) => splitTop(r.sel).some((s) => /\.chat-widgets?(?![\w-])|\.chat-widget-|\.chat-run-|\.chat-cells?(?![\w-])|\.chat-piece-/.test(s)));
  assert.ok(widget.length > 40, 'the part is in style.css');
  // One drop shadow, the cards' own (--shadow-widget, the owner's call, 2026-12-10), on the two card rules. Any other
  // shadow is `none`, or a ring (the status line's knob wears a ring of the card's own colour).
  const own = (r, v) => v === 'var(--shadow-widget)' && (r.sel === '.chat-widget' || r.sel === '.chat-run-card') && !r.media;
  const drop = widget.flatMap((r) => decls(r.body, 'box-shadow').filter(([, v]) => !own(r, v) && !/^(?:none|0 0 0 [\d.]+px var\(--panel\))$/.test(v)).map(([, v]) => where(r, v)));
  assert.deepEqual(drop, []);
  for (const sel of ['.chat-widget', '.chat-run-card']) {
    const card = ALL.find((r) => r.sel === sel && !r.media);
    assert.match(card.body, /border-radius:var\(--r-widget\);/, sel);
    assert.match(card.body, /background:var\(--panel\);/, sel);
    assert.doesNotMatch(card.body, /(?:^|;)(?:min-height|height):/, `${sel}: no floor, as tall as what it holds`);
    assert.match(card.body, sel === '.chat-widget' ? /(?:^|;)padding:14px 18px;/ : /(?:^|;)padding:16px 18px;/, sel);
    assert.match(card.body, /(?:^|;)border:1px solid var\(--line-2\);/, `${sel} is drawn by its line`);
    assert.match(card.body, /(?:^|;)box-shadow:var\(--shadow-widget\);/, `${sel} casts the cards' shadow`);
  }
  // No heights (the tighter cards, D2): no height token, and no rule keys a card on a size.
  const rootTokens = ALL.find((r) => r.sel === ':root').body;
  assert.doesNotMatch(rootTokens, /--h-widget-/);
  assert.deepEqual(widget.filter((r) => r.sel.includes('[data-size=')).map((r) => r.sel), []);
  assert.match(ALL.find((r) => r.sel === '.chat-widgets' && !r.media).body, /background:var\(--panel\);/, 'no ground of another colour behind the cards (the owner\'s call)');
  for (const sel of ['.chat-widget-title', '.chat-run-title']) {
    const title = ALL.find((r) => r.sel === sel && !r.media);
    assert.match(title.body, /font-size:var\(--fs-body\);/, sel);
    assert.match(title.body, /font-weight:500;/, sel);
  }
  // One accent, and the grey scale: no green, amber, red, blue or peach in a card.
  const hue = widget.filter((r) => !/\.chat-run-ava/.test(r.sel) && /var\(--(?:green|amber|red|blue|peach|violet)(?:-[\w-]+)?\)/.test(r.body)).map((r) => where(r, 'a status hue'));
  assert.deepEqual(hue, []);
  const root = ALL.find((r) => r.sel === ':root').body;
  for (const t of ['cwg-accent', 'cwg-on-accent', 'cwg-accent-ink', 'cwg-accent-text', 'cwg-accent-bg', 'cwg-fill', 'cwg-mid', 'cwg-ink-3']) {
    assert.match(root, new RegExp(`--${t}:light-dark\\(#[0-9A-Fa-f]{6},#[0-9A-Fa-f]{6}\\);`), t);
  }
  // The accent tokens stay in the cards beside a chat (and the run line inside a card): nowhere else in style.css.
  const out = ALL.filter((r) => r.sel !== ':root' && /var\(--cwg-(?:accent|on-accent|fill|mid|ink-3)/.test(r.body) && !splitTop(r.sel).every((s) => TONE_SELECTORS.includes(s.trim()) || /\.chat-widgets?(?![\w-])|\.chat-widget-|\.chat-widgets-chip|\.chat-run-|\.chat-cells?(?![\w-])|\.chat-piece-/.test(s)))
    .map((r) => where(r, '--cwg-*'));
  assert.deepEqual(out, []);
});

test('run 4 D6: a question\'s options are divided rows, not boxes', () => {
  const body = (sel) => (ALL.find((r) => r.sel === sel) || {}).body || '';
  assert.match(body('.qopt'), /border:0;border-top:1px solid var\(--line\);border-radius:0;/);
  assert.doesNotMatch(body('.qopt.sel'), /box-shadow/);
  assert.match(body('.qopt.sel'), /background:var\(--field\);/);
  assert.equal(ALL.some((r) => /\.qconf-fill/.test(r.sel)), false);
  assert.doesNotMatch(body('.qopt::before'), /attr\(data-key\)/);
});

test('the option mark is a 16px circle; picked is an ink ring with a content-box ink dot; no mask, url or glyph', () => {
  const body = (sel) => (ALL.find((r) => r.sel === sel) || {}).body || '';
  const rest = body('.qopt::before');
  for (const re of [/flex:0 0 auto;/, /box-sizing:border-box;/, /width:16px;/, /height:16px;/, /border-radius:50%;/,
    /border:1px solid var\(--line-2\);/, /padding:3px;/, /background:none;/, /background-clip:content-box;/]) assert.match(rest, re);
  assert.ok(rest.indexOf('background:none') < rest.indexOf('background-clip'), 'the shorthand would reset the clip');
  const picked = body('.qopt.sel::before');
  assert.match(picked, /border-color:var\(--ink\);/);
  assert.match(picked, /background-color:var\(--ink\);/);
  assert.doesNotMatch(picked, /background:|mask|url\(|gradient|shadow|\bcolor:#|content:'[^']/);
  assert.doesNotMatch(rest, /mask|url\(|gradient|shadow|content:'[^']/);
  const round = ALL.filter((r) => /\.qopt(?![\w-])/.test(r.sel) && /border-radius:50%/.test(r.body)).map((r) => r.sel);
  assert.deepEqual(round, ['.qopt::before'], 'only the mark is round');
});

test('the docs state the pick-one mark and the agent note in a card', () => {
  const doc = readFileSync(join(ROOT, 'docs/design-system.md'), 'utf8').replace(/\s+/g, ' ');
  assert.match(doc, /round mark/);
  assert.match(doc, /square check is only for several picks/);
  assert.match(doc, /short question line plus a formatted body/);
  assert.match(doc, /folds after about six lines/);
});

test('run bars are neutral: no blue fill on a progress bar (A1, spec §2.3)', () => {
  const bad = ALL.filter((r) => /prog|chain-track|progress/.test(r.sel) && !/ask-ctx/.test(r.sel))
    .flatMap((r) => decls(r.body, 'background(?:-color)?').filter(([, v]) => /--blue/.test(v)).map(([, v]) => where(r, v)));
  assert.deepEqual(bad, []);
});

test('a flag chip in a tab strip sits inside its tab label (A4)', async () => {
  const { decorateFlagChips } = await import('../ui/public/flags.mjs');
  const doc = new JSDOM(readIndexHtml()).window.document;
  decorateFlagChips(doc);
  for (const strip of doc.querySelectorAll('.tabs, .seg, [role="tablist"]')) {
    assert.deepEqual([...strip.children].filter((c) => c.matches('.flag-chip, a')).map((c) => c.outerHTML.slice(0, 60)), []);
  }
});

// Fix 2 (bundle consistency): one wording per state. A status word is followed by " · ", never ": ".
const STATE_COLON = /\b(?:starting|working|step|needs you|pausing|paused|interrupted|waiting|failed|stopped|ready|in review|merged)\s*:\s/i;
const blankComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
test('status lines: no state word in a colon form in run-model or run-progress (fix 2)', () => {
  const bad = [];
  for (const f of ['src/shared/run-model.mjs', 'src/shared/run-progress.mjs']) {
    const lines = blankComments(readFileSync(join(ROOT, f), 'utf8')).split('\n');
    lines.forEach((l, i) => {
      for (const lit of l.match(/'[^'\n]*'|`[^`\n]*`|"[^"\n]*"/g) || []) if (STATE_COLON.test(lit)) bad.push(`${f}:${i + 1} ${lit}`);
    });
  }
  assert.deepEqual(bad, []);
});

// Fix 1: a member-row title is never link-styled: the one rail rule sets ink and no underline at rest, and no other rule
// colours or underlines it (hover underlines the row's title, which is the row's whole target).
test('member rows: the title is ink with no underline at rest, on every surface (fix 1, spec §3.4)', () => {
  const own = ALL.filter((r) => splitTop(r.sel).some((s) => /\.gruns-title(?![\w-])/.test(s.split(/\s+/).at(-1))));
  const base = own.find((r) => r.sel === '.gruns-title');
  assert.ok(base, 'the rail title rule exists');
  assert.match(base.body, /color:var\(--ink\)/);
  assert.match(base.body, /text-decoration:none/);
  const other = own.filter((r) => r !== base && !/:hover/.test(r.sel) && !/\.is-muted/.test(r.sel))
    .flatMap((r) => decls(r.body, '(?:color|text-decoration(?:-line)?)').map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(other, []);
});

// QA 1: a badge is one word that is never cut. .auto-badge is a free-text workflow-name label (out of scope, plan §Open questions).
test('badges never truncate: no text-overflow on a badge class', () => {
  const ALLOW = new Set(['.auto-badge']);
  const BADGE = /\.[\w-]*badge[\w-]*(?![\w-])/;
  const bad = ALL.filter((r) => splitTop(r.sel).some((s) => { const last = s.trim().split(/\s+/).at(-1); return BADGE.test(last) && !ALLOW.has(last); }))
    .flatMap((r) => decls(r.body, 'text-overflow').map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(bad, []);
});

// QA 8: narrow layouts follow their own container: the Progress card's numerals (the run card under 760px, run page
// restyle run 06), the group rail (.gruns), and the facts block (.rd-kv, run 3 D8) in a narrow card.
test('narrow layouts: the Progress numerals take the stat size, the facts block stacks label over value, the group rail drops the mini line, then the time', () => {
  assert.ok(ALL.some((r) => r.sel === '.rov-num-v' && r.media === '@container rd (max-width: 759.98px)'
    && /(^|;)\s*font-size:var\(--fs-stat\)\s*(;|$)/.test(r.body)), 'the narrow numerals are --fs-stat');
  assert.ok(ALL.some((r) => r.sel === '.rd-kv' && /container:rd-kv \/ inline-size/.test(r.body)), 'the facts block is a container');
  const kv = css.match(/@container rd-kv \(max-width:420px\)\{([^\n]*)\}/);
  assert.ok(kv, 'the narrow facts block exists');
  assert.match(kv[1], /\.rd-kv-row\{grid-template-columns:minmax\(0,1fr\);/);
  assert.ok(ALL.some((r) => r.sel === '.gruns' && /container:gruns \/ inline-size/.test(r.body)), 'the group rail host is a container');
  assert.ok(css.includes('@container gruns (max-width:720px){.gruns-mini{display:none;}}'), 'the mini line gives way first');
  assert.ok(css.includes('@container gruns (max-width:480px){.gruns-time,.gruns-mini{display:none;}}'), 'then the time');
  // The title is the row's flexible part and is cut with an ellipsis, so cost and chip keep their columns.
  assert.match(ALL.find((r) => r.sel === '.gruns-title').body, /text-overflow:ellipsis/);
  assert.match(ALL.find((r) => r.sel === '.gruns-main').body, /min-width:0/);
});

// Design system (docs/design-system.md): the guide's tables match style.css, and drift only shrinks.
const DEBT = JSON.parse(readFileSync(join(ROOT, 'test/fixtures/ui-debt/guide-rules.json'), 'utf8'));
const GUIDE = join(ROOT, 'docs/design-system.md');
// `| \`--r-xs\` | 4px | …` and `| small | 28px | …` rows of the guide's tables.
const guideRows = (text, re) => [...text.matchAll(re)].map((m) => [m[1], m[2]]);
test('the ratchet rejects a new offender and a stale entry, and passes an exact list', () => {
  assert.doesNotThrow(() => ratchet(['.a select', '.b select'], ['.a select', '.b select'], 'x'));
  assert.throws(() => ratchet(['.a select', '.b select'], ['.a select'], 'x'), /new x/);
  assert.throws(() => ratchet(['.a select'], ['.a select', '.gone select'], 'x'), /x no longer in the code/);
});

test('the guide exists with Foundations, Components, Patterns and Do and don\'t', () => {
  assert.ok(existsSync(GUIDE), 'docs/design-system.md');
  const g = readFileSync(GUIDE, 'utf8');
  for (const h of ['## Foundations', '## Components', '## Patterns', '## Do and don\'t']) assert.ok(g.includes(`\n${h}\n`), h);
});

test('the guide covers the rule, the registry, the kit and the jig, and says how WORCA_KIT reads', () => {
  const g = readFileSync(GUIDE, 'utf8');
  const section = (h) => {
    const at = g.indexOf(`\n${h}\n`);
    assert.ok(at >= 0, h);
    return g.slice(at + 1).split(/\n## /)[0];
  };
  assert.match(section('## The rule (checked)'), /Known misses/);
  assert.match(section('## The registry (checked)'), /tools\/kit\/registry\.mjs/);
  const kit = section('## The kit (`/kit`)');
  assert.match(kit, /WORCA_KIT=1/);
  assert.match(kit, /Unset, empty, `0` and `false` are off/);
  const jig = section('## The jig (`?jig=1`)');
  assert.match(jig, /Known gaps/);
  assert.match(jig, /sidebar/, 'the extension sidebar gap');
  assert.match(jig, /fullscreen/, 'the fullscreen artifact gap');
  const contributing = readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf8');
  assert.match(contributing, /WORCA_KIT=1/);
  assert.match(contributing, /unset, empty, `0` and `false` are off/i);
});

test('the guide\'s corner table is the :root radius set, 4/6/8/12, the chat widget card\'s 28, and nothing else', () => {
  const g = readFileSync(GUIDE, 'utf8');
  const root = ALL.find((r) => r.sel === ':root').body;
  const rows = guideRows(g, /^\| `(--r-(?:xs|sm|md|lg|xl|widget))` \| (\d+px) \|/gm);
  assert.deepEqual(rows.map(([, v]) => v), ['4px', '6px', '8px', '12px', '28px']);
  for (const [tok, v] of rows) assert.match(root, new RegExp(`${tok}:${v};`), `${tok} is ${v} in style.css`);
  // No other radius token anywhere in style.css (--r-pill is the switch track; --r-card / --r-ctrl are aliases).
  const own = ALL.flatMap((r) => decls(r.body, '--r-[\\w-]+').map(([p, v]) => [p, v, r]))
    .filter(([p]) => !['--r-xs', '--r-sm', '--r-md', '--r-lg', '--r-pill', '--r-card', '--r-ctrl', '--r-widget'].includes(p));
  assert.deepEqual(own.map(([p, v, r]) => where(r, `${p}:${v}`)), []);
});

test('the guide\'s size table matches the button and field rules: 28 / 32 / 40', () => {
  const g = readFileSync(GUIDE, 'utf8');
  assert.deepEqual(guideRows(g, /^\| (small|medium|large) \| (\d+)px \|/gm),
    [['small', '28'], ['medium', '32'], ['large', '40']]);
  const body = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  assert.match(body('select'), /(?:^|;)\s*height:32px/, 'select is 32px');
  assert.match(body('input[type="text"]'), /(?:^|;)\s*height:32px/, 'a text input is 32px');
  assert.match(body('.select-sm'), /(?:^|;)\s*height:28px/, '.select-sm is 28px');
  assert.match(body('.input-sm'), /(?:^|;)\s*height:28px/, '.input-sm is 28px');
  assert.match(body('select'), /border-radius:var\(--r-sm\)/, 'a field has the 6px corner');
});

// A field's size is set once: rules whose last compound is a text input, number input or select may not set height
// or vertical padding, except the base rules and the listed debt (slices 2 and 3 empty it). A class counts only as a
// whole word (`.select`, not `.ins-select` or `.select-wrap`).
const isFieldCompound = (s) => {
  const lc = lastCompound(s);
  return /^(?:select|input\[type="(?:text|number)"\])(?![\w-])/.test(lc) || /\.(?:input|select)(?![\w-])/.test(lc);
};
// The field's own selectors: its two base classes and their small sizes, the native elements and the textarea's `.input`.
const FIELD = component('field');
const FIELD_ELEMENTS = { input: ['input[type="text"]', 'input[type="number"]'], select: ['select'], textarea: ['textarea.input'] };
const FIELD_BASE = [...FIELD.base.filter((b) => b === 'input' || b === 'select').map((b) => `.${b}`),
  ...FIELD.elements.flatMap((e) => FIELD_ELEMENTS[e]), ...FIELD.sizes.filter((z) => z.class).map((z) => `.${z.class}`)];
function fieldOverrides() {
  const out = new Set();
  for (const r of ALL) {
    const sels = splitTop(r.sel).filter((s) => isFieldCompound(s) && !FIELD_BASE.includes(s));
    if (!sels.length) continue;
    const sizes = decls(r.body, '(?:min-)?height|padding(?:-top|-bottom)?')
      .filter(([p, v]) => p.includes('height') ? !/^(?:auto|1px)$/.test(v) : !/^0(?:px)?(?:\s|$)/.test(v));
    if (sizes.length) for (const s of sels) out.add(s);
  }
  return [...out].sort();
}
test('fields: one 32px / 28px size; per-view size overrides only shrink (guide-rules.json)', () => {
  assert.equal(isFieldCompound('.wm-filters .select'), true);
  assert.equal(isFieldCompound('.step-config select:focus'), true);
  assert.equal(isFieldCompound('.ins-select'), false);
  assert.equal(isFieldCompound('.select-wrap::after'), false);
  const found = fieldOverrides();
  // The divided-row control sets a width only, so it never enters the ratchet.
  assert.deepEqual(found.filter((s) => s.includes('.drow-control')), []);
  ratchet(found, DEBT.fieldSizeOverrides, 'field size override');
});

// A field that keeps the base 32px height has 30px inside its border: more than 7px of vertical padding leaves less
// than a 13px line of content, and the text is cut off. Only a rule that sets its own height may pad more.
const vPad = (v) => { const p = v.split(/\s+/).map((x) => parseFloat(x) || 0); return Math.max(p[0], p[2] ?? p[0]); };
function clippedFields() {
  const out = new Set();
  for (const r of ALL) {
    const sels = splitTop(r.sel).filter((s) => isFieldCompound(s) && !FIELD_BASE.includes(s));
    if (!sels.length || decls(r.body, '(?:min-)?height').length) continue;
    const pads = decls(r.body, 'padding(?:-top|-bottom)?').map(([p, v]) => (p === 'padding' ? vPad(v) : parseFloat(v) || 0));
    if (pads.some((n) => n > 7)) for (const s of sels) out.add(s);
  }
  return [...out].sort();
}
test('fields: no per-view rule pads a 32px field so far vertically that its text is cut off', () => {
  assert.equal(vPad('10px 36px 10px 13px'), 10);
  assert.equal(vPad('0 36px 0 13px'), 0);
  assert.equal(vPad('9px 12px'), 9);
  assert.equal(vPad('4px 8px 9px'), 9);
  assert.deepEqual(clippedFields(), []);
});

test('one filter chip: 28px, 6px corner, a quiet tinted selected state', () => {
  const chip = ALL.filter((r) => splitTop(r.sel).includes('.filter-chip')).map((r) => r.body).join(';');
  assert.match(chip, /height:28px/);
  assert.match(chip, /border-radius:var\(--r-sm\)/);
  // Every rule for a pressed chip, however its selector is written.
  // `.on` as a whole class only: `\b` would also match `.on-x` (a word boundary sits before the hyphen).
  const on = ALL.filter((r) => splitTop(r.sel).some((s) => /\.filter-chip(?![\w-])/.test(s) && /aria-pressed="true"|\.on(?![\w-])/.test(s)));
  assert.ok(on.length, 'a selected filter chip rule');
  const body = on.map((r) => r.body).join(';');
  assert.match(body, /background:var\(--field\)/);
  assert.match(body, /border-color:var\(--ink\)/);
  assert.doesNotMatch(body, /background(?:-color)?:var\(--ink\)/);
});

// Whole classes only: `.on\b` would also catch `.on-x`, `.active\b` `.active-tab`, `.btn\b` `.btn-row`.
const PRESSED = /\[aria-pressed="true"\]|\.(?:on|active)(?![\w-])/;
// The toggle's own fill only: the pressed state sits on the last compound, and a pseudo-element (a tab's underline,
// a switch knob) or a descendant (a radio's mark inside a pressed choice) is not the toggle.
const pressedFill = (s) => !/::?(?:before|after)(?![\w-])/.test(s) && PRESSED.test(lastCompound(s)) && !/\.(?:btn|nav)(?![\w-])/.test(s);
test('no pressed toggle goes solid ink outside the button (guide-rules.json)', () => {
  assert.equal(PRESSED.test('.x-chip.on'), true);
  assert.equal(PRESSED.test('.x-chip.on-dark'), false);
  assert.equal(PRESSED.test('.tab.active-tab'), false);
  assert.equal(pressedFill('.x-chip.on'), true);
  assert.equal(pressedFill('.tab.on::after'), false);
  assert.equal(pressedFill('.af-choice.on .af-mark'), false);
  const found = ALL.flatMap((r) => splitTop(r.sel)
    .filter(pressedFill)
    .filter(() => /(?:^|;)\s*background(?:-color)?:var\(--ink\)/.test(r.body)));
  ratchet([...new Set(found)].sort(), DEBT.solidPressed, 'solid pressed toggle');
});

test('segmented: every .seg button is 28px; .seg-sm has no size of its own', () => {
  const sized = ALL.filter((r) => splitTop(r.sel).some((s) => /\.seg\b[^,]*\bbutton\b/.test(s)))
    .flatMap((r) => decls(r.body, 'height').map(([, v]) => where(r, v))).filter((w) => !w.endsWith('28px'));
  assert.deepEqual(sized, []);
  assert.deepEqual(ALL.filter((r) => /\.seg-sm\b/.test(r.sel)).map((r) => where(r, r.body.trim())), []);
});

test('one chip size: the grouped chip rule sets 18px and zero vertical padding', () => {
  const group = ALL.find((r) => r.sel.startsWith(':is(.badge,'));
  assert.match(group.body, /height:18px/);
  assert.match(group.body, /padding-top:0/);
  assert.match(group.body, /padding-bottom:0/);
});

test('headings: page title 22, sub-page 18, section 15, subsection 13; card h2 is the section size', () => {
  const body = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  assert.match(body('.page-title'), /font:700 var\(--fs-page\)\/var\(--lh-title\)/);
  assert.match(body('.subpage-title'), /font:600 var\(--fs-subpage\)\/var\(--lh-title\)/);
  assert.match(body('.section-title'), /font:600 var\(--fs-section\)\/var\(--lh-title\)/);
  assert.match(body('.subsection-title'), /font:600 var\(--fs-body\)\/var\(--lh-body\)/);
  for (const s of ['.card h2', '.card-head h2']) {
    assert.match(body(s), /font-size:var\(--fs-section\)/, s);
    assert.match(body(s), /font-weight:600/, s);
  }
});

test('a table stacks per row in a narrow container (never scrolls sideways); the empty line is quiet', () => {
  assert.match(css, /@container dtable \(max-width:560px\)\{[\s\S]*?\.table,\.table tbody,\.table tr,\.table td\{display:block/);
  assert.match(css, /\.table-wrap\{container:dtable \/ inline-size;\}/);
  assert.match(css, /@container drows \(max-width:560px\)\{[\s\S]*?\.drow-control\{grid-column:1;/);
  const empty = ALL.filter((r) => splitTop(r.sel).includes('.empty-line')).map((r) => r.body).join(';');
  assert.match(empty, /color:var\(--ink-2\)/, 'the empty line is quiet');
});

test('Runs list: selected and Needs-you rows take the sidebar nav item\'s corner (--r-sm) and hide their own divider', () => {
  const nav = ALL.find((r) => r.sel === '.nav button');
  assert.match(nav.body, /border-radius:var\(--r-sm\)/);
  for (const sel of ['.runs-item.is-needs', '.runs-item:has(> a.runs-row.selected)']) {
    const body = ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
    assert.match(body, /border-radius:var\(--r-sm\)/, sel);
    assert.match(body, /border-bottom-color:transparent/, sel);
  }
});

test('Runs list: the selected row takes --row-list-selected, a translucent ink step that shows on the panel and on the Needs-you tint', () => {
  const root = ALL.find((r) => r.sel === ':root').body;
  // The theme contract (ui-theme-tokens) wants literal arms in light-dark(), so --ink's own two colours at an alpha.
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(',');
  const [, light, dark] = root.match(/--ink:light-dark\((#[0-9A-F]{6}),(#[0-9A-F]{6})\)/i);
  assert.ok(root.includes(`--row-list-selected:light-dark(rgba(${rgb(light)},.08),rgba(${rgb(dark)},.14));`), 'no new hue: translucent --ink, 8% light, 14% dark');
  assert.match(root, /--row-group:color-mix\(in srgb,var\(--ink\) 8%,transparent\);/, 'the selected block: ink 8% in both modes');
  assert.match(root, /--row-selected:color-mix\(in srgb,var\(--ink\) \d+%,transparent\);/, 'no new hue: a translucent --ink mix');
  assert.match(root, /--row-open:color-mix\(in srgb,var\(--row-selected\) 50%,transparent\);/, 'the open-group fill stays a step lighter');
  const selected = ALL.filter((r) => splitTop(r.sel).includes('.runs-item:has(> a.runs-row.selected)')).map((r) => r.body).join(';');
  assert.match(selected, /background:var\(--row-list-selected\)/);
  assert.doesNotMatch(selected, /var\(--field\)/);
});

test('Runs list: PR chips on the selected row take the -ink-strong shades, so they stay at 4.5:1 on --row-selected', () => {
  const bodyOf = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  const on = '.runs-item:has(> a.runs-row.selected) ';
  assert.match(bodyOf(`${on}.runs-pr.is-ready`), /color:var\(--green-ink-strong\)/);
  assert.match(bodyOf(`${on}.runs-pr.is-changes`), /color:var\(--amber-ink-strong\)/);
  for (const tone of ['is-closed', 'is-conflicts', 'is-failing']) {
    assert.match(bodyOf(`${on}.runs-pr.${tone}`), /color:var\(--red-ink-strong\)/, tone);
  }
});

test('Runs list: one highlight at a time — a group whose run is open is filled only while collapsed; members have no dividers', () => {
  const bodyOf = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  const collapsed = bodyOf('.runs-item:has(> a.runs-row.member-open):not(:has(> .runs-members))');
  assert.match(collapsed, /background:var\(--row-open\)/, 'one fill on the whole item');
  assert.match(collapsed, /border-radius:var\(--r-sm\)/);
  assert.match(collapsed, /border-bottom-color:transparent/);
  // No per-cell fill (the 36px cells notched it) and no ungated member-open rule (expanded keeps its divider, no fill).
  const memberOpen = ALL.filter((r) => r.sel.includes('.runs-item') && r.sel.includes('member-open'));
  assert.deepEqual(memberOpen.map((r) => r.sel), ['.runs-item:has(> a.runs-row.member-open):not(:has(> .runs-members))']);
  // Rows inside a group draw no dividers; top-level rows keep theirs.
  assert.doesNotMatch(bodyOf('.runs-members'), /border-top/);
  assert.match(bodyOf('.runs-members > .runs-item'), /border-bottom:0/);
  assert.equal(ALL.some((r) => splitTop(r.sel).includes('.runs-members > .runs-item:last-child')), false);
  assert.match(ALL.find((r) => r.sel === '.runs-item').body, /border-bottom:1px solid var\(--line\)/);
});

test('#955 Runs list: rows inside a group are one 26px line (40px on touch); a group title is 600', () => {
  const bodyOf = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  assert.match(bodyOf('.runs-members .runs-row'), /flex-wrap:nowrap/);
  assert.match(bodyOf('.runs-members .runs-row'), /padding:4px 0/);
  assert.match(bodyOf('.runs-members .runs-row-title'), /font-size:var\(--fs-meta\)/);
  assert.match(bodyOf('.runs-members .runs-row-title'), /font-weight:400/);
  assert.match(bodyOf('.runs-members .runs-row-sub'), /text-overflow:ellipsis/);
  assert.match(bodyOf('.runs-members .runs-row-sub'), /flex:0 1000 auto/, 'the status gives way before the title');
  // No bar under a row, in a group or out of it: the status ring says how far a run is.
  assert.equal(ALL.some((r) => /\.runs-stage|\.runs-row-prog|\.runs-row-runs/.test(r.sel)), false);
  assert.match(bodyOf('.runs-members .runs-pick'), /height:26px/);
  assert.match(bodyOf('.runs-members .runs-row-tail'), /height:26px/);
  assert.match(css, /@media \(pointer: coarse\)\{\.runs-members \.runs-pick,\.runs-members \.runs-row-tail\{height:40px;\}/);
  assert.match(bodyOf('.runs-row-chat-group > .runs-row-title'), /font-weight:600/);
  // The group row reads as any top-level row (13px / 500 title, 12px status line, 36px slots): no font, colour or
  // height of its own. A chain mark before its title is what tells it apart.
  assert.doesNotMatch(bodyOf('.runs-row-chain > .runs-row-title'), /font/);
  assert.equal(bodyOf('.runs-row-lead'), '', 'the lead words are plain status line text');
  assert.doesNotMatch(bodyOf('.runs-item.is-group .runs-row-sub'), /font-size|line-height/);
  assert.match(bodyOf('.runs-item.is-group .runs-row-sub'), /text-overflow:ellipsis/);
  assert.equal(bodyOf('.runs-item.is-group > .runs-pick'), '');
  assert.equal(bodyOf('.runs-item.is-group > .runs-row-tail'), '');
  assert.doesNotMatch(bodyOf('.runs-item.is-group > a.runs-row'), /padding/);
  assert.match(bodyOf('.runs-chain-mark'), /display:inline-block;line-height:0;vertical-align:-2px;margin-right:5px;color:var\(--ink-2\)/);
  // Nested runs (a group's in the Runs list, a chat's in the Chats list): 28px rows (40px on touch) on one connector
  // (a 1px --ink-3 trunk with a rounded branch to each run), a 14px mark 8px before the name; the rail is gone.
  assert.match(bodyOf('.runs-members-tree .runs-pick'), /height:28px/);
  assert.match(bodyOf('.runs-members-tree .runs-row'), /padding:5px 0/);
  assert.match(css, /@media \(pointer: coarse\)\{\s*\.runs-members-tree \.runs-pick,\.runs-members-tree \.runs-row-tail\{height:40px;\}/);
  assert.match(bodyOf('.runs-members-tree > .runs-item::before'), /left:13px;top:0;width:10px;height:13px;border-left:1px solid var\(--ink-3\);border-bottom:1px solid var\(--ink-3\);border-bottom-left-radius:var\(--r-sm\)/);
  assert.match(bodyOf('.runs-members-tree > .runs-item:not(:last-child)::after'), /left:13px;top:0;bottom:0;border-left:1px solid var\(--ink-3\)/);
  assert.match(bodyOf('.runs-members-tree > .runs-item > .runs-pick'), /padding-left:22px/, 'the 14px mark sits 30px in: 8px before the name at 52px');
  assert.match(bodyOf('.runs-members-tree > .runs-item > .runs-row .runs-row-title'), /padding-left:0/);
  assert.match(bodyOf('.runs-members-tree .status-ring'), /width:14px;height:14px/);
  assert.equal(ALL.some((r) => /\.runs-rail/.test(r.sel)), false);
  // Top-level rows unchanged.
  assert.match(bodyOf('.runs-row-title'), /font-weight:500/);
  assert.match(bodyOf('.runs-pick'), /height:36px/);
});

test('Runs list: a member\'s PR icon never shrinks and its right column gives way before the title', () => {
  const bodyOf = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  assert.match(bodyOf('.runs-pr > .ic'), /flex:none/);
  const right = bodyOf('.runs-members .runs-row-right');
  assert.match(right, /flex:0 100 auto/, 'after the status (1000), before the title (1)');
  assert.match(right, /overflow:hidden/);
  // The floor is the icon's box: the size prChip draws it at.
  const size = readFileSync(join(ROOT, 'ui/public/runs-list.mjs'), 'utf8').match(/icon\(doc, pr\.icon, (\d+)\)/)[1];
  assert.match(right, new RegExp(`min-width:${size}px`));
  assert.match(bodyOf('.runs-members .runs-row-right:empty'), /min-width:0/, 'a member with no chip reserves no room');
  assert.match(bodyOf('.runs-members .runs-row-sub'), /flex:0 1000 auto/, 'the status still goes first');
});

test('Runs list: a member list with no ⌄ keeps one action column (40px on touch), its rows end 8px before it', () => {
  const nf = ':not(:has(> .runs-item > .runs-row-tail > .runs-expand))';
  const group = `.runs-members${nf} > .runs-item`;
  const chat = `.runs-members-tree${nf} > .runs-item`;
  const rules = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel));
  const bodyOf = (sel) => rules(sel).map((r) => r.body).join(';');
  for (const [sel, mark] of [[group, 28], [chat, 52]]) {
    const widths = rules(sel).map((r) => r.body.match(/grid-template-columns:(\d+)px minmax\(0,1fr\) (\d+)px/).slice(1).join('/'));
    assert.deepEqual(widths, [`${mark}/28`, `${mark}/40`], `${sel}: fine pointer, then touch`);
  }
  // 40px is the ⋯'s own width on a coarse pointer (buttons-component.css), so it never covers the PR icon.
  const buttons = readFileSync(join(ROOT, 'ui/public/design-system/buttons-component.css'), 'utf8');
  assert.match(buttons, /@media \(pointer:coarse\)\{[^@]*\.btn-icon\{min-width:40px;\}/);
  const css = readFileSync(join(ROOT, 'ui/public/runs/running-redesign.css'), 'utf8');
  assert.match(css, /@media \(pointer: coarse\)\{\s*\.runs-members:not[^{]+\{grid-template-columns:28px minmax\(0,1fr\) 40px;\}/);
  assert.match(bodyOf(`${group} > a.runs-row`), /padding-right:8px/);
  // The chat twin has the same specificity as the group rule, so it must come after it.
  const at = (sel) => ALL.findIndex((r) => splitTop(r.sel).includes(sel));
  assert.ok(at(chat) > at(group), 'the chat column wins over the group one');
  // Scope: every row of a list where nothing folds (a check row too); no row of a list where one does.
  const more = '<span class="runs-row-tail"><button class="runs-more"></button></span>';
  const fold = '<span class="runs-row-tail"><button class="runs-expand"></button><button class="runs-more"></button></span>';
  const { document } = new JSDOM(`<div class="runs-item" id="top">${more}</div>
    <div class="runs-members"><div class="runs-item" id="a">${more}</div><div class="runs-item is-check" id="check"></div></div>
    <div class="runs-members"><div class="runs-item" id="plain">${more}</div><div class="runs-item" id="folds">${fold}
      <div class="runs-members runs-members-chat"><div class="runs-item" id="nested">${more}</div></div></div></div>`).window;
  assert.deepEqual([...document.querySelectorAll(group)].map((n) => n.id), ['a', 'check', 'nested']);
});

test('a script-focused control shows no ring for a pointer user; fields keep their focus border', () => {
  const r = ALL.find((x) => x.sel.startsWith(':root[data-input="pointer"] :is(button,'));
  assert.ok(r, 'the pointer suppressor covers every button, link, summary, tab, switch and [tabindex]');
  assert.match(r.body, /outline:none/);
  for (const k of ['button', 'a', 'summary', '[role="tab"]', '[role="switch"]', '[tabindex]']) assert.ok(r.sel.includes(k), k);
  assert.doesNotMatch(r.sel.replace('[data-input="pointer"]', ''), /input|textarea|select/);   // the attribute is named data-input
});

test('focus rings: no :focus rule (without -visible) draws an outline ring', () => {
  const bad = ALL.filter((x) => /:focus(?![-\w])/.test(x.sel))
    .flatMap((x) => decls(x.body, 'outline').filter(([, v]) => !/^(?:none|0)$/.test(v)).map(([, v]) => where(x, v)));
  assert.deepEqual(bad, []);
});

// The same pattern as the button audit's typed-plus rule: "+" then a capitalised word ("+ Add", "+ Case", "+ Override").
// "+N more" counters do not match (an uppercase letter followed by a space, not a lowercase letter).
const TYPED_PLUS = /['"`>]\+ ?[A-Z][a-z]/;
test('no typed "+" as an icon in a label (guide-rules.json)', () => {
  assert.equal(TYPED_PLUS.test("button(doc, 'btn btn-sm', '+ Add server')"), true);
  assert.equal(TYPED_PLUS.test("chip.textContent = '+3 more'"), false);
  assert.equal(TYPED_PLUS.test('`+N more`'), false);
  const hits = scan(TYPED_PLUS, FILES.filter((f) => !f.endsWith('.html'))).map((h) => h.split(':')[0]);
  ratchet([...new Set(hits)].sort(), DEBT.typedPlus, 'typed "+" label');
});

// D19-D23: the type scale. A px size in font-size or the font shorthand must be a step. var(--fs-…), em and the
// graph's calc(… * var(--gv-scale)) are not px literals and pass. 32px belongs to the Chat home hero alone.
const TYPE_SCALE = [11, 12, 13, 15, 18, 22];
const HERO = '.chat-home-title';
const pxOf = (p, v) => (p === 'font-size' ? v.match(/^([\d.]+)px$/) : v.match(/(?:^|\s)([\d.]+)px(?=[\s/])/))?.[1];
function offScale() {
  const out = new Set();
  for (const r of ALL) for (const [p, v] of decls(r.body, 'font-size|font')) {
    const px = pxOf(p, v);
    if (px === undefined || TYPE_SCALE.includes(Number(px))) continue;
    for (const s of splitTop(r.sel)) if (!(px === '32' && s === HERO)) out.add(`${s} → ${px}px`);
  }
  return [...out].sort();
}
// D20: what slice 1 moves onto the scale. Shared rules by exact selector, the shell and the screens by class prefix.
// When the browser type audit (8c) finds an off-scale text on a slice-1 state that these miss, add its prefix here.
const SHARED_TYPE = ['body', 'button', '.topbar .sub', '.pill-status', '.pill-run', '.card h2', '.card-head h2', '.input', '.select',
  '.textarea', '.ta-hl-back', 'input[type="text"]', 'input[type="number"]', 'input[type="file"]', 'textarea', 'select', '.input-sm',
  '.select-sm', '.btn-sm', '.btn-lg', '.file .state', '.extra-pill-x', '.mention-item', '.form-msg', '.toast .tt',
  '.field-error', '.card-alert .ca-title', '.dirty-mark', '.field-compact .hint', '.check-row', '.opt-row', '.opt-row .opt-sub',
  '.confirm-field > label', '.confirm-field .input', '.confirm-checkbox', '.stat-value', '.stat-frac', '.stat-sub'];
const SLICE1_TYPE = new RegExp('(?:^|[\\s(,>+~])(?:' + [
  '\\.topnav', '\\.tsearch', '\\.activity-', '\\.nav(?![\\w-])', '\\.nav-', '\\.sidebar', '\\.side-', '\\.user ', '\\.acct',   // shell
  '\\.runs-', '\\.rd-', '\\.hd-', '\\.rg-', '\\.cost-pop', '\\.cost-bd-', '\\.artifact-', '\\.log(?![\\w-])',                  // Runs list, run page
  '\\.run-log-head', '\\.run-warn', '\\.label-(?:chip|more)',
  '\\.q(?:panel|text|opt|free|block|answered|tune)', '\\.af-', '\\.issue-',
  '\\.wf-pop-', '\\.wf-preview-hint', '\\.agent-type-pill', '\\.sub-model-pill', '\\.skill-pill', '\\.graphify-pill',
  '\\.gpage', '\\.feature-page', '\\.shape-', '\\.run-member', '\\.run-status', '\\.chat-rc-shaped', '\\.ask-mcard-',          // group, feature
  '\\.ask-shipcard-', '\\.plan-(?:body|meta|check-ok|tag|ground)', '\\.outline-est', '\\.ask-rp-shape-what', '\\.ask-md a\\.ask-ref-chip',
  '\\.chat-home', '\\.ask-composer', '\\.chat-head',                                                                       // Chat home
  '\\.agents-wf', '\\.agent-(?:mod|origin|row)', '\\.wf-engine-hints', '\\.step-(?:config|current)', '\\.branches-', '\\.bt-',   // New run
  '\\.sp-', '\\.pl-profile-bar', '\\.src-badge', '\\.btn-split-menu',
].join('|') + ')');
const inSlice1 = (entry) => { const s = entry.split(' → ')[0]; return SHARED_TYPE.includes(s) || SLICE1_TYPE.test(s); };

test('type: pxOf reads font-size and the font shorthand; relative sizes are not px literals; the slice-1 scope', () => {
  assert.equal(pxOf('font-size', '12.5px'), '12.5');
  assert.equal(pxOf('font', '600 9.5px/1 var(--mono)'), '9.5');
  assert.equal(pxOf('font', '13.5px/20px var(--sans)'), '13.5');
  assert.equal(pxOf('font', '700 var(--fs-page)/var(--lh-title) var(--sans)'), undefined);
  assert.equal(pxOf('font-size', 'max(9px,calc(11.5px * var(--gv-scale)))'), undefined);
  assert.equal(pxOf('font', '800 calc(12px * var(--gv-scale))/calc(21px * var(--gv-scale)) var(--sans)'), undefined);
  assert.equal(pxOf('font-size', '.92em'), undefined);
  assert.equal(inSlice1('.rd-srow → 14px'), true);
  assert.equal(inSlice1('.sidebar.collapsed .nav-count → 9.5px'), true);
  assert.equal(inSlice1('.btn-sm → 12.5px'), true);
  assert.equal(inSlice1('.wfl-name → 14px'), false);
  assert.equal(inSlice1('.log-filters .log-f → 12.5px'), false);
  assert.equal(inSlice1('.run-flow .node .fan .fl → 9.5px'), false);
});

test('type: the guide\'s Type table is the :root --fs-* set; titles 1.25, the rest 1.5; body is 13 / 1.5', () => {
  const g = readFileSync(GUIDE, 'utf8');
  const rows = [...g.matchAll(/^\| `(--fs-[a-z]+)` \| (\d+)px \| ([\d.]+) \|/gm)].map((m) => [m[1], Number(m[2]), m[3]]);
  assert.deepEqual(rows.map(([, px]) => px), [11, 12, 13, 15, 18, 22, 22, 28, 32, 44, 64]);
  const root = ALL.find((r) => r.sel === ':root').body;
  for (const [tok, px, lh] of rows) {
    assert.match(root, new RegExp(`${tok}:${px}px;`), `${tok} is ${px}px in style.css`);
    // The two figure sizes of a chat widget card (44, 64) are single lines of numerals, set tight.
    assert.equal(lh, px <= 13 ? '1.5' : px >= 44 ? '1.1' : '1.25', `${tok} line height in the guide`);
  }
  // The figure sizes stay in the cards beside a chat.
  const figures = ALL.filter((r) => /var\(--fs-(?:figure|clock)\)/.test(r.body) && !splitTop(r.sel).every((s) => /^\.chat-(?:widget|piece)-/.test(s.trim())))
    .map((r) => where(r, 'a figure size'));
  assert.deepEqual(figures, [], '--fs-figure and --fs-clock on a chat widget card only');
  assert.match(root, /--lh-body:1\.5;/);
  assert.match(root, /--lh-title:1\.25;/);
  const own = ALL.flatMap((r) => decls(r.body, '--fs-[\\w-]+').map(([p]) => p)).filter((p) => !rows.some(([t]) => t === p));
  assert.deepEqual(own, [], 'no --fs-* token outside the guide');
  const body = ALL.filter((r) => r.sel === 'body').map((r) => r.body).join(';');
  assert.match(body, /font-size:var\(--fs-body\)/);
  assert.match(body, /line-height:var\(--lh-body\)/);
  assert.match(ALL.filter((r) => r.sel === 'button').map((r) => r.body).join(';'), /font:inherit/, 'a bare button takes its parent\'s step');
});

test('type: every px size in style.css is a step, 32px only on the Chat home hero (guide-rules.json typeScale)', () => {
  ratchet(offScale(), DEBT.typeScale, 'off-scale font size');
});

test('type: no listed off-scale size is on the shell, a shared component or a slice-1 screen', () => {
  assert.deepEqual(DEBT.typeScale.filter(inSlice1), []);
});

test('type: stat values 22, the page title 22, the Chat home hero 32 (22 under 760px)', () => {
  const body = (sel) => ALL.filter((r) => splitTop(r.sel).includes(sel)).map((r) => r.body).join(';');
  assert.match(body('.stat-value'), /font-size:var\(--fs-stat\)/);
  assert.match(body('.rd-page-title'), /font:700 var\(--fs-page\)\/var\(--lh-title\)/);
  assert.match(body('.chat-home-title'), /font:600 var\(--fs-hero\)\/var\(--lh-title\)/);
  assert.match(css, /@media \(max-width:760px\)\{\.chat-home-title\{font-size:var\(--fs-page\);/);
});

// D24: chart text is drawn as SVG 'font-size' attributes; slice 2 moves the three chart files onto the scale.
const SVG_TYPE = /'font-size':\s*(?!(?:11|12|13|15|18|22)(?![\d.]))[\d.]+/;
test('charts: the guide sets their heights and text steps; off-scale SVG text sizes only shrink (guide-rules.json svgTypeScale)', () => {
  assert.equal(SVG_TYPE.test("'font-size': 10.5,"), true);
  assert.equal(SVG_TYPE.test("'font-size': 11.5,"), true);
  assert.equal(SVG_TYPE.test("'font-size': 11,"), false);
  const g = readFileSync(GUIDE, 'utf8');
  const at = g.indexOf('\n### Charts\n');
  assert.ok(at > 0, 'Components › Charts');
  const charts = g.slice(at, g.indexOf('\n### ', at + 1));
  assert.match(charts, /Cost and value chart about 260px/);
  assert.match(charts, /overview\s+charts \(Statistics, Team metrics\) about 180px/);
  assert.match(charts, /Axis labels are 11px/);
  assert.match(charts, /legends 12px/);
  ratchet([...new Set(scan(SVG_TYPE).map((h) => h.split(':')[0]))].sort(), DEBT.svgTypeScale, 'off-scale SVG font size');
});

// F-8: a typed uppercase kicker is a string literal of capitals set as visible text.
const STATE_CODES = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPEN', 'MERGED', 'CLOSED', 'UNKNOWN', 'UNAVAILABLE', 'FAILED', 'DRAFT',
  'BUTTON', 'SELECT', 'SPAN', 'MERGEABLE', 'CONFLICTING', 'PENDING', 'NONE', 'STALE'];
const KICKER = new RegExp(`(['"\`])(?!(?:${STATE_CODES.join('|')})\\1)[A-Z][A-Z0-9 ·&/-]{2,}[A-Z0-9]\\1`);
const KICKER_FILES = ['ui/public/app.js', 'ui/public/team-metrics-view.mjs'].map((f) => join(ROOT, f));
test('no typed uppercase kicker in app.js or team-metrics-view.mjs (F-8, spec §1.3)', () => {
  assert.equal(KICKER.test("l.textContent = 'FILES CHANGED';"), true);
  assert.equal(KICKER.test("method: 'GET'"), false);
  // Raw lines, not code(): app.js holds a string with `/*` that code() reads as a block comment, hiding ~1300 lines.
  const hits = KICKER_FILES.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .flatMap((l, i) => (KICKER.test(l) && !/^\s*(?:\/\/|\*|\/\*)/.test(l) ? [`${rel(f)}:${i + 1}: ${l.trim().slice(0, 120)}`] : [])));
  assert.deepEqual(hits, []);
});

// F-12: a visible string that starts or ends with a glyph. `// glyph-ok` on the line keeps one (tool output, ANSI).
const EDGE_GLYPH = /['"`]\s*[✓✕✗▾▸⋯↻]\s|\s[✓✕✗▾▸⋯↻]\s*['"`]/;
test('no glyph at the edge of a visible string; use icon(doc, …) (F-12)', () => {
  assert.equal(EDGE_GLYPH.test("'✓ Saved'"), true);
  assert.equal(EDGE_GLYPH.test("'in catalog ✓'"), true);
  assert.equal(EDGE_GLYPH.test("'a ✓ b'"), false);
  const raw = FILES.filter((f) => /\.m?js$/.test(f)).flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .map((l, i) => [`${rel(f)}:${i + 1}: ${l.trim().slice(0, 120)}`, l]).filter(([, l]) => EDGE_GLYPH.test(l) && !/\/\/ glyph-ok/.test(l) && !/^\s*(?:\/\/|\*|\/\*)/.test(l)));
  assert.deepEqual(raw.map(([h]) => h), []);
});

// F-13: violet is Labs-only (docs/design-system.md colour table). The merged status dot and the merged run orb are the
// two named exceptions (slice 1 shipped them as the shipped-state colour), plus the Smart run naming Labs chip and shimmer, and the
// Marketplace kind colours give the chat kind its violet tile and facet dot (docs/design-system.md › Marketplace exceptions). Exact selectors, no substring match.
const VIOLET_OK = new Set(['.badge.flag-stage-experimental', '.status-dot.is-violet', '.rg-orb-merged .rg-orb-bg', '.rg-orb-merged .rg-orb-line',
  '.sn-chip', '.sn-adorn.sn-loading .input', '.mk-t-chat', '.mk-dot-chat', '.rd-route-dot.is-merged',
  '.rd-fact-tx.is-merged', '.wft-crit-meta.is-exact', '.wft-sugg', '.wft-sugg-tag', '.wft-exact',   // workflow tests Part 4 (board 2): violet = an exact check, without AI
  '.rl[data-tone="merged"] .rl-ink', '.rl-runs[data-tone="merged"] .rl-runs-fill', '.rl-runs[data-tone="merged"] .rl-runs-dot.is-cur',   // the run status line's merged fill (its only violet)
  '.status-ring.is-merged .ring-glyph', '.runs-pr.is-word.is-merged']);   // a list row's merged glyph (the ring's form of the merged dot) and the word beside it
test('violet only inside Labs selectors and the merged dot and orb (F-13)', () => {
  const bad = ALL.filter((r) => r.sel !== ':root' && /var\(--violet/.test(r.body) && !splitTop(r.sel).every((s) => VIOLET_OK.has(s.trim())))
    .map((r) => where(r, 'violet'));
  assert.deepEqual(bad, []);
  assert.equal(VIOLET_OK.has('.rg-orb-merged-foo'), false);
  const js = scan(/\b(?:badge|pill-run) violet\b|\bn-violet\b|tone: 'violet'|var\(--violet/, FILES.filter((f) => /\.m?js$/.test(f)));
  assert.deepEqual(js, []);
});

test('type: no px size outside 11/12/13/15/18/22 in style.css or the chart SVG text (F-14)', () => {
  assert.deepEqual(offScale(), []);
  assert.deepEqual(DEBT.typeScale, []);
  assert.deepEqual(DEBT.svgTypeScale, []);
  assert.deepEqual(DEBT.typedPlus, []);
});

test('a project card sync bar is not a bordered block (F-16)', () => {
  const r = ALL.filter((x) => splitTop(x.sel).includes('.proj-sync'));
  assert.ok(r.length);
  for (const x of r) assert.deepEqual(decls(x.body, 'border|border-radius|border-style|background'), [], where(x, 'box'));
});

test('slice 3 (D18): the run page tiles read in the stat face, 22px sans with tabular figures', () => {
  const r = ALL.filter((x) => splitTop(x.sel).map((t) => t.trim()).includes('.rd-stats b'));
  assert.ok(r.length);
  const body = r.map((x) => x.body).join(';');
  assert.match(body, /var\(--fs-stat\)/);
  assert.match(body, /var\(--sans\)/);
  assert.match(body, /tabular-nums/);
  const tile = ALL.filter((x) => splitTop(x.sel).map((t) => t.trim()).includes('.rd-stats > div')).map((x) => x.body).join(';');
  assert.match(tile, /padding:var\(--pad-tile\) 8px/);
});

test('list section head (Runs and Chats): a 12px/600 --ink-2 meta label; its count is an 11px caption', () => {
  const body = (sel) => ALL.filter((r) => splitTop(r.sel).map((t) => t.trim()).includes(sel)).map((r) => r.body).join(';');
  assert.match(body('.runs-sec-head'), /font:600 var\(--fs-meta\)\/var\(--lh-body\)/);
  assert.match(body('.runs-sec-head'), /color:var\(--ink-2\)/);
  assert.match(body('.runs-count'), /var\(--fs-caption\)/);
  assert.doesNotMatch(body('.runs-sec-head .runs-count'), /font-size/, 'the head count keeps the caption size');
});

test('card head: the state word is a 15px/600 headline that never truncates; the detail is 12px --ink-2, 2 lines', () => {
  const body = (sel) => ALL.filter((r) => splitTop(r.sel).map((t) => t.trim()).includes(sel)).map((r) => r.body).join(';');
  const word = body('.run-status-word');
  assert.match(word, /font-size:var\(--fs-section\)/);
  assert.match(word, /font-weight:600/);
  assert.doesNotMatch(word, /text-overflow|white-space:nowrap/, 'the headline is never cut');
  const detail = body('.run-status-detail');
  assert.match(detail, /font-size:var\(--fs-meta\)/);
  assert.match(detail, /color:var\(--ink-2\)/);
  assert.match(detail, /-webkit-line-clamp:2/);
  // The old 13px one-line status head must not come back under any name.
  assert.ok(!ALL.some((r) => /\.run-status-(?:head|word|text)\b/.test(r.sel) && /white-space:nowrap/.test(r.body) && /text-overflow:ellipsis/.test(r.body)),
    'no status head is a nowrap ellipsis line');
  // The chat's large run card (its title beside a 13px state) left in chat flow plan C18: no rule is left for it.
  assert.equal(ALL.some((r) => /\.chat-rc-status\b/.test(r.sel)), false, 'no rule for the large card\'s status');
});

// #959: chat cards follow one width rule. The column caps every card; no card kind sets a width in the conversation,
// and no part of a card leaves the column: a graph well is as wide as its card, like the card's other content.
const CHAT_SCOPE = /\.chat-(?:convo|page)\b/;
const CHAT_PART = /\.(?:ask-(?:card|card-stub|ccard|rp|cmd|rc|mcard|wfcard)|chat-rc|rpc-[\w-]+)(?![\w])/;      // a card root or its family's parts
const CARD_ROOT = /\.(?:ask-card|ask-card-stub|ask-ccard|rpc-card)(?![\w-])/;                                // in the last compound: the card itself (also inside :is(…))
const cardLast = (s) => s.trim().split(/\s*[\s>+~]\s*/).at(-1);
const isCardRoot = (s) => CARD_ROOT.test(cardLast(s));
test('chat cards: one width rule — no card kind sets a width in the conversation; no part of a card leaves the column (#959)', () => {
  const sized = ALL.filter((r) => splitTop(r.sel).some((s) => CHAT_SCOPE.test(s) && isCardRoot(s)))
    .flatMap((r) => decls(r.body, '(?:min-|max-)?width|margin-(?:left|right|inline)').map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(sized, []);
  // A card part sized off the transcript (cqi, vw) or pulled out by a negative or computed margin would break out.
  // The scrollport itself is no card part: beside the widgets column it reaches past the conversation, so its scrollbar
  // sits right of the widgets, and pads the same width back (test/ui-chat-widgets-css.test.mjs pins the pair).
  const PORT = '.chat-page[data-widgets="column"] .chat-convo > .ask-transcript';
  const out = ALL.filter((r) => r.sel !== PORT && splitTop(r.sel).some((s) => /\.chat-convo\b|\.ask-msg\b/.test(s)))
    .flatMap((r) => decls(r.body, '(?:min-)?width|margin(?:-(?:left|right|inline(?:-start|-end)?))?')
      .filter(([, v]) => /cqi|cqw|vw|--chat-card-max|calc\(|(?:^|\s)-/.test(v)).map(([p, v]) => where(r, `${p}:${v}`)));
  assert.deepEqual(out, [], 'no breakout rule: a graph well is as wide as its card');
  assert.ok(!/--chat-card-max/.test(css), 'one chat width: --chat-text-max');
  // The raised chat card stops at 560px (design-system › Raised chat cards): exactly `.rpc-card{max-width:560px}`, the
  // one card root narrower than the column; any other card root with a width is as wide as the column (760px).
  const rootWidths = ALL.filter((r) => splitTop(r.sel).some(isCardRoot))
    .flatMap((r) => decls(r.body, '(?:min-|max-)?width').map(([p, v]) => [r.sel, p, v]));
  assert.deepEqual(rootWidths.filter(([sel]) => /\.rpc-card/.test(sel)), [['.rpc-card', 'max-width', '560px']]);
  assert.deepEqual(rootWidths.filter(([sel, , v]) => !/\.rpc-card/.test(sel) && v !== '760px' && v !== 'var(--chat-text-max)'), []);
});

// #959: a chat graph well that clips its graph (overflow:hidden) is fitted by its host, so no node is cut at an edge.
// (The large run card's well, .chat-rc-well, left with the card in chat flow plan C18.)
const WELL_HOSTS = {
  'ask-wfcard-graph': ['ui/public/auto-proposal.mjs', /mountProposalGraph\(graphHost,/],
};
test('chat graph wells: every well that clips its graph is fitted by its host (#959)', () => {
  const clipped = new Set(ALL.filter((r) => decls(r.body, 'overflow(?:-x)?').some(([, v]) => v === 'hidden'))
    .flatMap((r) => [...r.sel.matchAll(/\.((?:chat|ask)-[\w-]*-well|ask-wfcard-graph)(?![\w-])/g)].map((m) => m[1])));
  assert.deepEqual([...clipped].filter((c) => !WELL_HOSTS[c]), [], 'a new clipped well names its host here');
  for (const [cls, [file, re]] of Object.entries(WELL_HOSTS)) assert.match(readFileSync(join(ROOT, file), 'utf8'), re, `${cls}: ${file}`);
  assert.equal(ALL.some((r) => /\.chat-rc-well\b/.test(r.sel)), false, 'no rule for the large card\'s well');
});

// #959: tight radii in chat cards (design-system › Corners): no pill, no corner past the card's own 8px anywhere in a
// card, and the run proposal's parts at 4–6px. Round dots and knobs (ROUND) keep 50%; the shared .switch track is the
// one pill and is not a chat-card selector.
test('chat cards: tight radii — no pill, nothing past the card corner, the run proposal at 4–6px (#959)', () => {
  const TIGHT = /^(?:var\(--r-(?:xs|sm|ctrl)\)|0|inherit)(?:\s+(?:var\(--r-(?:xs|sm|ctrl)\)|0))*$/;
  const CARD_R = /^var\(--r-(?:card|md)\)$/;
  const bad = ALL.flatMap((r) => splitTop(r.sel).filter((s) => CHAT_PART.test(s)).flatMap((s) => decls(r.body, 'border(?:-(?:top|bottom)-(?:left|right))?-radius')
    .filter(([, v]) => !(TIGHT.test(v)
      || (v === '50%' && ROUND.test(s))
      || (v === 'var(--r-lg)' && s === '.rpc-card')                        // the raised card's shell: 12px
      || (CARD_R.test(v) && ((isCardRoot(s) && !/\.rpc-/.test(s)) || !/\.(?:ask-rp|rpc-)/.test(s)))))
    .map(([, v]) => where(r, v))));
  assert.deepEqual(bad, []);
});

// ---- Shaper small runs s4 (R-ux-1): the status dot guide is checked against the CSS ----
const dotModifiers = () => [...new Set([...css.matchAll(/\.status-dot\.is-([a-z][a-z-]*)/g)].map((m) => m[1]))].sort();
const guideDots = () => {
  const guide = readFileSync(join(ROOT, 'docs/design-system.md'), 'utf8');
  const at = guide.indexOf('### Status dot and symbols (checked)');
  assert.ok(at >= 0, 'the guide heading is "### Status dot and symbols (checked)"');
  const section = guide.slice(at).split(/\n### /)[0];
  assert.match(section, /\|\s*Dot\s*\|\s*Class\s*\|\s*Means\s*\|/, 'the table header is | Dot | Class | Means |');
  return [...section.matchAll(/^\|[^|\n]*\|\s*`\.status-dot\.is-([a-z-]+)`\s*\|/gm)].map((m) => m[1]).sort();
};
test('the guide\'s status dot table lists exactly the .status-dot.is-* modifiers of the served CSS', () => {
  // M5: the dashed ring and the ink ring were the old Shaper's run status marks (status-dot.mjs markDot): gone with it.
  assert.equal(dotModifiers().includes('dashed-ring'), false);
  assert.equal(dotModifiers().includes('ink-ring'), false);
  assert.ok(dotModifiers().includes('pulse'));
  assert.deepEqual(guideDots(), dotModifiers());
});
test('every dot value of RUN_STATES and DONE_CHECK has a .status-dot.is-* rule', async () => {
  const { RUN_STATES } = await import('../src/shared/run-model.mjs');
  const { DONE_CHECK } = await import('../ui/public/status-dot.mjs');
  const have = new Set(dotModifiers());
  const want = [...Object.values(RUN_STATES).map((v) => v.dot), DONE_CHECK.dot];
  assert.deepEqual([...new Set(want)].filter((d) => !have.has(d)), []);
});
test('the green check: 16px, --green, the glyph in --on-signal, no animation', () => {
  const r = ALL.find((x) => x.sel === '.status-dot.is-done-check' && !x.media);
  assert.ok(r, 'the rule exists');
  assert.match(r.body, /width:\s*16px/);
  assert.match(r.body, /height:\s*16px/);
  assert.match(r.body, /color:\s*var\(--green\)/);
  assert.doesNotMatch(r.body, /animation|box-shadow|#[0-9a-f]{3,8}\b|rgb\(/i);
  const svg = ALL.find((x) => x.sel === '.status-dot.is-done-check > svg' && !x.media);
  assert.ok(svg, 'the glyph rule exists');
  assert.match(svg.body, /width:\s*16px/);
  assert.match(svg.body, /height:\s*16px/);
  const glyph = ALL.find((x) => x.sel === '.status-sym > g' && !x.media);
  assert.match(glyph.body, /stroke:\s*var\(--on-signal\)/, 'the check is dark on --green (D5)');
  assert.equal(ALL.some((x) => /is-done-check/.test(x.sel) && /animation/.test(x.body)), false, 'no animation');
});

// ---- Stat tiles (R-arch-3): the shared builder's guide entry ----------------------------------------------------------
const TILES_MODULE = 'ui/public/stat-tiles.mjs';
const TILES_HEADING = '### Stat tiles (checked)';
const TILES_OWN = ['rd-stats', 'rd-stat-link'];

test('gallery: Stat tiles: stat-tiles.mjs has its guide entry', async () => {
  const missing = [];
  const guide = readFileSync(GUIDE, 'utf8');
  const at = guide.indexOf(`\n${TILES_HEADING}\n`);
  const section = at < 0 ? '' : guide.slice(at + 1).split(/\n##+ /)[0];
  if (at < 0) missing.push(`guide: the section "${TILES_HEADING}"`);
  else if (at < guide.indexOf('\n### Effort line (checked)\n')) missing.push('guide: the section comes after "Effort line (checked)"');
  for (const file of [TILES_MODULE, 'test/ui-stat-tiles.test.mjs']) {
    if (!section.includes(file)) missing.push(`guide: ${file} named in the section`);
  }
  // M5: every file the section names exists (the feature page's Overview card left with the old Shaper).
  for (const [, file] of section.matchAll(/`((?:ui|src|test)\/[\w./-]+\.mjs)`/g)) {
    if (!existsSync(join(ROOT, file))) missing.push(`guide: ${file} is named but does not exist`);
  }
  if (!/\|\s*Part\s*\|\s*Class\s*\|\s*Means\s*\|/.test(section)) missing.push('guide: the table header | Part | Class | Means |');
  for (const [what, re] of [['numbers only', /numbers only/i], ['the label under the value', /label[^.]*under[^.]*value/i],
    ['2 × 2', /2\s*(?:×|x|by)\s*2|two by two/i], ['no cost tile before there is a cost', /no cost tile/i]]) {
    if (!re.test(section)) missing.push(`guide: the section covers ${what}`);
  }
  // The classes the real builder emits: a plain tile and a tile wrapped as a link (no page passes one since run 06).
  const emitted = new Set();
  try {
    const { statTiles } = await import(`../${TILES_MODULE}`);
    const doc = new JSDOM('<!doctype html><body></body>').window.document;
    const row = statTiles(doc, [{ value: '3 of 5', label: 'runs done' }, { value: '2', label: 'files', href: '#d' }]);
    for (const el of [row, ...row.querySelectorAll('*')]) {
      for (const c of (el.getAttribute('class') || '').split(/\s+/)) if (c && !/^is-[\w-]+$/.test(c)) emitted.add(c);
    }
  } catch (e) { missing.push(`module: ${TILES_MODULE} does not paint (${e.message.split('\n')[0]})`); }
  for (const c of TILES_OWN) if (!emitted.has(c)) missing.push(`painter: .${c} not emitted`);
  // (.gpage-tiles, the feature card's host, left with the feature page in plan 08, slice 08-7a.)
  for (const c of new Set([...TILES_OWN, ...emitted])) {
    if (!new RegExp(`^\\|[^|\\n]*\\|\\s*\`\\.${c}\`\\s*\\|`, 'm').test(section)) missing.push(`guide: a table row for .${c}`);
    if (!ALL.some((r) => new RegExp(`\\.${c}(?![-\\w])`).test(r.sel))) missing.push(`css: a rule for .${c}`);
  }
  assert.deepEqual(missing, []);
});

test('gallery: Tags (checked): tag-line.mjs and tag-picker.mjs have their guide entry', async () => {
  const missing = [];
  const guide = readFileSync(GUIDE, 'utf8');
  const at = guide.indexOf('\n### Tags (checked)\n');
  const section = at < 0 ? '' : guide.slice(at + 1).split(/\n##+ /)[0];
  if (at < 0) missing.push('guide: the section "Tags (checked)"');
  for (const file of ['ui/public/tag-line.mjs', 'ui/public/tag-picker.mjs', 'src/shared/tag-groups.mjs', 'test/ui-tag-line.test.mjs', 'test/ui-tag-picker.test.mjs']) {
    if (!section.includes(file)) missing.push(`guide: ${file} named in the section`);
  }
  if (!/\|\s*Part\s*\|\s*Class\s*\|\s*Means\s*\|/.test(section)) missing.push('guide: the table header | Part | Class | Means |');
  const emitted = new Set();
  try {
    const { renderTagLine } = await import('../ui/public/tag-line.mjs');
    const { openTagPicker, openTagFilter } = await import('../ui/public/tag-picker.mjs');
    const { tagLineModel, tagGroups, filterGroups } = await import('../src/shared/tag-groups.mjs');
    const win = new JSDOM('<!doctype html><body><button id="a"></button><div class="tag-line"></div></body>').window;
    const doc = win.document;
    renderTagLine(doc, doc.querySelector('.tag-line'), tagLineModel({ tags: ['client:acme', 'x'], labels: ['hot'], required: ['team'], labelsOn: true, keyOrder: [] }), { onOpen() {} });
    const dims = [{ key: 'team', label: 'Team', values: ['web'], required: true }];
    const picker = openTagPicker({ doc, anchor: doc.getElementById('a'), groups: tagGroups({ dims, vocab: null, runTags: ['team:web'] }), labels: { known: ['hot'], chosen: [] }, onSetKey() {}, onToggleLabel() {} });
    picker.el.querySelector('.lp-search').value = 'tean:x';
    picker.el.querySelector('.lp-search').dispatchEvent(new win.Event('input'));
    const near = picker.el.cloneNode(true);
    picker.close();
    const filter = openTagFilter({ doc, anchor: doc.getElementById('a'), groups: filterGroups({ dims, rows: [], chosen: ['team'] }), labels: { known: ['hot'], chosen: [] }, chosen: ['team'], onChange() {} });
    const open = openTagPicker({ doc, anchor: doc.getElementById('a'), groups: tagGroups({ dims, vocab: null, runTags: [] }), labels: { known: ['hot'], chosen: [] }, onSetKey() {}, onToggleLabel() {} });
    for (const root of [doc.querySelector('.tag-line'), near, filter.el, open.el]) {
      for (const el of [root, ...root.querySelectorAll('*')]) for (const c of (el.getAttribute('class') || '').split(/\s+/)) if (c) emitted.add(c);
    }
  } catch (e) { missing.push(`module: the tag modules do not paint (${e.message.split('\n')[0]})`); }
  const OWN = ['tag-line', 'tag-line-btn', 'tag-line-sep', 'tag-kv', 'tag-kv-cap', 'tag-kv-key', 'tag-picker', 'tag-filter', 'tg-head', 'tg-chev', 'tg-values', 'tg-val', 'tg-sep', 'tg-note', 'tg-near'];
  for (const c of OWN) {
    if (!emitted.has(c)) missing.push(`painter: .${c} not emitted`);
    if (!new RegExp(`^\\|[^|\\n]*\\|\\s*\`\\.${c}\`\\s*\\|`, 'm').test(section)) missing.push(`guide: a table row for .${c}`);
    if (!ALL.some((r) => new RegExp(`\\.${c}(?![-\\w])`).test(r.sel))) missing.push(`css: a rule for .${c}`);
  }
  if (!new RegExp('\\|[^|\\n]*\\|\\s*`\\.tg-current`').test(section)) missing.push('guide: a table row for .tg-current');
  if (!ALL.some((r) => /\.tg-current(?![-\w])/.test(r.sel))) missing.push('css: a rule for .tg-current');
  assert.deepEqual(missing, []);
});
