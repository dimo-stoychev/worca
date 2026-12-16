// test/ask-api-auto-start.test.mjs — chat flow C5 end to end over WORCA_MOCK (docs/chat.md "Work starts when you ask for
// it"): one person's message gives one started card, one link with origin `card` and one run, started by the person
// (a local install and a shared sign-in); enforced tags and a preset of the person's own pass as for a click; a click
// racing Worca's start makes one run; a widget button the person's turn wrote starts on a press, one a woken turn wrote
// posts its card; outside text (a page read, an extension message, a quoted file), the chat's confirm, the setting
// `ask` and a chat bound to a chat app post the card (with its reason where it has one); the cards line reads
// `starting`, and the boot turns a card left starting into one that waits. The full in-process server (a real mock
// pipeline runs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';

import { useTempHome } from './helpers/temp-home.mjs';
import { setCurrentSourceBranch, useSandboxHome } from './helpers/source-branch-current.mjs';
import { _resetForTests as closeDbForTests, getDb } from '../src/core/db.mjs';
import { createPipeline } from '../src/core/artifacts.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
useSandboxHome(after);

const origCwd = process.cwd();
const ENV_KEYS = ['WORCA_HOME', 'WORCA_MOCK', 'WORCA_IDENTITY_HEADER', 'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_TEST_ALLOW_HOME_FALLBACK'];
const prevEnv = {};
let cwdSandbox = null;
let homeDir, srv, base, mod, store, widgets, conversations, checker, settings;
let projectDir, projectKey;
const JSONH = { 'Content-Type': 'application/json', connection: 'close' };
const MODEL = { model: 'claude-opus-5-5', effort: 'high' };
const ALICE = 'alice@example.com';
const AS_ALICE = { 'x-worca-test-user': ALICE };
const OUTSIDE_WHY = 'This chat read a web page or another outside source, so it asks first.';

