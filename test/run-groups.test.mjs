// test/run-groups.test.mjs — run groups: user groups (runs redesign §3.3) and run sequences
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { listRunGroups, createRunGroup, addToGroup, removeFromGroup, RunGroupError, addRunsToGroup, restoreRunGroups, runNameInputs } from '../src/core/run-groups.mjs';
import { groupModel } from '../src/shared/run-model.mjs';

useTempHome(after);
const NOW = Date.parse('2026-10-18T12:00:00Z');

test('Add to group / Remove from group change the size; one group at a time', () => {
  seedPipelineRow({ id: 'p-first', title: 'First run', status: 'done' });
  seedPipelineRow({ id: 'p-loose', title: 'Loose run', status: 'running' });
  const grp = createRunGroup({ title: 'Billing', pipelineId: 'p-first', by: 'ana' });
  addToGroup({ groupId: grp.id, pipelineId: 'p-loose', by: 'ana' });
  let g = listRunGroups().find((x) => x.id === grp.id);
  assert.equal(g.members.length, 2);
  assert.equal(g.members.at(-1).position, 2);
  assert.equal(g.members.at(-1).adhoc, true);
  assert.equal(g.members.at(-1).pipelineId, 'p-loose');
  assert.throws(() => addToGroup({ groupId: grp.id, pipelineId: 'p-loose' }), (e) => e instanceof RunGroupError && e.code === 'IN_GROUP');
  removeFromGroup({ pipelineId: 'p-loose' });
  g = listRunGroups().find((x) => x.id === grp.id);
  assert.equal(g.members.length, 1);
});

test('New group: created with its first run; removing the last member deletes it', () => {
  seedPipelineRow({ id: 'p-a', title: 'A', status: 'done' });
  seedPipelineRow({ id: 'p-b', title: 'B', status: 'done' });
  const g = createRunGroup({ title: 'Billing', pipelineId: 'p-a', by: 'ana' });
  assert.match(g.id, /^grp_[0-9a-f]{12}$/);
  addToGroup({ groupId: g.id, pipelineId: 'p-b' });
  assert.deepEqual(listRunGroups().find((x) => x.id === g.id).members.map((m) => m.pipelineId), ['p-a', 'p-b']);
  removeFromGroup({ pipelineId: 'p-a' });
  removeFromGroup({ pipelineId: 'p-b' });
  assert.equal(listRunGroups().find((x) => x.id === g.id), undefined);
  assert.throws(() => createRunGroup({ title: '  ', pipelineId: 'p-a' }), (e) => e.code === 'BAD_TITLE');
});

test('Add to group moves a run out of another user group (deleting it when empty); Undo restores it', () => {
  seedPipelineRow({ id: 'p-m1', title: 'M1', status: 'done' });
  seedPipelineRow({ id: 'p-m2', title: 'M2', status: 'done' });
  const old = createRunGroup({ title: 'Old', pipelineId: 'p-m1' });
  const target = createRunGroup({ title: 'Target', pipelineId: 'p-m2', nameSource: 'suggested' });
  const r = addRunsToGroup({ groupId: target.id, pipelineIds: ['p-m1', 'p-m2', 'nope'] });
  assert.deepEqual(r.added, ['p-m1']);
  assert.deepEqual(r.skipped.map((s) => [s.pipelineId, s.reason]), [['p-m2', 'already'], ['nope', 'not-found']]);
  assert.equal(listRunGroups().find((g) => g.id === old.id), undefined, 'the emptied group is gone');
  assert.equal(getDb().prepare('SELECT 1 FROM run_groups WHERE id = ?').get(old.id), undefined);
  assert.deepEqual(listRunGroups().find((g) => g.id === target.id).members.map((m) => m.pipelineId), ['p-m2', 'p-m1']);
  assert.equal(listRunGroups().find((g) => g.id === target.id).nameSource, 'suggested');
  restoreRunGroups(r.snap);
  assert.deepEqual(listRunGroups().find((g) => g.id === old.id).members.map((m) => m.pipelineId), ['p-m1'], 'Old is back, same id');
  assert.deepEqual(listRunGroups().find((g) => g.id === target.id).members.map((m) => m.pipelineId), ['p-m2']);
});

