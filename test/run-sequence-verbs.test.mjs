// test/run-sequence-verbs.test.mjs — plan 04 C8 (README S17), 04-3a: the one message and the three verbs, in the core
// and without the server. A stop is found, not caught, and told once (keyed on the member and its ticket, never on the
// notices, which are purged); Retry, Skip and Cancel the rest on the page's four plans, with a fake `resume` and a fake
// `tell`.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import { createTicket, getTicket, markTicketFired, runDueTickets } from '../src/core/scheduler.mjs';
import {
  createRunSequence, newSequenceId, readRunSequence, noteMemberPipeline, sequenceFilesDir, onSequenceEvent,
  stoppedSequences, noteSequenceStates, retryMember, skipMember, cancelRest, sweepCanceledSequenceFiles, SEQUENCE_REFUSALS,
} from '../src/core/run-sequences.mjs';
import {
  sequenceStopHead, sequenceStopLine, sequenceStopAlso, SEQUENCE_VERB_DONE, sequenceVerbWord, growStopText, buildMembersOf, isGrowStop,
  GROW_STOP_REASONS, memberRunNumber,
} from '../src/shared/run-sequence-words.mjs';

useTempHome(after, 'worca-run-sequence-verbs-');

beforeEach(() => {
  getDb().exec('DELETE FROM run_sequence_members; DELETE FROM run_sequences; DELETE FROM scheduled_runs; DELETE FROM notifications;');
});

const T0 = Date.parse('2026-12-03T10:00:00Z');
const MIN = 60_000;
const DIR = '/tmp/worca-seq-verbs-proj';
const KEY = projectKey(DIR);
// The page's four plans (spec/shaper-rebuild.txt:105-112), as positions.
const FOUR = [
  { title: 'Roles and permissions', dependsOn: [] },
  { title: 'Invites', dependsOn: [1] },
  { title: 'Billing data', dependsOn: [1] },
  { title: 'Billing page', dependsOn: [3] },
];
const req = (title, k) => ({ projectDir: DIR, title, workflowId: 'wf_default', prompt: `Build ${title}`,
  internal: { startedBy: 'ana', extrasPaths: [`/staged/${k}/team-accounts.md`] } });
function make(list = FOUR, over = {}) {
  return createRunSequence({
    id: newSequenceId(), title: 'Team accounts', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: { open: 'draft', mode: 'one' },
    members: list.map((m, i) => ({ title: m.title, request: req(m.title, i + 1), dependsOn: m.dependsOn })), actor: 'ana', now: T0, ...over,
  });
}
let pidN = 0;
const nextPid = () => `a${(++pidN).toString(16).padStart(7, '0')}`;
/** Member `position`'s ticket fired and became a run with `status`. */
function ran(made, position, status) {
  const pid = nextPid();
  seedPipelineRow({ id: pid, projectKey: KEY, title: `run ${position}`, status, startedAt: new Date(T0).toISOString() });
  const ticketId = made.members[position - 1].ticketId;
  markTicketFired(ticketId, { pipelineId: pid, now: T0 });
  noteMemberPipeline(ticketId, pid);
  return pid;
}
const memberRow = (id, position) => getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? AND position = ?').get(id, position);
const seqRow = (id) => getDb().prepare('SELECT * FROM run_sequences WHERE id = ?').get(id);
const ticketOf = (id, position) => getTicket(memberRow(id, position).ticket_id, { withRequest: true });
function listen() {
  const events = [];
  const off = onSequenceEvent((e) => events.push(e));
  return { events, off };
}
const noResume = async () => { throw new Error('resume must not be called'); };

test('the copy of C8', () => {
  assert.equal(sequenceStopHead({ title: 'Invites', reason: 'failed' }), '“Invites” failed');
  assert.equal(sequenceStopHead({ title: 'Invites', reason: 'stopped' }), '“Invites” was stopped');
  assert.equal(sequenceStopHead({ title: 'Invites', reason: 'not-started' }), '“Invites” could not start');
  assert.equal(sequenceStopLine(2), '2 runs after it are waiting.');
  assert.equal(sequenceStopLine(1), '1 run after it is waiting.');
  assert.equal(sequenceStopLine(0), 'It was the last run.');
  assert.equal(sequenceStopAlso(['Billing page', 'Exports']), 'Skip also leaves out: Billing page, Exports.');
  assert.equal(sequenceStopAlso([]), '');
  assert.deepEqual(SEQUENCE_VERB_DONE, { retry: 'Retried', skip: 'Skipped', cancel: 'Canceled the rest', build: 'Building anyway',
    none: 'No longer stopped' });
  assert.ok(Object.isFrozen(SEQUENCE_VERB_DONE));
});

