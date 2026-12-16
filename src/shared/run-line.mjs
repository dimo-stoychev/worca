// src/shared/run-line.mjs — the run page's one-line status bar, as a model (run page restyle, plan 1). ONE pure
// function turns a run and its graph into the line: one stop per workflow step, each step's state and round, the
// bubble's step, the task cells of a step that fans out, who sent work back to whom and with how many issues, which
// steps wait under the line, the finished colour, the headline, the footer, each step's text and one sentence for
// screen readers. The painter (ui/public/run-line.mjs) draws it and keeps whatever it needs between frames: this file
// has no state, never changes its input and never throws.
import { stepOrder, loopSpans } from './graph/steps.mjs';
import { sanitizeIcon } from './graph/manifest.mjs';
import { DEFAULT_MAX_CYCLES, BOOKEND_EXECUTION_IDS, KEYED_KINDS } from './graph/constants.mjs';
import { askWhat } from './run-progress.mjs';
import { runModel } from './run-model.mjs';

const BOOKENDS = new Set(BOOKEND_EXECUTION_IDS);
/** A row in one of these has finished: an `active` entry whose own row reads so is no longer in flight. */
const TERMINAL_ROW = new Set(['done', 'error', 'stopped', 'paused']);
/** Run statuses in which an in-flight step runs. */
const LIVE_STATUS = new Set(['running', 'starting', 'pausing']);
const PARKED_STATUS = new Set(['paused', 'pausing', 'interrupted']);
const ENDED_STATUS = new Set(['done', 'stopped', 'error']);
/** The line's tone for each runModel state (C9); `needs-you` through a pull request reads `review`. */
const TONE = Object.freeze({
  starting: 'starting', waiting: 'starting', working: 'running', 'needs-you': 'asking', paused: 'paused',
  failed: 'failed', stopped: 'stopped', ready: 'done', 'in-review': 'review', merged: 'merged',
});
const FULL_TONES = new Set(['done', 'review', 'merged']);
/** Tones in which a step that sent work back waits under the line; an ended run parks nothing. */
const WAIT_TONES = new Set(['running', 'asking', 'paused']);
/** The most task cells a step draws: a junk task count (1e12) must not build an array that big. */
const TASK_CELLS_MAX = 10000;
/** The headline's verb for a step's stage tag; a step without one says its own name (Q3). */
const VERB = Object.freeze({ plan: 'Planning', build: 'Building', review: 'Reviewing' });
/** The sentence's word for the bubble's step, by tone. */
const SAY_WORD = Object.freeze({ running: 'running', asking: 'waiting for you', paused: 'paused', failed: 'failed',
  stopped: 'stopped' });

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** A timestamp as epoch ms: a token's `firedAt` is a number, a row's `startedAt` an ISO string. NaN if neither. */
const msOf = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);
const plural = (k, word) => `${k} ${word}${k === 1 ? '' : 's'}`;
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
/** A status line's " · " parts; none for an empty or missing line. */
const partsOf = (line) => (typeof line === 'string' && line ? line.split(' · ') : []);
/** What follows `mark` in `line`, '' when it is not there. */
const after = (line, mark) => {
  const s = typeof line === 'string' ? line : '';
  const i = s.indexOf(mark);
  return i >= 0 ? s.slice(i + mark.length) : '';
};
/** A task count as the line reads it: the whole part of a finite number ≥ 0, else 0 (`Array(8.5)` throws). */
const countOf = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
};
/** A span's allowance as the scheduler reads it: a finite number ≥ 1, else the default. */
const maxCyclesOf = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 ? v : DEFAULT_MAX_CYCLES);

/** The graph a v2 manifest carries: its nodes (first of one id wins) and the wires whose ends both name a node. */
function graphOf(stepper) {
  if (!(stepper && typeof stepper === 'object' && stepper.version === 2 && stepper.graph
    && Array.isArray(stepper.graph.nodes))) return null;
  const byId = new Map();
  for (const n of stepper.graph.nodes) {
    if (isObj(n) && typeof n.id === 'string' && !byId.has(n.id)) byId.set(n.id, n);
  }
  const wires = (Array.isArray(stepper.graph.wires) ? stepper.graph.wires : [])
    .filter((w) => w && w.from && w.to && byId.has(w.from.node) && byId.has(w.to.node));
  return { byId, wires };
}

