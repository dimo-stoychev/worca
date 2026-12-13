import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, findChrome, launchChrome } from '../plugins/pr-review/ci/evidence/cdp.mjs';
import { checkNonFunctional, checkRoute } from '../plugins/pr-review/ci/evidence/checks.mjs';

const SITE = new URL('./fixtures/pr-review-evidence/site/', import.meta.url);
const chrome = findChrome();
const skip = chrome ? false : 'no Chrome on this machine';
const TYPES = { '.html': 'text/html', '.css': 'text/css' };

let server, baseUrl, browser, session, out;

before(async () => {
  if (skip) return;
  server = http.createServer((req, res) => {
    const name = req.url === '/' ? 'index.html' : req.url.slice(1).split('?')[0];
    try {
      const body = readFileSync(new URL(name, SITE));
      res.writeHead(200, { 'content-type': TYPES[name.slice(name.lastIndexOf('.'))] ?? 'text/plain' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}/`;
  out = mkdtempSync(join(tmpdir(), 'pr-review-shots-'));
  browser = await launchChrome({ chrome });
  session = await connect(browser.wsUrl);
});

after(async () => {
  session?.close();
  browser?.close();
  await new Promise((r) => (server ? server.close(r) : r()));
  if (out) rmSync(out, { recursive: true, force: true });
});

const saveShot = (name, buf) => writeFileSync(join(out, name), buf);

test('browser: the fixture site\'s good route passes and its broken route fails', { skip, timeout: 60000 }, async () => {
  const good = await checkRoute(session, { baseUrl, route: '/', quietMs: 300 });
  assert.equal(good.status, 'pass', good.detail);
  const bad = await checkRoute(session, { baseUrl, route: '/broken.html', index: 2, shotName: 'route-2', quietMs: 300 });
  assert.equal(bad.status, 'fail');
  assert.match(bad.detail, /page error: .*boom/);
  assert.match(bad.detail, /404 GET \/missing\.png/);
});

test('browser: overflow and an unlabeled button are found at 375 px', { skip, timeout: 90000 }, async () => {
  const checks = await checkNonFunctional(session, { baseUrl, route: '/wide.html', widths: [1280, 375], quietMs: 300 });
  const by = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(by['nf-overflow-375-light'].status, 'fail');
  assert.equal(by['nf-overflow-1280-light'].status, 'pass');
  assert.equal(by['nf-labels'].status, 'warn');
  assert.match(by['nf-labels'].detail, /^1 controls/);
});

test('browser: screenshots are written as PNG', { skip, timeout: 60000 }, async () => {
  const c = await checkRoute(session, { baseUrl, route: '/', quietMs: 300, saveShot });
  assert.equal(c.screenshot, 'route-1.png');
  const bytes = readFileSync(join(out, 'route-1.png'));
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
});
