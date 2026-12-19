// ui/routes/runs/run-sequences.mjs — feature "runs" (docs/run-sequences.md): runs in a row (plan 04 C4, C5, C8). The
// API's door and the card's door (04-2) of POST /api/run-sequences, GET /api/run-sequences/:id, the three answers to a
// stop (04-3a: POST /api/run-sequences/:id/retry|skip|cancel), and the hooks ui/server.mjs calls: a member's run id once
// it is known (and, for a sequence a chat started, its link to that chat, C7), the scheduler tick's reconcile and its
// read of the sequences' states, the refusal on a member's ticket, the notifier's one-place rule (D20), and (04-4) the
// `ended` event and Cancel the rest handed to the PR finisher, which opens the one pull request (openSequencePr). The hooks
// are function declarations: the server imports them while this module may still be loading (F5). Plans first (chat flow
// C15): the API door takes `plansFirst`, every pass of the states grows what is due first (run-sequence-grow.mjs), and a
// growth stop held for open plans has a fourth answer, POST /api/run-sequences/:id/build (Build anyway).
import { ASK_ID_RE, appendMessage, findCard, getThread, linkRun, listMessages, newAskId } from '../../../src/core/ask/store.mjs';
import { cardEngineRefusal, cardGuardrails } from '../../../src/core/ask/proposal.mjs';
import { catalogPlanning } from '../../../src/core/ask/catalog.mjs';
import { conversationForThread } from '../../../src/core/chat/conversations.mjs';
import { listModels } from '../../../src/core/config.mjs';
import { defaultGuardrailSetId, readGuardrailSet } from '../../../src/core/guardrail-store.mjs';
import { checkRunOverlay, overlayWorkflowRefusal, parseRunOverlay } from '../../../src/core/run-overlay.mjs';
import { createOrchestratorFor } from '../../../src/core/engine-select.mjs';
import { applyTagRules } from '../../../src/core/tag-dimensions.mjs';
import { runExecEnvOpts } from '../../../src/core/settings-cascade.mjs';
import { normaliseLabels } from '../../../src/shared/run-labels.mjs';
import { normaliseTags } from '../../../src/shared/run-tags.mjs';
import { chatCardBranchGate, fixedBranchRef } from '../../../src/core/chat-source-branch-gate.mjs';
import { gitAvailable } from '../../../src/core/git-available.mjs';
import { actorOf, resolveIdentity } from '../../../src/core/identity.mjs';
import { scopePrSetting } from '../../../src/core/pr-auto.mjs';
import { prAutoFinisher } from '../../../src/core/pr-auto-finish.mjs';
import { workModeForStart } from '../../../src/core/project-kind.mjs';
import { addNotification, resolveNotifications } from '../../../src/core/notifications.mjs';
import { getProjectByPath } from '../../../src/core/projects.mjs';
import { sequenceInputFromCard } from '../../../src/core/run-sequence-card.mjs';
import { createRunSequence, noteMemberPipeline, prepareRunSequence, readRunSequence, reconcileMemberPipelines, removeSequenceFiles, sequenceOfTicket, SEQUENCE_ID_RE,
  buildAnyway, cancelRest as cancelSequenceRest, noteSequenceStates, onSequenceEvent, planAgainRefusal, retryMember, sequenceFacts, skipMember, stopOf,
  sweepCanceledSequenceFiles, SEQUENCE_REFUSALS } from '../../../src/core/run-sequences.mjs';
