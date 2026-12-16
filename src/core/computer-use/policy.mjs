// src/core/computer-use/policy.mjs
// Computer-use policy: may a session start, and what policy does the runtime get. Pure; no I/O.
// Failures are RETURNED, never thrown: `{ ok:false, code, message }` (code is a key of CU_MESSAGES).

import { CU_GUARDRAIL_DEFAULTS, CU_MESSAGES } from '../../shared/computer-use/control.mjs';

const fail = (code, name) => ({ ok: false, code, message: CU_MESSAGES[code].replaceAll('<name>', name ?? '') });

/** The guardrail set's `computerUse` block laid over CU_GUARDRAIL_DEFAULTS. @returns {object} a CuGuardrail */
export function computerUsePolicyOf(guardrailSettings) {
  const block = guardrailSettings && typeof guardrailSettings.computerUse === 'object' && guardrailSettings.computerUse
    ? guardrailSettings.computerUse : {};
  const out = { ...CU_GUARDRAIL_DEFAULTS, ...block };
  for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) out[k] = [...v];
  return out;
}

/**
 * May a computer-use session start? First failure wins, in this order:
 * flagOff, teamOff, halted, notAllowed, realDesktopOff, realDesktopSet (the last two only for mode 'attended').
 * @returns {{ok:true}|{ok:false, code:string, message:string}}
 */
export function checkComputerUseAllowed({ flagOn, teamEnabled, halted, guardrail, setName, mode, machine } = {}) {
  if (!flagOn) return fail('flagOff', setName);
  if (!teamEnabled) return fail('teamOff', setName);
  if (halted) return fail('halted', setName);
  if (!guardrail || guardrail.allowed === false) return fail('notAllowed', setName);
  if (mode === 'attended' && !machine?.realDesktop) return fail('realDesktopOff', setName);
  if (mode === 'attended' && !guardrail.realDesktop) return fail('realDesktopSet', setName);
  return { ok: true };
}

const minOf = (...xs) => Math.min(...xs.filter((x) => typeof x === 'number' && Number.isFinite(x)));

/**
 * Compile the `StartSpec.policy` for one step. A step may only narrow the set, never widen it.
 * Returns `{ ok:true, policy }` or `{ ok:false, code, message }` (codes: privateRequired, notAllowed).
 * `policy` also carries the additive fields reviewApps, reviewTimeoutMs, reviewOnTimeout, pauseOnTimeout and
 * redactSecureFields (always true); the protocol's `startSpecError` accepts them.
 * @returns {{ok:true, policy:object}|{ok:false, code:string, message:string}}
 */
export function compileStartPolicy({ guardrail, step = {}, remainingRunBudgetUsd, setName } = {}) {
  const g = guardrail || computerUsePolicyOf(null);
  const app = step && typeof step.app === 'string' && step.app ? step.app : null;
  if (g.privateAppRequired && !app) return fail('privateRequired', setName);
  if (app && (g.denyApps.includes(app) || (g.allowApps.length && !g.allowApps.includes(app)))) return fail('notAllowed', setName);
  return {
    ok: true,
    policy: {
      allowApps: [...g.allowApps], denyApps: [...g.denyApps],
      denyActions: [...g.denyActions], reviewActions: [...g.reviewActions],
      reviewWords: [...g.pauseWords],
      pauseBeforeMs: g.pauseBeforeMs,
      privateApp: app ? { id: app } : null,
      maxActions: minOf(step?.maxActions, g.maxActions),
      maxDurationMs: minOf(step?.maxMinutes, g.maxMinutes) * 60000,
      budgetUsd: minOf(step?.budgetUsd, g.budgetUsd, remainingRunBudgetUsd),
      reviewApps: [...g.reviewApps],
      reviewTimeoutMs: g.reviewTimeoutMs,
      reviewOnTimeout: 'cancel',
      pauseOnTimeout: 'proceed',
      redactSecureFields: true,
    },
  };
}
