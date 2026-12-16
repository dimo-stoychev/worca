// ui/routes/runs/sequence-pr.mjs — feature "runs" (docs/run-sequences.md): a run sequence's one pull request (plan 04
// C11, README S18), 04-4. No route: the PR finisher (src/core/pr-auto-finish.mjs) calls openSequencePr when a sequence
// under "one pull request at the end" ends. Re-exported by run-sequences.mjs. A function declaration: the server reads it
// while this module may still be loading (F5).
import { appendAuditById, persistPrState, readPipelineExtras, readPipelineStateById, readPrState } from '../../../src/core/artifacts.mjs';
import { forgeOfPrUrl } from '../../../src/core/forge.mjs';
import { byActor } from '../../../src/core/identity.mjs';
import { setWatch } from '../../../src/core/pr-watch.mjs';
import { NO_WORK } from '../../../src/core/pr-auto-finish.mjs';
import { sequencePrBody } from '../../../src/core/run-sequence-pr.mjs';
import { createPrWithDraftRetry } from '../../../src/core/workspace-prs.mjs';
import { broadcast, createRunPr, kickPrWatch, prTargetFor, prWatchFrame } from '../../server.mjs';

/** A finished run's summary: its last implementation review's, the highest cycle with one (as earlierSliceChanges reads it). */
function summaryOf(readExtras, pipelineId) {
  const last = (readExtras(pipelineId)?.reviews || []).filter((v) => v.kind === 'impl' && v.summary).sort((a, b) => a.cycle - b.cycle).at(-1);
  return last ? last.summary : '';
}

/**
 * One pull request for a whole sequence: its head is the last done member whose branch is kept, its base the sequence's
 * source branch, its body a section per member (sequencePrBody). Every other done member gets the PR's state and an audit
 * line (one with a live PR of its own keeps it); Watch PR is turned on for the one PR. A growing sequence's planning run
 * (chat flow C15, `plans: true`) is never the head and gets no record. `deps` replaces the server's paths (tests).
 * @returns {Promise<{ ok: true, url: string, newDraft: boolean, fellBack: boolean, existed: boolean, head: number } | { ok: false, error: string }>}
 */
export async function openSequencePr(view, { actor = null, draft = false, onDraftFallback = null } = {}, deps = {}) {
  const x = { readState: readPipelineStateById, readPipelineExtras, readPrState, prTargetFor, createRunPr, createPrWithDraftRetry,
    persistPrState, appendAuditById, setWatch, forgeOfPrUrl, broadcast, prWatchFrame, kickPrWatch, ...deps };
  const done = [...(view.members || [])].filter((m) => m.state === 'done' && m.run && !m.plans).sort((a, b) => a.position - b.position);
  const states = new Map(done.map((m) => [m.run, x.readState(m.run)]));
  const head = [...done].reverse().find((m) => { const b = states.get(m.run)?.branch; return !!(b && b.feature && b.branchKept !== false); });
  if (!head) return { ok: false, error: NO_WORK };
  const state = states.get(head.run);
  const target = x.prTargetFor(state);
  if (target.error || !target.repoDir || !target.feature) return { ok: false, error: target.error || 'the last run has no branch to ship' };
  const summaries = Object.fromEntries(done.map((m) => [m.position, summaryOf(x.readPipelineExtras, m.run)]));
  const out = await x.createPrWithDraftRetry(x.createRunPr, { id: head.run, state, target, base: view.sourceBranch, title: view.title,
    description: sequencePrBody(view, summaries), draft, actor, preamble: false }, onDraftFallback);
  if (!out.ok) return { ok: false, error: out.error };
  const url = out.pr.url;
  for (const m of done) {
    if (m === head) continue;
    const had = x.readPrState(m.run);
    if (had && had.url && had.state !== 'CLOSED') continue;   // its own live PR stays its PR
    x.persistPrState(m.run, { url, number: out.pr.number ?? null, state: out.pr.state || 'OPEN' });
    x.appendAuditById(m.run, `Shipped with its run sequence as one PR${byActor(actor)}: ${url}`, { actor });
  }
  if (!out.pr.existed && x.forgeOfPrUrl(url)) {   // a PR a person already opened keeps its own Watch state
    const pipelineId = out.pipelineIdForPr || head.run;
    try {
      x.setWatch({ prUrl: url, pipelineId, memberKey: '', pushRemote: out.pushRemote || 'origin', enabled: true, enabledBy: actor });
      x.broadcast(x.prWatchFrame(pipelineId, null));
      x.kickPrWatch();
    } catch (err) { console.error(`[worca-ui] run sequence ${view.id}: could not watch ${url}: ${err?.message || err}`); }
  }
  return { ok: true, url, newDraft: !!out.newDraft, fellBack: !!out.fellBack, existed: !!out.pr.existed, head: head.position };
}