function gitInit(dir) {
  const g = (a) => spawnSync('git', a, { cwd: dir });
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  writeFileSync(join(dir, 'README.md'), '# x\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
}

before(async () => {
  for (const k of ENV_KEYS) prevEnv[k] = process.env[k];
  delete process.env.WORCA_IDENTITY_HEADER; delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  cwdSandbox = tmpDir('worca-cc-autostart-cwd-');
  gitInit(cwdSandbox);
  process.chdir(cwdSandbox);
  homeDir = tmpDir('worca-cc-autostart-');
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';   // the tag settings are read from this file's sandbox HOME
  mod = await import('../ui/server.mjs');
  store = await import('../src/core/ask/store.mjs');
  widgets = await import('../src/core/chat-widgets/store.mjs');
  conversations = await import('../src/core/chat/conversations.mjs');
  checker = await import('../src/shared/chat-widgets/check.mjs');
  settings = await import('../src/core/settings.mjs');
  await settings.setChatPrefs({ replyToRuns: false });   // no reply turn to a card's run: the runs are stopped by hand
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  projectDir = tmpDir('worca-cc-autostart-proj-');
  gitInit(projectDir);
  const { addProject, listProjects } = await import('../src/core/projects.mjs');
  await addProject({ name: 'demo', path: projectDir });
  await setCurrentSourceBranch(projectDir);   // the cards name no branch
  projectKey = (await listProjects()).find((p) => p.path === projectDir).key;
});

after(async () => {
  for (const [, job] of mod._testing.askJobs) { try { job.turn?.stop?.(); } catch { /* reap */ } }
  await stopAndSettle(mod.runs).catch(() => {});
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  for (const [k, v] of Object.entries(prevEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  process.chdir(origCwd);
  closeDbForTests();
  const reap = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => {});
  if (cwdSandbox) await reap(cwdSandbox);
  await reap(homeDir);
  await reap(projectDir);
});

const post = (p, body, headers = {}) => fetch(`${base}${p}`, { method: 'POST', headers: { ...JSONH, ...headers }, body: JSON.stringify(body) });
const snapshot = async (id, headers = {}) => (await fetch(`${base}/api/ask/threads/${id}`, { headers: { connection: 'close', ...headers } })).json();
const cardsOf = (snap) => snap.messages.flatMap((m) => m.blocks || []).filter((b) => b.kind === 'card');
async function until(pred, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = await pred();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('until timed out');
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** The stored card once the reply ended and no start is under way. */
async function settledCard(threadId, headers = {}) {
  return until(async () => {
    if (mod.askInFlight(threadId)) return null;
    const snap = await snapshot(threadId, headers);
    const card = cardsOf(snap).at(-1);
    return card && !card.starting ? { card, snap } : null;
  });
}
async function newThread(headers = {}) {
  return (await (await post('/api/ask/threads', {}, headers)).json()).thread;
}
async function ask(text, { headers = {}, thread = null } = {}) {
  const t = thread || await newThread(headers);
  const r = await post(`/api/ask/threads/${t.id}/messages`, { text, ...MODEL, context: { projectKey } }, headers);
  assert.equal(r.status, 202, await r.text());
  return { thread: t, ...(await settledCard(t.id, headers)) };
}
const stopRun = (runId) => stopAndSettle(mod.runs, (e) => e === mod.runs.get(runId));
const runIdsNow = () => new Set(mod.runs.keys());
const addedRuns = (before) => [...mod.runs.keys()].filter((k) => !before.has(k));

test('one message of the person: one started card, one link with origin card, one run, started by the person (local install)', async () => {
  const before = runIdsNow();
  const { thread, card } = await ask('propose a run for this project');
  assert.deepEqual([card.state, Boolean(card.starting), Boolean(card.held)], ['started', false, false]);
  const snap = await snapshot(thread.id);
  assert.equal(snap.runLinks.length, 1);
  assert.deepEqual([snap.runLinks[0].runId, snap.runLinks[0].cardId, snap.runLinks[0].origin], [card.runId, card.id, 'card']);
  assert.deepEqual(addedRuns(before), [card.runId], 'exactly one run');
  assert.equal(mod.runs.get(card.runId).startedBy, 'local', 'the request a click from this machine makes');
  await stopRun(card.runId);
});

test('chat flow C16: a message that asks to plan first starts one growing sequence', async () => {
  const before = runIdsNow();
  // The words also hold "run": the plain propose arm stays off for a plan-first message (one card, never two).
  const { thread, card } = await ask('plan first, then run it: team accounts with roles, invites and billing');
  assert.equal(cardsOf(await snapshot(thread.id)).length, 1, 'one card in the chat');
  assert.equal(card.card.type, 'run-sequence', JSON.stringify(card));
  assert.deepEqual([card.state, Boolean(card.starting), Boolean(card.held)], ['started', false, false], JSON.stringify(card));
  assert.match(card.sequenceId, /^seq_[0-9a-f]{12}$/);
  assert.equal(card.card.members.length, 1, 'one planning member, never an empty list');
  // The two workflows are the catalog's marks (the first that writes plans, the first that takes a plan), never named.
  const { buildCatalog, planningPair } = await import('../src/core/ask/catalog.mjs');
  const pair = planningPair(await buildCatalog());
  assert.ok(pair, 'this install can plan first');
  assert.deepEqual([card.card.plansFirst.workflowId, card.card.workflowId], [pair.planning.id, pair.build.id]);
  const view = await (await fetch(`${base}/api/run-sequences/${card.sequenceId}`, { headers: { connection: 'close' } })).json();
  assert.deepEqual(view.members.map((m) => [m.position, m.plans === true]), [[1, true]]);
  assert.deepEqual([view.grow.state, view.grow.workflowId], ['pending', pair.build.id], 'the build waits for the plans');
  const { getDb } = await import('../src/core/db.mjs');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences WHERE ask_thread_id = ?').get(thread.id).n, 1, 'one sequence for the chat');
  // The planning run starts on the door's tick, which can land after the card flipped: wait for it, then clean up.
  const planningRuns = await until(() => { const added = addedRuns(before); return added.length ? added : null; });
  assert.equal(planningRuns.length, 1, 'one planning run');
  await (await post(`/api/run-sequences/${card.sequenceId}/cancel`, {})).arrayBuffer();
  for (const runId of planningRuns) await stopRun(runId);
  // #1898: member 1 stores the name and source a run this turn started records (startOrigin on the same request).
  const { internal } = JSON.parse(getDb().prepare('SELECT request FROM run_sequence_members WHERE sequence_id = ? AND position = 1').get(card.sequenceId).request);
  assert.deepEqual([internal.startedBy, internal.startedBySource], ['local', 'local']);
});

test('behind a shared sign-in: the run is started by the person who wrote the message, never by "worca"', async () => {
  process.env.WORCA_IDENTITY_HEADER = 'x-worca-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1, ::1';
  try {
    const before = runIdsNow();
    const { card } = await ask('propose a run for this project', { headers: AS_ALICE });
    assert.equal(card.state, 'started');
    assert.deepEqual(addedRuns(before), [card.runId]);
    assert.equal(mod.runs.get(card.runId).startedBy, ALICE);
    await stopRun(card.runId);
  } finally {
    delete process.env.WORCA_IDENTITY_HEADER; delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  }
});

test('enforced tags: the person\'s last-used tags fill the start, as for a click', async () => {
  const { seedPipeline } = await import('./helpers/db-seed.mjs');
  const { getDb } = await import('../src/core/db.mjs');
  const { insertRunTags } = await import('../src/core/run-tags-store.mjs');
  const prior = await seedPipeline(projectDir, { title: 'Prior run', status: 'done' });
  getDb().prepare('UPDATE pipelines SET started_by = ? WHERE id = ?').run('local', prior.id);
  insertRunTags(prior.id, ['team:web']);
  const set = await post('/api/settings', { tagDimensions: [{ key: 'team', label: 'Team', values: ['web', 'api'], required: true }], enforceTags: true });
  assert.equal(set.status, 200, await set.text());
  try {
    const { card } = await ask('propose a run for this project');
    assert.equal(card.state, 'started', JSON.stringify(card.held || null));
    assert.deepEqual(mod.runs.get(card.runId).tags, ['team:web']);
    await stopRun(card.runId);
  } finally {
    await post('/api/settings', { tagDimensions: [], enforceTags: false });
  }
});

test('a preset of the person\'s own: Worca\'s start reads it as that person; as another person it is not found', async () => {
  const { createPreset } = await import('../src/core/run-presets-store.mjs');
  const preset = createPreset({ name: 'Mine', scope: { kind: 'project', ref: projectKey }, setup: { workflowId: 'wf_default' } }, { owner: ALICE });
  const thread = store.createThread({ title: 'presets', createdBy: ALICE });
  const seed = () => {
    const id = store.newAskId('card');
    const card = { target: 'project', projectKey, projectName: 'demo', projectDir, workflowId: 'wf_default', title: 'With my preset',
      brief: 'Run with my preset', preset: { id: preset.id, name: preset.name, workflowId: 'wf_default', setup: preset.setup } };
    store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state: 'proposed', starting: true, card }] });
    return { id, card };
  };
  const before = runIdsNow();
  const mine = seed();
  const out = await mod.autoStarter.start({ threadId: thread.id, cardId: mine.id, card: mine.card, viewer: ALICE, actor: ALICE });
  assert.deepEqual(out, { started: true });
  const started = store.findCard(thread.id, mine.id).block;
  assert.equal(started.state, 'started');
  assert.deepEqual(addedRuns(before), [started.runId]);
  assert.equal(mod.runs.get(started.runId).startedBy, ALICE);
  await stopRun(started.runId);
  const bob = seed();
  const refused = await mod.autoStarter.start({ threadId: thread.id, cardId: bob.id, card: bob.card, viewer: 'bob@example.com', actor: 'bob@example.com' });
  assert.equal(refused.started, false);
  const held = store.findCard(thread.id, bob.id).block;
  assert.equal(held.state, 'proposed');
  assert.match(held.held.why, /^Not started by itself: preset .* not found$/);
});

