// src/core/ask/follow.mjs
// Follow a run started from an Ask Worca card (ask-worca-design.md §9.5, §11).
// attachRunFollower(orch, deps) subscribes to the orchestrator's state/phase/
// question/error/done events — every handler exception-guarded so nothing here
// can break a run (chat/notifier.mjs precedent) — and mirrors them into the
// thread through two injected closures:
//   post({kind, text, href})                     → a system message + notice
//   updateStatus({pipelineId?, status?, phase?, cardFailed?}) → ask_run_links + ask-run-status
// Message budget per run: ≤3 question notices (deduped by id) + exactly one of
// failed/finished/paused; an error-pause rides the paused notice with its detail
// (no `error` event precedes it). done{status:'error'} posts nothing — the richer
// `error` event already did (the orchestrator emits both for one failure).
// detach() removes the named listeners and latches; the follower self-detaches
// on error/done.
// onEvent (plan 06, C2) is a third sink with its own guard: { kind: 'asked',
// question } once per question id (before the notice cap, so a fourth question
// still reaches it), and { kind: 'ended', status: 'done'|'failed'|'stopped', by,
// message? } when the run ends. done{paused} and done{error} send none. Core module: no Express, no orchestrator import — driven by a
// bare EventEmitter in tests.
import { fmtMs, fmtRunCost } from '../chat/renderers.mjs';
import { runHeadlineMs } from '../../shared/run-elapsed.mjs';
import { stopperOf } from '../../shared/run-card.mjs';

// Who stopped a run lives with the run's card (src/shared/run-card.mjs, which the browser reads too); its older
// importers (ui/routes/chat/run-events.mjs, the tests) still take it from here.
export { stopperOf } from '../../shared/run-card.mjs';

const MAX_QUESTION_NOTICES = 3;

/** Statuses the `done`/`error` handlers own: each is stamped on the link together
 *  with the one notice that announces it, so a reader can never see one without
 *  the other. 'paused' is terminal for THIS orchestrator (a resume builds a new
 *  one and re-attaches a fresh follower), which is why it belongs here too. */
const TERMINAL_STATUS = new Set(['done', 'stopped', 'error', 'paused']);

export function attachRunFollower(orch, {
  threadId, runId, cardId = null, post = () => {}, updateStatus = () => {}, onDetached = null, onEvent = null,
} = {}) {
  let detached = false;
  let seenPipelineId = false;
  let title = '';
  const seenQuestions = new Set();
  const seenAsked = new Set();   // the sink's own dedupe: no cap, unlike the notices
  const emitEvent = (ev) => { try { onEvent?.(ev); } catch { /* the sink never breaks the run or the notices */ } };

  const guard = (fn) => (payload) => {
    if (detached) return;
    try { fn(payload && typeof payload === 'object' ? payload : {}); } catch { /* never break the run */ }
  };

  const snapshot = () => { try { return (typeof orch.getState === 'function' && orch.getState()) || {}; } catch { return {}; } };
  const runName = () => title || snapshot().title || 'run';
  const finishLine = (status) => {
    // Duration/cost live on the orchestrator state, not the done payload
    // (chat/renderers.mjs:53-74 reads them from meta the same way).
    const state = snapshot();
    const name = runName();
    const parts = [`Run finished: "${name}" · ${status}`];
    const dur = fmtMs(runHeadlineMs(state));
    if (dur) parts.push(dur);
    const cost = fmtRunCost(state.runEngine, state.totalCostUsd, state.runEngines);
    if (cost) parts.push(cost);
    return parts.join(' · ');
  };

  const handlers = {
    state: guard((p) => {
      if (typeof p.title === 'string' && p.title) title = p.title;
      const patch = {};
      // First truthy sight only (ui/server.mjs wireRun guard): null pre-createPipeline
      // snapshots and later re-emits must not churn the stored id.
      if (!seenPipelineId && typeof p.id === 'string' && p.id) {
        seenPipelineId = true;
        patch.pipelineId = p.id;
      }
      // LIVE progress only. A terminal status is not progress — it is the run
      // ending, and the terminal NOTICE is posted by the `done`/`error` handlers
      // below, which fire only after the orchestrator has persisted, audited,
      // built its results (git) and written back to the task source. Mirroring a
      // terminal status here stamped the link "finished" while the message saying
      // so was still several awaits away, so anything that stops reading once the
      // link is terminal saw a finished run that never announced itself. Every
      // terminal `_setStatus` in run-harness.mjs has an `_emit('done')` behind it
      // — stop() included, which only requests the abort and lets the run loop
      // unwind into the async stopped path — so nothing is dropped by waiting.
      if (p.status && !TERMINAL_STATUS.has(p.status)) patch.status = p.status;
      updateStatus(patch);
    }),
    exec: guard((p) => {
      // The graph engine has no linear phase: report the agent that just started.
      if (p.status !== 'start') return;
      updateStatus({ phase: p.agentKey || p.nodeId || null, status: 'running' });
    }),
    question: guard((p) => {
      const qid = String(p.id ?? 'q');
      if (!seenAsked.has(qid)) { seenAsked.add(qid); emitEvent({ kind: 'asked', question: p }); }
      if (seenQuestions.has(qid) || seenQuestions.size >= MAX_QUESTION_NOTICES) return;
      seenQuestions.add(qid);
      post({
        kind: 'question',
        text: `Run "${title || 'run'}" is waiting for your answer (${p.kind || 'question'})`,
        href: `#running/${runId}`,
      });
    }),
    error: guard((p) => {
      const message = typeof p.message === 'string' && p.message ? p.message : 'unknown error';
      updateStatus({ status: 'error', cardFailed: message });
      post({ kind: 'failed', text: `Run failed: ${message}`, href: `#running/${runId}` });
      emitEvent({ kind: 'ended', status: 'failed', by: 'worca', message });
      detach();
    }),
    done: guard((p) => {
      const status = p.status || 'done';
      updateStatus({ status });
      if (status === 'paused') {
        // Terminal for THIS orchestrator, not for the run: a resume builds a new
        // one (ui/server.mjs resumeRun), which re-attaches a fresh follower. So say
        // "paused" — never "finished" — and let go (review of PR #376). An ERROR-
        // pause (errors-pause policy: no `error` event precedes it) names the cause
        // here, since this is the only line the thread will ever see for it.
        const text = p.reason === 'error'
          ? `Run paused after an error ("${runName()}"): ${String(p.detail || 'unknown error')} · resume it from Running`
          : `Run paused: "${runName()}" · resume it from Running`;
        post({ kind: 'paused', text, href: `#running/${runId}` });
      } else if (status !== 'error') {
        post({ kind: 'done', text: finishLine(status), href: `#running/${runId}` });
      }
      if (status === 'done') emitEvent({ kind: 'ended', status: 'done', by: 'worca' });
      else if (status === 'stopped') emitEvent({ kind: 'ended', status: 'stopped', by: snapshot().reviewStop ? 'worca' : stopperOf(snapshot().lastAction?.by) });
      detach();
    }),
  };

  function detach() {
    if (detached) return;
    detached = true;
    for (const [name, handler] of Object.entries(handlers)) {
      try { orch.removeListener?.(name, handler); } catch { /* already gone */ }
    }
    try { onDetached?.(); } catch { /* prune callback is best-effort */ }
  }

  for (const [name, handler] of Object.entries(handlers)) orch.on(name, handler);
  return { detach, get detached() { return detached; }, threadId, runId, cardId };
}
