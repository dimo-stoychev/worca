// test/schedule-words.test.mjs
// Every sentence the Schedules page shows, as pure functions at a fixed now (Fri Dec 11 2026 16:20, Europe/Sofia).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedToUtc, normalizeRule } from '../src/shared/schedule/recurrence.mjs';
import {
  inWords, durationWords, dayKey, dayTitle, timeOf, dayWord, chipWords, groupOf, onceSentence, closedRule, graceWords,
  ruleLines, lastRunLine, outcomeWords, afterWord, memberWhen, memberChip, cancelWaitingLabel,
  lineSpot, afterName, runningWords, headWords, timeHeadWords, stopTitle, behindWords, headline, SCHEDULE_EXAMPLES, KIND, plainFeedMessage,
  MEMORY_DEFRAG_WORKFLOW_ID, defragRunText, defragRowWords, defragScopeDetail, defragSchedulePick,
} from '../ui/public/scheduled-runs/schedule-words.mjs';

const tz = 'Europe/Sofia';
const L = (d, hh, mm = 0, m = 12) => zonedToUtc({ y: 2026, m, d, hh, mm }, tz);
const now = L(11, 16, 20);
const MIN = 60_000;
const H = 60 * MIN;

test('inWords', () => {
  assert.equal(inWords(0), 'now');
  assert.equal(inWords(-5000), 'now');
  assert.equal(inWords(30_000), 'in under 1 min');
  assert.equal(inWords(40 * MIN), 'in 40 min');
  assert.equal(inWords(40 * MIN + 59_000), 'in 40 min');
  assert.equal(inWords(100 * MIN), 'in 1 h 40 min');
  assert.equal(inWords(2 * H), 'in 2 h');
  assert.equal(inWords(16 * H + 40 * MIN), 'in 16 h 40 min');
  assert.equal(inWords(24 * H), 'in 1 day');
  assert.equal(inWords(L(14, 7, 30) - now), 'in 2 days');
});

test('durationWords', () => {
  assert.equal(durationWords(30_000), 'under 1 min');
  assert.equal(durationWords(14 * MIN), '14 min');
  assert.equal(durationWords(90 * MIN), '1 h 30 min');
  assert.equal(durationWords(2 * H), '2 h');
});

test('dayKey, dayTitle, timeOf, dayWord', () => {
  assert.equal(dayKey(now, tz), '2026-12-11');
  assert.equal(dayKey(L(12, 0, 5), tz), '2026-12-12');
  assert.equal(dayTitle(now, tz), 'Fri, Dec 11');
  assert.equal(timeOf(L(11, 17), tz), '17:00');
  assert.equal(timeOf(L(12, 2, 5), tz), '02:05');
  assert.equal(dayWord(L(11, 18), now, tz), 'today');
  assert.equal(dayWord(L(12, 9), now, tz), 'tomorrow');
  assert.equal(dayWord(L(10, 9), now, tz), 'yesterday');
  assert.equal(dayWord(L(14, 9), now, tz), 'on Mon, Dec 14');
});

test('chipWords: Today 17:00, Sat 02:00, Fri, Dec 18', () => {
  assert.equal(chipWords(L(11, 17), now, tz), 'Today 17:00');
  assert.equal(chipWords(L(12, 2), now, tz), 'Sat 02:00');
  assert.equal(chipWords(L(14, 7, 30), now, tz), 'Mon 07:30');
  assert.equal(chipWords(L(17, 9), now, tz), 'Thu 09:00');
  assert.equal(chipWords(L(18, 17), now, tz), 'Fri, Dec 18');
});

test('groupOf: Today / Tomorrow / Monday Dec 14 / a later date', () => {
  assert.deepEqual(groupOf(L(11, 18), now, tz), { key: 'today', title: 'Today', sub: 'Fri, Dec 11' });
  assert.deepEqual(groupOf(L(12, 9), now, tz), { key: 'tomorrow', title: 'Tomorrow', sub: 'Sat, Dec 12' });
  assert.deepEqual(groupOf(L(14, 7, 30), now, tz), { key: '2026-12-14', title: 'Monday', sub: 'Dec 14' });
  assert.deepEqual(groupOf(L(17, 7, 30), now, tz), { key: '2026-12-17', title: 'Thursday', sub: 'Dec 17' });
  assert.deepEqual(groupOf(L(18, 7, 30), now, tz), { key: '2026-12-18', title: 'Fri, Dec 18', sub: '' });
});

