// Plan 08, C7 (08-5, S28): every unknown id answers one sentence, the seven old Shaper ids too. Their constants left in
// 08-12a (D11), so the general text answers them and `readWorkflow` reads none of them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { assertRunnableWorkflow, readWorkflow, resolveGraph } from '../src/core/workflows.mjs';
import { PROPOSAL_ERRORS } from '../src/core/ask/proposal.mjs';
import { projectKey } from '../src/core/store.mjs';
import { writeTeamPolicyPrefs, readRunConfig } from '../src/core/config.mjs';

useTempHome(after);
const OLD_SHAPER_WORKFLOW_IDS = Object.freeze(['wf_shape', 'wf_shape_ux', 'wf_shape_req', 'wf_shape_ux_req', 'wf_shape_slice_req',
  'wf_shape_ux_slice_req', 'wf_shape_verify']);
let sandboxHome; const prevEnv = {};
before(async () => {
  sandboxHome = await mkdtemp(join(tmpdir(), 'worca-gate-removed-'));
  for (const k of ['HOME', 'USERPROFILE']) { prevEnv[k] = process.env[k]; process.env[k] = sandboxHome; }
});
after(async () => {
  for (const k of ['HOME', 'USERPROFILE']) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await rm(sandboxHome, { recursive: true, force: true });
});

const gone = (id) => `The workflow "${id}" no longer exists. Pick another one.`;
const refusal = (id) => ({ code: 'NOT_FOUND', message: gone(id) });

test('an unknown id answers The workflow "wf_nope" no longer exists. Pick another one., code NOT_FOUND', async () => {
  await assert.rejects(assertRunnableWorkflow('wf_nope'), refusal('wf_nope'));
});

test('each of the seven old ids answers the same sentence with its id', async () => {
  assert.equal(OLD_SHAPER_WORKFLOW_IDS.length, 7);
  for (const id of OLD_SHAPER_WORKFLOW_IDS) {
    await assert.rejects(assertRunnableWorkflow(id), refusal(id), id);
    await assert.rejects(assertRunnableWorkflow(id, { checkGraph: false, use: 'draft' }), refusal(id), `${id}, draft read`);
  }
});

test('readWorkflow reads none of the old graphs once their constants left (08-12a)', async () => {
  for (const id of OLD_SHAPER_WORKFLOW_IDS) assert.equal(await readWorkflow(id), null, id);
});

test('resolveGraph and the proposal fallback name an unknown id with the same sentence (Δ8)', async () => {
  await assert.rejects(resolveGraph(process.cwd(), 'wf_nope', {}), { message: gone('wf_nope') });
  assert.equal(PROPOSAL_ERRORS.unknownWorkflow('wf_nope'), gone('wf_nope'));
});

test('a project whose default comes from a policy that names wf_shape is refused at start with the sentence', async () => {
  const dir = mkdtempSync(join(sandboxHome, 'proj-'));
  writeTeamPolicyPrefs(projectKey(dir), { present: true, docKnown: true, slug: 'acme/old', headSha: 'abc1234', delegateTo: null,
    doc: { schema: 1, fields: { 'workflows.default': { kind: 'default', value: 'wf_shape' } }, workspaceRuns: {}, catalogs: {} } });
  const cfg = await readRunConfig(dir);
  assert.deepEqual([cfg.activeWorkflowId, cfg.activeWorkflowSource], ['wf_shape', 'team-policy'], 'the file is the team\'s: Worca does not edit it');
  await assert.rejects(assertRunnableWorkflow(cfg.activeWorkflowId), refusal('wf_shape'));
});
