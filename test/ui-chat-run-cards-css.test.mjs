// test/ui-chat-run-cards-css.test.mjs — the part of the runs a chat follows (chat flow plan C11, C12; the square cards of
// the redesign, 2026-12-09): where it sits in parts.json, tokens only, grey scale with the one accent, the group with no
// outline and no head, nothing drawn between a run's cards, the run's square card and its top row, the state on one line,
// the status line in the cards' colours, the cells and their breath, the wait mark, the foot with its actions, the
// folded pill and the avatars' family tints the live strip keeps (the status line's thirteen pairs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';
import { SIDEBAR_PIECES, SHADOW_PIECES, cutPiece } from '../tools/extension-css.mjs';

const part = readFileSync('ui/public/chat/chat-run-cards.css', 'utf8');
const style = readStyleCss();
const RULES = cssRules(part);
const body = (sel, media = '') => {
  const r = RULES.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};
const has = (b, decl) => assert.match(b, new RegExp(`(?:^|;)${decl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`), decl);
/** A rule's body declares none of these properties (`border` is not `border-radius`, nor the `border-box` of a value). */
const lacks = (b, props, why) => assert.doesNotMatch(b, new RegExp(`(?:^|;)(?:${props.join('|')})(?:-(?!radius)[a-z-]+)?:`), why);
const noRule = (name, why) => assert.ok(!RULES.some((r) => r.sel.includes(name)), why || `no ${name} rule`);
/** The rules of the run group and its card: not the avatar's tints (the live strip's), the live strip or the head's label. */
const CARD_RULES = RULES.filter((r) => !/^\.chat-(?:run-ava|live-|head-live)/.test(r.sel));
/** A name on two lines at most (chat widgets fixes C12): clamped, broken anywhere, never held to one line. */
const CLAMP = ['display:-webkit-box', '-webkit-box-orient:vertical', '-webkit-line-clamp:2', 'line-clamp:2', 'overflow:hidden',
  'overflow-wrap:anywhere', 'min-width:0'];
const twoLines = (sel) => {
  for (const d of CLAMP) has(body(sel), d);
  assert.doesNotMatch(body(sel), /white-space:nowrap|text-overflow/, `${sel} is not held to one line`);
};

const wbody = (sel, media = '') => {
  const r = cssRules(readFileSync('ui/public/chat/chat-widgets.css', 'utf8')).find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};

test('css: right after chat-widgets.css (card-nesting.css stays last), a plain first comment, a final newline, outside the extension', () => {
  const list = JSON.parse(readFileSync('ui/public/parts.json', 'utf8')).css;
  assert.equal(list.indexOf('chat/chat-run-cards.css'), list.indexOf('chat/chat-widgets.css') + 1);
  assert.equal(list.at(-1), 'chat/card-nesting.css');
  assert.ok(part.startsWith('/* ') && !part.startsWith('/* ---'), 'a plain comment: no section heading of its own');
  assert.ok(part.endsWith('}\n'));
  assert.ok(style.includes(part.trim()), 'assembled into style.css');
  for (const p of [...SIDEBAR_PIECES, ...SHADOW_PIECES]) {
    const rules = cutPiece(style, p).text.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal(rules.includes('.chat-run-'), false, `not in the extension's ${p.name} piece`);
  }
});

