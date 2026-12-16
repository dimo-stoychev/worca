// test/ui-mcp-api-connect.test.mjs — Connectors › MCP servers › Connect an API (ui/public/mcp-api-connect.mjs,
// plans/api-servers-plan.md PR 3): source → import, the picks and the meter, the re-draft with the picks, Save and test
// (add, membership with values and secrets, Test, one read-only Try), no secret painted back, and the late-answer guard.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openApiConnect, openApiTools, meterText, tryableTool, toolTokens, API_TOOL_MAX } from '../ui/public/mcp-api-connect.mjs';

let dom; let doc;
beforeEach(() => { dom = new JSDOM('<!doctype html><body></body>'); doc = dom.window.document; });
afterEach(() => { dom.window.close(); });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const ev = (el, name) => el.dispatchEvent(new doc.defaultView.Event(name, { bubbles: true }));
const type = (el, v) => { el.value = v; ev(el, 'input'); };
const ok = (data) => ({ ok: true, status: 200, data });

const OPS = [
  { id: 'GET /bookings', method: 'GET', path: '/bookings', name: 'find_bookings', description: 'List bookings', tag: 'bookings', changesData: false, input: { bench: { in: 'query', type: 'integer' } } },
  { id: 'POST /bookings', method: 'POST', path: '/bookings', name: 'create_booking', description: 'Book a bench', tag: 'bookings', changesData: true, input: {} },
  { id: 'PUT /photo', method: 'PUT', path: '/photo', name: 'put_photo', description: 'Upload', tag: 'benches', changesData: true, skipped: 'it sends a form or a file', input: {} },
];
const DEF = (tools) => ({ type: 'api', description: 'Lab', url: [{ field: 'host', prefix: 'https://' }, '/api'],
  headers: { Authorization: { field: 'token', prefix: 'Bearer ' } },
  fields: [{ key: 'host', label: 'Lab host', required: true, default: 'lab.example' }, { key: 'token', label: 'Bearer token', secret: true, required: true }],
  tools });
const T_FIND = { name: 'find_bookings', description: 'List bookings', method: 'GET', path: '/bookings', input: { bench: { in: 'query', type: 'integer' } } };
const T_CREATE = { name: 'create_booking', description: 'Book', method: 'POST', path: '/bookings', changesData: true };

function harness({ over = {} } = {}) {
  const calls = []; const done = []; const changed = [];
  const modal = { opened: null, open(title, body, actions) { this.opened = { title, body, actions }; }, close() { this.opened = null; },
    shows(node) { return !!this.opened && this.opened.body.contains(node); } };
  const api = async (method, path, body) => {
    calls.push([method, path, body]);
    const key = `${method} ${path}`;
    if (Object.hasOwn(over, key)) return typeof over[key] === 'function' ? over[key](body) : over[key];
    if (key === 'POST /api/mcp/api/import') {
      const picked = body.picked ?? ['GET /bookings'];
      const tools = [picked.includes('GET /bookings') && T_FIND, picked.includes('POST /bookings') && T_CREATE].filter(Boolean);
      return ok({ ok: true, version: '3', title: 'Test lab', operations: OPS, warnings: ['a reference to another file was left out'],
        picked: ['GET /bookings'], draft: { def: DEF(tools), errors: [], problems: [] } });
    }
    if (key === 'POST /api/mcp/servers') return ok({ ok: true, id: `manual:${body.name}` });
    if (method === 'PUT') return ok({ ok: true });
    if (path.endsWith('/test')) return ok({ ok: true, tools: ['find_bookings'], error: null });
    if (path.endsWith('/call')) return ok({ ok: true, tool: body.tool, ms: 41, text: '[{"id":"bk_1"}]' });
    return { ok: false, status: 404, data: { error: 'nope' } };
  };
  openApiConnect({ api, modal, doc, sets: [{ id: 'general', name: 'General' }, { id: 'rel', name: 'Release' }],
    onDone: (x) => done.push(x), onChanged: () => changed.push(1) });
  const action = (label) => modal.opened.actions.find((a) => a[0] === label)[2];
  const $ = (sel) => modal.opened.body.querySelector(sel);
  const $$ = (sel) => [...modal.opened.body.querySelectorAll(sel)];
  return { modal, calls, done, changed, action, $, $$ };
}

