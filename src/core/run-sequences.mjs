// src/core/run-sequences.mjs — run sequences (plan 04 C1, C3; README S16): a stored list of ordinary run requests, 2 to
// 20, for one Git project. Every member is a ticket, member 1 too: it is due now, and each later one waits for the ticket
// before it under the `hold` policy (scheduler.mjs TICKET_AFTER_POLICIES) and starts on its branch. A member is found
// from its own row, never only through its ticket (tickets are purged after 30 days), and its plan and files are staged
// under <worcaHome>/sequences/<id>/<position>/, removed when the sequence ends, never with a ticket (a retry needs them).
// Synchronous store; tx() from db.mjs (never nested). The pure states live in run-sequence-state.mjs, the checks and
// the staging in run-sequence-prepare.mjs, the one message and its three answers in run-sequence-verbs.mjs (04-3a); all
// are re-exported here, with onSequenceEvent. Nothing here knows which workflow wrote a plan. A sequence that grows (chat
// flow C15) starts with one member, its planning run, and carries a Grow in run_sequences.grow; run-sequence-grow.mjs adds
// one build run per plan when that run is done.
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { getDb, tx } from './db.mjs';
import { worcaHome } from './projects.mjs';
import { FIRED_UNKNOWN_LIVE_MS, createTicket, getTicket, predecessorState } from './scheduler.mjs';
import { memberStateOf, sequenceStateOf, skipClosure, stopOf, waitingAfter } from './run-sequence-state.mjs';

export { memberStateOf, sequenceSettled, sequenceStateOf, stopOf, skipClosure, waitingAfter } from './run-sequence-state.mjs';
export { prepareRunSequence } from './run-sequence-prepare.mjs';
export { stoppedSequences, noteSequenceStates, retryMember, skipMember, cancelRest, buildAnyway, sweepCanceledSequenceFiles, SEQUENCE_REFUSALS, planAgainRefusal } from './run-sequence-verbs.mjs';

export const SEQUENCE_ID_RE = /^seq_[0-9a-f]{12}$/;
export const SEQUENCE_LIMITS = Object.freeze({ min: 2, max: 20, title: 120, brief: 32000 });
/** A member's ticket is changed only from its sequence (D17): the Schedules routes, the chat and the CLI answer this. */
export const SEQUENCE_TICKET_REFUSAL = 'Part of a run sequence. Use Retry, Skip or Cancel the rest there.';

const iso = (ms = Date.now()) => new Date(ms).toISOString();
/** run_sequences.grow parsed (C15): the Grow object, or null for a plain sequence (or an unreadable value). */
export function parseGrow(v) {
  if (typeof v !== 'string' || !v) return null;
  try {
    const g = JSON.parse(v);
    return g && typeof g === 'object' && !Array.isArray(g) ? g : null;
  } catch { return null; }
}
/** The Grow a reader sees: its state and build workflow, and a stop's reason, text, count and open plans. */
const growView = (g) => (g ? { state: g.state, workflowId: g.workflowId,
  ...Object.fromEntries(['reason', 'text', 'plans', 'open'].filter((k) => g[k] !== undefined && g[k] !== null).map((k) => [k, g[k]])) } : null);
const parseList = (v) => {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
};

