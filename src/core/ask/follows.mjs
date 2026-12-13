// src/core/ask/follows.mjs — what a chat follows (chat flow plan C10, D10, D13): one group beside the chat per RUN, always.
// A run the chat holds a link to is one; so is every run of a run sequence it started: a sequence is never a group of
// its own, its planning run and each build run stand alone, each with its own card. A sequence's member is listed from
// the sequence's view, never from its link (a link of origin `sequence` is skipped: a retried member's old link names a
// run that is no member any more). A member with no run yet is not listed, except the first one of a sequence none of
// whose runs has a row yet: the chat then shows that it starts. The key never moves: a link with a card is keyed by the
// card (its link is written before the run has a pipeline id, and a resumed run takes the link over under a new live
// id), any other link by its pipeline id, a sequence's member by its sequence and position (a retry gives it a new run,
// not a new group). A run whose row is archived or deleted (`runOf` answers `{ gone: true }`) is not listed, a
// link's or a member's alike; a restored run comes back on the next read. Live ones come first, oldest first; then the
// newest ended ones (a gone run takes none of their places).
// Pure: the route hands the links (listRunLinks), the sequences (sequencesOfThread) and the two probes in.

/** How many ended runs the column keeps, newest first. */
export const FOLLOWS_ENDED_KEPT = 3;
/** The most cards the column holds. */
export const FOLLOWS_MAX = 12;

/** A stored run status that means the run has ended (run-model's ENDED, which it does not export). */
const ENDED_STATUS = new Set(['done', 'stopped', 'error']);
/** A sequence that has ended (a stopped one waits on an answer). */
const ENDED_SEQUENCE = new Set(['done', 'canceled']);
/** A sequence member whose run has ended, or that never runs. */
const ENDED_MEMBER = new Set(['done', 'failed', 'stopped', 'skipped', 'canceled']);
/** A member's follow key: its sequence and its position. */
export const memberKey = (sequenceId, position) => `seq:${sequenceId}:${position}`;

const str = (v) => (typeof v === 'string' ? v : '');
const atMs = (iso) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : 0;
};

/**
 * @param {{links?:object[], sequences?:object[], runOf?:(link:object)=>({title?:string, status?:string,
 *   project?:string|null}|{gone:true}|null), isLive?:(q:{id:string|null, pipelineId:string|null})=>boolean}} input
 *   `links`: the chat's run links; `sequences`: the views of its sequences; `runOf(link)`: the run's stored row (its
 *   title, status and project's or workspace's name), `{ gone: true }` for an archived or deleted row, null while it has
 *   none (a member is asked as `{ pipelineId: <its run> }`); `isLive`: the server's live probe.
 * @returns {Array<{key:string, kind:'run', run:string|null, liveId:string|null, sequence:string|null,
 *   title:string, project:string|null, origin:string, cardId:string|null, ended:boolean, at:string, plans?:true}>}
 *   `sequence`: the sequence a member run belongs to, null for any other run; `plans`: the run is a growing sequence's
 *   planning run (its group lists the plans it writes)
 */
export function followsOf({ links = [], sequences = [], runOf = () => null, isLive = () => false } = {}) {
  const out = [];
  const rowOf = (l) => {
    try { return runOf(l) || null; } catch { return null; }
  };
  for (const l of Array.isArray(links) ? links : []) {
    if (!l || typeof l !== 'object' || l.origin === 'sequence') continue;
    const cardId = str(l.cardId) || null;
    const run = str(l.pipelineId) || null;
    const liveId = str(l.runId) || null;
    const key = cardId ? `card:${cardId}` : `run:${run || liveId || ''}`;
    const row = rowOf(l);
    if (row && row.gone === true) continue;
    const live = !!isLive({ id: liveId, pipelineId: run });
    // With a row, the run ended when it is not live and its stored status says so. With no row yet, the link's own
    // status decides; and a link with no row, no live run and no ended status is ended too: its run is gone.
    const ended = row ? !live && ENDED_STATUS.has(str(row.status)) : ENDED_STATUS.has(str(l.status)) || !live;
    out.push({ key, kind: 'run', run, liveId, sequence: null, title: str(row && row.title) || 'Run',
      project: (row && str(row.project)) || null, origin: str(l.origin) || 'track', cardId, ended, at: str(l.createdAt) });
  }
  for (const v of Array.isArray(sequences) ? sequences : []) {
    if (!v || typeof v !== 'object' || !str(v.id)) continue;
    const members = (Array.isArray(v.members) ? v.members : []).filter((m) => m && typeof m === 'object' && Number.isInteger(m.position))
      .sort((a, b) => a.position - b.position);
    const over = ENDED_SEQUENCE.has(str(v.state));
    // The member a stopped sequence waits on is not ended: its group stays up, open, until the person answers.
    const held = !over && v.stop && typeof v.stop === 'object' ? v.stop.position : null;
    const none = !members.some((m) => str(m.run));
    members.forEach((m, i) => {
      // No run yet: only the first member of a sequence that has none at all, while it can still start.
      if (!str(m.run) && !(none && i === 0 && !over)) return;
      if (str(m.run)) { const row = rowOf({ pipelineId: str(m.run) }); if (row && row.gone === true) return; }
      out.push({ key: memberKey(v.id, m.position), kind: 'run', run: str(m.run) || null, liveId: null, sequence: v.id,
        title: str(m.title) || str(v.title), project: str(v.project) || null, origin: 'sequence', cardId: str(v.askCardId) || null,
        ended: str(m.run) ? ENDED_MEMBER.has(str(m.state)) && m.position !== held : false, at: str(v.createdAt), pos: m.position,
        ...(m.plans === true ? { plans: true } : {}) });
    });
  }
  // A sequence's members share its time: their position orders them.
  const byAt = (a, b) => atMs(a.at) - atMs(b.at) || (a.pos || 0) - (b.pos || 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const going = out.filter((f) => !f.ended).sort(byAt);
  const ended = out.filter((f) => f.ended).sort((a, b) => byAt(b, a)).slice(0, FOLLOWS_ENDED_KEPT);
  return [...going, ...ended].slice(0, FOLLOWS_MAX).map(({ pos, ...f }) => f);
}
