// test/run-sequences.test.mjs — plan 04 C3 (README S16): the run sequence store and prepareRunSequence, tested
// without the server. The traps first: the first member is a ticket; one card links one ticket; tickets are purged
// after 30 days; a ticket's files go when its run ends.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { checkRows } from './helpers/rows.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { projectKey } from '../src/core/store.mjs';
import {
  getTicket, markTicketFired, purgeScheduler, recordOutcome, runDueTickets, scheduleStageDir,
} from '../src/core/scheduler.mjs';
import {
  SEQUENCE_ID_RE, SEQUENCE_LIMITS, SEQUENCE_TICKET_REFUSAL, newSequenceId, sequenceFilesDir, removeSequenceFiles,
  createRunSequence, readRunSequence, listRunSequences, sequenceOfPipeline, sequenceOfTicket, noteMemberPipeline,
  reconcileMemberPipelines, prepareRunSequence, memberStateOf, stopOf,
} from '../src/core/run-sequences.mjs';

useTempHome(after, 'worca-run-sequences-');

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });
beforeEach(() => {
  getDb().exec('DELETE FROM run_sequence_members; DELETE FROM run_sequences; DELETE FROM scheduled_runs; DELETE FROM notifications;');
});

const T0 = Date.parse('2026-12-03T10:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const DIR = '/tmp/worca-seq-proj';
const KEY = projectKey(DIR);
// The page's four plans (spec/shaper-rebuild.txt:105-112), as positions.
const FOUR = [
  { title: 'Roles and permissions', dependsOn: [] },
  { title: 'Invites', dependsOn: [1] },
  { title: 'Billing data', dependsOn: [1] },
  { title: 'Billing page', dependsOn: [3] },
];
const req = (title) => ({ projectDir: DIR, title, workflowId: 'wf_default', prompt: `Build ${title}`, internal: { startedBy: 'ana' } });
const seqInput = (over = {}) => ({
  id: newSequenceId(), title: 'Team accounts', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: { open: 'draft', mode: 'one' },
  members: FOUR.map((m) => ({ title: m.title, request: req(m.title), dependsOn: m.dependsOn })), actor: 'ana', now: T0, ...over,
});

test('constants and ids', () => {
  assert.match(newSequenceId(), SEQUENCE_ID_RE);
  assert.notEqual(newSequenceId(), newSequenceId());
  assert.deepEqual(SEQUENCE_LIMITS, { min: 2, max: 20, title: 120, brief: 32000 });
  assert.ok(Object.isFrozen(SEQUENCE_LIMITS));
  assert.equal(SEQUENCE_TICKET_REFUSAL, 'Part of a run sequence. Use Retry, Skip or Cancel the rest there.');
  const id = newSequenceId();
  assert.equal(sequenceFilesDir(id), join(worcaHome(), 'sequences', id));
  assert.equal(sequenceFilesDir(id, 3), join(worcaHome(), 'sequences', id, '3'));
  assert.throws(() => sequenceFilesDir('../x'), /seq_/);
});

test('create writes four tickets in one go: member 1 due now with the source branch, each later one after the ticket before with hold and sourceFromPrevious, and none with a card link', () => {
  const made = createRunSequence(seqInput({ askThreadId: 'ath_000000000001', askCardId: 'card_000000000001' }));
  assert.equal(made.members.length, 4);
  assert.deepEqual(made.members.map((m) => m.position), [1, 2, 3, 4]);
  const tickets = made.members.map((m) => getTicket(m.ticketId, { withRequest: true }));
  // The first member is a ticket too, due now.
  assert.equal(tickets[0].status, 'scheduled');
  assert.equal(tickets[0].runAt, new Date(T0).toISOString());
  assert.equal(tickets[0].after, null);
  assert.equal(tickets[0].request.sourceBranch, 'main');
  for (let k = 1; k < 4; k++) {
    assert.deepEqual(tickets[k].after, { kind: 'ticket', id: tickets[k - 1].id, policy: 'hold' }, `member ${k + 1}`);
    assert.equal(tickets[k].sourceFromPrevious, true);
    assert.equal(tickets[k].request.sourceBranch, undefined, 'no later member names a source branch');
  }
  // One card links one ticket: no member's ticket carries the card.
  for (const t of tickets) {
    assert.equal(t.askThreadId ?? null, null); assert.equal(t.askCardId ?? null, null);
    assert.equal(t.request.askThreadId, undefined); assert.equal(t.request.askCardId, undefined);
    assert.equal(t.projectDir, DIR);
  }
  const row = getDb().prepare('SELECT * FROM run_sequences WHERE id = ?').get(made.id);
  assert.equal(row.ask_thread_id, 'ath_000000000001'); assert.equal(row.pr_open, 'draft'); assert.equal(row.source_branch, 'main');
  const members = getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(made.id);
  assert.deepEqual(members.map((m) => JSON.parse(m.depends_on)), [[], [1], [1], [3]]);
  assert.deepEqual(JSON.parse(members[0].request), tickets[0].request, "the member keeps the request exactly as its ticket stored it");
  assert.deepEqual(members.map((m) => m.ticket_id), tickets.map((t) => t.id));
  // In one transaction: a member that cannot be written leaves nothing behind.
  const bad = seqInput();
  bad.members[2] = { ...bad.members[2], title: null };
  assert.throws(() => createRunSequence(bad));
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n, 4, 'no ticket of the failed create');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, 1);
});