/** A new sequence id: 'seq_' + 12 hex (as createRunGroup mints its ids). */
export function newSequenceId() {
  return `seq_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

/** `<worcaHome>/sequences/<id>[/<position>]`. Throws on an id that is not a sequence id: it names a folder. */
export function sequenceFilesDir(id, position = null) {
  if (typeof id !== 'string' || !SEQUENCE_ID_RE.test(id)) throw new Error('sequenceFilesDir: the id must be seq_<12 hex>');
  const root = join(worcaHome(), 'sequences', id);
  if (position === null || position === undefined) return root;
  if (!Number.isInteger(position) || position < 1) throw new Error('sequenceFilesDir: position must be a positive integer');
  return join(root, String(position));
}

/** Remove a sequence's staged files: the whole folder (null), or those members' folders. Never throws. */
export function removeSequenceFiles(id, positions = null) {
  try {
    const dirs = positions === null ? [sequenceFilesDir(id)] : positions.map((p) => sequenceFilesDir(id, p));
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  } catch { /* best-effort: a bad id or a busy folder leaves it */ }
}

/**
 * Write a sequence and one ticket per member, in one transaction (C3). Member 1 is due now with the source branch;
 * member k > 1 waits after the ticket of k−1 under `hold`, from its branch, and names no source branch. No ticket
 * carries a card link: a card links one ticket (README S16). With `grow` (C15) the sequence starts with exactly one
 * member, its planning run, and its Grow is stored.
 * @returns {{ id: string, members: Array<{ position: number, ticketId: string }> }}
 */
export function createRunSequence({ id, title, projectKey, projectDir, sourceBranch, pr = {}, members, askThreadId = null, askCardId = null,
  actor = null, now = Date.now(), grow = null }) {
  if (typeof id !== 'string' || !SEQUENCE_ID_RE.test(id)) throw new Error('createRunSequence: the id must be seq_<12 hex>');
  if (grow) {
    if (!Array.isArray(members) || members.length !== 1) throw new Error('createRunSequence: a growing sequence starts with one member');
  } else if (!Array.isArray(members) || members.length < SEQUENCE_LIMITS.min || members.length > SEQUENCE_LIMITS.max) {
    throw new Error(`createRunSequence: ${SEQUENCE_LIMITS.min} to ${SEQUENCE_LIMITS.max} members`);
  }
  const db = getDb();
  const ts = iso(now);
  return tx(() => {
    db.prepare(`INSERT INTO run_sequences (id, title, project_key, project_dir, source_branch, pr_open, pr_mode, ask_thread_id, ask_card_id,
      created_by, created_at, updated_at, grow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, title, projectKey, projectDir, sourceBranch, pr.open || 'none', pr.mode || 'one', askThreadId, askCardId, actor, ts, ts,
        grow ? JSON.stringify(grow) : null);
    const insert = db.prepare(`INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id)
      VALUES (?, ?, ?, ?, ?, ?)`);
    const out = [];
    let before = null;
    members.forEach((m, i) => {
      const position = i + 1;
      const request = { ...(m.request || {}) };
      if (position === 1) request.sourceBranch = sourceBranch;
      else delete request.sourceBranch;
      const t = createTicket({ title: m.title, projectDir, request, createdBy: actor, now,
        ...(position === 1 ? { runAtMs: now } : { after: { kind: 'ticket', id: before }, afterPolicy: 'hold', sourceFromPrevious: true }) });
      insert.run(id, position, m.title, JSON.stringify(Array.isArray(m.dependsOn) ? m.dependsOn : []), JSON.stringify(request), t.id);
      out.push({ position, ticketId: t.id });
      before = t.id;
    });
    return { id, members: out };
  });
}

function pipelineRow(id) {
  return getDb().prepare(`SELECT id, status, resume_point, archived_at,
    CASE WHEN json_valid(outcome) THEN json_extract(outcome, '$.reviewStop.reason') END AS review_stop_reason
    FROM pipelines WHERE id = ?`).get(String(id)) || null;
}

/** A sequence's rows and each member's facts: its ticket, its run's row, its state and, while it waits, its gate. Shared
 *  with run-sequence-verbs.mjs, which acts on them. `grow` is the parsed Grow (C15, parsed once here); member 1 of a
 *  growing sequence, its planning run, carries `plans: true`. */
export function sequenceFacts(id, { live = () => null, isLive = () => false, now = Date.now() } = {}) {
  if (typeof id !== 'string' || !SEQUENCE_ID_RE.test(id)) return null;
  const db = getDb();
  const seq = db.prepare('SELECT * FROM run_sequences WHERE id = ?').get(id);
  if (!seq) return null;
  const rows = db.prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(id);
  // predecessorState asks isLive({ id, pipelineId }); a sequence's isLive takes one id (a run id or a pipeline id).
  const gateLive = (q) => isLive(q.pipelineId || q.id);
  const grow = parseGrow(seq.grow);
  const members = rows.map((m) => {
    const ticket = m.ticket_id ? getTicket(m.ticket_id) : null;
    const pid = m.pipeline_id || (ticket && ticket.pipelineId) || null;
    const row = pid ? pipelineRow(pid) : null;
    const state = memberStateOf({ skippedAt: m.skipped_at, canceledAt: seq.canceled_at, ticket, row, live, isLive, now, firedLiveMs: FIRED_UNKNOWN_LIVE_MS });
    const gate = state === 'waiting' && ticket && ticket.after
      ? predecessorState(ticket.after, { policy: ticket.after.policy, isLive: gateLive }).state : null;
    return { position: m.position, title: m.title, state, run: pid, archived: !!(row && row.archived_at), ticketId: m.ticket_id || null, gate,
      dependsOn: parseList(m.depends_on).filter(Number.isInteger), attempts: parseList(m.attempts), ticket,
      reviewReason: row && typeof row.review_stop_reason === 'string' ? row.review_stop_reason : '',
      ...(grow && m.position === 1 ? { plans: true } : {}) };
  });
  return { seq, members, grow };
}

