// test/ui-chat-widgets-css.test.mjs — the part of a chat's widgets (plan 02 C6, 02-2a2; the chip and the sheet, 02-3; the
// square cards of the redesign, 2026-12-09): where it sits in parts.json, tokens only on the grey scale with the one
// accent, the column's width and top, the head and the scrollbar that run on past it, the card's look and its rise, its
// segments, its marks and its buttons, the sheet over the page and the chip above the message box (the tighter cards,
// 2026-12-11: as tall as what they hold), and the hairline between groups (variant B, tight cards, loose groups, 2026-12-11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';
import { SIDEBAR_PIECES, SHADOW_PIECES, cutPiece } from '../tools/extension-css.mjs';
import { WIDGETS_COLUMN_W } from '../ui/public/chat/widgets-layout.mjs';

const BANNER = '/* ---------- Chat: widgets ---------- */';
const part = readFileSync('ui/public/chat/chat-widgets.css', 'utf8');
const style = readStyleCss();
const RULES = cssRules(part);
// The pills' look is the library's: .btn-pill and the two tones live in design-system/buttons-component.css.
const LIB = cssRules(readFileSync('ui/public/design-system/buttons-component.css', 'utf8'));
const lib = (sel) => {
  const r = LIB.find((x) => x.sel === sel && x.media === '');
  assert.ok(r, `library rule ${sel}`);
  return r.body;
};
const libAt = (sel) => LIB.findIndex((r) => r.sel === sel && r.media === '');
const body = (sel, media = '') => {
  const r = RULES.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};
/** Where a rule stands in the part: of two rules of one weight, the later one wins. */
const place = (sel) => {
  const i = RULES.findIndex((r) => r.sel === sel && r.media === '');
  assert.ok(i >= 0, sel);
  return i;
};
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** A root token's value in the assembled stylesheet. */
const token = (name) => {
  const m = style.match(new RegExp(`(?:^|[;{\\s])${name}:([^;]+);`));
  assert.ok(m, `${name} is a root token`);
  return m[1];
};
/** The card's width beside a chat: the column's own width less the card's two side margins. */
const CARD_W = 288;
/** The marks' boxes: a row's, a folded run card's and the chip's draw the shared status dot in one look. */
const MARKS = ':is(.chat-widget-mark,.chat-run-mark,.chat-widgets-chip-mark) > .status-dot';
/** A name or a row's text on two lines at most (chat widgets fixes C12): clamped, broken anywhere, never one line. */
const twoLines = (sel) => {
  const b = body(sel);
  for (const d of ['display:-webkit-box', '-webkit-box-orient:vertical', '-webkit-line-clamp:2', 'line-clamp:2', 'overflow:hidden',
    'overflow-wrap:anywhere', 'min-width:0']) assert.match(b, new RegExp(`(?:^|;)${d};`), `${sel}: ${d}`);
  assert.doesNotMatch(b, /white-space:nowrap|text-overflow/, `${sel} is not held to one line`);
};

test('css: the part is listed before card-nesting.css and after composer-bar.css, opens with its banner, is outside both extension slices', () => {
  const list = JSON.parse(readFileSync('ui/public/parts.json', 'utf8')).css;
  const at = list.indexOf('chat/chat-widgets.css');
  assert.ok(at > list.indexOf('chat/composer-bar.css'), 'after composer-bar.css');
  assert.ok(at < list.indexOf('chat/card-nesting.css'), 'before card-nesting.css');
  assert.equal(list.at(-1), 'chat/card-nesting.css', 'card-nesting.css stays last');
  assert.ok(at > list.indexOf('design/design.css'), 'not between chat-moments.css and design/design.css');
  // The marks restyle the shared status dot with rules of the dot's own weight: they win by coming after it.
  assert.ok(at > list.indexOf('runs/running-detail-bar.css') && list.includes('runs/running-detail-bar.css'), 'after the status dot\'s own rules');
  assert.ok(part.startsWith(`${BANNER}\n`), 'opens with its banner');
  assert.ok(part.endsWith('}\n'), 'ends with a newline');
  assert.ok(style.includes(part.trim()), 'assembled into style.css');
  // No rule of the part ships in the extension's slices. The root tokens do (the cards' own among them), and a token's
  // comment may name the card it is for: a comment is no rule.
  for (const p of [...SIDEBAR_PIECES, ...SHADOW_PIECES]) {
    assert.equal(noComments(cutPiece(style, p).text).includes('.chat-widget'), false, `not in the extension's ${p.name} piece`);
  }
});

test('css: tokens only, no left edge, no !important; the grey scale and the one accent, no green, amber or red', () => {
  const bare = noComments(part);
  assert.doesNotMatch(bare, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|(?<![\w-])(?:white|black)(?![\w-])|!important/i);
  assert.doesNotMatch(bare, /border-left/);
  // A part that takes the colour of the element it sits in says currentColor: a button's three dots take the button's
  // ink, the head icon's squares the icon's. That colour is a token's; nothing else may say it.
  const OWN_INK = ['.chat-widget-btn-dots > span', '.chat-widgets-toggle[aria-pressed="true"] rect'];
  // The colours a widget rule may use: ink and its quiet steps, the page and the card, one line, the hover and the
  // scrim, and the cards' own accent and greys (--cwg-*). The pills' fill, held and starting colours (--cwg-fill,
  // --cwg-accent-bg, --cwg-accent-text) are the library's tones now (design-system/buttons-component.css).
  const COLOURS = new Set(['--ink', '--ink-2', '--on-ink', '--panel', '--line-2', '--hover', '--scrim-soft',
    '--cwg-accent', '--cwg-on-accent', '--cwg-accent-ink', '--cwg-mid', '--cwg-ink-3']);
  const used = new Set();
  for (const r of RULES) {
    for (const m of r.body.matchAll(/(?:^|;)\s*(color|background(?:-color)?|border(?:-[a-z]+)?|outline|stroke|fill)\s*:\s*([^;]+)/g)) {
      const [, prop, value] = m;
      if (value === 'currentColor') {
        assert.ok(OWN_INK.includes(r.sel), `${r.sel} ${prop}:${value}`);
        continue;
      }
      assert.match(value, /var\(--|^(?:none|0|inherit)\b/, `${r.sel} ${prop}:${value}`);
      if (prop === 'border-radius') continue;
      for (const [name] of value.matchAll(/--[\w-]+/g)) {
        assert.ok(COLOURS.has(name), `${r.sel} ${prop}:${value}`);
        used.add(name);
      }
    }
  }
  assert.deepEqual([...COLOURS].filter((c) => !used.has(c)), [], 'every colour of the list is used');
  assert.doesNotMatch(bare, /var\(--(?:green|amber|red|peach|violet|slate)[\w-]*\)/, 'no signal colour: the words say the state');
  // Every token the part reads is a root token, the cards' own (--cwg-*, --r-widget, --fs-figure, --fs-clock) included.
  for (const name of new Set([...bare.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]))) token(name);
  assert.equal(token('--r-widget'), '28px');
  assert.equal(token('--r-pill'), '999px');
  assert.deepEqual(['--fs-figure', '--fs-clock'].map(token), ['44px', '64px']);
  // No radius but the house's and the card's own; no font size but the type scale's.
  for (const r of RULES) {
    for (const m of r.body.matchAll(/(?:^|;)\s*(border-radius|font-size)\s*:\s*([^;]+)/g)) {
      assert.match(m[2], m[1] === 'font-size' ? /^var\(--fs-[\w-]+\)$/ : /^(?:var\(--r-[\w-]+\)|0)(?: (?:var\(--r-[\w-]+\)|0))*$/, `${r.sel} ${m[1]}:${m[2]}`);
    }
  }
});