import { growSequences } from '../../../src/core/run-sequence-grow.mjs';
import { readPlanIndex } from '../../../src/core/plan-index.mjs';
import { endSentence } from '../../../src/shared/reviewer-stop-words.mjs';
import { growStopText, isGrowStop, sequenceStopHead, sequenceStopLine } from '../../../src/shared/run-sequence-words.mjs';
import { assertRunnableWorkflow, readRunTemplate } from '../../../src/core/workflows.mjs';
import { currentBranch, isValidSourceRef } from '../../../src/core/worktree.mjs';
import { isSafeBranchName, resolveSourceRef } from '../../../src/core/git-sync.mjs';
import { effectiveSyncSettings } from '../../../src/core/project-sync.mjs';
import { projectKey } from '../../../src/core/store.mjs';
import { AGENTS_DIR, DRAIN, DRAIN_REFUSAL, ResumeError, attachAskFollower, badRequest, broadcast, emitChanged, flipCard, liveProbe, liveAskOf, projectDirForKey, resumeRun,
  runEngineOpts, scheduledStartRefusal, schedulerTick, serverMockMode, storedDefaultTags } from '../../server.mjs';

export { SEQUENCE_TICKET_REFUSAL } from '../../../src/core/run-sequences.mjs';
export { openSequencePr } from './sequence-pr.mjs';

/** C11: a sequence that ended, or whose rest was canceled, is the PR finisher's (one pull request at the end). Never
 *  throws, never rejects: nothing awaits it (Δ6). */
function sequencePrStep(id) {
  try { void Promise.resolve(prAutoFinisher()?.onSequenceEnded(id)).catch(logFailure('the pull request step')); } catch (err) { logFailure('the pull request step')(err); }
}
onSequenceEvent((e) => { if (e && e.type === 'ended') sequencePrStep(e.id); });

/** The API door's body keys (C4); the run settings every member shares are the flat ones after `members`. */
const DOOR_KEYS = new Set(['title', 'projectKey', 'sourceBranch', 'pr', 'workflowId', 'members', 'plansFirst',
  'guardrailsId', 'engine', 'execEnv', 'tags', 'labels', 'nightMode', 'mock', 'overlay']);
const SHARED_KEYS = ['guardrailsId', 'engine', 'execEnv', 'tags', 'labels', 'nightMode', 'mock', 'overlay'];
/** The card's door body (C4): everything else is read from the stored card. */
const CARD_DOOR_KEYS = new Set(['askThreadId', 'askCardId', 'sourceBranch', 'syncBeforeStart']);
/** Cards whose door is between its first check and its flip ("<thread>:<card>"): a second press meets it. */
const cardsStarting = new Set();

/** A member's run is alive while it runs or still commits its work (Δ1: liveProbe takes an object). */
const isLive = (id) => liveProbe({ id, pipelineId: id });

/**
 * The run settings every member shares, checked as POST /api/run checks them before it stores a schedule (M4): a fired
 * member's ticket skips the overlay and strict-tag checks, and a bad set or engine would fail every member and every
 * Retry. A card's guardrail set is resolved as a card start resolves it (D9 / R-sec-2): a Permissive the card did not
 * name moves to Normal, and every member carries that set, since a member's ticket has no card link to decide it at fire.
 * Then the start's own gates a fired ticket would meet: enforced tags (422) and, for each workflow in `workflows`
 * ({ id, template, overlay }), the engine gate and the exec-env preflight (409 with the handler's code).
 * Answers { shared } (cleaned) or { error, status?, code?, fields? }.
 */
