// test/ui-theme-fixture.test.mjs — the theme proof draws the library's own kit page (tools/kit, plan Step 3b), not a
// hand-kept fixture, so a class the proof shows is a class style.css really styles and the proof cannot rot silently.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { renderKit } from '../tools/kit/render.mjs';
import { COMPONENTS } from '../tools/kit/registry.mjs';
import { SPECIMENS } from '../tools/kit/specimens.mjs';

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const css = readStyleCss();
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
// The fragment the proof injects: no pseudo-state mirrors, they need the pane's script (tools/verify-theme-cdp.mjs).
const doc = new JSDOM(`<body>${renderKit({ components: COMPONENTS, specimens: SPECIMENS, pseudo: [] })}</body>`).window.document;
const classes = new Set([...doc.querySelectorAll('[class]')].flatMap((e) => [...e.classList]).filter((c) => !c.startsWith('kit-')));   // kit-* is tools/kit/kit.css's
const styled = (c) => new RegExp('\\.' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![-\\w])').test(bare);   // .on must not pass via .online

test('the theme proof draws the kit fragment: the old kitchen-sink fixture is gone, every class the fragment uses is styled by style.css, and it covers every log level, status family and diff/syntax class', async () => {
  await checkRows([
    { name: 'the old fixture file is deleted', run: () => {
      assert.ok(!existsSync(root('test/fixtures/theme-kitchen-sink.html')), 'test/fixtures/theme-kitchen-sink.html still exists');
    } },
    { name: 'every class the kit fragment uses is styled by style.css (whole-name match)', run: () => {
      assert.ok(classes.size >= 200, `expected a rich fragment, got ${classes.size} classes`);
      const missing = [...classes].filter((c) => !styled(c));
      assert.deepEqual(missing, [], `classes with no rule in style.css: ${missing.join(' ')}`);
    } },
    { name: 'the fragment covers every log level, status family and the diff/syntax classes (as class tokens, not substrings)', run: () => {
      for (const c of ['lvl-phase', 'lvl-artifact', 'lvl-error', 'lvl-warn', 'lvl-system', 'sub-agent',
        'n-amber', 'n-grey', 'rc-sic', 'rc-status-word', 'rd-ov-chip', 'st-green', 'st-peach', 'st-red', 'st-blue', 'st-violet', 'st-amber',
        'hd-dl-add', 'hd-dl-del', 'hd-dl-hunk', 'hljs-comment', 'hljs-keyword', 'hljs-type', 'hljs-string', 'hljs-literal', 'hljs-title',
        'qpanel', 'qopt', 'sel', 'ask-md', 'ask-answer', 'results-trunc', 'rd-route', 'run-warn', 'viewer', 'info-bubble', 'chart-tip',
        'switch', 'seg', 'h-blue', 'h-green', 'h-peach', 'h-flow', 'dot', 'void', 'any', 'gdot'])
        assert.ok(classes.has(c), `fragment lacks .${c}`);
    } },
    { name: 'the proof\'s hooks are in the fragment: indeterminate box, switch reason, #ds-proof at 480px, five switches, the chips', run: () => {
      const q = (s) => doc.querySelectorAll(s).length;
      for (const s of ['#kit-indeterminate', '.switch-why', '#ds-proof td[data-label="Branch"]', '[data-kit="controls"] .menu', '[data-kit="controls"] .btn-split-menu',
        '[data-kit="controls"] .mdl-cols-pop', '[data-kit="controls"] .badge.slate', '[data-kit="controls"] .tag-chip', '[data-kit="controls"] .ps-pill',
        '[data-kit="controls"] .ask-cmd-pill', '[data-kit="controls"] .tp-tab-badge']) assert.ok(q(s) > 0, `no ${s}`);
      assert.ok(q('[data-kit="controls"] .sw-input') >= 5, 'five switch states');
      assert.ok(q('[data-kit="controls"] .sw-input[disabled]') > 0, 'a disabled switch');
      assert.match(doc.querySelector('#ds-proof').getAttribute('style'), /^width:\s*480px;?$/);
    } },
    { name: 'the proof injects renderKit in a section#theme-kitchen.card and fails a capped kitchen state', run: () => {
      const proof = readFileSync(root('tools/verify-theme-cdp.mjs'), 'utf8');
      assert.match(proof, /renderKit\(\{[^}]*pseudo: \[\]/);
      assert.match(proof, /import\(`\.\/kit\/\$\{m\}\.mjs`\)/);
      assert.match(proof, /<section id="theme-kitchen" class="card">/);
      assert.doesNotMatch(proof, /theme-kitchen-sink/);
      assert.match(proof, /let failed = cappedStates\.filter\(\(s\) => s\.startsWith\('kitchen\/'\)\)/);
    } },
  ]);
});
