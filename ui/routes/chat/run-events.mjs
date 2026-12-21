// ui/routes/chat/run-events.mjs — what a chat does with the events of a run it follows (plan 06, S20, S21, S22, S27).
// No route: attachAskFollower (ui/server.mjs) hands every follower event here with the link it came from
// ({ threadId, runId, cardId, origin, quiet }). Every followed run's question is its own card (06-2; chat flow D16),
// also one that was already open when the follower attached (postOpenQuestion); a quiet follower (a pull request's fix
// run) posts none. Only `card` and `sequence` links wake the chat (06-3).
//
// The wake (06-3, C12): startRunEventTurn starts a short, quiet chat turn (turnOrigin 'run-event', capped limits, no
// MCP servers) when a run the chat started asks or ends, unless the Settings › Chat switch is off. It never
// rejects: it is called from synchronous sinks (the follower, a sequence listener) and the server has no
// unhandledRejection handler. The server's own consts (askDeferred, …) are read inside functions only: this module and
// ui/server.mjs import each other.
import {
  appendMessage as askAppendMessage, findRunLinksByPipeline as askFindRunLinksByPipeline,
  findRunQuestionCards as askFindRunQuestionCards, getMessage as askGetMessage, getRunLink as askGetRunLink,
  getThread as askGetThread, newAskId,
} from '../../../src/core/ask/store.mjs';
import {
  RUN_QUESTION_TYPE, questionOutcome, runQuestionHeading, runQuestionsAsCards, runStepLabel, youAnsweredText,
} from '../../../src/shared/run-question.mjs';
import {
  RUN_EVENT_LIMITS, RUN_EVENT_SLOT_WAIT_MS, runEventNotice, runEventText, wakeKey,
} from '../../../src/core/ask/run-events.mjs';
import { awayAnswersQuestion } from '../../../src/core/ask/away-deps.mjs';
import { chatScopeOf, withChatScope } from '../../../src/core/ask/scope.mjs';
import { ASK_LIMITS } from '../../../src/core/ask/limits.mjs';
import { conversationForThread } from '../../../src/core/chat/conversations.mjs';
import { budgetStatus } from '../../../src/core/cost-budget.mjs';
import { chatPrefs } from '../../../src/core/settings.mjs';
import { listRunArtifacts, readPipelineStateById, readPrState, readRunResultsById } from '../../../src/core/artifacts.mjs';
import { changedFileCount } from '../../../src/core/workspace-prs.mjs';
import { PLAN_INDEX_FILE, openPlansOf, readPlanIndex } from '../../../src/core/plan-index.mjs';
import { onSequenceEvent, readRunSequence } from '../../../src/core/run-sequences.mjs';
import { buildMembersOf, growStopText, isGrowStop } from '../../../src/shared/run-sequence-words.mjs';
import { stopperOf } from '../../../src/core/ask/follow.mjs';
import { markIfRunFromOutside } from '../../../src/core/ask/outside-runs.mjs';
import {
  askChatEngineGate, askCredentialGate, askDeferred, askEventPick, askInFlight, askSharedOwner, broadcast, chatActorReq,
  flipCard, liveRunEntry, postAskSystemNotice, startAskTurn,
} from '../../server.mjs';

/** Test seams: `seen(link, event)` is called first for every event (06-1 Δ5); `now()` is the clock of the hourly counts
 *  and the slot wait; `start`, when set, replaces startAskTurn (06-3 Δ11: a start that throws). */
export const _testing = { seen: null, now: () => Date.now(), start: null };

/** Whether a link's run questions are cards (C4; D16: every origin): the follower's waiting notice is then not posted.
 *  A quiet follower's are not: it posts neither card nor notice. */
export function carded(link) {
  return !!link && !link.quiet && runQuestionsAsCards({ origin: link.origin });
}

/** The follower's sink. 06-2: a run that asks posts its question card (C4). 06-3: it wakes the chat (C12; gateOf
 *  refuses every origin but `card` and `sequence`). */
export function runFollowerEvent(link, event, orch) {
  _testing.seen?.(link, event);
  if (!event) return;
  if (event.kind === 'asked' && carded(link)) {
    postQuestionCard(link.threadId, questionCardOf(link, event.question || {}, orch));
    // Δ3: one macrotask later. The harness emits `question` before it sets the pending question and arms Away mode,
    // all synchronously, so the away gate must read the run after that. Δ4: only a carded link.
    const ev = askedEvent(link, event.question || {}, orch);
    setImmediate(() => { startRunEventTurn(link.threadId, ev, { origin: link.origin }).catch(() => {}); });
  } else if (event.kind === 'ended' && link.origin === 'card') {
    startRunEventTurn(link.threadId, endedEvent(link, event, orch), { origin: 'card' }).catch(() => {});
  }
}

