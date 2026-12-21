// src/core/run-groups.mjs — groups for the Runs list (runs redesign §2, §3.3): user-created groups with their ad-hoc
// members (run_group_members, schema v65) and run sequences (plan 04 C10). Plain Run-after chains are not here: they come
// from scheduler.mjs runChains. Synchronous; tx() from db.mjs (never nested).
import { randomUUID } from 'node:crypto';
import { getDb, tx } from './db.mjs';
import { getTicket, runningSinceOf } from './scheduler.mjs';
import { sequenceGroupFacts, sequenceOfPipeline } from './run-sequences.mjs';
import { spendOfPipelines } from './stats.mjs';
import { keptForPr } from './run-sequence-pr.mjs';

export class RunGroupError extends Error {
  constructor(code, message, status = 409) { super(message); this.code = code; this.status = status; }
}
const iso = (ms = Date.now()) => new Date(ms).toISOString();
const qs = (list) => list.map(() => '?').join(', ');
// D3: the stored CI verdict (pr_verdict, written by artifacts.mjs persistPrState) rides on the member's PR, as
// readPrState spreads it, so a member whose History row has no PR yet still says "Checks failing". No Watch PR read:
// this route stays one DB pass.
const prOf = (r) => {
  if (!r || (!r.pr_url && r.pr_number == null)) return null;
  let v = null;
  try { v = r.pr_verdict ? JSON.parse(r.pr_verdict) : null; } catch { v = null; }
  // `base` (pr_base): the branch the PR merges into, once read (pr-base.mjs); the group model's `landed` compares it.
  return { url: r.pr_url || null, number: r.pr_number ?? null, state: r.pr_state || null, ...(v && typeof v === 'object' ? v : {}),
    ...(r.pr_base ? { base: r.pr_base } : {}) };
};
// An after-ticket's run_at is a far-future sentinel (scheduler.mjs AFTER_RUN_AT): never a start time. `held` is set
// only while the ticket waits on a stopped sequence (below).
const ticketOf = (t) => (t ? { id: t.id, status: t.status, runAt: t.after ? null : (t.runAt || null), after: !!t.after, held: false } : null);

function pipelineRows(ids) {
  if (!ids.length) return new Map();
  // Deleted rows are read too: purgePipeline keeps the row and its status, so a deleted member still counts as the run
  // it was, not fall through runModel to 'stopped' and become the group's current member.
  const rows = getDb().prepare(`SELECT id, title, status, pr_url, pr_number, pr_state, pr_verdict, pr_base, project_key, elapsed_ms, elapsed_since, branch, pr_auto FROM pipelines
    WHERE id IN (${qs(ids)})`).all(...ids);
  return new Map(rows.map((r) => [r.id, r]));
}

/** A run sequence as a group (C10): { id, kind: 'sequence', title, projectKey, planning: null, state, stop, grow, sourceBranch, pr: { open, mode, url }, createdAt, members }. A
 *  member is today's shape: `status` and `pr` from its run's row, `ticket` only while it has no run, `after` = the number a person
 *  reads for the run before it while it waits (null for member 1, and for a growing sequence's first build run, which starts
 *  from the source branch; a growing sequence's build runs count from 1, so it is the position less 2), and `ticket.held` while it waits on a stopped sequence. A growing sequence (chat flow C15) carries its `grow`
 *  (null for a plain one) and its planning run `plans: true`, as the SequenceView does. A working member carries `runningSince`
 *  (its run clock, scheduler.mjs runningSinceOf; absent otherwise); a skipped one (its `skipped_at`, Skip or "Start the next anyway")
 *  carries `skipped: true`, so a reader never takes its canceled ticket for a member still to come. */
const parsed = (text) => { try { return text ? JSON.parse(text) : null; } catch { return null; } };
const SETTLED = new Set(['done', 'skipped', 'canceled']);

