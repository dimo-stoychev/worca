// src/shared/run-ring.mjs — the status ring of a list row, as a model. The Chats list and the Runs list draw a run's
// state as a ring that fills as the workflow's real steps finish (ui/public/status-ring.mjs paints it): which form a
// run state draws, how far it is filled, a group's ring, and the real step a row's line names. Pure: built on runModel's
// output and the run page's line (run-line.mjs), so a step here is a step there. No state, never throws.
import { runLine } from './run-line.mjs';
import { ordinal } from './run-progress.mjs';

/** The forms the ring draws. Needs you and Failed keep the status dot's "?" and "!", and so does a look the ring has no
 *  form for (a finished run its PR raises, a PR nobody read): runRing answers null for those. */
export const RING_FORMS = Object.freeze(['starting', 'working', 'paused', 'stopped', 'waiting', 'finished', 'in-review', 'merged']);
const FORM_OF = Object.freeze({ starting: 'starting', working: 'working', paused: 'paused', stopped: 'stopped', waiting: 'waiting',
  ready: 'finished', 'in-review': 'in-review', merged: 'merged' });
/** The forms that show how far the run is: an arc. */
const ARC = new Set(['working', 'paused', 'stopped']);
/** A step in one of these began and did not finish. */
const BEGUN = new Set(['running', 'asking', 'paused', 'stopped', 'failed']);
const FINISHED = new Set(['ready', 'in-review', 'merged']);

const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const lineOf = (run, model) => runLine({ run, model });

/**
 * How far a run is, 0..1: its finished steps, plus the share of each step that began (its finished tasks out of all
 * its tasks, else half a step), out of all its steps. A step that sent work back waits to run again: not finished.
 * A run with no graph falls back to the run progress (`model.progress.fraction`), else 0.
 * @param {object} run    the state runModel reads
 * @param {object} [model] runModel(run), when the caller has it
 */
export function ringFill(run, model = null) {
  const steps = isObj(run) ? lineOf(run, model).steps : [];
  if (!steps.length) return clamp01(model && model.progress ? model.progress.fraction : 0);
  let sum = 0;
  for (const s of steps) {
    if (BEGUN.has(s.state)) sum += s.tasks && s.tasks.total > 0 ? s.tasks.done / s.tasks.total : 0.5;
    else if (s.state === 'done' && !s.waits) sum += 1;
  }
  return clamp01(sum / steps.length);
}

function ringOf(model, fill) {
  const m = isObj(model) ? model : null;
  const form = m && !m.prUnknown ? FORM_OF[m.state] : null;
  if (!form) return null;
  const arc = ARC.has(form);
  const fraction = arc ? fill() : FINISHED.has(m.state) ? 1 : 0;
  // A git run that is ready reads Finished; a run with nothing to ship says its own word (Applied, Discarded, Done).
  const word = form === 'finished' ? (m.word && m.word !== 'Ready' ? m.word : 'Finished') : m.word;
  return { form, fraction, pulse: !!m.pulse, label: arc ? `${word}, ${Math.round(fraction * 100)}% of its steps done` : word };
}

/**
 * One run's ring: `{ form, fraction, pulse, label }` (`label` names it for a screen reader), or null where the row
 * keeps its status dot.
 * @param {object} model runModel(run)
 * @param {object} run
 */
export function runRing(model, run) {
  return ringOf(model, () => ringFill(run, model));
}

/** What one run adds to its group's ring: 1 once it finished (a PR that raises it changes nothing), its own fill while
 *  it is under way, 0 before it starts. */
export function ringValue(model, run) {
  const m = isObj(model) ? model : {};
  if (FINISHED.has(m.state) || m.prNeeds) return 1;
  if (m.state === 'waiting' || m.state === 'starting') return 0;
  return ringFill(run, m);
}

/**
 * A group's ring: the form of the group's state, filled by the average of its runs.
 * @param {object} model   groupModel(group); its `members` are the runs' models, in order
 * @param {object[]} runs  the runs groupModel was given, in the same order
 */
export function groupRing(model, runs) {
  const models = isObj(model) && Array.isArray(model.members) ? model.members : [];
  const list = Array.isArray(runs) ? runs : [];
  return ringOf(model, () => (models.length ? clamp01(models.reduce((a, mm, i) => a + ringValue(mm, list[i]), 0) / models.length) : 0));
}

/**
 * The real step a run is at, as a row's line names it: `{ label, detail }`, or null when it is at none (not begun,
 * finished, no graph). `detail`, while it works: "2nd pass" on a step that runs again, "task 3 of 8" on a step with
 * tasks, "2 steps at once" beside others.
 */
export function stepAt(model, run) {
  if (!isObj(run)) return null;
  const l = lineOf(run, model);
  const s = l.cur >= 0 ? l.steps[l.cur] : null;
  if (!s) return null;
  let detail = '';
  if (l.tone === 'running') {
    if (s.round >= 2) detail = `${ordinal(s.round)} pass`;
    else if (s.tasks && s.tasks.total >= 2) detail = `task ${Math.min(s.tasks.done + 1, s.tasks.total)} of ${s.tasks.total}`;
    else if (l.also.length) detail = `${l.also.length + 1} steps at once`;
  }
  return { label: s.label, detail };
}