test('css: the column takes WIDGETS_COLUMN_W (320px): its own width and the conversation\'s scrollbar at its right; it starts under the head\'s 52px', () => {
  assert.equal(WIDGETS_COLUMN_W, 320);
  const bar = Number(style.match(/\.chat-convo\{[^}]*\}/)[0].match(/--chat-scrollbar-w:(\d+)px;/)[1]);
  const own = WIDGETS_COLUMN_W - bar;
  const col = body('.chat-widgets');
  assert.match(col, new RegExp(`(?:^|;)flex:0 0 ${own}px;`));
  assert.match(col, new RegExp(`(?:^|;)width:${own}px;`));
  assert.match(col, /(?:^|;)display:none;/, 'hidden unless the page says column');
  const head = style.match(/\.chat-head\{[^}]*\}/)[0];
  // The head's height is the shared --chat-head-h (the tool panel's first bars take it too): read it from :root.
  assert.match(head, /[{;]height:var\(--chat-head-h\);/);
  const h = Number(style.match(/:root\{[^}]*--chat-head-h:(\d+)px;/)[1]);
  assert.equal(h, 52);
  const shown = body('.chat-page[data-widgets="column"] .chat-widgets');
  assert.match(shown, /(?:^|;)display:flex;/);
  assert.match(shown, new RegExp(`(?:^|;)margin:${h}px ${bar}px 0 0;`), 'under the head, the scrollbar\'s gutter free at its right');
  assert.match(shown, /(?:^|;)position:relative;/, 'over the scrollport\'s empty right part, so the cards take the pointer');
  assert.doesNotMatch(shown, /z-index/, 'no z-index: the conversation\'s popovers stay above it');
  assert.doesNotMatch(shown, /border-radius|background/, 'no tray behind the cards: the column is no shape of its own');
  assert.match(col, /(?:^|;)padding:12px 0 24px;/, '12px between the head and the first group; 24px under the last, for its shadow');
  assert.doesNotMatch(col, /margin|position/, 'the sheet\'s aside keeps neither');
  assert.match(col, /(?:^|;)gap:32px;/, 'between two runs, and between a run and a loose card: the room a card\'s shadow takes');
  assert.match(col, /(?:^|;)overflow-y:auto;/);
  // Its ground is the conversation's own (the owner's call, 2026-12-09: no grey behind the cards), so a card is drawn
  // by its line, not by a ground of another colour.
  assert.match(col, /(?:^|;)background:var\(--panel\);/);
  assert.doesNotMatch(part.replace(/\/\*[\s\S]*?\*\//g, ''), /var\(--bg\)/, 'the page\'s grey is nowhere in the part');
});

test('css: beside the column the head runs on to the page\'s right edge and the scrollbar sits right of the widgets; the text column stays centred', () => {
  const W = WIDGETS_COLUMN_W;
  assert.match(body('.chat-page[data-widgets="column"] .chat-head'), new RegExp(`^margin-right:-${W}px;?$`));
  // The scrollport reaches W past the conversation and pads W back, on top of the transcript's own right padding.
  const own = Number(style.match(/\.ask-transcript\{[^}]*\}/)[0].match(/padding:\d+px (\d+)px \d+px;/)[1]);
  const port = body('.chat-page[data-widgets="column"] .chat-convo > .ask-transcript');
  assert.match(port, new RegExp(`(?:^|;)margin-right:-${W}px;`));
  assert.match(port, new RegExp(`(?:^|;)padding-right:${W + own}px;?$`));
  assert.match(body('.chat-page[data-widgets="column"] .chat-convo'), /^overflow:visible;?$/, 'the head and the scrollport show past the conversation');
  // Only beside the column: the chip, the sheet and a chat with no widget keep the conversation as it is.
  const reach = RULES.filter((r) => /margin-right:-|overflow:visible/.test(r.body));
  assert.equal(reach.length, 3);
  assert.ok(reach.every((r) => r.sel.startsWith('.chat-page[data-widgets="column"] ')));
});