test('after the 30-day purge removes every fired ticket, the sequence still lists each member\'s run and state, and sequenceOfPipeline still finds them', async () => {
  const made = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  const [m1, m2] = made.members;
  seedPipelineRow({ id: 'b0000001', projectKey: KEY, title: 'Roles', status: 'done', startedAt: new Date(T0).toISOString() });
  seedPipelineRow({ id: 'b0000002', projectKey: KEY, title: 'Invites', status: 'error', startedAt: new Date(T0).toISOString() });
  markTicketFired(m1.ticketId, { pipelineId: 'b0000001', now: T0 });
  markTicketFired(m2.ticketId, { pipelineId: 'b0000002', now: T0 });
  assert.equal(reconcileMemberPipelines(), 2);
  assert.ok(purgeScheduler({ now: T0 + 40 * DAY }).tickets >= 2);
  assert.equal(getTicket(m1.ticketId), null, 'the tickets are gone');
  const v = readRunSequence(made.id);
  assert.deepEqual(v.members.map((m) => [m.run, m.state]), [['b0000001', 'done'], ['b0000002', 'failed']]);
  assert.equal(v.state, 'stopped');
  assert.deepEqual(sequenceOfPipeline('b0000002'), { id: made.id, title: 'Team accounts', position: 2, total: 2 });
});

test('recordOutcome after a member\'s run ends leaves the member\'s staged files in place', async () => {
  const made = createRunSequence(seqInput());
  const dir = sequenceFilesDir(made.id, 1);
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'team-accounts.md'), '# x\n');
  markTicketFired(made.members[0].ticketId, { pipelineId: 'b0000011', now: T0 });
  recordOutcome(made.members[0].ticketId, { status: 'done', pipelineId: 'b0000011', now: T0 + MIN });
  assert.ok(existsSync(join(dir, 'team-accounts.md')), 'a retry needs them again');
  assert.equal(existsSync(scheduleStageDir(made.members[0].ticketId)), false);
});

test('noteMemberPipeline writes once; reconcile fills a member whose ticket learned its run', () => {
  const made = createRunSequence(seqInput({ askThreadId: 'ath_000000000002' }));
  const [m1, m2, m3] = made.members;
  assert.deepEqual(noteMemberPipeline(m1.ticketId, 'c0000001'), { id: made.id, position: 1, askThreadId: 'ath_000000000002' });
  assert.equal(noteMemberPipeline(m1.ticketId, 'c0000009'), null, 'written once');
  assert.equal(noteMemberPipeline('no-such-ticket', 'c0000009'), null);
  const pid = (pos) => getDb().prepare('SELECT pipeline_id FROM run_sequence_members WHERE sequence_id = ? AND position = ?').get(made.id, pos).pipeline_id;
  assert.equal(pid(1), 'c0000001');
  markTicketFired(m2.ticketId, { pipelineId: 'c0000002', now: T0 });
  assert.equal(reconcileMemberPipelines(), 1);
  assert.equal(pid(2), 'c0000002');
  assert.equal(pid(3), null);
  assert.equal(reconcileMemberPipelines(), 0, 'nothing left to fill');
  assert.equal(m3.position, 3);
});

test('noteMemberPipeline on a canceled sequence removes that member\'s folder: its run has its own copy', async () => {
  const made = createRunSequence(seqInput());
  const { mkdir } = await import('node:fs/promises');
  await mkdir(sequenceFilesDir(made.id, 2), { recursive: true });
  await mkdir(sequenceFilesDir(made.id, 3), { recursive: true });
  getDb().prepare('UPDATE run_sequences SET canceled_at = ? WHERE id = ?').run(new Date(T0).toISOString(), made.id);
  noteMemberPipeline(made.members[1].ticketId, 'c0000012');
  assert.equal(existsSync(sequenceFilesDir(made.id, 2)), false);
  assert.ok(existsSync(sequenceFilesDir(made.id, 3)));
  removeSequenceFiles(made.id);
  assert.equal(existsSync(sequenceFilesDir(made.id)), false);
  removeSequenceFiles(made.id, [1, 2]);   // never throws
  removeSequenceFiles('../../etc', null);
});

test('sequenceOfTicket and sequenceOfPipeline answer for the current attempt only', () => {
  const made = createRunSequence(seqInput());
  const [m1, m2] = made.members;
  assert.deepEqual(sequenceOfTicket(m2.ticketId), { id: made.id, position: 2 });
  assert.equal(sequenceOfTicket('other'), null);
  noteMemberPipeline(m1.ticketId, 'd0000001');
  assert.deepEqual(sequenceOfPipeline('d0000001'), { id: made.id, title: 'Team accounts', position: 1, total: 4 });
  // A ticket that learned its run before the member did is found through the member's current ticket.
  markTicketFired(m2.ticketId, { pipelineId: 'd0000002', now: T0 });
  assert.deepEqual(sequenceOfPipeline('d0000002'), { id: made.id, title: 'Team accounts', position: 2, total: 4 });
  // A second attempt: the member takes a new ticket and its old run joins attempts.
  getDb().prepare("UPDATE run_sequence_members SET ticket_id = 'new-ticket', pipeline_id = NULL, attempts = '[\"d0000001\"]' WHERE sequence_id = ? AND position = 1").run(made.id);
  assert.equal(sequenceOfPipeline('d0000001'), null, 'an earlier attempt');
  assert.equal(sequenceOfTicket(m1.ticketId), null, 'an earlier ticket');
  assert.deepEqual(sequenceOfTicket('new-ticket'), { id: made.id, position: 1 });
  assert.equal(readRunSequence(made.id).members[0].attempts, 1);
});