test('css: tokens only; one drop shadow, the card\'s (--shadow-widget; the other shadow is a 3px ring of the card around the line\'s knob), no left edge, no !important', () => {
  const bare = part.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(bare, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![\w-])(?:white|black|currentColor)(?![\w-])|!important/i);
  // No left edge at all: nothing links a run's cards, and no part draws a line down a card's side.
  assert.deepEqual(RULES.filter((r) => /(?:^|;)border-left/.test(r.body)).map((r) => r.sel), []);
  for (const r of RULES) {
    for (const m of r.body.matchAll(/(?:^|;)\s*(color|background(?:-color)?|border(?:-(?!radius)[a-z]+)?|outline)\s*:\s*([^;]+)/g)) {
      assert.match(m[2], /var\(--|^(?:none|0|inherit)\b|^\d+px solid var\(--/, `${r.sel} ${m[1]}:${m[2]}`);
    }
  }
  // One drop shadow, the cards' own token on the card's bare rule (the owner's call, 2026-12-10). Any other shadow is
  // `none`, or a ring with no offset and no blur in a token. The one ring is the card's own colour around the status
  // line's knob and its running dot (the run page draws the same ring, 2.5px, in run-line.css).
  const shadows = RULES.flatMap((r) => [...r.body.matchAll(/(?:^|;)box-shadow:([^;]+)/g)].map((m) => [r.sel, m[1]]));
  for (const [sel, v] of shadows) assert.match(v, /^(?:none|var\(--shadow-widget\)|0 0 0 \d+(?:\.\d+)?px var\(--[\w-]+\))$/, `${sel} box-shadow:${v}`);
  assert.deepEqual(shadows.filter(([, v]) => v !== 'none'),
    [['.chat-run-card', 'var(--shadow-widget)'], ['.chat-run-line .rl-knob,.chat-run-line .rl-dot.is-run', '0 0 0 3px var(--panel)']]);
  assert.doesNotMatch(bare, /drop-shadow|text-shadow/);
  // Nothing is see-through: the bubble in a card drops the tone's outline by its width, not by a transparent colour.
  assert.deepEqual(RULES.filter((r) => /transparent/.test(r.body)).map((r) => r.sel), []);
  assert.match(RULES.find((r) => r.sel === '.chat-run-line .rl-pill.is-cur').body, /outline-width:0;/);
  // Every token the part names is defined in the assembled sheet (a misspelt one would draw nothing).
  const defined = (t) => new RegExp(`(?:^|[;{\\s])${t}\\s*:`).test(style);
  const used = [...new Set([...bare.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]))];
  assert.deepEqual(used.filter((t) => !defined(t)), []);
  // The group's dotted outline left (owner, 2026-12-07): no dotted line and no outline token in the part, no 20px corner.
  assert.doesNotMatch(bare, /dotted|--group-line|--r-xl/);
  assert.doesNotMatch(style.match(/:root\{[^}]*\}/)[0], /--r-xl:/);
});

test('css: grey scale and one accent: the group and its card name no status colour (no green, amber, red, blue or violet); the accent is the --cwg- family of :root', () => {
  const GREYS = ['--panel', '--ink', '--ink-2', '--line-2', '--on-ink'];
  const SIZES = /^--(?:fs|r|h)-/;
  for (const r of CARD_RULES) {
    for (const m of r.body.matchAll(/var\((--[\w-]+)/g)) {
      if (SIZES.test(m[1])) continue;
      // The card's shadow is no hue: ink and black at a low alpha (--shadow-widget, on the card's bare rule only).
      if (m[1] === '--shadow-widget' && r.sel === '.chat-run-card') continue;
      assert.ok(GREYS.includes(m[1]) || m[1].startsWith('--cwg-'), `${r.sel} names ${m[1]}`);
    }
  }
  const root = style.match(/:root\{[^}]*\}/)[0];
  for (const t of ['--cwg-accent', '--cwg-on-accent', '--cwg-accent-ink', '--cwg-accent-text', '--cwg-accent-bg', '--cwg-fill', '--cwg-mid', '--cwg-ink-3']) {
    assert.match(root, new RegExp(`${t}:light-dark\\(`), `${t} is a token of :root, for both modes`);
  }
  assert.match(root, /--r-widget:28px;/, 'the one large corner');
});

