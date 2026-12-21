// test/codex-catalog.test.mjs — live Codex model discovery from $CODEX_HOME/models_cache.json + static fallback.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseCodexModelsCache, readCodexModelsCache, codexBuiltinModels, isCodexBuiltinId, codexModelLabel,
  CODEX_BUILTIN_MODELS, CODEX_CACHE_STALE_MS, _resetCodexCatalogCacheForTests,
} from '../src/core/codex-catalog.mjs';
import { listModels, engineOfModel, enginesOfModel, catalogHasModel } from '../src/core/config.mjs';
import { CODEX_DEFAULT_MODEL } from '../src/core/list-prices.mjs';
import { roleDefaultsPayload } from '../src/core/role-defaults.mjs';
import { resolveRoleModel } from '../src/core/model-roles.mjs';
import { createAskModels } from '../src/core/ask/models.mjs';
import { modelFacts } from '../src/core/model-tiers.mjs';
import { estimateCodexCostUsd, codexModelPriced } from '../src/core/engines/codex.mjs';
import { openaiListRates } from '../src/core/engines/chat-descriptor.mjs';
import { CODEX_DEFAULT_EFFORTS } from '../src/core/model-env.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const dirs = [];
const prev = { CODEX_HOME: process.env.CODEX_HOME };
let codexHome;

beforeEach(() => {
  codexHome = tmpDir('worca-codex-cache-');
  dirs.push(codexHome);
  delete process.env.CODEX_HOME;
  _resetCodexCatalogCacheForTests();
});

