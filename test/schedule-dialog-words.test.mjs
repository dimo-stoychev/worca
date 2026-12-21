// test/schedule-dialog-words.test.mjs
// Every word the New schedule dialog shows, as pure functions at the boards' now (Fri Dec 11 2026 16:20, Europe/Sofia).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedToUtc, normalizeRule } from '../src/shared/schedule/recurrence.mjs';
import {
  PRESETS, DAY_NAMES, MONTH_DAYS, monthDayWords, presetOf, ruleOfPreset, checkSentence, onceCheck, afterCheck,
  optionState, startsWords, agoWords, quickPicks, firstStarts, fineWords, ruleProblem,
} from '../ui/public/scheduled-runs/schedule-dialog-words.mjs';

const tz = 'Europe/Sofia';
const L = (d, hh, mm = 0, m = 12) => zonedToUtc({ y: 2026, m, d, hh, mm }, tz);
const now = L(11, 16, 20);
const MIN = 60_000;
const H = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const rule = (r) => {
  const n = normalizeRule({ tz, ...r }, { todayLocal: '2026-12-11' });
  assert.ok(n.ok, n.error);
  return n.rule;
};

test('the constants', () => {
  assert.deepEqual(PRESETS, [['once', 'Once'], ['after', 'After a run'], ['daily', 'Every day'], ['weekdays', 'Weekdays'], ['weekly', 'Weekly'], ['monthly', 'Monthly']]);
  assert.deepEqual(DAY_NAMES, { mo: 'Monday', tu: 'Tuesday', we: 'Wednesday', th: 'Thursday', fr: 'Friday', sa: 'Saturday', su: 'Sunday' });
  assert.deepEqual(MONTH_DAYS, [['1', 'the 1st'], ['15', 'the 15th'], ['last', 'the last day']]);
  assert.equal(monthDayWords(7), 'the 7th');
  assert.equal(monthDayWords(22), 'the 22nd');
  assert.equal(monthDayWords(23), 'the 23rd');
  assert.equal(monthDayWords(11), 'the 11th');
  assert.equal(monthDayWords(31), 'the 31st');
  assert.equal(monthDayWords('last'), 'the last day');
});

test('checkSentence: every day, every weekday, every Monday, every Mon, Wed and Fri, every month on the 1st, the 15th and the last day, a sub-daily rule, an interval of 2, an end', () => {
  assert.equal(checkSentence(rule({ freq: 'daily', time: '02:00' })), 'every day at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00' })), 'every weekday at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo'], time: '02:00' })), 'every Monday at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'we', 'fr'], time: '02:00' })), 'every Mon, Wed and Fri at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['sa', 'su'], time: '09:00' })), 'every Sat and Sun at 09:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr', 'sa'], time: '09:00' })), 'every Mon, Tue, Wed, Thu, Fri and Sat at 09:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'], time: '09:00' })), 'every day at 09:00');
  assert.equal(checkSentence(rule({ freq: 'monthly', monthDay: 1, time: '02:00' })), 'every month on the 1st at 02:00');
  assert.equal(checkSentence(rule({ freq: 'monthly', monthDay: 15, time: '02:00' })), 'every month on the 15th at 02:00');
  assert.equal(checkSentence(rule({ freq: 'monthly', monthDay: 'last', time: '02:00' })), 'every month on the last day at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], step: { minutes: 15, from: '09:00', to: '18:00' } })),
    'every 15 minutes, 09:00–18:00, weekdays');
  assert.equal(checkSentence(rule({ freq: 'weekly', weekdays: ['mo', 'fr'], step: { minutes: 30, from: '09:00', to: '18:00' } })),
    'every 30 minutes, 09:00–18:00, on Mon and Fri');
  assert.equal(checkSentence(rule({ freq: 'daily', interval: 2, time: '02:00' })), 'every 2 days at 02:00');
  assert.equal(checkSentence(rule({ freq: 'weekly', interval: 2, weekdays: ['mo', 'we'], time: '02:00' })), 'every 2 weeks on Mon and Wed at 02:00');
  assert.equal(checkSentence(rule({ freq: 'daily', time: '02:00', end: { type: 'until', until: '2027-01-31' } })), 'every day at 02:00, until 2027-01-31');
  assert.equal(checkSentence(rule({ freq: 'daily', time: '02:00', end: { type: 'count', count: 5 } })), 'every day at 02:00, 5 times');
  assert.equal(checkSentence(null), '');
});

