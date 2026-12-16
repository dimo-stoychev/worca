// test/run-status.test.mjs — §5a.7: the CLI's run status and Ask Worca's run answer say what the UI model says.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const CLI = fileURLToPath(new URL('../src/cli/worca-cc.mjs', import.meta.url));
useTempHome(after);
let home;
before(async () => {
  home = tmpDir('worca-runstatus-home-');
  process.env.HOME = home; process.env.USERPROFILE = home;
});
after(async () => { await rm(home, { recursive: true, force: true }); });

const dirs = [];
async function recordRun({ pauseAt = null } = {}) {
  const { createOrchestrator } = await import('../src/core/orchestrator.mjs');
  const projectDir = gitDir('runstatus');
  dirs.push(projectDir);
  const orch = createOrchestrator({ projectDir, workflowId: 'wf_default', prompt: 'status probe', claude: { mock: true }, auto: false });
  orch.on('question', (q) => setImmediate(() => orch.answer(q.id, q.kind === 'gate' ? { decision: 'continue' } : { answers: [] })));
  // pause(by) records an actor, never a pauseReason, so the line reads "Build · paused".
  if (pauseAt) orch.on('exec', (e) => { if (e.status === 'start' && e.agentKey === pauseAt) orch.pause(); });
  await orch.run();
  return orch.getState().id;
}

function cliStateLine(id) {
  const r = spawnSync(process.execPath, [CLI, 'runs', id], { env: { ...process.env, NO_COLOR: '1' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return (/^\s+state\s+(.+)$/m.exec(r.stdout) || [])[1];
}

test('one recorded run, three surfaces, one status line', { timeout: 300000 }, async (t) => {
  const { runModel } = await import('../src/shared/run-model.mjs');
  const { readPipelineStateById, readPrState, persistPrState } = await import('../src/core/artifacts.mjs');
  const { runStatusLine } = await import('../src/core/run-status.mjs');
  const { createAskTools } = await import('../src/core/ask/tools.mjs');
  const { defaultToolDeps } = await import('../src/core/ask/tool-deps.mjs');
  const tools = createAskTools(defaultToolDeps({ threadId: null }));

  const paused = await recordRun({ pauseAt: 'implementer' });
  const done = await recordRun();
  t.after(() => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }))));
  persistPrState(done, { url: 'https://github.com/acme/app/pull/12', number: 12, state: 'OPEN' });

  for (const [id, want] of [[paused, 'Build · paused'], [done, 'In review · PR #12']]) {
    const ui = runModel({ ...readPipelineStateById(id), pr: readPrState(id) }).line;
    assert.equal(ui, want, 'the UI model on the REST state');
    assert.equal(runStatusLine(id), ui, 'src/core/run-status.mjs');
    assert.equal(cliStateLine(id), ui, 'worca runs ID');
    assert.equal((await tools.call('get_run', { id })).statusLine, ui, "Ask Worca's get_run");
  }
});

test('an unread store mark reads PR status unknown; no mark reads Ready to ship', async (t) => {
  const { listAllPipelines, persistPrState } = await import('../src/core/artifacts.mjs');
  const { runStatusLine } = await import('../src/core/run-status.mjs');
  const { markUnread, prStatusKey, writePrStatus } = await import('../src/core/pr-status-cache.mjs');
  const { createAskTools } = await import('../src/core/ask/tools.mjs');
  const { defaultToolDeps } = await import('../src/core/ask/tool-deps.mjs');
  const { seedPipeline, seedWorkspacePipeline } = await import('./helpers/db-seed.mjs');
  const tools = createAskTools(defaultToolDeps({ threadId: null }));
  const projectDir = gitDir('runstatus-unread');
  dirs.push(projectDir);
  t.after(() => rm(projectDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }));
  const feature = 'worca-cc/unread';
  const { id } = await seedPipeline(projectDir, { title: 'Unread', status: 'done', endReached: true, branch: { source: 'main', feature, branchKept: true } });
  // The path the server's list reads the branch under: the marks are keyed by it.
  const listed = (await listAllPipelines()).find((r) => r.id === id);
  const key = prStatusKey({ projectDir: listed.projectDir, head: feature });
  assert.equal(runStatusLine(id), 'Ready to ship');
  await markUnread(key);
  assert.equal(runStatusLine(id), 'PR status unknown');
  assert.equal(cliStateLine(id), 'PR status unknown', 'worca runs ID');
  assert.equal((await tools.call('get_run', { id })).statusLine, 'PR status unknown', "Ask Worca's get_run");
  persistPrState(id, { url: 'https://github.com/acme/app/pull/13', number: 13, state: 'OPEN' });
  assert.equal(runStatusLine(id), 'In review · PR #13', 'a recorded PR wins');
  await writePrStatus(key, { checkedAt: Date.now(), live: null, closed: null });

  // A workspace run: each member's mark counts.
  const members = ['api', 'web'].map((n, i) => ({ projectKey: `${n}-0000000${i + 1}`, projectDir: join(projectDir, n), projectName: n }));
  const branches = Object.fromEntries(members.map((m) => [m.projectKey, { source: 'main', feature: `worca-cc/ws-${m.projectName}`, branchKept: true }]));
  const ws = await seedWorkspacePipeline(projectDir, 'wks-unread-00000001', { title: 'WS', status: 'done', endReached: true, projects: members,
    projectKeys: members.map((m) => m.projectKey), branches, branch: { ...branches['api-00000001'] } }, members);
  assert.equal(runStatusLine(ws.id), 'Ready to ship');
  await markUnread(prStatusKey({ projectDir: members[1].projectDir, head: 'worca-cc/ws-web' }));
  assert.equal(runStatusLine(ws.id), 'PR status unknown');
});
