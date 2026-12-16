// The run status line's real-browser proof (run page restyle plan 1, task 4.7) is a CDP script that needs Chrome, so it
// is not part of `npm test`. This needle test pins what the script proves, so a change that drops a state, a theme, a
// width, a measure, the sandbox or the cap fails. jsdom has no layout: the names' measure, the check's fold, the glide
// against the halo, the boxes' z-order, the hover slots and the observer's target are proved there only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const FILE = new URL('../tools/verify-run-line-cdp.mjs', import.meta.url);
const source = () => {
  assert.ok(existsSync(FILE), 'tools/verify-run-line-cdp.mjs exists');
  return readFileSync(FILE, 'utf8');
};
/** The labels of the needles the source misses (a miss names what is missing instead of printing the whole script). */
const missing = (src, needles) => needles.filter(([, re]) => !re.test(src)).map(([what]) => what);

test('npm run verify:run-line runs it', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.match(pkg.scripts['verify:run-line'] || '', /tools\/verify-run-line-cdp\.mjs/);
});

test('it paints every state in light and dark, in run screens of 1150, 760, 350 and 270px, and resizes one to 700px', () => {
  const src = source();
  const states = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'asking', 'paused', 'failed', 'stopped', 'review', 'merged', 'last',
    'skip', 'also', 'chain6', 'chain11', 'long'];
  assert.deepEqual(missing(src, [
    ...states.map((s) => [`the state ${s}`, new RegExp(`['"\`]${s}['"\`]`)]),
    ['both themes', /\[\s*'light',\s*'dark'\s*\]/],
    ...[1150, 760, 350, 270, 700].map((w) => [`${w}px`, new RegExp(`\\b${w}\\b`)]),
    ['the run screen, so the narrowness is its own', /class(?:Name)?\s*=\s*'rd'|className = "rd"|\.className = 'rd'/],
    ['the Promo labels of the 11-step chain', /Promo: render/],
    ['the Nested sheet\'s labels of the 6-step chain', /Review Implementation[\s\S]*Verifier/],
  ]), []);
});

test('it measures names, checks, bubbles, the arrow\'s upright, zone heights, the glide, the halo, the hover slots and colours', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ['positions from the layout', /getBoundingClientRect/],
    ['hit tests', /elementFromPoint/],
    ['the animations', /getAnimations/],
    ['the glide by name', /rl-in-l/],
    ['the halo by name', /rl-halo/],
    ['an animation paused at its start', /currentTime\s*=\s*0/],
    ['reduced motion', /prefers-reduced-motion/],
    ['one media call for theme and motion', /Emulation\.setEmulatedMedia/],
    ['the accessibility tree', /Accessibility\.getPartialAXTree/],
    ['the group\'s name', /Run progress/],
    ['the Welcome dialog out of the way', /\/api\/onboarding/],
    ['a host made at display: none', /display\s*=\s*'none'|display:\s*none/],
    ['a glide that never replays when its run screen shows again', /a glide never replays/],
    ['a glide painted while hidden', /painted while its run screen was hidden/],
    ['colours inside a color-mix()', /color\(srgb/],
    ['the family discs and the chip exempt', /closest\(\s*'\.rl-ava, \.rl-rc'\s*\)/],
    ['the name checks', /rl-ck/],
    ['the arrow', /rl-arrow/],
  ]), []);
  // The page paints as the app will: no options, so the observer, the run screen's width and the DOM measure are proved.
  assert.equal(/textWidth/.test(src), false, 'no text widths handed in');
  assert.equal(/\.finish\(\)/.test(src), false, 'an infinite animation cannot be finished');
});

test('it runs sandboxed and leaves its evidence: a temp HOME, the mock engine, its own ports, the cap, a verdict line', () => {
  const src = source();
  assert.deepEqual(missing(src, [
    ['a temp home', /mkdtemp/],
    ['the mock engine', /WORCA_MOCK\s*=\s*'1'/],
    ['its own port', /VERIFY_PORT/],
    ['its own debugging port', /'--remote-debugging-port=0'/],
    ['the 30-minute cap', /30 \* 60 \* 1000/],
    ['"incomplete" first', /incomplete/],
    ['the shots folder', /SHOTS_DIR/],
    ['the measures', /run-line-measure\.json/],
    ['the verdict ok', /console\.log\('ok'\)/],
    ['the verdict FAIL', /FAIL \$\{/],
  ]), []);
  // It never binds the inherited PORT (the host app's).
  assert.doesNotMatch(src, /process\.env\.PORT\b/);
});
