// test/run-sequences-start-from-card.test.mjs — chat flow C6: the sequence card's door without a request.
// startSequenceFromCard answers what POST /api/run-sequences answers for the same card (the started, the refused and the
// already-started card, the lock), flips the card with `starting: null, held: null` (C4), and answers 503 while Worca
// drains. Booted like test/api-run-sequences-card.test.mjs (mock mode, no scheduler timer).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';

useTempHome(after);
useSandboxHome(after);

let homeDir, prevHome, srv, base, mod, runs, getDb, store, routes, writeProjectSettings;
let dir, gitKey, branch;
const JSONH = { 'Content-Type': 'application/json' };
const door = async (b) => {
  const r = await fetch(`${base}/api/run-sequences`, { method: 'POST', headers: JSONH, body: JSON.stringify(b ?? {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

async function rmWithRetry(d) {
  for (let i = 0; i < 12; i++) {
    try { await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); return; }
    catch { await new Promise((r) => setTimeout(r, 25)); }
  }
}

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-seq-from-card-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs');
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });   // no reply turn on a member's run
  ({ runs } = mod);
  ({ getDb } = await import('../src/core/db.mjs'));
  store = await import('../src/core/ask/store.mjs');
  routes = await import('../ui/routes/runs/run-sequences.mjs');
  ({ writeProjectSettings } = await import('../src/core/settings-cascade.mjs'));
  const { addProject } = await import('../src/core/projects.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  dir = gitDir('seq-from-card');
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
  gitKey = (await addProject({ name: 'From card', path: dir })).find((p) => p.name === 'From card').key;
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
/** A proposed `run-sequence` card in a fresh chat; `block` adds keys to the stored block. */
function sequenceCard(over = {}, block = {}) {
  const thread = store.createThread();
  const id = `card_5f${String(++cardN).padStart(6, '0')}`;
  const card = {
    type: 'run-sequence', title: 'Team accounts', projectKey: gitKey, projectName: 'From card', projectDir: dir,
    workflowId: 'wf_default', workflowName: 'Default', steps: ['Plan', 'Implement'], sourceBranch: null,
    pr: { open: null, mode: 'one' }, named: [],
    members: [
      { position: 1, title: 'Roles', brief: 'Add roles', dependsOn: [] },
      { position: 2, title: 'Invites', brief: 'Add invites', dependsOn: [1] },
    ],
    ...over,
  };
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state: 'proposed', card, ...block }] });
  return { askThreadId: thread.id, askCardId: id };
}
const fromCard = (link, extra = {}) => routes.startSequenceFromCard({ threadId: link.askThreadId, cardId: link.askCardId, actor: 'pat', ...extra });
const cardOf = (link) => store.findCard(link.askThreadId, link.askCardId).block;
const counts = () => ({
  sequences: getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n,
  tickets: getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n,
});

let startedLink = null;

test('the started card: 201 { id } as the route answers, the card flips with starting and held cleared, member 1 runs', async () => {
  const link = sequenceCard({ sourceBranch: branch }, { starting: true, held: { code: 'outside', why: 'This chat read a web page or another outside source, so it asks first.' } });
  const twin = sequenceCard({ sourceBranch: branch });
  const r = await fromCard(link);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ['id']);
  assert.match(r.body.id, /^seq_[0-9a-f]{12}$/);
  const viaRoute = await door(twin);
  assert.equal(viaRoute.status, 201, JSON.stringify(viaRoute.body));
  assert.deepEqual(Object.keys(viaRoute.body), ['id']);
  const block = cardOf(link);
  assert.equal(block.state, 'started');
  assert.equal(block.sequenceId, r.body.id);
  assert.equal(block.starting, null, 'a cleared key stays in the block as null (C4)');
  assert.equal(block.held, null);
  const row = getDb().prepare('SELECT * FROM run_sequences WHERE id = ?').get(r.body.id);
  assert.equal(row.created_by, 'pat', 'the actor handed over');
  assert.equal(row.ask_thread_id, link.askThreadId);
  assert.equal(row.ask_card_id, link.askCardId);
  const [m1] = getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(r.body.id);
  assert.ok(runs.get(m1.ticket_id), 'member 1 runs: the scheduler ticked after the create, as created() does');
  // The route's flip carries the same two keys.
  assert.equal(cardOf(twin).starting, null);
  assert.equal(cardOf(twin).held, null);
  startedLink = link;
});