/**
 * The part of the line that depends on the graph alone, for a caller that caches it.
 * @param {object} stepper a v2 manifest
 * @returns {{key:string, steps:{id:string, label:string, kind:string, fam:string, icon:string, col:number,
 *   fans:boolean}[], spans:{wireId:string, from:string, fromPort:string, to:string, senders:number[],
 *   targets:number[], maxCycles:number}[]}}
 */
export function lineSteps(stepper) {
  const g = graphOf(stepper);
  if (!g) return { key: '', steps: [], spans: [] };
  const steps = stepOrder(stepper).map(({ id, col }) => {
    const cell = g.byId.get(id);
    const inputs = cell.ports && Array.isArray(cell.ports.inputs) ? cell.ports.inputs : [];
    // A step fans out when an `expands` input of it is wired (the scheduler's expandsTrigger).
    const fans = inputs.some((p) => p && p.expands && g.wires.some((w) => w.to.node === id && w.to.port === p.id));
    return {
      id,
      label: String(cell.label || cell.key || cell.id),
      kind: cell.kind,
      fam: typeof cell.color === 'string' && cell.color ? cell.color : cell.kind === 'script' ? 'amber' : 'blue',
      icon: sanitizeIcon(cell.icon),
      col,
      fans,
    };
  });
  const index = new Map(steps.map((s, i) => [s.id, i]));
  const at = (ids) => ids.filter((id) => index.has(id)).map((id) => index.get(id));
  const spans = loopSpans(stepper).map((s) => ({
    wireId: s.wireId,
    from: s.from,
    fromPort: s.fromPort,
    to: s.to,
    senders: at(s.senders),
    targets: at(s.targets),
    // The scheduler's rule: a wire with no usable maxCycles allows the default (`null - 1` would spend every wire).
    maxCycles: maxCyclesOf(s.maxCycles),
  }));
  return { key: steps.map((s) => s.id).join(','), steps, spans };
}

/** A graph handed in by the caller, checked: step entries that are objects, span ends that index a step. */
function graphFrom(input, stepper) {
  const g = isObj(input) && Array.isArray(input.steps) && Array.isArray(input.spans) ? input : lineSteps(stepper);
  const steps = g.steps.filter(isObj);
  const inRange = (list) => (Array.isArray(list) ? list : []).filter((j) => Number.isInteger(j) && j >= 0 && j < steps.length);
  const spans = g.spans.filter(isObj).map((s) => ({ ...s, senders: inRange(s.senders), targets: inRange(s.targets),
    maxCycles: maxCyclesOf(s.maxCycles) }));
  return { key: typeof g.key === 'string' ? g.key : '', steps, spans };
}

/** The run as runModel reads it: `steps` and `active` that are arrays, so a junk saved state cannot throw there. */
const modelRun = (run) => ({ ...run, steps: Array.isArray(run.steps) ? run.steps : [],
  active: Array.isArray(run.active) ? run.active : [] });

/**
 * The run's one-line status bar.
 * @param {{run?:object, model?:object, end?:object|null, graph?:object, held?:string}} input
 *   `run`: the state runProgress reads, plus `wireDeliveries` and `gate`; `model`: runModel(run) as the page has it;
 *   `end`: null while live, else the card head's finished words (`{ key, line, base, prBase, pr, pushed }`);
 *   `graph`: lineSteps(run.stepper), when the caller keeps it;
 *   `held` (Shaper slice 8): the words of an answer held for another run's turn. The question is no open question
 *   then: its step reads paused, and the words are the headline and the sentence's. Read only while the run asks.
 * @returns {object} the line (see the plan's C4)
 */
