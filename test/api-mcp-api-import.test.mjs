// test/api-mcp-api-import.test.mjs — POST /api/mcp/api/import over the real express app (plans/api-servers-plan.md
// PR 2): 404 while the apiServers flag is off; a spec (file or URL) or curl calls → a draft that saves nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appServer } from './helpers/app-server.mjs';
import { useTempHome } from './helpers/temp-home.mjs';

useTempHome(after);

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'openapi');
const SPEC = readFileSync(join(FIX, 'petstore-v2.json'), 'utf8');
const prevFlags = process.env.WORCA_FLAGS;
let srv, base, specSrv, specBase;
const call = async (body) => {
  const r = await fetch(`${base}/api/mcp/api/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, text, body: text ? JSON.parse(text) : null };
};
const manualCount = async () => (await (await fetch(`${base}/api/mcp/servers`)).json()).servers.filter((s) => s.id.startsWith('manual:')).length;

before(async () => {
  const mod = await import('../ui/server.mjs');
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  specSrv = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(SPEC); });
  await new Promise((r) => specSrv.listen(0, '127.0.0.1', r));
  specBase = `http://127.0.0.1:${specSrv.address().port}`;
});
after(async () => {
  if (prevFlags === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prevFlags;
  if (srv) await new Promise((r) => srv.close(r));
  if (specSrv) { specSrv.closeAllConnections?.(); await new Promise((r) => specSrv.close(r)); }
});

test('off: the route answers 404 like an absent one', async () => {
  process.env.WORCA_FLAGS = '-apiServers';
  const r = await call({ kind: 'file', text: SPEC });
  assert.deepEqual([r.status, r.body], [404, { error: 'not found' }]);
});

test('on: a spec file gives operations, picks and a valid draft; nothing is saved', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  const before = await manualCount();
  const r = await call({ kind: 'file', text: SPEC, name: 'pets' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.version, '2');
  assert.deepEqual(r.body.picked, ['GET /pet/{petId}', 'GET /pet/findByStatus']);
  assert.deepEqual(r.body.draft.errors, []);
  assert.equal(r.body.draft.def.type, 'api');
  const again = await call({ kind: 'file', text: SPEC, name: 'pets', picked: ['POST /pet'] });
  assert.deepEqual(again.body.draft.def.tools.map((t) => t.name), ['add_pet']);
  assert.equal(await manualCount(), before);
});

test('on: a URL is fetched; curl calls are drafted with the sign-in value dropped', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  const u = await call({ kind: 'url', url: `${specBase}/swagger.json` });
  assert.equal(u.status, 200, u.text);
  assert.equal(u.body.fetchedFrom, `${specBase}/swagger.json`);
  const c = await call({ kind: 'curl', text: 'curl -H "Authorization: Bearer sk-live-abc123" https://api.example/v1/me' });
  assert.equal(c.status, 200, c.text);
  assert.equal(c.text.includes('sk-live-abc123'), false);
  assert.equal(c.body.version, 'curl');
});

test('on: bad requests are 400, an unreadable spec or URL 422', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  assert.equal((await call({ kind: 'zip' })).status, 400);
  assert.equal((await call({ kind: 'file', text: '  ' })).status, 400);
  assert.equal((await call({ kind: 'url' })).status, 400);
  assert.equal((await call({ kind: 'file', text: SPEC, picked: 'x' })).status, 400);
  const bad = await call({ kind: 'file', text: '{"openapi":"9"}' });
  assert.equal(bad.status, 422);
  assert.match(bad.body.error, /not an OpenAPI 3 or Swagger 2.0/);
  const http = await call({ kind: 'url', url: 'http://api.example/spec.json' });
  assert.equal(http.status, 422);
  assert.match(http.body.error, /https/);
  assert.equal((await call({ kind: 'curl', text: 'echo hi' })).status, 422);
});

// Try (PR 3): POST /api/mcp/sets/:id/members/:serverId/call runs the real bridge against a local API, once.
test('on: Try calls one read-only tool of an API server through the bridge; write tools and other servers are refused', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  const seen = [];
  const apiSrv = createServer((req, res) => {
    seen.push([req.method, req.url, req.headers.authorization]);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([{ id: 'bk_1', bench: 3, secret: 'tok-live-777' }]));
  });
  await new Promise((r) => apiSrv.listen(0, '127.0.0.1', r));
  try {
    const def = { name: 'labtry', type: 'api', description: 'Lab', url: `http://127.0.0.1:${apiSrv.address().port}/api`,
      headers: { Authorization: { field: 'token', prefix: 'Bearer ' } }, fields: [{ key: 'token', label: 'Token', secret: true, required: true }],
      tools: [
        { name: 'find_bookings', description: 'List bookings', method: 'GET', path: '/bookings', input: { bench: { in: 'query', type: 'integer' } } },
        { name: 'create_booking', description: 'Book', method: 'POST', path: '/bookings', changesData: true },
      ] };
    const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const add = await post('/api/mcp/servers', def);
    assert.equal(add.status, 200, await add.clone().text());
    const put = await fetch(`${base}/api/mcp/sets/general/members/manual%3Alabtry`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, values: {}, secrets: { token: 'tok-live-777' } }) });
    assert.equal(put.status, 200, await put.text());
    const callPath = '/api/mcp/sets/general/members/manual%3Alabtry/call';
    const r = await post(callPath, { tool: 'find_bookings', arguments: { bench: 3 } });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    assert.equal(body.ok, true, JSON.stringify(body));
    assert.match(body.text, /bk_1/);
    assert.equal(body.text.includes('tok-live-777'), false, 'the token is masked in the answer');
    assert.deepEqual(seen.at(-1), ['GET', '/api/bookings?bench=3', 'Bearer tok-live-777']);
    assert.equal((await post(callPath, { tool: 'create_booking' })).status, 409);
    assert.equal((await post(callPath, { tool: 'nope' })).status, 404);
    assert.equal((await post(callPath, {})).status, 400);
    process.env.WORCA_FLAGS = '-apiServers';
    assert.equal((await post(callPath, { tool: 'find_bookings' })).status, 404);
  } finally {
    apiSrv.closeAllConnections?.();
    await new Promise((r) => apiSrv.close(r));
  }
});

