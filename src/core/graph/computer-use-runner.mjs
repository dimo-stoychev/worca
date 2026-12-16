// src/core/graph/computer-use-runner.mjs
// The executor of a `computer-use` card: starts ONE computer-use session through the controller, waits for it,
// writes the two run-store outputs (the result md and the action log) and maps the session's end to the node's
// outcome. Nothing visual passes through here: the outputs hold ActionRecords and counters only.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { startComputerUse, CuControlError } from '../computer-use/controller.mjs';
import { unattendedRuntimeTarget } from '../computer-use/sandbox/target.mjs';
import { CuSandboxError } from '../computer-use/sandbox/target.mjs';
import { priceCuUsage } from '../computer-use/cost.mjs';
import { materializeOutputs } from './script-runner.mjs';
import { DEFAULT_CU_MODEL } from '../../shared/computer-use/catalog.mjs';
import { CU_MESSAGES } from '../../shared/computer-use/control.mjs';

/** The goal sent to the model is cut here (the controller scans and the runtime accepts a bounded goal). */
export const GOAL_MAX = 8000;

const DEFAULT_PROVIDER = 'gemini-live';
const USAGE_KEYS = ['framesSent', 'audioSeconds', 'sessionSeconds', 'inputTextTokens', 'inputAudioTokens', 'inputImageTokens', 'outputTextTokens', 'outputAudioTokens'];

/** The error of a computer-use card that did not end `done`. `errorClass` null lands on the node's '*' row (pause as
 *  REASON.ERROR, resumable, never retried); 'policy' (a preflight refusal) is the same row, named; 'cu_budget' pauses as
 *  REASON.CU_BUDGET. */
export class CuStepError extends Error {
  constructor(message, { errorClass = null, code = null, endStatus = null } = {}) {
    super(message);
    this.name = 'CuStepError';
    this.errorClass = errorClass;
    this.code = code;
    this.endStatus = endStatus;
  }
}

/** One readable run-log line for an ActionRecord: `✓ click "Send" in Mail (allowed after review by <person>)`. */
export function cuLine(rec) {
  const mark = rec.outcome === 'done' ? '✓' : rec.outcome === 'not-run' ? '–' : '✗';
  const target = rec.element?.name ? ` "${rec.element.name}"` : (rec.args?.text !== undefined ? ` "${rec.args.text}"` : '');
  const where = rec.app?.name ? ` in ${rec.app.name}` : '';
  let why = '';
  if (rec.verdict === 'deny') why = `denied${rec.rule ? `: ${rec.rule}` : ''}`;
  else if (rec.review) {
    const r = rec.review;
    why = r.outcome === 'proceed' || r.outcome === 'timeout-proceed' ? `allowed after review${r.by ? ` by ${r.by}` : ' (timed out)'}`
      : `cancelled in review${r.by ? ` by ${r.by}` : ''}`;
  } else if (rec.verdict === 'allow') why = 'allowed';
  if (rec.outcome === 'failed' && rec.error?.message) why = why ? `${why}; ${rec.error.message}` : rec.error.message;
  return `${mark} ${rec.kind}${target}${where}${why ? ` (${why})` : ''}`;
}

/** A sandbox that would not start: the step fails with the sandbox's own sentence; its errorClass (config, transient,
 *  policy) decides what the node's error row does with it. */
