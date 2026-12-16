// test/automation-classify-refusal.test.mjs — Auto-handle "propose" asks one cheap triage call. With Claude Code signed
// out and the Quick role empty the triage job has no model: the engine falls back to its root-cause plan and NO claude is
// spawned for triage (a refusal is not a call with the CLI's default model).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after, 'automation-classify-');
process.env.WORCA_AUTOMATIONS_POLL = '0';
const JSONH = { 'Content-Type': 'application/json' };
let srv, base, repo, server, gitInfo, db, config, bin, log;
const prev = { PATH: process.env.PATH, WORCA_MOCK: process.env.WORCA_MOCK, HOME: process.env.HOME,
  USERPROFILE: process.env.USERPROFILE, WORCA_TEST_ALLOW_HOME_FALLBACK: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK };
let sandboxHome;

before(async () => {
  delete process.env.WORCA_MOCK;
  // settings.json (the Quick jobs role) lives under HOME: HOME sandboxed, the runner's HOME guard lifted.
  sandboxHome = tmpDir('worca-triage-home-');
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  bin = tmpDir('worca-triage-bin-');
  log = join(bin, 'argv.log');
  // A recording `claude` ahead of the suite's PATH guard: it logs every spawn and answers nothing.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 1\n`);
  chmodSync(join(bin, 'claude'), 0o755);
  process.env.PATH = bin + delimiter + process.env.PATH;
  repo = tmpDir('worca-cc-aut-classify-');
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  git('remote', 'add', 'origin', 'https://github.com/o/r.git');
  const { addProject } = await import('../src/core/projects.mjs');
  await addProject({ name: 'aut-classify', path: repo });
  config = await import('../src/core/config.mjs');
  const { projectKey } = await import('../src/core/store.mjs');
  config.writeSyncPrefs(projectKey(repo), { beforeRun: false });
  server = await import('../ui/server.mjs');
  ({ _testing: gitInfo } = await import('../src/core/git-info.mjs'));
  db = await import('../src/core/db.mjs');
  gitInfo.setRunner((cmd, args, o) => (cmd === 'gh' ? Promise.resolve({ ok: false, stdout: '', stderr: 'offline', code: 1 }) : gitInfo.defaultRun(cmd, args, o)));
  srv = http.createServer(server.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  config?._resetRoleAuthForTests();
  await stopAndSettle(server.runs, () => true).catch(() => {});
  if (srv) await new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); });
  gitInfo?.reset();
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(repo, { recursive: true, force: true });
  rmSync(bin, { recursive: true, force: true });
  rmSync(sandboxHome, { recursive: true, force: true });
});

test('triage with no model: nothing is spawned for it, and the event still gets its run', async () => {
  config._setRoleAuthForTests('signed-out');
  db.getDb().exec('DELETE FROM automation_rules; DELETE FROM automation_events');
  const c = await fetch(`${base}/api/automations/rules`, { method: 'POST', headers: JSONH,
    body: JSON.stringify({ projectDir: repo, event: 'issue.opened', action: 'propose' }) });
  assert.equal(c.status, 201, await c.text());
  const at = new Date(Date.now() + 1000).toISOString();
  const issue = { number: 7, html_url: 'https://github.com/o/r/issues/7', title: 'Something is odd', body: 'Hmm.', state: 'open',
    user: { login: 'alice' }, author_association: 'COLLABORATOR', labels: [], created_at: at, updated_at: at };
  await server._testing.automations.handleWebhook('issues', { action: 'opened', repository: { full_name: 'o/r' }, issue });
  const events = (await (await fetch(`${base}/api/automations`)).json()).events;
  const ev = events.find((e) => e.number === 7);
  assert.ok(ev, JSON.stringify(events));
  assert.notEqual(ev.status, 'skipped', JSON.stringify(ev));   // the default triage 'bug': a root-cause plan run starts
  const spawned = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.equal(spawned.filter((l) => /Triage|triage|"kind"/.test(l)).length, 0, spawned.join('\n'));
  assert.deepEqual(spawned.filter((l) => !/--version|--help|auth status/.test(l) && !/--model/.test(l) && /-p\b|--print/.test(l)), [],
    'no model-less call');
});

test('"Let Claude Code decide" as the Quick jobs role: triage runs, with no model flag', async () => {
  config._setRoleAuthForTests('signed-in');
  const role = await fetch(`${base}/api/settings`, { method: 'POST', headers: JSONH, body: JSON.stringify({ modelRoles: { claude: { quick: { cliDecides: true } } } }) });
  assert.equal(role.status, 200, await role.text());
  try {
    db.getDb().exec('DELETE FROM automation_rules; DELETE FROM automation_events');
    rmSync(log, { force: true });
    const c = await fetch(`${base}/api/automations/rules`, { method: 'POST', headers: JSONH,
      body: JSON.stringify({ projectDir: repo, event: 'issue.opened', action: 'propose' }) });
    assert.equal(c.status, 201, await c.text());
    const at = new Date(Date.now() + 1000).toISOString();
    const issue = { number: 8, html_url: 'https://github.com/o/r/issues/8', title: 'Another odd thing', body: 'Hmm.', state: 'open',
      user: { login: 'alice' }, author_association: 'COLLABORATOR', labels: [], created_at: at, updated_at: at };
    await server._testing.automations.handleWebhook('issues', { action: 'opened', repository: { full_name: 'o/r' }, issue });
    const spawned = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    const triage = spawned.filter((l) => /You triage one issue/.test(l));
    assert.equal(triage.length, 1, spawned.join('\n'));
assert.doesNotMatch(triage[0], /--model/);
  } finally {
    await fetch(`${base}/api/settings`, { method: 'POST', headers: JSONH, body: JSON.stringify({ modelRoles: { claude: { quick: null } } }) });
    config._resetRoleAuthForTests();
  }
});
