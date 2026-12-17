// src/core/computer-use/controller.mjs
// The one worca-side driver of a computer-use session: preflight, start, frame handling, controls and endings.
// It talks to a runtime only through the adapter boundary (runtime-adapter.mjs). Nothing visual is kept: the
// run log holds ActionRecords (control.mjs), never a frame, screenshot or audio.
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createWireRuntime } from './runtime-adapter.mjs';
import { checkComputerUseAllowed, compileStartPolicy, computerUsePolicyOf } from './policy.mjs';
import { resolveCuProviderKey, CU_BROKER_MESSAGE } from './keys.mjs';
import { createCostMeter } from './cost.mjs';
import * as realHalt from './halt.mjs';
import { registerLive, unregisterLive } from './registry.mjs';
import { DEFAULT_CU_JUDGE } from '../../shared/computer-use/catalog.mjs';
import { PERMISSIONS, ERROR_KINDS } from '../../shared/computer-use/protocol.mjs';
import { nextSessionState, scrubRecordArgs, CU_MESSAGES } from '../../shared/computer-use/control.mjs';
import { realtimePriceFor } from '../list-prices.mjs';
import { hasTokenShape } from '../mcp-secrets.mjs';
import { redactSecrets, createRedactor } from '../redact.mjs';
import { unattendedStartPolicy } from './sandbox/policy.mjs';
import { flagEnabled } from '../flags.mjs';
import { effectiveComputerUseEnabled } from '../policy/effective.mjs';
import { computerUseSettings } from '../settings.mjs';
import { worcaHome } from '../projects.mjs';
import { appendAudit } from '../artifacts.mjs';

const KILL_AFTER_MS = 3000;
const OVERRUN_MS = 30000;
const USAGE_EVERY_MS = 1000;
const PERSON_SPOKE = '(the person spoke)';
const WIRE_POLICY_KEYS = ['allowApps', 'denyApps', 'reviewActions', 'denyActions', 'reviewWords', 'pauseBeforeMs', 'privateApp', 'maxActions', 'maxDurationMs', 'budgetUsd',
  'reviewApps', 'reviewTimeoutMs', 'reviewOnTimeout', 'pauseOnTimeout', 'redactSecureFields'];

/** `code` is 'no-review' | 'stale-review' | 'not-live' | 'busy' | 'start-failed' | 'broker' | a CU_MESSAGES key. */
export class CuControlError extends Error {
  constructor(code, message) {
    super(message ?? CU_MESSAGES[code] ?? code);
    this.name = 'CuControlError';
    this.code = code;
  }
}

const fill = (code, vars = {}) => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`<${k}>`, v ?? ''), CU_MESSAGES[code]);
const refuse = (code, vars) => new CuControlError(code, fill(code, vars));
const looksSecret = (t) => typeof t === 'string' && (hasTokenShape(t) || redactSecrets(t) !== t);

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/** One attended session per machine. Returns a release() or null when another live session holds the lock. */
function acquireAttendedLock(file, info) {
  mkdirSync(dirname(file), { recursive: true });
  const body = JSON.stringify(info);
  for (let attempt = 0; attempt < 3; attempt++) {
    try { writeFileSync(file, body, { flag: 'wx' }); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      let held = null;
      try { held = JSON.parse(readFileSync(file, 'utf8')); } catch { /* unreadable: treat as stale */ }
      if (held && pidAlive(held.pid)) return null;
      rmSync(file, { force: true });
      if (attempt === 2) return null;
    }
  }
  return {
    update(patch) { try { writeFileSync(file, JSON.stringify({ ...info, ...patch })); } catch { /* best effort */ } },
    release() {
      try {
        const cur = JSON.parse(readFileSync(file, 'utf8'));
        if (cur.pid === info.pid && cur.startedAt === info.startedAt) rmSync(file, { force: true });
      } catch { /* gone already */ }
    },
  };
}

async function defaultResolveTarget({ mode, runCtx, settings, unattendedRuntimeTarget }) {
  if (mode === 'attended') {
    let binPath = settings.runtimeBin ?? null;
    if (!binPath) {
      try { binPath = (await (await import('./install.mjs')).installedRuntimeBin()) ?? null; } catch { binPath = null; }
    }
    return binPath ? { kind: 'launch', binPath } : { error: 'noRuntime' };
  }
  const t = typeof unattendedRuntimeTarget === 'function' ? await unattendedRuntimeTarget(runCtx) : null;
  return t && t.baseUrl && t.secret
    ? { kind: 'attach', baseUrl: t.baseUrl, secret: t.secret, dispose: t.dispose, sandbox: t.sandbox ?? null }
    : { error: 'unattendedMissing' };
}

