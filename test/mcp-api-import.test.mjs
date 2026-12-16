// test/mcp-api-import.test.mjs — OpenAPI 3 / Swagger 2.0 → candidate tools and a draft `api` definition
// (src/core/mcp/api-import.mjs, plans/api-servers-plan.md PR 2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSpec, parseSpec, operationsOf, draftDefinition, defaultPicks, toolNameFor, cleanText, SPEC_MAX_BYTES } from '../src/core/mcp/api-import.mjs';
import { validateMcpDefinition } from '../src/core/mcp/definitions.mjs';

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'openapi');
const fixture = (f) => readFileSync(join(FIX, f), 'utf8');
const spec3 = (paths, extra = {}) => JSON.stringify({ openapi: '3.0.3', info: { title: 'T', version: '1' }, servers: [{ url: 'https://api.example/v1' }], paths, ...extra });

test('OpenAPI 3 YAML: operations, base URL variable, bearer sign-in and the default picks', () => {
  const r = importSpec(fixture('testlab-v3.yaml'), { name: 'lab' });
  assert.equal(r.ok, true);
  assert.equal(r.version, '3');
  assert.equal(r.title, 'Test lab booking');
  assert.deepEqual(r.base.url, [{ field: 'host', prefix: 'https://' }, '/api/v2']);
  assert.equal(r.base.fields[0].default, 'lab.example');
  assert.deepEqual(r.auth.headers, { Authorization: { field: 'token', prefix: 'Bearer ' } });
  assert.deepEqual(r.auth.fields.map((f) => [f.key, f.secret]), [['token', true]]);
  const ops = Object.fromEntries(r.operations.map((o) => [o.id, o]));
  assert.equal(ops['POST /bookings'].changesData, true);
  assert.equal(ops['DELETE /benches/{benchId}'].deprecated, true);
  assert.equal(ops['PUT /benches/{benchId}/photo'].skipped !== undefined && ops['PUT /benches/{benchId}/photo'].skipped !== false, true);
  assert.deepEqual(r.picked, ['GET /bookings', 'GET /benches/{benchId}', 'GET /reports/{year}']);
  assert.deepEqual(r.draft.errors, []);
  assert.deepEqual(r.draft.def.tools.map((t) => t.name), ['find_bookings', 'get_bench', 'get_reports_by_year']);
  const find = r.draft.def.tools[0];
  assert.deepEqual(find.keep, ['id', 'bench', 'start']);
  // The draft is a valid manual definition as it stands.
  assert.deepEqual(validateMcpDefinition(r.draft.def, { name: 'lab', source: 'manual' }).errors, []);
});

test('Swagger 2.0 JSON: an api_key header sign-in is removed from the per-operation inputs', () => {
  const r = importSpec(fixture('petstore-v2.json'), { name: 'pets' });
  assert.equal(r.version, '2');
  assert.equal(r.draft.def.url, 'https://petstore.example/v2');
  assert.deepEqual(r.draft.def.headers, { api_key: { field: 'key' } });
  for (const t of r.draft.def.tools) assert.equal(Object.hasOwn(t.input ?? {}, 'api_key'), false);
  assert.equal(r.operations.find((o) => o.id === 'POST /pet/{petId}/uploadImage').skipped !== false, true);
  assert.deepEqual(r.draft.errors, []);
});

test('picked: chosen ids replace the defaults; unknown ids are ignored; a write tool can be picked', () => {
  const r = importSpec(fixture('petstore-v2.json'), { name: 'pets', picked: ['POST /pet', 'nope', 'POST /pet'] });
  assert.deepEqual(r.picked, ['POST /pet']);
  assert.equal(r.draft.def.tools.length, 1);
  assert.equal(r.draft.def.tools[0].changesData, true);
});

test('parseSpec refuses what is not a spec, and an oversized one', () => {
  assert.match(parseSpec('{ nope').errors[0], /^not valid JSON/);
  assert.match(parseSpec('a: [').errors[0], /YAML|OpenAPI/);
  assert.match(parseSpec('{"openapi":"2.5","paths":{}}').errors[0], /not an OpenAPI 3 or Swagger 2.0/);
  assert.match(parseSpec('{"openapi":"3.1.0"}').errors[0], /no paths/);
  assert.match(parseSpec(`{"x":"${'a'.repeat(SPEC_MAX_BYTES)}"}`).errors[0], /over 5 MB/);
  assert.equal(importSpec('[]').ok, false);
});