test('the copy of C15: a growth stop\'s head, its sentence for each reason, the answered words, and the build runs', () => {
  assert.deepEqual(GROW_STOP_REASONS, ['open-plans', 'no-plans', 'too-many', 'refused']);
  assert.equal(sequenceStopHead({ title: 'Plan: Team accounts', reason: 'open-plans' }), '“Plan: Team accounts” has plans with open points');
  assert.equal(sequenceStopHead({ title: 'Plan: Team accounts', reason: 'no-plans' }), '“Plan: Team accounts” wrote no plans');
  assert.equal(sequenceStopHead({ title: 'Plan: Team accounts', reason: 'too-many' }), '“Plan: Team accounts” wrote too many plans');
  assert.equal(sequenceStopHead({ title: 'Plan: Team accounts', reason: 'refused' }), 'The plans of “Plan: Team accounts” could not be queued');
  const view = (grow) => ({ title: 'Team accounts', grow, stop: { position: 1, title: 'Plan: Team accounts', reason: grow.reason, waiting: 0, alsoSkips: [] },
    members: [{ position: 1, title: 'Plan: Team accounts', state: 'done', plans: true }] });
  assert.equal(growStopText(view({ state: 'held', reason: 'open-plans', plans: 4, open: [{ id: 'invites', title: 'Invites' }, { id: 'billing', title: 'Billing page' }] })),
    '“Plan: Team accounts” has 4 plans. 2 still have open points: Invites, Billing page. Build anyway, or plan again.');
  assert.equal(growStopText(view({ state: 'failed', reason: 'no-plans', text: 'Run a0000001 left no plan index (plans.json).' })),
    '“Plan: Team accounts” wrote no plans: Run a0000001 left no plan index (plans.json).');
  assert.equal(growStopText(view({ state: 'failed', reason: 'too-many', text: 'It wrote 20 plans; a run sequence builds at most 19 after its planning run.' })),
    '“Plan: Team accounts”: It wrote 20 plans; a run sequence builds at most 19 after its planning run.');
  assert.equal(growStopText(view({ state: 'failed', reason: 'refused', text: 'Run 3: the plan file is gone.' })),
    'The plans of “Plan: Team accounts” could not be queued: Run 3: the plan file is gone.');
  // Not a growth stop: no sentence (the caller says the plain head).
  assert.equal(growStopText({ title: 'T', grow: null, stop: { position: 2, title: 'Invites', reason: 'failed' } }), '');
  assert.equal(growStopText(null), '');
  assert.equal(isGrowStop({ reason: 'no-plans' }), true);
  assert.equal(isGrowStop({ reason: 'failed' }), false);
  assert.equal(isGrowStop(null), false);
  // The answered card: a Retry on a growth stop reads "Planning again"; Build anyway reads its own words.
  assert.equal(sequenceVerbWord('retry'), 'Retried');
  assert.equal(sequenceVerbWord('retry', { grow: true }), 'Planning again');
  assert.equal(sequenceVerbWord('build', { grow: true }), 'Building anyway');
  assert.equal(sequenceVerbWord('cancel', { grow: true }), 'Canceled the rest');
  assert.equal(sequenceVerbWord('nope'), null);
  assert.equal(sequenceVerbWord(undefined), null);
  // The build runs: the members without plans.
  const grown = { members: [{ position: 1, title: 'Plan', plans: true }, { position: 2, title: 'A' }, { position: 3, title: 'B' }] };
  assert.deepEqual(buildMembersOf(grown).map((m) => m.position), [2, 3]);
  assert.deepEqual(buildMembersOf({ members: [{ position: 1 }, { position: 2 }] }).map((m) => m.position), [1, 2], 'a plain sequence: every member');
  assert.deepEqual(buildMembersOf(null), []);
});

test('noteSequenceStates tells a stop once: a second call, and a call after the notices were purged, tell nothing', async () => {
  const made = make();
  const run1 = ran(made, 1, 'done');
  const run2 = ran(made, 2, 'error');
  assert.deepEqual(stoppedSequences({ now: T0 }), [{ id: made.id, position: 2, reason: 'failed' }]);
  const told = [];
  const tell = async (view, stop) => { told.push({ view, stop }); return 'card_0000a001'; };
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 1, ended: 0 });
  assert.equal(told.length, 1);
  assert.equal(told[0].view.id, made.id);
  assert.equal(told[0].view.title, 'Team accounts');
  assert.deepEqual(told[0].stop, { position: 2, title: 'Invites', reason: 'failed', ticketId: made.members[1].ticketId, run: run2,
    projectDir: DIR, waiting: 2, alsoSkips: [] });
  assert.equal(seqRow(made.id).stop_key, `2:${made.members[1].ticketId}`, 'keyed on the member and its ticket');
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 0, ended: 0 });
  // The notices are purged after 90 days; the key is the sequence's own.
  getDb().exec('DELETE FROM notifications');
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 0, ended: 0 });
  assert.equal(told.length, 1);
  assert.ok(run1);
});

test('the stopped event carries the card id tell returned, or null with no chat', async () => {
  const withChat = make(FOUR.slice(0, 2), { askThreadId: 'ask_0000c001' });
  ran(withChat, 1, 'stopped');
  const noChat = make(FOUR.slice(0, 2));
  ran(noChat, 1, 'error');
  const { events, off } = listen();
  try {
    const tell = async (view) => (view.askThreadId ? 'card_0000c001' : null);
    assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 2, ended: 0 });
    const byId = Object.fromEntries(events.map((e) => [e.id, e]));
    assert.deepEqual(byId[withChat.id], { type: 'stopped', id: withChat.id, position: 1, reason: 'stopped', threadId: 'ask_0000c001', cardId: 'card_0000c001' });
    assert.deepEqual(byId[noChat.id], { type: 'stopped', id: noChat.id, position: 1, reason: 'failed', threadId: null, cardId: null });
    // No tell at all: the stop is still told once, with no card.
    const bare = make(FOUR.slice(0, 2));
    ran(bare, 1, 'error');
    await noteSequenceStates({ now: T0 });
    assert.equal(events.at(-1).cardId, null);
    // A tell that throws keeps the key (told once, D6) and still emits the event.
    const throws = make(FOUR.slice(0, 2));
    ran(throws, 1, 'error');
    assert.deepEqual(await noteSequenceStates({ now: T0, tell: async () => { throw new Error('boom'); } }), { stopped: 1, ended: 0 });
    assert.equal(events.at(-1).id, throws.id);
    assert.equal(events.at(-1).cardId, null);
  } finally { off(); }
});

test('the end is told once and removes the staged files', async () => {
  const made = make(FOUR.slice(0, 2), { askThreadId: 'ask_0000e001' });
  await mkdir(sequenceFilesDir(made.id, 1), { recursive: true });
  await writeFile(join(sequenceFilesDir(made.id, 1), 'team-accounts.md'), '# x\n');
  ran(made, 1, 'done');
  ran(made, 2, 'done');
  const { events, off } = listen();
  try {
    assert.deepEqual(await noteSequenceStates({ now: T0 + MIN }), { stopped: 0, ended: 1 });
    assert.equal(seqRow(made.id).ended_at, new Date(T0 + MIN).toISOString());
    assert.equal(existsSync(sequenceFilesDir(made.id)), false);
    assert.deepEqual(events, [{ type: 'ended', id: made.id, threadId: 'ask_0000e001' }]);
    assert.deepEqual(await noteSequenceStates({ now: T0 + 2 * MIN }), { stopped: 0, ended: 0 });
    assert.equal(events.length, 1);
    // A done member still committing its work keeps the sequence open.
    const busy = make(FOUR.slice(0, 2));
    ran(busy, 1, 'done');
    const last = ran(busy, 2, 'done');
    assert.deepEqual(await noteSequenceStates({ now: T0, isLive: (id) => id === last }), { stopped: 0, ended: 0 });
    assert.equal(seqRow(busy.id).ended_at, null);
  } finally { off(); }
});