async function toPick(x) {
  x.$$('.mcp-api-tab')[2].click();
  type(x.$('.mcp-api-curl'), 'curl https://lab.example/api/bookings');
  type(x.$('.mcp-api-name'), 'testlab');
  x.action('Next: pick tools')();
  await settle();
}

test('helpers: the meter tones, the tryable tool, tokens', () => {
  assert.equal(meterText(3, 900).tone, '');
  assert.match(meterText(3, 1500).head, /^3 of 40 tools · about 1\.5k tokens$/);
  assert.equal(meterText(15, 0).tone, 'warn');
  assert.equal(meterText(API_TOOL_MAX + 1, 0).tone, 'err');
  assert.equal(tryableTool({ tools: [T_CREATE, { name: 'need', input: { id: { in: 'path', required: true } } }, T_FIND] }).name, 'find_bookings');
  assert.equal(tryableTool({ tools: [T_CREATE] }), null);
  assert.ok(toolTokens(OPS[0]) > 5);
});

test('source: a name and some text are required before the import is called', async () => {
  const x = harness();
  x.action('Next: pick tools')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /Give the server a name/);
  type(x.$('.mcp-api-name'), 'testlab');
  x.action('Next: pick tools')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /Choose a file first/);
  assert.equal(x.calls.length, 0);
});

test('source → pick: the import is called with the curl text; read-only picked, skipped disabled, meter and warnings shown', async () => {
  const x = harness();
  await toPick(x);
  assert.deepEqual(x.calls[0], ['POST', '/api/mcp/api/import', { kind: 'curl', text: 'curl https://lab.example/api/bookings', name: 'testlab' }]);
  assert.equal(x.modal.opened.title, 'Connect an API · testlab');
  const boxes = x.$$('.mcp-api-pick');
  assert.deepEqual(boxes.map((b) => [b.checked, b.disabled]), [[true, false], [false, false], [false, true]]);
  assert.match(x.$('.mcp-api-meter-head').textContent, /^1 of 40 tools/);
  assert.match(x.modal.opened.body.textContent, /Changes data/);
  assert.match(x.modal.opened.body.textContent, /it sends a form or a file/);
  assert.match(x.modal.opened.body.textContent, /another file was left out/);
  boxes[1].checked = true; ev(boxes[1], 'change');
  assert.match(x.$('.mcp-api-meter-head').textContent, /^2 of 40 tools/);
  type(x.$('.mcp-api-filter'), 'create');
  assert.deepEqual(x.$$('.mcp-api-op').map((r) => r.hidden), [true, false, true]);
  type(x.$('.mcp-api-filter'), '');
  const tag = x.$('.mcp-api-tag');
  assert.deepEqual([...tag.options].map((o) => o.value), ['', 'benches', 'bookings']);
  tag.value = 'benches'; ev(tag, 'change');
  assert.deepEqual(x.$$('.mcp-api-op').map((r) => r.hidden), [true, true, false]);
});

test('pick → sign in: re-drafted with the picks; fields, set and the changes-data warning', async () => {
  const x = harness();
  await toPick(x);
  const boxes = x.$$('.mcp-api-pick');
  boxes[1].checked = true; ev(boxes[1], 'change');
  x.action('Next: sign in and test')();
  await settle();
  assert.deepEqual(x.calls[1][2].picked, ['GET /bookings', 'POST /bookings']);
  assert.equal(x.$('input[data-field="host"]').value, 'lab.example');
  assert.equal(x.$('input[data-field="token"]').type, 'password');
  assert.equal(x.$('.mcp-api-set').value, 'general');
  assert.match(x.$('.mcp-api-note').textContent, /create_booking changes data/);
});

