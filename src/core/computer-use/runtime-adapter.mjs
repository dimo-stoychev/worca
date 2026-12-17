// src/core/computer-use/runtime-adapter.mjs
// The computer-use runtime boundary: whichever runtime wins the evaluation is reached through this
// contract (plans/16-12-26-evaluation-spike-and-adapter-boundary.md). createWireRuntime() is the
// client for wire protocol v1 (src/shared/computer-use/protocol.mjs): a sidecar speaking REST plus
// one WebSocket per session. Nothing imports this module yet.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import {
  CU_PROTOCOL_VERSION, CU_PROTOCOL_VERSIONS, CU_WS_SUBPROTOCOL, ERROR_KINDS, MAX_FRAME_BYTES,
  decodeFrame, encodeFrame, isValidInfo, isValidResult, isValidStatus,
} from '../../shared/computer-use/protocol.mjs';

export const CU_SECRET_MIN = 32;
const PING_EVERY_MS = 5000;
const DEAD_AFTER_MS = 15000;
const KILL_AFTER_MS = 3000;
const NAME_RE = /^[a-z][a-z0-9-]{1,31}$/;

/**
 * @typedef {{info: object, health: () => Promise<{ok: boolean, apiVersion: number}>,
 *   startSession: (spec: object) => Promise<RuntimeSession>, kill: () => Promise<void>, close: () => Promise<void>}} RuntimeHandle
 * @typedef {{sid: string, frames: AsyncIterable<object>, send: (frame: object) => void, status: () => Promise<object>,
 *   stop: (reason?: string) => Promise<void>, result: () => Promise<object>}} RuntimeSession
 * @typedef {{name: string, label: string,
 *   launch: (o: {binPath: string, env?: object, log?: (line: string) => void, timeoutMs?: number}) => Promise<RuntimeHandle>,
 *   attach: (o: {baseUrl: string, secret: string, timeoutMs?: number}) => Promise<RuntimeHandle>}} ComputerUseRuntime
 */

export class CuProtocolError extends Error {
  /** @param {string} message plain words, never a secret @param {string} [kind] one of ERROR_KINDS */
  constructor(message, kind = 'protocol') {
    super(message);
    this.name = 'CuProtocolError';
    this.kind = ERROR_KINDS.includes(kind) ? kind : 'internal';
  }
}

/** Throws `runtime adapter "<name>": <why>` unless `a` is a usable ComputerUseRuntime. */
export function assertRuntimeAdapter(a) {
  const name = a && typeof a.name === 'string' ? a.name : '?';
  const fail = (why) => { throw new Error(`runtime adapter "${name}": ${why}`); };
  if (!a || typeof a !== 'object') fail('is not an object');
  if (typeof a.name !== 'string' || !NAME_RE.test(a.name)) fail('name must match /^[a-z][a-z0-9-]{1,31}$/');
  if (typeof a.label !== 'string' || !a.label) fail('label is missing');
  if (typeof a.launch !== 'function') fail('launch is missing');
  if (typeof a.attach !== 'function') fail('attach is missing');
  return a;
}

/** @returns {ComputerUseRuntime} */
export function createWireRuntime({ name = 'worca-native', label = 'Worca native runtime' } = {}) {
  const adapter = {
    name,
    label,
    async launch({ binPath, env = {}, log = () => {}, timeoutMs = 15000 }) {
      const secret = randomBytes(32).toString('hex');
      const child = spawn(binPath, ['serve', '--stdio-hello'], {
        env: scrubbedEnv(env), stdio: ['pipe', 'pipe', 'pipe'],
      });
      child.on('error', () => {});
      child.stdin.on('error', () => {});
      // stderr is drained for the life of the child: an unread pipe fills up and freezes the runtime.
      createInterface({ input: child.stderr }).on('line', (line) => log(line.split(secret).join('[secret]')));
      try {
        const ready = await handshake(child, secret, timeoutMs, log);
        const handle = await makeHandle({ baseUrl: `http://127.0.0.1:${ready.port}`, secret, timeoutMs, child });
        if (handle.info.apiVersion !== ready.apiVersion) {
          await handle.close();
          throw new CuProtocolError('The computer-use runtime reported two different API versions.');
        }
        return handle;
      } catch (err) {
        child.kill('SIGKILL');
        throw err;
      }
    },
    async attach({ baseUrl, secret, timeoutMs = 15000 }) {
      if (typeof secret !== 'string' || secret.length < CU_SECRET_MIN) {
        throw new CuProtocolError('The computer-use runtime secret is too short.', 'internal');
      }
      return makeHandle({ baseUrl: baseUrl.replace(/\/$/, ''), secret, timeoutMs, child: null });
    },
  };
  return adapter;
}

