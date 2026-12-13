// ui/public/scheduled-runs/schedule-words.mjs
// Every sentence of the Schedules page, as pure functions: no DOM, no fetch, no clock. Each takes `now` (ms) and
// `tz` (the browser's IANA zone, browserTimeZone() in schedule-sheet.mjs) where it needs them. Times are the 24 h
// "HH:MM" the app already prints (formatInstant). schedule-model.mjs builds the page from these; the view draws it.

import { zonedParts, zonedToUtc, describeRule, isSubDaily } from '../../../src/shared/schedule/recurrence.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WD_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');

/** An instant as ms: a number stays, an ISO string is parsed; anything else is NaN. */
export const toMs = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);

/** The civil day number (days since 1970-01-01) of `ms` in `tz`, for day arithmetic across DST. */
export function dayNumber(ms, tz) {
  const p = zonedParts(ms, tz);
  return Math.floor(Date.UTC(p.y, p.m - 1, p.d) / DAY);
}
/** Monday = 0 … Sunday = 6, of a civil day number. */
export const weekdayOf = (dayNo) => (new Date(dayNo * DAY).getUTCDay() + 6) % 7;
/** The instant local midnight of a civil day number begins, in `tz`. */
export function dayStart(dayNo, tz) {
  const d = new Date(dayNo * DAY);
  return zonedToUtc({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: 0, mm: 0 }, tz);
}

// ── countdowns and durations ──────────────────────────────────────────────────────────────────────────────────

/** "in 40 min", "in 1 h 40 min", "in 2 days": the distance to a start. */
export function inWords(ms) {
  if (!(ms > 0)) return 'now';
  if (ms < MIN) return 'in under 1 min';
  if (ms < HOUR) return `in ${Math.floor(ms / MIN)} min`;
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR), m = Math.floor((ms % HOUR) / MIN);
    return m ? `in ${h} h ${m} min` : `in ${h} h`;
  }
  const d = Math.floor(ms / DAY);
  return d === 1 ? 'in 1 day' : `in ${d} days`;
}

