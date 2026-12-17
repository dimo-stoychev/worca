// test/computer-use-controller.test.mjs — the computer-use session controller, driven against the fake runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWireRuntime } from '../src/core/computer-use/runtime-adapter.mjs';
import { startComputerUse, CuControlError } from '../src/core/computer-use/controller.mjs';
import { liveSessions, killAllLive } from '../src/core/computer-use/registry.mjs';
import { computerUsePolicyOf } from '../src/core/computer-use/policy.mjs';
import { CU_MESSAGES, isValidActionRecord, actionRecordError } from '../src/shared/computer-use/control.mjs';
import { CuSandboxError } from '../src/core/computer-use/sandbox/target.mjs';
import { CU_SANDBOX_MESSAGES } from '../src/core/computer-use/sandbox/messages.mjs';
import { startFakeCuRuntime } from './helpers/fake-cu-runtime.mjs';

const SECRET = 's'.repeat(32);
const TOKEN = 'g-secret-key-123456';
const MODEL = 'gemini-live-2.5-flash-native-audio';
const F = (type, data) => ({ type, data });
const RESULT = F('result', { status: 'done', summary: 'all good', actions: { proposed: 2, allowed: 2, confirmed: 0, denied: 0, done: 2, failed: 0 } });
const click = (id, extra = {}) => F('action.proposed', { actionId: id, kind: 'click', source: 'model', args: { button: 'left', count: 1 }, target: { app: null, point: null, element: null }, ...extra });
const allow = (id) => F('action.decision', { actionId: id, verdict: 'allow', by: 'policy' });
const done = (id, ok = true, extra = {}) => F('action.done', { actionId: id, ok, axCheck: 'match', durationMs: 5, ...extra });
const running = F('phase', { phase: 'running' });
const HAPPY = [{ after: 'start', send: [running, click('a1'), allow('a1'), done('a1'), F('action.proposed', { actionId: 'a2', kind: 'key', source: 'model', args: { combo: 'cmd+s' }, target: { app: null, point: null, element: null } }), allow('a2'), done('a2'), RESULT] }];

const until = async (fn, ms = 3000) => {
  const t = Date.now();
  while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 10)); }
};

async function setup({ script = [], fake = {}, ...over } = {}) {
  const rt = await startFakeCuRuntime({ secret: SECRET, script, ...fake });
  const dir = mkdtempSync(join(tmpdir(), 'cu-ctl-'));
  const calls = { attach: 0, launch: 0, startSession: 0 };
  const wire = createWireRuntime();
  const runtime = {
    ...wire,
    launch: async (o) => { calls.launch += 1; return wire.launch(o); },
    attach: async (o) => {
      calls.attach += 1;
      const h = await wire.attach(o);
      return { ...h, info: over.info ?? h.info, startSession: (s) => { calls.startSession += 1; return h.startSession(s); }, kill: () => h.kill(), close: () => h.close() };
    },
  };
  const emitted = []; const logged = []; const booked = []; const audits = [];
  const lockFile = join(dir, 'attended.lock');
  const opts = {
    goal: 'open TextEdit and type hello', mode: 'attended', provider: 'gemini-live', model: MODEL,
    step: { budgetUsd: 1 }, guardrail: computerUsePolicyOf({ computerUse: { realDesktop: true } }), setName: 'normal', runId: 'r1', nodeId: 'n1', executionId: 'e1',
    emit: (ev, p) => emitted.push({ ev, p }), log: (x) => logged.push(x), book: (d) => booked.push(d),
    ...over.opts,
    deps: {
      runtime, settings: { realDesktop: true, runtimeBin: null, keys: { 'gemini-live': '${GK}' } }, env: { GK: TOKEN },
      flagOn: () => true, teamEnabled: () => true, halt: { isHalted: () => false, onHalt: () => () => {} },
      resolveTarget: async () => ({ kind: 'attach', baseUrl: rt.baseUrl, secret: SECRET }), lockFile, killAfterMs: 150,
      audit: (line, o) => audits.push({ line, ...o }), ...over.deps,
    },
  };
  const cleanup = async () => { await rt.close(); rmSync(dir, { recursive: true, force: true }); };
  return { rt, opts, calls, emitted, logged, booked, audits, lockFile, dir, cleanup, start: () => startComputerUse(opts) };
}
const records = (logged) => logged.filter((x) => x && x.actionId);

