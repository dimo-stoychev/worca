// test/mcp-api-spec-fetch.test.mjs — fetching a spec by URL for the API server import
// (src/core/mcp/api-spec-fetch.mjs): https only (http only to this machine), redirects checked again, size and time caps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fetchSpec, specUrlProblem } from '../src/core/mcp/api-spec-fetch.mjs';

let srv, base;
before(async () => {
  srv = createServer((req, res) => {
    if (req.url === '/spec.json') { res.setHeader('content-type', 'application/json'); return res.end('{"openapi":"3.0.0","paths":{}}'); }
    if (req.url === '/hop') { res.statusCode = 302; res.setHeader('location', '/spec.json'); return res.end(); }
    if (req.url === '/loop') { res.statusCode = 302; res.setHeader('location', '/loop'); return res.end(); }
    if (req.url === '/away') { res.statusCode = 301; res.setHeader('location', 'http://example.com/spec.json'); return res.end(); }
    if (req.url === '/big') { res.write('x'.repeat(2000)); return res.end('y'.repeat(2000)); }
    if (req.url === '/slow') return setTimeout(() => res.end('{}'), 2000).unref();
    res.statusCode = 404; res.end('no');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.closeAllConnections?.(); srv.close(); });

test('specUrlProblem: https, or http to this machine; no user info', () => {
  assert.equal(specUrlProblem('https://api.example/openapi.json'), null);
  assert.equal(specUrlProblem('http://localhost:8080/spec'), null);
  assert.match(specUrlProblem('http://api.example/spec'), /https/);
  assert.match(specUrlProblem('file:///etc/passwd'), /https/);
  assert.match(specUrlProblem('https://u:p@api.example/spec'), /user name or password/);
  assert.match(specUrlProblem('nope'), /not a valid URL/);
});

test('fetches the text, following a same-machine redirect', async () => {
  const r = await fetchSpec(`${base}/hop`);
  assert.equal(r.ok, true, r.error);
  assert.match(r.text, /openapi/);
  assert.equal(r.url, `${base}/spec.json`);
});

test('a redirect to a refused URL, too many redirects, an error status', async () => {
  assert.match((await fetchSpec(`${base}/away`)).error, /redirect went to a URL that is not allowed/);
  assert.match((await fetchSpec(`${base}/loop`)).error, /more than 3 redirects/);
  assert.match((await fetchSpec(`${base}/missing`)).error, /answered 404/);
});

test('the size cap and the time limit', async () => {
  assert.match((await fetchSpec(`${base}/big`, { maxBytes: 3000 })).error, /larger than/);
  assert.match((await fetchSpec(`${base}/slow`, { timeoutMs: 200 })).error, /no answer within/);
});
