// src/shared/run-card.mjs — a followed run's card beside the chat, as data (chat flow plan C8, C9, D11, D23). The card
// is the run page's own status line plus who works and on what: the head's words are the line's headline (runLine),
// so the chat and the run page never disagree. Every run has its own card, a run sequence's runs too: a sequence has no
// card. It keeps one line of its own for the conversation (sequenceLineOf: one stop per member, or the planning run's
// steps then one stop per plan), and its planning run's card comes with the plans that run writes (planRowsOf).
// Pure: data in, data out; imports only src/shared. The browser builds the cards; the server shares the words.
//
// Two rules of ui/public are restated here, as run-progress.mjs and chat-widgets/facts.mjs restate theirs (shared code
// cannot import ui/): the ledger rows (`ledgerRows`, ui/public/graph/run-decor.mjs) and which rows are agents at work
// (the rule of `nowModel`, ui/public/run-overview.mjs: an agent or script step, or a node the graph does not name; a
// role review's slices are none). The check counts are read from the pull request facts stored on the run
// (`run.pr.checks`, the rollup of src/core/git-info.mjs `rollupChecks`, which shared code cannot import either).
import { runQuestionHeading, runStepLabel } from './run-question.mjs';
import { runHeadlineMs } from './run-elapsed.mjs';
import { growStopText, sequenceStopHead } from './run-sequence-words.mjs';
import { BOOKEND_EXECUTION_IDS, KEYED_KINDS } from './graph/constants.mjs';
import { RUN_RECORD_KINDS, readsLikeDocument } from './artifact-kinds.mjs';
import { PAUSE_WORD } from './run-model.mjs';

const BOOKENDS = new Set(BOOKEND_EXECUTION_IDS);
const WORK_KINDS = new Set(KEYED_KINDS);
/** Run statuses of a run that has ended (run-model's ENDED). */
const ENDED_STATUS = new Set(['done', 'stopped', 'error']);
/** Run statuses in which steps run, so their rows' clocks run too (a draining pause still runs its steps). */
const TICKING = new Set(['starting', 'running', 'pausing']);
/** activityWords' length, and the error line's. */
const ACTIVITY_WORDS_MAX = 60;
const ERROR_TITLE_MAX = 80;
const QUESTION_TEXT_MAX = 200;
/** A tool line in the chat's agents line (its console view cuts the rest by width). */
const TOOL_LINE_MAX = 120;
/** At most this many agent rows; the rest are counted in `more`. */
const AGENT_ROWS = 2;
/** More checks than this draw no strip. */
const STRIP_MAX = 12;
/** A planning run that lists more plans than this draws no more stops (a sequence builds at most 19 after it). */
const PLAN_STOPS_MAX = 20;
const SLOT_WAIT = 'Waiting for a free run slot';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : '');
/** A pull request's address as a link: only http(s), as the old card's isWebUrl (the forge's URL, defence in depth). */
const webUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v) ? v : '');
/** A count: the whole part of a finite number ≥ 0, else 0. */
const countOf = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.floor(x) : 0;
};
const msOf = (v) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? x : 0;
};
/** An epoch-ms anchor: a number, or an ISO time; null for neither. */
const anchorOf = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v) {
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : null;
  }
  return null;
};
const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const OPEN = Object.freeze({ id: 'open', label: 'Open' });
const open = () => ({ ...OPEN });

const VERBS = Object.freeze({
  Read: 'Reading', Edit: 'Editing', Write: 'Editing', MultiEdit: 'Editing', NotebookEdit: 'Editing', Grep: 'Searching',
  Glob: 'Searching',
});

/** A Bash call's description as words after "Running": "Run the invite tests" reads "the invite tests". */
function bashWords(desc) {
  const d = desc.replace(/^runs?\s+/i, '');
  return /^[A-Z][a-z]/.test(d) ? d[0].toLowerCase() + d.slice(1) : d;
}

/** What the harness puts between an agent's role and its helper's name in a log line's `source` (run-harness
 *  _sourceFor): `implementer ▸ Explore the tests`. */
const HELPER_MARK = ' \u25b8 ';

/**
 * A helper's name, from its log line's source; '' for a line with none (an agent's own line).
 * @param {*} source
 * @returns {string}
 */
export function helperLabelOf(source) {
  const s = str(source);
  const at = s.indexOf(HELPER_MARK);
  return at < 0 ? '' : s.slice(at + HELPER_MARK.length).trim();
}

/**
 * What a tool line says a step is doing: the verb by the first word, the rest kept, cut to 60 characters.
 * @param {string} text the line without its arrow (`Read src/a.mjs`)
 * @param {string} [desc] a Bash call's description
 * @returns {string}
 */