/**
 * Preflight, start and drive one session. Rejects with a CuControlError when a preflight step refuses (no runtime is
 * started then). The returned controller's `done` always resolves.
 */
export async function startComputerUse(opts) {
  const {
    goal, mode, provider, model, judgeModel, step = {}, setName, runId = null, nodeId = '', executionId = '',
    remainingRunBudgetUsd, signal, emit = () => {}, log = () => {}, book = () => {}, pipelineDir = null,
    sandbox = null, runExecEnvKind = null, projectExecConfig = null, projectKey = null, mock = false, onPhase = null,
  } = opts;
  const deps = opts.deps ?? {};
  const now = deps.now ?? Date.now;
  const env = deps.env ?? process.env;
  const halt = deps.halt ?? realHalt;
  const settings = deps.settings ?? computerUseSettings();
  const guardrail = opts.guardrail?.computerUse ? computerUsePolicyOf(opts.guardrail) : opts.guardrail;

  // 1. may it start
  const allowed = checkComputerUseAllowed({
    flagOn: (deps.flagOn ?? (() => flagEnabled('computerUse')))(),
    teamEnabled: (deps.teamEnabled ?? (() => effectiveComputerUseEnabled({ local: { value: true }, team: null })))(),
    halted: halt.isHalted(), guardrail, setName, mode, machine: { realDesktop: settings.realDesktop },
  });
  if (!allowed.ok) throw new CuControlError(allowed.code, allowed.message);
  // 2. goal scan
  if (looksSecret(goal)) throw refuse('goalSecret');
  // 3. policy
  const compiled = compileStartPolicy({ guardrail, step, remainingRunBudgetUsd, setName });
  if (!compiled.ok) throw new CuControlError(compiled.code, compiled.message);
  const policy = mode === 'unattended' ? unattendedStartPolicy(compiled.policy) : compiled.policy;
  // 4. prices
  const judgeId = judgeModel ?? DEFAULT_CU_JUDGE[provider];
  for (const id of [model, judgeId]) if (!realtimePriceFor(id)) throw refuse('unpriced', { model: id ?? '' });
  // 5. keys
  const key = resolveCuProviderKey(provider, { settings: { computerUse: settings }, env });
  if (!key.ok) throw key.code === 'broker' ? new CuControlError('broker', CU_BROKER_MESSAGE) : refuse('noKey', { provider });
  const token = key.token;
  const redactor = createRedactor([token]);
  // 6. one attended session per machine
  let lock = null;
  if (mode === 'attended') {
    const lockFile = deps.lockFile ?? join(worcaHome(), 'computer-use', 'attended.lock');
    lock = acquireAttendedLock(lockFile, { pid: process.pid, runId, sid: null, startedAt: new Date(now()).toISOString() });
    if (!lock) throw refuse('busy');
  }
  let handle = null;
  let target = null;
  const abandon = async () => {
    try { await handle?.close(); } catch { /* closing a failed start */ }
    try { await target?.dispose?.('start failed'); } catch { /* the sandbox is removed best-effort */ }
    lock?.release();
  };
  let session;
  try {
    // 7. halted
    if (halt.isHalted()) throw refuse('halted');
    // 8. target
    const sandboxLog = (line, level = 'info') => log({ kind: 'computer-use-log', level, text: redactor.text(String(line)) });
    const runCtx = {
      mode, runId, nodeId, executionId, signal, projectKey, sandbox, runExecEnvKind, projectExecConfig, mock,
      provider, judgeProvider: provider, maxMinutes: Number(policy.maxDurationMs) / 60_000, log: sandboxLog, onPhase: typeof onPhase === 'function' ? onPhase : null,
    };
    const resolveTarget = deps.resolveTarget ?? ((c) => defaultResolveTarget({ ...c, settings, unattendedRuntimeTarget: deps.unattendedRuntimeTarget }));
    const resolved = await resolveTarget({ mode, runCtx });
    if (!resolved || resolved.error) throw refuse(resolved?.error ?? 'noRuntime');
    target = resolved;   // kept before anything else can throw: abandon() removes a sandbox that was made but not used
    const runtime = deps.runtime ?? createWireRuntime();
    const safeLog = (line) => log({ kind: 'computer-use-log', level: 'debug', text: redactor.text(String(line)) });
    try {
      handle = target.kind === 'attach'
        ? await runtime.attach({ baseUrl: target.baseUrl, secret: target.secret })
        : await runtime.launch({ binPath: target.binPath, log: safeLog });
    } catch (err) {
      throw new CuControlError('noRuntime', redactor.text(err?.message || CU_MESSAGES.noRuntime));
    }
    // 9. permissions (a platform that does not report an entry has nothing to grant)
    const perms = handle.info?.permissions ?? {};
    // The spec built below never asks for voice, so Microphone is not needed.
    const missing = PERMISSIONS.filter((p) => p !== 'microphone').filter((p) => {
      const s = perms[p];
      return s === undefined ? handle.info?.platform === 'macos' : s !== 'granted' && s !== 'not-applicable';
    });
    if (missing.length) throw refuse('permission', { list: missing.join(', ') });
    // start
    const wirePolicy = Object.fromEntries(WIRE_POLICY_KEYS.map((k) => [k, policy[k]]));
    const spec = {
      goal, mode, provider: { id: provider, model, auth: { kind: 'bearer', token } },
      judge: { provider, model: judgeId, auth: { kind: 'bearer', token } }, policy: wirePolicy,
      ...(typeof (deps.locale ?? settings.locale) === 'string' && (deps.locale ?? settings.locale) ? { locale: deps.locale ?? settings.locale } : {}),
    };
    try { session = await handle.startSession(spec); } catch (err) {
      throw err instanceof CuControlError ? err
        : new CuControlError(err?.kind === 'permission' ? 'permission' : 'start-failed', redactor.text(err?.message || 'The computer-use session could not start.'));
    }
  } catch (err) {
    await abandon();
    throw err;
  }
  return drive({ ...opts, deps, now, halt, policy, redactor, handle, session, lock, target, provider, model, step });
}

