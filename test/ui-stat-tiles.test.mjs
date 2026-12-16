// test/ui-stat-tiles.test.mjs — R-arch-3: the stat tiles (`div.rd-stats > div > b + span`) in their module,
// ui/public/stat-tiles.mjs, drawn by the feature page's Overview card (ui/public/shape/overview-card.mjs). The module
// draws into the document it is given. The run pages draw no tiles (run page restyle run 06: the Progress card's
// numerals, ui/public/run-overview.mjs).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';

// Loaded per test, so a missing module fails each test by name instead of the whole file at once.
const load = () => import('../ui/public/stat-tiles.mjs');

const trackDom = useDomRelease(afterEach);
/** A document that is NOT the global one: this file sets no global `document`. */
const newDoc = () => trackDom(new JSDOM('<!doctype html><body></body>')).window.document;

// ── statTiles ─────────────────────────────────────────────────────────────────────────────────────────────────────
test('statTiles: no tile, no row', async () => {
  const { statTiles } = await load();
  assert.equal(statTiles(newDoc(), []), null);
});

test('statTiles: one div > b + span per tile, in order, and data-n the count, in the given document', async () => {
  const { statTiles } = await load();
  const doc = newDoc();
  const row = statTiles(doc, [{ value: '3 of 5', label: 'runs done' }, { value: '$11.50', label: 'cost' }]);
  assert.equal(row.ownerDocument, doc);
  assert.equal(row.outerHTML,
    '<div class="rd-stats" data-n="2"><div><b>3 of 5</b><span>runs done</span></div><div><b>$11.50</b><span>cost</span></div></div>');
});

test('statTiles: cls lands on the b, title on the tile, href wraps the b in a.rd-stat-link', async () => {
  const { statTiles } = await load();
  const row = statTiles(newDoc(), [{ value: '1m 0s', label: 'time', cls: 'run-time', title: 'The tip', href: '#running/r1/details/diff' }]);
  assert.equal(row.outerHTML, '<div class="rd-stats" data-n="1"><div title="The tip">'
    + '<a class="rd-stat-link" href="#running/r1/details/diff"><b class="run-time">1m 0s</b></a><span>time</span></div></div>');
});

test('statTiles: an empty cls, title or href adds nothing; a value is text, never markup', async () => {
  const { statTiles } = await load();
  const row = statTiles(newDoc(), [{ value: '<i>1</i>', label: '<b>x</b>', cls: '', title: '', href: '' }]);
  assert.equal(row.querySelector('i, a, [class]:not(.rd-stats), [title]'), null);
  assert.equal(row.querySelector('div > b').textContent, '<i>1</i>');
  assert.equal(row.querySelector('div > span').textContent, '<b>x</b>');
});

test('statTiles: a Node value is appended into the b as given', async () => {
  const { statTiles } = await load();
  const doc = newDoc();
  const node = doc.createElement('em');
  node.textContent = '+1';
  const row = statTiles(doc, [{ value: node, label: 'files changed', cls: 'fc-tile' }]);
  assert.equal(row.querySelector('div > b.fc-tile').firstChild, node);
  assert.equal(row.querySelector('div > b.fc-tile').childNodes.length, 1);
});

// ── one builder, one host ─────────────────────────────────────────────────────────────────────────────────────────
const PUBLIC = fileURLToPath(new URL('../ui/public/', import.meta.url));
const read = (rel) => readFileSync(join(PUBLIC, rel), 'utf8');
const sources = (dir = PUBLIC) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.isDirectory()) return e.name === 'vendor' ? [] : sources(join(dir, e.name));
  return /\.(?:m?js|html)$/.test(e.name) ? [relative(PUBLIC, join(dir, e.name)).split(sep).join('/')] : [];
});

test('R-arch-7 app.js builds no .rd-stats and imports nothing from stat-tiles.mjs (run 06: no tiles on the run pages)', () => {
  const app = read('app.js');
  // assert.ok / assert.equal, not assert.match: a miss does not print the whole file.
  assert.equal(/className\s*=\s*'rd-stats'/.test(app), false, 'app.js assigns no rd-stats class');
  assert.equal(/from\s+'\.\/stat-tiles\.mjs'/.test(app), false, 'app.js imports nothing from stat-tiles.mjs');
});

test('R-arch-8 only stat-tiles.mjs gives an element the class rd-stats', () => {
  // A quoted `rd-stats` class token or a class attribute; the selector `.rd-stats` does not count.
  const assigns = /(['"`])rd-stats(?=\1|\s)|class=\\?["']rd-stats/;
  assert.deepEqual(sources().filter((f) => assigns.test(read(f))), ['stat-tiles.mjs']);
});

