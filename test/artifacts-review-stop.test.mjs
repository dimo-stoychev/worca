// test/artifacts-review-stop.test.mjs — outcome.reviewStop round-trips through writeState and rowToState.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { readPipelineStateById } from '../src/core/artifacts.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);

test('reviewStop is saved in the outcome and read back; a row without it reads none', { timeout: 120000 }, async () => {
  const orch = createOrchestrator({ projectDir: gitDir('astop'), workflowId: 'wf_default', prompt: 'x', auto: true, claude: { mock: true } });
  await orch.run();
  const id = orch.getState().id;
  assert.equal(readPipelineStateById(id).reviewStop, undefined);
  orch.state.reviewStop = { reason: 'because', nodeId: 'n_review' };
  await orch._persist();
  assert.deepEqual(readPipelineStateById(id).reviewStop, { reason: 'because', nodeId: 'n_review' });
});
