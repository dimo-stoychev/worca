// test/api-run-sequences-card.test.mjs — the card's door of POST /api/run-sequences (plan 04, 04-2): a hand-made
// `run-sequence` card block (README S19) in a chat starts its sequence; the branch rule "Chat runs: source branch"
// (D19); two presses start one sequence; each member's run is linked to the chat with origin `sequence` and no card id,
// and followed (C7, D12). Booted like test/api-run-sequences.test.mjs (mock mode, no scheduler timer).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { WebSocket } from 'ws';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { sequenceInputFromCard } from '../src/core/run-sequence-card.mjs';

useTempHome(after); // outer isolation: the runs finish ASYNC in-process
useSandboxHome(after); // settings.json resolves under HOME, never the developer's

let homeDir, prevHome, srv, base, wsBase, mod, runs, getDb, store, seq, routes, scheduler, writeProjectSettings, gate;
let dir, gitKey, branch;
const PICKED = 'feature/picked'; // a second branch, so a pick differs from the checked-out fallback
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b ?? {}) });
const door = async (b) => { const r = await post('/api/run-sequences', b); return { status: r.status, body: await r.json().catch(() => null) }; };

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
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-seq-card-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs'); // imported => no port bind, no scheduler timer
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });   // no flag gates the chat's reply to a card's run: off in this HOME
  ({ runs } = mod);
  ({ getDb } = await import('../src/core/db.mjs'));
  store = await import('../src/core/ask/store.mjs');
  seq = await import('../src/core/run-sequences.mjs');
  routes = await import('../ui/routes/runs/run-sequences.mjs');
  scheduler = await import('../src/core/scheduler.mjs');
  gate = await import('../src/core/chat-source-branch-gate.mjs');
  ({ writeProjectSettings } = await import('../src/core/settings-cascade.mjs'));
  const { addProject } = await import('../src/core/projects.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  wsBase = `ws://127.0.0.1:${srv.address().port}/ws`;
  dir = gitDir('seq-card');
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim(); // the host's init.defaultBranch
  execFileSync('git', ['branch', PICKED], { cwd: dir });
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

const mode = (m) => writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': m });
let cardN = 0;
/** A proposed `run-sequence` card (S19) in a fresh chat, as plan 05's proposal leaves it. */
function sequenceCard(over = {}, { state = 'proposed' } = {}) {
  const thread = store.createThread();
  const id = `card_5e${String(++cardN).padStart(6, '0')}`;
  const card = {
    type: 'run-sequence', title: 'Team accounts', projectKey: gitKey, projectName: 'Team app', projectDir: dir,
    workflowId: 'wf_default', workflowName: 'Default', steps: ['Plan', 'Implement'], sourceBranch: null,
    pr: { open: null, mode: 'one' }, named: [],
    members: [
      { position: 1, title: 'Roles', brief: 'Add roles', dependsOn: [] },
      { position: 2, title: 'Invites', brief: 'Add invites', dependsOn: [1] },
    ],
    ...over,
  };
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state, card }] });
  return { askThreadId: thread.id, askCardId: id };
}
const cardOf = (link) => store.findCard(link.askThreadId, link.askCardId).block;
const counts = () => ({
  sequences: getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n,
  tickets: getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n,
});
const seqRow = (id) => getDb().prepare('SELECT * FROM run_sequences WHERE id = ?').get(id);
const memberRows = (id) => getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(id);
const ticketRequest = (ticketId) => scheduler.getTicket(ticketId, { withRequest: true }).request;

