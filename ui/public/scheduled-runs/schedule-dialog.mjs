// ui/public/scheduled-runs/schedule-dialog.mjs
// The New schedule dialog (boards 6-8 of "Schedules, reimagined"): three numbered steps, What should run?, When?
// and Check, with Cancel / Schedule. Three modes:
//   new   all three steps; the result carries the task, the target and the workflow (it posts through `submit`);
//   edit  a repeating schedule: step 1 is read-only text and the presets leave out Once and After a run;
//   when  the New run form's Schedule… / Change…: no step 1; it resolves the pick for the form.
// Every sentence and state line comes from schedule-dialog-words.mjs; the rules are checked with the same recurrence
// module the server and the CLI use, so what the Check step says is what will run.
//
// openScheduleDialog(opts) -> Promise<result|null>
//   result (once):   { scheduledFor: ISO-with-Z, ifMissed, graceMin }
//   result (repeat): { repeat: { rule, overlap, maxFailures }, ifMissed, graceMin }
//   result (after):  { after: { kind, id, title }, afterPolicy, sourceFromPrevious? }
//   + sync: { beforeRun?, onDiverged? }   only when the Sync block shows, and only what was set
//   + task, target: { kind, projectDir? | workspaceId? }, workflowId, memoryScope (a scoped workflow only; task is then '')
//                                                                      in new mode only

import { normalizeRule, previewOccurrences, zonedToUtc, zonedParts, localDate, isValidTimeZone } from '../../../src/shared/schedule/recurrence.mjs';
import { guardModal } from '../modal-guard.mjs';
import { layoutDialog } from '../dialog-layout.mjs';
import { icon } from '../icons.mjs';
import {
  PRESETS, DAY_NAMES, MONTH_DAYS, monthDayWords, presetOf, ruleOfPreset, checkSentence, onceCheck, afterCheck,
  optionState, quickPicks, firstStarts, fineWords, ruleProblem, NO_FUTURE_RUN,
} from './schedule-dialog-words.mjs';

const GRACE_CHOICES = [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [360, '6 hours'], [720, '12 hours'], [1440, '24 hours']];
const HEADINGS = { new: 'New schedule', edit: 'Edit schedule', when: 'Schedule this run' };
const CONFIRMS = { new: 'Schedule', edit: 'Save', when: 'Set time' };
const NOTE = 'A scheduled run starts only while Worca is running and this computer is awake.';
const pad = (n) => String(n).padStart(2, '0');
const HHMM = /^(\d{1,2}):(\d{2})$/;
const keyOf = (o) => (o ? `${o.kind}:${o.id}` : '');

function browserTimeZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

function h(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'hidden') node.hidden = !!v;
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
}

function selectEl(id, options, value, label) {
  const sel = h('select', { id, class: 'select', 'aria-label': label });
  for (const [v, text] of options) sel.append(h('option', { value: String(v), text }));
  sel.value = String(value);
  return sel;
}
const wrap = (sel) => h('div', { class: 'select-wrap' }, sel);
const field = (id, label, ...control) => h('div', { class: 'field field-compact' }, h('label', { for: id, text: label }), ...control);

/** "08:30" for "8:30"; null when not a time. */
function hhmm(s) {
  const m = HHMM.exec(String(s || '').trim());
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return `${pad(+m[1])}:${m[2]}`;
}

let openDialog = null; // one dialog at a time: its finish()

/** Close the dialog if one is open (a view change must not strand it); it resolves null. */
export function closeScheduleDialog() {
  if (openDialog) openDialog(null);
}

/**
 * @param {object} o
 * @param {'new'|'edit'|'when'} [o.mode]
 * @param {string} [o.heading]        defaults New schedule / Edit schedule / Schedule this run
 * @param {string} [o.confirmLabel]   defaults Schedule / Save / Set time
 * @param {string} [o.task]           new: the task field's text; edit: shown as text
 * @param {Array<{value:string,label:string,kind:'project'|'workspace',projectDir?:string,workspaceId?:string,folder?:boolean}>} [o.targets]
 *                                    folder: a target with no branches (a Folder project, a workspace of Folder projects only)
 * @param {string} [o.target]         the initial target's value
 * @param {string} [o.targetLabel]    edit: shown under the task
 * @param {Array<{id:string,label:string,disabled?:boolean,memoryScope?:true}>} [o.workflows]  memoryScope: the workflow
 *                                    needs a memory scope and no task (new mode asks for the scope in place of the task)
 * @param {string} [o.workflowId]
 * @param {'global'|'project'} [o.memoryScope]  the scope a scoped workflow starts on (default global)
 * @param {object} [o.initial]        { scheduledFor, ifMissed, graceMin } | { rule, overlap, maxFailures, ifMissed, graceMin,
 *                                    runsCount (edit: the runs the series has made) }
 *   | { repeat: { rule, overlap, maxFailures }, ifMissed, graceMin } | { after, afterPolicy, sourceFromPrevious? }, each with `sync`
 * @param {{graceMin:number, ifMissed:string, maxFailures:number}} [o.defaults]
 * @param {(target:object|null) => Promise<object[]>} [o.loadOptions]  the After a run options (AfterOption[])
 * @param {boolean} [o.gitOn]         new mode: show "Start on the branch that run leaves"
 * @param {{show:boolean, beforeRun:boolean|null, shownBeforeRun:boolean, onDiverged:'origin'|'fail'|null}|null} [o.sync]
 * @param {string} [o.warning]
 * @param {(result:object) => Promise<{ok:true}|{error:string}>} [o.submit]
 * @param {() => number} [o.now]
 * @param {string} [o.tz]
 */
