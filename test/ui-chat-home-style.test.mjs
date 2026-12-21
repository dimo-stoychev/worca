// test/ui-chat-home-style.test.mjs — the Chat home CSS: one appended section, tokens only (no hex, no coloured left
// edges), the feature cards and tabs, the narrow container rule, the top-aligned home, the format chip's look.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const css = readStyleCss();
const BANNER = '/* ===== Chat P6: home ===== */';
const block = () => { const i = css.indexOf(BANNER); return i < 0 ? '' : css.slice(i); };

test('the Chat home styles live in ONE appended P6 section', () => {
  assert.equal(css.split(BANNER).length - 1, 1);
  assert.ok(block().length > 2000, 'the section carries the home rules');
  for (const sel of ['.chat-home-title', '.chat-feat-tabs', '.chat-feat-card', '.chat-feat-panel', '.chat-intent', '.chat-design-format']) {
    assert.ok(block().includes(`${sel}{`) || block().includes(`${sel},`) || block().includes(`${sel} `), sel);
  }
  for (const gone of ['chat-home-promo', 'chat-home-act', 'chat-run-tile', 'chat-home-tab-n', 'chat-home-wf']) assert.ok(!css.includes(gone), gone);
});

test('tokens only: no hex colour, no colour function, no coloured left-edge line anywhere in the section', () => {
  const rules = block().replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(rules, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(rules, /\brgba?\(|\bhsla?\(|(?<![-\w])(?:white|black)(?![-\w])/i);
  // The section runs to the stylesheet's end, so it holds the chat's run groups and the hairline between groups too:
  // neither draws a left edge.
  assert.doesNotMatch(rules, /border-left/);
});

test('cards: one rule, tokens, no images or gradients', () => {
  const b = block().replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(b, /\.chat-feat-card\{[^}]*border:1px solid var\(--line\);border-radius:var\(--r-md\);background:var\(--field\);/);
  assert.match(b, /\.chat-feat-card\{[^}]*min-height:88px;/);
  assert.match(b, /\.chat-feat-card:hover\{border-color:var\(--ink-3\);background:var\(--hover\);\}/);
  // A wrapping row hung from the left, each card a fifth of it: a tab with fewer than five cards leaves the room at the right.
  assert.match(b, /\n\.chat-feat-panel\{display:flex;flex-wrap:wrap;gap:12px;\}/, 'a bare .chat-feat-panel rule');
  assert.doesNotMatch(b, /\.chat-feat-panel\{[^}]*justify-content/);
  assert.match(b, /\.chat-feat-card-h\{[^}]*-webkit-line-clamp:2;overflow:hidden;min-height:2lh;/);
  assert.match(b, /\.chat-feat-head\{position:relative;padding-right:44px;box-shadow:inset 0 -1px 0 var\(--line\);\}/);
  assert.match(b, /\.chat-feat-head > \.chat-feat-tabs\{box-shadow:none;\}/);
  assert.match(b, /\.chat-feat-more\{position:absolute;right:0;top:50%;translate:0 -50%;\}/);
  assert.match(b, /\.chat-feat-card\{[^}]*flex:0 0 calc\(\(100% - 48px\) \/ 5\);/);
  assert.doesNotMatch(b, /\.chat-feat-panel\{[^}]*grid-template-columns/, 'no grid columns left');
  const wide = b.indexOf('\n.chat-feat-panel{'), narrow = b.indexOf('@container chat-feat (max-width:600px){');
  assert.ok(wide > 0 && narrow > wide, 'the wide rules come before the container block, so the narrow ones win');
  assert.ok(b.indexOf('\n.chat-feat-card{') < narrow, 'the wide card rule too');
  assert.match(b, /\.chat-feat-card-l\{[^}]*white-space:nowrap;[^}]*text-overflow:ellipsis;/);
  const feat = readFileSync(new URL('../ui/public/chat/home-features.mjs', import.meta.url), 'utf8');
  assert.match(feat, /'chat-feat-tabs tabs'/, 'the shared underline strip');
  assert.match(feat, /'chat-feat-tab tab'/, 'the shared 32px underline tab: no tab skin of its own');
  assert.doesNotMatch(b, /\.chat-feat-tab\{/);
  for (const m of b.match(/\.chat-feat[\w-]*[^{]*\{[^}]*\}/g)) assert.doesNotMatch(m, /url\(|gradient|image/, m);
});

test('the narrow container rule: two cards per row from the left, tabs scroll sideways without wrapping', () => {
  const b = block();
  assert.match(b, /\.chat-feat\{container:chat-feat \/ inline-size;/);
  const m = b.match(/@container chat-feat \(max-width:600px\)\{([\s\S]*?)\n\}/);
  assert.ok(m, 'the container rule');
  assert.match(m[1], /\.chat-feat-tabs\{[^}]*flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;/);
  assert.match(m[1], /\.chat-feat-panel\{gap:8px;\}/);
  assert.match(m[1], /\.chat-feat-card\{flex-basis:calc\(\(100% - 8px\) \/ 2\);min-height:104px;\}/);
  assert.doesNotMatch(b, /@container chat-home /);
});

test('Your designs foot: three columns placed by hand with the search at the right; narrow, one centred column', () => {
  const b = block().replace(/\/\*[\s\S]*?\*\//g, '');
  const narrowAt = b.indexOf('@container chat-feat (max-width:600px){');
  const m = b.match(/@container chat-feat \(max-width:600px\)\{([\s\S]*?)\n\}/);
  assert.ok(narrowAt > 0 && m, 'the container rule');
  // Wide rules sit above the container block: a container query adds no specificity, so the later narrow rule wins.
  const wide = (re) => { const i = b.search(re); assert.ok(i > 0 && i < narrowAt, String(re)); };
  // A hidden item is not placed, so auto-placement would move the rest left: every item names its column.
  wide(/\n\.chat-feat-foot\{display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:center;\}/);
  wide(/\n\.chat-feat-designs-btn\{grid-column:2;\}/);
  assert.doesNotMatch(b, /\.chat-feat-more,|\.chat-feat-more\{color/);
  wide(/\n\.chat-feat-find\{grid-column:3;justify-self:end;width:min\(220px,100%\);position:relative;\}/);
  wide(/\n\.chat-feat-designs-btn\{gap:8px;\}/);
  wide(/\n\.chat-feat-find > \.chat-ic\{position:absolute;[^}]*color:var\(--ink-2\);pointer-events:none;\}/);
  wide(/\n\.chat-feat-find \.dz-find\{padding-left:30px;\}/);
  wide(/\n\.chat-feat-find:has\(> \.dz-find\[hidden\]\)\{display:none;\}/);
  wide(/\n\.chat-feat-designs \.dz-designs \.dz-grid\{grid-template-columns:repeat\(5,minmax\(0,1fr\)\);gap:16px 12px;\}/);
  // The list has no cap or margin of its own to undo: design.css's `.dz-designs` sets only its width.
  assert.deepEqual(css.replace(/\/\*[\s\S]*?\*\//g, '').match(/(?<![\w-])\.dz-designs\{[^}]*\}/g), ['.dz-designs{width:100%;}']);
  wide(/\n\.chat-feat-designs \.dz-lib-foot\{margin-top:0;\}/);
  assert.match(m[1], /\.chat-feat-foot\{display:flex;flex-direction:column;align-items:center;gap:8px;\}/);
  assert.match(m[1], /\.chat-feat-find\{align-self:stretch;width:auto;\}/);
  assert.match(m[1], /\.chat-feat-designs \.dz-designs \.dz-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\);\}/);
  // The old Your designs link is gone: no rule of its own, no place in the focus-ring list.
  assert.doesNotMatch(b, /\.chat-feat-designs(?:\{|:hover|:focus-visible)/);
  assert.doesNotMatch(b, /:is\([^)]*\.chat-feat-designs[,)]/);
  assert.doesNotMatch(b, /\.chat-feat-foot\{display:flex;justify-content:center;\}/);
});

test('the home is top-aligned: no centring rule anywhere', () => {
  assert.doesNotMatch(css, /is-centred/);
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) || [];
  const home = rules.filter((r) => r.slice(0, r.indexOf('{')).split(',').some((sel) => /\.chat-home(?![-\w])/.test(sel)));
  assert.ok(home.length > 3, 'the home rules are read');
  for (const r of home) assert.doesNotMatch(r.slice(r.indexOf('{')), /justify-content/, r);
});

test('.chat-design-format shares the intent chip look (class beside .chat-intent, no second chip rule)', () => {
  assert.match(block(), /\.chat-design-format\{[^}]*\}/);
  assert.match(block(), /\.chat-intent\{display:inline-flex;/);
  assert.doesNotMatch(block().match(/\.chat-design-format\{[^}]*\}/)[0], /height|padding|display/);
});

test('measured in Chrome: the focus ring on the cards and tabs; the hero placeholder never wraps; no stacking context on the home', () => {
  const b = block();
  assert.match(b, /:is\(\.chat-feat-card,\.chat-intent-x,[^)]*\):focus-visible\{outline:2px solid var\(--ink\);outline-offset:2px;\}/);
  assert.match(b, /\.chat-hero-slot \.ask-input::placeholder\{white-space:nowrap;overflow:hidden;\}/);
  assert.match(b, /\n\.chat-home\{position:relative;\}\n/, 'no isolation / z-index on the home');
  assert.doesNotMatch(b.replace(/\/\*[\s\S]*?\*\//g, ''), /isolation:isolate/);
  assert.doesNotMatch(b, /\b298\b|\b76px\b/);
});

test('a flat white Chat page: .chat-page paints --panel, and no aurora is styled or built', () => {
  assert.match(css, /\.chat-page\{position:absolute;inset:0;[^}]*background:var\(--panel\);/);
  assert.doesNotMatch(css, /chat-aurora|chat-home-aurora|chatAurora/);
  const home = readFileSync(new URL('../ui/public/chat/home.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(home, /aurora/i);
});
