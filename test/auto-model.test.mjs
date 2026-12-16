import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { rm } from 'node:fs/promises';
import { resolveAutoModel, AUTO_MODEL_ENV } from '../src/core/auto/model.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const MODELS = [{ id: 'claude-opus-5-5' }, { id: 'claude-sonnet-5' }, { id: 'claude-sonnet-4-6' }, { id: 'my-proxy' }];

test('resolveAutoModel: env wins verbatim on Claude, then the job pick while the catalog has it, else none', () => {
  assert.equal(resolveAutoModel(MODELS, { env: { [AUTO_MODEL_ENV]: ' anything-goes ' }, pick: { model: 'claude-opus-5-5' } }), 'anything-goes');
  assert.equal(resolveAutoModel(MODELS, { env: {}, pick: { model: 'CLAUDE-OPUS-5-5' } }), 'claude-opus-5-5');
  assert.equal(resolveAutoModel(MODELS, { env: {}, pick: { model: 'gone-model' } }), '', 'a pick the catalog lacks: no model flag');
  assert.equal(resolveAutoModel(MODELS, { env: {}, pick: null }), '');
  assert.equal(resolveAutoModel([], { env: {}, pick: { model: 'claude-sonnet-5' } }), '');
});

test('no Sonnet cascade: the role, then the run\'s model, then Worca\'s default', async () => {
  const { resolveJobModel } = await import('../src/core/model-roles.mjs');
  const owners = (id) => (/^claude-/.test(id) ? ['claude'] : /^gpt-/.test(id) ? ['codex'] : null);
  const base = { owners, claudeAuth: 'signed-in', own: null };
  const cat = [{ id: 'claude-sonnet-5-5' }, { id: 'claude-opus-5-5' }, ...MODELS];
  const role = resolveJobModel('classifier', { ...base, roles: { claude: { everyday: { model: 'claude-opus-5-5', effort: 'high' } } }, runModel: 'claude-sonnet-4-6' });
  assert.equal(resolveAutoModel(cat, { env: {}, pick: role }), 'claude-opus-5-5');
  const run = resolveJobModel('classifier', { ...base, roles: {}, runModel: 'claude-sonnet-4-6' });
  assert.equal(resolveAutoModel(cat, { env: {}, pick: run }), 'claude-sonnet-4-6');
  const dflt = resolveJobModel('classifier', { ...base, roles: {} });
  assert.equal(resolveAutoModel(cat, { env: {}, pick: dflt }), 'claude-sonnet-5-5', 'Worca\'s Everyday default, not the Sonnet 5 cascade');
  const codex = [{ id: 'gpt-6-luna', engine: 'codex', builtin: true }];
  const cx = resolveJobModel('classifier', { ...base, engine: 'codex', roles: { codex: { quick: { model: 'gpt-6-luna' } } } });
  assert.equal(resolveAutoModel(codex, { env: { [AUTO_MODEL_ENV]: 'claude-sonnet-5' }, engine: 'codex', pick: cx }), 'gpt-6-luna', 'no Claude override reaches codex');
});