/** Will the sequence still open its own pull request? (D4) `rows` are the members' pipelines rows. */
function opensItself(view, members, rows, { prOpening, prSettling, finishing }) {
  const { open, mode, url } = view.pr;
  if (open === 'none' || url) return false;
  if (mode === 'one') return !view.canceledAt && (!view.endedAt || !!prOpening(view.id));
  const real = members.filter((m) => !m.plans);
  if (real.some((m) => !SETTLED.has(m.state))) return true;
  return real.some((m) => {
    if (m.state !== 'done' || !m.run) return false;
    const p = rows.get(m.run);
    if (p && (p.pr_url || p.pr_number != null) && p.pr_state !== 'CLOSED') return false;
    // Only while the finisher is working on the run (its settle or its teardown); after a restart nothing is, so the group
    // falls back to Ready to ship with Create PR.
    return !!(prSettling(m.run) || finishing(m.run));
  });
}

/** Why a one-PR sequence that tried to open its PR has none: the stored final failed/skipped reason, or ''. */
function notOpenedOf(view, members, rows, itself) {
  const { open, mode, url } = view.pr;
  if (mode !== 'one' || open === 'none' || url || view.canceledAt || !view.endedAt || itself) return '';
  const real = members.filter((m) => !m.plans);
  if (real.some((m) => { const p = m.run && rows.get(m.run); return p && (p.pr_url || p.pr_number != null) && p.pr_state !== 'CLOSED'; })) return '';
  for (let i = real.length - 1; i >= 0; i--) {
    const p = real[i].run && rows.get(real[i].run);
    const o = p && parsed(p.pr_auto) && parsed(p.pr_auto).outcome;
    if (o && o.final && (o.status === 'failed' || o.status === 'skipped')) return typeof o.reason === 'string' ? o.reason : '';
  }
  return '';
}

function sequenceGroup({ view, members }, { prOpening = () => false, prSettling = () => false, finishing = () => false } = {}) {
  const rows = pipelineRows(members.map((m) => m.run).filter(Boolean));
  const stopped = view.state === 'stopped';
  const first = view.grow ? 2 : 1;
  const itself = opensItself(view, members, rows, { prOpening, prSettling, finishing });
  const notOpened = notOpenedOf(view, members, rows, itself);
  return { id: view.id, kind: 'sequence', title: view.title, projectKey: view.projectKey, planning: null, state: view.state, stop: view.stop,
    grow: view.grow,
    // The group page's facts footer: where the sequence starts from, its pull request policy and when it was made.
    sourceBranch: view.sourceBranch || null, pr: { open: view.pr.open, mode: view.pr.mode, ...(view.pr.number != null ? { number: view.pr.number } : {}), url: view.pr.url || null,
      opensItself: itself, ...(notOpened ? { notOpened } : {}) },
    createdAt: view.createdAt || null,
    members: members.map((m) => {
      const p = m.run ? rows.get(m.run) || null : null;
      const ticket = m.run ? null : ticketOf(m.ticket);
      const since = p ? runningSinceOf(p) : null;
      return { position: m.position, title: m.title, pipelineId: m.run || null, ticketId: m.ticketId, status: p ? p.status : null, pr: prOf(p),
        ticket: ticket && stopped && m.state === 'waiting' ? { ...ticket, held: true } : ticket,
        after: m.state === 'waiting' && m.position > first ? m.position - first : null, adhoc: false, ...(m.plans ? { plans: true } : {}), ...(since != null ? { runningSince: since } : {}),
        ...(m.state === 'skipped' ? { skipped: true } : {}),
        canPr: m.state === 'done' && !!m.run && !m.plans && keptForPr(parsed(p && p.branch)) };
    }) };
}


/** Every group the Runs list folds rows into: { id, kind:'user'|'sequence', title, projectKey, planning, members:[{position,
 *  title, pipelineId, ticketId, status, pr, ticket, adhoc, after}], cost }. A group with no listable member is left out.
 *  `live` is the server's runs overlay (liveAskOf), `finishing` its finishing probe; the sequence half reads both. */
