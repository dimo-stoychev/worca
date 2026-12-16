// test/mcp-api-bridge.test.mjs — the API bridge: MCP over stdio in, one HTTP request per call out. The handler with a
// fake fetch, then the real thing: materializeCopy's entry spawned through the launcher against a local HTTP server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createApiHandler, buildRequest, bridgeConfig, readDefinition, parseBridgeArgs, scrubber, answerText, MASK } from '../src/core/mcp/api-bridge.mjs';
import { validateMcpDefinition, canonicalJson } from '../src/core/mcp/definitions.mjs';
import { materializeCopy } from '../src/core/mcp/registry.mjs';
import { ensureApiDefs } from '../src/core/mcp/api-defs.mjs';

const TOKEN = 'tok-s3cret-0123456789';
const raw = (url) => ({
  type: 'api', description: 'Lab',
  url, headers: { Authorization: { field: 'token', prefix: 'Bearer ' } },
  fields: [{ key: 'token', label: 'Token', secret: true, required: true }],
  tools: [
    { name: 'find_bookings', description: 'Find bookings.', method: 'GET', path: '/bookings',
      input: { bench: { required: true }, tag: { type: 'array', items: { type: 'string' } }, limit: { type: 'integer' } }, keep: ['id', 'owner.name'] },
    { name: 'get_bench', description: 'One bench.', method: 'GET', path: '/benches/{id}', input: { id: { in: 'path' } } },
    { name: 'create_booking', description: 'Book a bench.', method: 'POST', path: '/bookings', input: { bench: { required: true }, hours: { type: 'number' }, 'X-Trace': { in: 'header' } } },
    { name: 'put_raw', description: 'Whole body.', method: 'PUT', path: '/raw', input: { body: { type: 'object', required: true } } },
    { name: 'hidden', description: 'Off.', method: 'GET', path: '/hidden', off: true },
  ],
});
const def = (url = 'https://lab.example/api/v2?api-version=3') => {
  const r = validateMcpDefinition(raw(url), { name: 'lab', source: 'manual' });
  assert.deepEqual(r.errors, []);
  return JSON.parse(JSON.stringify(r.def));
};
const cfgOf = (url = 'https://lab.example/api/v2?api-version=3') => bridgeConfig({ WORCA_API_URL: url, WORCA_API_H0: `Authorization: Bearer ${TOKEN}` });
const tool = (name) => def().tools.find((t) => t.name === name);

/** A fetch that records each request and answers from `routes` (url → { status, body, headers }). */
function fakeFetch(answer) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url: String(url), ...init });
    const a = answer(String(url), init, calls.length);
    return new Response(a.body === undefined ? null : typeof a.body === 'string' ? a.body : JSON.stringify(a.body),
      { status: a.status ?? 200, headers: { 'content-type': 'application/json', ...(a.headers ?? {}) } });
  };
  f.calls = calls;
  return f;
}
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const call = (handle, name, args) => handle(rpc(9, 'tools/call', { name, arguments: args }));

test('parseBridgeArgs and readDefinition: the digest pins the file', () => {
  assert.deepEqual(parseBridgeArgs(['--def', '/d/x.json', '--digest', 'ab']), { def: '/d/x.json', digest: 'ab' });
  const text = canonicalJson(def());
  const digest = createHash('sha256').update(text).digest('hex');
  assert.equal(readDefinition(text, digest).type, 'api');
  assert.throws(() => readDefinition(`${text} `, digest), /does not match its digest/);
});

test('bridgeConfig: https or loopback only; headers and secrets from env', () => {
  const c = cfgOf();
  assert.equal(c.base.href, 'https://lab.example/api/v2?api-version=3');
  assert.deepEqual(c.headers, [['Authorization', `Bearer ${TOKEN}`]]);
  assert.ok(c.secrets.includes(TOKEN) && c.secrets.includes(`Bearer ${TOKEN}`));
  assert.throws(() => bridgeConfig({ WORCA_API_URL: 'http://lab.example/' }), /must be https/);
  assert.equal(bridgeConfig({ WORCA_API_URL: 'http://127.0.0.1:9/' }).base.hostname, '127.0.0.1');
});

test('initialize, ping and tools/list; off tools are not listed; notifications get no answer', async () => {
  const handle = createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: fakeFetch(() => ({})) });
  const init = await handle(rpc(1, 'initialize', { protocolVersion: '2025-03-26' }));
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.deepEqual(init.result.capabilities, { tools: {} });
  assert.deepEqual((await handle(rpc(2, 'ping'))).result, {});
  const names = (await handle(rpc(3, 'tools/list'))).result.tools.map((t) => t.name);
  assert.deepEqual(names, ['find_bookings', 'get_bench', 'create_booking', 'put_raw']);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await handle(rpc(4, 'resources/list'))).error.code, -32601);
  assert.equal((await call(handle, 'hidden', {})).error.code, -32602);
});