test('onceSentence: today, tomorrow, a date', () => {
  assert.equal(onceSentence(L(11, 18), now, tz), 'Once, today at 18:00');
  assert.equal(onceSentence(L(12, 9), now, tz), 'Once, tomorrow at 09:00');
  assert.equal(onceSentence(L(14, 9), now, tz), 'Once, on Mon, Dec 14 at 09:00');
});

const rule = (o) => ({ freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-12-01', end: { type: 'never' }, ...o });

test('closedRule: Once, a resume, Every day, Every Monday, a sub-daily rule, a paused series\' whole sentence', () => {
  assert.equal(closedRule({ id: 't1', kind: 'once', title: 'Release notes draft' }), 'Once');
  assert.equal(closedRule({ id: 't2', kind: 'once', title: 'Fix the parser', resumePipelineId: 'p1' }), 'Resumes ‘Fix the parser’');
  // A series' own occurrence ticket is not a resume, even with a pipeline to resume.
  assert.equal(closedRule({ id: 't3', kind: 'once', scheduleId: 'sch_1', resumePipelineId: 'p1' }), 'Once');
  assert.equal(closedRule({ kind: 'recurring', status: 'active', rule: rule() }), 'Every day');
  assert.equal(closedRule({ kind: 'recurring', status: 'active', rule: rule({ freq: 'weekly', weekdays: ['mo'], time: '07:30' }) }), 'Every Monday');
  assert.equal(closedRule({ kind: 'recurring', status: 'active', rule: rule({ time: undefined, times: ['09:00', '17:00'] }) }), 'Every day at 09:00 and 17:00');
  assert.equal(closedRule({ kind: 'recurring', status: 'paused', rule: rule({ freq: 'weekly', weekdays: ['fr'], time: '17:00' }) }), 'Every Friday at 17:00');
  assert.equal(closedRule({ kind: 'recurring', status: 'ended', rule: rule() }), 'Every day at 02:00');
});

test('graceWords', () => {
  assert.equal(graceWords(360), '6 h');
  assert.equal(graceWords(60), '1 h');
  assert.equal(graceWords(45), '45 min');
  assert.equal(graceWords(90), '90 min');
});

test('ruleLines: one-off, series (each overlap and failure count), member (done, any), timed head, sequence member', () => {
  assert.deepEqual(ruleLines({ kind: 'once', ifMissed: 'run', graceMin: 360 }), ['Late start if Worca was off: up to 6 h']);
  assert.deepEqual(ruleLines({ kind: 'once', ifMissed: 'skip', graceMin: 360 }), ['Skipped if Worca was off']);
  const s = (o) => ({ kind: 'recurring', ifMissed: 'run', graceMin: 45, overlap: 'skip', maxFailures: 3, ...o });
  assert.deepEqual(ruleLines(s()), ['Late start if Worca was off: up to 45 min', 'Skipped if the last run is still going', 'Pauses after 3 failures']);
  assert.deepEqual(ruleLines(s({ overlap: 'queue', maxFailures: 1 })), ['Late start if Worca was off: up to 45 min', 'Waits if the last run is still going', 'Pauses after 1 failure']);
  assert.deepEqual(ruleLines(s({ overlap: 'start', maxFailures: 0, ifMissed: 'skip' })), ['Skipped if Worca was off', 'Starts even if the last run is still going', 'Never pauses after failures']);
  assert.deepEqual(ruleLines({ kind: 'once', after: { kind: 'ticket', id: 'x', policy: 'done' } }), ['Stops if the run before it fails']);
  assert.deepEqual(ruleLines({ kind: 'once', after: { kind: 'ticket', id: 'x', policy: 'any' } }), ['Starts even if the run before it fails']);
  assert.deepEqual(ruleLines({ kind: 'once', ifMissed: 'run', graceMin: 360 }, { chainHead: true }), ['Late start if Worca was off: up to 6 h', 'Row stops if a run fails']);
  assert.deepEqual(ruleLines({ kind: 'once', after: { kind: 'ticket', id: 'x', policy: 'hold' } }), ['Waits for its run sequence']);
});

test('lastRunLine: Fri, Dec 4 at 17:00, finished in 18 min; Today at 02:00, finished in 14 min; each other outcome', () => {
  const at = (ms) => new Date(ms).toISOString();
  assert.equal(lastRunLine({ at: at(L(4, 17)), outcome: 'finished', durationMs: 18 * MIN }, now, tz), 'Fri, Dec 4 at 17:00, finished in 18 min');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'finished', durationMs: 14 * MIN }, now, tz), 'Today at 02:00, finished in 14 min');
  assert.equal(lastRunLine({ at: at(L(10, 2)), outcome: 'finished', durationMs: null }, now, tz), 'Yesterday at 02:00, finished');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'error' }, now, tz), 'Today at 02:00, ended with an error');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'stopped' }, now, tz), 'Today at 02:00, was stopped');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'running' }, now, tz), 'Today at 02:00, is running');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'paused' }, now, tz), 'Today at 02:00, is paused');
  assert.equal(lastRunLine({ at: at(L(11, 2)), outcome: 'failed' }, now, tz), 'Today at 02:00, could not start');
  assert.equal(lastRunLine(null, now, tz), '');
});