export function listRunGroups({ live = () => null, finishing = () => false, prOpening = () => false, prSettling = () => false } = {}) {
  const db = getDb();
  const users = db.prepare('SELECT id, title, project_key, name_source FROM run_groups ORDER BY created_at').all();
  const gids = users.map((u) => u.id);
  const adhoc = gids.length ? db.prepare(`SELECT pipeline_id, group_id, position FROM run_group_members
    WHERE group_id IN (${qs(gids)}) ORDER BY group_id, position`).all(...gids) : [];
  const rows = pipelineRows([...new Set(adhoc.map((a) => a.pipeline_id).filter(Boolean))]);
  const member = (position, pipelineId) => {
    const p = rows.get(pipelineId);
    return { position, title: (p && p.title) || '', pipelineId, ticketId: null, status: p ? p.status : null, pr: prOf(p), ticket: null, after: null, adhoc: true };
  };
  const out = users.map((u) => ({ id: u.id, kind: 'user', title: u.title, nameSource: u.name_source || 'user', projectKey: u.project_key || null, planning: null,
    members: adhoc.filter((a) => a.group_id === u.id && rows.has(a.pipeline_id)).map((a, i) => member(i + 1, a.pipeline_id)) }));
  // Run sequences (plan 04 C10): one group per sequence, its members in run order; earlier attempts count in its cost.
  const attempts = new Map();
  for (const sq of sequenceGroupFacts({ live, isLive: finishing })) {
    attempts.set(sq.view.id, sq.members.flatMap((m) => m.attempts));
    out.push(sequenceGroup(sq, { prOpening, prSettling, finishing }));
  }
  return out.filter((g) => g.members.length).map((g) => ({ ...g, cost: groupCost(g, attempts.get(g.id) || []) }));
}

/** Watch PR fix runs started for any of these runs' PRs. */
function fixRunIds(ids) {
  if (!ids.length) return [];
  return getDb().prepare(`SELECT r.pipeline_id AS id FROM pr_watch_runs r JOIN pr_watches w ON w.pr_url = r.pr_url
    WHERE r.pipeline_id IS NOT NULL AND w.pipeline_id IN (${qs(ids)})`).all(...ids).map((r) => r.id);
}

/** §2.4: the group's cost with Statistics' per-row rule: { usd, byPipeline }. */
function groupCost(g, earlier = []) {
  const base = [...earlier, ...g.members.map((m) => m.pipelineId).filter(Boolean)];
  return spendOfPipelines([...base, ...fixRunIds([...new Set(base)])]);
}

function groupExists(id) {
  const db = getDb();
  return !!(db.prepare('SELECT 1 FROM run_groups WHERE id = ?').get(String(id)) || isSequence(id));
}
const isSequence = (id) => !!getDb().prepare('SELECT 1 FROM run_sequences WHERE id = ?').get(String(id));

const NAME_SOURCES = new Set(['suggested', 'user']);
const SKIP = {
  'not-found': ['NOT_FOUND', 'run not found', 404],
  already: ['IN_GROUP', 'the run is already in this group', 409],
  sequence: ['IN_GROUP', 'the run is part of a run sequence', 409],
};
/** A skip as the refusal a single-run write answers (the old addToGroup / createRunGroup errors). */
export const skipError = (s) => { const [code, msg, status] = SKIP[(s && s.reason) || 'not-found']; return new RunGroupError(code, msg, status); };

/** Which runs can join `groupId` (null: a new group): { ok, skipped: [{ pipelineId, reason }] }. A run in another
 *  user group is ok (it moves); a run of a run sequence never joins a group. */
function sortRuns(db, ids, groupId) {
  const ok = [];
  const skipped = [];
  for (const pid of [...new Set((ids || []).map(String))]) {
    if (!db.prepare('SELECT 1 FROM pipelines WHERE id = ? AND deleted_at IS NULL').get(pid)) skipped.push({ pipelineId: pid, reason: 'not-found' });
    else if (groupId && db.prepare('SELECT 1 FROM run_group_members WHERE pipeline_id = ? AND group_id = ?').get(pid, String(groupId))) skipped.push({ pipelineId: pid, reason: 'already' });
    else if (sequenceOfPipeline(pid)) skipped.push({ pipelineId: pid, reason: 'sequence' });
    else ok.push(pid);
  }
  return { ok, skipped };
}