test('$ref: a local cycle does not hang, an external ref is warned and left out', () => {
  const text = spec3({
    '/nodes/{id}': {
      get: {
        operationId: 'getNode',
        parameters: [{ $ref: '#/components/parameters/Id' }, { $ref: 'other.yaml#/Param' }],
        responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Node' } } } } },
      },
    },
  }, { components: {
    parameters: { Id: { name: 'id', in: 'path', required: true, schema: { type: 'string' } } },
    schemas: { Node: { type: 'object', properties: { id: { type: 'string' }, parent: { $ref: '#/components/schemas/Node' } } } },
  } });
  const r = importSpec(text, { name: 'n' });
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((w) => /another file/.test(w)), r.warnings.join('\n'));
  assert.deepEqual(r.draft.def.tools[0].keep, ['id']);
  assert.deepEqual(Object.keys(r.draft.def.tools[0].input), ['id']);
});

test('no operationId: the name comes from the method and path; a relative server becomes a host field', () => {
  const doc = JSON.parse(spec3({ '/users/{userId}/posts': { get: { responses: { 200: { description: 'ok' } } } } }));
  doc.servers = [{ url: '/v1' }];
  const { base, operations } = operationsOf(doc, '3');
  assert.equal(operations[0].name, toolNameFor({ method: 'get', path: '/users/{userId}/posts' }));
  assert.match(operations[0].name, /^[a-z][a-z0-9_]*$/);
  assert.ok(base.fields.some((f) => f.key === 'host'), JSON.stringify(base));
});

test('a path-item parameter reaches every operation; a cookie parameter is skipped; form bodies are skipped', () => {
  const r = importSpec(spec3({
    '/items/{itemId}': {
      parameters: [{ name: 'itemId', in: 'path', required: true, schema: { type: 'integer' } }],
      get: { operationId: 'getItem', parameters: [{ name: 'sid', in: 'cookie', schema: { type: 'string' } }], responses: { 200: { description: 'ok' } } },
      put: { operationId: 'putItem', requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } } }, responses: { 200: { description: 'ok' } } },
      post: { operationId: 'formItem', requestBody: { content: { 'multipart/form-data': { schema: { type: 'object' } } } }, responses: { 200: { description: 'ok' } } },
    },
  }), { picked: ['GET /items/{itemId}', 'PUT /items/{itemId}'] });
  const [get, put] = r.draft.def.tools;
  assert.deepEqual(get.input, { itemId: { in: 'path', type: 'integer', required: true } });
  assert.equal(put.input.itemId.in, 'path');
  assert.equal(put.input.name.in, 'body');
  assert.match(String(r.operations.find((o) => o.id === 'POST /items/{itemId}').skipped), /form or a file/);
});

test('draftDefinition reports a tool that does not validate in problems and leaves it out', () => {
  const base = { url: 'https://api.example', fields: [] };
  const ops = [
    { id: 'GET /a', method: 'GET', path: '/a', name: 'get_a', description: 'A', changesData: false, input: {} },
    { id: 'GET /b', method: 'GET', path: '/b', name: 'Bad Name', description: 'B', changesData: false, input: {} },
  ];
  const d = draftDefinition({ name: 'x', description: 'x', base, auth: null, operations: ops }, ['GET /a', 'GET /b']);
  assert.deepEqual(d.def.tools.map((t) => t.name), ['get_a']);
  assert.equal(d.problems[0].id, 'GET /b');
  assert.deepEqual(d.errors, []);
});

test('defaultPicks keeps read-only, live, usable operations, at most 15', () => {
  const ops = Array.from({ length: 20 }, (_, i) => ({ id: `GET /r${i}`, changesData: false, deprecated: i === 0, skipped: i === 1 ? 'x' : false }));
  ops.push({ id: 'POST /w', changesData: true });
  const p = defaultPicks(ops);
  assert.equal(p.length, 15);
  assert.equal(p.includes('GET /r0') || p.includes('GET /r1') || p.includes('POST /w'), false);
});

test('cleanText drops control characters and caps the length', () => {
  assert.equal(cleanText('a\u0000b\u202ec\u200b', 10), 'a bc');
  assert.equal(cleanText('x'.repeat(50), 5).length <= 5, true);
  assert.equal(cleanText(42, 5), '');
});

