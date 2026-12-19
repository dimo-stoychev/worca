// test/ask-api-sequence-wake.test.mjs — a run sequence's stop and end wake the chat that started it once (plan 06 C18,
// 06-4; the plan of record's Δ1-Δ4) over WORCA_MOCK with no flag set. Sequences are made with plan 04's
// createRunSequence, members are linked with origin `sequence` (linkRun plus the server's attachAskFollower, as
// linkMemberRun does) and driven by fake EventEmitter orchestrators; the sequence's events come from the core's
// noteSequenceStates, or are emitted by hand (Δ2). The test calls startRunEventListeners itself (Δ3). HOME and
// USERPROFILE are temp dirs set BEFORE the server import: chat.replyToRuns is read from settings.json under HOME.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { _resetForTests as closeDbForTests, getDb } from '../src/core/db.mjs';
import { createThread, linkRun, listMessages, findRunQuestionCards } from '../src/core/ask/store.mjs';
import { projectKey } from '../src/core/store.mjs';
import { markTicketFired } from '../src/core/scheduler.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';

const ENV_KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_MOCK', 'WORCA_FLAGS', 'WORCA_BROKER_URL'];
const prevEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let homeDir, srv, base, mod, wake, seqs, dispose;

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-seqwake-'));
  Object.assign(process.env, { HOME: homeDir, USERPROFILE: homeDir, WORCA_HOME: join(homeDir, 'wh'), WORCA_TEST_ALLOW_HOME_FALLBACK: '1',
    WORCA_MOCK: '1' });
  delete process.env.WORCA_FLAGS;
  delete process.env.WORCA_BROKER_URL;
  closeDbForTests();
  mod = await import('../ui/server.mjs');
  wake = await import('../ui/routes/chat/run-events.mjs');
  seqs = await import('../src/core/run-sequences.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  dispose = wake.startRunEventListeners();
});

after(async () => {
  await idle();
  dispose?.();
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  mod.runs.clear();
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const k of ENV_KEYS) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  closeDbForTests();
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
});

const idle = async () => {
  for (let i = 0; i < 1000 && [...mod._testing.askJobs.values()].some((j) => j.status === 'running'); i++) await new Promise((r) => setTimeout(r, 10));
};
const tick = () => new Promise((r) => setImmediate(r));
async function settle() { for (let i = 0; i < 5; i++) await tick(); await idle(); }
async function waitFor(pred, ms = 10000) {
  const t0 = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
}

const DIR = '/tmp/worca-seq-wake-proj';
const KEY = projectKey(DIR);
const LATER = Date.now() + 86_400_000;   // member 1's ticket is not due: nothing fires it
const STEPPER = { version: 2, graph: { nodes: [{ id: 'n_split', label: 'Split' }] }, steps: [] };
let pidN = 0;

/** A sequence `Team accounts` started from a chat (or from none), its members not started yet. */
function sequence({ chat = true, titles = ['Roles', 'Invites', 'Billing'] } = {}) {
  const thread = chat ? createThread({}) : null;
  const made = seqs.createRunSequence({ id: seqs.newSequenceId(), title: 'Team accounts', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: {},
    members: titles.map((title) => ({ title, request: { projectDir: DIR, title, prompt: title, mock: true }, dependsOn: [] })),
    askThreadId: thread ? thread.id : null, now: LATER });
  return { thread, made, id: made.id };
}

/** Member `position` became a run with `status` (its row, its fired ticket). `live`: a runs-Map entry with a fake
 *  orchestrator, linked to the chat with origin `sequence` and followed, as linkMemberRun does. */
