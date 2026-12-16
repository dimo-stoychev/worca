// ui/public/run-needs.mjs — the row that needs you (run page restyle plan 2, C3): ONE arbiter over what a run needs from
// the person, most urgent first (D1). The Progress card paints the first case and nothing else; the others wait and show
// when it clears (Q3). Pure, no DOM: the input is plain data (the page fills it, run 7), every field may be missing, the
// input is not changed and no clock is read (every HH:MM comes in formatted).
import { canResolvePr } from './run-head.mjs';
import { scopeSummaryText } from './graph/run-decor.mjs';
import { normalizeLevel } from './ui-level.mjs';
import { cuNeedsPerson } from '../../src/shared/computer-use/control.mjs';
import { watchWhy } from '../../src/shared/run-model.mjs';
import { awayAnswersSummary } from '../../src/shared/away-mode/labels.mjs';
import { prWatchWaiting, prWatchReasonText } from './chat/pr-watch-words.mjs';

/** The case ids, most urgent first. */
export const NEED_ORDER = Object.freeze(['question', 'cu-review', 'cu-takeover', 'kept', 'cost', 'usage-limit', 'error-pause', 'paused', 'failed', 'stopped',
  'watch-stopped', 'fixing', 'conflicts', 'checks-failing', 'sandbox-review', 'network', 'away', 'warnings', 'scope']);