test('outcomeWords: every outcome, resolved missed is muted, Started late by you, by a shown person, Started late', () => {
  const o = (start, people = {}) => outcomeWords(start, people);
  assert.deepEqual(o({ outcome: 'finished', durationMs: 14 * MIN }), { text: 'Finished in 14 min', tone: 'green' });
  assert.deepEqual(o({ outcome: 'finished', durationMs: null }), { text: 'Finished', tone: 'green' });
  assert.deepEqual(o({ outcome: 'error' }), { text: 'Ended with an error', tone: 'red' });
  assert.deepEqual(o({ outcome: 'failed' }), { text: 'Could not start', tone: 'red' });
  assert.deepEqual(o({ outcome: 'stopped' }), { text: 'Stopped', tone: 'muted' });
  assert.deepEqual(o({ outcome: 'paused' }), { text: 'Paused', tone: 'amber' });
  assert.deepEqual(o({ outcome: 'running' }), { text: 'Running now', tone: 'ink' });
  assert.deepEqual(o({ outcome: 'gone' }), { text: 'Started', tone: 'muted' });
  assert.deepEqual(o({ outcome: 'skipped' }), { text: 'Skipped', tone: 'muted' });
  assert.deepEqual(o({ outcome: 'canceled' }), { text: 'Did not start, canceled', tone: 'muted' });
  assert.deepEqual(o({ outcome: 'missed', resolved: false }), { text: 'Did not start', tone: 'amber' });
  assert.deepEqual(o({ outcome: 'missed', resolved: true }), { text: 'Did not start', tone: 'muted' });
  const late = { outcome: 'running', late: { byPerson: true, by: 'ada@x' } };
  assert.deepEqual(o(late, { personShown: () => '', personLabel: () => '' }), { text: 'Started late by you', tone: 'ink' });
  assert.deepEqual(o(late), { text: 'Started late by you', tone: 'ink' });
  assert.deepEqual(o({ ...late, outcome: 'finished', durationMs: MIN }, { personShown: (v) => v, personLabel: () => 'Ada' }), { text: 'Started late by Ada', tone: 'green' });
  assert.deepEqual(o({ outcome: 'error', late: { byPerson: false, by: null } }), { text: 'Started late', tone: 'red' });
});

test('afterWord keeps the interrupted rule', () => {
  assert.equal(afterWord({ status: 'interrupted' }, { waiting: true }), 'interrupted, waits for a Resume');
  assert.equal(afterWord({ status: 'interrupted' }), 'interrupted');
  assert.equal(afterWord({ status: 'done' }, { waiting: true }), 'finished');
  assert.equal(afterWord({ status: 'odd' }), 'odd');
  assert.equal(afterWord(null), 'waiting');
});

