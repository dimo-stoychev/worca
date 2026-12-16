// test/workspace-scan-run.test.mjs
// The Workspace scan run's core helpers: create validation shared with the launch
// (checkNewWorkspace), the run's prompt/title, and the done-time finalizer that
// creates or updates the workspace from the scanner's output.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { templateRepo } from './helpers/git-dir.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { checkNewWorkspace, createWorkspace, readWorkspace, workspaceKey } from '../src/core/workspaces.mjs';
import {
  WORKSPACE_SCAN_OUTPUT_FILE, scanRunTitle, scanRunPrompt, finalizeWorkspaceScan,
} from '../src/core/workspace-scan-run.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
const created = [];
after(() => Promise.all(created.map((d) => rm(d, { recursive: true, force: true }))));

function freshRepo() {
  const dir = templateRepo('scanrun', { branch: 'main', user: true, files: { 'README.md': '# hi\n' } });
  created.push(dir);
  return dir;
}
async function pipelineDirWith(text) {
  const dir = tmpDir('worca-cc-scanrun-pl-');
  created.push(dir);
  if (text !== null) await writeFile(join(dir, WORKSPACE_SCAN_OUTPUT_FILE), text);
  return dir;
}
const DESC = '# Workspace: X\n## Overview\nTwo services.\n## Interconnections\n- a -> b: REST API; /v1\n';

test('scanRunTitle / scanRunPrompt name the workspace and every member', () => {
  assert.equal(scanRunTitle('Platform'), 'Workspace scan: Platform');
  const p = scanRunPrompt({ name: 'Platform', projectNames: ['api', 'web'] });
  assert.match(p, /workspace "Platform"/);
  assert.match(p, /Member projects \(2\): api, web\./);
  assert.match(p, /# Workspace: Platform/);
  assert.doesNotMatch(p, /re-scan/);
  assert.match(scanRunPrompt({ name: 'Platform', projectNames: ['api', 'web'], rescan: true }), /re-scan/);
  assert.equal(scanRunTitle('Platform', { partial: true }), 'Workspace partial re-scan: Platform');
  const partial = scanRunPrompt({ name: 'Platform', projectNames: ['api', 'web'], rescan: true, partial: true });
  assert.match(partial, /partial re-scan after a member was removed/);
  assert.doesNotMatch(partial, /describe the code as it is now/);
});

test('checkNewWorkspace validates like createWorkspace and returns the future id', async () => {
  const a = await freshRepo();
  const b = await freshRepo();
  const c = await freshRepo();
  const ok = checkNewWorkspace({ name: ' Alpha ', projectPaths: [a, b] });
  assert.equal(ok.name, 'Alpha');
  assert.equal(ok.id, workspaceKey({ name: 'Alpha', projectPaths: [a, b] }));
  assert.equal(ok.projectPaths.length, 2);
  assert.throws(() => checkNewWorkspace({ name: '', projectPaths: [a, b] }), (e) => e.code === 'BAD_REQUEST');
  assert.throws(() => checkNewWorkspace({ name: 'Solo', projectPaths: [a, a] }), (e) => e.code === 'BAD_REQUEST');
  await createWorkspace({ name: 'Alpha', projectPaths: [a, b] });
  assert.throws(() => checkNewWorkspace({ name: 'ALPHA', projectPaths: [a, c] }), (e) => e.code === 'DUPLICATE_NAME');
  assert.throws(() => checkNewWorkspace({ name: 'Beta', projectPaths: [b, a] }), (e) => e.code === 'DUPLICATE_SET');
});

test('finalize creates the workspace from the scanner output (outcome created)', async () => {
  const a = await freshRepo();
  const b = await freshRepo();
  const id = workspaceKey({ name: 'Gamma', projectPaths: [a, b] });
  const res = await finalizeWorkspaceScan({ workspaceId: id, name: 'Gamma', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC) });
  assert.deepEqual(res, { outcome: 'created', workspaceId: id });
  assert.equal((await readWorkspace(id)).description, DESC.trim());
});

