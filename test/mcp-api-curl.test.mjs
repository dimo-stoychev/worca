// test/mcp-api-curl.test.mjs — pasted curl calls → candidate tools and a draft `api` definition
// (src/core/mcp/api-curl.mjs, plans/api-servers-plan.md PR 2). The sign-in's value is never kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shellWords, curlCommands, parseCurl, curlOperations, importCurl, CURL_MAX_CALLS } from '../src/core/mcp/api-curl.mjs';
import { validateMcpDefinition } from '../src/core/mcp/definitions.mjs';

test('shellWords: quotes and escapes', () => {
  assert.deepEqual(shellWords(`curl -H 'A: b c' "x \\"y\\"" d\\ e`), ['curl', '-H', 'A: b c', 'x "y"', 'd e']);
});

test('curlCommands joins continuations (\\, ^, `) and drops a $ prompt', () => {
  const cmds = curlCommands('$ curl https://a.example/x \\\n  -H "A: b"\ncurl https://a.example/y ^\n -X POST\necho hi\ncurl https://a.example/z `\n -I');
  assert.equal(cmds.length, 3);
  assert.match(cmds[0], /^curl https:\/\/a\.example\/x\s+-H "A: b"$/);
  assert.match(cmds[1], /-X POST/);
  assert.match(cmds[2], /-I/);
});

test('parseCurl: method rules (-X, -d implies POST, -G, -I) and value options skipped', () => {
  const p = (s) => parseCurl(shellWords(s));
  assert.equal(p('curl https://a.example/x').method, 'GET');
  assert.equal(p(`curl https://a.example/x -d '{"a":1}'`).method, 'POST');
  assert.equal(p('curl -G https://a.example/x -d q=1').method, 'GET');
  assert.equal(p('curl -I https://a.example/x').method, 'HEAD');
  assert.equal(p('curl -X patch https://a.example/x').method, 'PATCH');
  assert.equal(p('curl -o out.json -A agent https://a.example/x').url.pathname, '/x');
  assert.match(p('curl -X TRACE https://a.example/x').error, /not one worca sends/);
});

test('a bearer sign-in becomes an empty secret field; its value is gone from the result', () => {
  const r = importCurl('curl -H "Authorization: Bearer sk-live-secret-123" "https://api.example/v1/users/42?expand=true"', { name: 'u' });
  assert.equal(r.ok, true);
  assert.equal(JSON.stringify(r).includes('sk-live-secret-123'), false);
  assert.deepEqual(r.draft.def.headers, { Authorization: { field: 'token', prefix: 'Bearer ' } });
  assert.ok(r.draft.def.fields.find((f) => f.key === 'token').secret);
  const [tool] = r.draft.def.tools;
  assert.deepEqual(tool.input.id, { in: 'path', type: 'string', required: true });
  assert.deepEqual(tool.input.expand, { in: 'query', type: 'boolean' });
  assert.deepEqual(validateMcpDefinition(r.draft.def, { name: 'u', source: 'manual' }).errors, []);
});

test('a secret query parameter, -u and a secret-named header are sign-ins too, never values', () => {
  // One call keeps its whole path as the tool's path; the base URL is the origin.
  const q = importCurl('curl "https://lab.example/api/v2/bookings?api_key=abc123secret&bench=3"');
  assert.equal(JSON.stringify(q).includes('abc123secret'), false);
  assert.deepEqual(q.draft.def.url, ['https://lab.example?api_key=', { field: 'key' }]);
  assert.equal(q.draft.def.tools[0].path, '/api/v2/bookings');
  assert.deepEqual(q.draft.errors, []);
  assert.equal(q.draft.def.tools[0].input.api_key, undefined);
  const u = importCurl('curl -u alice:hunter2 https://b.example/me');
  assert.equal(JSON.stringify(u).includes('hunter2'), false);
  assert.equal(u.draft.def.headers, undefined);
  assert.deepEqual(u.draft.def.basic, { user: { field: 'username' }, password: { field: 'password' } });
  assert.deepEqual(u.draft.def.fields.map((f) => [f.key, !!f.secret]), [['username', false], ['password', true]]);
  assert.deepEqual(u.draft.errors, []);
  const h = importCurl('curl -H "X-Api-Key: zzz-secret-zzz" https://c.example/things');
  assert.equal(JSON.stringify(h).includes('zzz-secret-zzz'), false);
  assert.deepEqual(h.draft.def.headers, { 'X-Api-Key': { field: 'key' } });
});

test('several calls: shared base path, JSON body inputs, another host and plain http left out, write tools not picked', () => {
  const r = importCurl([
    'curl https://api.example/v1/users/550e8400-e29b-41d4-a716-446655440000',
    `curl -X POST https://api.example/v1/users -H 'Content-Type: application/json' -d '{"name":"a","age":3,"tags":["x"]}'`,
    'curl https://other.example/v1/users',
    'curl http://api.example/v1/plain',
    'curl https://api.example/v1/users/7',
  ].join('\n'));
  assert.equal(r.base.url, 'https://api.example/v1/users');
  assert.ok(r.warnings.some((w) => /another host/.test(w)));
  assert.ok(r.warnings.some((w) => /not https/.test(w)));
  const post = r.operations.find((o) => o.method === 'POST');
  assert.equal(post.changesData, true);
  assert.deepEqual(Object.fromEntries(Object.entries(post.input).map(([k, v]) => [k, [v.in, v.type]])), { name: ['body', 'string'], age: ['body', 'integer'], tags: ['body', 'array'] });
  // The uuid and the number collapse into one GET /{id} tool.
  assert.equal(r.operations.filter((o) => o.method === 'GET').length, 1);
  assert.deepEqual(r.picked, ['GET /{id}']);
});

test('nothing usable: no curl, only refused calls, the call limit', () => {
  assert.equal(curlOperations('echo hi').ok, false);
  assert.equal(curlOperations('curl ftp://a.example/x').ok, false);
  assert.equal(parseCurl(shellWords('curl a.example/x')).url.href, 'https://a.example/x');
  const many = Array.from({ length: CURL_MAX_CALLS + 5 }, (_, i) => `curl https://a.example/r${i}`).join('\n');
  assert.ok(curlCommands(many).length <= CURL_MAX_CALLS);
});

test('two secret headers (a key plus an app ID) are two secret fields; Bearer and Basic together keep one', () => {
  const r = importCurl('curl -H "X-Api-Key: zzz-secret-zzz" -H "X-App-Token: yyy-secret-yyy" https://c.example/things');
  assert.equal(JSON.stringify(r).match(/zzz-secret|yyy-secret/), null);
  assert.deepEqual(r.draft.def.headers, { 'X-Api-Key': { field: 'key' }, 'X-App-Token': { field: 'key2' } });
  assert.deepEqual(r.draft.def.fields.map((f) => [f.key, f.label, f.secret]), [['key', 'X-Api-Key', true], ['key2', 'X-App-Token', true]]);
  assert.deepEqual(r.draft.errors, []);
  const both = importCurl('curl -H "Authorization: Bearer abcdefgh1234" -u a:b https://d.example/x');
  assert.ok(both.warnings.some((w) => /different ways/.test(w)));
  assert.equal(both.draft.def.headers, undefined);
  assert.deepEqual(both.draft.def.basic, { user: { field: 'username' }, password: { field: 'password' } });
  assert.deepEqual(both.draft.errors, []);
});