test('readRunSequence: the view, a finishing done member reads working, a paused member reads needs-you, and the list', () => {
  const made = createRunSequence(seqInput({ askThreadId: 'ath_000000000003', askCardId: 'card_000000000003' }));
  seedPipelineRow({ id: 'e0000001', projectKey: KEY, title: 'Roles', status: 'done', startedAt: new Date(T0).toISOString() });
  noteMemberPipeline(made.members[0].ticketId, 'e0000001');
  const finishing = readRunSequence(made.id, { isLive: (id) => id === 'e0000001' });
  assert.equal(finishing.members[0].state, 'working', 'still committing its work (Δ1)');
  assert.equal(finishing.state, 'working');
  const v = readRunSequence(made.id);
  assert.deepEqual(Object.keys(v).sort(), ['askCardId', 'askThreadId', 'canceledAt', 'createdAt', 'done', 'endedAt', 'grow', 'id', 'members', 'pr',
    'projectKey', 'sourceBranch', 'state', 'stop', 'title', 'total'].sort());
  assert.equal(v.grow, null, 'a plain sequence grows nothing (chat flow C15)');
  assert.equal(v.done, 1); assert.equal(v.total, 4);
  assert.deepEqual(v.members[0], { position: 1, title: 'Roles and permissions', state: 'done', run: 'e0000001', dependsOn: [], attempts: 0 });
  assert.deepEqual(v.members.slice(1).map((m) => m.state), ['waiting', 'waiting', 'waiting']);
  assert.deepEqual(v.pr, { open: 'draft', mode: 'one', url: null });
  assert.equal(v.sourceBranch, 'main'); assert.equal(v.projectKey, KEY);
  assert.equal(v.askThreadId, 'ath_000000000003'); assert.equal(v.askCardId, 'card_000000000003');
  assert.equal(v.stop, null); assert.equal(v.canceledAt, null); assert.equal(v.endedAt, null);
  assert.equal(v.createdAt, new Date(T0).toISOString());
  seedPipelineRow({ id: 'e0000002', projectKey: KEY, title: 'Invites', status: 'paused', startedAt: new Date(T0).toISOString() });
  noteMemberPipeline(made.members[1].ticketId, 'e0000002');
  assert.equal(readRunSequence(made.id).state, 'needs-you');
  assert.equal(readRunSequence('seq_000000000000'), null);
  assert.equal(readRunSequence('nope'), null);
  const older = createRunSequence(seqInput({ title: 'Older', now: T0 - DAY }));
  assert.deepEqual(listRunSequences().map((s) => s.id), [made.id, older.id], 'newest first');
});

test('readRunSequence: a stop names its waiting runs and what Skip also leaves out; a member behind an archived run could not start', () => {
  const made = createRunSequence(seqInput());
  seedPipelineRow({ id: 'f0000001', projectKey: KEY, title: 'Roles', status: 'done', startedAt: new Date(T0).toISOString() });
  seedPipelineRow({ id: 'f0000002', projectKey: KEY, title: 'Invites', status: 'done', startedAt: new Date(T0).toISOString() });
  seedPipelineRow({ id: 'f0000003', projectKey: KEY, title: 'Billing data', status: 'error', startedAt: new Date(T0).toISOString() });
  for (const [i, pid] of ['f0000001', 'f0000002', 'f0000003'].entries()) {
    markTicketFired(made.members[i].ticketId, { pipelineId: pid, now: T0 });
    noteMemberPipeline(made.members[i].ticketId, pid);
  }
  const v = readRunSequence(made.id);
  assert.equal(v.state, 'stopped');
  assert.deepEqual(v.stop, { position: 3, title: 'Billing data', reason: 'failed', waiting: 1, alsoSkips: ['Billing page'] });
  // Archived while the next waits: the next member stops the line, could not start.
  const two = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  seedPipelineRow({ id: 'f0000011', projectKey: KEY, title: 'Roles', status: 'done', startedAt: new Date(T0).toISOString() });
  markTicketFired(two.members[0].ticketId, { pipelineId: 'f0000011', now: T0 });
  noteMemberPipeline(two.members[0].ticketId, 'f0000011');
  getDb().prepare("UPDATE pipelines SET archived_at = ? WHERE id = 'f0000011'").run(new Date(T0).toISOString());
  const w = readRunSequence(two.id);
  assert.deepEqual(w.stop, { position: 2, title: 'Invites', reason: 'not-started', waiting: 0, alsoSkips: [] });
  // The state helpers are re-exported.
  assert.equal(typeof memberStateOf, 'function'); assert.equal(typeof stopOf, 'function');
});

// Chat flow C15: a sequence that grows from its planning run's plans. Member 1 is that run; the build runs come later.
const GROW_IN = { v: 1, workflowId: 'wf_build', shared: { mock: true }, overlay: { nodes: { n_task: { model: 'x' } } }, state: 'pending' };
const growInput = (over = {}) => seqInput({ title: 'Team accounts', members: [{ title: 'Plan: Team accounts', request: req('Plan: Team accounts'), dependsOn: [] }],
  grow: GROW_IN, ...over });

test('a growing sequence: one member, stored grow, the view\'s grow and plans: true on member 1 only; its counts are of build runs', () => {
  const made = createRunSequence(growInput());
  assert.equal(made.members.length, 1);
  assert.deepEqual(JSON.parse(getDb().prepare('SELECT grow FROM run_sequences WHERE id = ?').get(made.id).grow), GROW_IN);
  const t1 = getTicket(made.members[0].ticketId, { withRequest: true });
  assert.equal(t1.request.sourceBranch, 'main', 'the planning run starts from the source branch');
  const v = readRunSequence(made.id);
  assert.deepEqual(v.grow, { state: 'pending', workflowId: 'wf_build' }, 'the view shows the growth, never its stored settings');
  assert.deepEqual(v.members[0], { position: 1, title: 'Plan: Team accounts', state: 'waiting', run: null, dependsOn: [], attempts: 0, plans: true });
  assert.equal(v.total, 0, 'no build run yet');
  assert.equal(v.done, 0);
  assert.equal(v.state, 'waiting');
  // The planning run done, growth pending: working, never done (C15).
  seedPipelineRow({ id: 'e1000001', projectKey: KEY, title: 'Plan', status: 'done', startedAt: new Date(T0).toISOString() });
  noteMemberPipeline(made.members[0].ticketId, 'e1000001');
  const done1 = readRunSequence(made.id);
  assert.equal(done1.state, 'working');
  assert.equal(done1.stop, null);
  assert.deepEqual(sequenceOfPipeline('e1000001'), { id: made.id, title: 'Team accounts', position: 1, total: 0 }, 'the planning run is not counted');
  // Grown: two build runs at positions 2 and 3 (rows as growth writes them); the counts read them only.
  const ins = getDb().prepare("INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, pipeline_id) VALUES (?, ?, ?, '[]', '{}', ?)");
  ins.run(made.id, 2, 'Invites', 'e1000002');
  ins.run(made.id, 3, 'Billing', null);
  seedPipelineRow({ id: 'e1000002', projectKey: KEY, title: 'Invites', status: 'done', startedAt: new Date(T0).toISOString() });
  getDb().prepare('UPDATE run_sequences SET grow = ? WHERE id = ?').run(JSON.stringify({ ...GROW_IN, state: 'done', plans: 2 }), made.id);
  const grown = readRunSequence(made.id);
  assert.deepEqual(grown.grow, { state: 'done', workflowId: 'wf_build', plans: 2 });
  assert.equal(grown.total, 2); assert.equal(grown.done, 1);
  assert.deepEqual(grown.members.map((m) => !!m.plans), [true, false, false]);
  assert.ok(!Object.hasOwn(grown.members[1], 'plans'), 'a key no other member has');
  assert.deepEqual(sequenceOfPipeline('e1000002'), { id: made.id, title: 'Team accounts', position: 2, total: 2 });
});