test('sequenceInputFromCard: members in position order, a plan through planInputOfCard, the named settings only, nodes as the overlay', () => {
  const card = {
    type: 'run-sequence', title: 'T', projectKey: 'k', projectDir: '/p', workflowId: 'wf_x', sourceBranch: null,
    pr: { open: null, mode: 'stacked' }, named: ['engine'], engine: 'claude', nodes: { n_plan: { model: 'm' } },
    members: [
      { position: 2, title: 'B', plan: { from: 'file', name: 'b.md', path: 'docs/b.md', files: [] }, dependsOn: [1], workflowId: 'wf_y' },
      { position: 1, title: 'A', brief: 'Do A', dependsOn: [] },
    ],
  };
  const out = sequenceInputFromCard(card, { threadId: 'ask_00000001', cardId: 'card_00000001', actor: 'pat' });
  assert.deepEqual(out, {
    title: 'T', projectKey: 'k', sourceBranch: null, pr: { open: null, mode: 'stacked' }, workflowId: 'wf_x',
    shared: { engine: 'claude', overlay: { nodes: { n_plan: { model: 'm' } } } },
    members: [{ title: 'A', prompt: 'Do A', dependsOn: [] }, { title: 'B', plan: { file: 'docs/b.md' }, dependsOn: [1], workflowId: 'wf_y' }],
    askThreadId: 'ask_00000001', askCardId: 'card_00000001', actor: 'pat',
  });
  // The branch picked on the card wins over the one the card names; none picked: the card's.
  assert.equal(sequenceInputFromCard({ ...card, sourceBranch: 'main' }, { threadId: 't', cardId: 'c', sourceBranch: 'dev' }).sourceBranch, 'dev');
  assert.equal(sequenceInputFromCard({ ...card, sourceBranch: 'main' }, { threadId: 't', cardId: 'c' }).sourceBranch, 'main');
  assert.equal(sequenceInputFromCard(card, { threadId: 't', cardId: 'c', sourceBranch: 'dev' }).sourceBranch, 'dev');
  // The source that named who pressed rides beside the name, only when the door has one (#1898).
  assert.equal(sequenceInputFromCard(card, { threadId: 't', cardId: 'c', actor: 'pat', actorSource: 'header' }).actorSource, 'header');
  assert.equal('actorSource' in sequenceInputFromCard(card, { threadId: 't', cardId: 'c', actor: 'pat' }), false);
  // A pick under Remote asks for the sync before the start; nothing else carries the key.
  assert.equal(sequenceInputFromCard(card, { threadId: 't', cardId: 'c', sourceBranch: 'dev', syncBeforeStart: true }).syncBeforeStart, true);
  assert.equal('syncBeforeStart' in sequenceInputFromCard(card, { threadId: 't', cardId: 'c', sourceBranch: 'dev' }), false);
  // A run's plan keeps its files; a card with no settings shares nothing.
  const fromRun = sequenceInputFromCard({ members: [{ position: 1, title: 'R', plan: { from: 'run', run: 'ab12cd34', path: 'p.md', files: ['x.md'] } }] },
    { threadId: 't', cardId: 'c' });
  assert.deepEqual(fromRun.members[0].plan, { artifact: { run: 'ab12cd34', path: 'p.md' }, files: ['x.md'] });
  assert.deepEqual(fromRun.shared, {});
});

test('chat flow C16: a plans-first card hands the door plansFirst from its one planning member, never members', () => {
  const card = {
    type: 'run-sequence', title: 'Team accounts', projectKey: 'k', projectDir: '/p', workflowId: 'wf_build', workflowName: 'Build',
    sourceBranch: null, pr: { open: 'draft', mode: 'one' }, named: ['engine'], engine: 'claude',
    plansFirst: { workflowId: 'wf_planning', workflowName: 'Plan the work', steps: ['Plan writer'] },
    members: [{ position: 1, title: 'Plan: Team accounts', brief: 'Team accounts: roles, invites, billing.', dependsOn: [], workflowId: 'wf_planning' }],
  };
  const out = sequenceInputFromCard(card, { threadId: 'ask_00000001', cardId: 'card_00000001', actor: 'pat', sourceBranch: 'dev' });
  assert.deepEqual(out, {
    title: 'Team accounts', projectKey: 'k', sourceBranch: 'dev', pr: { open: 'draft', mode: 'one' }, workflowId: 'wf_build',
    shared: { engine: 'claude' },
    plansFirst: { workflowId: 'wf_planning', prompt: 'Team accounts: roles, invites, billing.', title: 'Plan: Team accounts' },
    askThreadId: 'ask_00000001', askCardId: 'card_00000001', actor: 'pat',
  });
  assert.ok(!('members' in out), 'the door refuses members beside plansFirst');
  // The planning workflow is the card's plansFirst one, whatever the member names.
  const odd = sequenceInputFromCard({ ...card, members: [{ ...card.members[0], workflowId: 'wf_other' }] }, { threadId: 't', cardId: 'c' });
  assert.equal(odd.plansFirst.workflowId, 'wf_planning');
  // A card with no member keeps the door's own refusal (no prompt), never a made-up one.
  const bare = sequenceInputFromCard({ ...card, members: [] }, { threadId: 't', cardId: 'c' });
  assert.deepEqual(bare.plansFirst, { workflowId: 'wf_planning' });
});

let started = null; // the first test's sequence and chat, followed by the link test