test('Start pressed while Worca starts the card: one run, the other start is refused, the card keeps no reason line', async () => {
  for (const clickFirst of [false, true]) {
    const thread = store.createThread({ title: 'race' });
    const id = store.newAskId('card');
    // Both starts name the branch: the door's isValidSourceRef git spawn is its slow step, and each start passes the
    // door's first `proposed` check before the other returns from it (the double-Start row of ask-api-cards does the same).
    const card = { target: 'project', projectKey, projectName: 'demo', projectDir, workflowId: 'wf_default', title: 'Race', brief: 'Race the click', sourceBranch: 'main' };
    store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state: 'proposed', starting: true, card }] });
    const before = runIdsNow();
    const click = () => post('/api/run', { projectDir, prompt: card.brief, workflowId: 'wf_default', title: card.title, sourceBranch: 'main', askThreadId: thread.id, askCardId: id });
    const auto = () => mod.autoStarter.start({ threadId: thread.id, cardId: id, card, viewer: null, actor: 'local' });
    const [a, b] = clickFirst ? await Promise.all([click(), auto()]).then(([c, s]) => [s, c]) : await Promise.all([auto(), click()]);
    const clickOk = b.status === 200;
    assert.equal(Number(a.started === true) + Number(clickOk), 1, `exactly one start went through (clickFirst=${clickFirst})`);
    if (!clickOk) assert.equal(b.status, 409);
    const block = store.findCard(thread.id, id).block;
    assert.equal(block.state, 'started');
    assert.ok(!block.starting && !block.held, 'a lost race writes no reason on the started card');
    assert.deepEqual(addedRuns(before), [block.runId]);
    await stopRun(block.runId);
  }
});