test('createRunSequence: a growing sequence starts with exactly one member; a plain one still needs 2 to 20', () => {
  assert.throws(() => createRunSequence(growInput({ members: seqInput().members.slice(0, 2) })), /one member/);
  assert.throws(() => createRunSequence(growInput({ members: [] })), /one member/);
  assert.throws(() => createRunSequence(seqInput({ members: seqInput().members.slice(0, 1) })), /2 to 20 members/);
});

// ── prepareRunSequence ───────────────────────────────────────────────────────────────────────────────────────────

const AUTO = { id: 'wf_auto', name: 'Auto', auto: true, nodes: [] };
const DEFAULT = { id: 'wf_default', name: 'Default', nodes: [{ id: 'n_task', kind: 'task', config: {} }] };
const BUILD = { id: 'wf_build', name: 'Build it', nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }] };
const WORKFLOWS = { wf_auto: AUTO, wf_default: DEFAULT, wf_build: BUILD };

function fakeDeps(over = {}) {
  return {
    projectDirOf: async (key) => (key === 'proj-git' ? DIR : key === 'proj-folder' ? '/tmp/worca-seq-folder' : null),
    workModeOf: async (dir) => (dir === DIR ? 'git' : 'folder'),
    currentBranch: async () => 'dev',
    branchExists: async (_dir, ref) => ref === 'main' || ref === 'dev',
    readWorkflow: async (id) => WORKFLOWS[id] || null,
    scopePrOpen: async () => 'draft',
    ...over,
  };
}
const prepInput = (over = {}) => ({
  title: 'Team accounts', projectKey: 'proj-git', workflowId: 'wf_auto', shared: {},
  members: [{ title: 'Roles and permissions', prompt: 'Add roles' }, { title: 'Invites', prompt: 'Add invites', dependsOn: [1] }],
  actor: 'ana', ...over,
});