test('the card door builds the members from the card, starts them, and flips the card to started with sequenceId', async () => {
  mode('require');
  const link = sequenceCard({ sourceBranch: branch, named: ['guardrails', 'pr'], guardrailsId: 'permissive', pr: { open: 'none', mode: 'one' } });
  const r = await door(link);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ['id']);
  assert.match(r.body.id, /^seq_[0-9a-f]{12}$/);
  const row = seqRow(r.body.id);
  assert.equal(row.title, 'Team accounts');
  assert.equal(row.project_key, gitKey);
  assert.equal(row.source_branch, branch);
  assert.equal(row.pr_open, 'none');
  assert.equal(row.ask_thread_id, link.askThreadId);
  assert.equal(row.ask_card_id, link.askCardId);
  const members = memberRows(r.body.id);
  assert.deepEqual(members.map((m) => [m.position, m.title, JSON.parse(m.depends_on)]), [[1, 'Roles', []], [2, 'Invites', [1]]]);
  const [req1, req2] = members.map((m) => ticketRequest(m.ticket_id));
  assert.equal(req1.prompt, 'Add roles');
  assert.equal(req2.prompt, 'Add invites');
  assert.equal(req1.guardrailsId, 'permissive', 'the named settings reach every member');
  assert.equal(req2.guardrailsId, 'permissive');
  assert.equal(req1.sourceBranch, branch);
  // A card links one ticket: the members' tickets carry no card link (S16).
  for (const req of [req1, req2]) { assert.equal(req.askThreadId, undefined); assert.equal(req.askCardId, undefined); }
  const block = cardOf(link);
  assert.equal(block.state, 'started');
  assert.equal(block.sequenceId, r.body.id);
  assert.equal(block.runId, undefined, 'the sequence card names no run');
  // Member 1 starts by the next tick (Δ2); the door ticked.
  assert.ok(runs.get(members[0].ticket_id), 'member 1 runs');
  started = { id: r.body.id, link, ticket1: members[0].ticket_id };
});

test('when member 1\'s run is known, ask_run_links has a row with origin sequence and no card id, and the follower is attached', async () => {
  assert.ok(started, 'the door test started a sequence');
  const { link, ticket1, id } = started;
  const runLink = await until(() => store.getRunLink(link.askThreadId, ticket1));
  assert.equal(runLink.origin, 'sequence');
  assert.equal(runLink.cardId, null);
  const pid = await until(() => memberRows(id)[0].pipeline_id);
  assert.equal(runLink.pipelineId, pid);
  const followers = [...(mod.askFollowers.get(link.askThreadId) || [])];
  assert.equal(followers.filter((f) => f.runId === ticket1 && !f.detached).length, 1, 'one follower on member 1');
  // Trap: one card links one ticket. Only member 1 is linked; member 2 has not started.
  assert.deepEqual(store.listRunLinks(link.askThreadId).map((l) => l.runId), [ticket1]);
});

test('a second press answers 409 card is started; a card of another type answers 400', async () => {
  assert.ok(started, 'the door test started a sequence');
  const before = counts();
  const again = await door(started.link);
  assert.equal(again.status, 409);
  assert.deepEqual(again.body, { error: 'card is started' });
  const thread = store.createThread();
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: 'card_0a0a0a0a', state: 'proposed', card: { brief: 'x', workflowId: 'wf_default', projectDir: dir } }] });
  const other = await door({ askThreadId: thread.id, askCardId: 'card_0a0a0a0a' });
  assert.equal(other.status, 400);
  assert.deepEqual(other.body, { error: 'This card does not propose a run sequence.' });
  assert.equal(store.findCard(thread.id, 'card_0a0a0a0a').block.state, 'proposed');
  assert.deepEqual(counts(), before);
});

test('POST /api/run never starts a run-sequence or sequence-stop card: 400, the card stays proposed, no run (integration reach)', async () => {
  const link = sequenceCard();
  const stopThread = store.createThread();
  store.appendMessage(stopThread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: 'card_0b0b0b0b', state: 'proposed', card: { type: 'sequence-stop', title: 'Invites failed' } }] });
  const before = counts();
  const runsBefore = runs.size;
  for (const [l, type] of [[link, 'run-sequence'], [{ askThreadId: stopThread.id, askCardId: 'card_0b0b0b0b' }, 'sequence-stop']]) {
    const r = await post('/api/run', { prompt: 'x', projectDir: dir, sourceBranch: branch, mock: true, ...l });
    const body = await r.json();
    assert.equal(r.status, 400, type);
    assert.deepEqual(body, { error: `card is a ${type} card` });
    assert.equal(store.findCard(l.askThreadId, l.askCardId).block.state, 'proposed', type);
  }
  assert.equal(runs.size, runsBefore, 'no run started');
  assert.deepEqual(counts(), before);
});

test('POST /api/run never starts an old Shaper proposal (shape or nudge): 409, the card stays proposed, no run (plan 08, D14)', async () => {
  const thread = store.createThread();
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_0c0c0c0c', state: 'proposed', card: { brief: 'x', title: 'Old', workflowId: 'wf_default', projectDir: dir, shape: { perspectives: ['product'] } } },
    { kind: 'card', id: 'card_0d0d0d0d', state: 'proposed', card: { brief: 'x', title: 'Old', workflowId: 'wf_default', projectDir: dir, nudge: { size: 'large' } } }] });
  const before = counts();
  const runsBefore = runs.size;
  for (const cardId of ['card_0c0c0c0c', 'card_0d0d0d0d']) {
    const r = await post('/api/run', { prompt: 'x', projectDir: dir, sourceBranch: branch, mock: true, askThreadId: thread.id, askCardId: cardId });
    assert.equal(r.status, 409, cardId);
    assert.deepEqual(await r.json(), { error: 'card is from an earlier version of Worca' }, cardId);
    assert.equal(store.findCard(thread.id, cardId).block.state, 'proposed', cardId);
  }
  assert.equal(runs.size, runsBefore, 'no run started');
  assert.deepEqual(counts(), before);
});