export function activityWords(text, desc = '') {
  const t = str(text).replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const cut = t.indexOf(' ');
  const tool = cut < 0 ? t : t.slice(0, cut);
  const rest = cut < 0 ? '' : t.slice(cut + 1);
  const d = str(desc).replace(/\s+/g, ' ').trim();
  let out = t;
  if (tool === 'WebFetch' || tool === 'WebSearch') out = 'Reading the web';
  else if (Object.hasOwn(VERBS, tool) && rest) out = `${VERBS[tool]} ${rest}`;
  else if ((tool === 'Task' || tool === 'Agent') && rest) out = `Starting a helper: ${rest}`;
  else if (tool === 'Bash' && (d || rest)) out = `Running ${d ? bashWords(d) : rest}`;
  return clip(out, ACTIVITY_WORDS_MAX);
}

/**
 * The words of a run's open question, for the route and for a run the tab holds: the heading names the step that asks
 * (`A question from Plan`), never the question; the text is the first question, '' for a form or a workflow review.
 * @param {object|null} pq the question event (`run.pendingQuestion`)
 * @param {object|null} stepper the run's manifest
 * @returns {{heading:string, text:string, count:number}}
 */
export function askWordsOf(pq, stepper) {
  if (!isObj(pq)) return { heading: '', text: '', count: 0 };
  const heading = runQuestionHeading(pq, runStepLabel(stepper, pq.nodeId, pq.agent));
  const qs = Array.isArray(pq.questions) ? pq.questions : null;
  const count = qs ? qs.length : Array.isArray(pq.issues) ? pq.issues.length : 1;
  const plain = pq.kind !== 'form' && pq.kind !== 'workflow';
  const first = plain && qs && isObj(qs[0]) ? str(qs[0].question).trim() : '';
  return { heading, text: clip(first, QUESTION_TEXT_MAX), count };
}

/** Who stopped a run, from its last action's actor (D7): Worca itself (`worca`, `automation`, or an actor that
 *  starts with "worca ", such as the network watch) or a person (every other actor, and none). */
export function stopperOf(by) {
  return by === 'worca' || by === 'automation' || (typeof by === 'string' && by.startsWith('worca ')) ? 'worca' : 'person';
}

/** The run's source branch: its branch record's, else a saved row's. */
function sourceOf(run) {
  return (isObj(run.branch) && str(run.branch.source)) || str(run.sourceBranch);
}

/**
 * The finished words runLine reads (`end`), from the run's stored facts only: the run page reads live Git and pull
 * request state for its own, which a chat card cannot. So a finished card can say less than its page, never
 * something else. null while the run has not ended.
 * @param {{run:object, model:object}} input `model` is runModel's
 * @returns {{key:string, line:string, base:string, prBase:string, pr:{ref:string, href:string}|null, pushed:string}|null}
 */
export function lineEndFor({ run, model } = {}) {
  const r = isObj(run) ? run : {};
  if (!ENDED_STATUS.has(str(r.status))) return null;
  const m = isObj(model) ? model : {};
  const pr = isObj(m.pr) ? m.pr : null;
  const key = pr && pr.id === 'merged' ? 'merged' : pr && pr.id === 'conflicts' ? 'conflicts'
    : pr && pr.id !== 'closed' ? 'in-review'
      : m.state === 'failed' ? 'failed' : m.state === 'stopped' ? 'stopped' : 'done';
  const base = sourceOf(r);
  return {
    key, line: str(m.line), base, prBase: base,
    pr: pr && webUrl(pr.url) ? { ref: pr.number != null ? `PR #${pr.number}` : 'Pull request', href: pr.url } : null,
    pushed: '',
  };
}

/** run-model's clock rule (restated: it is not exported): "14:30" on the day of `now`, "Sat 14:30" on another. */
function clockText(ms, now) {
  const day = (t) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  const hm = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
  const ref = Number.isFinite(now) ? now : ms;
  return day(ms) === day(ref) ? hm : `${new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(ms)} ${hm}`;
}

/** The pause row's text: when the usage limit behind the pause resets, else '' (the caller says the default). */
function resetText(iso, now) {
  const t = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return '';
  const at = clockText(t, now);
  return !Number.isFinite(now) || t > now ? `It resets at ${at}` : `It reset at ${at}`;
}

/** Why a run paused, as the pause row's text (chat widgets fixes C5): one sentence per reason the run model names
 *  (`PAUSE_WORD`); any other reason (`model_confirm`, an error, a person's own pause) says the default. */