// ── the project card (propose_scope_switch) ─────────────────────────────────────────────────────────────────────
const SCOPE_CARD = 'card_0000ab01';
/** A No-project chat whose reply posted the project card for `demo`: the reply to the person's typed message, or
 *  (`woken`) the reply to an event row that came after it. */
function projectCardChat({ woken = false } = {}) {
  const id = store.createThread({ title: 'chat' }).id;
  store.updateThread(id, { context: { pinned: false } });
  store.appendMessage(id, { role: 'user', text: 'propose a run for this project' });
  if (woken) {
    store.appendMessage(id, { role: 'assistant', text: 'Which project?', status: 'done', blocks: [] });
    store.appendMessage(id, { role: 'user', text: '[worca event] something happened', blocks: [{ kind: 'notice', synthetic: true, quiet: true, text: 'Something happened.' }] });
  }
  store.appendMessage(id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id: SCOPE_CARD, state: 'proposed',
    card: { type: 'scope-switch', reason: 'You named demo.', summary: 'demo', candidates: [{ projectKey, name: 'demo', path: projectDir, vcs: 'git' }] } }] });
  return id;
}
/** Pick the project on the card, then the run card of the reply that continues the message, once nothing is under way. */
async function pickProject(threadId) {
  const r = await post(`/api/ask/threads/${threadId}/cards/${SCOPE_CARD}`, { choice: projectKey });
  assert.equal(r.status, 200, await r.clone().text());
  return until(async () => {
    if (mod.askInFlight(threadId)) return null;
    const run = cardsOf(await snapshot(threadId)).find((b) => b.id !== SCOPE_CARD);
    return run && !run.starting ? run : null;
  });
}

test('the project card of the person\'s own message: picking the project continues the message, and its run starts by itself', async () => {
  const id = projectCardChat();
  const before = runIdsNow();
  const card = await pickProject(id);
  assert.deepEqual([card.state, Boolean(card.starting), Boolean(card.held)], ['started', false, false]);
  assert.deepEqual(addedRuns(before), [card.runId], 'exactly one run');
  assert.equal(store.listRunLinks(id).find((l) => l.cardId === card.id).origin, 'card');
  assert.equal(mod.runs.get(card.runId).startedBy, 'local');
  await stopRun(card.runId);
});

test('a project card a woken turn posted: picking the project posts the run card, nothing starts', async () => {
  const id = projectCardChat({ woken: true });
  const before = runIdsNow();
  const card = await pickProject(id);
  assert.deepEqual([card.state, Boolean(card.starting), Boolean(card.held)], ['proposed', false, false]);
  assert.deepEqual(addedRuns(before), [], 'the card waits for the person');
});

// ── widget buttons (C11) ────────────────────────────────────────────────────────────────────────────────────────
const button = (input = { title: 'Build it', brief: 'Build the plans' }) => ({ id: 'build', label: 'Build it', propose: { tool: 'propose_run', input } });
const P = (b = button()) => ({ id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }], buttons: [b] });
const Q = () => ({ id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] });
const canon = (...ws) => {
  const r = checker.checkWidgetInput({ widgets: ws });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.widgets;
};
const chatWith = (list, origin, createdBy = null) => {
  const id = store.createThread({ title: 'chat', ...(createdBy ? { createdBy } : {}) }).id;
  store.updateThread(id, { context: { pinned: true, projectKey } });
  widgets.writeWidgetList(id, canon(...list), { origin, whole: list.map((w) => w.id), tierOf: () => 3 });
  return id;
};
async function press(threadId) {
  const r = await post(`/api/ask/threads/${threadId}/widgets/plans/buttons/build/press`, {});
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  const card = await until(() => { const f = store.findCard(threadId, body.cardId); return f && !f.block.starting ? f.block : null; });
  return { body, card };
}

test('a press of a button the person\'s own turn wrote starts it, as the person', async () => {
  const id = chatWith([P()], 'person');
  const before = runIdsNow();
  const { card } = await press(id);
  assert.equal(card.state, 'started');
  assert.deepEqual(addedRuns(before), [card.runId]);
  assert.equal(store.listRunLinks(id).find((l) => l.cardId === card.id).origin, 'card');
  assert.equal(mod.runs.get(card.runId).startedBy, 'local');
  await stopRun(card.runId);
});

