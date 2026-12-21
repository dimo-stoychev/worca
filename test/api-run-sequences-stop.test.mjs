// test/api-run-sequences-stop.test.mjs — the one message over the real server (plan 04 C8, README S17), 04-3a: the
// person stops member 1 and the line stops; the stop is told once, as one `sequence_stopped` notice and one
// `sequence-stop` card in the chat that started the sequence; Retry from the card and Cancel the rest from the group
// page's route flip the open card. Booted like test/api-run-sequences-card.test.mjs (mock mode, no scheduler timer).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { readServerSource } from '../src/core/read-server-source.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';

useTempHome(after); // outer isolation: the runs finish ASYNC in-process
useSandboxHome(after); // settings.json resolves under HOME, never the developer's

let homeDir, prevHome, srv, base, wsBase, mod, runs, getDb, store, routes, notifications, conversations;
let dir, gitKey, branch;
const JSONH = { 'Content-Type': 'application/json' };
const post = async (p, b) => {
  const r = await fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b ?? {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

async function until(fn, ms = 30000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('condition never became true');
    await new Promise((r) => setTimeout(r, 25));
  }
}
async function rmWithRetry(d) {
  for (let i = 0; i < 12; i++) {
    try { await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); return; }
    catch { await new Promise((r) => setTimeout(r, 25)); }
  }
}

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-seq-stop-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs'); // imported => no port bind, no scheduler timer
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });   // no flag gates the chat's reply to a card's run: off in this HOME
  ({ runs } = mod);
  ({ getDb } = await import('../src/core/db.mjs'));
  store = await import('../src/core/ask/store.mjs');
  routes = await import('../ui/routes/runs/run-sequences.mjs');
  notifications = await import('../src/core/notifications.mjs');
  conversations = await import('../src/core/chat/conversations.mjs');
  const { addProject } = await import('../src/core/projects.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
  dir = gitDir('seq-stop');
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  gitKey = (await addProject({ name: 'Team app', path: dir })).find((p) => p.name === 'Team app').key;
});
after(async () => {
  if (runs) await stopAndSettle(runs);
  if (srv) await Promise.race([
    new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
    new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
  ]);
  delete process.env.WORCA_MOCK;
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rmWithRetry(homeDir);
  await rmWithRetry(dir);
});

let cardN = 0;
/** A proposed `run-sequence` card (S19) that names its branch, in a fresh chat. */
function sequenceCard() {
  const thread = store.createThread();
  const id = `card_5f${String(++cardN).padStart(6, '0')}`;
  const card = {
    type: 'run-sequence', title: 'Team accounts', projectKey: gitKey, projectName: 'Team app', projectDir: dir,
    workflowId: 'wf_default', workflowName: 'Default', steps: ['Plan', 'Implement'], sourceBranch: branch,
    pr: { open: 'none', mode: 'one' }, named: [],
    members: [
      { position: 1, title: 'Roles and permissions', brief: 'Add roles', dependsOn: [] },
      { position: 2, title: 'Invites', brief: 'Add invites', dependsOn: [1] },
    ],
  };
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state: 'proposed', card }] });
  return { askThreadId: thread.id, askCardId: id };
}
const memberRows = (id) => getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(id);
const stopNotices = () => notifications.listNotifications({ limit: 1000 }).filter((n) => n.kind === 'sequence_stopped');
const stopCards = (threadId) => store.listMessages(threadId).flatMap((m) => (m.blocks || [])
  .filter((b) => b && b.kind === 'card' && b.card && b.card.type === 'sequence-stop'));

/** Stop member `position`'s current run as the person does (POST /api/stop), and wait for its row to read stopped. */
async function stopMember(id, position) {
  const ticket = await until(() => { const m = memberRows(id)[position - 1]; return runs.get(m.ticket_id) ? m.ticket_id : null; });
  const entry = runs.get(ticket);
  const pid = await until(() => entry.pipelineId);
  const r = await post('/api/stop', { runId: ticket });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await until(() => entry.settled);
  await until(() => getDb().prepare('SELECT status FROM pipelines WHERE id = ?').get(pid)?.status === 'stopped');
  return { ticket, pid };
}

let line = null; // the sequence the tests walk: started, stopped, retried, stopped again, canceled

