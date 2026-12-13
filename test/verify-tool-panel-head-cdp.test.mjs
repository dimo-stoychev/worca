// The tool panel's header lines proof (the strip meets the top bar, each first bar the chat head) is a CDP script that
// needs Chrome, so it is not part of `npm test`. This needle test pins what the script proves, so a change that drops a
// kind, a theme, a host, a check or its CI run fails. jsdom has no layout: the lines meet only in a real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const FILE = new URL('../tools/verify-tool-panel-head-cdp.mjs', import.meta.url);
const source = () => {
  assert.ok(existsSync(FILE), 'tools/verify-tool-panel-head-cdp.mjs exists');
  return readFileSync(FILE, 'utf8');
};
/** The labels of the needles the source misses (a miss names what is missing instead of printing the whole script). */
const missing = (src, needles) => needles.filter(([, re]) => !re.test(src)).map(([what]) => what);

test('npm run verify:tool-panel-head runs it, in the house form', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['verify:tool-panel-head'], 'node --disable-warning=ExperimentalWarning tools/verify-tool-panel-head-cdp.mjs');
});

test('CI runs it in the cdp job', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /proofs: "[^"\n]*\bverify:tool-panel-head\b[^"\n]*"/);
});

test('it reads the strip and every kind\'s first bar beside a chat at 1440, in both themes, and the strip elsewhere', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ['1440px', /\b1440\b/],
    ['both themes', /\[\s*'light',\s*'dark'\s*\]/],
    ['half a pixel', /const TOL = 0\.5;/],
    ['the top bar', /box\('\.topnav'\)/],
    ['the chat head (the page host, not the dock)', /\.chat-page:not\(\[data-host="dock"\]\) \.chat-head/],
    ['the strip', /box\('\.tool-head', pane\)/],
    ['the selected tab', /\.tool-tab\[aria-selected="true"\]/],
    ['the three buttons', /\.tool-new[\s\S]*\.tool-max[\s\S]*\.term-hide/],
    ['Terminal', /kind: 'terminal'[^}]*bar: '\.term-context'/],
    ['Browser', /kind: 'browser'[^}]*bar: '\.tool-browser-bar'/],
    ['Files', /kind: 'files'[^}]*bar: '\.tool-crumbs'/],
    ['Design', /openKind\('design', '\.dz-stage-head'/],
    ['48px strip', /near\(s\.head\.h, 48\)/],
    ['strip meets the top bar', /near\(s\.head\.b, s\.top\.b\)/],
    ['first bar meets the chat head', /near\(bar\.b, s\.chatHead\.b\)/],
    ['buttons on the tab\'s centre', /near\(s\[b\]\.c, s\.tab\.c\)/],
    ['the project page', /projects\/\$\{encodeURIComponent\(key\)\}/],
    ['a live run page', /load\(`running\/\$\{runId\}`, 'light'\)/],
    ['the run page\'s first bars keep their content size', /bar\.h < 52 - 2/],
    ['no near miss of the run bar\'s line', /Math\.abs\(bar\.b - rd\.b\) > 2/],
    ['the narrow sheet', /'dark', 800\)/],
    ['the sandbox switch', /CHROME_NO_SANDBOX/],
    ['a scratch home', /WORCA_HOME: WH/],
    ['the report-only flag', /--report-only/],
  ]), []);
});