async function checkShared({ shared, projectDir, workflow, workflows = [], askLink, actor = null }) {
  const out = { ...shared };
  const bad = (error) => ({ error });
  if (out.guardrailsId != null && typeof out.guardrailsId !== 'string') return bad('guardrailsId must be a string');
  let note = null;
  if (askLink) {
    const r = cardGuardrails({ askLink, cardStart: false, guardrailsId: out.guardrailsId, fallback: defaultGuardrailSetId });
    out.guardrailsId = r.guardrailsId;
    note = r.guardrailsNote;
  }
  if (typeof out.guardrailsId === 'string' && out.guardrailsId.trim()) {
    out.guardrailsId = out.guardrailsId.trim();
    if (!(await readGuardrailSet(out.guardrailsId))) return bad(`unknown guardrailsId "${out.guardrailsId}"`);
  }
  const engineShape = runEngineOpts(out, { projectDir });
  if (engineShape.error) return bad(engineShape.error);
  const refusal = cardEngineRefusal(note, engineShape.opts);
  if (refusal) return { error: refusal.error, status: 409, code: refusal.code };
  const engine = engineShape.opts.engine || 'claude';
  const execEnv = runExecEnvOpts(out, { projectDir, workMode: 'git' }, engine);
  if (execEnv.error) return bad(execEnv.error);
  if (out.overlay !== undefined && out.overlay !== null) {
    const shape = parseRunOverlay(out.overlay);
    if (shape.error) return bad(shape.error);
    const why = overlayWorkflowRefusal(workflow, { scan: false });
    if (why) return bad(why);
    const checked = checkRunOverlay(shape.overlay.nodes, { workflow, engine, wires: shape.overlay.wires, models: await listModels(projectDir) });
    if (checked.errors.length) return bad(checked.errors.join('; '));
    out.overlay = {
      ...(Object.keys(checked.nodes).length ? { nodes: checked.nodes } : {}),
      ...(Object.keys(checked.wires).length ? { wires: checked.wires } : {}),
    };
  }
  if (out.tags !== undefined) {
    const t = normaliseTags(out.tags, { strict: true, keep: storedDefaultTags(projectDir) });
    if (t.errors.length) return bad(`tags: ${t.errors[0]}`);
    out.tags = t.tags;
  }
  if (out.labels !== undefined) {
    const n = normaliseLabels(out.labels);
    if (n.errors.length) return bad(`labels: ${n.errors[0]}`);
    out.labels = n.labels;
  }
  if (out.nightMode !== undefined && typeof out.nightMode !== 'boolean') return bad('nightMode must be true or false');
  if (out.mock !== undefined && typeof out.mock !== 'boolean') return bad('mock must be true or false');
  // Enforced tags (tagGate's rule): a fired member's ticket is exempt at the handler, and fireTicket SKIPS a ticket
  // missing a required tag, so a sequence that lacks one is refused here, and the filled list is what every member keeps.
  const tagged = await applyTagRules({ projectDir, tags: Array.isArray(out.tags) ? out.tags : [], person: actor });
  if (tagged.error) return { error: tagged.error, status: 422, fields: { tags: tagged.error } };
  if (tagged.enforced) out.tags = tagged.tags;
  // The engine gate and the exec-env preflight (scheduledStartRefusal, as POST /api/run asks them before it stores a
  // schedule), once per workflow a member runs: the handler refuses them on every fire, and on every Retry.
  for (const w of workflows) {
    const probe = await createOrchestratorFor({
      projectDir, prompt: 'probe', title: 'probe', agentsDir: AGENTS_DIR, workflowId: w.id, template: w.template,
      guardrailsId: out.guardrailsId || defaultGuardrailSetId(), workMode: 'git',
      claude: { mock: out.mock === true || serverMockMode(), ...engineShape.opts },
      ...(w.overlay && out.overlay ? { overlay: out.overlay } : {}),
      ...execEnv.opts,
    });
    const refused = await scheduledStartRefusal(probe, engineShape.opts, null);
    if (refused) return { error: refused.error, status: 409, code: refused.code };
  }
  return { shared: out };
}

/** prepareRunSequence's deps, bound to the real project, git and workflow reads. */
const prepareDeps = () => ({
  checkShared,
  projectDirOf: (key) => projectDirForKey(key),
  workModeOf: async (projectDir) => workModeForStart({ projectDir }, { getProjectByPath, gitAvailable }),
  currentBranch: (projectDir) => currentBranch(projectDir),
  // POST /api/run's rule: a ref that resolves here, or a branch only on the project's sync remote (the harness makes the
  // local branch, _ensureLocalSource). A Fixed branch the card's gate filled passes the same way (fixedBranchRef).
  branchExists: async (projectDir, ref) => {
    if (await isValidSourceRef(projectDir, ref)) return true;
    if (!isSafeBranchName(ref)) return false;
    const r = await resolveSourceRef(projectDir, ref, { remote: effectiveSyncSettings(projectKey(projectDir)).remote });
    return !!(r && r.ok && r.remoteOnly);
  },
  // Every check reads a workflow as the run will use it (the live version under workflowTests, as the start's
  // assertRunnableWorkflow does), never the draft row (C15).
  readWorkflow: (id) => readRunTemplate(id),
  // The start's own workflow gate (assertRunnableWorkflow: archived, a disabled plugin's, an invalid graph) runs on every fire.
  runnableRefusal: async (id) => { try { await assertRunnableWorkflow(id); return null; } catch (err) { return { error: err && err.message ? err.message : String(err), code: err && err.code }; } },
  scopePrOpen: async (projectDir) => (await scopePrSetting({ projectDir })).open.value,
  // C15 / C16: whether a plansFirst's planning workflow leaves a plan index: the catalog's reader (workflowLeavesPlans over
  // the agent registry's ports), the one the chat's validators use.
  leavesPlans: async (template) => catalogPlanning().leaves(template),
});