test('the classifier\'s role effort reaches the round', async () => {
  const { createOrchestrator } = await import('../src/core/orchestrator.mjs');
  const { execFileSync } = await import('node:child_process');
  const dir = tmpDir('worca-cc-automodel-eff-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const orch = createOrchestrator({ projectDir: dir, prompt: 'x', auto: true, claude: { mock: true } });
  orch._jobModel = async (job, o) => ({ job, model: 'claude-opus-5-5', effort: 'max', source: 'role', refusal: null, seen: o });
  const seen = [];
  orch._autoRound = async (args) => { seen.push(args); throw Object.assign(new Error('stop here'), { stopHere: true }); };
  orch._claudeAuth = async () => ({ state: 'signed-in' });
  orch.pipeline = { promptText: 'x' };
  await assert.rejects(orch._decideTopologyInner(), /stop here/);
  assert.equal(seen[0].effort, 'max');
  await rm(dir, { recursive: true, force: true });
});

test('the classifier refuses with no model at all, and its effort never rides on another model', async () => {
  const { createOrchestrator } = await import('../src/core/orchestrator.mjs');
  const { JobModelRefusal } = await import('../src/core/model-roles.mjs');
  const { execFileSync } = await import('node:child_process');
  const dir = tmpDir('worca-cc-automodel-ref-');
  execFileSync('git', ['init', '-q'], { cwd: dir });
  const make = (pick, claude = {}) => {
    const orch = createOrchestrator({ projectDir: dir, prompt: 'x', auto: true, claude: { mock: true, ...claude } });
    orch._jobModel = async () => pick;
    orch._claudeAuth = async () => ({ state: 'signed-in' });
    orch.pipeline = { promptText: 'x' };
    const seen = [];
    orch._autoRound = async (args) => { seen.push(args); throw Object.assign(new Error('stop here'), { stopHere: true }); };
    return { orch, seen };
  };
  const refusal = { code: 'model-role-unset', job: 'classifier', role: 'everyday', engine: 'claude', message: 'Set the Everyday tasks role' };
  const refused = make({ model: null, effort: 'medium', source: 'none', refusal });
  refused.orch.claude.mock = false;   // mock runs never refuse (no model is spawned)
  await assert.rejects(refused.orch._decideTopologyInner(), (e) => e instanceof JobModelRefusal && /Everyday tasks/.test(e.message));
  assert.equal(refused.seen.length, 0, 'no classifier round');
  const prevEnv = process.env[AUTO_MODEL_ENV];
  process.env[AUTO_MODEL_ENV] = 'operator-model';
  try {
    const env = make({ model: 'claude-opus-5-5', effort: 'max', source: 'role', refusal: null });
    await assert.rejects(env.orch._decideTopologyInner(), /stop here/);
    assert.deepEqual([env.seen[0].model, env.seen[0].effort], ['operator-model', undefined], 'the role effort stays with the role model');
  } finally { if (prevEnv === undefined) delete process.env[AUTO_MODEL_ENV]; else process.env[AUTO_MODEL_ENV] = prevEnv; }
  await rm(dir, { recursive: true, force: true });
});

// The settings tier: sandbox HOME (settings.json lives under HOME, not WORCA_HOME).
let home, srv, base, prev;
before(async () => {
  home = tmpDir('worca-cc-automodel-');
  prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, WORCA_TEST_ALLOW_HOME_FALLBACK: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK, [AUTO_MODEL_ENV]: process.env[AUTO_MODEL_ENV] };
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.WORCA_HOME; delete process.env[AUTO_MODEL_ENV];
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  const { app } = await import('../ui/server.mjs');
  srv = appServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  for (const k of Object.keys(prev)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  await rm(home, { recursive: true, force: true });
});
const get = async () => (await fetch(`${base}/api/settings`)).json();
const post = (body) => fetch(`${base}/api/settings`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('settings: autoWorkflowModel round-trips through the API, validates BEFORE any write, clears on empty, reports the effective model', async () => {
  const { autoWorkflowModel, setAutoWorkflowModel, assertAutoWorkflowModelInput, SETTINGS_POST_KEYS } = await import('../src/core/settings.mjs');
  assert.ok(SETTINGS_POST_KEYS.includes('autoWorkflowModel'), 'the key is registered beside its setter (the root-clearing guard reads this list)');
  assert.equal(autoWorkflowModel(), '');
  let j = await get();
  assert.equal(j.autoWorkflowModel, '');
  assert.deepEqual(j.autoWorkflowModelEffective, { model: 'claude-sonnet-5-5', source: 'default' });
  let r = await post({ autoWorkflowModel: 'CLAUDE-OPUS-5-5' });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.equal(j.autoWorkflowModel, 'claude-opus-5-5', 'canonical catalog casing');
  assert.deepEqual(j.autoWorkflowModelEffective, { model: 'claude-opus-5-5', source: 'settings' });
  assert.equal(autoWorkflowModel(), 'claude-opus-5-5');
  r = await post({ autoWorkflowModel: 'no-such-model' });
  assert.equal(r.status, 400);
  assert.equal(autoWorkflowModel(), 'claude-opus-5-5', 'a rejected write changes nothing');
  r = await post({ autoWorkflowModel: 'no-such-model', titleModel: 'claude-sonnet-5' });
  assert.equal(r.status, 400, 'validation runs before ANY write');
  assert.equal((await get()).titleModel, null, 'the sibling key of a rejected body was not written either');
  r = await post({ autoWorkflowModel: '' });
  assert.equal((await r.json()).autoWorkflowModel, '');
  // The route CLEARS root for a POST that names no SETTINGS_POST_KEYS key — pin the
  // CONSEQUENCE, not just the list membership (measured: with the key missing from
  // the list, an autoWorkflowModel-only POST wiped root and no existing test noticed).
  const rootDir = tmpDir('worca-cc-automodel-root-');
  try {
    assert.equal((await (await post({ root: rootDir })).json()).root, rootDir);
    await post({ autoWorkflowModel: 'claude-opus-5-5' });
    assert.equal((await get()).root, rootDir, 'an autoWorkflowModel-only POST must not clear the root');
  } finally {
    await post({ root: '' });
    await rm(rootDir, { recursive: true, force: true });
  }
  process.env[AUTO_MODEL_ENV] = 'x-env';
  try { assert.deepEqual((await get()).autoWorkflowModelEffective, { model: 'x-env', source: 'env' }); } finally { delete process.env[AUTO_MODEL_ENV]; }
  assert.equal(assertAutoWorkflowModelInput('', null), null);
  assert.equal(assertAutoWorkflowModelInput(' claude-OPUS-5-5 ', [{ id: 'claude-opus-5-5' }]), 'claude-opus-5-5');
  assert.throws(() => assertAutoWorkflowModelInput(42), /catalog model id/);
  assert.throws(() => assertAutoWorkflowModelInput('nope', [{ id: 'claude-opus-5-5' }]), /unknown model "nope"/);
  await assert.rejects(() => setAutoWorkflowModel(42), /catalog model id/);
});
