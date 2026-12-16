// test/workspace-scan-models-engine.test.mjs
// Workspace scans on any engine: the engine-aware pick validator, the resolver's engine skip and fallbacks, the
// stored pick shape, and the finalize replace rule. The Claude rows stay in workspace-scan-models.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assertWorkspaceScanInput, setWorkspaceScanModels, settingsFile } from '../src/core/settings.mjs';
import { resolveScanModels, describeScanModels, pickEngine } from '../src/core/workspace-scan-run.mjs';
import { scanModelsPick } from '../src/core/workspaces.mjs';

let home; const prev = {};
before(async () => {
  home = await mkdtemp(join(tmpdir(), 'worca-wsscan-engine-'));
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK']) prev[k] = process.env[k];
  process.env.HOME = home; process.env.USERPROFILE = home;
  delete process.env.WORCA_HOME;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
});
after(async () => {
  for (const k of Object.keys(prev)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  await rm(home, { recursive: true, force: true });
});

const CATALOG = [
  { id: 'claude-sonnet-5', harnesses: ['claude'], efforts: ['low', 'medium', 'high'] },
  { id: 'gpt-5.5', harnesses: ['codex'], efforts: ['low', 'medium', 'high'] },
  { id: 'dual-max', harnesses: ['claude', 'codex'], efforts: ['medium', 'max'] },
  { id: 'gem-pro', harnesses: ['gemini'], efforts: [] },
];
const CODEX = { engine: 'codex', scanModel: 'gpt-5.5', scanEffort: 'high', agentModel: null, agentEffort: null };
const CLAUDE_PICK = { scanModel: 'claude-sonnet-5', scanEffort: 'low', agentModel: 'sonnet', agentEffort: 'medium' };

test('pickEngine: a pick with no engine is a legacy Claude pick', () => {
  assert.equal(pickEngine(null), 'claude');
  assert.equal(pickEngine(CLAUDE_PICK), 'claude');
  assert.equal(pickEngine(CODEX), 'codex');
});

test('validator per engine: a model the engine runs, its efforts, and agent fields that stay empty', () => {
  assert.deepEqual(assertWorkspaceScanInput({ ...CODEX, agentModel: '' }, CATALOG), CODEX);
  assert.deepEqual(assertWorkspaceScanInput({ engine: 'gemini', scanModel: 'gem-pro' }, CATALOG),
    { engine: 'gemini', scanModel: 'gem-pro', scanEffort: null, agentModel: null, agentEffort: null });
  assert.equal(assertWorkspaceScanInput({ engine: 'claude', ...CLAUDE_PICK }, CATALOG).agentModel, 'sonnet');
  assert.equal(assertWorkspaceScanInput({ ...CODEX, agentModel: 'GPT-5.5' }, CATALOG).agentModel, null, 'the scan model itself is no distinct agent model');
  const bad = (input, re, models = CATALOG) => assert.throws(() => assertWorkspaceScanInput(input, models), re);
  bad({ ...CODEX, engine: 'codx' }, /engine must be one of claude \| codex/);
  bad({ ...CODEX, engine: 'mock' }, /engine must be one of/);
  bad({ ...CODEX, engine: 42 }, /engine must be one of/);
  bad({ ...CODEX, scanModel: 'claude-sonnet-5' }, /does not run on OpenAI Codex/);
  bad({ ...CODEX, scanModel: 'dual-max', scanEffort: 'xhigh' }, /does not offer effort "xhigh" on OpenAI Codex/);
  bad({ ...CODEX, agentModel: 'sonnet' }, /project agents on OpenAI Codex run on the scan model; leave it empty/);
  bad({ ...CODEX, agentEffort: 'high' }, /agentEffort: project agents on OpenAI Codex .* leave it empty/);
  bad({ engine: 'claude', ...CLAUDE_PICK, agentModel: 'gpt-5.5' }, /agentModel must be one of sonnet \| opus \| fable/);
  bad({ ...CODEX, scanEffort: 'turbo' }, /scanEffort must be one of/, null);
  bad([], /must be \{ engine\?, scanModel/);
});

test('validator shape: a legacy Claude pick has no engine key; consent only on a non-Claude engine, only as true', () => {
  assert.deepEqual(Object.keys(assertWorkspaceScanInput(CLAUDE_PICK, CATALOG)), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort']);
  assert.equal(assertWorkspaceScanInput({ ...CODEX, allowUnguardedEngine: true }, CATALOG).allowUnguardedEngine, true);
  assert.equal('allowUnguardedEngine' in assertWorkspaceScanInput({ ...CODEX, allowUnguardedEngine: false }, CATALOG), false);
  assert.equal('allowUnguardedEngine' in assertWorkspaceScanInput({ engine: 'claude', ...CLAUDE_PICK, allowUnguardedEngine: true }, CATALOG), false);
  assert.throws(() => assertWorkspaceScanInput({ ...CODEX, allowUnguardedEngine: 'yes' }, CATALOG), /allowUnguardedEngine must be true or absent/);
});

test('Settings never stores the consent flag (D8) and keeps the engine', async () => {
  await setWorkspaceScanModels({ ...CODEX, allowUnguardedEngine: true }, { models: CATALOG });
  const onDisk = JSON.parse(await readFile(settingsFile(), 'utf8'));
  assert.deepEqual(onDisk.workspaces.scan, CODEX);
  await setWorkspaceScanModels(null);
});

test('scanModelsPick keeps engine and consent and drops resolution metadata', () => {
  assert.deepEqual(scanModelsPick({ ...CODEX, allowUnguardedEngine: true, source: 'explicit', warning: 'w', replacesPick: true, skippedPick: {}, needsModel: false }),
    { ...CODEX, allowUnguardedEngine: true });
  assert.deepEqual(Object.keys(scanModelsPick(CLAUDE_PICK)), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort']);
});

test('resolver on Claude never adds an engine the pick did not name', () => {
  assert.equal('engine' in resolveScanModels({ models: CATALOG }), false);
  assert.equal('engine' in resolveScanModels({ workspacePick: CLAUDE_PICK, models: CATALOG }), false);
  assert.equal('engine' in resolveScanModels({ explicit: CLAUDE_PICK, models: CATALOG }), false);
});

test('resolver: an explicit pick with no engine on a codex scan is checked against codex (I2)', () => {
  assert.throws(() => resolveScanModels({ engine: 'codex', models: CATALOG,
    explicit: { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' } }), /leave it empty/);
  assert.throws(() => resolveScanModels({ engine: 'codex', models: CATALOG, explicit: { scanModel: 'claude-sonnet-5', scanEffort: 'medium' } }),
    /does not run on OpenAI Codex/);
  assert.deepEqual(resolveScanModels({ engine: 'codex', models: CATALOG, explicit: { scanModel: 'gpt-5.5', scanEffort: 'high' } }),
    { ...CODEX, source: 'explicit', warning: null });
  assert.throws(() => resolveScanModels({ engine: 'claude', models: CATALOG, explicit: CODEX }), /does not match this scan's engine "claude"/);
  assert.throws(() => resolveScanModels({ engine: 'codex', models: CATALOG, explicit: { ...CODEX, engine: 'gemini' } }), /does not match this scan's engine "codex"/);
});

test('resolver: a pick of another engine is skipped without a warning and its answer replaces it', () => {
  const fb = [['role', { ...CODEX, scanEffort: null }]];
  const r = resolveScanModels({ engine: 'codex', workspacePick: CLAUDE_PICK, fallbacks: fb, models: CATALOG });
  assert.equal(r.source, 'role');
  assert.equal(r.warning, null);
  assert.equal(r.replacesPick, true);
  assert.deepEqual(r.skippedPick, CLAUDE_PICK);
  const c = resolveScanModels({ engine: 'claude', workspacePick: CODEX, models: CATALOG });
  assert.deepEqual([c.source, c.replacesPick, c.warning], ['default', true, null]);
  assert.equal('replacesPick' in resolveScanModels({ engine: 'codex', stored: CLAUDE_PICK, fallbacks: fb, models: CATALOG }), false,
    'only a skipped workspace pick is replaced');
});

test('resolver: a codex scan takes a same-engine pick, then the fallbacks in order, then asks', () => {
  const slot = ['engine-setting', { ...CODEX, scanEffort: null }];
  const role = ['role', { ...CODEX, scanModel: 'dual-max', scanEffort: 'medium' }];
  const dflt = ['engine-default', { ...CODEX, scanEffort: null }];
  const run = (o) => resolveScanModels({ engine: 'codex', models: CATALOG, ...o });
  assert.equal(run({ workspacePick: CODEX, stored: { ...CODEX, scanEffort: 'low' }, fallbacks: [slot] }).source, 'workspace');
  assert.equal(run({ stored: CODEX, fallbacks: [slot] }).source, 'settings');
  assert.equal(run({ fallbacks: [slot, role, dflt] }).source, 'engine-setting');
  assert.equal(run({ fallbacks: [role, dflt] }).source, 'role');
  assert.equal(run({ fallbacks: [dflt] }).source, 'engine-default');
  const badSlot = ['engine-setting', { ...CODEX, scanModel: 'claude-sonnet-5' }];
  assert.equal(run({ fallbacks: [badSlot, role] }).source, 'role');
  assert.deepEqual(resolveScanModels({ engine: 'gemini', fallbacks: [], models: CATALOG }), { needsModel: true, engine: 'gemini', warning: null });
  const asked = run({ fallbacks: [badSlot] });
  assert.equal(asked.needsModel, true);
  assert.match(asked.warning, /Workspace scan setting\) no longer fit.*or asks for one/);
});

test('describeScanModels: Claude text unchanged; a codex pick names the engine and the scan model for project agents', () => {
  assert.equal(describeScanModels({ scanModel: 'm', scanEffort: 'high', agentModel: 'sonnet', agentEffort: 'medium' }),
    'scan agent m · high, project agents Sonnet (everyday tasks) · medium');
  assert.equal(describeScanModels(CODEX), 'scan agent gpt-5.5 · high on OpenAI Codex, project agents on the scan model');
});