test('onceCheck: once, on Sat, Dec 12 at 02:00; once with no date', () => {
  assert.equal(onceCheck(L(12, 2), tz), 'once, on Sat, Dec 12 at 02:00');
  assert.equal(onceCheck(null, tz), 'once');
});

test('afterCheck: a joined row end, an unjoined one, a lone run, policy any, a finished run', () => {
  const rowEnd = { kind: 'ticket', id: 't3', title: 'Move tax rules to config', status: 'scheduled', row: { size: 3, current: 1, currentStatus: 'running' } };
  assert.equal(afterCheck(rowEnd, { joinRow: true, policy: 'done' }), 'when ‘Move tax rules to config’ finishes, as run 4 of that row');
  assert.equal(afterCheck(rowEnd, { joinRow: false, policy: 'done' }), 'when ‘Move tax rules to config’ finishes');
  const lone = { kind: 'pipeline', id: 'p1', title: 'Fix flaky checkout test', status: 'running', row: null };
  assert.equal(afterCheck(lone, { joinRow: true, policy: 'done' }), 'when ‘Fix flaky checkout test’ finishes');
  assert.equal(afterCheck(lone, { joinRow: false, policy: 'any' }), 'when ‘Fix flaky checkout test’ ends');
  assert.equal(afterCheck(rowEnd, { joinRow: true, policy: 'any' }), 'when ‘Move tax rules to config’ ends');
  const done = { kind: 'pipeline', id: 'p2', title: 'Fix flaky checkout test', status: 'done', finishedAt: iso(now - 2 * H), row: null };
  assert.equal(afterCheck(done, { joinRow: false, policy: 'done' }), 'now, because ‘Fix flaky checkout test’ has already finished');
  assert.equal(afterCheck(done, { joinRow: false, policy: 'any' }), 'now, because ‘Fix flaky checkout test’ has already finished');
  assert.equal(afterCheck({ kind: 'pipeline', id: 'p3', title: null, status: 'running' }, {}), 'when ‘Untitled run’ finishes');
});

test('optionState: every row case, every lone run and ticket case, finished, the kept pick', () => {
  const row = (extra) => ({ kind: 'ticket', id: 't', title: 'x', status: 'scheduled', row: { size: 4, current: null, currentStatus: null, ...extra } });
  for (const s of ['running', 'starting', 'created']) {
    assert.equal(optionState(row({ current: 2, currentStatus: s }), now, tz), 'End of a row of 4 · run 2 going');
  }
  for (const s of ['pausing', 'paused']) {
    assert.equal(optionState(row({ current: 2, currentStatus: s }), now, tz), 'End of a row of 4 · run 2 paused');
  }
  assert.equal(optionState(row({ current: 3, currentStatus: 'interrupted' }), now, tz), 'End of a row of 4 · run 3 waits for a Resume');
  assert.equal(optionState({ ...row({}), startsAt: iso(L(11, 23)) }, now, tz), 'End of a row of 4 · starts 23:00');
  assert.equal(optionState({ ...row({}), waitsFor: 'Upgrade dependencies' }, now, tz), 'End of a row of 4 · waits for ‘Upgrade dependencies’');
  assert.equal(optionState(row({}), now, tz), 'End of a row of 4');

  const run = (status) => ({ kind: 'pipeline', id: 'p', title: 'x', status, row: null });
  assert.equal(optionState(run('running'), now, tz), 'Running now');
  assert.equal(optionState(run('created'), now, tz), 'Starting now');
  assert.equal(optionState(run('starting'), now, tz), 'Starting now');
  assert.equal(optionState(run('pausing'), now, tz), 'Paused');
  assert.equal(optionState(run('paused'), now, tz), 'Paused');
  assert.equal(optionState(run('interrupted'), now, tz), 'Interrupted, waits for a Resume');

  const ticket = (extra) => ({ kind: 'ticket', id: 't', title: 'x', status: 'scheduled', row: null, startsAt: null, waitsFor: null, ...extra });
  assert.equal(optionState(ticket({ startsAt: iso(L(12, 9)) }), now, tz), 'Scheduled · starts tomorrow at 09:00');
  assert.equal(optionState(ticket({ status: 'firing', startsAt: iso(now - MIN) }), now, tz), 'Starting now');
  assert.equal(optionState(ticket({ waitsFor: 'Upgrade dependencies' }), now, tz), 'Waits for ‘Upgrade dependencies’');

  assert.equal(optionState({ kind: 'pipeline', id: 'p', title: 'x', status: 'done', finishedAt: iso(now - 2 * H), row: null }, now, tz), 'Finished 2 hours ago');
  assert.equal(optionState({ kind: 'ticket', id: 't', title: 'x', kept: true }, now, tz), 'Your current choice');
});