test('Test: add, membership with the secret, Test, one Try that confirms the sign-in; the secret is never painted back; Save', async () => {
  const x = harness();
  await toPick(x);
  x.action('Next: sign in and test')();
  await settle();
  assert.deepEqual([...x.$('ol.mdl-steps').children].map((li) => [li.textContent, li.getAttribute('aria-current')]),
    [['1 Source', null], ['2 Pick tools', null], ['3 Sign in and test', 'step']]);
  x.action('Test')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /Fill in Bearer token/);
  type(x.$('input[data-field="token"]'), 'sk-live-secret-1');
  x.$('.mcp-api-set').value = 'rel'; ev(x.$('.mcp-api-set'), 'change');
  x.action('Test')();
  await settle();
  const writes = x.calls.slice(2).map(([m, p, b]) => [m, p, b]);
  assert.equal(writes[0][1], '/api/mcp/servers');
  assert.equal(writes[0][2].name, 'testlab');
  assert.equal(writes[0][2].type, 'api');
  assert.deepEqual(writes[1], ['PUT', '/api/mcp/sets/rel/members/manual%3Atestlab', { enabled: true, values: { host: 'lab.example' }, secrets: { token: 'sk-live-secret-1' } }]);
  assert.deepEqual(writes[2].slice(0, 2), ['POST', '/api/mcp/sets/rel/members/manual%3Atestlab/test']);
  assert.deepEqual(writes[3], ['POST', '/api/mcp/sets/rel/members/manual%3Atestlab/call', { tool: 'find_bookings', arguments: {} }]);
  assert.match(x.$('.mcp-api-checks').textContent, /1 tool listed.*Sign-in accepted: find_bookings answered in 41 ms/s);
  assert.equal(x.$('.mcp-api-sample').textContent, '[{"id":"bk_1"}]');
  assert.equal(x.modal.opened.body.innerHTML.includes('sk-live-secret-1'), false);
  assert.deepEqual(x.modal.opened.actions.map((a) => a[0]), ['Cancel', 'Test again', 'Save']);
  x.action('Save')();
  await settle();
  assert.deepEqual(x.done, [{ name: 'testlab', set: 'rel' }]);
  assert.equal(x.modal.opened, null);
  assert.equal(x.calls.some(([m]) => m === 'DELETE'), false);
});

test('a refused sign-in: correct it in the same step and test again (the server is updated, not added twice); Cancel removes it', async () => {
  let refuse = true;
  const x = harness({ over: { 'POST /api/mcp/sets/general/members/manual%3Atestlab/call': () => ok(refuse
    ? { ok: false, tool: 'find_bookings', ms: 12, text: 'HTTP 401 Unauthorized: bad token', rejected: true }
    : { ok: true, tool: 'find_bookings', ms: 9, text: '[]' }) } });
  await toPick(x);
  x.action('Next: sign in and test')();
  await settle();
  type(x.$('input[data-field="token"]'), 'wrong-token-1');
  x.action('Test')();
  await settle();
  assert.match(x.$('.mcp-api-checks').textContent, /The API refused the sign-in \(HTTP 401 Unauthorized\)/);
  assert.match(x.$('.form-msg').textContent, /Correct the sign-in and test again/);
  assert.deepEqual(x.modal.opened.actions.map((a) => a[0]), ['Cancel', 'Save anyway', 'Test again']);
  const token = x.$('input[data-field="token"]');
  assert.equal(token.value, '');
  assert.equal(token.placeholder, 'Saved · type to replace');
  type(token, 'right-token-2');
  refuse = false;
  x.action('Test again')();
  await settle();
  const writes = x.calls.filter(([m, p]) => p.startsWith('/api/mcp/servers') || m === 'PUT');
  assert.deepEqual(writes.map(([m, p]) => `${m} ${p}`), ['POST /api/mcp/servers', 'PUT /api/mcp/sets/general/members/manual%3Atestlab',
    'PUT /api/mcp/servers/manual%3Atestlab', 'PUT /api/mcp/sets/general/members/manual%3Atestlab']);
  assert.deepEqual(writes[3][2].secrets, { token: 'right-token-2' });
  assert.match(x.$('.mcp-api-checks').textContent, /Sign-in accepted/);
  x.action('Cancel')();
  await settle();
  assert.deepEqual(x.calls.at(-1).slice(0, 2), ['DELETE', '/api/mcp/servers/manual%3Atestlab']);
  assert.deepEqual(x.changed, [1]);
  assert.deepEqual(x.done, []);
});