export const PAUSE_TEXT = Object.freeze({
  usage_limit: 'Usage limit reached', cost_pipeline: 'Cost limit reached', cost_total: 'Total budget reached',
  cost_pipeline_policy: 'Team cap reached', cost_total_policy: 'Team total reached', drain: 'Paused for a restart',
});
const pauseText = (reason) => (typeof reason === 'string' && Object.hasOwn(PAUSE_WORD, reason)
  && Object.hasOwn(PAUSE_TEXT, reason) ? PAUSE_TEXT[reason] : '');

/** How big an ended run's change is (chat widgets fixes C5), from its results (src/core/ask/run-card-extras.mjs
 *  `runCardResults`: `filesChanged`, `additions`, `deletions`); null while it runs, and for no file changed. */
function changesOf(results, ended) {
  if (!ended || !isObj(results)) return null;
  const files = countOf(results.filesChanged);
  return files > 0 ? { files, added: countOf(results.additions), removed: countOf(results.deletions) } : null;
}

/** The pull request's checks as `{ passed, total, cells }`, from the stored counts; null without them. Skipped checks
 *  are not in `total`, and a failure the base branch has too is in `inherited`, not in `failed`. */
function checksOf(pr) {
  const c = isObj(pr) && isObj(pr.checks) ? pr.checks : null;
  if (!c) return null;
  const total = countOf(c.total);
  const failed = countOf(c.failed) + countOf(c.inherited);
  const pending = countOf(c.pending);
  const passed = Math.max(0, total - failed - pending);
  const size = passed + failed + pending;
  const cells = size > STRIP_MAX ? null : [
    ...Array(passed).fill('done'), ...Array(failed).fill('failed'),
    ...Array.from({ length: pending }, (_, i) => (i === 0 ? 'work' : 'wait')),
  ];
  return { passed, total, cells };
}

/** The graph's nodes by id. */
function nodesOf(stepper) {
  const map = new Map();
  const nodes = isObj(stepper) && isObj(stepper.graph) && Array.isArray(stepper.graph.nodes) ? stepper.graph.nodes : [];
  for (const n of nodes) if (isObj(n) && n.id && !map.has(n.id)) map.set(n.id, n);
  return map;
}

/** The rows at work: the ledger's execution rows (bookends dropped) still in flight on an agent or script step. */
function workingRows(run, nodes) {
  return (Array.isArray(run.steps) ? run.steps : []).filter((x) => {
    if (!isObj(x) || !x.executionId || BOOKENDS.has(x.executionId) || x.status !== 'start') return false;
    const n = nodes.get(x.nodeId);
    return (!n || WORK_KINDS.has(n.kind || 'agent')) && !/^role-/.test(String(x.taskId || ''));
  });
}

/**
 * The rows at work with their words, newest first. While the run asks (`pq`), the asking row holds: found by its
 * execution, else by its step, else every row.
 * @returns {Array<{x:object, step:object|null, node:object|null, label:string, item:string, words:string,
 *   idle:boolean}>} `step` is the row's stop on the line; `label` the step's name, `item` a task row's title ('' for a
 *   step's own row), `words` what its newest tool line says it does (`Working` with none)
 */
function workersOf(r, l, activity, pq) {
  const nodes = nodesOf(r.stepper);
  const rows = TICKING.has(str(r.status)) ? workingRows(r, nodes).reverse() : [];
  let marked = new Set();
  if (pq) {
    let hit = rows.filter((x) => pq.executionId && x.executionId === pq.executionId);
    if (!hit.length && pq.nodeId != null) hit = rows.filter((x) => x.nodeId === pq.nodeId);
    if (!hit.length && pq.nodeId == null) hit = rows;
    marked = new Set(hit);
  }
  const lineSteps = l && Array.isArray(l.steps) ? l.steps : [];
  const stepOf = (id) => lineSteps.find((s) => isObj(s) && s.id === id) || null;
  const acts = isObj(activity) ? activity : {};
  return rows.map((x) => {
    const step = stepOf(x.nodeId);
    const node = nodes.get(x.nodeId) || null;
    const a = Object.hasOwn(acts, x.executionId) && isObj(acts[x.executionId]) ? acts[x.executionId] : null;
    return {
      x, step, node,
      label: step && step.label ? step.label : String((node && (node.label || node.key)) || x.nodeId || ''),
      item: x.kind === 'task' && x.title ? String(x.title) : '',
      words: (a && activityWords(a.text, a.desc)) || 'Working',
      idle: marked.has(x),
    };
  });
}

/** A result: the one action an ended run leaves (first match, by the pull request, then the state). It has no words:
 *  the head says how the run ended. */
