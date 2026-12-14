// test/pr-auto-resolve.test.mjs — "open a PR when a run finishes": the body check, the resolution order
// (run > project / workspace > team policy > none) with its sources, the exempt kinds and the outcome writer.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import { writeTeamPolicyPrefs } from '../src/core/config.mjs';
import { writeProjectSettings } from '../src/core/settings-cascade.mjs';
import { createWorkspace } from '../src/core/workspaces.mjs';
import { writeWorkspaceSettings } from '../src/core/workspace-settings.mjs';
import { createPipeline } from '../src/core/artifacts.mjs';
import {
  checkRunPrBody, scopePrSetting, resolveRunPr, readRunPrAuto, setRunPrOutcome, prAutoView, logToRun,
} from '../src/core/pr-auto.mjs';
import { PR_EXEMPT } from '../src/shared/pr-auto.mjs';
import { RUN_LOG_FILE } from '../src/core/run-log.mjs';
import { readFileSync } from 'node:fs';

useTempHome(after, 'worca-pr-auto-');
const dirs = [];
const repo = (tag) => { const d = gitDir(tag); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
before(() => { getDb(); });

const proj = repo('prauto-a');
const other = repo('prauto-b');
const policy = (dir, fields = {}, workspaceRuns = {}) => writeTeamPolicyPrefs(projectKey(dir), {
  present: true, docKnown: true, slug: `acme/${projectKey(dir)}`, headSha: 'abc1234', delegateTo: null,
  doc: { schema: 1, fields, workspaceRuns, catalogs: { guardrailSets: [], models: [] } },
});
const clearPolicy = (dir) => writeTeamPolicyPrefs(projectKey(dir), { present: false });
const D = (value) => ({ kind: 'default', value });

test('project: run > project > team (fields) > none, each with its source', async () => {
  clearPolicy(proj);
  assert.deepEqual(await resolveRunPr({ projectDir: proj }), { open: 'none', scope: 'project', source: { open: 'default' } });
  // Plan 08 (Δ70): a policy that still names pr.slices sets pr.open all the same (the old key is unknown and dropped).
  policy(proj, { 'pr.open': D('ready'), 'pr.slices': D('one') });
  let r = await resolveRunPr({ projectDir: proj });
  assert.deepEqual(r, { open: 'ready', scope: 'project', source: { open: 'team' } });
  writeProjectSettings(proj, { 'pr.open': 'draft' });
  r = await resolveRunPr({ projectDir: proj });
  assert.deepEqual(r, { open: 'draft', scope: 'project', source: { open: 'project' } });
  r = await resolveRunPr({ projectDir: proj, pr: { open: 'none' } });
  assert.deepEqual(r, { open: 'none', scope: 'project', source: { open: 'run' } });
  r = await resolveRunPr({ projectDir: proj, pr: null });
  assert.deepEqual([r.open, r.source], ['draft', { open: 'project' }], 'a run that sent no pr keeps the setting');
  writeProjectSettings(proj, { 'pr.open': null });
  clearPolicy(proj);
});

test('workspace: run > workspace > team workspaceRuns > team fields > none, each with its source', async () => {
  const ws = await createWorkspace({ name: 'PR auto ws', projectPaths: [proj, other], policyProject: proj });
  assert.deepEqual((await scopePrSetting({ workspaceId: ws.id })).open, { value: 'none', source: 'default' });
  policy(proj, { 'pr.open': D('ready') });
  assert.deepEqual((await scopePrSetting({ workspaceId: ws.id })).open, { value: 'ready', source: 'team' }, 'fields apply when workspaceRuns is silent');
  policy(proj, { 'pr.open': D('ready') }, { 'pr.open': D('draft') });
  assert.deepEqual((await scopePrSetting({ workspaceId: ws.id })).open, { value: 'draft', source: 'team' }, 'workspaceRuns replaces fields');
  writeWorkspaceSettings(ws.id, { 'pr.open': 'none' });
  let r = await resolveRunPr({ workspaceId: ws.id, projectDir: proj });
  assert.deepEqual(r, { scope: 'workspace', open: 'none', source: { open: 'workspace' } });
  r = await resolveRunPr({ workspaceId: ws.id, projectDir: proj, pr: { open: 'ready' } });
  assert.deepEqual(r, { scope: 'workspace', open: 'ready', source: { open: 'run' } });
  clearPolicy(proj);
});

test('stale or missing policy home → no team layer, never a throw', async () => {
  const third = repo('prauto-c');
  const ws = await createWorkspace({ name: 'PR auto ws stale', projectPaths: [other, third] });   // no policy home
  assert.deepEqual(await scopePrSetting({ workspaceId: ws.id }), { scope: 'workspace', open: { value: 'none', source: 'default' } });
  assert.deepEqual(await scopePrSetting({ workspaceId: 'wks-gone-00000000' }), { scope: 'workspace', open: { value: 'none', source: 'default' } });
  assert.deepEqual(await scopePrSetting({}), { scope: 'none', open: { value: 'none', source: 'default' } });
});

test('plan 08 (Δ70): a project run resolves pr.open alone, so "Create a PR when done" holds with pr.slices gone from the registry', async () => {
  writeProjectSettings(proj, { 'pr.open': 'ready' });
  try {
    assert.deepEqual(await scopePrSetting({ projectDir: proj }), { scope: 'project', open: { value: 'ready', source: 'project' } });
    assert.equal((await resolveRunPr({ projectDir: proj })).open, 'ready');
  } finally { writeProjectSettings(proj, { 'pr.open': null }); }
});

test('checkRunPrBody refusals (each message)', () => {
  assert.deepEqual(checkRunPrBody(undefined), { ok: true, pr: null });
  assert.deepEqual(checkRunPrBody(null), { ok: true, pr: null });
  assert.deepEqual(checkRunPrBody({ open: 'draft' }), { ok: true, pr: { open: 'draft' } });
  // Plan 08 (Δ70): a stored request from before keeps its old slices key; it is not read, and nothing refuses it.
  assert.deepEqual(checkRunPrBody({ open: 'draft', slices: 'one' }), { ok: true, pr: { open: 'draft' } });
  assert.deepEqual(checkRunPrBody({ slices: 'both' }), { ok: true, pr: null });
  assert.deepEqual(checkRunPrBody({}), { ok: true, pr: null });
  assert.equal(checkRunPrBody('draft').error, 'pr must be an object like { "open": "draft" }');
  assert.equal(checkRunPrBody(['draft']).error, 'pr must be an object like { "open": "draft" }');
  assert.equal(checkRunPrBody({ open: 'always' }).error, 'pr.open must be one of none | draft | ready');
  assert.equal(checkRunPrBody({ nope: 1 }).error, 'pr: unknown key "nope"');
});

test('every exempt kind forces none and records the exemption', async () => {
  writeProjectSettings(proj, { 'pr.open': 'ready' });
  for (const exempt of PR_EXEMPT.filter((k) => k !== 'no-project')) {
    const r = await resolveRunPr({ projectDir: proj, pr: { open: 'draft' }, exempt });
    assert.deepEqual(r, { open: 'none', exempt, scope: 'project', source: { open: 'default' } }, exempt);
  }
  const np = await resolveRunPr({ projectDir: proj, noProject: true, pr: { open: 'draft' } });
  assert.deepEqual([np.open, np.exempt, np.scope], ['none', 'no-project', 'none']);
  writeProjectSettings(proj, { 'pr.open': null });
});

test('setRunPrOutcome: a non-final outcome is replaced, a final one is written once', async () => {
  const pa = { open: 'draft', scope: 'project', source: { open: 'project' } };
  const { id } = await createPipeline(proj, { prompt: 'x', title: 'x', prAuto: pa });
  assert.equal(readRunPrAuto(id).outcome, undefined);
  assert.equal(setRunPrOutcome(id, { status: 'skipped', final: false, reason: 'a', at: 't1' }), true);
  assert.equal(setRunPrOutcome(id, { status: 'opened', final: true, urls: ['u'], at: 't2' }), true, 'a non-final one is replaced');
  assert.equal(setRunPrOutcome(id, { status: 'failed', final: true, reason: 'b', at: 't3' }), false, 'a final one is written once');
  assert.equal(readRunPrAuto(id).outcome.status, 'opened');
  assert.deepEqual(readRunPrAuto(id).source, pa.source, 'the decision itself is untouched');
  const plain = await createPipeline(proj, { prompt: 'y', title: 'y' });
  assert.equal(setRunPrOutcome(plain.id, { status: 'opened', final: true, at: 't' }), false, 'no row value, no outcome');
  assert.equal(readRunPrAuto(plain.id), null);
  // The run header's view: the saved decision, read-only; null before v86 or for an unknown run.
  assert.deepEqual(prAutoView(id), { ...readRunPrAuto(id), readOnly: true });
  assert.equal(prAutoView(plain.id), null);
  assert.equal(prAutoView('00000000'), null);
});

test('logToRun appends a pr line to the run live log and never throws for an unknown run', async () => {
  const { id, dir } = await createPipeline(proj, { prompt: 'z', title: 'z' });
  await logToRun(id, 'info', 'Opened a draft pull request: u');
  const line = JSON.parse(readFileSync(join(dir, RUN_LOG_FILE), 'utf8').trim());
  assert.deepEqual([line.source, line.level, line.text], ['pr', 'info', 'Opened a draft pull request: u']);
  assert.ok(Date.parse(line.ts));
  await logToRun('ffffffff', 'info', 'x');
});