test('two reads that overlap end a sequence once: the read held in a tell meets an end the other read already wrote', async () => {
  const stopped = make(FOUR.slice(0, 2));
  ran(stopped, 1, 'error');
  const finished = make(FOUR.slice(0, 2), { now: T0 + MIN });   // read after `stopped` (created_at order)
  ran(finished, 1, 'done');
  ran(finished, 2, 'done');
  const { events, off } = listen();
  try {
    let release;
    const held = new Promise((r) => { release = r; });
    const first = noteSequenceStates({ now: T0 + MIN, tell: async () => { await held; return null; } });
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(await noteSequenceStates({ now: T0 + MIN }), { stopped: 0, ended: 1 });
    release();
    assert.deepEqual(await first, { stopped: 1, ended: 0 });
    assert.equal(events.filter((e) => e.type === 'ended').length, 1);
  } finally { off(); }
});

test('Retry on a failed member: a new ticket after the run before, the old run in attempts, the next member re-pointed, the same staged paths', async () => {
  const made = make();
  const run1 = ran(made, 1, 'done');
  const run2 = ran(made, 2, 'error');
  const before = memberRow(made.id, 2);
  const r = await retryMember(made.id, { actor: 'bo', now: T0 + MIN, resume: noResume });
  assert.equal(r.ok, true, r.error);
  const row = memberRow(made.id, 2);
  assert.notEqual(row.ticket_id, before.ticket_id);
  assert.equal(row.pipeline_id, null);
  assert.deepEqual(JSON.parse(row.attempts), [run2]);
  const t = ticketOf(made.id, 2);
  assert.equal(t.status, 'scheduled');
  assert.deepEqual(t.after, { kind: 'pipeline', id: run1, policy: 'hold' });
  assert.equal(t.sourceFromPrevious, true);
  assert.equal(t.request.sourceBranch, undefined);
  assert.deepEqual(t.request, JSON.parse(before.request), 'the member\'s stored request, its staged paths included');
  assert.deepEqual(t.request.internal.extrasPaths, ['/staged/2/team-accounts.md']);
  assert.deepEqual(ticketOf(made.id, 3).after, { kind: 'ticket', id: row.ticket_id, policy: 'hold' }, 'the next member waits for the new one');
  assert.equal(getTicket(before.ticket_id).status, 'fired', 'the failed run\'s ticket stays as it was');
  assert.equal(r.view.stop, null);
  assert.equal(r.view.members[1].state, 'waiting');
  assert.equal(r.view.members[1].attempts, 1);
});

test('Retry on a failed member 1: a new ticket due now with the source branch', async () => {
  const made = make();
  const run1 = ran(made, 1, 'error');
  const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume });
  assert.equal(r.ok, true, r.error);
  const t = ticketOf(made.id, 1);
  assert.equal(t.after, null);
  assert.equal(t.runAt, new Date(T0 + MIN).toISOString());
  assert.equal(t.request.sourceBranch, 'main');
  assert.deepEqual(JSON.parse(memberRow(made.id, 1).attempts), [run1]);
  assert.deepEqual(ticketOf(made.id, 2).after, { kind: 'ticket', id: t.id, policy: 'hold' });
});

test('Retry on a member the person stopped: the same as a failure', async () => {
  const made = make();
  const run1 = ran(made, 1, 'done');
  const run2 = ran(made, 2, 'stopped');
  assert.equal(readRunSequence(made.id).stop.reason, 'stopped');
  const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(ticketOf(made.id, 2).after, { kind: 'pipeline', id: run1, policy: 'hold' });
  assert.deepEqual(JSON.parse(memberRow(made.id, 2).attempts), [run2]);
  // A member that never started: its still-open ticket is canceled, and no attempt is added.
  const never = make(FOUR.slice(0, 2));
  getDb().prepare("UPDATE scheduled_runs SET status = 'failed' WHERE id = ?").run(never.members[0].ticketId);
  assert.equal(readRunSequence(never.id).stop.reason, 'not-started');
  const n = await retryMember(never.id, { now: T0 + MIN, resume: noResume });
  assert.equal(n.ok, true, n.error);
  assert.deepEqual(JSON.parse(memberRow(never.id, 1).attempts), []);
  assert.equal(ticketOf(never.id, 1).status, 'scheduled');
});

test('Skip on Billing data skips Billing page; the sequence is done when nothing is left', async () => {
  const made = make();
  ran(made, 1, 'done');
  ran(made, 2, 'done');
  ran(made, 3, 'error');
  const stop = readRunSequence(made.id).stop;
  assert.deepEqual(stop.alsoSkips, ['Billing page'], 'the message names them first');
  const ticket4 = memberRow(made.id, 4).ticket_id;
  const r = skipMember(made.id, { actor: 'bo', now: T0 + MIN });
  assert.equal(r.ok, true, r.error);
  assert.ok(memberRow(made.id, 3).skipped_at);
  assert.ok(memberRow(made.id, 4).skipped_at);
  assert.equal(getTicket(ticket4).status, 'canceled');
  assert.deepEqual(r.view.members.map((m) => m.state), ['done', 'done', 'skipped', 'skipped']);
  assert.equal(r.view.state, 'done');
  assert.deepEqual(await noteSequenceStates({ now: T0 + MIN }), { stopped: 0, ended: 1 });
});

