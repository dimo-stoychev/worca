// The whole run page's real-browser proof (run page restyle 12 of 13, C14) is a CDP script that needs Chrome, so it is
// not part of `npm test`. This needle test pins what the script proves, so a change that drops a width, a host, a theme,
// a state, a check, the sandbox or its CI run fails. jsdom has no layout: the widths, the wells, the switch on the
// title's line and the overflow are proved there only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const FILE = new URL('../tools/verify-run-page-cdp.mjs', import.meta.url);
const source = () => {
  assert.ok(existsSync(FILE), 'tools/verify-run-page-cdp.mjs exists');
  return readFileSync(FILE, 'utf8');
};
/** The labels of the needles the source misses (a miss names what is missing instead of printing the whole script). */
const missing = (src, needles) => needles.filter(([, re]) => !re.test(src)).map(([what]) => what);

test('npm run verify:run-page runs it, in the house form', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['verify:run-page'], 'node --disable-warning=ExperimentalWarning tools/verify-run-page-cdp.mjs');
});

test('CI runs it in the cdp job', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /proofs: "[^"\n]*\bverify:run-page\b[^"\n]*"/);
});

test('it reads six widths on the full page (no chat panel since the chat flow\'s C14), both themes, live and finished: 24 states', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ...[320, 460, 700, 760, 960, 1280].map((w) => [`${w}px`, new RegExp(`\\b${w}\\b`)]),
    ['the full page', /name: 'page'/],
    ['the live page', /running\/\$\{runId\}/],
    ['the saved page', /history\/\$\{pkey\}\/\$\{pid\}/],
    ['both themes', /\[\s*'light',\s*'dark'\s*\]/],
    ['both states', /\[\s*'live',\s*'finished'\s*\]/],
    ['24 states', /states === 24/],
    ['one media call for theme and motion', /Emulation\.setEmulatedMedia[\s\S]*prefers-reduced-motion/],
    ['the drawn default per load', /removeItem\('worca-cc\.run\.showWorkflow'\)/],
    ['the width corrected', /fits\(w, target\)/],
  ]), []);
  for (const gone of ['chat-beside', 'chat-sheet', 'tool-tab']) assert.ok(!src.includes(gone), `no chat panel host left: ${gone}`);
});

test('it runs the seven checks on every state, and the switch once', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ...[1, 2, 3, 4, 5, 6, 7].map((n) => [`check ${n}`, new RegExp(`check\\(${n}, `)]),
    ['the header in C1\'s order', /'rd-resume-split', 'hd-resume-split'/],
    ['Link remote, no remote', /Link remote/],
    ['the step view\'s 20px band', /19\.5/],
    ['the switch on the title\'s line', /switchMid/],
    ['the page errors, as run-monitor listens', /Runtime\.consoleAPICalled/],
    ['a real click on the switch', /Input\.dispatchMouseEvent/],
    ['a reload keeps it off', /Page\.reload/],
    ['the verdict', /ALL CHECKS PASSED/],
  ]), []);
});

test('it runs sandboxed: a temp HOME, the mock engine, its own ports, the project registered, no Welcome', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ['a temp home', /mkdtemp/],
    ['HOME and USERPROFILE sandboxed', /process\.env\.HOME = home; process\.env\.USERPROFILE = home;/],
    ['the mock engine', /WORCA_MOCK = '1'/],
    ['its own debugging port', /'--remote-debugging-port=0'/],
    ['no scrollbars', /'--hide-scrollbars'/],
    ['the project registered', /\/api\/projects/],
    ['its sync chip says no remote', /\/api\/sync\/projects/],
    ['the Welcome dialog out of the way', /\/api\/onboarding/],
    ['Expert', /uiLevel: 'expert'/],
    ['the shots folder', /WORCA_SHOT_DIR/],
  ]), []);
  assert.doesNotMatch(src, /process\.env\.PORT\b/, 'it never binds the inherited PORT (the host app\'s)');
});