test('sign-in: Basic is a user and a password field; every scheme of the first requirement is kept (key plus app ID)', () => {
  const spec = (security, schemes) => JSON.stringify({ openapi: '3.0.3', info: { title: 'x', version: '1' },
    servers: [{ url: 'https://api.example/v1' }], security, components: { securitySchemes: schemes },
    paths: { '/items': { get: { operationId: 'listItems', parameters: [{ name: 'X-App-Id', in: 'header', schema: { type: 'string' } }],
      responses: { 200: { description: 'ok' } } } } } });
  const basic = importSpec(spec([{ b: [] }], { b: { type: 'http', scheme: 'basic' } }), { name: 'x' });
  assert.deepEqual(basic.draft.errors, []);
  assert.deepEqual(basic.draft.def.basic, { user: { field: 'username' }, password: { field: 'password' } });
  assert.deepEqual(basic.draft.def.fields.map((f) => [f.key, f.label, !!f.secret]), [['username', 'User', false], ['password', 'Password', true]]);
  const two = importSpec(spec([{ key: [], app: [] }], { key: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
    app: { type: 'apiKey', in: 'header', name: 'X-App-Id' }, unused: { type: 'apiKey', in: 'query', name: 'sig' } }), { name: 'x' });
  assert.deepEqual(two.draft.errors, []);
  assert.deepEqual(two.draft.def.headers, { 'X-Api-Key': { field: 'key' }, 'X-App-Id': { field: 'key2' } });
  // The header the sign-in sets is no longer a tool input.
  assert.equal(two.draft.def.tools[0].input?.['X-App-Id'], undefined);
  const q = importSpec(spec([{ a: [], b: [] }], { a: { type: 'apiKey', in: 'query', name: 'api_key' }, b: { type: 'apiKey', in: 'query', name: 'app_id' } }), { name: 'x' });
  assert.deepEqual(q.draft.errors, []);
  assert.deepEqual(q.draft.def.url, ['https://api.example/v1?api_key=', { field: 'key' }, '&app_id=', { field: 'key2' }]);
});

test('sign-in: an OAuth client-credentials flow becomes oauth (token URL resolved, the requirement\'s scopes); other OAuth flows a token', () => {
  const spec = (flows, security = [{ o: ['items:read'] }]) => JSON.stringify({ openapi: '3.0.3', info: { title: 'x', version: '1' },
    servers: [{ url: 'https://api.example/v1' }], security, components: { securitySchemes: { o: { type: 'oauth2', flows } } },
    paths: { '/items': { get: { operationId: 'listItems', responses: { 200: { description: 'ok' } } } } } });
  const cc = importSpec(spec({ clientCredentials: { tokenUrl: '/oauth/token', scopes: { 'items:read': 'r', 'items:write': 'w' } } }), { name: 'x' });
  assert.deepEqual(cc.draft.errors, []);
  assert.deepEqual(cc.draft.def.oauth, { tokenUrl: 'https://api.example/oauth/token', scopes: ['items:read'], clientId: { field: 'client_id' }, clientSecret: { field: 'client_secret' } });
  assert.deepEqual(cc.draft.def.fields.map((f) => [f.key, !!f.secret]), [['client_id', false], ['client_secret', true]]);
  assert.equal(cc.draft.def.headers, undefined);
  const code = importSpec(spec({ authorizationCode: { authorizationUrl: 'https://a.example/auth', tokenUrl: 'https://a.example/token', scopes: {} } }), { name: 'x' });
  assert.deepEqual(code.draft.def.headers, { Authorization: { field: 'token', prefix: 'Bearer ' } });
  assert.ok(code.warnings.some((w) => /not client credentials/.test(w)));
  const v2 = importSpec(JSON.stringify({ swagger: '2.0', info: { title: 'x', version: '1' }, host: 'api.example', basePath: '/v1', schemes: ['https'],
    securityDefinitions: { o: { type: 'oauth2', flow: 'application', tokenUrl: 'https://auth.example/token', scopes: {} } }, security: [{ o: [] }],
    paths: { '/items': { get: { operationId: 'listItems', responses: { 200: { description: 'ok' } } } } } }), { name: 'x' });
  assert.deepEqual(v2.draft.errors, []);
  assert.equal(v2.draft.def.oauth.tokenUrl, 'https://auth.example/token');
});