test('the person stops member 1: one notification sequence_stopped “Roles and permissions” was stopped. 1 run after it is waiting., and one sequence-stop card in the chat', async () => {
  const link = sequenceCard();
  const ws = new WebSocket(`${wsBase}?threadId=${link.askThreadId}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  try {
    const made = await post('/api/run-sequences', link);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const id = made.body.id;
    const { ticket, pid } = await stopMember(id, 1);
    await mod.schedulerTick();   // the tick reads the sequences' states (and the chain nudge may have already)
    const notice = await until(() => stopNotices().find((n) => n.ticketId === ticket));
    assert.equal(notice.message, '“Roles and permissions” was stopped. 1 run after it is waiting.');
    assert.equal(notice.title, 'Team accounts');
    assert.equal(notice.severity, 'problem');
    assert.equal(notice.pipelineId, pid);
    assert.equal(notice.projectDir, dir);
    const cards = await until(() => (stopCards(link.askThreadId).length ? stopCards(link.askThreadId) : null));
    assert.equal(cards.length, 1);
    assert.equal(cards[0].state, 'proposed');
    assert.deepEqual(cards[0].card, { type: 'sequence-stop', sequenceId: id, position: 1, title: 'Roles and permissions', reason: 'stopped',
      waiting: 1, alsoSkips: ['Invites'] });
    // Told once: more ticks tell nothing more.
    await mod.schedulerTick();
    await routes.noteSequenceStatesNow();
    assert.equal(stopNotices().filter((n) => n.ticketId === ticket).length, 1);
    assert.equal(stopCards(link.askThreadId).length, 1);
    // The card reaches open tabs as an unread assistant row.
    const frame = await until(() => frames.find((f) => f.type === 'ask-message' && f.threadId === link.askThreadId
      && (f.message?.blocks || []).some((b) => b && b.id === cards[0].id)));
    assert.equal(frame.unread, true);
    assert.equal(getDb().prepare('SELECT stop_key FROM run_sequences WHERE id = ?').get(id).stop_key, `1:${ticket}`);
    line = { id, link, ticket, pid, cardId: cards[0].id };
  } finally { ws.close(); }
});

test('the chat\'s context names the stop card by its head (Δ1), never as a run card', async () => {
  assert.ok(line, 'the first test stopped a sequence');
  const ctx = await mod._testing.resolveAskContext(line.link.askThreadId, {});
  const card = (ctx.cards || []).find((c) => c.id === line.cardId);
  assert.deepEqual(card, { id: line.cardId, type: 'sequence-stop', state: 'proposed', summary: '“Roles and permissions” was stopped' });
});

test('the stop card is never dismissed through the cards route: 409, it stays the one open message (integration reach)', async () => {
  assert.ok(line, 'the first test stopped a sequence');
  const r = await post(`/api/ask/threads/${line.link.askThreadId}/cards/${line.cardId}`, { state: 'dismissed' });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.deepEqual(r.body, { error: 'Answer it with Retry, Skip or Cancel the rest.' });
  assert.equal(stopCards(line.link.askThreadId).find((c) => c.id === line.cardId).state, 'proposed');
});

test('Retry from the card flips it to applied, resolves the notice, and the line goes on', async () => {
  assert.ok(line, 'the first test stopped a sequence');
  const r = await post(`/api/run-sequences/${line.id}/retry`, { askThreadId: line.link.askThreadId, askCardId: line.cardId });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.ok, true);
  assert.equal(r.body.view.id, line.id);
  assert.equal(r.body.view.stop, null);
  const block = store.findCard(line.link.askThreadId, line.cardId).block;
  assert.equal(block.state, 'applied');
  assert.equal(block.card.result.verb, 'retry');
  assert.match(block.card.result.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(block.card.title, 'Roles and permissions', 'the rest of the card is kept');
  const notice = stopNotices().find((n) => n.ticketId === line.ticket);
  assert.ok(notice.resolvedAt, 'the notice is resolved');
  const m1 = memberRows(line.id)[0];
  assert.notEqual(m1.ticket_id, line.ticket);
  assert.deepEqual(JSON.parse(m1.attempts), [line.pid]);
  assert.ok(runs.get(m1.ticket_id), 'member 1 runs again: the route ticked');
  // Pressed again: no longer stopped. A proposed stop card the request names is flipped to "No longer stopped".
  store.appendMessage(line.link.askThreadId, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: 'card_5fff0001', state: 'proposed', card: { type: 'sequence-stop', sequenceId: line.id, position: 1,
      title: 'Roles and permissions', reason: 'stopped', waiting: 1, alsoSkips: [] } }] });
  const again = await post(`/api/run-sequences/${line.id}/retry`, { askThreadId: line.link.askThreadId, askCardId: 'card_5fff0001' });
  assert.equal(again.status, 409);
  assert.deepEqual(again.body, { error: 'This run sequence is not stopped.' });
  const stale = store.findCard(line.link.askThreadId, 'card_5fff0001').block;
  assert.equal(stale.state, 'applied');
  assert.equal(stale.card.result.verb, 'none');
  line.ticket = m1.ticket_id;
});

test('Cancel the rest from the group page\'s route flips the open card too', async () => {
  assert.ok(line, 'the first test stopped a sequence');
  const { ticket } = await stopMember(line.id, 1);
  assert.equal(ticket, line.ticket);
  await routes.noteSequenceStatesNow();
  const open = await until(() => stopCards(line.link.askThreadId).find((b) => b.state === 'proposed'));
  assert.equal(stopNotices().filter((n) => n.ticketId === ticket).length, 1, 'the second stop is told once too');
  const waiting = memberRows(line.id)[1].ticket_id;
  const r = await post(`/api/run-sequences/${line.id}/cancel`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.view.state, 'canceled');
  const block = store.findCard(line.link.askThreadId, open.id).block;
  assert.equal(block.state, 'applied');
  assert.equal(block.card.result.verb, 'cancel');
  assert.equal(getDb().prepare('SELECT status FROM scheduled_runs WHERE id = ?').get(waiting).status, 'canceled');
  assert.ok(stopNotices().find((n) => n.ticketId === ticket).resolvedAt);
  const twice = await post(`/api/run-sequences/${line.id}/cancel`, {});
  assert.equal(twice.status, 409);
  assert.deepEqual(twice.body, { error: 'This run sequence was canceled.' });
});

test('M8: an archived chat gets no stop message and no frame; the notice is still added', async () => {
  const thread = store.createThread();
  store.setArchived(thread.id, true);
  const got = [];
  const ws = { OPEN: 1, readyState: 1, send: (t) => got.push(JSON.parse(t)) };
  mod._testing.sockets.add(ws);
  const before = store.listMessages(thread.id).length;
  const notices = stopNotices().length;
  let cardId;
  try {
    cardId = await routes.tellSequenceStop({ id: 'seq_00000000a8c1', title: 'Archived line', askThreadId: thread.id },
      { position: 1, title: 'Roles', reason: 'failed', ticketId: null, run: null, projectDir: dir, waiting: 1, alsoSkips: [] });
  } finally { mod._testing.sockets.delete(ws); }
  assert.equal(cardId, null);
  assert.equal(store.listMessages(thread.id).length, before, 'no assistant row');
  assert.deepEqual(got.filter((fr) => fr.type === 'ask-message'), [], 'no unread frame');
  assert.equal(stopNotices().length, notices + 1);
  // The same chat, unarchived, gets its card.
  store.setArchived(thread.id, false);
  const again = await routes.tellSequenceStop({ id: 'seq_00000000a8c1', title: 'Archived line', askThreadId: thread.id },
    { position: 1, title: 'Roles', reason: 'failed', ticketId: null, run: null, projectDir: dir, waiting: 1, alsoSkips: [] });
  assert.match(again, /^card_/);
});

test('the notice names the reviewer and its reason; a person\'s stop keeps today\'s message', async () => {
  const lastMessage = () => stopNotices()[0].message;
  const stop = { position: 1, title: 'Roles', reason: 'stopped', ticketId: null, run: null, projectDir: dir, waiting: 2, alsoSkips: [] };
  await routes.tellSequenceStop({ id: 'seq_00000000a8c2', title: 'Line' }, { ...stop, by: 'reviewer', reviewReason: 'why.' });
  assert.equal(lastMessage(), '“Roles” was stopped by the reviewer: why. 2 runs after it are waiting.');
  await routes.tellSequenceStop({ id: 'seq_00000000a8c3', title: 'Line' }, stop);
  assert.equal(lastMessage(), '“Roles” was stopped. 2 runs after it are waiting.');
  await routes.tellSequenceStop({ id: 'seq_00000000a8c5', title: 'Line' }, { ...stop, by: 'reviewer', reviewReason: 'k'.repeat(1200) });
  assert.equal(lastMessage(), `“Roles” was stopped by the reviewer: ${'k'.repeat(499)}… 2 runs after it are waiting.`);
});

test("M8: two sequences stopped in one chat: answering A's card leaves B's card open", async () => {
  const seq = await import('../src/core/run-sequences.mjs');
  const { seedPipelineRow } = await import('./helpers/db-seed.mjs');
  const scheduler = await import('../src/core/scheduler.mjs');
  const thread = store.createThread();
  const make = (title, k) => seq.createRunSequence({ id: seq.newSequenceId(), title, projectKey: gitKey, projectDir: dir, sourceBranch: branch,
    pr: { open: 'none', mode: 'one' }, askThreadId: thread.id, askCardId: `card_5f9a00${k}0`, actor: 'ana',
    members: ['One', 'Two'].map((t) => ({ title: `${title} ${t}`, request: { projectDir: dir, title: t, workflowId: 'wf_default', prompt: t }, dependsOn: [] })) });
  const A = make('Alpha', 1);
  const B = make('Beta', 2);
  for (const [s, pid] of [[A, 'a8c10001'], [B, 'a8c10002']]) {
    seedPipelineRow({ id: pid, projectKey: gitKey, title: 'stopped', status: 'stopped', startedAt: new Date().toISOString() });
    scheduler.markTicketFired(s.members[0].ticketId, { pipelineId: pid });
    seq.noteMemberPipeline(s.members[0].ticketId, pid);
  }
  await routes.noteSequenceStatesNow();
  const cardOfSeq = (id) => stopCards(thread.id).find((b) => b.card.sequenceId === id);
  assert.ok(cardOfSeq(A.id) && cardOfSeq(B.id), 'both stops are told in the chat');
  const r = await post(`/api/run-sequences/${A.id}/cancel`, { askThreadId: thread.id, askCardId: cardOfSeq(A.id).id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(cardOfSeq(A.id).state, 'applied');
  assert.equal(cardOfSeq(B.id).state, 'proposed', "B is still stopped: its message stays live");
  const rb = await post(`/api/run-sequences/${B.id}/cancel`, {});
  assert.equal(rb.status, 200, JSON.stringify(rb.body));
  assert.equal(cardOfSeq(B.id).state, 'applied');
});

test('a second answer while the first is still out is refused as busy, and changes nothing', async () => {
  const link = sequenceCard();
  const made = await post('/api/run-sequences', link);
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const id = made.body.id;
  const { ticket } = await stopMember(id, 1);
  await routes.noteSequenceStatesNow();
  // The first Retry re-tickets member 1 at once, then waits for the scheduler pass that starts it.
  const first = post(`/api/run-sequences/${id}/retry`, {});
  for (let i = 0; memberRows(id)[0].ticket_id === ticket; i++) {
    assert.ok(i < 200000, 'the first Retry never re-ticketed member 1');
    await new Promise((r) => setImmediate(r));
  }
  const second = await post(`/api/run-sequences/${id}/retry`, {});
  assert.deepEqual(second, { status: 409, body: { error: 'This run sequence is busy. Try again in a moment.' } });
  const r = await first;
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(JSON.parse(memberRows(id)[0].attempts).length, 1, 'one Retry, one new attempt');
  const again = memberRows(id)[0].ticket_id;
  await stopAndSettle(runs, (e) => e === runs.get(again));
});

test('the verbs\' routes: 404 for an unknown sequence before any write, 400 for a bad body', async () => {
  for (const verb of ['retry', 'skip', 'cancel']) {
    const unknown = await post(`/api/run-sequences/seq_000000000000/${verb}`, {});
    assert.equal(unknown.status, 404);
    assert.deepEqual(unknown.body, { error: 'No run sequence seq_000000000000.' });
    const bad = await post(`/api/run-sequences/parity-missing/${verb}`, {});
    assert.equal(bad.status, 404);
  }
  assert.ok(line);
  assert.deepEqual(await post(`/api/run-sequences/${line.id}/skip`, { nope: 1 }), { status: 400, body: { error: 'unknown field "nope"' } });
  assert.deepEqual(await post(`/api/run-sequences/${line.id}/skip`, { askThreadId: 5, askCardId: 'card_00000001' }),
    { status: 400, body: { error: 'invalid askThreadId or askCardId' } });
  assert.deepEqual(await post(`/api/run-sequences/${line.id}/skip`, { askThreadId: line.link.askThreadId }),
    { status: 400, body: { error: 'askThreadId and askCardId must be provided together' } });
});

// Chat flow C15: a growing sequence's growth stop, seeded as the grow pass leaves it (member 1 done, grow held or failed).
// Member 1's request names the shipped planning workflow (wf_plans), as a door's request does: Plan again reads it.
let growN = 0;
async function grownStop(grow) {
  const seq = await import('../src/core/run-sequences.mjs');
  const { markTicketFired } = await import('../src/core/scheduler.mjs');
  const { seedPipelineRow } = await import('./helpers/db-seed.mjs');
  const thread = store.createThread();
  const made = seq.createRunSequence({ id: seq.newSequenceId(), title: 'Grown accounts', projectKey: gitKey, projectDir: dir, sourceBranch: branch,
    pr: {}, askThreadId: thread.id, grow: { v: 1, workflowId: 'wf_build_plan', shared: {}, ...grow },
    members: [{ title: 'Plan accounts', request: { projectDir: dir, title: 'Plan accounts', workflowId: 'wf_plans', prompt: 'Plan it', mock: true }, dependsOn: [] }] });
  const pid = `6a${(++growN).toString(16).padStart(6, '0')}`;
  seedPipelineRow({ id: pid, projectKey: gitKey, title: 'Plan accounts', status: 'done', startedAt: new Date().toISOString() });
  const ticket = made.members[0].ticketId;
  markTicketFired(ticket, { pipelineId: pid });
  seq.noteMemberPipeline(ticket, pid);
  return { id: made.id, threadId: thread.id, ticket, pid };
}
const GROW_SENTENCES = [
  [{ state: 'held', reason: 'open-plans', plans: 3, open: [{ id: 'billing', title: 'Billing' }] },
    '“Plan accounts” has 3 plans. 1 still have open points: Billing. Build anyway, or plan again.'],
  [{ state: 'failed', reason: 'no-plans', text: 'The plan index of run 6a lists no plans.' }, '“Plan accounts” wrote no plans: The plan index of run 6a lists no plans.'],
  [{ state: 'failed', reason: 'too-many', text: 'It wrote 22 plans; a run sequence builds at most 19 after its planning run.' },
    '“Plan accounts”: It wrote 22 plans; a run sequence builds at most 19 after its planning run.'],
  [{ state: 'failed', reason: 'refused', text: 'Run 3: no such workflow.' }, 'The plans of “Plan accounts” could not be queued: Run 3: no such workflow.'],
];

test('chat flow C15: each growth stop is told once, its sentence in the notice and on the card (grow, text); never "It was the last run."', async () => {
  for (const [grow, sentence] of GROW_SENTENCES) {
    const s = await grownStop(grow);
    await routes.noteSequenceStatesNow();
    const notice = await until(() => stopNotices().find((n) => n.ticketId === s.ticket));
    assert.equal(notice.message, sentence, grow.reason);
    assert.equal(notice.title, 'Grown accounts');
    const [card] = stopCards(s.threadId);
    assert.deepEqual([card.card.grow, card.card.text, card.card.reason, card.card.position], [true, sentence, grow.reason, 1], grow.reason);
    assert.equal(getDb().prepare('SELECT stop_key FROM run_sequences WHERE id = ?').get(s.id).stop_key, `grow:${grow.reason}:${s.ticket}`);
    await routes.noteSequenceStatesNow();   // told once
    assert.equal(stopNotices().filter((n) => n.ticketId === s.ticket).length, 1);
    assert.equal(stopCards(s.threadId).length, 1);
  }
});

test('chat flow C15: a planning run that failed is told with its head only, never "It was the last run." (nothing waits after it but its plans)', async () => {
  const s = await grownStop({ state: 'pending' });
  getDb().prepare("UPDATE pipelines SET status = 'error' WHERE id = ?").run(s.pid);
  await routes.noteSequenceStatesNow();
  const notice = await until(() => stopNotices().find((n) => n.ticketId === s.ticket));
  assert.equal(notice.message, '“Plan accounts” failed.');
  const [card] = stopCards(s.threadId);
  assert.equal(card.card.planning, true);
});

test('chat flow C15: Build anyway from the card answers it "build" and resolves the notice; on another stop it is 409, and Skip has nothing to build', async () => {
  const s = await grownStop(GROW_SENTENCES[0][0]);
  await routes.noteSequenceStatesNow();
  const [card] = stopCards(s.threadId);
  const skip = await post(`/api/run-sequences/${s.id}/skip`, {});
  assert.deepEqual(skip, { status: 409, body: { error: 'Nothing to build without its plans. Plan again or cancel the rest.' } });
  // The seeded planning run wrote no index: Build anyway is applied, and the growth then stops for no plans.
  const r = await post(`/api/run-sequences/${s.id}/build`, { askThreadId: s.threadId, askCardId: card.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.view.grow.state, 'failed');
  const answered = stopCards(s.threadId).find((b) => b.id === card.id);
  assert.deepEqual([answered.state, answered.card.result.verb], ['applied', 'build']);
  assert.ok(stopNotices().find((n) => n.ticketId === s.ticket && n.message.includes('has 3 plans')).resolvedAt, 'the notice is resolved');
  const again = await post(`/api/run-sequences/${s.id}/build`, {});
  assert.deepEqual(again, { status: 409, body: { error: 'This run sequence is not waiting on open plans.' } });
  const unknown = await post('/api/run-sequences/seq_000000000000/build', {});
  assert.deepEqual(unknown, { status: 404, body: { error: 'No run sequence seq_000000000000.' } });
});

test('chat flow C15: Plan again (Retry) on a growth stop answers the card "retry" and plans again: a new planning ticket, grow pending', async () => {
  const s = await grownStop(GROW_SENTENCES[1][0]);
  await routes.noteSequenceStatesNow();
  const [card] = stopCards(s.threadId);
  assert.equal(card.card.noRetry, undefined, 'the build workflow takes the plans: Plan again is offered');
  const r = await post(`/api/run-sequences/${s.id}/retry`, { askThreadId: s.threadId, askCardId: card.id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.view.grow.state, 'pending');
  assert.equal(stopCards(s.threadId).find((b) => b.id === card.id).card.result.verb, 'retry');
  const m1 = memberRows(s.id)[0];
  assert.notEqual(m1.ticket_id, s.ticket, 'a new planning run');
  const settled = await until(() => runs.get(m1.ticket_id));
  await stopAndSettle(runs, (e) => e === settled);
});

test('chat flow C15: while the build workflow cannot run (its plugin disabled), the stop card offers only Cancel the rest and Plan again is 409 with the sentence; put back, it plans again', async () => {
  const { readPluginsLock, writePluginsLock } = await import('../src/core/plugins-lock.mjs');
  const lock = readPluginsLock();
  const origin = getDb().prepare('SELECT origin FROM workflows WHERE id = ?').get('wf_build_plan').origin;
  const s = await grownStop({ state: 'failed', reason: 'refused', text: 'Run 2: gone.' });
  // The store still reads the workflow; only the start's own gate (assertRunnableWorkflow) refuses it.
  getDb().prepare('UPDATE workflows SET origin = ? WHERE id = ?').run('plugin:zz-off', 'wf_build_plan');
  writePluginsLock({ ...lock, 'zz-off': { enabled: false } });
  let card;
  try {
    await routes.noteSequenceStatesNow();
    [card] = stopCards(s.threadId);
    assert.equal(card.card.noRetry, true, 'the card offers no Plan again');
    const r = await post(`/api/run-sequences/${s.id}/retry`, { askThreadId: s.threadId, askCardId: card.id });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /^The workflow "wf_build_plan" cannot run in a run sequence: .*plugin "zz-off", which is disabled/);
    assert.equal(memberRows(s.id)[0].ticket_id, s.ticket, 'no new planning run');
    assert.equal(stopCards(s.threadId).find((b) => b.id === card.id).state, 'proposed');
  } finally {
    getDb().prepare('UPDATE workflows SET origin = ? WHERE id = ?').run(origin, 'wf_build_plan');
    writePluginsLock(lock);
  }
  const r = await post(`/api/run-sequences/${s.id}/retry`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const m1 = memberRows(s.id)[0];
  assert.notEqual(m1.ticket_id, s.ticket, 'put back: a new planning run');
  const settled = await until(() => runs.get(m1.ticket_id));
  await stopAndSettle(runs, (e) => e === settled);
});

test('chat flow C15: while the planning workflow leaves no plan index (edited since the start), the stop cards offer only Cancel the rest and Plan again is 409 with the door\'s sentence', async () => {
  const { GRAPH_DEFAULT_WORKFLOW } = await import('../src/core/graph/builtin-workflows.mjs');
  const graph = getDb().prepare('SELECT graph FROM workflows WHERE id = ?').get('wf_plans').graph;
  const noPlans = await grownStop(GROW_SENTENCES[1][0]);
  const failedPlanning = await grownStop({ state: 'pending' });
  getDb().prepare("UPDATE pipelines SET status = 'error' WHERE id = ?").run(failedPlanning.pid);
  // Its plan-writing step removed: the workflow still reads and runs, but nothing writes plans.json.
  getDb().prepare('UPDATE workflows SET graph = ? WHERE id = ?')
    .run(JSON.stringify({ nodes: GRAPH_DEFAULT_WORKFLOW.nodes, wires: GRAPH_DEFAULT_WORKFLOW.wires }), 'wf_plans');
  try {
    await routes.noteSequenceStatesNow();
    for (const s of [noPlans, failedPlanning]) {
      const [card] = stopCards(s.threadId);
      assert.equal(card.card.noRetry, true, 'the card offers no Plan again');
      const r = await post(`/api/run-sequences/${s.id}/retry`, { askThreadId: s.threadId, askCardId: card.id });
      assert.equal(r.status, 409);
      assert.match(r.body.error, /^The workflow ".+" leaves no plan index \(plans\.json\), so nothing can be built from it\.$/);
      assert.equal(memberRows(s.id)[0].ticket_id, s.ticket, 'no new planning run');
      assert.equal(stopCards(s.threadId).find((b) => b.id === card.id).state, 'proposed');
    }
  } finally {
    getDb().prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(graph, 'wf_plans');
  }
});

// Review cycle 3 M3: with workflowTests on, a run uses the live version the person picked, not the draft row. Plan again
// reads both workflows as the run will use them: a live version that cannot plan (or build) is refused, a draft mid-edit
// is not.
test('chat flow C15, workflowTests on: Plan again reads the planning and build workflows\' live versions, not their drafts', async () => {
  const { withLiveVersion } = await import('./helpers/workflow-live.mjs');
  const { GRAPH_DEFAULT_WORKFLOW } = await import('../src/core/graph/builtin-workflows.mjs');
  const refused = async (s, error) => {
    await routes.noteSequenceStatesNow();
    const [card] = stopCards(s.threadId);
    assert.equal(card.card.noRetry, true, 'the card offers no Plan again');
    const r = await post(`/api/run-sequences/${s.id}/retry`, { askThreadId: s.threadId, askCardId: card.id });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.error, error);
    assert.equal(memberRows(s.id)[0].ticket_id, s.ticket, 'no new planning run');
  };
  // The live planning version has no plan-writing step; its draft still has one.
  const noPlans = await grownStop(GROW_SENTENCES[1][0]);
  await withLiveVersion('wf_plans', { live: GRAPH_DEFAULT_WORKFLOW },
    () => refused(noPlans, /^The workflow ".+" leaves no plan index \(plans\.json\), so nothing can be built from it\.$/));
  // The live build version takes no plan; its draft still does.
  const noBuild = await grownStop(GROW_SENTENCES[1][0]);
  await withLiveVersion('wf_build_plan', { live: GRAPH_DEFAULT_WORKFLOW }, () => refused(noBuild, /writes its own plan, so it cannot take one/));
  // The reverse: the planning draft is mid-edit (no plan-writing step), its live version plans. Plan again goes through.
  const midEdit = await grownStop(GROW_SENTENCES[1][0]);
  await withLiveVersion('wf_plans', { draft: GRAPH_DEFAULT_WORKFLOW }, async () => {
    await routes.noteSequenceStatesNow();
    const [card] = stopCards(midEdit.threadId);
    assert.equal(card.card.noRetry, undefined, 'Plan again is offered');
    const r = await post(`/api/run-sequences/${midEdit.id}/retry`, { askThreadId: midEdit.threadId, askCardId: card.id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });
  const m1 = memberRows(midEdit.id)[0];
  assert.notEqual(m1.ticket_id, midEdit.ticket, 'a new planning run');
  const settled = await until(() => runs.get(m1.ticket_id));
  await stopAndSettle(runs, (e) => e === settled);
});

test('sequenceNoticeSkip: true for the channel the sequence\'s chat is bound to, false for any other and for a sequence with no chat', async () => {
  const seq = await import('../src/core/run-sequences.mjs');
  const withChat = seq.createRunSequence({ id: seq.newSequenceId(), title: 'Bound', projectKey: gitKey, projectDir: dir, sourceBranch: branch,
    members: [{ title: 'A', request: { projectDir: dir, prompt: 'a' } }, { title: 'B', request: { projectDir: dir, prompt: 'b' } }],
    askThreadId: store.createThread().id });
  const bareSeq = seq.createRunSequence({ id: seq.newSequenceId(), title: 'Bare', projectKey: gitKey, projectDir: dir, sourceBranch: branch,
    members: [{ title: 'A', request: { projectDir: dir, prompt: 'a' } }, { title: 'B', request: { projectDir: dir, prompt: 'b' } }] });
  const threadId = getDb().prepare('SELECT ask_thread_id FROM run_sequences WHERE id = ?').get(withChat.id).ask_thread_id;
  conversations.createConversation({ plugin: 'tg-chat', channelId: 'main', platform: 'telegram', parentChatId: '100', chatId: '100:7',
    ownerUserId: 'u1', worcaIdentity: 'local', askThreadId: threadId });
  const n = { kind: 'sequence_stopped', ticketId: withChat.members[0].ticketId };
  const dest = (over = {}) => ({ plugin: 'tg-chat', channelId: 'main', chatId: '100:7', ...over });
  assert.equal(routes.sequenceNoticeSkip(n, dest()), true);
  assert.equal(routes.sequenceNoticeSkip(n, dest({ chatId: '100' })), true, 'the chat the conversation lives under');
  assert.equal(routes.sequenceNoticeSkip(n, dest({ chatId: '200' })), false);
  assert.equal(routes.sequenceNoticeSkip(n, dest({ plugin: 'other' })), false);
  assert.equal(routes.sequenceNoticeSkip(n, dest({ channelId: 'side' })), false);
  assert.equal(routes.sequenceNoticeSkip({ ...n, kind: 'missed' }, dest()), false, 'only the stop notice');
  assert.equal(routes.sequenceNoticeSkip({ kind: 'sequence_stopped', ticketId: bareSeq.members[0].ticketId }, dest()), false);
  assert.equal(routes.sequenceNoticeSkip({ kind: 'sequence_stopped', ticketId: 'no-such-ticket' }, dest()), false);
  assert.equal(routes.sequenceNoticeSkip(null, dest()), false);
  // The server hands it to its notifier (C5).
  assert.match(readServerSource(), /createNotifier\(\{[^}]*skipNotice: sequenceNoticeSkip/);
});

test("the chat's stop card carries the reviewer's reason and its summary names it; a person's card has no reason", async () => {
  const stop = { position: 1, title: 'Roles', reason: 'stopped', ticketId: null, run: null, projectDir: dir, waiting: 2, alsoSkips: [] };
  const reviewed = store.createThread();
  await routes.tellSequenceStop({ id: 'seq_00000000a8c4', title: 'Line', askThreadId: reviewed.id }, { ...stop, by: 'reviewer', reviewReason: 'the plan said stop.' });
  const [card] = stopCards(reviewed.id).map((b) => b.card);
  assert.deepEqual(card, { type: 'sequence-stop', sequenceId: 'seq_00000000a8c4', position: 1, title: 'Roles', reason: 'stopped', waiting: 2, alsoSkips: [], reviewReason: 'the plan said stop.' });
  const ctx = await mod._testing.resolveAskContext(reviewed.id, {});
  assert.equal(ctx.cards.find((c) => c.type === 'sequence-stop').summary, '“Roles” was stopped by the reviewer: the plan said stop');
  const person = store.createThread();
  await routes.tellSequenceStop({ id: 'seq_00000000a8c5', title: 'Line', askThreadId: person.id }, stop);
  const [plain] = stopCards(person.id).map((b) => b.card);
  assert.equal(Object.hasOwn(plain, 'reviewReason'), false);
  const ctx2 = await mod._testing.resolveAskContext(person.id, {});
  assert.equal(ctx2.cards.find((c) => c.type === 'sequence-stop').summary, '“Roles” was stopped');
});
