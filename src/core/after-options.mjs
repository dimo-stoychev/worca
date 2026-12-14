// src/core/after-options.mjs — the New schedule dialog's "After a run" list (GET /api/schedules/after-candidates
// `options`). A line of runs (each starting after the one before it) is offered by its LAST run only, with how far
// along the row is; a timed or waiting option says when it starts; runs of the same target that finished in the last
// week are offered too (a schedule after a finished run fires on the scheduler's next tick). Imports nothing from ui/.
import { getDb } from './db.mjs';
import { getTicket } from './scheduler.mjs';
import { projectKey } from './store.mjs';

export const FINISHED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const FINISHED_MAX = 3;

/**
 * Runs of one target that finished `done` lately, newest first: `[{ pipelineId, title, finishedAt }]`.
 * The target filter is the after-candidates route's own. No target → [].
 */
export function finishedRunsFor({ projectDir = null, workspaceId = null, now = Date.now(), keepMs = FINISHED_KEEP_MS, max = FINISHED_MAX } = {}) {
  if (!projectDir && !workspaceId) return [];
  const where = workspaceId ? 'workspace_key = ?' : "project_key = ? AND target = 'project'";
  const rows = getDb().prepare(`SELECT id, title, COALESCE(finished_at, updated_at) AS fin FROM pipelines WHERE ${where}
    AND status = 'done' AND archived_at IS NULL AND is_test IS NULL
    ORDER BY COALESCE(finished_at, updated_at) DESC LIMIT 20`)
    .all(workspaceId || projectKey(projectDir));
  return rows
    .filter((r) => Date.parse(r.fin || '') >= now - keepMs)
    .slice(0, Math.max(0, max))
    .map((r) => ({ pipelineId: r.id, title: r.title || null, finishedAt: r.fin }));
}

const GOING = new Set(['created', 'starting', 'running', 'pausing']);
const HELD = new Set(['paused', 'interrupted']);

const option = (kind, id, title, status) => ({
  kind, id, title: title || null, status, startsAt: null, waitsFor: null, row: null, finishedAt: null, branchGone: false,
});

/** A plain line: 2+ members, each one after the one before it (runChains' `after` is the 1-based position). */
const isLine = (members) => members.length >= 2 && members.every((m, i) => i === 0 || m.after === i);

/**
 * The After a run options. Pure but for one store read: a line's timed head that is not in `tickets` (another
 * target's ticket) is read with getTicket for its time.
 * @param {{ runs: object[], tickets: object[], finished: object[], chains: object[] }} o
 *   runs: the route's merged `{ pipelineId, runId, title, status }`; tickets: listTickets rows (no missed) through
 *   withAfter; finished: finishedRunsFor's answer (newest first; offered up to FINISHED_MAX); chains: runChains({ isLive }), live chains.
 * @returns {object[]} AfterOption[]
 */
export function afterOptions({ runs = [], tickets = [], finished = [], chains = [] } = {}) {
  const out = [];
  const byPipeline = new Map();
  const byTicket = new Map();
  const ticketById = new Map();
  for (const r of runs) {
    const o = option('pipeline', r.pipelineId, r.title, r.status);
    byPipeline.set(r.pipelineId, o);
    out.push(o);
  }
  for (const t of tickets) {
    const o = option('ticket', t.id, t.title, t.status);
    // A waiting after-ticket's runAt is the 9999 sentinel: never read it.
    if (t.after) o.waitsFor = t.after.title || 'another run';
    else o.startsAt = t.runAt || null;
    byTicket.set(t.id, o);
    ticketById.set(t.id, t);
    out.push(o);
  }
  const optionOf = (m) => (m.pipelineId && byPipeline.get(m.pipelineId)) || (m.ticketId && byTicket.get(m.ticketId)) || null;
  const statusOf = new Map(runs.map((r) => [r.pipelineId, r.status]));
  const dropped = new Set();
  const inChain = new Set();
  for (const c of chains) {
    const members = Array.isArray(c && c.members) ? c.members : [];
    for (const m of members) if (m.pipelineId) inChain.add(m.pipelineId);
    if (!isLine(members)) continue;
    const end = optionOf(members[members.length - 1]);
    if (!end) continue;
    for (const m of members.slice(0, -1)) { const o = optionOf(m); if (o && o !== end) dropped.add(o); }
    const i = members.findIndex((m) => m.state === 'current');
    end.row = {
      size: members.length,
      current: i >= 0 ? i + 1 : null,
      currentStatus: i >= 0 ? (members[i].pipelineId && statusOf.get(members[i].pipelineId)) || 'running' : null,
    };
    // The row starts when its head does: only a head still waiting starts (a started one's slot is history).
    const head = members[0];
    end.startsAt = null;
    end.waitsFor = null;
    if (head.state !== 'waiting') continue;
    if (head.waitsFor) { end.waitsFor = head.waitsFor.title || 'another run'; continue; }
    if (!head.ticketId) continue;
    const ht = ticketById.get(head.ticketId) || getTicket(head.ticketId);
    if (!ht) continue;
    if (ht.after) end.waitsFor = (ht.after.title) || 'another run';
    else end.startsAt = ht.runAt || null;
  }
  const kept = out.filter((o) => !dropped.has(o));
  // At most FINISHED_MAX finished runs, counted after the chain members and listed runs are left out (the route hands
  // over more than that, so a row's own finished runs never push a real one off the list).
  let added = 0;
  for (const f of finished) {
    if (added >= FINISHED_MAX) break;
    if (inChain.has(f.pipelineId) || byPipeline.has(f.pipelineId)) continue;
    added += 1;
    const o = option('pipeline', f.pipelineId, f.title, 'done');
    o.finishedAt = f.finishedAt || null;
    kept.push(o);
  }
  const live = (o) => (o.row ? o.row.currentStatus : o.kind === 'pipeline' && !o.finishedAt ? o.status : null);
  const rank = (o) => {
    if (o.finishedAt) return 5;
    const s = live(o);
    if (GOING.has(s)) return 0;
    if (HELD.has(s)) return 1;
    if (o.startsAt) return 2;
    if (o.waitsFor) return 3;
    return 4;
  };
  const ranked = kept.map((o, i) => ({ o, i, r: rank(o) }));
  ranked.sort((a, b) => a.r - b.r
    || (a.r === 2 ? Date.parse(a.o.startsAt) - Date.parse(b.o.startsAt) : 0)
    || (a.r === 3 ? String(a.o.waitsFor).localeCompare(String(b.o.waitsFor)) : 0)
    || (a.r === 5 ? Date.parse(b.o.finishedAt) - Date.parse(a.o.finishedAt) : 0)
    || a.i - b.i);
  return ranked.map((x) => x.o);
}
