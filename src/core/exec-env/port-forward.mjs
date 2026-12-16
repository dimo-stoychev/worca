// src/core/exec-env/port-forward.mjs
// The host half of a port forward into a sandbox: Worca listens on 127.0.0.1:<port> here, and every connection it
// accepts is carried over the stdin/stdout of one background exec running sandbox-forward.mjs in the sandbox, which
// dials the sandbox's own 127.0.0.1:<targetPort>. Docker boxes run `--network none` and publish nothing; E2B is never
// reached by address: an exec with stdin is the one path both backends share (as ModelRelay, the other way round).
// It decides nothing about the target: the port is fixed in the sandbox process's argv. No restart loop: when the
// exec ends, the forward is over (onExit) and the caller decides.
//
// Frames are JSON lines (the vocabulary of docker-egress-relay.mjs, see sandbox-forward.mjs). To the sandbox: {o: id}
// open, {d: id, b: base64}, {e: id}, {c: id}, {p: id} / {r: id}. From it: ready, d, e, c, p, r and {x: id, why}.
import net from 'node:net';
import { shq } from './shell.mjs';

const START_TIMEOUT_MS = 10_000;
const MAX_LINE = 1024 * 1024;
const MAX_PENDING = 4 * 1024 * 1024;   // bytes queued to one accepted socket before the sandbox is asked to pause
const SEND_HIGH_WATER = 8 * 1024 * 1024;   // chars waiting for the sandbox's stdin before accepted sockets pause

export class PortForwardError extends Error {
  /** @param {'start-timeout'|'exited'|'protocol'} code */
  constructor(code, message) { super(message); this.name = 'PortForwardError'; this.code = code; }
}

export class PortForward {
  constructor({ client, box, scriptPath, targetPort, user, log = () => {}, net: netImpl = net }) {
    Object.assign(this, { client, box, scriptPath, targetPort, user, log });
    this.net = netImpl;
    this.server = null; this.handle = null; this.port = null; this.conns = new Map();
    this._seq = 0; this._alive = false; this._stopped = false; this._stalled = false;
    this._exitCbs = new Set(); this._ended = false; this._buf = []; this._bufLen = 0;
    this._queue = []; this._queued = 0; this._writing = false; this._failure = null;
  }

  get alive() { return this._alive; }

  /** Calls `cb(err|null)` once when the exec ends (err: a PortForwardError) without stop(); returns unsubscribe. */
  onExit(cb) { this._exitCbs.add(cb); return () => this._exitCbs.delete(cb); }

  /** Runs the forward process, waits for its ready frame, then listens on 127.0.0.1:0. */
  async start() {
    if (this.handle) throw new Error('the port forward is already started');
    let ready; let fail;
    const readyP = new Promise((res, rej) => { ready = res; fail = rej; });
    this._ready = ready; this._fail = fail;
    const handle = await this.client.run(this.box, `node ${shq(this.scriptPath)} ${Number(this.targetPort)}`, {
      background: true, stdin: true, timeoutMs: 0, ...(this.user ? { user: this.user } : {}),
      onStdout: (d) => this._onStdout(d),
      onStderr: (d) => this.log('warn', `port forward: ${String(d).trim().slice(0, 300)}`),
    });
    if (this._stopped) { try { await handle.kill(); } catch { /* already gone */ } throw new PortForwardError('exited', 'the port forward was stopped while it started'); }
    this.handle = handle;
    Promise.resolve().then(() => handle.wait()).catch(() => {}).finally(() => {
      if (this.handle !== handle) return;
      this._end(new PortForwardError('exited', 'the forward process in the sandbox ended'));
    });
    const timer = setTimeout(() => fail(new PortForwardError('start-timeout', `the port forward did not start within ${START_TIMEOUT_MS / 1000} s`)), START_TIMEOUT_MS);
    try { await readyP; } catch (err) { await this.stop(); throw err; } finally { clearTimeout(timer); }
    try { await this._listen(); } catch (err) { await this.stop(); throw err; }
    this._alive = true;
    return { host: '127.0.0.1', port: this.port };
  }

  async _listen() {
    const server = this.server = this.net.createServer({ allowHalfOpen: true }, (s) => this._accept(s));
    await new Promise((res, rej) => { server.once('error', rej); server.listen(0, '127.0.0.1', () => { server.off('error', rej); res(); }); });
    server.on('error', () => {});
    this.port = server.address().port;
  }

  _accept(s) {
    if (!this._alive || this._stopped) { s.destroy(); return; }
    const id = ++this._seq;
    s.held = false;
    this.conns.set(id, s);
    if (this._stalled) s.pause();
    this._send({ o: id });
    s.on('data', (b) => this._send({ d: id, b: b.toString('base64') }));
    s.on('end', () => this._send({ e: id }));
    s.on('drain', () => this._send({ r: id }));
    s.on('error', () => {});
    s.on('close', () => { if (this.conns.delete(id)) this._send({ c: id }); });
  }

