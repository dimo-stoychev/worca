// test/run-group-words.test.mjs — the words of the group card, its action row, the member list and the line of runs
// (src/shared/run-group-words.mjs), pinned for every board-4 state through test/fixtures/group-card-states.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupModel } from '../src/shared/run-model.mjs';
import { groupCard, groupHeadline, groupReviewReason, groupClock, groupTime, runsWord, countWord, runsLineLabels, runsLineOf, stageLineOf, memberLine } from '../src/shared/run-group-words.mjs';
import { RUN_STATE_ROWS } from './helpers/run-states.mjs';
import { groupRow } from '../ui/public/runs-list.mjs';
import { GROUP_CARD_STATES, NOW } from './fixtures/group-card-states.mjs';

const at = (iso) => new Date(iso).toISOString().slice(11, 16);
const S = (key) => GROUP_CARD_STATES.find((s) => s.key === key);
const card = (key) => { const s = S(key); return groupCard(s.row, { now: s.now, facts: s.facts, at }); };
const act = (c) => c.action && { title: c.action.title, help: c.action.help, verbs: c.action.verbs, labels: c.action.labels };

test('fixtures: every key once, each through groupModel', () => {
  const keys = GROUP_CARD_STATES.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of ['first-works', 'later-works', 'asks', 'failed', 'stopped', 'last-failed', 'paused', 'ready', 'in-review', 'merged',
    'one-stopped', 'working-6', 'ready-6', 'ready-13', 'line-2', 'line-5', 'line-13', 'line-20']) assert.ok(keys.includes(k), k);
  for (const s of GROUP_CARD_STATES) assert.doesNotThrow(() => groupModel({ kind: 'chain', members: s.row.members.map((m) => m.run || {}) }, { now: NOW }), s.key);
});

test('board 4: first and later runs work, no action row', () => {
  assert.equal(card('first-works').headline, 'Run 1 of 5');
  assert.equal(card('later-works').headline, 'Run 3 of 5');
  assert.equal(card('later-works').action, null);
  assert.equal(card('later-works').line.tone, 'working');
  assert.equal(card('later-works').time, '1h 07m');
});

test('board 4: a run asks', () => {
  const c = card('asks');
  assert.deepEqual([c.headline, c.sub, c.help], ['Run 2 asks you', '', 'The runs after it wait until it is answered.']);
  assert.deepEqual(act(c), { title: 'Should anchors keep their old ids?', help: 'Asked by run 2, in Clarify.', verbs: ['answer'], labels: { answer: 'Answer' } });
  assert.equal(c.line.word, 'asks');
});

test('board 4: a run failed, a run was stopped, the last run failed', () => {
  const f = card('failed');
  assert.deepEqual([f.headline, f.sub, f.help], ['Run 3 failed', '2 runs wait', 'Review Implementation still found 2 blocking issues after 3 rounds.']);
  assert.deepEqual(act(f), { title: 'Runs 4 and 5 wait for your call', help: 'Skip also leaves out run 4, which builds on run 3.',
    verbs: ['seq-cancel', 'seq-skip', 'seq-retry'], labels: { 'seq-cancel': 'Cancel runs 4 and 5', 'seq-skip': 'Skip run 3', 'seq-retry': 'Retry run 3' } });
  const s = card('stopped');
  assert.deepEqual([s.headline, s.sub, s.help], ['Run 3 was stopped', '2 runs wait', 'Stopped at 11:40, in Plan.']);
  assert.deepEqual(act(s).verbs, ['seq-cancel', 'seq-skip', 'seq-retry']);
  const l = card('last-failed');
  assert.deepEqual([l.headline, l.sub], ['Run 5 failed', 'the last run']);
  assert.deepEqual(act(l), { title: 'Run it again?', help: 'Retry starts run 5 again from the branch of run 4.', verbs: ['seq-skip', 'seq-retry'],
    labels: { 'seq-skip': 'End here', 'seq-retry': 'Retry run 5' } });
});

