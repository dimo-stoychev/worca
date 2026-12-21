// test/kit-route-on.test.mjs — with WORCA_KIT on: the /kit pages, the allowlist, the headers, the 404 tail, the jig tag
// only on `?jig=1`, and the host gate in front of it all. loadDevKit's own cases (a missing folder, a throwing
// import, the variable off) run here too. Two route files because the variable is read once, at import.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { appServer } from './helpers/app-server.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { loadDevKit } from '../src/core/dev-kit.mjs';
import { SHELL_CSP } from '../src/core/index-html.mjs';
import { KIT_FILES, JIG_TAG, createKit, outsideLook } from '../tools/kit/server.mjs';
import { COMPONENTS } from '../tools/kit/registry.mjs';

let home, srv, port, prev;
before(async () => {
  home = tmpDir('worca-cc-kiton-');
  prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, WORCA_HOME: process.env.WORCA_HOME, WORCA_KIT: process.env.WORCA_KIT };
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.WORCA_HOME; process.env.WORCA_KIT = '1';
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

const req = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
  });
  r.on('error', reject);
  r.end();
});

test('/kit and /kit/ serve the two-pane page; /kit/pane serves one theme, an unknown one meaning light', async () => {
  for (const p of ['/kit', '/kit/']) {
    const r = await req(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], /^text\/html/);
    assert.match(r.body, /id="kit-filter"/);
    assert.match(r.body, /src="\/kit\/pane\?theme=light"/);
    assert.match(r.body, /src="\/kit\/pane\?theme=dark"/);
  }
  const dark = await req('/kit/pane?theme=dark');
  assert.equal(dark.status, 200);
  assert.match(dark.body, /data-theme="dark"/);
  assert.match(dark.body, new RegExp(`data-kit-component="${COMPONENTS[0].id}"`));
  for (const q of ['?theme=light', '?theme=purple', '', '?theme[]=dark']) assert.match((await req(`/kit/pane${q}`)).body, /data-theme="light"/, q);
});