function scrubbedEnv(extra) {
  const env = {};
  for (const k of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (process.env[k]) env[k] = process.env[k];
  return { ...env, ...extra };
}

function handshake(child, secret, timeoutMs, log) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new CuProtocolError('The computer-use runtime did not start in time.', 'internal')), timeoutMs);
    const lines = createInterface({ input: child.stdout });
    let settled = false;
    const done = (err, v) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // On success the reader stays open for the life of the child: closing it would pause stdout and freeze a chatty runtime.
      if (err) { lines.close(); reject(err); } else resolve(v);
    };
    child.once('error', () => done(new CuProtocolError('The computer-use runtime could not be started.', 'internal')));
    child.once('exit', () => done(new CuProtocolError('The computer-use runtime stopped before it was ready.', 'internal')));
    lines.once('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return done(new CuProtocolError('The computer-use runtime sent an unreadable hello.')); }
      if (!msg || msg.t !== 'ready' || !Number.isInteger(msg.port) || !Number.isInteger(msg.apiVersion)) {
        return done(new CuProtocolError('The computer-use runtime sent an unexpected hello.'));
      }
      if (!CU_PROTOCOL_VERSIONS.includes(msg.apiVersion)) {
        return done(new CuProtocolError(`The computer-use runtime speaks API v${msg.apiVersion}; this worca needs v${CU_PROTOCOL_VERSION}.`));
      }
      log(`computer-use runtime ready on port ${msg.port}`);
      lines.on('line', (l) => log(l.split(secret).join('[secret]')));
      done(null, msg);
    });
    child.stdin.write(`${JSON.stringify({ apiVersions: [...CU_PROTOCOL_VERSIONS], secret, bind: '127.0.0.1', port: 0 })}\n`);
  });
}