/** growSequences' deps (C15): the real index reader, workflow store and workflow gate; the change events and the tick a
 *  new sequence gets (created()). */
const growDeps = () => ({
  readPlanIndex: (runId) => readPlanIndex(runId),
  readWorkflow: prepareDeps().readWorkflow,
  runnableRefusal: prepareDeps().runnableRefusal,
  leavesPlans: prepareDeps().leavesPlans,
  changed: (event, action) => emitChanged(event, action),
  tick: () => schedulerTick(),
});

/** C5: a member's ticket became a run (wireRun's first state). Never throws. A resumed run has no ticketId: the resume
 *  path moves its chat links itself. */
export function sequenceRunKnown(entry, pipelineId) {
  try {
    if (!entry || !entry.ticketId) return;
    const known = noteMemberPipeline(entry.ticketId, pipelineId);
    if (!known) return;
    emitChanged('run-groups-changed', 'updated');
    if (known.askThreadId) linkMemberRun(known.askThreadId, entry, pipelineId);
  } catch { /* the tick's reconcile writes it later */ }
}

/** C7: a member's run linked to the chat that started its sequence, with no card id (D12: the follower flips its card
 *  to failed when the run fails, and one failed member must not mark the sequence card failed), and followed. The link
 *  is best-effort: linkRun is a plain INSERT, so a second link of the same run throws, and that is ignored (Δ4). */
function linkMemberRun(threadId, entry, pipelineId) {
  if (!getThread(threadId)) return;   // the chat was deleted
  try { linkRun(threadId, { runId: entry.id, cardId: null, pipelineId, status: 'running', phase: null, origin: 'sequence' }); } catch { /* linked already */ }
  if (entry.orch) attachAskFollower(entry.orch, { threadId, runId: entry.id, cardId: null });
}

/** A prepare refusal: 400, or the status (and code, and fields) its check named. */
const refuse = (res, r) => { const a = refusalOf(r); return res.status(a.status).json(a.body); };
/** A prepare refusal as an answer: { status, body }. */
const refusalOf = (r) => (r.status ? { status: r.status, body: { error: r.error, ...(r.code ? { code: r.code } : {}), ...(r.fields ? { fields: r.fields } : {}) } }
  : { status: 400, body: { error: r.error } });
const isAskId = (v) => typeof v === 'string' && ASK_ID_RE.test(v);
const cardDoor = (b) => Object.hasOwn(b, 'askThreadId') || Object.hasOwn(b, 'askCardId');

/**
 * The card's door (C4, 04-2): `{ askThreadId, askCardId, sourceBranch?, syncBeforeStart? }` starts the sequence a stored
 * `run-sequence` card proposes, under "Chat runs: source branch" (D19), and flips the card to `started` with
 * `sequenceId`. `sourceBranch` is the branch the person picked on the card; `syncBeforeStart` comes with one picked
 * under Remote. The route checks the body's shape; startSequenceFromCard does the rest, as the person who pressed.
 */