test('happy path: two actions, two log calls, counts, lock released', async () => {
  const t = await setup({ script: HAPPY });
  try {
    const ctrl = await t.start();
    assert.ok(liveSessions().has(ctrl.sid));
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'done');
    assert.equal(out.summary, 'all good');
    assert.equal(out.counts.proposed, 2); assert.equal(out.counts.done, 2);
    assert.equal(records(t.logged).length, 2);
    for (const r of out.records) assert.equal(actionRecordError(r), null);
    assert.equal(t.rt.rest.find((r) => r.path === '/v1/sessions').body.provider.auth.token, TOKEN);
    assert.ok(!existsSync(t.lockFile));
    assert.equal(liveSessions().size, 0);
    const last = t.emitted.at(-1);
    assert.equal(last.ev, 'cu'); assert.equal(last.p.state, 'ended'); assert.equal(last.p.ev, 'state');
    assert.ok(t.emitted.some((e) => e.p.ev === 'action'));
  } finally { await t.cleanup(); }
});

const REFUSALS = [
  ['flagOff', { deps: { flagOn: () => false } }],
  ['teamOff', { deps: { teamEnabled: () => false } }],
  ['halted', { deps: { halt: { isHalted: () => true, onHalt: () => () => {} } } }],
  ['notAllowed', { opts: { guardrail: computerUsePolicyOf({ computerUse: { allowed: false } }) } }],
  ['realDesktopOff', { deps: { settings: { realDesktop: false, keys: { 'gemini-live': '${GK}' } } } }],
  ['goalSecret', { opts: { goal: 'log in with sk-abcdefghijklmnopqrstuvwx' } }],
  ['privateRequired', { opts: { guardrail: computerUsePolicyOf({ computerUse: { realDesktop: true, privateAppRequired: true } }) } }],
  ['unpriced', { opts: { model: 'mystery-model' } }],
  ['noKey', { deps: { env: {} } }],
  ['unattendedMissing', { opts: { mode: 'unattended' }, deps: { resolveTarget: undefined } }],
  ['noRuntime', { deps: { resolveTarget: undefined } }],
];
for (const [code, over] of REFUSALS) {
  test(`preflight refusal: ${code}`, async () => {
    const t = await setup(over);
    try {
      await assert.rejects(t.start(), (e) => e instanceof CuControlError && e.code === code && e.message.startsWith(CU_MESSAGES[code].split('<')[0].slice(0, 20)));
      assert.equal(t.calls.startSession, 0);
      assert.equal(t.calls.launch + t.calls.attach, 0);
      assert.ok(!existsSync(t.lockFile));
    } finally { await t.cleanup(); }
  });
}

test('preflight refusal: the broker refuses realtime sessions', async () => {
  const t = await setup({ deps: { env: { GK: TOKEN, WORCA_BROKER_URL: 'https://broker.example' } } });
  try {
    await assert.rejects(t.start(), (e) => e.code === 'broker');
    assert.equal(t.calls.attach, 0);
  } finally { await t.cleanup(); }
});

test('preflight refusal: missing macOS permission names the list; no session starts', async () => {
  const info = { apiVersion: 1, runtime: { name: 'f', version: '1', language: 'x' }, platform: 'macos', capabilities: [], providers: [], permissions: { accessibility: 'denied', 'screen-recording': 'granted' } };
  const t = await setup({ info });
  try {
    await assert.rejects(t.start(), (e) => e.code === 'permission' && /accessibility/.test(e.message) && !/screen-recording/.test(e.message));
    assert.equal(t.calls.startSession, 0);
    assert.ok(!existsSync(t.lockFile));
  } finally { await t.cleanup(); }
});

test('preflight: a denied microphone does not refuse a session that asks for no voice', async () => {
  const info = { apiVersion: 1, runtime: { name: 'f', version: '1', language: 'x' }, platform: 'macos', capabilities: [], providers: [], permissions: { accessibility: 'granted', 'screen-recording': 'granted', 'input-monitoring': 'granted', microphone: 'denied' } };
  const t = await setup({ info });
  try {
    await t.start();
    assert.equal(t.calls.startSession, 1);
  } finally { await t.cleanup(); }
});