test('memberWhen, memberChip: every predecessor state, 1 run waits before it', () => {
  const p = (o) => ({ title: 'Move tax rules to config', state: 'waiting', ...o });
  assert.equal(memberWhen(3, p(), 'done'), 'When run 3, ‘Move tax rules to config’, finishes');
  assert.equal(memberWhen(3, p(), 'hold'), 'When run 3, ‘Move tax rules to config’, finishes');
  assert.equal(memberWhen(3, p(), 'any'), 'When run 3, ‘Move tax rules to config’, ends');

  assert.equal(memberChip(3, p({ state: 'failed', pipelineId: 'p3' }), 0, true), 'Run 3 ended with an error');
  assert.equal(memberChip(3, p({ state: 'failed', pipelineId: 'p3', runStatus: 'stopped' }), 0, true), 'Run 3 was stopped');
  assert.equal(memberChip(null, p({ state: 'failed', pipelineId: 'p3', runStatus: 'stopped' }), 0, true), '‘Move tax rules to config’ was stopped');
  assert.equal(memberChip(3, p({ state: 'failed', runStatus: 'stopped' }), 0, true), 'Run 3 did not start');
  assert.equal(memberChip(3, p({ state: 'current', firing: true }), 0, true), 'Run 3 is starting now');
  assert.equal(memberChip(3, p({ state: 'current' }), 0, true), 'Run 3 is running now');
  assert.equal(memberChip(3, p(), 0, true), 'Run 3 has not started yet');
  assert.equal(memberChip(5, p(), 1, false), '1 run waits before it');
  assert.equal(memberChip(6, p(), 2, false), '2 runs wait before it');
});

test('lineSpot: Next, then the English ordinal of the place in line', () => {
  const want = { 0: 'Next', 1: '2nd', 2: '3rd', 3: '4th', 9: '10th', 10: '11th', 11: '12th', 12: '13th', 13: '14th', 19: '20th',
    20: '21st', 21: '22nd', 22: '23rd', 23: '24th', 100: '101st', 110: '111th', 111: '112th', 112: '113th', 120: '121st' };
  for (const [i, w] of Object.entries(want)) assert.equal(lineSpot(Number(i)), w, i);
});

test('afterName: the run before it, by name', () => {
  assert.equal(afterName({ title: 'Defragment: store', state: 'current' }), 'After ‘Defragment: store’');
  assert.equal(afterName({ title: '' }), 'After ‘the run before it’');
  assert.equal(afterName(null), 'After ‘the run before it’');
});

test('runningWords: running now and how long, from the run clock', () => {
  assert.equal(runningWords(now - 12 * MIN, now), 'running now · 12 min');
  assert.equal(runningWords(now - 64 * MIN, now), 'running now · 1 h 4 min');
  assert.equal(runningWords(now - 20_000, now), 'running now · under 1 min');
  assert.equal(runningWords(now + 5 * MIN, now), 'running now · under 1 min', 'a clock a little ahead never reads negative');
  assert.equal(runningWords(null, now), 'running now');
  assert.equal(runningWords(undefined, now), 'running now');
  assert.equal(runningWords(NaN, now), 'running now');
});