async function makeHandle({ baseUrl, secret, timeoutMs, child }) {
  const scrub = (s) => String(s).split(secret).join('[secret]');
  const sessions = new Set();

  async function call(method, path, body, { auth = true, okCodes = [200] } = {}) {
    let res;
    try {
      res = await fetch(baseUrl + path, {
        method,
        headers: { ...(auth ? { authorization: `Bearer ${secret}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new CuProtocolError('The computer-use runtime did not answer.', 'internal');
    }
    let data;
    try { data = await res.json(); } catch { data = undefined; }
    if (!okCodes.includes(res.status)) throw restError(res.status, data, scrub);
    return { status: res.status, data };
  }

  const health = async () => {
    const { data } = await call('GET', '/healthz', undefined, { auth: false });
    return { ok: data?.ok === true, apiVersion: data?.apiVersion };
  };

  const { data: info } = await call('GET', '/v1/info');
  if (!isValidInfo(info)) throw new CuProtocolError('The computer-use runtime sent an invalid info answer.');
  if (!CU_PROTOCOL_VERSIONS.includes(info.apiVersion)) {
    throw new CuProtocolError(`The computer-use runtime speaks API v${info.apiVersion}; this worca needs v${CU_PROTOCOL_VERSION}.`);
  }

  let closed = false;
  const handle = {
    info,
    health,
    async startSession(spec) {
      const { data } = await call('POST', '/v1/sessions', spec, { okCodes: [201] });
      if (!data || typeof data.sid !== 'string' || typeof data.streamPath !== 'string') {
        throw new CuProtocolError('The computer-use runtime answered the start request wrongly.');
      }
      const session = await openSession({ baseUrl, secret, sid: data.sid, streamPath: data.streamPath, timeoutMs, call, scrub, handle });
      sessions.add(session);
      return session;
    },
    async kill() {
      await call('POST', '/v1/kill', {});
    },
    async close() {
      if (closed) return;
      closed = true;
      for (const s of sessions) s.closeStream();
      if (!child || child.exitCode !== null || child.signalCode) return;
      await new Promise((resolve) => {
        const hard = setTimeout(() => child.kill('SIGKILL'), KILL_AFTER_MS);
        child.once('exit', () => { clearTimeout(hard); resolve(); });
        child.kill('SIGTERM');
      });
    },
  };
  return handle;
}

const STARTUP_REFUSALS = {
  overlay: { kind: 'internal', what: 'could not show its overlay' },
  provider: { kind: 'provider', what: 'could not reach the model provider' },
  policy: { kind: 'policy', what: 'refused the session policy' },
  judge: { kind: 'internal', what: 'cannot reach the requested judge' },
  permission: { kind: 'permission', what: 'needs permission first' },
  capture: { kind: 'capture', what: 'could not start screen capture' },
  cancelled: { kind: 'internal', what: 'cancelled the start' },
  internal: { kind: 'internal', what: 'did not start the session' },
};

function restError(status, data, scrub) {
  if (status === 409 && data?.error === 'busy') return new CuProtocolError('The computer-use runtime is already running a session.', 'internal');
  if (status === 412 && data?.error === 'permission') {
    const missing = Array.isArray(data.missing) ? data.missing.filter((m) => typeof m === 'string').join(', ') : '';
    return new CuProtocolError(`The computer-use runtime needs permission first${missing ? `: ${scrub(missing)}` : ''}.`, 'permission');
  }
  if (status === 400 && data?.error === 'spec') return new CuProtocolError(`The computer-use runtime refused the start request: ${scrub(data.message ?? 'invalid spec')}`, 'protocol');
  if (status === 401) return new CuProtocolError('The computer-use runtime refused our credentials.', 'internal');
  // The runtime's own refusals say why a start failed; pass the reason on, scrubbed and bounded.
  if (typeof data?.error === 'string' && STARTUP_REFUSALS[data.error]) {
    const { kind, what } = STARTUP_REFUSALS[data.error];
    // eslint-disable-next-line no-control-regex
    const why = typeof data.message === 'string' ? scrub(data.message).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300) : '';
    const missing = Array.isArray(data.missing) ? ` (${data.missing.filter((m) => typeof m === 'string').map(scrub).join(', ')})` : '';
    return new CuProtocolError(`The computer-use runtime ${what}${why ? `: ${why}` : missing}.`, kind);
  }
  return new CuProtocolError(`The computer-use runtime answered with status ${status}.`, 'internal');
}

async function openSession({ baseUrl, secret, sid, streamPath, timeoutMs, call, scrub, handle }) {
  const queue = [];
  const waiters = [];
  let ended = false;
  let failure = null;
  let expected = 1;
  let outSeq = 0;
  let lastPong = Date.now();
  let pingTimer = null;
  let sawResult = false;
  let markEnded;
  const endedP = new Promise((r) => { markEnded = r; });

  const wake = () => { while (waiters.length) waiters.shift()(); };
  const finish = (err) => {
    if (ended) return;
    ended = true;
    failure = err ?? null;
    clearInterval(pingTimer);
    markEnded();
    wake();
  };
  const stopRuntime = (reason) => call('POST', `/v1/sessions/${encodeURIComponent(sid)}/stop`, { reason }, { okCodes: [200, 202] }).catch(() => {});
  const fail = (message) => {
    if (ended) return;
    finish(new CuProtocolError(message));
    stopRuntime('protocol error');
    try { ws.close(1002); } catch { /* already closed */ }
  };

  const wsUrl = baseUrl.replace(/^http/, 'ws') + streamPath;
  const ws = new WebSocket(wsUrl, [CU_WS_SUBPROTOCOL], {
    headers: { authorization: `Bearer ${secret}` }, maxPayload: MAX_FRAME_BYTES * 4, handshakeTimeout: timeoutMs,
  });
  ws.on('message', (data, isBinary) => {
    if (ended) return;
    if (isBinary) return fail('The computer-use runtime sent a binary frame; frames are text only.');
    const text = data.toString();
    const decoded = decodeFrame('runtime->worca', text);
    if (!decoded.ok) return fail(`The computer-use runtime sent a bad frame: ${scrub(decoded.error)}`);
    const f = decoded.frame;
    if (f.seq < expected) return; // duplicate: dropped
    if (f.seq > expected) return fail(`The computer-use runtime skipped frame ${expected}.`);
    expected += 1;
    if (f.type === 'pong') { lastPong = Date.now(); return; }
    queue.push(f);
    if (f.type === 'result') { sawResult = true; finish(null); try { ws.close(); } catch { /* closed */ } return; }
    wake();
  });
  ws.on('close', () => finish(sawResult || ended ? null : new CuProtocolError('The computer-use runtime closed the stream early.', 'internal')));
  ws.on('error', (err) => {
    if (err?.code === 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH') return fail('The computer-use runtime sent a frame that is too large.');
    finish(new CuProtocolError('The computer-use stream failed.', 'internal'));
  });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', () => reject(new CuProtocolError('The computer-use runtime refused the session stream.', 'internal')));
  });
  if (ws.protocol !== CU_WS_SUBPROTOCOL) {
    ws.terminate();
    throw new CuProtocolError('The computer-use runtime did not agree to the worca-cu.v1 stream.');
  }

  const send = (frame) => {
    const full = { ts: Date.now(), ...frame, v: CU_PROTOCOL_VERSION, sid, seq: outSeq + 1 };
    let text;
    try { text = encodeFrame(full); } catch (err) { throw new CuProtocolError(scrub(err.message.replace(/^cannot encode frame: /, 'Cannot send frame: '))); }
    if (ended || ws.readyState !== WebSocket.OPEN) throw new CuProtocolError('The computer-use stream is closed.', 'internal');
    outSeq += 1;
    ws.send(text);
  };

  pingTimer = setInterval(() => {
    if (ended) return;
    if (Date.now() - lastPong >= DEAD_AFTER_MS) {
      finish(new CuProtocolError('The computer-use runtime stopped answering.', 'internal'));
      handle.kill().catch(() => {}).then(() => handle.close());
      return;
    }
    try { send({ type: 'ping', data: { nonce: String(outSeq + 1) } }); } catch { /* stream closing */ }
  }, PING_EVERY_MS);
  pingTimer.unref?.();

  const frames = {
    [Symbol.asyncIterator]() {
      return {
        async next() {
          for (;;) {
            if (queue.length) return { value: queue.shift(), done: false };
            if (ended) { if (failure) { const e = failure; failure = null; throw e; } return { value: undefined, done: true }; }
            await new Promise((r) => waiters.push(r));
          }
        },
      };
    },
  };

  const path = `/v1/sessions/${encodeURIComponent(sid)}`;
  return {
    sid,
    frames,
    send,
    async status() {
      const { data } = await call('GET', path);
      if (!isValidStatus(data)) throw new CuProtocolError('The computer-use runtime sent an invalid status.');
      return data;
    },
    async stop(reason = '') {
      await call('POST', `${path}/stop`, { reason }, { okCodes: [200, 202] });
    },
    async result() {
      await endedP;
      for (let i = 0; ; i++) {
        try {
          const { data } = await call('GET', `${path}/result`);
          if (!isValidResult(data)) throw new CuProtocolError('The computer-use runtime sent an invalid result.');
          return data;
        } catch (err) {
          if (i >= 10 || !/status 409/.test(err.message)) throw err;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
    },
    closeStream() {
      finish(null);
      try { ws.close(); } catch { /* already closed */ }
    },
  };
}