test('Add a header: a second secret (an app ID) is its own field and header; a bad or repeated name is refused', async () => {
  const x = harness();
  await toPick(x);
  x.action('Next: sign in and test')();
  await settle();
  type(x.$('input[data-field="token"]'), 'tok-123456');
  x.$('.mcp-api-add-head').click();
  x.action('Test')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /Name each added header/);
  type(x.$('.mcp-api-head-name'), 'Authorization');
  type(x.$('input[data-field="header1"]'), 'app-77');
  x.action('Test')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /set once/);
  type(x.$('.mcp-api-head-name'), 'X-App-Id');
  x.action('Test')();
  await settle();
  const add = x.calls.find(([m, p]) => m === 'POST' && p === '/api/mcp/servers')[2];
  assert.deepEqual(add.headers, { Authorization: { field: 'token', prefix: 'Bearer ' }, 'X-App-Id': { field: 'header1' } });
  assert.deepEqual(add.fields.at(-1), { key: 'header1', label: 'X-App-Id', secret: true, required: true });
  const put = x.calls.find(([m, p]) => m === 'PUT' && p.includes('/members/'))[2];
  assert.deepEqual(put.secrets, { token: 'tok-123456', header1: 'app-77' });
});

test('a refused import or add stays on its step with the error', async () => {
  const x = harness({ over: { 'POST /api/mcp/api/import': { ok: false, status: 422, data: { error: 'not an OpenAPI 3 or Swagger 2.0 description' } } } });
  x.$$('.mcp-api-tab')[0].click();
  type(x.$('.mcp-api-name'), 'lab');
  x.$$('.mcp-api-tab')[1].click();
  type(x.$('.mcp-api-url'), 'https://lab.example/spec.json');
  x.action('Next: pick tools')();
  await settle();
  assert.deepEqual(x.calls[0][2], { kind: 'url', url: 'https://lab.example/spec.json', name: 'lab' });
  assert.match(x.$('.form-msg').textContent, /not an OpenAPI 3/);
  assert.equal(x.modal.opened.title, 'Connect an API');

  const y = harness({ over: { 'POST /api/mcp/servers': { ok: false, status: 400, data: { error: 'the name "testlab" is taken' } } } });
  await toPick(y);
  y.action('Next: sign in and test')();
  await settle();
  type(y.$('input[data-field="token"]'), 't');
  y.action('Test')();
  await settle();
  assert.match(y.$('.form-msg').textContent, /is taken/);
  assert.ok(y.modal.opened.actions.some((a) => a[0] === 'Test'));
});

test('a dropped file is read like a chosen one; method labels are neutral; "Can\'t be a tool" is a grey badge', async () => {
  const x = harness();
  const box = x.$('.mcp-api-drop');
  const file = { name: 'Lab-API.yaml', size: 20, text: async () => 'openapi: 3.0.0' };
  const drop = new doc.defaultView.Event('drop', { bubbles: true, cancelable: true });
  drop.dataTransfer = { files: [file] };
  box.dispatchEvent(drop);
  await settle();
  assert.equal(x.$('.mcp-api-name').value, 'lab-api');
  assert.match(x.$('.mcp-api-file-name').textContent, /Lab-API\.yaml · read/);
  x.action('Next: pick tools')();
  await settle();
  assert.deepEqual(x.calls[0][2], { kind: 'file', text: 'openapi: 3.0.0', name: 'lab-api' });
  assert.deepEqual(x.$$('.mcp-api-method').map((m) => m.className), ['mcp-api-method', 'mcp-api-method', 'mcp-api-method']);
  const skipped = x.$$('.mcp-api-op')[2];
  assert.deepEqual([...skipped.querySelectorAll('.badge')].map((b) => [b.textContent, b.className]), [['Changes data', 'badge amber'], ['Can\'t be a tool', 'badge']]);
  assert.equal(skipped.querySelector('.err'), null);
});

