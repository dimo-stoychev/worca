// test/exec-env-port-forward.test.mjs — the host-to-sandbox port forward (src/core/exec-env/port-forward.mjs and the
// in-sandbox sandbox-forward.mjs) over the loopback backend: real bash, real stdin/stdout, the sandbox's 127.0.0.1
// being this machine's. The "target" is a server on a free loopback port.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { PortForward, PortForwardError } from '../src/core/exec-env/port-forward.mjs';
import { createLoopbackBackend } from './helpers/loopback-backend.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const SCRIPT = fileURLToPath(new URL('../src/core/exec-env/sandbox-forward.mjs', import.meta.url));
const cleanup = []; after(async () => { for (const f of cleanup.reverse()) await f(); });

const listen = (server) => new Promise((res) => server.listen(0, '127.0.0.1', () => res(server.address().port)));
const closeServer = (server) => new Promise((r) => { server.close(() => r()); server.closeAllConnections?.(); });

/** A loopback box, a target server made by `make(server)`, and a started forward to it. */
async function rig({ target, wrap } = {}) {
  const lb = createLoopbackBackend({ root: tmpDir('worca-pf-') });
  const h = await lb.client.create({ environment: 'x', tags: {}, timeoutMs: 1 });
  const server = target || net.createServer((s) => s.pipe(s));
  const targetPort = await listen(server);
  const sent = []; let handle = null;
  const client = { ...lb.client, run: async (...a) => {
    handle = await lb.client.run(...a);
    const send = handle.sendStdin; handle.sendStdin = (d) => { sent.push(d); return send(d); };
    return wrap ? wrap(handle) : handle;
  } };
  const logs = [];
  const pf = new PortForward({ client, box: h.box, scriptPath: SCRIPT, targetPort, log: (_l, m) => logs.push(m) });
  const addr = await pf.start();
  cleanup.push(async () => { await pf.stop(); await closeServer(server); await lb.client.remove(h.id); });
  return { pf, addr, server, targetPort, sent, logs, handle: () => handle };
}

const connect = (port) => new Promise((res, rej) => { const s = net.connect(port, '127.0.0.1', () => res(s)); s.once('error', rej); s.on('error', () => {}); });

test('forward: carries an HTTP request and response', async () => {
  const server = http.createServer((req, res) => { res.setHeader('x-seen', req.url); res.end('hello from the sandbox'); });
  const { addr } = await rig({ target: server });
  const body = await new Promise((res, rej) => http.get({ host: addr.host, port: addr.port, path: '/json/version' }, (r) => {
    let b = ''; r.setEncoding('utf8').on('data', (d) => { b += d; }).on('end', () => res({ b, h: r.headers['x-seen'] }));
  }).on('error', rej));
  assert.deepEqual(body, { b: 'hello from the sandbox', h: '/json/version' });
});