async function startFromCard(req, res, b) {
  for (const k of Object.keys(b)) if (!CARD_DOOR_KEYS.has(k)) return badRequest(res, `unknown field "${k}"`);
  if (!Object.hasOwn(b, 'askThreadId') || !Object.hasOwn(b, 'askCardId')) return badRequest(res, 'askThreadId and askCardId must be provided together');
  const { askThreadId: threadId, askCardId: cardId } = b;
  if (!isAskId(threadId) || !isAskId(cardId)) return badRequest(res, 'invalid askThreadId or askCardId');   // Δ1, before any read
  if (b.syncBeforeStart !== undefined && b.syncBeforeStart !== null && typeof b.syncBeforeStart !== 'boolean') return badRequest(res, 'syncBeforeStart must be true or false');
  const who = resolveIdentity(req);
  const a = await startSequenceFromCard({ threadId, cardId, actor: who.name, actorSource: who.source, sourceBranch: b.sourceBranch, syncBeforeStart: b.syncBeforeStart });
  res.status(a.status).json(a.body);
}

/**
 * The sequence card's door without a request (chat flow C6): what the card's door does after the body's shape check —
 * the card's type and state, the one-start lock, the branch rule, prepare, the re-check, the create, the flip (which
 * also clears `starting` and `held`, C4) and what created() does after. The branch rule: a branch picked on the card
 * (`sourceBranch`) wins over the one the card names; with neither, "Chat runs: source branch" decides. Reads no viewer:
 * `actor` is the person the start is for, `actorSource` the identity source that named them. Answers the draining 503 too, so a start made in-process cannot pass a drain. A throw stays a throw
 * (createPreparedSequence rethrows): the route answers it 500, the chat's starter reads it as a refusal.
 * → { status: 201, body: { id } } | { status: 400|409|422|503, body: { error, code?, fields?, members? } }
 */
export async function startSequenceFromCard({ threadId, cardId, actor = null, actorSource = null, sourceBranch = null, syncBeforeStart = null } = {}) {
  const bad = (error) => ({ status: 400, body: { error } });
  if (DRAIN.on) return { status: 503, body: DRAIN_REFUSAL };
  if (!isAskId(threadId) || !isAskId(cardId)) return bad('invalid askThreadId or askCardId');   // Δ1, before any read
  if (!getThread(threadId)) return bad('unknown askThreadId');
  const found = findCard(threadId, cardId);
  if (!found) return bad('unknown askCardId');
  const card = found.block.card && typeof found.block.card === 'object' ? found.block.card : {};
  if (card.type !== 'run-sequence') return bad('This card does not propose a run sequence.');
  if (found.block.state !== 'proposed') return { status: 409, body: { error: `card is ${found.block.state}` } };
  const key = `${threadId}:${cardId}`;
  if (cardsStarting.has(key)) return { status: 409, body: { error: 'This card is being started.' } };
  let picked = sourceBranch === undefined || sourceBranch === null ? null : sourceBranch;
  const cardBranch = typeof card.sourceBranch === 'string' && card.sourceBranch.trim() ? card.sourceBranch : null;
  cardsStarting.add(key);   // set before the first await: a second press meets it
  try {
    if (!cardBranch && picked === null) {
      // The run card's gate (#1820): `require` refuses, a Fixed branch fills in (or refuses when it is gone).
      const asked = { projectDir: card.projectDir };
      const refused = await chatCardBranchGate(asked, { resolveRef: fixedBranchRef });
      if (refused) return { status: 400, body: refused };
      picked = asked.sourceBranch ?? null;
    }
    const r = await prepareRunSequence(sequenceInputFromCard(card, { threadId, cardId, actor, actorSource, sourceBranch: picked, syncBeforeStart }), prepareDeps());
    if (!r.ok) return refusalOf(r);
    // The card may have been started elsewhere (its own Start) during the awaits: nothing starts twice.
    const now = findCard(threadId, cardId);
    if (!now || now.block.state !== 'proposed') {
      removeSequenceFiles(r.prepared.id);
      return { status: 409, body: { error: `card is ${now ? now.block.state : 'gone'}` } };
    }
    const made = createPreparedSequence(r.prepared);
    flipCard(threadId, cardId, { state: 'started', sequenceId: made.id, starting: null, held: null });
    await announceCreated();
    return { status: 201, body: { id: made.id } };
  } finally { cardsStarting.delete(key); }
}

