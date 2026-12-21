// test/api-workspace-scan-engine.test.mjs — a Workspace scan carries an engine: the first-scan and re-scan routes,
// the guardrail consent (409 engine-refused, then 200), the 428 for an engine with no model, the stored pick reused on
// a re-scan, and PUT …/scan-models validating the pick against its engine. In-process, WORCA_MOCK=1.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { templateRepo } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { createWorkspace, readWorkspace, setWorkspaceScanPick } from '../src/core/workspaces.mjs';
import { setRunEngineSetting, writeSettingsKeys } from '../src/core/settings.mjs';

useTempHome(after);

let sandboxHome, srv, base, runs, _testing;
const prevEnv = {};
const created = [];
const JSONH = { 'Content-Type': 'application/json' };
const send = (method, p, b) => fetch(`${base}${p}`, { method, headers: JSONH, body: JSON.stringify(b ?? {}) });
const CODEX_MODEL = 'gpt-5.5';   // a builtin catalog model that runs on codex only
const CODEX_PICK = { engine: 'codex', scanModel: CODEX_MODEL, scanEffort: null, agentModel: null, agentEffort: null };
const COPILOT_MODEL = 'copilot/gpt-5.5';   // the catalog id a Copilot-only install scans on
const COPILOT_PICK = { engine: 'copilot', scanModel: COPILOT_MODEL, scanEffort: null, agentModel: null, agentEffort: null };
const repo = () => { const d = templateRepo('wse-repo', { branch: 'main', user: true, files: { 'README.md': '# hi\n' } }); created.push(d); return d; };

before(async () => {
  sandboxHome = await mkdtemp(join(tmpdir(), 'worca-cc-wse-home-'));
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_MOCK']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  ({ runs, _testing } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (runs) await stopAndSettle(runs);
  if (srv) await new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  const RM = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };
  await rm(sandboxHome, RM);
  await Promise.all(created.map((d) => rm(d, RM)));
});

const firstScan = (extra = {}) => send('POST', '/api/workspaces/scan', { name: `WSE ${Math.random().toString(36).slice(2, 8)}`, projectPaths: [repo(), repo()], ...extra });

test('a codex first scan without consent is refused at once (409 engine-refused, overridable) and creates no run', async () => {
  const before = runs.size;
  const r = await firstScan({ engine: 'codex', models: { ...CODEX_PICK, engine: undefined } });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.code, 'engine-refused');
  assert.equal(j.overridable, true);
  assert.match(j.error, /^engine codex:/);
  assert.equal(runs.size, before);
});

test('with the consent the scan starts on codex, the node pinned to the codex model and no Claude sub-agent alias', async () => {
  const r = await firstScan({ engine: 'codex', allowUnguardedEngine: true, models: { scanModel: CODEX_MODEL } });
  assert.equal(r.status, 200);
  const { runId } = await r.json();
  const o = runs.get(runId).orch;
  assert.equal(o.claude.engine, 'codex');
  assert.equal(o.opts.scanModels.engine, 'codex');
  assert.equal(o.opts.scanModels.allowUnguardedEngine, true);
  assert.equal(o.opts.scanModels.agentModel, null);
  assert.deepEqual(o._scanModelPins(), { agentPair: { model: CODEX_MODEL, effort: null }, subagentPin: null });
  await stopAndSettle(runs, (e) => e.id === runId);
});

test('a copilot first scan without consent is refused at once (409 engine-refused, overridable, engines [copilot]) and creates no run', async () => {
  const before = runs.size;
  const r = await firstScan({ engine: 'copilot', models: { scanModel: COPILOT_MODEL } });
  assert.equal(r.status, 409);
  const j = await r.json();
  assert.equal(j.code, 'engine-refused');
  assert.equal(j.overridable, true);
  assert.deepEqual(j.engines, ['copilot']);
  assert.match(j.error, /^engine copilot:/);
  assert.match(j.error, /tick Allow unguarded/);
  assert.equal(runs.size, before);
});

