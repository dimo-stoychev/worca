// src/shared/graph/verdict.mjs
// The verdict vocabulary: severities, what blocks, and the two readers the
// engine's conditional outputs (`when: blocking|clean`) and the UI both need.
// Moved verbatim out of src/core/protocol.mjs, which re-exports them: protocol
// imports node:fs/promises, so it can never be loaded in a browser, and the
// composer/run monitor need exactly these five symbols.

/**
 * Severity ranking used throughout the pipeline. Order is significant:
 * earlier entries are more severe. "critical" and "major" are *blocking*.
 */
export const SEVERITIES = ['critical', 'major', 'minor', 'suggestion'];

export const BLOCKING = new Set(['critical', 'major']);

/** Words agents and other engines write for the four severities. */
const SEVERITY_ALIASES = Object.freeze({
  blocker: 'critical', p0: 'critical', severe: 'critical', fatal: 'critical',
  high: 'major', p1: 'major', important: 'major',
  low: 'minor', p3: 'minor', nit: 'minor', nitpick: 'minor', trivial: 'minor',
  info: 'suggestion', suggest: 'suggestion', optional: 'suggestion',
});

const severityOf = (value) => {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return SEVERITIES.includes(v) ? v : (SEVERITY_ALIASES[v] || null);
};

/** True for one of SEVERITIES or a known alias (case and spacing ignored). */
export function isKnownSeverity(value) {
  return severityOf(value) !== null;
}

/**
 * Normalize an arbitrary value to one of SEVERITIES. Anything unrecognised —
 * a misspelling, a new word, a missing severity — is "major", i.e. blocking:
 * silence is not approval, and a wrong guess costs one bounded fix cycle.
 */
export function normalizeSeverity(value) {
  return severityOf(value) || 'major';
}

/**
 * True if a review contains any critical or major issue, or asks for a re-check (withRecheck).
 * @param {{issues: Array}} review
 * @returns {boolean}
 */
export function hasBlocking(review) {
  if (review?.recheck === true) return true;
  if (!review || !Array.isArray(review.issues)) return false;
  return review.issues.some((i) => BLOCKING.has(normalizeSeverity(i?.severity)));
}

/**
 * The subset of issues that are critical or major.
 * @param {{issues: Array}} review
 * @returns {Array}
 */
export function blockingIssues(review) {
  if (!review || !Array.isArray(review.issues)) return [];
  return review.issues.filter((i) => BLOCKING.has(normalizeSeverity(i?.severity)));
}

/**
 * A loop's first verdict that lists critical or major items under `fixed` (the plan refiner's, which judges the
 * plan it wrote itself) routes as blocking once, so a second cycle re-reads those fixes; later cycles gate on
 * `issues` alone. The added `recheck` flag is what hasBlocking reads; blockingIssues stays the open issues.
 * @param {{issues: Array, fixed?: Array}|null} review
 * @param {number} ordinal  the execution's 1-based ordinal on its node
 */
export function withRecheck(review, ordinal) {
  if (!review || ordinal !== 1 || !Array.isArray(review.fixed)) return review;
  return review.fixed.some((i) => BLOCKING.has(normalizeSeverity(i?.severity))) ? { ...review, recheck: true } : review;
}

/** Longest stop reason kept; a longer one is cut and ends in an ellipsis. */
export const STOP_REASON_MAX = 2000;

/**
 * Read a verdict's optional `stopped` field: `{ reason }` for a valid stop, `null` for no stop
 * (absent, null or false), `undefined` for a present but malformed field (the caller warns and routes as today).
 * The reason is trimmed, its whitespace runs collapsed, and clipped to STOP_REASON_MAX.
 * @param {unknown} value
 * @returns {{reason: string}|null|undefined}
 */
export function stoppedOf(value) {
  if (value === null || value === undefined || value === false) return null;
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.reason !== 'string') return undefined;
  const reason = value.reason.replace(/\s+/g, ' ').trim();
  if (!reason) return undefined;
  return { reason: reason.length > STOP_REASON_MAX ? `${reason.slice(0, STOP_REASON_MAX - 1).trimEnd()}…` : reason };
}

/**
 * True when an already-normalised review carries a stop. Never re-validates, never throws.
 * @param {{stopped?: {reason?: string}}|null|undefined} review
 * @returns {boolean}
 */
export function isStopped(review) {
  const r = review?.stopped?.reason;
  return typeof r === 'string' && r !== '';
}