test('css: the card is a square tile: --panel with a 1px --line-2 line (it stands on the same --panel), the one large corner, one soft shadow (--shadow-widget), 288px wide and as tall as what it holds', () => {
  const card = body('.chat-widget');
  assert.match(card, /(?:^|;)background:var\(--panel\);/);
  assert.match(card, /(?:^|;)color:var\(--ink\);/);
  assert.match(card, /(?:^|;)border:1px solid var\(--line-2\);/, 'the line draws the card on a ground of its own colour');
  assert.doesNotMatch(card, /outline/);
  assert.match(card, /(?:^|;)box-shadow:var\(--shadow-widget\);/, 'the cards\' soft shadow (the owner\'s call, 2026-12-10)');
  assert.match(card, /(?:^|;)border-radius:var\(--r-widget\);/, 'the one large corner (28px)');
  assert.doesNotMatch(card, /(?:^|;)(?:min-height|height|max-height):/, 'no floor and no fixed height: as tall as what it holds');
  assert.match(card, /(?:^|;)margin:0 9px;/, 'a loose card is as wide as one inside a run group');
  assert.match(card, /(?:^|;)padding:14px 18px;/, 'every widget card, folded or not, docked or loose');
  assert.match(card, /(?:^|;)box-sizing:border-box;/);
  assert.match(card, /(?:^|;)display:flex;/);
  assert.match(card, /(?:^|;)flex-direction:column;/);
  assert.match(card, /(?:^|;)flex:none;/, 'the column scrolls; a card never shrinks');
  // 306px of column less the two 9px margins.
  const own = Number(body('.chat-widgets').match(/(?:^|;)width:(\d+)px;/)[1]);
  const side = Number(card.match(/(?:^|;)margin:0 (\d+)px;/)[1]);
  assert.equal(own - 2 * side, CARD_W);
  // Two shadows in the part: the card's own and the sheet's float. A shadow of `none` takes one away (the shared dot's
  // ring).
  const shadows = RULES.flatMap((r) => [...r.body.matchAll(/(?:^|;)\s*box-shadow\s*:\s*([^;]+)/g)].map((m) => [r.sel, m[1]]))
    .filter(([, v]) => v !== 'none');
  assert.deepEqual(shadows, [['.chat-widget', 'var(--shadow-widget)'],
    ['.chat-page[data-widgets-sheet="open"] > [data-chat-widgets][role="dialog"]', 'var(--shadow-sheet)']]);

  // The head: the card's name is its fold button, quiet, 13px / 500 on a 20px line, with the chevron; the × beside it.
  const title = body('.chat-widget-title');
  assert.match(title, /(?:^|;)font-size:var\(--fs-body\);/);
  assert.match(title, /(?:^|;)font-weight:500;/);
  assert.match(title, /(?:^|;)line-height:20px;/);
  assert.match(title, /(?:^|;)margin:0;/);
  assert.match(body('.chat-widget-fold'), /(?:^|;)color:var\(--ink-2\);/, 'the name is quiet');
  assert.match(body('.chat-widget-fold'), /(?:^|;)border:0;/);
  // C12: the name takes two lines at most. The head and the fold align to the top, so the sub-line, the chevron and the
  // × stay on its first line: the name and the sub-line on the 20px line, the 14px chevron 3px down, the × (28px)
  // 4px above and under it, so the row stays 20px.
  twoLines('.chat-widget-name');
  assert.match(body('.chat-widget-head'), /(?:^|;)align-items:flex-start;/);
  assert.match(body('.chat-widget-head'), /(?:^|;)gap:8px;/);
  assert.doesNotMatch(body('.chat-widget-head'), /min-height|align-items:center/, 'no floor: the 20px line sets the row');
  const fold = body('.chat-widget-fold');
  assert.match(fold, /(?:^|;)align-items:flex-start;/);
  assert.match(fold, /(?:^|;)min-height:20px;/);
  assert.match(fold, /(?:^|;)gap:6px;/);
  assert.doesNotMatch(fold, /align-items:center/);
  const name = body('.chat-widget-name');
  assert.match(name, /(?:^|;)flex:1 1 auto;/, 'the name takes the row; the sub-line and the chevron stand at its right');
  assert.doesNotMatch(name, /margin-top/);
  const sub = body('.chat-widget-sub');
  assert.match(sub, /(?:^|;)font-size:var\(--fs-meta\);/);
  assert.match(sub, /(?:^|;)font-weight:500;/);
  assert.match(sub, /(?:^|;)line-height:20px;/);
  assert.match(sub, /(?:^|;)margin:0;/);
  assert.match(sub, /(?:^|;)color:var\(--ink-2\);/);
  assert.match(sub, /(?:^|;)font-variant-numeric:tabular-nums;/, 'the count does not jump as it grows');
  assert.match(body('.chat-widget-chev'), /(?:^|;)color:var\(--cwg-ink-3\);/);
  assert.match(body('.chat-widget-chev'), /(?:^|;)margin-top:3px;/);
  assert.match(body('.chat-widget-hide'), /(?:^|;)margin:-4px -8px -4px 0;/, 'its 28px hit area, 20px in the head\'s row');
  // On a touch screen the × is 40px (32px in the row): the name comes 6px down, centred on it.
  assert.match(body('.chat-widget-head:has(> .chat-widget-hide) > .chat-widget-title', '@media (pointer:coarse)'), /^margin-top:6px;?$/);
  assert.match(body('.chat-widget-hide'), /(?:^|;)opacity:0;/, 'the × shows on hover and focus');
  assert.match(body('.chat-widget:hover .chat-widget-hide,.chat-widget-hide:focus-visible'), /^opacity:1;?$/);
  assert.match(body('.chat-widget-hide', '@media (pointer:coarse)'), /^opacity:1;?$/, '…and always on a touch screen');
  assert.match(body('.chat-widget-fold:focus-visible'), /outline:2px solid var\(--ink\);/);

  // Folded: the head alone (the name in ink, 600, on the 20px line), the chevron turned; the card's own padding.
  assert.equal(RULES.some((r) => /^\.chat-widget\[data-folded\](?:\[data-btns\])?$/.test(r.sel)), false, 'a folded card keeps the card\'s padding');
  const foldedName = body('.chat-widget[data-folded] .chat-widget-fold');
  assert.match(foldedName, /(?:^|;)font-weight:600;/);
  assert.match(foldedName, /(?:^|;)color:var\(--ink\);/);
  assert.match(foldedName, /(?:^|;)line-height:20px;/);
  assert.equal(RULES.some((r) => r.sel.startsWith('.chat-widget[data-folded] :is(')), false, 'the folded line needs no offset');
  assert.match(body(':is(.chat-widget,.chat-run-card)[data-folded] :is(.chat-widget-chev,.chat-run-chev)'), /^transform:rotate\(-90deg\);?$/);
});

test('css: no heights: no card rule sets a floor, none reads data-size, the tokens are gone', () => {
  for (const css of [part, readFileSync('ui/public/chat/chat-run-cards.css', 'utf8')]) {
    const rules = cssRules(css);
    assert.deepEqual(rules.filter((r) => r.sel.includes('[data-size=')).map((r) => r.sel), [], 'no rule reads data-size');
    // A card's own rule, or one that keys it on an attribute or a state, sets no floor. The folded run's 50px pill is the
    // one floor on a card, and it is a row, not a height (chat-run-cards.css).
    const card = /^\.chat-(?:widget|run-card)(?:\[[^\]]*\]|:not\([^)]*\))*$/;
    const floors = rules.filter((r) => r.sel.split(',').some((x) => card.test(x.trim())) && /(?:^|;)min-height:/.test(r.body)).map((r) => r.sel);
    assert.deepEqual(floors, [], 'no floor on a card');
  }
  assert.doesNotMatch(noComments(style), /--h-widget-/, 'no height token in the stylesheet');
});

test('css: the rows: a 20px mark, the text on two lines at most, the end word; the row at work is 600, a row still to do is quiet', () => {
  const row = body('.chat-widget-row');
  assert.match(row, /(?:^|;)display:flex;/);
  // C12: aligned to the text's first line: the 18px line 5px down in 28px (11px in a 40px button row on a touch
  // screen), the 20px mark 1px above it (an 18px child mark on it), the end word and its chevron on the line itself.
  assert.match(row, /(?:^|;)align-items:flex-start;/);
  assert.doesNotMatch(row, /align-items:center/);
  assert.match(row, /(?:^|;)padding:5px 0;/);
  assert.match(row, /(?:^|;)line-height:18px;/);
  assert.match(row, /(?:^|;)min-height:28px;/);
  assert.match(body('.chat-widget-row:not([data-piece]) > .chat-widget-mark'), /^margin-top:-1px;?$/);
  assert.match(body('.chat-widget-row.is-child:not([data-piece]) > .chat-widget-mark'), /^margin-top:0;?$/);
  assert.match(body('button.chat-widget-row', '@media (pointer:coarse)'), /(?:^|;)padding-top:11px;/);
  const end = body('.chat-widget-end');
  assert.doesNotMatch(end, /margin-top/, 'the end word is on the 18px line');
  assert.match(end, /(?:^|;)min-height:18px;/, 'the line\'s height with no word too');
  assert.match(end, /(?:^|;)align-items:flex-start;/);
  assert.match(body('.chat-widget-end > .ic'), /(?:^|;)margin-top:2px;/, 'the 14px chevron on the 18px line');
  // A row with a picture is a grid and stays as it was: its parts centred on its line, the mark with no offset.
  assert.match(body('.chat-widget-row[data-piece]'), /(?:^|;)align-items:center;/);
  assert.match(row, /(?:^|;)gap:10px;/);
  assert.match(row, /(?:^|;)font-size:var\(--fs-body\);/);
  assert.match(row, /(?:^|;)font-weight:500;/);
  assert.match(row, /(?:^|;)color:var\(--ink\);/);
  const rows = body('.chat-widget-rows');
  assert.match(rows, /(?:^|;)margin:6px 0 0;/);
  assert.doesNotMatch(rows, /(?:^|;)flex:/, 'the rows are as tall as they are: nothing to fill');
  assert.match(rows, /list-style:none;/);
  const opens = body('button.chat-widget-row');
  assert.match(opens, /margin-inline:-8px;/, 'its hover reaches 8px past the text on each side');
  assert.match(opens, /(?:^|;)width:calc\(100% \+ 16px\);/);
  assert.match(opens, /padding-inline:8px;/);
  assert.match(opens, /border-radius:var\(--r-md\);/);
  assert.match(body('button.chat-widget-row', '@media (pointer:coarse)'), /min-height:40px;/);
  // The row says its mark (widget-card.mjs, data-mark), and the stylesheet reads it.
  assert.match(body('.chat-widget-row:is([data-mark="work"],[data-mark="ask"])'), /^font-weight:600;?$/, 'what happens now is bold');
  assert.match(body('.chat-widget-row:is([data-mark="wait"],[data-mark="todo"])'), /^color:var\(--cwg-ink-3\);?$/, 'what has not started is quiet');
  const child = body('.chat-widget-row.is-child');
  assert.match(child, /(?:^|;)min-height:28px;/, 'its own, over the touch screen\'s 40px');
  assert.match(child, /(?:^|;)padding-top:5px;/, 'its own, over the touch screen\'s 11px');
  assert.match(child, /(?:^|;)font-size:var\(--fs-meta\);/);
  assert.match(child, /(?:^|;)padding-left:30px;/, 'under its step\'s text: the mark\'s 20px and the 10px gap');
  assert.match(body('button.chat-widget-row.is-child'), /^padding-left:38px;?$/, '…the same place in a row that opens (its 8px reach added)');
  assert.match(body('.chat-widget-more'), /(?:^|;)padding-left:30px;/);
  assert.match(body('button.chat-widget-more'), /^padding-left:38px;?$/);
  const mark = body('.chat-widget-mark');
  assert.match(mark, /(?:^|;)width:20px;/);
  assert.match(mark, /(?:^|;)height:20px;/);
  assert.match(mark, /(?:^|;)flex:none;/);
  assert.match(mark, /(?:^|;)color:var\(--ink-2\);/, 'the file glyph\'s ink');
  assert.match(body('.chat-widget-mark:empty'), /^display:none;?$/, 'a row with no mark and no file has no mark box');
  assert.match(body('.chat-widget-row.is-child > .chat-widget-mark'), /^width:18px;height:18px;?$/);
  twoLines('.chat-widget-text');
  assert.match(end, /(?:^|;)font-size:var\(--fs-meta\);/);
  assert.match(end, /(?:^|;)color:var\(--cwg-ink-3\);/);
  assert.match(end, /(?:^|;)flex:none;/);
  // A file's name is one line that gives way in its middle: the head is cut, the tail (its last part) stays whole.
  const file = body('.chat-widget-row[data-mark="file"] > .chat-widget-text');
  assert.match(file, /(?:^|;)display:flex;/);
  assert.match(file, /(?:^|;)white-space:pre;/, 'its edge spaces kept: the two halves are flex items');
  const head = body('.chat-widget-text-head');
  for (const d of ['min-width:0', 'overflow:hidden', 'text-overflow:ellipsis']) assert.match(head, new RegExp(`(?:^|;)${d};`), d);
  assert.match(body('.chat-widget-text-tail'), /(?:^|;)flex:none;/);
  assert.ok(weight('.chat-widget-row[data-mark="file"] > .chat-widget-text') > weight('.chat-widget-text'), 'over the two-line clamp');
});

