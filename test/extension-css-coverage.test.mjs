// test/extension-css-coverage.test.mjs — the generated extension CSS covers the sidebar markup, the shadow variant is
// well-formed, and the extension's own CSS carries no colour literal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sidebarCss, shadowCss, hasRuleFor } from '../tools/extension-css.mjs';
import { SIDEBAR_CLASSES } from '../extension/src/sidebar/sidebar-view.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const style = readStyleCss();
test('every class the sidebar markup uses has at least one rule in the generated sidebar CSS', () => {
  const css = sidebarCss(style, readFileSync('extension/src/sidebar/sidebar.css', 'utf8'));
  for (const c of SIDEBAR_CLASSES) assert.ok(hasRuleFor(css, c), c);
});
test('the shadow variant: own layer first, tokens on :host with color-scheme, ask-chip + Pinpoint, renamed fonts, no :root', () => {
  const css = shadowCss(style, readFileSync('extension/src/content/shadow.css', 'utf8'));
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');                      // comments name both strings (review m7)
  const reset = code.indexOf('all:initial');
  const tokens = code.indexOf(':host{', reset + 1);                          // the generated token block (was :root{)
  assert.ok(reset >= 0 && tokens > reset, 'shadow.css (all:initial) comes before the generated :host token block (m1)');
  assert.match(code.slice(tokens, code.indexOf('}', tokens)), /color-scheme:\s*light dark/);
  assert.ok(css.includes(':host([data-theme="dark"])'));
  assert.ok(css.includes('.ask-chip{'));
  assert.ok(css.includes('.pp-bar'));
  assert.ok(css.includes('.wx-cap{') && css.includes('.wx-cap-box{'), 'the area capture overlay is styled');
  for (const t of ['--scrim', '--blue', '--panel', '--shadow-pop']) assert.ok(css.includes(`${t}:`), `token ${t} is defined in the shadow CSS`);
  assert.ok(!/:root/.test(css));
  assert.ok(css.includes("'Worca Poppins'"));
  assert.ok(!css.includes('@font-face'));
});
test('extension CSS has no colour literal (same rule as test/ui-theme-tokens.test.mjs)', () => {
  const RE = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![-\w])(?:white|black)(?![-\w])/gi;
  for (const f of ['extension/src/sidebar/sidebar.css', 'extension/src/content/shadow.css']) {
    // Declaration bodies only, as test/ui-theme-tokens.test.mjs does. Otherwise `#[0-9a-f]{3,8}` also matches ID
    // selectors such as `#feed`.
    const src = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const bodies = (src.match(/\{[^{}]*\}/g) || []).join('\n');
    assert.deepEqual(bodies.match(RE) || [], [], f);
  }
});

test('the sidebar\'s own CSS stays on the type and field scale (docs/design-system.md › Type, › Field)', () => {
  const own = readFileSync(new URL('../extension/src/sidebar/sidebar.css', import.meta.url), 'utf8');
  assert.doesNotMatch(own, /font-size:(?:12\.5|17)px/);
  assert.doesNotMatch(own, /\.wx-settings-row \.input\{[^}]*padding/);
});

// The app drops the composer's cost, then its whole meter, when the conversation is narrow: by the window (a phone) and
// by the conversation's own box (the column beside the widgets, a container query). A side panel is always that narrow
// and must show cost and context (sidebar.css, D14), so every such rule in the cut CSS is answered there, under the
// same condition. The e2e (composer.spec.mjs) sees a miss only at its own 400px.
test('the sidebar keeps the composer\'s meter and cost wherever the app drops them by width', () => {
  const bare = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = (css) => [...bare(css).matchAll(/@(media|container)\s*([^{]+)\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)]
    .map((m) => ({ cond: `@${m[1]} ${m[2].trim()}`, body: m[3].replace(/\s+/g, '') }));
  const own = readFileSync('extension/src/sidebar/sidebar.css', 'utf8');
  const answers = blocks(own);
  const answered = (cond, rule) => answers.some((b) => b.cond === cond && b.body.includes(rule));
  let meter = 0; let cost = 0;
  for (const b of blocks(sidebarCss(style, ''))) {
    if (b.body.includes('.chat-page.ask-composer-row>.ask-meter{display:none;}')) {
      meter += 1;
      assert.ok(answered(b.cond, '.wx-app.chat-page.ask-composer-row>.ask-meter{display:flex;}'), `the meter shows under ${b.cond}`);
    }
    if (/\.chat-page\.ask-meter-cost[^{}]*\{display:none;\}/.test(b.body)) {
      cost += 1;
      assert.ok(answered(b.cond, '.wx-app.chat-page.ask-meter-cost{display:inline;}'), `the cost shows under ${b.cond}`);
    }
  }
  assert.ok(meter >= 1 && cost >= 1, 'the app still has such rules (else this test checks nothing)');
  // The sidebar's own floor, 340px, drops the cost: it ties the answers above, so it must come after them.
  const code = bare(own);
  const floor = code.indexOf('@media (max-width:340px){ .wx-app .chat-page .ask-meter-cost{display:none;} }');
  assert.ok(floor > code.lastIndexOf('.ask-meter-cost{display:inline;}'), 'the 340px rule is the last word on the cost');
});
