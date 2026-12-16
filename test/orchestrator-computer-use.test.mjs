// test/orchestrator-computer-use.test.mjs
// A computer-use card inside a real (mock-agent) graph run, against the fake runtime: outputs wired downstream, the step's
// counters, the ledger, the live log, a run Stop, pause + resume (a NEW session), no auto-retry and the preflight refusals.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readPipelineForResume, listArtifacts } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { startFakeCuRuntime } from './helpers/fake-cu-runtime.mjs';
import { isValidActionRecord } from '../src/shared/computer-use/control.mjs';

useTempHome(after);
const SECRET = 's'.repeat(32);
const MODEL = 'gemini-live-2.5-flash-native-audio';
const scratch = [];
after(() => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });

const F = (type, data) => ({ type, data });
const running = F('phase', { phase: 'running' });
const target = { app: { id: 'com.apple.mail', name: 'Mail' }, point: null, element: { role: 'button', name: 'Send', frame: { x: 1, y: 2, w: 3, h: 4 } } };
const act = (id, kind = 'click') => [
  F('action.proposed', { actionId: id, kind, source: 'model', args: kind === 'click' ? { button: 'left', count: 1 } : { combo: 'cmd+s' }, target }),
  F('action.decision', { actionId: id, verdict: 'allow', by: 'policy' }),
  F('action.done', { actionId: id, ok: true, axCheck: 'match', durationMs: 5 })];
const usage = (out) => F('usage', { provider: 'gemini-live', model: MODEL, cumulative: { inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: out, framesSent: 3, audioSeconds: 1, sessionSeconds: 2 } });
const result = (status) => F('result', { status, summary: 'all good', actions: { proposed: 2, allowed: 2, confirmed: 0, denied: 0, done: 2, failed: 0 } });
const HAPPY = [{ after: 'start', send: [running, ...act('a1'), ...act('a2', 'key'), usage(20_000), result('done')] }];

/** One fake runtime per session start: `scripts[i]` drives the i-th session. */
function cuHarness(scripts, over = {}) {
  const runtimes = [];
  const lockDir = mkdtempSync(join(tmpdir(), 'cu-orch-'));
  scratch.push(lockDir);
  const cuDeps = {
    env: { GK: 'g-secret-key-123456' }, settings: { realDesktop: true, runtimeBin: null, keys: { 'gemini-live': '${GK}' } },
    flagOn: () => true, halt: { isHalted: () => false, onHalt: () => () => {} }, lockFile: join(lockDir, 'attended.lock'), killAfterMs: 150,
    resolveTarget: async () => {
      const rt = await startFakeCuRuntime({ secret: SECRET, script: scripts[Math.min(runtimes.length, scripts.length - 1)] });
      runtimes.push(rt);
      return { kind: 'attach', baseUrl: rt.baseUrl, secret: SECRET };
    },
    ...over,
  };
  return { cuDeps, runtimes, closeAll: () => Promise.all(runtimes.map((r) => r.close())) };
}