function ran(s, position, status, { live = false } = {}) {
  const pid = `5e${(++pidN).toString(16).padStart(6, '0')}`;
  seedPipelineRow({ id: pid, projectKey: KEY, title: `run ${position}`, status, startedAt: new Date().toISOString() });
  const ticketId = s.made.members[position - 1].ticketId;
  markTicketFired(ticketId, { pipelineId: pid });
  seqs.noteMemberPipeline(ticketId, pid);
  if (!live) return { pid };
  const runId = `uuid-seqwake-${pidN}`;
  const orch = new EventEmitter();
  orch.state = { id: pid, title: `run ${position}`, status: 'running', stepper: STEPPER };
  orch.getState = () => ({ ...orch.state });
  orch.answer = () => true;
  orch.stop = (by = null) => { orch.state.lastAction = { kind: 'stop', by, at: new Date().toISOString() }; orch.state.status = 'stopped'; };
  const entry = { id: runId, runId, kind: 'run', orch, pipelineId: pid, title: `run ${position}`, status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: null, projectDir: DIR };
  mod.runs.set(runId, entry);
  linkRun(s.thread.id, { runId, cardId: null, pipelineId: pid, status: 'running', phase: null, origin: 'sequence' });
  mod._testing.attachAskFollower(orch, { threadId: s.thread.id, runId, cardId: null });
  return { pid, runId, orch, entry };
}
const setStatus = (pid, status) => getDb().prepare('UPDATE pipelines SET status = ? WHERE id = ?').run(status, pid);
const wakes = (threadId) => listMessages(threadId).filter((m) => m.role === 'user' && (m.blocks || []).some((b) => b.kind === 'notice' && b.event === 'run'));
const firstLines = (threadId) => wakes(threadId).map((m) => m.text.split('\n'));
/** The core's own reading of every open sequence: emits `stopped` / `ended` through onSequenceEvent. */
const note = () => seqs.noteSequenceStates();

test('a member that ends well wakes nothing; the event ended wakes once with sequence-ended', async () => {
  await idle();
  const s = sequence({ titles: ['Roles', 'Invites'] });
  const m1 = ran(s, 1, 'running', { live: true });
  m1.orch.emit('done', { status: 'done' });
  await settle();
  assert.equal(wakes(s.thread.id).length, 0, 'a member\'s end never wakes');
  setStatus(m1.pid, 'done');
  await note();
  await settle();
  assert.equal(wakes(s.thread.id).length, 0, 'the sequence is not done yet: no event, no wake');
  ran(s, 2, 'done');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" is done: 2 of 2 runs built.`);
  const row = wakes(s.thread.id)[0];
  assert.deepEqual(row.blocks, [{ kind: 'notice', synthetic: true, quiet: true, event: 'run', text: 'Run sequence "Team accounts" is done' }]);
  await note();   // told once: ended_at is set, the sequence is no longer read
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('a member fails: no run wake; the event stopped wakes once with sequence-stopped', async () => {
  await idle();
  const s = sequence();
  const m1 = ran(s, 1, 'running', { live: true });
  m1.orch.emit('error', { message: 'boom' });
  await settle();
  assert.equal(wakes(s.thread.id).length, 0, 'the failed member itself wakes nothing');
  setStatus(m1.pid, 'error');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" stopped at run 1 of 3, "Roles": it failed.`);
  assert.equal(lines[1], '2 runs after it wait.');
  assert.equal(lines[2], 'Its card offers Retry, Skip and Cancel the rest; only the person decides.');
  await note();   // the stop is claimed once
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('a member the person stopped: the event stopped wakes nothing (Δ4: POST /api/stop); after a restart neither', async () => {
  await idle();
  const s = sequence();
  const m1 = ran(s, 1, 'running', { live: true });
  const r = await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runId: m1.runId }) });
  assert.equal(r.status, 200, await r.text());
  assert.ok(m1.orch.state.lastAction && m1.orch.state.lastAction.by, 'the stop route recorded who stopped it');
  setStatus(m1.pid, 'stopped');
  await note();
  await settle();
  assert.equal(wakes(s.thread.id).length, 0);
  assert.deepEqual(await wake.wakeSequenceStop({ type: 'stopped', id: s.id, position: 1, reason: 'stopped', threadId: s.thread.id, cardId: null }),
    { skipped: 'person' });
  // After a restart no live entry is left and the stored state keeps no stop's lastAction: a person (D7).
  mod.runs.delete(m1.runId);
  assert.deepEqual(await wake.wakeSequenceStop({ type: 'stopped', id: s.id, position: 1, reason: 'stopped', threadId: s.thread.id, cardId: null }),
    { skipped: 'person' });
  await settle();
  assert.equal(wakes(s.thread.id).length, 0);
});