test('a plain run scheduled from a nudge card before the upgrade still fires: Run now starts it and the card flips to started (review cycle 2, M1)', async () => {
  // Dev put an advisory `nudge` on a large proposal; its Schedule… posted the plain request (no `shape`), so the ticket
  // is no old Shaper work (C7). Only a fresh press of such a card is refused, never its own ticket.
  const thread = store.createThread();
  const cardId = 'card_0e0e0e0e';
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: cardId, state: 'proposed', card: { brief: 'x', title: 'Plain', workflowId: 'wf_default', projectDir: dir } }] });
  const r = await post('/api/run', { prompt: 'x', projectDir: dir, sourceBranch: branch, mock: true, askThreadId: thread.id, askCardId: cardId,
    scheduledFor: new Date(Date.now() + 86400000).toISOString() });
  assert.equal(r.status, 202, JSON.stringify(await r.clone().json()));
  const ticketId = store.findCard(thread.id, cardId).block.runId;
  assert.equal(store.findCard(thread.id, cardId).block.state, 'scheduled');
  // The card as dev stored it: the plain proposal with its nudge.
  const row = getDb().prepare('SELECT id, blocks FROM ask_messages WHERE thread_id = ? AND blocks LIKE ?').get(thread.id, `%${cardId}%`);
  const blocks = JSON.parse(row.blocks);
  blocks[0].card.nudge = { size: 'large', perspectives: ['product'] };
  getDb().prepare('UPDATE ask_messages SET blocks = ? WHERE id = ?').run(JSON.stringify(blocks), row.id);
  // A fresh press while scheduled is still refused for its state, not as an old card.
  const press = await post('/api/run', { prompt: 'x', projectDir: dir, sourceBranch: branch, mock: true, askThreadId: thread.id, askCardId: cardId });
  assert.equal(press.status, 409);
  const refusal = (await press.json()).error;
  assert.match(refusal, /^card is scheduled: .*Schedules/, 'refused for its state, with the way on (#1567)');
  assert.doesNotMatch(refusal, /earlier version of Worca/);
  const now = await (await post(`/api/schedules/${ticketId}/run-now`)).json();
  assert.notEqual(now.status, 'failed', JSON.stringify(now));
  const blk = await until(() => { const b = store.findCard(thread.id, cardId).block; return b.state !== 'scheduled' && b; });
  assert.equal(blk.state, 'started', JSON.stringify(blk));
  const ticket = getDb().prepare('SELECT status, fail_reason FROM scheduled_runs WHERE id = ?').get(ticketId);
  assert.equal(ticket.fail_reason, null, JSON.stringify(ticket));
});

test('the card door type-checks its ids before any read (Δ1): a non-string or ill-formed id answers 400', async () => {
  const link = sequenceCard();
  const before = counts();
  const bad = async (body, error) => {
    const r = await door(body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { error }, JSON.stringify(body));
  };
  await bad({ askThreadId: link.askThreadId }, 'askThreadId and askCardId must be provided together');
  await bad({ askCardId: link.askCardId, sourceBranch: branch }, 'askThreadId and askCardId must be provided together');
  await bad({ askThreadId: 42, askCardId: link.askCardId }, 'invalid askThreadId or askCardId');
  await bad({ askThreadId: link.askThreadId, askCardId: { id: link.askCardId } }, 'invalid askThreadId or askCardId');
  await bad({ askThreadId: ['ask_00000001'], askCardId: link.askCardId }, 'invalid askThreadId or askCardId');
  await bad({ askThreadId: '../x', askCardId: link.askCardId }, 'invalid askThreadId or askCardId');
  await bad({ askThreadId: 'ask_0000beef', askCardId: link.askCardId }, 'unknown askThreadId');
  await bad({ askThreadId: link.askThreadId, askCardId: 'card_0000beef' }, 'unknown askCardId');
  await bad({ ...link, title: 'Mine' }, 'unknown field "title"');
  assert.equal(cardOf(link).state, 'proposed');
  assert.deepEqual(counts(), before);
});

