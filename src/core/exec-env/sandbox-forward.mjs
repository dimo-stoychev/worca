// src/core/exec-env/sandbox-forward.mjs
// The in-sandbox half of a port forward (port-forward.mjs). Lets Worca on the host reach ONE TCP port on this
// sandbox's own 127.0.0.1 (the desktop's browser debugging port, say) when the sandbox has no network and publishes
// nothing: the host listens, and each connection it accepts rides this process's stdin/stdout. The mirror image of
// docker-egress-relay.mjs (that one listens here and dials the host). It dials only 127.0.0.1:<targetPort>, a port
// fixed on argv: no frame can name another one. Node built-ins only; Worca uploads this one file and runs it as uid 990.
//
// Frames are JSON lines. To the host: {ready: port} once the port accepts a connection, {d: id, b: base64} data,
// {e: id} the target's side ended, {c: id} closed, {p: id} / {r: id} pause / resume the host side of id, {x: id, why}
// the dial failed. From the host: {o: id} open (no other field), d, e, c, p and r for id.
import net from 'node:net';

const targetPort = Number(process.argv[2]);
const MAX_CONNS = 16;
const MAX_LINE = 1024 * 1024;
const MAX_PENDING = 4 * 1024 * 1024;   // bytes queued to one target socket before the host is asked to pause
const PROBE_EVERY_MS = 100;
const PROBE_FOR_MS = 5_000;

if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) { process.stderr.write('sandbox forward: a target port is required\n'); process.exit(2); }

const conns = new Map();
let stalled = false;

function send(frame) {
  if (process.stdout.write(`${JSON.stringify(frame)}\n`)) return;
  if (stalled) return;
  stalled = true;
  for (const s of conns.values()) s.pause();
  process.stdout.once('drain', () => { stalled = false; for (const s of conns.values()) if (!s.held) s.resume(); });
}

const protocolError = (why) => { process.stderr.write(`sandbox forward: ${why}\n`); process.exit(3); };

function open(id) {
  if (!Number.isSafeInteger(id) || conns.has(id) || conns.size >= MAX_CONNS) { send({ x: id, why: 'refused' }); return; }
  const s = net.connect({ host: '127.0.0.1', port: targetPort, allowHalfOpen: true });
  s.held = false; s.up = false;
  conns.set(id, s);
  if (stalled) s.pause();
  s.once('connect', () => { s.up = true; });
  s.on('data', (b) => send({ d: id, b: b.toString('base64') }));
  s.on('end', () => send({ e: id }));
  s.on('drain', () => send({ r: id }));
  s.on('error', (err) => { if (!s.up && conns.get(id) === s) { conns.delete(id); send({ x: id, why: err.code || 'error' }); } });
  s.on('close', () => { if (conns.get(id) === s) { conns.delete(id); send({ c: id }); } });
}

function onFrame(f) {
  if (f.o !== undefined) {
    if (Object.keys(f).length !== 1) protocolError('an open frame carries only its id');
    open(f.o);
    return;
  }
  const id = f.d ?? f.e ?? f.c ?? f.p ?? f.r;
  const s = conns.get(id);
  if (!s) return;
  if (f.d !== undefined) {
    if (typeof f.b !== 'string') return;
    s.write(Buffer.from(f.b, 'base64'));
    if (s.writableLength > MAX_PENDING) send({ p: id });
  } else if (f.e !== undefined) s.end();
  else if (f.c !== undefined) { conns.delete(id); s.destroy(); }
  else if (f.p !== undefined) { s.held = true; s.pause(); }
  else if (f.r !== undefined) { s.held = false; if (!stalled) s.resume(); }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    let f; try { f = JSON.parse(line); } catch { continue; }
    if (f && typeof f === 'object') onFrame(f);
  }
  if (buf.length > MAX_LINE) protocolError('a frame from the host is too long');
});
// The host went away (Worca stopped, or the exec stream dropped): nothing can be forwarded any more.
process.stdin.on('end', () => process.exit(0));

// Ready only once the target accepts a connection, so the host never hands out a port that goes nowhere.
const deadline = Date.now() + PROBE_FOR_MS;
(function probe() {
  const s = net.connect({ host: '127.0.0.1', port: targetPort });
  s.once('connect', () => { s.destroy(); send({ ready: targetPort }); });
  s.once('error', () => {
    s.destroy();
    if (Date.now() >= deadline) { process.stderr.write(`sandbox forward: 127.0.0.1:${targetPort} did not accept a connection\n`); process.exit(4); }
    setTimeout(probe, PROBE_EVERY_MS);
  });
})();