test('every response under /kit carries the kit headers (shell policy, framed by itself only)', async () => {
  for (const p of ['/kit', '/kit/pane', '/kit/kit.css', '/kit/outside-look.json', '/kit/nope']) {
    const { headers } = await req(p);
    assert.equal(headers['cache-control'], 'no-store', p);
    assert.equal(headers['x-content-type-options'], 'nosniff', p);
    assert.equal(headers['x-frame-options'], 'SAMEORIGIN', p);
    assert.equal(headers['content-security-policy'], SHELL_CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'"), p);
  }
});

test('the allowlisted files are served with their type; one not written yet is a plain 404', async () => {
  assert.deepEqual(Object.keys(KIT_FILES), ['registry.mjs', 'describe.mjs', 'pane.mjs', 'page.mjs', 'jig.mjs', 'inspect.mjs', 'dock.mjs', 'kit.css']);
  for (const [name, type] of Object.entries(KIT_FILES)) {
    const r = await req(`/kit/${name}`);
    if (r.status === 404) { assert.match(r.headers['content-type'], /^text\/plain/, name); continue; }
    assert.equal(r.status, 200, name);
    assert.equal(r.headers['content-type'], type, name);
  }
  for (const name of ['registry.mjs', 'describe.mjs', 'pane.mjs', 'page.mjs', 'kit.css']) assert.equal((await req(`/kit/${name}`)).status, 200, name);
});

test('any other /kit/* is a 404 text/plain, and no path leaves the allowlist', async () => {
  for (const p of ['/kit/nope', '/kit/server.mjs', '/kit/render.mjs', '/kit/specimens.mjs', '/kit/KIT.CSS', '/kit/registry.mjs/x',
    '/kit/..%2Fserver.mjs', '/kit/%2e%2e/package.json', '/kit/..%5Cserver.mjs', '/kit/pane/', '/kit/outside-look.json/x']) {
    const r = await req(p);
    assert.equal(r.status, 404, p);
    assert.match(r.headers['content-type'], /^text\/plain/, p);
    assert.ok(!/createKit|import /.test(r.body), p);
  }
  assert.equal((await req('/kit/jig.mjs', { method: 'POST' })).status, 404);
});

test('/kit/outside-look.json lists feature rules that set a look; library files are left out', async () => {
  const r = await req('/kit/outside-look.json');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^application\/json/);
  const { rules } = JSON.parse(r.body);
  assert.ok(rules.length > 0);
  for (const rule of rules) {
    assert.deepEqual(Object.keys(rule).sort(), ['file', 'line', 'media', 'props', 'selector']);
    assert.ok(!/^ui\/public\/design-system\//.test(rule.file), rule.file);
    assert.ok(Object.keys(rule.props).length > 0);
  }
  const own = outsideLook([
    { file: 'ui/public/design-system/x.css', text: '.btn{background:red}' },
    { file: 'ui/public/runs/y.css', text: '@media (max-width:600px){\n.a .btn{color:blue;margin:0;background:url("a;b")}\n}\n.b{margin:0}' },
  ]);
  assert.deepEqual(own, { rules: [{ file: 'ui/public/runs/y.css', line: 2, selector: '.a .btn', media: '@media (max-width:600px)', props: { color: 'blue', background: 'url("a;b")' } }] });
});

test('the jig tag rides the shell only with ?jig=1, right after <head>', async () => {
  const plain = (await req('/')).body;
  assert.ok(!plain.includes(JIG_TAG));
  for (const q of ['/?jig=0', '/?jig=', '/?jig=11', '/?jig[]=1']) assert.equal((await req(q)).body, plain, q);
  const jig = await req('/?jig=1');
  assert.equal(jig.status, 200);
  assert.equal(jig.body, plain.replace('<head>', `<head>${JIG_TAG}`));
  assert.equal(jig.body.split(JIG_TAG).length, 2);
  assert.equal(jig.headers['x-frame-options'], 'DENY');
  assert.match(jig.headers['content-security-policy'], /frame-ancestors 'none'/);
});

test('the kit sits behind the host gate: a foreign Host never reaches it', async () => {
  for (const p of ['/kit', '/kit/kit.css']) {
    const r = await req(p, { headers: { host: 'evil.example' } });
    assert.notEqual(r.status, 200, p);
    assert.ok(!r.body.includes('kit-filter'), p);
  }
});

test('createKit: withJig adds one tag and nothing else', () => {
  const kit = createKit({ express: { Router: () => ({ use() {} }) }, readStyleParts: () => [] });
  assert.equal(kit.withJig('<html><head><title>x</title></head></html>'), `<html><head>${JIG_TAG}<title>x</title></head></html>`);
});

test('loadDevKit: null when the variable is off, the folder or file is missing, or the module throws; the kit otherwise', async () => {
  const dir = tmpDir('worca-cc-kitdir-');
  const logs = [];
  const log = (l) => logs.push(l);
  const withVar = async (v, fn) => { const was = process.env.WORCA_KIT; if (v === undefined) delete process.env.WORCA_KIT; else process.env.WORCA_KIT = v; try { return await fn(); } finally { if (was === undefined) delete process.env.WORCA_KIT; else process.env.WORCA_KIT = was; } };
  try {
    await mkdir(join(dir, 'ok'), { recursive: true });
    await writeFile(join(dir, 'ok', 'server.mjs'), 'export const createKit = (deps) => ({ router: "r", withJig: (h) => h, deps });');
    await mkdir(join(dir, 'bad-import'), { recursive: true });
    await writeFile(join(dir, 'bad-import', 'server.mjs'), 'throw new Error("boom at load");');
    await mkdir(join(dir, 'bad-build'), { recursive: true });
    await writeFile(join(dir, 'bad-build', 'server.mjs'), 'export const createKit = () => { throw new Error("boom at build"); };');
    for (const v of [undefined, '', '0', 'false', 'FALSE']) assert.equal(await withVar(v, () => loadDevKit({ kitDir: join(dir, 'ok'), log })), null, String(v));
    assert.equal(await withVar('1', () => loadDevKit({ kitDir: join(dir, 'missing'), log })), null);
    assert.deepEqual(logs, []);
    assert.equal(await withVar('1', () => loadDevKit({ kitDir: join(dir, 'bad-import'), log })), null);
    assert.equal(await withVar('1', () => loadDevKit({ kitDir: join(dir, 'bad-build'), log })), null);
    assert.equal(logs.length, 2);
    assert.match(logs[0], /boom at load/);
    assert.match(logs[1], /boom at build/);
    const kit = await withVar('yes', () => loadDevKit({ kitDir: join(dir, 'ok'), deps: { a: 1 }, log }));
    assert.deepEqual(kit.deps, { a: 1 });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