const PARKED = new Set(['paused', 'pausing', 'interrupted']);
const ENDED = new Set(['done', 'stopped', 'error']);
const WATCH_FIXING = new Set(['starting', 'fixing', 'publishing']);
const QUOTE_MAX = 140;
const KEPT_WORDS = 'The changes could not be committed.';
// Kept work the run's steps never write (the head's not-written line, run-head.mjs): no commit failed.
const NOT_WRITTEN_WORDS = "The changes were left uncommitted: this run's steps do not change the project.";
const FIX_IN_TERMINAL = Object.freeze({ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal', minLevel: 'advanced' });
const COST_ACTIONS = Object.freeze({
  cost_pipeline: [['open-settings', 'link', 'Open Settings'], ['cost-override', 'button', 'Continue without cap', 'Continue without cap (this pipeline)']],
  cost_total: [['open-settings', 'link', 'Open Settings']],
  cost_pipeline_policy: [['open-policy', 'link', 'Open Team policy'],
    ['past-team-cap', 'button', 'Continue past team cap', 'Continue past team cap (this pipeline)']],
  cost_total_policy: [['open-policy', 'link', 'Open Team policy'],
    ['past-team-cap', 'button', 'Continue past team cap', 'Continue past team cap (this period)']],
});

/** A whole finite count of at least 0, else 0. */
const countOf = (v) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };
const str = (v) => (v == null ? '' : String(v));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const cap = (s) => (s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : s);
const obj = (v) => (v && typeof v === 'object' ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);

/** A question's raw text on one line, cut to QUOTE_MAX characters with "…" (I14). Characters are code points, so the cut
 *  never leaves half of an emoji. */
function oneLine(s) {
  const t = [...str(s).replace(/\s+/g, ' ').trim()];
  return t.length > QUOTE_MAX ? `${t.slice(0, QUOTE_MAX - 1).join('')}…` : t.join('');
}

function action(id, kind, label, more = {}) {
  return { id, kind, label, title: '', menuLabel: '', href: '', download: '', arg: '', checked: false, disabled: false, minLevel: '',
    menu: [], ...more };
}
function need(id, icon, text, more = {}) {
  return { id, icon, text, more: '', title: '', oneLine: false, actions: [], details: null, custom: '', ...more };
}
const finishedAt = (end) => (end && end.at ? ` Finished at ${str(end.at)}.` : '');
const openLogs = (x) => action('open-logs', 'chev', 'Open logs', { minLevel: str(x.logsLevel) });

function question(x) {
  const ask = obj(x.ask);
  const who = str(ask.who);
  const questions = countOf(ask.questions);
  const quote = oneLine(ask.quote);
  const actions = ask.answerable === false ? [] : [action('answer', 'button', 'Answer')];
  if (questions > 0 && quote) {
    return need('question', 'ask', who ? `${who} asks: "${quote}"` : `A question: "${quote}"`,
      { oneLine: true, more: questions > 1 ? `+${questions - 1} more` : '', actions });
  }
  if (ask.kind === 'gate') {
    const issues = countOf(ask.issues);
    const text = !who ? 'A decision is needed.'
      : issues > 0 ? `${who} asks for a decision: ${issues === 1 ? '1 issue is' : `${issues} issues are`} still open.`
        : `${who} asks for a decision.`;
    return need('question', 'ask', text, { actions });
  }
  return need('question', 'ask', str(ask.heading) || 'A question', { actions });
}

function kept(x) {
  const k = obj(x.kept);
  const end = obj(x.end) || {};
  const failed = x.status === 'error';
  const words = k && k.notWritten ? NOT_WRITTEN_WORDS : KEPT_WORDS;
  const text = failed ? `${end.step ? `${str(end.step)} failed.` : 'The run failed.'} ${words}`
    : x.status === 'stopped' ? `Stopped. ${words}` : words;
  const patch = obj(k.patch);
  const actions = [
    ...(failed ? [openLogs(x)] : []),
    ...(patch ? [action('patch', 'link', 'Download patch', { href: str(patch.href), download: str(patch.download) })] : []),
    ...(k.provisional ? [] : [
      action('discard-kept', 'button', 'Discard', { title: 'Save a patch of anything uncommitted, then remove the local copy. The branch is kept.' }),
      action('apply-kept', 'primary', 'Apply to branch', { title: 'Commit the kept work onto the branch, then remove the local copy' }),
    ]),
  ];
  return need('kept', 'warn', text, { actions });
}

function cost(x, pause) {
  const words = obj(pause.words);
  const actions = (COST_ACTIONS[pause.reason] || []).map(([id, kind, label, title = '']) => action(id, kind, label, { title }));
  return words ? need('cost', 'warn', str(words.title), { title: str(words.text), actions }) : need('cost', 'warn', str(pause.line), { actions });
}

/** Case 9's words: how many fix runs, and why the watch stopped. */
function watchStopped(x, watch) {
  const n = countOf(watch.fixRuns);
  const words = watchWhy(watch.reason);
  const why = words ? cap(words) : 'It needs a person';
  const chat = x.chat;
  const more = chat === undefined ? { disabled: true } : chat ? { title: "Opens the run's chat" } : { disabled: true, title: 'No chat follows this run' };
  return need('watch-stopped', 'warn', n ? `Watch stopped after ${plural(n, 'fix run')}. ${why}.` : `Watch stopped. ${why}.`,
    { actions: [action('ask-changes', 'primary', 'Ask for changes', more)] });
}

function fixing(pr, watch) {
  const ref = str(pr.ref);
  const text = watch.resolving ? `Resolving conflicts on ${ref}`
    : watch.mergingBase ? `Merging ${str(watch.mergingBase)} into ${ref}` : `Fixing the failing checks on ${ref}`;
  const actions = [
    ...(watch.activePipelineId ? [action('fix-run', 'chev', 'View fix run', { arg: str(watch.activePipelineId) })] : []),
    action('watch', 'switch', 'Watch', { checked: !!watch.watching }),
  ];
  return need('fixing', 'live', text, { actions });
}

function conflicts(x, pr, watch, base, adv) {
  const onPr = !!(pr && pr.open && pr.problem === 'conflicts');
  const where = str(pr && pr.base) || str(base && base.name) || 'the base branch';
  const menu = base && base.canResolve && adv ? [{ ...FIX_IN_TERMINAL }] : [];
  const fix = (id, title, more = {}) => action(id, menu.length ? 'split' : 'primary', 'Fix conflicts',
    { title, menu, ...(menu.length ? { menuLabel: 'More ways to fix conflicts' } : {}), ...more });
  if (onPr) {
    return need('conflicts', 'warn', `This branch conflicts with ${where}. The pull request cannot merge until that is fixed.`,
      { actions: canResolvePr(watch) ? [fix('fix-conflicts', 'Merge the base branch into this pull request in a fix run, then push')] : [] });
  }
  // Issue 1741: while its fix run holds the branch, Fix conflicts is not offered again (Re-check finishes it).
  if (base && base.fixing) return need('conflicts', 'warn', `This branch conflicts with ${where}. A fix run is merging it in.`);
  return need('conflicts', 'warn', `This branch conflicts with ${where}.`,
    { actions: [fix('base-pipeline', 'Merge the base branch into this branch in a fix run', { minLevel: 'advanced' })] });
}

function checksFailing(pr, watch) {
  const ref = str(pr.ref);
  if (!watch) return need('checks-failing', 'alert', `Checks are failing on ${ref}.`);
  return need('checks-failing', 'alert', prWatchWaiting(watch) ? `Checks are failing on ${ref}. Watch is waiting: ${prWatchReasonText(watch.reason)}.`
    : watch.watching ? `Checks are failing on ${ref}. Watch is on.`
    : `Checks are failing on ${ref}. With Watch on, Worca fixes them in a fix run.`,
  { actions: [action('watch', 'switch', 'Watch', { checked: !!watch.watching })] });
}

function sandboxReview(review) {
  const files = list(review.files);
  const n = files.length;
  return need('sandbox-review', 'warn',
    `The ${str(review.sandbox)} sandbox changed ${plural(n, 'file')} that run on this machine when someone uses them. Review them before running them here.`,
    { actions: [action('details', 'chev', 'Details')],
      details: { kind: 'list', items: files.map((f) => `${str(f && f.path)}: ${str(f && f.why)}`) } });
}

/**
 * Every case that is true for the run `x`, in NEED_ORDER (C3's table): `{ id, icon, text, more, title, oneLine, actions,
 * details, custom }`. A run with a question is case 1 while it has not ended; kept work outranks a failure and carries
 * its words; the pull request cases need an open pull request.
 */
export function runNeeds(input) {
  const x = obj(input) || {};
  const status = str(x.status);
  const parked = PARKED.has(status);
  const ended = ENDED.has(status);
  const adv = normalizeLevel(x.level) !== 'simple';
  const pause = obj(x.pause) || {};
  const reason = str(pause.reason);
  const end = obj(x.end) || {};
  const pr = obj(x.pr);
  const open = !!(pr && pr.open);
  const watch = obj(x.watch);
  const base = obj(x.base);
  const out = [];
  if (obj(x.ask) && !ended) out.push(question(x));
  const cuWait = ended ? null : cuNeedsPerson(x.computerUse);
  if (cuWait === 'review') out.push(need('cu-review', 'ask', 'Approve or cancel a computer-use action'));
  if (cuWait === 'taken-over') out.push(need('cu-takeover', 'warn', 'You have control of the computer: hand it back when done'));
  if (obj(x.kept)) out.push(kept(x));
  if (parked && reason.startsWith('cost_')) out.push(cost(x, pause));
  if (parked && reason === 'usage_limit') out.push(need('usage-limit', 'warn', str(pause.line), { custom: 'limit' }));
  if (parked && (reason === 'error' || reason === 'recoverable')) out.push(need('error-pause', 'alert', str(pause.line)));
  if (parked && str(pause.line)) out.push(need('paused', 'pause', str(pause.line)));
  if (status === 'error') {
    out.push(need('failed', 'alert', `${end.step ? `${str(end.step)} failed.` : 'The run failed.'}${finishedAt(end)}`, { actions: [openLogs(x)] }));
  }
  if (status === 'stopped') out.push(need('stopped', 'stop', `${end.by ? `Stopped by ${str(end.by)}.` : 'Stopped.'}${finishedAt(end)}`));
  if (open && watch && watch.status === 'needs-person' && status === 'done' && !x.round) out.push(watchStopped(x, watch));
  if (open && watch && WATCH_FIXING.has(watch.status)) out.push(fixing(pr, watch));
  if ((open && pr.problem === 'conflicts') || (!open && !(base && base.prOpen) && base && base.canResolve && adv)) {
    out.push(conflicts(x, pr, watch, base, adv));
  }
  if (open && pr.problem === 'failing') out.push(checksFailing(pr, watch));
  const review = obj(x.review);
  if (review && list(review.files).length) out.push(sandboxReview(review));
  const network = obj(x.network);
  if (network && !parked) {
    out.push(need('network', 'live', `Waiting for the network. ${str(network.host)} is unreachable; Worca retries the step by itself until ${str(network.until)}.`));
  }
  const away = obj(x.away);
  if (away && countOf(away.answers) > 0) {
    const counts = { answers: countOf(away.answers), checks: countOf(away.checks) };
    out.push(need('away', counts.checks > 0 ? 'warn' : 'info', `Away mode: ${awayAnswersSummary(counts)}.`,
      { actions: [action('away-answers', 'chev', 'See the answers')] }));
  }
  const warnings = list(x.warnings).map(str);
  if (warnings.length) {
    const many = warnings.length > 1;
    out.push(need('warnings', 'warn', warnings[0], many
      ? { more: `+${warnings.length - 1} more`, actions: [action('details', 'chev', 'Details')], details: { kind: 'list', items: warnings } }
      : {}));
  }
  const scope = obj(x.scope);
  if (scope && list(scope.groups).length) {
    const cross = scope.cross === true;
    out.push(need('scope', cross ? 'warn' : 'info',
      `${scopeSummaryText({ steps: countOf(scope.steps), files: countOf(scope.files) })}${cross ? ', some in another run or session' : ''}`,
      { actions: [action('details', 'chev', 'Details')], details: { kind: 'scope', scope } }));
  }
  return out;
}

/** The case the Progress card paints, or null. */
export const runNeed = (x) => runNeeds(x)[0] || null;