function resultOf(m, { canCreatePr }) {
  const pr = isObj(m.pr) ? m.pr : null;
  const viewPr = () => (webUrl(pr.url) ? { id: 'view-pr', label: 'View PR', href: pr.url } : open());
  if (pr && pr.id === 'conflicts') return { act: { id: 'fix-conflicts', label: 'Fix conflicts' } };
  if (pr && pr.id !== 'closed') return { act: viewPr() };
  // A finished run with nothing to ship (the model offers no action: a run that changed nothing, a Folder run, one
  // without a project) only opens.
  const ships = !Array.isArray(m.actions) || m.actions.length > 0;
  if (m.state === 'ready' && canCreatePr && ships) return { act: { id: 'create-pr', label: 'Create PR' } };
  return { act: open() };
}

/** What a run is started with, never its card's file: its prompt, a workspace's description, and the plan and the files
 *  handed to it (copied under `extras/`, src/core/artifacts.mjs). */
export const START_KINDS = Object.freeze(new Set(['prompt', 'workspace-description']));
const startedWith = (f) => START_KINDS.has(str(f.kind)) || /^extras[\\/]/.test(str(f.relPath || f.path));
/** Worca's own record about the run (C8): a record kind written with no step. A step's file is the run's, whatever its
 *  port calls its kind. */
const ownRecord = (f) => RUN_RECORD_KINDS.has(str(f.kind)) && (f.nodeId === null || f.nodeId === undefined || f.nodeId === '');
const pathOf = (f) => str(f.relPath || f.path);

/**
 * The card's file (chat widgets fixes C8). What the run was started with, Worca's own records and every row but the
 * newest of a path are left out; of the rest, the newest that reads like a document, else the newest.
 * @param {Array<{relPath?:string, path?:string, kind?:string, nodeId?:string|null}>|null} files the run's artifacts,
 *   oldest first
 * @param {{taken?:boolean}} [opts] `taken`: the chat already lists the run's files, so the card shows none
 * @returns {{path:string, name:string, more:number, list:object[]}|null} `more`: the other paths counted; `list`: the
 *   rows counted, oldest first, as they were handed in
 */
export function fileOf(files, { taken = false } = {}) {
  const kept = (Array.isArray(files) ? files : []).filter((f) => isObj(f) && pathOf(f) && !startedWith(f) && !ownRecord(f));
  const newest = new Map();                           // path → the index of its newest row
  kept.forEach((f, i) => newest.set(pathOf(f), i));
  const list = kept.filter((f, i) => newest.get(pathOf(f)) === i);
  if (taken === true || !list.length) return null;
  let pick = list[list.length - 1];
  for (let i = list.length - 1; i >= 0; i -= 1) if (readsLikeDocument(pathOf(list[i]))) { pick = list[i]; break; }
  const path = pathOf(pick);
  return { path, name: path.split(/[\\/]/).pop(), more: list.length - 1, list };
}

/**
 * A run's card (C8).
 * @param {{run:object, model:object, line?:object|null, activity?:object,
 *   files?:Array<{relPath?:string, path?:string, kind?:string, nodeId?:string|null}>|null, fileTaken?:boolean,
 *   canCreatePr?:boolean, now?:number, results?:object|null}} input
 *   `model` is runModel's, `line` runLine's (with lineEndFor's end); `activity` is `{ [executionId]: { text, desc, at } }`;
 *   `files` are the run's artifacts, oldest first, each with its kind and its step; `fileTaken`: the chat lists them;
 *   `results` the server's read of the run's results (`filesChanged`, `additions`, `deletions`).
 * @returns {object} the RunCard: `state`, `word`, `short`, `sub`, `prRef` (the sub when it is the pull request's ref, the
 *   headline linking it; else ''), `clock`, `line`, `strip`, `wait`, `agents`, `agentCount`, `more`, `file`, `result`,
 *   `changes`
 */