test('css: the group has no outline, corner, fill or head of its own (the head\'s rules left: the run\'s card names the run and folds it); 9px in at the sides, 6px between its cards', () => {
  const g = body('.chat-run-group');
  for (const d of ['padding:0 9px', 'gap:6px', 'display:flex', 'flex-direction:column']) has(g, d);
  // Between two runs, the column's own gap (32px): a run's cards are closer to each other than to the next run.
  assert.match(style.match(/\.chat-widgets\{[^}]*\}/)[0], /[;{]gap:32px;/);
  lacks(g, ['border', 'outline', 'background', 'box-shadow'], 'no line, no corner, no fill: space alone sets a run apart');
  // The head, its title (two lines at most, once) and its fold button are gone; so is the project line before them.
  for (const gone of ['chat-run-group-head', 'chat-run-group-names', 'chat-run-group-title', 'chat-run-group-fold', 'chat-run-group-project']) noRule(gone);
  assert.deepEqual(RULES.filter((r) => r.sel.includes('.chat-run-group')).map((r) => [r.sel, r.media]), [
    ['.chat-run-group', ''], ['.chat-run-group > .chat-widget', ''],
  ], 'the group and its docked widgets: nothing else; nothing links a run\'s cards');
  // A docked widget is as wide as the run's card (288px): no inset. It is positioned and later in the tree, so it paints
  // over the shadow of the card above (D14).
  assert.match(body('.chat-run-group > .chat-widget'), /^margin:0;position:relative;?$/);
});

test('css: no tie (variant B): no rule of the part draws a ::before or ::after; a card\'s head is not positioned', () => {
  // Tight cards, loose groups (2026-12-11): inside a run the 6px alone joins the cards; nothing is drawn between them.
  assert.deepEqual(RULES.filter((r) => /::?(?:before|after)\b/.test(r.sel)).map((r) => r.sel), []);
  noRule('.chat-widget-head', 'the part styles no widget head');
  // The head is not positioned: nothing in a card is placed against it.
  assert.doesNotMatch(wbody('.chat-widget-head'), /position/);
  assert.equal(cssRules(readFileSync('ui/public/chat/chat-widgets.css', 'utf8')).some((r) => /\.chat-widget-head(?![-\w])[^,]*$/.test(r.sel) && /position:/.test(r.body)), false);
});

test('css: the run\'s card is a square widget card: --panel with a 1px --line-2 line (the column is --panel too), the cards\' soft shadow (--shadow-widget), the one large corner (--r-widget) on its bare rule, 16px 18px in, as tall as what it holds', () => {
  const c = body('.chat-run-card');
  for (const d of ['background:var(--panel)', 'border:1px solid var(--line-2)', 'border-radius:var(--r-widget)', 'padding:16px 18px',
    'box-sizing:border-box', 'display:flex', 'flex-direction:column', 'color:var(--ink)', 'box-shadow:var(--shadow-widget)']) has(c, d);
  assert.doesNotMatch(c, /(?:^|;)(?:min-height|height):/, 'no floor: as tall as what it holds');
  assert.equal(RULES.some((r) => r.sel.includes('[data-size=')), false, 'no size');
  lacks(c, ['outline'], 'the line is a border');
  assert.doesNotMatch(c, /(?:^|;)gap:/, 'each part sets its own space above it');
  // Nothing else gives a card a line or another fill: a state changes its Open button, never the card. The folded pill
  // takes the pill's corner (below).
  for (const r of RULES.filter((x) => /^\.chat-run-card(?:\[[^\]]*\]|:is\([^)]*\))*$/.test(x.sel) && x.sel !== '.chat-run-card')) {
    lacks(r.body, ['border', 'outline', 'box-shadow', 'background'], r.sel);
  }
  // The old head and its one-line words are gone.
  for (const gone of ['chat-run-head', 'chat-run-words']) noRule(gone);
});