function drive(o) {
  const { goal: _goal, mode, provider, model, nodeId = '', executionId = '', runId = null, signal, emit = () => {}, log = () => {}, book = () => {}, pipelineDir = null, deps, now, halt, policy, redactor, handle, session, lock, target } = o;
  const sid = session.sid;
  const killAfterMs = deps.killAfterMs ?? KILL_AFTER_MS;
  const startedAtMs = now();
  // A throwing caller `book` must never skip the budget stop in onUsage or the cleanup in finish().
  const costMeter = createCostMeter({ book: (usd) => { try { book(usd); } catch (err) { logLine('error', `internal: cost booking failed: ${err?.message ?? err}`); } }, now });
  const records = [];
  const byAction = new Map();
  const counts = { proposed: 0, done: 0, denied: 0, cancelled: 0, failed: 0 };
  const usageTotals = { framesSent: 0, audioSeconds: 0, sessionSeconds: 0, inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: 0 };
  let state = 'preflight';
  let endStatus = null;
  let review = null;       // { reviewId, actionId, reason, countdownMs, onTimeout, deadline, openedAt }
  let takenOver = null;
  let lastSay = null;
  let forced = null;       // an end status we imposed: stopped | budget | killed | timeout
  let finished = false;
  let lastUsageEmit = 0;
  let lastReplyBy = null;
  let killTimer = null;
  let overrunTimer = null;
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  lock?.update({ sid });

  const R = redactor;
  const safeEmit = (ev, payload) => { try { emit(ev, R.deep(payload)); } catch { /* a listener never breaks the session */ } };
  const safeLog = (x) => { try { log(R.deep(x)); } catch { /* same */ } };
  const logLine = (level, text, kind = 'computer-use-log') => safeLog({ kind, level, text: String(text) });
  const cu = (payload) => safeEmit('cu', payload);
  const audit = (line, by) => {
    try {
      if (deps.audit) deps.audit(line, { actor: by ?? null });
      else if (pipelineDir) appendAudit(pipelineDir, line, { actor: by ?? null });
    } catch { /* audit is best-effort */ }
  };

  const snapshot = () => ({
    sid, nodeId, executionId, mode, provider, model, state, endStatus,
    ...(target?.sandbox ? { sandbox: { ...target.sandbox }, pauseBeforeMs: policy.pauseBeforeMs } : {}),
    startedAt: new Date(startedAtMs).toISOString(),
    review: review ? { reviewId: review.reviewId, actionId: review.actionId, reason: review.reason, onTimeout: review.onTimeout, deadline: review.deadline } : null,
    takenOver: takenOver ? { ...takenOver } : null,
    counts: { ...counts }, usage: { ...usageTotals }, usd: costMeter.totalUsd(), budgetUsd: policy.budgetUsd ?? null, lastSay,
  });
  const emitState = () => cu({ ev: 'state', snapshot: snapshot() });

  function move(input) {
    const r = nextSessionState(state, input);
    if (r.error) { logLine('warn', r.error); return false; }
    if (!r.changed) return false;
    state = r.state;
    if (state !== 'taken-over') takenOver = null;
    if (state !== 'review') review = null;
    emitState();
    return true;
  }

  // ---- records ----
  const iso = (ms) => new Date(ms).toISOString();
  function finalise(rec, outcome, extra = {}) {
    if (rec.final) return;
    Object.assign(rec.record, { outcome, endedAt: iso(now()) }, extra);
    rec.final = true;
    if (outcome === 'done') counts.done += 1;
    else if (outcome === 'failed') counts.failed += 1;
    else if (outcome === 'denied') counts.denied += 1;
    else if (outcome === 'cancelled') counts.cancelled += 1;
    safeLog(rec.record);
  }
  const redactFn = (t) => (looksSecret(t) ? '[redacted]' : R.text(t));

  function onProposed(d) {
    const t = d.target ?? {};
    const record = {
      v: 1, sid, actionId: d.actionId, n: records.length, kind: d.kind, source: d.source,
      app: t.app ? { id: t.app.id, name: t.app.name } : null,
      element: t.element ? { role: t.element.role, name: t.element.name } : null,
      point: t.point ? { x: t.point.x, y: t.point.y } : null,
      args: scrubRecordArgs(d.kind, d.args, { privateAppId: policy.privateApp?.id, appId: t.app?.id, redact: redactFn }),
      verdict: null, decidedBy: null, rule: null, reason: null, review: null,
      outcome: 'not-run', axCheck: null, durationMs: null, error: null, proposedAt: iso(now()), endedAt: null,
    };
    const rec = { record, final: false, review: null };
    records.push(rec);
    byAction.set(d.actionId, rec);
    counts.proposed += 1;
    cu({ ev: 'action', record });
  }

  function onDecision(d) {
    const rec = byAction.get(d.actionId);
    if (!rec) return;
    if (review && review.actionId === d.actionId) { closeReview(rec, d); return; }
    Object.assign(rec.record, { verdict: d.verdict, decidedBy: d.by, rule: d.rule ?? null, reason: d.reason ?? null });
    if (d.verdict === 'deny') finalise(rec, 'denied');
  }

  function closeReview(rec, d) {
    const r = review;
    const outcome = d.by === 'person' ? (d.verdict === 'deny' ? 'cancel' : 'proceed')
      : (d.verdict === 'deny' ? 'timeout-cancel' : 'timeout-proceed');
    const by = d.by === 'person' ? lastReplyBy : null;
    lastReplyBy = null;
    rec.record.review = { reviewId: r.reviewId, reason: r.reason, countdownMs: r.countdownMs, onTimeout: r.onTimeout, outcome, by, waitedMs: Math.max(0, now() - r.openedAt) };
    Object.assign(rec.record, { verdict: d.verdict, decidedBy: d.by, rule: d.rule ?? rec.record.rule, reason: d.reason ?? rec.record.reason });
    review = null;
    cu({ ev: 'review-resolved', reviewId: r.reviewId, outcome, by });
    if (d.verdict === 'deny') finalise(rec, 'cancelled');
    if (state === 'review') move({ reviewClosed: true });
  }

  function onReviewRequest(d) {
    const rec = byAction.get(d.actionId);
    review = { reviewId: d.reviewId, actionId: d.actionId, reason: d.reason, countdownMs: d.countdownMs, onTimeout: d.onTimeout, deadline: now() + d.countdownMs, openedAt: now() };
    if (!move({ reviewOpened: true })) emitState();
    cu({ ev: 'review', review: { reviewId: d.reviewId, actionId: d.actionId, reason: d.reason, countdownMs: d.countdownMs, onTimeout: d.onTimeout, deadline: review.deadline, action: rec ? { ...rec.record } : null } });
  }

  function onUsage(d) {
    const c = d.cumulative ?? {};
    for (const k of Object.keys(usageTotals)) usageTotals[k] = c[k] ?? usageTotals[k];
    costMeter.onUsage(d);
    const usd = costMeter.totalUsd();
    if (now() - lastUsageEmit >= USAGE_EVERY_MS) {
      lastUsageEmit = now();
      cu({ ev: 'usage', usd, budgetUsd: policy.budgetUsd ?? null, usage: { ...usageTotals } });
    }
    if (typeof policy.budgetUsd === 'number' && usd >= policy.budgetUsd && !forced) {
      forced = 'budget';
      sendStop('budget');
    }
  }

  function onFrame(f) {
    const d = f.data;
    switch (f.type) {
      case 'phase': move({ phase: d.phase }); break;
      case 'action.proposed': onProposed(d); break;
      case 'action.decision': onDecision(d); break;
      case 'review.request': onReviewRequest(d); break;
      case 'action.done': {
        const rec = byAction.get(d.actionId);
        if (!rec || rec.final) break;
        finalise(rec, d.ok ? 'done' : 'failed', {
          axCheck: d.axCheck, durationMs: d.durationMs,
          error: d.error ? { kind: d.error.kind, message: R.text(d.error.message).slice(0, 500) } : null,
        });
        break;
      }
      case 'takeover':
        takenOver = { cause: d.cause, at: d.at };
        move({ takeover: true });
        cu({ ev: 'takeover', cause: d.cause, at: d.at });
        audit(`Computer use: control handed to the person (${d.cause})`, null);
        break;
      case 'say': {
        const person = d.role === 'person';
        lastSay = person ? PERSON_SPOKE : R.text(d.text).slice(0, 280);
        logLine('info', person ? PERSON_SPOKE : d.text, 'computer-use-say');
        cu({ ev: 'say', role: d.role, text: lastSay });
        break;
      }
      case 'usage': onUsage(d); break;
      case 'log': logLine(d.level, d.message); break;
      case 'error':
        logLine('error', `${d.kind}: ${d.message}`);
        if (d.fatal) move({ stopSent: true });
        cu({ ev: 'error', kind: d.kind, message: d.message, fatal: d.fatal });
        break;
      case 'result': finish({ status: d.status, summary: d.summary }); break;
      default: break; // hello and pong are the adapter's
    }
  }

  // ---- ending ----
  async function finish({ status, summary = '', error = null }) {
    if (finished) return;
    finished = true;
    clearTimeout(killTimer); clearTimeout(overrunTimer);
    unsubHalt(); signal?.removeEventListener?.('abort', onAbort);
    endStatus = forced ?? status;
    for (const rec of records) {
      finalise(rec, 'not-run', { error: { kind: 'internal', message: 'session ended before the action ran' } });
      if (rec.record.review == null && review && review.actionId === rec.record.actionId) {
        rec.record.review = { reviewId: review.reviewId, reason: review.reason, countdownMs: review.countdownMs, onTimeout: review.onTimeout, outcome: 'run-stopped', by: null, waitedMs: Math.max(0, now() - review.openedAt) };
      }
    }
    review = null;
    // The lock, the registry entry and `done` are released only after the runtime process is gone, and always:
    // a throwing `book` must not leave the machine locked or `done` unresolved.
    try {
      costMeter.flush();
      if (state !== 'ended') { state = 'ended'; takenOver = null; }
      cu({ ev: 'state', state: 'ended', snapshot: snapshot() });
    } catch (err) {
      logLine('error', `internal: ${err?.message ?? err}`);
    } finally {
      try { await handle.close(); } catch { /* the runtime is already gone */ }
      try { await target?.dispose?.(endStatus === 'done' ? 'session ended' : `session ${endStatus}`); } catch { /* removed best-effort; the sandbox's own timeout is the backstop */ }
      lock?.release();
      unregisterLive(sid);
      resolveDone(R.deep({
        endStatus, summary, records: records.map((r) => ({ ...r.record })), counts: { ...counts },
        usd: costMeter.totalUsd(), usage: { ...usageTotals }, error,
      }));
    }
  }

  function sendStop(reason) {
    try { session.send({ type: 'stop', data: { reason } }); } catch { /* stream already closing */ }
    move({ stopSent: true });
  }

  let stopRequested = false;
  async function hardKill(status) {
    if (finished) return;
    forced = forced === 'budget' && status === 'stopped' ? forced : status;
    try { await handle.kill(); } catch { /* it may already be dead */ }
    await finish({ status });
  }

  function requestStop(reason, status) {
    if (finished || stopRequested) return;   // a repeated Stop must not restart the kill timer
    stopRequested = true;
    if (!forced) forced = status;
    sendStop(reason);
    session.stop(reason).catch(() => {});
    clearTimeout(killTimer);
    killTimer = setTimeout(async () => {
      if (finished) return;
      try { await handle.kill(); } catch { /* it may already be dead */ }
      await finish({ status });
    }, killAfterMs);
    killTimer.unref?.();
  }

  const onAbort = () => requestStop('run-stopped', 'stopped');
  const unsubHalt = (deps.halt ?? halt).onHalt(() => hardKill('killed')) ?? (() => {});
  const maxMs = (policy.maxDurationMs ?? 0) + OVERRUN_MS;
  overrunTimer = setTimeout(() => hardKill('timeout'), maxMs);
  overrunTimer.unref?.();

  // ---- controls ----
  const live = () => { if (finished) throw new CuControlError('not-live', 'This computer-use session has ended.'); };
  const secretFree = (text) => { if (looksSecret(text)) throw refuse('goalSecret'); };
  const controller = {
    sid,
    snapshot,
    records: () => records.map((r) => R.deep({ ...r.record })),
    reply(reviewId, decision, by) {
      live();
      if (!review) throw new CuControlError('no-review', 'No review is waiting.');
      if (review.reviewId !== reviewId || review.replied) throw new CuControlError('stale-review', 'That review is no longer open.');
      session.send({ type: 'review.reply', data: { reviewId, decision } });
      review.replied = true;
      lastReplyBy = by ?? null;
      audit(`Computer use: review ${decision === 'proceed' ? 'approved' : 'cancelled'}`, by);
    },
    takeover(by) { live(); session.send({ type: 'takeover.request', data: {} }); audit('Computer use: the person asked to take over', by); },
    handback(note, by) {
      live();
      if (state !== 'taken-over') throw new CuControlError('not-live', 'The person is not in control.');
      session.send({ type: 'handback', data: note ? { note } : {} });
      cu({ ev: 'handback' });
      move({ phase: 'running' });
      audit('Computer use: control handed back to the model', by);
    },
    steer(text, by) { live(); secretFree(text); session.send({ type: 'steer', data: { text } }); audit('Computer use: the person steered the session', by); },
    stop(reason, by) { if (finished) return; audit('Computer use: stopped by the person', by); requestStop(reason ?? '', 'stopped'); },
    kill: () => hardKill('killed'),
    done,
  };

  registerLive(controller);
  move({ phase: 'starting' });
  // The latch may have been set while the session was starting (launch awaits): onHalt only fires on a new edge.
  if ((deps.halt ?? halt).isHalted()) { hardKill('killed'); }
  if (signal?.aborted) onAbort(); else signal?.addEventListener?.('abort', onAbort, { once: true });

  (async () => {
    try {
      for await (const f of session.frames) {
        if (finished) break;
        try { onFrame(f); } catch (err) { logLine('error', `internal: ${err?.message ?? err}`); }
      }
      if (!finished) await finish({ status: 'failed', error: { kind: 'protocol', message: 'The computer-use stream ended without a result.' } });
    } catch (err) {
      const lost = /stopped answering|closed the stream early/.test(err?.message ?? '');
      await finish({
        status: lost ? 'lost-control-plane' : 'failed',
        error: { kind: ERROR_KINDS.includes(err?.kind) ? err.kind : 'internal', message: R.text(err?.message ?? 'The computer-use session failed.').slice(0, 500) },
      });
    }
  })();
  return controller;
}