test('New group takes several runs and a name source; its Undo deletes the group it created', () => {
  seedPipelineRow({ id: 'p-n1', title: 'N1', status: 'done' });
  seedPipelineRow({ id: 'p-n2', title: 'N2', status: 'done' });
  const g = createRunGroup({ title: 'Pair', pipelineIds: ['p-n1', 'p-n2'], nameSource: 'user' });
  assert.deepEqual(g.added, ['p-n1', 'p-n2']);
  assert.deepEqual(listRunGroups().find((x) => x.id === g.id).members.map((m) => m.pipelineId), ['p-n1', 'p-n2']);
  assert.throws(() => createRunGroup({ title: 'X', pipelineIds: ['p-n1'], nameSource: 'ai' }), (e) => e.code === 'BAD_NAME_SOURCE');
  restoreRunGroups(g.snap);
  assert.equal(getDb().prepare('SELECT 1 FROM run_groups WHERE id = ?').get(g.id), undefined);
});

test('runNameInputs reads title and prompt', () => {
  seedPipelineRow({ id: 'p-q', title: 'Fix login', status: 'done' });
  getDb().prepare("UPDATE pipelines SET prompt = 'Safari loops after SSO' WHERE id = 'p-q'").run();
  assert.deepEqual(runNameInputs(['p-q']), [{ title: 'Fix login', firstMessage: 'Safari loops after SSO' }]);
  assert.equal(runNameInputs(['p-q', 'missing']), null);
});

// The old Shaper's feature groups, Verifier rounds and check rows left with it (plan 08, 08-12a).

// ── Slice 18 (D10): a failed Verifier round or an open confirmation outranks In review ───────────────────────────
const OPEN = (number) => ({ url: `https://github.com/acme/web/pull/${number}`, number, state: 'OPEN', mergeable: 'MERGEABLE' });
/** Three done runs, all in one open pull request. */
const IN_REVIEW = Array.from({ length: 3 }, () => ({ status: 'done', endReached: true, pr: OPEN(9) }));
const reviewed = (extra = {}, kind = 'feature') => groupModel({ kind, title: 'F', members: IN_REVIEW, ...extra }, { now: NOW });
const newest = (state, gaps = null) => ({ round: 2, state, gaps });
const WAITING = 'Needs your confirmation: R-ux-2';

test('s18 groupModel: other rounds, other holds and a chain keep the In review result', () => {
  const base = reviewed();
  for (const state of ['passed', 'gaps', 'asking', 'verifying', 'paused', 'stopped']) {
    assert.deepEqual(reviewed({ checks: [newest(state, 1)] }), base, state);
  }
  assert.deepEqual(reviewed({ checks: [{ ...newest('failed', 1), round: 1 }, newest('passed', 0)] }), base, 'only the newest round counts');
  for (const hold of ["Acknowledge the Verifier's note to ship", 'R-ops-1 is owned by no run and confirmed by no person']) {
    assert.deepEqual(reviewed({ hold }), base, hold);
  }
  const chain = reviewed({}, 'chain');
  for (const extra of [{ checks: [newest('failed', 1)] }, { hold: WAITING }]) assert.deepEqual(reviewed(extra, 'chain'), chain, 'a chain');
});

// ── Run sequences (plan 04 C10, 04-1a) ──────────────────────────────────────────────────────────────────────────────