export function openScheduleDialog({
  mode = 'new', heading = '', confirmLabel = '', task = '', targets = [], target = null, targetLabel = '',
  workflows = [], workflowId = null, memoryScope = 'global', initial = null, defaults = null, loadOptions = null, gitOn = false,
  sync = null, warning = '', submit = null, now = Date.now, tz: tzOpt = '',
} = {}) {
  closeScheduleDialog();
  if (!HEADINGS[mode]) mode = 'new';
  const isNew = mode === 'new';
  const isEdit = mode === 'edit';
  const init = initial && typeof initial === 'object' ? initial : {};
  const dflt = { graceMin: 360, ifMissed: 'run', maxFailures: 3, ...(defaults || {}) };
  const rule0 = init.rule || init.repeat?.rule || null;
  // The runs a stored series has already made: the server applies an 'after N runs' end against them (runsCount), so
  // Edit must too, or Save ends the series for good. A new series has made none.
  const firedCount = isEdit ? Math.max(0, Math.floor(Number(init.runsCount)) || 0) : 0;
  const targetList = Array.isArray(targets) ? targets : [];
  const workflowList = Array.isArray(workflows) ? workflows : [];

  return new Promise((resolve) => {
    let tz = rule0 && isValidTimeZone(rule0.tz) ? rule0.tz : isValidTimeZone(tzOpt) ? tzOpt : browserTimeZone();
    const openedAt = now();
    // The quick picks mean their words in the zone the dialog shows now: worked out again when the zone changes.
    let picks = quickPicks(openedAt, tz);
    const partsOf = (ms) => { const p = zonedParts(ms, tz); return { date: `${p.y}-${pad(p.m)}-${pad(p.d)}`, time: `${pad(p.hh)}:${pad(p.mm)}` }; };

    // ── state ────────────────────────────────────────────────────────────────
    const presets = PRESETS.filter(([key]) => !isEdit || (key !== 'once' && key !== 'after'));
    const hasAfter = !isEdit && init.after !== undefined;
    const startMs = init.scheduledFor ? Date.parse(init.scheduledFor) : NaN;
    const startOk = Number.isFinite(startMs) && startMs > openedAt;
    const seed = startOk ? null : (picks.find((p) => p.id === 'tonight') || picks[0]);
    const step0 = rule0?.step || null;
    const stepHours = !!step0 && step0.minutes >= 120 && step0.minutes % 60 === 0;
    const storedRange = !!step0 && !!step0.from && !!step0.to && (step0.from !== '00:00' || step0.to !== '23:59');
    const end0 = rule0?.end || {};
    const at0 = rule0?.time || (Array.isArray(rule0?.times) && rule0.times[0]) || (step0 && step0.from !== '00:00' ? step0.from : '') || '02:00';
    const st = {
      preset: rule0 ? presetOf(rule0) : hasAfter ? 'after' : isEdit ? 'daily' : 'once',
      task: String(task || ''),
      target: targetList.some((t) => t.value === target) ? target : (targetList[0]?.value ?? ''),
      workflowId: workflowList.some((w) => w.id === workflowId) ? workflowId : (workflowList[0]?.id ?? null),
      scope: memoryScope === 'project' ? 'project' : 'global',
      quick: startOk ? (picks.find((p) => p.at === startMs)?.id ?? null) : seed?.id ?? null,
      ...(startOk ? partsOf(startMs) : seed ? partsOf(seed.at) : { date: '', time: '' }),
      at: at0,
      days: new Set(rule0?.freq === 'weekly' && rule0.weekdays?.length ? rule0.weekdays : ['mo']),
      monthDay: rule0?.freq === 'monthly' && rule0.monthDay != null ? String(rule0.monthDay) : '1',
      sub: !!(rule0 && (Array.isArray(rule0.times) || step0)),
      plan: step0 ? 'step' : 'times',
      times: Array.isArray(rule0?.times) ? rule0.times.join(', ') : at0,
      stepN: step0 ? (stepHours ? step0.minutes / 60 : step0.minutes) : 15,
      stepUnit: stepHours ? 'hours' : 'minutes',
      between: storedRange,
      // A stored range comes back as it is (00:00-18:00 stays 00:00-18:00); the 09:00-18:00 default is for no range.
      from: storedRange ? step0.from : '09:00',
      to: storedRange ? step0.to : '18:00',
      endType: end0.type === 'until' || end0.type === 'count' ? end0.type : 'never',
      until: end0.until || '',
      count: end0.count || 10,
      overlap: init.overlap || init.repeat?.overlap || 'skip',
      maxFailures: init.maxFailures ?? init.repeat?.maxFailures ?? dflt.maxFailures,
      ifMissed: init.ifMissed || dflt.ifMissed,
      graceMin: init.graceMin ?? dflt.graceMin,
      policy: init.afterPolicy === 'any' ? 'any' : 'done',
      branch: hasAfter || 'sourceFromPrevious' in init ? !!init.sourceFromPrevious : true,
      pick: hasAfter && init.after ? keyOf(init.after) : null,
      optsFor: null, optsList: null, optsLoading: false, optsError: '',
      rulesOpen: false, err: '', busy: false, lastGood: null,
    };
    const stored = hasAfter && init.after ? init.after : null;
    const targetKey = () => (isNew ? st.target : '');
    const keptFor = targetKey();
    const targetObj = () => (isNew ? targetList.find((t) => t.value === st.target) || null : null);
    /** The picked workflow needs a memory scope and no task (Memory defragment). */
    const scoped = () => !!workflowList.find((w) => w.id === st.workflowId)?.memoryScope;
    /** "Start on the branch that run leaves" applies: git on, a run that makes branch work, a target with branches. */
    const canBranch = () => showBranch && !scoped() && !targetObj()?.folder;
    let seq = 0;
    let closed = false;

    // ── build: head ──────────────────────────────────────────────────────────
    const title = h('h1', { id: 'sx-ns-title', class: 'sx-ns-title', text: heading || HEADINGS[mode] });
    const closeBtn = h('button', { type: 'button', class: 'btn btn-quiet btn-pill btn-icon sx-ns-close', 'aria-label': 'Close' }, icon(document, 'x', 18));

    // ── step: What should run? ───────────────────────────────────────────────
    let num = 0;
    const stepHead = (id, words) => h('h2', { id, class: 'sx-ns-step' }, h('span', { class: 'sx-ns-num', 'aria-hidden': 'true', text: String(++num) }), words);
    let taskIn = null; let projectSel = null; let workflowSel = null; let whatSec = null;
    let scopeRow = null; let scopeBox = null; let scopeHint = null;
    if (isNew) {
      taskIn = h('textarea', { id: 'sx-ns-task', class: 'textarea textarea-lg sx-ns-task', 'aria-labelledby': 'sx-ns-q-what', rows: '3' });
      taskIn.value = st.task;
      projectSel = h('select', { id: 'sx-ns-project', class: 'select' });
      const projects = targetList.filter((t) => t.kind !== 'workspace');
      const spaces = targetList.filter((t) => t.kind === 'workspace');
      for (const [label, list] of [['Projects', projects], ['Workspaces', spaces]]) {
        if (!list.length) continue;
        projectSel.append(h('optgroup', { label }, list.map((t) => h('option', { value: t.value, text: t.label }))));
      }
      projectSel.value = st.target;
      workflowSel = h('select', { id: 'sx-ns-workflow', class: 'select' });
      for (const w of workflowList) workflowSel.append(h('option', { value: w.id, text: w.label, disabled: !!w.disabled }));
      if (st.workflowId != null) workflowSel.value = st.workflowId;
      // A scoped workflow (Memory defragment) asks for its memory scope in place of the task.
      scopeBox = h('div', { class: 'sx-ns-scopes', role: 'group', 'aria-labelledby': 'sx-ns-scope-lab' },
        [['global', 'Global'], ['project', 'This project']].map(([key, label]) =>
          h('button', { type: 'button', class: 'filter-chip filter-chip-pill sx-ns-chip', 'aria-pressed': 'false', 'data-scope': key, text: label })));
      scopeHint = h('p', { class: 'sx-ns-hint sx-ns-scope-hint' });
      scopeRow = h('div', { class: 'sx-ns-scope', hidden: true },
        h('span', { id: 'sx-ns-scope-lab', class: 'sx-ns-scope-lab', text: 'Memory' }), scopeBox, scopeHint);
      whatSec = h('section', { class: 'sx-ns-sec' }, stepHead('sx-ns-q-what', 'What should run?'), taskIn,
        h('div', { class: 'sx-ns-pick' },
          h('label', { class: 'sx-ns-lab' }, 'Project', wrap(projectSel)),
          h('label', { class: 'sx-ns-lab' }, 'Workflow', wrap(workflowSel))),
        scopeRow);
    } else if (isEdit) {
      whatSec = h('section', { class: 'sx-ns-sec' }, stepHead('sx-ns-q-what', 'What should run?'),
        h('p', { class: 'sx-ns-task-text', text: st.task }),
        targetLabel ? h('p', { class: 'sx-ns-hint', text: targetLabel }) : null);
    }

    // ── step: When? ──────────────────────────────────────────────────────────
    const presetBox = h('div', { class: 'sx-ns-presets', role: 'group', 'aria-label': 'When' },
      presets.map(([key, label]) => h('button', { type: 'button', class: 'filter-chip filter-chip-pill sx-ns-chip', 'aria-pressed': 'false', 'data-preset': key, text: label })));

    const daysBox = h('div', { class: 'sx-ns-days', role: 'group', 'aria-label': 'Days of the week' },
      Object.entries(DAY_NAMES).map(([d, name]) => h('button', { type: 'button', class: 'filter-chip filter-chip-pill filter-chip-round sx-ns-day', 'aria-pressed': 'false', 'aria-label': name, 'data-day': d, text: name.slice(0, 2) })));
    const monthOpts = MONTH_DAYS.some(([v]) => v === st.monthDay) ? MONTH_DAYS : [...MONTH_DAYS, [st.monthDay, monthDayWords(st.monthDay)]];
    const mdaySel = selectEl('sx-ns-mday', monthOpts, st.monthDay, 'Day of the month');
    mdaySel.classList.add('select-strong');
    const mdayLine = h('div', { class: 'sx-ns-line' }, h('label', { for: 'sx-ns-mday', text: 'On' }), wrap(mdaySel));
    const atIn = h('input', { type: 'time', id: 'sx-ns-at', class: 'input input-strong' });
    const atRow = h('div', { class: 'sx-ns-line sx-ns-at-row' }, h('label', { for: 'sx-ns-at', text: 'At' }), atIn);

    const planSel = selectEl('sx-ns-plan', [['times', 'At set times'], ['step', 'Every few minutes or hours']], st.plan, 'How often');
    const timesIn = h('input', { type: 'text', id: 'sx-ns-times', class: 'input', spellcheck: 'false', placeholder: '09:00, 13:00, 17:00' });
    const timesLine = h('div', { class: 'sx-ns-line' }, h('label', { for: 'sx-ns-times', text: 'Times' }), timesIn);
    const stepIn = h('input', { type: 'number', id: 'sx-ns-step', class: 'input', min: '1', max: '1440' });
    const stepUnitSel = selectEl('sx-ns-step-unit', [['minutes', 'minutes'], ['hours', 'hours']], st.stepUnit, 'Unit');
    const stepLine = h('div', { class: 'sx-ns-line' }, h('label', { for: 'sx-ns-step', text: 'Every' }), stepIn, wrap(stepUnitSel));
    const betweenIn = h('input', { type: 'checkbox', id: 'sx-ns-between' });
    const fromIn = h('input', { type: 'time', id: 'sx-ns-from', class: 'input', 'aria-label': 'From' });
    const toIn = h('input', { type: 'time', id: 'sx-ns-to', class: 'input', 'aria-label': 'To' });
    const rangeDash = h('span', { class: 'sx-ns-range-dash', text: '–' });
    const rangeBox = h('div', { class: 'sx-ns-range' },
      h('label', { class: 'sx-ns-between', for: 'sx-ns-between' }, betweenIn, h('span', { text: 'Only between' })), fromIn, rangeDash, toIn);
    const subBox = h('div', { class: 'sx-ns-sub' },
      h('div', { class: 'sx-ns-line' }, h('label', { for: 'sx-ns-plan', text: 'How often' }), wrap(planSel)), timesLine, stepLine, rangeBox);
    const moreBtn = h('button', { type: 'button', class: 'link-btn link-btn-quiet link-btn-tall sx-ns-more', text: 'More than once a day' });
    const repeatBox = h('div', { class: 'sx-ns-repeat' }, daysBox, mdayLine, atRow, subBox, moreBtn);

    const quickBox = h('div', { class: 'sx-ns-quick', role: 'group', 'aria-label': 'Quick picks' });
    const drawPicks = () => quickBox.replaceChildren(...picks.map((p) => h('button', { type: 'button', class: 'filter-chip filter-chip-pill sx-ns-chip', 'aria-pressed': 'false', 'data-quick': p.id, text: p.label })));
    drawPicks();
    const dateIn = h('input', { type: 'date', id: 'sx-ns-date', class: 'input' });
    const dateTimeIn = h('input', { type: 'time', id: 'sx-ns-date-time', class: 'input input-strong' });
    const onceBox = h('div', { class: 'sx-ns-once' }, quickBox,
      h('div', { class: 'sx-ns-line' }, h('label', { for: 'sx-ns-date', text: 'On' }), dateIn, h('label', { for: 'sx-ns-date-time', text: 'at' }), dateTimeIn));

    const optsBox = h('div', { class: 'sx-ns-opts', role: 'radiogroup', 'aria-label': 'Run to wait for' });
    const optsMsg = h('p', { class: 'sx-ns-opts-msg', role: 'status' });
    const showBranch = isNew && !!gitOn;
    const branchIn = showBranch ? h('input', { type: 'checkbox', id: 'sx-ns-branch', class: 'sx-ns-branch-box' }) : null;
    const branchLab = showBranch ? h('label', { class: 'sx-ns-branch', for: 'sx-ns-branch' }, branchIn, h('span', { text: 'Start on the branch that run leaves' })) : null;
    const branchHint = showBranch ? h('p', { class: 'sx-ns-hint', id: 'sx-ns-branch-hint', hidden: true, text: 'That run’s branch is gone, so this run starts from the project’s usual branch.' }) : null;
    const afterBox = h('div', { class: 'sx-ns-after' }, optsBox, optsMsg, branchLab, branchHint);

    const whenSec = h('section', { class: 'sx-ns-sec' }, stepHead('sx-ns-q-when', 'When?'), presetBox, repeatBox, onceBox, afterBox);

    // ── step: Check, and the rules panel (Change) ────────────────────────────
    const sentenceB = h('b');
    const sentence = h('p', { class: 'sx-ns-sentence' }, 'Worca will run this ', sentenceB, '.');
    const nextBox = h('div', { class: 'sx-ns-next' });
    const fineText = h('span', { class: 'sx-ns-fine-text' });
    const changeBtn = h('button', { type: 'button', class: 'link-btn link-btn-ink link-btn-tall sx-ns-change', 'aria-expanded': 'false', 'aria-controls': 'sx-ns-rules', text: 'Change' });

    const missedSel = selectEl('sx-ns-missed', [['run', 'Start it late'], ['skip', 'Skip it']], st.ifMissed, 'If Worca is not running at that time');
    const graceChoices = GRACE_CHOICES.some(([m]) => m === st.graceMin) ? GRACE_CHOICES : [...GRACE_CHOICES, [st.graceMin, `${st.graceMin} minutes`]];
    const graceSel = selectEl('sx-ns-grace', graceChoices, st.graceMin, 'At most this late');
    const graceField = field('sx-ns-grace', 'At most this late', wrap(graceSel));
    const missedRow = h('div', { class: 'field-grid-2' }, field('sx-ns-missed', 'If Worca is not running then', wrap(missedSel)), graceField);
    const tzLine = h('div', { class: 'sx-ns-tz-line' });
    const tzIn = h('input', { type: 'text', id: 'sx-ns-tz', class: 'input', spellcheck: 'false', list: 'sx-ns-tz-list', 'aria-label': 'Timezone', hidden: true });
    const tzList = h('datalist', { id: 'sx-ns-tz-list' });
    try { for (const z of Intl.supportedValuesOf('timeZone')) tzList.append(h('option', { value: z })); } catch { /* older browser: free text */ }

    const overlapSel = selectEl('sx-ns-overlap', [['skip', 'Skip this one'], ['queue', 'Wait, then start'], ['start', 'Start anyway']], st.overlap, 'If the previous run is still going');
    const failIn = h('input', { type: 'number', id: 'sx-ns-maxfail', class: 'input', min: '0', max: '100', 'aria-label': 'Pause after failures in a row' });
    const endSel = selectEl('sx-ns-end', [['never', 'Never'], ['until', 'On a date'], ['count', 'After a number of runs']], st.endType, 'Ends');
    const untilIn = h('input', { type: 'date', id: 'sx-ns-until', class: 'input', 'aria-label': 'Last day' });
    const countIn = h('input', { type: 'number', id: 'sx-ns-count', class: 'input', min: '1', max: '100000', 'aria-label': 'Number of runs' });
    const repeatRules = h('div', { class: 'sx-ns-rules-repeat' },
      h('div', { class: 'field-grid-2' },
        field('sx-ns-overlap', 'If the previous run is still going', wrap(overlapSel)),
        field('sx-ns-maxfail', 'Pause after failures in a row', failIn, h('small', { class: 'hint', text: '0 never pauses it.' }))),
      field('sx-ns-end', 'Ends', h('div', { class: 'sx-ns-line' }, wrap(endSel), untilIn, countIn)));
    const policySel = selectEl('sx-ns-policy', [['done', 'Do not start'], ['any', 'Start anyway']], st.policy, 'If it fails');
    const policyRow = field('sx-ns-policy', 'If it fails', wrap(policySel));

    // Sync block (#527): only when the host opts in and the form's sync row is showing.
    const showSync = mode === 'when' && !!(sync && sync.show);   // the New run form's pick only
    const syncInit = init.sync || {};
    const syncAutoIn = showSync ? h('input', { type: 'checkbox', id: 'sx-ns-sync-auto', class: 'sw-input' }) : null;
    let syncAutoTouched = false;
    const divergedStart = syncInit.onDiverged ?? sync?.onDiverged ?? '';
    const divergedSel = showSync ? selectEl('sx-ns-sync-diverged',
      [...(sync.onDiverged == null ? [['', 'Project setting']] : []), ['origin', 'Start from origin'], ['fail', 'Don\'t run']], divergedStart, 'If the base has diverged') : null;
    if (showSync) {
      syncAutoIn.checked = !!(syncInit.beforeRun ?? sync.beforeRun ?? sync.shownBeforeRun ?? sync.autoSync);
      syncAutoIn.addEventListener('change', () => { syncAutoTouched = true; });
    }
    const syncRow = showSync ? h('div', { class: 'field-grid-2 sx-ns-sync' },
      h('div', { class: 'field field-compact' }, h('span', { class: 'label', text: 'Sync' }),
        h('label', { class: 'switch-row' }, syncAutoIn, h('span', { class: 'switch' }), h('span', { class: 'txt', text: 'Auto-sync before the run' }))),
      field('sx-ns-sync-diverged', 'If the base has diverged', wrap(divergedSel))) : null;
    /** Only what the person chose: undefined when nothing was set, so no `sync` key at all. */
    const syncResult = () => {
      if (!showSync) return undefined;
      const out = {};
      if (syncAutoTouched || typeof syncInit.beforeRun === 'boolean' || typeof sync.beforeRun === 'boolean') out.beforeRun = syncAutoIn.checked;
      const pick = divergedSel.value;
      if (pick !== '' && (pick !== divergedStart || syncInit.onDiverged != null)) out.onDiverged = pick;
      return Object.keys(out).length ? out : undefined;
    };

    const rules = h('div', { id: 'sx-ns-rules', class: 'sx-ns-rules', hidden: true },
      missedRow, tzLine, tzIn, tzList, repeatRules, policyRow, syncRow,
      isEdit ? null : h('small', { class: 'hint sx-ns-note', text: NOTE }));
    const checkSec = h('section', { class: 'sx-ns-sec' }, stepHead('sx-ns-q-check', 'Check'),
      h('div', { class: 'sx-ns-check' }, sentence, nextBox, h('div', { class: 'sx-ns-fine' }, fineText, changeBtn), rules));

    const warnEl = warning ? h('p', { class: 'sx-ns-warn', text: warning }) : null;
    const err = h('p', { class: 'sx-ns-err', role: 'alert', hidden: true });
    const cancelBtn = h('button', { type: 'button', class: 'btn btn-pill sx-ns-cancel', text: 'Cancel' });
    const confirm = confirmLabel || CONFIRMS[mode];
    const okBtn = h('button', { type: 'button', class: 'btn btn-primary btn-pill sx-ns-ok', text: confirm });

    const card = h('div', { class: 'card sx-ns dlg-sheet' }, title, closeBtn, whatSec, whenSec, checkSec, warnEl, err, cancelBtn, okBtn);
    layoutDialog(card, { head: [title, closeBtn], foot: [cancelBtn, okBtn] });
    const modal = h('div', { id: 'schedule-dialog', class: 'viewer-modal sx-ns-modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sx-ns-title' }, card);

    // ── state -> DOM (fields) ────────────────────────────────────────────────
    atIn.value = st.at; dateIn.value = st.date; dateTimeIn.value = st.time;
    timesIn.value = st.times; stepIn.value = String(st.stepN); betweenIn.checked = st.between; fromIn.value = st.from; toIn.value = st.to;
    failIn.value = String(st.maxFailures); untilIn.value = st.until; countIn.value = String(st.count);
    if (branchIn) branchIn.checked = st.branch;

    // ── the rule, the instant, the options ───────────────────────────────────
    const isRepeat = () => st.preset !== 'once' && st.preset !== 'after';
    const endOf = () => (st.endType === 'until' ? { type: 'until', until: st.until }
      : st.endType === 'count' ? { type: 'count', count: Number(st.count) } : { type: 'never' });
    function currentRule() {
      const part = !st.sub ? { time: st.at }
        : st.plan === 'times' ? { times: st.times.split(/[\s,]+/).filter(Boolean) }
          : { step: { minutes: Number(st.stepN) * (st.stepUnit === 'hours' ? 60 : 1), ...(st.between ? { from: st.from, to: st.to } : {}) } };
      const rule = ruleOfPreset(st.preset, { ...part, days: [...st.days], monthDay: st.monthDay, tz, keep: rule0 });
      rule.end = endOf();
      return normalizeRule(rule, { todayLocal: localDate(now(), tz) });
    }
    const hasFutureRun = (rule) => previewOccurrences(rule, now(), 1, { firedCount }).length > 0;
    function onceInstant() {
      const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(st.date);
      const t = HHMM.exec(st.time);
      if (!d || !t) return null;
      return zonedToUtc({ y: +d[1], m: +d[2], d: +d[3], hh: +t[1], mm: +t[2] }, tz);
    }

    /** The options the list shows: a stored pick the answer does not hold goes first, kept. */
    function allOptions() {
      if (!st.optsList) return [];
      const list = st.optsList;
      if (stored && targetKey() === keptFor && !list.some((o) => keyOf(o) === keyOf(stored))) {
        return [{ kind: stored.kind, id: stored.id, title: stored.title || null, kept: true }, ...list];
      }
      return list;
    }
    const picked = () => allOptions().find((o) => keyOf(o) === st.pick) || null;
    function pickDefault() {
      const all = allOptions();
      if (!all.some((o) => keyOf(o) === st.pick)) st.pick = all[0] ? keyOf(all[0]) : null;
    }
    /** Ask for the options of the current target. Never paints itself (paint() calls it). */
    function load() {
      const my = ++seq;
      st.optsFor = targetKey();
      st.optsError = '';
      const t = targetObj();
      if (typeof loadOptions !== 'function' || (isNew && !t)) {
        st.optsLoading = false; st.optsList = []; pickDefault();
        return;
      }
      st.optsLoading = true; st.optsList = null;
      Promise.resolve().then(() => loadOptions(t)).then(
        (list) => ({ list: Array.isArray(list) ? list : [] }),
        () => ({ failed: true }),
      ).then((answer) => {
        if (closed || my !== seq) return;                    // a newer target's request owns the list
        st.optsLoading = false;
        if (answer.failed) { st.optsList = []; st.optsError = 'The list of runs could not be loaded.'; }
        else st.optsList = answer.list;
        pickDefault();
        paint();
      });
    }
    const ensureOptions = () => { if (st.optsFor !== targetKey()) load(); };

    // ── paint ────────────────────────────────────────────────────────────────
    let optsDrawnFrom; let optsDrawnKey = ''; let msgKey;
    function paintOptions() {
      const all = allOptions();
      const sig = all.map(keyOf).join('|');
      if (optsDrawnFrom !== st.optsList || optsDrawnKey !== sig) {
        optsDrawnFrom = st.optsList; optsDrawnKey = sig;
        const at = now();
        optsBox.replaceChildren(...all.map((o) => h('label', { class: 'sx-ns-opt', 'data-key': keyOf(o) },
          h('input', { type: 'radio', name: 'sx-ns-after', value: keyOf(o) }),
          h('span', { class: 'sx-ns-opt-text' },
            h('span', { class: 'sx-ns-opt-title', text: o.title || 'Untitled run' }),
            h('span', { class: 'sx-ns-opt-state', text: optionState(o, at, tz) })))));
      }
      for (const lab of optsBox.querySelectorAll('.sx-ns-opt')) {
        const on = lab.dataset.key === st.pick;
        lab.classList.toggle('is-on', on);
        lab.querySelector('input').checked = on;
      }
      const msg = st.optsLoading ? 'loading' : st.optsError ? 'error' : st.optsList && !all.length ? 'empty' : '';
      if (msg !== msgKey) {
        msgKey = msg;
        if (msg === 'error') optsMsg.replaceChildren(st.optsError, ' ', h('button', { type: 'button', class: 'link-btn link-btn-ink link-btn-tall sx-ns-retry', text: 'Try again' }));
        else optsMsg.textContent = msg === 'loading' ? 'Loading the runs…' : msg === 'empty' ? 'Nothing is running or scheduled for this project.' : '';
        optsMsg.hidden = !msg;
      }
      const p = picked();
      if (branchIn) {
        branchIn.disabled = !!p?.branchGone;
        branchHint.hidden = !p?.branchGone || !canBranch();
      }
    }

    /** The What step: a scoped workflow shows the Memory row in place of the task. */
    function paintWhat() {
      if (!isNew) return;
      const on = scoped();
      taskIn.hidden = on;
      scopeRow.hidden = !on;
      for (const b of scopeBox.querySelectorAll('[data-scope]')) b.setAttribute('aria-pressed', String(b.dataset.scope === st.scope));
      // A workspace target is refused at Schedule (a defragment runs in one project): no hint names it.
      const t = targetObj();
      const label = t && t.kind !== 'workspace' ? t.label : '';
      scopeHint.textContent = !label ? '' : st.scope === 'project' ? `Defragments the memory of ${label}.`
        : `Defragments global memory; it runs on ${label}.`;
      // A defragment makes no branch work, and a Folder target has no branches: the box hides (its value is kept).
      if (branchLab) branchLab.hidden = !canBranch();
    }

    function paint() {
      const once = st.preset === 'once';
      const after = st.preset === 'after';
      const repeat = isRepeat();
      if (after) ensureOptions();
      paintWhat();
      for (const b of presetBox.querySelectorAll('[data-preset]')) b.setAttribute('aria-pressed', String(b.dataset.preset === st.preset));
      repeatBox.hidden = !repeat; onceBox.hidden = !once; afterBox.hidden = !after;
      daysBox.hidden = st.preset !== 'weekly';
      mdayLine.hidden = st.preset !== 'monthly';
      for (const b of daysBox.querySelectorAll('[data-day]')) b.setAttribute('aria-pressed', String(st.days.has(b.dataset.day)));
      atRow.hidden = st.sub; subBox.hidden = !st.sub;
      moreBtn.textContent = st.sub ? 'Once a day' : 'More than once a day';
      timesLine.hidden = st.plan !== 'times'; stepLine.hidden = rangeBox.hidden = st.plan !== 'step';
      fromIn.hidden = toIn.hidden = rangeDash.hidden = !st.between;
      for (const b of quickBox.querySelectorAll('[data-quick]')) b.setAttribute('aria-pressed', String(b.dataset.quick === st.quick));
      if (after) paintOptions();

      // The rules panel follows the kind.
      missedRow.hidden = after; tzLine.hidden = after;
      if (after) tzIn.hidden = true;
      graceField.hidden = st.ifMissed !== 'run';
      repeatRules.hidden = !repeat; policyRow.hidden = !after;
      untilIn.hidden = st.endType !== 'until'; countIn.hidden = st.endType !== 'count';
      tzLine.replaceChildren(h('span', { text: `${tz} time` }), ' ',
        h('button', { type: 'button', class: 'link-btn link-btn-ink link-btn-tall sx-ns-tz-change', text: tzIn.hidden ? 'Change' : 'Done' }));
      rules.hidden = !st.rulesOpen;
      changeBtn.setAttribute('aria-expanded', String(st.rulesOpen));

      // Check: the sentence, First starts and the fine print.
      let problem = '';
      let words;
      let starts = [];
      if (after) {
        const p = picked();
        const joinRow = canBranch() && st.branch && !p?.branchGone;
        words = p ? afterCheck(p, { joinRow, policy: st.policy }) : 'when the run you pick finishes';
      } else if (once) {
        words = onceCheck(onceInstant(), tz);
      } else {
        const norm = currentRule();
        if (norm.ok) {
          st.lastGood = norm.rule; starts = firstStarts(norm.rule, now(), tz, { firedCount });
          if (!hasFutureRun(norm.rule)) problem = NO_FUTURE_RUN;
        } else problem = ruleProblem(norm.error);
        words = st.lastGood ? checkSentence(st.lastGood) : 'every …';
      }
      sentenceB.textContent = words;
      nextBox.hidden = starts.length !== 3;
      nextBox.replaceChildren(...(starts.length === 3 ? [h('span', { class: 'sx-ns-next-lab', text: 'First starts' }),
        ...starts.map((s, i) => h('span', { class: `time-pill on-field sx-ns-pill${i === 0 ? ' is-first is-next' : ''}`, text: s }))] : []));
      fineText.textContent = fineWords({ kind: after ? 'after' : once ? 'once' : 'repeat', ifMissed: st.ifMissed, graceMin: st.graceMin, afterPolicy: st.policy });

      const shownErr = st.err || problem;
      err.hidden = !shownErr; err.textContent = shownErr;
      const emptyList = after && !!st.optsList && !st.optsError && !allOptions().length;
      okBtn.disabled = st.busy || (after && (st.optsLoading || emptyList));
      okBtn.textContent = st.busy ? (isEdit ? 'Saving…' : 'Scheduling…') : confirm;
      if (st.busy) okBtn.setAttribute('aria-busy', 'true'); else okBtn.removeAttribute('aria-busy');
    }
    /** A person changed something: a refusal shown for the old values goes. */
    const update = () => { st.err = ''; paint(); };

    // ── DOM -> state ─────────────────────────────────────────────────────────
    presetBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-preset]');
      if (b) { st.preset = b.dataset.preset; update(); }
    });
    daysBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (!b) return;
      const d = b.dataset.day;
      if (st.days.has(d)) { if (st.days.size === 1) return; st.days.delete(d); } else st.days.add(d);   // a rule keeps one day
      update();
    });
    quickBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-quick]');
      const p = b && picks.find((x) => x.id === b.dataset.quick);
      if (!p) return;
      Object.assign(st, partsOf(p.at), { quick: p.id });
      dateIn.value = st.date; dateTimeIn.value = st.time;
      update();
    });
    const bind = (node, key, conv = (v) => v, ev = 'input') => node.addEventListener(ev, () => { st[key] = conv(node.value); update(); });
    dateIn.addEventListener('input', () => { st.date = dateIn.value; st.quick = null; update(); });
    dateTimeIn.addEventListener('input', () => { st.time = dateTimeIn.value; st.quick = null; update(); });
    bind(atIn, 'at'); bind(timesIn, 'times'); bind(stepIn, 'stepN', Number); bind(fromIn, 'from'); bind(toIn, 'to');
    bind(failIn, 'maxFailures', Number); bind(untilIn, 'until'); bind(countIn, 'count', Number);
    bind(planSel, 'plan', String, 'change'); bind(stepUnitSel, 'stepUnit', String, 'change');
    bind(mdaySel, 'monthDay', String, 'change'); bind(endSel, 'endType', String, 'change');
    bind(overlapSel, 'overlap', String, 'change'); bind(missedSel, 'ifMissed', String, 'change');
    bind(graceSel, 'graceMin', Number, 'change'); bind(policySel, 'policy', String, 'change');
    betweenIn.addEventListener('change', () => { st.between = betweenIn.checked; update(); });
    moreBtn.addEventListener('click', () => {
      if (!st.sub) {
        st.sub = true; st.plan = 'times'; st.times = st.at;
        planSel.value = 'times'; timesIn.value = st.times;
      } else {
        // Back to one time a day, keeping the first time.
        const first = st.plan === 'times' ? st.times.split(/[\s,]+/).map(hhmm).filter(Boolean).sort()[0]
          : st.between ? hhmm(st.from) : null;
        st.sub = false;
        if (first) { st.at = first; atIn.value = first; }
      }
      update();
    });
    if (taskIn) taskIn.addEventListener('input', () => { st.task = taskIn.value; update(); });
    if (projectSel) projectSel.addEventListener('change', () => { st.target = projectSel.value; update(); });
    if (workflowSel) workflowSel.addEventListener('change', () => { st.workflowId = workflowSel.value; update(); });
    if (scopeBox) scopeBox.addEventListener('click', (e) => {
      const b = e.target.closest('[data-scope]');
      if (b) { st.scope = b.dataset.scope; update(); }
    });
    optsBox.addEventListener('change', (e) => {
      const lab = e.target.closest('.sx-ns-opt');
      if (lab) { st.pick = lab.dataset.key; update(); }
    });
    optsMsg.addEventListener('click', (e) => {
      if (!e.target.closest('.sx-ns-retry')) return;
      load();
      paint();
    });
    if (branchIn) branchIn.addEventListener('change', () => { st.branch = branchIn.checked; update(); });
    changeBtn.addEventListener('click', () => { st.rulesOpen = !st.rulesOpen; paint(); });
    tzLine.addEventListener('click', (e) => {
      if (!e.target.closest('.sx-ns-tz-change')) return;
      tzIn.hidden = !tzIn.hidden;
      if (!tzIn.hidden) { tzIn.value = tz; tzIn.focus(); tzIn.select(); }
      paint();
    });
    tzIn.addEventListener('change', () => {
      const z = tzIn.value.trim();
      if (isValidTimeZone(z)) {
        tz = z; tzIn.hidden = true;
        // The picks again, in the new zone (from the instant the dialog opened with). A selected pick sets the fields
        // from its new instant; one no longer in the list is deselected and the fields stay. Typed fields stay as typed.
        picks = quickPicks(openedAt, tz);
        drawPicks();
        const p = st.quick ? picks.find((x) => x.id === st.quick) : null;
        if (p) { Object.assign(st, partsOf(p.at)); dateIn.value = st.date; dateTimeIn.value = st.time; } else st.quick = null;
      }
      update();
    });

    // ── Schedule ─────────────────────────────────────────────────────────────
    /** The first reason Schedule cannot go, in the person's words; '' when it can. */
    function refusal() {
      if (isNew && !scoped() && !st.task.trim()) return 'Describe what should run.';
      if (isNew && !targetObj()) return 'Schedules run in a project. Add one on the Projects page first.';
      if (isNew && scoped() && targetObj()?.kind === 'workspace') return 'A memory defragment runs in one project. Pick a project.';
      if (st.preset === 'once') {
        const ms = onceInstant();
        if (ms == null) return 'Pick a date and a time.';
        if (ms <= now()) return 'That time is already in the past.';
      } else if (st.preset === 'after') {
        if (!picked()) return 'Pick the run to wait for.';
      } else {
        const norm = currentRule();
        if (!norm.ok) return ruleProblem(norm.error);
        // Saved, a rule with no future run ends the series for good (an ended series cannot be resumed).
        if (!hasFutureRun(norm.rule)) return NO_FUTURE_RUN;
      }
      return '';
    }
    function buildResult() {
      let out;
      const common = { ifMissed: st.ifMissed, graceMin: st.graceMin };
      if (st.preset === 'once') out = { scheduledFor: new Date(onceInstant()).toISOString(), ...common };
      else if (st.preset === 'after') {
        const p = picked();
        out = { after: { kind: p.kind, id: p.id, title: p.title || p.id }, afterPolicy: st.policy };
        // Only a box that is shown, checked and usable starts the run on the branch the other run leaves.
        if (isNew && canBranch() && st.branch && !p.branchGone) out.sourceFromPrevious = true;
      } else {
        const m = st.maxFailures;
        const maxFailures = Number.isInteger(m) && m >= 0 && m <= 100 ? m : dflt.maxFailures;
        out = { repeat: { rule: currentRule().rule, overlap: st.overlap, maxFailures }, ...common };
      }
      const chosen = syncResult();
      if (chosen) out.sync = chosen;
      if (isNew) {
        const t = targetObj();
        out.task = scoped() ? '' : st.task.trim();
        out.target = t.kind === 'workspace' ? { kind: 'workspace', workspaceId: t.workspaceId } : { kind: 'project', projectDir: t.projectDir };
        out.workflowId = st.workflowId;
        if (scoped()) out.memoryScope = st.scope;
      }
      return out;
    }
    okBtn.addEventListener('click', async (e) => {
      if (e.detail > 1 || st.busy || closed) return;          // a double click's second click; a submit is out
      const why = refusal();
      if (why) { st.err = why; paint(); return; }
      const result = buildResult();
      if (typeof submit !== 'function') { finish(result); return; }
      st.busy = true; st.err = '';
      paint();
      let answer;
      try { answer = await submit(result); } catch { answer = null; }
      if (closed) return;
      st.busy = false;
      if (answer && answer.ok) { finish(result); return; }
      st.err = (answer && answer.error) || 'The schedule could not be saved.';
      paint();
    });

    // ── lifecycle ────────────────────────────────────────────────────────────
    const prevFocus = document.activeElement;
    let guard = null;
    function finish(result) {
      if (closed) return;
      closed = true;
      seq++;                                                   // an answer still out paints nothing
      guard?.release();
      modal.remove();
      if (openDialog === finish) openDialog = null;
      if (prevFocus && prevFocus !== document.body && prevFocus.isConnected && !prevFocus.closest('[hidden], .hidden')
        && typeof prevFocus.focus === 'function') {
        try { prevFocus.focus(); } catch { /* gone */ }
      }
      resolve(result);
    }
    cancelBtn.addEventListener('click', () => guard.cancel());
    closeBtn.addEventListener('click', () => guard.cancel());

    openDialog = finish;
    document.body.append(modal);
    paint();
    // A form: a backdrop click never closes it; Escape closes it untouched and asks once something changed (the run
    // list it loads later is not a change). Cancel and Close discard at once. Nothing closes it while a submit is out.
    guard = guardModal(modal, { kind: 'form', close: () => finish(null), busy: () => st.busy }).opened();
    ((taskIn && !taskIn.hidden ? taskIn : null) || scopeRow?.querySelector('[aria-pressed="true"]')
      || presetBox.querySelector('[aria-pressed="true"]'))?.focus();
  });
}