test('css: the segments: one 4px segment per row, 8px under the head, 4px apart; the count is the head\'s sub-line', () => {
  assert.equal(RULES.some((r) => /chat-widget-(?:hero|figure|num|of)\b/.test(r.sel) || r.sel.includes('[data-kind="files"]')), false, 'no figure');
  // The pieces keep the large numbers, alone.
  assert.match(body('.chat-piece-num'), /(?:^|;)font-size:var\(--fs-figure\);/);
  assert.match(body('.chat-piece-of'), /(?:^|;)font-size:var\(--fs-stat\);/);
  const segs = body('.chat-widget-segs');
  assert.match(segs, /(?:^|;)display:flex;/);
  assert.match(segs, /(?:^|;)gap:4px;/);
  assert.match(segs, /(?:^|;)margin-top:8px;/);
  const seg = body('.chat-widget-seg');
  assert.match(seg, /(?:^|;)flex:1 1 0;/, 'the segments share the card\'s width');
  assert.match(seg, /(?:^|;)height:4px;/);
  assert.match(seg, /(?:^|;)border-radius:var\(--r-pill\);/);
  assert.match(seg, /(?:^|;)background:var\(--line-2\);/, 'still to do: the track');
  assert.match(body('.chat-widget-seg[data-state="done"]'), /^background:var\(--ink\);?$/, 'done is ink');
  const work = body('.chat-widget-seg[data-state="work"]');
  assert.match(work, /(?:^|;)background:var\(--cwg-accent\);/, 'at work is the accent');
  assert.match(work, /(?:^|;)animation:chat-cell-breathe 1\.6s ease-in-out infinite;/, '…and breathes, as a cell at work does');
  assert.match(style, /@keyframes chat-cell-breathe\{/, 'the run card\'s keyframes');
  assert.match(body('.chat-widget-seg[data-state="failed"]'), /^background:var\(--cwg-mid\);?$/, 'failed is grey, never red');
  // Every state the view gives a segment (done, work, failed, todo) has a look: todo is the track itself.
  const states = RULES.map((r) => r.sel.match(/^\.chat-widget-seg\[data-state="([a-z]+)"\]$/)).filter(Boolean).map((m) => m[1]);
  assert.deepEqual(states.sort(), ['done', 'failed', 'work']);
});

test('css: every text takes a step of the type scale: the card\'s, the figure\'s and the pictures\' sizes, in tokens', () => {
  // Each rule that sets a size, the token it takes and what the token is. A new text gets a row here.
  const SIZES = [
    ['.chat-widget-title', '--fs-body', '13px'],
    ['.chat-widget-sub', '--fs-meta', '12px'],
    ['.chat-widget[data-folded] .chat-widget-fold', '--fs-body', '13px'],
    ['.chat-piece-num', '--fs-figure', '44px'],
    ['.chat-piece-of', '--fs-stat', '22px'],
    ['.chat-widget-row', '--fs-body', '13px'],
    ['.chat-widget-row.is-child', '--fs-meta', '12px'],
    ['.chat-widget-end', '--fs-meta', '12px'],
    // A written row's picture (chat/widget-pieces.mjs): the ring's count steps down as it grows, the changes are the
    // ring's size, the clock is the card's largest type and takes the figure's once its words are long.
    ['.chat-piece-ring text', '--fs-hero', '32px'],
    ['.chat-piece-ring text[data-fit="m"]', '--fs-page', '22px'],
    ['.chat-piece-ring text[data-fit="s"]', '--fs-subpage', '18px'],
    ['.chat-piece-nums', '--fs-hero', '32px'],
    ['.chat-piece-files', '--fs-caption', '11px'],
    ['.chat-piece-clock', '--fs-clock', '64px'],
    ['.chat-piece-clock[data-fit="m"]', '--fs-figure', '44px'],
    ['.chat-widgets-chip-open', '--fs-body', '13px'],
    ['.chat-widgets-chip-more', '--fs-meta', '12px'],
  ];
  for (const [sel, name, px] of SIZES) {
    assert.match(body(sel), new RegExp(`(?:^|;)font-size:var\\(${name}\\);`), sel);
    assert.equal(token(name), px, name);
  }
  const sized = RULES.filter((r) => /(?:^|;)font-size:/.test(r.body)).map((r) => r.sel);
  assert.deepEqual(sized.sort(), SIZES.map(([sel]) => sel).sort(), 'no other rule sets a size');
  // The pictures' boxes: cells 36px high with the 8px corner, the ring's 9px stroke, the changes' 16px bar.
  assert.match(body('.chat-widget-piece > .chat-cells > .chat-cell'), /^height:36px;border-radius:var\(--r-md\);?$/);
  assert.equal(token('--r-md'), '8px');
  assert.match(body('.chat-piece-ring circle'), /(?:^|;)stroke-width:9;/);
  assert.match(body('.chat-piece-bar'), /(?:^|;)height:16px;/);
  // The large numbers keep their columns as they change.
  for (const sel of ['.chat-widget-sub', '.chat-piece-num', '.chat-piece-of', '.chat-piece-ring text', '.chat-piece-nums', '.chat-piece-clock']) {
    assert.match(body(sel), /(?:^|;)font-variant-numeric:tabular-nums;/, sel);
  }
});

test('css: the marks are the shared status dot in the cards\' own look: grey, ink and the accent, 20px', () => {
  const size = body(MARKS);
  assert.match(size, /(?:^|;)width:20px;/);
  assert.match(size, /(?:^|;)height:20px;/);
  assert.match(body(`${MARKS}.has-sym > svg`), /^width:20px;height:20px;?$/);
  // Done: a grey disc with the check in ink.
  assert.match(body(`${MARKS}.is-done-check`), /^color:var\(--line-2\);?$/);
  assert.match(body(`${MARKS}.is-done-check .status-sym > g`), /^stroke:var\(--ink\);?$/);
  // Needs you: the accent disc with "?" on it.
  assert.match(body(`${MARKS}.is-amber`), /^color:var\(--cwg-accent\);?$/);
  assert.match(body(`${MARKS}.is-amber .status-sym > g`), /^stroke:var\(--cwg-on-accent\);?$/);
  // Failed: an ink disc with "!" on it.
  assert.match(body(`${MARKS}.is-red`), /^color:var\(--ink\);?$/);
  assert.match(body(`${MARKS}.is-red .status-sym > g`), /^stroke:var\(--on-ink\);?$/);
  // Working: a 9px accent dot (it pulses by the dot's own rule).
  const working = body(`${MARKS}:is(.is-peach,.is-amber:not(.has-sym))`);
  assert.match(working, /(?:^|;)width:9px;/);
  assert.match(working, /(?:^|;)height:9px;/);
  assert.match(working, /(?:^|;)color:var\(--cwg-accent\);/);
  // Waiting, and every other plain dot (a done one, a reviewed one): a 2px grey ring, whatever colour the dot had.
  const ring = body(`${MARKS}:is(.is-grey,.is-dark-grey,.is-grey-ring,.is-green,.is-violet)`);
  assert.match(ring, /(?:^|;)border:2px solid var\(--line-2\);/);
  assert.match(ring, /(?:^|;)background:none;/);
  assert.match(ring, /(?:^|;)box-shadow:none;/, 'the shared ring is a shadow: taken away for the border');
  // Not started: a 2px dashed ring.
  const todo = body(`${MARKS}.is-todo`);
  assert.match(todo, /(?:^|;)border:2px dashed var\(--cwg-mid\);/);
  assert.match(todo, /(?:^|;)background:none;/);
  // Every dot class a row's mark can carry (widget-card.mjs MARK_DOTS: done-check, peach, amber, grey-ring, red, todo)
  // has a rule here, so none keeps the shared dot's green, amber or red.
  const marked = RULES.filter((r) => r.sel.startsWith(MARKS)).map((r) => r.sel).join(' ');
  for (const cls of ['is-done-check', 'is-peach', 'is-amber', 'is-grey-ring', 'is-red', 'is-todo']) assert.ok(marked.includes(`.${cls}`), cls);
  // The size rule comes before the looks that change it (the 9px dot), all of one weight.
  assert.ok(place(`${MARKS}:is(.is-peach,.is-amber:not(.has-sym))`) > place(MARKS));
  // A child row's mark is 18px; its working dot stays the 9px one.
  assert.match(body('.chat-widget-row.is-child > .chat-widget-mark > .status-dot:not(.is-peach)'), /^width:18px;height:18px;?$/);
  assert.match(body('.chat-widget-row.is-child > .chat-widget-mark > .status-dot.has-sym > svg'), /^width:18px;height:18px;?$/);
});

test('css: the buttons are one row of 40px pills at the card\'s foot: the layout is here, the look is the library\'s pill and tones', () => {
  const row = body('.chat-widget-btns');
  assert.match(row, /(?:^|;)display:flex;/);
  assert.doesNotMatch(row, /flex-direction/, 'one row: the main button is last in it (widget-card.mjs), so it stands at the right');
  assert.match(row, /(?:^|;)gap:6px;/);
  assert.match(row, /(?:^|;)margin-top:10px;/, '10px under the rows, or under the head of a folded card');
  // The row keeps the flex ratios and nothing of the look: the pill and the tones carry it.
  assert.equal(body('.chat-widget-btns > .btn'), 'flex:1 1 0;min-width:0;', 'a long label is cut, the row never grows past the card');
  assert.equal(body('.chat-widget-btns > .btn-primary'), 'flex:1.35 1 0;', 'a little wider than the second');
  assert.ok(place('.chat-widget-btns > .btn-primary') > place('.chat-widget-btns > .btn'));
  assert.match(body('.chat-widget-btn-label'), /text-overflow:ellipsis;/);
  assert.match(body('.chat-widget-btn-label'), /(?:^|;)overflow:hidden;/);
  for (const gone of ['.chat-widget-btns > .btn:hover:not(:disabled):not([aria-disabled="true"])', '.chat-widget-btns > .btn-primary:hover:not(:disabled):not([aria-disabled="true"])',
    ':is(.chat-widget-btns,.chat-widgets-chip) > .btn[aria-disabled="true"]', ':is(.chat-widget-btns,.chat-widgets-chip) > .btn:is([data-state="starting"],[aria-busy="true"])']) {
    assert.equal(RULES.some((r) => r.sel === gone), false, `${gone} moved to the library`);
  }
  // The pill: 40px, fully round, the body size; one padding (16px, 8px gap), no other step.
  const pill = lib('.btn-pill');
  for (const d of ['height:var(--h-lg)', 'padding:0 16px', 'gap:8px', 'border-radius:var(--r-pill)', 'font-size:var(--fs-body)']) assert.match(pill, new RegExp(`(?:^|;)${d.replace(/[()]/g, '\\$&')};`), d);
  for (const gone of ['.btn-pill-snug', '.btn-pill-wide', '.btn-on-amber']) assert.equal(LIB.some((r) => r.sel.includes(gone)), false, `${gone}: one pill, no page tone`);
  assert.match(lib('.btn-pill.btn-icon'), /^width:40px;?$/);
  assert.ok(libAt('.btn-pill') > libAt('.btn-lg') && libAt('.btn-pill') < libAt('.btn-icon') && libAt('.btn-pill.btn-icon') > libAt('.btn-icon'), 'after .btn-lg, before .btn-icon; the icon square after it');
  // The tones: no border, weight 600; the soft grey and the accent. A ready accent is .btn-primary too: .btn-accent comes after it.
  assert.match(lib('.btn-soft,.btn-accent'), /^border:0;font-weight:600;?$/);
  assert.match(lib('.btn-soft'), /^background:var\(--cwg-fill\);color:var\(--ink\);?$/);
  assert.match(lib('.btn-accent'), /^background:var\(--cwg-accent\);color:var\(--cwg-on-accent\);?$/);
  assert.match(lib('.btn-soft:hover:not(:disabled)'), /^background-color:var\(--line-2\);?$/);
  assert.match(lib('.btn-accent:hover:not(:disabled)'), /^background-color:var\(--cwg-accent\);opacity:\.9;?$/);
  for (const sel of ['.btn-soft', '.btn-accent', '.btn-accent:hover:not(:disabled)']) assert.ok(libAt(sel) > libAt('.btn-danger'), `${sel} after .btn-danger`);
  assert.ok(libAt('.btn-accent') > libAt('.btn-primary') && libAt('.btn-accent:hover:not(:disabled)') > libAt('.btn-primary:hover:not(:disabled)'), 'the accent over the ink primary');

  // A button that cannot be pressed is grey, at full strength (it is not `disabled`, so nothing dims it).
  const HELD = '.btn:is(.btn-soft,.btn-accent)[aria-disabled="true"]';
  const held = lib(HELD);
  assert.match(held, /(?:^|;)background:var\(--cwg-fill\);/);
  assert.match(held, /(?:^|;)color:var\(--cwg-ink-3\);/);
  assert.match(held, /(?:^|;)opacity:1;/);
  assert.match(held, /(?:^|;)cursor:default;/);
  // Starting, or its press out: the accent's tint, in the accent's text. It is aria-disabled too: its rule comes after
  // the grey one, with the same weight, so the tint wins. The Schedules pills also set aria-busy: they are no tone.
  const STARTING = '.btn:is(.btn-soft,.btn-accent):is([data-state="starting"],[aria-busy="true"])';
  const starting = lib(STARTING);
  assert.match(starting, /(?:^|;)background:var\(--cwg-accent-bg\);/);
  assert.match(starting, /(?:^|;)color:var\(--cwg-accent-text\);/);
  assert.match(starting, /(?:^|;)opacity:1;/);
  assert.ok(libAt(STARTING) > libAt(HELD), 'the tint after the grey');
  // Waiting: its words are long, so the two buttons stand one over the other, in their own order (the main one last):
  // a reversed column would put the tab order against the order on screen. Its words are the buttons' own 13px.
  assert.equal(RULES.some((r) => r.sel === '.chat-widget-btns > .btn[data-state="waiting"]'), false, 'no size of its own');
  assert.match(body('.chat-widget-btns:has(> .btn[data-state="waiting"])'), /^flex-direction:column;?$/);
  assert.doesNotMatch(part, /flex-direction:column-reverse/, 'no reversed column in the part');
  assert.match(body('.chat-widget-btns:has(> .btn[data-state="waiting"]) > .btn'), /^flex:none;?$/);
  // The three dots: 5px, the button's own ink, breathing one after the other; still under reduced motion.
  const dots = body('.chat-widget-btn-dots');
  assert.match(dots, /(?:^|;)display:inline-flex;/);
  assert.match(dots, /(?:^|;)gap:3px;/);
  const dot = body('.chat-widget-btn-dots > span');
  assert.match(dot, /(?:^|;)width:5px;height:5px;/);
  assert.match(dot, /(?:^|;)border-radius:var\(--r-pill\);/);
  assert.match(dot, /(?:^|;)background:currentColor;/);
  assert.match(dot, /(?:^|;)animation:chat-cell-breathe 1\.6s ease-in-out infinite;/);
  assert.match(body('.chat-widget-btn-dots > span:nth-child(2)'), /^animation-delay:\.25s;?$/);
  assert.match(body('.chat-widget-btn-dots > span:nth-child(3)'), /^animation-delay:\.5s;?$/);
  assert.match(body('.chat-widget-btn-ic'), /^flex:none;?$/);
  // A folded card keeps its buttons under its head, with the card's own padding under them.
  assert.equal(RULES.some((r) => r.sel.startsWith('.chat-widget[data-folded][data-btns]')), false);
});

/** A selector's weight, in classes: each class, attribute and pseudo-class is one; `:is()`, `:not()` and `:has()` weigh
 *  as their heaviest part. Enough for the library's own selectors, which hold no id, tag or pseudo-element where it counts. */
function weight(sel) {
  let rest = sel;
  let n = 0;
  const fn = /:(?:is|not|has)\(([^()]*)\)/;
  for (let m = fn.exec(rest); m; m = fn.exec(rest)) {
    n += Math.max(...m[1].split(',').map(weight));
    rest = rest.replace(m[0], '');
  }
  return n + (rest.match(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g) || []).length;
}

test('css: a button that cannot be pressed keeps its look under the pointer: no hover rule outranks the grey and the tint', () => {
  // A held button and one whose press is out are aria-disabled, never `disabled` (Δ2), so a `:hover:not(:disabled)` rule
  // still fits them; and the pointer rests on a button that was just pressed. The rule that draws the held look, and
  // the one that draws the tint, must win over every hover rule that can fit such a button: the .btn's own, the primary's
  // and the tones'. Both are at (0,3,0), after every hover rule (a held button has no hover look at all).
  assert.equal(weight('.btn-soft'), 1);
  assert.equal(weight('.btn:is(.btn-soft,.btn-accent)[aria-disabled="true"]'), 3);
  assert.equal(weight('.a > .b:hover:not(:disabled)'), 4);
  const LOOKS = [
    '.btn:is(.btn-soft,.btn-accent)[aria-disabled="true"]',
    '.btn:is(.btn-soft,.btn-accent):is([data-state="starting"],[aria-busy="true"])',
  ];
  const hovers = LIB.filter((r) => r.media === '' && /^\.btn[\w-]*:hover/.test(r.sel) && !r.sel.includes('.confirm-modal'));
  assert.deepEqual(hovers.map((r) => r.sel), ['.btn:hover:not(:disabled)', '.btn-primary:hover:not(:disabled)', '.btn-quiet:hover:not(:disabled)',
    '.btn-danger:hover:not(:disabled)', '.btn-soft:hover:not(:disabled)', '.btn-accent:hover:not(:disabled)']);
  const lost = [];
  for (const h of hovers) {
    for (const look of LOOKS) {
      const wins = weight(look) > weight(h.sel) || (weight(look) === weight(h.sel) && libAt(look) > LIB.findIndex((r) => r.sel === h.sel && r.media === ''));
      if (!wins) lost.push(`${h.sel} {${h.body}} outranks ${look}`);
    }
  }
  assert.deepEqual(lost, []);
  // The chip's button has no hover rule of the part's own: nothing in the part draws a button's colour any more.
  assert.deepEqual(RULES.filter((r) => /^\.(?:chat-widget-btns|chat-widgets-chip) > \.btn[\w-]*:hover/.test(r.sel)).map((r) => r.sel), []);
});

test('css: a new card rises as a chat row does; reduced motion stops the rise, the segment at work and the dots', () => {
  assert.match(body('.chat-widget[data-enter]'), /^animation:wr-rise \.2s cubic-bezier\(\.2,\.7,\.3,1\) both;?$/);
  assert.match(style, /@keyframes wr-rise\{/, 'the chat rows\' keyframes');
  const still = '@media (prefers-reduced-motion:reduce)';
  assert.match(body('.chat-widget[data-enter]', still), /^animation:none;?$/);
  assert.match(body('.chat-widget-seg[data-state="work"],.chat-widget-btn-dots > span', still), /^animation:none;?$/);
  // Nothing else in the part moves: every animation has its stop.
  const moving = RULES.filter((r) => r.media === '' && /(?:^|;)animation:/.test(r.body)).map((r) => r.sel);
  assert.deepEqual(moving.sort(), ['.chat-widget-btn-dots > span', '.chat-widget-seg[data-state="work"]', '.chat-widget[data-enter]']);
});

test('css: the sheet floats with --shadow-sheet and a scrim', () => {
  const SHEET = '.chat-page[data-widgets-sheet="open"] .chat-widgets';
  const sheet = body(SHEET);
  assert.match(sheet, /(?:^|;)display:flex;/, 'the same aside, shown');
  assert.match(sheet, /(?:^|;)position:absolute;/);
  assert.match(sheet, /(?:^|;)top:0;/);
  assert.match(sheet, /(?:^|;)right:0;/, 'from the right');
  assert.match(sheet, /(?:^|;)bottom:0;/);
  assert.match(sheet, /(?:^|;)z-index:6;/, 'over the scrim, as the Chats overlay');
  // Its float sits on the aside while it is a dialog: ui-design-language's chat widgets row lets a .chat-widget* rule
  // cast the cards' own shadow only, and its A2 row lets a floating token only on a floating selector (a dialog).
  assert.match(body('.chat-page[data-widgets-sheet="open"] > [data-chat-widgets][role="dialog"]'), /^box-shadow:var\(--shadow-sheet\);?$/);
  assert.doesNotMatch(sheet, /box-shadow/);
  // Over the head: no 52px top. 7px at each side and the card's own 9px: a card is as wide in the sheet as in the column.
  assert.match(sheet, /(?:^|;)padding:16px 7px 24px;/, '24px under the last card, for its shadow, as in the column');
  assert.match(sheet, /(?:^|;)width:min\(320px,88%\);/);
  const side = Number(body('.chat-widget').match(/(?:^|;)margin:0 (\d+)px;/)[1]);
  assert.equal(320 - 2 * 7 - 2 * side, CARD_W);
  assert.doesNotMatch(sheet, /background/, 'the column\'s own ground (--panel) under the cards');
  assert.match(body('.chat-widgets-scrim'), /^display:none;?$/, 'no scrim unless the sheet is open');
  const scrim = body('.chat-page[data-widgets-sheet="open"] .chat-widgets-scrim:not([hidden])');
  assert.match(scrim, /(?:^|;)display:block;/);
  assert.match(scrim, /(?:^|;)position:absolute;/);
  assert.match(scrim, /(?:^|;)inset:0;/);
  assert.match(scrim, /(?:^|;)z-index:5;/);
  assert.match(scrim, /(?:^|;)background:var\(--scrim-soft\);/);
  // The sheet rule outranks the column's display:none and comes after the column's own rule.
  assert.ok(place(SHEET) > place('.chat-page[data-widgets="column"] .chat-widgets'));
});

test('css: the chip is one 52px pill capped at the text column, its button a 40px pill at its right', () => {
  const chip = body('.chat-widgets-chip');
  assert.match(chip, /(?:^|;)width:100%;/);
  assert.match(chip, /(?:^|;)max-width:var\(--ask-col-max\);/, 'the composer box\'s and the queue\'s cap');
  assert.match(chip, /(?:^|;)margin:0 auto 6px;/, 'centred above the queue, as the queue sits above the box');
  assert.match(chip, /(?:^|;)display:flex;/);
  assert.match(chip, /(?:^|;)min-height:52px;/);
  assert.match(chip, /(?:^|;)border-radius:var\(--r-pill\);/);
  assert.match(chip, /(?:^|;)background:var\(--panel\);/, 'a card\'s kin: the conversation\'s own ground');
  assert.match(chip, /(?:^|;)border:1px solid var\(--line-2\);/, 'and a card\'s line');
  // Its left part opens the sheet: the whole pill's height less the chip's edge, with no box of its own.
  const open = body('.chat-widgets-chip-open');
  assert.match(open, /(?:^|;)flex:1 1 auto;/);
  assert.match(open, /(?:^|;)min-width:0;/);
  assert.match(open, /(?:^|;)min-height:40px;/);
  assert.match(open, /(?:^|;)border:0;/);
  assert.match(open, /(?:^|;)border-radius:var\(--r-pill\);/);
  assert.match(open, /(?:^|;)background:none;/);
  assert.match(open, /(?:^|;)font-size:var\(--fs-body\);/);
  assert.match(body('.chat-widgets-chip-open:hover'), /^background:var\(--hover\);?$/);
  assert.match(body('.chat-widgets-chip-open:focus-visible'), /outline:2px solid var\(--ink\);/);
  const title = body('.chat-widgets-chip-title');
  assert.match(title, /(?:^|;)min-width:0;/);
  assert.match(title, /(?:^|;)text-overflow:ellipsis;/);
  assert.match(title, /(?:^|;)white-space:nowrap;/);
  assert.match(title, /(?:^|;)font-weight:600;/);
  assert.match(body('.chat-widgets-chip-more'), /(?:^|;)font-size:var\(--fs-meta\);/);
  assert.match(body('.chat-widgets-chip-more'), /(?:^|;)color:var\(--cwg-ink-3\);/);
  // Its mark is a card's mark (the same dot rules name it).
  assert.match(body('.chat-widgets-chip-mark'), /(?:^|;)width:20px;height:20px;/);
  assert.match(body('.chat-widgets-chip-mark:empty'), /^display:none;?$/);
  assert.ok(MARKS.includes('.chat-widgets-chip-mark'));
  // The first card's button: a 40px pill (.btn-pill), the accent while it is ready (the column gives it .btn-primary and
  // .btn-accent then), and the card's grey and tint while it is held or starts (the library's one held rule and one
  // starting rule): the chip is --panel, so the raised grey shows on it. The part keeps only that it does not shrink.
  assert.equal(body('.chat-widgets-chip > .btn'), 'flex:none;');
  assert.equal(RULES.some((r) => r.sel.startsWith('.chat-widgets-chip > .btn-primary') || r.sel.startsWith('.chat-widgets-chip > .btn[aria-disabled')), false, 'no look of the chip\'s own');
  assert.match(body('.chat-widgets-head'), /^display:contents;?$/, 'an empty head slot adds no gap to the head\'s row');
  // The head's icon: ink, its squares outlines until the button is pressed (the widgets show), then filled.
  assert.match(body('.chat-widgets-toggle'), /^color:var\(--ink\);?$/);
  assert.match(body('.chat-widgets-toggle[aria-pressed="true"] rect'), /^fill:currentColor;?$/);
  assert.equal(RULES.filter((r) => /(?:^|;)fill:currentColor/.test(r.body)).length, 1, 'filled only while pressed');
  // The strip rides the dock's pointer rule: a direct child of the composer.
  assert.match(style, /\.chat-dock > \.ask-composer > \*\{pointer-events:auto;\}/);
});

test('css: the space between groups is the column\'s 32px gap (a run, or a loose card: a group of one): no rule of this part names a run group', () => {
  assert.match(body('.chat-widgets'), /(?:^|;)gap:32px;/, 'between two runs, a run and a loose card, or two loose cards');
  assert.deepEqual(RULES.filter((r) => r.sel.includes('.chat-run-group')).map((r) => r.sel), [], 'inside a run, its own gap (chat-run-cards.css)');
  assert.match(style.match(/\.chat-run-group\{[^}]*\}/)[0], /[;{]gap:6px;/, 'inside a run');
  assert.match(body('.chat-widget'), /(?:^|;)margin:0 9px;/);
});

test('css: a card\'s shadow fits the room around it: no layer passes the 9px at a card\'s sides (the column clips there), the 12px over the first card, the space between two groups or the space under the last; inside a run the next card\'s halo stops at the card above', () => {
  // Top-level layers of the token: `x y blur [spread] colour`, the colour a light-dark() pair (both modes).
  const layers = [];
  let depth = 0;
  let cur = '';
  for (const ch of token('--shadow-widget')) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) { layers.push(cur.trim()); cur = ''; } else cur += ch;
  }
  layers.push(cur.trim());
  assert.equal(layers.length, 2, 'a halo around the card and a deeper layer under it');
  const col = body('.chat-widgets');
  const side = Number(body('.chat-widget').match(/(?:^|;)margin:0 (\d+)px;/)[1]);
  const gap = Number(col.match(/(?:^|;)gap:(\d+)px;/)[1]);
  const [top, bottom] = col.match(/(?:^|;)padding:(\d+)px 0 (\d+)px;/).slice(1).map(Number);
  for (const l of layers) {
    const m = l.match(/^0 (\d+)px (\d+)px(?: (-?\d+)px)? light-dark\(rgba\([\d.,]+\),rgba\([\d.,]+\)\)$/);
    assert.ok(m, `${l}: straight under the card, a colour for each mode`);
    const [y, blur, spread] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
    assert.ok(blur + spread <= side, `${l}: ${blur + spread}px at the sides, ${side}px to the column's edge`);
    assert.ok(blur + spread - y <= top, `${l}: ${blur + spread - y}px over the card, ${top}px over the first`);
    assert.ok(y + blur + spread <= gap, `${l}: ${y + blur + spread}px under the card, ${gap}px to the next run`);
    assert.ok(y + blur + spread <= bottom, `${l}: ${y + blur + spread}px under the card, ${bottom}px under the last`);
  }
  // Inside a run the gap is 6px, so most of the shadow runs under the next card: every docked card is positioned and
  // later in the tree, so it paints over the shadow of the card above (D14). Its own halo reaches up no further than the
  // 6px, to the edge of the card above. The sheet keeps the column's room under the last.
  const runs = cssRules(readFileSync('ui/public/chat/chat-run-cards.css', 'utf8'));
  assert.match(runs.find((r) => r.sel === '.chat-run-group' && r.media === '').body, /(?:^|;)gap:6px;/);
  const runGap = Number(runs.find((r) => r.sel === '.chat-run-group' && r.media === '').body.match(/(?:^|;)gap:(\d+)px;/)[1]);
  for (const l of layers) {
    const [y, blur, spread] = l.match(/^0 (\d+)px (\d+)px(?: (-?\d+)px)? /).slice(1).map((v) => Number(v || 0));
    assert.ok(blur + spread - y <= runGap, `${l}: ${blur + spread - y}px over the next card, ${runGap}px to the card above`);
  }
  assert.match(runs.find((r) => r.sel === '.chat-run-group > .chat-widget' && r.media === '').body, /(?:^|;)position:relative;/);
  assert.match(body('.chat-page[data-widgets-sheet="open"] .chat-widgets'), new RegExp(`(?:^|;)padding:\\d+px \\d+px ${bottom}px;`));
});