test('with the consent the copilot scan starts: run engine copilot, consent on the harness', async () => {
  const r = await firstScan({ engine: 'copilot', allowUnguardedEngine: true, models: { scanModel: COPILOT_MODEL } });
  assert.equal(r.status, 200);
  const { runId } = await r.json();
  const o = runs.get(runId).orch;
  assert.equal(o.claude.engine, 'copilot');
  assert.equal(o._allowUnguardedEngine, true);
  await stopAndSettle(runs, (e) => e.id === runId);
});

test('a copilot-only install (run engine copilot, no engine in the body) resolves the scan to copilot and its consent works', async () => {
  await setRunEngineSetting('copilot');
  try {
    const body = { models: { scanModel: COPILOT_MODEL } };
    const refused = await firstScan(body);
    assert.equal(refused.status, 409);
    assert.deepEqual((await refused.json()).engines, ['copilot']);
    const ok = await firstScan({ ...body, allowUnguardedEngine: true });
    assert.equal(ok.status, 200);
    const { runId } = await ok.json();
    assert.equal(runs.get(runId).orch.claude.engine, 'copilot');
    await stopAndSettle(runs, (e) => e.id === runId);
  } finally { await setRunEngineSetting(null); }
});

test('a consented copilot scan with no pick in the body carries the consent into the run\'s scan models', async () => {
  await writeSettingsKeys({ workspaces: { scan: COPILOT_PICK } });
  try {
    const r = await firstScan({ engine: 'copilot', allowUnguardedEngine: true });
    assert.equal(r.status, 200);
    const { runId } = await r.json();
    const sm = runs.get(runId).orch.opts.scanModels;
    assert.equal(sm.allowUnguardedEngine, true);
    assert.notEqual(sm.source, 'explicit');
    await stopAndSettle(runs, (e) => e.id === runId);
  } finally { await writeSettingsKeys({ workspaces: undefined }); }
});

test('a Claude first scan carries no engine pick into the run (byte-identical path)', async () => {
  const r = await firstScan({ models: { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' } });
  assert.equal(r.status, 200);
  const { runId } = await r.json();
  const o = runs.get(runId).orch;
  assert.equal(o.opts.claude?.engine, undefined);
  assert.equal(o.opts.scanModels.engine, undefined);
  assert.equal(o.opts.scanModels.allowUnguardedEngine, undefined);
  await stopAndSettle(runs, (e) => e.id === runId);
});

test('bad input: an unknown engine, a non-boolean consent and a Claude-only model on codex are 400s; no run is created', async () => {
  const before = runs.size;
  const unknown = await firstScan({ engine: 'codx' });
  assert.equal(unknown.status, 400);
  assert.match((await unknown.json()).error, /codx/);
  const consent = await firstScan({ engine: 'codex', allowUnguardedEngine: 'yes' });
  assert.equal(consent.status, 400);
  assert.match((await consent.json()).error, /allowUnguardedEngine must be a boolean/);
  const wrong = await firstScan({ engine: 'codex', allowUnguardedEngine: true, models: { scanModel: 'claude-sonnet-5' } });
  assert.equal(wrong.status, 400);
  assert.match((await wrong.json()).error, /does not run on OpenAI Codex/);
  assert.equal(runs.size, before);
});

test('an engine with no model anywhere answers 428 SCAN_MODEL_REQUIRED naming the engine', async () => {
  const r = await firstScan({ engine: 'gemini' });
  assert.equal(r.status, 428);
  const j = await r.json();
  assert.equal(j.code, 'SCAN_MODEL_REQUIRED');
  assert.equal(j.engine, 'gemini');
  assert.match(j.error, /Antigravity/i);
});

test('a re-scan with an empty body reuses the stored engine and consent; without stored consent it is refused and the pick is untouched', async () => {
  const ws = await createWorkspace({ name: 'WSE stored', projectPaths: [repo(), repo()], scanModels: { ...CODEX_PICK, allowUnguardedEngine: true } });
  const ok = await send('POST', `/api/workspaces/${ws.id}/scan`, {});
  assert.equal(ok.status, 200);
  const { runId } = await ok.json();
  assert.equal(runs.get(runId).orch.claude.engine, 'codex');
  await stopAndSettle(runs, (e) => e.id === runId);

  const bare = await createWorkspace({ name: 'WSE bare', projectPaths: [repo(), repo()], scanModels: CODEX_PICK });
  const before = runs.size;
  const refused = await send('POST', `/api/workspaces/${bare.id}/scan`, {});
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'engine-refused');
  assert.equal(runs.size, before);
  assert.deepEqual((await readWorkspace(bare.id)).scanModels, CODEX_PICK, 'a refusal stores no consent (I3)');
  // consenting on the re-scan stores it on the kept pick, after the 200
  const go = await send('POST', `/api/workspaces/${bare.id}/scan`, { allowUnguardedEngine: true });
  assert.equal(go.status, 200);
  const started = await go.json();
  assert.deepEqual((await readWorkspace(bare.id)).scanModels, { ...CODEX_PICK, allowUnguardedEngine: true });
  await stopAndSettle(runs, (e) => e.id === started.runId);
});

test('PUT scan-models validates the pick against its engine', async () => {
  const ws = await createWorkspace({ name: 'WSE put', projectPaths: [repo(), repo()] });
  const bad = await send('PUT', `/api/workspaces/${ws.id}/scan-models`, { workspaceScan: { engine: 'codex', scanModel: 'claude-sonnet-5' } });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /does not run on OpenAI Codex/);
  const ok = await send('PUT', `/api/workspaces/${ws.id}/scan-models`, { workspaceScan: CODEX_PICK });
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).workspace.scanModels, CODEX_PICK);
  await setWorkspaceScanPick(ws.id, null);
});