test('Skip on Invites: Billing data\'s ticket now waits after Roles\' run', () => {
  const made = make();
  const run1 = ran(made, 1, 'done');
  ran(made, 2, 'error');
  const ticket4 = ticketOf(made.id, 4);
  const r = skipMember(made.id, { now: T0 + MIN });
  assert.equal(r.ok, true, r.error);
  assert.ok(memberRow(made.id, 2).skipped_at);
  assert.equal(memberRow(made.id, 3).skipped_at, null, 'Billing data builds on Roles, not on Invites');
  assert.deepEqual(ticketOf(made.id, 3).after, { kind: 'pipeline', id: run1, policy: 'hold' });
  assert.equal(ticketOf(made.id, 3).sourceFromPrevious, true);
  assert.deepEqual(ticketOf(made.id, 4).after, ticket4.after, 'Billing page still waits for Billing data');
  assert.equal(r.view.state, 'waiting');
  assert.equal(r.view.stop, null);
});

test('Skip on member 1 with nothing finished: member 2 gets a new ticket due now from the source branch', () => {
  const made = make([{ title: 'Roles', dependsOn: [] }, { title: 'Invites', dependsOn: [] }, { title: 'Exports', dependsOn: [] }]);
  ran(made, 1, 'error');
  const old2 = memberRow(made.id, 2).ticket_id;
  const r = skipMember(made.id, { now: T0 + MIN });
  assert.equal(r.ok, true, r.error);
  const t = ticketOf(made.id, 2);
  assert.notEqual(t.id, old2);
  assert.equal(getTicket(old2).status, 'canceled');
  assert.equal(t.after, null);
  assert.equal(t.runAt, new Date(T0 + MIN).toISOString());
  assert.equal(t.request.sourceBranch, 'main');
  assert.deepEqual(ticketOf(made.id, 3).after, { kind: 'ticket', id: t.id, policy: 'hold' }, 'the member after it is re-pointed');
  // Skip 1 of a line where a later member builds on a skipped one: the member after the skipped one waits for the
  // nearest one left before it.
  const five = make([{ title: 'A', dependsOn: [] }, { title: 'B', dependsOn: [] }, { title: 'C', dependsOn: [2] }, { title: 'D', dependsOn: [] }]);
  const a = ran(five, 1, 'done');
  ran(five, 2, 'error');
  const s = skipMember(five.id, { now: T0 + MIN });
  assert.equal(s.ok, true, s.error);
  assert.deepEqual(s.view.members.map((m) => m.state), ['done', 'skipped', 'skipped', 'waiting']);
  assert.deepEqual(ticketOf(five.id, 4).after, { kind: 'pipeline', id: a, policy: 'hold' });
});

test('Cancel the rest: every waiting ticket canceled, canceled_at set, a working member untouched, the canceled members\' folders removed', async () => {
  const made = make();
  for (const k of [1, 2, 3, 4]) await mkdir(sequenceFilesDir(made.id, k), { recursive: true });
  ran(made, 1, 'done');
  ran(made, 2, 'running');
  const [t3, t4] = [memberRow(made.id, 3).ticket_id, memberRow(made.id, 4).ticket_id];
  const r = cancelRest(made.id, { actor: 'bo', now: T0 + MIN });
  assert.equal(r.ok, true, r.error);
  assert.equal(getTicket(t3).status, 'canceled');
  assert.equal(getTicket(t4).status, 'canceled');
  assert.equal(seqRow(made.id).canceled_at, new Date(T0 + MIN).toISOString());
  assert.equal(getTicket(made.members[1].ticketId).status, 'fired');
  assert.deepEqual(r.view.members.map((m) => m.state), ['done', 'working', 'canceled', 'canceled']);
  assert.equal(r.view.state, 'canceled');
  assert.ok(existsSync(sequenceFilesDir(made.id, 1)));
  assert.ok(existsSync(sequenceFilesDir(made.id, 2)));
  assert.equal(existsSync(sequenceFilesDir(made.id, 3)), false);
  assert.equal(existsSync(sequenceFilesDir(made.id, 4)), false);
  assert.deepEqual(cancelRest(made.id, { now: T0 + MIN }), { ok: false, error: 'This run sequence was canceled.' });
});

test('Cancel the rest while member 2\'s ticket is firing: member 2 starts with its plan and its files, and its folder goes once its run is known', async () => {
  const made = make();
  ran(made, 1, 'done');
  const staged = join(sequenceFilesDir(made.id, 2), 'team-accounts.fig');
  await mkdir(sequenceFilesDir(made.id, 2), { recursive: true });
  await writeFile(staged, 'fig');
  await mkdir(sequenceFilesDir(made.id, 3), { recursive: true });
  const t2 = made.members[1].ticketId;
  getDb().prepare("UPDATE scheduled_runs SET status = 'firing' WHERE id = ?").run(t2);
  const r = cancelRest(made.id, { now: T0 + MIN });
  assert.equal(r.ok, true, r.error);
  assert.equal(getTicket(t2).status, 'firing', 'a starting member is left alone');
  assert.ok(existsSync(staged), 'its run still copies its files');
  assert.equal(existsSync(sequenceFilesDir(made.id, 3)), false);
  // The boot sweep keeps a canceled sequence's folder while a member is starting…
  sweepCanceledSequenceFiles();
  assert.ok(existsSync(staged));
  // …and the folder goes once its run is known (its run has its own copy).
  const pid = nextPid();
  seedPipelineRow({ id: pid, projectKey: KEY, title: 'Invites', status: 'running', startedAt: new Date(T0).toISOString() });
  markTicketFired(t2, { pipelineId: pid, now: T0 + MIN });
  noteMemberPipeline(t2, pid);
  assert.equal(existsSync(sequenceFilesDir(made.id, 2)), false);
  await mkdir(sequenceFilesDir(made.id, 1), { recursive: true });
  sweepCanceledSequenceFiles();
  assert.equal(existsSync(sequenceFilesDir(made.id)), false, 'the sweep removes a canceled sequence with no starting member');
});

