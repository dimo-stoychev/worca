// ui/public/ask-run-card.mjs — one run snapshot's shape and words for the chat. Two producers feed the same shape:
// app.js askRunSnapshot(r) (live, from the run model) and snapshotFromState(state) here (REST rowToState). Pure, no
// fetch, no timers. runPill mirrors app.js statusPill/activeCopy so a pill and the Running list never disagree on a
// family (one wording deviation: the question state reads "Waiting for your answer", the request's own name for it).
// The large progress card that lived here went with chat flow C18: a run in the chat is one line
// (chat/run-line-row.mjs), and its card beside the chat says the rest (chat/run-card-view.mjs).
import { decorFromState, isGraphManifest } from './graph/run-decor.mjs';
import { runCostKnown } from '../../src/shared/engine-switch.mjs';
import { runProgress } from '../../src/shared/run-progress.mjs';
import { runHeadlineMs } from '../../src/shared/run-elapsed.mjs';
import { workModeOf } from './run-kind.mjs';

export const PROGRESS_CARD_TYPE = 'progress';
/** app.js isTerminalStatus's set, verbatim (app.js:4304-4306). */
export const TERMINAL_RUN_STATUS = new Set(['done', 'error', 'stopped', 'aborted', 'failed', 'complete', 'completed', 'interrupted']);
/** app.js isLive's status arm (app.js:14663-14666): a run that is scheduling work. A REST row carries no pendingQuestion. */
const LIVE_STATUS = new Set(['starting', 'running', 'pausing']);
/** The six manifest colours the view's h-* / --c vocabulary knows (style.css .gv-world .h-*; app.js PILL_FAMILIES). */
const NODE_COLORS = new Set(['violet', 'blue', 'green', 'red', 'peach', 'amber']);
const PAUSE_WHY = { cost_pipeline: 'cost limit', cost_total: 'total budget', cost_pipeline_policy: 'team cap', cost_total_policy: 'team total', error: 'error', recoverable: 'recoverable', usage_limit: 'usage limit', drain: 'restart', model_confirm: 'confirm model' };

/** Chat P3 (U10): the active nodes with what the chat run card's agent chips show — the node's model (the run's
 *  manifest cell, as app.js activeNodes reads it) named through `modelLabel` (app.js: the catalog label; REST: the
 *  raw id) and the cycle the in-flight execution is on (its ledger ordinal). [] without a decor bag. */
export function activeAgents(decor, stepper, { modelLabel = null } = {}) {
  if (!decor || !Array.isArray(decor.activeNodes)) return [];
  const byId = new Map((isGraphManifest(stepper) ? stepper.graph.nodes : []).filter(Boolean).map((n) => [n.id, n]));
  return decor.activeNodes.map((a) => {
    const n = byId.get(a.nodeId);
    const rows = (decor.footers && decor.footers[a.nodeId] && decor.footers[a.nodeId].rows) || [];
    const row = rows.find((x) => x.executionId === a.executionId) || rows[rows.length - 1] || null;
    const model = a.model || (n && n.model) || '';
    const named = model && typeof modelLabel === 'function' ? modelLabel(model) : null;
    return { ...a, model, effort: a.effort || (n && n.effort) || '', modelLabel: model ? (named || model) : '', cycle: row ? (Number(row.ordinal) || 1) : 1 };
  });
}

/** Chat flow C7: the facts the response's `live` hands `run`, each only when it is not null (its `asking` is the
 *  run's question). The server's entry knows them, a saved row does not; a run the tab holds has them on `r`. */
const LIVE_FACTS = ['activity', 'error', 'setupStage', 'execEnvWaiting', 'lastAction', 'pauseReason', 'limitResetAt', 'elapsedMs', 'elapsedSince'];
function liveFacts(live) {
  if (!live || typeof live !== 'object') return {};
  const out = live.asking != null ? { pendingQuestion: live.asking } : {};
  for (const k of LIVE_FACTS) if (live[k] != null) out[k] = live[k];
  return out;
}

/** A frozen snapshot from GET /api/ask/runs/:id `state` (artifacts.mjs rowToState). null for a non-object.
 *  `extras` is the same response's `extras` (Chat P3): a finished run's results.json counts + top files, its last
 *  (newest) artifacts and its PR — null / false when absent. `live` is the same response's `live` (chat flow C7):
 *  what the server holds of a live run, laid over `run` (liveFacts). */