function snapshotOf(orch) {
  try { return (orch && typeof orch.getState === 'function' && orch.getState()) || {}; } catch { return {}; }
}

function runIdentity({ threadId, runId }, snap) {
  const pipelineId = (typeof snap.id === 'string' && snap.id) || askGetRunLink(threadId, runId)?.pipelineId || runId;
  return { pipelineId, runId, title: typeof snap.title === 'string' ? snap.title : '' };
}

/** C10's `asked` event: the question's heading and its lines (the questions' texts, else a form's title, else the heading). */
function askedEvent(link, q, orch) {
  const snap = snapshotOf(orch);
  const step = runStepLabel(snap.stepper, q.nodeId, typeof q.agent === 'string' ? q.agent : '');
  const heading = runQuestionHeading(q, step);
  const asked = (Array.isArray(q.questions) ? q.questions : []).map((x) => (x && typeof x.question === 'string' ? x.question : '')).filter(Boolean);
  const lines = asked.length ? asked : [q.kind === 'form' && q.title ? String(q.title) : heading];
  return { kind: 'asked', ...runIdentity(link, snap), question: { id: String(q.id ?? ''), kind: typeof q.kind === 'string' ? q.kind : 'question', heading, lines } };
}

function endedEvent(link, event, orch) {
  return { kind: 'ended', ...runIdentity(link, snapshotOf(orch)), status: event.status, by: event.by,
    ...(typeof event.message === 'string' ? { message: event.message } : {}) };
}

// ---- the wake (C12) ---------------------------------------------------------------------------------------------

const HOUR_MS = 3_600_000;
const waiting = new Map();        // wakeKey → { threadId, origin, event, since }: one wake waits per chat and run or sequence
const slots = [];                 // { key, w }: starters refused 429, oldest first (C12 step 6)
const starts = new Map();         // 'run:<id>' | 'seq:<id>' | 'chat:<threadId>' → start times within the hour (C12 step 7)
let draining = false;

const ownerKey = (event) => (event.kind === 'sequence-stopped' || event.kind === 'sequence-ended' ? `seq:${event.sequenceId}` : `run:${event.pipelineId}`);
// m5: a key with no start within the hour is dropped when read, so the Map holds only the last hour's runs and chats.
const recent = (k) => {
  const r = (starts.get(k) || []).filter((t) => _testing.now() - t < HOUR_MS);
  if (!r.length) starts.delete(k);
  return r;
};

function overRate(threadId, event) {
  return recent(ownerKey(event)).length >= RUN_EVENT_LIMITS.perRunPerHour || recent(`chat:${threadId}`).length >= RUN_EVENT_LIMITS.perChatPerHour;
}

function noteStart(threadId, event) {
  for (const k of [ownerKey(event), `chat:${threadId}`]) starts.set(k, [...recent(k), _testing.now()]);
}

/** C12 step 1: the first gate that fails names why; null = wake. Synchronous, posts nothing. */
function gateOf(threadId, event, origin) {
  if (chatPrefs().replyToRuns === false) return 'setting';
  if (origin !== 'card' && origin !== 'sequence') return 'origin';
  if (budgetStatus().blocked) return 'budget';
  const thread = askGetThread(threadId);
  if (!thread || thread.archivedAt) return 'archived';
  if (conversationForThread(threadId)) return 'channel';
  if (event.kind === 'asked') {
    if (event.question && event.question.kind === 'recovery') return 'recovery';
    const entry = liveRunEntry(event.runId) || liveRunEntry(event.pipelineId);
    if (entry && awayAnswersQuestion(entry)) return 'away';
  } else if (event.kind === 'ended') {
    if (origin === 'sequence') return 'member';
    if (event.status === 'stopped' && event.by === 'person') return 'person';
  } else if (event.kind === 'sequence-stopped') {
    if (event.reason === 'stopped' && event.by === 'person') return 'person';
  } else if (event.kind === 'sequence-ended') {
    if (readRunSequence(event.sequenceId)?.state !== 'done') return 'canceled';
  }
  if (overRate(threadId, event)) return 'rate';
  return null;
}

