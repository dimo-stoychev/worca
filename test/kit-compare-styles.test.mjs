// test/kit-compare-styles.test.mjs — the pure logic of tools/kit/compare-styles.mjs (npm run verify:styles): argument and
// pair parsing, the assembled sheet, which rules moved or changed, rules a browser run cannot reach, and the property diff.
// No browser: the page walk itself is exercised by running the tool with --base HEAD.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseArgs, parsePairs, assembleCss, changedSelectors, stripStates, unreachableDiff, diffMaps, onePerClassSet, formatDiffs,
  PAIR_STATES, VIEWPORTS,
} from '../tools/kit/compare-styles.mjs';

test('parseArgs: --base and --pairs take a value, anything else is refused', () => {
  assert.deepEqual(parseArgs([]), { base: null, pairs: null });
  assert.deepEqual(parseArgs(['--base', 'HEAD', '--pairs', 'p.json']), { base: 'HEAD', pairs: 'p.json' });
  assert.deepEqual(parseArgs(['--base=origin/dev']), { base: 'origin/dev', pairs: null });
  assert.throws(() => parseArgs(['--base']), /--base needs a value/);
  assert.throws(() => parseArgs(['--base', '--pairs', 'x']), /--base needs a value/);
  assert.throws(() => parseArgs(['--bogus']), /unknown argument --bogus/);
  assert.throws(() => parseArgs(['--base', '-x; rm']), /not a git ref/);   // the ref reaches git's argv
});

test('parsePairs: a list of { name, before, after } strings, names unique', () => {
  const ok = [{ name: 'a', before: '<button class="btn">x</button>', after: '<button class="btn">x</button>' }];
  assert.deepEqual(parsePairs(JSON.stringify(ok)), ok);
  assert.throws(() => parsePairs('{}'), /array/);
  assert.throws(() => parsePairs('[1]'), /pair 0/);
  assert.throws(() => parsePairs(JSON.stringify([{ name: 'a', before: '<b>' }])), /pair 0.*before and after/);
  assert.throws(() => parsePairs(JSON.stringify([ok[0], ok[0]])), /duplicate pair name "a"/);
  assert.throws(() => parsePairs('not json'), /not JSON/);
});

test('assembleCss joins the manifest css parts in order with no separator', () => {
  const files = { 'a.css': '.a{}', 'b/c.css': '.c{}' };
  assert.equal(assembleCss(JSON.stringify({ css: ['a.css', 'b/c.css'] }), (rel) => files[rel]), '.a{}.c{}');
  assert.throws(() => assembleCss('{}', () => ''), /no css parts/);
});

test('changedSelectors: a changed, added, removed or moved rule names its selectors, with pseudo states stripped', () => {
  const base = '.a{color:red}.b:hover{color:blue}.c{margin:0}.d{top:0}.e{top:1px}';
  const cur = '.a{color:green}.b:hover{color:navy}.c{margin:0}.e{top:1px}.d{top:0}.f::before{content:""}';
  const sels = changedSelectors(base, cur).sort();
  assert.deepEqual(sels, ['.a', '.b', '.d', '.e', '.f']);          // .c is untouched; .d/.e swapped order (a cascade change)
  assert.deepEqual(changedSelectors(base, base), []);
  assert.deepEqual(changedSelectors('.x,.y{a:b}', '.x,.y{a:c}').sort(), ['.x', '.y']);
});

test('stripStates drops hover, focus and pseudo-elements so the selector can be matched on a resting element', () => {
  assert.equal(stripStates('.btn:hover'), '.btn');
  assert.equal(stripStates('.a:focus-visible > .b::before'), '.a > .b');
  assert.equal(stripStates('.a:not(.b):focus-within'), '.a:not(.b)');
  assert.equal(stripStates(':hover'), '*');
});

test('unreachableDiff compares rules a browser pass cannot reach as text and order', () => {
  const head = '@media (pointer: coarse){.a{padding:4px}}@media print{.b{display:none}}@media (forced-colors: active){.c{border:1px solid}}';
  assert.deepEqual(unreachableDiff(head, head), []);
  const edited = head.replace('4px', '6px');
  assert.deepEqual(unreachableDiff(head, edited).map((d) => d.media), ['(pointer: coarse)']);
  const reordered = '@media print{.b{display:none}}@media (pointer: coarse){.a{padding:4px}}@media (forced-colors: active){.c{border:1px solid}}';
  assert.equal(unreachableDiff(head, reordered).length, 2);          // order is part of the text
  // a rule a normal pass reaches is not listed
  assert.deepEqual(unreachableDiff('.a{x:1}@media (min-width: 900px){.a{x:2}}', '.a{x:9}@media (min-width: 900px){.a{x:8}}'), []);
  // short windows count as unreachable: the tool runs at 800px tall
  assert.equal(unreachableDiff('@media (max-height: 600px){.a{x:1}}', '@media (max-height: 600px){.a{x:2}}').length, 1);
});

test('diffMaps lists every property whose value differs, and elements present on one side only', () => {
  const a = { 'body>0': { color: 'red', top: '0px' }, 'body>1': { color: 'red' } };
  assert.deepEqual(diffMaps(a, structuredClone(a)), []);
  const b = { 'body>0': { color: 'blue', top: '0px' }, 'body>2': { color: 'red' } };
  assert.deepEqual(diffMaps(a, b), [
    { key: 'body>0', prop: 'color', before: 'red', after: 'blue' },
    { key: 'body>1', prop: '(element)', before: 'present', after: 'missing' },
    { key: 'body>2', prop: '(element)', before: 'missing', after: 'present' },
  ]);
});

test('onePerClassSet keeps the first element of each distinct class set, in any class order', () => {
  const els = [{ i: 0, cls: 'btn on' }, { i: 1, cls: 'on btn' }, { i: 2, cls: 'btn' }, { i: 3, cls: '' }, { i: 4, cls: '' }];
  assert.deepEqual(onePerClassSet(els), [0, 2, 3]);
  assert.deepEqual(onePerClassSet([]), []);
});

test('formatDiffs groups by state and caps what it prints, naming how many it left out', () => {
  assert.equal(formatDiffs([], 5), 'no differences');
  const d = [{ where: 'light 1280 #new', key: 'a', prop: 'color', before: 'red', after: 'blue' },
    { where: 'light 1280 #new', key: 'b', prop: 'top', before: '0px', after: '1px' },
    { where: 'dark 390 #runs', key: 'c', prop: 'top', before: '0px', after: '2px' }];
  const out = formatDiffs(d, 2);
  assert.match(out, /light 1280 #new/);
  assert.match(out, /a color: red -> blue/);
  assert.match(out, /1 more not shown/);
  assert.ok(!/dark 390/.test(out));
});

test('the matrix: light and dark at 1280 and 390, and pairs at five states', () => {
  assert.deepEqual(VIEWPORTS.map((v) => v.width), [1280, 390]);
  assert.deepEqual(PAIR_STATES, ['rest', 'hover', 'focus', 'disabled', 'held']);
});