test('a member Worca stopped (orch.stop(\'worca\')): the event stopped wakes once; the last run says so', async () => {
  await idle();
  const s = sequence({ titles: ['Roles', 'Invites'] });
  ran(s, 1, 'done');
  const m2 = ran(s, 2, 'running', { live: true });
  m2.orch.stop('worca');
  setStatus(m2.pid, 'stopped');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" stopped at run 2 of 2, "Invites": it was stopped.`);
  assert.equal(lines[1], 'It was the last run.');
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('a member the reviewer stopped (state.reviewStop, no recorded action): the event stopped wakes once', async () => {
  await idle();
  const s = sequence({ titles: ['Roles', 'Invites'] });
  ran(s, 1, 'done');
  const m2 = ran(s, 2, 'running', { live: true });
  m2.orch.state.reviewStop = { reason: 'the plan said stop', nodeId: 'n_check' };
  m2.orch.state.status = 'stopped';
  getDb().prepare('UPDATE pipelines SET outcome = ? WHERE id = ?').run(JSON.stringify({ reviewStop: m2.orch.state.reviewStop }), m2.pid);
  setStatus(m2.pid, 'stopped');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" stopped at run 2 of 2, "Invites": it was stopped by the reviewer: the plan said stop.`);
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('an ended event for a canceled sequence, or with no chat, wakes nothing (Δ2: emitted by hand)', async () => {
  await idle();
  const s = sequence({ titles: ['Roles', 'Invites'] });
  ran(s, 1, 'done');
  ran(s, 2, 'done');
  getDb().prepare('UPDATE run_sequences SET canceled_at = ? WHERE id = ?').run(new Date().toISOString(), s.id);
  seqs.emitSequenceEvent({ type: 'ended', id: s.id, threadId: s.thread.id });
  await settle();
  assert.equal(wakes(s.thread.id).length, 0);
  assert.deepEqual(await wake.wakeSequenceEnd({ type: 'ended', id: s.id, threadId: s.thread.id }), { skipped: 'canceled' });

  const lone = sequence({ chat: false, titles: ['Roles', 'Invites'] });
  ran(lone, 1, 'done');
  ran(lone, 2, 'error');
  let started = 0;
  wake._testing.start = async () => { started += 1; return { ok: true, assistantMessageId: null, job: null }; };
  try {
    await note();   // both of its events carry no chat
    seqs.emitSequenceEvent({ type: 'ended', id: lone.id, threadId: null });
    await settle();
    assert.equal(await wake.wakeSequenceEnd({ type: 'ended', id: lone.id, threadId: null }), null);
    assert.equal(await wake.wakeSequenceStop({ type: 'stopped', id: lone.id, position: 2, reason: 'failed', threadId: null, cardId: null }), null);
    assert.equal(started, 0);
  } finally { wake._testing.start = null; }
});

test('a member asks: its question card and one asked wake', async () => {
  await idle();
  const s = sequence();
  const m1 = ran(s, 1, 'running', { live: true });
  const q = { type: 'question', id: 'q1', kind: 'clarify', nodeId: 'n_split', agent: 'splitter', questions: [{ id: 'q', question: 'Write these four plans?' }] };
  m1.entry.pendingQuestion = q;
  m1.orch.emit('question', q);
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run ${m1.pid} "run 1" asks the person: A question from Split.`);
  assert.equal(findRunQuestionCards(m1.pid, 'q1').filter((c) => c.threadId === s.thread.id).length, 1, 'one question card');
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('Δ3: startRunEventListeners is idempotent: a second call adds no listener and returns the same dispose', async () => {
  await idle();
  assert.equal(wake.startRunEventListeners(), dispose);
  assert.equal(wake.startRunEventListeners(), dispose);
  const s = sequence({ titles: ['Roles', 'Invites'] });
  ran(s, 1, 'error');
  let started = 0;
  wake._testing.start = async () => { started += 1; return { ok: true, assistantMessageId: null, job: null }; };
  try {
    seqs.emitSequenceEvent({ type: 'stopped', id: s.id, position: 1, reason: 'failed', threadId: s.thread.id, cardId: null });
    await settle();
    assert.equal(started, 1, 'one listener, one wake');
  } finally { wake._testing.start = null; }
});

test('Δ1: memberTitle and waiting come from the view\'s stop when it is the event\'s member, else from the member at the position', async () => {
  await idle();
  // Member 4 already works (its ticket fired early): the view's stop counts it among the runs after the stop, the
  // fallback counts only the members still waiting, so the two sources tell apart.
  const s = sequence({ titles: ['Roles', 'Invites', 'Billing', 'Exports'] });
  ran(s, 1, 'error');
  ran(s, 4, 'running');
  const texts = [];
  wake._testing.start = async ({ text }) => { texts.push(text.split('\n')); return { ok: true, assistantMessageId: null, job: null }; };
  try {
    await wake.wakeSequenceStop({ type: 'stopped', id: s.id, position: 1, reason: 'failed', threadId: s.thread.id, cardId: null });
    assert.equal(texts[0][0], `[worca event] run sequence ${s.id} "Team accounts" stopped at run 1 of 4, "Roles": it failed.`);
    assert.equal(texts[0][1], '3 runs after it wait.', 'the view\'s stop: every later member not skipped');
    // An event for another position (the view's stop moved on meanwhile): the member at that position, its later
    // members still waiting.
    await wake.wakeSequenceStop({ type: 'stopped', id: s.id, position: 2, reason: 'not-started', threadId: s.thread.id, cardId: null });
    assert.equal(texts[1][0], `[worca event] run sequence ${s.id} "Team accounts" stopped at run 2 of 4, "Invites": it could not start.`);
    assert.equal(texts[1][1], '1 run after it waits.', 'the fallback: only Billing still waits, Exports works');
  } finally { wake._testing.start = null; }
});

test('bootMaintenance starts the listeners: after it, one stopped event wakes once', async () => {
  await idle();
  dispose();
  await mod.bootMaintenance({ log: () => {} });
  const s = sequence({ titles: ['Roles', 'Invites'] });
  ran(s, 1, 'error');
  let started = 0;
  wake._testing.start = async () => { started += 1; return { ok: true, assistantMessageId: null, job: null }; };
  try {
    seqs.emitSequenceEvent({ type: 'stopped', id: s.id, position: 1, reason: 'failed', threadId: s.thread.id, cardId: null });
    await settle();
    assert.equal(started, 1);
  } finally {
    wake._testing.start = null;
    dispose = wake.startRunEventListeners();   // the boot's own subscription (idempotent): after() disposes it
  }
});

// ── A sequence that grows (chat flow C15): member 1 plans, the build runs come after ─────────────────────────────────

/** A growing sequence started from a chat: its planning run is member 1; `grow` is stored as given. */
function growing(grow) {
  const thread = createThread({});
  const made = seqs.createRunSequence({ id: seqs.newSequenceId(), title: 'Team accounts', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: {},
    grow, askThreadId: thread.id, now: LATER,
    members: [{ title: 'Plan: Team accounts', request: { projectDir: DIR, title: 'Plan', prompt: 'Plan it', mock: true }, dependsOn: [] }] });
  return { thread, made, id: made.id };
}
const GROW = { v: 1, workflowId: 'wf_build_plan', shared: {}, state: 'pending' };

test('a growth stop wakes once with its sentence and the answers line; never a count, never "It was the last run."', async () => {
  await idle();
  const s = growing({ ...GROW, state: 'held', reason: 'open-plans', plans: 3, open: [{ id: 'invites', title: 'Invites' }] });
  ran(s, 1, 'done');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" stopped: “Plan: Team accounts” has 3 plans. 1 still have open points: Invites. Build anyway, or plan again.`);
  assert.equal(lines[1], 'Its card offers the answers; only the person decides.');
  assert.ok(!lines.includes('It was the last run.'));
  assert.equal(wakes(s.thread.id)[0].blocks[0].text, 'Run sequence "Team accounts" stopped at its planning run');
  await note();   // told once
  await settle();
  assert.equal(wakes(s.thread.id).length, 1);
});

test('a growing sequence\'s planning run that failed wakes as its planning run, no Skip; the ended wake counts build runs only', async () => {
  await idle();
  const s = growing(GROW);
  ran(s, 1, 'error');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(s.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${s.id} "Team accounts" stopped at its planning run, "Plan: Team accounts": it failed.`);
  assert.equal(lines[1], 'Its card offers Retry and Cancel the rest; only the person decides.');
  // Grown, its two build runs done: "2 of 2 runs built", the planning run not counted.
  const g = growing({ ...GROW, state: 'done', plans: 2 });
  const { createTicket } = await import('../src/core/scheduler.mjs');
  const ins = getDb().prepare('INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id) VALUES (?, ?, ?, ?, ?, ?)');
  const tickets = [];
  for (const [k, title] of [[2, 'Roles'], [3, 'Invites']]) {
    const t = createTicket({ title, projectDir: DIR, request: { prompt: title }, runAtMs: LATER, now: LATER });
    ins.run(g.id, k, title, '[]', '{}', t.id);
    tickets.push(t.id);
  }
  g.made.members.push({ position: 2, ticketId: tickets[0] }, { position: 3, ticketId: tickets[1] });
  for (const k of [1, 2, 3]) ran(g, k, 'done');
  await note();
  const [end] = await waitFor(() => { const w = firstLines(g.thread.id); return w.length ? w : null; });
  assert.equal(end[0], `[worca event] run sequence ${g.id} "Team accounts" is done: 2 of 2 runs built.`);
});

test('a build run of a growing sequence stops: its position and the total count build runs', async () => {
  await idle();
  const g = growing({ ...GROW, state: 'done', plans: 2 });
  const { createTicket } = await import('../src/core/scheduler.mjs');
  const t2 = createTicket({ title: 'Roles', projectDir: DIR, request: { prompt: 'Roles' }, runAtMs: LATER, now: LATER });
  const t3 = createTicket({ title: 'Invites', projectDir: DIR, request: { prompt: 'Invites' }, after: { kind: 'ticket', id: t2.id }, afterPolicy: 'hold', now: LATER });
  const ins = getDb().prepare('INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(g.id, 2, 'Roles', '[]', '{}', t2.id);
  ins.run(g.id, 3, 'Invites', '[2]', '{}', t3.id);
  g.made.members.push({ position: 2, ticketId: t2.id }, { position: 3, ticketId: t3.id });
  ran(g, 1, 'done');
  ran(g, 2, 'error');
  await note();
  const [lines] = await waitFor(() => { const w = firstLines(g.thread.id); return w.length ? w : null; });
  assert.equal(lines[0], `[worca event] run sequence ${g.id} "Team accounts" stopped at run 1 of 2, "Roles": it failed.`);
  assert.equal(lines[1], '1 run after it waits.');
  assert.equal(wakes(g.thread.id)[0].blocks[0].text, 'Run sequence "Team accounts" stopped at run 1 of 2');
});