test('finalize: a created workspace keeps a consented fallback pick with its consent', async () => {
  const a = await freshRepo();
  const b = await freshRepo();
  const id = workspaceKey({ name: 'Consent', projectPaths: [a, b] });
  const models = { engine: 'copilot', scanModel: 'copilot/gpt-5.5', scanEffort: null, agentModel: null, agentEffort: null, source: 'settings', warning: null, allowUnguardedEngine: true };
  await finalizeWorkspaceScan({ workspaceId: id, name: 'Consent', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC), models });
  assert.deepEqual((await readWorkspace(id)).scanModels, { engine: 'copilot', scanModel: 'copilot/gpt-5.5', scanEffort: null, agentModel: null, agentEffort: null, allowUnguardedEngine: true });
});

test('finalize: a fallback pick without consent is still not stored', async () => {
  const a = await freshRepo();
  const b = await freshRepo();
  const id = workspaceKey({ name: 'NoConsent', projectPaths: [a, b] });
  const models = { engine: 'copilot', scanModel: 'copilot/gpt-5.5', scanEffort: null, agentModel: null, agentEffort: null, source: 'settings', warning: null };
  await finalizeWorkspaceScan({ workspaceId: id, name: 'NoConsent', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC), models });
  assert.equal((await readWorkspace(id)).scanModels, null);
});

test('finalize never throws: empty output and a taken name come back as failed', async () => {
  const a = await freshRepo();
  const b = await freshRepo();
  const c = await freshRepo();
  const idE = workspaceKey({ name: 'Eps', projectPaths: [a, b] });
  const empty = await finalizeWorkspaceScan({ workspaceId: idE, name: 'Eps', projectPaths: [a, b], pipelineDir: await pipelineDirWith('  \n') });
  assert.equal(empty.outcome, 'failed');
  assert.match(empty.error, /no description/);
  const missing = await finalizeWorkspaceScan({ workspaceId: idE, name: 'Eps', projectPaths: [a, b], pipelineDir: await pipelineDirWith(null) });
  assert.equal(missing.outcome, 'failed');
  assert.equal(await readWorkspace(idE), null, 'nothing created');

  await createWorkspace({ name: 'Zeta', projectPaths: [a, c] });
  const idZ = workspaceKey({ name: 'Zeta', projectPaths: [a, b] });
  const clash = await finalizeWorkspaceScan({ workspaceId: idZ, name: 'Zeta', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC) });
  assert.equal(clash.outcome, 'failed');
  assert.equal(clash.code, 'DUPLICATE_NAME');
  assert.equal(await readWorkspace(idZ), null);
});

test('finalize refuses to save a scan of a member set the workspace no longer has (SET_CHANGED)', async () => {
  const { addWorkspaceMembers } = await import('../src/core/workspaces.mjs');
  const a = await freshRepo();
  const b = await freshRepo();
  const c = await freshRepo();
  const ws = await createWorkspace({ name: 'Moved On', projectPaths: [a, b], description: 'kept' });
  await addWorkspaceMembers(ws.id, [c]);   // a member change landed while the scan of [a, b] ran
  const res = await finalizeWorkspaceScan({ workspaceId: ws.id, name: 'Moved On', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC) });
  assert.equal(res.outcome, 'failed');
  assert.equal(res.code, 'SET_CHANGED');
  assert.equal((await readWorkspace(ws.id)).description, 'kept', 'nothing saved');
  const now = await readWorkspace(ws.id);
  const ok = await finalizeWorkspaceScan({ workspaceId: ws.id, name: 'Moved On', projectPaths: now.projectPaths, pipelineDir: await pipelineDirWith(DESC) });
  assert.equal(ok.outcome, 'updated', 'a scan of the current set saves');
});

