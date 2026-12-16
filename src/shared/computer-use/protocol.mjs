// src/shared/computer-use/protocol.mjs
// Wire contract v1 between worca and a computer-use runtime: WebSocket text
// frames (subprotocol `worca-cu.v1`) plus the REST shapes (start spec, info,
// status, result). Hand-written validators in the style of
// src/core/chat/channel-protocol.mjs — no schema library.
//
// Zero imports on purpose: this file is served to the browser (/src/shared).
//
// Envelope: { v, type, sid, seq, ts, data }. `seq` is per-direction from 1 with
// no gaps; tracking gaps/duplicates is the adapter's job — the validator only
// checks seq is a positive integer. Unknown fields in a known type are rejected.
// Version rule: within v1 only additive optional changes.

export const CU_PROTOCOL_VERSION = 1;
export const CU_PROTOCOL_VERSIONS = Object.freeze([1]);
export const CU_WS_SUBPROTOCOL = 'worca-cu.v1';
export const MAX_FRAME_BYTES = 64 * 1024;

const en = (list) => Object.freeze([...list]);
export const REALTIME_PROVIDERS = en(['gemini-live', 'openai-realtime']);
export const SESSION_MODES = en(['attended', 'unattended']);
export const RUNTIME_PHASES = en(['starting', 'running', 'review', 'taken-over', 'stopping', 'ended']);
export const END_STATUSES = en(['done', 'failed', 'stopped', 'killed', 'timeout', 'budget', 'lost-control-plane']);
export const ACTION_KINDS = en(['click', 'move', 'drag', 'scroll', 'type', 'key', 'open-app', 'open-url', 'wait', 'done']);
export const ACTION_SOURCES = en(['model', 'reflex', 'instant']);
export const VERDICTS = en(['allow', 'confirm', 'deny']);
export const DECIDED_BY = en(['policy', 'floor', 'judge', 'person', 'timeout']);
export const AX_CHECK = en(['match', 'snapped', 'mismatch', 'unavailable', 'skipped']);
export const TAKEOVER_CAUSES = en(['mouse', 'escape-twice', 'hotkey', 'worca']);
export const ERROR_KINDS = en(['permission', 'provider', 'protocol', 'capture', 'input', 'policy', 'budget', 'internal']);
export const PERMISSIONS = en(['screen-recording', 'accessibility', 'input-monitoring', 'microphone']);
export const PERMISSION_STATES = en(['granted', 'denied', 'not-determined', 'not-applicable']);
export const RUNTIME_FRAMES = en(['hello', 'phase', 'action.proposed', 'action.decision', 'action.done', 'review.request', 'takeover', 'say', 'usage', 'log', 'error', 'result', 'pong']);
export const WORCA_FRAMES = en(['review.reply', 'steer', 'takeover.request', 'handback', 'stop', 'ping']);

const PLATFORMS = ['macos', 'windows', 'linux'];
const CAPABILITIES = ['ax-check', 'reflex', 'judge', 'overlay', 'private-app', 'takeover-mouse', 'takeover-escape', 'voice', 'gemini-live', 'openai-realtime'];
const LOG_LEVELS = ['debug', 'info', 'warn', 'error'];

// ---- combinators: each returns (value, path) => string|null (null = valid) ----

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bad = (p, what) => `${p} must be ${what}`;

const str = (max, min = 1) => (v, p) => (typeof v === 'string' && v.length >= min && v.length <= max
  ? null : bad(p, min === 0 && max === Infinity ? 'a string' : `a string of ${min}..${max} characters`));
const anyStr = (v, p) => (typeof v === 'string' ? null : bad(p, 'a string'));
const num = (v, p) => (typeof v === 'number' && Number.isFinite(v) ? null : bad(p, 'a finite number'));
const int = (min, max = Number.MAX_SAFE_INTEGER) => (v, p) => (Number.isInteger(v) && v >= min && v <= max
  ? null : bad(p, `an integer from ${min} to ${max}`));