/** createRunSequence over a prepared sequence; when it throws, the folder prepare staged goes with it (M6: no files
 *  without a row, which the canceled-folder sweep would never find). */
export function createPreparedSequence(prepared, create = createRunSequence) {
  try { return create(prepared); } catch (err) {
    try { removeSequenceFiles(prepared.id); } catch (rmErr) { logFailure('removing the staged folder')(rmErr); }
    throw err;
  }
}

/** The scheduler tick after a create or a stop's answer: the change is already made, so a failed tick is logged and the
 *  caller still answers (the timer's next tick starts what this one did not). */
async function tickAfter(what, { tick = schedulerTick, note = null } = {}) {
  try { await tick(); if (note) await note(); } catch (err) { logFailure(`the scheduler tick after ${what}`)(err); }
}

/** After a create, either door: the lists hear it, then the scheduler ticks, so member 1 starts by the next tick (Δ2:
 *  a tick already running answers null and the member waits for the next). A created sequence answers 201 even when
 *  that tick throws (M6). */
export async function created(res, made, { tick = schedulerTick } = {}) {
  await announceCreated({ tick });
  res.status(201).json({ id: made.id });
}

/** What follows a create, either door, before its 201: the lists hear it, then the scheduler ticks. */
async function announceCreated({ tick = schedulerTick } = {}) {
  emitChanged('run-groups-changed', 'created');
  emitChanged('schedules-changed', 'created');
  await tickAfter('a create', { tick });
}

let swept = false;   // D16: the first tick after a start sweeps the canceled sequences' folders once
const logFailure = (what) => (err) => console.error(`[worca-ui] run sequences: ${what} failed: ${err && err.message ? err.message : err}`);

/** C5: after each scheduler tick, every member whose ticket fired takes its run, and the sequences' states are read (a
 *  stop not yet told is told once, C8). Never throws. */
export function noteSequenceTick(_out) {
  try { if (reconcileMemberPipelines() > 0) emitChanged('run-groups-changed', 'updated'); } catch { /* the next tick tries again */ }
  if (!swept) { swept = true; try { sweepCanceledSequenceFiles(); } catch (err) { logFailure('the canceled folders\' sweep')(err); } }
  void noteSequenceStatesNow().catch(logFailure('reading the states'));
}

/** C8: the sequences' states with the live probe and the real `tell`. Growth has its turn first (C15), so no pass reads a
 *  planning run's end before its plans could become runs; a growth that fails never keeps a stop from being told. */
export async function noteSequenceStatesNow() {
  try { await growSequences({ isLive, deps: growDeps() }); } catch (err) { logFailure('growing the sequences')(err); }
  return noteSequenceStates({ isLive, tell: tellSequenceStop });
}

/**
 * C8: tell one stop — the notice in the Activity feed, then, when the sequence's chat exists and is not archived, one
 * assistant row holding a `sequence-stop` card. Answers the card's id, or null.
 */