test('Retry and Skip on a sequence that is not stopped answer This run sequence is not stopped.', async () => {
  const made = make();
  ran(made, 1, 'running');
  const notStopped = { ok: false, error: 'This run sequence is not stopped.' };
  assert.deepEqual(await retryMember(made.id, { resume: noResume }), notStopped);
  assert.deepEqual(skipMember(made.id), notStopped);
  assert.deepEqual(await retryMember('seq_000000000000', { resume: noResume }), { ok: false, error: 'No run sequence seq_000000000000.' });
  assert.deepEqual(skipMember('nope'), { ok: false, error: 'No run sequence nope.' });
  assert.deepEqual(cancelRest('seq_000000000000'), { ok: false, error: 'No run sequence seq_000000000000.' });
  const done = make(FOUR.slice(0, 2));
  ran(done, 1, 'done');
  ran(done, 2, 'done');
  const isDone = { ok: false, error: 'This run sequence is done.' };
  assert.deepEqual(await retryMember(done.id, { resume: noResume }), isDone);
  assert.deepEqual(skipMember(done.id), isDone);
  assert.deepEqual(cancelRest(done.id), isDone);
  cancelRest(made.id);
  assert.deepEqual(skipMember(made.id), { ok: false, error: 'This run sequence was canceled.' });
});

test('a paused member holds the line without a stop, and once it is done the next ticket fires', async () => {
  const made = make(FOUR.slice(0, 2));
  const run1 = ran(made, 1, 'paused');
  assert.equal(readRunSequence(made.id).state, 'needs-you');
  assert.deepEqual(stoppedSequences(), []);
  assert.deepEqual(await noteSequenceStates({ now: T0, tell: async () => { throw new Error('no stop to tell'); } }), { stopped: 0, ended: 0 });
  const fired = [];
  const start = async (t) => { fired.push(t.id); return { ok: true }; };
  await runDueTickets({ now: T0 + MIN, start });
  assert.deepEqual(fired, [], 'the next member waits');
  // Retry through the API resumes the paused member: the same run goes on.
  const resumed = [];
  const r = await retryMember(made.id, { resume: async (pid) => { resumed.push(pid); return { ok: true }; } });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(resumed, [run1]);
  assert.equal(memberRow(made.id, 1).ticket_id, made.members[0].ticketId, 'no new ticket');
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(run1);
  await runDueTickets({ now: T0 + 2 * MIN, start });
  assert.deepEqual(fired, [made.members[1].ticketId]);
});

test('M5: a member whose ticket fired but never got a run is working for three minutes, then stops not-started, and Retry re-tickets it', async () => {
  const made = make(FOUR.slice(0, 2));
  const t1 = made.members[0].ticketId;
  markTicketFired(t1, { now: T0 });   // the harness threw before createPipeline: no pipeline id, no row
  const told = [];
  const tell = async (view, stop) => { told.push(stop); return null; };
  assert.equal(readRunSequence(made.id, { now: T0 + 2 * MIN }).state, 'working');
  assert.deepEqual(await noteSequenceStates({ now: T0 + 2 * MIN, tell }), { stopped: 0, ended: 0 });
  assert.equal(readRunSequence(made.id, { now: T0 + 2 * MIN, isLive: (id) => id === t1 }).state, 'working');
  // Still live in this process: still working, whatever the clock says.
  assert.deepEqual(await noteSequenceStates({ now: T0 + 10 * MIN, isLive: (id) => id === t1, tell }), { stopped: 0, ended: 0 });
  // Retry and Skip read the same clock and the same live probe: not stopped yet.
  assert.deepEqual(await retryMember(made.id, { now: T0 + 2 * MIN, resume: noResume }), { ok: false, error: SEQUENCE_REFUSALS.notStopped });
  assert.deepEqual(skipMember(made.id, { now: T0 + 10 * MIN, isLive: (id) => id === t1 }), { ok: false, error: SEQUENCE_REFUSALS.notStopped });
  assert.deepEqual(await noteSequenceStates({ now: T0 + 10 * MIN, tell }), { stopped: 1, ended: 0 });
  assert.equal(told[0].position, 1);
  assert.equal(told[0].reason, 'not-started');
  const r = await retryMember(made.id, { now: T0 + 10 * MIN, resume: noResume });
  assert.equal(r.ok, true, r.error);
  const t = ticketOf(made.id, 1);
  assert.notEqual(t.id, t1, 'a new ticket');
  assert.equal(t.status, 'scheduled');
  assert.equal(t.request.sourceBranch, 'main');
  assert.deepEqual(ticketOf(made.id, 2).after, { kind: 'ticket', id: t.id, policy: 'hold' });
});

test('an archived run before a waiting member stops the line at that member with could not start', async () => {
  const made = make(FOUR.slice(0, 2));
  const run1 = ran(made, 1, 'done');
  getDb().prepare('UPDATE pipelines SET archived_at = ? WHERE id = ?').run(new Date(T0).toISOString(), run1);
  const told = [];
  await noteSequenceStates({ now: T0, tell: async (view, stop) => { told.push(stop); return null; } });
  assert.equal(told.length, 1);
  assert.equal(told[0].position, 2);
  assert.equal(told[0].reason, 'not-started');
  assert.equal(told[0].run, null);
  assert.equal(sequenceStopHead({ title: told[0].title, reason: told[0].reason }), '“Invites” could not start');
});

test('memberRunNumber (chat flow C15): a growing sequence numbers its build runs from 1 and its planning run has none; a plain one keeps positions', () => {
  const plan = { position: 1, title: 'Plan', plans: true };
  const grown = { grow: { state: 'done' }, members: [plan, { position: 2, title: 'Roles' }, { position: 3, title: 'Invites' }] };
  assert.deepEqual(grown.members.map((m) => memberRunNumber(grown, m)), [null, 1, 2]);
  const plain = { grow: null, members: [{ position: 1 }, { position: 2 }, { position: 4 }] };
  assert.deepEqual(plain.members.map((m) => memberRunNumber(plain, m)), [1, 2, 4]);
  assert.equal(memberRunNumber(grown, null), null);
  assert.equal(memberRunNumber(grown, { position: 9 }), null, 'a member that is not the view\'s has no number');
});