/** What Undo puts back: each run's membership row (group_id null = ungrouped) and the user groups they were in. */
function snapshotRuns(db, ids) {
  const members = ids.map((pid) => ({ ...(db.prepare('SELECT pipeline_id, group_id, position, added_by, added_at FROM run_group_members WHERE pipeline_id = ?').get(pid)
    || { pipeline_id: pid, group_id: null }) }));
  const gids = [...new Set(members.map((m) => m.group_id).filter(Boolean))];
  return { members, groups: gids.map((g) => db.prepare('SELECT * FROM run_groups WHERE id = ?').get(g)).filter(Boolean).map((g) => ({ ...g })), created: null };
}

const dropIfEmpty = (db, gid) => {
  if (!db.prepare('SELECT 1 FROM run_group_members WHERE group_id = ?').get(gid)) db.prepare('DELETE FROM run_groups WHERE id = ?').run(gid);
};

/** Inside a tx: the runs join `groupId` as its last members, leaving their old group (deleted when that empties it).
 *  This position only orders the ad-hoc members. */
function placeRuns(db, groupId, ids, by, now) {
  const left = new Set();
  let pos = db.prepare('SELECT COALESCE(MAX(position), 0) AS n FROM run_group_members WHERE group_id = ?').get(groupId).n;
  for (const pid of ids) {
    const was = db.prepare('SELECT group_id FROM run_group_members WHERE pipeline_id = ?').get(pid);
    if (was) { left.add(was.group_id); db.prepare('DELETE FROM run_group_members WHERE pipeline_id = ?').run(pid); }
    pos += 1;
    db.prepare('INSERT INTO run_group_members (pipeline_id, group_id, position, added_by, added_at) VALUES (?, ?, ?, ?, ?)')
      .run(pid, groupId, pos, by, iso(now));
  }
  db.prepare('UPDATE run_groups SET updated_at = ? WHERE id = ?').run(iso(now), groupId);
  for (const g of left) if (g !== groupId) dropIfEmpty(db, g);
}

const groupTitle = (db, id) => db.prepare('SELECT title FROM run_groups WHERE id = ?').get(id)?.title
  || db.prepare('SELECT title FROM run_sequences WHERE id = ?').get(id)?.title || '';

/** §3.3 + Add to group: the runs join the group (moving out of another user group); sequence runs and missing runs are
 *  skipped. { groupId, group: { id, title }, added, skipped, snap }. */
export function addRunsToGroup({ groupId, pipelineIds, by = null, now = Date.now() }) {
  const gid = String(groupId);
  if (!groupExists(gid)) throw new RunGroupError('NOT_FOUND', 'group not found', 404);
  // Δ8: a run sequence is a stored list of run requests; no other run joins it.
  if (isSequence(gid)) throw new RunGroupError('SEQUENCE', 'a run sequence takes no other runs', 409);
  const db = getDb();
  const { ok, skipped } = sortRuns(db, pipelineIds, gid);
  const snap = snapshotRuns(db, ok);
  if (ok.length) tx(() => placeRuns(db, gid, ok, by, now));
  return { groupId: gid, group: { id: gid, title: groupTitle(db, gid) }, added: ok, skipped, snap };
}

/** The single-run form the tests and older callers use: throws the skip as before (IN_GROUP, NOT_FOUND). */
export function addToGroup({ groupId, pipelineId, by = null, now = Date.now() }) {
  const r = addRunsToGroup({ groupId, pipelineIds: [pipelineId], by, now });
  if (!r.added.length) throw skipError(r.skipped[0]);
  return { groupId: r.groupId, pipelineId: String(pipelineId) };
}