test('buildRequest: base path and query kept, path inputs encoded, query lists repeated, sign-in header set', () => {
  const r = buildRequest(tool('find_bookings'), { bench: 'B 2', tag: ['a', 'b'], limit: 5 }, cfgOf());
  assert.equal(r.method, 'GET');
  assert.equal(r.url.href, 'https://lab.example/api/v2/bookings?api-version=3&bench=B+2&tag=a&tag=b&limit=5');
  assert.equal(r.headers.authorization, `Bearer ${TOKEN}`);
  assert.equal(r.body, undefined);
  assert.equal(buildRequest(tool('get_bench'), { id: 'a/b?c' }, cfgOf()).url.pathname, '/api/v2/benches/a%2Fb%3Fc');
  assert.match(buildRequest(tool('get_bench'), { id: '..' }, cfgOf()).error, /may not be \. or \.\./);
});

test('buildRequest: inputs checked against the definition', () => {
  assert.match(buildRequest(tool('find_bookings'), {}, cfgOf()).error, /missing input: bench/);
  assert.match(buildRequest(tool('find_bookings'), { bench: 'x', extra: 1 }, cfgOf()).error, /unknown input: extra/);
  assert.match(buildRequest(tool('find_bookings'), { bench: 'x', limit: 1.5 }, cfgOf()).error, /limit must be an integer/);
  assert.match(buildRequest(tool('find_bookings'), { bench: 'x', tag: 'a' }, cfgOf()).error, /tag must be an array/);
});

test('buildRequest: body inputs as one JSON object, a lone object "body" as the whole body, header inputs', () => {
  const r = buildRequest(tool('create_booking'), { bench: 'B2', hours: 1.5, 'X-Trace': 't1' }, cfgOf());
  assert.equal(r.method, 'POST');
  assert.deepEqual(JSON.parse(r.body), { bench: 'B2', hours: 1.5 });
  assert.equal(r.headers['content-type'], 'application/json');
  assert.equal(r.headers['x-trace'], 't1');
  assert.deepEqual(JSON.parse(buildRequest(tool('put_raw'), { body: { a: [1] } }, cfgOf()).body), { a: [1] });
});

test('a call: kept fields only, as compact JSON', async () => {
  const f = fakeFetch(() => ({ body: { data: [{ id: 1, owner: { name: 'Ana', email: 'a@x' }, notes: 'n' }], next: null } }));
  const handle = createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: f });
  const r = await call(handle, 'find_bookings', { bench: 'B2' });
  assert.equal(r.result.isError, undefined);
  assert.equal(r.result.content[0].text, '[{"id":1,"owner":{"name":"Ana"}}]');
  assert.equal(f.calls[0].redirect, 'manual');
});

test('errors: HTTP status with an excerpt, secrets masked; a bad argument never reaches the network', async () => {
  const f = fakeFetch(() => ({ status: 401, body: `invalid token ${TOKEN} for ${encodeURIComponent(TOKEN)}` }));
  const handle = createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: f });
  const r = (await call(handle, 'get_bench', { id: '7' })).result;
  assert.equal(r.isError, true);
  assert.ok(r.content[0].text.startsWith('HTTP 401'));
  assert.ok(!r.content[0].text.includes(TOKEN));
  assert.ok(r.content[0].text.includes(MASK));
  const bad = (await call(handle, 'get_bench', {})).result;
  assert.match(bad.content[0].text, /missing input: id/);
  assert.equal(f.calls.length, 1);
});

test('redirects: followed on the same origin, refused to another host, body dropped on 303', async () => {
  const same = fakeFetch((url, init, n) => (n === 1 ? { status: 303, headers: { location: '/api/v2/bookings/9' } } : { body: { id: 9 } }));
  const handle = createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: same });
  assert.equal((await call(handle, 'create_booking', { bench: 'B2' })).result.content[0].text, '{"id":9}');
  assert.equal(same.calls[1].method, 'GET');
  assert.equal(same.calls[1].body, undefined);
  const away = fakeFetch(() => ({ status: 302, headers: { location: 'https://evil.example/steal' } }));
  const r = (await call(createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: away }), 'get_bench', { id: '1' })).result;
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /redirected to another host \(evil\.example\)/);
  assert.equal(away.calls.length, 1);
});

