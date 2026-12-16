// src/core/run-sequence-grow.mjs — a run sequence that grows (chat flow C15, D7, D9). Its member 1 is a planning run;
// once that run is done (and no longer live), its plan index is read and one build run per plan is added, positions 2 and
// up, each on the branch of the one before (README S16's rules: a ticket per member, `hold`, from its branch). A state is
// found, not caught: every pass of noteSequenceStatesNow (the scheduler's tick, after a verb, a run's settle path) grows
// what is due, so a restart between the planning run's end and the growth changes nothing. Never throws: a throw becomes
// a `refused` stop for that sequence alone. Two passes cannot grow one sequence: an in-process set of the ids being grown
// is taken before the first read, and the transaction re-reads the Grow it started from, so a loser inserts nothing and
// removes nothing (both would have staged into the same folders). The added runs start as the sequence's own person and
// project (sequenceOwner), as the members a door made.
import { readdirSync } from 'node:fs';
import { getDb, tx } from './db.mjs';
import { createTicket } from './scheduler.mjs';
import { membersFromIndex, openPlansOf, readPlanIndex as readIndex } from './plan-index.mjs';
import {
  SEQUENCE_LIMITS, parseGrow, removeSequenceFiles, sequenceFacts, sequenceFilesDir, sequenceOwner, sequenceViewOf,
} from './run-sequences.mjs';
import { firedWorkflowRefusal, leavesNoPlansRefusal, memberRequest } from './run-sequence-prepare.mjs';
import { SEQUENCE_REFUSALS, requestOf } from './run-sequence-verbs.mjs';
import { workflowPlanRefusal } from '../shared/plan-input.mjs';

/** The most build runs a growth adds: the sequence's limit (SEQUENCE_LIMITS.max, 20), less its planning run. A literal:
 *  run-sequence-verbs.mjs imports this module while run-sequences.mjs may still be loading. */
export const GROW_MAX = 19;
const BUSY = 'This run sequence is busy. Try again in a moment.';
const iso = (ms) => new Date(ms).toISOString();
const unknown = (id) => `No run sequence ${id}.`;
/** The ids being grown in this process (as cardsStarting is for cards): a second pass meets it. */
const growing = new Set();

/** The deps with their defaults: the real index reader and workflow store (a workflow as the run will use it: the live
 *  version under workflowTests, never the draft row); no change events and no tick. */
function depsOf(deps) {
  const d = deps && typeof deps === 'object' ? deps : {};
  return {
    readPlanIndex: typeof d.readPlanIndex === 'function' ? d.readPlanIndex : readIndex,
    readWorkflow: typeof d.readWorkflow === 'function' ? d.readWorkflow : async (id) => (await import('./workflows.mjs')).readRunTemplate(id),
    runnableRefusal: typeof d.runnableRefusal === 'function' ? d.runnableRefusal : null,
    leavesPlans: typeof d.leavesPlans === 'function' ? d.leavesPlans : null,
    planForTicket: typeof d.planForTicket === 'function' ? d.planForTicket : undefined,
    changed: typeof d.changed === 'function' ? d.changed : () => {},
    tick: typeof d.tick === 'function' ? d.tick : async () => {},
  };
}

/** Write a Grow over the exact one this growth read (`raw`): a sequence canceled or grown meanwhile keeps its own. */
function settleGrow(id, raw, grow, now) {
  return getDb().prepare('UPDATE run_sequences SET grow = ?, updated_at = ? WHERE id = ? AND canceled_at IS NULL AND grow = ?')
    .run(JSON.stringify(grow), iso(now), id, raw).changes > 0;
}

/** A Grow with a stop's fields: `held` or `failed`, its reason and the facts its sentence reads. */
function stopped(g, state, reason, extra, now) {
  const out = { ...g, state, reason, ...extra, at: iso(now) };
  for (const key of ['text', 'plans', 'open']) if (extra[key] === undefined) delete out[key];
  return out;
}

/** The numeric member folders of positions 2 and up an earlier try may have left. */
function emptyBuildFolders(id) {
  let names = [];
  try { names = readdirSync(sequenceFilesDir(id)); } catch { return; }
  const positions = names.filter((n) => /^\d+$/.test(n)).map(Number).filter((p) => p >= 2);
  if (positions.length) removeSequenceFiles(id, positions);
}

/** A workflow read again, as the door checks it and as the run will use it (`d.readWorkflow` reads the live version under
 *  workflowTests): `{ tpl }`, or `{ error }` when it is gone or cannot run in a sequence. */
async function runnableTemplate(workflowId, d) {
  const tpl = typeof workflowId === 'string' && workflowId ? await d.readWorkflow(workflowId) : null;
  if (!tpl) return { error: `The workflow "${workflowId ?? ''}" no longer exists. Pick another one.` };
  const why = firedWorkflowRefusal(workflowId) || (d.runnableRefusal ? await d.runnableRefusal(workflowId) : null);
  if (why) return { error: why.code === 'NOT_FOUND' ? why.error : `The workflow "${workflowId}" cannot run in a run sequence: ${why.error || why}.` };
  return { tpl };
}

