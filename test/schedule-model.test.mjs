// test/schedule-model.test.mjs
// The Schedules page model, built from the mockup's data (boards 1-5) at Fri Dec 11 2026 16:20, Europe/Sofia.
// The fixtures are hand-built in the shapes GET /api/schedules, /api/schedules/history, /api/notifications and
// /api/run-groups answer; the asserts are the boards' strings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zonedToUtc } from '../src/shared/schedule/recurrence.mjs';
import { pageModel } from '../ui/public/scheduled-runs/schedule-model.mjs';

const tz = 'Europe/Sofia';
const L = (d, hh, mm = 0, m = 12) => zonedToUtc({ y: 2026, m, d, hh, mm }, tz);
const iso = (ms) => new Date(ms).toISOString();
const now = L(11, 16, 20);
const MIN = 60_000;
const AFTER_RUN_AT = '9999-12-31T00:00:00.000Z';   // the server's after-ticket sentinel (src/core/scheduler.mjs)

const summary = (o = {}) => ({ target: 'project', workflowId: 'wf_default', guardrailsId: 'permissive', prompt: 'Do the task.', source: null, sourceBranch: null, featureBranch: null, memoryScope: null, mock: false, extras: 0, ...o });
const wkRule = (day, time) => ({ freq: 'weekly', interval: 1, weekdays: [day], time, tz, anchor: '2026-11-01', end: { type: 'never' } });
const series = (o) => ({
  kind: 'recurring', projectDir: `/code/${o.projectKey}`, workspaceId: null, overlap: 'skip', maxFailures: 3, failureStreak: 0,
  ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null, runsCount: 5, createdBy: 'ada@x', updatedBy: 'ada@x',
  summary: summary(), lastRun: null, ...o,
});
const ticket = (o) => ({
  kind: 'once', scheduleId: null, projectDir: `/code/${o.projectKey}`, workspaceId: null, status: 'scheduled', ifMissed: 'run',
  graceMin: 360, attempts: 0, retryAt: null, queued: false, forced: false, after: null, resumePipelineId: null,
  sourceFromPrevious: false, ownerPid: null, pipelineId: null, failReason: null, createdBy: 'ada@x', updatedBy: 'ada@x',
  summary: summary(), ...o, scheduledFor: o.runAt,
});
test('a live row after Cancel the N that wait: no rows and no Add link for the canceled runs; counts come from the chain', () => {
  // Run 1 still going, runs 2 and 3 canceled (runChains reads a canceled ticket as failed).
  const mem = (k, o) => ({ ticketId: `tk_y${k}`, pipelineId: null, title: `Y ${k}`, state: 'failed', ticketStatus: 'canceled', projectKey: 'nimbus-web',
    workspaceId: null, projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const chain = { id: 'p:p_y1', title: 'Y 1', members: [mem(1, { ticketId: null, pipelineId: 'p_y1', state: 'current', ticketStatus: null }), mem(2), mem(3)] };
  const w = world();
  const g = pageModel({ ...w, chains: [chain] }).rows.find((x) => x.key === 'p:p_y1');
  assert.deepEqual(g.rows.map((r) => r.title), []);
  assert.deepEqual(g.foot, { addEndHref: '#new/after/p_y1', cancelLabel: null });
  // Every run started and the last one runs: the line is its head and its foot (the head draws no rail, D5).
  assert.deepEqual(g.head, { title: 'Y 1', mark: 'live', text: 'running now', tone: 'muted', since: null, rail: false,
    open: { runId: null, pipelineId: 'p_y1', projectDir: '/code/nimbus-web', projectKey: 'nimbus-web' } });
  // A run that still waits after a canceled one is listed, and the canceled one is not.
  const mixed = { ...chain, members: [chain.members[0], mem(2), mem(3, { state: 'waiting', ticketStatus: 'scheduled', after: 1 })] };
  const g2 = pageModel({ ...w, chains: [mixed] }).rows.find((x) => x.key === 'p:p_y1');
  assert.deepEqual(g2.rows.map((r) => [r.t1, r.t2, r.title, r.eta]), [['Next', 'in line', 'Y 3', '']]);
  assert.deepEqual([g2.head.title, g2.head.rail, g2.rows[0].rail], ['Y 1', true, { first: false, last: true, next: true }]);
  assert.deepEqual(g2.foot, { addEndHref: '#new/after/t:tk_y3', cancelLabel: 'Cancel the 1 that waits' });
  // GET /api/schedules' ticket list is capped: a member whose ticket is not in it is still counted from the chain.
  const waits = { ...chain, members: [chain.members[0], mem(2, { state: 'waiting', ticketStatus: 'scheduled' }), mem(3, { state: 'waiting', ticketStatus: 'scheduled' })] };
  const g3 = pageModel({ ...w, tickets: [], chains: [waits] }).rows.find((x) => x.key === 'p:p_y1');
  assert.equal(g3.foot.cancelLabel, 'Cancel the 2 that wait');
});

test('a row that extends a finished run sequence: its members are never counted as waiting or started anyway', () => {
  // Runs 1 and 2 are a finished sequence's; Q (3) failed; P (4) was missed after it. A sequence ticket left missed
  // (never re-armed) is the sequence's, not the row's.
  const mem = (k, o) => ({ ticketId: `tk_q${k}`, pipelineId: `p_q${k}`, title: `Q ${k}`, state: 'done', ticketStatus: 'fired', projectKey: 'nimbus-web',
    workspaceId: null, projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const chain = { id: 't:tk_q1', title: 'Q 1', members: [mem(1), mem(2, { pipelineId: null, state: 'failed', ticketStatus: 'missed' }),
    mem(3, { state: 'failed' }), mem(4, { pipelineId: null, state: 'failed', ticketStatus: 'missed' })] };
  const seq = { id: 'g_done', kind: 'sequence', title: 'Done', projectKey: 'nimbus-web', state: 'done', stop: null,
    members: [{ position: 1, ticketId: 'tk_q1', pipelineId: 'p_q1' }, { position: 2, ticketId: 'tk_q2', pipelineId: null }] };
  const w = world();
  const m = pageModel({ ...w, groups: [seq], stoppedChains: [chain] });
  const card = m.needs.find((c) => c.key === 'stop:t:tk_q1');
  assert.deepEqual(card.buttons.map((b) => b.label), ['Start the next anyway']);
  assert.equal(card.ref.startTicketId, 'tk_q4');
  assert.equal(card.ref.waiting, 1);
  assert.equal(m.rows.find((g) => g.key === 't:tk_q1').foot.cancelLabel, 'Cancel the 1 that waits');
  // Without the sequence in view the same row counts its member too, and the run that starts is the stopped one.
  const pm = pageModel({ ...w, stoppedChains: [chain] });
  const plain = pm.needs.find((c) => c.key === 'stop:t:tk_q1');
  assert.deepEqual(plain.buttons.map((b) => b.label), ['Start it anyway']);
  assert.deepEqual([plain.ref.startTicketId, plain.ref.waiting], ['tk_q2', 2]);
  assert.equal(pm.rows.find((g) => g.key === 't:tk_q1').foot.cancelLabel, 'Cancel the 2 that wait');
});

const start = (o) => ({ scheduleId: null, projectDir: `/code/${o.projectKey}`, workspaceId: null, extraRun: false, startedAt: o.at, durationMs: null, late: null, resolved: true, pipelineId: `p_${o.ticketId}`, ...o });
const notice = (o) => ({ scope: 'schedule', severity: 'problem', scheduleId: null, ticketId: null, pipelineId: null, projectDir: null, title: null, message: '', readAt: null, resolvedAt: null, unread: true, ...o });

const BILLING = ['Refactor billing module', 'Split invoice service', 'Move tax rules to config', 'Add tests for billing', 'Update billing docs', 'Migrate invoice templates', 'Add proration to upgrades', 'Add refunds API', 'Wire refunds into admin', 'Add dunning emails', 'Load-test billing', 'Update changelog'];
const NODE = ['Upgrade to Node 24', 'Fix lint warnings', 'Update CI image', 'Bump test runner', 'Rebuild lockfile'];

const deps = (o = {}) => ({
  personShown: () => '', personLabel: () => '', projectLabel: (i) => i.projectKey || 'No project',
  groupHrefOf: (g) => `#runs/g:${g.id}`, workflowLabel: (id) => (id === 'wf_default' ? 'Default' : id), gitOn: () => true, ...o,
});

/** The mockup's world. `problem`: migrate missed this morning and billing stopped at run 3 (board 3). */
function world({ problem = false, i18nPaused = false } = {}) {
  const schedules = [
    series({ id: 'sch_i18n', title: 'Translation sync', projectKey: 'lumen-docs', rule: wkRule('fr', '17:00'),
      ...(i18nPaused ? { status: 'paused', pauseReason: 'user', nextRunAt: null } : { nextRunAt: iso(L(11, 17)) }),
      lastRun: { at: iso(L(4, 17)), outcome: 'finished', durationMs: 18 * MIN, pipelineId: 'p_i18n4' } }),
    series({ id: 'sch_audit', title: 'Nightly dependency audit', projectKey: 'nimbus-crm', rule: { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-11-01', end: { type: 'never' } },
      nextRunAt: iso(L(12, 2)), lastRun: { at: iso(L(11, 2)), outcome: 'finished', durationMs: 14 * MIN, pipelineId: 'p_a11' } }),
    series({ id: 'sch_links', title: 'Weekly broken-link sweep', projectKey: 'lumen-docs', rule: wkRule('mo', '07:30'),
      nextRunAt: iso(L(14, 7, 30)), lastRun: { at: iso(L(7, 7, 30)), outcome: 'finished', durationMs: 22 * MIN, pipelineId: 'p_l7' } }),
  ];
  const tickets = [
    ticket({ id: 'tk_notes', title: 'Release notes draft', projectKey: 'lumen-docs', runAt: iso(L(11, 18)) }),
    problem
      ? ticket({ id: 'tk_migrate', title: 'Migrate settings page', projectKey: 'nimbus-web', runAt: iso(L(11, 9)), status: 'missed', failReason: 'Worca was not running.' })
      : ticket({ id: 'tk_migrate', title: 'Migrate settings page', projectKey: 'nimbus-web', runAt: iso(L(12, 9)) }),
  ];
  const bId = (k) => `tk_b${k}`;
  const billingMembers = BILLING.map((title, i) => {
    const k = i + 1;
    const ran = k <= 3;
    const state = k <= 2 ? 'done' : k === 3 ? (problem ? 'failed' : 'current') : (problem ? 'failed' : 'waiting');
    return { ticketId: bId(k), pipelineId: ran ? `p_b${k}` : null, title, state, prUrl: null, prState: null, archived: false, canPr: true, stacks: k > 1, endedAt: null, historyKey: ran ? 'nimbus-crm' : null,
      projectKey: 'nimbus-crm', workspaceId: null, projectDir: '/code/nimbus-crm', after: k === 1 ? null : k - 1, waitsFor: null,
      ...(problem ? { ticketStatus: ran ? 'fired' : 'missed' } : {}) };
  });
  for (let k = 4; k <= 12; k++) {
    tickets.push(ticket({ id: bId(k), title: BILLING[k - 1], projectKey: 'nimbus-crm', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
      status: problem ? 'missed' : 'scheduled', failReason: problem ? 'The run before it ended with an error.' : null,
      after: { kind: 'ticket', id: bId(k - 1), policy: 'done', title: BILLING[k - 2], status: k === 4 ? (problem ? 'error' : 'running') : (problem ? 'missed' : 'scheduled'), pipelineId: null,
        ...(k === 4 && !problem ? { runningSince: now - 12 * MIN } : {}) } }));
  }
  const nodeMembers = NODE.map((title, i) => ({ ticketId: `tk_n${i + 1}`, pipelineId: null, title, state: 'waiting', prUrl: null, prState: null, archived: false, canPr: false, stacks: i > 0, endedAt: null, historyKey: null,
    projectKey: 'nimbus-web', workspaceId: null, projectDir: '/code/nimbus-web', after: i === 0 ? null : i, waitsFor: null }));
  tickets.push(ticket({ id: 'tk_n1', title: NODE[0], projectKey: 'nimbus-web', runAt: iso(L(11, 23)) }));
  for (let k = 2; k <= 5; k++) {
    tickets.push(ticket({ id: `tk_n${k}`, title: NODE[k - 1], projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
      after: { kind: 'ticket', id: `tk_n${k - 1}`, policy: 'done', title: NODE[k - 2], status: 'scheduled', pipelineId: null } }));
  }
  const billing = { id: 'p:p_b1', title: BILLING[0], members: billingMembers };
  const chains = problem ? [{ id: 't:tk_n1', title: NODE[0], members: nodeMembers }] : [billing, { id: 't:tk_n1', title: NODE[0], members: nodeMembers }];
  const stoppedChains = problem ? [billing] : [];

  const starts = [];
  for (let d = 30; d <= 41; d++) {   // the audit at 02:00, Nov 30 .. Dec 11
    const day = d <= 30 ? L(d, 2, 0, 11) : L(d - 30, 2);
    const bad = d - 30 === 9;
    starts.push(start({ ticketId: `tk_a${d}`, scheduleId: 'sch_audit', title: 'Nightly dependency audit', projectKey: 'nimbus-crm', at: iso(day),
      outcome: bad ? 'error' : 'finished', durationMs: bad ? 3 * MIN : 14 * MIN }));
  }
  starts.push(start({ ticketId: 'tk_l30', scheduleId: 'sch_links', title: 'Weekly broken-link sweep', projectKey: 'lumen-docs', at: iso(L(30, 7, 30, 11)), outcome: 'finished', durationMs: 22 * MIN }));
  starts.push(start({ ticketId: 'tk_l7', scheduleId: 'sch_links', title: 'Weekly broken-link sweep', projectKey: 'lumen-docs', at: iso(L(7, 7, 30)), outcome: 'finished', durationMs: 22 * MIN }));
  starts.push(start({ ticketId: 'tk_checkout', title: 'Fix checkout rounding bug', projectKey: 'nimbus-web', at: iso(L(10, 14)), outcome: 'finished', durationMs: 31 * MIN }));
  starts.push(start({ ticketId: 'tk_eslint', title: 'Bump eslint config', projectKey: 'nimbus-web', at: iso(L(11, 11, 30)), outcome: 'finished', durationMs: 9 * MIN }));
  if (problem) starts.push(start({ ticketId: 'tk_migrate', title: 'Migrate settings page', projectKey: 'nimbus-web', at: iso(L(11, 9)), outcome: 'missed', resolved: false, pipelineId: null }));
  starts.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const problems = [];
  if (problem) {
    problems.push(notice({ id: 1, kind: 'run_error', ticketId: 'tk_b3', pipelineId: 'p_b3', title: BILLING[2], message: 'ended with an error: tests failed.', createdAt: iso(L(11, 13)) }));
    for (let k = 4; k <= 12; k++) problems.push(notice({ id: 10 + k, kind: 'missed', ticketId: bId(k), title: BILLING[k - 1], message: 'The run before it ended with an error.', createdAt: iso(L(11, 13, 1)) }));
    problems.push(notice({ id: 30, kind: 'missed', ticketId: 'tk_migrate', title: 'Migrate settings page', message: 'Worca was not running.', createdAt: iso(L(11, 16, 5)) }));
  }
  const feed = [...problems, notice({ id: 40, kind: 'completed', severity: 'info', unread: false, readAt: iso(L(11, 11, 40)), ticketId: 'tk_eslint', pipelineId: 'p_tk_eslint', title: 'Bump eslint config', message: 'completed', createdAt: iso(L(11, 11, 39)) })];
  return { schedules, tickets, chains, stoppedChains, groups: [], starts, feed, problems, defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 }, now, tz, day: null, deps: deps() };
}

const words = (rows) => rows.map((r) => [r.t1, r.t2, r.title, r.rule, r.project, r.eta]);

test('board 1: the headline, the groups, the etas, and the two rows of runs', () => {
  const m = pageModel(world());
  assert.equal(m.headline, 'Next run starts in 40 min');
  assert.equal(m.empty, false);
  assert.deepEqual(m.needs, []);
  assert.equal(m.nextAt, L(11, 17));
  assert.deepEqual(m.timed.map((g) => [g.key, g.title, g.sub]), [['today', 'Today', 'Fri, Dec 11'], ['tomorrow', 'Tomorrow', 'Sat, Dec 12'], ['2026-12-14', 'Monday', 'Dec 14']]);
  assert.deepEqual(words(m.timed[0].rows), [
    ['17:00', '', 'Translation sync', 'Every Friday', 'lumen-docs', 'in 40 min'],
    ['18:00', '', 'Release notes draft', 'Once', 'lumen-docs', 'in 1 h 40 min'],
    ['23:00', '', 'Upgrade to Node 24', 'Once', 'nimbus-web', 'in 6 h 40 min'],   // a line's timed head: no "1 of 5" (D7)
  ]);
  assert.deepEqual(words(m.timed[1].rows), [
    ['02:00', '', 'Nightly dependency audit', 'Every day', 'nimbus-crm', 'in 9 h 40 min'],
    ['09:00', '', 'Migrate settings page', 'Once', 'nimbus-web', 'in 16 h 40 min'],
  ]);
  assert.deepEqual(words(m.timed[2].rows), [['07:30', '', 'Weekly broken-link sweep', 'Every Monday', 'lumen-docs', 'in 2 days']]);
  const [sync, notes, head] = m.timed[0].rows;
  assert.deepEqual([sync.key, sync.kind, sync.series, sync.etaAt, sync.etaTone, sync.chevron], ['s:sch_i18n', 'series', true, L(11, 17), 'ink', true]);
  assert.deepEqual([notes.key, notes.kind, notes.series, notes.etaAt], ['t:tk_notes', 'once', false, L(11, 18)]);
  assert.equal(head.key, 't:tk_n1');

  // One after another: a line per row of runs, its head the run the others wait for (no heading, rule or bar).
  assert.deepEqual(m.rows.map((g) => [g.key, g.kind, Object.keys(g).sort().join()]), [
    ['p:p_b1', 'chain', 'foot,head,key,kind,ref,rows'],
    ['t:tk_n1', 'chain', 'foot,head,key,kind,ref,rows'],
  ]);
  const [billing, node] = m.rows;
  assert.deepEqual(billing.head, { title: 'Move tax rules to config', mark: 'live', text: 'running now · 12 min', tone: 'muted', since: now - 12 * MIN,
    rail: true, open: { runId: 'tk_b3', pipelineId: 'p_b3', projectDir: '/code/nimbus-crm', projectKey: 'nimbus-crm' } });
  assert.deepEqual(billing.rows.map((r) => [r.t1, r.t2, r.eta, r.etaTone]), BILLING.slice(3).map((_, i) => [i === 0 ? 'Next' : `${i + 1}${i === 1 ? 'nd' : i === 2 ? 'rd' : 'th'}`, 'in line', '', 'ink']));
  assert.equal(billing.rows[0].rule, 'After ‘Move tax rules to config’');
  assert.equal(billing.rows[1].rule, 'After ‘Add tests for billing’');
  // A row under a head is never the first of the rail: its rail joins the head's.
  assert.deepEqual(billing.rows.map((r) => r.rail), billing.rows.map((_, i) => ({ first: false, last: i === 8, next: i === 0 })));
  assert.deepEqual(billing.foot, { addEndHref: '#new/after/t:tk_b12', cancelLabel: 'Cancel the 9 that wait' });
  // A line whose first run has a start time: the clock head, and no Open run (nothing ran yet).
  assert.deepEqual(node.head, { title: 'Upgrade to Node 24', mark: 'time', text: 'today at 23:00', tone: 'muted', since: null, rail: true, open: null });
  assert.deepEqual(node.rows.map((r) => [r.t1, r.t2, r.title, r.eta]), [['Next', 'in line', 'Fix lint warnings', ''], ['2nd', 'in line', 'Update CI image', ''], ['3rd', 'in line', 'Bump test runner', ''], ['4th', 'in line', 'Rebuild lockfile', '']]);
  assert.equal(node.rows[0].rule, 'After ‘Upgrade to Node 24’');
  assert.deepEqual(node.foot, { addEndHref: '#new/after/t:tk_n5', cancelLabel: 'Cancel the 5 that wait' });
  assert.equal(m.waiting, 13);
  // Done: past starts with their outcome, newest first.
  const newest = m.done.rows.filter((r) => r.at >= L(9, 0)).map((r) => [r.t1, r.t2, r.title, r.rule, r.dot, r.eta]);
  assert.deepEqual(newest, [
    ['11:30', 'Today', 'Bump eslint config', 'Finished in 9 min', 'green', 'Open run'],
    ['02:00', 'Today', 'Nightly dependency audit', 'Finished in 14 min', 'green', 'Open run'],
    ['14:00', 'Yesterday', 'Fix checkout rounding bug', 'Finished in 31 min', 'green', 'Open run'],
    ['02:00', 'Yesterday', 'Nightly dependency audit', 'Finished in 14 min', 'green', 'Open run'],
    ['02:00', 'Wed', 'Nightly dependency audit', 'Ended with an error', 'red', 'Open run'],
  ]);
  assert.equal(m.done.more, false);
  const eslint = m.done.rows[0];
  assert.deepEqual([eslint.key, eslint.kind, eslint.chevron, eslint.open, eslint.target], ['h:tk_eslint', 'past', false, null, { runId: 'tk_eslint', pipelineId: 'p_tk_eslint', projectDir: '/code/nimbus-web' }]);
  assert.equal(m.dayView, null);
});

test('board 2: the opened billing run 4 reads When, its chip, its rule and its actions', () => {
  const m = pageModel(world());
  const run4 = m.rows[0].rows[0];
  assert.equal(run4.key, 't:tk_b4');
  assert.equal(run4.kind, 'member');
  assert.equal(run4.open.sentence, 'When run 3, ‘Move tax rules to config’, finishes');
  assert.deepEqual(run4.open.chips, ['Run 3 is running now']);
  assert.equal(run4.open.lastLine, '');
  assert.deepEqual(run4.open.rules, ['Stops if the run before it fails']);
  assert.deepEqual(run4.open.actions.map((a) => [a.act, a.label, a.tone]), [
    ['run', 'Run now', 'primary'], ['change', 'Change', 'outline'], ['after', 'Add a run after this one', 'outline'], ['cancel', 'Cancel this run', 'danger'],
  ]);
  assert.deepEqual(m.rows[0].rows[1].open.chips, ['1 run waits before it']);
  assert.deepEqual(m.rows[0].rows[2].open.chips, ['2 runs wait before it']);
  // A series opens with its sentence, three next starts, its Last run and the series actions.
  const audit = m.timed[1].rows[0];
  assert.equal(audit.open.sentence, 'Every day at 02:00');
  assert.deepEqual(audit.open.chips, ['Sat 02:00', 'Sun 02:00', 'Mon 02:00']);
  assert.equal(audit.open.lastLine, 'Today at 02:00, finished in 14 min');
  assert.deepEqual(audit.open.rules, ['Late start if Worca was off: up to 6 h', 'Skipped if the last run is still going', 'Pauses after 3 failures']);
  assert.deepEqual(audit.open.actions.map((a) => [a.act, a.label, a.tone, a.on]), [
    ['run', 'Run now', 'primary', undefined], ['skip', 'Skip next', 'outline', undefined], ['edit', 'Edit', 'outline', undefined],
    ['switch', 'On', 'switch', true], ['delete', 'Delete', 'danger', undefined],
  ]);
  assert.deepEqual(m.timed[0].rows[0].open.chips, ['Today 17:00', 'Fri, Dec 18', 'Fri, Dec 25']);
  // After a Skip next the series' next run moved: the chips and the calendar follow nextRunAt, not the bare rule.
  const sk = world();
  sk.schedules.find((s) => s.id === 'sch_audit').nextRunAt = iso(L(13, 2));
  const ms = pageModel(sk);
  assert.deepEqual(ms.timed.flatMap((g) => g.rows).find((r) => r.key === 's:sch_audit').open.chips, ['Sun 02:00', 'Mon 02:00', 'Tue 02:00']);
  assert.equal(ms.calendar.days.find((d) => d.key === '2026-12-12').will, 1);
  assert.equal(m.timed[0].rows[0].open.lastLine, 'Fri, Dec 4 at 17:00, finished in 18 min');
  // A one-off and the timed head of a row.
  const notes = m.timed[0].rows[1];
  assert.equal(notes.open.sentence, 'Once, today at 18:00');
  assert.deepEqual(notes.open.chips, ['Today 18:00']);
  assert.deepEqual(notes.open.rules, ['Late start if Worca was off: up to 6 h']);
  assert.deepEqual(notes.open.actions.map((a) => [a.act, a.label, a.tone]), [['run', 'Run now', 'primary'], ['change', 'Change time', 'outline'], ['after', 'Add a run after', 'outline'], ['cancel', 'Cancel', 'danger']]);
  const head = m.timed[0].rows[2];
  assert.deepEqual(head.open.rules, ['Late start if Worca was off: up to 6 h', 'Row stops if a run fails']);
});

test('board 3: 2 things need you; the row card and the missed card; run 4 cannot start', () => {
  const m = pageModel(world({ problem: true }));
  assert.equal(m.headline, '2 things need you');
  assert.deepEqual(m.needs.map((c) => [c.title, c.why, c.buttons.map((b) => [b.act, b.label, b.primary])]), [
    // "Cancel the 9 that wait" is the line's foot: the card does not repeat it (D9).
    ['‘Move tax rules to config’ ended with an error', '9 runs wait behind it', [['start-anyway', 'Start the next anyway', true], ['open-run', 'Open run', false]]],
    ['‘Migrate settings page’ did not start', 'Due today at 09:00. Worca was closed until 16:05.', [['run', 'Run now', true], ['cancel', 'Cancel it', false], ['reschedule', 'Reschedule', false]]],
  ]);
  // Needs you folds the stopped chain's notices (its run error and its nine missed members) into one card.
  assert.deepEqual(m.needs[0].noticeIds, ['1', ...[4, 5, 6, 7, 8, 9, 10, 11, 12].map((k) => String(10 + k))]);
  assert.deepEqual(m.needs[0].ref, { kind: 'chain', chainId: 'p:p_b1', startTicketId: 'tk_b4', waiting: 9, ticketId: 'tk_b3', pipelineId: 'p_b3',
    projectDir: '/code/nimbus-crm', projectKey: 'nimbus-crm' });
  assert.deepEqual(m.needs[1].noticeIds, ['30']);
  assert.equal(m.needs[1].ref.ticketId, 'tk_migrate');
  // The missed one-off is no longer an open row.
  assert.ok(!m.timed.flatMap((g) => g.rows).some((r) => r.key === 't:tk_migrate'));
  const billing = m.rows.find((g) => g.key === 'p:p_b1');
  // The stopped line's head: the run that ended badly, a red mark, amber words, and its Open run.
  assert.deepEqual(billing.head, { title: 'Move tax rules to config', mark: 'bad', text: 'ended with an error', tone: 'warn', since: null, rail: true,
    open: { runId: 'tk_b3', pipelineId: 'p_b3', projectDir: '/code/nimbus-crm', projectKey: 'nimbus-crm' } });
  assert.deepEqual([billing.rows[0].t1, billing.rows[0].eta, billing.rows[0].etaTone], ['Next', 'cannot start', 'warn']);
  assert.equal(billing.rows[0].rule, 'After ‘Move tax rules to config’');
  assert.deepEqual([billing.rows[1].eta, billing.rows[1].etaTone], ['', 'ink']);
  // Missed members are never open rows.
  assert.equal(billing.rows[0].open, null);
  assert.equal(billing.rows[0].chevron, false);
  // Its last run was missed: nothing can be added after it (the server refuses "was missed; nothing to wait for").
  assert.deepEqual(billing.foot, { addEndHref: null, cancelLabel: 'Cancel the 9 that wait' });
  // The missed start is amber and unread in Done.
  const missed = m.done.rows.find((r) => r.key === 'h:tk_migrate');
  assert.deepEqual([missed.rule, missed.dot, missed.unread, missed.eta, missed.target], ['Did not start', 'amber', true, '', null]);
  assert.equal(m.done.unread, 11);
  assert.equal(m.calendar.days.find((d) => d.key === '2026-12-11').bad, true);
  // A resolved missed start stays neutral: a muted dot, and no problem mark on its day.
  const w = world({ problem: true });
  w.starts.find((s) => s.ticketId === 'tk_migrate').resolved = true;
  const m2 = pageModel(w);
  assert.equal(m2.done.rows.find((r) => r.key === 'h:tk_migrate').dot, 'muted');
  assert.equal(m2.calendar.days.find((d) => d.key === '2026-12-11').bad, false);
});

test('board 3 words with Worca running: a missed card names its fail reason', () => {
  const w = world({ problem: true });
  w.tickets.find((t) => t.id === 'tk_migrate').failReason = 'The project folder is gone.';
  assert.equal(pageModel(w).needs[1].why, 'Due today at 09:00. The project folder is gone.');
  const r = w.tickets.find((t) => t.id === 'tk_migrate');
  r.resumePipelineId = 'p_old';
  assert.deepEqual(pageModel(w).needs[1].buttons.map((b) => [b.act, b.label]), [['resume', 'Resume now'], ['cancel', 'Cancel it'], ['reschedule', 'Reschedule']]);
});

test('board 4: the empty model: Nothing is scheduled yet, no Done; past starts alone keep the page empty and are listed in Done', () => {
  const m = pageModel({ schedules: [], tickets: [], chains: [], stoppedChains: [], groups: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() });
  assert.equal(m.headline, 'Nothing is scheduled yet');
  assert.equal(m.empty, true);
  assert.deepEqual([m.needs, m.done, m.timed, m.rows, m.nextAt], [[], { rows: [], unread: 0, more: false }, [], [], null]);
  assert.equal(m.calendar.days.length, 35);
  assert.ok(m.calendar.days.every((d) => !d.done && !d.bad && d.will === 0));
  // Past starts alone do not make a page: it is still empty, and Done lists them (most schedules run once).
  const w = world();
  const m2 = pageModel({ ...w, schedules: [], tickets: [], chains: [], feed: [] });
  assert.equal(m2.empty, true);
  assert.equal(m2.headline, 'Nothing is scheduled');
  assert.deepEqual(m2.done.rows.map((r) => r.key), w.starts.map((s) => `h:${s.ticketId}`));
  assert.equal(m2.done.rows[0].key, 'h:tk_eslint');
});

test('board 5: the calendar has 35 cells from Mon Nov 30; Dec 11 is today; Dec 9 has a problem mark; will marks', () => {
  const w = world({ i18nPaused: true });
  w.day = '2026-12-11';
  const m = pageModel(w);
  const cal = m.calendar;
  assert.equal(cal.title, 'December 2026');
  assert.equal(cal.days.length, 35);
  assert.deepEqual([cal.days[0].key, cal.days[0].n, cal.days[0].other], ['2026-11-30', 30, true]);
  assert.deepEqual([cal.days[34].key, cal.days[34].other], ['2027-01-03', true]);
  const day = (k) => cal.days.find((d) => d.key === k);
  assert.deepEqual(day('2026-12-11'), { key: '2026-12-11', n: 11, label: 'Dec 11, 4 starts', today: true, other: false, picked: true, done: true, bad: false, will: 2 });
  assert.deepEqual([day('2026-12-09').bad, day('2026-12-09').done, day('2026-12-09').will], [true, false, 0]);
  assert.deepEqual([day('2026-12-07').label, day('2026-12-07').done], ['Dec 7, 2 starts', true]);
  assert.deepEqual([day('2026-12-12').label, day('2026-12-12').will], ['Dec 12, 2 starts', 2]);
  assert.deepEqual([day('2026-12-13').label, day('2026-12-13').will], ['Dec 13, 1 start', 1]);
  assert.deepEqual([day('2026-12-14').will, day('2026-12-18').will], [2, 1]);   // Translation sync is paused: Fridays add none
  assert.equal(day('2026-12-10').today, false);
  // At most three will marks, however many starts a day has.
  w.tickets.push(...[9, 10, 11].map((hh) => ticket({ id: `tk_x${hh}`, title: 'X', projectKey: 'nimbus-web', runAt: iso(L(20, hh)) })));
  const d20 = pageModel(w).calendar.days.find((d) => d.key === '2026-12-20');
  assert.deepEqual([d20.label, d20.will], ['Dec 20, 4 starts', 3]);
});

test('a month that needs six weeks has 42 cells', () => {
  const w = world();
  const aug = zonedToUtc({ y: 2026, m: 8, d: 15, hh: 12, mm: 0 }, tz);   // Aug 1 2026 is a Saturday
  const m = pageModel({ ...w, now: aug, schedules: [], tickets: [], chains: [], starts: [], feed: [], problems: [] });
  assert.equal(m.calendar.title, 'August 2026');
  assert.equal(m.calendar.days.length, 42);
  assert.deepEqual([m.calendar.days[0].key, m.calendar.days[41].key], ['2026-07-27', '2026-09-06']);
});

test('a picked day lists its past starts with outcomes and its future starts; 1 start; Nothing starts on this day', () => {
  const w = world({ i18nPaused: true });
  w.day = '2026-12-11';
  const m = pageModel(w);
  assert.deepEqual([m.dayView.title, m.dayView.sub], ['Fri, Dec 11', '4 starts']);
  assert.deepEqual(m.dayView.rows.map((r) => [r.kind, r.t1, r.t2, r.title, r.rule, r.eta]), [
    ['past', '02:00', '', 'Nightly dependency audit', 'Finished in 14 min', 'Open run'],
    ['past', '11:30', '', 'Bump eslint config', 'Finished in 9 min', 'Open run'],
    ['once', '18:00', '', 'Release notes draft', 'Once', 'in 1 h 40 min'],
    ['once', '23:00', '', 'Upgrade to Node 24', 'Once', 'in 6 h 40 min'],
  ]);
  assert.deepEqual([m.timed, m.rows, m.done], [[], [], { rows: [], unread: 0, more: false }], 'a picked day lists that day only');
  w.day = '2026-12-13';
  const sun = pageModel(w);
  assert.deepEqual([sun.dayView.title, sun.dayView.sub], ['Sun, Dec 13', '1 start']);
  assert.deepEqual(sun.dayView.rows.map((r) => [r.key, r.t1, r.title, r.eta]), [[`s:sch_audit@${L(13, 2)}`, '02:00', 'Nightly dependency audit', '']]);
  w.day = '2026-12-12';   // tomorrow: its starts carry no eta
  assert.deepEqual(pageModel(w).dayView.rows.map((r) => [r.t1, r.title, r.eta, r.etaAt]), [['02:00', 'Nightly dependency audit', '', null], ['09:00', 'Migrate settings page', '', null]]);
  w.day = '2026-11-15';
  assert.deepEqual([pageModel(w).dayView.sub, pageModel(w).dayView.rows], ['Nothing starts on this day', []]);
});

test('Done keeps the newest doneLimit, newest first, and says when more wait; unread rows come from their carried notices; a note row for a notice no start carries', () => {
  const w = world();
  const starts = Array.from({ length: 25 }, (_, i) => start({ ticketId: `tk_e${i}`, title: `Run ${i}`, projectKey: 'nimbus-web', at: iso(L(11, 15, 0) - i * 30 * MIN), outcome: 'finished', durationMs: MIN }));
  const feed = [
    notice({ id: 7, kind: 'run_error', ticketId: 'tk_e1', pipelineId: 'p_tk_e1', title: 'Run 1', message: 'ended with an error: x.', createdAt: iso(L(11, 14, 40)) }),
    notice({ id: 8, kind: 'pr_auto', ticketId: 'tk_gone', pipelineId: 'p_gone', projectDir: '/code/nimbus-web', title: 'Fix login', message: 'could not open the pull request', createdAt: iso(L(11, 15, 10)) }),
    notice({ id: 9, kind: 'skipped', severity: 'info', unread: false, ticketId: 'tk_none', title: 'Nightly', message: 'skipped', createdAt: iso(L(11, 15, 5)), resolvedAt: null }),
  ];
  const m = pageModel({ ...w, starts, feed, problems: feed.filter((n) => n.severity === 'problem'), doneLimit: 20 });
  assert.equal(m.done.rows.length, 20);
  assert.equal(m.done.more, true);
  const at = m.done.rows.map((r) => r.at);
  assert.deepEqual(at, [...at].sort((a, b) => b - a));
  assert.equal(m.done.rows[0].key, 'n:8');
  assert.equal(m.done.rows[1].key, 'n:9');
  assert.equal(m.done.rows.at(-1).key, 'h:tk_e17');   // e0..e17 (18 starts) + 2 notes are the newest 20
  const e1 = m.done.rows.find((r) => r.key === 'h:tk_e1');
  assert.equal(e1.unread, true);
  assert.equal(m.done.rows.find((r) => r.key === 'h:tk_e2').unread, false);
  assert.ok(!m.done.rows.some((r) => r.key === 'n:7'));   // carried by its start
  const note = m.done.rows[0];
  assert.deepEqual([note.kind, note.t1, note.t2, note.title, note.rule, note.dot, note.unread, note.eta, note.target], ['note', '15:10', 'Today', 'Fix login', 'could not open the pull request', 'amber', true, 'Open run', { runId: 'tk_gone', pipelineId: 'p_gone', projectDir: '/code/nimbus-web' }]);
  const skip = m.done.rows[1];
  assert.deepEqual([skip.dot, skip.unread, skip.eta, skip.target], ['muted', false, '', null]);
  assert.equal(m.done.unread, 2);
  assert.deepEqual(m.needs.map((c) => c.key), ['n:8', 'n:7']);   // Needs you: newest first
  // A page is 40 unless the view asks for more: all 27 fit, and nothing more waits.
  const all = pageModel({ ...w, starts, feed, problems: [] }).done;
  assert.deepEqual([all.rows.length, all.more, all.rows.at(-1).key], [27, false, 'h:tk_e24']);
  // 45 past starts: the newest 40, then all of them once the view asks for 80.
  const many = Array.from({ length: 45 }, (_, i) => start({ ticketId: `tk_m${String(i).padStart(2, '0')}`, title: `Run ${i}`, projectKey: 'nimbus-web', at: iso(L(11, 15, 0) - i * 30 * MIN), outcome: 'finished', durationMs: MIN }));
  const p1 = pageModel({ ...w, starts: many, feed: [], problems: [] }).done;
  assert.deepEqual([p1.rows.length, p1.more, p1.rows[0].key, p1.rows.at(-1).key], [40, true, 'h:tk_m00', 'h:tk_m39']);
  const p2 = pageModel({ ...w, starts: many, feed: [], problems: [], doneLimit: 80 }).done;
  assert.deepEqual([p2.rows.length, p2.more, p2.rows.at(-1).key], [45, false, 'h:tk_m44']);
  // A resolved note is muted whatever its kind.
  feed[1].resolvedAt = iso(now);
  assert.equal(pageModel({ ...w, starts, feed, problems: [] }).done.rows[0].dot, 'muted');
  // An older start than six days reads its date, not a weekday it shares with this week.
  const old = pageModel({ ...w, starts: [start({ ticketId: 'tk_old', title: 'Old', projectKey: 'x', at: iso(L(1, 9)), outcome: 'finished', durationMs: MIN })], feed: [], problems: [] });
  assert.equal(old.done.rows[0].t2, 'Dec 1');
});

const SEQ = () => ({
  id: 'g_seq', kind: 'sequence', title: 'Billing rework', projectKey: 'nimbus-crm', planning: null, state: 'working', stop: null,
  members: [
    { position: 1, title: 'S one', pipelineId: 'p_s1', ticketId: 'tk_s1', status: 'done', pr: null, ticket: null, after: null, adhoc: false },
    { position: 2, title: 'S two', pipelineId: 'p_s2', ticketId: 'tk_s2', status: 'running', pr: null, ticket: null, after: null, adhoc: false },
    { position: 3, title: 'S three', pipelineId: null, ticketId: 'tk_s3', status: null, pr: null, ticket: { id: 'tk_s3', status: 'scheduled', runAt: null, after: true, held: false }, after: 1, adhoc: false },
    { position: 4, title: 'S four', pipelineId: null, ticketId: 'tk_s4', status: null, pr: null, ticket: { id: 'tk_s4', status: 'scheduled', runAt: null, after: true, held: false }, after: 2, adhoc: false },
  ],
});
const seqTickets = () => [3, 4].map((k) => ticket({ id: `tk_s${k}`, title: `S ${k === 3 ? 'three' : 'four'}`, projectKey: 'nimbus-crm', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
  after: { kind: 'ticket', id: `tk_s${k - 1}`, policy: 'hold', title: 'prev', status: 'running', pipelineId: null } }));
const seqChain = () => ({ id: 'p:p_s1', title: 'S one', members: ['S one', 'S two', 'S three', 'S four'].map((title, i) => ({
  ticketId: `tk_s${i + 1}`, pipelineId: i < 2 ? `p_s${i + 1}` : null, title, state: i === 0 ? 'done' : i === 1 ? 'current' : 'waiting', projectKey: 'nimbus-crm', workspaceId: null, projectDir: '/code/nimbus-crm', after: i ? i : null, waitsFor: null })) });

test('a sequence member is never drawn as a plain row and opens with no actions', () => {
  const w = world();
  const live = SEQ();
  live.members[1].runningSince = now - MIN;
  const m = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], chains: [...w.chains, seqChain()], groups: [live, { id: 'g_done', kind: 'sequence', state: 'done', members: [] }, { id: 'g_user', kind: 'user', members: [] }] });
  const all = [...m.timed.flatMap((g) => g.rows), ...m.rows.flatMap((g) => g.rows)];
  assert.deepEqual(all.filter((r) => /tk_s/.test(r.key)).map((r) => r.key), ['t:tk_s3', 't:tk_s4']);
  assert.equal(m.rows.filter((g) => g.kind === 'chain').length, 2);
  const seq = m.rows.find((g) => g.kind === 'sequence');
  // Board 3: the head is the member the others wait for, its time from its run clock; Open run reaches it by the
  // sequence's project key (a sequence names no folder).
  assert.deepEqual([seq.key, seq.head], ['seq:g_seq', { title: 'S two', mark: 'live', text: 'running now · 1 min', tone: 'muted', since: now - MIN, rail: true,
    open: { runId: 'tk_s2', pipelineId: 'p_s2', projectDir: null, projectKey: 'nimbus-crm' } }]);
  assert.deepEqual(seq.rows.map((r) => [r.t1, r.t2, r.rule, r.eta, r.rail.first]), [['Next', 'in line', 'After ‘S two’', '', false], ['2nd', 'in line', 'After ‘S three’', '', false]]);
  assert.deepEqual(seq.rows[0].open.actions, []);
  assert.deepEqual(seq.rows[0].open.rules, ['Waits for its run sequence']);
  assert.equal(seq.rows[0].open.sentence, 'When run 2, ‘S two’, finishes');
  // No "Add a run at the end" on a run sequence (D8): no route appends a member to one.
  assert.deepEqual(seq.foot, { addEndHref: null, cancelLabel: 'Cancel the 2 that wait' });
  assert.equal(m.waiting, 15);
  // Board 1's "After ‘Defragment: store’ · worca": a card names its project from its ticket's folder (a sequence group
  // carries only its key, which reads as no name); a member with no ticket on the page falls back to the group.
  const named = deps({ projectLabel: (i) => (i.projectDir ? `dir:${i.projectDir}` : `key:${i.projectKey}`) });
  const mp = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], chains: [...w.chains, seqChain()], groups: [live], deps: named });
  assert.deepEqual(mp.rows.find((g) => g.kind === 'sequence').rows.map((r) => r.project), ['dir:/code/nimbus-crm', 'dir:/code/nimbus-crm']);
  const mk = pageModel({ ...w, tickets: w.tickets, chains: w.chains, groups: [live], deps: named });
  assert.deepEqual(mk.rows.find((g) => g.kind === 'sequence').rows.map((r) => r.project), ['key:nimbus-crm', 'key:nimbus-crm']);
  // Only the sequence's waiting runs: the headline counts them when nothing has a start time.
  const only = pageModel({ ...w, schedules: [], tickets: seqTickets(), chains: [], groups: [live] });
  assert.deepEqual([only.waiting, only.headline, only.empty], [2, '2 runs wait their turn', false]);
  // A stopped sequence with no notice still gets its Needs you card, with the run-sequence verbs.
  const stopped = { ...SEQ(), state: 'stopped', stop: { position: 2, title: 'S two', reason: 'failed', waiting: 2, alsoSkips: ['S three'] } };
  stopped.members[1].status = 'error';
  const m2 = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], groups: [stopped] });
  const card = m2.needs.find((c) => c.ref.kind === 'sequence');
  // Board 6: start the next anyway and open the run that ended; the cancel is the line's foot.
  assert.deepEqual([card.title, card.why, card.buttons.map((b) => [b.act, b.label, b.primary]), card.noticeIds], [
    '‘S two’ ended with an error', '2 runs wait behind it', [['start-anyway', 'Start the next anyway', true], ['open-run', 'Open run', false]], []]);
  assert.deepEqual(card.ref, { kind: 'sequence', sequenceId: 'g_seq', href: '#runs/g:g_seq', waiting: 2, ticketId: 'tk_s2', pipelineId: 'p_s2', projectDir: null, projectKey: 'nimbus-crm' });
  const seq2 = m2.rows.find((g) => g.kind === 'sequence');
  assert.deepEqual([seq2.head.mark, seq2.head.text, seq2.head.tone, seq2.head.open.pipelineId], ['bad', 'ended with an error', 'warn', 'p_s2']);
  assert.deepEqual(seq2.rows.map((r) => [r.eta, r.etaTone]), [['cannot start', 'warn'], ['', 'ink']]);
  assert.deepEqual(seq2.foot, { addEndHref: null, cancelLabel: 'Cancel the 2 that wait' });
  // A stopped (not failed) run reads so on its head and its card.
  const halted = { ...stopped, stop: { ...stopped.stop, reason: 'stopped' }, members: stopped.members.map((x, i) => (i === 1 ? { ...x, status: 'stopped' } : x)) };
  const mh = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], groups: [halted] });
  assert.deepEqual([mh.needs.find((c) => c.ref.kind === 'sequence').title, mh.rows.find((g) => g.kind === 'sequence').head.text], ['‘S two’ was stopped', 'was stopped']);
  // A growth stop reads its notice's words, and folds the notices of its runs; it opens on its group page, not its run.
  const grow = { ...stopped, stop: { position: 1, title: 'S one', reason: 'no-plans', waiting: 3, alsoSkips: [] } };
  const n = notice({ id: 50, kind: 'sequence_stopped', pipelineId: 'p_s1', title: 'Billing rework', message: 'The planning run left no plans.', createdAt: iso(L(11, 12)) });
  const m3 = pageModel({ ...w, groups: [grow], problems: [n], feed: [n] });
  const c3 = m3.needs.find((c) => c.ref.kind === 'sequence');
  assert.deepEqual([c3.title, c3.why, c3.noticeIds, c3.buttons.map((b) => [b.act, b.label])],
    ['‘S one’ stopped', 'The planning run left no plans.', ['50'], [['start-anyway', 'Start the next anyway'], ['open', 'Open']]]);
  assert.deepEqual(m3.rows.find((g) => g.kind === 'sequence').foot, { addEndHref: null, cancelLabel: 'Cancel the 3 that wait' });
  // A planning run that left no plans, alone: Open (the group page) when one is known; else no stop card, and its
  // notice is a plain card with a Dismiss.
  const bare = { ...grow, members: [SEQ().members[0]], stop: { ...grow.stop, waiting: 0 } };
  assert.deepEqual(pageModel({ ...w, groups: [bare], problems: [n], feed: [n] }).needs.find((c) => c.ref.kind === 'sequence').buttons.map((b) => [b.act, b.label, b.primary]), [['open', 'Open', false]]);
  const noPage = pageModel({ ...w, groups: [bare], problems: [n], feed: [n], deps: deps({ groupHrefOf: () => null }) });
  assert.equal(noPage.needs.some((c) => c.ref.kind === 'sequence'), false);
  assert.deepEqual(noPage.needs.find((c) => c.key === 'n:50').buttons.map((b) => b.act), ['dismiss']);
  assert.equal(noPage.needs.find((c) => c.key === 'n:50').ref.kind, 'notice');
});