export function runCardOf({ run, model, line = null, activity = {}, files = null, fileTaken = false, canCreatePr = false, now,
  results = null } = {}) {
  const r = isObj(run) ? run : {};
  const m = isObj(model) ? model : {};
  const l = isObj(line) ? line : null;
  const status = str(r.status);
  const ended = ENDED_STATUS.has(status);
  const state = str(m.state);
  const parked = state === 'paused';
  const pr = isObj(m.pr) ? m.pr : null;
  const headline = l && isObj(l.headline) ? l.headline : null;

  // The clock: the run's own, standing still while it is parked; a finished run shows its headline time.
  const clock = !status ? null : ended ? { ms: runHeadlineMs(r) ?? 0, since: null }
    : { ms: msOf(r.elapsedMs), since: parked ? null : anchorOf(r.elapsedSince) };

  // The wait row, first match: it says what the head does not.
  const pq = isObj(r.pendingQuestion) && !ended ? r.pendingQuestion : null;
  const setup = str(r.setupStage);
  let wait = null;
  let strip = null;
  if (pq) {
    const w = askWordsOf(pq, r.stepper);
    wait = { kind: 'ask', title: w.heading, text: w.text, act: { id: 'answer', label: 'Answer' } };
  } else if (!ended && setup.startsWith(SLOT_WAIT)) {
    const inner = /\(([^)]*)\)/.exec(setup.slice(SLOT_WAIT.length));
    wait = { kind: 'clock', title: 'Waiting for a free slot', text: inner ? inner[1].trim() : '', act: null };
  } else if (!ended && r.execEnvWaiting) {
    wait = { kind: 'clock', title: 'Waiting for a sandbox', text: '', act: null };
  } else if (parked && status === 'pausing') {
    wait = { kind: 'pause', title: 'Pausing', text: '', act: null };   // it still works: nothing to resume yet
  } else if (parked) {
    // An automatic pause records no action, so an older one of a person can still be there: the reason is asked first.
    const a = isObj(r.lastAction) ? r.lastAction : null;
    const byYou = !!a && a.kind === 'pause' && !r.pauseReason && stopperOf(a.by) === 'person';
    // What the model offers decides the action: an interrupted run that can never resume only opens.
    const resumes = Array.isArray(m.actions) && m.actions.includes('resume');
    wait = { kind: 'pause', title: byYou ? 'Paused by you' : 'Paused',
      // When it resets, else why it paused, else the default (a model to confirm waits for the resume itself).
      text: resumes ? resetText(r.limitResetAt, now) || pauseText(r.pauseReason) || 'Nothing runs until you resume'
        : 'It cannot be resumed',
      act: resumes ? { id: 'resume', label: 'Resume' } : open() };
  } else if (state === 'failed') {
    const first = str(r.error).split(/\r?\n/)[0].trim();
    wait = { kind: 'failed', title: first ? clip(first, ERROR_TITLE_MAX) : 'It stopped with an error', text: '', act: open() };
  } else if (state === 'stopped' && isObj(r.reviewStop) && str(r.reviewStop.reason)) {
    wait = { kind: 'failed', title: 'Stopped by the reviewer', text: clip(str(r.reviewStop.reason), QUESTION_TEXT_MAX), tip: str(r.reviewStop.reason), act: open() };
  } else if (status === 'done' && pr && pr.id === 'running') {
    const c = checksOf(r.pr);
    wait = { kind: 'clock', title: 'Waiting for checks', text: c ? `${c.passed} of ${c.total} passed` : '', act: null };
    strip = c ? c.cells : null;
  }

  // Who works: the rows in flight, newest first, at most two. While the run asks, the asking step's row holds.
  const workers = workersOf(r, l, activity, pq);
  const agents = workers.slice(0, AGENT_ROWS).map((w) => ({
    key: String(w.x.executionId),
    name: w.item || w.label,
    doing: w.idle ? 'Holds until you answer' : w.words,
    time: { ms: msOf(w.x.activeMs), since: w.idle ? null : anchorOf(w.x.runningSince) },
    fam: w.step ? str(w.step.fam) : str(w.node && w.node.color) || (w.node && w.node.kind === 'script' ? 'amber' : 'blue'),
    icon: w.step ? str(w.step.icon) : '',
    idle: w.idle,
  }));
  if (!workers.length && state === 'starting') {
    agents.push({ key: 'worca', name: 'Worca', doing: setup || 'Getting the run ready', time: null, fam: 'slate', icon: '', idle: false });
  }
  const extra = workers.length - Math.min(workers.length, AGENT_ROWS);
  const busy = workers.length ? workers[0].step : null;
  const waiting = busy && isObj(busy.tasks) && Array.isArray(busy.tasks.cells) ? busy.tasks.cells.filter((c) => c === 'todo').length : 0;
  const more = [extra > 0 ? `+${plural(extra, 'more agent')}` : '',
    waiting > 0 ? (waiting === 1 ? '1 task waits' : `${waiting} tasks wait`) : ''].filter(Boolean).join(' · ');

  // The file the run wrote that is worth a look (fileOf), none when the column already lists the run's files.
  const file = fileOf(files, { taken: fileTaken === true });

  // The result, once the run ended: a failed run has its wait row instead, and pending checks hold it back.
  const result = !ended || state === 'failed' || (status === 'done' && pr && pr.id === 'running') ? null
    : resultOf(m, { canCreatePr });

  return {
    state,
    word: headline ? str(headline.title) : str(m.word),
    short: str(m.word),                                // the folded card's word (chat widgets fixes C5)
    sub: headline ? str(headline.sub) : '',
    // The pull request's ref when the sub is it (the headline links it: merged, in review, conflicts), else ''.
    prRef: headline && str(headline.href) ? str(headline.sub) : '',
    clock, line: l, strip, wait, agents, agentCount: workers.length, more, file, result,
    changes: changesOf(results, ended),               // the size of the change (chat widgets fixes C5)
  };
}