/** task -> computer-use -> planner(task <- result, answers <- actions) -> end */
async function cuWorkflow(id, cfg = {}) {
  return writeGraphWorkflow({
    id, name: 'Computer use', domain: 'coding',
    nodes: [
      { id: 'n_task', kind: 'task', x: 0, y: 0, config: {} },
      { id: 'n_cu', kind: 'computer-use', x: 300, y: 0, config: { goal: 'open Mail and send the draft', mode: 'unattended', provider: 'gemini-live', model: MODEL, ...cfg } },
      { id: 'n_plan', kind: 'agent', key: 'planner', x: 600, y: 0, config: {} },
      { id: 'n_end', kind: 'end', x: 900, y: 0, config: {} }],
    wires: [
      { id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_cu', port: 'goal' } },
      { id: 'w2', from: { node: 'n_cu', port: 'result' }, to: { node: 'n_plan', port: 'task' } },
      { id: 'w3', from: { node: 'n_cu', port: 'actions' }, to: { node: 'n_plan', port: 'answers' } },
      { id: 'w4', from: { node: 'n_plan', port: 'plan' }, to: { node: 'n_end', port: 'result' } }],
  });
}
const make = (workflowId, h, extra = {}) => createOrchestrator({ projectDir: gitDir('gcu'), workflowId, prompt: 'demo', claude: { mock: true }, auto: true, cuDeps: h.cuDeps, ...extra });
const ledgerSum = (pipelineId, key) => getDb().prepare('SELECT COALESCE(SUM(amount_usd),0) AS s FROM cost_ledger WHERE pipeline_id = ? AND step_key = ?').get(pipelineId, key).s;

test('task -> computer-use -> agent: both outputs reach the agent, step.cu holds counters, the ledger agrees, the live log has one line per action', { timeout: 120000 }, async () => {
  const h = cuHarness([HAPPY]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_happy');
    const orch = make(workflowId, h);
    const logs = []; const cuEvents = [];
    orch.on('log', (l) => logs.push(l));
    orch.on('cu', (c) => cuEvents.push(c));
    const res = await orch.run();
    assert.equal(res.status, 'done', res.detail ?? res.error);
    const st = orch.getState();
    assert.equal(st.endReached, true);
    const step = st.steps.find((s) => s.nodeId === 'n_cu');
    assert.equal(step.status, 'done');
    assert.equal(step.cu.endStatus, 'done');
    assert.equal(step.cu.provider, 'gemini-live');
    assert.equal(step.cu.model, MODEL);
    assert.equal(step.cu.counts.done, 2);
    assert.deepEqual(Object.keys(step.cu).sort(), ['budgetUsd', 'counts', 'endStatus', 'model', 'parts', 'priced', 'provider', 'sid', 'usage', 'usd']);
    assert.equal(typeof step.cu.usage.outputAudioTokens, 'number');
    assert.ok(step.cu.usd > 0);
    assert.equal(st.totalCostUsd, ledgerSum(st.id, step.key), 'the run total equals the step\'s ledger rows');
    assert.equal(Math.round(step.costUsd * 1e4), Math.round(step.cu.usd * 1e4));
    const lines = logs.filter((l) => l.kind === 'computer-use' && l.cu);
    assert.equal(lines.length, 2, 'one live-log line per action');
    for (const l of lines) { assert.ok(isValidActionRecord(l.cu)); assert.match(l.text, /^✓ (click|key)/); assert.equal(l.nodeId, 'n_cu'); }
    assert.ok(cuEvents.some((c) => c.ev === 'state'));
    assert.equal(st.computerUse.state, 'ended');
    const arts = await listArtifacts(st.id);
    assert.ok(arts.some((a) => /-cu-result-/.test(a.relPath)) && arts.some((a) => /-cu-actions-/.test(a.relPath)), JSON.stringify(arts));
    const plan = st.steps.find((s) => s.nodeId === 'n_plan');
    assert.equal(plan.status, 'done', 'the agent downstream ran with both files bound');
    assert.equal(JSON.stringify(st).includes('base64'), false, 'nothing visual is stored');
  } finally { await h.closeAll(); }
});

test('a failed session pauses the run (resumable, reason error), is not retried, and a resume starts a NEW session', { timeout: 120000 }, async () => {
  const failing = [{ after: 'start', send: [running, ...act('a1'), result('failed')] }];
  const h = cuHarness([failing, HAPPY]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_resume');
    const dir = gitDir('gcu-resume');
    const orch = createOrchestrator({ projectDir: dir, workflowId, prompt: 'demo', claude: { mock: true }, auto: true, cuDeps: h.cuDeps });
    const res = await orch.run();
    assert.equal(res.status, 'paused', res.error);
    assert.equal(h.runtimes.length, 1, 'no automatic retry: a retry would replay desktop actions');
    const st = orch.getState();
    assert.equal(orch.pauseReason, 'error');
    const saved = readPipelineForResume(st.id);
    const orch2 = createOrchestrator({ projectDir: dir, workflowId, claude: { mock: true }, auto: true, cuDeps: h.cuDeps, resume: saved });
    const res2 = await orch2.resume();
    assert.equal(res2.status, 'done', res2.error);
    assert.equal(h.runtimes.length, 2, 'the resume started a new session');
    assert.equal(orch2.getState().steps.filter((s) => s.nodeId === 'n_cu' && s.status === 'done').length, 1);
  } finally { await h.closeAll(); }
});

test('a session over its own budget pauses the run as cu_budget with the session budget text', { timeout: 120000 }, async () => {
  const over = [{ after: 'start', send: [running, usage(50_000_000)] }, { after: 'frame:stop', send: [result('stopped')] }];
  const h = cuHarness([over]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_budget', { budgetUsd: 0.5 });
    const orch = make(workflowId, h);
    const res = await orch.run();
    assert.equal(res.status, 'paused', res.error);
    const st = orch.getState();
    assert.equal(st.pauseReason, 'cu_budget');
    assert.match(st.pauseDetail, /^Computer use reached its session budget \(\$\d+\.\d\d\)\.$/);
    assert.equal(h.runtimes.length, 1);
    const cu = st.steps.find((x) => x.nodeId === 'n_cu').cu;
    assert.equal(cu.endStatus, 'budget', 'a session that did not end done still records its counters');
    assert.ok(cu.usd > 0 && cu.budgetUsd === 0.5);
  } finally { await h.closeAll(); }
});

test('Stop on the run ends the session stopped', { timeout: 120000 }, async () => {
  const hang = [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [result('stopped')] }];
  const h = cuHarness([hang]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_stop');
    const orch = make(workflowId, h);
    const cuEvents = [];
    orch.on('cu', (c) => { cuEvents.push(c); if (c.ev === 'state' && c.snapshot?.state === 'running') orch.stop(); });
    const res = await orch.run();
    assert.equal(res.status, 'stopped', res.error);
    assert.equal(orch.getState().computerUse.endStatus, 'stopped');
    assert.ok(h.runtimes[0].frames.some((f) => f.type === 'stop'), 'the runtime was told to stop');
  } finally { await h.closeAll(); }
});