test('two presses at the same moment start one sequence: the second answers 409 This card is being started.', async () => {
  mode('require');
  const link = sequenceCard({ sourceBranch: branch });
  const ws = new WebSocket(`${wsBase}?threadId=${link.askThreadId}`, { headers: { host: '127.0.0.1', origin: 'http://127.0.0.1' } });
  const frames = [];
  ws.on('message', (d) => { try { frames.push(JSON.parse(String(d))); } catch { /* ignore */ } });
  await new Promise((res, rej) => { ws.on('open', res); ws.on('error', rej); });
  try {
    const before = counts();
    const answers = await Promise.all([door(link), door(link)]);
    const won = answers.filter((a) => a.status === 201);
    const lost = answers.filter((a) => a.status !== 201);
    assert.equal(won.length, 1, JSON.stringify(answers));
    assert.equal(lost[0].status, 409);
    assert.deepEqual(lost[0].body, { error: 'This card is being started.' });
    const id = won[0].body.id;
    assert.deepEqual(counts(), { sequences: before.sequences + 1, tickets: before.tickets + 2 }, 'one ticket per member, not two');
    const block = cardOf(link);
    assert.equal(block.state, 'started');
    assert.equal(block.sequenceId, id);
    await new Promise((r) => setTimeout(r, 200)); // late frames
    const flips = frames.filter((f) => f.type === 'ask-message' && f.threadId === link.askThreadId
      && (f.message?.blocks || []).some((b) => b && b.id === link.askCardId && b.state === 'started'));
    assert.equal(flips.length, 1, 'the card is flipped once');
    // Pressed again later: the card is started.
    const later = await door(link);
    assert.equal(later.status, 409);
    assert.deepEqual(later.body, { error: 'card is started' });
  } finally { ws.close(); }
});

test('the picked branch is used when the card names none', async () => {
  mode('require');
  const link = sequenceCard();
  const r = await door({ ...link, sourceBranch: PICKED });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(seqRow(r.body.id).source_branch, PICKED);
  assert.equal(ticketRequest(memberRows(r.body.id)[0].ticket_id).sourceBranch, PICKED);
  assert.equal(cardOf(link).sequenceId, r.body.id);
});

test('a branch in the body wins over the one the card names (the person picked another on the card)', async () => {
  const link = sequenceCard({ sourceBranch: branch });
  const r = await door({ ...link, sourceBranch: PICKED });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(seqRow(r.body.id).source_branch, PICKED);
  assert.equal(ticketRequest(memberRows(r.body.id)[0].ticket_id).sourceBranch, PICKED);
  assert.equal(cardOf(link).state, 'started');
});

test('syncBeforeStart in the body rides the first run only (a branch picked under Remote); anything but a boolean is refused', async () => {
  const link = sequenceCard({ sourceBranch: branch });
  const before = counts();
  const bad = await door({ ...link, sourceBranch: PICKED, syncBeforeStart: 'yes' });
  assert.equal(bad.status, 400);
  assert.deepEqual(bad.body, { error: 'syncBeforeStart must be true or false' });
  assert.deepEqual(counts(), before);
  const r = await door({ ...link, sourceBranch: PICKED, syncBeforeStart: true });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const rows = memberRows(r.body.id);
  assert.equal(ticketRequest(rows[0].ticket_id).syncBeforeStart, true);
  assert.equal(ticketRequest(rows[0].ticket_id).sourceBranch, PICKED);
  assert.equal('syncBeforeStart' in ticketRequest(rows[1].ticket_id), false, 'a later run starts on the branch of the one before');
  const plain = sequenceCard({ sourceBranch: branch });
  const p = await door(plain);
  assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal('syncBeforeStart' in ticketRequest(memberRows(p.body.id)[0].ticket_id), false, 'nothing picked: the project\'s own sync setting');
});

test("no branch under 'Chat asks me' is refused with sourceBranchRefusal, and nothing is queued", async () => {
  const before = counts();
  for (const m of ['require']) {
    mode(m);
    const link = sequenceCard();
    const r = await door(link);
    assert.equal(r.status, 400, m);
    const needs = gate.branchNeeds(await gate.targetsForBody({ projectDir: dir }), {});
    assert.equal(needs.length, 1);
    assert.deepEqual(r.body, gate.sourceBranchRefusal(needs));
    assert.equal(r.body.code, 'source-branch-required');
    assert.deepEqual(r.body.members, [gitKey]);
    assert.equal(cardOf(link).state, 'proposed');
  }
  assert.deepEqual(counts(), before, 'nothing is staged or queued');
  // A refused press holds nothing: the same card, pressed again with a branch picked, starts.
  const link = sequenceCard();
  assert.equal((await door(link)).status, 400);
  const again = await door({ ...link, sourceBranch: PICKED });
  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(cardOf(link).sequenceId, again.body.id);
  mode('require');
});

test("no branch under 'Auto (HEAD)' starts from the checked-out branch", async () => {
  mode('current');
  try {
    const link = sequenceCard();
    const r = await door(link);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(seqRow(r.body.id).source_branch, branch);
    assert.equal(cardOf(link).state, 'started');
  } finally { mode('require'); }
});