/** The execution a helper's record belongs to: its own `executionId`, else its step key when that is one (`x:…`). */
function subExecOf(rec) {
  if (str(rec.executionId)) return rec.executionId;
  return /^x:/.test(str(rec.stepKey)) ? rec.stepKey : '';
}

/** The helpers at work under one execution, oldest first: each its kind (`Explore`; `Helper` for one that names none),
 *  its task (the words it was started with) and its newest tool line, as written ('' for none yet). */
function helpersOf(r, executionId, act) {
  const said = act && isObj(act.subs) ? act.subs : {};
  return (Array.isArray(r.subAgents) ? r.subAgents : [])
    .filter((h) => isObj(h) && h.id && h.status === 'running' && subExecOf(h) === executionId)
    .map((h) => {
      const label = str(h.label);
      const a = label && Object.hasOwn(said, label) && isObj(said[label]) ? said[label] : null;
      return { key: String(h.id), name: str(h.subagentType) || 'Helper', item: label, line: a ? toolLine(a.text) : '' };
    });
}

/** A tool line as the console says it: one line, cut to 120 characters. */
function toolLine(text) {
  return clip(str(text).replace(/\s+/g, ' ').trim(), TOOL_LINE_MAX);
}

/**
 * Who works now, for the chat's agents line: every agent at work, newest first, each its step's name, its task (a task
 * agent's title, else '') and what it does: in the words its row on the run's card says (`doing`) and as its newest
 * tool line, as written (`line`, '' for none yet). An agent the run's open question holds is `idle` and waits for the
 * answer. `subs` are its helpers at work (the run's `subAgents`), oldest first. Empty when nobody works: a run that
 * only starts has no Worca row here.
 * @param {{run:object, line?:object|null, activity?:object}} input `line` is runLine's (the steps' names); `activity`
 *   is `{ [executionId]: { text, desc, at, subs?: { [helper's name]: { text, desc, at } } } }`
 * @returns {Array<{key:string, name:string, item:string, doing:string, line:string, idle:boolean,
 *   subs:Array<{key:string, name:string, item:string, line:string}>}>}
 */
export function workingAgentsOf({ run, line = null, activity = {} } = {}) {
  const r = isObj(run) ? run : {};
  const pq = isObj(r.pendingQuestion) && !ENDED_STATUS.has(str(r.status)) ? r.pendingQuestion : null;
  const acts = isObj(activity) ? activity : {};
  return workersOf(r, isObj(line) ? line : null, activity, pq).map((w) => {
    const id = String(w.x.executionId);
    const a = Object.hasOwn(acts, id) && isObj(acts[id]) ? acts[id] : null;
    return { key: id, name: w.label, item: w.item, doing: w.idle ? 'Waits for your answer' : w.words,
      line: a ? toolLine(a.text) : '', idle: w.idle, subs: helpersOf(r, id, a) };
  });
}

// ---- a run sequence (C9)

/** A member's state as a stop's state. */
const MEMBER_STEP = Object.freeze({
  done: 'done', working: 'running', 'needs-you': 'asking', paused: 'paused', failed: 'failed', stopped: 'stopped',
  waiting: 'todo', skipped: 'skipped', canceled: 'skipped',
});
/** The sequence's state as the line's tone (done is review with a pull request). */
const SEQ_TONE = Object.freeze({ canceled: 'stopped', stopped: 'failed', 'needs-you': 'asking', working: 'running', waiting: 'starting' });
/** The sentence's word for the bubble's stop, by tone. */
const SAY_WORD = Object.freeze({ running: 'running', asking: 'waiting for you', paused: 'paused', failed: 'failed',
  stopped: 'stopped', starting: 'waiting' });
const SETTLED_STEP = new Set(['done', 'skipped']);
const SETTLED_MEMBER = new Set(['done', 'skipped', 'canceled']);