test('prepare refuses, in order, with the texts of C3', async () => {
  const refuse = async (over, deps = {}) => {
    const r = await prepareRunSequence(prepInput(over), fakeDeps(deps));
    assert.equal(r.ok, false, JSON.stringify(r));
    return r.error;
  };
  const two = prepInput().members;
  await checkRows([
    { name: 'title 1..120', run: async () => {
      assert.equal(await refuse({ title: '' }), 'A run sequence needs a title of 1 to 120 characters.');
      assert.equal(await refuse({ title: 'x'.repeat(121) }), 'A run sequence needs a title of 1 to 120 characters.');
      assert.equal(await refuse({ title: 7, members: [] }), 'A run sequence needs a title of 1 to 120 characters.', 'before the members');
    } },
    { name: '2..20 members', run: async () => {
      assert.equal(await refuse({ members: [two[0]] }), 'A run sequence has 2 to 20 runs; this one has 1.');
      assert.equal(await refuse({ members: Array.from({ length: 21 }, (_, i) => ({ title: `R${i}`, prompt: 'p' })) }), 'A run sequence has 2 to 20 runs; this one has 21.');
      assert.equal(await refuse({ members: null }), 'A run sequence has 2 to 20 runs; this one has 0.');
    } },
    { name: 'member title 1..120', run: async () => {
      assert.equal(await refuse({ members: [two[0], { prompt: 'p' }] }), 'Run 2 needs a title of 1 to 120 characters.');
    } },
    { name: 'exactly one of plan, prompt', run: async () => {
      assert.equal(await refuse({ members: [two[0], { title: 'B' }] }), 'Run 2 needs a plan or a brief, not both.');
      assert.equal(await refuse({ members: [{ title: 'A', prompt: 'p', plan: { text: 'x' } }, two[1]] }), 'Run 1 needs a plan or a brief, not both.');
    } },
    { name: 'prompt at most 32,000', run: async () => {
      assert.equal(await refuse({ members: [two[0], { title: 'B', prompt: 'x'.repeat(32001) }] }), "Run 2's brief is too long (32,001 characters; the limit is 32,000).");
    } },
    { name: 'dependsOn: integers before it', run: async () => {
      const builds = 'which does not come before it. List the runs in build order.';
      assert.equal(await refuse({ members: [two[0], { title: 'B', prompt: 'p', dependsOn: [2] }] }), `Run 2 builds on run 2, ${builds}`);
      assert.equal(await refuse({ members: [two[0], { title: 'B', prompt: 'p', dependsOn: [3] }] }), `Run 2 builds on run 3, ${builds}`);
      assert.equal(await refuse({ members: [two[0], { title: 'B', prompt: 'p', dependsOn: [0] }] }), `Run 2 builds on run 0, ${builds}`);
      assert.equal(await refuse({ members: [two[0], { title: 'B', prompt: 'p', dependsOn: [1.5] }] }), `Run 2 builds on run 1.5, ${builds}`);
    } },
    { name: 'one Git project', run: async () => {
      const git = 'A run sequence needs one Git project.';
      assert.equal(await refuse({ projectKey: 'proj-folder' }), git);
      assert.equal(await refuse({ projectKey: 'proj-unknown' }), git);
      assert.equal(await refuse({ projectKey: null }), git);
    } },
    { name: 'a named source branch exists', run: async () => {
      assert.equal(await refuse({ sourceBranch: 'gone' }), 'The branch gone does not exist in worca-seq-proj.');
    } },
    { name: 'no branch named and a detached HEAD (deviation: source_branch is NOT NULL)', run: async () => {
      assert.equal(await refuse({}, { currentBranch: async () => null }), 'worca-seq-proj has no branch checked out. Name the branch to start from.');
    } },
    { name: 'each member\'s workflow exists (its own, else the shared)', run: async () => {
      assert.equal(await refuse({ workflowId: 'wf_none' }), 'The workflow "wf_none" no longer exists. Pick another one.');
      assert.equal(await refuse({ members: [two[0], { ...two[1], workflowId: 'wf_old' }] }), 'The workflow "wf_old" no longer exists. Pick another one.');
    } },
    { name: 'the start gate: a workflow that is gone answers its sentence alone, any other refusal is wrapped (plan 08, Δ10)', run: async () => {
      const gone = 'The workflow "wf_auto" no longer exists. Pick another one.';
      assert.equal(await refuse({}, { runnableRefusal: async () => ({ error: gone, code: 'NOT_FOUND' }) }), gone);
      assert.equal(await refuse({}, { runnableRefusal: async () => ({ error: 'it was archived', code: 'ARCHIVED' }) }),
        'The workflow "wf_auto" cannot run in a run sequence: it was archived.');
    } },
    { name: 'a member with a plan: its workflow takes a plan', run: async () => {
      assert.equal(await refuse({ workflowId: 'wf_default', members: [two[0], { title: 'B', plan: { text: '# B' } }] }),
        'Run 2: "Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
    } },
    { name: 'pr.open and pr.mode', run: async () => {
      assert.equal(await refuse({ pr: { open: 'yes' } }), 'pr.open must be one of none | draft | ready');
      assert.equal(await refuse({ pr: { mode: 'each' } }), 'pr.mode must be one of one | stacked');
    } },
    { name: 'each plan staged', run: async () => {
      assert.equal(await refuse({ members: [two[0], { title: 'B', plan: { text: '   ' } }] }), 'Run 2: The plan is empty.');
    } },
  ]);
});

/** An ended planning run of a real project with its plan indexed and the chat's two files attached (spec/flow.js:126). */
async function planningRun() {
  const dir = gitDir('run-seq');
  dirs.push(dir);
  const files = await mkdtemp(join(tmpdir(), 'worca-run-seq-extras-'));
  dirs.push(files);
  const extras = [];
  for (const [name, body] of [['team-accounts.md', '# Team accounts\n'], ['team-accounts.fig', 'fig\n']]) {
    await writeFile(join(files, name), body);
    extras.push(join(files, name));
  }
  const p = await createPipeline(dir, { prompt: 'Plan team accounts', title: 'Planning run', extras });
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(p.id);
  for (const n of [1, 2, 3, 4]) {
    await writeFile(join(p.dir, `p${n}-plan.md`), `# Plan ${n}\n\nBuild part ${n}.\n`);
    recordArtifact(p.id, 'plan', `p${n}-plan.md`);
  }
  return { ...p, projectDir: dir, key: projectKey(dir) };
}
const sequencesRoot = () => join(worcaHome(), 'sequences');
const listSeqDirs = () => (existsSync(sequencesRoot()) ? readdirSync(sequencesRoot()) : []);

test('prepare stages each plan under sequences/<id>/<position>: member 4\'s folder holds team-accounts.fig and member 1\'s does not; a refusal of a later member removes the folder', async () => {
  const run = await planningRun();
  const deps = fakeDeps({ projectDirOf: async (key) => (key === run.key ? run.projectDir : null), workModeOf: async () => 'git', currentBranch: async () => 'main' });
  const plan = (n, files) => ({ artifact: { run: run.id, path: `p${n}-plan.md` }, ...(files ? { files } : {}) });
  const input = {
    title: 'Team accounts', projectKey: run.key, workflowId: 'wf_auto', pr: { mode: 'stacked' },
    shared: { guardrailsId: 'normal', engine: 'claude', tags: ['kind:feature'], mock: true, overlay: { nodes: { n_plan: { model: 'x' } } } },
    members: [
      { title: 'Roles and permissions', plan: plan(1) },
      { title: 'Invites', plan: plan(2), dependsOn: [1] },
      { title: 'Billing data', prompt: 'Store the billing data', dependsOn: [1], workflowId: 'wf_build' },
      { title: 'Billing page', plan: plan(4, ['team-accounts.md', 'team-accounts.fig']), dependsOn: [3] },
    ],
    askThreadId: 'ath_000000000009', askCardId: 'card_000000000009', actor: 'ana',
  };
  const r = await prepareRunSequence(input, deps);
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = r.prepared;
  assert.match(p.id, SEQUENCE_ID_RE);
  assert.equal(p.sourceBranch, 'main', 'the checked-out branch when none is named');
  assert.deepEqual(p.pr, { open: 'draft', mode: 'stacked' }, "pr.open defaults to the project's setting");
  assert.equal(p.projectDir, run.projectDir); assert.equal(p.projectKey, run.key);
  assert.equal(p.askThreadId, 'ath_000000000009'); assert.equal(p.askCardId, 'card_000000000009'); assert.equal(p.actor, 'ana');
  assert.deepEqual(p.members.map((m) => m.dependsOn), [[], [1], [1], [3]]);
  const [r1, , r3, r4] = p.members.map((m) => m.request);
  assert.ok(r1.internal.planPath.startsWith(sequenceFilesDir(p.id, 1)), r1.internal.planPath);
  assert.ok(r4.internal.planPath.startsWith(sequenceFilesDir(p.id, 4)));
  assert.ok(existsSync(join(sequenceFilesDir(p.id, 4), 'team-accounts.fig')), "member 4's folder holds the chat's file");
  assert.equal(existsSync(join(sequenceFilesDir(p.id, 1), 'team-accounts.fig')), false, "member 1's does not");
  assert.deepEqual(r4.internal.extrasPaths, ['team-accounts.md', 'team-accounts.fig'].map((n) => join(sequenceFilesDir(p.id, 4), n)));
  assert.equal(r1.sourceBranch, 'main', 'member 1 gets the source branch');
  assert.equal(r4.sourceBranch, undefined);
  for (const rq of p.members.map((m) => m.request)) {
    assert.equal(rq.internal.startedBy, 'ana');
    assert.equal(rq.projectDir, run.projectDir);
    assert.equal(rq.guardrailsId, 'normal'); assert.equal(rq.engine, 'claude'); assert.deepEqual(rq.tags, ['kind:feature']); assert.equal(rq.mock, true);
  }
  // The overlay goes only to members on the shared workflow.
  assert.deepEqual(r1.overlay, { nodes: { n_plan: { model: 'x' } } });
  assert.equal(r3.overlay, undefined);
  assert.equal(r3.workflowId, 'wf_build'); assert.equal(r3.prompt, 'Store the billing data'); assert.equal(r3.title, 'Billing data');
  assert.equal(r3.internal.planPath, undefined);
  assert.equal(r1.workflowId, 'wf_auto'); assert.equal(r1.title, 'Roles and permissions');
  assert.equal(existsSync(sequenceFilesDir(p.id, 3)), false, 'a member with a brief stages nothing');
  // createRunSequence takes it as it is.
  const made = createRunSequence(p);
  assert.equal(made.id, p.id);
  removeSequenceFiles(p.id);

  // A refusal of a later member removes the folder.
  const before = listSeqDirs();
  const bad = await prepareRunSequence({ ...input, members: [input.members[0], { title: 'Invites', plan: plan(2, ['missing.png']), dependsOn: [1] }] }, deps);
  assert.equal(bad.ok, false);
  assert.equal(bad.error, `Run 2: Run ${run.id} has no attached file "missing.png".`);
  assert.deepEqual(listSeqDirs(), before, 'the staged folder of run 1 went with the refusal');
});

test('prepare: a throw while staging member 2 removes the folder member 1 staged, and the throw reaches the caller (M6)', async () => {
  const run = await planningRun();
  const deps = fakeDeps({
    projectDirOf: async (key) => (key === run.key ? run.projectDir : null), workModeOf: async () => 'git', currentBranch: async () => 'main',
  });
  const real = (await import('../src/core/run-plan-start.mjs')).planForTicket;
  let calls = 0;
  deps.planForTicket = async (request, dir, scope) => {
    calls += 1;
    if (calls === 2) throw new Error('disk full');
    return real(request, dir, scope);
  };
  const plan = (n) => ({ artifact: { run: run.id, path: `p${n}-plan.md` } });
  const before = listSeqDirs();
  await assert.rejects(prepareRunSequence({ title: 'Team accounts', projectKey: run.key, workflowId: 'wf_auto', shared: {},
    members: [{ title: 'Roles', plan: plan(1) }, { title: 'Invites', plan: plan(2), dependsOn: [1] }] }, deps), /disk full/);
  assert.equal(calls, 2, 'member 1 was staged first');
  assert.deepEqual(listSeqDirs(), before, 'the folder member 1 staged went with the throw');
});

test('prepare: syncBeforeStart rides the first run only; a plans-first sequence keeps it for its first build run', async () => {
  const r = await prepareRunSequence(prepInput({ sourceBranch: 'main', syncBeforeStart: true }), fakeDeps());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.prepared.members.map((m) => m.request.syncBeforeStart), [true, undefined]);
  const none = await prepareRunSequence(prepInput({ sourceBranch: 'main' }), fakeDeps());
  assert.deepEqual(none.prepared.members.map((m) => 'syncBeforeStart' in m.request), [false, false]);
  const pf = await prepareRunSequence(prepInput({ workflowId: 'wf_build', sourceBranch: 'main', syncBeforeStart: true, members: undefined,
    plansFirst: { workflowId: 'wf_default', prompt: 'Plan team accounts' } }), fakeDeps());
  assert.equal(pf.ok, true, JSON.stringify(pf));
  assert.equal(pf.prepared.members[0].request.syncBeforeStart, true);
  assert.equal(pf.prepared.grow.syncBeforeStart, true);
  const pfNone = await prepareRunSequence(prepInput({ workflowId: 'wf_build', sourceBranch: 'main', members: undefined,
    plansFirst: { workflowId: 'wf_default', prompt: 'Plan team accounts' } }), fakeDeps());
  assert.equal('syncBeforeStart' in pfNone.prepared.grow, false);
});