test('chat flow C4: a press Worca starts holds its button as starting, never as waiting for an answer; after a restart the button waits with its card', async () => {
  const id = chatWith([P()], 'person');
  const start = mod.autoStarter.start;
  mod.autoStarter.start = async () => ({ started: false, code: 'held-for-test' });   // the start is still under way
  let cardId;
  try {
    const r = await post(`/api/ask/threads/${id}/widgets/plans/buttons/build/press`, {});
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    cardId = body.cardId;
    assert.equal(store.findCard(id, cardId).block.starting, true, 'precondition: Worca is starting the card');
    assert.deepEqual(widgets.readWidgetDoc(id).holds['plans/build'], { card: cardId, state: 'starting' });
  } finally {
    mod.autoStarter.start = start;
  }
  await mod.bootMaintenance();
  const block = store.findCard(id, cardId).block;
  assert.deepEqual([block.state, block.starting, block.held && block.held.code], ['proposed', null, 'refused'], 'precondition: the sweep held the card');
  assert.deepEqual(widgets.readWidgetDoc(id).holds['plans/build'], { card: cardId, state: 'waiting' });
});

test('a button a woken turn wrote posts its card, also after a person\'s list kept it unchanged', async () => {
  const id = chatWith([P()], 'event');
  const first = await press(id);
  assert.deepEqual([first.card.state, first.card.starting, first.card.held], ['proposed', undefined, undefined]);
  const kept = chatWith([P()], 'event');
  widgets.writeWidgetList(kept, canon(P(), Q()), { origin: 'person', whole: ['notes'], tierOf: () => 3 });
  assert.equal(widgets.readWidgetDoc(kept).writers.plans, 'event', 'precondition: the kept widget is still the woken turn\'s');
  const second = await press(kept);
  assert.equal(second.card.state, 'proposed');
  assert.ok(!second.card.held);
  // A person's turn that sends the woken turn's widget again WHOLE and unchanged (copied from get_widgets), plus a new one.
  const resent = chatWith([P()], 'event');
  widgets.writeWidgetList(resent, canon(P(), Q()), { origin: 'person', whole: ['plans', 'notes'], tierOf: () => 3 });
  assert.deepEqual(widgets.readWidgetDoc(resent).writers, { plans: 'event', notes: 'person' });
  const before = runIdsNow();
  const third = await press(resent);
  assert.deepEqual([third.card.state, Boolean(third.card.starting)], ['proposed', false]);
  assert.deepEqual(addedRuns(before), [], 'the woken turn\'s proposal posts its card');
  // The same proposal spelled another way (its input keys in another order) after a drop: still the woken turn's.
  const respelled = chatWith([P()], 'event');
  widgets.writeWidgetList(respelled, canon(Q()), { origin: 'person', whole: ['notes'], tierOf: () => 3 });
  widgets.writeWidgetList(respelled, canon(P(button({ brief: 'Build the plans', title: 'Build it' })), Q()), { origin: 'person', whole: ['plans'], tierOf: () => 3 });
  assert.equal(widgets.readWidgetDoc(respelled).writers.plans, 'event');
  const fourth = await press(respelled);
  assert.deepEqual([fourth.card.state, Boolean(fourth.card.starting)], ['proposed', false]);
  assert.deepEqual(addedRuns(before), [], 'still no run: the card waits for the person');
});

test('a press behind a shared sign-in starts the run as the person who pressed, with a preset of their own', async () => {
  const { createPreset } = await import('../src/core/run-presets-store.mjs');
  const preset = createPreset({ name: 'Press preset', scope: { kind: 'project', ref: projectKey }, setup: { workflowId: 'wf_default', guardrailsId: 'normal' } }, { owner: ALICE });
  process.env.WORCA_IDENTITY_HEADER = 'x-worca-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1, ::1';
  try {
    const id = chatWith([P(button({ title: 'Build it', brief: 'Build the plans', presetId: preset.id }))], 'person', ALICE);
    const before = runIdsNow();
    const r = await post(`/api/ask/threads/${id}/widgets/plans/buttons/build/press`, {}, AS_ALICE);
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    const card = await until(() => { const f = store.findCard(id, body.cardId); return f && !f.block.starting ? f.block : null; });
    // As the press's person: their own preset is found, and the run is theirs (never "local").
    assert.equal(card.state, 'started', JSON.stringify(card.held || null));
    assert.deepEqual(addedRuns(before), [card.runId]);
    assert.equal(mod.runs.get(card.runId).startedBy, ALICE);
    await stopRun(card.runId);
    // The proposal is checked as the press's person too: a preset someone else saved is not theirs to name.
    const theirs = createPreset({ name: 'Not hers', scope: { kind: 'project', ref: projectKey }, setup: { workflowId: 'wf_default', guardrailsId: 'normal' } }, { owner: 'bob@example.com' });
    const other = chatWith([P(button({ title: 'Build it', brief: 'Build the plans', presetId: theirs.id }))], 'person', ALICE);
    const again = runIdsNow();
    const refused = await post(`/api/ask/threads/${other}/widgets/plans/buttons/build/press`, {}, AS_ALICE);
    const why = await refused.json();
    assert.equal(refused.status, 409, JSON.stringify(why));
    assert.equal(why.error, 'refused');
    assert.deepEqual(addedRuns(again), [], 'no run starts on a preset the person cannot see');
  } finally {
    delete process.env.WORCA_IDENTITY_HEADER; delete process.env.WORCA_IDENTITY_TRUSTED_PROXIES;
  }
});

