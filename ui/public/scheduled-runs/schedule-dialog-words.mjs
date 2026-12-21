// ui/public/scheduled-runs/schedule-dialog-words.mjs
// Every sentence, state line and choice the New schedule dialog shows, as pure functions of the rule, the pick and
// the clock: no DOM, no fetch, no clock of its own. Each takes `now` (ms) and `tz` (the browser's IANA zone) where it
// needs them. The dialog only paints what these give.

import { describeRule, previewOccurrences, isSubDaily, zonedParts, zonedToUtc, WEEKDAYS } from '../../../src/shared/schedule/recurrence.mjs';
import { dayTitle, timeOf, chipWords, graceWords } from './schedule-words.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const WORKDAYS = ['mo', 'tu', 'we', 'th', 'fr'];

/** The When choices, in the order the dialog shows them. */
export const PRESETS = Object.freeze([['once', 'Once'], ['after', 'After a run'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]);
/** A day chip shows the first 2 letters; its aria-label is the full name. */
export const DAY_NAMES = Object.freeze({ mo: 'Monday', tu: 'Tuesday', we: 'Wednesday', th: 'Thursday', fr: 'Friday', sa: 'Saturday', su: 'Sunday' });
/** The month days the Monthly select offers. A stored day outside the list is added as monthDayWords(n). */
export const MONTH_DAYS = Object.freeze([['1', 'the 1st'], ['15', 'the 15th'], ['last', 'the last day']]);

const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
/** 'the 7th', 'the 22nd', 'the last day'. */
export const monthDayWords = (n) => (n === 'last' ? 'the last day' : `the ${ordinal(Number(n))}`);

const isWorkdays = (days) => Array.isArray(days) && days.join(',') === WORKDAYS.join(',');

/** The preset a stored rule reads as. */
export function presetOf(rule) {
  if (rule.freq === 'weekly') return isWorkdays(rule.weekdays) ? 'weekdays' : 'weekly';
  return rule.freq === 'monthly' ? 'monthly' : 'daily';
}

/**
 * The rule `normalizeRule` takes for a repeat preset (null for 'once' and 'after'). One of `time`, `times` or `step`
 * says when in the day. `keep` is the stored rule being edited: its interval, end and anchor stay while the preset is
 * the stored one; a preset change resets the interval to 1 and keeps the end.
 */
export function ruleOfPreset(preset, { time, times, step, days, monthDay, tz, keep = null } = {}) {
  let rule;
  if (preset === 'daily') rule = { freq: 'daily', interval: 1 };
  else if (preset === 'weekdays') rule = { freq: 'weekly', interval: 1, weekdays: [...WORKDAYS] };
  else if (preset === 'weekly') rule = { freq: 'weekly', interval: 1, weekdays: WEEKDAYS.filter((d) => (days || []).includes(d)) };
  else if (preset === 'monthly') rule = { freq: 'monthly', interval: 1, monthDay: monthDay === 'last' ? 'last' : Number(monthDay) };
  else return null;
  if (step) rule.step = { ...step };
  else if (times) rule.times = [...times];
  else rule.time = time;
  rule.tz = tz;
  if (keep) {
    if (presetOf(keep) === preset) {
      if (keep.interval != null) rule.interval = keep.interval;
      if (keep.anchor) rule.anchor = keep.anchor;
    }
    if (keep.end) rule.end = { ...keep.end };
  }
  return rule;
}

const listJoin = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const shortDay = (d) => DAY_NAMES[d].slice(0, 3);

/** The Check line's rule: describeRule with a lowercase first letter; 2 to 6 weekly days (not mo-fr) by short names. */
export function checkSentence(rule) {
  if (!rule) return '';
  let s = describeRule(rule);
  const days = rule.freq === 'weekly' ? rule.weekdays || [] : [];
  if (days.length >= 2 && days.length <= 6 && !isWorkdays(days)) {
    s = s.replace(listJoin(days.map((d) => DAY_NAMES[d])), listJoin(days.map(shortDay)));
  }
  return s.charAt(0).toLowerCase() + s.slice(1);
}

/** 'once, on Sat, Dec 12 at 02:00', or 'once' with no date picked. */
export const onceCheck = (ms, tz) => (ms == null || !Number.isFinite(ms) ? 'once' : `once, on ${dayTitle(ms, tz)} at ${timeOf(ms, tz)}`);

const titled = (option) => `‘${(option && option.title) || 'Untitled run'}’`;

/** The Check line for After a run. `joinRow`: the "as the next run of that row" box is shown, checked and enabled. */
export function afterCheck(option, { joinRow = false, policy = 'done' } = {}) {
  const name = titled(option);
  if (option && option.finishedAt) return `now, because ${name} has already finished`;
  if (policy === 'any') return `when ${name} ends`;
  if (joinRow && option && option.row) return `when ${name} finishes, as run ${option.row.size + 1} of that row`;
  return `when ${name} finishes`;
}

const GOING = ['running', 'starting', 'created'];
const PAUSED = ['pausing', 'paused'];
const toMs = (v) => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN);

/**
 * The state line under an After a run choice (an AfterOption of GET /api/schedules/after-candidates). The dialog's
 * kept stored predecessor (not in the answer) carries `kept: true`.
 */