test('review: reply reaches the runtime once; a second reply is stale', async () => {
  const script = [
    { after: 'start', send: [running, click('a1'), F('action.decision', { actionId: 'a1', verdict: 'confirm', by: 'policy', rule: 'review-words' }),
      F('review.request', { reviewId: 'rv1', actionId: 'a1', reason: 'looks risky', countdownMs: 5000, onTimeout: 'cancel' })] },
    { after: 'frame:review.reply', send: [F('action.decision', { actionId: 'a1', verdict: 'allow', by: 'person' }), done('a1'), RESULT] },
  ];
  const t = await setup({ script });
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'review');
    assert.equal(ctrl.snapshot().review.reviewId, 'rv1');
    assert.throws(() => ctrl.reply('other', 'proceed', 'ada'), (e) => e.code === 'stale-review');
    ctrl.reply('rv1', 'proceed', 'ada');
    assert.throws(() => ctrl.reply('rv1', 'proceed', 'ada'), (e) => e.code === 'stale-review');
    const out = await ctrl.done;
    assert.equal(t.rt.frames.filter((f) => f.type === 'review.reply').length, 1);
    assert.equal(out.records[0].review.outcome, 'proceed');
    assert.equal(out.records[0].review.by, 'ada');
    assert.equal(out.records[0].outcome, 'done');
    assert.ok(t.emitted.some((e) => e.p.ev === 'review-resolved' && e.p.outcome === 'proceed'));
    assert.throws(() => ctrl.reply('rv1', 'proceed', 'ada'), (e) => e.code === 'not-live');
  } finally { await t.cleanup(); }
});

test('review: a timeout deny is timeout-cancel and the action is cancelled', async () => {
  const script = [{ after: 'start', send: [running, click('a1'), F('action.decision', { actionId: 'a1', verdict: 'confirm', by: 'policy' }),
    F('review.request', { reviewId: 'rv1', actionId: 'a1', reason: '', countdownMs: 10, onTimeout: 'cancel' }),
    F('action.decision', { actionId: 'a1', verdict: 'deny', by: 'timeout' }), RESULT] }];
  const t = await setup({ script });
  try {
    const out = await (await t.start()).done;
    assert.equal(out.records[0].review.outcome, 'timeout-cancel');
    assert.equal(out.records[0].outcome, 'cancelled');
    assert.equal(out.counts.cancelled, 1);
    assert.equal(records(t.logged).length, 1);
    assert.equal(t.emitted.filter((e) => e.p.ev === 'review')[0].p.review.countdownMs, 10);
  } finally { await t.cleanup(); }
});

test('takeover: state taken-over, handback sent, audit written', async () => {
  const script = [
    { after: 'start', send: [running, F('takeover', { cause: 'mouse', at: 1 })] },
    { after: 'frame:handback', send: [running, RESULT] },
  ];
  const t = await setup({ script });
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'taken-over');
    assert.equal(ctrl.snapshot().takenOver.cause, 'mouse');
    assert.ok(t.audits.some((a) => a.line === 'Computer use: control handed to the person (mouse)'));
    ctrl.handback('done typing', 'ada');
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'done');
    assert.deepEqual(t.rt.frames.find((f) => f.type === 'handback').data, { note: 'done typing' });
  } finally { await t.cleanup(); }
});

test('abort: stop is sent and the end is stopped', async () => {
  const script = [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [F('result', { status: 'stopped', summary: '', actions: { proposed: 0, allowed: 0, confirmed: 0, denied: 0, done: 0, failed: 0 } })] }];
  const ac = new AbortController();
  const t = await setup({ script, opts: { signal: ac.signal } });
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'running');
    ac.abort();
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'stopped');
    assert.equal(t.rt.frames.find((f) => f.type === 'stop').data.reason, 'run-stopped');
    assert.ok(!t.rt.rest.some((r) => r.path === '/v1/kill'));
  } finally { await t.cleanup(); }
});

test('abort: a runtime that ignores stop is killed after the grace period', async () => {
  const ac = new AbortController();
  const t = await setup({ script: [{ after: 'start', send: [running, click('a1')] }], opts: { signal: ac.signal } });
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().counts.proposed === 1);
    ac.abort();
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'stopped');
    assert.ok(t.rt.rest.some((r) => r.path === '/v1/kill'));
    assert.equal(out.records[0].outcome, 'not-run');
    assert.equal(out.records[0].error.message, 'session ended before the action ran');
    assert.equal(records(t.logged).length, 1);
  } finally { await t.cleanup(); }
});

test('halt kills the runtime at once and ends killed', async () => {
  let fire;
  const halt = { isHalted: () => false, onHalt: (cb) => { fire = cb; return () => {}; } };
  const t = await setup({ script: [{ after: 'start', send: [running] }], deps: { halt } });
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'running');
    fire();
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'killed');
    assert.ok(t.rt.rest.some((r) => r.path === '/v1/kill'));
    assert.ok(!existsSync(t.lockFile));
  } finally { await t.cleanup(); }
});