test('afterMembersChanged(…,{seedPick:true}) on an engine with no model answers needsModel and stores no pick', async () => {
  assert.equal((await send('POST', '/api/settings', { runEngine: 'gemini' })).status, 200);
  try {
    const ws = await createWorkspace({ name: 'WSE seed', projectPaths: [repo(), repo()] });
    const before = runs.size;
    _testing.setAutoRescan(true);
    const out = await _testing.afterMembersChanged(ws, [], { seedPick: true });
    assert.equal(out.needsModel, true);
    assert.equal((await readWorkspace(ws.id)).scanModels, null, 'the needsModel marker is never stored as the pick');
    assert.equal(runs.size, before);
  } finally {
    await send('POST', '/api/settings', { runEngine: null });
    _testing.setAutoRescan(true);
  }
});

test('a pick saved while a consented re-scan starts keeps its own value (no stale consent write)', async () => {
  const ws = await createWorkspace({ name: 'WSE interleave', projectPaths: [repo(), repo()], scanModels: CODEX_PICK });
  const OTHER = { ...CODEX_PICK, scanEffort: 'low' };
  let saved = null;
  runs.set = (k, v) => {
    if (!saved) saved = setWorkspaceScanPick(ws.id, OTHER);   // no await before its tx: the write lands now
    return Map.prototype.set.call(runs, k, v);
  };
  let runId = null;
  try {
    const r = await send('POST', `/api/workspaces/${ws.id}/scan`, { allowUnguardedEngine: true });
    assert.equal(r.status, 200);
    ({ runId } = await r.json());
    await saved;
    assert.deepEqual((await readWorkspace(ws.id)).scanModels, OTHER, 'the pick saved mid-start stands, with no consent');
  } finally {
    delete runs.set;
    if (runId) await stopAndSettle(runs, (e) => e.id === runId);
  }
});

test('a member change re-scans a consented codex workspace on codex', async () => {
  const ws = await createWorkspace({ name: 'WSE auto ok', projectPaths: [repo(), repo()], scanModels: { ...CODEX_PICK, allowUnguardedEngine: true } });
  _testing.setAutoRescan(true);
  const out = await _testing.afterMembersChanged(ws, [], {});
  assert.ok(out.runId, `a re-scan started: ${JSON.stringify(out)}`);
  const entry = runs.get(out.runId);
  assert.equal(entry.autoRescan, true);
  assert.equal(entry.orch.claude.engine, 'codex');
  await stopAndSettle(runs, (e) => e.id === out.runId);
});