test('Edit tools: each tool on or off; Save puts the definition with off tools marked; none on is refused', async () => {
  const calls = [];
  const modal = { opened: null, open(title, body, actions) { this.opened = { title, body, actions }; }, close() { this.opened = null; } };
  const done = [];
  const server = { id: 'manual:testlab', base: 'testlab', def: DEF([T_FIND, { ...T_CREATE, off: true }]) };
  openApiTools({ api: async (m, p, b) => { calls.push([m, p, b]); return ok({ ok: true }); }, modal, doc, server, onDone: (x) => done.push(x) });
  assert.equal(modal.opened.title, 'Edit tools · testlab');
  const boxes = [...modal.opened.body.querySelectorAll('.mcp-api-pick')];
  assert.deepEqual(boxes.map((b) => b.checked), [true, false]);
  assert.match(modal.opened.body.querySelector('.mcp-api-meter-head').textContent, /^1 of 40 tools/);
  boxes[0].checked = false; ev(boxes[0], 'change');
  modal.opened.actions.find((a) => a[0] === 'Save')[2]();
  await settle();
  assert.match(modal.opened.body.querySelector('.form-msg').textContent, /at least one tool/);
  boxes[1].checked = true; ev(boxes[1], 'change');
  modal.opened.actions.find((a) => a[0] === 'Save')[2]();
  await settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['PUT', '/api/mcp/servers/manual%3Atestlab']);
  assert.deepEqual(calls[0][2].tools.map((t) => [t.name, t.off === true]), [['find_bookings', true], ['create_booking', false]]);
  assert.equal(server.def.tools[1].off, true, 'the row\'s own definition is left as it was');
  assert.deepEqual(done, [{ name: 'testlab', on: 1 }]);
  assert.equal(modal.opened, null);
});

test('Client credentials: a Bearer draft switches to a token URL, scopes, client ID and secret; a refused client reads so', async () => {
  const x = harness({ over: { 'POST /api/mcp/sets/general/members/manual%3Atestlab/call': () => ok(
    { ok: false, tool: 'find_bookings', ms: 5, text: 'sign-in failed: the token endpoint answered HTTP 401', rejected: true }) } });
  await toPick(x);
  x.action('Next: sign in and test')();
  await settle();
  const modes = x.$$('.mcp-api-mode-btn');
  assert.deepEqual(modes.map((b) => [b.textContent, b.getAttribute('aria-pressed')]), [['Access token', 'true'], ['Client credentials', 'false']]);
  type(x.$('input[data-field="token"]'), 'typed-before-switch');
  modes[1].click();
  assert.equal(x.$('input[data-field="token"]'), null);
  type(x.$('input[data-field="client_id"]'), 'app-1');
  type(x.$('input[data-field="client_secret"]'), 'cs-secret-1');
  x.action('Test')();
  await settle();
  assert.match(x.$('.form-msg').textContent, /Fill in the token URL/);
  type(x.$('input[data-oauth="tokenUrl"]'), 'https://auth.example/oauth/token');
  type(x.$('input[data-oauth="scopes"]'), 'read:items, bench.read');
  x.action('Test')();
  await settle();
  const add = x.calls.find(([m, p]) => m === 'POST' && p === '/api/mcp/servers')[2];
  assert.equal(add.headers, undefined);
  assert.deepEqual(add.oauth, { tokenUrl: 'https://auth.example/oauth/token', scopes: ['read:items', 'bench.read'], clientId: { field: 'client_id' }, clientSecret: { field: 'client_secret' } });
  const put = x.calls.find(([m, p]) => m === 'PUT' && p.includes('/members/'))[2];
  assert.deepEqual(put, { enabled: true, values: { host: 'lab.example', client_id: 'app-1' }, secrets: { client_secret: 'cs-secret-1' } });
  assert.match(x.$('.mcp-api-checks').textContent, /The token endpoint refused the client ID or secret \(HTTP 401\)/);
  assert.match(x.$('.form-msg').textContent, /Correct the sign-in/);
});

test('closed while the import is in flight: nothing paints', async () => {
  let release;
  const x = harness({ over: { 'POST /api/mcp/api/import': () => new Promise((r) => { release = r; }) } });
  x.$$('.mcp-api-tab')[2].click();
  type(x.$('.mcp-api-curl'), 'curl https://a.example/x');
  type(x.$('.mcp-api-name'), 'a');
  x.action('Next: pick tools')();
  await settle();
  x.action('Cancel')();
  release(ok({ operations: OPS, picked: [], draft: { def: DEF([]), errors: [], problems: [] } }));
  await settle();
  assert.equal(x.modal.opened, null);
});