  /** Splits stdout into lines, looking for the newline in each new piece only; a line past MAX_LINE is a protocol error. */
  _onStdout(d) {
    let s = String(d); let i;
    while ((i = s.indexOf('\n')) >= 0) {
      if (this._bufLen + i > MAX_LINE) return this._protocol('a frame from the sandbox was too long');
      const line = this._bufLen ? this._buf.join('') + s.slice(0, i) : s.slice(0, i);
      this._buf = []; this._bufLen = 0; s = s.slice(i + 1);
      if (!this._line(line)) return;
    }
    if (this._bufLen + s.length > MAX_LINE) return this._protocol('a frame from the sandbox was too long');
    if (s) { this._buf.push(s); this._bufLen += s.length; }
  }

  _protocol(why) { this.log('warn', `port forward: ${why}; stopping it`); this._end(new PortForwardError('protocol', why)); }

  /** One frame from the sandbox; false when it ended the forward. */
  _line(line) {
    let f; try { f = JSON.parse(line); } catch { this._protocol('a frame from the sandbox is not JSON'); return false; }
    if (!f || typeof f !== 'object' || Array.isArray(f)) { this._protocol('a frame from the sandbox is not an object'); return false; }
    if (f.ready !== undefined) {
      if (f.ready !== this.targetPort || this._alive || !this._ready) { this._protocol('an unexpected ready frame'); return false; }
      const r = this._ready; this._ready = null; r();
      return true;
    }
    if (f.x !== undefined) {
      const s = this.conns.get(f.x);
      if (s) { this.log('warn', `port forward: connection ${f.x} could not reach the target (${String(f.why).slice(0, 100)})`); this.conns.delete(f.x); s.destroy(); }
      return true;
    }
    const id = f.d ?? f.e ?? f.c ?? f.p ?? f.r;
    if (!Number.isSafeInteger(id)) { this._protocol('a frame from the sandbox names no connection'); return false; }
    const s = this.conns.get(id);
    if (!s) return true;
    if (f.d !== undefined) {
      if (typeof f.b !== 'string') { this._protocol('a data frame without data'); return false; }
      s.write(Buffer.from(f.b, 'base64'));
      if (s.writableLength > MAX_PENDING) this._send({ p: id });
    } else if (f.e !== undefined) s.end();
    else if (f.c !== undefined) { this.conns.delete(id); s.destroy(); }
    else if (f.p !== undefined) { s.held = true; s.pause(); }
    else if (f.r !== undefined) { s.held = false; if (!this._stalled) s.resume(); }
    return true;
  }

  /** Queue one frame for the sandbox's stdin, written in order, one sendStdin at a time. */
  _send(frame) {
    if (!this.handle || this._ended) return;
    const text = `${JSON.stringify(frame)}\n`;
    this._queue.push(text); this._queued += text.length;
    this._pump();
    if (this._queued > SEND_HIGH_WATER && !this._stalled) { this._stalled = true; for (const s of this.conns.values()) s.pause(); }
  }

  _pump() {
    const h = this.handle;
    if (this._writing || !h || !this._queue.length) return;
    const text = this._queue.join(''); this._queue = [];
    this._writing = true;
    Promise.resolve().then(() => h.sendStdin(text)).then(() => {
      this._writing = false; this._queued -= text.length;
      if (this._stalled && this._queued <= SEND_HIGH_WATER / 2) { this._stalled = false; for (const s of this.conns.values()) if (!s.held) s.resume(); }
      this._pump();
    }, () => { this._writing = false; this._end(new PortForwardError('exited', 'the sandbox stopped reading the forward')); });
  }

  /** The forward is over: close the listener and every socket, kill the exec, tell the listeners (once). */
  _end(err) {
    if (this._ended) return;
    this._ended = true; this._alive = false;
    this._failure = err;
    if (this._fail) { const f = this._fail; this._fail = null; this._ready = null; f(err); }
    for (const s of this.conns.values()) s.destroy();
    this.conns.clear();
    this._queue = []; this._queued = 0;
    const srv = this.server; this.server = null;
    if (srv) srv.close();
    const h = this.handle; this.handle = null;
    if (h) Promise.resolve().then(() => h.kill()).catch(() => {});
    if (!this._stopped) for (const cb of [...this._exitCbs]) { try { cb(err); } catch { /* a listener never breaks the forward */ } }
    this._exitCbs.clear();
  }

  /** Close the listener and every socket and kill the exec. Idempotent. */
  async stop() {
    this._stopped = true;
    const srv = this.server; const h = this.handle;
    this._end(new PortForwardError('exited', 'the port forward was stopped'));
    if (srv) await new Promise((r) => srv.close(() => r()));
    if (h) { try { await h.kill(); } catch { /* already gone */ } }
  }
}