/** Press while `during()` runs inside the route's window: the second askInFlight read comes right after the proposal's
 *  check (its await), before the widget is read again. */
async function pressDuring(threadId, during) {
  const jobs = mod._testing.askJobs;
  let reads = 0;
  const get = jobs.get;
  jobs.get = function (key) {
    if (key === threadId && ++reads === 2) during();
    return get.call(this, key);
  };
  try { return await press(threadId); } finally { delete jobs.get; assert.ok(reads >= 2, 'precondition: the window was reached'); }
}

test('a button a woken turn wrote again while its proposal was checked posts the card: the writer is read after the check', async () => {
  const id = chatWith([P()], 'person');
  const before = runIdsNow();
  // The same proposal under a changed row: a woken turn's whole write (the button did not change, so no 409 changed).
  const out = await pressDuring(id, () => widgets.writeWidgetList(id, canon({ ...P(), rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }] }),
    { origin: 'event', whole: ['plans'], tierOf: () => 3 }));
  assert.equal(widgets.readWidgetDoc(id).writers.plans, 'event', 'precondition: the woken turn wrote it last');
  assert.deepEqual([out.card.state, Boolean(out.card.starting), Boolean(out.card.held)], ['proposed', false, false]);
  assert.deepEqual(addedRuns(before), []);
  assert.equal(widgets.readWidgetDoc(id).holds['plans/build'].state, 'waiting');
});

test('a press whose chat-app binding cannot be read posts the card: a failed read counts as bound', async () => {
  const { getDb } = await import('../src/core/db.mjs');
  const id = chatWith([P()], 'person');
  const verdict = mod.autoStarter.verdict;
  const seen = [];
  let renamed = false;
  const restore = () => { if (renamed) { getDb().exec('ALTER TABLE chat_conversations_off RENAME TO chat_conversations'); renamed = false; } };
  // The channel is read as the verdict's argument: the table is gone from the window until the verdict is called.
  mod.autoStarter.verdict = function (a) { restore(); seen.push(a.channel); return verdict.call(this, a); };
  const before = runIdsNow();
  let out;
  try {
    out = await pressDuring(id, () => { getDb().exec('ALTER TABLE chat_conversations RENAME TO chat_conversations_off'); renamed = true; });
  } finally {
    mod.autoStarter.verdict = verdict;
    restore();
  }
  assert.deepEqual(seen, [true]);
  assert.deepEqual([out.card.state, Boolean(out.card.starting), Boolean(out.card.held)], ['proposed', false, false]);
  assert.deepEqual(addedRuns(before), [], 'nothing starts by itself');
});

test('a press after the chat read outside text, a press with the chat\'s confirm, and the setting ask post the card', async () => {
  const outside = chatWith([P()], 'person');
  store.markReadOutside(outside);
  const a = await press(outside);
  assert.deepEqual([a.card.state, a.card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }]);
  const confirm = chatWith([P(button({ title: 'Drop', brief: 'Drop the old tables', confirm: 'This deletes the v1 tables.' }))], 'person');
  const b = await press(confirm);
  assert.deepEqual([b.card.state, b.card.held], ['proposed', { code: 'confirm', why: 'This deletes the v1 tables.' }]);
  const bound = chatWith([P()], 'person');   // a chat bound to a chat app's thread keeps its Start button (D3.2)
  conversations.createConversation({ plugin: 'discord-chat', channelId: 'main', platform: 'discord', parentChatId: 'C1',
    chatId: `T-${bound}`, ownerUserId: 'U1', worcaIdentity: 'local', askThreadId: bound });
  const before = runIdsNow();
  const d = await press(bound);
  assert.deepEqual([d.card.state, Boolean(d.card.starting), Boolean(d.card.held)], ['proposed', false, false]);
  assert.deepEqual(addedRuns(before), [], 'a bound chat starts nothing by itself');
});