test('a call that never answers ends at the timeout', async () => {
  const hang = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason)));
  const handle = createApiHandler({ def: def(), cfg: cfgOf(), fetchImpl: hang, timeoutMs: 50 });
  const alive = setInterval(() => {}, 1000);   // AbortSignal.timeout's timer does not hold the event loop open
  try {
    const r = (await call(handle, 'get_bench', { id: '1' })).result;
    assert.equal(r.isError, true);
    assert.match(r.content[0].text, /^no answer from lab\.example within \d+ s$/);
  } finally { clearInterval(alive); }
});

test('answerText: non-JSON as text; HEAD as a status line; scrubber masks plain and encoded forms', () => {
  const t = { method: 'GET', keep: undefined };
  assert.equal(answerText(t, { status: 200, contentType: 'text/plain', text: 'hello', cut: false }), 'hello');
  assert.match(answerText(t, { status: 200, contentType: 'application/json', text: '{"a":', cut: true }), /only its start was read/);
  assert.equal(answerText({ method: 'HEAD' }, { status: 204, statusText: 'No Content', text: '' }), 'HTTP 204 No Content');
  assert.equal(scrubber(['a b/c+d'])('x a b/c+d y a%20b%2Fc%2Bd'), `x ${MASK} y ${MASK}`);
});

/** Read newline-delimited JSON-RPC answers from a child until `n` have come. */
function answers(child, n) {
  const lines = [];
  return new Promise((resolveP, reject) => {
    let buf = '';
    child.on('error', reject);
    child.stdout.on('data', (c) => {
      buf += c;
      const parts = buf.split('\n');
      buf = parts.pop();
      lines.push(...parts.filter(Boolean).map((l) => JSON.parse(l)));
      if (lines.length >= n) resolveP(lines);
    });
  });
}

