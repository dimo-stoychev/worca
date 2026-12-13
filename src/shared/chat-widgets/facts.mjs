// src/shared/chat-widgets/facts.mjs — the one place that turns a run into widget facts (plan 02 C2, README S6).
// The browser's reader (ui/public/chat/widget-facts.mjs) and the server's (src/core/chat-widgets/server-facts.mjs)
// both call it, so `get_widgets` and the screen agree. Pure: data in, data out; imports only src/shared.
//
// `stepStatesOf` follows the rules of `decorFromState` (ui/public/graph/run-decor.mjs `statusOf` and its active
// filter), which no module under src/ may import; test/chat-widgets-facts.test.mjs pins that the two agree.
import { runModel } from '../run-model.mjs';
import { rankNodes } from '../graph/layout.mjs';
import { classifyLoops } from '../graph/loops.mjs';
import { manifestPortsFn } from '../graph/manifest.mjs';
import { KEYED_KINDS, BOOKEND_EXECUTION_IDS } from '../graph/constants.mjs';

/** Run statuses that mean "nothing is running any more" (decor's TERMINAL_RUN, lower-cased). */
const TERMINAL_RUN = new Set(['done', 'stopped', 'error', 'paused']);
/** Row statuses that mean "this execution is over" (decor's TERMINAL_ROW). */
const TERMINAL_ROW = new Set(['done', 'error', 'stopped', 'paused']);
const BOOKENDS = new Set(BOOKEND_EXECUTION_IDS);

/** Any run, step, decor or engine word → a member state (StepState or `canceled`), else null. */
const STEP_STATE = Object.freeze({
  starting: 'working', working: 'working', running: 'working', active: 'working',
  'needs-you': 'needs-you',
  ready: 'done', 'in-review': 'done', merged: 'done', done: 'done',
  failed: 'failed', error: 'failed',
  pending: 'waiting', waiting: 'waiting',
  paused: 'paused', stopped: 'stopped', skipped: 'skipped', canceled: 'canceled',
});

const isGraph = (stepper) => !!(stepper && stepper.version === 2 && stepper.graph && Array.isArray(stepper.graph.nodes));
const graphNodes = (stepper) => (isGraph(stepper) ? stepper.graph.nodes.filter((n) => n && typeof n === 'object') : []);
const isStep = (n) => !!n && KEYED_KINDS.includes(n.kind);
const nameOf = (n) => String(n.label || n.key || n.id);

/** The run's ledger rows in arrival order, bookends dropped (decor's `ledgerRows`). */
function ledgerOf(run) {
  const out = [];
  for (const s of Array.isArray(run && run.steps) ? run.steps : []) {
    if (!s || !s.executionId || BOOKENDS.has(s.executionId)) continue;
    out.push(s);
  }
  return out;
}

/**
 * @param {*} state  a run state, a step state, a decor status, `canceled` or an engine word
 * @returns {'waiting'|'working'|'needs-you'|'done'|'failed'|'paused'|'stopped'|'skipped'|'canceled'|null}
 */
export function toStepState(state) {
  return typeof state === 'string' && Object.hasOwn(STEP_STATE, state) ? STEP_STATE[state] : null;
}

/**
 * The node ids of the steps that do work (KEYED_KINDS), in the run's order: ranked with loop wires cut, ties by
 * their index in the workflow. `[]` for a manifest that is not version 2.
 * @param {object} stepper  the run's manifest
 * @returns {string[]}
 */
export function stepOrderOf(stepper) {
  if (!isGraph(stepper)) return [];
  const g = stepper.graph;
  const rank = rankNodes(g, classifyLoops(g, manifestPortsFn(stepper)));
  return g.nodes
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => isStep(n) && typeof n.id === 'string')
    .sort((a, b) => (rank[a.n.id] ?? 0) - (rank[b.n.id] ?? 0) || a.i - b.i)
    .map(({ n }) => n.id);
}

/**
 * Each step's state (decor's rules), then Needs you over Working for the open question.
 * @param {object} run  the raw run: `{ status, stepper, steps, active, pendingQuestion }`
 * @returns {Map<string, string>}
 */
export function stepStatesOf(run) {
  const r = run || {};
  const rows = ledgerOf(r);
  const byNode = new Map();
  for (const row of rows) {
    if (row.nodeId == null) continue;
    if (!byNode.has(row.nodeId)) byNode.set(row.nodeId, []);
    byNode.get(row.nodeId).push(row);
  }
  const byExec = new Map(rows.map((row) => [row.executionId, row]));
  // An active entry whose own row is already terminal is dropped: the row wins.
  const active = new Set((Array.isArray(r.active) ? r.active : [])
    .filter((a) => a && !(byExec.has(a.executionId) && TERMINAL_ROW.has(byExec.get(a.executionId).status)))
    .map((a) => a.nodeId));
  const runStatus = String(r.status || '').toLowerCase();
  const over = TERMINAL_RUN.has(runStatus);
  const states = new Map();
  for (const id of stepOrderOf(r.stepper)) {
    const list = byNode.get(id) || [];
    const last = list[list.length - 1];
    let state;
    if (active.has(id)) state = 'working';
    else if (!list.length) state = runStatus === 'done' ? 'skipped' : 'waiting';
    else if (last.status === 'paused' || last.status === 'stopped') state = last.status;
    else if (list.some((row) => row.status === 'error')) state = 'failed';
    else if (last.status === 'done') state = 'done';
    else state = over ? 'stopped' : 'working';
    states.set(id, state);
  }
  const pq = r.pendingQuestion;
  if (pq != null) {
    for (const [id, state] of states) {
      if (state === 'working' && (!pq.nodeId || pq.nodeId === id)) states.set(id, 'needs-you');
    }
  }
  return states;
}