export function runLine(input) {
  const inp = isObj(input) ? input : {};
  const run = isObj(inp.run) ? inp.run : {};
  const graph = graphFrom(inp.graph, run.stepper);
  const model = isObj(inp.model) && typeof inp.model.state === 'string' && Object.hasOwn(TONE, inp.model.state)
    ? inp.model : runModel(modelRun(run));
  const asks = model.state === 'needs-you' && !model.prNeeds;
  const held = asks && typeof inp.held === 'string' ? inp.held : '';
  const tone = held ? 'paused' : model.state === 'needs-you' && model.prNeeds ? 'review' : TONE[model.state];
  const full = FULL_TONES.has(tone);
  const status = String(run.status || '');

  // Execution rows: bookends and rows with no execution or node dropped (run-progress's ledger, restated).
  const rows = (Array.isArray(run.steps) ? run.steps : [])
    .filter((r) => isObj(r) && r.executionId && r.nodeId != null && !BOOKENDS.has(r.executionId));
  // Per node, its executions in the order they began (a fanned-out parent's slices are one), and its last row.
  const execs = new Map();
  const lastAt = new Map();
  rows.forEach((r, i) => {
    const key = String(r.parentExecutionId || r.executionId);
    if (!execs.has(r.nodeId)) execs.set(r.nodeId, new Map());
    const mine = execs.get(r.nodeId);
    if (!mine.has(key)) mine.set(key, { first: i, rows: [] });
    mine.get(key).rows.push(r);
    lastAt.set(r.nodeId, i);
  });
  const latestRun = (id) => (execs.has(id) ? [...execs.get(id).values()].at(-1) : null);
  // In flight: an `active` entry, unless its own row has already finished (the frame before `active` resyncs).
  const own = new Map(rows.map((r) => [r.executionId, r]));
  const flying = new Map();
  for (const a of Array.isArray(run.active) ? run.active : []) {
    if (!isObj(a) || a.nodeId == null) continue;
    const row = own.get(a.executionId);
    if (row && TERMINAL_ROW.has(row.status)) continue;
    if (!flying.has(a.nodeId)) flying.set(a.nodeId, []);
    flying.get(a.nodeId).push(a.executionId);
  }
  /** Some row belongs to execution `x` (its own row, or a slice of it). */
  const carries = (x) => rows.some((r) => r.executionId === x || r.parentExecutionId === x);

  const index = new Map(graph.steps.map((s, i) => [s.id, i]));
  // The asking step: the step the question names, or the first one reached walking in from the helper card it names.
  const g = graphOf(run.stepper);
  const walkIn = (id, seen) => {
    if (seen.has(id)) return -1;
    seen.add(id);
    if (index.has(id)) return index.get(id);
    const n = g && g.byId.get(id);
    if (!n || KEYED_KINDS.includes(n.kind)) return -1;
    for (const w of g.wires) {
      if (w.to.node !== id) continue;
      const j = walkIn(w.from.node, seen);
      if (j >= 0) return j;
    }
    return -1;
  };
  const pq = isObj(run.pendingQuestion) ? run.pendingQuestion : null;
  const asking = asks && pq && pq.nodeId != null ? walkIn(pq.nodeId, new Set()) : -1;

  const stateOf = (id, j) => {
    if (j === asking) return held ? 'paused' : 'asking';
    if (flying.has(id) && LIVE_STATUS.has(status)) return 'running';
    const latest = latestRun(id);
    if (!latest) return status === 'done' ? 'skipped' : 'todo';
    const has = (s) => latest.rows.some((r) => r.status === s);
    if (has('error')) return 'failed';
    if (has('paused')) return 'paused';
    if (has('stopped')) return 'stopped';
    if (has('start')) return PARKED_STATUS.has(status) ? 'paused' : ENDED_STATUS.has(status) ? 'stopped' : 'running';
    return 'done';
  };
  const roundOf = (id) => {
    let n = 0;
    for (const e of execs.has(id) ? execs.get(id).values() : []) {
      for (const r of e.rows) n = Math.max(n, Number(r.ordinal ?? r.cycle) || 1);
    }
    for (const x of flying.get(id) || []) n = Math.max(n, Number(String(x).split(':')[2]) || 1);
    return n;
  };
  // The task cells of a step that fans out (C8), from its latest run's slices: one per `phaseOrdinal|taskId`, its
  // last row counting, placed after the earlier phases' tasks. While the step's newest execution is in flight with no
  // row yet (a fix listed in `active` before its row), the slices are an older run's: none.
  const taskFacts = isObj(run.progressFacts) && isObj(run.progressFacts.tasks) ? run.progressFacts.tasks : {};
  const tasksOf = (s) => {
    const latest = s.fans && !(flying.get(s.id) || []).some((x) => !carries(x)) ? latestRun(s.id) : null;
    const slices = new Map();
    const phases = new Map();
    for (const r of latest ? latest.rows : []) {
      if (r.kind !== 'task') continue;
      slices.set(`${r.phaseOrdinal ?? ''}|${r.taskId ?? r.executionId}`, r);
      phases.set(String(r.phaseOrdinal ?? ''), { ord: Number(r.phaseOrdinal), size: countOf(r.taskTotal) });
    }
    if (!slices.size) return null;
    const known = Object.hasOwn(taskFacts, s.id) ? countOf(taskFacts[s.id]) : 0;
    const seen = [...phases.values()].reduce((n, p) => n + p.size, 0);
    const total = Math.min(Math.max(known, seen, slices.size), TASK_CELLS_MAX);
    // Each phase's first position: the tasks of the phases with a smaller ordinal (one sort, then running sums).
    const offset = new Map();
    const byOrd = [...phases.values()].filter((p) => !Number.isNaN(p.ord))
      .sort((a, b) => (a.ord < b.ord ? -1 : a.ord > b.ord ? 1 : 0));
    for (let i = 0, sum = 0; i < byOrd.length; i += 1) {
      if (!offset.has(byOrd[i].ord)) offset.set(byOrd[i].ord, sum);
      sum += byOrd[i].size;
    }
    const cells = Array(total).fill('todo');
    let done = 0;
    for (const r of slices.values()) {
      if (r.status === 'done') done += 1;
      const pos = (offset.get(Number(r.phaseOrdinal)) ?? 0) + Number(r.taskIndex) - 1;
      if (!Number.isInteger(pos) || pos < 0 || pos >= total) continue;
      cells[pos] = r.status === 'done' ? 'done' : r.status === 'error' ? 'fail' : 'now';
    }
    return { total, done, cells };
  };
  const steps = graph.steps.map((s, j) => ({
    id: s.id, label: s.label, kind: s.kind, fam: s.fam, icon: s.icon, col: s.col,
    state: stateOf(s.id, j), round: roundOf(s.id), waits: false, tasks: tasksOf(s), text: '',
  }));

  // The bubble's step (C6).
  const newestStep = (pred) => {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      if (pred(rows[i]) && index.has(rows[i].nodeId)) return index.get(rows[i].nodeId);
    }
    return -1;
  };
  const leftmost = (pred) => steps.findIndex(pred);
  let cur = -1;
  if (!full && tone !== 'starting') {
    cur = asking >= 0 ? asking : leftmost((s) => s.state === 'running');
    if (cur < 0 && tone === 'paused') cur = leftmost((s) => s.state === 'paused');
    if (cur < 0 && tone === 'failed') cur = newestStep((r) => r.status === 'error');
    if (cur < 0 && tone === 'stopped') cur = leftmost((s) => s.state === 'stopped' || s.state === 'paused');
    if (cur < 0) cur = newestStep(() => true);
  }
  const also = cur < 0 ? [] : steps.map((s, j) => (j !== cur && s.state === 'running' ? j : -1)).filter((j) => j >= 0);

  const deliveries = isObj(run.wireDeliveries) ? run.wireDeliveries : {};
  const loops = graph.spans.map((sp) => {
    const used = Number(deliveries[sp.wireId]) || 0;
    return { wireId: sp.wireId, senders: [...sp.senders], targets: [...sp.targets], used, spent: used >= sp.maxCycles - 1 };
  });

  // Send-backs (C7). A delivery of a span is an execution of its `to` node whose trigger holds the loop wire, at
  // that execution's first row. The gap: the scheduler lists the target in `active` before its row exists, so a
  // target with no row yet takes the delivery at the end of the ledger once the sender's token fired in its last row.
  const tokens = isObj(run.tokens) ? run.tokens : {};
  const gateWire = isObj(run.gate) ? run.gate.wireId : undefined;
  const deliveredAt = graph.spans.map((sp) => {
    const at = [];
    for (const e of execs.has(sp.to) ? execs.get(sp.to).values() : []) {
      if (e.rows.some((r) => isObj(r.trigger) && Array.isArray(r.trigger.wireIds) && r.trigger.wireIds.includes(sp.wireId))) {
        at.push(e.first);
      }
    }
    if (index.has(sp.to) && flying.has(sp.to) && flying.get(sp.to).some((x) => !carries(x)) && gateWire !== sp.wireId) {
      const token = Object.hasOwn(tokens, `${sp.from}.${sp.fromPort}`) ? tokens[`${sp.from}.${sp.fromPort}`] : null;
      const fired = isObj(token) ? msOf(token.firedAt) : NaN;
      const since = lastAt.has(sp.from) ? msOf(rows[lastAt.get(sp.from)].startedAt) : NaN;
      if (Number.isFinite(fired) && Number.isFinite(since) && fired >= since) at.push(rows.length);
    }
    return at.length ? Math.max(...at) : -1;
  });
  // Who waits under the line: a step that sent work back to a step left of it, and has not run since.
  const waiting = [];
  if (WAIT_TONES.has(tone)) {
    steps.forEach((s, j) => {
      if (j === cur || flying.has(s.id) || !lastAt.has(s.id)) return;
      let best = null;
      graph.spans.forEach((sp, k) => {
        if (!sp.senders.includes(j) || sp.targets.includes(j) || !sp.targets.some((t) => t < j)) return;
        const d = deliveredAt[k];
        if (d > lastAt.get(s.id) && (!best || d > best.d)) best = { j, t: Math.min(...sp.targets), wireId: sp.wireId, d };
      });
      if (best) waiting.push(best);
    });
  }
  for (const w of waiting) steps[w.j].waits = true;
  // The arrow: the newest send-back into the bubble's step (a tie on one OR row: the larger j), until the target
  // has finished a run since.
  let arrow = null;
  const intoCur = waiting.filter((w) => w.t === cur);
  if (intoCur.length) {
    const top = intoCur.reduce((a, b) => (b.d > a.d || (b.d === a.d && b.j > a.j) ? b : a));
    const target = steps[top.t];
    const latest = latestRun(target.id);
    const open = !lastAt.has(target.id) || lastAt.get(target.id) < top.d
      || (!!latest && latest.first >= top.d && target.state !== 'done');
    if (open) {
      const facts = isObj(run.progressFacts) && isObj(run.progressFacts.reviews) ? run.progressFacts.reviews : {};
      let issues = null;
      for (const w of intoCur) {
        if (w.d !== top.d) continue;
        const id = steps[w.j].id;
        const fact = Object.hasOwn(facts, id) && isObj(facts[id]) ? facts[id] : null;
        if (fact && Number(fact.pass) === steps[w.j].round) issues = (issues || 0) + (Number(fact.blocking) || 0);
      }
      const ownLoop = loops.find((l) => l.wireId === top.wireId);
      arrow = { j: top.j, t: top.t, wireId: top.wireId, issues, last: !!ownLoop && ownLoop.spent };
    }
  }
  const chip = cur >= 0 && steps[cur].round >= 2 ? { n: steps[cur].round, last: arrow ? arrow.last : false } : null;
  const last = !!chip && chip.last;

  // Words (C10, C11).
  const n = steps.length;
  const S = cur >= 0 ? steps[cur] : null;
  const taskWords = (s) => (s && s.tasks && s.tasks.total >= 2
    ? `task ${Math.min(s.tasks.done + 1, s.tasks.total)} of ${s.tasks.total}` : '');
  const stageOf = (s) => {
    const cell = g && g.byId.get(s.id);
    return cell && typeof cell.progressStage === 'string' ? cell.progressStage : '';
  };
  const verb = (s) => (Object.hasOwn(VERB, stageOf(s)) ? VERB[stageOf(s)] : s.label);
  const allDone = n > 0 && steps.every((s) => s.state === 'done');
  const ran = steps.filter((s) => s.state !== 'skipped' && s.state !== 'todo').length;
  const countWords = !n ? '' : allDone ? (n === 1 ? '1 step passed' : `all ${n} steps passed`) : `${ran} of ${n} steps ran`;

  const liveHead = () => {
    if (held) return [held, ''];
    const deciding = isObj(run.stepper) && isObj(run.stepper.auto) && run.stepper.auto.status === 'deciding';
    if ((tone === 'starting' || tone === 'running') && deciding) return ['Choosing the workflow', ''];
    if (tone === 'starting') {
      const p = partsOf(model.line);
      return p.length ? [p[0], p.slice(1).join(' · ')] : ['Starting', ''];
    }
    if (tone === 'running') {
      if (!S) return ['Starting', ''];
      if (arrow) {
        const from = steps[arrow.j].label;
        return ['Fixing', arrow.issues ? `${plural(arrow.issues, 'issue')} from ${from}` : `sent back by ${from}`];
      }
      if (taskWords(S)) return [verb(S), taskWords(S)];
      if (also.length) return [verb(S), `${also.length + 1} steps at once`];
      if (S.round >= 2) return [verb(S), `round ${S.round}`];
      if (stageOf(S)) return [verb(S), S.label];
      return [S.label, `step ${cur + 1} of ${n}`];
    }
    if (tone === 'asking') {
      const asked = pq && Array.isArray(pq.questions) ? pq.questions.length : 0;
      return asked ? ['Waiting for your answer', plural(asked, 'question')] : ['Waiting for you', askWhat(pq)];
    }
    const word = tone === 'failed' ? 'Failed' : tone === 'stopped' ? 'Stopped' : status === 'pausing' ? 'Pausing'
      : run.resumePending ? 'Resuming' : status === 'interrupted' ? 'Interrupted' : 'Paused';
    const sub = S && S.tasks && S.tasks.done < S.tasks.total ? taskWords(S) : '';
    return [S ? `${word} at ${S.label}` : word, sub];
  };
  // Finished: the card head's words (`end`, the page's), shaped for the line. A sub naming the pull request links it.
  const end = isObj(inp.end) ? inp.end : null;
  const finishedHead = () => {
    const ref = end && isObj(end.pr) ? String(end.pr.ref || '') : '';
    const withPr = (title) => [title, ref, ref ? String(end.pr.href || '') : ''];
    const key = end ? end.key : null;
    if (key === 'merged') return withPr(end.base ? `Merged into ${end.base}` : 'Merged');
    if (key === 'in-review' && model.state === 'in-review') return ['Pull request open', after(end.line, 'In review · '), ''];
    if (key === 'in-review') return withPr(partsOf(end.line)[0] || 'Finished');
    if (key === 'conflicts') return withPr(end.prBase ? `Conflicts with ${end.prBase}` : 'Conflicts with the base branch');
    if (key === 'watch-stopped') return ['Watch stopped', after(model.line, 'Watch stopped · '), ''];
    if (key === 'push' && end.pushed) return [String(end.pushed), '', ''];
    const p = end ? partsOf(end.line) : [];
    const at = p[0] === 'Needs you' && p.length > 1 ? 1 : 0;
    const title = !p.length ? 'Finished' : at ? cap(p[1]) : p[0];
    return [title, p.length <= 1 && tone === 'done' ? countWords : p.slice(at + 1).join(' · '), ''];
  };
  const [title, sub, href = ''] = full ? finishedHead() : liveHead();

  // The footer: the bubble's two neighbours, whatever their state.
  const nextAt = full ? -1 : cur >= 0 ? (cur + 1 < n ? cur + 1 : -1) : (n ? 0 : -1);
  const prev = full ? (n ? steps[n - 1].label : '') : cur > 0 ? steps[cur - 1].label : '';
  const next = nextAt >= 0 ? steps[nextAt].label : '';
  const ended = tone === 'failed' || tone === 'stopped';
  const footWord = !next ? '' : ended ? (steps[nextAt].state === 'todo' ? 'Not reached:' : '') : 'Next:';

  // Each step's text: the tooltip and what a screen reader says on it.
  steps.forEach((s, j) => {
    const parked = waiting.find((w) => w.j === j);
    if (parked) s.text = `${s.label} · sent it back to ${steps[parked.t].label}, runs again after the fix`;
    else if (s.state === 'running') {
      s.text = [`${s.label} · running`, taskWords(s), s.round >= 2 ? `round ${s.round}` : '',
        j === cur && last ? 'last allowed round' : ''].filter(Boolean).join(', ');
    } else if (s.state === 'todo') s.text = `${s.label} · ${ended ? 'not reached' : 'not started'}`;
    else if (s.state === 'skipped') s.text = `${s.label} · not run`;
    else s.text = `${s.label} · ${s.state}`;
  });

  // One sentence for screen readers; the painter speaks it when it changes.
  let say = title;
  if (S) {
    say = [`Step ${cur + 1} of ${n}: ${S.label}`, held || SAY_WORD[tone], taskWords(S), S.round >= 2 ? `round ${S.round}` : '',
      last ? 'last allowed round' : ''].filter(Boolean).join(', ');
    if (arrow) say += `. Sent back by ${steps[arrow.j].label}`;
    if (waiting.length) say += `. Waiting under the line: ${waiting.map((w) => steps[w.j].label).join(', ')}`;
    if (also.length) say += `. Also running: ${also.map((j) => steps[j].label).join(', ')}`;
  } else if (full && n) say = `${title}. ${cap(countWords)}`;
  // The held words are part of the sentence, and they change with the reader's wording.
  const sayKey = [S ? S.id : '', tone, S ? S.round : 0, arrow ? steps[arrow.j].id : '', full ? 1 : 0].join('|') + (held ? `|${held}` : '');

  return {
    key: graph.key, tone, full,
    headline: { title, sub, href },
    steps, cur, also,
    at: cur >= 0 ? { index: cur, of: steps.length, label: steps[cur].label } : null,
    parked: waiting.map(({ j, t, wireId }) => ({ j, t, wireId })), arrow, chip,
    foot: { prev, word: footWord, next },
    say, sayKey,
    loops,
  };
}