test('as a process: the materialized entry, through the launcher, against a local API', async () => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.setHeader('content-type', 'application/json');
    if (req.url.startsWith('/api/v2/bookings')) res.end(JSON.stringify({ items: [{ id: 1, owner: { name: 'Ana', email: 'x' } }] }));
    else { res.statusCode = 404; res.end(JSON.stringify({ error: 'no such bench' })); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const dir = mkdtempSync(join(tmpdir(), 'worca-apibridge-'));
  try {
    const d = def(`http://127.0.0.1:${server.address().port}/api/v2`);
    const entry = { id: 'manual:lab', source: 'manual', name: 'lab', dir: null, code: null, pluginEnabled: true, base: 'lab', provisional: false, def: d };
    ensureApiDefs([entry], { dir, id: null });
    const m = materializeCopy({ entry, values: {}, secrets: { token: { value: TOKEN, updatedAt: 'x' } }, copy: 'lab', name: 'lab' },
      { env: {}, platform: process.platform, execPath: process.execPath, worcaRoot: resolve(import.meta.dirname, '..'), apiDefs: dir });
    assert.equal(m.reason, undefined);
    // What the CLI does: expand ${MCPSECRET_…} in the entry's env from the spawn env.
    const env = { PATH: process.env.PATH, ...Object.fromEntries(Object.entries(m.server.env).map(([k, v]) => [k, v.replace(/\$\{(\w+)\}/g, (_, n) => m.env[n])])) };
    const child = spawn(m.server.command, m.server.args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (c) => { stderr += c; });
    const got = answers(child, 3);
    child.stdin.write(`${JSON.stringify(rpc(1, 'tools/list'))}\n`);
    child.stdin.write(`${JSON.stringify(rpc(2, 'tools/call', { name: 'find_bookings', arguments: { bench: 'B2' } }))}\n`);
    child.stdin.write(`${JSON.stringify(rpc(3, 'tools/call', { name: 'get_bench', arguments: { id: '7' } }))}\n`);
    const out = await Promise.race([got, new Promise((_, rej) => setTimeout(() => rej(new Error(`no answers; stderr: ${stderr}`)), 10_000))]);
    child.stdin.end();
    await new Promise((r) => child.on('close', r));
    const byId = Object.fromEntries(out.map((x) => [x.id, x]));
    assert.equal(byId[1].result.tools.length, 4);
    assert.equal(byId[2].result.content[0].text, '[{"id":1,"owner":{"name":"Ana"}}]');
    assert.equal(byId[3].result.isError, true);
    assert.match(byId[3].result.content[0].text, /^HTTP 404/);
    assert.deepEqual(seen.map((s) => [s.method, s.url, s.auth]), [
      ['GET', '/api/v2/bookings?bench=B2', `Bearer ${TOKEN}`], ['GET', '/api/v2/benches/7', `Bearer ${TOKEN}`]]);
    assert.ok(!stderr.includes(TOKEN));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('as a process: a missing definition file stops the bridge with a clear line', async () => {
  const child = spawn(process.execPath, [resolve(import.meta.dirname, '../src/core/mcp/api-bridge.mjs'), '--def', '/nonexistent/x.json', '--digest', 'ab'],
    { env: { WORCA_API_URL: 'https://lab.example/' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (c) => { stderr += c; });
  const code = await new Promise((r) => child.on('close', r));
  assert.equal(code, 1);
  assert.match(stderr, /definition file missing/);
});

test('bridgeConfig: WORCA_API_BASIC becomes one Basic header (base64), replacing any other Authorization; all forms masked', () => {
  const cfg = bridgeConfig({ WORCA_API_URL: 'https://lab.example', WORCA_API_H0: 'Authorization: Bearer nope-nope', WORCA_API_BASIC: 'alice:hunter2-pw' });
  const encoded = Buffer.from('alice:hunter2-pw').toString('base64');
  assert.deepEqual(cfg.headers, [['Authorization', `Basic ${encoded}`]]);
  const scrub = scrubber(cfg.secrets);
  assert.equal(scrub(`a ${encoded} b alice:hunter2-pw c hunter2-pw`).includes('hunter2'), false);
  assert.equal(scrub(encoded).includes(encoded), false);
});

// OAuth client credentials: the bridge fetches, keeps and renews the access token itself.
const OAUTH_RAW = {
  type: 'api', description: 'Lab', url: 'https://lab.example/api',
  oauth: { tokenUrl: 'https://auth.example/oauth/token', scopes: ['read:items', 'bench.read'], clientId: { field: 'client_id' }, clientSecret: { field: 'client_secret' } },
  fields: [{ key: 'client_id', label: 'Client ID', required: true }, { key: 'client_secret', label: 'Client secret', secret: true, required: true }],
  tools: [{ name: 'items', description: 'Items.', method: 'GET', path: '/items' }],
};
const oauthDef = () => {
  const r = validateMcpDefinition(OAUTH_RAW, { name: 'lab', source: 'manual' });
  assert.deepEqual(r.errors, []);
  return JSON.parse(JSON.stringify(r.def));
};
const OAUTH_CFG = () => bridgeConfig({ WORCA_API_URL: 'https://lab.example/api', WORCA_API_OAUTH_ID: 'app-1', WORCA_API_OAUTH_SECRET: 'cs-very-secret-9' });
/** A token endpoint and an API: tokens tok-1, tok-2…; the API accepts only `live` tokens. */
function oauthWorld({ life = 3600, tokenStatus = () => 200, live = () => true, needsBody = false } = {}) {
  let n = 0;
  return fakeFetch((url, init) => {
    if (url.startsWith('https://auth.example/')) {
      const form = new URLSearchParams(init.body);
      if (needsBody && !form.get('client_secret')) return { status: 401, body: { error: 'invalid_client' } };
      const st = tokenStatus();
      if (st !== 200) return { status: st, body: { error: 'invalid_client' } };
      n += 1;
      return { body: { access_token: `tok-${n}-abcdef`, token_type: 'Bearer', expires_in: life } };
    }
    const auth = init.headers.authorization || '';
    if (!live(auth)) return { status: 401, body: `expired ${auth}` };
    return { body: { ok: auth.replace(/^Bearer (tok-\d+)-abcdef$/, 'got $1') } };
  });
}

test('oauth: one token fetched with HTTP Basic client auth and the scopes, shared by calls, renewed before it expires', async () => {
  let t = 1_000_000;
  const f = oauthWorld({ life: 600 });
  const handle = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: f, now: () => t });
  const [a, b] = await Promise.all([call(handle, 'items', {}), call(handle, 'items', {})]);
  assert.match(a.result.content[0].text, /got tok-1"/);
  assert.match(b.result.content[0].text, /got tok-1"/);
  const tokenCalls = () => f.calls.filter((c) => c.url.startsWith('https://auth.example/'));
  assert.equal(tokenCalls().length, 1, 'concurrent calls share one token request');
  const first = tokenCalls()[0];
  assert.equal(first.method, 'POST');
  assert.equal(first.redirect, 'manual');
  assert.equal(first.headers.authorization, `Basic ${Buffer.from('app-1:cs-very-secret-9').toString('base64')}`);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(first.body)), { grant_type: 'client_credentials', scope: 'read:items bench.read' });
  t += 500_000;   // 100 s left of 600: still used (renewed at most 60 s before expiry)
  await call(handle, 'items', {});
  assert.equal(tokenCalls().length, 1);
  t += 50_000;    // 50 s left: renewed
  const c = await call(handle, 'items', {});
  assert.match(c.result.content[0].text, /got tok-2"/);
  assert.equal(tokenCalls().length, 2);
});

test('oauth: a 401 from the API fetches a new token and tries once more; a refused client is a sign-in failure, masked', async () => {
  const f = oauthWorld({ live: (auth) => auth !== 'Bearer tok-1-abcdef' });
  const handle = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: f });
  const r = await call(handle, 'items', {});
  assert.match(r.result.content[0].text, /got tok-2"/);
  const dead = oauthWorld({ live: () => false });
  const h2 = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: dead });
  const r2 = (await call(h2, 'items', {})).result;
  assert.equal(r2.isError, true);
  assert.match(r2.content[0].text, /^HTTP 401/);
  assert.ok(!r2.content[0].text.includes('tok-2-abcdef'), 'the access token is masked');
  assert.equal(dead.calls.filter((c) => c.url.startsWith('https://lab.example/')).length, 2, 'one retry, not more');
  const refused = oauthWorld({ tokenStatus: () => 401 });
  const h3 = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: refused });
  const r3 = (await call(h3, 'items', {})).result;
  assert.equal(r3.content[0].text, 'sign-in failed: the token endpoint answered HTTP 401');
  assert.equal(refused.calls.filter((c) => c.url.startsWith('https://lab.example/')).length, 0);
});