/** A sequence's members in position order, its planning member (a growing one's member 1) and its build members. */
function partsOf(v) {
  const members = (Array.isArray(v.members) ? v.members : []).filter(isObj)
    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const grow = isObj(v.grow) ? v.grow : null;
  const first = grow ? members.find((m) => m.plans) || members[0] || null : null;
  return { members, grow, first, builds: members.filter((m) => m !== first) };
}

/** A stop's tooltip, as runLine words a step's. */
function stopText(label, state, ended) {
  if (state === 'running') return `${label} · running`;
  if (state === 'todo') return `${label} · ${ended ? 'not reached' : 'not started'}`;
  if (state === 'skipped') return `${label} · not run`;
  return `${label} · ${state}`;
}

/** A stop with a step's own keys. */
function stopOf(id, label, state, ended) {
  return { id, label, kind: 'run', fam: 'slate', icon: '', col: 0, state, round: 1, waits: false, tasks: null,
    text: stopText(label, state, ended) };
}

/** Why a stopped sequence stopped: a growth stop's one sentence (C15, growStopText), else the stop's head. */
function stopWords(v, grow) {
  const s = isObj(v.stop) ? v.stop : null;
  if (!s) return '';
  return growStopText({ stop: s, grow, members: v.members }) || sequenceStopHead({ title: str(s.title), reason: s.reason, reviewReason: s.reviewReason });
}

/**
 * A run sequence as one line in runLine's shape, which the run page's painter takes (C9).
 * @param {{view:object, head?:{line:object, tasks?:Array<{title:string}>}|null}} input `view` is the SequenceView, with
 *   C15's `grow` and `members[].plans` when it grows; `head.line` is the planning run's own line, when the caller has
 *   it, and `head.tasks` the titles of the plans its step with task cells lists (the cells carry none).
 * @returns {object} the line
 */
