// test/helpers/fake-cu-runtime.mjs — a stand-in computer-use runtime speaking wire protocol v1
// (REST + WS `worca-cu.v1`). Used in-process via startFakeCuRuntime(), or as a binary:
//   node test/helpers/fake-cu-runtime.mjs serve --stdio-hello [--opts '<json>']
// which reads one hello line on stdin and answers `{t:'ready', port, apiVersion}` on stdout.
// fakeCuRuntimeBin(dir, opts) writes an executable wrapper so adapters can launch it as `<bin> serve --stdio-hello`.
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CU_WS_SUBPROTOCOL, MAX_FRAME_BYTES, PERMISSIONS, isValidStartSpec } from '../../src/shared/computer-use/protocol.mjs';

const SID = 'sess-1';

// WORCA_CU_FAKE_PLATFORM=linux makes the fake report a Linux sandbox runtime: no OS permissions apply and there is no
// overlay, takeover or voice. Unset, the platform, capabilities and permissions are the historical fixed values.
const LINUX_CAPABILITIES = ['ax-check', 'reflex', 'judge', 'private-app', 'gemini-live', 'openai-realtime'];
const linuxMode = () => process.env.WORCA_CU_FAKE_PLATFORM === 'linux';
const linuxPermissions = () => Object.fromEntries(PERMISSIONS.map((p) => [p, 'not-applicable']));

/**
 * @param {{secret: string, script?: Array<{after: string, send: object|object[]}>, apiVersion?: number,
 *   busy?: boolean, binary?: boolean, oversize?: boolean, seqGap?: boolean, noPong?: boolean, port?: number}} o
 *   `script`: `after` is 'start' (stream opened) or 'frame:<type>' (a worca frame arrived); `send` is one frame or
 *   several, given without sid/seq/ts (filled in). seqGap skips seq 3; noPong never answers a ping.
 * @returns {Promise<{port: number, baseUrl: string, secret: string, frames: object[], rest: Array<{method: string, path: string, body?: any}>,
 *   emit: (frame: object) => void, close: () => Promise<void>}>}
 */
