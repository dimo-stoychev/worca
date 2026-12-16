// ui/public/run-workflow-card.mjs — the Live workflow card's model (run page restyle 12, C11): the run page Overview's
// last card shows the run's workflow, whole in a 300px well or, on a narrow run screen while the run goes, the running
// step alone in a 260px well. Its words come from the run status line (S3: its tone, `at` and `foot`), and its switch
// is one choice for every run (D15). Pure: no DOM, no module of its own; app.js paints it (paintWorkflowCard).

/** The switch's one stored choice, for every run: '1' or '0'. Until the person switches once, each state opens as drawn. */
export const WORKFLOW_OPEN_KEY = 'worca-cc.run.showWorkflow';
/** The wells' heights: the whole graph at the static host's height (graph/run-hosts.mjs STATIC_HOST_H), the step lower. */
export const WELL_H = { whole: 300, step: 260 };

// The line's tones (src/shared/run-line.mjs) a run has ended in, and those whose card opens while nothing is stored.
const ENDED_TONES = new Set(['failed', 'stopped', 'done', 'review', 'merged']);
const OPEN_TONES = new Set(['starting', 'running', 'asking', 'failed']);
const FINISHED_TONES = new Set(['done', 'review', 'merged']);
// Without a line, the run's own status.
const ENDED_STATUS = new Set(['done', 'stopped', 'error']);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The status beside the title: the running step and its place, where a parked or ended run is, or how much ran. */
function statusOf(line, { count, ran, running }) {
  if (!line) return '';
  const tone = line.tone;
  const at = line.at && line.at.label ? line.at : null;
  const pos = at ? ` · step ${at.index + 1} of ${at.of}` : '';
  if (FINISHED_TONES.has(tone)) {
    if (!count) return 'Finished';
    if (ran === count) return count === 1 ? 'Finished · 1 step done' : `Finished · all ${plural(count, 'step')} done`;
    return `Finished · ${ran} of ${plural(count, 'step')} done`;
  }
  const where = { paused: 'Paused', failed: 'Failed', stopped: 'Stopped' }[tone];
  if (where) return at ? `${where} at ${at.label}${pos}` : where;
  if (!at) return '';
  if (tone === 'running') return running > 1 ? `${at.label} and ${running - 1} more are running${pos}` : `${at.label} is running${pos}`;
  if (tone === 'asking') return `${at.label} is asking${pos}`;
  return '';
}

/** The step view's caption: "After <prev> · next <next>", in the line's footer words. */
function captionOf(line) {
  const foot = line && line.foot ? line.foot : {};
  const parts = [];
  if (foot.prev) parts.push(`After ${foot.prev}`);
  const word = String(foot.word || '').replace(/:$/, '').toLowerCase();
  if (word && foot.next) parts.push(`${word} ${foot.next}`);
  return parts.join(' · ');
}

/**
 * What the card says and shows.
 * @param {object} o
 * @param {boolean} o.graph    the run has a graph manifest (isGraphManifest)
 * @param {string} [o.status]  the run's status, read only without a line
 * @param {object|null} o.line the run status line (runLineFor), or null
 * @param {number} o.count     the workflow's steps (stepOrder's length)
 * @param {number} o.ran       those steps that ran (not pending, not skipped)
 * @param {number} o.running   those steps running now
 * @param {boolean} o.narrow   the run screen is narrow (runScreenNarrow)
 * @param {'1'|'0'|null} o.stored the switch's stored choice
 * @returns {{show:boolean, title:string, statusText:string, caption:string, switchLabel:string, open:boolean, view:'whole'|'step'}}
 */
export function workflowCard({ graph = false, status = '', line = null, count = 0, ran = 0, running = 0, narrow = false, stored = null } = {}) {
  const tone = line ? line.tone : '';
  const ended = line ? ENDED_TONES.has(tone) : ENDED_STATUS.has(String(status || '').toLowerCase());
  let open;
  if (stored === '1') open = true;
  else if (stored === '0') open = false;
  else open = line ? OPEN_TONES.has(tone) : !ended;
  return {
    show: !!graph,
    title: ended ? 'Workflow' : 'Live workflow',
    statusText: statusOf(line, { count, ran, running }),
    caption: captionOf(line),
    switchLabel: ended ? 'Show the workflow' : 'Show the live workflow',
    open,
    view: narrow && !ended ? 'step' : 'whole',
  };
}

// The blocked-storage fallback (private mode, site data off): a working store never sets it, so two stores never
// share a choice (run-head.mjs's showRoute memo).
let openMemo = null;
/** The stored choice: '1', '0' or null. `store` defaults to globalThis.localStorage, read inside the try: its getter
 *  throws under blocked site data. */
export function workflowOpenStored(store) {
  try {
    const s = store === undefined ? globalThis.localStorage : store;
    const v = s.getItem(WORKFLOW_OPEN_KEY);
    return v === '1' || v === '0' ? v : null;
  } catch {
    return openMemo;
  }
}
/** Store the person's choice for every run ('0' too: off is a choice). */
export function setWorkflowOpen(on, store) {
  const v = on ? '1' : '0';
  try {
    const s = store === undefined ? globalThis.localStorage : store;
    s.setItem(WORKFLOW_OPEN_KEY, v);
  } catch {
    openMemo = v;
  }
}