const bool = (v, p) => (typeof v === 'boolean' ? null : bad(p, 'a boolean'));
const oneOf = (list) => (v, p) => (list.includes(v) ? null : bad(p, `one of ${list.join(', ')}`));
const lit = (x) => (v, p) => (v === x ? null : bad(p, `${JSON.stringify(x)}`));
const nullable = (fn) => (v, p) => (v === null ? null : fn(v, p));
const arr = (item, max = 1000) => (v, p) => {
  if (!Array.isArray(v)) return bad(p, 'an array');
  if (v.length > max) return bad(p, `an array of at most ${max} items`);
  for (let i = 0; i < v.length; i++) {
    const e = item(v[i], `${p}[${i}]`);
    if (e) return e;
  }
  return null;
};
const exactObj = (req, opt = {}) => (v, p) => {
  if (!isObj(v)) return bad(p, 'an object');
  for (const k of Object.keys(v)) {
    if (!(k in req) && !(k in opt)) return `${p}.${k} is not an allowed field`;
  }
  for (const [k, fn] of Object.entries(req)) {
    if (!(k in v)) return `${p}.${k} is required`;
    const e = fn(v[k], `${p}.${k}`);
    if (e) return e;
  }
  for (const [k, fn] of Object.entries(opt)) {
    if (v[k] === undefined) continue;
    const e = fn(v[k], `${p}.${k}`);
    if (e) return e;
  }
  return null;
};

// A secret-looking string: bearer header, provider key shapes, JWTs, or a serialized auth token.
const TOKEN_RE = /\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{8,}|\bAIza[A-Za-z0-9_-]{20,}|\beyJ[A-Za-z0-9_-]{10,}\.|["']?token["']?\s*[:=]\s*["']?[A-Za-z0-9_.-]{12,}/i;
const noToken = (fn) => (v, p) => {
  const e = fn(v, p);
  if (e) return e;
  return TOKEN_RE.test(v) ? `${p} must not contain a token or credential` : null;
};

// ---- shared shapes ----

const objectOnly = (v, p) => (isObj(v) ? null : bad(p, 'an object'));
const point = exactObj({ x: num, y: num });
const screenPoint = exactObj({ x: num, y: num, space: lit('screen-points') });
const frame = exactObj({ x: num, y: num, w: num, h: num });
const target = exactObj({
  app: nullable(exactObj({ id: str(256), name: str(256) })),
  point: nullable(screenPoint),
  element: nullable(exactObj({ role: str(64), name: str(200, 0), frame })),
});
const errorObj = exactObj({ kind: oneOf(ERROR_KINDS), message: str(500, 0) });
const counts = exactObj({ proposed: int(0), allowed: int(0), confirmed: int(0), denied: int(0), done: int(0), failed: int(0) });
const resultShape = exactObj({ status: oneOf(END_STATUSES), summary: str(4000, 0), actions: counts });

const ARGS = {
  click: exactObj({ button: oneOf(['left', 'right', 'middle']), count: int(1, 3) }),
  move: exactObj({}),
  drag: exactObj({ to: point }),
  scroll: exactObj({ dx: num, dy: num }),
  key: exactObj({ combo: str(64) }),
  'open-url': exactObj({ url: str(2048) }),
  wait: exactObj({ ms: int(0, 60000) }),
  done: exactObj({ summary: str(2000, 0) }),
};
const typeArgs = (v, p) => {
  const e = exactObj({ length: int(0) }, { text: str(2000, 0), redacted: lit(true) })(v, p);
  if (e) return e;
  if (v.redacted === true && v.text !== undefined) return `${p} must not carry text when redacted is true`;
  return null;
};
const openAppArgs = (v, p) => {
  const e = exactObj({}, { bundleId: str(256), name: str(256) })(v, p);
  if (e) return e;
  return v.bundleId === undefined && v.name === undefined ? `${p} needs bundleId or name` : null;
};
const actionArgs = (kind) => (v, p) => (kind === 'type' ? typeArgs(v, p)
  : kind === 'open-app' ? openAppArgs(v, p)
    : ARGS[kind](v, p));