// Review follow-up: Basic from a user and a password, and a refused sign-in reported as `rejected` so the wizard can
// offer to correct it and test again.
test('on: a Basic API server signs in with user and password through the bridge; a 401 comes back as rejected', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  const seen = [];
  const good = `Basic ${Buffer.from('alice:right-pw-1').toString('base64')}`;
  const apiSrv = createServer((req, res) => {
    seen.push(req.headers.authorization);
    res.setHeader('content-type', 'application/json');
    if (req.headers.authorization !== good) { res.statusCode = 401; res.end('{"error":"bad credentials"}'); return; }
    res.end('[{"id":"bk_1"}]');
  });
  await new Promise((r) => apiSrv.listen(0, '127.0.0.1', r));
  try {
    const def = { name: 'labbasic', type: 'api', description: 'Lab', url: `http://127.0.0.1:${apiSrv.address().port}/api`,
      basic: { user: { field: 'username' }, password: { field: 'password' } },
      fields: [{ key: 'username', label: 'User', required: true }, { key: 'password', label: 'Password', secret: true, required: true }],
      tools: [{ name: 'find_bookings', description: 'List bookings', method: 'GET', path: '/bookings' }] };
    const send = (m, p, b) => fetch(`${base}${p}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const add = await send('POST', '/api/mcp/servers', def);
    assert.equal(add.status, 200, await add.clone().text());
    const member = '/api/mcp/sets/general/members/manual%3Alabbasic';
    assert.equal((await send('PUT', member, { enabled: true, values: { username: 'alice' }, secrets: { password: 'wrong-pw-0' } })).status, 200);
    const bad = await (await send('POST', `${member}/call`, { tool: 'find_bookings' })).json();
    assert.equal(bad.ok, false);
    assert.equal(bad.rejected, true);
    assert.match(bad.text, /^HTTP 401/);
    assert.equal(JSON.stringify(bad).includes('wrong-pw-0'), false);
    assert.equal((await send('PUT', member, { enabled: true, values: { username: 'alice' }, secrets: { password: 'right-pw-1' } })).status, 200);
    const okr = await (await send('POST', `${member}/call`, { tool: 'find_bookings' })).json();
    assert.equal(okr.ok, true, JSON.stringify(okr));
    assert.equal(okr.rejected, undefined);
    assert.equal(seen.at(-1), good);
  } finally {
    apiSrv.closeAllConnections?.();
    await new Promise((r) => apiSrv.close(r));
  }
});

test('on: an OAuth client-credentials API server: the bridge fetches the token itself; a wrong client secret comes back as rejected', async () => {
  process.env.WORCA_FLAGS = 'apiServers';
  const tokenAsks = [];
  const srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/oauth/token') {
        tokenAsks.push([req.headers.authorization, body]);
        if (req.headers.authorization !== `Basic ${Buffer.from('app-1:right-cs-1').toString('base64')}`) { res.statusCode = 401; res.end('{"error":"invalid_client"}'); return; }
        res.end('{"access_token":"at-live-123456","token_type":"Bearer","expires_in":3600}');
        return;
      }
      if (req.headers.authorization !== 'Bearer at-live-123456') { res.statusCode = 401; res.end('{}'); return; }
      res.end('[{"id":"bk_1","note":"at-live-123456"}]');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const origin = `http://127.0.0.1:${srv.address().port}`;
    const def = { name: 'laboauth', type: 'api', description: 'Lab', url: `${origin}/api`,
      oauth: { tokenUrl: `${origin}/oauth/token`, scopes: ['read'], clientId: { field: 'client_id' }, clientSecret: { field: 'client_secret' } },
      fields: [{ key: 'client_id', label: 'Client ID', required: true }, { key: 'client_secret', label: 'Client secret', secret: true, required: true }],
      tools: [{ name: 'find_bookings', description: 'List bookings', method: 'GET', path: '/bookings' }] };
    const send = (m, p, b) => fetch(`${base}${p}`, { method: m, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    const add = await send('POST', '/api/mcp/servers', def);
    assert.equal(add.status, 200, await add.clone().text());
    const member = '/api/mcp/sets/general/members/manual%3Alaboauth';
    assert.equal((await send('PUT', member, { enabled: true, values: { client_id: 'app-1' }, secrets: { client_secret: 'wrong-cs-0' } })).status, 200);
    const bad = await (await send('POST', `${member}/call`, { tool: 'find_bookings' })).json();
    assert.equal(bad.ok, false, JSON.stringify(bad));
    assert.equal(bad.rejected, true);
    assert.match(bad.text, /^sign-in failed: the token endpoint answered HTTP 401/);
    assert.equal((await send('PUT', member, { enabled: true, values: { client_id: 'app-1' }, secrets: { client_secret: 'right-cs-1' } })).status, 200);
    const good = await (await send('POST', `${member}/call`, { tool: 'find_bookings' })).json();
    assert.equal(good.ok, true, JSON.stringify(good));
    assert.match(good.text, /bk_1/);
    assert.equal(good.text.includes('at-live-123456'), false, 'the access token is masked in the answer');
    assert.equal(new URLSearchParams(tokenAsks.at(-1)[1]).get('scope'), 'read');
  } finally {
    srv.closeAllConnections?.();
    await new Promise((r) => srv.close(r));
  }
});
