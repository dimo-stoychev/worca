// Boot preamble = test/api-run-auto.test.mjs (WORCA_MOCK=1 keeps /api/run offline;
// the mock classifier answers from recipes.mjs). Every test uses a FRESH project dir and
// awaits its run's terminal state before the next POST, so "the newest pipelines row"
// is always this test's run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { rm } from 'node:fs/promises';
import { writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { getDb } from '../src/core/db.mjs';
import { setHumanInLoop } from '../src/core/config.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
let homeDir, srv, base, prevHome, runs;
before(async () => {
  homeDir = tmpDir('worca-cc-checkout-settings-');
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  runs = mod.runs;
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  delete process.env.WORCA_MOCK;
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const projects = [];
const runDir = async () => { const d = tmpDir('worca-cc-checkout-settings-proj-'); projects.push(d); return d; };
function gitInit(dir) {
  const g = (a) => spawnSync('git', a, { cwd: dir });
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  writeFileSync(join(dir, 'README.md'), '# x\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
}
after(() => Promise.all(projects.map((d) => rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))));
const api = async (method, path, body) => {
  const res = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const newestRow = () => getDb().prepare('SELECT id, status, stepper FROM pipelines ORDER BY started_at DESC, rowid DESC LIMIT 1').get();
/**
 * The newest pipelines row once `pred` holds, polling ≤ 60 s. `notId` is the row
 * that was newest BEFORE this test's POST: /api/run answers 200 before the new
 * row is inserted, so without it a `status === 'done'` wait could return the
 * previous test's already-settled row, leave THIS test's run alive, and let the
 * next test (or the after-hook's rm of the home) trip over it.
 */
async function waitForRow(pred, notId = null) {
  for (let i = 0; i < 600; i += 1) {
    const row = newestRow();
    if (row && row.id !== notId && pred(row)) return row;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('timed out waiting for the pipelines row');
}
/** The id of the newest row right now (null on an empty table), for waitForRow's `notId`. */
const newestId = () => newestRow()?.id ?? null;

const withFlags = async (value, fn) => {
  const prev = process.env.WORCA_FLAGS;
  if (value === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = value;
  try { return await fn(); } finally { if (prev === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prev; }
};
const rowCount = () => getDb().prepare('SELECT COUNT(*) AS n FROM pipelines').get().n;

test('POST /api/run: noCheckoutSettings needs the prReview flag', async () => {
  await withFlags(undefined, async () => {
    const before = rowCount();
    const r = await api('POST', '/api/run', { projectDir: await runDir(), prompt: 'demo task', noCheckoutSettings: true, mock: true });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /needs the PR review Labs flag \(prReview\)/);
    assert.equal(rowCount(), before);
  });
});

test('POST /api/run: noCheckoutSettings must be a boolean', async () => {
  await withFlags('prReview', async () => {
    const r = await api('POST', '/api/run', { projectDir: await runDir(), prompt: 'demo task', noCheckoutSettings: 'yes', mock: true });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.body), /must be true or false/);
  });
});

test('POST /api/run: with prReview on, a run started with noCheckoutSettings carries it', async () => {
  await withFlags('prReview', async () => {
    const prev = newestId();
    const r = await api('POST', '/api/run', { projectDir: await runDir(), prompt: 'demo task', workflowId: 'wf_auto', humanInLoop: false, noCheckoutSettings: true, mock: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const orch = runs.get(r.body.runId)?.orch;
    assert.equal(orch?.noCheckoutSettings, true);
    await waitForRow((x) => x.status === 'done', prev);
    const log = readFileSync(join(orch.pipeline.dir, 'live-log.ndjson'), 'utf8');
    assert.match(log, /Checkout settings: not loaded/);
  });
});