test('a partial re-scan of a set that changed again is refused (SET_CHANGED); the stored map and overrides stay', async () => {
  const { removeWorkspaceMember, saveWorkspaceScanResult, readWorkspaceMap, addWorkspaceManualEdge } = await import('../src/core/workspaces.mjs');
  const { sampleMap } = await import('./helpers/wsmap-stored.mjs');
  const [a, b, c, d] = [await freshRepo(), await freshRepo(), await freshRepo(), await freshRepo()];
  const ws = await createWorkspace({ name: 'Partial Moved On', projectPaths: [a, b, c, d] });
  const key = (p) => ws.projectKeys[ws.projectPaths.indexOf(p)];
  const s = sampleMap({ keys: [key(a), key(b)], names: ['a', 'b'], name: ws.name });
  for (const [p, nm] of [[c, 'c'], [d, 'd']]) s.map.members.push({ ...s.map.members[0], key: key(p), name: nm });
  await saveWorkspaceScanResult(ws.id, { map: s.map, synthesis: s.synthesis });
  await addWorkspaceManualEdge(ws.id, { from: key(a), to: key(b), kind: 'http', display: 'zz-keep' });
  await removeWorkspaceMember(ws.id, d);                    // the partial run starts for [a, b, c] …
  const started = await readWorkspace(ws.id);
  const pruned = await readWorkspaceMap(ws.id);
  await removeWorkspaceMember(ws.id, c);                    // … and another removal lands while it runs
  const dir = await pipelineDirWith('# Workspace: x\n');   // cleaned up by the file's `after`; writes workspace-scan.md
  await writeFile(join(dir, 'workspace-map.json'), JSON.stringify(pruned.map));
  await writeFile(join(dir, 'synthesis.json'), JSON.stringify({ ...pruned.synthesis, overview: 'stale partial' }));
  const res = await finalizeWorkspaceScan({ workspaceId: ws.id, name: ws.name, projectPaths: started.projectPaths, pipelineDir: dir });
  assert.equal(res.code, 'SET_CHANGED');
  const now = await readWorkspaceMap(ws.id);
  assert.notEqual(now.synthesis.overview, 'stale partial');
  assert.deepEqual(now.overrides.manual.map((m) => m.display), ['zz-keep']);
});

test('finalize: a re-scan that skipped another engine\'s pick stores the new pick; a pick saved mid-scan is respected', async () => {
  const { setWorkspaceScanPick } = await import('../src/core/workspaces.mjs');
  const a = await freshRepo();
  const b = await freshRepo();
  const old = { scanModel: 'claude-sonnet-5', scanEffort: 'low', agentModel: 'sonnet', agentEffort: 'medium' };
  const codex = { engine: 'codex', scanModel: 'gpt-5.5', scanEffort: 'high', agentModel: null, agentEffort: null };
  const ws = await createWorkspace({ name: 'Switch', projectPaths: [a, b], description: 'd', scanModels: old });
  const run = async (models) => finalizeWorkspaceScan({ workspaceId: ws.id, name: 'Switch', projectPaths: [a, b], pipelineDir: await pipelineDirWith(DESC), models });
  // source 'workspace' without replacesPick: unchanged
  await run({ ...old, source: 'workspace', warning: null });
  assert.deepEqual((await readWorkspace(ws.id)).scanModels, old);
  // the user saved another pick while the scan ran: not clobbered
  const mid = { ...codex, scanModel: 'other' };
  await setWorkspaceScanPick(ws.id, mid);
  await run({ ...codex, source: 'role', warning: null, replacesPick: true, skippedPick: old });
  assert.deepEqual((await readWorkspace(ws.id)).scanModels, mid);
  // the stored pick is still the skipped one: replaced
  await setWorkspaceScanPick(ws.id, old);
  await run({ ...codex, source: 'role', warning: null, replacesPick: true, skippedPick: old });
  assert.deepEqual((await readWorkspace(ws.id)).scanModels, codex);
});