/** "Chat could not reply to an event: …", then the result every caller (and drainAskDeferred) reads as said (Δ5). */
function failed(threadId, error) {
  postAskSystemNotice(threadId, `Chat could not reply to an event: ${error || 'unknown error'}`);
  return { skipped: true };
}

function defer(threadId, starter) {
  const deferred = askDeferred;
  if (!deferred.has(threadId)) deferred.set(threadId, []);
  deferred.get(threadId).push(starter);
}

/** Put a starter refused 429 on the slot list (at the front when it was the oldest), its event waiting under its key. */
function park(key, w, { front = false } = {}) {
  if (waiting.has(key) && waiting.get(key) !== w) return;   // a newer wake of the same key already waits: it says it
  waiting.set(key, w);
  if (w.since == null) w.since = _testing.now();
  if (!slots.some((x) => x.w === w)) slots[front ? 'unshift' : 'push']({ key, w });
}

/**
 * Wake the chat `threadId` for a run's or a sequence's event (C12). Resolves `{ skipped: <why> }` when a gate refuses
 * (nothing posted), `{ coalesced: true }` when a wake of the same run already waits (its event is replaced),
 * `{ deferred: true }` while the chat replies, else what the starter resolved. Never rejects (Δ11).
 */
export async function startRunEventTurn(threadId, event, { origin } = {}) {
  try {
    const why = gateOf(threadId, event, origin);
    if (why) {
      if (why === 'rate') console.warn(`[worca-ui] chat ${threadId}: a run event did not wake it (at most ${RUN_EVENT_LIMITS.perRunPerHour} replies per run and ${RUN_EVENT_LIMITS.perChatPerHour} per chat an hour)`);
      return { skipped: why };
    }
    const key = wakeKey(threadId, event);
    const held = waiting.get(key);
    if (held) { held.event = event; return { coalesced: true }; }
    const w = { threadId, origin, event, since: null };
    waiting.set(key, w);
    const starter = starterOf(key, w);
    if (askInFlight(threadId)) { defer(threadId, starter); return { deferred: true }; }
    return await starter();
  } catch (e) {
    try { return failed(threadId, e && e.message ? e.message : String(e)); } catch { return { skipped: true }; }
  }
}

/** The starter of one waiting wake: a 429 parks it on the slot list. */
const starterOf = (key, w) => async () => {
  const r = await runStarter(key, w);
  if (r.full) park(key, w);
  return r;
};

/**
 * The chat started a turn while the starter awaited (another wake, a person's message): wait for it again. A newer wake
 * of the same key already waits and says it. `ok` on purpose: drainAskDeferred stops at an ok result (the turn that is
 * running drains again when it ends), where a skipped one would pull this starter straight back while the chat is busy.
 */
function redefer(key, w) {
  if (waiting.has(key) && waiting.get(key) !== w) return { skipped: true };
  waiting.set(key, w);
  defer(w.threadId, starterOf(key, w));
  return { ok: true, deferred: true };
}

/** The question an `asked` event names is still the run's open question. */
function questionOpen(event) {
  const open = (liveRunEntry(event.runId) || liveRunEntry(event.pipelineId))?.pendingQuestion;
  return !!open && String(open.id ?? '') === String(event.question?.id ?? '');
}

/** C12 step 4: the starter. Takes the latest event of its key, checks the gates again, then the engine, the model and
 *  the credential, and starts the turn. Resolves `{ ok: true, … }` or `{ skipped: true }` (`full` on a 429); never throws. */