// Merge (#1820 × plan 04): a card with no branch on a Fixed branch project starts member 1 from that branch, as a run
// card's Start does (chatCardBranchGate fills it in); a Fixed branch that is gone refuses before anything is queued.
const fixedMode = (name) => writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': 'fixed', 'chat.sourceBranchFixed': name });
test("fixed: member 1 starts from the project's Fixed branch", async () => {
  fixedMode(PICKED);
  try {
    const link = sequenceCard();
    const r = await door(link);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(seqRow(r.body.id).source_branch, PICKED);
    assert.equal(ticketRequest(memberRows(r.body.id)[0].ticket_id).sourceBranch, PICKED);
    assert.equal(cardOf(link).state, 'started');
  } finally { writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': 'require', 'chat.sourceBranchFixed': null }); }
});

test('fixed branch gone: 400 source-branch-fixed-missing, and nothing is queued', async () => {
  fixedMode('release/gone');
  try {
    const link = sequenceCard();
    const before = counts();
    const r = await door(link);
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.code, 'source-branch-fixed-missing');
    assert.match(r.body.error, /release\/gone/);
    assert.deepEqual(counts(), before, 'nothing is staged or queued');
    assert.equal(cardOf(link).state, 'proposed');
  } finally { writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': 'require', 'chat.sourceBranchFixed': null }); }
});

// Merge review cycle 1, M1: a branch that is only on the project's sync remote (a fresh clone that never checked out
// `release/x`) starts, as POST /api/run accepts it (the harness makes the local branch). Both doors share prepare's
// branch check: a Fixed branch the gate filled on the card's door, a branch named on the API door.
test('a branch only on the remote starts: the Fixed branch on the card door, a named one on the API door; a nowhere branch is still refused', async () => {
  const bare = await mkdtemp(join(tmpdir(), 'worca-cc-seq-card-origin-'));
  const ticketIds = [];
  try {
    execFileSync('git', ['init', '-q', '--bare', bare]);
    execFileSync('git', ['remote', 'add', 'origin', bare], { cwd: dir });
    for (const name of ['release/x', 'release/y']) execFileSync('git', ['push', '-q', 'origin', `HEAD:refs/heads/${name}`], { cwd: dir });
    for (const name of ['release/x', 'release/y']) {
      assert.equal(execFileSync('git', ['branch', '--list', name], { cwd: dir, encoding: 'utf8' }).trim(), '', `${name} is not a local branch`);
    }
    fixedMode('release/x');
    const link = sequenceCard();
    const r = await door(link);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(seqRow(r.body.id).source_branch, 'release/x');
    const t1 = memberRows(r.body.id)[0].ticket_id;
    ticketIds.push(t1);
    assert.equal(ticketRequest(t1).sourceBranch, 'release/x');
    assert.ok(runs.get(t1), "member 1's ticket fired: the start accepted the remote-only branch");
    assert.equal(cardOf(link).state, 'started');

    const api = { title: 'Remote base', projectKey: gitKey, workflowId: 'wf_default', mock: true,
      members: [{ title: 'One', prompt: 'One' }, { title: 'Two', prompt: 'Two', dependsOn: [1] }] };
    const named = await door({ ...api, sourceBranch: 'release/y' });
    assert.equal(named.status, 201, JSON.stringify(named.body));
    assert.equal(seqRow(named.body.id).source_branch, 'release/y');
    ticketIds.push(memberRows(named.body.id)[0].ticket_id);
    const before = counts();
    const nowhere = await door({ ...api, sourceBranch: 'release/nowhere' });
    assert.equal(nowhere.status, 400);
    assert.match(nowhere.body.error, /^The branch release\/nowhere does not exist in /);
    assert.deepEqual(counts(), before, 'nothing is staged or queued');
  } finally {
    await stopAndSettle(runs, (e) => ticketIds.includes(e.id));
    writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': 'require', 'chat.sourceBranchFixed': null });
    execFileSync('git', ['remote', 'remove', 'origin'], { cwd: dir });
    for (const name of ['release/x', 'release/y']) { try { execFileSync('git', ['branch', '-D', name], { cwd: dir, stdio: 'ignore' }); } catch { /* never made locally */ } }
    await rmWithRetry(bare);
  }
});

/** The install default set to Permissive (an install from before v81) for one block. */
async function permissiveDefault(fn) {
  const { prepare: dbPrepare, GUARDRAILS_DEFAULT_META_KEY } = await import('../src/core/db.mjs');
  dbPrepare('INSERT OR REPLACE INTO store_meta (key, kind, data) VALUES (?, ?, ?)').run(GUARDRAILS_DEFAULT_META_KEY, 'setting', JSON.stringify('permissive'));
  try { return await fn(); } finally { dbPrepare('DELETE FROM store_meta WHERE key = ?').run(GUARDRAILS_DEFAULT_META_KEY); }
}

test('D9 / R-sec-2: on a Permissive install default, a card that names no set starts every member on Normal', async () => {
  mode('current');
  try {
    await permissiveDefault(async () => {
      const link = sequenceCard();
      const r = await door(link);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      for (const m of memberRows(r.body.id)) assert.equal(ticketRequest(m.ticket_id).guardrailsId, 'normal', `member ${m.position}`);
      // A Permissive the card names is a pick, as on a run card's Start.
      const named = sequenceCard({ named: ['guardrails'], guardrailsId: 'permissive' });
      const r2 = await door(named);
      assert.equal(r2.status, 201, JSON.stringify(r2.body));
      for (const m of memberRows(r2.body.id)) assert.equal(ticketRequest(m.ticket_id).guardrailsId, 'permissive');
    });
    // The new-install default needs no move: the members carry Normal too.
    const plain = await door(sequenceCard());
    assert.equal(plain.status, 201, JSON.stringify(plain.body));
    assert.equal(ticketRequest(memberRows(plain.body.id)[0].ticket_id).guardrailsId, 'normal');
  } finally { mode('require'); }
});

test('D9: a card moved to Normal on an engine Normal cannot hold is refused 409 GUARDRAILS_CARD_ENGINE, nothing created', async () => {
  mode('current');
  try {
    await permissiveDefault(async () => {
      const link = sequenceCard({ named: ['engine'], engine: 'codex' });
      const before = counts();
      const r = await door(link);
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.equal(r.body.code, 'GUARDRAILS_CARD_ENGINE');
      assert.match(r.body.error, /Normal guardrail set/);
      assert.deepEqual(counts(), before);
      assert.equal(cardOf(link).state, 'proposed');
    });
  } finally { mode('require'); }
});

test('the card door against the card started elsewhere during its awaits: 409, nothing is created', async () => {
  mode('current'); // the branch rule's read adds to the door's awaits
  try {
    for (let attempt = 0; attempt < 20; attempt++) {
      const link = sequenceCard();
      const before = counts();
      const first = door(link);
      const probe = await door(link);
      if (probe.body?.error !== 'This card is being started.') { await first; continue; } // the first was done already: again
      // The first press is between its checks and its create: the card's own Start takes it now.
      store.updateCardBlock(link.askThreadId, link.askCardId, { state: 'started', runId: 'r0000001' });
      const r = await first;
      assert.equal(r.status, 409, JSON.stringify(r.body));
      assert.deepEqual(r.body, { error: 'card is started' });
      assert.equal(counts().sequences, before.sequences, 'no sequence was created');
      assert.equal(cardOf(link).sequenceId, undefined);
      assert.equal(cardOf(link).runId, 'r0000001');
      return;
    }
    assert.fail('the probe never met the first press inside its awaits');
  } finally { mode('require'); }
});

/** A sequence made in the core, linked to `threadId`, with a fake member run whose ticket is member 1's. */
function coreSequence(threadId, cardId = null) {
  const s = seq.createRunSequence({ id: seq.newSequenceId(), title: 'Held', projectKey: gitKey, projectDir: dir, sourceBranch: branch, pr: {},
    askThreadId: threadId, askCardId: cardId,
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir: dir, title, prompt: title, mock: true }, dependsOn: [] })) });
  const orch = new EventEmitter();
  orch.state = { id: null, status: 'running' };
  orch.getState = () => ({ ...orch.state });
  const entry = { id: s.members[0].ticketId, ticketId: s.members[0].ticketId, orch };
  const done = () => getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id IN (?, ?)").run(...s.members.map((m) => m.ticketId));
  return { s, entry, done };
}