export async function tellSequenceStop(view, stop) {
  // A growth stop (C15) says its one sentence; the others say what stopped and how many runs wait.
  const grown = isGrowStop(stop);
  // An ordinary stop of a growing sequence's planning run: no Skip (nothing to build without its plans).
  const planning = !grown && (view.members || []).some((m) => m.plans && m.position === stop.position);
  const text = grown ? growStopText(view) : '';
  // A new planning run is refused while the build workflow cannot take the plans or the planning workflow can no longer
  // leave them (retryMember): the card then offers only Cancel the rest. A failed read offers Plan again; its press is
  // checked again.
  const noRetry = (grown || planning) && view.grow
    ? Boolean(await planAgainRefusal(view.id, view.grow, growDeps()).catch(() => null)) : false;
  const head = endSentence(sequenceStopHead({ title: stop.title, reason: stop.reason, reviewReason: stop.reviewReason }));
  const message = grown ? text : planning ? head : `${head} ${sequenceStopLine(stop.waiting)}`;
  addNotification({ kind: 'sequence_stopped', severity: 'problem', ticketId: stop.ticketId || null, pipelineId: stop.run || null,
    projectDir: stop.projectDir || null, title: view.title, message });
  let cardId = null;
  const thread = view.askThreadId ? getThread(view.askThreadId) : null;
  if (thread && !thread.archivedAt) {
    cardId = newAskId('card');
    const card = { type: 'sequence-stop', sequenceId: view.id, position: stop.position, title: stop.title, reason: stop.reason,
      waiting: stop.waiting, alsoSkips: stop.alsoSkips || [],
      ...(stop.reason === 'stopped' && typeof stop.reviewReason === 'string' && stop.reviewReason ? { reviewReason: stop.reviewReason } : {}), ...(grown ? { text, grow: true } : {}), ...(planning ? { planning: true } : {}), ...(noRetry ? { noRetry: true } : {}) };
    const message = appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id: cardId, state: 'proposed', card }] });
    broadcast({ type: 'ask-message', threadId: thread.id, message, unread: true });
  }
  emitChanged('run-groups-changed', 'stopped');
  emitChanged('notifications-changed');
  return cardId;
}

/** D20: a stop notice is not sent to the destination that already gets the stop card — the channel chat the sequence's
 *  chat is bound to (or the chat that thread lives under). Never throws. */
export function sequenceNoticeSkip(notification, { plugin, channelId, chatId } = {}) {
  try {
    if (!notification || notification.kind !== 'sequence_stopped') return false;
    const s = sequenceOfTicket(notification.ticketId);
    const threadId = s ? readRunSequence(s.id)?.askThreadId : null;
    const conv = threadId ? conversationForThread(threadId) : null;
    if (!conv || conv.plugin !== plugin || conv.channelId !== channelId) return false;
    const to = String(chatId);
    return String(conv.chatId) === to || (conv.parentChatId != null && String(conv.parentChatId) === to);
  } catch { return false; }
}

/** Sequences between a verb's first read and its answer: a second press meets it. */
const sequencesBusy = new Set();
const VERB_KEYS = new Set(['askThreadId', 'askCardId']);

/** Every proposed `sequence-stop` card of sequence `id` in a chat. */
function openStopCards(threadId, id) {
  if (!threadId || !getThread(threadId)) return [];
  return listMessages(threadId).flatMap((m) => (m.blocks || []).filter((b) => b && b.kind === 'card' && b.state === 'proposed'
    && b.card && b.card.type === 'sequence-stop' && b.card.sequenceId === id));
}
const answerCard = (threadId, cardId, verb) => flipCard(threadId, cardId, { state: 'applied', card: { result: { verb, at: new Date().toISOString() } } });

/** C8: Retry, Skip and Cancel the rest — the group page posts `{}`, the stop card `{ askThreadId, askCardId }` — and, for a
 *  growth stop held for open plans, Build anyway (`build`, C15). */