// Rows built the way app.js memberRun / runsGroupItem send them: a History member's run carries status, pr and elapsedMs
// only (no durationMs, errorSummary, stoppedAt on a live-less member, and no group pr).
const histRun = (status, extra = {}) => ({ status, pr: null, ...extra });
const hist = (kind, runs, over = {}) => groupRow({ id: 'g_h', groupKind: kind, title: 'T', groupName: 'worca', cost: null,
  members: runs.map((run, i) => ({ position: i + 1, title: `R${i + 1}`, pipelineId: `p${i + 1}`, run })), ...over }, { now: NOW });

// A stop by the reviewer reads as the reviewer's, with its reason; a person's stop above stays as it was.
const reviewed = (key, reason) => { const s = S(key); return { ...s, row: { ...s.row, stop: { ...s.row.stop, by: 'reviewer', reviewReason: reason } } }; };

test('a long reviewer reason: the help holds 500 characters ending "…", groupReviewReason gives the whole reason', () => {
  const long = 'q'.repeat(1200);
  const s = reviewed('stopped', long);
  const help = groupCard(s.row, { now: s.now, facts: s.facts, at }).help;
  assert.equal(help, `Stopped by the reviewer: ${'q'.repeat(499)}…`);
  const o = reviewed('one-stopped', long);
  assert.equal(groupCard(o.row, { now: o.now, facts: o.facts, at }).help, `Stopped by the reviewer: ${'q'.repeat(499)}… No run is queued after it.`);
  assert.equal(groupReviewReason(s.row), long);
  assert.equal(groupReviewReason(hist('chain', [histRun('done'), histRun('stopped', { reviewStop: { reason: long } })])), long);
  assert.equal(groupReviewReason(S('stopped').row), '');
  assert.equal(groupReviewReason(hist('chain', [histRun('done'), histRun('error', { reviewStop: { reason: long } })])), '');
});

test('a reviewer stop: headline, help and member row name the reviewer (board 4 and board 1)', () => {
  const s = reviewed('stopped', 'the plan said stop.');
  const c = groupCard(s.row, { now: s.now, facts: s.facts, at });
  assert.deepEqual([c.headline, c.sub, c.help], ['Run 3 was stopped by the reviewer', '2 runs wait', 'Stopped by the reviewer: the plan said stop.']);
  assert.equal(groupHeadline(s.row).headline, 'Run 3 was stopped by the reviewer');
  const mb = s.row.members.find((m) => m.position === 3);
  assert.equal(memberLine(s.row, mb, { at, now: s.now }).status, 'Stopped by the reviewer at 11:40');
  assert.equal(memberLine(S('stopped').row, S('stopped').row.members.find((m) => m.position === 3), { at, now: s.now }).status, 'Stopped at 11:40');
  const o = reviewed('one-stopped', 'why');
  const one = groupCard(o.row, { now: o.now, facts: o.facts, at });
  assert.deepEqual([one.headline, one.help], ['Run 1 was stopped by the reviewer', 'Stopped by the reviewer: why. No run is queued after it.']);
});

test('a group of plain runs whose stopped member carries reviewStop reads as the reviewer\'s', () => {
  const stopped = histRun('stopped', { reviewStop: { reason: 'no good' } });
  const r = hist('chain', [histRun('done'), stopped]);
  assert.equal(groupHeadline(r).headline, 'Run 2 was stopped by the reviewer');
  assert.equal(groupHeadline(hist('chain', [histRun('done'), histRun('stopped')])).headline, 'Run 2 was stopped');
});

test('one run waiting reads "waits for your call", several read "wait"', () => {
  const one = S('stopped');
  const row = { ...one.row, stop: { ...one.row.stop, waiting: 1, alsoSkips: [] }, members: one.row.members.slice(0, 4) };
  assert.equal(groupCard(row, { now: one.now, facts: one.facts, at }).action.title, 'Run 4 waits for your call');
  assert.equal(act(card('failed')).title, 'Runs 4 and 5 wait for your call');
});

