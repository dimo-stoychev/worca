// test/graph-icon-gallery.test.mjs — the icon picker's gallery: built-in, general and custom tiles (agent-icon plan §4.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GENERAL_ICONS, buildGallery, filterGallery } from '../src/shared/graph/icon-gallery.mjs';
import { sanitizeIcon } from '../src/shared/graph/manifest.mjs';
import { SCRIPT_ICONS } from '../src/shared/graph/script-icons.mjs';

const AGENTS = fileURLToPath(new URL('../agents/', import.meta.url));
const registry = () => readdirSync(AGENTS).filter((f) => f.endsWith('.meta.json'))
  .sort().map((f) => ({ origin: 'builtin', ...JSON.parse(readFileSync(AGENTS + f, 'utf8')) }));

test('GENERAL_ICONS: unique names, sanitize-clean, paint-free, wider than the script set', () => {
  const names = GENERAL_ICONS.map((i) => i.name);
  assert.equal(new Set(names).size, names.length);
  for (const { name, svg } of GENERAL_ICONS) {
    assert.equal(sanitizeIcon(svg), svg, name);
    assert.ok(!/\b(fill|stroke|color)=/.test(svg), `${name}: colour comes from the tile`);
  }
  for (const s of SCRIPT_ICONS) assert.ok(names.includes(s.name), s.name);
  for (const n of ['rocket', 'star']) assert.ok(names.includes(n), n);
  assert.ok(GENERAL_ICONS.length >= 40);
  assert.ok(Object.isFrozen(GENERAL_ICONS) && Object.isFrozen(GENERAL_ICONS[0]));
});

test('buildGallery: every built-in icon is a tile, the shared deck icon once, ids and order and removable flags', () => {
  const agents = registry();
  const custom = [{ id: 'ci_0123456789ab', name: 'rocket', svg: '<path d="M0 0"/>', usedBy: 2 }, { id: 'ci_ba9876543210', name: 'logo', image: 'data:image/png;base64,AAAA' }];
  const g = buildGallery({ agents, custom });
  const builtin = g.filter((e) => e.kind === 'builtin');
  const distinct = new Set(agents.map((a) => a.icon).filter(Boolean));
  assert.equal(builtin.length, distinct.size);
  assert.equal(builtin.length, 35);
  for (const icon of distinct) assert.equal(builtin.filter((e) => e.svg === icon).length, 1);
  const deck = agents.find((a) => a.key === 'deckClarify');
  assert.equal(builtin.filter((e) => e.svg === deck.icon).length, 1);
  assert.ok(builtin.every((e) => e.removable === false && e.id.startsWith('agent:')));
  assert.equal(builtin[0].id, `agent:${agents[0].key}`);
  assert.equal(builtin[0].name, agents[0].displayName);

  const general = g.filter((e) => e.kind === 'general');
  assert.deepEqual(general.map((e) => e.id), GENERAL_ICONS.map((i) => `gen:${i.name}`));
  assert.ok(general.every((e) => e.removable === false));

  assert.deepEqual(g.map((e) => e.kind), [...builtin, ...general, ...g.filter((e) => e.kind === 'custom')].map((e) => e.kind));
  assert.deepEqual(g.slice(-2), [
    { id: 'ci_0123456789ab', name: 'rocket', kind: 'custom', svg: '<path d="M0 0"/>', usedBy: 2, removable: true },
    { id: 'ci_ba9876543210', name: 'logo', kind: 'custom', image: 'data:image/png;base64,AAAA', removable: true },
  ]);
});

test('buildGallery: skips non-builtin and icon-less agents, tolerates missing input', () => {
  const g = buildGallery({ agents: [
    { key: 'a', origin: 'user', icon: '<path d="M1 1"/>' }, { key: 'b', origin: 'builtin', icon: '' }, { key: 'c', origin: 'builtin', icon: '<path d="M2 2"/>' },
  ] });
  assert.deepEqual(g.filter((e) => e.kind === 'builtin').map((e) => [e.id, e.name]), [['agent:c', 'c']]);
  assert.equal(buildGallery().length, GENERAL_ICONS.length);
});

test('filterGallery: trims, ignores case, empty keeps all, same-name customs both returned', () => {
  const g = buildGallery({ agents: [], custom: [
    { id: 'ci_aaaaaaaaaaaa', name: 'Rocket', svg: '<path d="M0 0"/>' }, { id: 'ci_bbbbbbbbbbbb', name: 'Rocket', svg: '<path d="M1 1"/>' },
  ] });
  assert.equal(filterGallery(g, '').length, g.length);
  assert.equal(filterGallery(g, '   ').length, g.length);
  const hit = filterGallery(g, '  ROCKet ');
  assert.deepEqual(hit.map((e) => e.id), ['gen:rocket', 'ci_aaaaaaaaaaaa', 'ci_bbbbbbbbbbbb']);
  assert.deepEqual(filterGallery(g, 'zzzz-no'), []);
});