async function answerStop(req, res, verb) {
  const id = String(req.params.id);
  if (!SEQUENCE_ID_RE.test(id) || !readRunSequence(id)) return res.status(404).json({ error: `No run sequence ${id}.` });
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  for (const k of Object.keys(b)) if (!VERB_KEYS.has(k)) return badRequest(res, `unknown field "${k}"`);
  const named = Object.hasOwn(b, 'askThreadId') || Object.hasOwn(b, 'askCardId');
  if (named && (!Object.hasOwn(b, 'askThreadId') || !Object.hasOwn(b, 'askCardId'))) return badRequest(res, 'askThreadId and askCardId must be provided together');
  if (named && (!isAskId(b.askThreadId) || !isAskId(b.askCardId))) return badRequest(res, 'invalid askThreadId or askCardId');
  if (sequencesBusy.has(id)) return res.status(409).json({ error: 'This run sequence is busy. Try again in a moment.' });
  sequencesBusy.add(id);
  try {
    const f = sequenceFacts(id, { isLive });
    const stop = f ? stopOf(f.members, { grow: f.grow }) : null;
    const actor = actorOf(req);
    const r = verb === 'retry' ? await retryMember(id, { actor, isLive, deps: growDeps(), resume: (pipelineId) => resumeRun(pipelineId, { by: actor }) })
      : verb === 'skip' ? skipMember(id, { actor, isLive })
        : verb === 'build' ? await buildAnyway(id, { isLive, deps: growDeps() }) : cancelSequenceRest(id, { actor });
    const threadId = f && f.seq.ask_thread_id;
    if (!r.ok) {
      if (named && r.error === SEQUENCE_REFUSALS.notStopped && openStopCards(b.askThreadId, id).some((c) => c.id === b.askCardId)) {
        answerCard(b.askThreadId, b.askCardId, 'none');
      }
      return res.status(409).json({ error: r.error });
    }
    if (stop && stop.ticketId) resolveNotifications({ ticketId: stop.ticketId, kinds: ['sequence_stopped'] });
    if (verb === 'cancel') sequencePrStep(id);   // Δ3: a done member waiting for the one PR learns it never opens
    for (const t of new Set([threadId, named ? b.askThreadId : null].filter(Boolean))) {
      for (const c of openStopCards(t, id)) answerCard(t, c.id, verb);
    }
    emitChanged('run-groups-changed', verb);
    emitChanged('schedules-changed', verb);
    emitChanged('notifications-changed');
    await tickAfter(verb, { note: noteSequenceStatesNow });   // the verb is applied: a failed tick never answers 500
    res.json({ ok: true, view: readRunSequence(id, { live: liveAskOf, isLive }) });
  } catch (err) {
    if (err instanceof ResumeError) return res.status(err.status).json(err.body);
    if (!res.headersSent) res.status(500).json({ error: err?.message || String(err) });
  } finally { sequencesBusy.delete(id); }
}

/** C5: a member's ticket is changed only from its sequence (Retry, Skip, Cancel the rest). */
export function sequenceTicketRefused(ticketId) {
  return !!sequenceOfTicket(ticketId);
}

export function register(app) {
app.post('/api/run-sequences', async (req, res) => {
  try {
    if (DRAIN.on) return res.status(503).json(DRAIN_REFUSAL);
    const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    if (cardDoor(b)) return await startFromCard(req, res, b);
    for (const k of Object.keys(b)) if (!DOOR_KEYS.has(k)) return badRequest(res, `unknown field "${k}"`);
    const shared = Object.fromEntries(SHARED_KEYS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
    const who = resolveIdentity(req);
    const r = await prepareRunSequence({ title: b.title, projectKey: b.projectKey, sourceBranch: b.sourceBranch, pr: b.pr,
      workflowId: b.workflowId, shared, members: b.members, plansFirst: b.plansFirst, actor: who.name, actorSource: who.source }, prepareDeps());
    if (!r.ok) return refuse(res, r);
    await created(res, createPreparedSequence(r.prepared));
  } catch (err) { if (!res.headersSent) res.status(500).json({ error: err?.message || String(err) }); }
});

app.get('/api/run-sequences/:id', (req, res) => {
  const id = String(req.params.id);
  const view = SEQUENCE_ID_RE.test(id) ? readRunSequence(id, { live: liveAskOf, isLive }) : null;
  if (!view) return res.status(404).json({ error: `No run sequence ${id}.` });
  res.json(view);
});

app.post('/api/run-sequences/:id/retry', (req, res) => answerStop(req, res, 'retry'));
app.post('/api/run-sequences/:id/skip', (req, res) => answerStop(req, res, 'skip'));
app.post('/api/run-sequences/:id/cancel', (req, res) => answerStop(req, res, 'cancel'));
app.post('/api/run-sequences/:id/build', (req, res) => answerStop(req, res, 'build'));
}