export async function startFakeCuRuntime(o) {
  const { WebSocketServer } = await import('ws'); // lazy: the `info`/`permissions` CLI modes need no ws
  const { secret, script = [], apiVersion = 1 } = o;
  const frames = [];
  const rest = [];
  let seq = 0;
  let ws = null;
  let result = null;
  let started = false;
  const pending = script.map((s) => ({ ...s, fired: false }));

  const emit = (f) => {
    if (!ws) return;
    seq += 1;
    if (o.seqGap && seq === 3) seq += 1;
    ws.send(JSON.stringify({ v: 1, sid: SID, seq, ts: Date.now(), ...f }));
    if (f.type === 'result') result = f.data;
  };
  const fire = (trigger) => {
    for (const s of pending) {
      if (s.fired || s.after !== trigger) continue;
      s.fired = true;
      for (const f of [].concat(s.send)) emit(f);
    }
  };

  const json = (res, code, body) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : undefined); } catch { resolve(undefined); } });
  });

  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0];
    if (req.method === 'GET' && path === '/healthz') return json(res, 200, { ok: true, apiVersion });
    if (req.headers.authorization !== `Bearer ${secret}`) return json(res, 401, { error: 'unauthorized' });
    const body = await readBody(req);
    rest.push({ method: req.method, path, ...(body === undefined ? {} : { body }) });
    if (req.method === 'GET' && path === '/v1/info') {
      return json(res, 200, {
        apiVersion, runtime: { name: 'fake', version: '0.0.1', language: 'node' }, platform: 'linux',
        capabilities: linuxMode() ? LINUX_CAPABILITIES : [], permissions: linuxMode() ? linuxPermissions() : {},
        providers: linuxMode() ? ['gemini-live', 'openai-realtime'] : ['gemini-live'],
      });
    }
    if (req.method === 'POST' && path === '/v1/sessions') {
      if (o.busy) return json(res, 409, { error: 'busy' });
      if (o.refuse) return json(res, o.refuse.status, o.refuse.body);
      if (!isValidStartSpec(body)) return json(res, 400, { error: 'spec', message: 'the start spec is invalid' });
      started = true;
      return json(res, 201, { sid: SID, streamPath: `/v1/sessions/${SID}/stream` });
    }
    if (req.method === 'GET' && path === `/v1/sessions/${SID}`) {
      return json(res, 200, { sid: SID, phase: result ? 'ended' : 'running', startedAt: 1760000000000, lastSeq: seq });
    }
    if (req.method === 'POST' && path === `/v1/sessions/${SID}/stop`) return json(res, 202, {});
    if (req.method === 'GET' && path === `/v1/sessions/${SID}/result`) {
      return result ? json(res, 200, result) : json(res, 409, { error: 'not-ended' });
    }
    if (req.method === 'POST' && path === '/v1/kill') return json(res, 200, {});
    return json(res, 404, { error: 'not-found' });
  });

  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: (protocols) => (protocols.has(CU_WS_SUBPROTOCOL) ? CU_WS_SUBPROTOCOL : false),
  });
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.authorization !== `Bearer ${secret}` || req.url !== `/v1/sessions/${SID}/stream` || !started) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (sock) => {
      ws = sock;
      sock.on('message', (data, isBinary) => {
        if (isBinary) return;
        let f;
        try { f = JSON.parse(data.toString()); } catch { return; }
        frames.push(f);
        if (f.type === 'ping' && !o.noPong) emit({ type: 'pong', data: { nonce: f.data.nonce } });
        fire(`frame:${f.type}`);
      });
      if (o.binary) sock.send(Buffer.from([1, 2, 3]), { binary: true });
      if (o.oversize) sock.send(JSON.stringify({ v: 1, type: 'log', sid: SID, seq: 1, ts: 1, data: { level: 'info', message: 'x'.repeat(MAX_FRAME_BYTES + 1) } }));
      if (o.huge) sock.send(JSON.stringify({ v: 1, type: 'log', sid: SID, seq: 1, ts: 1, data: { level: 'info', message: 'x'.repeat(MAX_FRAME_BYTES * 4 + 1) } }));
      if (o.chatty) process.stdout.write(`${'noise '.repeat(200)}\n`.repeat(o.chatty));
      fire('start');
    });
  });

  await new Promise((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port, baseUrl: `http://127.0.0.1:${port}`, secret, frames, rest, emit,
    close: () => new Promise((resolve) => {
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}

/** Write an executable `<dir>/fake-cu-runtime` that runs this file with `opts` (JSON-serializable). */
export function fakeCuRuntimeBin(dir, opts = {}) {
  const bin = join(dir, 'fake-cu-runtime');
  const self = fileURLToPath(import.meta.url);
  writeFileSync(bin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(self)} "$@" --opts '${JSON.stringify(opts).replace(/'/g, "'\\''")}'\n`);
  chmodSync(bin, 0o755);
  return bin;
}

// `info --json` prints a fixed valid RuntimeInfo; `permissions request <p>` prints a fixed result. opts: infoStdout (raw text
// instead), infoHang (never answers), permissionResult (replaces the result).
function runCli(argv, opts) {
  if (argv[0] === 'info' && argv.includes('--json')) {
    if (opts.infoHang) { setInterval(() => {}, 1000); return; }
    if (linuxMode()) {
      process.stdout.write(opts.infoStdout ?? `${JSON.stringify({
        apiVersion: 1, runtime: { name: 'fake', version: '0.0.1', language: 'node' }, platform: 'linux',
        capabilities: LINUX_CAPABILITIES, permissions: linuxPermissions(), providers: ['gemini-live', 'openai-realtime'],
      })}\n`);
      return;
    }
    process.stdout.write(opts.infoStdout ?? `${JSON.stringify({
      apiVersion: 1, runtime: { name: 'fake', version: '0.0.1', language: 'node' }, platform: 'macos', capabilities: ['ax-check'],
      permissions: { 'screen-recording': 'granted', accessibility: 'denied', 'input-monitoring': 'not-determined', microphone: 'not-applicable' },
      providers: ['gemini-live'],
    })}\n`);
    return;
  }
  const result = opts.permissionResult ?? { permission: argv[2], state: 'denied', openedSettings: true, restartNeeded: true };
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

async function main(argv) {
  if ((argv[0] === 'info') || (argv[0] === 'permissions' && argv[1] === 'request')) {
    const at = argv.indexOf('--opts');
    return runCli(argv, at >= 0 ? JSON.parse(argv[at + 1]) : {});
  }
  if (argv[0] !== 'serve' || !argv.includes('--stdio-hello')) {
    process.stderr.write('usage: fake-cu-runtime serve --stdio-hello [--opts <json>]\n');
    process.exit(2);
  }
  const i = argv.indexOf('--opts');
  const opts = i >= 0 ? JSON.parse(argv[i + 1]) : {};
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const hello = await new Promise((resolve) => lines.once('line', (l) => resolve(JSON.parse(l))));
  const apiVersion = opts.apiVersion ?? 1;
  const rt = await startFakeCuRuntime({ ...opts, secret: hello.secret, apiVersion, port: hello.port });
  process.stdout.write(`${JSON.stringify({ t: 'ready', port: rt.port, apiVersion })}\n`);
  if (opts.recordFile) writeFileSync(opts.recordFile, JSON.stringify({ argv, env: process.env }));
  const stop = () => rt.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  lines.on('close', stop);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