test('without stored consent the member-change re-scan is skipped with the engine\'s refusal', async () => {
  const ws = await createWorkspace({ name: 'WSE auto refused', projectPaths: [repo(), repo()], scanModels: CODEX_PICK });
  const before = runs.size;
  _testing.setAutoRescan(true);
  const out = await _testing.afterMembersChanged(ws, [], {});
  assert.match(out.skipped || '', /^engine codex:/);
  assert.deepEqual(out.engineRefused, { overridable: true, engines: ['codex'] });
  assert.equal(runs.size, before);
  assert.deepEqual((await readWorkspace(ws.id)).scanModels, CODEX_PICK);
});

test('the copilot member-change re-scan without stored consent is skipped and reports engineRefused', async () => {
  const ws = await createWorkspace({ name: 'WSE auto copilot', projectPaths: [repo(), repo()], scanModels: COPILOT_PICK });
  _testing.setAutoRescan(true);
  const out = await _testing.afterMembersChanged(ws, [], {});
  assert.match(out.skipped || '', /^engine copilot:/);
  assert.deepEqual(out.engineRefused, { overridable: true, engines: ['copilot'] });
});

test('a member-change re-scan refused for another reason carries no engineRefused', async () => {
  const claudePick = { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' };
  const ws = await createWorkspace({ name: 'WSE auto other', projectPaths: [repo(), repo()], scanModels: claudePick });
  const live = await send('POST', `/api/workspaces/${ws.id}/scan`, {});   // a scan the person started: it must end first
  assert.equal(live.status, 200);
  const { runId } = await live.json();
  try {
    _testing.setAutoRescan(true);
    const out = await _testing.afterMembersChanged(ws, [], {});
    assert.match(out.skipped || '', /live run/);
    assert.equal('engineRefused' in out, false);
  } finally { await stopAndSettle(runs, (e) => e.id === runId); }
});

test('a re-scan asked on gemini with no gemini model answers 428 and keeps the codex pick', async () => {
  const ws = await createWorkspace({ name: 'WSE gemini ask', projectPaths: [repo(), repo()], scanModels: CODEX_PICK });
  const before = runs.size;
  const r = await send('POST', `/api/workspaces/${ws.id}/scan`, { engine: 'gemini' });
  assert.equal(r.status, 428);
  const j = await r.json();
  assert.equal(j.code, 'SCAN_MODEL_REQUIRED');
  assert.equal(j.engine, 'gemini');
  assert.deepEqual((await readWorkspace(ws.id)).scanModels, CODEX_PICK);
  assert.equal(runs.size, before);
});

test('a consented re-scan refused by a live run stores no consent', async () => {
  const ws = await createWorkspace({ name: 'WSE live', projectPaths: [repo(), repo()], scanModels: CODEX_PICK });
  runs.set('fake-live', { id: 'fake-live', kind: 'workspace-run', workspaceId: ws.id, status: 'running', orch: { workflowId: 'wf_workspace_scan', pause: () => ({}) }, events: [], pendingQuestion: null });
  try {
    const r = await send('POST', `/api/workspaces/${ws.id}/scan`, { allowUnguardedEngine: true });
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /a live run exists for this workspace/);
    assert.deepEqual((await readWorkspace(ws.id)).scanModels, CODEX_PICK, 'a refused start records no consent');
  } finally {
    runs.delete('fake-live');
  }
});

test('a consented re-scan of a workspace with no stored pick carries the consent into the run\'s scan models', async () => {
  await writeSettingsKeys({ workspaces: { scan: COPILOT_PICK } });
  try {
    const ws = await createWorkspace({ name: 'WSE no pick', projectPaths: [repo(), repo()] });
    assert.equal((await readWorkspace(ws.id)).scanModels ?? null, null);
    const r = await send('POST', `/api/workspaces/${ws.id}/scan`, { engine: 'copilot', allowUnguardedEngine: true });
    assert.equal(r.status, 200);
    const { runId } = await r.json();
    assert.equal(runs.get(runId).orch.opts.scanModels.allowUnguardedEngine, true);
    await stopAndSettle(runs, (e) => e.id === runId);
  } finally { await writeSettingsKeys({ workspaces: undefined }); }
});