test('a new press never replaces a card of that button Worca is still starting (its hold went with a rewrite of its proposal)', async () => {
  const id = chatWith([P()], 'event');   // the new press posts its card: only the supersede step is under test
  const old = store.newAskId('card');
  const older = { tool: 'propose_run', input: { title: 'Build it', brief: 'An older proposal' } };
  store.appendMessage(id, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: old, state: 'proposed', starting: true, card: { brief: 'x', workflowId: 'wf_default', projectDir }, from: { widget: 'plans', button: 'build' },
      fromProposal: widgets.proposalHash(older) }] });
  assert.equal(widgets.readWidgetDoc(id).holds['plans/build'], undefined, 'precondition: no hold, as after a rewrite of the button');
  // Chat flow D20: while the button still offers the card's own proposal, a press opens the card Worca is starting.
  const same = chatWith([P(button(older.input))], 'event');
  const starting = store.newAskId('card');
  store.appendMessage(same, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: starting, state: 'proposed', starting: true, card: { brief: 'x', workflowId: 'wf_default', projectDir }, from: { widget: 'plans', button: 'build' },
      fromProposal: widgets.proposalHash(older) }] });
  const opened = await post(`/api/ask/threads/${same}/widgets/plans/buttons/build/press`, {});
  assert.deepEqual([opened.status, await opened.json()], [200, { cardId: starting, open: true }]);
  assert.equal(store.listMessages(same).length, 1, 'nothing posted');
  const { card } = await press(id);
  assert.notEqual(card.id, old);
  const kept = store.findCard(id, old).block;
  assert.deepEqual([kept.state, kept.starting, kept.supersededBy], ['proposed', true, undefined], 'the card being started is left to its start');
  await settings.setChatPrefs({ runStart: 'ask' });
  try {
    const c = await press(chatWith([P()], 'person'));
    assert.deepEqual([c.card.state, Boolean(c.card.starting), Boolean(c.card.held)], ['proposed', false, false]);
    const { card } = await ask('propose a run for this project');
    assert.deepEqual([card.state, Boolean(card.held)], ['proposed', false]);
  } finally {
    await settings.setChatPrefs({ runStart: 'auto' });
  }
});

test('a reply that read a web page, an extension message and a quoted file each post the card with the outside reason', async () => {
  const before = runIdsNow();
  const page = await ask('propose a run for this project MOCK_OUTSIDE');
  assert.deepEqual([page.card.state, page.card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }]);
  assert.ok(store.getThread(page.thread.id).readOutside, 'the chat is marked');
  const later = await ask('propose a run for this project', { thread: page.thread });
  assert.deepEqual([later.card.state, later.card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }], 'a later reply in that chat asks too');
  const conf = await ask('propose a run for this project MOCK_CONFIRM');
  assert.deepEqual([conf.card.state, conf.card.held], ['proposed', { code: 'confirm', why: 'This deletes the old tables.' }]);
  for (const extra of [{ client: 'browser-extension' }, { files: [{ name: 'quote.txt', kind: 'text', mime: 'text/plain', text: 'from someone else', quoted: true }] }]) {
    const thread = store.createThread({ title: 'outside' });
    const r = await mod.startAskTurn({ threadId: thread.id, thread: store.getThread(thread.id), ctx: { projectKey }, ...MODEL,
      text: 'propose a run for this project', ...extra });
    assert.equal(r.ok, true, JSON.stringify(r));
    const { card } = await settledCard(thread.id);
    assert.deepEqual([card.state, card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }], JSON.stringify(Object.keys(extra)));
    assert.ok(store.getThread(thread.id).readOutside);
  }
  assert.deepEqual(addedRuns(before), [], 'nothing started');
});

// ── a run from outside (C2) ─────────────────────────────────────────────────────────────────────────────────────
/** A real pipelines row on the project whose task came from a tracker; → its id. */
async function trackerRun() {
  const p = await createPipeline(projectDir, { prompt: 'Fix PROJ-7: the issue text', title: 'Fix PROJ-7' });
  getDb().prepare('UPDATE pipelines SET source_type = ? WHERE id = ?').run('plugin', p.id);
  return p.id;
}
/** A chat whose stored reply read run `pid` with get_run (no mark). */
function chatThatRead(pid) {
  const t = store.createThread({ title: 'read a run' });
  store.updateThread(t.id, { context: { pinned: true, projectKey } });
  store.appendMessage(t.id, { role: 'user', text: 'what did that run do?' });
  store.appendMessage(t.id, { role: 'assistant', text: 'It fixed PROJ-7.', status: 'done',
    blocks: [{ kind: 'tool', id: 'toolu_1', name: 'mcp__worca__get_run', input: { id: pid }, status: 'done' }] });
  assert.equal(store.getThread(t.id).readOutside, null, 'precondition: no mark');
  return store.getThread(t.id);
}