test('M7: with the run before the stop archived, Retry and Skip refuse and say what to do; the stop is told once', async () => {
  const made = make();
  const run1 = ran(made, 1, 'done');
  getDb().prepare('UPDATE pipelines SET archived_at = ? WHERE id = ?').run(new Date(T0).toISOString(), run1);
  const told = [];
  const tell = async (view, stop) => { told.push(stop); return null; };
  await noteSequenceStates({ now: T0, tell });
  assert.equal(told.length, 1);
  const ticket2 = memberRow(made.id, 2).ticket_id;
  for (let press = 0; press < 2; press++) {
    const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume });
    assert.deepEqual(r, { ok: false, error: SEQUENCE_REFUSALS.archivedBefore(1) });
    assert.equal(r.error, 'Run 1 was archived, and its branch with it. Retry and Skip build on that branch, so cancel the rest instead.');
    await noteSequenceStates({ now: T0 + MIN, tell });
  }
  assert.equal(memberRow(made.id, 2).ticket_id, ticket2, 'no new ticket');
  assert.equal(told.length, 1, 'the stop is not told again');
  const sk = skipMember(made.id, { now: T0 + MIN });
  assert.deepEqual(sk, { ok: false, error: SEQUENCE_REFUSALS.archivedBefore(1) });
  for (const k of [2, 3, 4]) assert.equal(memberRow(made.id, k).skipped_at, null, `member ${k} is not skipped`);
  // Cancel the rest still answers.
  assert.equal(cancelRest(made.id, { now: T0 + MIN }).ok, true);
});

// ── Chat flow C15: the answers to a growing sequence's stop ────────────────────────────────────────────────────────

const GROW = { v: 1, workflowId: 'wf_build', shared: {}, state: 'pending' };
/** A growing sequence: one member, its planning run. */
const makeGrowing = (over = {}) => make([{ title: 'Plan: Team accounts', dependsOn: [] }], { grow: GROW, ...over });
const setGrow = (id, g) => getDb().prepare('UPDATE run_sequences SET grow = ? WHERE id = ?').run(JSON.stringify({ ...GROW, ...g }), id);
const growOf = (id) => JSON.parse(seqRow(id).grow);
/** The build runs as growth writes them: member 2 due now from the source branch, each later one after the ticket before. */
function grownWith(made, titles) {
  let before = null;
  titles.forEach((title, i) => {
    const k = i + 2;
    const request = { ...req(title, k), ...(k === 2 ? { sourceBranch: 'main' } : {}) };
    const t = createTicket({ title, projectDir: DIR, request, createdBy: 'ana', now: T0,
      ...(k === 2 ? { runAtMs: T0 } : { after: { kind: 'ticket', id: before }, afterPolicy: 'hold', sourceFromPrevious: true }) });
    getDb().prepare("INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id) VALUES (?, ?, ?, '[]', ?, ?)")
      .run(made.id, k, title, JSON.stringify(request), t.id);
    made.members.push({ position: k, ticketId: t.id });
    before = t.id;
  });
  setGrow(made.id, { state: 'done', plans: titles.length });
}
const OPEN = { state: 'held', reason: 'open-plans', plans: 3, open: [{ id: 'invites', title: 'Invites' }] };
/** growSequences' deps where the build workflow wf_build takes a plan (its Task step seeds the plan store). */
const TAKES_PLANS = { readWorkflow: async (id) => (id === 'wf_build' ? { id, name: 'Build it', nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }] } : null) };

test('a growth stop is told once, keyed grow:{reason}:{member 1\'s ticket}; a pending growth tells nothing and ends nothing', async () => {
  const made = makeGrowing();
  ran(made, 1, 'done');
  const told = [];
  const tell = async (view, stop) => { told.push({ view, stop }); return null; };
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 0, ended: 0 }, 'growth pending: working, not done');
  assert.equal(seqRow(made.id).ended_at, null);
  setGrow(made.id, OPEN);
  assert.deepEqual(stoppedSequences({ now: T0 }), [{ id: made.id, position: 1, reason: 'open-plans' }]);
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 1, ended: 0 });
  assert.equal(seqRow(made.id).stop_key, `grow:open-plans:${made.members[0].ticketId}`);
  assert.deepEqual(told[0].stop, { position: 1, title: 'Plan: Team accounts', reason: 'open-plans', ticketId: made.members[0].ticketId,
    run: told[0].stop.run, projectDir: DIR, waiting: 0, alsoSkips: [] });
  assert.deepEqual(told[0].view.grow, { state: 'held', workflowId: 'wf_build', reason: 'open-plans', plans: 3, open: [{ id: 'invites', title: 'Invites' }] });
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 0, ended: 0 }, 'told once');
  // Another reason at the same ticket is a new stop (Build anyway that could not queue its plans).
  setGrow(made.id, { state: 'failed', reason: 'refused', text: 'Run 3: gone' });
  assert.deepEqual(await noteSequenceStates({ now: T0, tell }), { stopped: 1, ended: 0 });
});

test('Retry on a growth stop plans again: a new ticket for member 1, due now from the source branch, and grow back to pending', async () => {
  const made = makeGrowing();
  const plan1 = ran(made, 1, 'done');
  setGrow(made.id, OPEN);
  const before = memberRow(made.id, 1);
  const r = await retryMember(made.id, { actor: 'bo', now: T0 + MIN, resume: noResume, deps: TAKES_PLANS });
  assert.equal(r.ok, true, r.error);
  const row = memberRow(made.id, 1);
  assert.notEqual(row.ticket_id, before.ticket_id);
  assert.deepEqual(JSON.parse(row.attempts), [plan1]);
  const t = ticketOf(made.id, 1);
  assert.equal(t.status, 'scheduled');
  assert.equal(t.after, null);
  assert.equal(t.request.sourceBranch, 'main');
  assert.deepEqual(growOf(made.id), GROW, 'pending again; the stop\'s reason, count and open plans are gone');
  assert.equal(r.view.stop, null);
  assert.equal(r.view.state, 'waiting');
  // A planning run that failed is an ordinary stop: Retry re-tickets it and the growth stays pending.
  const two = makeGrowing();
  ran(two, 1, 'error');
  const again = await retryMember(two.id, { now: T0 + MIN, resume: noResume, deps: TAKES_PLANS });
  assert.equal(again.ok, true, again.error);
  assert.deepEqual(growOf(two.id), GROW);
});