/** Why the build workflow cannot take the plans now, or null (it is read again: it may have changed since the door). */
async function buildWorkflowRefusal(workflowId, d) {
  const r = await runnableTemplate(workflowId, d);
  return r.error || workflowPlanRefusal(r.tpl) || null;
}

/**
 * Why a new planning run of this sequence would end in a `refused` growth stop again (its build workflow cannot take the
 * plans now), or null. Plan again asks it first (run-sequence-verbs.mjs retryMember): a paid planning run whose plans
 * cannot become runs is never started. Read live each time: a workflow put back lets Plan again through.
 * @param {string} workflowId  the Grow's build workflow
 * @param {object} [deps]  growSequences' deps (readWorkflow, runnableRefusal)
 * @returns {Promise<string|null>}
 */
export async function growWorkflowRefusal(workflowId, deps) {
  return buildWorkflowRefusal(workflowId, depsOf(deps));
}

/**
 * Why a new planning run from member 1's stored request would end in a `no-plans` stop again, or null: its workflow is
 * gone, cannot run in a sequence, or no step of it writes the plan index (the door's check, run again: the workflow may
 * have been edited since). Asked only with `deps.leavesPlans` (the door's rule: absent, it does). A request that names no
 * workflow runs wf_default, as a start does. Read live each time.
 * @param {string|undefined} workflowId  the workflow of member 1's stored request
 * @param {object} [deps]  growSequences' deps plus leavesPlans(template)
 * @returns {Promise<string|null>}
 */
export async function planningWorkflowRefusal(workflowId, deps) {
  const d = depsOf(deps);
  if (!d.leavesPlans) return null;
  const id = typeof workflowId === 'string' && workflowId.trim() ? workflowId.trim() : 'wf_default';
  const r = await runnableTemplate(id, d);
  if (r.error) return r.error;
  return (await d.leavesPlans(r.tpl)) ? null : leavesNoPlansRefusal(r.tpl, id);
}

/**
 * Grow one sequence whose lock this caller holds. `force` answers a held `open-plans` growth (Build anyway).
 * @returns {Promise<{ outcome: 'grown'|'held'|'failed'|'none'|'lost', error?: string }>}
 */