test('headWords: the run a line waits for, one arm per state, in order', () => {
  const p = (o) => ({ title: 'Defragment: store', state: 'current', pipelineId: 'p1', ...o });
  const w = (mark, text, tone = 'muted', since = null) => ({ mark, text, tone, since });
  assert.equal(headWords(null, now), null);
  // Interrupted wins over every other state (a crashed run still marked running).
  assert.deepEqual(headWords(p({ interrupted: true }), now), w('wait', 'interrupted, waits for a Resume', 'warn'));
  assert.deepEqual(headWords(p({ runStatus: 'interrupted', runningSince: now - MIN }), now), w('wait', 'interrupted, waits for a Resume', 'warn'));
  // Current: starting (firing, or no run yet), then paused, then running with its time.
  assert.deepEqual(headWords(p({ firing: true, runningSince: now - MIN }), now), w('live', 'starting now'));
  assert.deepEqual(headWords(p({ pipelineId: null }), now), w('live', 'starting now'));
  assert.deepEqual(headWords(p({ runStatus: 'paused', runningSince: now - MIN }), now), w('wait', 'paused', 'warn'));
  assert.deepEqual(headWords(p({ runStatus: 'pausing' }), now), w('wait', 'paused', 'warn'));
  assert.deepEqual(headWords(p({ runStatus: 'running', runningSince: now - 12 * MIN }), now), w('live', 'running now · 12 min', 'muted', now - 12 * MIN));
  assert.deepEqual(headWords(p({ runStatus: 'running' }), now), w('live', 'running now'), 'no clock: no time');
  assert.deepEqual(headWords(p({ state: 'done' }), now), w('done', 'finished'));
  assert.deepEqual(headWords(p({ state: 'failed', runStatus: 'error' }), now), w('bad', 'ended with an error', 'warn'));
  assert.deepEqual(headWords(p({ state: 'failed', runStatus: 'stopped' }), now), w('bad', 'was stopped', 'warn'));
  assert.deepEqual(headWords(p({ state: 'failed', pipelineId: null }), now), w('bad', 'did not start', 'warn'));
  assert.deepEqual(headWords(p({ state: 'failed', ticketStatus: 'missed' }), now), w('bad', 'did not start', 'warn'));
  assert.deepEqual(headWords(p({ state: 'waiting', pipelineId: null }), now), w('wait', 'has not started yet'));
});

test('timeHeadWords: a line whose first run has a start time', () => {
  assert.deepEqual(timeHeadWords(L(11, 23), now, tz), { mark: 'time', text: 'today at 23:00', tone: 'muted', since: null });
  assert.equal(timeHeadWords(L(12, 2), now, tz).text, 'tomorrow at 02:00');
  assert.equal(timeHeadWords(L(14, 2), now, tz).text, 'on Mon, Dec 14 at 02:00');
});

test('stopTitle and behindWords: the stopped line\'s Needs you card', () => {
  assert.equal(stopTitle('Defragment: store', 'failed'), '‘Defragment: store’ ended with an error');
  assert.equal(stopTitle('Defragment: store', 'stopped'), '‘Defragment: store’ was stopped');
  assert.equal(stopTitle('Defragment: store', 'not-started'), '‘Defragment: store’ could not start');
  for (const r of ['open-plans', 'no-plans', 'too-many', 'refused']) assert.equal(stopTitle('Plan: memory', r), '‘Plan: memory’ stopped', r);
  assert.equal(stopTitle('', 'failed'), '‘Scheduled run’ ended with an error');
  assert.equal(behindWords(0), '');
  assert.equal(behindWords(1), '1 run waits behind it');
  assert.equal(behindWords(2), '2 runs wait behind it');
  assert.equal(behindWords(12), '12 runs wait behind it');
});

test('cancelWaitingLabel: 9 and 1', () => {
  assert.equal(cancelWaitingLabel(9), 'Cancel the 9 that wait');
  assert.equal(cancelWaitingLabel(1), 'Cancel the 1 that waits');
});

test('headline: each of the six sentences', () => {
  assert.equal(headline({ empty: true, needs: 0, next: null, now }), 'Nothing is scheduled yet');
  assert.equal(headline({ empty: true, ran: true, needs: 0, next: null, now }), 'Nothing is scheduled');
  assert.equal(headline({ empty: false, needs: 1, next: L(11, 17), now }), '1 thing needs you');
  assert.equal(headline({ empty: false, needs: 3, next: L(11, 17), now }), '3 things need you');
  assert.equal(headline({ empty: false, needs: 0, next: L(11, 18), now }), 'Next run starts in 1 h 40 min');
  assert.equal(headline({ empty: false, needs: 0, next: now - 1000, now }), 'Next run starts now');
  assert.equal(headline({ empty: false, needs: 0, next: null, now }), 'Nothing has a start time');
  assert.equal(headline({ empty: false, needs: 0, next: null, waiting: 0, now }), 'Nothing has a start time');
});