test('a Secure set refuses with notAllowed; with the flag off it refuses with flagOff; neither starts a runtime', { timeout: 120000 }, async () => {
  const h = cuHarness([HAPPY]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_refuse');
    const a = make(workflowId, h, { guardrailsId: 'secure' });
    const ra = await a.run();
    assert.equal(ra.status, 'paused');
    assert.equal(a.getState().pauseReason, 'error');
    assert.match(a.getState().pauseDetail, /does not allow computer use/);
    const off = cuHarness([HAPPY], { flagOn: () => false });
    const b = make(workflowId, off);
    const rb = await b.run();
    assert.equal(rb.status, 'paused');
    assert.match(b.getState().pauseDetail, /Computer use is off/);
    assert.equal(h.runtimes.length + off.runtimes.length, 0, 'a refused card never reaches a runtime');
    assert.equal(existsSync(h.cuDeps.lockFile), false);
  } finally { await h.closeAll(); }
});

test('cost: the ledger for the session equals the priced final usage, and an unpriced model never starts', { timeout: 120000 }, async () => {
  const h = cuHarness([HAPPY]);
  try {
    const { id: workflowId } = await cuWorkflow('wf_cu_cost');
    const orch = make(workflowId, h);
    const res = await orch.run();
    assert.equal(res.status, 'done', res.detail ?? res.error);
    const st = orch.getState();
    const step = st.steps.find((s) => s.nodeId === 'n_cu');
    const { priceCuUsage } = await import('../src/core/computer-use/cost.mjs');
    const { roundUsd } = await import('../src/core/cost-budget.mjs');
    assert.equal(roundUsd(ledgerSum(st.id, step.key)), roundUsd(priceCuUsage({ model: MODEL, cumulative: step.cu.usage }).usd));
    assert.equal(st.totalCostUsd, ledgerSum(st.id, step.key));
    const { id: badId } = await cuWorkflow('wf_cu_unpriced', { model: 'no-such-model' });
    const bad = make(badId, h);
    const rb = await bad.run();
    assert.equal(rb.status, 'paused');
    assert.equal(h.runtimes.length, 1, 'an unpriced model never reaches a runtime');
  } finally { await h.closeAll(); }
});