async function growLocked(id, { force, now, isLive, d }) {
  const f = sequenceFacts(id, { isLive, now });
  if (!f) return { outcome: 'none', error: unknown(id) };
  if (f.seq.canceled_at) return { outcome: 'none', error: SEQUENCE_REFUSALS.canceled };
  const raw = f.seq.grow;
  const g = f.grow;
  const due = g && (force ? g.state === 'held' && g.reason === 'open-plans' : g.state === 'pending');
  if (!due) return { outcome: 'none', error: SEQUENCE_REFUSALS.notOpenPlans };
  const first = f.members.find((m) => m.position === 1);
  if (!first || first.state !== 'done' || !first.run || f.members.length !== 1) return { outcome: 'none', error: SEQUENCE_REFUSALS.notOpenPlans };
  const fail = (state, reason, extra = {}) => (settleGrow(id, raw, stopped(g, state, reason, extra, now), now)
    ? { outcome: state } : { outcome: 'lost', error: BUSY });

  let staged = [];
  try {
    // 1-3. The plan index: none, too many, or plans with open points (unless Build anyway).
    const index = await d.readPlanIndex(first.run);
    if (!index || !index.ok) return fail('failed', 'no-plans', { text: (index && index.error) || `Run ${first.run} left no plan index (plans.json).` });
    const n = index.plans.length;
    if (n > GROW_MAX) {
      return fail('failed', 'too-many', { text: `It wrote ${n} plans; a run sequence builds at most ${GROW_MAX} after its planning run.` });
    }
    const open = openPlansOf(index);
    if (open.length && !force) return fail('held', 'open-plans', { plans: n, open });

    // 4. The build workflow, read again; then each member's request, its plan staged as prepare stages it.
    const refused = await buildWorkflowRefusal(g.workflowId, d);
    if (refused) return fail('failed', 'refused', { text: refused });
    emptyBuildFolders(id);
    const owner = sequenceOwner(id) || {};
    const projectDir = owner.projectDir || f.seq.project_dir;
    // The identity source member 1 stored, only beside the same name (no column keeps it on the sequence).
    const stored = requestOf(id, 1).internal || {};
    const actorSource = owner.createdBy && stored.startedBy === owner.createdBy ? stored.startedBySource || null : null;
    const built = [];
    for (const [i, m] of membersFromIndex(index).entries()) {
      const k = i + 2;
      const title = m.title.trim().slice(0, SEQUENCE_LIMITS.title);
      staged.push(k);            // before the await: a staging that throws after writing leaves no folder behind
      const r = await memberRequest({ id, k, n: i + 1, title, workflowId: g.workflowId, member: m, common: g.shared || {},
        overlay: g.overlay || null, projectDir, projectKey: f.seq.project_key, actor: owner.createdBy || null, actorSource,
        sourceBranch: k === 2 ? f.seq.source_branch : null, syncBeforeStart: k === 2 ? g.syncBeforeStart : null },
      d.planForTicket ? { planForTicket: d.planForTicket } : {});
      if (!r.ok) {
        removeSequenceFiles(id, staged);
        staged = [];
        return fail('failed', 'refused', { text: r.error });
      }
      built.push({ k, title, request: r.request, dependsOn: m.dependsOn.map((p) => p + 1) });
    }

    // 5. One transaction: still open, still the Grow this read; the rows, the tickets and `done`.
    const result = tx(() => {
      const db = getDb();
      const now2 = db.prepare('SELECT canceled_at, grow FROM run_sequences WHERE id = ?').get(id);
      if (!now2 || now2.canceled_at) return 'canceled';
      if (now2.grow !== raw) return 'lost';
      const ticket1 = db.prepare('SELECT ticket_id FROM run_sequence_members WHERE sequence_id = ? AND position = 1').get(id);
      if (!ticket1 || ticket1.ticket_id !== first.ticketId) return 'lost';
      const insert = db.prepare(`INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id)
        VALUES (?, ?, ?, ?, ?, ?)`);
      let before = null;
      for (const b of built) {
        // memberRequest gave member 2 the source branch and no later member one.
        const t = createTicket({ title: b.title, projectDir, request: b.request, createdBy: owner.createdBy || null, now,
          ...(b.k === 2 ? { runAtMs: now } : { after: { kind: 'ticket', id: before }, afterPolicy: 'hold', sourceFromPrevious: true }) });
        insert.run(id, b.k, b.title, JSON.stringify(b.dependsOn), JSON.stringify(b.request), t.id);
        before = t.id;
      }
      const done = { ...g, state: 'done', plans: built.length, at: iso(now) };
      for (const key of ['reason', 'text', 'open']) delete done[key];
      db.prepare('UPDATE run_sequences SET grow = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(done), iso(now), id);
      return 'grown';
    });
    if (result === 'canceled') {
      removeSequenceFiles(id, staged);
      return { outcome: 'none', error: SEQUENCE_REFUSALS.canceled };
    }
    if (result === 'lost') return { outcome: 'lost', error: BUSY };
  } catch (err) {
    if (staged.length) removeSequenceFiles(id, staged);
    return fail('failed', 'refused', { text: err && err.message ? err.message : String(err) });
  }

  // 6. What a new sequence does: the lists hear it, then the scheduler ticks (a failed tick changes nothing).
  try {
    d.changed('run-groups-changed', 'grown');
    d.changed('schedules-changed', 'created');
    await d.tick();
  } catch (err) {
    console.error(`[worca] run sequence ${id}: the tick after its growth failed: ${err && err.message ? err.message : err}`);
  }
  return { outcome: 'grown' };
}

/** One growth under the in-process lock; never throws. */
async function growOne(id, opts) {
  if (growing.has(id)) return { outcome: 'busy', error: BUSY };
  growing.add(id);
  try {
    return await growLocked(id, opts);
  } catch (err) {
    console.error(`[worca] run sequence ${id}: growing it failed: ${err && err.message ? err.message : err}`);
    return { outcome: 'none', error: err && err.message ? err.message : String(err) };
  } finally { growing.delete(id); }
}

/**
 * Grow every open sequence whose growth is pending and whose planning run is done and no longer live (C15). Never throws.
 * `deps` = { readPlanIndex?, readWorkflow?, runnableRefusal?, planForTicket?, changed?(event, action), tick?() }.
 * @returns {Promise<{ grown: number, held: number, failed: number }>}
 */
export async function growSequences({ now = Date.now(), isLive = () => false, deps } = {}) {
  const out = { grown: 0, held: 0, failed: 0 };
  let ids = [];
  try {
    ids = getDb().prepare("SELECT id, grow FROM run_sequences WHERE canceled_at IS NULL AND ended_at IS NULL AND grow IS NOT NULL ORDER BY created_at, id")
      .all().filter((r) => (parseGrow(r.grow) || {}).state === 'pending').map((r) => r.id);
  } catch (err) {
    console.error(`[worca] run sequences: reading what to grow failed: ${err && err.message ? err.message : err}`);
    return out;
  }
  const d = depsOf(deps);
  for (const id of ids) {
    const r = await growOne(id, { force: false, now, isLive, d });
    if (r.outcome in out) out[r.outcome] += 1;
  }
  return out;
}

/**
 * Grow one sequence now. With `force` (Build anyway) only a growth held for open plans is grown, its open plans with it.
 * @returns {Promise<{ ok: true, view: object } | { ok: false, error: string }>}
 */
export async function growSequence(id, { force = false, now = Date.now(), isLive = () => false, deps } = {}) {
  const r = await growOne(String(id), { force: !!force, now, isLive, d: depsOf(deps) });
  if (r.outcome === 'grown' || r.outcome === 'held' || r.outcome === 'failed') {
    const f = sequenceFacts(String(id), { isLive, now });
    return f ? { ok: true, view: sequenceViewOf(f) } : { ok: false, error: unknown(id) };
  }
  return { ok: false, error: r.error || BUSY };
}