test('killAllLive kills every live session and returns the count', async () => {
  const t = await setup({ script: [{ after: 'start', send: [running] }] });
  try {
    const ctrl = await t.start();
    assert.equal(await killAllLive({ by: 'ada' }), 1);
    assert.equal((await ctrl.done).endStatus, 'killed');
    assert.equal(await killAllLive(), 0);
  } finally { await t.cleanup(); }
});

test('budget: usage past the cap sends stop budget and ends budget', async () => {
  const usage = F('usage', { provider: 'gemini-live', model: MODEL, cumulative: { inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: 50_000_000, framesSent: 3, audioSeconds: 1, sessionSeconds: 2 } });
  const script = [{ after: 'start', send: [running, usage] }, { after: 'frame:stop', send: [RESULT] }];
  const t = await setup({ script });
  try {
    const out = await (await t.start()).done;
    assert.equal(t.rt.frames.find((f) => f.type === 'stop').data.reason, 'budget');
    assert.equal(out.endStatus, 'budget');
    assert.ok(out.usd >= 1);
    assert.ok(t.booked.reduce((a, b) => a + b, 0) >= 1);
    assert.equal(out.usage.framesSent, 3);
  } finally { await t.cleanup(); }
});

test('leaks: the key never appears in an emit, a log line or the outcome', async () => {
  const script = [{ after: 'start', send: [running,
    F('say', { text: `my key is ${TOKEN}`, role: 'model' }),
    F('say', { text: 'private words', role: 'person' }),
    F('log', { level: 'info', message: `provider said ${TOKEN}` }),
    F('action.proposed', { actionId: 'a1', kind: 'type', source: 'model', args: { text: TOKEN, length: TOKEN.length }, target: { app: null, point: null, element: null } }),
    allow('a1'), done('a1', false, { error: { kind: 'input', message: `failed with ${TOKEN}` } }), RESULT] }];
  const t = await setup({ script });
  try {
    const out = await (await t.start()).done;
    const all = JSON.stringify([t.emitted, t.logged, out]);
    assert.ok(!all.includes(TOKEN));
    assert.ok(!all.includes('private words'));
    assert.ok(t.logged.some((x) => x.kind === 'computer-use-say' && x.text === '(the person spoke)'));
    assert.ok(isValidActionRecord(out.records[0]));
  } finally { await t.cleanup(); }
});

test('busy: a second attended start is refused; a lock of a dead pid is taken over', async () => {
  const t = await setup({ script: [{ after: 'start', send: [running] }] });
  try {
    const first = await t.start();
    await assert.rejects(startComputerUse(t.opts), (e) => e.code === 'busy');
    first.stop('test', 'ada');
    await first.done;
    assert.ok(!existsSync(t.lockFile));
    writeFileSync(t.lockFile, JSON.stringify({ pid: 2 ** 22 + 12345, runId: 'old', sid: 'x', startedAt: 'then' }));
    const second = await startComputerUse(t.opts);
    assert.equal(JSON.parse((await import('node:fs')).readFileSync(t.lockFile, 'utf8')).pid, process.pid);
    second.stop('test', 'ada');
    await second.done;
  } finally { await t.cleanup(); }
});

test('steer refuses a secret in the text', async () => {
  const t = await setup({ script: [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [RESULT] }] });
  try {
    const ctrl = await t.start();
    assert.throws(() => ctrl.steer('use sk-abcdefghijklmnopqrstuvwx', 'ada'), (e) => e.code === 'goalSecret');
    ctrl.steer('go left', 'ada');
    await until(() => t.rt.frames.some((f) => f.type === 'steer'));
    ctrl.stop('bye', 'ada');
    await ctrl.done;
  } finally { await t.cleanup(); }
});

test('an illegal transition is logged as a warning and the state is kept', async () => {
  const script = [{ after: 'start', send: [running, F('phase', { phase: 'ended' }), F('phase', { phase: 'running' }), RESULT] }];
  const t = await setup({ script });
  try {
    const ctrl = await t.start();
    const out = await ctrl.done;
    assert.ok(t.logged.some((x) => x.level === 'warn' && /ended → running/.test(x.text)));
    assert.equal(ctrl.snapshot().state, 'ended');
    assert.equal(out.endStatus, 'done');
  } finally { await t.cleanup(); }
});