/** SequenceView (C3): plan 02's GroupFacts with S16's keys. `live(id)` is the live slice of a run (`asking`);
 *  `isLive(id)` is true while a run still commits its work (a done member reads working until then). */
export function readRunSequence(id, { live = () => null, isLive = () => false, now = Date.now() } = {}) {
  const f = sequenceFacts(id, { live, isLive, now });
  return f ? sequenceViewOf(f) : null;
}

/** The SequenceView of sequenceFacts' answer. `done` and `total` count build runs (C15: a growing sequence's planning
 *  run is not one); `grow` is null for a plain sequence. */
export function sequenceViewOf({ seq, members, grow = parseGrow(seq.grow) }) {
  const stop = stopOf(members, { grow });
  const builds = members.filter((m) => !m.plans);
  return {
    id: seq.id, title: seq.title, state: sequenceStateOf(members, { canceledAt: seq.canceled_at, grow }),
    done: builds.filter((m) => m.state === 'done').length, total: builds.length,
    members: members.map((m) => ({ position: m.position, title: m.title, state: m.state, run: m.run, dependsOn: m.dependsOn, attempts: m.attempts.length,
      ...(m.plans ? { plans: true } : {}) })),
    pr: { open: seq.pr_open, mode: seq.pr_mode, url: seq.pr_url || null },
    sourceBranch: seq.source_branch, projectKey: seq.project_key, askThreadId: seq.ask_thread_id || null, askCardId: seq.ask_card_id || null,
    stop: stop ? { position: stop.position, title: stop.title, reason: stop.reason, ...(stop.by ? { by: stop.by, reviewReason: stop.reviewReason } : {}), waiting: waitingAfter(members, stop.position).length,
      alsoSkips: skipClosure(members, stop.position).map((p) => members.find((m) => m.position === p).title) } : null,
    canceledAt: seq.canceled_at || null, endedAt: seq.ended_at || null, createdAt: seq.created_at,
    grow: growView(grow),
  };
}

const sequenceListeners = new Set();

/** Subscribe to `{ type: 'stopped', id, position, reason, threadId, cardId }` and `{ type: 'ended', id, threadId }` (04-3a).
 *  @returns {() => void} dispose */
export function onSequenceEvent(fn) {
  sequenceListeners.add(fn);
  return () => { sequenceListeners.delete(fn); };
}

/** run-sequence-verbs.mjs tells the listeners; one that throws never stops the others. */
export function emitSequenceEvent(event) {
  for (const fn of [...sequenceListeners]) {
    try { fn(event); } catch { /* a listener bug never breaks the tick */ }
  }
}

/** Every sequence, newest first. */
export function listRunSequences() {
  return getDb().prepare('SELECT id FROM run_sequences ORDER BY created_at DESC, id').all()
    .map((r) => readRunSequence(r.id)).filter(Boolean);
}

/** The sequences a chat started (chat flow C10): the views of those whose ask_thread_id is `threadId`, newest first,
 *  read with the caller's live probes (`live`, `isLive`: as readRunSequence takes them). */
export function sequencesOfThread(threadId, { live = () => null, isLive = () => false } = {}) {
  if (typeof threadId !== 'string' || !threadId) return [];
  return getDb().prepare('SELECT id FROM run_sequences WHERE ask_thread_id = ? ORDER BY created_at DESC, id').all(threadId)
    .map((r) => readRunSequence(r.id, { live, isLive })).filter(Boolean);
}

/** For listRunGroups: each sequence's view plus its members' tickets and runs, in position order. */
export function sequenceGroupFacts({ live = () => null, isLive = () => false } = {}) {
  return getDb().prepare('SELECT id FROM run_sequences ORDER BY created_at, id').all().map((r) => {
    const f = sequenceFacts(r.id, { live, isLive });
    return f ? { view: sequenceViewOf(f), projectDir: f.seq.project_dir, members: f.members } : null;
  }).filter(Boolean);
}

