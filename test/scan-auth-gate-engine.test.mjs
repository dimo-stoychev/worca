// test/scan-auth-gate-engine.test.mjs
// The Claude sign-in gates of a workspace scan are Claude-only: a signed-out Claude never refuses a scan that runs on
// codex (the first-scan route, the re-scan route and a member change's automatic re-scan), while a Claude first scan is
// still refused. A codex install the preflight cannot run is refused before the run starts, and that refusal is not
// consentable.
//
// Real mode: under WORCA_MOCK the sign-in probe answers `unknown` and the engine preflight is skipped, so neither gate
// can be pinned in a mock-mode file. WORCA_CLAUDE_BIN points at a fake `claude` that answers `auth status` as signed
// out and fails everything else; WORCA_CODEX_BIN at a fake codex that answers `login status` as signed in and fails
// every turn. Both are read at import, so the server is imported only after they are set. HOME is sandboxed.
// POSIX-only (shell scripts as the bins).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFile as nodeExecFile } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { fakeCodex } from './helpers/fake-codex.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { CLAUDE_AUTH_ENV_KEYS, CLAUDE_AUTH_ENV_FLAGS, clearClaudeAuthCache } from '../src/core/preflight.mjs';

const skip = process.platform === 'win32' ? 'the fake claude and codex are shell scripts' : false;

useTempHome(after);

const saved = {};
const ENV_KEYS = ['WORCA_MOCK', 'ORCH_MOCK', 'WORCA_CLAUDE_BIN', 'ORCH_CLAUDE_BIN', 'WORCA_CODEX_BIN', 'WORCA_BROKER_URL', 'HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', ...CLAUDE_AUTH_ENV_KEYS, ...CLAUDE_AUTH_ENV_FLAGS];
let srv, base, runs, scratch, codexBin, _testing, createWorkspace, execCliTesting;
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(body) });
const CODEX_MODEL = 'gpt-5.5';   // a builtin catalog model that runs on codex only
const CODEX_PICK = { engine: 'codex', scanModel: CODEX_MODEL, scanEffort: null, agentModel: null, agentEffort: null };
let repoSeq = 0;

async function repo() {
  const dir = join(scratch, `r${repoSeq++}`);
  const g = (a) => spawnSync('git', a, { cwd: dir });
  spawnSync('mkdir', ['-p', dir]);
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  await writeFile(join(dir, 'README.md'), '# hi\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
  return dir;
}

before(async () => {
  if (skip) return;
  scratch = await mkdtemp(join(tmpdir(), 'worca-cc-scanauth-engine-'));
  const bin = join(scratch, 'claude');
  await writeFile(bin, [
    '#!/bin/sh',
    'if [ "$1" = "auth" ] && [ "$2" = "status" ]; then echo \'{"loggedIn": false}\'; exit 1; fi',
    'echo \'[claude-code:unrecognized_model] {"model":"claude-sonnet-5","query_source":"sdk"}\' >&2',
    'exit 1',
  ].join('\n') + '\n');
  await chmod(bin, 0o755);
  // The stock fake reads stdin for every argv, so `codex login status` would wait out execCli's 10 s timeout:
  // answer it at once, before the helper's `cat > /dev/null`.
  codexBin = fakeCodex(scratch, null, { fail: '401 Unauthorized' }).bin;
  const script = await readFile(codexBin, 'utf8');
  await writeFile(codexBin, script.replace('#!/bin/sh\n', '#!/bin/sh\nif [ "$1" = "login" ] && [ "$2" = "status" ]; then echo "Logged in using ChatGPT" >&2; exit 0; fi\n'));
  for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
  const home = join(scratch, 'home');
  spawnSync('mkdir', ['-p', home]);
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_CLAUDE_BIN = bin;
  process.env.WORCA_CODEX_BIN = codexBin;
  clearClaudeAuthCache();
  ({ createWorkspace } = await import('../src/core/workspaces.mjs'));
  ({ _testing: execCliTesting } = await import('../src/core/engines/exec-cli.mjs'));
  const mod = await import('../ui/server.mjs');
  ({ runs, _testing } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});

after(async () => {
  if (skip) return;
  if (runs) await stopAndSettle(runs);
  if (srv) await new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
  for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  clearClaudeAuthCache();
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const firstScan = async (extra = {}) => post('/api/workspaces/scan', { name: `SAE ${Math.random().toString(36).slice(2, 8)}`, projectPaths: [await repo(), await repo()], ...extra });

test('a signed-out Claude does not refuse a codex first scan', { skip }, async () => {
  const r = await firstScan({ engine: 'codex', allowUnguardedEngine: true, models: { scanModel: CODEX_MODEL }, mock: true });
  const body = await r.json();
  assert.notEqual(body.code, 'claude-signed-out', JSON.stringify(body));
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.ok(body.runId, 'a run started');
  await stopAndSettle(runs, (e) => e.id === body.runId);
});

test('… nor a codex re-scan', { skip }, async () => {
  const ws = await createWorkspace({ name: 'SAE rescan', projectPaths: [await repo(), await repo()], scanModels: { ...CODEX_PICK, allowUnguardedEngine: true } });
  const r = await post(`/api/workspaces/${encodeURIComponent(ws.id)}/scan`, { mock: true });
  const body = await r.json();
  assert.notEqual(body.code, 'claude-signed-out', JSON.stringify(body));
  assert.equal(r.status, 200, JSON.stringify(body));
  await stopAndSettle(runs, (e) => e.id === body.runId);
});

test('a Claude first scan is still refused signed out', { skip }, async () => {
  const before = runs.size;
  const r = await firstScan({});
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'claude-signed-out');
  assert.equal(runs.size, before, 'no run registered');
});

test('a member change re-scans a consented codex workspace while Claude is signed out', { skip }, async () => {
  const ws = await createWorkspace({ name: 'SAE auto', projectPaths: [await repo(), await repo()], scanModels: { ...CODEX_PICK, allowUnguardedEngine: true } });
  _testing.setAutoRescan(true);
  const out = await _testing.afterMembersChanged(ws, [], {});
  assert.ok(out.runId, `a re-scan started, not skipped: ${JSON.stringify(out)}`);
  assert.equal(runs.get(out.runId).orch.claude.engine, 'codex');
  await stopAndSettle(runs, (e) => e.id === out.runId);
});

test('a codex install the preflight cannot run is refused at once, not consentable', { skip }, async () => {
  execCliTesting.set({
    execFile: (file, argv, opts, done) => (file === codexBin
      ? done(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
      : nodeExecFile(file, argv, opts, done)),
    explain: () => null,
  });
  try {
    const before = runs.size;
    const r = await firstScan({ engine: 'codex', allowUnguardedEngine: true, models: { scanModel: CODEX_MODEL } });
    const body = await r.json();
    assert.equal(r.status, 409, JSON.stringify(body));
    assert.equal(body.code, 'engine-refused');
    assert.equal(body.overridable, false);
    assert.equal(runs.size, before, 'no run registered');
  } finally {
    execCliTesting.reset();
  }
});