const tokenCounts = {
  inputTextTokens: int(0), inputAudioTokens: int(0), inputImageTokens: int(0), outputTextTokens: int(0),
  outputAudioTokens: int(0), framesSent: int(0), audioSeconds: num, sessionSeconds: num,
};
const nonNeg = (v, p) => num(v, p) || (v >= 0 ? null : bad(p, 'not negative'));
for (const k of ['audioSeconds', 'sessionSeconds']) tokenCounts[k] = nonNeg;

// ---- frame payloads ----

const RUNTIME_DATA = {
  hello: exactObj({
    apiVersion: int(1),
    runtime: exactObj({ name: str(100), version: str(100), language: str(50) }),
    platform: oneOf(PLATFORMS),
    capabilities: arr(oneOf(CAPABILITIES), 50),
  }),
  phase: exactObj({ phase: oneOf(RUNTIME_PHASES) }, { reason: str(500, 0) }),
  'action.proposed': (v, p) => {
    const e = exactObj(
      { actionId: str(100), kind: oneOf(ACTION_KINDS), source: oneOf(ACTION_SOURCES), args: objectOnly, target },
      { providerLatencyMs: int(0) },
    )(v, p);
    return e || actionArgs(v.kind)(v.args, `${p}.args`);
  },
  'action.decision': exactObj(
    { actionId: str(100), verdict: oneOf(VERDICTS), by: oneOf(DECIDED_BY) },
    { rule: str(120, 0), reason: str(500, 0) },
  ),
  'action.done': exactObj(
    { actionId: str(100), ok: bool, axCheck: oneOf(AX_CHECK), durationMs: int(0) },
    { error: errorObj },
  ),
  'review.request': exactObj({
    reviewId: str(100), actionId: str(100), reason: str(500, 0), countdownMs: int(0, 30000), onTimeout: oneOf(['cancel', 'proceed']),
  }),
  takeover: exactObj({ cause: oneOf(TAKEOVER_CAUSES), at: int(0) }),
  say: exactObj({ text: str(2000, 0), role: oneOf(['model', 'person']) }),
  usage: exactObj(
    { provider: oneOf(REALTIME_PROVIDERS), model: str(200), cumulative: exactObj(tokenCounts) },
    { judge: exactObj({ model: str(200), inputTokens: int(0), outputTokens: int(0), calls: int(0) }) },
  ),
  log: exactObj({ level: oneOf(LOG_LEVELS), message: noToken(str(2000, 0)) }),
  error: exactObj({ kind: oneOf(ERROR_KINDS), message: str(500, 0), fatal: bool }),
  result: resultShape,
  pong: exactObj({ nonce: str(100) }),
};

const WORCA_DATA = {
  'review.reply': exactObj({ reviewId: str(100), decision: oneOf(['proceed', 'cancel']) }),
  steer: exactObj({ text: str(2000) }),
  'takeover.request': exactObj({}),
  handback: exactObj({}, { note: str(500, 0) }),
  stop: exactObj({ reason: str(200, 0) }),
  ping: exactObj({ nonce: str(100) }),
};

const TABLES = { 'runtime->worca': RUNTIME_DATA, 'worca->runtime': WORCA_DATA };

/** Plain-words reason the frame is invalid, or null when it is valid. */
export function frameError(direction, obj) {
  const table = TABLES[direction];
  if (!table) return `unknown direction ${String(direction)}`;
  if (!isObj(obj)) return 'frame must be an object';
  const type = typeof obj.type === 'string' ? obj.type : '';
  if (!Object.hasOwn(table, type)) return `unknown frame type ${JSON.stringify(obj.type)} for ${direction}`;
  const e = exactObj({
    v: lit(CU_PROTOCOL_VERSION), type: lit(type), sid: str(200), seq: int(1), ts: int(0), data: () => null,
  })(obj, 'frame');
  if (e) return `${type}: ${e}`;
  const d = table[type](obj.data, 'data');
  return d ? `${type}: ${d}` : null;
}