export function snapshotFromState(state, { now = Date.now(), extras = null, live: held = null } = {}) {
  if (!state || typeof state !== 'object') return null;
  const status = String(state.status || '').toLowerCase();
  const graph = isGraphManifest(state.stepper);
  // live derives from the status exactly as app.js isLive does for the Running list: a row that is still running
  // marches its ants and paints unfinished executions active; a paused/finished row is resolved (run-decor.mjs:162).
  const live = LIVE_STATUS.has(status);
  const decor = graph ? decorFromState(state, { live, now }) : null;
  const ws = state.target === 'workspace';
  const x = extras && typeof extras === 'object' ? extras : null;
  const pr = x && x.pr && typeof x.pr.url === 'string' && x.pr.url ? x.pr : null;
  const prUnknown = !pr && !!x && x.prUnknown === true;   // never read: the card says so instead of "Ready to ship"
  return {
    source: 'rest',
    runId: null,
    pipelineId: state.id || null,
    kind: ws ? 'workspace-run' : 'run',
    title: state.title || '',
    projectKey: ws ? null : (state.projectKey || null),
    workspaceId: ws ? (state.workspaceId || null) : null,
    projectDir: state.projectDir || '',
    projectNames: ws && Array.isArray(state.projects) ? state.projects.map((p) => p && p.projectName).filter(Boolean) : null,
    status,
    pauseReason: state.pauseReason || null,
    pendingQuestion: null,
    labels: Array.isArray(state.labels) ? state.labels : [],
    live,
    terminal: TERMINAL_RUN_STATUS.has(status),
    startedAt: state.startedAt || null,
    elapsedMs: runHeadlineMs(state) || 0,
    costUsd: runCostKnown(state.runEngine, state.runEngines) !== 'none' ? (Number(state.totalCostUsd) || 0) : null,   // null: cost unknown (Cursor), never $0.00; a mixed run: the known part
    progress: decor ? decor.progress : null,
    stageProgress: graph ? runProgress(state) : null,   // a frozen state is final: no memo
    active: decor ? activeAgents(decor, state.stepper) : [],   // a v1 row names no agent even when state.active is set
    stepper: graph ? state.stepper : null,
    decor,
    auto: (state.stepper && typeof state.stepper === 'object' && state.stepper.auto) || null,
    branch: state.branch && typeof state.branch === 'object' && typeof state.branch.feature === 'string' ? state.branch.feature : '',
    results: x && x.results && typeof x.results === 'object' ? x.results : null,
    artifacts: x && Array.isArray(x.artifacts) ? x.artifacts : null,
    moreArtifacts: !!(x && x.moreArtifacts),
    artifactsTotal: x && Number.isInteger(x.artifactsTotal) ? x.artifactsTotal : null,   // P3: the run card's Artifacts · <n>
    pr,
    ...(prUnknown ? { prUnknown } : {}),
    // A run on its source branch (extras.source, sourceShipFacts): the run page's Push rule reads these.
    ...(x && x.source && x.source.sameAsSource === true ? { sameAsSource: true, sourceBranch: x.source.sourceBranch || null, mergeBack: x.source.mergeBack || null, push: x.source.push || null } : {}),
    rounds: x && Array.isArray(x.rounds) ? x.rounds : [],          // Shaper s5: the run's rounds (askRunCardExtras)
    watch: x && x.watch && typeof x.watch === 'object' ? x.watch : null,   // Shaper s5: a watch that gave up on its PR
    archived: !!state.archivedAt,                    // archived: the run folder and its History row are gone
    ...(workModeOf(state) !== 'git' ? { workMode: workModeOf(state), changes: x && x.changes && typeof x.changes === 'object' ? x.changes : null } : {}),
    // Runs redesign slice 4 (D9): the raw state runModel reads, so the card draws the same model as the list and the page.
    run: { stepper: state.stepper || null, status, steps: state.steps || [], active: state.active || [],
      endReached: !!state.endReached, tokens: state.tokens || {}, progressFacts: state.progressFacts || null,
      pendingQuestion: null, pauseReason: state.pauseReason || '', pr, ...(prUnknown ? { prUnknown } : {}),
      // Tri-state: a live state carries no flag (it stays resumable); only the saved detail's `false` means never.
      ...(typeof state.resumable === 'boolean' ? { resumable: state.resumable } : {}),
      // D24: the round marker (branch.roundOf) and the Watch PR fact (extras.watch) pass through; the model words them.
      branch: state.branch && typeof state.branch === 'object' ? state.branch : null, round: state.round || null,
      // A workspace run's branch record mirrors its first member only: finishedWords reads these (chat widgets fixes C4).
      target: state.target || null, branches: state.branches && typeof state.branches === 'object' ? state.branches : null,
      watch: (x && x.watch) || null,
      // Review A12: the live role rows read the role-review rounds.
      roleReviews: state.roleReviews || null,
      // Chat flow C7: what the run page reads and this snapshot dropped (each null on a row without it), then `live`.
      wireDeliveries: state.wireDeliveries ?? null, gate: state.gate ?? null, elapsedMs: state.elapsedMs ?? null,
      elapsedSince: state.elapsedSince ?? null, setupStage: state.setupStage ?? null, lastAction: state.lastAction ?? null,
      limitResetAt: state.limitResetAt ?? null, reviewStop: state.reviewStop ?? null,
      // The helpers of the run's agents (the chat's agents line names the ones at work); null on a row without them.
      subAgents: Array.isArray(state.subAgents) ? state.subAgents : null, ...liveFacts(held) },
  };
}