test('a member that fails does not turn the sequence card failed', async () => {
  const link = sequenceCard({ sourceBranch: branch }, { state: 'started' });
  const { s, entry, done } = coreSequence(link.askThreadId, link.askCardId);
  try {
    routes.sequenceRunKnown(entry, 'fa11ed01');
    const runLink = store.getRunLink(link.askThreadId, entry.id);
    assert.equal(runLink.origin, 'sequence');
    assert.equal(runLink.cardId, null);
    entry.orch.emit('error', { message: 'boom' });
    entry.orch.emit('done', { status: 'error' });
    assert.equal(cardOf(link).state, 'started', 'the sequence card stays started');
    assert.equal(cardOf(link).error, undefined);
    assert.equal(store.getRunLink(link.askThreadId, entry.id).status, 'error');
    // D13: the member keeps the follower's usual end notice in the chat.
    assert.ok(store.listMessages(link.askThreadId).some((m) => m.role === 'system' && /^Run failed: boom/.test(m.text)));
    assert.equal(memberRows(s.id)[0].pipeline_id, 'fa11ed01');
  } finally { done(); }
});

test("the link is best-effort (Δ4): a deleted chat and a run already linked never fail the member's start", async () => {
  // A deleted chat: no link, no throw, the member still takes its run.
  const gone = sequenceCard();
  const a = coreSequence(gone.askThreadId);
  try {
    assert.ok(store.deleteThread(gone.askThreadId));
    assert.doesNotThrow(() => routes.sequenceRunKnown(a.entry, 'de1e7ed1'));
    assert.equal(memberRows(a.s.id)[0].pipeline_id, 'de1e7ed1');
    assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM ask_run_links WHERE run_id = ?').get(a.entry.id).n, 0);
    assert.equal(mod.askFollowers.get(gone.askThreadId), undefined, 'no follower for a deleted chat');
  } finally { a.done(); }
  // The same run linked twice (linkRun is a plain INSERT on (thread_id, run_id)): the second link throws inside, is
  // ignored, and one follower follows it.
  const kept = sequenceCard();
  const b = coreSequence(kept.askThreadId);
  try {
    store.linkRun(kept.askThreadId, { runId: b.entry.id, cardId: null, pipelineId: null, status: 'running', origin: 'track' });
    assert.doesNotThrow(() => routes.sequenceRunKnown(b.entry, 'a1a1a1a1'));
    assert.equal(memberRows(b.s.id)[0].pipeline_id, 'a1a1a1a1');
    assert.equal(store.listRunLinks(kept.askThreadId).length, 1);
    const followers = [...(mod.askFollowers.get(kept.askThreadId) || [])].filter((f) => f.runId === b.entry.id && !f.detached);
    assert.equal(followers.length, 1);
    b.entry.orch.emit('done', { status: 'stopped' });
  } finally { b.done(); }
});