test('chat flow C2: a stored read of a tracker run holds the next reply\'s card (outsideBefore)', async () => {
  const thread = chatThatRead(await trackerRun());
  const before = runIdsNow();
  const { card } = await ask('propose a run for this project', { thread });
  assert.deepEqual([card.state, card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }]);
  assert.deepEqual(addedRuns(before), []);
});

test('chat flow C2: a widget press in a chat that read a tracker run asks first', async () => {
  const id = chatThatRead(await trackerRun()).id;
  widgets.writeWidgetList(id, canon(P()), { origin: 'person', whole: ['plans'], tierOf: () => 3 });
  const before = runIdsNow();
  const { card } = await press(id);
  assert.deepEqual([card.state, card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }]);
  assert.deepEqual(addedRuns(before), []);
});

test('chat flow C2: a tracker run that wakes the chat marks it, and the person\'s next turn posts the card', async () => {
  const pid = await trackerRun();
  const thread = store.createThread({ title: 'wake' });
  store.updateThread(thread.id, { context: { projectKey } });
  const runId = 'uuid-outside-wake-1';
  const cardId = 'card_20000001';
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: cardId, state: 'started', runId, card: { title: 'Fix PROJ-7', brief: 'Fix it', workflowId: 'wf_default' } }] });
  store.linkRun(thread.id, { runId, cardId, pipelineId: pid, status: 'running', origin: 'card' });
  const orch = new EventEmitter();
  orch.state = { id: pid, title: 'Fix PROJ-7', status: 'running' };
  orch.getState = () => ({ ...orch.state });
  orch.answer = () => true;
  mod.runs.set(runId, { id: runId, runId, kind: 'run', orch, pipelineId: pid, title: 'Fix PROJ-7', status: 'running',
    startedAt: new Date().toISOString(), events: [], pendingQuestion: null, projectDir });
  await settings.setChatPrefs({ replyToRuns: true });
  try {
    mod._testing.attachAskFollower(orch, { threadId: thread.id, runId, cardId });
    orch.emit('done', { status: 'done' });
    await until(() => store.listMessages(thread.id).some((m) => m.role === 'user' && (m.blocks || []).some((b) => b.kind === 'notice' && b.event === 'run')));
    await until(() => !mod.askInFlight(thread.id));
    assert.ok(store.getThread(thread.id).readOutside, 'the wake marked the chat');
    const before = runIdsNow();
    const { card } = await ask('propose a run for this project', { thread: store.getThread(thread.id) });
    assert.deepEqual([card.state, card.held], ['proposed', { code: 'outside', why: OUTSIDE_WHY }]);
    assert.deepEqual(addedRuns(before), []);
  } finally {
    await settings.setChatPrefs({ replyToRuns: false });
    mod.runs.delete(runId);
  }
});

// ── the chat's cards line and the boot (C4) ─────────────────────────────────────────────────────────────────────
const seedStarting = () => {
  const id = store.createThread({ title: 'cards' }).id;
  store.appendMessage(id, { role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_0a0a0a01', state: 'proposed', starting: true, card: { brief: 'x', workflowId: 'wf_default', projectDir, projectName: 'demo' } },
    { kind: 'card', id: 'card_0a0a0a02', state: 'proposed', starting: true, card: { type: 'run-sequence', title: 'Two', members: [{}, {}], projectName: 'demo' } },
    { kind: 'card', id: 'card_0a0a0a03', state: 'proposed', starting: null, card: { brief: 'y', workflowId: 'wf_default', projectDir, projectName: 'demo' } },
  ] });
  return id;
};

test('the chat\'s cards line reads starting for a run card and a card for several runs Worca is starting', async () => {
  const id = seedStarting();
  const out = await mod._testing.resolveAskContext(id, {});
  assert.deepEqual(out.cards.map((c) => [c.id, c.state]), [['card_0a0a0a01', 'starting'], ['card_0a0a0a02', 'starting'], ['card_0a0a0a03', 'proposed']]);
});

test('the boot sweep, before its first await, turns a card left starting into one that waits for Start with the restart reason', async () => {
  const id = seedStarting();
  const boot = mod.bootMaintenance();
  const blocks = store.listMessages(id).flatMap((m) => m.blocks || []);
  assert.deepEqual(blocks.map((b) => [b.id, b.state, b.starting ?? null, b.held ? b.held.why : null]), [
    ['card_0a0a0a01', 'proposed', null, 'Not started by itself: Worca restarted. Look at Runs before you press Start.'],
    ['card_0a0a0a02', 'proposed', null, 'Not started by itself: Worca restarted. Look at Runs before you press Start.'],
    ['card_0a0a0a03', 'proposed', null, null],
  ]);
  await boot;
});