/**
 * @param {{ id: string, title: string, run: object }} input
 * @returns {{ id: string, title: string, state: string, step: string|null }}
 */
export function runFactsOf({ id, title, run }) {
  const r = run || {};
  const state = runModel(r).state;
  let step = null;
  if (state === 'working') {
    const nodes = new Map(graphNodes(r.stepper).map((n) => [n.id, n]));
    const hit = (Array.isArray(r.active) ? r.active : []).map((a) => a && nodes.get(a.nodeId)).find(isStep);
    if (hit) step = nameOf(hit);
  }
  return { id, title, state, step };
}

/** A step runs once per item when an input port of it expands and a wire comes into that port. */
function runsPerItem(stepper, n) {
  const inputs = (n.ports && Array.isArray(n.ports.inputs)) ? n.ports.inputs : [];
  const wires = Array.isArray(stepper.graph.wires) ? stepper.graph.wires : [];
  return inputs.some((p) => p && p.expands === true
    && wires.some((w) => w && w.to && w.to.node === n.id && w.to.port === p.id));
}

/**
 * One entry per step of `stepOrderOf`, with a count and the items of a step that runs once per item.
 * @param {object} run  the raw run
 * @param {{ tasks?: Array<{ node, id, title, phase, status }>|null }} [opts]  `taskEntryOf` entries, or null
 * @returns {Array<{ name: string, state: string, count: {done:number,total:number}|null, items: Array<{title,state}>|null }>}
 */
export function stepFactsOf(run, { tasks = null } = {}) {
  const r = run || {};
  const stepper = r.stepper;
  const states = stepStatesOf(r);
  const nodes = new Map(graphNodes(stepper).map((n) => [n.id, n]));
  const sizes = (r.progressFacts && r.progressFacts.tasks && typeof r.progressFacts.tasks === 'object') ? r.progressFacts.tasks : {};
  const rows = ledgerOf(r);
  return stepOrderOf(stepper).map((id) => {
    const n = nodes.get(id);
    const out = { name: nameOf(n), state: states.get(id), count: null, items: null };
    if (!runsPerItem(stepper, n)) return out;
    // Per taskId, its LAST ledger row.
    const lastRow = new Map();
    for (const row of rows) if (row.nodeId === id && row.kind === 'task' && row.taskId != null) lastRow.set(row.taskId, row);
    const entries = Array.isArray(tasks) ? tasks.filter((e) => e && e.node === id) : [];
    const size = Number(sizes[id]) || 0;
    if (!size && !entries.length) return out;
    if (Array.isArray(tasks)) {
      out.items = entries.map((e) => {
        const row = lastRow.get(e.id);
        const state = row ? (row.status === 'start' ? 'working' : toStepState(row.status)) : toStepState(e.status);
        return { title: e.title, state };
      });
      out.count = { done: out.items.filter((i) => i.state === 'done').length, total: Math.max(size, entries.length) };
    } else {
      const done = [...lastRow.values()].filter((row) => row.status === 'done').length;
      out.count = { done, total: size };
    }
    return out;
  });
}

/**
 * @param {Array<{ relPath: string }>} rows  the run's file index
 * @returns {Array<{ path: string, name: string }>}
 */
export function fileFactsOf(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => {
    const path = String(row.relPath);
    return { path, name: path.split('/').pop() };
  });
}

/**
 * A run sequence's facts. Its `pr`, `stop`, `canceledAt`, `endedAt`, `dependsOn` and `attempts` are not read; its
 * `state` is taken as it is. A member reads the live run's state when `runState` answers for it. A growing sequence (chat
 * flow C15) counts its build runs only: its planning run (`plans: true`, kept so) is listed but not counted, and the facts
 * say `planning: true` until its plans became runs (`grow.state` not `done`).
 * @param {object} view  a SequenceView (README S16)
 * @param {{ runState?: (runId: string) => string|undefined }} [opts]
 */
export function groupFactsOf(view, { runState = () => undefined } = {}) {
  const v = view || {};
  const members = (Array.isArray(v.members) ? v.members : []).map((m) => {
    const run = m.run || null;
    const live = run ? toStepState(runState(run)) : null;
    return { title: m.title, state: live || toStepState(m.state), run, ...(m.plans ? { plans: true } : {}) };
  });
  const builds = members.filter((m) => !m.plans);
  const planning = !!(v.grow && typeof v.grow === 'object' && v.grow.state !== 'done');
  return {
    id: v.id, title: v.title, state: v.state,
    done: builds.filter((m) => m.state === 'done').length, total: builds.length, ...(planning ? { planning: true } : {}), members,
  };
}

const EXEC_ID = /^x:(.+):\d+:[^:]+$/;
const TASK_KEY = /^x:(.+):\d+:([^:]+)$/;

/**
 * The task a step key names (a task's execution id, the form EXEC_ID reads): its node and its task id. A step's own
 * key (`x:n_split:1`) names none (chat widgets fixes C10).
 * @param {*} stepKey  a file's `stepKey`
 * @returns {{ node: string, task: string }|null}
 */
export function taskOfStepKey(stepKey) {
  const m = typeof stepKey === 'string' ? TASK_KEY.exec(stepKey) : null;
  return m ? { node: m[1], task: m[2] } : null;
}

/**
 * @param {{ id: string, phaseOrdinal?: number, title?: string|null, nodeId?: string, status?: string }} row  a listTasks row
 * @returns {{ node: string, id: string, title: string, phase: number, status: string }}
 */
export function taskEntryOf(row) {
  const raw = row.nodeId == null ? '' : String(row.nodeId);
  const m = EXEC_ID.exec(raw);
  return { node: m ? m[1] : raw, id: row.id, title: row.title || row.id, phase: row.phaseOrdinal, status: row.status };
}