test('headline: runs that wait their turn, after needs and a start time', () => {
  assert.equal(headline({ empty: false, needs: 0, next: null, waiting: 1, now }), '1 run waits its turn');
  assert.equal(headline({ empty: false, needs: 0, next: null, waiting: 2, now }), '2 runs wait their turn');
  assert.equal(headline({ empty: false, needs: 0, next: null, waiting: 12, now }), '12 runs wait their turn');
  assert.equal(headline({ empty: false, needs: 1, next: null, waiting: 2, now }), '1 thing needs you');
  assert.equal(headline({ empty: false, needs: 0, next: L(11, 18), waiting: 2, now }), 'Next run starts in 1 h 40 min');
  assert.equal(headline({ empty: true, ran: true, needs: 0, next: null, waiting: 2, now }), 'Nothing is scheduled');
});

test('SCHEDULE_EXAMPLES picks: the next 02:00, Monday 07:30 weekly, after a run', () => {
  // "create a PR", never "open a pull request" (test/ui-ship-words.test.mjs: open is not a PR verb).
  assert.ok(Object.isFrozen(SCHEDULE_EXAMPLES));
  assert.deepEqual(SCHEDULE_EXAMPLES.map((e) => [e.id, e.time, e.title, e.sub]), [
    ['deps', '02:00', 'Upgrade dependencies and create a PR', 'Once, tonight'],
    ['links', '07:30', 'Find broken links in the docs', 'Every Monday'],
    ['tests', 'After', 'Add tests when a run finishes', 'Once, on the branch that run leaves'],
  ]);
  assert.deepEqual(SCHEDULE_EXAMPLES.map((e) => e.task), [
    'Upgrade dependencies and create a PR.',
    'Find broken links in the docs and fix the ones with an obvious new address.',
    'Add tests for the code the run before this one changed.',
  ]);
  const defaults = { ifMissed: 'run', graceMin: 360, maxFailures: 3 };
  const [deps, links, tests] = SCHEDULE_EXAMPLES;
  assert.deepEqual(deps.pick(now, tz, defaults), { scheduledFor: new Date(L(12, 2)).toISOString(), ifMissed: 'run', graceMin: 360 });
  assert.deepEqual(deps.pick(L(11, 1, 0), tz, { ifMissed: 'skip', graceMin: 45 }), { scheduledFor: new Date(L(11, 2)).toISOString(), ifMissed: 'skip', graceMin: 45 });
  assert.deepEqual(deps.pick(L(11, 2, 0), tz, defaults).scheduledFor, new Date(L(12, 2)).toISOString());
  assert.deepEqual(links.pick(now, tz, defaults), {
    repeat: { rule: { freq: 'weekly', interval: 1, weekdays: ['mo'], time: '07:30', tz }, overlap: 'skip', maxFailures: 3 },
    ifMissed: 'run', graceMin: 360,
  });
  assert.deepEqual(tests.pick(now, tz, defaults), { after: null, afterPolicy: 'done', sourceFromPrevious: true });
});

test('KIND and plainFeedMessage are the feed\'s words, copied unchanged', () => {
  assert.deepEqual(KIND.missed, ['Missed', 'amber']);
  assert.deepEqual(KIND.sequence_stopped, ['Stopped', 'red']);
  assert.deepEqual(plainFeedMessage('paused (drain): resume on Monday to continue now.'), { text: 'paused · worca was stopping. Resume on Monday to continue now.', detail: '' });
  assert.deepEqual(plainFeedMessage('ended with an error: boom.'), { text: 'ended with an error', detail: 'boom' });
  assert.deepEqual(plainFeedMessage('Worca was not running.'), { text: 'Worca was not running.', detail: '' });
});

