// test/graph-computer-use-runner.test.mjs — the computer-use card's executor: goal, outputs, status mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runComputerUseExecution, buildGoal, cuLine, CuStepError, GOAL_MAX } from '../src/core/graph/computer-use-runner.mjs';
import { computerUsePolicyOf } from '../src/core/computer-use/policy.mjs';
import { CU_PORTS } from '../src/shared/graph/constants.mjs';
import { isValidActionRecord } from '../src/shared/computer-use/control.mjs';
import { startFakeCuRuntime } from './helpers/fake-cu-runtime.mjs';

const SECRET = 's'.repeat(32);
const MODEL = 'gemini-live-2.5-flash-native-audio';
const F = (type, data) => ({ type, data });
const running = F('phase', { phase: 'running' });
const result = (status, summary = 'all good') => F('result', { status, summary, actions: { proposed: 1, allowed: 1, confirmed: 0, denied: 0, done: 1, failed: 0 } });
const click = F('action.proposed', { actionId: 'a1', kind: 'click', source: 'model', args: { button: 'left', count: 1 }, target: { app: { id: 'com.apple.mail', name: 'Mail' }, point: null, element: { role: 'button', name: 'Send', frame: { x: 1, y: 2, w: 3, h: 4 } } } });
const allow = F('action.decision', { actionId: 'a1', verdict: 'allow', by: 'policy' });
const done = F('action.done', { actionId: 'a1', ok: true, axCheck: 'match', durationMs: 5 });
const usage = (out) => F('usage', { provider: 'gemini-live', model: MODEL, cumulative: { inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: out, framesSent: 3, audioSeconds: 1, sessionSeconds: 2 } });

async function setup({ script, config = {}, bindings = {}, guardrail = { computerUse: {} }, signal, deps = {} } = {}) {
  const rt = await startFakeCuRuntime({ secret: SECRET, script });
  const dir = mkdtempSync(join(tmpdir(), 'cu-run-'));
  const outputs = { result: { path: join(dir, 'r.md') }, actions: { path: join(dir, 'a.json') } };
  const booked = []; const logged = []; const events = [];
  const ctx = {
    node: { id: 'n_cu', kind: 'computer-use', config: { goal: 'open Mail', mode: 'unattended', provider: 'gemini-live', model: MODEL, ...config } },
    nodeId: 'n_cu', executionId: 'x:n_cu:1', ports: { ...CU_PORTS, inputs: [...CU_PORTS.inputs] }, outputs, bindings, signal,
    onEvent: (e) => events.push(e),
    cu: {
      log: (r) => logged.push(r), book: (d) => booked.push(d), remainingBudgetUsd: () => null, setName: 'normal', teamEnabled: true,
      guardrail: computerUsePolicyOf(guardrail), machine: { realDesktop: true, runtimeBin: null, keys: { 'gemini-live': '${GK}' } },
      deps: { env: { GK: 'g-secret-key-123456' }, flagOn: () => true, halt: { isHalted: () => false, onHalt: () => () => {} },
        resolveTarget: async () => ({ kind: 'attach', baseUrl: rt.baseUrl, secret: SECRET }), killAfterMs: 150, ...deps },
    },
  };
  return { rt, dir, ctx, booked, logged, events, cleanup: async () => { await rt.close(); rmSync(dir, { recursive: true, force: true }); } };
}
const HAPPY = [{ after: 'start', send: [running, click, allow, done, usage(1000), result('done')] }];

test('buildGoal: config goal + port text, capped at 8000 with a flag', () => {
  assert.deepEqual(buildGoal(' open Mail ', ' and send it '), { goal: 'open Mail\n\nand send it', truncated: false });
  assert.deepEqual(buildGoal('', 'only port'), { goal: 'only port', truncated: false });
  const long = buildGoal('x'.repeat(GOAL_MAX), 'tail');
  assert.equal(long.goal.length, GOAL_MAX);
  assert.equal(long.truncated, true);
});

