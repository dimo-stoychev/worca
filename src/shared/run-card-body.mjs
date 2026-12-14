// src/shared/run-card-body.mjs — Start from the stored card (plan 05, C7; README S10). One builder for the browser's
// card and for chat channels: the POST /api/run body of a run proposal, from the card's persisted fields only. It
// sends only what the card named; the server takes the default of the moment for the rest. Pure, browser-safe.
import { applyPresetStart } from './run-presets.mjs';
import { planInputOfCard } from './plan-input.mjs';

/** The named keys in C2's order. */
const NAMED_ORDER = ['engine', 'execEnv', 'guardrails', 'models', 'pr', 'attachments', 'tags', 'preset'];
const set = (v) => v !== undefined && v !== null;
const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** The run card's target: `card.target` decides; a legacy card without `target` (before P3) is read from its ids.
 *  null = no usable target. */
export function cardTarget(card) {
  if (!card || typeof card !== 'object') return null;
  if (card.target === 'none' || card.target === 'workspace' || card.target === 'project') return card.target;
  if (card.target !== undefined && card.target !== null) return null;
  return card.workspaceId ? 'workspace' : card.projectKey ? 'project' : null;
}

/** What the proposal itself set (C2): `card.named` when stored; for a card stored before 05-1, the keys whose value
 *  is on the card, and `guardrails` only for a set other than `normal`. */
export function namedOf(card) {
  if (!card || typeof card !== 'object') return [];
  if (Array.isArray(card.named)) return card.named.slice();
  const has = {
    engine: Boolean(card.engine),
    execEnv: Boolean(card.execEnv),
    guardrails: typeof card.guardrailsId === 'string' && card.guardrailsId !== '' && card.guardrailsId !== 'normal',
    models: isObject(card.nodes) && Object.keys(card.nodes).length > 0,
    pr: isObject(card.pr) && Boolean(card.pr.open),
    attachments: Array.isArray(card.attachments) && card.attachments.length > 0,
    tags: Array.isArray(card.tags) && card.tags.length > 0,
    preset: set(card.preset),
  };
  return NAMED_ORDER.filter((k) => has[k]);
}

/** The POST /api/run fields of a proposal's schedule (schedule-spec.mjs scheduleRequestFields). */
export function scheduleFieldsOf(s) {
  if (s && s.kind === 'once') return { scheduledFor: s.runAt };
  if (s && s.kind === 'repeat') return { repeat: { rule: s.rule, overlap: s.overlap, maxFailures: s.maxFailures } };
  if (s && s.kind === 'after') return { after: { kind: s.after.kind, id: s.after.id, title: s.after.title }, afterPolicy: s.policy || 'done', ...(s.sourceFromPrevious ? { sourceFromPrevious: true } : {}) };
  return null;
}

/** The POST /api/run `source` a card's reference becomes (a task source: type/plugin/sourceId/taskId/profile/inputs;
 *  the display fields stay on the card). */
export function runSourceOf(s) {
  if (!s || s.type !== 'plugin') return null;
  return {
    type: 'plugin', plugin: s.plugin, sourceId: s.sourceId, taskId: s.taskId,
    ...(s.profile ? { profile: s.profile } : {}), ...(s.inputs ? { inputs: s.inputs } : {}),
  };
}

/** The Start body of a stored card. `projectDirOf(key)` (chat channels: the registered projects) gives a project's
 *  folder, and null makes the whole body null (the project is no longer registered); without a reader (the browser)
 *  the card's own `projectDir` is sent. */
export function runBodyFromCard(card, { threadId, cardId, projectDirOf = null } = {}) {
  const named = namedOf(card);
  const body = {
    prompt: String(card.brief || ''),
    workflowId: card.workflowId || 'wf_default',
    // D4: only a set the card named; otherwise the server takes the install's default (cardGuardrails).
    ...(named.includes('guardrails') && card.guardrailsId ? { guardrailsId: card.guardrailsId } : {}),
    ...(card.title ? { title: card.title } : {}),
    mock: false,
    askThreadId: threadId, askCardId: cardId,
  };
  if (card.memoryScope && body.workflowId === 'wf_memory_defrag') body.memoryScope = card.memoryScope;
  if (Array.isArray(card.tags) && card.tags.length) body.tags = card.tags;
  if (card.engine) body.engine = card.engine;
  if (card.execEnv) body.execEnv = card.execEnv;
  // A tracker task is sent as its reference, never as a prompt (POST /api/run takes source OR prompt); the run fetches
  // the task itself when it starts.
  if (card.source) { delete body.prompt; body.source = runSourceOf(card.source); }
  // Plan 03 C9: a card's plan is sent as the request's Plan; with no request beside it there is no prompt to send.
  if (card.plan) {
    body.plan = planInputOfCard(card.plan);
    if (!body.prompt) delete body.prompt;
  }
  // The proposed per-agent picks apply only to the workflow they were proposed for.
  const nodes = {};
  if (card.workflowId === body.workflowId && isObject(card.nodes)) {
    for (const [id, p] of Object.entries(card.nodes)) {
      if (!p || typeof p !== 'object' || typeof p.model !== 'string' || !p.model) continue;
      nodes[id] = { model: p.model, effort: typeof p.effort === 'string' ? p.effort : '',
        ...(typeof p.subagentModel === 'string' && p.subagentModel ? { subagentModel: p.subagentModel } : {}) };
    }
  }
  if (Object.keys(nodes).length) body.overlay = { nodes };
  const target = cardTarget(card);
  // A No-project card sends noProject and nothing about branches or targets (validateProposal set every target id null).
  if (target === 'none') body.noProject = true;
  else {
    // The card's "Pull request when done" pick; none: the setting decides.
    if (card.pr && typeof card.pr.open === 'string' && card.pr.open) body.pr = { open: card.pr.open };
    // "Run on the source branch": the run commits onto the source branch and no featureBranch is sent.
    if (card.sameAsSource === true) body.sameAsSource = true;
    else if (card.featureBranch) {
      body.featureBranch = card.featureBranch;
      if (card.featureBranchDerived === true) body.featureBranchSuggested = true;
    }
    if (target === 'workspace') {
      body.workspaceId = card.workspaceId;
      if (card.sourceBranch) body.sourceBranch = card.sourceBranch;
      if (isObject(card.sourceBranchByKey)) body.sourceBranchByKey = card.sourceBranchByKey;
    } else {
      const dir = typeof projectDirOf === 'function' ? projectDirOf(card.projectKey) : card.projectDir;
      if (!dir) return null;
      body.projectDir = dir;
      if (card.sourceBranch) body.sourceBranch = card.sourceBranch;
    }
  }
  const schedule = scheduleFieldsOf(card.schedule);
  if (schedule) Object.assign(body, schedule);
  // Run chains: "the branch of the run before it" is a flag, and the wire refuses it next to a branch name.
  if (body.sourceFromPrevious) { delete body.sourceBranch; delete body.sourceBranchByKey; }
  if (card.preset) applyPresetStart(body, card.preset);
  return body;
}