test('board 4: paused, ready, in review, merged', () => {
  const p = card('paused');
  assert.deepEqual([p.headline, p.help], ['Paused at run 3', 'The usage limit was reached. Run 3 goes on by itself at 13:40.']);
  assert.deepEqual(act(p), { title: 'Goes on at 13:40', help: '', verbs: ['resume'], labels: { resume: 'Resume now' } });
  const r = card('ready');
  assert.deepEqual([r.headline, r.sub, r.line.tone], ['Ready to ship', '5 runs done', 'done']);
  assert.deepEqual(act(r), { title: 'No pull request yet', help: 'The work of all five runs is on the branch of run 5.', verbs: ['ship'], labels: { ship: 'Create PR' } });
  const i = card('in-review');
  assert.deepEqual([i.headline, i.sub, i.line.tone], ['In review', '5 runs done', 'review']);
  assert.deepEqual(act(i), { title: 'PR #1812 into dev', help: 'Checks passing · Watch is on', verbs: ['open-pr'], labels: { 'open-pr': 'View PR' } });
  const m = card('merged');
  assert.deepEqual([m.headline, m.line.tone, act(m).title, act(m).help], ['Merged', 'merged', 'PR #1812 merged into dev', '']);
});

test('a stack landed by its last run\'s PR: Merged, the PR and the branch it went into', () => {
  const done = { status: 'done', endReached: true };
  const pr = { url: 'https://github.com/acme/app/pull/1899', number: 1899, state: 'MERGED', base: 'feat/chat-flow' };
  const stack = (members, more = {}) => groupRow({ id: 'seq_1', groupKind: 'sequence', title: 'Build combined run cards', source: 'feat/chat-flow', members, ...more }, { now: NOW });
  const row = stack([{ position: 1, title: 'A', pipelineId: 'p1', run: done }, { position: 2, title: 'B', pipelineId: 'p2', run: { ...done, pr } }]);
  const c = groupCard(row, { now: NOW, at });
  assert.deepEqual([c.headline, c.sub, c.tone, c.line.tone], ['Merged', '2 runs done', 'merged', 'merged']);
  assert.deepEqual(act(c), { title: 'PR #1899 merged into feat/chat-flow', help: 'It held the work of both runs.', verbs: ['open-pr'], labels: { 'open-pr': 'View PR' } });
  // A growing sequence's one build run: nothing to add about "all runs".
  const grown = stack([{ position: 1, title: 'Plan', pipelineId: 'p1', plans: true, run: done }, { position: 2, title: 'B', pipelineId: 'p2', run: { ...done, pr } }],
    { grow: { state: 'done', plans: 1 } });
  assert.deepEqual([groupCard(grown, { now: NOW, at }).headline, act(groupCard(grown, { now: NOW, at })).help], ['Merged', '']);
  // Without the start branch (not a stack) the row reads as before.
  const plain = groupRow({ id: 'g', groupKind: 'user', title: 'T', members: [{ position: 1, title: 'A', pipelineId: 'p1', run: done }, { position: 2, title: 'B', pipelineId: 'p2', run: { ...done, pr } }] }, { now: NOW });
  assert.equal(groupCard(plain, { now: NOW, at }).headline, 'Ready to ship');
});

test('board 1: one stopped run; 6 and 13 runs ready', () => {
  const c = card('one-stopped');
  assert.deepEqual([c.headline, c.sub, c.help], ['Run 1 was stopped', '', 'Stopped at 11:40. No run is queued after it.']);
  assert.deepEqual(act(c), { title: 'Run it again?', help: 'Retry starts run 1 again from dev.', verbs: ['seq-skip', 'seq-retry'], labels: { 'seq-skip': 'End here', 'seq-retry': 'Retry run 1' } });
  assert.equal(card('working-6').headline, 'Run 4 of 6');
  assert.equal(act(card('ready-6')).help, 'The work of all six runs is on the branch of run 6.');
  assert.equal(act(card('ready-13')).help, 'The work of all thirteen runs is on the branch of run 13.');
});