/** The sequence a run is the CURRENT attempt of: by the member's own pipeline id, or through its current ticket. `total`
 *  counts build runs: a growing sequence's planning run (its member 1, C15) is not one. */
export function sequenceOfPipeline(pipelineId) {
  if (typeof pipelineId !== 'string' || !pipelineId) return null;
  const m = getDb().prepare(`SELECT m.sequence_id, m.position, s.title,
      (SELECT COUNT(*) FROM run_sequence_members x WHERE x.sequence_id = m.sequence_id AND (s.grow IS NULL OR x.position > 1)) AS total
    FROM run_sequence_members m JOIN run_sequences s ON s.id = m.sequence_id
    WHERE m.pipeline_id = ? OR (m.pipeline_id IS NULL AND m.ticket_id IN (SELECT id FROM scheduled_runs WHERE pipeline_id = ?))
    LIMIT 1`).get(pipelineId, pipelineId);
  return m ? { id: m.sequence_id, title: m.title, position: m.position, total: m.total } : null;
}

/** The one pull request of a sequence under "one pull request at the end" (C11), written once. @returns {boolean} written */
export function setSequencePrUrl(id, url, { now = Date.now() } = {}) {
  if (typeof id !== 'string' || !SEQUENCE_ID_RE.test(id) || typeof url !== 'string' || !url) return false;
  return getDb().prepare('UPDATE run_sequences SET pr_url = ?, updated_at = ? WHERE id = ? AND pr_url IS NULL').run(url, iso(now), id).changes > 0;
}

/** Who started a sequence and its project's folder: the one PR goes out as that person (C11). null for an unknown id. */
export function sequenceOwner(id) {
  if (typeof id !== 'string' || !SEQUENCE_ID_RE.test(id)) return null;
  const s = getDb().prepare('SELECT created_by, project_dir FROM run_sequences WHERE id = ?').get(id);
  return s ? { createdBy: s.created_by || null, projectDir: s.project_dir || null } : null;
}

/** The sequence a ticket is the CURRENT ticket of. */
export function sequenceOfTicket(ticketId) {
  if (typeof ticketId !== 'string' || !ticketId) return null;
  const m = getDb().prepare('SELECT sequence_id, position FROM run_sequence_members WHERE ticket_id = ?').get(ticketId);
  return m ? { id: m.sequence_id, position: m.position } : null;
}

/** A canceled sequence's member whose run is known: its run has its own copy of the files (createPipeline copies the
 *  extras before the run's first frame), so the member's folder goes. */
function dropCanceledFolder(sequenceId, position) {
  const s = getDb().prepare('SELECT canceled_at FROM run_sequences WHERE id = ?').get(sequenceId);
  if (s && s.canceled_at) removeSequenceFiles(sequenceId, [position]);
}

/** The run a member's ticket became, written once, as soon as it is known. */
export function noteMemberPipeline(ticketId, pipelineId) {
  if (typeof ticketId !== 'string' || !ticketId || typeof pipelineId !== 'string' || !pipelineId) return null;
  const db = getDb();
  const changed = db.prepare('UPDATE run_sequence_members SET pipeline_id = ? WHERE ticket_id = ? AND pipeline_id IS NULL').run(pipelineId, ticketId).changes;
  if (!changed) return null;
  const m = db.prepare(`SELECT m.sequence_id, m.position, s.ask_thread_id FROM run_sequence_members m JOIN run_sequences s ON s.id = m.sequence_id
    WHERE m.ticket_id = ?`).get(ticketId);
  if (!m) return null;
  dropCanceledFolder(m.sequence_id, m.position);
  return { id: m.sequence_id, position: m.position, askThreadId: m.ask_thread_id || null };
}

/** Every member whose ticket has a run and which has none of its own takes it (the scheduler's tick). */
export function reconcileMemberPipelines() {
  const rows = getDb().prepare(`SELECT m.ticket_id, t.pipeline_id FROM run_sequence_members m JOIN scheduled_runs t ON t.id = m.ticket_id
    WHERE m.pipeline_id IS NULL AND t.pipeline_id IS NOT NULL`).all();
  let n = 0;
  for (const r of rows) if (noteMemberPipeline(r.ticket_id, r.pipeline_id)) n++;
  return n;
}