test('css: a 1px --line-2 hairline in the middle of the 32px between two groups, as wide as the cards; none above the first shown group or below the last; decoration only', () => {
  const HOST = '.chat-widgets > :not([hidden]) ~ :not([hidden])';
  const LOOSE = '.chat-widgets > :not([hidden]) ~ .chat-widget:not([hidden])::before';
  const num = (b, prop) => {
    const m = b.match(new RegExp(`(?:^|;)${prop}:(-?\\d+)px;`));
    assert.ok(m, `${prop} in ${b}`);
    return Number(m[1]);
  };
  // The holder is the line's containing block: every shown item with a shown item before it.
  assert.match(body(HOST), /^position:relative;?$/);
  const line = body(`${HOST}::before`);
  for (const d of ["content:''", 'position:absolute', 'top:-16px', 'left:9px', 'right:9px', 'height:1px', 'background:var(--line-2)', 'pointer-events:none']) {
    assert.match(line, new RegExp(`(?:^|;)${d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`), d);
  }
  // Insets, never a width: in the sheet the column is narrower and the line follows the cards.
  assert.doesNotMatch(line, /(?:^|;)(?:width|border(?:-[a-z-]+)?|box-shadow|outline):/, 'a 1px box with a fill, as wide as its insets');
  assert.match(body(LOOSE), /^top:-17px;left:-1px;right:-1px;?$/);
  // Only these pseudo rules: the line is drawn above an item, never below one.
  const pseudo = RULES.filter((r) => /::?(?:before|after)\b/.test(r.sel)).map((r) => r.sel);
  assert.deepEqual(pseudo, [`${HOST}::before`, LOOSE]);
  // The geometry, from the column's gap, the run group's side padding and the card's line.
  const gap = num(body('.chat-widgets'), 'gap');
  const runs = cssRules(readFileSync('ui/public/chat/chat-run-cards.css', 'utf8'));
  const pad = Number(runs.find((r) => r.sel === '.chat-run-group' && r.media === '').body.match(/(?:^|;)padding:0 (\d+)px;/)[1]);
  const border = Number(body('.chat-widget').match(/(?:^|;)border:(\d+)px solid /)[1]);
  const h = num(line, 'height');
  assert.equal(h, 1);
  // A run group has no border: its padding box is its border box, so the insets are its side padding (the cards' edges).
  assert.equal(num(line, 'left'), pad);
  assert.equal(num(line, 'right'), pad);
  // A loose card's padding box is 1px inside its line: the line runs from its outer edge to its outer edge.
  assert.equal(num(body(LOOSE), 'left'), -border);
  assert.equal(num(body(LOOSE), 'right'), -border);
  const above = { group: gap + num(line, 'top'), card: gap + num(body(LOOSE), 'top') + border };
  const below = { group: -num(line, 'top') - h, card: -(num(body(LOOSE), 'top') + border) - h };
  assert.deepEqual(above, { group: 16, card: 16 }, '16px under the item above');
  assert.deepEqual(below, { group: 15, card: 15 }, '15px over its own item');
  assert.ok(Math.abs(above.group - below.group) <= 1, 'centred in the gap, to within the 1px line');
  // Which items hold a line (H) and which take the loose card's numbers (L), with hidden items: the selectors are the
  // part's own rules', read above.
  const H = pseudo[0].replace(/::before$/, '');
  const L = pseudo[1].replace(/::before$/, '');
  const { window } = new JSDOM('<!doctype html><body></body>');
  const doc = window.document;
  const column = (kids) => {
    const aside = doc.createElement('aside');
    aside.className = 'chat-widgets';
    for (const k of kids) {
      const el = doc.createElement(k.startsWith('group') ? 'div' : 'section');
      el.className = k.startsWith('group') ? 'chat-run-group' : 'chat-widget';
      if (k.endsWith('[hidden]')) el.hidden = true;
      aside.append(el);
    }
    doc.body.replaceChildren(aside);
    return [...aside.children];
  };
  const T = true, F = false;
  const TABLE = [
    [['group', 'group', 'card', 'card'], [F, T, T, T], [F, F, T, T]],
    [['group[hidden]', 'group', 'card'], [F, F, T], [F, F, T]],
    [['card[hidden]', 'card[hidden]', 'card'], [F, F, F], [F, F, F]],
    [['group', 'card[hidden]', 'card'], [F, F, T], [F, F, T]],
    [['group', 'group', 'card[hidden]'], [F, T, F], [F, F, F]],
  ];
  for (const [kids, h2, l2] of TABLE) {
    const els = column(kids);
    assert.deepEqual(els.map((e) => e.matches(H)), h2, `${kids.join(', ')}: the holders`);
    assert.deepEqual(els.map((e) => e.matches(L)), l2, `${kids.join(', ')}: the loose cards' lines`);
  }
  window.close();
});