test('css: the card\'s top row: the run\'s name is a bare button the width of its heading, two lines at most, with a focus ring; the clock keeps its digits\' width; the row aligns to the name\'s first line', () => {
  // C12: the row and the fold align to the top, so the clock, the arrow and the short word stay on a two-line name's
  // first line: the 13px name and the 12px clock on an 18px line, the 14px arrow 2px down. No floor: the line sets it.
  for (const sel of ['.chat-run-top', '.chat-run-fold']) {
    for (const d of ['display:flex', 'align-items:flex-start']) has(body(sel), d);
    assert.doesNotMatch(body(sel), /align-items:center|min-height/, sel);
  }
  const title = body('.chat-run-title');
  for (const d of ['margin:0', 'flex:1 1 auto', 'min-width:0', 'font-size:var(--fs-body)', 'line-height:18px', 'font-weight:500']) has(title, d);
  const fold = body('.chat-run-fold');
  for (const d of ['width:100%', 'min-width:0', 'padding:0', 'border:0', 'background:none', 'font:inherit', 'text-align:left', 'cursor:pointer',
    'color:var(--ink-2)']) has(fold, d);
  const ring = body('.chat-run-fold:focus-visible');
  for (const d of ['outline:2px solid var(--ink)', 'outline-offset:2px']) has(ring, d);
  // Two lines at most: a long name is told apart from its neighbour's. It takes the row, the chevron at its right end.
  twoLines('.chat-run-name');
  has(body('.chat-run-name'), 'flex:1 1 auto');
  assert.doesNotMatch(body('.chat-run-name'), /margin-top/);
  const time = body('.chat-run-time');
  for (const d of ['font-size:var(--fs-meta)', 'line-height:18px', 'font-variant-numeric:tabular-nums', 'color:var(--ink-2)', 'white-space:nowrap', 'flex:none']) has(time, d);
  assert.doesNotMatch(time, /margin-top/);
  // The folded card's mark is a 20px box around the dot; its short word stands at the right, the accent while it asks.
  for (const d of ['width:20px', 'height:20px', 'flex:none']) has(body('.chat-run-mark'), d);
  assert.doesNotMatch(body('.chat-run-mark'), /margin-top/);
  const short = body('.chat-run-short');
  for (const d of ['font-size:var(--fs-meta)', 'font-weight:500', 'color:var(--ink-2)', 'white-space:nowrap']) has(short, d);
  assert.doesNotMatch(short, /margin-top/);
  has(body('.chat-run-short[data-tone="ask"]'), 'color:var(--cwg-accent-text)');
  for (const d of ['color:var(--cwg-ink-3)', 'margin-top:2px']) has(body('.chat-run-chev'), d);
});