export function isValidFrame(direction, obj) {
  return frameError(direction, obj) === null;
}

/** Serialize a frame (either direction); throws when invalid or over MAX_FRAME_BYTES. */
export function encodeFrame(obj) {
  const dir = isObj(obj) && Object.hasOwn(RUNTIME_DATA, obj.type) ? 'runtime->worca'
    : isObj(obj) && Object.hasOwn(WORCA_DATA, obj.type) ? 'worca->runtime' : null;
  if (!dir) throw new Error(`cannot encode frame: unknown frame type ${JSON.stringify(isObj(obj) ? obj.type : obj)}`);
  const err = frameError(dir, obj);
  if (err) throw new Error(`cannot encode frame: ${err}`);
  const text = JSON.stringify(obj);
  if (byteLength(text) > MAX_FRAME_BYTES) throw new Error(`cannot encode frame: larger than ${MAX_FRAME_BYTES} bytes`);
  return text;
}

/** Parse one received text frame. Binary / non-string input is a protocol error. */
export function decodeFrame(direction, text) {
  if (typeof text !== 'string') return { ok: false, error: 'binary frames are not allowed; frames are text only' };
  if (byteLength(text) > MAX_FRAME_BYTES) return { ok: false, error: `frame is larger than ${MAX_FRAME_BYTES} bytes` };
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { ok: false, error: 'frame is not valid JSON' }; }
  const err = frameError(direction, parsed);
  return err ? { ok: false, error: err } : { ok: true, frame: parsed };
}

function byteLength(s) {
  return typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : s.length;
}

// ---- REST shapes ----

const auth = exactObj({ kind: lit('bearer'), token: str(4096) });
const providerSpec = exactObj({ id: oneOf(REALTIME_PROVIDERS), model: str(200), auth });
const startSpecShape = exactObj({
  goal: str(8000),
  mode: oneOf(SESSION_MODES),
  provider: providerSpec,
  policy: exactObj({
    allowApps: arr(str(256)), denyApps: arr(str(256)), reviewActions: arr(oneOf(ACTION_KINDS)), denyActions: arr(oneOf(ACTION_KINDS)),
    reviewWords: arr(str(200)), pauseBeforeMs: int(0, 30000), privateApp: nullable(exactObj({ id: str(256) })),
    maxActions: int(0), maxDurationMs: int(0), budgetUsd: nullable(nonNeg),
  }, {
    reviewApps: arr(str(256)), reviewTimeoutMs: int(0), reviewOnTimeout: oneOf(['cancel', 'proceed']),
    pauseOnTimeout: oneOf(['cancel', 'proceed']), redactSecureFields: bool,
  }),
}, { judge: exactObj({ provider: oneOf(REALTIME_PROVIDERS), model: str(200), auth }), locale: str(35) });

const infoShape = (v, p) => {
  const e = exactObj({
    apiVersion: int(1),
    runtime: exactObj({ name: str(100), version: str(100), language: str(50) }),
    platform: oneOf(PLATFORMS),
    capabilities: arr(oneOf(CAPABILITIES), 50),
    permissions: exactObj({}, Object.fromEntries(PERMISSIONS.map((k) => [k, oneOf(PERMISSION_STATES)]))),
    providers: arr(oneOf(REALTIME_PROVIDERS), 10),
  })(v, p);
  return e;
};
const statusShape = exactObj({ sid: str(200), phase: oneOf(RUNTIME_PHASES), startedAt: int(0), lastSeq: int(0) });

export const startSpecError = (v) => startSpecShape(v, 'startSpec');
export const isValidStartSpec = (v) => startSpecError(v) === null;
export const isValidInfo = (v) => infoShape(v, 'info') === null;
export const isValidStatus = (v) => statusShape(v, 'status') === null;
export const isValidResult = (v) => resultShape(v, 'result') === null;