function sandboxFailure(err) {
  return new CuStepError(err.message, { errorClass: err.errorClass ?? null, code: err.code });
}

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
const usd = (n) => `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
const cell = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

/** The goal text: the card's own `config.goal`, then the wired `goal` input's text. @returns {{goal:string, truncated:boolean}} */
export function buildGoal(configGoal, portText) {
  const parts = [typeof configGoal === 'string' ? configGoal.trim() : '', typeof portText === 'string' ? portText.trim() : ''].filter(Boolean);
  const goal = parts.join('\n\n');
  return goal.length > GOAL_MAX ? { goal: goal.slice(0, GOAL_MAX), truncated: true } : { goal, truncated: false };
}

function resultMd({ endStatus, summary, counts, durationMs, usd: cost, records }) {
  const lines = [
    '# Computer use result', '',
    `- Status: ${endStatus}`,
    `- Summary: ${cell(summary) || '(none)'}`,
    `- Actions: ${counts.proposed} proposed, ${counts.done} done, ${counts.denied} denied, ${counts.cancelled} cancelled, ${counts.failed} failed`,
    `- Duration: ${Math.round((durationMs || 0) / 1000)} s`,
    `- Cost: ${usd(cost)}`, '',
  ];
  if (records.length) {
    lines.push('| n | kind | app | element | verdict | outcome |', '| --- | --- | --- | --- | --- | --- |');
    for (const r of records) {
      lines.push(`| ${r.n} | ${cell(r.kind)} | ${cell(r.app?.name)} | ${cell(r.element?.name)} | ${cell(r.verdict)} | ${cell(r.outcome)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/** Map the controller's refusal to the node error: the message is the plain-words CU_MESSAGES text. */
function refusal(err) {
  const known = typeof err?.code === 'string' && Object.hasOwn(CU_MESSAGES, err.code);
  return new CuStepError(err.message, { errorClass: 'policy', code: known ? err.code : (err?.code ?? null) });
}

/**
 * @param {object} ctx  the execution context (executor.mjs); `ctx.cu` carries the engine's side of the contract:
 *   `{ log(rec), book(usd), remainingBudgetUsd(), guardrail, setName, machine, teamEnabled, deps?,
 *   runExecEnvKind, projectExecConfig(kind), projectKey, mock }` (the last four feed an unattended session's sandbox)
 * @returns {Promise<{summary:string, outputs:object, verdict:null, warnings:string[], sessionId:null, cu:object}>}
 */
export async function runComputerUseExecution(ctx) {
  const { node, ports = {}, outputs = {}, bindings = {} } = ctx;
  const cfg = node?.config && typeof node.config === 'object' ? node.config : {};
  const cu = ctx.cu || {};
  const emitEvent = typeof ctx.onEvent === 'function' ? ctx.onEvent : () => {};
  const warnings = [];

  // A resumed execution keeps its paths: start from scratch like a script does.
  for (const o of Object.values(outputs)) if (o?.path) await rm(o.path, { force: true });
  for (const o of Object.values(outputs)) if (o?.path) await mkdir(dirname(o.path), { recursive: true });

  const portPath = bindings.goal?.path;
  const portText = portPath ? await readFile(portPath, 'utf8').catch(() => '') : '';
  const { goal, truncated } = buildGoal(cfg.goal, portText);
  if (truncated) warnings.push(`The goal is longer than ${GOAL_MAX} characters; it was cut to ${GOAL_MAX}.`);

  const provider = cfg.provider ?? DEFAULT_PROVIDER;
  const model = cfg.model ?? DEFAULT_CU_MODEL[provider];
  const mode = cfg.mode ?? 'attended';
  const startedAt = Date.now();

  let controller;
  try {
    controller = await startComputerUse({
      goal, mode, provider, model, judgeModel: cfg.judgeModel,
      step: { app: cfg.app, maxActions: cfg.maxActions, maxMinutes: cfg.maxMinutes, budgetUsd: cfg.budgetUsd },
      setName: cu.setName, runId: ctx.pipelineId ?? null, nodeId: ctx.nodeId ?? node?.id, executionId: ctx.executionId,
      remainingRunBudgetUsd: typeof cu.remainingBudgetUsd === 'function' ? cu.remainingBudgetUsd() : null,
      signal: ctx.signal, pipelineDir: ctx.pipelineDir ?? null,
      emit: (ev, p) => emitEvent({ type: 'cu', ev, ...p }),
      log: cu.log, book: cu.book, guardrail: cu.guardrail,
      sandbox: cfg.sandbox ?? null, runExecEnvKind: cu.runExecEnvKind ?? null, projectExecConfig: cu.projectExecConfig ?? null,
      projectKey: cu.projectKey ?? null, mock: cu.mock === true, onPhase: cu.onPhase ?? null,
      deps: { settings: cu.machine, unattendedRuntimeTarget, teamEnabled: () => cu.teamEnabled !== false, ...(cu.deps || {}) },
    });
  } catch (err) {
    if (err instanceof CuControlError) throw refusal(err);
    if (err instanceof CuSandboxError) throw sandboxFailure(err);
    throw err;
  }

  // Who pressed Stop on the session: the controller audits it but does not return it. The registry holds this same
  // object, so a wrapper here sees every control-plane stop.
  let stoppedBy = null;
  const stopSession = controller.stop;
  controller.stop = (reason, by) => { stoppedBy ??= by ?? null; return stopSession(reason, by); };

  const res = await controller.done;
  const records = Array.isArray(res.records) ? res.records : [];
  const counts = res.counts || { proposed: 0, done: 0, denied: 0, cancelled: 0, failed: 0 };
  const durationMs = Date.now() - startedAt;
  const snap = controller.snapshot();
  const outcome = {
    sid: controller.sid, provider, model, endStatus: res.endStatus, counts: { ...counts },
    usage: Object.fromEntries(USAGE_KEYS.map((k) => [k, Number.isFinite(res.usage?.[k]) ? res.usage[k] : 0])),
    usd: res.usd ?? 0, budgetUsd: snap.budgetUsd ?? null,
    ...(snap.sandbox ? { sandbox: snap.sandbox } : {}),
  };
  // The realtime/judge split is priced here: the browser holds no price table.
  const priced = priceCuUsage({ provider, model, cumulative: res.usage, judge: res.usage?.judge });
  outcome.parts = priced.parts;
  outcome.priced = priced.priced;

  // The outputs are written for EVERY ending, so a failed or stopped session still leaves its log behind.
  const resultPath = outputs.result?.path;
  const actionsPath = outputs.actions?.path;
  if (resultPath) await writeFile(resultPath, resultMd({ endStatus: res.endStatus, summary: res.summary, counts, durationMs, usd: res.usd, records }), 'utf8');
  if (actionsPath) await writeFile(actionsPath, JSON.stringify({ v: 1, sid: controller.sid, endStatus: res.endStatus, records }, null, 2) + '\n', 'utf8');

  const fail = (message, extra) => Object.assign(new CuStepError(message, extra), { cu: outcome });
  switch (res.endStatus) {
    case 'done': break;
    case 'stopped':
      // The run's own signal ended it: the run is stopping or pausing, so unwind as the abort does. Otherwise a
      // person pressed Stop on the session itself.
      if (ctx.signal?.aborted) throw ctx.signal.reason ?? abortError();
      throw fail(`Computer use was stopped by ${stoppedBy || 'the person'}.`, { endStatus: 'stopped' });
    case 'budget':
      throw fail(`Computer use reached its session budget (${usd(res.usd)}).`, { errorClass: 'cu_budget', endStatus: 'budget' });
    default:
      throw fail(res.error?.message || `Computer use ended: ${res.endStatus}.`, { endStatus: res.endStatus });
  }

  const tokens = await materializeOutputs(ports, outputs, null, node?.id);
  return {
    summary: (typeof res.summary === 'string' && res.summary.trim()) ? res.summary.trim().slice(0, 500) : 'Computer use finished.',
    outputs: tokens, verdict: null, warnings, sessionId: null, cu: outcome,
  };
}
