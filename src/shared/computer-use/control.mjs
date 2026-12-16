// src/shared/computer-use/control.mjs
// The shared control-plane vocabulary for computer use: the session state machine, the run-log ActionRecord,
// guardrail defaults and the plain-words messages. Pure; the only import is the wire contract. Served to the
// browser (/src/shared).

import {
  END_STATUSES, ACTION_KINDS, ACTION_SOURCES, VERDICTS, DECIDED_BY, AX_CHECK, ERROR_KINDS,
} from './protocol.mjs';

const freezeDeep = (v) => {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) freezeDeep(v[k]);
  }
  return v;
};

// ---- session state machine ----

export const CU_SESSION_STATES = Object.freeze(['preflight', 'starting', 'running', 'review', 'taken-over', 'stopping', 'ended']);

export const PHASE_TO_STATE = Object.freeze({
  starting: 'starting', running: 'running', review: 'review', 'taken-over': 'taken-over', stopping: 'stopping', ended: 'ended',
});

export const CU_TRANSITIONS = freezeDeep({
  preflight: ['starting', 'ended'],
  starting: ['running', 'stopping', 'ended'],
  running: ['review', 'taken-over', 'stopping', 'ended'],
  review: ['running', 'taken-over', 'stopping', 'ended'],
  'taken-over': ['running', 'stopping', 'ended'],
  stopping: ['ended'],
  ended: [],
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function targetOf(input) {
  if (!isObj(input)) return { error: 'cu: input must be an object' };
  if ('phase' in input) {
    return Object.hasOwn(PHASE_TO_STATE, input.phase) ? { to: PHASE_TO_STATE[input.phase] } : { error: `cu: unknown phase ${JSON.stringify(input.phase)}` };
  }
  if (input.reviewOpened) return { to: 'review' };
  if (input.reviewClosed) return { to: 'running' };
  if (input.takeover) return { to: 'taken-over' };
  if (input.stopSent) return { to: 'stopping' };
  if (input.ended) {
    if (input.endStatus !== undefined && !END_STATUSES.includes(input.endStatus)) return { error: `cu: unknown end status ${JSON.stringify(input.endStatus)}` };
    return { to: 'ended' };
  }
  return { error: 'cu: unknown input' };
}

/** The next session state for an input, `{ state, changed }`, or `{ error }`. Never throws. */
export function nextSessionState(current, input) {
  if (!CU_SESSION_STATES.includes(current)) return { error: `cu: unknown state ${JSON.stringify(current)}` };
  const t = targetOf(input);
  if (t.error) return { error: t.error };
  if (t.to === current) return { state: current, changed: false };
  if (!CU_TRANSITIONS[current].includes(t.to)) return { error: `cu: ${current} → ${t.to} is not allowed` };
  return { state: t.to, changed: true };
}

// ---- action record ----

export const CU_RECORD_VERSION = 1;
export const CU_OUTCOMES = Object.freeze(['done', 'failed', 'denied', 'cancelled', 'not-run']);
export const CU_REVIEW_OUTCOMES = Object.freeze(['proceed', 'cancel', 'timeout-proceed', 'timeout-cancel', 'run-stopped']);
export const CU_EVENTS = Object.freeze(['state', 'action', 'review', 'review-resolved', 'takeover', 'handback', 'usage', 'say', 'error']);

const MAX_STRING = 4000;
const MEDIA_RE = /^data:|[A-Za-z0-9+/]{512,}={0,2}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const bad = (p, what) => `${p} must be ${what}`;
const nullable = (fn) => (v, p) => (v === null ? null : fn(v, p));
const strMax = (max, min = 0) => (v, p) => (typeof v === 'string' && v.length >= min && v.length <= max ? null : bad(p, `a string of ${min}..${max} characters`));
const nonEmpty = strMax(MAX_STRING, 1);
const intMin = (min) => (v, p) => (Number.isInteger(v) && v >= min ? null : bad(p, `an integer of at least ${min}`));
const finite = (v, p) => (typeof v === 'number' && Number.isFinite(v) ? null : bad(p, 'a finite number'));
const oneOf = (list) => (v, p) => (list.includes(v) ? null : bad(p, `one of ${list.join(', ')}`));
const iso = (v, p) => (typeof v === 'string' && ISO_RE.test(v) && !Number.isNaN(Date.parse(v)) ? null : bad(p, 'an ISO timestamp'));
const argsObj = (v, p) => (isObj(v) ? null : bad(p, 'an object'));

const exact = (req) => (v, p) => {
  if (!isObj(v)) return bad(p, 'an object');
  for (const k of Object.keys(v)) if (!(k in req)) return `${p}.${k} is not an allowed field`;
  for (const [k, fn] of Object.entries(req)) {
    if (!(k in v)) return `${p}.${k} is required`;
    const e = fn(v[k], `${p}.${k}`);
    if (e) return e;
  }
  return null;
};

const RECORD = exact({
  v: (v, p) => (v === CU_RECORD_VERSION ? null : bad(p, String(CU_RECORD_VERSION))),
  sid: nonEmpty, actionId: nonEmpty, n: intMin(0),
  kind: oneOf(ACTION_KINDS), source: oneOf(ACTION_SOURCES),
  app: nullable(exact({ id: nonEmpty, name: nonEmpty })),
  element: nullable(exact({ role: nonEmpty, name: strMax(200) })),
  point: nullable(exact({ x: finite, y: finite })),
  args: argsObj,
  verdict: nullable(oneOf(VERDICTS)), decidedBy: nullable(oneOf(DECIDED_BY)),
  rule: nullable(strMax(120)), reason: nullable(strMax(500)),
  review: nullable(exact({
    reviewId: nonEmpty, reason: strMax(500), countdownMs: intMin(0), onTimeout: oneOf(['cancel', 'proceed']),
    outcome: oneOf(CU_REVIEW_OUTCOMES), by: nullable(strMax(MAX_STRING)), waitedMs: intMin(0),
  })),
  outcome: oneOf(CU_OUTCOMES), axCheck: nullable(oneOf(AX_CHECK)), durationMs: nullable(intMin(0)),
  error: nullable(exact({ kind: oneOf(ERROR_KINDS), message: strMax(500) })),
  proposedAt: iso, endedAt: nullable(iso),
});

// No string anywhere in a record may be long or look like media: nothing visual is ever stored.
function stringError(v, p) {
  if (typeof v === 'string') {
    if (v.length > MAX_STRING) return `${p} is longer than ${MAX_STRING} characters`;
    return MEDIA_RE.test(v) ? `${p} must not hold base64 or media data` : null;
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const e = stringError(v[i], `${p}[${i}]`); if (e) return e; }
  } else if (isObj(v)) {
    for (const k of Object.keys(v)) { const e = stringError(v[k], `${p}.${k}`); if (e) return e; }
  }
  return null;
}

/** The offending field in plain words, or null when the record is valid. */
export function actionRecordError(r) {
  if (!isObj(r)) return 'record must be an object';
  return stringError(r, 'record') || RECORD(r, 'record');
}

export const isValidActionRecord = (r) => actionRecordError(r) === null;

/** What an action's args may keep in the run log: no typed text for a private app or a secret, no URL query. */
export function scrubRecordArgs(kind, args, { privateAppId, appId, redact } = {}) {
  if (!isObj(args)) return args;
  if (kind === 'type') {
    const length = Number.isInteger(args.length) ? args.length : (typeof args.text === 'string' ? args.text.length : 0);
    const text = typeof args.text === 'string' ? args.text : '';
    const priv = privateAppId != null && appId === privateAppId;
    const secret = typeof redact === 'function' && redact(text) !== text;
    if (args.redacted === true || priv || secret) return { length, redacted: true };
    return { text, length };
  }
  if (kind === 'open-url') {
    try {
      const u = new URL(args.url);
      return { ...args, url: `${u.origin}${u.pathname}` };
    } catch { return { ...args, url: '' }; }
  }
  return args;
}

// ---- snapshot ----

/**
 * @typedef {object} CuSnapshot
 * @property {string|null} sid
 * @property {string} nodeId
 * @property {string} executionId
 * @property {string} mode             attended | unattended
 * @property {string} provider
 * @property {string} model
 * @property {string} state            one of CU_SESSION_STATES
 * @property {string|null} endStatus   one of END_STATUSES once ended
 * @property {string} startedAt
 * @property {{reviewId:string, actionId:string, reason:string, onTimeout:string, deadline:number}|null} review  deadline is epoch ms
 * @property {{cause:string, at:number}|null} takenOver   cause is one of TAKEOVER_CAUSES
 * @property {{proposed:number, done:number, denied:number, cancelled:number, failed:number}} counts
 * @property {{framesSent:number, audioSeconds:number, sessionSeconds:number}} usage
 * @property {number} usd
 * @property {number|null} budgetUsd
 * @property {string|null} lastSay     at most 280 characters
 */

/** Who the session waits on: 'review', 'taken-over', or null (none, or ended). */
export function cuNeedsPerson(snapshot) {
  if (!isObj(snapshot)) return null;
  return snapshot.state === 'review' || snapshot.state === 'taken-over' ? snapshot.state : null;
}

// ---- guardrails ----

export const CU_CREDENTIAL_APPS = Object.freeze([
  'com.apple.keychainaccess', 'com.apple.Passwords', 'com.1password.1password', 'com.agilebits.onepassword7',
  'com.bitwarden.desktop', 'com.lastpass.LastPass', 'org.keepassxc.keepassxc',
]);

export const CU_GUARDRAIL_DEFAULTS = freezeDeep({
  allowed: true, realDesktop: false, allowApps: [], denyApps: [...CU_CREDENTIAL_APPS], reviewApps: [], denyActions: [],
  reviewActions: ['open-app'],
  pauseWords: ['send', 'submit', 'delete', 'delete forever', 'empty trash', 'pay', 'purchase', 'buy', 'transfer', 'publish', 'post'],
  pauseBeforeMs: 3000, reviewTimeoutMs: 30000, privateAppRequired: false, maxActions: 200, maxMinutes: 15, budgetUsd: 2,
});

// `<name>`, `<provider>`, `<model>` and `<list>` are filled in by the caller.
export const CU_MESSAGES = Object.freeze({
  flagOff: 'Computer use is off. Turn it on in Settings › Labs.',
  notAllowed: 'The guardrail set "<name>" does not allow computer use.',
  realDesktopOff: "Control of this computer's real desktop is off. Turn it on in Settings › Computer use; a native install is not sandboxed.",
  realDesktopSet: 'The guardrail set "<name>" does not allow control of the real desktop.',
  teamOff: 'Your team policy turns computer use off for this project.',
  halted: 'Computer use was stopped with "Stop all". Clear it in Settings › Computer use to start sessions again.',
  noKey: 'No API key for <provider>. Set it in Settings › Computer use.',
  unpriced: '<model> has no price in worca, so its budget cap cannot be enforced.',
  busy: 'Another computer-use session is already running on this computer.',
  permission: 'The computer-use runtime is missing macOS permissions: <list>. Open the runtime to grant them.',
  privateRequired: 'The guardrail set "<name>" requires one-app private mode: set the app on the Computer use card.',
  goalSecret: 'The goal holds something that looks like a password or token. Computer use never sends secrets to the model; take over and type it yourself.',
  unattendedMissing: 'Unattended computer use needs a sandbox with a display; it is not set up for this run.',
  noRuntime: 'The computer-use runtime is not installed.',
});