test('startsWords: today, tomorrow, a later day', () => {
  assert.equal(startsWords(L(11, 23), now, tz), 'starts 23:00');
  assert.equal(startsWords(L(12, 9), now, tz), 'starts tomorrow at 09:00');
  assert.equal(startsWords(L(14, 9), now, tz), 'starts Mon, Dec 14 at 09:00');
});

test('agoWords: just now, 5 min ago, 1 hour ago, 2 hours ago, yesterday, 3 days ago', () => {
  assert.equal(agoWords(now - 30_000, now), 'just now');
  assert.equal(agoWords(now, now), 'just now');
  assert.equal(agoWords(now - 5 * MIN, now), '5 min ago');
  assert.equal(agoWords(now - 59 * MIN, now), '59 min ago');
  assert.equal(agoWords(now - H, now), '1 hour ago');
  assert.equal(agoWords(now - 2 * H - 30 * MIN, now), '2 hours ago');
  assert.equal(agoWords(now - 23 * H, now), '23 hours ago');
  assert.equal(agoWords(L(10, 9), now, tz), 'yesterday');
  assert.equal(agoWords(L(8, 18), now, tz), '3 days ago');
  // Without a zone a day is 24 hours.
  assert.equal(agoWords(now - 30 * H, now), 'yesterday');
  assert.equal(agoWords(now - 3 * 24 * H, now), '3 days ago');
});

test('quickPicks: Fri 16:20 gives 17:20, Sat 02:00, Sat 09:00, Mon 09:00; on a Sunday Monday at 09:00 is dropped as a duplicate; at 01:30 Tonight is today 02:00', () => {
  assert.deepEqual(quickPicks(now, tz), [
    { id: 'hour', label: 'In 1 hour', at: L(11, 17, 20) },
    { id: 'tonight', label: 'Tonight at 02:00', at: L(12, 2) },
    { id: 'tomorrow', label: 'Tomorrow at 09:00', at: L(12, 9) },
    { id: 'monday', label: 'Monday at 09:00', at: L(14, 9) },
  ]);
  // Rounded up to the minute.
  assert.equal(quickPicks(now + 15_000, tz)[0].at, L(11, 17, 21));
  // Sunday: tomorrow at 09:00 IS Monday at 09:00.
  assert.deepEqual(quickPicks(L(13, 10), tz).map((p) => [p.id, p.at]), [
    ['hour', L(13, 11)], ['tonight', L(14, 2)], ['tomorrow', L(14, 9)],
  ]);
  // A Monday's Monday is a week ahead.
  assert.equal(quickPicks(L(14, 10), tz).find((p) => p.id === 'monday').at, L(21, 9));
  // 01:30: Tonight is today's 02:00, which sorts before In 1 hour (02:30).
  assert.deepEqual(quickPicks(L(12, 1, 30), tz).map((p) => [p.id, p.at]), [
    ['tonight', L(12, 2)], ['hour', L(12, 2, 30)], ['tomorrow', L(13, 9)], ['monday', L(14, 9)],
  ]);
  // 01:00: In 1 hour is 02:00 too, so Tonight is dropped as a duplicate.
  assert.deepEqual(quickPicks(L(12, 1), tz).map((p) => p.id), ['hour', 'tomorrow', 'monday']);
  // Every pick is in the future, soonest first, no instant twice: every 7 minutes over 8 days.
  for (let t = L(7, 0); t < L(15, 0); t += 7 * MIN) {
    const ats = quickPicks(t, tz).map((p) => p.at);
    assert.ok(ats.every((a) => a > t), `all ahead at ${iso(t)}`);
    assert.deepEqual(ats, [...new Set(ats)].sort((a, b) => a - b), `sorted, no duplicate at ${iso(t)}`);
  }
});