export function sequenceLineOf({ view, head = null } = {}) {
  const v = isObj(view) ? view : {};
  const { members, grow, first, builds } = partsOf(v);
  const hl = isObj(head) && isObj(head.line) && Array.isArray(head.line.steps) && head.line.steps.length ? head.line : null;
  const seqState = str(v.state);
  const url = isObj(v.pr) ? webUrl(v.pr.url) : '';
  const tone = seqState === 'done' ? (url ? 'review' : 'done') : Object.hasOwn(SEQ_TONE, seqState) ? SEQ_TONE[seqState] : 'starting';
  const full = tone === 'done' || tone === 'review';
  const ended = tone === 'failed' || tone === 'stopped';
  const memberStop = (m, label = str(m.title)) => stopOf(`m${m.position}`, label, MEMBER_STEP[m.state] || 'todo', ended);

  // The stops: a plain sequence's members; a growing one's planning run (its own steps), then its build runs, or
  // before it grew, one stop per plan its step with task cells lists (a display guess: no workflow is named).
  const steps = [];
  let headCount = 0;
  let cells = null;
  if (grow) {
    if (hl) {
      for (const s of hl.steps) steps.push({ ...s });
      headCount = hl.steps.length;
      const withTasks = hl.steps.find((s) => isObj(s) && isObj(s.tasks) && countOf(s.tasks.total) > 0);
      cells = withTasks ? withTasks.tasks : null;
    } else if (first) {
      steps.push(memberStop(first, 'Plan'));
      headCount = 1;
    }
    if (builds.length) for (const m of builds) steps.push(memberStop(m));
    else if (cells) {
      const titles = isObj(head) && Array.isArray(head.tasks) ? head.tasks : [];
      const n = Math.min(countOf(cells.total), PLAN_STOPS_MAX);
      for (let k = 0; k < n; k += 1) {
        const t = isObj(titles[k]) ? str(titles[k].title) : '';
        steps.push(stopOf(`p${k + 1}`, t || `Plan ${k + 1}`, 'todo', ended));
      }
    } else steps.push(stopOf('build', 'Build', 'todo', ended));
  } else for (const m of members) steps.push(memberStop(m));
  steps.forEach((s, i) => { if (i >= headCount) s.col = i; });
  const n = steps.length;

  // The bubble's stop: the planning run's own while it is the current member (its cells, chip, arrow and parked steps
  // pass through), else the first stop neither done nor skipped.
  const firstCurrent = !!first && !SETTLED_MEMBER.has(first.state) && headCount > 0;
  let cur = -1;
  if (!full) {
    if (firstCurrent) {
      const own = hl ? Number(hl.cur) : -1;
      if (Number.isInteger(own) && own >= 0 && own < headCount) cur = own;
      else {
        const k = steps.findIndex((s, i) => i < headCount && !SETTLED_STEP.has(s.state));
        cur = k >= 0 ? k : 0;
      }
    } else {
      const from = grow ? headCount : 0;
      cur = steps.findIndex((s, i) => i >= from && !SETTLED_STEP.has(s.state));
    }
  }
  const passHead = firstCurrent && !!hl;

  // The headline.
  const built = builds.filter((m) => m.state === 'done').length;
  const nowAt = (list) => {
    const m = list.find((x) => x.state === 'working') || list.find((x) => !SETTLED_MEMBER.has(x.state));
    return m ? list.indexOf(m) + 1 : list.length;
  };
  let title = 'Waiting';
  let sub = '';
  if (seqState === 'working') {
    if (grow && (!builds.length || (first && first.state === 'working'))) {
      title = 'Planning';
      sub = cells ? `${countOf(cells.done)} of ${countOf(cells.total)} plans` : hl && isObj(hl.headline) ? str(hl.headline.sub) : '';
    } else if (grow) {
      title = 'Building';
      sub = `plan ${nowAt(builds)} of ${builds.length}`;
    } else {
      title = 'Working';
      sub = `run ${nowAt(members)} of ${members.length}`;
    }
  } else if (seqState === 'needs-you') {
    title = 'Needs you';
    const m = members.find((x) => x.state === 'needs-you' || x.state === 'paused');
    sub = m && m.state === 'paused' ? 'paused' : '1 question';
  } else if (seqState === 'stopped') {
    title = 'Stopped';
    sub = stopWords(v, grow);
  } else if (seqState === 'canceled') {
    title = 'Stopped';
    sub = 'the rest was canceled';
  } else if (seqState === 'done') {
    title = url ? 'Pull request open' : 'Done';
    sub = `${built} of ${builds.length} built`;
  }

  const S = cur >= 0 ? steps[cur] : null;
  const prev = full ? (n ? steps[n - 1].label : '') : cur > 0 ? steps[cur - 1].label : '';
  const next = !full && cur >= 0 && cur + 1 < n ? steps[cur + 1].label : '';
  return {
    key: steps.map((s) => s.id).join(','), tone, full,
    headline: { title, sub, href: '' },
    steps, cur, also: [],
    at: S ? { index: cur, of: n, label: S.label } : null,
    parked: passHead && Array.isArray(hl.parked) ? hl.parked.map((p) => ({ ...p })) : [],
    arrow: passHead && isObj(hl.arrow) ? { ...hl.arrow } : null,
    chip: passHead && isObj(hl.chip) ? { ...hl.chip } : null,
    foot: { prev, word: next ? 'Next:' : '', next },
    say: S ? `Step ${cur + 1} of ${n}: ${S.label}, ${SAY_WORD[tone] || title.toLowerCase()}` : sub ? `${title}, ${sub}` : title,
    sayKey: [S ? S.id : '', tone].join('|'),
    loops: [],
  };
}

/** A plan's row, by its task's state (a task cell's word is read too): a written plan is done. */
const TASK_ROW = Object.freeze({
  pending: ['todo', ''], todo: ['todo', ''], running: ['work', 'Planning'], now: ['work', 'Planning'], start: ['work', 'Planning'],
  done: ['done', 'Done'], failed: ['failed', 'Failed'], fail: ['failed', 'Failed'], error: ['failed', 'Failed'],
});

/**
 * A planning run's plans, one row each (D23): the tasks of its step with task cells. A row says how far the PLAN is
 * (not started, planning, done): the run that builds a plan has its own card, so a row never says "building". A row
 * whose task has a file of its own opens it (C10); a plan with no file yet is no button.
 * @param {{tasks?:Array<{title:string, state:string, file?:string}>|null, run?:string|null}} input  `run`: the
 *   planning run's pipeline id, the run the files are of
 * @returns {{sub:string, rows:Array<{mark:string, text:string, end:string, opens?:{file:{run:string, path:string}}}>}|null}
 *   null with no task
 */
export function planRowsOf({ tasks = null, run = null } = {}) {
  const list = (Array.isArray(tasks) ? tasks : []).filter(isObj);
  if (!list.length) return null;
  const rows = list.map((t) => {
    const [mark, end] = Object.hasOwn(TASK_ROW, t.state) ? TASK_ROW[t.state] : ['todo', ''];
    const row = { mark, text: str(t.title), end };
    return str(t.file) && str(run) ? { ...row, opens: { file: { run, path: t.file } } } : row;
  });
  const done = list.filter((t) => t.state === 'done').length;
  return { sub: `${done} of ${list.length} done`, rows };
}