/** {family, text} — app.js statusPill + activeCopy, in the SAME branch order (parked-ness before the question, the question before done/stopped/error). */
export function runPill(snap) {
  if (!snap) return { family: 'peach', text: 'Starting' };
  const s = snap.status;
  if (s === 'pausing') return { family: 'amber', text: 'Pausing…' };
  if (snap.resumePending) return { family: 'amber', text: 'Resuming…' };
  if (s === 'paused') { const why = PAUSE_WHY[snap.pauseReason]; return { family: 'amber', text: why ? `Paused · ${why}` : 'Paused' }; }
  if (s === 'interrupted') return { family: 'amber', text: 'Interrupted' };
  if (snap.pendingQuestion) return { family: 'amber', text: snap.pendingQuestion.kind === 'workflow' ? 'Waiting · your decision' : 'Waiting for your answer' };
  if (s === 'starting') return { family: 'peach', text: 'Starting' };
  if (s === 'done') return { family: 'green', text: 'Done' };
  if (s === 'stopped') return { family: 'red', text: 'Stopped' };
  if (s === 'error') return { family: 'red', text: 'Error' };
  if (TERMINAL_RUN_STATUS.has(s)) return { family: 'red', text: s.charAt(0).toUpperCase() + s.slice(1) };
  const list = Array.isArray(snap.active) ? snap.active : [];
  if (list.length >= 2) return { family: 'peach', text: `${list.length} agents running` };
  if (list.length === 1) return { family: NODE_COLORS.has(list[0].color) ? list[0].color : 'peach', text: list[0].label };
  return { family: 'peach', text: 'Running' };
}

/** Where "Open run" goes (D12). */
export function progressRoute(ident, snap) {
  if (snap && snap.source === 'live' && snap.runId) return `#running/${snap.runId}`;
  const pipelineId = ident.pipelineId || (snap && snap.pipelineId) || null;
  const workspaceId = ident.workspaceId || (snap && snap.workspaceId) || null;
  const projectKey = ident.projectKey || (snap && snap.projectKey) || null;
  const key = workspaceId ? `workspaces/${workspaceId}` : projectKey;
  const history = pipelineId && key ? `#history/${key}/${pipelineId}` : null;
  if (snap && snap.source === 'rest') return history || `#running/${ident.runId || ''}`;
  if (ident.runId) return `#running/${ident.runId}`;
  return history || '#running/';
}

export const projectLabel = (ident, snap) => {
  if (ident.label) return ident.label;
  if (snap && Array.isArray(snap.projectNames) && snap.projectNames.length) return snap.projectNames.join(' · ');
  if (snap && snap.projectDir) return String(snap.projectDir).split(/[\\/]/).filter(Boolean).pop() || '';
  return ident.workspaceId ? `workspace ${ident.workspaceId}` : (ident.projectKey || '');
};