test("the card's door asks the start's own gates too (review 2, majors A and B): an old Shaper workflow, Codex on Normal, an enforced tag", async () => {
  const before = counts();
  const refusedCard = async (over, status, re) => {
    const link = sequenceCard({ sourceBranch: branch, ...over });
    const r = await door(link);
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.match(r.body.error, re);
    assert.equal(cardOf(link).state, 'proposed', 'the card stays proposed');
    return r.body;
  };
  // validateRunSequence lets wf_shape_verify through (it is no Shaper id); the start's workflow gate refuses it (plan 08).
  await refusedCard({ members: [
    { position: 1, title: 'Roles', brief: 'Add roles', dependsOn: [] },
    { position: 2, title: 'Check', brief: 'Check roles', dependsOn: [1], workflowId: 'wf_shape_verify' },
  ] }, 400, /^The workflow "wf_shape_verify" no longer exists\. Pick another one\.$/);
  // A card cannot pick Permissive and cannot carry allowUnguardedEngine: Codex on Normal could never run.
  const eng = await refusedCard({ engine: 'codex', guardrailsId: 'normal' }, 409, /codex/i);
  assert.equal(eng.code, 'engine-refused');
  const prevFallback = process.env.WORCA_TEST_ALLOW_HOME_FALLBACK;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';   // the user layer is read in a test only with the fallback allowed
  try {
    const r = await post('/api/settings', { tagDimensions: [{ key: 'team', label: 'Team', values: ['web', 'api'], required: true }], enforceTags: true });
    assert.equal(r.status, 200);
    await r.arrayBuffer();
    const tag = await refusedCard({}, 422, /^Add Team to start$/);
    assert.deepEqual(tag.fields, { tags: 'Add Team to start' });
  } finally {
    await (await post('/api/settings', { tagDimensions: [], enforceTags: false })).arrayBuffer();
    if (prevFallback === undefined) delete process.env.WORCA_TEST_ALLOW_HOME_FALLBACK; else process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = prevFallback;
  }
  assert.deepEqual(counts(), before, 'no refusal stored a sequence or a ticket');
});

test('#1898: a press behind a trusted identity header stores the header source beside the name on every member, and member 1 runs with it', async () => {
  process.env.WORCA_IDENTITY_HEADER = 'X-Forwarded-Email';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';
  try {
    mode('require');
    const link = sequenceCard({ sourceBranch: branch });
    const r = await fetch(`${base}/api/run-sequences`, { method: 'POST', headers: { ...JSONH, 'X-Forwarded-Email': 'Ada Lovelace' }, body: JSON.stringify(link) });
    const body = await r.json();
    assert.equal(r.status, 201, JSON.stringify(body));
    const rows = memberRows(body.id);
    for (const m of rows) {
      const { startedBy, startedBySource } = ticketRequest(m.ticket_id).internal;
      assert.deepEqual([startedBy, startedBySource], ['Ada Lovelace', 'header'], `member ${m.position}`);
    }
    const pid = await until(() => memberRows(body.id)[0].pipeline_id);
    const row = await until(() => getDb().prepare('SELECT started_by, started_by_source FROM pipelines WHERE id = ?').get(pid));
    assert.deepEqual({ ...row }, { started_by: 'Ada Lovelace', started_by_source: 'header' });
  } finally {
    delete process.env.WORCA_IDENTITY_HEADER;
    delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  }
});