test('Plan again while the build workflow cannot take the plans: refused with the growth\'s sentence and no new planning run; put back, it plans again', async () => {
  const GONE = 'The workflow "wf_build" no longer exists. Pick another one.';
  let reads = 0;
  const gone = { readWorkflow: async () => { reads += 1; return null; } };
  const tickets = () => getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n;
  const made = makeGrowing();
  ran(made, 1, 'done');
  setGrow(made.id, { state: 'failed', reason: 'refused', text: GONE });
  const before = memberRow(made.id, 1);
  const n0 = tickets();
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: gone }), { ok: false, error: GONE });
  assert.equal(memberRow(made.id, 1).ticket_id, before.ticket_id, 'member 1 keeps its ticket');
  assert.equal(tickets(), n0, 'no new ticket: no paid planning run');
  assert.deepEqual(growOf(made.id), { ...GROW, state: 'failed', reason: 'refused', text: GONE }, 'the stop stays');
  // A workflow that no longer takes a plan, and one the start's own gate refuses (a disabled plugin's).
  const noPlan = { readWorkflow: async (id) => ({ id, name: 'Default', nodes: [{ id: 'n_task', kind: 'task', config: {} }] }) };
  const r1 = await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: noPlan });
  assert.equal(r1.ok, false);
  assert.match(r1.error, /Default/);
  const gated = { ...TAKES_PLANS, runnableRefusal: async () => ({ error: 'its plugin is disabled' }) };
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: gated }),
    { ok: false, error: 'The workflow "wf_build" cannot run in a run sequence: its plugin is disabled.' });
  // Any growth stop (open plans), and Retry of a failed planning run: the same check.
  setGrow(made.id, OPEN);
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: gone }), { ok: false, error: GONE });
  const failed = makeGrowing();
  ran(failed, 1, 'error');
  assert.deepEqual(await retryMember(failed.id, { now: T0 + MIN, resume: noResume, deps: gone }), { ok: false, error: GONE });
  assert.equal(tickets(), n0 + 1, 'still no new ticket (the second sequence made its own one)');
  // Put back: Plan again starts the new planning run.
  setGrow(made.id, { state: 'failed', reason: 'refused', text: GONE });
  const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: TAKES_PLANS });
  assert.equal(r.ok, true, r.error);
  assert.notEqual(memberRow(made.id, 1).ticket_id, before.ticket_id);
  assert.deepEqual(growOf(made.id), GROW);
  // A build run's stop starts no planning run: its Retry reads no workflow.
  const built = makeGrowing();
  ran(built, 1, 'done');
  grownWith(built, ['Invites']);
  ran(built, 2, 'error');
  reads = 0;
  assert.equal((await retryMember(built.id, { now: T0 + MIN, resume: noResume, deps: gone })).ok, true);
  assert.equal(reads, 0);
});

test('Plan again while the planning workflow can no longer leave plans: refused with the door\'s sentence and no new planning run', async () => {
  // Member 1's request names wf_default (req). The build workflow takes the plans; the planning one is read live.
  const planning = { id: 'wf_default', name: 'Plan it', nodes: [{ id: 'n_task', kind: 'task', config: {} }] };
  const readWorkflow = async (id) => (id === 'wf_default' ? planning : TAKES_PLANS.readWorkflow(id));
  const asked = [];
  const leaves = (yes) => ({ readWorkflow, leavesPlans: async (tpl) => { asked.push(tpl.id); return yes; } });
  const tickets = () => getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n;
  const NO_PLANS = 'The workflow "Plan it" leaves no plan index (plans.json), so nothing can be built from it.';
  const made = makeGrowing();
  ran(made, 1, 'done');
  setGrow(made.id, { state: 'failed', reason: 'no-plans', text: 'Run a0000001 left no plan index (plans.json).' });
  const before = memberRow(made.id, 1);
  const n0 = tickets();
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: leaves(false) }), { ok: false, error: NO_PLANS });
  assert.deepEqual(asked, ['wf_default'], 'the planning workflow of member 1\'s request was asked');
  assert.equal(memberRow(made.id, 1).ticket_id, before.ticket_id, 'member 1 keeps its ticket');
  assert.equal(tickets(), n0, 'no new ticket: no paid planning run');
  // Gone, or refused by the start's own gate: the same sentences as the build workflow's.
  const gone = { readWorkflow: async (id) => (id === 'wf_default' ? null : TAKES_PLANS.readWorkflow(id)), leavesPlans: async () => true };
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: gone }),
    { ok: false, error: 'The workflow "wf_default" no longer exists. Pick another one.' });
  const gated = { readWorkflow, leavesPlans: async () => true, runnableRefusal: async (id) => (id === 'wf_default' ? { error: 'its graph is invalid' } : null) };
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: gated }),
    { ok: false, error: 'The workflow "wf_default" cannot run in a run sequence: its graph is invalid.' });
  // A failed planning run's Retry: the same check.
  const failed = makeGrowing();
  ran(failed, 1, 'error');
  assert.deepEqual(await retryMember(failed.id, { now: T0 + MIN, resume: noResume, deps: leaves(false) }), { ok: false, error: NO_PLANS });
  assert.equal(tickets(), n0 + 1, 'still no new ticket (the second sequence made its own one)');
  // A request that names no workflow runs wf_default, as a start does: that one is asked.
  const bare = makeGrowing();
  ran(bare, 1, 'done');
  setGrow(bare.id, { state: 'failed', reason: 'no-plans', text: 'x' });
  const plain = { ...JSON.parse(memberRow(bare.id, 1).request) };
  delete plain.workflowId;
  getDb().prepare('UPDATE run_sequence_members SET request = ? WHERE sequence_id = ? AND position = 1').run(JSON.stringify(plain), bare.id);
  asked.length = 0;
  assert.deepEqual(await retryMember(bare.id, { now: T0 + MIN, resume: noResume, deps: leaves(false) }), { ok: false, error: NO_PLANS });
  assert.deepEqual(asked, ['wf_default']);
  // Its output put back: Plan again starts the new planning run.
  const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: leaves(true) });
  assert.equal(r.ok, true, r.error);
  assert.notEqual(memberRow(made.id, 1).ticket_id, before.ticket_id);
});