const SEQ_DIR = '/tmp/rg-seq-proj';
const SEQ_FOUR = [['Roles and permissions', []], ['Invites', [1]], ['Billing data', [1]], ['Billing page', [3]]];
let seqN = 0;
async function teamAccounts() {
  const { createRunSequence, newSequenceId } = await import('../src/core/run-sequences.mjs');
  seqN += 1;
  const made = createRunSequence({ id: newSequenceId(), title: 'Team accounts', projectKey: 'rg-seq-proj-00000001', projectDir: SEQ_DIR,
    sourceBranch: 'main', pr: { open: 'draft', mode: 'one' }, actor: 'ana', now: NOW,
    members: SEQ_FOUR.map(([title, dependsOn]) => ({ title, dependsOn, request: { projectDir: SEQ_DIR, title, prompt: title } })) });
  const run1 = `seq-run1-${seqN}`;
  seedPipelineRow({ id: run1, title: 'Roles and permissions', status: 'running' });
  getDb().prepare("UPDATE scheduled_runs SET status = 'fired', pipeline_id = ? WHERE id = ?").run(run1, made.members[0].ticketId);
  return { ...made, run1 };
}
const seqGroup = (id, opts) => listRunGroups(opts).find((g) => g.id === id);

test('a run sequence lists as kind sequence: four members, the first with its run, the others waiting after run 1, 2, 3', async () => {
  const s = await teamAccounts();
  const g = seqGroup(s.id);
  assert.equal(g.kind, 'sequence');
  assert.equal(g.title, 'Team accounts');
  assert.equal(g.projectKey, 'rg-seq-proj-00000001');
  assert.equal(g.planning, null);
  assert.equal(g.state, 'working');
  assert.equal(g.stop, null);
  assert.equal(g.grow, null, 'a plain sequence carries grow: null');
  assert.ok(g.members.every((m) => !('plans' in m)));
  assert.deepEqual(g.members.map((m) => [m.position, m.title, m.pipelineId, m.status, m.ticket ? m.ticket.status : null, m.after, m.adhoc]), [
    [1, 'Roles and permissions', s.run1, 'running', null, null, false],
    [2, 'Invites', null, null, 'scheduled', 1, false],
    [3, 'Billing data', null, null, 'scheduled', 2, false],
    [4, 'Billing page', null, null, 'scheduled', 3, false],
  ]);
  assert.deepEqual(g.members.map((m) => m.ticketId), s.members.map((m) => m.ticketId));
  assert.equal(g.members[1].ticket.held, false, 'waiting its turn, not held');
  assert.deepEqual(Object.keys(g.cost).sort(), ['byPipeline', 'usd'].sort());
});

test('a run sequence member that works carries its run clock (runningSince); a waiting one and a done one carry no key', async () => {
  const s = await teamAccounts();
  getDb().prepare('UPDATE pipelines SET elapsed_ms = ?, elapsed_since = ? WHERE id = ?').run(60_000, NOW - 11 * 60_000, s.run1);
  let g = seqGroup(s.id);
  assert.equal(g.members[0].runningSince, NOW - 12 * 60_000);
  assert.equal('runningSince' in g.members[1], false, 'a waiting member has no run');
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(s.run1);
  g = seqGroup(s.id);
  assert.equal('runningSince' in g.members[0], false, 'a done member');
});

test('a skipped run sequence member says so (skipped: true); every other member carries no key', async () => {
  const s = await teamAccounts();
  // "Start the next anyway" marks the skipped members and cancels their tickets (run-sequence-verbs.mjs skipMember).
  getDb().prepare('UPDATE run_sequence_members SET skipped_at = ? WHERE sequence_id = ? AND position = 2').run(new Date(NOW).toISOString(), s.id);
  getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id = ?").run(s.members[1].ticketId);
  const g = seqGroup(s.id);
  assert.equal(g.members[1].skipped, true);
  assert.deepEqual(g.members.filter((m) => m.position !== 2).map((m) => 'skipped' in m), [false, false, false]);
});