test('prepare: the source that named the starter rides every member request beside the name, and never without one (#1898)', async () => {
  const r = await prepareRunSequence(prepInput({ actor: 'Ada Lovelace', actorSource: 'header' }), fakeDeps());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.prepared.members.map((m) => m.request.internal), [
    { startedBy: 'Ada Lovelace', startedBySource: 'header' }, { startedBy: 'Ada Lovelace', startedBySource: 'header' }]);
  const none = await prepareRunSequence(prepInput(), fakeDeps());
  assert.deepEqual(none.prepared.members.map((m) => m.request.internal), [{ startedBy: 'ana' }, { startedBy: 'ana' }]);
  const nobody = await prepareRunSequence(prepInput({ actor: null, actorSource: 'header' }), fakeDeps());
  assert.deepEqual(nobody.prepared.members.map((m) => m.request.internal), [{}, {}]);
  const pf = await prepareRunSequence(prepInput({ workflowId: 'wf_build', members: undefined, actorSource: 'access',
    plansFirst: { workflowId: 'wf_default', prompt: 'Plan team accounts' } }), fakeDeps());
  assert.deepEqual(pf.prepared.members[0].request.internal, { startedBy: 'ana', startedBySource: 'access' });
});

test('prepare: checkShared decides the shared settings every member carries, and its refusal stores nothing (M4, C1)', async () => {
  const seen = [];
  const checkShared = async (q) => { seen.push(q); return { shared: { ...q.shared, guardrailsId: 'normal' } }; };
  const r = await prepareRunSequence(prepInput({ workflowId: 'wf_default', shared: { tags: ['kind:x'] }, askThreadId: 'ask_00000001', askCardId: 'card_00000001' }),
    fakeDeps({ checkShared }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.prepared.members.map((m) => m.request.guardrailsId), ['normal', 'normal']);
  assert.deepEqual(r.prepared.members.map((m) => m.request.tags), [['kind:x'], ['kind:x']]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].projectDir, DIR);
  assert.equal(seen[0].workflow, DEFAULT, 'the shared workflow, for the overlay check');
  assert.deepEqual(seen[0].askLink, { threadId: 'ask_00000001', cardId: 'card_00000001' });
  const api = await prepareRunSequence(prepInput(), fakeDeps({ checkShared }));
  assert.equal(api.ok, true);
  assert.equal(seen[1].askLink, null, "the API door's input names no card");
  const before = listSeqDirs();
  const no = await prepareRunSequence(prepInput(), fakeDeps({ checkShared: async () => ({ error: 'nope', status: 409, code: 'X_CODE' }) }));
  assert.deepEqual(no, { ok: false, error: 'nope', status: 409, code: 'X_CODE' });
  const plain = await prepareRunSequence(prepInput(), fakeDeps({ checkShared: async () => ({ error: 'tags: bad' }) }));
  assert.deepEqual(plain, { ok: false, error: 'tags: bad' });
  assert.deepEqual(listSeqDirs(), before);
});