test('the stage word: task i of n, review round n', () => {
  const s = S('later-works');
  const row = (progress) => {
    const model = { ...s.row.model.current, progress: { ...s.row.model.current.progress, ...progress } };
    return { ...s.row, model: { ...s.row.model, current: model }, members: s.row.members.map((mb) => (mb.model === s.row.model.current ? { ...mb, model } : mb)) };
  };
  assert.equal(groupHeadline(row({ step: 'Implementation', tasks: { done: 1, total: 4 } })).sub, 'Implementation · task 2 of 4');
  assert.equal(groupHeadline(row({ step: 'Review Implementation', stage: 'review', passes: 2, tasks: null })).sub, 'Review Implementation · round 2');
  assert.equal(groupHeadline(row({ step: 'Refine Plan', tasks: null, passes: 0 })).sub, 'Refine Plan');
});

test('kinds: seq-* verbs only on sequences; a ready sequence ships; a user group says own branches', () => {
  assert.deepEqual(act(card('failed-chain')).verbs, ['retry']);
  assert.equal(act(card('failed-chain')).labels.retry, 'Retry run 3');
  for (const s of GROUP_CARD_STATES) {
    const c = groupCard(s.row, { now: s.now, facts: s.facts, at });
    const seq = c.action && c.action.verbs.some((v) => v.startsWith('seq-'));
    if (seq) assert.equal(s.row.groupKind, 'sequence', s.key);
  }
  assert.deepEqual(act(card('ready-sequence')).verbs, ['ship']);
  assert.equal(act(card('ready-user')).help, "Each run's work is on its own branch.");
  assert.equal(act(card('paused-sequence')).verbs[0], 'resume');
});

test('a growing sequence numbers builds only; Planning at its planning run; no line before a build run', () => {
  const ready = RUN_STATE_ROWS.find((r) => r.state === 'ready').run;
  const working = RUN_STATE_ROWS.find((r) => r.state === 'working').run;
  const mk = (members, grow) => groupRow({ id: 'seq_1', groupKind: 'sequence', title: 'Grow', grow, members }, { now: NOW });
  const plan = { position: 1, title: 'Plan', plans: true, pipelineId: 'pl', run: ready };
  const grown = mk([plan, { position: 2, title: 'A', pipelineId: 'a', run: ready }, { position: 3, title: 'B', pipelineId: 'b', run: working }], { state: 'done' });
  assert.equal(runsLineOf(grown).total, 2);
  assert.equal(runsLineOf(grown).current, 2);
  assert.equal(groupHeadline(grown).headline, 'Run 2 of 2');
  assert.equal(memberLine(grown, grown.members[0]).status, 'Planning');
  assert.equal(memberLine(grown, grown.members[0]).number, null);
  assert.deepEqual(grown.members.slice(1).map((mb) => memberLine(grown, mb).number), [1, 2]);
  const planning = mk([{ ...plan, run: working }], { state: 'pending' });
  assert.equal(runsLineOf(planning), null);
  assert.equal(groupHeadline(planning).headline, 'Planning');
});

test('the line: labels thin out, tones and aria', () => {
  assert.deepEqual(runsLineLabels(20, 12, 15.8), [1, 5, 10, 12, 15, 20]);
  assert.deepEqual(runsLineLabels(13, 7, 24.3), Array.from({ length: 13 }, (_, i) => i + 1));
  assert.equal(runsLineOf(S('line-13').row).aria, 'Run 7 of 13 is working. Runs 1 to 6 are done.');
  assert.equal(runsLineOf(S('failed').row).aria, 'Run 3 of 5 failed. Runs 4 and 5 wait.');
  assert.equal(runsLineOf(S('ready').row).aria, 'All 5 runs are done.');
  assert.equal(runsLineOf(S('in-review').row).aria, 'All 5 runs are done. The pull request is open.');
  assert.equal(runsLineOf(S('merged').row).aria, 'All 5 runs are done and merged.');
  assert.deepEqual(stageLineOf(S('later-works').row.model.current), { total: 4, current: 1, tone: 'working' });
});

