// test/kit-route-off.test.mjs — with WORCA_KIT unset the server answers /kit like any route it does not know, and
// `?jig=1` changes nothing. The variable is read once at start, so this file owns the "off" half (kit-route-on owns "on").
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { rm } from 'node:fs/promises';
import { appServer } from './helpers/app-server.mjs';
import { tmpDir } from './helpers/tmp.mjs';

let home, srv, port, prev;
before(async () => {
  home = tmpDir('worca-cc-kitoff-');
  prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, WORCA_KIT: process.env.WORCA_KIT };
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.WORCA_HOME; delete process.env.WORCA_KIT;
  const { app } = await import('../ui/server.mjs');
  srv = appServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  port = srv.address().port;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  for (const k of Object.keys(prev)) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  await rm(home, { recursive: true, force: true });
});

const get = (path, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, path, method }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const { date, ...headers } = res.headers; resolve({ status: res.statusCode, headers, body: Buffer.concat(chunks).toString('utf8') }); });
  });
  req.on('error', reject);
  req.end();
});

test('kit off: GET /kit and /kit/jig.mjs equal an unknown route, byte for byte', async () => {
  const unknown = await get('/no-such-route');
  for (const p of ['/kit', '/kit/', '/kit/jig.mjs', '/kit/pane?theme=dark', '/kit/outside-look.json']) {
    const r = await get(p);
    assert.equal(r.status, unknown.status, p);
    assert.equal(r.body, unknown.body, p);
    assert.deepEqual(r.headers, unknown.headers, p);
  }
});

test('kit off: HEAD and POST answer like an unknown route', async () => {
  assert.equal((await get('/kit', 'HEAD')).status, (await get('/no-such-route', 'HEAD')).status);
  const post = await get('/kit/jig.mjs', 'POST');
  const other = await get('/no-such-route', 'POST');
  assert.equal(post.status, other.status);
  assert.equal(post.body.replace('/kit/jig.mjs', '/x'), other.body.replace('/no-such-route', '/x'));   // a 404 names its path
});

test('kit off: /?jig=1 is the shell, with no jig tag', async () => {
  const plain = await get('/');
  const jig = await get('/?jig=1');
  assert.equal(jig.status, 200);
  assert.equal(jig.body, plain.body);
  assert.deepEqual(jig.headers, plain.headers);
  assert.ok(!jig.body.includes('/kit/jig.mjs'));
});