test('the already-started card: 409 card is started, the same body as the route', async () => {
  assert.ok(startedLink, 'the first test started a card');
  const before = counts();
  const r = await fromCard(startedLink);
  assert.deepEqual(r, { status: 409, body: { error: 'card is started' } });
  assert.deepEqual(await door(startedLink), r);
  assert.deepEqual(counts(), before);
});

test('the refused card: the branch rule, the card\'s type, an unknown chat or card, a second branch — the route\'s exact answers', async () => {
  mode('require');
  try {
    const before = counts();
    const a = sequenceCard();
    const b = sequenceCard();
    const r = await fromCard(a);
    assert.equal(r.status, 400);
    assert.equal(r.body.code, 'source-branch-required');
    assert.deepEqual(await door(b), r);
    assert.equal(cardOf(a).state, 'proposed');
    assert.deepEqual(counts(), before, 'nothing is staged or queued');
    // A refused start holds no lock: the same card with a branch picked starts.
    const picked = await fromCard(a, { sourceBranch: branch });
    assert.equal(picked.status, 201, JSON.stringify(picked.body));
  } finally { mode('current'); }
  const thread = store.createThread();
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: 'card_0c0c0c0c', state: 'proposed', card: { brief: 'x', workflowId: 'wf_default', projectDir: dir } }] });
  const runCard = { askThreadId: thread.id, askCardId: 'card_0c0c0c0c' };
  assert.deepEqual(await fromCard(runCard), { status: 400, body: { error: 'This card does not propose a run sequence.' } });
  assert.deepEqual(await door(runCard), await fromCard(runCard));
  const ghostThread = { askThreadId: 'ask_0f0f0f0f', askCardId: 'card_0f0f0f0f' };
  assert.deepEqual(await fromCard(ghostThread), { status: 400, body: { error: 'unknown askThreadId' } });
  assert.deepEqual(await door(ghostThread), await fromCard(ghostThread));
  const ghostCard = { askThreadId: thread.id, askCardId: 'card_0e0e0e0e' };
  assert.deepEqual(await fromCard(ghostCard), { status: 400, body: { error: 'unknown askCardId' } });
  // A branch picked on the card wins over the one the card names: it starts, as the route's door does.
  const named = sequenceCard({ sourceBranch: branch });
  const picked = await fromCard(named, { sourceBranch: branch });
  assert.equal(picked.status, 201, JSON.stringify(picked.body));
  assert.equal(cardOf(named).state, 'started');
  assert.deepEqual(await door({ ...named, sourceBranch: branch }), { status: 409, body: { error: 'card is started' } });
  assert.deepEqual(await fromCard({ askThreadId: '../x', askCardId: 'card_0e0e0e0e' }), { status: 400, body: { error: 'invalid askThreadId or askCardId' } });
});

test('two starts at the same moment start one sequence: the other answers 409 This card is being started.', async () => {
  const link = sequenceCard({ sourceBranch: branch });
  const before = counts();
  const answers = await Promise.all([fromCard(link), fromCard(link)]);
  const won = answers.filter((a) => a.status === 201);
  const lost = answers.filter((a) => a.status !== 201);
  assert.equal(won.length, 1, JSON.stringify(answers));
  assert.deepEqual(lost, [{ status: 409, body: { error: 'This card is being started.' } }]);
  assert.deepEqual(counts(), { sequences: before.sequences + 1, tickets: before.tickets + 2 });
  assert.equal(cardOf(link).sequenceId, won[0].body.id);
});

test('503 while Worca drains: nothing is created, the card stays proposed', async () => {
  const link = sequenceCard({ sourceBranch: branch });
  const before = counts();
  mod.DRAIN.on = true;
  try {
    assert.deepEqual(await fromCard(link), { status: 503, body: { ...mod.DRAIN_REFUSAL } });
    assert.deepEqual(await door(link), await fromCard(link));
  } finally { mod.DRAIN.on = false; }
  assert.deepEqual(counts(), before);
  assert.equal(cardOf(link).state, 'proposed');
});
