// src/core/computer-use/sandbox/policy.mjs
// Overlay applied after compileStartPolicy for mode 'unattended': nobody watches, so no pause or review
// may end by going ahead. Pure; never loosens the policy it is given.

export const UNATTENDED_RULES = Object.freeze({ pauseOnTimeout: 'cancel', reviewOnTimeout: 'cancel', minPauseMs: 15000 });

const MAX_PAUSE_MS = 30000; // wire limit of StartSpec.policy.pauseBeforeMs
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** @param {object} policy a compiled StartSpec.policy @returns {object} a new policy */
export function unattendedStartPolicy(policy) {
  const pauseBeforeMs = Math.min(
    Math.max(num(policy.pauseBeforeMs), num(policy.reviewTimeoutMs), UNATTENDED_RULES.minPauseMs),
    MAX_PAUSE_MS,
  );
  return {
    ...policy,
    pauseBeforeMs,
    pauseOnTimeout: UNATTENDED_RULES.pauseOnTimeout,
    reviewOnTimeout: UNATTENDED_RULES.reviewOnTimeout,
  };
}