test('helpers: groupClock, runsWord, countWord, groupTime, memberLine', () => {
  assert.equal(groupClock(68 * 60e3), '1h 08m');
  assert.equal(groupClock(46 * 60e3), '46m');
  assert.equal(groupClock(3 * 3600e3 + 12 * 60e3), '3h 12m');
  assert.equal(groupClock(20e3), '<1m');
  assert.equal(groupClock(NaN), '');
  assert.equal(runsWord([4]), 'run 4');
  assert.equal(runsWord([4, 5]), 'runs 4 and 5');
  assert.equal(runsWord([4, 5, 6]), 'runs 4, 5 and 6');
  assert.equal(countWord(5), 'five');
  assert.equal(countWord(20), 'twenty');
  assert.equal(countWord(21), '21');
  const s = S('failed');
  assert.ok(groupTime(s.row, NOW) > 0);
  const lines = s.row.members.map((mb) => memberLine(s.row, mb, { at, now: NOW }));
  assert.deepEqual(lines.map((l) => l.mark), ['done', 'done', 'failed', 'waiting', 'waiting']);
  assert.deepEqual(lines.map((l) => l.number), [1, 2, 3, 4, 5]);
  assert.equal(lines[0].status, 'Done');
  assert.equal(lines[2].status, 'Failed at Plan');
  assert.deepEqual([lines[3].status, lines[3].muted, lines[3].time], ['Waits for your call', true, '']);
  assert.equal(memberLine(S('asks').row, S('asks').row.members[1], { at, now: NOW }).status, 'Asks you');
  assert.match(memberLine(S('later-works').row, S('later-works').row.members[3], { at, now: NOW }).status, /^Starts after run 3$/);
  assert.equal(memberLine(S('stopped').row, S('stopped').row.members[2], { at, now: NOW }).status, 'Stopped at 11:40');
});

test('a user group: no numbers on its rows', () => {
  const s = S('asks-user');
  assert.equal(memberLine(s.row, s.row.members[0], { at, now: NOW }).number, null);
});

test('M1: a finished chain\'s time is the sum of its History elapsedMs; nothing ran gives no time', () => {
  const r = hist('chain', [histRun('done', { elapsedMs: 10 * 60e3 }), histRun('done', { elapsedMs: 35 * 60e3 })]);
  assert.equal(groupTime(r, NOW), 45 * 60e3);
  assert.equal(groupCard(r, { now: NOW }).time, '45m');
  assert.equal(groupClock(0), '');
  assert.equal(groupCard(hist('chain', [histRun('done'), histRun('done')]), { now: NOW }).time, '');
});

test('M2: a stopped planning run keeps its answers: headline, sentence, Cancel the rest and Retry', () => {
  const run = RUN_STATE_ROWS.find((x) => x.state === 'stopped').run;
  const g = { id: 'seq_p', groupKind: 'sequence', title: 'Grow', grow: { state: 'pending' }, stop: { position: 1, title: 'Plan', reason: 'failed', waiting: 0, alsoSkips: [] },
    members: [{ position: 1, title: 'Plan', plans: true, pipelineId: 'pl', run }] };
  const r = groupRow(g, { now: NOW });
  const c = groupCard(r, { now: NOW, at });
  assert.equal(c.headline, 'Planning stopped');
  assert.equal(c.tone, 'failed');
  assert.equal(c.help, '“Plan” failed.');
  assert.deepEqual(act(c), { title: 'Planning stopped', help: '', verbs: ['seq-cancel', 'seq-retry'], labels: { 'seq-cancel': 'Cancel the rest', 'seq-retry': 'Retry' } });
});

