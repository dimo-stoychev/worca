// src/core/run-sequence-state.mjs — a run sequence's states (plan 04 C3, README S16). No I/O: the store reads the
// rows and hands them in. States are derived, never stored.

import { reviewReasonText } from '../shared/reviewer-stop-words.mjs';

const ACTIVE_RUN = new Set(['created', 'starting', 'running', 'pausing']);
const SETTLED = new Set(['done', 'skipped']);
/** A growing sequence's growth states that stop it once its members are settled (chat flow C15). */
const GROW_STOPS = new Set(['held', 'failed']);

const hasResumePoint = (row) => row.resume_point != null || row.resumePoint != null;
const gateState = (gate) => (gate && typeof gate === 'object' ? gate.state : gate) || null;
const byPosition = (members) => [...members].sort((a, b) => a.position - b.position);

/**
 * One member's state, first match wins (C3's table). `row` is the member's pipeline row (`{ id, status, resume_point }`),
 * `ticket` its current ticket, `live(id)` the live slice of a run (`asking`), `isLive(id)` true while a run still commits
 * its work (or, for a fired ticket with no row yet, while its run id is live). A ticket that fired and never got a row is
 * working only while its run is live or within `firedLiveMs` of its last change (the scheduler's FIRED_UNKNOWN_LIVE_MS):
 * past that it could not start (M5: the harness threw before createPipeline, or the server went down between the fire
 * and the first state), so the line stops instead of reading working forever. `gate` is used by stopOf only.
 * @returns {'skipped'|'canceled'|'working'|'done'|'failed'|'stopped'|'paused'|'needs-you'|'waiting'}
 */
export function memberStateOf({ skippedAt = null, canceledAt = null, ticket = null, row = null, live = () => null, isLive = () => false,
  now = Date.now(), firedLiveMs = 3 * 60_000 } = {}) {
  if (skippedAt) return 'skipped';
  if (!row && canceledAt) return 'canceled';
  if (row) {
    const s = String(row.status || '');
    if (s === 'done') return isLive(row.id) ? 'working' : 'done';
    if (s === 'error' || (s === 'interrupted' && !hasResumePoint(row))) return 'failed';
    if (s === 'stopped') return 'stopped';
    if (s === 'paused' || s === 'interrupted') return 'paused';
    if (ACTIVE_RUN.has(s)) {
      const l = live(row.id);
      return l && l.asking ? 'needs-you' : 'working';
    }
    return 'working';   // an unknown status: keep the line as it is rather than guess a stop
  }
  if (!ticket) return 'failed';
  if (ticket.status === 'scheduled' || ticket.status === 'firing') return 'waiting';
  if (ticket.status === 'fired') {
    const since = Date.parse(ticket.updatedAt);
    return isLive(ticket.id) || !Number.isFinite(since) || now - since < firedLiveMs ? 'working' : 'failed';
  }
  return 'failed';   // failed, missed, skipped, or canceled while the sequence is not: it could not start
}

/**
 * The stop: the first member that is neither done nor skipped, when it failed, was stopped, or could not start (no run,
 * or waiting behind a run before it that is bad or gone). Members are `{ position, title, state, run, ticketId, gate }`.
 * A growing sequence (chat flow C15, `grow` = its parsed Grow) whose members are all settled stops at member 1, its
 * planning run, while its growth is `held` or `failed`: the reason is the growth's, the ticket member 1's own.
 * @returns {{ position: number, title: string, reason: 'failed'|'stopped'|'not-started'|'open-plans'|'no-plans'|'too-many'|'refused',
 *   ticketId: string|null, by?: 'reviewer', reviewReason?: string }|null}
 */
export function stopOf(members, { grow = null } = {}) {
  const sorted = byPosition(members || []);
  const first = sorted.find((m) => !SETTLED.has(m.state));
  if (!first) {
    if (!grow || !GROW_STOPS.has(grow.state) || !sorted.length) return null;
    return { position: sorted[0].position, title: sorted[0].title, reason: grow.reason || 'refused', ticketId: sorted[0].ticketId || null };
  }
  const at = (reason) => ({ position: first.position, title: first.title, reason, ticketId: first.ticketId || null });
  if (first.state === 'stopped') {
    // A reviewer's stop also says who and why; `reason` stays 'stopped' (verbs branch on it).
    return reviewReasonText(first.reviewReason)
      ? { ...at('stopped'), by: 'reviewer', reviewReason: first.reviewReason } : at('stopped');
  }
  if (first.state === 'failed') return at(first.run ? 'failed' : 'not-started');
  if (first.state === 'waiting' && ['bad', 'gone'].includes(gateState(first.gate))) return at('not-started');
  return null;
}

/** The sequence's state (S6 words): canceled, stopped, done, needs-you, working, else waiting. A growing sequence whose
 *  members are settled while its growth is pending reads working, never done (C15). */
export function sequenceStateOf(members, { canceledAt = null, grow = null } = {}) {
  const ms = members || [];
  if (canceledAt) return 'canceled';
  if (stopOf(ms, { grow })) return 'stopped';
  if (ms.length && ms.every((m) => SETTLED.has(m.state))) return grow && grow.state === 'pending' ? 'working' : 'done';
  if (ms.some((m) => m.state === 'needs-you' || m.state === 'paused')) return 'needs-you';
  if (ms.some((m) => m.state === 'working')) return 'working';
  return 'waiting';
}

/** Every member done or skipped, and nothing left to grow (C15): what "this run sequence is done" means to an answer. */
export function sequenceSettled(members, grow = null) {
  const ms = members || [];
  return ms.length > 0 && ms.every((m) => SETTLED.has(m.state)) && (!grow || grow.state === 'done');
}

/** The positions Skip on `position` also skips: every later member that builds on it, directly or through another. */
export function skipClosure(members, position) {
  const gone = new Set([position]);
  const out = [];
  for (const m of byPosition(members || [])) {
    if (m.position <= position) continue;
    if ((Array.isArray(m.dependsOn) ? m.dependsOn : []).some((j) => gone.has(j))) { gone.add(m.position); out.push(m.position); }
  }
  return out;
}

/** The members after `position` that still wait their turn: neither skipped nor canceled. */
export function waitingAfter(members, position) {
  return byPosition(members || []).filter((m) => m.position > position && m.state !== 'skipped' && m.state !== 'canceled');
}