async function runStarter(key, w) {
  const { threadId, origin } = w;
  try {
    if (waiting.get(key) === w) waiting.delete(key);
    const { event } = w;
    // Before the awaits too: a gate already shut posts nothing (no model, engine or credential notice).
    if (gateOf(threadId, event, origin)) return { skipped: true };
    if (event.kind === 'asked' && !questionOpen(event)) return { skipped: true };   // answered meanwhile
    const thread = askGetThread(threadId);
    if (!thread) return { skipped: true };
    const engine = askChatEngineGate(threadId, thread);
    if (engine) return failed(threadId, engine.error);
    const mv = await askEventPick(threadId, thread);
    if (!mv) return failed(threadId, 'no model available');
    const { model } = mv;
    const credential = askSharedOwner(thread) ? await askCredentialGate(chatActorReq(thread.createdBy), model) : null;
    if (credential) return failed(threadId, credential.error);
    const facts = event.kind === 'ended' ? await endFacts(event.pipelineId) : {};
    // M1: after the last await, with none before start(): the switch or the archive may have changed, the
    // question may have been answered, and another turn may have started in this chat meanwhile.
    if (gateOf(threadId, event, origin)) return { skipped: true };
    if (event.kind === 'asked' && !questionOpen(event)) return { skipped: true };
    if (askInFlight(threadId)) return redefer(key, w);
    const t = askGetThread(threadId) || thread;
    const timeZone = t.context && typeof t.context.timeZone === 'string' ? t.context.timeZone : null;
    const ctx = withChatScope(timeZone ? { timeZone } : {}, chatScopeOf(t.context));
    const start = _testing.start || startAskTurn;
    // C2: a run from outside wakes the chat with its words: the chat counts as having read them (docs/chat.md).
    if (typeof event.pipelineId === 'string') markIfRunFromOutside(threadId, event.pipelineId);
    const r = await start({ threadId, thread: t, ctx, model, effort: mv.effort, text: runEventText(event, facts),
      synthetic: { notice: runEventNotice(event), quiet: true, event: 'run' }, turnOrigin: 'run-event', limitsCap: RUN_EVENT_LIMITS, noMcp: true });
    if (r && r.ok) {
      onReplyEnd(threadId, r);   // Δ5: before any other await, a fast turn could end first
      noteStart(threadId, event);
      return { ok: true, assistantMessageId: r.assistantMessageId };
    }
    if (r && r.status === 429) return { skipped: true, full: true };
    if (r && r.status === 409 && r.error === 'turn in flight') return redefer(key, w);   // a backstop of the check above
    // 'engine-changed' cannot come from here: `t` is the thread start() compares with.
    if (r && (r.status === 403 || r.status === 409)) return { skipped: true };
    return failed(threadId, r && r.error);
  } catch (e) {
    try { return failed(threadId, e && e.message ? e.message : String(e)); } catch { return { skipped: true }; }
  }
}

/** C12 step 5: when the turn ends with text, one more ask-message frame of the reply marks the chat unread. */
function onReplyEnd(threadId, r) {
  const turn = r.job && r.job.turn;
  if (!turn || typeof turn.once !== 'function') return;
  turn.once('done', () => {
    try {
      const message = askGetMessage(r.assistantMessageId);
      if (message && typeof message.text === 'string' && message.text.trim()) broadcast({ type: 'ask-message', threadId, message, unread: true });
    } catch { /* thread deleted meanwhile */ }
  });
}

/** C10's facts of an ended run, read when its turn starts: the result file, the plan index's open plans, the files; chat
 *  flow C17: its pull request (only once stored) and its change (results.json's summary). A read that fails gives null,
 *  and runEventText leaves that line out. */
async function endFacts(pipelineId) {
  let rows = [];
  try { rows = await listRunArtifacts(pipelineId, { browsableOnly: true }); } catch { rows = []; }
  const newest = [...(Array.isArray(rows) ? rows : [])].reverse();
  const result = newest.find((a) => a && a.kind === 'result');
  const resultFile = result ? result.relPath : null;
  let openPlans = [];
  if (resultFile === PLAN_INDEX_FILE) {
    try {
      const index = await readPlanIndex(pipelineId);
      if (index.ok) openPlans = openPlansOf(index).map((p) => p.title);
    } catch { openPlans = []; }
  }
  let pr = null;
  try {
    const stored = readPrState(pipelineId);
    if (stored && stored.url) pr = { url: stored.url, state: stored.state };
  } catch { pr = null; }
  let change = null;
  try {
    const results = await readRunResultsById(pipelineId);
    const summary = results && results.summary && typeof results.summary === 'object' ? results.summary : null;
    if (summary) change = { added: summary.linesAdded, removed: summary.linesRemoved, files: changedFileCount(summary) };
  } catch { change = null; }
  return { resultFile, planIndex: resultFile === PLAN_INDEX_FILE, openPlans, widgets: true,
    files: newest.map((a) => ({ relPath: a.relPath, kind: a.kind })), more: 0, pr, change };
}

/**
 * C12 step 6: a chat turn ended (settleJob, after its own drain). Runs the oldest starters refused 429, through
 * askDeferred when their chat replies, and stops at the first that is refused again. A starter that waited longer than
 * RUN_EVENT_SLOT_WAIT_MS says so and is dropped. Never throws.
 */