// Chat flow C15: plans first. One member (the planning run); the build workflow is checked as a member's workflow is.
const pfInput = (over = {}) => ({ title: 'Team accounts', projectKey: 'proj-git', workflowId: 'wf_build', shared: {},
  plansFirst: { workflowId: 'wf_default', prompt: 'Plan team accounts: roles, invites, billing' }, actor: 'ana', ...over });

test('prepare with plansFirst: one member on the planning workflow, titled Plan: {title}; grow holds the build workflow, the checked settings and the overlay', async () => {
  const seen = [];
  const checkShared = async (q) => { seen.push(q); return { shared: { ...q.shared, guardrailsId: 'normal' } }; };
  const r = await prepareRunSequence(pfInput({ shared: { tags: ['kind:x'], mock: true, overlay: { nodes: { n_task: { model: 'x' } } } } }),
    fakeDeps({ checkShared, leavesPlans: async (tpl) => tpl === DEFAULT }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const p = r.prepared;
  assert.equal(p.members.length, 1);
  const [m] = p.members;
  assert.equal(m.title, 'Plan: Team accounts');
  assert.deepEqual(m.dependsOn, []);
  assert.deepEqual(m.request, { projectDir: DIR, title: 'Plan: Team accounts', workflowId: 'wf_default', guardrailsId: 'normal', tags: ['kind:x'],
    mock: true, prompt: 'Plan team accounts: roles, invites, billing', internal: { startedBy: 'ana' }, sourceBranch: 'dev' },
    'the overlay rides the build runs only');
  assert.deepEqual(p.grow, { v: 1, workflowId: 'wf_build', shared: { guardrailsId: 'normal', tags: ['kind:x'], mock: true },
    overlay: { nodes: { n_task: { model: 'x' } } }, state: 'pending' });
  assert.deepEqual(p.pr, { open: 'draft', mode: 'one' });
  // The build workflow gets every check a member's workflow gets: the overlay's (given the build template) and the gates.
  assert.equal(seen[0].workflow, BUILD);
  assert.deepEqual(seen[0].workflows.map((w) => [w.id, w.overlay]), [['wf_default', false], ['wf_build', true]]);
  // A title of its own, kept; Plan: {title} is cut to 120.
  const named = await prepareRunSequence(pfInput({ plansFirst: { workflowId: 'wf_default', prompt: 'p', title: 'Plan the accounts' } }), fakeDeps());
  assert.equal(named.prepared.members[0].title, 'Plan the accounts');
  const long = await prepareRunSequence(pfInput({ title: 'x'.repeat(120) }), fakeDeps());
  assert.equal(long.prepared.members[0].title, `Plan: ${'x'.repeat(114)}`);
  // createRunSequence takes it as it is: one member, and the Grow stored.
  const made = createRunSequence(p);
  assert.equal(made.members.length, 1);
  assert.deepEqual(readRunSequence(made.id).grow, { state: 'pending', workflowId: 'wf_build' });
  // A plain prepare carries no grow.
  const plain = await prepareRunSequence(prepInput(), fakeDeps());
  assert.equal(Object.hasOwn(plain.prepared, 'grow'), false);
});

test('prepare with plansFirst refuses, with its sentences', async () => {
  const refuse = async (over, deps = {}) => {
    const r = await prepareRunSequence(pfInput(over), fakeDeps(deps));
    assert.equal(r.ok, false, JSON.stringify(r));
    return r.error;
  };
  await checkRows([
    { name: 'members and plansFirst: not both', run: async () => {
      assert.equal(await refuse({ members: prepInput().members }), 'Give members or plansFirst, not both.');
    } },
    { name: 'plansFirst\'s own shape', run: async () => {
      assert.equal(await refuse({ plansFirst: 'plan it' }), 'plansFirst must be an object.');
      assert.equal(await refuse({ plansFirst: { prompt: 'p' } }), 'plansFirst needs the workflowId of the workflow that plans.');
      assert.equal(await refuse({ plansFirst: { workflowId: 'wf_default', prompt: '  ' } }), 'plansFirst needs a prompt.');
      assert.equal(await refuse({ plansFirst: { workflowId: 'wf_default', prompt: 'x'.repeat(32001) } }),
        "The planning run's brief is too long (32,001 characters; the limit is 32,000).");
      assert.equal(await refuse({ plansFirst: { workflowId: 'wf_default', prompt: 'p', title: '' } }), 'plansFirst.title must be 1 to 120 characters.');
      assert.equal(await refuse({ plansFirst: { workflowId: 'wf_default', prompt: 'p', members: [] } }), 'plansFirst: unknown field "members"');
    } },
    { name: 'the planning workflow exists', run: async () => {
      assert.equal(await refuse({ plansFirst: { workflowId: 'wf_none', prompt: 'p' } }), 'The workflow "wf_none" no longer exists. Pick another one.');
    } },
    { name: 'the build workflow exists, can run and takes a plan', run: async () => {
      assert.equal(await refuse({ workflowId: 'wf_gone' }), 'The workflow "wf_gone" no longer exists. Pick another one.');
      assert.equal(await refuse({ workflowId: undefined }), 'The workflow "" no longer exists. Pick another one.');
      assert.equal(await refuse({}, { runnableRefusal: async (id) => (id === 'wf_build' ? { error: 'it was archived', code: 'ARCHIVED' } : null) }),
        'The workflow "wf_build" cannot run in a run sequence: it was archived.');
      assert.equal(await refuse({ workflowId: 'wf_default' }),
        '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
    } },
    { name: 'the planning workflow leaves a plan index', run: async () => {
      assert.equal(await refuse({}, { leavesPlans: async () => false }),
        'The workflow "Default" leaves no plan index (plans.json), so nothing can be built from it.');
    } },
    { name: 'stacked pull requests', run: async () => {
      assert.equal(await refuse({ pr: { mode: 'stacked' } }), 'Plans first opens one pull request at the end.');
    } },
  ]);
});

test('prepare: a named branch wins over the checked-out one, and pr given in full is kept', async () => {
  const r = await prepareRunSequence(prepInput({ sourceBranch: 'main', pr: { open: 'none', mode: 'one' } }), fakeDeps());
  assert.equal(r.ok, true);
  assert.equal(r.prepared.sourceBranch, 'main');
  assert.deepEqual(r.prepared.pr, { open: 'none', mode: 'one' });
  assert.equal(r.prepared.title, 'Team accounts');
  assert.deepEqual(r.prepared.members.map((m) => m.request.prompt), ['Add roles', 'Add invites']);
  assert.equal(r.prepared.askThreadId, null); assert.equal(r.prepared.askCardId, null);
  const dflt = await prepareRunSequence(prepInput(), fakeDeps());
  assert.equal(dflt.prepared.sourceBranch, 'dev');
  assert.deepEqual(dflt.prepared.pr, { open: 'draft', mode: 'one' });
});

test('a held member fires once the run before is done, on the runDueTickets hold arm', async () => {
  const made = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  seedPipelineRow({ id: 'g0000001', projectKey: KEY, title: 'Roles', status: 'error', startedAt: new Date(T0).toISOString() });
  markTicketFired(made.members[0].ticketId, { pipelineId: 'g0000001', now: T0 });
  const out = await runDueTickets({ now: T0 + MIN, start: async () => ({ ok: true }) });
  assert.deepEqual(out.blocked, [made.members[1].ticketId]);
  assert.equal(readRunSequence(made.id).state, 'stopped');
});

test('a member the reviewer stopped holds the next one and stops the sequence', async () => {
  const made = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  seedPipelineRow({ id: 'g0000002', projectKey: KEY, title: 'Roles', status: 'stopped', startedAt: new Date(T0).toISOString() });
  getDb().prepare('UPDATE pipelines SET outcome = ? WHERE id = ?')
    .run(JSON.stringify({ endReached: false, reviewStop: { reason: 'the plan said stop', nodeId: 'n_review' } }), 'g0000002');
  markTicketFired(made.members[0].ticketId, { pipelineId: 'g0000002', now: T0 });
  let started = 0;
  const out = await runDueTickets({ now: T0 + MIN, start: async () => { started += 1; return { ok: true }; } });
  assert.deepEqual(out.blocked, [made.members[1].ticketId]);
  assert.equal(started, 0);
  const seq = readRunSequence(made.id);
  assert.equal(seq.state, 'stopped');
  assert.equal(seq.stop.reason, 'stopped');
  assert.equal(seq.stop.position, 1);
  assert.equal(seq.stop.by, 'reviewer');
  assert.equal(seq.stop.reviewReason, 'the plan said stop');
  // Read again with no live probe: the reason comes from the stored outcome alone.
  assert.equal(readRunSequence(made.id).stop.reviewReason, 'the plan said stop');
});

const stoppedMember = (pid, over = {}, outcome = null) => {
  seedPipelineRow({ id: pid, projectKey: KEY, title: 'Roles', status: 'stopped', startedAt: new Date(T0).toISOString(), ...over });
  if (outcome) getDb().prepare('UPDATE pipelines SET outcome = ? WHERE id = ?').run(JSON.stringify(outcome), pid);
};

test('a stop by a person carries no by and no reviewReason; a workspace member reads like a plain one', () => {
  const person = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  stoppedMember('g0000011');
  markTicketFired(person.members[0].ticketId, { pipelineId: 'g0000011', now: T0 });
  assert.deepEqual(readRunSequence(person.id).stop, { position: 1, title: 'Roles and permissions', reason: 'stopped', waiting: 1, alsoSkips: ['Invites'] });
  const ws = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  stoppedMember('g0000012', { target: 'workspace' }, { reviewStop: { reason: 'no good', nodeId: 'n_review' } });
  markTicketFired(ws.members[0].ticketId, { pipelineId: 'g0000012', now: T0 });
  const st = readRunSequence(ws.id).stop;
  assert.equal(st.by, 'reviewer'); assert.equal(st.reviewReason, 'no good');
});

test('a retried member reads its current run: the old attempt\'s reviewer stop does not show', () => {
  const made = createRunSequence(seqInput({ members: seqInput().members.slice(0, 2) }));
  stoppedMember('g0000021', {}, { reviewStop: { reason: 'old', nodeId: 'n_review' } });
  stoppedMember('g0000022');
  markTicketFired(made.members[0].ticketId, { pipelineId: 'g0000022', now: T0 });
  getDb().prepare("UPDATE run_sequence_members SET pipeline_id = 'g0000022', attempts = '[\"g0000021\"]' WHERE sequence_id = ? AND position = 1").run(made.id);
  const st = readRunSequence(made.id).stop;
  assert.equal(st.reason, 'stopped');
  assert.equal('by' in st, false); assert.equal('reviewReason' in st, false);
});