/** New group: created together with its runs (never empty). `pipelineId` is the one-run form. */
export function createRunGroup({ title, nameSource = 'user', pipelineId, pipelineIds, by = null, now = Date.now() }) {
  const t = String(title || '').trim();
  if (!t || t.length > 120) throw new RunGroupError('BAD_TITLE', 'a group needs a name (1-120 characters)', 400);
  if (!NAME_SOURCES.has(nameSource)) throw new RunGroupError('BAD_NAME_SOURCE', "nameSource is 'suggested' or 'user'", 400);
  const db = getDb();
  const { ok, skipped } = sortRuns(db, pipelineIds || [pipelineId], null);
  if (!ok.length) throw skipError(skipped[0]);
  const snap = snapshotRuns(db, ok);
  const id = `grp_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const pk = db.prepare('SELECT project_key FROM pipelines WHERE id = ?').get(ok[0])?.project_key || null;
  tx(() => {
    db.prepare('INSERT INTO run_groups (id, title, project_key, created_by, created_at, updated_at, name_source) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, t, pk, by, iso(now), iso(now), nameSource);
    placeRuns(db, id, ok, by, now);
  });
  return { id, title: t, nameSource, added: ok, skipped, snap: { ...snap, created: id } };
}

/** Undo of an add or a create: every run back in its old group (a group the move deleted comes back with its id,
 *  name and source); a group the add created, or one the undo empties, is deleted. A run deleted since is skipped. */
export function restoreRunGroups(snap) {
  const db = getDb();
  tx(() => {
    for (const g of snap.groups) {
      db.prepare('INSERT OR IGNORE INTO run_groups (id, title, project_key, created_by, created_at, updated_at, name_source) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(g.id, g.title, g.project_key, g.created_by, g.created_at, g.updated_at, g.name_source || 'user');
    }
    const touched = new Set(snap.created ? [snap.created] : []);
    for (const m of snap.members) {
      const cur = db.prepare('SELECT group_id FROM run_group_members WHERE pipeline_id = ?').get(m.pipeline_id);
      if (cur) touched.add(cur.group_id);
      db.prepare('DELETE FROM run_group_members WHERE pipeline_id = ?').run(m.pipeline_id);
      if (m.group_id && db.prepare('SELECT 1 FROM pipelines WHERE id = ? AND deleted_at IS NULL').get(m.pipeline_id)) {
        db.prepare('INSERT INTO run_group_members (pipeline_id, group_id, position, added_by, added_at) VALUES (?, ?, ?, ?, ?)')
          .run(m.pipeline_id, m.group_id, m.position, m.added_by, m.added_at);
      }
    }
    for (const g of touched) dropIfEmpty(db, g);
  });
}

/** The suggest-name prompt's input: each run's title and prompt, or null when one is missing or deleted. */
export function runNameInputs(ids) {
  if (!ids.length) return null;
  const rows = getDb().prepare(`SELECT id, title, prompt FROM pipelines WHERE deleted_at IS NULL AND id IN (${qs(ids)})`).all(...ids);
  if (rows.length !== ids.length) return null;
  const by = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => ({ title: by.get(id).title || '', firstMessage: by.get(id).prompt || '' }));
}

/** ⋯ → Remove from group (ad-hoc members only). A user group left empty is deleted. */
export function removeFromGroup({ pipelineId }) {
  const db = getDb();
  const m = db.prepare('SELECT group_id FROM run_group_members WHERE pipeline_id = ?').get(String(pipelineId));
  if (!m) {
    if (sequenceOfPipeline(String(pipelineId))) throw new RunGroupError('NATIVE_MEMBER', 'a run of a run sequence cannot leave it');
    throw new RunGroupError('NOT_FOUND', 'the run is not in a group', 404);
  }
  tx(() => {
    db.prepare('DELETE FROM run_group_members WHERE pipeline_id = ?').run(String(pipelineId));
    const left = db.prepare('SELECT COUNT(*) AS n FROM run_group_members WHERE group_id = ?').get(m.group_id).n;
    if (!left) db.prepare('DELETE FROM run_groups WHERE id = ?').run(m.group_id);
  });
  return { groupId: m.group_id };
}

/** The members a bulk action on a user group or run sequence expands to (src/core/run-bulk.mjs). */
export function groupMembers(groupId) {
  const g = listRunGroups().find((x) => x.id === String(groupId));
  return g ? g.members : [];
}