test('forward: carries a WebSocket upgrade and 1000 frames in order', async () => {
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws) => ws.on('message', (m) => ws.send(m)));
  cleanup.push(() => new Promise((r) => wss.close(() => r())));
  const { addr } = await rig({ target: server });
  const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/devtools`);
  await once(ws, 'open');
  const got = [];
  const done = new Promise((res) => ws.on('message', (m) => { got.push(Number(m.toString())); if (got.length === 1000) res(); }));
  for (let i = 0; i < 1000; i++) ws.send(String(i));
  await done;
  assert.deepEqual(got, Array.from({ length: 1000 }, (_, i) => i));
  ws.close();
});

test('forward: target port fixed — an {o} cannot name another port', async () => {
  const other = net.createServer(); const hits = []; other.on('connection', (s) => { hits.push(1); s.destroy(); });
  const otherPort = await listen(other); cleanup.push(() => closeServer(other));
  const { handle } = await rig();
  const h = handle();
  await h.sendStdin(`${JSON.stringify({ o: 1, port: otherPort })}\n`);
  await assert.rejects(h.wait(), (e) => e.exitCode === 3 && /only its id/.test(e.stderr));
  assert.equal(hits.length, 0);
});

test('forward: dial failure gives {x} and closes only that socket', async () => {
  const { pf, addr, server, sent, logs } = await rig();
  const a = await connect(addr.port);
  const echoed = new Promise((res) => a.once('data', (d) => res(d.toString())));
  a.write('one');
  assert.equal(await echoed, 'one');
  server.close();   // the target stops accepting; a connection already made stays
  const b = await connect(addr.port);
  await once(b, 'close');
  assert.equal(a.destroyed, false);
  const again = new Promise((res) => a.once('data', (d) => res(d.toString())));
  a.write('two');
  assert.equal(await again, 'two');
  assert.equal(pf.alive, true);
  assert.ok(logs.some((m) => /connection 2 could not reach the target/.test(m)), logs.join('|'));
  a.destroy();
  await new Promise((res) => { const t = setInterval(() => { if (sent.some((x) => x.includes('"c":1'))) { clearInterval(t); res(); } }, 10); });
});

test('forward: closing worca\'s stdin ends the in-sandbox process', async () => {
  const { handle } = await rig();
  const h = handle();
  h.closeStdin();
  assert.equal((await h.wait()).exitCode, 0);
});

test('forward: backpressure pauses at 4 MiB', async () => {
  const total = 24 * 1024 * 1024;
  const chunk = Buffer.alloc(64 * 1024, 7);
  const target = net.createServer((s) => {
    let n = 0;
    const pump = () => { while (n < total) { n += chunk.length; if (!s.write(chunk)) { s.once('drain', pump); return; } } s.end(); };
    s.on('error', () => {}); pump();
  });
  const { addr, sent } = await rig({ target });
  const c = await connect(addr.port);
  c.pause();   // a client that does not read: the host socket fills up
  await new Promise((res) => { const t = setInterval(() => { if (sent.some((x) => x.includes('"p":'))) { clearInterval(t); res(); } }, 20); });
  let got = 0; c.on('data', (d) => { got += d.length; }); c.resume();
  await once(c, 'end');
  assert.equal(got, total);
  assert.ok(sent.some((x) => x.includes('"r":')), 'resumed after the client read');
});

test('forward: listener is 127.0.0.1 only', async () => {
  const { pf, addr } = await rig();
  assert.equal(addr.host, '127.0.0.1');
  assert.equal(pf.server.address().address, '127.0.0.1');
  await assert.rejects(new Promise((res, rej) => { const s = net.connect(addr.port, '::1', () => res()); s.once('error', rej); }));
});

test('forward: stop is idempotent and closes every socket', async () => {
  const { pf, addr, handle } = await rig();
  const socks = [await connect(addr.port), await connect(addr.port)];
  for (const s of socks) s.on('error', () => {});
  const closed = socks.map((s) => new Promise((r) => s.on('close', r)));
  const exits = []; pf.onExit((e) => exits.push(e));
  await pf.stop(); await pf.stop();
  await Promise.all(closed);
  assert.equal(pf.alive, false);
  await assert.rejects(handle().wait());   // the exec was killed
  assert.deepEqual(exits, [], 'a stop is not an unexpected exit');
  await assert.rejects(connect(addr.port));
});

test('forward: the exec ending on its own fires onExit and closes the listener', async () => {
  const { pf, addr, handle } = await rig();
  const exited = new Promise((res) => pf.onExit(res));
  await handle().kill();
  const err = await exited;
  assert.ok(err instanceof PortForwardError && err.code === 'exited');
  assert.equal(pf.alive, false);
  await assert.rejects(connect(addr.port));
});

test('forward: malformed line → protocol error', async () => {
  let onStdout = null;
  const fake = { async run(_b, _c, o) { onStdout = o.onStdout; return { wait: () => new Promise(() => {}), kill: async () => true, sendStdin: async () => {} }; } };
  const pf = new PortForward({ client: fake, box: {}, scriptPath: '/x', targetPort: 9222 });
  const started = pf.start();
  await new Promise((r) => setImmediate(r));
  onStdout('{"ready":9222}\n');
  await started;
  const exited = new Promise((res) => pf.onExit(res));
  onStdout('not json\n');
  const err = await exited;
  assert.equal(err.code, 'protocol');
  assert.equal(pf.alive, false);
});

test('forward: no ready frame in time → start-timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fake = { async run() { return { wait: () => new Promise(() => {}), kill: async () => true, sendStdin: async () => {} }; } };
  const pf = new PortForward({ client: fake, box: {}, scriptPath: '/x', targetPort: 9222 });
  const started = pf.start();
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(10_000);
  await assert.rejects(started, (e) => e.code === 'start-timeout');
});