after(() => {
  _resetCodexCatalogCacheForTests();
  if (prev.CODEX_HOME === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = prev.CODEX_HOME;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('parseCodexModelsCache filters visibility, orders by priority, and keeps per-model supported efforts', () => {
  const rows = parseCodexModelsCache({
    models: [
      { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide', priority: 0 },
      {
        slug: 'gpt-6.2-sol',
        display_name: 'GPT-6.2-Sol',
        visibility: 'list',
        priority: 2,
        supported_reasoning_levels: [
          { effort: 'low' }, { effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }, { effort: 'max' }, { effort: 'ultra' },
          { effort: 'unknown-tier' },
        ],
      },
      {
        slug: 'gpt-6.3-astra',
        display_name: 'GPT-6.3-Astra',
        visibility: 'list',
        priority: 1,
        supported_reasoning_levels: [{ effort: 'high' }, { effort: 'xhigh' }, { effort: 'max' }],
      },
      { slug: 'gpt-no-levels', visibility: 'list', priority: 3 },
    ],
  });
  assert.deepEqual(rows.map((r) => r.id), ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-no-levels', 'gpt-hidden'], 'listed rows by priority, then hidden ones');
  assert.deepEqual(rows.map((r) => r.cacheHidden ?? false), [false, false, false, true]);
  assert.equal(rows[0].label, 'GPT-6.3-Astra');
  assert.deepEqual([...rows[0].efforts], ['high', 'xhigh', 'max']);
  assert.deepEqual([...rows[1].efforts], ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
  assert.deepEqual([...rows[2].efforts], CODEX_DEFAULT_EFFORTS, 'no levels listed: support unknown, the four defaults');
  assert.equal(parseCodexModelsCache('not-json'), null);
  assert.equal(parseCodexModelsCache({ models: [] }), null);
});

test('parseCodexModelsCache: an empty level list, or one of levels worca does not know, gives no efforts', () => {
  const rows = parseCodexModelsCache({ models: [
    { slug: 'gpt-empty', visibility: 'list', priority: 1, supported_reasoning_levels: [] },
    { slug: 'gpt-none', visibility: 'list', priority: 2, supported_reasoning_levels: [{ effort: 'none' }] },
    { slug: 'gpt-strings', visibility: 'list', priority: 3, supported_reasoning_levels: ['low', 'persistent', 'high'] },
  ] });
  assert.deepEqual(rows.map((r) => [r.id, [...r.efforts]]), [['gpt-empty', []], ['gpt-none', []], ['gpt-strings', ['low', 'high']]]);
});

test('codexBuiltinModels reads $CODEX_HOME/models_cache.json live without restart and keeps hidden fallbacks resolvable', async () => {
  // Without CODEX_HOME under node:test, falls back deterministically to static CODEX_BUILTIN_MODELS.
  assert.equal(readCodexModelsCache(), null);
  assert.deepEqual(codexBuiltinModels(), CODEX_BUILTIN_MODELS);

  const cacheFile = join(codexHome, 'models_cache.json');
  writeFileSync(cacheFile, JSON.stringify({
    models: [
      {
        slug: 'gpt-6.4-nova',
        display_name: 'GPT-6.4 Nova',
        visibility: 'list',
        priority: 1,
        context_window: 500000,
        supported_reasoning_levels: [{ effort: 'medium' }, { effort: 'high' }, { effort: 'xhigh' }, { effort: 'ultra' }],
      },
      { slug: 'gpt-5.6-terra', display_name: 'GPT-5.6 Terra', visibility: 'hide', priority: 9 },
    ],
  }));
  process.env.CODEX_HOME = codexHome;

  const builtIns = codexBuiltinModels();
  assert.equal(builtIns[0].id, 'gpt-6.4-nova');
  assert.equal(builtIns[0].label, 'GPT-6.4 Nova');
  assert.equal(builtIns[0].contextWindow, 500000);
  assert.deepEqual([...builtIns[0].efforts], ['medium', 'high', 'xhigh', 'ultra']);
  assert.equal(builtIns[0].cacheHidden, undefined);
  assert.equal(isCodexBuiltinId('gpt-6.4-nova'), true);
  assert.equal(engineOfModel('gpt-6.4-nova'), 'codex');
  assert.equal(catalogHasModel('gpt-6.4-nova', { engine: 'codex' }), true);

  // Hidden/omitted CODEX_PRICES model stays resolvable for old pins, but is hidden in composed catalog pickers.
  const catalog = await listModels('');
  const nova = catalog.find((m) => m.id === 'gpt-6.4-nova');
  const legacy = catalog.find((m) => m.id === 'gpt-5.6-terra');
  assert.equal(nova?.hidden, undefined);
  assert.equal(nova?.capabilities?.maxPromptTokens, 500000);
  assert.equal(modelFacts([nova])[0].context, 500000);
  assert.equal(legacy?.hidden, true);
  assert.equal(engineOfModel('gpt-5.6-terra'), 'codex');

  // Updating models_cache.json on disk is picked up on the next read without restart.
  const next = new Date(Date.now() + 5000);
  writeFileSync(cacheFile, JSON.stringify({
    models: [
      { slug: 'gpt-6.5-orbit', display_name: 'GPT-6.5 Orbit', visibility: 'list', priority: 1, supported_reasoning_levels: [{ effort: 'high' }] },
    ],
  }));
  utimesSync(cacheFile, next, next);
  assert.equal(codexBuiltinModels()[0].id, 'gpt-6.5-orbit');
});

const DAY = 24 * 60 * 60 * 1000;
const writeCache = (doc) => {
  writeFileSync(join(codexHome, 'models_cache.json'), JSON.stringify(doc));
  process.env.CODEX_HOME = codexHome;
  _resetCodexCatalogCacheForTests();
};
const rowOf = (id, opts) => codexBuiltinModels(opts).find((m) => m.id === id) || null;
const listed = (slug, priority) => ({ slug, visibility: 'list', priority });
const hidden = (slug, priority) => ({ slug, visibility: 'hide', priority });
// The chat's catalog with Codex on and nothing spawned (ask/models.mjs pickDefault is the code under test).
const askModels = () => createAskModels({ codexAvailable: () => true, copilotAvailable: () => false, warmAuth: async () => {}, notInstalled: () => null });

test('parseCodexModelsCache: a document that lists no model is no cache', () => {
  assert.equal(parseCodexModelsCache({ models: [hidden('gpt-5.6-sol', 1), hidden('codex-auto-review', 2)] }), null);
  const rows = parseCodexModelsCache({ models: [hidden('gpt-x', 1), listed('GPT-X', 2), listed('gpt-y', 3)] });
  assert.deepEqual(rows.map((r) => [r.id, r.cacheHidden ?? false]), [['GPT-X', false], ['gpt-y', false]], 'one row per id, a listed row wins');
});

test('codexBuiltinModels never hides a model Worca runs by default, wherever the cache puts it (finding 8)', () => {
  const dflt = roleDefaultsPayload().codex;
  assert.deepEqual([CODEX_DEFAULT_MODEL, dflt.deep.model, dflt.everyday.model, dflt.quick.model], ['gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-6.2-sol', 'gpt-6-luna']);
  // An older CLI's list: premium first, the old default, no gpt-6.2-sol; the Deep default marked hidden.
  writeCache({ models: [listed('gpt-6.3-astra', 1), listed('gpt-6.1-sol', 2), hidden('gpt-5.6-sol', 3), hidden('gpt-5.6-terra', 4)] });
  for (const id of ['gpt-6.2-sol', 'gpt-5.6-sol', 'gpt-6-luna']) assert.equal(rowOf(id)?.cacheHidden, undefined, `${id} is a Worca default: never hidden`);
  assert.equal(rowOf('gpt-5.6-terra').cacheHidden, true, 'a model the cache hides stays hidden');
  assert.equal(rowOf('gpt-5.5').cacheHidden, true, 'a fresh cache that leaves a non-default built-in out hides it');
  assert.deepEqual(codexBuiltinModels().slice(0, 2).map((m) => m.id), ['gpt-6.3-astra', 'gpt-6.1-sol'], "the cache's order leads");
});

test("a new Codex chat starts on Worca's default, not on the cache's first model, when the cache leaves the default out (finding 8)", async () => {
  writeCache({ models: [listed('gpt-6.3-astra', 1), listed('gpt-6.1-sol', 2)] });
  const catalog = await listModels('');
  assert.equal(catalog.find((m) => m.id === 'gpt-6.2-sol')?.hidden, undefined);
  assert.equal(catalog.find((m) => m.id === 'gpt-5.5')?.hidden, true);
  assert.equal((await askModels().askCatalog()).defaults.codex.model, 'gpt-6.2-sol');
});

test('a cache-only model the cache hides stays a hidden row that resolves (finding 9)', async () => {
  const roles = { codex: { deep: { model: 'gpt-6.4-nova' } } };
  const owners = (id) => enginesOfModel(id);
  writeCache({ models: [listed('gpt-6.2-sol', 1), listed('gpt-6.4-nova', 2)] });
  assert.equal(resolveRoleModel('codex', 'deep', { roles, owners })?.model, 'gpt-6.4-nova');
  writeCache({ models: [listed('gpt-6.2-sol', 1), hidden('gpt-6.4-nova', 2), hidden('gpt-5.6-terra', 3)] });
  const nova = rowOf('gpt-6.4-nova');
  assert.equal(nova?.cacheHidden, true);
  assert.deepEqual(enginesOfModel('gpt-6.4-nova'), ['codex']);
  assert.equal(isCodexBuiltinId('gpt-6.4-nova'), true);
  assert.deepEqual(resolveRoleModel('codex', 'deep', { roles, owners }), { model: 'gpt-6.4-nova', effort: undefined, role: 'deep', source: 'role' });
  assert.equal((await listModels('')).find((m) => m.id === 'gpt-6.4-nova')?.hidden, true, 'pickers leave it out');
  assert.deepEqual(await askModels().validateModelEffort('gpt-6.4-nova', 'medium', { engine: 'codex' }), { ok: true, model: 'gpt-6.4-nova', effort: 'medium' });
  assert.equal(rowOf('gpt-5.6-terra')?.cacheHidden, true, 'a hidden static model is still one row');
  assert.equal(codexBuiltinModels().filter((m) => m.id === 'gpt-5.6-terra').length, 1);
  // A model the cache stops naming at all has no source left: it leaves the catalog, and the role falls back.
  writeCache({ models: [listed('gpt-6.2-sol', 1)] });
  assert.equal(enginesOfModel('gpt-6.4-nova'), null);
  assert.equal(resolveRoleModel('codex', 'deep', { roles, owners }), null);
});

test('a stale models_cache.json still adds its models but hides nothing by leaving it out (fetched_at, else mtime)', () => {
  const doc = (fetchedAt) => ({ ...(fetchedAt === undefined ? {} : { fetched_at: fetchedAt }),
    models: [listed('gpt-6.4-nova', 1), hidden('gpt-5.6-terra', 2)] });
  const now = Date.parse('2026-12-12T12:00:00Z');
  assert.equal(CODEX_CACHE_STALE_MS, 7 * DAY);
  writeCache(doc(new Date(now - 7 * DAY).toISOString()));
  assert.equal(rowOf('gpt-5.5', { now }).cacheHidden, true, 'seven days old: fresh');
  writeCache(doc(new Date(now - 7 * DAY - 1000).toISOString()));
  assert.equal(rowOf('gpt-5.5', { now }).cacheHidden, undefined, 'older than seven days: stale');
  assert.equal(rowOf('gpt-6.4-nova', { now })?.cacheHidden, undefined, 'a stale cache still adds its listed models');
  assert.equal(rowOf('gpt-5.6-terra', { now }).cacheHidden, true, 'and still hides what it marks hidden');
  // codex writes fetched_at with microseconds.
  writeCache(doc('2026-12-12T11:59:59.216234Z'));
  assert.equal(rowOf('gpt-5.5', { now }).cacheHidden, true);
  // No (or no readable) fetched_at: the file's mtime.
  for (const fetchedAt of [undefined, 'yesterday']) {
    writeCache(doc(fetchedAt));
    const file = join(codexHome, 'models_cache.json');
    const old = new Date(now - 8 * DAY);
    utimesSync(file, old, old);
    _resetCodexCatalogCacheForTests();
    assert.equal(rowOf('gpt-5.5', { now }).cacheHidden, undefined, `fetched_at ${fetchedAt}: mtime 8 days old is stale`);
    const recent = new Date(now - DAY);
    utimesSync(file, recent, recent);
    assert.equal(rowOf('gpt-5.5', { now }).cacheHidden, true, `fetched_at ${fetchedAt}: mtime 1 day old is fresh`);
  }
});

test('codexModelLabel formats gpt-* slugs cleanly and preserves non-gpt slugs', () => {
  assert.equal(codexModelLabel('gpt-6.2-sol'), 'GPT-6.2 Sol');
  assert.equal(codexModelLabel('o4-mini'), 'o4-mini');
  assert.equal(codexModelLabel('codex-auto-review'), 'codex-auto-review');
});

test('OpenAI API list prices for GPT-6.3/6.2/6.1 models and case-insensitive pricing lookup', () => {
  assert.equal(estimateCodexCostUsd('gpt-6.3-astra', { input: 1_000_000, cached: 0, output: 1_000_000 }), 48);
  assert.equal(estimateCodexCostUsd('gpt-6.3-astra', { input: 1_000_000, cached: 1_000_000, output: 0 }), 0.4);
  assert.equal(estimateCodexCostUsd('gpt-6.2-astra', { input: 1_000_000, cached: 1_000_000, output: 0 }), 0.4);
  assert.equal(estimateCodexCostUsd('gpt-6.2-sol', { input: 1_000_000, cached: 1_000_000, output: 1_000_000 }), 10.1);
  assert.equal(estimateCodexCostUsd('gpt-6.1-terra', { input: 1_000_000, cached: 1_000_000, output: 1_000_000 }), 5.05);
  assert.equal(estimateCodexCostUsd('GPT-6.2-Sol', { input: 1_000_000, cached: 0, output: 0 }), 2);
  assert.equal(codexModelPriced('GPT-6.2-Sol'), true);
  assert.deepEqual(openaiListRates('GPT-6.1-Terra'), { input: 1, output: 5, cacheRead: 0.05 });
});