export function optionState(option, now, tz) {
  if (!option) return '';
  if (option.kept) return 'Your current choice';
  if (option.finishedAt) return `Finished ${agoWords(toMs(option.finishedAt), now, tz)}`;
  const starts = Number.isFinite(toMs(option.startsAt)) ? startsWords(toMs(option.startsAt), now, tz) : '';
  if (option.row) {
    const head = `End of a row of ${option.row.size}`;
    const cur = option.row.current;
    if (cur != null) {
      const st = option.row.currentStatus;
      if (PAUSED.includes(st)) return `${head} · run ${cur} paused`;
      if (st === 'interrupted') return `${head} · run ${cur} waits for a Resume`;
      return `${head} · run ${cur} going`;
    }
    if (starts) return `${head} · ${starts}`;
    if (option.waitsFor) return `${head} · waits for ‘${option.waitsFor}’`;
    return head;
  }
  if (option.kind === 'pipeline') {
    if (option.status === 'running') return 'Running now';
    if (option.status === 'created' || option.status === 'starting') return 'Starting now';
    if (PAUSED.includes(option.status)) return 'Paused';
    if (option.status === 'interrupted') return 'Interrupted, waits for a Resume';
    return '';
  }
  if (option.status === 'firing' || option.status === 'fired') return 'Starting now';
  if (option.waitsFor) return `Waits for ‘${option.waitsFor}’`;
  if (starts) return `Scheduled · ${starts}`;
  return '';
}

/** The civil day number of `ms` in `tz`. */
function dayNo(ms, tz) {
  const p = zonedParts(ms, tz);
  return Math.floor(Date.UTC(p.y, p.m - 1, p.d) / DAY);
}
/** Local hh:mm on a civil day number, as an instant. */
function atLocal(n, hh, mm, tz) {
  const d = new Date(n * DAY);
  return zonedToUtc({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh, mm }, tz);
}

/** 'starts 23:00' (today), 'starts tomorrow at 09:00', 'starts Mon, Dec 14 at 09:00'. */
export function startsWords(ms, now, tz) {
  const ahead = dayNo(ms, tz) - dayNo(now, tz);
  if (ahead <= 0) return `starts ${timeOf(ms, tz)}`;
  if (ahead === 1) return `starts tomorrow at ${timeOf(ms, tz)}`;
  return `starts ${dayTitle(ms, tz)} at ${timeOf(ms, tz)}`;
}

/** 'just now', '5 min ago', '2 hours ago', 'yesterday', '3 days ago'. Days are calendar days in `tz` when given,
 *  else 24-hour blocks. */
export function agoWords(ms, now, tz) {
  const ago = now - ms;
  if (!(ago >= MIN)) return 'just now';
  if (ago < HOUR) return `${Math.floor(ago / MIN)} min ago`;
  if (ago < DAY) { const h = Math.floor(ago / HOUR); return h === 1 ? '1 hour ago' : `${h} hours ago`; }
  const days = Math.max(1, tz ? dayNo(now, tz) - dayNo(ms, tz) : Math.floor(ago / DAY));
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** The Once quick picks, soonest first. A pick at the same instant as an earlier one (in the fixed order) is dropped. */
export function quickPicks(now, tz) {
  const today = dayNo(now, tz);
  const tonight = [today, today + 1].map((n) => atLocal(n, 2, 0, tz)).find((t) => t > now) ?? atLocal(today + 1, 2, 0, tz);
  const weekday = (new Date(today * DAY).getUTCDay() + 6) % 7; // Monday = 0
  const toMonday = (7 - weekday) % 7 || 7;
  const picks = [
    { id: 'hour', label: 'In 1 hour', at: Math.ceil((now + HOUR) / MIN) * MIN },
    { id: 'tonight', label: 'Tonight at 02:00', at: tonight },
    { id: 'tomorrow', label: 'Tomorrow at 09:00', at: atLocal(today + 1, 9, 0, tz) },
    { id: 'monday', label: 'Monday at 09:00', at: atLocal(today + toMonday, 9, 0, tz) },
  ];
  const out = picks.filter((p, i) => !picks.slice(0, i).some((q) => q.at === p.at));
  return out.sort((a, b) => a.at - b.at);
}

/** The First starts row: the next 3 starts ('Mon, Dec 14', or 'Today 17:00' for a sub-daily rule); [] with fewer.
 *  `firedCount`: the runs a stored series has made, which an 'after N runs' end counts. */
export function firstStarts(rule, now, tz, { firedCount = 0 } = {}) {
  const starts = previewOccurrences(rule, now, 3, { firedCount });
  if (starts.length < 3) return [];
  return starts.map((ms) => (isSubDaily(rule) ? chipWords(ms, now, tz) : dayTitle(ms, tz)));
}

/** The fine print under the Check line. */
export function fineWords({ kind, ifMissed, graceMin, afterPolicy } = {}) {
  if (kind === 'after') return afterPolicy === 'any' ? 'Starts even if a run before it fails' : 'Stops if a run before it fails';
  if (ifMissed === 'skip') return 'Skipped if Worca was off';
  return `Late start if Worca was off: up to ${graceWords(graceMin ?? 360)}`;
}

/** A rule that is valid but never runs again (an end date already past): the old sheet's words. */
export const NO_FUTURE_RUN = 'This schedule has no future run.';

/** A rule error from normalizeRule in the person's words; the spacing and frequency errors pass through. */
export function ruleProblem(error) {
  return String(error || '').replace(/^rule\.weekdays needs at least one day$/, 'Pick at least one day.')
    .replace(/^rule\.end\.until.*/, 'Pick the last day it may run.').replace(/^rule\.end\.count.*/, 'Enter how many times it should run.')
    .replace(/^rule\.interval.*/, 'Enter how often it repeats, from 1 to 365.').replace(/^rule\.times.*/, 'Enter the times as HH:MM, separated by commas.')
    .replace(/^rule\.time\b.*/, 'Pick a time.').replace(/^rule\.step\.minutes.*/, 'Enter how often it runs: every 15 minutes or more.')
    .replace(/^rule\.step\.(from|to).*/, 'Pick the start and end of the time range; the end must come after the start.');
}