test('firstStarts: weekdays give Mon, Dec 14, Tue, Dec 15, Wed, Dec 16; a sub-daily rule gives chip words; a rule with fewer than three starts gives none', () => {
  assert.deepEqual(firstStarts(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00' }), now, tz),
    ['Mon, Dec 14', 'Tue, Dec 15', 'Wed, Dec 16']);
  assert.deepEqual(firstStarts(rule({ freq: 'daily', step: { minutes: 60, from: '09:00', to: '18:00' } }), now, tz),
    ['Today 17:00', 'Today 18:00', 'Sat 09:00']);
  assert.deepEqual(firstStarts(rule({ freq: 'daily', time: '02:00', end: { type: 'count', count: 2 } }), now, tz), []);
  assert.deepEqual(firstStarts(rule({ freq: 'daily', time: '02:00', end: { type: 'until', until: '2026-12-12' } }), now, tz), []);
});

test('fineWords: start late with 6 h, skip, done, any', () => {
  assert.equal(fineWords({ kind: 'repeat', ifMissed: 'run', graceMin: 360 }), 'Late start if Worca was off: up to 6 h');
  assert.equal(fineWords({ kind: 'once', ifMissed: 'run', graceMin: 45 }), 'Late start if Worca was off: up to 45 min');
  assert.equal(fineWords({ kind: 'once', ifMissed: 'skip', graceMin: 360 }), 'Skipped if Worca was off');
  assert.equal(fineWords({ kind: 'after', afterPolicy: 'done' }), 'Stops if a run before it fails');
  assert.equal(fineWords({ kind: 'after', afterPolicy: 'any' }), 'Starts even if a run before it fails');
});

test('presetOf and ruleOfPreset round-trip each preset, keep a stored interval and end, and reset the interval on a preset change', () => {
  assert.equal(presetOf(rule({ freq: 'daily', time: '02:00' })), 'daily');
  assert.equal(presetOf(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00' })), 'weekdays');
  assert.equal(presetOf(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th'], time: '02:00' })), 'weekly');
  assert.equal(presetOf(rule({ freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr', 'sa'], time: '02:00' })), 'weekly');
  assert.equal(presetOf(rule({ freq: 'monthly', monthDay: 'last', time: '02:00' })), 'monthly');

  assert.deepEqual(ruleOfPreset('daily', { time: '02:00', tz }), { freq: 'daily', interval: 1, time: '02:00', tz });
  assert.deepEqual(ruleOfPreset('weekdays', { time: '02:00', days: ['sa'], tz }),
    { freq: 'weekly', interval: 1, weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00', tz });
  assert.deepEqual(ruleOfPreset('weekly', { time: '07:30', days: ['fr', 'mo'], tz }),
    { freq: 'weekly', interval: 1, weekdays: ['mo', 'fr'], time: '07:30', tz });
  assert.deepEqual(ruleOfPreset('monthly', { time: '02:00', monthDay: '15', tz }), { freq: 'monthly', interval: 1, monthDay: 15, time: '02:00', tz });
  assert.deepEqual(ruleOfPreset('monthly', { time: '02:00', monthDay: 'last', tz }), { freq: 'monthly', interval: 1, monthDay: 'last', time: '02:00', tz });
  assert.deepEqual(ruleOfPreset('daily', { times: ['09:00', '17:00'], tz }), { freq: 'daily', interval: 1, times: ['09:00', '17:00'], tz });
  assert.deepEqual(ruleOfPreset('weekdays', { step: { minutes: 15, from: '09:00', to: '18:00' }, tz }),
    { freq: 'weekly', interval: 1, weekdays: ['mo', 'tu', 'we', 'th', 'fr'], step: { minutes: 15, from: '09:00', to: '18:00' }, tz });
  assert.equal(ruleOfPreset('once', { time: '02:00', tz }), null);
  assert.equal(ruleOfPreset('after', { time: '02:00', tz }), null);

  // Round trip: each preset's rule normalizes and reads as the same preset.
  for (const p of ['daily', 'weekdays', 'weekly', 'monthly']) {
    const built = ruleOfPreset(p, { time: '02:00', days: ['mo', 'we'], monthDay: '1', tz });
    const n = normalizeRule(built, { todayLocal: '2026-12-11' });
    assert.ok(n.ok, n.error);
    assert.equal(presetOf(n.rule), p);
  }

  // Editing a stored rule: the same preset keeps its interval, end and anchor.
  const keep = rule({ freq: 'weekly', interval: 2, weekdays: ['mo', 'we'], time: '02:00', anchor: '2026-11-02', end: { type: 'count', count: 9 } });
  assert.deepEqual(ruleOfPreset('weekly', { time: '03:00', days: ['mo', 'we', 'fr'], tz, keep }),
    { freq: 'weekly', interval: 2, weekdays: ['mo', 'we', 'fr'], time: '03:00', tz, anchor: '2026-11-02', end: { type: 'count', count: 9 } });
  // A preset change resets the interval to 1 and keeps the end.
  assert.deepEqual(ruleOfPreset('daily', { time: '03:00', tz, keep }),
    { freq: 'daily', interval: 1, time: '03:00', tz, end: { type: 'count', count: 9 } });
  assert.deepEqual(ruleOfPreset('weekdays', { time: '03:00', tz, keep }),
    { freq: 'weekly', interval: 1, weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '03:00', tz, end: { type: 'count', count: 9 } });
  // A stored weekdays rule edited as weekdays keeps its interval.
  const keepWd = rule({ freq: 'weekly', interval: 3, weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: '02:00', anchor: '2026-11-02' });
  assert.equal(ruleOfPreset('weekdays', { time: '02:00', tz, keep: keepWd }).interval, 3);
  assert.equal(ruleOfPreset('weekly', { time: '02:00', days: ['mo'], tz, keep: keepWd }).interval, 1);
});

test('ruleProblem gives the sheet\'s words for every rule error and passes the spacing errors through', () => {
  const err = (r) => { const n = normalizeRule({ tz, ...r }, { todayLocal: '2026-12-11' }); assert.equal(n.ok, false); return n.error; };
  assert.equal(ruleProblem(err({ freq: 'weekly', weekdays: [], time: '02:00' })), 'Pick at least one day.');
  assert.equal(ruleProblem(err({ freq: 'daily', time: '02:00', end: { type: 'until', until: '' } })), 'Pick the last day it may run.');
  assert.equal(ruleProblem(err({ freq: 'daily', time: '02:00', end: { type: 'count', count: 0 } })), 'Enter how many times it should run.');
  assert.equal(ruleProblem(err({ freq: 'daily', interval: 0, time: '02:00' })), 'Enter how often it repeats, from 1 to 365.');
  assert.equal(ruleProblem(err({ freq: 'daily', times: ['9am'] })), 'Enter the times as HH:MM, separated by commas.');
  assert.equal(ruleProblem(err({ freq: 'daily', times: [] })), 'Enter the times as HH:MM, separated by commas.');
  assert.equal(ruleProblem(err({ freq: 'daily', time: '' })), 'Pick a time.');
  assert.equal(ruleProblem(err({ freq: 'daily', step: { minutes: 0 } })), 'Enter how often it runs: every 15 minutes or more.');
  assert.equal(ruleProblem(err({ freq: 'daily', step: { minutes: 30, from: '18:00', to: '09:00' } })),
    'Pick the start and end of the time range; the end must come after the start.');
  assert.equal(ruleProblem(err({ freq: 'daily', step: { minutes: 30, from: '9', to: '18:00' } })),
    'Pick the start and end of the time range; the end must come after the start.');
  assert.equal(ruleProblem(err({ freq: 'daily', times: ['09:00', '09:10'] })),
    'Runs must be at least 15 minutes apart: 09:00 and 09:10 are 10 minutes apart');
  assert.equal(ruleProblem(err({ freq: 'daily', step: { minutes: 5 } })), 'Runs must be at least 15 minutes apart: every 5 minutes is too often');
  assert.equal(ruleProblem(''), '');
  assert.equal(ruleProblem(undefined), '');
});