test('a done session writes the result md and the actions json, returns the outcome', async () => {
  const goalFile = (d) => { const p = join(d, 'goal.md'); writeFileSync(p, 'then close it'); return p; };
  const t = await setup({ script: HAPPY });
  try {
    t.ctx.bindings = { goal: { path: goalFile(t.dir) } };
    const res = await runComputerUseExecution(t.ctx);
    assert.equal(res.summary, 'all good');
    assert.equal(res.verdict, null); assert.equal(res.sessionId, null);
    assert.equal(res.cu.endStatus, 'done');
    assert.equal(res.cu.counts.done, 1);
    assert.equal(res.cu.model, MODEL);
    const spec = t.rt.rest.find((r) => r.path === '/v1/sessions').body;
    assert.equal(spec.goal, 'open Mail\n\nthen close it');
    const md = readFileSync(t.ctx.outputs.result.path, 'utf8');
    assert.match(md, /^# Computer use result/);
    assert.match(md, /Status: done/);
    assert.match(md, /\| 0 \| click \| Mail \| Send \| allow \| done \|/);
    const actions = JSON.parse(readFileSync(t.ctx.outputs.actions.path, 'utf8'));
    assert.deepEqual(Object.keys(actions), ['v', 'sid', 'endStatus', 'records']);
    assert.equal(actions.v, 1); assert.equal(actions.endStatus, 'done'); assert.equal(actions.sid, res.cu.sid);
    assert.equal(actions.records.length, 1);
    for (const r of actions.records) assert.ok(isValidActionRecord(r));
    assert.equal(res.outputs.result.path, t.ctx.outputs.result.path);
    assert.deepEqual(res.outputs.actions.value.records, actions.records);
    assert.ok(t.logged.some((r) => r.actionId === 'a1'));
    assert.ok(t.events.some((e) => e.type === 'cu' && e.ev === 'state'));
    assert.ok(t.booked.length >= 1);
  } finally { await t.cleanup(); }
});

test('a goal over 8000 characters is cut with a warning', async () => {
  const t = await setup({ script: HAPPY, config: { goal: 'g'.repeat(GOAL_MAX + 50) } });
  try {
    const res = await runComputerUseExecution(t.ctx);
    assert.equal(t.rt.rest.find((r) => r.path === '/v1/sessions').body.goal.length, GOAL_MAX);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /8000/);
  } finally { await t.cleanup(); }
});

test('failed ends map to a plain CuStepError and still leave the outputs', async () => {
  const t = await setup({ script: [{ after: 'start', send: [running, result('failed', 'it broke')] }] });
  try {
    await assert.rejects(runComputerUseExecution(t.ctx), (e) => e instanceof CuStepError && e.errorClass === null && e.endStatus === 'failed');
    assert.match(readFileSync(t.ctx.outputs.result.path, 'utf8'), /Status: failed/);
  } finally { await t.cleanup(); }
});

test('budget ends pause as cu_budget with the session budget text', async () => {
  const script = [{ after: 'start', send: [running, usage(50_000_000)] }, { after: 'frame:stop', send: [result('stopped')] }];
  const t = await setup({ script, config: { budgetUsd: 0.5 } });
  try {
    await assert.rejects(runComputerUseExecution(t.ctx), (e) => e instanceof CuStepError && e.errorClass === 'cu_budget'
      && /^Computer use reached its session budget \(\$\d+\.\d\d\)\.$/.test(e.message) && e.cu.endStatus === 'budget');
  } finally { await t.cleanup(); }
});

test('the run signal aborting rethrows the abort; it is not a CuStepError', async () => {
  const ac = new AbortController();
  const t = await setup({ script: [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [result('stopped')] }], signal: ac.signal });
  try {
    const p = runComputerUseExecution(t.ctx);
    setTimeout(() => ac.abort(), 100);
    await assert.rejects(p, (e) => e.name === 'AbortError');
  } finally { await t.cleanup(); }
});

test('a Stop on the session names who pressed it', async () => {
  const { liveSessions } = await import('../src/core/computer-use/registry.mjs');
  const t = await setup({ script: [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [result('stopped')] }] });
  try {
    const p = runComputerUseExecution(t.ctx);
    const until = async (fn) => { const s = Date.now(); while (!fn()) { if (Date.now() - s > 3000) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 10)); } };
    await until(() => liveSessions().size === 1);
    [...liveSessions().values()][0].stop('stop', 'dana');
    await assert.rejects(p, (e) => e instanceof CuStepError && e.message === 'Computer use was stopped by dana.');
  } finally { await t.cleanup(); }
});

test('a preflight refusal is a non-retryable policy error with the CU_MESSAGES text', async () => {
  const t = await setup({ script: HAPPY, guardrail: { computerUse: { allowed: false } } });
  try {
    await assert.rejects(runComputerUseExecution(t.ctx), (e) => e instanceof CuStepError && e.errorClass === 'policy' && e.code === 'notAllowed'
      && e.message === 'The guardrail set "normal" does not allow computer use.');
    assert.equal(t.rt.rest.some((r) => r.path === '/v1/sessions'), false, 'nothing was started');
  } finally { await t.cleanup(); }
});

test('an unattended session resolves its sandbox through the real target by default', async () => {
  const prev = process.env.E2B_API_KEY; delete process.env.E2B_API_KEY;
  const t = await setup({ script: HAPPY, config: { sandbox: 'e2b' }, deps: { resolveTarget: undefined } });
  try {
    await assert.rejects(runComputerUseExecution(t.ctx), (e) => e instanceof CuStepError && /asked for e2b/.test(e.message));
  } finally { if (prev !== undefined) process.env.E2B_API_KEY = prev; await t.cleanup(); }
});

test('cuLine reads like one line', () => {
  const rec = { v: 1, kind: 'click', app: { id: 'a', name: 'Mail' }, element: { role: 'button', name: 'Send' }, args: {}, verdict: 'confirm', outcome: 'done',
    review: { outcome: 'proceed', by: 'dana' }, error: null };
  assert.equal(cuLine(rec), '✓ click "Send" in Mail (allowed after review by dana)');
  assert.equal(cuLine({ ...rec, verdict: 'deny', rule: 'denyApps', review: null, outcome: 'denied' }), '✗ click "Send" in Mail (denied: denyApps)');
});