test('a run sequence\'s group carries sourceBranch, pr {open, mode} and createdAt (the group page\'s facts footer)', async () => {
  const s = await teamAccounts();
  const g = seqGroup(s.id);
  assert.equal(g.sourceBranch, 'main');
  assert.deepEqual([g.pr.open, g.pr.mode], ['draft', 'one']);
  assert.equal(g.pr.url, null);
  assert.equal(typeof g.createdAt, 'string');
  assert.ok(g.createdAt.length > 10);
});

test('a run sequence\'s member PR carries its base once it was read (pr_base), and only then', async () => {
  const s = await teamAccounts();
  const url = 'https://github.com/o/r/pull/31';
  getDb().prepare("UPDATE pipelines SET status = 'done', pr_url = ?, pr_number = 31, pr_state = 'MERGED' WHERE id = ?").run(url, s.run1);
  assert.deepEqual(seqGroup(s.id).members[0].pr, { url, number: 31, state: 'MERGED' });
  getDb().prepare('UPDATE pipelines SET pr_base = ? WHERE id = ?').run('main', s.run1);
  assert.deepEqual(seqGroup(s.id).members[0].pr, { url, number: 31, state: 'MERGED', base: 'main' });
});

test('a run sequence: a finishing done member reads working, then done (Δ1: finishing is the liveness probe)', async () => {
  const s = await teamAccounts();
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(s.run1);
  assert.equal(seqGroup(s.id, { finishing: (id) => id === s.run1 }).state, 'working');
  assert.equal(seqGroup(s.id).state, 'waiting');
});

test('a member of a run sequence cannot join a user group, nor leave its sequence', async () => {
  const s = await teamAccounts();
  seedPipelineRow({ id: `seq-loose-${seqN}`, title: 'Loose', status: 'done' });
  const grp = createRunGroup({ title: 'Billing', pipelineId: `seq-loose-${seqN}` });
  const r = addRunsToGroup({ groupId: grp.id, pipelineIds: [s.run1] });
  assert.deepEqual(r.skipped, [{ pipelineId: s.run1, reason: 'sequence' }]);
  assert.throws(() => addToGroup({ groupId: grp.id, pipelineId: s.run1 }),
    (e) => e instanceof RunGroupError && e.code === 'IN_GROUP' && e.status === 409 && e.message === 'the run is part of a run sequence');
  assert.throws(() => createRunGroup({ title: 'New', pipelineId: s.run1 }), (e) => e.code === 'IN_GROUP');
  assert.throws(() => removeFromGroup({ pipelineId: s.run1 }),
    (e) => e instanceof RunGroupError && e.code === 'NATIVE_MEMBER' && e.message === 'a run of a run sequence cannot leave it');
  // Δ8: Add to group never reaches a sequence, whatever runs it names.
  assert.throws(() => addRunsToGroup({ groupId: s.id, pipelineIds: [`seq-loose-${seqN}`] }),
    (e) => e instanceof RunGroupError && e.code === 'SEQUENCE' && e.status === 409);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_group_members WHERE group_id = ?').get(s.id).n, 0);
});

test("a stopped sequence's waiting members carry ticket.held, and the group carries stop", async () => {
  const s = await teamAccounts();
  getDb().prepare("UPDATE pipelines SET status = 'error' WHERE id = ?").run(s.run1);
  const g = seqGroup(s.id);
  assert.equal(g.state, 'stopped');
  assert.deepEqual(g.stop, { position: 1, title: 'Roles and permissions', reason: 'failed', waiting: 3, alsoSkips: ['Invites', 'Billing data', 'Billing page'] });
  assert.deepEqual(g.members.slice(1).map((m) => m.ticket.held), [true, true, true]);
  assert.equal(g.members[0].ticket, null, 'a member with a run has no ticket');
});