test('oauth: a server that wants the client in the form body gets it on the second try; a redirect is not followed', async () => {
  const f = oauthWorld({ needsBody: true });
  const handle = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: f });
  const r = await call(handle, 'items', {});
  assert.match(r.result.content[0].text, /got tok-1"/);
  const second = f.calls.filter((c) => c.url.startsWith('https://auth.example/'))[1];
  assert.equal(second.headers.authorization, undefined);
  assert.equal(new URLSearchParams(second.body).get('client_id'), 'app-1');
  const moved = fakeFetch((url) => (url.startsWith('https://auth.example/') ? { status: 302, headers: { location: 'https://evil.example/' } } : { body: {} }));
  const h2 = createApiHandler({ def: oauthDef(), cfg: OAUTH_CFG(), fetchImpl: moved });
  assert.match((await call(h2, 'items', {})).result.content[0].text, /redirected \(HTTP 302\); not followed/);
  assert.equal(moved.calls.length, 1);
});

test('oauth: validation (secret client secret, token URL rules, scopes, not beside Authorization) and the bridge env', () => {
  const bad = (patch) => validateMcpDefinition({ ...OAUTH_RAW, ...patch }, { name: 'lab', source: 'manual' }).errors.join(' | ');
  assert.match(bad({ oauth: { ...OAUTH_RAW.oauth, tokenUrl: 'http://auth.example/t' } }), /oauth tokenUrl/);
  assert.match(bad({ oauth: { ...OAUTH_RAW.oauth, tokenUrl: 'https://u:p@auth.example/t' } }), /oauth tokenUrl/);
  assert.match(bad({ oauth: { ...OAUTH_RAW.oauth, scopes: ['has space'] } }), /oauth scopes/);
  assert.match(bad({ fields: [OAUTH_RAW.fields[0], { key: 'client_secret', label: 'S', required: true }] }), /clientSecret: field client_secret must be secret/);
  assert.match(bad({ headers: { Authorization: { field: 'client_secret', prefix: 'Bearer ' } } }), /already signs in with Authorization/);
  const cfg = OAUTH_CFG();
  assert.deepEqual(cfg.oauth, { clientId: 'app-1', clientSecret: 'cs-very-secret-9' });
  assert.equal(scrubber(cfg.secrets)('x cs-very-secret-9 y'), `x ${MASK} y`);
  const mat = materializeCopy({ entry: { id: 'manual:lab', source: 'manual', name: 'lab', dir: null, code: null, pluginEnabled: true, base: 'lab', provisional: false, def: oauthDef() },
    values: { client_id: 'app-1' }, secrets: { client_secret: { value: 'cs-very-secret-9', updatedAt: '2026-12-01T00:00:00Z' } }, copy: 'lab_x', name: 'lab_x' },
  { env: {}, platform: 'linux', execPath: '/usr/bin/node', worcaRoot: '/opt/worca', apiDefs: '/tmp/mcp-api' });
  assert.equal(mat.server.env.MCPCHILD_WORCA_API_OAUTH_ID, 'app-1');
  assert.match(mat.server.env.MCPCHILD_WORCA_API_OAUTH_SECRET, /^\$\{MCPSECRET_[0-9A-F]{8}\}$/);
  assert.ok(!JSON.stringify(mat.server).includes('cs-very-secret-9'));
});