test('Plan again reads the facts again after its workflow check: a sequence canceled meanwhile makes no ticket', async () => {
  const made = makeGrowing();
  ran(made, 1, 'done');
  setGrow(made.id, { state: 'failed', reason: 'no-plans', text: 'x' });
  const tickets = () => getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n;
  const n0 = tickets();
  const canceling = { readWorkflow: async (id) => {
    getDb().prepare('UPDATE run_sequences SET canceled_at = ? WHERE id = ?').run(new Date(T0).toISOString(), made.id);
    return TAKES_PLANS.readWorkflow(id);
  } };
  assert.deepEqual(await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: canceling }), { ok: false, error: SEQUENCE_REFUSALS.canceled });
  assert.equal(tickets(), n0, 'no new ticket');
  // The failed planning run going again meanwhile (resumed elsewhere): no longer stopped, no ticket.
  const failed = makeGrowing();
  const pid = ran(failed, 1, 'error');
  const n1 = tickets();
  const resumed = { readWorkflow: async (id) => {
    getDb().prepare("UPDATE pipelines SET status = 'running' WHERE id = ?").run(pid);
    return TAKES_PLANS.readWorkflow(id);
  } };
  assert.deepEqual(await retryMember(failed.id, { now: T0 + MIN, resume: noResume, deps: resumed }), { ok: false, error: SEQUENCE_REFUSALS.notStopped });
  assert.equal(tickets(), n1, 'no new ticket');
});

test('after Plan again, a second stop for open plans is told again', async () => {
  const made = makeGrowing();
  ran(made, 1, 'done');
  setGrow(made.id, OPEN);
  const tell = async () => null;
  assert.equal((await noteSequenceStates({ now: T0, tell })).stopped, 1);
  assert.equal((await retryMember(made.id, { now: T0 + MIN, resume: noResume, deps: TAKES_PLANS })).ok, true);
  made.members[0].ticketId = memberRow(made.id, 1).ticket_id;
  ran(made, 1, 'done');
  setGrow(made.id, OPEN);
  assert.equal((await noteSequenceStates({ now: T0 + 2 * MIN, tell })).stopped, 1, 'a new planning run, a new stop');
  assert.equal(seqRow(made.id).stop_key, `grow:open-plans:${made.members[0].ticketId}`);
});

test('Cancel the rest works on a growth stop (it is not This run sequence is done.)', async () => {
  for (const g of [OPEN, { state: 'failed', reason: 'no-plans', text: 'x' }, { state: 'pending' }]) {
    const made = makeGrowing();
    ran(made, 1, 'done');
    setGrow(made.id, g);
    const r = cancelRest(made.id, { now: T0 + MIN });
    assert.equal(r.ok, true, `${g.state}: ${r.error}`);
    assert.equal(r.view.state, 'canceled');
  }
  // Grown and every build run done: done, as before.
  const made = makeGrowing();
  ran(made, 1, 'done');
  grownWith(made, ['Invites']);
  ran(made, 2, 'done');
  assert.deepEqual(cancelRest(made.id, { now: T0 + MIN }), { ok: false, error: 'This run sequence is done.' });
});

test('Skip answers Nothing to build without its plans. Plan again or cancel the rest. on a growth stop and on a failed planning run', () => {
  const made = makeGrowing();
  ran(made, 1, 'done');
  setGrow(made.id, { state: 'failed', reason: 'no-plans', text: 'x' });
  assert.deepEqual(skipMember(made.id, { now: T0 + MIN }), { ok: false, error: 'Nothing to build without its plans. Plan again or cancel the rest.' });
  assert.equal(SEQUENCE_REFUSALS.nothingToBuild, 'Nothing to build without its plans. Plan again or cancel the rest.');
  const failed = makeGrowing();
  ran(failed, 1, 'error');
  assert.deepEqual(skipMember(failed.id, { now: T0 + MIN }), { ok: false, error: 'Nothing to build without its plans. Plan again or cancel the rest.' });
  assert.equal(memberRow(failed.id, 1).skipped_at, null);
});

test('the first build run starts from the source branch, also when the planning run kept a branch of its own: the planning run is never the run before', async () => {
  const made = makeGrowing();
  ran(made, 1, 'done');
  grownWith(made, ['Invites', 'Billing']);
  ran(made, 2, 'error');
  const r = await retryMember(made.id, { now: T0 + MIN, resume: noResume });
  assert.equal(r.ok, true, r.error);
  const t = ticketOf(made.id, 2);
  assert.equal(t.after, null, 'due now, not after the planning run');
  assert.equal(t.request.sourceBranch, 'main');
  // Skip the first build run: the next one gets a new ticket due now from the source branch.
  const two = makeGrowing();
  ran(two, 1, 'done');
  grownWith(two, ['Invites', 'Billing']);
  ran(two, 2, 'error');
  assert.equal(skipMember(two.id, { now: T0 + MIN }).ok, true);
  const next = ticketOf(two.id, 3);
  assert.equal(next.after, null);
  assert.equal(next.request.sourceBranch, 'main');
  // A build run's stop is told with the plain key and Skip works on it.
  assert.equal(readRunSequence(two.id).members[1].state, 'skipped');
});