test('board 2: a run sequence whose planning run is still working draws no line; the page is empty and Done shows the plan running', () => {
  const plan = { id: 'g_plan', kind: 'sequence', title: 'Plan: Schedule memory defragment runs', projectKey: 'worca', planning: null, state: 'working', stop: null,
    members: [{ position: 1, title: 'Plan: Schedule memory defragment runs', pipelineId: 'p_plan', ticketId: 'tk_plan', status: 'running', plans: true, runningSince: now - 3 * MIN, pr: null, ticket: null, after: null, adhoc: false }] };
  const started = start({ ticketId: 'tk_plan', title: 'Plan: Schedule memory defragment runs', projectKey: 'worca', at: iso(now - 3 * MIN), outcome: 'running', durationMs: null, pipelineId: 'p_plan' });
  const m = pageModel({ schedules: [], tickets: [], chains: [], stoppedChains: [], groups: [plan], starts: [started], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() });
  assert.deepEqual([m.rows, m.waiting, m.empty, m.headline], [[], 0, true, 'Nothing is scheduled']);
  assert.deepEqual(m.done.rows.map((r) => [r.title, r.rule]), [['Plan: Schedule memory defragment runs', 'Running now']]);
});

test('boards 4 and 7: one run waits its turn; twelve wait, every one drawn, Next to 12th', () => {
  const line = (n) => {
    const members = [{ position: 1, title: 'Line groundwork', pipelineId: 'p_g1', ticketId: 'tk_g1', status: 'running', runningSince: now - 48 * MIN, pr: null, ticket: null, after: null, adhoc: false },
      ...Array.from({ length: n }, (_, i) => ({ position: i + 2, title: `Step ${i + 1}`, pipelineId: null, ticketId: `tk_g${i + 2}`, status: null, pr: null,
        ticket: { id: `tk_g${i + 2}`, status: 'scheduled', runAt: null, after: true, held: false }, after: i + 1, adhoc: false }))];
    return { id: 'g_line', kind: 'sequence', title: 'Line', projectKey: 'worca', planning: null, state: 'working', stop: null, members };
  };
  const base = { schedules: [], tickets: [], chains: [], stoppedChains: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() };
  const one = pageModel({ ...base, groups: [line(1)] });
  assert.deepEqual([one.headline, one.rows[0].rows.map((r) => [r.t1, r.rail]), one.rows[0].foot.cancelLabel],
    ['1 run waits its turn', [['Next', { first: false, last: true, next: true }]], 'Cancel the 1 that waits']);
  const twelve = pageModel({ ...base, groups: [line(12)] });
  const g = twelve.rows[0];
  assert.equal(twelve.headline, '12 runs wait their turn');
  assert.deepEqual([g.head.text, g.rows.length, g.rows.map((r) => r.t1)],
    ['running now · 48 min', 12, ['Next', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th']]);
  assert.deepEqual([g.rows[11].rule, g.rows[11].rail, g.foot.cancelLabel], ['After ‘Step 11’', { first: false, last: true, next: false }, 'Cancel the 12 that wait']);
});

test('board 5: a line whose first run has a start time: the clock head, the At a time row without a count, Next run starts in 7 h', () => {
  const at = now + 7 * 60 * MIN;   // 23:20 today
  const mem = (k, o) => ({ ticketId: `tk_c${k}`, pipelineId: null, title: ['Nightly cleanup', 'Rebuild the search index', 'Warm the caches'][k - 1], state: 'waiting', projectKey: 'worca',
    workspaceId: null, projectDir: '/code/worca', after: k > 1 ? k - 1 : null, waitsFor: null, historyKey: null, ...o });
  const chain = { id: 't:tk_c1', title: 'Nightly cleanup', members: [mem(1), mem(2), mem(3)] };
  const tickets = [ticket({ id: 'tk_c1', title: 'Nightly cleanup', projectKey: 'worca', runAt: iso(at) }),
    ...[2, 3].map((k) => ticket({ id: `tk_c${k}`, title: mem(k).title, projectKey: 'worca', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
      after: { kind: 'ticket', id: `tk_c${k - 1}`, policy: 'done', title: mem(k - 1).title, status: 'scheduled', pipelineId: null } }))];
  const m = pageModel({ schedules: [], tickets, chains: [chain], stoppedChains: [], groups: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() });
  assert.equal(m.headline, 'Next run starts in 7 h');
  assert.deepEqual(m.timed[0].rows.map((r) => [r.key, r.t1, r.t2]), [['t:tk_c1', '23:20', '']]);
  const g = m.rows[0];
  assert.deepEqual(g.head, { title: 'Nightly cleanup', mark: 'time', text: 'today at 23:20', tone: 'muted', since: null, rail: true, open: null });
  assert.deepEqual(g.rows.map((r) => [r.t1, r.title, r.rule]), [['Next', 'Rebuild the search index', 'After ‘Nightly cleanup’'], ['2nd', 'Warm the caches', 'After ‘Rebuild the search index’']]);
  // A head ticket that fires between two loads reads "starting now", and its Open run follows the starting run.
  tickets[0].status = 'firing';
  const f = pageModel({ schedules: [], tickets, chains: [chain], stoppedChains: [], groups: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() });
  assert.deepEqual([f.rows[0].head.mark, f.rows[0].head.text, f.rows[0].head.open], ['live', 'starting now', { runId: 'tk_c1', pipelineId: null, projectDir: '/code/worca', projectKey: 'worca' }]);
});

test('line heads: interrupted, paused and starting runs; a line with no run before it has no head', () => {
  const lone = (after) => ticket({ id: 'tk_w', title: 'Add tests', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, after: { kind: 'pipeline', id: 'p_x', policy: 'done', title: 'Fix', pipelineId: 'p_x', ...after } });
  const head = (after) => pageModel({ ...world(), tickets: [lone(after)] }).rows.find((g) => g.key === 'wait:tk_w').head;
  assert.deepEqual([head({ status: 'interrupted' }).mark, head({ status: 'interrupted' }).text, head({ status: 'interrupted' }).tone], ['wait', 'interrupted, waits for a Resume', 'warn']);
  assert.deepEqual([head({ status: 'paused', runningSince: now - MIN }).text, head({ status: 'paused' }).tone, head({ status: 'paused' }).since], ['paused', 'warn', null]);
  assert.deepEqual([head({ status: 'firing', pipelineId: null }).mark, head({ status: 'firing', pipelineId: null }).text], ['live', 'starting now']);
  assert.deepEqual([head({ status: 'done' }).mark, head({ status: 'done' }).text], ['done', 'finished']);
  // A missed run before it: it did not start, and there is no run to open.
  assert.deepEqual([head({ status: 'missed', pipelineId: null }).text, head({ status: 'missed', pipelineId: null }).open], ['did not start', null]);
  // A run before it that was stopped: the opened card's chip says what the head says.
  const chip = (after) => pageModel({ ...world(), tickets: [lone(after)] }).rows.find((g) => g.key === 'wait:tk_w').rows[0].open.chips;
  assert.deepEqual([head({ status: 'stopped' }).text, chip({ status: 'stopped' })], ['was stopped', ['‘Fix’ was stopped']]);
  assert.deepEqual([head({ status: 'error' }).text, chip({ status: 'error' })], ['ended with an error', ['‘Fix’ ended with an error']]);
  // A plain chain whose first waiting run waits for nothing and has no start time: no head; its rail starts at its dot.
  const mem = (k) => ({ ticketId: `tk_o${k}`, pipelineId: null, title: `O ${k}`, state: 'waiting', ticketStatus: 'scheduled', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null });
  const g = pageModel({ ...world(), tickets: [], chains: [{ id: 't:tk_o1', title: 'O 1', members: [mem(1), mem(2)] }] }).rows.find((x) => x.key === 't:tk_o1');
  assert.deepEqual([g.head, g.rows.map((r) => [r.t1, r.rule, r.rail.first])], [null, [['Next', 'Once', true], ['2nd', 'After ‘O 1’', false]]]);
});

test('the empty state: a lone stopped line keeps the page out of it (its Needs you card)', () => {
  const mem = (k, o) => ({ ticketId: `tk_z${k}`, pipelineId: null, title: `Z ${k}`, state: 'failed', ticketStatus: 'missed', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  // Run 1 ended with an error and run 2 was canceled after it: no waiting card, no foot, so no line; the card stays.
  const chain = { id: 't:tk_z1', title: 'Z 1', members: [mem(1, { pipelineId: 'p_z1', ticketStatus: 'fired' }), mem(2, { ticketStatus: 'canceled' })] };
  const m = pageModel({ schedules: [], tickets: [], chains: [], stoppedChains: [chain], groups: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps() });
  assert.deepEqual([m.rows, m.empty, m.needs.map((c) => [c.title, c.why, c.buttons.map((b) => [b.act, b.primary])])],
    [[], false, [['‘Z 1’ ended with an error', '', [['open-run', true]]]]]);
});

test('a sequence_stopped notice opens its group page, never its run (plan 04 C10); no group, no Open', () => {
  const w = world();
  const n = notice({ id: 60, kind: 'sequence_stopped', ticketId: 'tk_s2', pipelineId: 'p_s2', title: 'Billing rework', message: '“S two” failed.', createdAt: iso(L(11, 12)) });
  // The group is known but no longer stopped (retried): the notice is a card of its own.
  const known = pageModel({ ...w, groups: [SEQ()], problems: [n], feed: [n] });
  const card = known.needs.find((c) => c.key === 'n:60');
  assert.deepEqual(card.buttons.map((b) => b.act), ['open', 'dismiss']);
  assert.equal(card.ref.href, '#runs/g:g_seq');
  const row = known.done.rows.find((r) => r.key === 'n:60');
  assert.deepEqual([row.eta, row.target], ['Open', { href: '#runs/g:g_seq' }]);
  // Its group is gone: Dismiss only, and a static Done row.
  const gone = pageModel({ ...w, groups: [], problems: [n], feed: [n] });
  assert.deepEqual(gone.needs.find((c) => c.key === 'n:60').buttons.map((b) => b.act), ['dismiss']);
  assert.deepEqual(['eta', 'target'].map((k) => gone.done.rows.find((r) => r.key === 'n:60')[k]), ['', null]);
  // Another kind on the same run keeps Open run.
  const f = { ...n, id: 61, kind: 'failed', message: 'could not start: x.' };
  assert.deepEqual(pageModel({ ...w, groups: [SEQ()], problems: [f], feed: [f] }).needs.find((c) => c.key === 'n:61').buttons.map((b) => b.act), ['dismiss', 'open-run']);
});

test('a lone after-run ticket is a wait group with Cancel the 1 that waits', () => {
  const w = world();
  const lone = ticket({ id: 'tk_w', title: 'Add tests', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT,
    after: { kind: 'pipeline', id: 'p_x', policy: 'any', title: 'Fix flaky checkout test', status: 'running', pipelineId: 'p_x', runningSince: now - 5 * MIN } });
  const m = pageModel({ ...w, tickets: [...w.tickets, lone] });
  const g = m.rows.find((x) => x.kind === 'wait');
  // The run it waits for heads the line, with its running time.
  assert.deepEqual([g.key, g.head, g.rows.length], ['wait:tk_w', { title: 'Fix flaky checkout test', mark: 'live', text: 'running now · 5 min', tone: 'muted', since: now - 5 * MIN,
    rail: true, open: { runId: null, pipelineId: 'p_x', projectDir: '/code/nimbus-web', projectKey: 'nimbus-web' } }, 1]);
  assert.deepEqual([g.rows[0].key, g.rows[0].t1, g.rows[0].t2, g.rows[0].title, g.rows[0].rule, g.rows[0].eta, g.rows[0].rail],
    ['t:tk_w', 'Next', 'in line', 'Add tests', 'After ‘Fix flaky checkout test’', '', { first: false, last: true, next: true }]);
  // A run before it made by a ticket opens by that ticket (its runId).
  const byTicket = { ...lone, id: 'tk_v', after: { kind: 'ticket', id: 'tk_y', policy: 'done', title: 'Y', status: 'running', pipelineId: 'p_y' } };
  assert.deepEqual(pageModel({ ...w, tickets: [...w.tickets, byTicket] }).rows.find((x) => x.key === 'wait:tk_v').head.open,
    { runId: 'tk_y', pipelineId: 'p_y', projectDir: '/code/nimbus-web', projectKey: 'nimbus-web' });
  assert.equal(g.rows[0].open.sentence, 'When ‘Fix flaky checkout test’ ends');
  assert.deepEqual(g.rows[0].open.rules, ['Starts even if the run before it fails']);
  assert.deepEqual(g.foot, { addEndHref: '#new/after/t:tk_w', cancelLabel: 'Cancel the 1 that waits' });
  // A lone run sequence member (its group not loaded yet) offers no bulk cancel: the server refuses a member's cancel (Δ6).
  const held = ticket({ id: 'tk_h', title: 'Held', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 'tk_x', policy: 'hold', title: 'X', status: 'running', pipelineId: null } });
  const mh = pageModel({ ...w, tickets: [...w.tickets, held] }).rows.find((x) => x.key === 'wait:tk_h');
  assert.deepEqual([mh.foot, mh.rows[0].open.actions], [null, []]);
  // A firing one-off offers nothing and reads "starting now".
  w.tickets.find((t) => t.id === 'tk_notes').status = 'firing';
  const firing = pageModel(w).timed[0].rows.find((r) => r.key === 't:tk_notes');
  assert.deepEqual([firing.eta, firing.open.actions], ['starting now', []]);
});

test('paused and ended series sit in Paused', () => {
  const w = world({ i18nPaused: true });
  w.schedules.push(series({ id: 'sch_bad', title: 'Audit images', projectKey: 'nimbus-web', rule: wkRule('tu', '04:00'), status: 'paused', pauseReason: 'failure_streak', maxFailures: 3, nextRunAt: null }));
  w.schedules.push(series({ id: 'sch_end', title: 'Old cleanup', projectKey: 'nimbus-web', rule: wkRule('we', '05:00'), status: 'ended', nextRunAt: null }));
  const m = pageModel(w);
  const paused = m.timed.at(-1);
  assert.deepEqual([paused.key, paused.title, paused.sub], ['paused', 'Paused', '']);
  assert.deepEqual(paused.rows.map((r) => [r.t1, r.title, r.rule, r.eta, r.etaTone, r.etaAt]), [
    ['Off', 'Audit images', 'Every Tuesday at 04:00', 'paused after 3 failures', 'muted', null],
    ['Off', 'Old cleanup', 'Every Wednesday at 05:00', 'ended', 'muted', null],
    ['Off', 'Translation sync', 'Every Friday at 17:00', 'paused by you', 'muted', null],
  ]);
  assert.equal(m.headline, 'Next run starts in 1 h 40 min');
  const sync = paused.rows[2];
  assert.deepEqual(sync.open.chips, ['Paused, no next start']);
  assert.deepEqual(sync.open.actions.map((a) => [a.act, a.label, a.on]), [['run', 'Run now', undefined], ['edit', 'Edit', undefined], ['switch', 'Off', false], ['delete', 'Delete', undefined]]);
  assert.deepEqual(paused.rows[1].open.actions.map((a) => a.act), ['delete']);
});

test('details: the kept rows and labels; no branch rows with Git off; Created by only when shown', () => {
  const w = world();
  const t = ticket({ id: 'tk_d', title: 'Docs', projectKey: 'nimbus-web', runAt: iso(L(12, 10)), sourceFromPrevious: false, createdBy: 'ada@x', updatedBy: 'bo@x',
    summary: summary({ prompt: 'Write the docs.', featureBranch: 'docs/x', guardrailsId: 'normal', pr: { open: 'draft' }, extras: 2 }), presetId: 'rp_1', presetName: 'Fast', ifMissed: 'run', graceMin: 45, ownerPid: 42 });
  const chained = ticket({ id: 'tk_c', title: 'After docs', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
    after: { kind: 'ticket', id: 'tk_d', policy: 'any', title: 'Docs', status: 'scheduled', pipelineId: null }, summary: summary({ sameAsSource: true }) });
  const find = (m, key) => [...m.timed.flatMap((g) => g.rows), ...m.rows.flatMap((g) => g.rows)].find((r) => r.key === key);
  const m = pageModel({ ...w, tickets: [...w.tickets, t, chained], deps: deps({ personShown: (v) => v }) });
  assert.deepEqual(find(m, 't:tk_d').open.details, [
    ['Task', 'Write the docs.'], ['Workflow', 'Default'], ['Project', 'nimbus-web'], ['Created by', 'ada@x'], ['Changed by', 'bo@x'],
    ['Feature branch', 'docs/x'], ['Guardrails', 'normal'], ['Preset', 'Fast (read when the run starts)'], ['Pull request', 'Create a draft PR'],
    ['Extra files', '2'], ['If Worca is not running', 'Start it late, at most 45 min'], ['Held by', 'a waiting terminal (worca --wait), which starts the run'],
  ]);
  assert.deepEqual(find(m, 't:tk_c').open.details, [
    ['Task', 'Do the task.'], ['Workflow', 'Default'], ['Project', 'nimbus-web'], ['Created by', 'ada@x'], ['After', 'Docs · scheduled'], ['If it fails', 'Start anyway'],
    ['Source branch', 'the run before it'], ['Feature branch', 'none (commits onto the source branch)'],
  ]);
  const off = pageModel({ ...w, tickets: [...w.tickets, t, chained], deps: deps({ gitOn: () => false }) });
  assert.deepEqual(find(off, 't:tk_c').open.details.map(([k]) => k), ['Task', 'Workflow', 'Project', 'After', 'If it fails']);
  assert.ok(!find(off, 't:tk_d').open.details.some(([k]) => k === 'Created by' || k === 'Feature branch'));
  const audit = find(off, 's:sch_audit');
  assert.deepEqual(audit.open.details.slice(-4), [['If Worca is not running', 'Start it late, at most 6 h'], ['If the previous run is still going', 'Skip this one'], ['Pause after failures in a row', '3'], ['Runs so far', '5']]);
});

// ── review cycle 1 ──────────────────────────────────────────────────────────────────────────────────────────────

const every15 = (o = {}) => series({ id: 'sch_q', title: 'Quarter-hour check', projectKey: 'nimbus-web', nextRunAt: iso(L(11, 16, 30)),
  rule: { freq: 'daily', interval: 1, step: { minutes: 15, from: '00:00', to: '23:45' }, tz, anchor: '2026-11-01', end: { type: 'never' } }, ...o });

test('a sub-daily series: the calendar counts every day of the grid; a repaint between loads costs little', () => {
  const w = world();
  const m = pageModel({ ...w, schedules: [every15()] });
  const day = (k) => m.calendar.days.find((d) => d.key === k);
  // 96 starts on every day of the grid after today (the old 500-step cap ended them after five days).
  assert.equal(day('2026-12-20').label, 'Dec 20, 96 starts');
  assert.equal(day('2027-01-03').label, 'Jan 3, 96 starts', 'the last cell of the grid');
  assert.equal(day('2027-01-03').will, 3);
  assert.equal(pageModel({ ...w, schedules: [every15()], day: '2027-01-03' }).dayView.sub, '96 starts');
  // The starts are worked out once per load (per schedule object): ten such series repaint in well under the old cost.
  const ten = Array.from({ length: 10 }, (_, i) => every15({ id: `sch_q${i}` }));
  pageModel({ ...w, schedules: ten });
  const t = process.cpuUsage();
  pageModel({ ...w, schedules: ten });
  const used = process.cpuUsage(t);
  assert.ok((used.user + used.system) / 1000 < 150, `a repaint took ${(used.user + used.system) / 1000} ms of CPU`);
});

test('a row of runs that is all done is not drawn and does not keep the page out of its empty state', () => {
  const done = { id: 'p:p_d1', title: 'D 1', members: [1, 2, 3].map((k) => ({ ticketId: k > 1 ? `tk_d${k}` : null, pipelineId: `p_d${k}`, title: `D ${k}`, state: 'done',
    projectKey: 'nimbus-web', workspaceId: null, projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, prUrl: 'https://github.com/a/b/pull/1', prState: 'OPEN' })) };
  const w = world();
  const m = pageModel({ ...w, chains: [...w.chains, done] });
  assert.equal(m.rows.some((g) => g.key === 'p:p_d1'), false);
  const only = pageModel({ ...w, schedules: [], tickets: [], chains: [done], starts: [], feed: [], problems: [] });
  assert.equal(only.empty, true);
  assert.equal(only.headline, 'Nothing is scheduled yet');
  // A row whose last run is still going stays: it can take a run at its end.
  const going = { ...done, id: 'p:p_g1', members: done.members.map((x, i) => (i === 2 ? { ...x, state: 'current' } : x)) };
  const g = pageModel({ ...w, chains: [going] }).rows.find((x) => x.key === 'p:p_g1');
  assert.deepEqual([g.rows, g.head.title, g.head.text, g.head.rail, g.foot], [[], 'D 3', 'running now', false, { addEndHref: '#new/after/p_d3', cancelLabel: null }]);
});

test('Start run N anyway is offered only when the run before N ran', () => {
  // Run 1 was a ticket that was canceled (never ran): runs 2 and 3 were missed after it.
  const mem = (k, o) => ({ ticketId: `tk_x${k}`, pipelineId: null, title: `X ${k}`, state: 'failed', ticketStatus: 'missed', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const chain = { id: 't:tk_x1', title: 'X 1', members: [mem(1, { ticketStatus: 'canceled' }), mem(2), mem(3)] };
  const w = world();
  const m = pageModel({ ...w, stoppedChains: [chain] });
  const card = m.needs.find((c) => c.key === 'stop:t:tk_x1');
  // Nothing can start and no run ended: the card cancels the two that wait (as the line's foot does), never Dismiss.
  assert.deepEqual([card.title, card.why, card.buttons.map((b) => b.act)], ['‘X 1’ was canceled', '2 runs wait behind it', ['cancel-waiting']]);
  assert.equal(card.ref.startTicketId, null);
  const g = m.rows.find((x) => x.key === 't:tk_x1');
  assert.deepEqual([g.head.mark, g.head.text, g.head.open, g.foot.cancelLabel], ['bad', 'did not start', null, 'Cancel the 2 that wait']);
  // Run 1 ran and ended badly: the next run can start anyway, and the run that ended opens.
  const ran = { ...chain, members: [mem(1, { pipelineId: 'p_x1', ticketStatus: 'fired' }), mem(2), mem(3)] };
  const c2 = pageModel({ ...w, stoppedChains: [ran] }).needs.find((c) => c.key === 'stop:t:tk_x1');
  assert.deepEqual([c2.title, c2.buttons.map((b) => [b.label, b.primary])], ['‘X 1’ ended with an error', [['Start the next anyway', true], ['Open run', false]]]);
  // A missed first run (it waited on nothing in the row) can always start: it is the stopped run itself.
  const first = { ...chain, members: [mem(1), mem(2), mem(3)] };
  const c3 = pageModel({ ...w, stoppedChains: [first] }).needs.find((c) => c.key === 'stop:t:tk_x1');
  assert.deepEqual([c3.title, c3.buttons.map((b) => b.label), c3.ref.pipelineId], ['‘X 1’ could not start', ['Start it anyway'], null]);
});

test('details: the source branch (Git only) and a mock run', () => {
  const w = world();
  const t = ticket({ id: 'tk_m', title: 'Mocked', projectKey: 'nimbus-web', runAt: iso(L(12, 10)), summary: summary({ sourceBranch: 'main', mock: true }) });
  const find = (m) => m.timed.flatMap((g) => g.rows).find((r) => r.key === 't:tk_m').open.details;
  const on = find(pageModel({ ...w, tickets: [...w.tickets, t] }));
  assert.deepEqual(on.filter(([k]) => k === 'Source branch' || k === 'Mock run'), [['Source branch', 'main'], ['Mock run', 'Yes, no model is called']]);
  const off = find(pageModel({ ...w, tickets: [...w.tickets, t], deps: deps({ gitOn: () => false }) }));
  assert.deepEqual(off.filter(([k]) => k === 'Source branch' || k === 'Mock run'), [['Mock run', 'Yes, no model is called']]);
  // No branch named, not a mock: neither row.
  const plain = find(pageModel({ ...w, tickets: [...w.tickets, { ...t, summary: summary() }] }));
  assert.equal(plain.some(([k]) => k === 'Source branch' || k === 'Mock run'), false);
});

test('model guards over the server\'s real shapes: series tickets, sequences, carried notices', () => {
  const w = world();
  // GET /api/schedules lists a series' next occurrence as a ticket too: the series row is its only row.
  const occ = ticket({ id: 'tk_occ', scheduleId: 'sch_audit', title: 'Nightly dependency audit', projectKey: 'nimbus-crm', runAt: iso(L(12, 2)) });
  const m1 = pageModel({ ...w, tickets: [...w.tickets, occ] });
  const keys = m1.timed.flatMap((g) => g.rows).map((r) => r.key);
  assert.equal(keys.includes('t:tk_occ'), false);
  assert.equal(keys.filter((k) => k === 's:sch_audit').length, 1);
  // A stopped plain chain over a live sequence's members is the sequence's: no chain group, no chain card.
  const stoppedSeq = { id: 'p:p_s1', title: 'S one', members: seqChain().members.map((x, i) => (i > 1 ? { ...x, state: 'failed', ticketStatus: 'missed' } : x)) };
  const m2 = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], stoppedChains: [stoppedSeq], groups: [SEQ()] });
  assert.equal(m2.rows.some((g) => g.key === 'p:p_s1'), false);
  assert.equal(m2.needs.some((c) => c.key === 'stop:p:p_s1'), false);
  // A finished sequence draws no group.
  const doneSeq = { ...SEQ(), id: 'g_fin', state: 'done', members: SEQ().members.map((x) => ({ ...x, status: 'done', pipelineId: x.pipelineId || `p_${x.ticketId}`, ticket: null })) };
  assert.equal(pageModel({ ...w, groups: [doneSeq] }).rows.some((g) => g.key === 'seq:g_fin'), false);
  // A stopped sequence folds a notice that names only a member's ticket.
  const stopped = { ...SEQ(), state: 'stopped', stop: { position: 2, title: 'S two', reason: 'failed', waiting: 2, alsoSkips: [] } };
  stopped.members[1].status = 'error';
  const n = notice({ id: 70, kind: 'missed', ticketId: 'tk_s3', title: 'S three', message: 'was missed', createdAt: iso(L(11, 12)) });
  const m3 = pageModel({ ...w, tickets: [...w.tickets, ...seqTickets()], groups: [stopped], problems: [n], feed: [n] });
  assert.deepEqual(m3.needs.find((c) => c.key === 'stop:seq:g_seq').noticeIds, ['70']);
  assert.equal(m3.needs.some((c) => c.key === 'n:70'), false);
  // A notice on a start's ticket whose kind the start does not carry stays a row of its own in Done.
  const own = notice({ id: 71, kind: 'paused', severity: 'info', ticketId: 'tk_eslint', title: 'Bump eslint config', message: 'paused', createdAt: iso(L(11, 11, 45)) });
  const e = pageModel({ ...w, feed: [...w.feed, own] }).done.rows;
  assert.ok(e.some((r) => r.key === 'n:71'), e.map((r) => r.key).join(','));
  assert.equal(e.some((r) => r.key === 'n:40'), false, 'a carried kind is not');
});

// ── runs wait in line, review cycle 1 ────────────────────────────────────────────────────────────────────────────
const bare = (o = {}) => ({ schedules: [], tickets: [], chains: [], stoppedChains: [], groups: [], starts: [], feed: [], problems: [], defaults: {}, now, tz, day: null, deps: deps(), ...o });
const kTicket = (id, status, o = {}) => ({ id, status, runAt: null, after: true, held: false, ...o });
const kMember = (position, o = {}) => ({ position, title: `K ${['one', 'two', 'three', 'four'][position - 1]}`, pipelineId: null, ticketId: `tk_k${position}`,
  status: null, pr: null, ticket: null, after: null, adhoc: false, ...o });
const kSeq = (members, o = {}) => ({ id: 'g_k', kind: 'sequence', title: 'K', projectKey: 'worca', planning: null, state: 'working', stop: null, members, ...o });

test('a run sequence after a skip: a skipped member is no card, the run that works heads the line, and the counts agree', () => {
  // "Start the next anyway" skipped K one (its run ended with an error) and K two (its ticket canceled); K three runs.
  const members = [
    kMember(1, { pipelineId: 'p_k1', status: 'error', skipped: true }),
    kMember(2, { ticket: kTicket('tk_k2', 'canceled'), skipped: true }),
    kMember(3, { pipelineId: 'p_k3', status: 'running', runningSince: now - 4 * MIN }),
    kMember(4, { ticket: kTicket('tk_k4', 'scheduled'), after: 3 }),
  ];
  // An older server sends no `skipped`: a member whose ticket was canceled and that never ran is still no card.
  for (const ms of [members, members.map(({ skipped, ...x }) => x)]) {
    const m = pageModel(bare({ groups: [kSeq(ms)] }));
    const line = m.rows[0];
    assert.deepEqual([line.head.title, line.head.mark, line.head.text, line.head.open.pipelineId], ['K three', 'live', 'running now · 4 min', 'p_k3']);
    assert.deepEqual(line.rows.map((r) => [r.key, r.t1, r.rule]), [['t:tk_k4', 'Next', 'After ‘K three’']]);
    assert.deepEqual([m.waiting, m.headline, line.foot.cancelLabel], [1, '1 run waits its turn', 'Cancel the 1 that waits']);
  }
  // The tick before K three fires: it and K four are the cards; the skipped runs head nothing and name no card's run before.
  const soon = pageModel(bare({ groups: [kSeq(members.map((x) => (x.position === 3 ? kMember(3, { ticket: kTicket('tk_k3', 'scheduled') }) : x)))] })).rows[0];
  assert.deepEqual([soon.head, soon.rows.map((r) => [r.key, r.t1, r.rule])], [null, [['t:tk_k3', 'Next', 'Once'], ['t:tk_k4', '2nd', 'After ‘K three’']]]);
  // A stop at a run that could not start (its ticket failed, no run): that run heads the line, the runs behind it wait.
  const stuck = kSeq([
    kMember(1, { pipelineId: 'p_k1', status: 'done' }),
    kMember(2, { ticket: kTicket('tk_k2', 'failed'), after: 1 }),
    kMember(3, { ticket: kTicket('tk_k3', 'scheduled', { held: true }), after: 2 }),
    kMember(4, { ticket: kTicket('tk_k4', 'scheduled', { held: true }), after: 3 }),
  ], { state: 'stopped', stop: { position: 2, title: 'K two', reason: 'not-started', waiting: 2, alsoSkips: [] } });
  const ms = pageModel(bare({ groups: [stuck] }));
  const sl = ms.rows[0];
  assert.deepEqual([sl.head.title, sl.head.mark, sl.head.text, sl.head.open], ['K two', 'bad', 'did not start', null]);
  assert.deepEqual(sl.rows.map((r) => [r.key, r.t1, r.rule, r.eta]), [['t:tk_k3', 'Next', 'After ‘K two’', 'cannot start'], ['t:tk_k4', '2nd', 'After ‘K three’', '']]);
  assert.deepEqual([ms.needs[0].title, ms.needs[0].why, ms.waiting], ['‘K two’ could not start', '2 runs wait behind it', 2]);
  // A member skipped by an earlier Skip is never the next run "Start the next anyway" offers.
  const passed = kSeq([...stuck.members.slice(0, 2), kMember(3, { ticket: kTicket('tk_k3', 'canceled'), skipped: true }), kMember(4, { ticket: kTicket('tk_k4', 'canceled'), skipped: true })],
    { state: 'stopped', stop: { position: 2, title: 'K two', reason: 'not-started', waiting: 0, alsoSkips: [] } });
  assert.deepEqual(pageModel(bare({ groups: [passed] })).needs[0].buttons.map((b) => b.act), ['open']);
  // An older server sends no `skipped`: their tickets were canceled before they made a run, which says the same.
  const older = { ...passed, members: passed.members.map(({ skipped, ...x }) => x) };
  assert.deepEqual(pageModel(bare({ groups: [older] })).needs[0].buttons.map((b) => b.act), ['open']);
  assert.deepEqual(ms.needs[0].buttons.map((b) => b.act), ['start-anyway', 'open']);
});

test('a run sequence a month on: a member whose ticket was purged is no card, skipped or not', () => {
  // purgeScheduler deletes canceled and failed tickets after 30 days: run-groups then sends `ticket: null`, and
  // `skipped: true` on a skipped member. K two was skipped; K three runs; K four waits for it.
  const members = [
    kMember(1, { pipelineId: 'p_k1', status: 'done' }),
    kMember(2, { skipped: true }),
    kMember(3, { pipelineId: 'p_k3', status: 'running', runningSince: now - 4 * MIN }),
    kMember(4, { ticket: kTicket('tk_k4', 'scheduled'), after: 3 }),
  ];
  const m = pageModel(bare({ groups: [kSeq(members)] }));
  const line = m.rows[0];
  assert.deepEqual([line.head.title, line.head.mark, line.head.text], ['K three', 'live', 'running now · 4 min']);
  assert.deepEqual(line.rows.map((r) => [r.key, r.t1, r.rule]), [['t:tk_k4', 'Next', 'After ‘K three’']]);
  assert.deepEqual([m.waiting, m.headline, line.foot.cancelLabel], [1, '1 run waits its turn', 'Cancel the 1 that waits']);
  // Stopped at K three's error: K three heads the line, K four cannot start, and the counts agree.
  const stopped = kSeq([...members.slice(0, 2), kMember(3, { pipelineId: 'p_k3', status: 'error' }),
    kMember(4, { ticket: kTicket('tk_k4', 'scheduled', { held: true }), after: 3 })],
  { state: 'stopped', stop: { position: 3, title: 'K three', reason: 'failed', waiting: 1, alsoSkips: [] } });
  const s = pageModel(bare({ groups: [stopped] }));
  assert.deepEqual([s.rows[0].head.title, s.rows[0].head.text], ['K three', 'ended with an error']);
  assert.deepEqual(s.rows[0].rows.map((r) => [r.key, r.t1, r.eta]), [['t:tk_k4', 'Next', 'cannot start']]);
  assert.deepEqual([s.waiting, s.rows[0].foot.cancelLabel, s.needs[0].why], [1, 'Cancel the 1 that waits', '1 run waits behind it']);
  // A run that could not start and was never skipped, its failed ticket purged: it heads the line, it is no card.
  const stuck = kSeq([
    kMember(1, { pipelineId: 'p_k1', status: 'done' }),
    kMember(2, {}),
    kMember(3, { ticket: kTicket('tk_k3', 'scheduled', { held: true }), after: 2 }),
    kMember(4, { ticket: kTicket('tk_k4', 'scheduled', { held: true }), after: 3 }),
  ], { state: 'stopped', stop: { position: 2, title: 'K two', reason: 'not-started', waiting: 2, alsoSkips: [] } });
  const k = pageModel(bare({ groups: [stuck] }));
  assert.deepEqual([k.rows[0].head.title, k.rows[0].head.mark, k.rows[0].head.text], ['K two', 'bad', 'did not start']);
  assert.deepEqual(k.rows[0].rows.map((r) => [r.key, r.t1, r.rule, r.eta]), [['t:tk_k3', 'Next', 'After ‘K two’', 'cannot start'], ['t:tk_k4', '2nd', 'After ‘K three’', '']]);
  assert.deepEqual([k.waiting, k.rows[0].foot.cancelLabel], [2, 'Cancel the 2 that wait']);
  assert.deepEqual(k.needs[0].buttons.map((b) => b.act), ['start-anyway', 'open']);
});

test('an opened sequence card whose run before it was stopped: its chip says so, as the line head does', () => {
  const stopped = kSeq([
    kMember(1, { pipelineId: 'p_k1', status: 'done' }),
    kMember(2, { pipelineId: 'p_k2', status: 'stopped' }),
    kMember(3, { ticket: kTicket('tk_k3', 'scheduled', { held: true }), after: 2 }),
  ], { state: 'stopped', stop: { position: 2, title: 'K two', reason: 'stopped', waiting: 1, alsoSkips: [] } });
  const m = pageModel(bare({ groups: [stopped] }));
  assert.equal(m.rows[0].head.text, 'was stopped');
  assert.deepEqual(m.rows[0].rows[0].open.chips, ['Run 2 was stopped']);
  // One that ended with an error keeps its words.
  stopped.members[1].status = 'error';
  assert.deepEqual(pageModel(bare({ groups: [stopped] })).rows[0].rows[0].open.chips, ['Run 2 ended with an error']);
});

test('a stopped chain whose run was stopped: its Needs you card and its head both say so', () => {
  const w = world({ problem: true });
  w.stoppedChains[0].members[2].runStatus = 'stopped';
  w.tickets.find((t) => t.id === 'tk_b4').after.status = 'stopped';
  const m = pageModel(w);
  assert.equal(m.needs[0].title, '‘Move tax rules to config’ was stopped');
  assert.equal(m.rows.find((g) => g.key === 'p:p_b1').head.text, 'was stopped');
  // The first waiting ticket cut from the capped ticket list: the head reads the run's own status from its member.
  const cut = pageModel({ ...w, tickets: w.tickets.filter((t) => t.id !== 'tk_b4') });
  assert.equal(cut.rows.find((g) => g.key === 'p:p_b1').head.text, 'was stopped');
  // A run that ended with an error keeps its words.
  w.stoppedChains[0].members[2].runStatus = 'error';
  assert.equal(pageModel({ ...w, tickets: w.tickets.filter((t) => t.id !== 'tk_b4') }).needs[0].title, '‘Move tax rules to config’ ended with an error');
});

test('a chain whose runs have all started: its last run heads the line with its own status and run clock', () => {
  const mem = (k, o) => ({ ticketId: k > 1 ? `tk_e${k}` : null, pipelineId: `p_e${k}`, title: `E ${k}`, state: 'done', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, historyKey: 'nimbus-web', ...o });
  const head = (o) => {
    const g = pageModel(bare({ chains: [{ id: 'p:p_e1', title: 'E 1', members: [mem(1), mem(2, { state: 'current', ...o })] }] })).rows[0];
    assert.deepEqual([g.rows, g.foot.addEndHref], [[], '#new/after/p_e2']);
    return g.head;
  };
  assert.deepEqual(head({ runStatus: 'running', runningSince: now - 7 * MIN }), { title: 'E 2', mark: 'live', text: 'running now · 7 min', tone: 'muted', since: now - 7 * MIN,
    rail: false, open: { runId: 'tk_e2', pipelineId: 'p_e2', projectDir: '/code/nimbus-web', projectKey: 'nimbus-web' } });
  // runChains reads a parked run as current: its own status says paused (no halo, no minutes).
  assert.deepEqual(['mark', 'text', 'tone', 'since'].map((k) => head({ runStatus: 'paused' })[k]), ['wait', 'paused', 'warn', null]);
  assert.deepEqual(['mark', 'text'].map((k) => head({ runStatus: 'interrupted' })[k]), ['wait', 'interrupted, waits for a Resume']);
});

test('a chain whose first run waits for a run outside it (#1096): that run heads the line, with its minutes and its Open run', () => {
  const mem = (k) => ({ ticketId: `tk_r${k}`, pipelineId: null, title: `R ${k}`, state: 'waiting', ticketStatus: 'scheduled', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: k === 1 ? { title: 'Freeform chat' } : null });
  const tickets = [
    ticket({ id: 'tk_r1', title: 'R 1', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT,
      after: { kind: 'ticket', id: 'tk_out', policy: 'done', title: 'Freeform chat', status: 'running', pipelineId: 'p_out', runningSince: now - 5 * MIN } }),
    ticket({ id: 'tk_r2', title: 'R 2', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
      after: { kind: 'ticket', id: 'tk_r1', policy: 'done', title: 'R 1', status: 'scheduled', pipelineId: null } }),
  ];
  const g = pageModel(bare({ tickets, chains: [{ id: 't:tk_r1', title: 'R 1', members: [mem(1), mem(2)] }] })).rows[0];
  assert.deepEqual(g.head, { title: 'Freeform chat', mark: 'live', text: 'running now · 5 min', tone: 'muted', since: now - 5 * MIN, rail: true,
    open: { runId: 'tk_out', pipelineId: 'p_out', projectDir: '/code/nimbus-web', projectKey: 'nimbus-web' } });
  assert.deepEqual(g.rows.map((r) => [r.t1, r.rule, r.rail.first]), [['Next', 'After ‘Freeform chat’', false], ['2nd', 'After ‘R 1’', false]]);
});

test('a waiting card whose ticket fires reads "starting now" and offers nothing', () => {
  const mem = (k, o) => ({ ticketId: `tk_f${k}`, pipelineId: null, title: `F ${k}`, state: 'waiting', projectKey: 'nimbus-web', workspaceId: null,
    projectDir: '/code/nimbus-web', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const tickets = [ticket({ id: 'tk_f2', title: 'F 2', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, sourceFromPrevious: true, status: 'firing',
    after: { kind: 'pipeline', id: 'p_f1', policy: 'done', title: 'F 1', status: 'done', pipelineId: 'p_f1' } })];
  const g = pageModel(bare({ tickets, chains: [{ id: 'p:p_f1', title: 'F 1', members: [mem(1, { ticketId: null, pipelineId: 'p_f1', state: 'done' }), mem(2, { ticketStatus: 'firing' })] }] })).rows[0];
  assert.deepEqual([g.head.text, g.rows.map((r) => [r.t1, r.eta, r.etaTone]), g.rows[0].open.actions], ['finished', [['Next', 'starting now', 'ink']], []]);
});

test('a run sequence whose first waiting run has a start time: the clock heads the line and that run is no card (deviation 3)', () => {
  const at = now + 2 * 60 * MIN;   // 18:20 today
  const tickets = [ticket({ id: 'tk_k1', title: 'K one', projectKey: 'worca', runAt: iso(at) })];
  const members = [kMember(1, { ticket: kTicket('tk_k1', 'scheduled', { runAt: iso(at), after: false }) }), kMember(2, { ticket: kTicket('tk_k2', 'scheduled'), after: 1 })];
  const m = pageModel(bare({ tickets, groups: [kSeq(members)] }));
  const g = m.rows[0];
  assert.deepEqual(g.head, { title: 'K one', mark: 'time', text: 'today at 18:20', tone: 'muted', since: null, rail: true, open: null });
  assert.deepEqual(g.rows.map((r) => [r.key, r.t1, r.rule, r.rail.first]), [['t:tk_k2', 'Next', 'After ‘K one’', false]]);
  // The foot cancels every ticket that waits, the timed one too (the request is unchanged).
  assert.deepEqual(g.foot, { addEndHref: null, cancelLabel: 'Cancel the 2 that wait' });
  // A sequence ticket is never an At a time row of its own.
  assert.equal(m.timed.flatMap((x) => x.rows).some((r) => r.key === 't:tk_k1'), false);
});

// ── memory defragment rows ───────────────────────────────────────────────────────────────────────────────────────
const allRows = (m) => [...m.timed.flatMap((g) => g.rows), ...m.rows.flatMap((g) => g.rows), ...m.done.rows];
const DEFRAG = (scope) => summary({ workflowId: 'wf_memory_defrag', memoryScope: scope, prompt: 'Defragment global memory.' });

test('a defragment series and a defragment one-off carry their scope words; every other row carries none', () => {
  const w = world();
  const s = series({ id: 'sch_def', title: 'Memory defragment (global)', projectKey: 'nimbus-web', rule: wkRule('mo', '09:00'), nextRunAt: iso(L(14, 9)),
    summary: DEFRAG('global') });
  const t = ticket({ id: 'tk_def', title: 'Memory defragment: nimbus-web', projectKey: 'nimbus-web', runAt: iso(L(12, 10)), summary: DEFRAG('project') });
  const m = pageModel({ ...w, schedules: [...w.schedules, s], tickets: [...w.tickets, t], deps: deps() });
  const rows = allRows(m);
  assert.equal(rows.find((r) => r.key === 's:sch_def').defrag, 'Defragments global memory');
  assert.equal(rows.find((r) => r.key === 't:tk_def').defrag, "Defragments this project's memory");
  const others = rows.filter((r) => r.key !== 's:sch_def' && r.key !== 't:tk_def');
  assert.ok(others.length > 5, 'the world has rows');
  assert.deepEqual([...new Set(others.map((r) => r.defrag))], [''], 'no other row says it');
});

test('Details of a global defragment name the scope and its host project right after the workflow', () => {
  const w = world();
  const t = ticket({ id: 'tk_dg', title: 'Memory defragment (global)', projectKey: 'nimbus-web', runAt: iso(L(12, 10)), summary: DEFRAG('global') });
  const m = pageModel({ ...w, tickets: [...w.tickets, t], deps: deps({ workflowLabel: (id) => (id === 'wf_memory_defrag' ? 'Memory defragment' : id) }) });
  const details = allRows(m).find((r) => r.key === 't:tk_dg').open.details;
  const at = details.findIndex(([k]) => k === 'Workflow');
  assert.deepEqual(details.slice(at, at + 3), [['Workflow', 'Memory defragment'], ['Memory scope', 'Global (runs on nimbus-web)'], ['Project', 'nimbus-web']]);
  const p = pageModel({ ...w, tickets: [...w.tickets, { ...t, summary: DEFRAG('project') }], deps: deps() });
  assert.deepEqual(allRows(p).find((r) => r.key === 't:tk_dg').open.details.find(([k]) => k === 'Memory scope'), ['Memory scope', 'This project']);
});

// ── PR 1923 review fixes, Task 1: Needs you holds what a person can act on (findings 4, 5) ──────────────────────
const DAY = 86_400_000;
const sMember = (id, o = {}) => ({ ticketId: `tk_${id}`, pipelineId: null, title: id, state: 'failed', ticketStatus: 'missed', projectKey: 'nimbus-web',
  workspaceId: null, projectDir: '/code/nimbus-web', after: null, waitsFor: null, ...o });

test('a stopped line whose run never ran offers Cancel the N that wait, never Dismiss', () => {
  // A ran (a run, no ticket), B was canceled before it made a run, C was missed after B.
  const chain = { id: 'p:p_A', title: 'A', members: [sMember('A', { ticketId: null, pipelineId: 'p_A', state: 'done', ticketStatus: null }),
    sMember('B', { ticketStatus: 'canceled', after: 1 }), sMember('C', { after: 2 })] };
  const n = notice({ id: 80, kind: 'missed', ticketId: 'tk_C', title: 'C', message: 'The run before it did not start.', createdAt: iso(L(11, 15)) });
  const card = (problems) => pageModel(bare({ stoppedChains: [chain], problems, feed: problems })).needs.filter((c) => c.key.startsWith('stop:'));
  const [c] = card([n]);
  assert.equal(card([n]).length, 1);
  assert.deepEqual([c.title, c.why, c.buttons.map((b) => [b.act, b.label]), c.ref.waiting, c.noticeIds],
    ['‘B’ was canceled', '1 run waits behind it', [['cancel-waiting', 'Cancel the 1 that waits']], 1, ['80']]);
  assert.deepEqual([c.ref.kind, c.ref.chainId], ['chain', 'p:p_A']);
  // C's notice resolved: the same card, with no notice of its own.
  const [r] = card([{ ...n, resolvedAt: iso(L(11, 16)) }]);
  assert.deepEqual([r.title, r.why, r.buttons.map((b) => [b.act, b.label]), r.ref.waiting, r.noticeIds],
    ['‘B’ was canceled', '1 run waits behind it', [['cancel-waiting', 'Cancel the 1 that waits']], 1, []]);
});

test('a stop with nothing to press draws no card; its notice is a card with a Dismiss', () => {
  // X 1 was canceled; X 2, missed after it, belongs to a finished run sequence (the server refuses every verb on it).
  const chain = { id: 't:tk_X1', title: 'X1', members: [sMember('X1', { ticketStatus: 'canceled' }), sMember('X2', { after: 1 })] };
  const t2 = ticket({ id: 'tk_X2', title: 'X2', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, status: 'missed', failReason: 'The run before it did not start.',
    after: { kind: 'ticket', id: 'tk_X1', policy: 'hold', title: 'X1', status: 'canceled', pipelineId: null } });
  const seq = { id: 'g_fin', kind: 'sequence', title: 'Fin', projectKey: 'nimbus-web', state: 'done', stop: null,
    members: [{ position: 1, title: 'X2', ticketId: 'tk_X2', pipelineId: null, status: null, ticket: { id: 'tk_X2', status: 'missed' } }] };
  const at = (createdAt) => {
    const n = notice({ id: 81, kind: 'missed', ticketId: 'tk_X2', title: 'X2', message: 'The run before it did not start.', createdAt });
    return pageModel(bare({ tickets: [t2], stoppedChains: [chain], groups: [seq], problems: [n], feed: [n] }));
  };
  const m = at(iso(L(11, 15)));
  assert.equal(m.needs.some((c) => c.key.startsWith('stop:')), false);
  const c = m.needs.find((x) => x.key === 'n:81');
  assert.ok(c, m.needs.map((x) => x.key).join(','));
  assert.equal(c.title, '‘X2’ did not start');
  assert.equal(c.ref.kind, 'notice');
  assert.equal(c.buttons[c.buttons.length - 1].act, 'dismiss');
  assert.deepEqual(c.buttons.map((b) => b.act), ['open', 'dismiss']);
  assert.equal(c.ref.href, '#runs/g:g_fin');
  for (const act of ['run', 'resume', 'cancel', 'reschedule']) assert.equal(c.buttons.some((b) => b.act === act), false, act);
  // Eight days on it is no card any more.
  assert.equal(at(iso(now - 8 * DAY)).needs.some((x) => x.key === 'n:81'), false);
});

test('a stopped run sequence with nothing to open offers Cancel the N that wait', () => {
  const stopped = { ...SEQ(), state: 'stopped', stop: { position: 2, title: 'S two', reason: 'failed', waiting: 2, alsoSkips: ['S three', 'S four'] } };
  stopped.members[1] = { ...stopped.members[1], pipelineId: null, status: null, ticket: { id: 'tk_s2', status: 'canceled' } };
  const m = pageModel(bare({ tickets: seqTickets(), groups: [stopped], deps: deps({ groupHrefOf: () => null }) }));
  const card = m.needs.find((c) => c.key === 'stop:seq:g_seq');
  assert.deepEqual(card.buttons.map((b) => [b.act, b.label]), [['cancel-waiting', 'Cancel the 2 that wait']]);
  assert.deepEqual([card.ref.kind, card.ref.sequenceId, card.ref.waiting, card.noticeIds], ['sequence', 'g_seq', 2, []]);
});

/** Four notices: a series' miss, a run's error, a one-off still missed, a paused series' pause. */
function fourNotices(created) {
  const rule = { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end: { type: 'never' } };
  const schedules = [
    series({ id: 'sch_m', title: 'Daily M', projectKey: 'nimbus-web', rule, nextRunAt: iso(L(12, 2)) }),
    series({ id: 'sch_p', title: 'Daily P', projectKey: 'nimbus-web', rule, status: 'paused', pauseReason: 'failure_streak', nextRunAt: null }),
  ];
  const once = ticket({ id: 'tk_once', title: 'Once O', projectKey: 'nimbus-web', runAt: iso(L(11, 9)), status: 'missed', failReason: 'Worca was not running.' });
  const ns = [
    notice({ id: 91, kind: 'missed', scheduleId: 'sch_m', title: 'Daily M', message: 'was due at 2026-12-11T00:00:00.000Z. Worca was not running.', createdAt: created.m }),
    notice({ id: 92, kind: 'run_error', ticketId: 'tk_gone', pipelineId: 'p_gone', title: 'Run E', message: 'ended with an error: x.', createdAt: created.e }),
    notice({ id: 93, kind: 'missed', ticketId: 'tk_once', title: 'Once O', message: 'Worca was not running.', createdAt: created.o }),
    notice({ id: 94, kind: 'paused', scheduleId: 'sch_p', title: 'Daily P', message: 'paused after 3 failures.', createdAt: created.p }),
  ];
  return bare({ schedules, tickets: [once], problems: ns, feed: ns });
}

test('a report older than 7 days is no card; a run still missed and a series still paused are', () => {
  const old = iso(now - 8 * DAY);
  const m = pageModel(fourNotices({ m: old, e: old, o: old, p: old }));
  assert.deepEqual(m.needs.map((c) => c.key).sort(), ['n:93', 'n:94']);
  const done = m.done.rows.map((r) => r.key);
  assert.ok(done.includes('n:91') && done.includes('n:92'), done.join(','));
  // Seven days to the millisecond: still a card, each of them.
  const edge = iso(now - 7 * DAY);
  assert.deepEqual(pageModel(fourNotices({ m: edge, e: edge, o: edge, p: edge })).needs.map((c) => c.key).sort(), ['n:91', 'n:92', 'n:93', 'n:94']);
  // A notice whose time cannot be read counts as old (only in the problems list: a feed row needs its time, Done reads it).
  const unread = fourNotices({ m: 'never', e: old, o: old, p: old });
  unread.feed = unread.feed.filter((n) => n.id !== 91);
  assert.deepEqual(pageModel(unread).needs.map((c) => c.key).sort(), ['n:93', 'n:94']);
});

test('dismissAll lists the notices of every card with a Dismiss, from two cards', () => {
  const m = pageModel(fourNotices({ p: iso(L(11, 16)), e: iso(L(11, 15)), o: iso(L(11, 14)), m: iso(L(11, 13)) }));
  assert.deepEqual(m.needs.map((c) => c.key), ['n:94', 'n:92', 'n:93', 'n:91']);
  assert.deepEqual(m.dismissAll, { noticeIds: ['94', '92', '91'] });
  // One dismissable card (beside the one-off's, which has none): no Dismiss all.
  const one = fourNotices({ p: iso(L(11, 16)), e: iso(L(11, 15)), o: iso(L(11, 14)), m: iso(L(11, 13)) });
  one.problems = one.problems.filter((n) => n.id === 93 || n.id === 94);
  assert.equal(pageModel(one).dismissAll, null);
});

// ── PR 1923 review fixes, Task 2: true times and true runs (findings 1, 6, 7) ───────────────────────────────────
test('a notice\'s instants read as local time in Needs you and in Done', () => {
  const w = world();
  const n = notice({ id: 95, kind: 'missed', scheduleId: 'sch_audit', title: 'Nightly dependency audit', createdAt: iso(L(11, 10, 50)),
    message: 'missed 3 slots, up to 2026-12-11T08:45:00.000Z, while Worca was not running. Only the slot due at 2026-12-11T08:00:00.000Z starts now, late.' });
  const m = pageModel({ ...w, problems: [n], feed: [...w.feed, n] });
  const card = m.needs.find((c) => c.key === 'n:95');
  assert.equal(card.why, 'missed 3 slots, up to 10:45 today, while Worca was not running. Only the slot due at 10:00 today starts now, late.');
  const row = m.done.rows.find((r) => r.key === 'n:95');
  assert.equal(row.rule, card.why);
  for (const text of [card.why, row.rule]) assert.doesNotMatch(text, /T08:/);
});

test('a series that ends after N runs lists only the starts it has left', () => {
  const rule = (end) => ({ freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end });
  const one = (end) => {
    const s = series({ id: 'sch_n', title: 'Five nights', projectKey: 'nimbus-web', rule: rule(end), runsCount: 4, nextRunAt: iso(L(12, 2)) });
    const m = pageModel(bare({ schedules: [s] }));
    return { m, chips: m.timed.flatMap((g) => g.rows).find((r) => r.key === 's:sch_n').open.chips, will: (k) => m.calendar.days.find((d) => d.key === k).will };
  };
  const capped = one({ type: 'count', count: 5 });
  assert.deepEqual(capped.chips, ['Sat 02:00']);
  assert.equal(capped.will('2026-12-12'), 1);
  assert.deepEqual(capped.m.calendar.days.filter((d) => d.will > 0).map((d) => d.key), ['2026-12-12']);
  assert.equal(pageModel(bare({ schedules: [series({ id: 'sch_n', title: 'Five nights', projectKey: 'nimbus-web', rule: rule({ type: 'count', count: 5 }), runsCount: 4, nextRunAt: iso(L(12, 2)) })], day: '2026-12-13' })).dayView.sub,
    'Nothing starts on this day');
  // No end: the next three, and a mark on every day from Dec 12 on.
  const open = one({ type: 'never' });
  assert.deepEqual(open.chips, ['Sat 02:00', 'Sun 02:00', 'Mon 02:00']);
  const days = open.m.calendar.days.filter((d) => d.key >= '2026-12-12');
  assert.ok(days.length > 20 && days.every((d) => d.will === 1), days.filter((d) => d.will !== 1).map((d) => d.key).join(','));
  // Every run used: nothing is listed. A count that is not a whole number caps nothing.
  assert.deepEqual(pageModel(bare({ schedules: [series({ id: 'sch_n', title: 'F', projectKey: 'nimbus-web', rule: rule({ type: 'count', count: 4 }), runsCount: 4, nextRunAt: iso(L(12, 2)) })] }))
    .timed.flatMap((g) => g.rows).find((r) => r.key === 's:sch_n').open.chips, []);
  assert.deepEqual(one({ type: 'count', count: 'x' }).chips, ['Sat 02:00', 'Sun 02:00', 'Mon 02:00']);
});

test('in a fork, a run that runs is the head and never a card', () => {
  // R ran; A (after R) was canceled; B (after R) runs; C waits after B.
  const chain = { id: 'p:p_R', title: 'R', members: [
    sMember('R', { ticketId: null, pipelineId: 'p_R', state: 'done', ticketStatus: null, historyKey: 'nimbus-web' }),
    sMember('A', { ticketStatus: 'canceled', after: 1 }),
    sMember('B', { pipelineId: 'p_B', state: 'current', ticketStatus: 'fired', runStatus: 'running', after: 1, historyKey: 'nimbus-web' }),
    sMember('C', { state: 'waiting', ticketStatus: 'scheduled', after: 3 })] };
  const tC = ticket({ id: 'tk_C', title: 'C', projectKey: 'nimbus-web', runAt: AFTER_RUN_AT, sourceFromPrevious: true,
    after: { kind: 'ticket', id: 'tk_B', policy: 'done', title: 'B', status: 'running', pipelineId: 'p_B' } });
  const m = pageModel(bare({ tickets: [tC], chains: [chain] }));
  const g = m.rows.find((x) => x.key === 'p:p_R');
  assert.deepEqual(g.rows.map((r) => [r.t1, r.t2, r.title]), [['Next', 'in line', 'C']]);
  assert.equal(g.rows[0].rule, 'After ‘B’');
  assert.deepEqual([g.head.title, g.head.mark], ['B', 'live']);
  assert.equal(g.foot.cancelLabel, 'Cancel the 1 that waits');
  assert.equal(m.waiting, 1);
});

// ── PR 1923 review fixes, Task 3: the calendar knows its month (finding 8) ─────────────────────────────────────
test('the calendar reads monthStarts when given, starts when not', () => {
  const w = world();
  const many = Array.from({ length: 96 }, (_, i) => start({ ticketId: `tk_m${i}`, title: `M ${i}`, projectKey: 'nimbus-web', at: iso(L(5, 0, 0) + i * 15 * MIN), outcome: 'finished', durationMs: MIN }));
  const m = pageModel({ ...w, monthStarts: many });
  const d5 = m.calendar.days.find((d) => d.key === '2026-12-05');
  assert.deepEqual([d5.done, d5.label], [true, 'Dec 5, 96 starts']);
  assert.equal(pageModel({ ...w, monthStarts: many, day: '2026-12-05' }).dayView.rows.length, 96);
  // Done still reads `starts`, whatever the month holds.
  assert.deepEqual(m.done.rows.map((r) => r.key), pageModel(w).done.rows.map((r) => r.key));
  assert.equal(m.done.rows.some((r) => /tk_m/.test(r.key)), false);
  // Without monthStarts the calendar reads `starts`, as before.
  assert.equal(pageModel(w).calendar.days.find((d) => d.key === '2026-12-05').label, 'Dec 5, 1 start');
});

test('calendarRange is the month\'s grid', async () => {
  const M = await import('../ui/public/scheduled-runs/schedule-model.mjs');
  const r = M.calendarRange(now, tz);
  assert.deepEqual([iso(r.fromMs), iso(r.endMs)], ['2026-11-29T22:00:00.000Z', '2027-01-03T21:59:59.999Z']);
  const days = pageModel(world()).calendar.days;
  assert.deepEqual([days[0].key, days[days.length - 1].key], ['2026-11-30', '2027-01-03']);
});
