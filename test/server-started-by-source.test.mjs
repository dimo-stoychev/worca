// test/server-started-by-source.test.mjs — pipelines.started_by_source: which identity source named the
// starter (decides `HASH@shared` in the team metrics record). Set where startedBy is resolved, never from an HTTP body.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);

let homeDir, prevHome, srv, base, runs, mod, readPipeline;
const settled = new Set(['done', 'stopped', 'error', 'paused', 'interrupted']);
async function untilRecorded(runId, ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = runs.get(runId)?.orch?.state;
    if (st?.id && st?.branch?.feature) return runs.get(runId);
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`run ${runId} never got a pipeline row`);
}
async function stopRun(entry) {
  try { entry.orch.stop(); } catch { /* already over */ }
  for (let i = 0; i < 400 && !settled.has(String(runs.get(entry.id)?.status || '')); i++) await new Promise((r) => setTimeout(r, 50));
}
const post = (p, b, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(b) });
const sourceOf = async (dir, entry) => (await readPipeline(dir, entry.orch.state.id)).state.startedBySource;

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-src-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  process.env.WORCA_IDENTITY_HEADER = 'X-Forwarded-Email';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';
  mod = await import('../ui/server.mjs');
  ({ runs } = mod);
  ({ readPipeline } = await import('../src/core/artifacts.mjs'));
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  delete process.env.WORCA_MOCK;
  delete process.env.WORCA_IDENTITY_HEADER;
  delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

async function start(dir, headers = {}, extra = {}) {
  const r = await post('/api/run', { projectDir: dir, prompt: 'x', mock: true, humanInLoop: false, ...extra }, headers);
  assert.equal(r.status, 200, await r.clone().text());
  const entry = await untilRecorded((await r.json()).runId);
  const source = await sourceOf(dir, entry);
  await stopRun(entry);
  return source;
}

test('POST /api/run stores the resolved identity source: header, operator, local', async () => {
  const dir = gitDir('src-http');
  assert.equal(await start(dir, { 'X-Forwarded-Email': 'ada@example.com' }), 'header');
  assert.equal(await start(dir), 'local');
  process.env.WORCA_IDENTITY_NAME = 'Solo Operator';
  try { assert.equal(await start(dir), 'operator'); } finally { delete process.env.WORCA_IDENTITY_NAME; }
});

test('an HTTP body cannot set the source', async () => {
  const dir = gitDir('src-body');
  assert.equal(await start(dir, {}, { startedBySource: 'access', internal: { startedBy: 'mallory@example.com', startedBySource: 'access' } }), 'local');
});

test('invokeStartRun: no source stays NULL; a ticket keeps the source stored with its startedBy; Run now takes the clicker\'s', async () => {
  const dir = gitDir('src-invoke');
  const body = { projectDir: dir, prompt: 'x', mock: true, humanInLoop: false };
  const go = async (b, internal, opts) => {
    const out = await mod.invokeStartRun(b, internal, opts);
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const entry = await untilRecorded(out.body.runId);
    const source = await sourceOf(dir, entry);
    await stopRun(entry);
    return source;
  };
  assert.equal(await go(body, null, { startedBy: 'github:ada' }), null);
  assert.equal(await go({ ...body, internal: { startedBy: 'ada@example.com', startedBySource: 'header' } }, { ticket: {} }), 'header');
  assert.equal(await go({ ...body, internal: { startedBy: 'ada@example.com', startedBySource: 'bogus' } }, { ticket: {} }), null, 'only the four known sources are kept');
  assert.equal(await go({ ...body, internal: { startedBy: 'ada@example.com', startedBySource: 'header' } }, { ticket: {}, runNowBy: 'bob@example.com', runNowBySource: 'access' }), 'access');
});
