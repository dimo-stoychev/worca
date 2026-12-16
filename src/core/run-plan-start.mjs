// src/core/run-plan-start.mjs — a run's `plan` at the server's doors (plan 03 C7, README S13). In core, so the run
// handler gets one call and a one-line hook per site (S27), and the CLI and plan 04 stage a ticket's plan the same way.
//
// Read once, then copied (D2, D16):
//   - an immediate start reads the plan in the handler and writes nothing; stage() copies it right before the run is
//     registered, drop() removes the copy when the start is lost after that;
//   - a ticket (a schedule, Run after) reads and copies when it is queued, into its own stage folder, and keeps
//     request.internal.planPath, request.internal.planRef and the plan's files in request.internal.extrasPaths;
//   - a fired ticket reads only that copy, never the reference again, and only under a stage folder worca owns: a
//     stored path elsewhere is refused as a lost copy. Only invokeStartRun sets `_internal`, so a body cannot forge it.
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { readRegularText } from './folder-copy.mjs';
import { scheduleStageDir } from './scheduler.mjs';
import { sequenceFilesDir, sequenceOfTicket } from './run-sequences.mjs';
import { RUN_PLAN_MAX_BYTES, RunPlanError, normalizeRunPlan, planRefOf, readRunPlan, stageRunPlan } from './run-plan.mjs';
import { RUN_PLAN_ERRORS as E, parsePlanRef, planCopyName, planTitle, workflowPlanRefusal } from '../shared/plan-input.mjs';

/** stage() met a file where the plan's folder goes: an attached file named `plan` (writeExtras writes uploads by name
 *  into the folder that holds `…/plan`). */
export const PLAN_FOLDER_TAKEN = 'An attached file named "plan" is in the way of the plan\'s copy. Rename the file and start again.';

const nothing = async () => ({});
const noop = async () => {};

/** The answer for a refused plan: a RunPlanError's text; anything else is not ours to hide. */
function refusalOf(err) {
  if (err instanceof RunPlanError) return { refusal: err.message };
  throw err;
}

/** The request's source rules (C1): a tracker task or any other source never goes with a plan. */
function sourceRefusal(source) {
  if (source === undefined || source === null) return null;
  return source && typeof source === 'object' && source.type === 'plugin' ? E.tracker : E.withSource;
}

/** The stage folders a fired ticket's copy may live under (03-2 Δ2): its own, and for a run sequence's member the
 *  folder its sequence keeps for that member (04-1a Δ9: a retry's new ticket reads the same copy). */
function stageRootsOf(ticket) {
  if (!ticket || typeof ticket.id !== 'string' || !ticket.id) return [];
  const seq = sequenceOfTicket(ticket.id);
  return [scheduleStageDir(ticket.id), ...(seq ? [sequenceFilesDir(seq.id, seq.position)] : [])];
}

const isUnder = (p, roots) => roots.some((root) => resolve(p).startsWith(resolve(root) + sep));

/** A fired ticket's copy: the stored path under one of its stage roots, named for its planRef, a regular file. */
async function readTicketCopy(stored, ticket) {
  const planPath = stored && typeof stored.planPath === 'string' ? stored.planPath : null;
  const ref = parsePlanRef(stored && stored.planRef);
  if (!planPath || !ref || basename(planPath) !== planCopyName(ref.sha256) || !isUnder(planPath, stageRootsOf(ticket))) return null;
  try {
    return { ref, planPath, text: await readRegularText(planPath, { maxBytes: RUN_PLAN_MAX_BYTES }) };
  } catch {
    return null;
  }
}

/**
 * The run handler's one call (C7). `target` = { noProject, projectDir, projectKey, workspaceId }; `workflow` the row
 * assertRunnableWorkflow returned. Refusals are answered 400 by the caller.
 * @returns {Promise<{ plan: null } | { refusal: string } | { plan: { ref: object, title: string, read: object|null,
 *   extras: string[], stage: () => Promise<{ refusal?: string }>, drop: () => Promise<void> } }>}
 */
export async function planAtStart(body, { internal = null, stored = {}, sched = null, runId, target, workflow }) {
  const n = normalizeRunPlan(body ? body.plan : null);
  if (!n.ok) return { refusal: n.error };
  if (!n.plan) return { plan: null };
  const bad = sourceRefusal(body.source) || (sched && sched.repeat ? E.repeat : null) || workflowPlanRefusal(workflow);
  if (bad) return { refusal: bad };
  if (target && target.noProject && !('text' in n.plan)) return { refusal: E.noProject };

  if (internal) {
    const copy = await readTicketCopy(stored, internal.ticket);
    if (!copy) return { refusal: E.copyGone };
    return { plan: { ref: copy.ref, title: planTitle(copy.text, copy.ref.name), read: null, extras: [copy.planPath], stage: nothing, drop: noop } };
  }

  let read;
  try {
    read = await readRunPlan(n.plan, target || {});
  } catch (err) {
    return refusalOf(err);
  }
  const plan = { ref: planRefOf(read), title: planTitle(read.text, read.name), read };
  if (sched) return { plan: { ...plan, extras: [], stage: nothing, drop: noop } };

  const dir = join(tmpdir(), `orchestrator-extras-${runId}`, 'plan');
  const copyName = planCopyName(read.sha256);
  const names = read.files.map((f) => f.name).filter((name) => name !== copyName);
  return { plan: { ...plan,
    extras: [...names.map((name) => join(dir, name)), join(dir, copyName)],   // the copy last: an upload of its name never replaces it
    stage: async () => {
      try {
        await stageRunPlan(read, dir);
        return {};
      } catch (err) {
        if (err && (err.code === 'EEXIST' || err.code === 'ENOTDIR')) return { refusal: PLAN_FOLDER_TAKEN };
        return refusalOf(err);
      }
    },
    drop: () => rm(dir, { recursive: true, force: true }).catch(() => {}),
  } };
}

/**
 * A ticket's stored plan, in its one form (C7): a new request whose `internal` (made when missing) gains `planPath` and
 * `planRef`, with the plan's files appended to `internal.extrasPaths` (made when missing). Copies with stageRunPlan;
 * rejects RunPlanError('noFile') after removing what it wrote.
 */
export async function stagePlanForTicket(request, read, dir) {
  const { planPath, filePaths } = await stageRunPlan(read, dir);
  const internal = request.internal && typeof request.internal === 'object' ? request.internal : {};
  const own = Array.isArray(internal.extrasPaths) ? internal.extrasPaths : [];
  return { ...request, internal: { ...internal, extrasPaths: [...own, ...filePaths], planPath, planRef: planRefOf(read) } };
}

/**
 * Read and stage a request's plan for a ticket made outside the run handler (the CLI's schedules, plan 04's sequence
 * members). No `request.plan`: the same request back.
 * @returns {Promise<{ ok: true, request: object } | { ok: false, error: string }>}
 */
export async function planForTicket(request, dir, { projectDir, projectKey, workspaceId = null }) {
  if (!request || request.plan === undefined || request.plan === null) return { ok: true, request };
  const n = normalizeRunPlan(request.plan);
  if (!n.ok) return { ok: false, error: n.error };
  const bad = sourceRefusal(request.source);
  if (bad) return { ok: false, error: bad };
  try {
    const read = await readRunPlan(n.plan, { projectDir, projectKey, workspaceId });
    return { ok: true, request: await stagePlanForTicket(request, read, dir) };
  } catch (err) {
    if (err instanceof RunPlanError) return { ok: false, error: err.message };
    throw err;
  }
}