test('defragRunText: the Memory page\'s brief and title, global and project', () => {
  assert.equal(MEMORY_DEFRAG_WORKFLOW_ID, 'wf_memory_defrag');
  assert.deepEqual(defragRunText('global', 'alpha'), { prompt: 'Defragment global memory.', title: 'Memory defragment (global)' });
  assert.deepEqual(defragRunText('project', 'alpha'), { prompt: 'Defragment the memory of project alpha.', title: 'Memory defragment: alpha' });
  assert.deepEqual(defragRunText('both', 'alpha'), defragRunText('global', 'alpha'), 'an unknown scope reads as global');
});

test('defragRowWords and defragScopeDetail name a defragment and its scope; any other workflow gets nothing', () => {
  const d = (memoryScope) => ({ workflowId: 'wf_memory_defrag', memoryScope });
  assert.equal(defragRowWords(d('global')), 'Defragments global memory');
  assert.equal(defragRowWords(d('project')), "Defragments this project's memory");
  assert.equal(defragRowWords(d(null)), 'Memory defragment');
  assert.equal(defragRowWords({ workflowId: 'wf_default', memoryScope: 'global' }), '');
  assert.equal(defragRowWords(null), '');
  assert.equal(defragScopeDetail(d('global'), 'alpha'), 'Global (runs on alpha)');
  assert.equal(defragScopeDetail(d('global'), ''), 'Global');
  assert.equal(defragScopeDetail(d('project'), 'alpha'), 'This project');
  assert.equal(defragScopeDetail(d(null), 'alpha'), '');
  assert.equal(defragScopeDetail({ workflowId: 'wf_default', memoryScope: 'global' }, 'alpha'), '');
  assert.equal(defragScopeDetail(null, 'alpha'), '');
});

test('defragSchedulePick: weekly on Monday at 09:00 in the given zone, with the page defaults', () => {
  const pick = defragSchedulePick(Date.now(), 'America/New_York', { ifMissed: 'skip', graceMin: 30, maxFailures: 5 });
  assert.equal(normalizeRule(pick.repeat.rule, { todayLocal: '2026-12-12' }).ok, true, 'the server takes the rule (it seeds the anchor)');
  assert.deepEqual(pick, {
    repeat: { rule: { freq: 'weekly', interval: 1, weekdays: ['mo'], time: '09:00', tz: 'America/New_York' }, overlap: 'skip', maxFailures: 5 },
    ifMissed: 'skip', graceMin: 30,
  });
  assert.equal(defragSchedulePick(Date.now(), tz).repeat.maxFailures, 3);
  assert.equal(SCHEDULE_EXAMPLES.length, 3, 'the empty state keeps its 3 examples');
});

test('a stop title names a canceled and a skipped run', () => {
  assert.equal(stopTitle('Move tax rules', 'canceled'), '‘Move tax rules’ was canceled');
  assert.equal(stopTitle('Move tax rules', 'skipped'), '‘Move tax rules’ was skipped');
  assert.equal(stopTitle('', 'canceled'), '‘Scheduled run’ was canceled');
});

test('localMessage turns each UTC instant into a local time and day', async () => {
  const W = await import('../ui/public/scheduled-runs/schedule-words.mjs');
  assert.equal(W.localMessage('missed 3 slots, up to 2026-12-11T08:45:00.000Z, while Worca was not running. Only the slot due at 2026-12-11T08:00:00.000Z starts now, late.', now, tz),
    'missed 3 slots, up to 10:45 today, while Worca was not running. Only the slot due at 10:00 today starts now, late.');
  assert.equal(W.localMessage('was due at 2026-12-10T00:00:00.000Z. Worca was not running.', now, tz), 'was due at 02:00 yesterday. Worca was not running.');
  assert.equal(W.localMessage('It was due at 2026-12-05T07:30:00Z.', now, tz), 'It was due at 09:30 on Sat, Dec 5.');
  // Text with no instant stays as it is; so does a string Date.parse cannot read.
  assert.equal(W.localMessage('ended with an error', now, tz), 'ended with an error');
  assert.equal(W.localMessage('at 2026-13-45T99:99:99Z.', now, tz), 'at 2026-13-45T99:99:99Z.');
  assert.equal(W.localMessage('', now, tz), '');
  assert.equal(W.instantWords(L(12, 2), now, tz), '02:00 tomorrow');
});