/** "14 min", "1 h 30 min": how long a run took. */
export function durationWords(ms) {
  if (!(ms >= MIN)) return 'under 1 min';
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min`;
  const h = Math.floor(ms / HOUR), m = Math.floor((ms % HOUR) / MIN);
  return m ? `${h} h ${m} min` : `${h} h`;
}

// ── days and times ────────────────────────────────────────────────────────────────────────────────────────────

/** 'YYYY-MM-DD', the local day of `ms`. */
export function dayKey(ms, tz) {
  const p = zonedParts(ms, tz);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}
/** 'Fri, Dec 11'. */
export function dayTitle(ms, tz) {
  const p = zonedParts(ms, tz);
  return `${WD_SHORT[weekdayOf(dayNumber(ms, tz))]}, ${MONTHS[p.m - 1]} ${p.d}`;
}
/** '17:00'. */
export function timeOf(ms, tz) {
  const p = zonedParts(ms, tz);
  return `${pad(p.hh)}:${pad(p.mm)}`;
}
/** 'Fri', the short weekday. */
export const weekdayShort = (ms, tz) => WD_SHORT[weekdayOf(dayNumber(ms, tz))];
const ahead = (ms, now, tz) => dayNumber(ms, tz) - dayNumber(now, tz);

/** 'today', 'tomorrow', 'yesterday', else 'on Mon, Dec 14'. */
export function dayWord(ms, now, tz) {
  const d = ahead(ms, now, tz);
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  if (d === -1) return 'yesterday';
  return `on ${dayTitle(ms, tz)}`;
}

/** '10:45 today', '02:00 yesterday', '09:30 on Sat, Dec 5': the time first, so the words read after "at" and "up to". */
export const instantWords = (ms, now, tz) => `${timeOf(ms, tz)} ${dayWord(ms, now, tz)}`;

const UTC_INSTANT = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
/** A stored notice text with every UTC instant (2026-12-11T08:45:00.000Z, with or without the fraction) as
 *  instantWords. A string Date.parse cannot read stays as it is. */
export function localMessage(text, now, tz) {
  return String(text || '').replace(UTC_INSTANT, (m) => {
    const ms = Date.parse(m);
    return Number.isFinite(ms) ? instantWords(ms, now, tz) : m;
  });
}

/** A next-start chip: 'Today 17:00', 'Sat 02:00' up to six days ahead, else 'Fri, Dec 18'. */
export function chipWords(ms, now, tz) {
  const d = ahead(ms, now, tz);
  if (d === 0) return `Today ${timeOf(ms, tz)}`;
  if (d >= 1 && d <= 6) return `${weekdayShort(ms, tz)} ${timeOf(ms, tz)}`;
  return dayTitle(ms, tz);
}

/** The "At a time" group a start falls in. A paused or ended series' group ('paused') is the model's call. */
export function groupOf(ms, now, tz) {
  const d = ahead(ms, now, tz);
  if (d <= 0) return { key: 'today', title: 'Today', sub: dayTitle(ms, tz) };
  if (d === 1) return { key: 'tomorrow', title: 'Tomorrow', sub: dayTitle(ms, tz) };
  const p = zonedParts(ms, tz);
  if (d <= 6) return { key: dayKey(ms, tz), title: WD_LONG[weekdayOf(dayNumber(ms, tz))], sub: `${MONTHS[p.m - 1]} ${p.d}` };
  return { key: dayKey(ms, tz), title: dayTitle(ms, tz), sub: '' };
}

// ── sentences and rules ───────────────────────────────────────────────────────────────────────────────────────

/** 'Once, today at 18:00'. */
export const onceSentence = (ms, now, tz) => `Once, ${dayWord(ms, now, tz)} at ${timeOf(ms, tz)}`;

const isSeries = (item) => !!item && item.kind === 'recurring';
/** A one-off that continues a paused run (a series' own occurrence never is). */
export const isResumeTicket = (item) => !!item && !isSeries(item) && !item.scheduleId && !!item.resumePipelineId;

/** A closed row's rule. The time column shows the time, so an active daily-ish series drops its " at HH:MM". */
export function closedRule(item) {
  if (isSeries(item)) {
    const whole = describeRule(item.rule);
    if (item.status !== 'active' || !item.rule || isSubDaily(item.rule) || !item.rule.time) return whole;
    return whole.replace(` at ${item.rule.time}`, '');
  }
  if (isResumeTicket(item)) return `Resumes ‘${item.title || 'a paused run'}’`;
  return 'Once';
}

/** '6 h' when whole hours, else '45 min' (the grace the Details list prints). */
export const graceWords = (min) => (min >= 60 && min % 60 === 0 ? `${min / 60} h` : `${min} min`);

const offlineLine = (item) => (item.ifMissed === 'skip' ? 'Skipped if Worca was off'
  : `Late start if Worca was off: up to ${graceWords(item.graceMin ?? 360)}`);
const OVERLAP_LINE = { skip: 'Skipped if the last run is still going', queue: 'Waits if the last run is still going', start: 'Starts even if the last run is still going' };
const failuresLine = (n) => (!n ? 'Never pauses after failures' : n === 1 ? 'Pauses after 1 failure' : `Pauses after ${n} failures`);

/** The "Rules" list of an opened row. `chainHead`: a timed ticket that starts a row of runs. */
export function ruleLines(item, { chainHead = false } = {}) {
  if (isSeries(item)) return [offlineLine(item), OVERLAP_LINE[item.overlap] || OVERLAP_LINE.skip, failuresLine(item.maxFailures)];
  const policy = item.after && item.after.policy;
  if (policy === 'hold') return ['Waits for its run sequence'];
  if (item.after) return [policy === 'any' ? 'Starts even if the run before it fails' : 'Stops if the run before it fails'];
  return chainHead ? [offlineLine(item), 'Row stops if a run fails'] : [offlineLine(item)];
}

const LAST_RESULT = { error: 'ended with an error', stopped: 'was stopped', running: 'is running', paused: 'is paused', failed: 'could not start' };
/** A series' "Last run" line: 'Today at 02:00, finished in 14 min'; '' when it never ran (the block is not drawn). */
export function lastRunLine(lastRun, now, tz) {
  const at = lastRun ? toMs(lastRun.at) : NaN;
  if (!Number.isFinite(at)) return '';
  const d = ahead(at, now, tz);
  const day = d === 0 ? 'Today' : d === -1 ? 'Yesterday' : dayTitle(at, tz);
  const result = lastRun.outcome === 'finished'
    ? (lastRun.durationMs != null ? `finished in ${durationWords(lastRun.durationMs)}` : 'finished')
    : LAST_RESULT[lastRun.outcome] || 'started';
  return `${day} at ${timeOf(at, tz)}, ${result}`;
}

// ── outcomes and the run before ───────────────────────────────────────────────────────────────────────────────

const OUTCOME = {
  error: ['Ended with an error', 'red'], failed: ['Could not start', 'red'], stopped: ['Stopped', 'muted'],
  paused: ['Paused', 'amber'], running: ['Running now', 'ink'], gone: ['Started', 'muted'], skipped: ['Skipped', 'muted'],
  canceled: ['Did not start, canceled', 'muted'],
};
/** A past start's result and its dot tone ('green' | 'red' | 'amber' | 'muted' | 'ink'). A missed start that was dealt
 *  with is neutral. A late start names who started it; the tone stays the run's. */
export function outcomeWords(start, { personShown = () => '', personLabel = () => '' } = {}) {
  let text, tone;
  if (start.outcome === 'finished') { text = start.durationMs != null ? `Finished in ${durationWords(start.durationMs)}` : 'Finished'; tone = 'green'; }
  else if (start.outcome === 'missed') { text = 'Did not start'; tone = start.resolved ? 'muted' : 'amber'; }
  else [text, tone] = OUTCOME[start.outcome] || ['Started', 'muted'];
  const late = start.late;
  if (late) {
    if (late.byPerson && !personShown(late.by)) text = 'Started late by you';
    else if (late.byPerson) text = `Started late by ${personLabel(late.by)}`;
    else text = 'Started late';
  }
  return { text, tone };
}

/** Feed kinds -> badge word + colour family (the app's .badge variants). */
export const KIND = {
  missed: ['Missed', 'amber'], failed: ['Failed', 'red'], run_error: ['Error', 'red'], paused: ['Paused', 'amber'],
  run_paused: ['Paused', 'amber'], skipped: ['Skipped', 'grey'], late: ['Late', 'blue'], retrying: ['Retrying', 'grey'],
  completed: ['Completed', 'green'], ended: ['Ended', 'grey'], started: ['Started', 'blue'],
  // Git event automations (#711): what a rule did with an issue or PR.
  automation_started: ['Started', 'blue'], automation_skipped: ['Skipped', 'grey'], automation_queued: ['Queued', 'grey'],
  'automation_awaiting-approval': ['Approve?', 'amber'], automation_done: ['Done', 'green'], automation_failed: ['Failed', 'red'],
  pr_auto: ['Pull request', 'amber'],   // "Create a PR when a run finishes": a PR it could not open
  sequence_stopped: ['Stopped', 'red'],   // plan 04 C10: a run sequence stopped at a member; Open goes to its group page
};
/** How the run an after-ticket waits for stands (its pipeline or ticket status). */
const AFTER_WORD = { running: 'running', starting: 'starting', created: 'starting', pausing: 'pausing', paused: 'paused', scheduled: 'scheduled', firing: 'starting', fired: 'starting',
  done: 'finished', error: 'ended with an error', stopped: 'stopped', interrupted: 'interrupted', missed: 'missed', canceled: 'canceled', failed: 'could not start', skipped: 'skipped' };
// A ticket still waiting on an interrupted run waits for its Resume (scheduler pipelineGate); a missed one keeps the plain word.
export const afterWord = (a, { waiting = false } = {}) => (a && a.status
  ? (waiting && a.status === 'interrupted' ? 'interrupted, waits for a Resume' : (AFTER_WORD[a.status] || a.status))
  : 'waiting');

/** Run 4 (D22): the pause reasons the server names (src/core/failure-policy.mjs REASON, "_" as spaces), in plain words. */
const PAUSED_WHY = Object.freeze({ drain: 'worca was stopping', 'usage limit': 'usage limit reached',
  'cost pipeline': 'its cost limit was reached', 'cost total': 'the total budget was reached',
  'cost pipeline policy': 'the team cost cap was reached', 'cost total policy': 'the team cost cap was reached',
  'night guardrail': 'an Away mode limit was reached', error: 'it hit an error', recoverable: 'it hit an error' });
const RESUME_ON = /\s*[;—]?\s*resume on (.+?) to continue now\.$/;

/** A feed message as plain words ("paused · worca was stopping") and its raw detail, for the row's tooltip. The server's
 *  stored text is unchanged (src/core/scheduler.mjs recordOutcome), so rows written before this read the same way. */
export function plainFeedMessage(message) {
  const s = String(message || '');
  const p = /^paused \(([^)]+)\)(?::\s*|\.)?([\s\S]*)$/.exec(s);
  if (p) {
    const resume = RESUME_ON.exec(p[2]);
    const why = PAUSED_WHY[p[1]];
    return { text: `paused${why ? ` · ${why}` : ''}${resume ? `. Resume on ${resume[1]} to continue now.` : ''}`,
      detail: p[2].replace(RESUME_ON, '').trim() };
  }
  const raw = /^(ended with an error|could not start): ([\s\S]+?)\.?$/.exec(s);
  if (raw) return { text: raw[1], detail: raw[2] };
  return { text: s, detail: '' };
}

// A member of a line of runs reads the member before it: `prev` is `{ title, state ('done'|'current'|'waiting'|
// 'failed'), firing?, interrupted?, pipelineId?, ticketStatus?, runStatus?, runningSince? }` (a runChains member, enriched
// by the model).
const prevName = (prev) => `‘${(prev && prev.title) || 'the run before it'}’`;
const prevFailedRun = (prev) => prev.state === 'failed' && !!prev.pipelineId && prev.ticketStatus !== 'missed';

/** A waiting card's meta line: 'After ‘Defragment: store’' (how that run stands is the line's head). */
export const afterName = (prev) => `After ${prevName(prev)}`;

/** A waiting card's place in line: 'Next' (i = 0), then '2nd', '3rd', '4th' … '11th', '12th', '13th', '21st'. */
export function lineSpot(i) {
  if (i === 0) return 'Next';
  const n = i + 1;
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`;
}

/** 'running now · 12 min' from the run clock's start (runningSince, epoch ms); 'running now' with no clock. */
export const runningWords = (since, now) => (Number.isFinite(since) ? `running now · ${durationWords(Math.max(0, now - since))}` : 'running now');

const headOf = (mark, text, tone = 'muted', since = null) => ({ mark, text, tone, since });
/** The line's head: the run the others wait for and how it stands. `prev` is a member as memberWhen reads it, plus
 *  `runStatus` (its run row's status) and `runningSince`. `mark`: 'live' | 'wait' | 'done' | 'bad'; `since`: the
 *  running clock's start, which the view's minute tick rewrites. Null without a run before. */
export function headWords(prev, now) {
  if (!prev) return null;
  if (prev.interrupted || prev.runStatus === 'interrupted') return headOf('wait', 'interrupted, waits for a Resume', 'warn');
  if (prev.state === 'current') {
    if (prev.firing || !prev.pipelineId) return headOf('live', 'starting now');
    if (prev.runStatus === 'paused' || prev.runStatus === 'pausing') return headOf('wait', 'paused', 'warn');
    const since = Number.isFinite(prev.runningSince) ? prev.runningSince : null;
    return headOf('live', runningWords(since, now), 'muted', since);
  }
  if (prev.state === 'done') return headOf('done', 'finished');
  if (prev.state === 'failed') {
    if (!prevFailedRun(prev)) return headOf('bad', 'did not start', 'warn');
    return headOf('bad', prev.runStatus === 'stopped' ? 'was stopped' : 'ended with an error', 'warn');
  }
  return headOf('wait', 'has not started yet');
}

/** The head of a line whose first run has a start time: 'today at 23:00', 'on Mon, Dec 14 at 02:00'. */
export const timeHeadWords = (at, now, tz) => headOf('time', `${dayWord(at, now, tz)} at ${timeOf(at, tz)}`);

/** A stopped line's Needs you title. `reason`: 'failed' | 'stopped' | 'not-started' | 'canceled' | 'skipped' | a growth reason. */
export function stopTitle(title, reason) {
  const t = `‘${title || 'Scheduled run'}’`;
  if (reason === 'failed') return `${t} ended with an error`;
  if (reason === 'stopped') return `${t} was stopped`;
  if (reason === 'not-started') return `${t} could not start`;
  if (reason === 'canceled') return `${t} was canceled`;
  if (reason === 'skipped') return `${t} was skipped`;
  return `${t} stopped`;
}

/** '2 runs wait behind it' ('' for none). */
export const behindWords = (n) => (n === 1 ? '1 run waits behind it' : n > 1 ? `${n} runs wait behind it` : '');

/** An opened member's "When": 'When run 3, ‘Move tax rules to config’, finishes'. */
export function memberWhen(prevPos, prev, policy) {
  const who = prevPos ? `run ${prevPos}, ${prevName(prev)},` : prevName(prev);
  return `When ${who} ${policy === 'any' ? 'ends' : 'finishes'}`;
}

/** An opened member's one chip: how the run before it stands (the next one), or how many wait before it. */
export function memberChip(prevPos, prev, before, isNext) {
  if (isNext) {
    const who = prevPos ? `Run ${prevPos}` : prevName(prev);
    if (prev && prev.state === 'failed') {
      if (!prevFailedRun(prev)) return `${who} did not start`;
      return prev.runStatus === 'stopped' ? `${who} was stopped` : `${who} ended with an error`;
    }
    if (prev && prev.state === 'current') return prev.firing ? `${who} is starting now` : `${who} is running now`;
    if (prev && prev.state === 'done') return `${who} finished`;
    return `${who} has not started yet`;
  }
  return before === 1 ? '1 run waits before it' : `${before} runs wait before it`;
}

/** 'Cancel the 9 that wait'. */
export const cancelWaitingLabel = (n) => (n === 1 ? 'Cancel the 1 that waits' : `Cancel the ${n} that wait`);

// ── headline and examples ─────────────────────────────────────────────────────────────────────────────────────

/** The page's h1. `next`: the soonest start (ms) that is not paused, or null. `ran`: a schedule started before.
 *  `waiting`: the runs that wait in a line (One after another). */
export function headline({ needs = 0, next = null, empty = false, ran = false, waiting = 0, now }) {
  if (empty) return ran ? 'Nothing is scheduled' : 'Nothing is scheduled yet';
  if (needs > 0) return needs === 1 ? '1 thing needs you' : `${needs} things need you`;
  if (next != null && Number.isFinite(next)) return `Next run starts ${inWords(next - now)}`;
  if (waiting > 0) return waiting === 1 ? '1 run waits its turn' : `${waiting} runs wait their turn`;
  return 'Nothing has a start time';
}

/** The next local HH:MM strictly after `now`. */
function nextLocal(now, tz, hh, mm) {
  const today = dayNumber(now, tz);
  for (const dayNo of [today, today + 1, today + 2]) {
    const d = new Date(dayNo * DAY);
    const at = zonedToUtc({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh, mm }, tz);
    if (at > now) return at;
  }
  return now + DAY;
}

/** The empty state's examples. `pick` gives what the New schedule dialog starts with (pendingScheduleInitial's shape). */
export const SCHEDULE_EXAMPLES = Object.freeze([
  Object.freeze({
    id: 'deps', time: '02:00', title: 'Upgrade dependencies and create a PR', sub: 'Once, tonight',
    task: 'Upgrade dependencies and create a PR.',
    pick: (now, tz, defaults = {}) => ({ scheduledFor: new Date(nextLocal(now, tz, 2, 0)).toISOString(), ifMissed: defaults.ifMissed, graceMin: defaults.graceMin }),
  }),
  Object.freeze({
    id: 'links', time: '07:30', title: 'Find broken links in the docs', sub: 'Every Monday',
    task: 'Find broken links in the docs and fix the ones with an obvious new address.',
    pick: (now, tz, defaults = {}) => ({
      repeat: { rule: { freq: 'weekly', interval: 1, weekdays: ['mo'], time: '07:30', tz }, overlap: 'skip', maxFailures: 3 },
      ifMissed: defaults.ifMissed, graceMin: defaults.graceMin,
    }),
  }),
  Object.freeze({
    id: 'tests', time: 'After', title: 'Add tests when a run finishes', sub: 'Once, on the branch that run leaves',
    task: 'Add tests for the code the run before this one changed.',
    pick: () => ({ after: null, afterPolicy: 'done', sourceFromPrevious: true }),
  }),
]);

// ── memory defragment ──
export const MEMORY_DEFRAG_WORKFLOW_ID = 'wf_memory_defrag';

/** The brief and title a Memory defragment run starts with: the same words as the Memory page's run and the server's. */
export function defragRunText(scope, projectName) {
  if (scope === 'project') return { prompt: `Defragment the memory of project ${projectName}.`, title: `Memory defragment: ${projectName}` };
  return { prompt: 'Defragment global memory.', title: 'Memory defragment (global)' };
}

const isDefrag = (summary) => !!summary && summary.workflowId === MEMORY_DEFRAG_WORKFLOW_ID;

/** A schedule row's words for a defragment ('' for every other workflow). */
export function defragRowWords(summary) {
  if (!isDefrag(summary)) return '';
  if (summary.memoryScope === 'global') return 'Defragments global memory';
  if (summary.memoryScope === 'project') return "Defragments this project's memory";
  return 'Memory defragment';
}

/** The Details' "Memory scope" value of a defragment ('' otherwise; global names the project it runs on). */
export function defragScopeDetail(summary, projectLabel) {
  if (!isDefrag(summary)) return '';
  if (summary.memoryScope === 'global') return projectLabel ? `Global (runs on ${projectLabel})` : 'Global';
  if (summary.memoryScope === 'project') return 'This project';
  return '';
}

/** The New schedule dialog's starting When for a defragment: weekly on Monday at 09:00 (an example `pick`'s shape; `now` unused). */
export const defragSchedulePick = (now, tz, defaults = {}) => ({
  repeat: { rule: { freq: 'weekly', interval: 1, weekdays: ['mo'], time: '09:00', tz }, overlap: 'skip', maxFailures: defaults.maxFailures ?? 3 },
  ifMissed: defaults.ifMissed, graceMin: defaults.graceMin,
});