test('css: the state is one line: the word (22px, 600) and, on its baseline, the quiet detail that gives way; the accent while it asks, ink when done or failed (no green, no red); the facts are one 12px line', () => {
  const line = body('.chat-run-state');
  for (const d of ['display:flex', 'flex-wrap:wrap', 'align-items:baseline', 'column-gap:8px', 'margin:6px 0 0']) has(line, d);
  const word = body('.chat-run-word');
  for (const d of ['flex:0 1 auto', 'min-width:0', 'font-size:var(--fs-page)', 'line-height:28px', 'font-weight:600', 'letter-spacing:-0.02em',
    'color:var(--ink)', 'overflow-wrap:anywhere']) has(word, d);
  assert.doesNotMatch(word, /margin/, 'the line sets the space above it');
  has(body('.chat-run-word[data-tone="ask"]'), 'color:var(--cwg-accent-ink)');
  // `done` and `failed` name the state on the word and draw no colour of their own (they were --green-ink and --red-ink).
  assert.deepEqual(RULES.filter((r) => r.sel.includes('.chat-run-word[')).map((r) => r.sel), ['.chat-run-word[data-tone="ask"]'], 'no data-fit step');
  const sub = body('.chat-run-sub');
  for (const d of ['flex:0 1 auto', 'min-width:0', 'font-size:var(--fs-body)', 'line-height:18px', 'font-weight:400', 'letter-spacing:0', 'color:var(--ink-2)',
    'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis']) has(sub, d);
  assert.doesNotMatch(sub, /line-clamp|margin/, 'one line that gives way, beside the word or on the line under it');
  const change = body('.chat-run-change');
  for (const d of ['margin:2px 0 0', 'font-size:var(--fs-meta)', 'line-height:18px', 'color:var(--ink-2)',
    'font-variant-numeric:tabular-nums', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis']) has(change, d);
  // The line stands 10px under the block above it while live; a finished line (no bubble) 12px.
  has(body('.chat-run-line'), 'margin-top:10px');
  has(body('.chat-run-line:has(> .rl:is([data-tone="done"],[data-tone="review"],[data-tone="merged"]))'), 'margin-top:12px');
  has(body('.chat-run-strip'), 'margin-top:12px');
});

test('css: in a card the run page\'s status line is smaller (the bubble\'s name, the names and the footer 11px) and wears the cards\' colours: the accent for now, grey when it stands still, ink when failed or finished', () => {
  has(body('.chat-run-line .rl-nm'), 'font-size:var(--fs-caption)');
  const names = body('.chat-run-line .rl-name,.chat-run-line .rl-foot');
  for (const d of ['font-size:var(--fs-caption)', 'color:var(--cwg-ink-3)']) has(names, d);
  const rl = cssRules(readFileSync('ui/public/runs/run-line.css', 'utf8'));
  const size = (sel) => rl.find((r) => r.sel === sel && !r.media).body.match(/font-size:(\d+)px/)[1];
  assert.deepEqual([size('.rl-nm'), size('.rl-name'), size('.rl-foot')], ['13', '12', '12'], 'the run page keeps its own');
  // The line's tone: the accent, grey for a paused or stopped run, ink for a failed one; a finished line's ink is ink.
  has(body('.chat-run-line .rl'), '--rl-tone:var(--cwg-accent)');
  has(body('.chat-run-line .rl:is([data-tone="paused"],[data-tone="stopped"])'), '--rl-tone:var(--cwg-mid)');
  has(body('.chat-run-line .rl[data-tone="failed"]'), '--rl-tone:var(--ink)');
  has(body('.chat-run-line .rl:is([data-tone="review"],[data-tone="merged"]) .rl-ink'), 'background:var(--ink)');
  // The bubble on the step at work is the accent pill with the step's name alone: no avatar, no task cells, no halo.
  const cur = body('.chat-run-line .rl:is([data-tone="running"],[data-tone="asking"]) .rl-pill.is-cur');
  for (const d of ['background:var(--cwg-accent)', 'color:var(--cwg-on-accent)']) has(cur, d);
  has(body('.chat-run-line .rl-pill.is-cur :is(.rl-ava,.rl-cells)'), 'display:none');
  const still = body('.chat-run-line .rl[data-tone] .rl-pill.is-cur:not(.in-l):not(.in-r)');
  for (const d of ['box-shadow:none', 'animation:none']) has(still, d);
  // The knob wears a ring of the card, so it reads on the line: the card is --panel, and so is the ring.
  has(body('.chat-run-line .rl-knob,.chat-run-line .rl-dot.is-run'), 'box-shadow:0 0 0 3px var(--panel)');
  // The footer says the next step alone; a finished line has none.
  has(body('.chat-run-line .rl-prev'), 'display:none');
  has(body('.chat-run-line .rl:is([data-tone="done"],[data-tone="review"],[data-tone="merged"]) .rl-foot'), 'display:none');
});

test('css: the cells are 8px with --r-xs, and 30px with --r-md in a run card; done is ink, at work the accent, waiting grey, failed an outline in ink (no green, blue, amber or red); a work cell breathes and stands still under reduced motion', () => {
  const cell = body('.chat-cell');
  for (const d of ['height:8px', 'border-radius:var(--r-xs)', 'box-sizing:border-box', 'background:var(--line-2)']) has(cell, d);
  for (const [state, tok] of [['done', 'ink'], ['work', 'cwg-accent'], ['wait', 'cwg-mid']]) {
    has(body(`.chat-cell[data-state="${state}"]`), `background:var(--${tok})`);
  }
  const failed = body('.chat-cell[data-state="failed"]');
  for (const d of ['background:none', 'border:2px solid var(--ink)']) has(failed, d);
  assert.match(body('.chat-cell[data-state="work"]'), /animation:chat-cell-breathe [^;]* infinite/);
  assert.match(part, /@keyframes chat-cell-breathe\{0%,100%\{opacity:1;\}50%\{opacity:\.4;\}\}/, 'its opacity only');
  // The agent's dot breathes with the same keyframes, and both stand still under reduced motion.
  assert.match(body('.chat-cell[data-state="work"],.chat-run-agent-dot', '@media (prefers-reduced-motion:reduce)'), /^animation:none;?$/);
  // The checks of a pull request, in a run card: tall cells, 4px apart, and under them what the run waits on.
  has(body('.chat-cells'), 'gap:3px');
  has(body('.chat-run-strip > .chat-cells'), 'gap:4px');
  const tall = body('.chat-run-strip > .chat-cells > .chat-cell');
  for (const d of ['height:30px', 'border-radius:var(--r-md)']) has(tall, d);
  const note = body('.chat-run-strip-note');
  for (const d of ['font-size:var(--fs-caption)', 'color:var(--cwg-ink-3)']) has(note, d);
  has(body('.chat-run-strip-note:empty'), 'display:none');
});

test('css: the wait mark is a 20px circle in a grey ring ("?" on the accent, "!" on ink: no amber, no red) and its block holds no button; the live strip\'s avatar is a 24px circle in the step\'s tint', () => {
  const wait = body('.chat-run-wait');
  for (const d of ['display:flex', 'align-items:flex-start', 'gap:10px', 'margin-top:12px']) has(wait, d);
  const dot = body('.chat-run-wait-dot');
  for (const d of ['width:20px', 'height:20px', 'box-sizing:border-box', 'border-radius:var(--r-pill)', 'border:2px solid var(--line-2)',
    'color:var(--ink-2)', 'font-size:var(--fs-meta)', 'font-weight:700']) has(dot, d);
  lacks(dot, ['background'], 'a ring, not a disc: the clock and the pause icon stand in it');
  const ask = body('.chat-run-wait-dot[data-kind="ask"]');
  for (const d of ['border:0', 'background:var(--cwg-accent)', 'color:var(--cwg-on-accent)']) has(ask, d);
  const failed = body('.chat-run-wait-dot[data-kind="failed"]');
  for (const d of ['border:0', 'background:var(--ink)', 'color:var(--on-ink)']) has(failed, d);
  // The title and the line take two lines each at most.
  const title = body('.chat-run-wait-title');
  for (const d of ['font-size:var(--fs-body)', 'line-height:20px', 'font-weight:600', 'color:var(--ink)', '-webkit-line-clamp:2', 'overflow:hidden']) has(title, d);
  for (const d of ['font-size:var(--fs-meta)', 'line-height:16px', 'color:var(--ink-2)', '-webkit-line-clamp:2']) has(body('.chat-run-wait-text'), d);
  noRule('chat-run-wait-act', 'the wait\'s button left: the card\'s action is at its foot');
  // The avatar left the card's agent rows and stays for the live strip (chat/live-strip.mjs).
  const ava = body('.chat-run-ava');
  for (const d of ['width:24px', 'height:24px', 'border-radius:50%']) has(ava, d);
  for (const d of ['width:28px', 'height:28px']) has(body('.chat-live-row > .chat-run-ava'), d);
  // The status line's thirteen pairs, by family: the same tokens on .chat-run-ava as on .rl-ava.
  const rl = cssRules(readFileSync('ui/public/runs/run-line.css', 'utf8'));
  const tints = (rules, cls) => Object.fromEntries(rules.filter((r) => r.sel.startsWith(`${cls}.h-`) && !r.media)
    .map((r) => [r.sel.slice(cls.length + 3), r.body.replace(/;$/, '')]));
  const want = tints(rl, '.rl-ava');
  assert.equal(Object.keys(want).length, 13);
  assert.deepEqual(tints(RULES, '.chat-run-ava'), want);
});

test('css: the foot: an agent is a breathing accent dot, its name in ink and what it does on one line (idle: dimmed, a still grey dot); the more line is a quiet caption; the file is a quiet row whose name gives way in its middle', () => {
  const foot = body('.chat-run-foot');
  for (const d of ['display:flex', 'flex-direction:column', 'min-width:0', 'margin-top:8px', 'gap:0']) has(foot, d);
  assert.doesNotMatch(foot, /auto|padding/, 'right under the block above: the card is as tall as what it holds');
  has(body('.chat-run-foot > .chat-run-agent:first-child'), 'margin-top:2px');
  const agent = body('.chat-run-agent');
  for (const d of ['display:flex', 'align-items:center', 'font-size:var(--fs-meta)', 'color:var(--ink-2)']) has(agent, d);
  const pip = body('.chat-run-agent-dot');
  for (const d of ['width:8px', 'height:8px', 'border-radius:50%', 'background:var(--cwg-accent)']) has(pip, d);
  assert.match(pip, /animation:chat-cell-breathe [^;]* infinite/);
  has(body('.chat-run-agent.is-idle'), 'opacity:.6');
  const idle = body('.chat-run-agent.is-idle > .chat-run-agent-dot');
  for (const d of ['background:var(--cwg-mid)', 'animation:none']) has(idle, d);
  for (const d of ['overflow:hidden', 'text-overflow:ellipsis', 'white-space:nowrap']) has(body('.chat-run-agent-words'), d);
  for (const d of ['font-weight:600', 'color:var(--ink)']) has(body('.chat-run-agent-name'), d);
  // An agent's two-row words and its own clock are gone.
  for (const gone of ['chat-run-agent-top', 'chat-run-agent-time']) noRule(gone);
  const more = body('.chat-run-more');
  for (const d of ['font-size:var(--fs-caption)', 'color:var(--cwg-ink-3)']) has(more, d);
  // The newest file: a quiet list row (no fill at rest; .row-btn's hover), its hover reaching 8px past the text.
  const file = body('.chat-run-file');
  for (const d of ['display:flex', 'align-items:flex-start', 'gap:10px', 'min-height:28px', 'padding:5px 8px', 'margin-inline:-8px',
    'width:calc(100% + 16px)', 'border-radius:var(--r-md)', 'background:none', 'font-size:var(--fs-body)', 'line-height:18px', 'font-weight:500']) has(file, d);
  assert.doesNotMatch(file, /(?:^|;)height:|--cwg-fill|--r-pill/, 'no pill, no fill, no fixed height');
  noRule('.chat-run-file:hover', 'the row button\'s own hover');
  // The 15px glyph stands in a 20px slot, as a row's mark does.
  const ic = body('.chat-run-file-ic');
  has(ic, 'flex:none');
  const [top, right, , left] = ic.match(/(?:^|;)margin:(\d+)(?:px)? (\d+)(?:px)? (\d+)(?:px)? (\d+)(?:px)?;/).slice(1).map(Number);
  assert.equal(15 + left + right, 20, 'a 20px slot');
  assert.equal(top, 1, 'on the 18px line (15px, 1px down, as close to its middle as a whole pixel goes)');
  const name = body('.chat-run-file-name');
  for (const d of ['flex:1 1 auto', 'display:flex', 'white-space:pre', 'min-width:0']) has(name, d);
  assert.doesNotMatch(name, /line-clamp/, 'one line');
  for (const d of ['min-width:0', 'overflow:hidden', 'text-overflow:ellipsis']) has(body('.chat-run-file-head'), d);
  has(body('.chat-run-file-tail'), 'flex:none');
  has(body('.chat-run-file-more'), 'color:var(--cwg-ink-3)');
  for (const d of ['color:var(--cwg-ink-3)', 'margin-top:2px']) has(body('.chat-run-file-go'), d);
});

test('css: the actions are 40px pills at the card\'s foot (the result\'s row is gone): Open the raised grey, ink on a failed run; the main action the accent, Answer too, its arrow after its label', () => {
  const row = body('.chat-run-acts');
  for (const d of ['display:flex', 'gap:6px', 'min-width:0', 'margin-top:6px']) has(row, d);
  // 8px under a file row; it comes after the acts' own rule, of a greater weight.
  const after = '.chat-run-file:not([hidden]) ~ .chat-run-acts';
  has(body(after), 'margin-top:8px');
  assert.ok(RULES.findIndex((r) => r.sel === after) > RULES.findIndex((r) => r.sel === '.chat-run-acts'));
  const act = body('.chat-run-acts > .chat-run-act');
  for (const d of ['flex:1 1 0', 'height:40px', 'padding:0 14px', 'gap:6px', 'border:0', 'border-radius:var(--r-pill)', 'background:var(--cwg-fill)',
    'color:var(--ink)', 'font-size:var(--fs-body)', 'font-weight:600']) has(act, d);
  const main = body('.chat-run-acts > .chat-run-act-main');
  for (const d of ['flex:1.35 1 0', 'background:var(--cwg-accent)', 'color:var(--cwg-on-accent)']) has(main, d);
  assert.deepEqual(RULES.filter((r) => r.sel.includes('[data-act="answer"]')).map((r) => r.sel), [], 'Answer is a plain accent pill');
  const go = body('.chat-run-act-go');
  for (const d of ['flex:none', 'display:inline-flex', 'color:inherit']) has(go, d);
  lacks(go, ['background', 'width', 'height', 'border-radius'], 'no disc');
  has(body('.chat-run-act-go > .ic'), 'transform:rotate(90deg)');
  const failedOpen = body('.chat-run-card[data-state="failed"] .chat-run-act-open');
  for (const d of ['background:var(--ink)', 'color:var(--on-ink)']) has(failedOpen, d);
  // A hover keeps the pill's own fill or steps one grey: no new colour.
  has(body('.chat-run-acts > .chat-run-act:hover:not(:disabled)'), 'background-color:var(--line-2)');
  has(body('.chat-run-acts > .chat-run-act-main:hover:not(:disabled)'), 'background-color:var(--cwg-accent)');
  // No row of the result, no words beside the action, and no line that names a folded group's widgets.
  for (const gone of ['chat-run-result', 'chat-run-sum']) noRule(gone);
});

test('css: folded, and while the run\'s facts have not come, the card is a 50px pill: the mark, the name on one line, the short word, +N and the chevron', () => {
  const small = body('.chat-run-card:is([data-folded],[data-empty])');
  for (const d of ['min-height:50px', 'justify-content:center', 'padding:0 16px 0 14px', 'border-radius:var(--r-pill)']) has(small, d);
  assert.ok(RULES.findIndex((r) => r.sel === '.chat-run-card:is([data-folded],[data-empty])') > RULES.findIndex((r) => r.sel === '.chat-run-card'), 'after the card\'s corner');
  const fold = body('.chat-run-card:is([data-folded],[data-empty]) .chat-run-fold');
  for (const d of ['gap:10px', 'font-size:var(--fs-body)', 'line-height:20px', 'font-weight:600', 'color:var(--ink)']) has(fold, d);
  assert.doesNotMatch(fold, /min-height/);
  // One line: the pill holds no second line; the whole name is the fold's title.
  const name = body('.chat-run-card:is([data-folded],[data-empty]) .chat-run-name');
  for (const d of ['display:block', 'white-space:nowrap', 'overflow:hidden', 'text-overflow:ellipsis']) has(name, d);
  noRule(':is(.chat-run-short,.chat-run-hides)', 'the 20px line needs no offset');
  // C13: the `+N` of a fold that hides cards is in the quiet ink, never the folded row's 600 ink.
  for (const d of ['flex:none', 'font-size:var(--fs-meta)', 'font-weight:400', 'color:var(--cwg-ink-3)', 'white-space:nowrap']) {
    has(body('.chat-run-hides'), d);
  }
  // What a folded card hides is hidden by the painter (the `hidden` attribute), not by a rule here.
  assert.ok(!CARD_RULES.some((r) => /\[data-(?:folded|empty)\]/.test(r.sel) && /display:none/.test(r.body)));
});