test('M4: the PR number comes from the members\' PRs; one distinct PR names it, two count', () => {
  const pr = (n) => ({ url: `https://github.com/a/b/pull/${n}`, number: n, state: 'OPEN', checks: { state: 'passing', total: 1 }, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED' });
  const one = hist('chain', [histRun('done', { pr: pr(7) }), histRun('done', { pr: pr(7) })]);
  assert.equal(groupCard(one, { now: NOW }).action.title, 'PR #7');
  const two = hist('chain', [histRun('done', { pr: pr(7) }), histRun('done', { pr: pr(8) })]);
  assert.equal(groupCard(two, { now: NOW }).action.title, '2 pull requests in review');
  const three = hist('chain', [histRun('done', { pr: pr(7) }), histRun('done', { pr: pr(8) }), histRun('done', { pr: pr(9) })]);
  assert.equal(groupCard(three, { now: NOW }).action.labels['open-pr'], 'View PRs');
  assert.equal(groupCard(one, { now: NOW }).action.labels['open-pr'], 'View PR');
});

test('M4/M5: the review sentence says "round" for one, "rounds" for more; a failure with no facts names its step, then "It failed."', () => {
  const s = S('failed');
  const rev = (pass) => { const mb = { ...s.row.members[2], run: { ...s.row.members[2].run, progressFacts: { reviews: { n_review: { blocking: 1, pass } } } } }; return { ...s.row, members: s.row.members.map((x, i) => (i === 2 ? mb : x)) }; };
  assert.match(groupCard(rev(1), { now: NOW }).help, /1 blocking issue after 1 round\.$/);
  assert.match(groupCard(rev(3), { now: NOW }).help, /after 3 rounds\.$/);
  const bare = { ...s.row, members: s.row.members.map((x, i) => (i === 2 ? { ...x, run: { ...x.run, progressFacts: undefined } } : x)) };
  assert.equal(groupCard(bare, { now: NOW }).help, 'It failed at Plan.');
});

test('M5: the line labels at exactly 22px, a waiting count of one, and the settled line', () => {
  assert.equal(runsLineLabels(20, 12, 22).length, 20);
  assert.equal(runsLineLabels(20, 12, 21.9).length, 6);
  const one = S('failed').row;
  const w1 = { ...one, stop: { ...one.stop, waiting: 1 } };
  assert.equal(groupHeadline(w1).sub, '1 run waits');
  assert.equal(groupCard(w1, { now: NOW }).action.verbs.includes('seq-cancel'), true);
  assert.deepEqual(runsLineOf(S('ready').row), { total: 5, current: 0, tone: 'done', name: '', word: '', aria: 'All 5 runs are done.' });
});

test('M5: the states the boards do not show: not started, starting, waiting to start, PR unknown, needs you via a PR', () => {
  const run = (state) => RUN_STATE_ROWS.find((x) => x.state === state).run;
  const ns = groupRow({ id: 'g', groupKind: 'sequence', title: 'T', cost: null, stop: { position: 2, title: 'R2', reason: 'not-started', waiting: 0, alsoSkips: [] },
    members: [{ position: 1, title: 'R1', pipelineId: 'p1', run: run('ready') }, { position: 2, title: 'R2', pipelineId: 'p2', run: run('failed') }] }, { now: NOW });
  const n = groupCard(ns, { now: NOW, at });
  assert.deepEqual([n.headline, n.help, n.tone], ['Run 2 could not start', 'It could not start.', 'stopped']);
  const st = hist('chain', [histRun('running')]);
  const starting = { ...st, model: { ...st.model }, members: st.members.map((mb) => ({ ...mb, model: { ...mb.model, state: 'starting' } })) };
  starting.model.current = starting.members[0].model;
  const sg = groupHeadline(starting);
  assert.deepEqual([sg.headline, sg.sub], ['Run 1 of 1', 'Starting']);
  const wait = groupRow({ id: 'g', groupKind: 'chain', title: 'T', cost: null, members: [{ position: 1, title: 'R1', pipelineId: 'p1', run: run('ready') },
    { position: 2, title: 'R2', ticketId: 't2', run: { ticket: { status: 'scheduled', after: { index: 1 } } } }] }, { now: NOW });
  const w = groupCard(wait, { now: NOW });
  assert.deepEqual(act(w), { title: 'Waiting to start', help: 'starts after run 1', verbs: ['start-now', 'cancel'], labels: { 'start-now': 'Start now', cancel: 'Cancel' } });
  const unk = hist('chain', [histRun('done', { prUnknown: true }), histRun('done', { prUnknown: true })]);
  unk.model = { ...unk.model, prUnknown: true };
  assert.deepEqual([groupHeadline(unk).headline, groupHeadline(unk).sub, groupCard(unk, { now: NOW }).action], ['PR status unknown', '2 runs done', null]);
});

// A ready sequence's "work is on the branch of run K" names the last run that kept a branch; skipped runs are not counted.
const seqRow = (members, opens = null) => groupRow({ id: 'seq_1', groupKind: 'sequence', title: 'T', ...(opens ? { opens } : {}),
  members: members.map((o, i) => ({ position: i + 1, title: `Run ${i + 1}`, pipelineId: `p${i + 1}`, kind: 'hist', run: { status: 'done' }, ...o })) }, { now: NOW });

test('a ready sequence names the last run that kept a branch, and counts the runs that are not skipped', () => {
  const help = (row) => groupCard(row, { now: NOW }).action.help;
  assert.equal(help(seqRow([{ canPr: true }, { canPr: true }, { canPr: false }])), 'The work of all three runs is on the branch of run 2.');
  assert.equal(help(seqRow([{ canPr: true }, { skipped: true, canPr: false }, { canPr: true }])), 'The work of both runs is on the branch of run 3.');
  const chain2 = groupRow({ id: 'c1', groupKind: 'chain', title: 'T', members: [1, 2].map((i) => ({ position: i, title: `Run ${i}`, pipelineId: `p${i}`, kind: 'hist', run: { status: 'done' }, canPr: true })) }, { now: NOW });
  assert.equal(help(chain2), 'The work of both runs is on the branch of run 2.');
  assert.equal(help(seqRow([{ canPr: true }])), 'The work of all one run is on the branch of run 1.');
  const none = seqRow([{ canPr: false }, { canPr: false }]);
  assert.equal(groupCard(none, { now: NOW }).action, null, 'nothing kept: no ship button');
  assert.equal(groupHeadline(none).headline, 'Nothing to ship');
});

test('a sequence that will still open its own PR reads Opening: no "Run 0 of N", no verbs', () => {
  const row = seqRow([{ canPr: true }, { canPr: true }], { mode: 'one', opensItself: true });
  assert.deepEqual(groupHeadline(row), { headline: 'Opening its pull request', sub: '2 runs done' });
  assert.ok(!/Run 0/.test(JSON.stringify(groupCard(row, { now: NOW }))));
});

test('a settled sequence with a skipped run counts only the runs that ran', () => {
  const row = seqRow([{ canPr: true }, { skipped: true, canPr: false }, { canPr: true }]);
  assert.equal(groupHeadline(row).sub, '2 runs done');
  assert.equal(runsLineOf(row).aria, 'Both runs are done.');
  assert.equal(runsLineOf(seqRow([{ canPr: true }, { canPr: true }, { canPr: true }])).aria, 'All 3 runs are done.');
});

test('a ready sequence with a stored reason carries it as action.why; a chain and an in-review sequence do not', () => {
  const facts = { pr: { notOpened: 'the host refused the push' } };
  const row = seqRow([{ canPr: true }, { canPr: true }]);
  assert.equal(groupCard(row, { now: NOW, facts }).action.why, 'Pull request not opened: the host refused the push');
  assert.equal(groupCard(row, { now: NOW }).action.why, undefined);
  const chain = groupRow({ id: 'c1', groupKind: 'chain', title: 'T', members: [1, 2].map((i) => ({ position: i, title: `Run ${i}`, pipelineId: `p${i}`, kind: 'hist', run: { status: 'done' }, canPr: true })) }, { now: NOW });
  assert.equal(groupCard(chain, { now: NOW, facts }).action.why, undefined);
});

test('groupPrWords: 2 in review, 3 merged', async () => {
  const { groupPrWords } = await import('../src/shared/run-group-words.mjs');
  assert.equal(groupPrWords(2, false), '2 pull requests in review');
  assert.equal(groupPrWords(3, true), '3 pull requests merged');
});
