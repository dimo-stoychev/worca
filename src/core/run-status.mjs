// src/core/run-status.mjs — the run model (src/shared/run-model.mjs) read from the DB, for the surfaces that have
// no live run map: the CLI's run detail and Ask Worca's run tools (spec §5a.7, one wording everywhere). The DB has no
// pendingQuestion (memory-only), so a run waiting for an answer reads its stage here. Nothing here asks a PR host:
// "PR status unknown" comes from the shared stored answers (pr-status-cache.mjs's unread mark).
import { readPipelineStateById, readPrState, prTargetsOfRun } from './artifacts.mjs';
import { prUnknownFromStore } from './pr-status-read.mjs';
import { runModel } from '../shared/run-model.mjs';

/** The model for one pipeline id, or null when there is no such run. */
export function runModelFor(pipelineId, opts = {}) {
  const state = pipelineId ? readPipelineStateById(pipelineId) : null;
  if (!state) return null;
  const pr = readPrState(pipelineId);
  return runModel({ ...state, pr, prUnknown: !pr && runPrUnknown(pipelineId) }, opts);
}

/** Could this run have a pull request that was never read (any member's)? From the shared stored answers only. */
export function runPrUnknown(pipelineId) {
  return prTargetsOfRun(pipelineId).some(prUnknownFromStore);
}

/** The status line for one pipeline id, or null. */
export function runStatusLine(pipelineId, opts = {}) {
  const m = runModelFor(pipelineId, opts);
  return m ? m.line : null;
}