test('a halt written while the session is starting kills it once it is live', async () => {
  let halted = false;
  const halt = { isHalted: () => halted, onHalt: () => () => {} };   // the edge already passed: no callback will fire
  const t = await setup({ script: [{ after: 'start', send: [running] }], deps: { halt } });
  const resolveTarget = t.opts.deps.resolveTarget;
  t.opts.deps.resolveTarget = async (...a) => { halted = true; return resolveTarget(...a); };
  try {
    const ctrl = await t.start();
    const out = await ctrl.done;
    assert.equal(out.endStatus, 'killed');
    assert.ok(t.rt.rest.some((r) => r.path === '/v1/kill'));
  } finally { await t.cleanup(); }
});

test('a throwing book still releases the lock and resolves done', async () => {
  const usage = F('usage', { provider: 'gemini-live', model: MODEL, cumulative: { inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: 50_000_000, framesSent: 3, audioSeconds: 1, sessionSeconds: 2 } });
  const t = await setup({ script: [{ after: 'start', send: [running, usage] }, { after: 'frame:stop', send: [RESULT] }], opts: { book: () => { throw new Error('ledger down'); } } });
  try {
    const out = await (await t.start()).done;
    assert.ok(out.endStatus);
    assert.ok(!existsSync(t.lockFile));
    assert.equal(liveSessions().size, 0);
  } finally { await t.cleanup(); }
});

test('the attended lock is held until the runtime has closed', async () => {
  let releaseClose; const gate = new Promise((r) => { releaseClose = r; });
  const wire = createWireRuntime();
  const runtime = {
    ...wire,
    attach: async (o) => { const h = await wire.attach(o); return { ...h, close: async () => { await gate; return h.close(); } }; },
  };
  const t = await setup({ script: HAPPY, deps: { runtime } });
  try {
    const ctrl = await t.start();
    await until(() => t.emitted.some((e) => e.p.ev === 'state' && e.p.state === 'ended'));
    assert.ok(existsSync(t.lockFile), 'lock still held while close is pending');
    await assert.rejects(t.start(), (e) => e.code === 'busy');
    releaseClose();
    await ctrl.done;
    assert.ok(!existsSync(t.lockFile));
  } finally { releaseClose(); await t.cleanup(); }
});

test('_cuLog maps the log kind and level per record type', async () => {
  const { RunHarness } = await import('../src/core/run-harness.mjs');
  const seen = [];
  const fake = { _log: (source, level, text, attr) => seen.push({ source, level, text, attr }) };
  const attr = { nodeId: 'n1', executionId: 'e1' };
  const action = { v: 1, sid: 's', actionId: 'a1', n: 0, kind: 'click', source: 'model', app: null, element: null, point: null, args: {}, verdict: 'allow', decidedBy: 'policy', rule: null, reason: null, review: null, outcome: 'done', axCheck: null, durationMs: 1, error: null, proposedAt: new Date().toISOString(), endedAt: new Date().toISOString() };
  RunHarness.prototype._cuLog.call(fake, action, attr);
  RunHarness.prototype._cuLog.call(fake, { kind: 'computer-use-say', level: 'info', text: 'hi' }, attr);
  RunHarness.prototype._cuLog.call(fake, { kind: 'computer-use-log', level: 'debug', text: 'rt' }, attr);
  RunHarness.prototype._cuLog.call(fake, { kind: 'computer-use-log', level: 'bogus', text: 'x' }, attr);
  assert.equal(seen[0].attr.kind, 'computer-use'); assert.equal(seen[0].level, 'info'); assert.equal(seen[0].attr.cu, action);
  assert.equal(seen[1].attr.kind, 'computer-use-say'); assert.equal(seen[1].level, 'info');
  assert.equal(seen[2].attr.kind, 'computer-use-log'); assert.equal(seen[2].level, 'debug');
  assert.equal(seen[3].level, 'info');
});

/** A target double with the shape unattendedRuntimeTarget returns: attach to the fake runtime, count dispose calls. */
function sandboxTarget(t, counter) {
  return { kind: 'attach', baseUrl: t.rt.baseUrl, secret: SECRET, sandbox: { backend: 'docker', id: 'box-1', image: 'worca-cu-desktop' },
    dispose: async (reason) => { counter.reasons.push(reason); } };
}

