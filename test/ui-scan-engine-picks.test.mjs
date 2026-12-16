// test/ui-scan-engine-picks.test.mjs — the workspace scan pickers' engine rules (ui/public/scan-engine-picks.mjs): the
// Engine select's options, which engine it shows, the models an engine runs, the start model off Claude, the refusal's
// engine name, the pick a surface sends and the note line. In-process, no DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scanEngineOptions, scanEngineShown, scanModelsOn, scanStartModel, scanListEmpty, scanRefusalEngine, scanPickToSend,
  scanLabels, scanNoteText,
} from '../ui/public/scan-engine-picks.mjs';
import { ENGINE_NAMES, engineLabel, isBetaEngine } from '../src/shared/engine-switch.mjs';

const CATALOG = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['medium', 'high', 'xhigh', 'max'], harnesses: ['claude'] },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', efforts: ['medium', 'high', 'xhigh', 'max'], harnesses: ['claude'] },
  { id: 'gpt-5.5', label: 'GPT-5.5', efforts: ['low', 'medium', 'high'], harnesses: ['codex'] },
  { id: 'dual-max', label: 'Dual', efforts: ['medium', 'high', 'max'], harnesses: ['claude', 'codex'] },
  { id: 'gpt-hidden', label: 'Hidden', efforts: [], harnesses: ['codex'], hidden: true },
];
const ids = (rows) => rows.map((m) => m.id);
const read = (o = {}) => ({ engine: 'claude', scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium', ...o });

test('scanEngineOptions lists every engine; beta engines read "(beta)", Claude does not', () => {
  const opts = scanEngineOptions();
  assert.deepEqual(opts.map((o) => o.value), [...ENGINE_NAMES]);
  for (const o of opts) {
    if (isBetaEngine(o.value)) assert.match(o.label, /\(beta\)$/, o.value);
    else assert.doesNotMatch(o.label, /\(beta\)/, o.value);
  }
  assert.equal(opts.find((o) => o.value === 'claude').label, engineLabel('claude'));
});

test('scanEngineShown: the pick\'s engine, then the Settings pick\'s, then the run default; unknown names are skipped', () => {
  assert.equal(scanEngineShown({ pick: { engine: 'gemini' }, settingsPick: { engine: 'qwen' }, runEngine: 'codex' }), 'gemini');
  assert.equal(scanEngineShown({ pick: { scanModel: 'x' }, settingsPick: { engine: 'qwen' }, runEngine: 'codex' }), 'qwen');
  assert.equal(scanEngineShown({ pick: { scanModel: 'x' }, runEngine: 'codex' }), 'codex');
  assert.equal(scanEngineShown({ pick: { engine: 'bogus' }, runEngine: 'nope' }), 'claude');
  assert.equal(scanEngineShown({ pick: { engine: 'bogus' }, runEngine: 'codex' }), 'codex');
  assert.equal(scanEngineShown(), 'claude');
});

test('scanModelsOn lists the rows the engine runs, in catalog order; a hidden row only when kept', () => {
  assert.deepEqual(ids(scanModelsOn(CATALOG, 'codex')), ['gpt-5.5', 'dual-max']);
  assert.deepEqual(ids(scanModelsOn(CATALOG, 'codex', 'gpt-hidden')), ['gpt-5.5', 'dual-max', 'gpt-hidden']);
  assert.deepEqual(ids(scanModelsOn(CATALOG, 'claude')), ['claude-opus-5-5', 'claude-sonnet-5', 'dual-max']);
  assert.deepEqual(ids(scanModelsOn([...CATALOG, { id: 'proj', custom: 'project', harnesses: ['codex'] }], 'codex')), ['gpt-5.5', 'dual-max']);
  assert.deepEqual(scanModelsOn(CATALOG, 'gemini'), []);
});

test('scanStartModel: the engine\'s Everyday role, then its role default, then the first listed model, else null', () => {
  const list = scanModelsOn(CATALOG, 'codex');
  assert.equal(scanStartModel('codex', { modelRoles: { codex: { everyday: { model: 'dual-max' } } }, roleDefaults: { codex: { everyday: { model: 'gpt-5.5' } } } }, list), 'dual-max');
  assert.equal(scanStartModel('codex', { modelRoles: { codex: { everyday: { model: 'not-listed' } } }, roleDefaults: { codex: { everyday: { model: 'dual-max' } } } }, list), 'dual-max');
  assert.equal(scanStartModel('codex', { modelRoles: { codex: { everyday: { cliDecides: true } } } }, list), 'gpt-5.5');
  assert.equal(scanStartModel('gemini', { roleDefaults: { claude: { everyday: { model: 'claude-sonnet-5' } } } }, scanModelsOn(CATALOG, 'gemini')), null);
  assert.equal(scanStartModel('codex', undefined, list), 'gpt-5.5');
});

test('scanListEmpty: an empty catalog (a failed GET) is never empty; a catalog with no row for the engine is', () => {
  assert.equal(scanListEmpty([], []), false);
  assert.equal(scanListEmpty(CATALOG, scanModelsOn(CATALOG, 'gemini')), true);
  assert.equal(scanListEmpty(CATALOG, scanModelsOn(CATALOG, 'codex')), false);
});

test('scanRefusalEngine: the error\'s engine prefix, else the engine the surface sent, else null', () => {
  assert.equal(scanRefusalEngine({ error: 'engine codex: guardrail set "normal" …' }), 'codex');
  assert.equal(scanRefusalEngine({ error: 'engine codex: …' }, 'gemini'), 'codex');
  assert.equal(scanRefusalEngine({ error: 'engine bogus: …' }, 'gemini'), 'gemini');
  assert.equal(scanRefusalEngine({ error: 'something else' }, 'nope'), null);
  assert.equal(scanRefusalEngine({}), null);
});

test('scanLabels names the engine', () => {
  assert.deepEqual(scanLabels('codex'), { title: `Not scanned on ${engineLabel('codex')}`, confirmLabel: `Scan on ${engineLabel('codex')}` });
});

test('scanPickToSend: engine-free only for an untouched Claude pick with no stored engine', async (t) => {
  await t.test('Claude, untouched, no stored engine: exactly today\'s four keys', () => {
    assert.deepEqual(Object.keys(scanPickToSend({ read: read(), engineTouched: false, storedPick: { scanModel: 'x' } })), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort']);
    assert.deepEqual(scanPickToSend({ read: read(), engineTouched: false, storedPick: null }), { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' });
  });
  await t.test('Claude touched: engine claude', () => {
    assert.equal(scanPickToSend({ read: read(), engineTouched: true, storedPick: null }).engine, 'claude');
  });
  await t.test('a stored engine is kept', () => {
    assert.equal(scanPickToSend({ read: read(), engineTouched: false, storedPick: { engine: 'claude', scanModel: 'claude-sonnet-5' } }).engine, 'claude');
  });
  await t.test('codex untouched: engine codex, the agent fields null', () => {
    const out = scanPickToSend({ read: read({ engine: 'codex', scanModel: 'gpt-5.5', scanEffort: '', agentModel: '', agentEffort: '' }), engineTouched: false, storedPick: null });
    assert.deepEqual(out, { scanModel: 'gpt-5.5', scanEffort: null, agentModel: null, agentEffort: null, engine: 'codex' });
    assert.deepEqual(Object.keys(out), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort', 'engine']);
  });
  await t.test('an empty effort is null', () => {
    assert.equal(scanPickToSend({ read: read({ scanEffort: '' }), engineTouched: false, storedPick: null }).scanEffort, null);
  });
});

test('scanNoteText: the Models-page note, the off-Claude notes, nothing on Claude', () => {
  const L = engineLabel('codex');
  assert.equal(scanNoteText({ engine: 'codex', listEmpty: true, untouched: true, hasPickForEngine: false }), `No model in your catalog runs on ${L}; add one on the Models page.`);
  assert.equal(scanNoteText({ engine: 'codex', listEmpty: false, untouched: false, hasPickForEngine: false }), `Project agents run on the scan model on ${L}.`);
  assert.equal(scanNoteText({ engine: 'codex', listEmpty: false, untouched: true, hasPickForEngine: true }), `Project agents run on the scan model on ${L}.`);
  assert.equal(scanNoteText({ engine: 'codex', listEmpty: false, untouched: true, hasPickForEngine: false }),
    `Project agents run on the scan model on ${L}. Until you change a field, the scan uses ${L}'s Workspace scan setting, else your Everyday tasks role, else ${L}'s default.`);
  assert.equal(scanNoteText({ engine: 'claude', listEmpty: false, untouched: true, hasPickForEngine: false }), '');
  assert.equal(scanNoteText({ engine: 'claude', listEmpty: true, untouched: true, hasPickForEngine: false }), `No model in your catalog runs on ${engineLabel('claude')}; add one on the Models page.`);
});