test("a run sequence's cost includes its members' earlier attempts", async () => {
  const s = await teamAccounts();
  seedPipelineRow({ id: `seq-old-${seqN}`, title: 'Roles (try 1)', status: 'error', totalCostUsd: 2 });
  getDb().prepare('UPDATE pipelines SET total_cost_usd = 1 WHERE id = ?').run(s.run1);
  getDb().prepare('UPDATE run_sequence_members SET attempts = ? WHERE sequence_id = ? AND position = 1').run(JSON.stringify([`seq-old-${seqN}`]), s.id);
  const g = seqGroup(s.id);
  assert.ok(`seq-old-${seqN}` in g.cost.byPipeline, JSON.stringify(g.cost));
  assert.ok(s.run1 in g.cost.byPipeline);
});

test('a growing sequence\'s group carries grow, and plans: true on member 1; its first build run waits after nothing', async () => {
  const { createRunSequence, newSequenceId } = await import('../src/core/run-sequences.mjs');
  const { createTicket } = await import('../src/core/scheduler.mjs');
  seqN += 1;
  const grow = { v: 1, workflowId: 'wf_build_plan', shared: {}, state: 'pending' };
  const made = createRunSequence({ id: newSequenceId(), title: 'Team accounts', projectKey: 'rg-seq-proj-00000001', projectDir: SEQ_DIR,
    sourceBranch: 'main', pr: { open: 'draft', mode: 'one' }, actor: 'ana', now: NOW, grow,
    members: [{ title: 'Plan: Team accounts', dependsOn: [], request: { projectDir: SEQ_DIR, title: 'Plan', prompt: 'Plan it' } }] });
  const run1 = `seq-plan-${seqN}`;
  seedPipelineRow({ id: run1, title: 'Plan: Team accounts', status: 'running' });
  getDb().prepare("UPDATE scheduled_runs SET status = 'fired', pipeline_id = ? WHERE id = ?").run(run1, made.members[0].ticketId);
  let g = seqGroup(made.id);
  assert.deepEqual(g.grow, { state: 'pending', workflowId: 'wf_build_plan' });
  assert.deepEqual(g.members.map((m) => [m.position, m.plans === true]), [[1, true]]);
  // Grown: two build runs, the first due now from the source branch, the second after it.
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(run1);
  const t2 = createTicket({ title: 'Roles', projectDir: SEQ_DIR, request: { prompt: 'Roles' }, runAtMs: NOW, now: NOW });
  const t3 = createTicket({ title: 'Invites', projectDir: SEQ_DIR, request: { prompt: 'Invites' }, after: { kind: 'ticket', id: t2.id }, afterPolicy: 'hold', sourceFromPrevious: true, now: NOW });
  const ins = getDb().prepare('INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(made.id, 2, 'Roles', '[]', '{}', t2.id);
  ins.run(made.id, 3, 'Invites', '[2]', '{}', t3.id);
  getDb().prepare('UPDATE run_sequences SET grow = ? WHERE id = ?').run(JSON.stringify({ ...grow, state: 'done', plans: 2 }), made.id);
  g = seqGroup(made.id);
  assert.deepEqual(g.grow, { state: 'done', workflowId: 'wf_build_plan', plans: 2 });
  // Build run 2 starts after build run 1 (C15: the build runs count from 1), not after "run 2".
  assert.deepEqual(g.members.map((m) => [m.position, m.plans === true, m.after]), [[1, true, null], [2, false, null], [3, false, 1]]);
});

// ── A settled sequence: does it still open its own pull request (opensItself), and which runs can get one (canPr) ───
async function settledSequence({ mode = 'one', open = 'draft', branches = [{ feature: 'f1' }, { feature: 'f2' }, { feature: 'f3' }], skip = [], prAuto = [] } = {}) {
  const { createRunSequence, newSequenceId } = await import('../src/core/run-sequences.mjs');
  const { markTicketFired } = await import('../src/core/scheduler.mjs');
  seqN += 1;
  const made = createRunSequence({ id: newSequenceId(), title: 'Settled', projectKey: 'rg-seq-proj-00000001', projectDir: SEQ_DIR,
    sourceBranch: 'main', pr: { open, mode }, actor: 'ana', now: NOW,
    members: branches.map((_, i) => ({ title: `Run ${i + 1}`, dependsOn: i ? [i] : [], request: { projectDir: SEQ_DIR, title: `Run ${i + 1}`, prompt: 'x' } })) });
  const ids = branches.map((b, i) => {
    const id = `settled-${seqN}-${i + 1}`;
    if (skip.includes(i + 1)) {
      getDb().prepare('UPDATE run_sequence_members SET skipped_at = ? WHERE sequence_id = ? AND position = ?').run(new Date(NOW).toISOString(), made.id, i + 1);
      getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id = ?").run(made.members[i].ticketId);
      return null;
    }
    seedPipelineRow({ id, title: `Run ${i + 1}`, status: 'done' });
    getDb().prepare('UPDATE pipelines SET branch = ?, pr_auto = ? WHERE id = ?').run(b ? JSON.stringify({ source: 'main', ...b }) : null,
      prAuto[i] === undefined ? null : JSON.stringify(prAuto[i]), id);
    markTicketFired(made.members[i].ticketId, { pipelineId: id, now: NOW });
    return id;
  });
  return { ...made, ids };
}
const endIt = (id, col = 'ended_at') => getDb().prepare(`UPDATE run_sequences SET ${col} = ? WHERE id = ?`).run(new Date(NOW).toISOString(), id);

test('opensItself, mode one: none/url/canceled/not ended/ended and busy/ended and idle', async () => {
  const none = await settledSequence({ open: 'none' });
  assert.equal(seqGroup(none.id).pr.opensItself, false, 'open none');
  const run = await settledSequence();
  assert.equal(seqGroup(run.id).pr.opensItself, true, 'not ended yet');
  endIt(run.id);
  assert.equal(seqGroup(run.id, { prOpening: (id) => id === run.id }).pr.opensItself, true, 'ended, finisher busy');
  assert.equal(seqGroup(run.id).pr.opensItself, false, 'ended, finisher idle');
  const canceled = await settledSequence();
  endIt(canceled.id, 'canceled_at');
  assert.equal(seqGroup(canceled.id).pr.opensItself, false, 'canceled');
  const url = await settledSequence();
  (await import('../src/core/run-sequences.mjs')).setSequencePrUrl(url.id, 'https://github.com/o/r/pull/1');
  assert.equal(seqGroup(url.id).pr.opensItself, false, 'url set');
});

test('canPr: done with a kept branch only; skipped, unkept and missing branches are not; the last canPr member is the PR head', async () => {
  const s = await settledSequence({ branches: [{ feature: 'f1' }, { feature: 'f2' }, { feature: 'f3', branchKept: false }, { feature: 'f4' }], skip: [4] });
  const g = seqGroup(s.id);
  assert.deepEqual(g.members.map((m) => m.canPr), [true, true, false, false]);
  const { sequencePrHead } = await import('../src/core/run-sequence-pr.mjs');
  const { readRunSequence } = await import('../src/core/run-sequences.mjs');
  const view = readRunSequence(s.id);
  const head = sequencePrHead(view.members, (run) => JSON.parse(getDb().prepare('SELECT branch FROM pipelines WHERE id = ?').get(run).branch));
  assert.equal(head.position, g.members.filter((m) => m.canPr).at(-1).position);
  const noBranch = await settledSequence({ branches: [null, null] });
  assert.equal(seqGroup(noBranch.id).members[0].canPr, false);
});

test('opensItself, stacked: a done run the finisher is settling will still open', async () => {
  const s = await settledSequence({ mode: 'stacked' });
  assert.equal(seqGroup(s.id, { prSettling: (id) => id === s.ids[2] }).pr.opensItself, true);
});

test('opensItself, stacked: a done run with no outcome and no busy finisher will not open (a restart)', async () => {
  const s = await settledSequence({ mode: 'stacked', prAuto: [{ open: 'none', scope: 'run' }, { open: 'ready', scope: 'run' }, { open: 'ready', scope: 'run' }] });
  assert.equal(seqGroup(s.id).pr.opensItself, false);
});

test("opensItself, stacked: the sequence's pr.open none never opens, even while settling", async () => {
  const s = await settledSequence({ mode: 'stacked', open: 'none' });
  assert.equal(seqGroup(s.id, { prSettling: () => true }).pr.opensItself, false);
});

test('opensItself, stacked: a run still finishing (teardown) will still open', async () => {
  const s = await settledSequence({ mode: 'stacked' });
  assert.equal(seqGroup(s.id, { finishing: (id) => id === s.ids[2] }).pr.opensItself, true);
});

// ── pr.notOpened: why a one-PR sequence that tried to open its PR has none ───
const finalOut = (status, reason) => ({ open: 'draft', source: { open: 'sequence' }, scope: 'project', outcome: { status, final: true, reason, at: 'x' } });
const withOutcome = (status, reason, opts = {}) => settledSequence({ prAuto: [finalOut(status, reason), finalOut(status, reason), finalOut(status, reason)], ...opts });

test('notOpened: the stored failed or skipped reason, only once the attempt is over and no PR exists', async () => {
  const failed = await withOutcome('failed', 'the host refused the push');
  endIt(failed.id);
  assert.equal(seqGroup(failed.id).pr.notOpened, 'the host refused the push');
  const kept = "run 2 kept uncommitted work, so the last branch does not hold every run's work. Create each run's PR from its page.";
  const skipped = await withOutcome('skipped', kept);
  endIt(skipped.id);
  assert.equal(seqGroup(skipped.id).pr.notOpened, kept);
  const busy = await withOutcome('failed', 'x');
  endIt(busy.id);
  assert.ok(!('notOpened' in seqGroup(busy.id, { prOpening: (id) => id === busy.id }).pr), 'finisher busy');
  const notEnded = await withOutcome('failed', 'x');
  assert.ok(!('notOpened' in seqGroup(notEnded.id).pr), 'not ended');
});

test('notOpened: absent when opened, open none, canceled, a member holds an open PR, stacked, or the outcome is not final', async () => {
  const url = await withOutcome('failed', 'x');
  endIt(url.id);
  (await import('../src/core/run-sequences.mjs')).setSequencePrUrl(url.id, 'https://github.com/o/r/pull/1');
  assert.ok(!('notOpened' in seqGroup(url.id).pr), 'url set');
  const none = await withOutcome('skipped', 'x', { open: 'none' });
  endIt(none.id);
  assert.ok(!('notOpened' in seqGroup(none.id).pr), 'open none');
  const canceled = await withOutcome('skipped', 'x');
  endIt(canceled.id, 'canceled_at');
  assert.ok(!('notOpened' in seqGroup(canceled.id).pr), 'canceled');
  const owned = await withOutcome('failed', 'x');
  endIt(owned.id);
  getDb().prepare("UPDATE pipelines SET pr_url = 'https://github.com/o/r/pull/2', pr_state = 'OPEN' WHERE id = ?").run(owned.ids[0]);
  assert.ok(!('notOpened' in seqGroup(owned.id).pr), 'member PR');
  const stacked = await withOutcome('failed', 'x', { mode: 'stacked' });
  endIt(stacked.id);
  assert.ok(!('notOpened' in seqGroup(stacked.id).pr), 'stacked');
  const waiting = await settledSequence({ prAuto: [{ open: 'draft', outcome: { status: 'waiting', final: false } }, undefined, undefined] });
  endIt(waiting.id);
  assert.ok(!('notOpened' in seqGroup(waiting.id).pr), 'waiting');
});