test('unattended: the sandbox backstop gets the compiled session limit, not the card field', async () => {
  const counter = { reasons: [] }; let seen = null;
  const t = await setup({ script: HAPPY, opts: { mode: 'unattended', sandbox: 'docker', projectKey: 'pk', step: { budgetUsd: 1 } } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async (rc) => { seen = rc; return sandboxTarget(t, counter); };
  try {
    const ctrl = await t.start();
    const sent = t.rt.rest.find((r) => r.path === '/v1/sessions').body;
    assert.ok(sent.policy.maxDurationMs > 0);
    assert.equal(seen.maxMinutes, sent.policy.maxDurationMs / 60_000);
    await ctrl.done;
  } finally { await t.cleanup(); }
});

test('unattended: attaches through the sandbox target and disposes it', async () => {
  // done
  let counter = { reasons: [] }; let seen = null;
  let t = await setup({ script: HAPPY, opts: { mode: 'unattended', sandbox: 'docker', runExecEnvKind: 'e2b', projectKey: 'pk', step: { budgetUsd: 1, maxMinutes: 3 } } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async (rc) => { seen = rc; return sandboxTarget(t, counter); };
  try {
    const ctrl = await t.start();
    assert.equal(ctrl.snapshot().mode, 'unattended');
    assert.deepEqual(ctrl.snapshot().sandbox, { backend: 'docker', id: 'box-1', image: 'worca-cu-desktop' });
    assert.equal(seen.sandbox, 'docker'); assert.equal(seen.runExecEnvKind, 'e2b'); assert.equal(seen.projectKey, 'pk');
    assert.equal(seen.provider, 'gemini-live'); assert.equal(seen.maxMinutes, 3); assert.equal(seen.executionId, 'e1');
    assert.equal(t.calls.attach, 1);
    const sent = t.rt.rest.find((r) => r.path === '/v1/sessions').body;
    assert.equal(sent.policy.pauseOnTimeout, 'cancel'); assert.equal(sent.policy.reviewOnTimeout, 'cancel');
    assert.ok(sent.policy.pauseBeforeMs >= 15000);
    await ctrl.done;
    assert.equal(counter.reasons.length, 1);
  } finally { await t.cleanup(); }
  // stop
  counter = { reasons: [] };
  const ac = new AbortController();
  t = await setup({ script: [{ after: 'start', send: [running] }, { after: 'frame:stop', send: [F('result', { status: 'stopped', summary: '', actions: { proposed: 0, allowed: 0, confirmed: 0, denied: 0, done: 0, failed: 0 } })] }], opts: { mode: 'unattended', signal: ac.signal } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async () => sandboxTarget(t, counter);
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'running');
    ac.abort();
    assert.equal((await ctrl.done).endStatus, 'stopped');
    assert.equal(counter.reasons.length, 1);
  } finally { await t.cleanup(); }
  // halt
  counter = { reasons: [] }; let fire;
  t = await setup({ script: [{ after: 'start', send: [running] }], opts: { mode: 'unattended' }, deps: { halt: { isHalted: () => false, onHalt: (cb) => { fire = cb; return () => {}; } } } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async () => sandboxTarget(t, counter);
  try {
    const ctrl = await t.start();
    await until(() => ctrl.snapshot().state === 'running');
    fire();
    assert.equal((await ctrl.done).endStatus, 'killed');
    assert.equal(counter.reasons.length, 1);
  } finally { await t.cleanup(); }
  // a start that fails after the target exists still disposes it
  counter = { reasons: [] };
  t = await setup({ opts: { mode: 'unattended' }, info: { apiVersion: 1, runtime: { name: 'f', version: '1', language: 'x' }, platform: 'macos', capabilities: [], providers: [], permissions: { accessibility: 'denied' } } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async () => sandboxTarget(t, counter);
  try {
    await assert.rejects(t.start(), (e) => e.code === 'permission');
    assert.equal(counter.reasons.length, 1);
  } finally { await t.cleanup(); }
});

test('unattended: a thrown CuSandboxError surfaces with its message and class', async () => {
  const t = await setup({ opts: { mode: 'unattended' } });
  t.opts.deps.resolveTarget = undefined;
  t.opts.deps.unattendedRuntimeTarget = async () => { throw new CuSandboxError('sandboxDesktop'); };
  try {
    await assert.rejects(t.start(), (e) => e instanceof CuSandboxError && e.message === CU_SANDBOX_MESSAGES.sandboxDesktop({}) && e.errorClass === 'transient');
    assert.equal(t.calls.attach, 0);
  } finally { await t.cleanup(); }
});
