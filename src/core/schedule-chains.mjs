// src/core/schedule-chains.mjs — the two row actions the Schedules page gives a PLAIN "run after" chain (a run
// sequence has its own: POST /api/run-sequences/:id/skip and /cancel). A plain chain that stopped (a run ended badly,
// the scheduler's missAfter cascade marked every member after it missed) leaves `runChains()`; these find it again
// through `runChains({ stoppedOnly: true })`.
//   cancelWaitingMembers  "Cancel the N that wait": every member still scheduled or missed is canceled.
//   startChainAnyway      "Start run N anyway": N runs now; only once it did, the missed members after N wait again.
// A member of a run sequence is never touched here: its ticket changes only from its sequence (C5). A row that touches
// a sequence still going is refused whole; a FINISHED sequence's members are left as they are and the rest is acted on.
import { SEQUENCE_TICKET_REFUSAL, readRunSequence, sequenceOfTicket } from './run-sequences.mjs';
import { cancelTicket, getTicket, runChains, updateTicket } from './scheduler.mjs';

const GONE = 'That row of runs is gone. Reload the page.';
const NOTHING_MISSED = 'Nothing in this row is waiting to start.';
const WAITING = new Set(['scheduled', 'missed']);
/** Run-now's answer statuses that mean run N is starting (or still about to): only then do the members after it wait again. */
const STARTING = new Set(['fired', 'firing', 'scheduled']);
/** A sequence with nothing left to do (run-sequence-state.mjs sequenceStateOf). */
const SEQUENCE_FINISHED = new Set(['done', 'canceled']);

/** The chain `chainId` among the open (and kept done) chains, then among the stopped ones; null when gone. */
function findChain(chainId, isLive) {
  const id = String(chainId);
  return runChains({ isLive, keepDone: true }).find((c) => c.id === id)
    || runChains({ isLive, stoppedOnly: true }).find((c) => c.id === id)
    || null;
}

/** Each member with its ticket read whole (null for a run-only member), in the chain's order. */
function memberRows(chain) {
  return chain.members.map((m) => ({ m, t: m.ticketId ? getTicket(m.ticketId) : null }));
}

/** A member's ticket that belongs to a run sequence: held after its predecessor, or listed in a sequence. */
const inSequence = (t) => !!t && ((t.after && t.after.policy === 'hold') || !!sequenceOfTicket(t.id));

/** A row that touches a run sequence still going: a member of a sequence that is not done or canceled, or a held
 *  ticket no sequence lists (an older try of a member) that still waits. Such a row is answered from its sequence
 *  (Retry, Skip, Cancel the rest). */
function sequenceOwned(rows, isLive) {
  const seqLive = (id) => !!(isLive && isLive({ id, pipelineId: id }));
  const states = new Map();
  return rows.some(({ t }) => {
    if (!t) return false;
    const seq = sequenceOfTicket(t.id);
    if (!seq) return !!(t.after && t.after.policy === 'hold' && (WAITING.has(t.status) || t.status === 'firing'));
    if (!states.has(seq.id)) { const v = readRunSequence(seq.id, { isLive: seqLive }); states.set(seq.id, v ? v.state : null); }
    return !SEQUENCE_FINISHED.has(states.get(seq.id));
  });
}

/** The words for a count the confirm named that is no longer the count that waits. */
function changedCount(now, named) {
  return `This row changed: ${now} ${now === 1 ? 'run waits' : 'runs wait'} now, not ${named}. Nothing was canceled.`;
}

/**
 * "Cancel the N that wait": cancel every member whose ticket is scheduled or missed; done and started ones stay, and so
 * does a finished sequence's member. `expect` is the N the person confirmed: when another count waits now (a run was
 * added or started since), nothing is canceled and the answer is 409. `tickets` are the canceled tickets, read whole,
 * so the route can give a Chat card that scheduled one back its Start (as the single DELETE does).
 * @returns {{ canceled: number, tickets: object[] } | { status: number, error: string }}
 */
export function cancelWaitingMembers(chainId, { by, now = Date.now(), isLive = null, expect = null } = {}) {
  const chain = findChain(chainId, isLive);
  if (!chain) return { status: 404, error: GONE };
  const rows = memberRows(chain);
  if (sequenceOwned(rows, isLive)) return { status: 409, error: SEQUENCE_TICKET_REFUSAL };
  const waiting = rows.map(({ t }) => t).filter((t) => t && WAITING.has(t.status) && !inSequence(t));
  if (expect != null && waiting.length !== expect) return { status: 409, error: changedCount(waiting.length, expect) };
  const tickets = [];
  for (const t of waiting) {
    const c = cancelTicket(t.id, { by, now });
    if (c) tickets.push(c);
  }
  return { canceled: tickets.length, tickets };
}

/** The positions (0-based) of every member that runs after member `n`, directly or through others (`after` is 1-based),
 *  as far as `through(i)` holds: a member it refuses (canceled, done, failed) ends that branch of the walk. */
function successorsOf(members, n, through) {
  const out = new Set([n]);
  // runChains lists a member after the one it runs after, so one pass in order finds every descendant.
  for (let i = n + 1; i < members.length; i++) {
    const p = members[i].after;
    if (p && out.has(p - 1) && through(i)) out.add(i);
  }
  out.delete(n);
  return out;
}

/**
 * "Start run N anyway": N is the chain's first member whose ticket was missed and that no finished sequence owns (a
 * stopped chain always has one; an open chain with none answers 409). `runNow(N's ticket id)` is asked FIRST and its
 * answer is the answer: the route passes run-now's verb, which records `by`/`bySource` as the clicker, and refuses
 * (409, nothing written) a run whose source is a run that never ran. Only when N is starting (200 with `fired`, or
 * `firing`/`scheduled` still about to; never `failed` or `skipped`) is each missed member after N, on N's own branch
 * of the row and reached only through missed members, re-armed on its own predecessor (updateTicket makes it
 * `scheduled` again and resolves its missed/failed notices). Members of another branch of a fork, and members behind a
 * canceled, done or failed one, stay as they are.
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function startChainAnyway(chainId, { by, now = Date.now(), isLive = null, runNow } = {}) {
  const chain = findChain(chainId, isLive);
  if (!chain) return { status: 404, body: { error: GONE } };
  const rows = memberRows(chain);
  if (sequenceOwned(rows, isLive)) return { status: 409, body: { error: SEQUENCE_TICKET_REFUSAL } };
  const missed = (t) => !!t && t.status === 'missed' && !inSequence(t);
  const n = rows.findIndex(({ t }) => missed(t));
  if (n < 0) return { status: 409, body: { error: NOTHING_MISSED } };
  const r = await runNow(rows[n].t.id);
  if (!r || r.status !== 200 || !(r.body && STARTING.has(r.body.status))) return r;
  const through = (i) => missed(rows[i].t && getTicket(rows[i].t.id));
  for (const i of successorsOf(chain.members, n, through)) {
    const t = rows[i].t && getTicket(rows[i].t.id);
    if (!t || t.status !== 'missed' || !t.after) continue;
    updateTicket(t.id, { after: { kind: t.after.kind, id: t.after.id }, afterPolicy: t.after.policy }, { now, by });
  }
  return r;
}