export function runEventsSlotFreed() {
  if (draining || !slots.length) return;
  draining = true;
  (async () => {
    while (slots.length) {
      const s = slots.shift();
      if (_testing.now() - s.w.since > RUN_EVENT_SLOT_WAIT_MS) {
        if (waiting.get(s.key) === s.w) waiting.delete(s.key);
        failed(s.w.threadId, `at most ${ASK_LIMITS.turnsGlobal} turns may run at once`);
        continue;
      }
      if (askInFlight(s.w.threadId)) {
        defer(s.w.threadId, starterOf(s.key, s.w));
        continue;
      }
      const r = await runStarter(s.key, s.w);
      if (r.full) { park(s.key, s.w, { front: true }); break; }
    }
  })().catch(() => {}).finally(() => { draining = false; });
}

// ---- a sequence's stop and end (C18, 06-4) -------------------------------------------------------------------------

let listening = null;   // the one subscription's dispose (Δ3: bootMaintenance runs in many tests, and once per boot)

/**
 * Subscribe once to the sequences' `stopped` and `ended` events (onSequenceEvent, 04-3a); a second call adds no
 * listener and answers the same dispose. Each event wakes the chat that started the sequence at most once (C12 gates
 * and coalesces). The listener runs in emitSequenceEvent's plain try, so a wake never rejects (06-3 Δ11).
 * @returns {() => void} dispose
 */
export function startRunEventListeners() {
  if (listening) return listening;
  const off = onSequenceEvent((evt) => {
    if (!evt) return;
    if (evt.type === 'stopped') wakeSequenceStop(evt).catch(() => {});
    else if (evt.type === 'ended') wakeSequenceEnd(evt).catch(() => {});
  });
  const dispose = () => { off(); if (listening === dispose) listening = null; };
  listening = dispose;
  return dispose;
}

/** Who stopped a member's run (Δ4): the live run's recorded stop (the harness's state, else the entry the stop route
 *  marks), else the stored state; stopperOf answers `person` when nobody is known (after a restart: no wake, D7). */
function memberStopper(run) {
  const live = run ? liveRunEntry(run) : null;
  if (live?.orch?.state?.reviewStop) return 'worca';
  const by = live?.orch?.state?.lastAction?.by ?? live?.lastAction?.by;
  if (by != null) return stopperOf(by);
  let stored = null;
  try { stored = run ? readPipelineStateById(run) : null; } catch { stored = null; }
  if (stored?.reviewStop) return 'worca';
  return stopperOf(stored?.lastAction?.by);
}

/**
 * `{ type: 'stopped', id, position, reason, threadId, cardId }` → one `sequence-stopped` wake (C18). Nothing (null)
 * when the sequence has no chat or is gone. `memberTitle` and `waiting` come from the view's stop when it is the
 * event's member (Δ1), else from the member at `position` and the later members still waiting. A growing sequence (chat
 * flow C15) counts build runs: `position` is the member's among them; a stop of its planning run says `planning`, and a
 * growth stop `grow` with its sentence as `text`. Never rejects.
 */
export async function wakeSequenceStop(evt) {
  try {
    if (!evt || !evt.threadId) return null;
    const view = readRunSequence(evt.id);
    if (!view) return null;
    const member = view.members.find((m) => m.position === evt.position) || null;
    const own = view.stop && view.stop.position === evt.position ? view.stop : null;
    const memberTitle = own ? own.title : (member ? member.title : '');
    const waiting = own ? own.waiting : view.members.filter((m) => m.position > evt.position && m.state === 'waiting').length;
    const by = evt.reason === 'stopped' ? memberStopper(member && member.run) : 'worca';
    const grown = isGrowStop({ reason: evt.reason });
    const planning = !!(member && member.plans);
    const position = view.grow ? Math.max(evt.position - 1, 0) : evt.position;
    return await startRunEventTurn(evt.threadId, { kind: 'sequence-stopped', sequenceId: view.id, title: view.title, position,
      total: view.total, memberTitle, reason: evt.reason, waiting, by,
      ...(own && own.reviewReason ? { reviewReason: own.reviewReason } : {}),
      ...(planning ? { planning: true } : {}), ...(grown ? { grow: true, text: growStopText(view) } : {}) }, { origin: 'sequence' });
  } catch { return { skipped: true }; }
}

