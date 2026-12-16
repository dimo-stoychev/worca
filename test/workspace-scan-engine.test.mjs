// test/workspace-scan-engine.test.mjs — which engine a scan runs on (scanEngineFor) and whether a stored pick fits it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanEngineFor, scanPickUsable } from '../src/core/workspace-scan-engine.mjs';

const dflt = () => 'claude';
const pick = (engine) => ({ ...(engine ? { engine } : {}), scanModel: 'm' });

test('scanEngineFor: body, then body.models, then the workspace pick, then Settings, then the default; legacy picks do not choose', () => {
  const ctx = { workspace: { scanModels: pick('codex') }, settingsPick: pick('gemini'), runEngineDefault: dflt };
  assert.deepEqual(scanEngineFor({ engine: 'codex', models: pick('gemini') }, ctx), { engine: 'codex' });
  assert.deepEqual(scanEngineFor({ models: pick('gemini') }, ctx), { engine: 'gemini' });
  assert.deepEqual(scanEngineFor({}, ctx), { engine: 'codex' });
  assert.deepEqual(scanEngineFor({}, { ...ctx, workspace: { scanModels: pick(null) } }), { engine: 'gemini' });
  assert.deepEqual(scanEngineFor({}, { ...ctx, workspace: null, settingsPick: pick(null) }), { engine: 'claude' });
  assert.deepEqual(scanEngineFor({}, { runEngineDefault: () => 'codex' }), { engine: 'codex' });
});

test('scanEngineFor: a non-string, unknown or mock engine is an error', () => {
  const ctx = { runEngineDefault: dflt };
  assert.match(scanEngineFor({ engine: 7 }, ctx).error, /engine must be a string/);
  assert.match(scanEngineFor({ engine: 'codx' }, ctx).error, /codx/);
  assert.ok(scanEngineFor({ engine: 'mock' }, ctx).error);
});

test('scanPickUsable: only a pick of this engine the catalog still accepts; no catalog condemns nothing', () => {
  const catalog = [{ id: 'm', harnesses: ['codex'], efforts: ['low'] }];
  assert.equal(scanPickUsable({ ...pick('codex'), scanEffort: null, agentModel: null, agentEffort: null }, catalog, 'codex'), true);
  assert.equal(scanPickUsable(pick('codex'), catalog, 'claude'), false, 'another engine');
  assert.equal(scanPickUsable({ ...pick('codex'), scanModel: 'gone' }, catalog, 'codex'), false, 'left the catalog');
  assert.equal(scanPickUsable(pick('codex'), [], 'codex'), true);
  assert.equal(scanPickUsable(null, catalog, 'claude'), false);
});

test('a non-Claude scan under a cliDecides Everyday role resolves to a null scan model; a model role keeps it', async () => {
  const { resolveScanModels } = await import('../src/core/workspace-scan-run.mjs');
  const { scanFallbackPicks } = await import('../src/core/model-roles.mjs');
  const catalog = [{ id: 'gpt-5.5', harnesses: ['codex'], efforts: ['low', 'high'] }];
  const owners = () => ['codex'];
  const run = (roles) => resolveScanModels({ engine: 'codex', fallbacks: scanFallbackPicks('codex', { roles, owners }), models: catalog });
  const decides = run({ codex: { everyday: { cliDecides: true } } });
  assert.equal(decides.scanModel, null);
  assert.equal(decides.source, 'role');
  assert.equal(decides.engine, 'codex');
  assert.equal(run({ codex: { everyday: { model: 'gpt-5.5', effort: 'high' } } }).scanModel, 'gpt-5.5');
});