/**
 * `{ type: 'ended', id, threadId }` → one `sequence-ended` wake (C18), its counts from the members (a growing sequence's
 * build runs, C15). Nothing (null) when the sequence has no chat or is gone; a sequence that is not done (canceled) is
 * refused by C12's gate. Never rejects.
 */
export async function wakeSequenceEnd(evt) {
  try {
    if (!evt || !evt.threadId) return null;
    const view = readRunSequence(evt.id);
    if (!view) return null;
    const builds = buildMembersOf(view);
    const count = (state) => builds.filter((m) => m.state === state).length;
    return await startRunEventTurn(evt.threadId, { kind: 'sequence-ended', sequenceId: view.id, title: view.title, total: builds.length,
      done: count('done'), skipped: count('skipped') }, { origin: 'sequence' });
  } catch { return { skipped: true }; }
}

/** The `run-question` card of question `q` (C4), for the link `{ threadId, runId }`. */
function questionCardOf({ threadId, runId }, q, orch) {
  const snap = snapshotOf(orch);
  const step = runStepLabel(snap.stepper, q.nodeId, typeof q.agent === 'string' ? q.agent : '');
  const run = (typeof snap.id === 'string' && snap.id) || askGetRunLink(threadId, runId)?.pipelineId || null;
  return { type: RUN_QUESTION_TYPE, run, runId, questionId: String(q.id ?? ''), step,
    questionKind: typeof q.kind === 'string' ? q.kind : 'question', summary: runQuestionHeading(q, step) };
}

/**
 * Chat flow D16: a follower attached to a run that already asks (track_run, a feature's run, a stop, a resume) never
 * sees that question's event, which went out before. So the open question gets its card now, once: only when the link
 * gets cards (not a quiet follower) and the chat holds no open card for it. Never throws: the attach goes on.
 */
export function postOpenQuestion(link, orch) {
  try {
    if (!carded(link)) return;
    const q = liveRunEntry(link.runId)?.pendingQuestion;
    if (!q) return;
    const card = questionCardOf(link, q, orch);
    if (!card.run) return;   // no pipeline to find its card by: neither the check below nor C7's flip could
    if (askFindRunQuestionCards(card.run, card.questionId).some((c) => c.threadId === link.threadId && c.block.state === 'proposed')) return;
    postQuestionCard(link.threadId, card);
  } catch { /* a chat write never breaks the attach */ }
}

/** One assistant row holding the question's card, broadcast as unread (C4). */
function postQuestionCard(threadId, card) {
  try {
    const message = askAppendMessage(threadId, { role: 'assistant', text: '', status: 'done',
      blocks: [{ kind: 'card', id: newAskId('card'), state: 'proposed', card }] });
    broadcast({ type: 'ask-message', threadId, message, unread: true });
  } catch { /* thread deleted mid-run */ }
}

/** A run's question went away (C7): its open cards flip to answered (by you or elsewhere) or closed, and an answer by
 *  the chat's owner leaves the line "You answered" (C6). Called once by resolvePending when it cleared a question;
 *  never throws, and a deleted chat is skipped. */
export function runQuestionResolved(entry, pq, { reason, by = null, payload = null } = {}) {
  try {
    const pipelineId = entry && entry.pipelineId;
    if (!pipelineId || !pq) return;
    const threads = new Set(askFindRunLinksByPipeline(pipelineId)
      .filter((l) => runQuestionsAsCards({ origin: l.origin })).map((l) => l.threadId));
    if (!threads.size) return;
    for (const { threadId, block } of askFindRunQuestionCards(pipelineId, pq.id)) {
      if (!threads.has(threadId) || block.state !== 'proposed') continue;
      try {
        const thread = askGetThread(threadId);
        if (!thread) continue;
        const mine = reason === 'answered' && (!askSharedOwner(thread) || by === thread.createdBy);
        const out = questionOutcome(reason, { mine });
        flipCard(threadId, block.id, { state: out.state, card: out.state === 'answered' ? { by: out.by } : { reason: out.reason } });
        if (out.by === 'you') {
          const text = youAnsweredText(pq, payload, block.card.step || '');
          const message = askAppendMessage(threadId, { role: 'system', text: `You answered: ${text}`,
            blocks: [{ kind: 'notice', lead: 'You answered', text }] });
          broadcast({ type: 'ask-message', threadId, message });
        }
      } catch { /* chat deleted meanwhile */ }
    }
  } catch { /* never breaks the run's resolution */ }
}
