// test/ui-chat-run-card-facts.test.mjs — the data of the run cards beside a chat (chat flow plan C11, C7): a run the
// tab holds moves with the run store; one it does not hold is read over REST (`live` fills the question, the activity
// and the error) and read again while it works; a run with no row yet shows the Worca row; a sequence's run is a run
// like any other (no sequence is ever read), and its planning run reads its tasks for the Plans card; the clocks tick
// for shown cards only. A fake run store and `fetch`, mocked timers, the run
// line's own fixtures. The last test boots the real app once: its run store hands on what a step does now (C7).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunCardFacts } from '../ui/public/chat/run-card-facts.mjs';
import { at, moment, pipeline } from './helpers/run-line-fixtures.mjs';
import { bootChat, hello, liveRun } from './helpers/chat-panel-boot.mjs';

const P = '3f9a1c2e';
const Q = 'c3d4e5f6';
const SEQ = 'seq_5b7c9d1e0f12';
const NOW = Date.parse('2026-12-05T12:00:00.000Z');

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const flush = async (n = 12) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

/** A live snapshot as app.js askRunSnapshot gives it: `run` is the tab's own run. */
const held = (run, over = {}) => ({
  source: 'live', runId: 'r1', pipelineId: P, title: 'Fix the login', projectKey: null, workspaceId: null,
  projectDir: '/w/app', status: run.status, pendingQuestion: run.pendingQuestion || null,
  terminal: ['done', 'stopped', 'error'].includes(run.status), branch: 'feat/login', run, ...over,
});
/** A REST detail state over a run-line moment (artifacts.mjs rowToState: what snapshotFromState reads). */
const restState = (run, over = {}) => ({ id: P, title: 'Fix the login', projectKey: 'app-0001', target: 'project', ...run, ...over });
/** `live` of GET /api/ask/runs/:id (askRunLive). */
const live = (over = {}) => ({ runId: 'r9', status: 'running', activity: {}, asking: null, error: null, setupStage: null,
  execEnvWaiting: null, lastAction: null, pauseReason: null, limitResetAt: null, elapsedMs: null, elapsedSince: null, ...over });

function store(snaps = []) {
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const subs = new Set();
  return {
    byRun, subs,
    get: (runId) => byRun.get(runId) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    poke(runId, type) { for (const fn of [...subs]) fn(runId, type); },
  };
}

/** `answers[url]` is a response or a function of the call count; any other URL answers 404. */
function rig({ snaps = [], answers = {}, shown = () => true, canCreatePr = () => false } = {}) {
  const runStore = store(snaps);
  const calls = [];
  const fetch = async (url) => {
    calls.push(String(url));
    const a = answers[String(url)];
    const n = calls.filter((c) => c === String(url)).length;
    const ans = typeof a === 'function' ? a(n) : a;
    return ans || json(404, { error: 'not found' });
  };
  let changes = 0;
  let clock = NOW;
  const facts = createRunCardFacts({ runStore, fetch, now: () => clock, onChange: () => { changes += 1; }, shown, canCreatePr });
  return { runStore, calls, facts, answers, changes: () => changes, setNow: (t) => { clock = t; },
    asked: (url) => calls.filter((c) => c === url).length };
}

const follow = (over = {}) => ({ key: `run:${P}`, kind: 'run', run: P, liveId: null, sequence: null, title: 'Fix the login',
  project: 'app', origin: 'propose', cardId: null, ended: false, at: '2026-12-05T11:00:00.000Z', ...over });
const RUN_URL = `/api/ask/runs/${P}`;

test('a run the tab holds moves with its frames, and no run is read over REST', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(moment(3))] });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  const a = r.facts.cardOf(f);
  assert.equal(a.state, 'working');
  assert.equal(a.word, 'Building');
  assert.equal(r.asked(RUN_URL), 0, 'a held run is not read');
  await flush(20);
  // The run's next frame: the store holds the new run; its poke repaints.
  const before = r.changes();
  r.runStore.byRun.set('r1', held(moment(4)));
  r.runStore.poke('r1', 'state');
  await flush();
  assert.equal(r.changes(), before + 1, 'a frame of the run changes the cards');
  assert.equal(r.facts.cardOf(f).word, 'Reviewing');
  // A log frame does not: the cards' tick reads new activity (C7).
  r.runStore.poke('r1', 'log');
  await flush();
  assert.equal(r.changes(), before + 1);
  // Another run's frame does not either.
  r.runStore.byRun.set('r2', held(moment(1), { runId: 'r2', pipelineId: Q }));
  r.runStore.poke('r2', 'state');
  await flush();
  assert.equal(r.changes(), before + 1);
  // The ref the controls read: the held run's project folder, branch and title.
  assert.deepEqual(r.facts.refOf(f), { runId: 'r1', pipelineId: P, projectKey: null, workspaceId: null, projectDir: '/w/app',
    title: 'Fix the login', branch: 'feat/login', status: 'running' });
  r.facts.destroy();
});

test('a run it does not hold is read, and read again after 30 s while it works; not once it ended', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let state = restState(moment(3));
  const r = rig({ answers: { [RUN_URL]: () => json(200, { state, live: live(), extras: null }) } });
  const f = follow();
  r.facts.want([f]);
  assert.equal(r.facts.cardOf(f), null, 'nothing to draw while the first read is out');
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  assert.equal(r.facts.cardOf(f).word, 'Building');
  t.mock.timers.tick(29_999);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  state = restState(moment(7));
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'read again after 30 s');
  assert.equal(r.facts.cardOf(f).state, 'ready');
  t.mock.timers.tick(120_000);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'a finished run is not read again');
  // A run no longer wanted is not read again either.
  r.facts.want([]);
  r.facts.destroy();
});

test('a finished run read over REST offers Create PR once a store poke with no run (the History load) says a PR host exists', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let host = false;
  const r = rig({ canCreatePr: () => host, answers: { [RUN_URL]: json(200, { state: restState(moment(7)), live: null, extras: null }) } });
  const f = follow({ ended: true });
  r.facts.want([f]);
  await flush(60);
  assert.deepEqual(r.facts.cardOf(f).result.act, { id: 'open', label: 'Open' }, 'no PR host known yet');
  await flush(60);                                    // the card's files read (started by cardOf) lands
  const before = r.changes();
  await flush(60);
  assert.equal(r.changes(), before, 'every read has landed: nothing repaints before the poke');
  host = true;
  // A finished run gets no frames and no tick: only the History load's poke (app.js pokeAskRuns(null, 'history')) repaints.
  r.runStore.poke(null, 'history');
  await flush();
  assert.equal(r.changes(), before + 1, 'a poke with no run repaints the cards');
  assert.deepEqual(r.facts.cardOf(f).result.act, { id: 'create-pr', label: 'Create PR' });
  assert.equal(r.asked(RUN_URL), 1, 'the finished run is not read again');
  r.facts.destroy();
});

test('a run read over REST draws its send-back and its agent\'s line (a page reloaded mid-run)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const run = moment(5);
  const exec = run.active[0].executionId;
  const body = { state: restState(run), extras: null,
    live: live({ activity: { [exec]: { text: 'Edit src/login.mjs', desc: '', at: NOW - 3000 } }, elapsedMs: 120000, elapsedSince: new Date(NOW - 5000).toISOString() }) };
  const r = rig({ answers: { [RUN_URL]: json(200, body) } });
  const f = follow();
  r.facts.want([f]);
  await flush();
  const c = r.facts.cardOf(f);
  assert.ok(c.line && c.line.arrow, 'the line carries the send-back');
  assert.equal(c.agents.length, 1);
  assert.equal(c.agents[0].key, exec);
  assert.equal(c.agents[0].doing, 'Editing src/login.mjs', 'what the agent does, from the server\'s live entry');
  assert.equal(c.clock.ms, 120000);
  assert.ok(c.clock.since > 0, 'the clock runs on from the server\'s anchor');
  r.facts.destroy();
});

test('a run read over REST asks with the server\'s words, and a failed one says why', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const run = { ...moment(1), status: 'running' };
  const exec = run.active[0].executionId;
  let body = { state: restState(run), extras: null, live: live({ asking: { id: 'q1', kind: 'clarify', heading: 'A question from Refine',
    text: 'Which login page: the old one or the new one?', count: 2, nodeId: run.active[0].nodeId, executionId: exec } }) };
  const r = rig({ answers: { [RUN_URL]: () => json(200, body) } });
  const f = follow();
  r.facts.want([f]);
  await flush();
  const c = r.facts.cardOf(f);
  assert.equal(c.state, 'needs-you');
  assert.deepEqual(c.wait, { kind: 'ask', title: 'A question from Refine', text: 'Which login page: the old one or the new one?',
    act: { id: 'answer', label: 'Answer' } });
  body = { state: restState({ ...run, status: 'error' }), extras: null, live: live({ status: 'error', error: 'git push failed: no remote' }) };
  t.mock.timers.tick(30_000);
  await flush();
  const d = r.facts.cardOf(f);
  assert.equal(d.state, 'failed');
  assert.equal(d.wait.title, 'git push failed: no remote');
  r.facts.destroy();
});

test('a run with no row yet shows the Worca row and is read again after 2 s; a gone run that ended is not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ answers: { [RUN_URL]: (n) => (n < 3 ? json(404, { error: 'run not found' }) : json(200, { state: restState(moment(1)), live: live(), extras: null })) } });
  const f = follow({ liveId: 'r9' });
  r.facts.want([f]);
  await flush();
  const c = r.facts.cardOf(f);
  assert.equal(c.state, 'starting');
  assert.deepEqual(c.agents.map((a) => [a.name, a.doing]), [['Worca', 'Getting the run ready']]);
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'read again after 2 s');
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(r.asked(RUN_URL), 3);
  assert.equal(r.facts.cardOf(f).word, 'Planning', 'the row came');
  r.facts.destroy();

  const g = rig();
  const gone = follow({ ended: true });
  g.facts.want([gone]);
  await flush();
  const e = g.facts.cardOf(gone);
  assert.equal(e.state, 'stopped');
  assert.equal(e.word, 'Deleted');
  assert.equal(e.result, null);
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(g.asked(RUN_URL), 1, 'a gone run is not read again');
  g.facts.destroy();
});

/** The card's file without the rows it counted (C8 adds `list`, pinned through the press in ui-chat-widgets-groups). */
const fileHead = (file) => (file ? { path: file.path, name: file.name, more: file.more } : file);

test('the newest file comes from the run\'s artifacts read, every page of it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const files = (from, n) => Array.from({ length: n }, (_, i) => ({ relPath: `out/f${from + i}.md` }));
  const r = rig({ snaps: [held(moment(3))], answers: {
    [`/api/runs/${P}/artifacts`]: json(200, { artifacts: files(0, 200), truncated: true, nextOffset: 200 }),
    [`/api/runs/${P}/artifacts?offset=200`]: json(200, { artifacts: files(200, 3), truncated: false }),
  } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush(30);
  assert.deepEqual(fileHead(r.facts.cardOf(f).file), { path: 'out/f202.md', name: 'f202.md', more: 202 });
  // An artifact frame reads them again, a moment later.
  r.answers[`/api/runs/${P}/artifacts`] = json(200, { artifacts: files(0, 2), truncated: false });
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush(30);
  assert.deepEqual(fileHead(r.facts.cardOf(f).file), { path: 'out/f1.md', name: 'f1.md', more: 1 });
  r.facts.destroy();
});

test('a run that has only what it was started with shows no file: each artifact\'s kind reaches the card', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(moment(3))], answers: {
    [`/api/runs/${P}/artifacts`]: json(200, { artifacts: [{ relPath: 'prompt.md', kind: 'prompt' }], truncated: false }),
  } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush(30);
  assert.equal(r.facts.cardOf(f).file, null, 'the prompt is not the run\'s newest file');
  // Once the run writes one, that is the file, and the prompt is not counted beside it.
  r.answers[`/api/runs/${P}/artifacts`] = json(200, { artifacts: [{ relPath: 'prompt.md', kind: 'prompt' },
    { relPath: 'plans/team-invites.md', kind: 'plan' }], truncated: false });
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush(30);
  assert.deepEqual(fileHead(r.facts.cardOf(f).file), { path: 'plans/team-invites.md', name: 'team-invites.md', more: 0 });
  r.facts.destroy();
});

test('a held run that ended takes its pull request from the server\'s read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const PR = { url: 'https://github.com/acme/app/pull/12', number: 12, state: 'open' };
  const r = rig({ snaps: [held(moment(7))], answers: {
    [RUN_URL]: json(200, { state: restState(moment(7)), live: null, extras: { pr: PR, results: null } }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1, 'read once for what the tab does not hold');
  const c = r.facts.cardOf(f);
  assert.equal(c.result.act.id, 'view-pr');
  assert.equal(c.result.act.href, PR.url);
  r.facts.destroy();
});

test('an ended run\'s card says the size of its change from the server\'s read (C5: the facts hand `s.results`)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const results = { filesChanged: 14, additions: 1204, deletions: 318 };
  const r = rig({ answers: { [RUN_URL]: json(200, { state: restState(moment(7)), live: null, extras: { pr: null, results } }) } });
  const f = follow({ ended: true });
  r.facts.want([f]);
  await flush(60);
  assert.deepEqual(r.facts.cardOf(f).changes, { files: 14, added: 1204, removed: 318 });
  // A held run that ended takes them from the same read.
  const h = rig({ snaps: [held(moment(7))], answers: {
    [RUN_URL]: json(200, { state: restState(moment(7)), live: null, extras: { pr: null, results } }) } });
  const g = follow({ liveId: 'r1', ended: true });
  h.facts.want([g]);
  h.facts.cardOf(g);
  await flush(60);
  assert.deepEqual(h.facts.cardOf(g).changes, { files: 14, added: 1204, removed: 318 });
  r.facts.destroy();
  h.facts.destroy();
});

/** The tab's copy of a run it got from a hello after the run ended (app.js makeRun + onHello): its graph and its
 *  status, none of what it did. */
const helloCopy = (status, over = {}) => ({ stepper: moment(3).stepper, status, steps: [], active: [], tokens: {},
  wireDeliveries: {}, gate: null, pendingQuestion: null, endReached: undefined, elapsedMs: null, elapsedSince: null, ...over });
/** The run as the server saved it: stopped while it built, after 3 min 9 s. */
const stoppedState = (over = {}) => restState({ ...moment(3), status: 'stopped', active: [], elapsedMs: 189000, ...over });

test('an ended run the tab holds without its step rows (a page loaded since) shows the server\'s steps and time', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(helloCopy('stopped'))], answers: {
    [RUN_URL]: json(200, { state: stoppedState(), live: null, extras: null }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  assert.equal(r.facts.cardOf(f), null, 'nothing to draw while the read is out: never a run that did nothing');
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  const c = r.facts.cardOf(f);
  const at = c.line.steps.findIndex((s) => s.id === 'n_implementer');
  assert.equal(c.line.steps[at].state, 'stopped', 'the step it stopped in, not a step never reached');
  assert.equal(c.line.cur, at);
  assert.equal(c.word, `Stopped at ${c.line.steps[at].label}`);
  assert.equal(c.clock.ms, 189000, 'the time it ran');
  assert.equal(r.facts.refOf(f).runId, 'r1', 'its actions still go to the run the tab holds');
  r.facts.destroy();
});

test('a tab\'s copy stays until the server\'s read is of this ending; then the read is the run, own rows or not', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  // The saved row still reads running (the read came before the ending was saved): the tab knows the run stopped.
  const lag = rig({ snaps: [held(helloCopy('stopped'))], answers: {
    [RUN_URL]: json(200, { state: stoppedState({ status: 'running' }), live: null, extras: null }) } });
  const f = follow({ liveId: 'r1', ended: true });
  lag.facts.want([f]);
  lag.facts.cardOf(f);
  await flush();
  assert.equal(lag.facts.cardOf(f).state, 'stopped', 'never a working card for a run the tab knows has ended');
  lag.facts.destroy();
  // The read failed (offline, refused): the tab's copy still says how the run ended.
  const off = rig({ snaps: [held(helloCopy('stopped'))], answers: { [RUN_URL]: json(500, { error: 'no' }) } });
  off.facts.want([f]);
  await flush();
  assert.equal(off.facts.cardOf(f).state, 'stopped');
  off.facts.destroy();
  // A tab that watched the run end: once the server's read of this ending lands, that read is the run (D1).
  const own = { ...moment(3), status: 'stopped', active: [], elapsedMs: 61000 };
  const seen = rig({ snaps: [held(own)], answers: {
    [RUN_URL]: json(200, { state: stoppedState(), live: null, extras: null }) } });
  seen.facts.want([f]);
  seen.facts.cardOf(f);
  await flush();
  assert.equal(seen.facts.cardOf(f).clock.ms, 189000, 'the server\'s read of this ending');
  seen.facts.destroy();
});

// ---- an ended run's card says what is true (chat widgets fixes C4): the server's read of this ending, Finishing while
// the run's teardown runs, and a frame that reads it again.

/** GET /api/ask/runs/:id's answer for a saved state, with C1's `finishing`. */
const readBody = (state, { finishing = false, extras = null } = {}) => json(200, { state, live: null, extras, finishing });
/** The run as the server saved it at its end: done, its branch dropped as unchanged (nothing to ship: Done). */
const DROPPED = { source: 'main', feature: 'worca-cc/plan-0a1b2c3d', branchDeleted: { reason: 'unchanged', at: 'x' } };
const doneState = (over = {}) => restState(moment(7), over);
const OPEN = { id: 'open', label: 'Open' };
const PR_OPEN = { url: 'https://github.com/acme/app/pull/12', number: 12, state: 'open' };
/** A fetch answer held until `release()`. */
const heldAnswer = (res) => { let release; const p = new Promise((r) => { release = () => r(res); }); return { p, release: () => release() }; };

test('a held run that ends: Finishing while its teardown runs, then Done once a frame reads it again, with no new run frame', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let body = readBody(doneState({ branch: DROPPED }), { finishing: true });
  const r = rig({ canCreatePr: () => true, snaps: [held(moment(7))], answers: { [RUN_URL]: () => body } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  const a = r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 1, 'the first read is out');
  assert.equal(a.word, 'Finishing', 'the tab watched it end: never Ready to ship before the teardown');
  assert.equal(a.short, 'Finishing');
  assert.deepEqual(a.result.act, OPEN, 'no Create PR while it finishes');
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Finishing', 'the read says finishing');
  body = readBody(doneState({ branch: DROPPED }));
  const before = r.changes();
  r.facts.again('r1');
  assert.equal(r.asked(RUN_URL), 2, 'again: one more read now');
  await flush();
  assert.ok(r.changes() > before, 'the read repaints: the settle frame pokes no store');
  const c = r.facts.cardOf(f);
  assert.equal(c.word, 'Done');
  assert.equal(c.short, 'Done');
  assert.deepEqual(c.result.act, OPEN);
  t.mock.timers.tick(60_000);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'a settled read is not read again');
  r.facts.destroy();
});

test('a read that never stops saying finishing is read again every 2 s, while the run is wanted', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(moment(7))], answers: { [RUN_URL]: () => readBody(doneState(), { finishing: true }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'after 2 s');
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(r.asked(RUN_URL), 3);
  assert.equal(r.facts.cardOf(f).word, 'Finishing');
  r.facts.want([]);
  t.mock.timers.tick(10_000);
  await flush();
  assert.equal(r.asked(RUN_URL), 3, 'no longer wanted: no more reads');
  r.facts.destroy();
});

test('again: by the live id for a follow that names the pipeline id only; nothing for a run no follow names', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(moment(7))], answers: { [RUN_URL]: () => readBody(doneState()) } });
  const f = member(1, { ended: true });               // a sequence member: liveId null
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  r.facts.again('r1');                                 // the settle frame names the live id
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'resolved through the store to the pipeline id');
  r.facts.again(P);
  await flush();
  assert.equal(r.asked(RUN_URL), 3, 'by the pipeline id');
  // A card painted for a follow that is not wanted has an entry, yet no wanted follow names its run: no read.
  r.facts.cardOf(follow({ key: `run:${Q}`, run: Q, ended: true }));
  await flush();
  const qReads = r.calls.filter((u) => u === `/api/ask/runs/${Q}`).length;
  for (const id of [Q, 'r9', '', null]) r.facts.again(id);
  await flush();
  assert.equal(r.asked(RUN_URL), 3, 'no follow names them');
  assert.equal(r.calls.filter((u) => u === `/api/ask/runs/${Q}`).length, qReads, 'an unwanted run is not read again');
  // A followed run with no entry yet: nothing; the first paint reads it.
  const g = rig({ answers: { [RUN_URL]: () => readBody(doneState()) } });
  g.facts.want([]);
  g.facts.again(P);
  await flush();
  assert.equal(g.asked(RUN_URL), 0);
  r.facts.destroy();
  g.facts.destroy();
});

test('a chat opened on a run that ended long ago: nothing until the read lands, then Done; never Finishing or Ready to ship', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  for (const [name, copy] of [['a copy from a hello (no step rows)', helloCopy('done')], ['a settled copy with its rows', { ...moment(7), settled: true }]]) {
    const r = rig({ canCreatePr: () => true, snaps: [held(copy)], answers: { [RUN_URL]: () => readBody(doneState({ branch: DROPPED })) } });
    const f = follow({ liveId: 'r1', ended: true });
    r.facts.want([f]);
    assert.equal(r.facts.cardOf(f), null, `${name}: nothing to draw while the read is out`);
    await flush();
    const c = r.facts.cardOf(f);
    assert.equal(c.word, 'Done', name);
    assert.deepEqual(c.result.act, OPEN, name);
    r.facts.destroy();
  }
});

test('a read that fails: Finishing and asked again after 2 s for a copy not seen to settle; a settled copy is the tab\'s, asked again after 30 s', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = follow({ liveId: 'r1', ended: true });
  const r = rig({ canCreatePr: () => true, snaps: [held(moment(7))], answers: { [RUN_URL]: json(500, { error: 'down' }) } });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Finishing');
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'after 2 s while it says Finishing');
  // Any answer clears the failure: the read of this ending is the run.
  r.answers[RUN_URL] = readBody(doneState({ branch: DROPPED }));
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Done');
  r.facts.destroy();

  const s = rig({ canCreatePr: () => true, snaps: [held({ ...moment(7), settled: true })], answers: { [RUN_URL]: json(500, { error: 'down' }) } });
  s.facts.want([f]);
  s.facts.cardOf(f);
  await flush();
  const c = s.facts.cardOf(f);
  assert.equal(c.state, 'ready');
  assert.notEqual(c.word, 'Finishing', 'a settled copy: the tab\'s, as today');
  assert.deepEqual(c.result.act, { id: 'create-pr', label: 'Create PR' });
  t.mock.timers.tick(29_999);
  await flush();
  assert.equal(s.asked(RUN_URL), 1, 'not before 30 s');
  t.mock.timers.tick(1);
  await flush();
  assert.equal(s.asked(RUN_URL), 2);
  s.facts.destroy();
});

test('a 404 for an ended held run: the tab\'s copy, Finishing unless settled; a later lineage is read again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const f = follow({ liveId: 'r1', ended: true });
  const r = rig({ snaps: [held(moment(7))] });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  assert.equal(r.facts.cardOf(f).word, 'Finishing');
  t.mock.timers.tick(10_000);
  await flush();
  r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 1, 'a 404 for this lineage is not read again');
  r.runStore.byRun.set('r1', held({ ...moment(7), settled: true }));
  assert.equal(r.facts.cardOf(f).state, 'ready', 'settled: the tab\'s copy');
  assert.notEqual(r.facts.cardOf(f).word, 'Finishing');
  // Resumed and ended again: a new live id, a new read.
  r.runStore.byRun.delete('r1');
  r.runStore.byRun.set('r2', held(moment(7), { runId: 'r2' }));
  r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 2, 'the later lineage is read');
  r.facts.destroy();
});

test('a run the tab does not hold, read while finishing: Finishing, then Done', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let body = readBody(doneState({ branch: DROPPED }), { finishing: true });
  const r = rig({ answers: { [RUN_URL]: () => body } });
  const f = follow({ ended: true });
  r.facts.want([f]);
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Finishing');
  // A read that fails while the card says Finishing is asked again after 2 s, not 30 s.
  body = json(500, { error: 'down' });
  t.mock.timers.tick(2000);
  await flush();
  assert.equal(r.asked(RUN_URL), 2);
  assert.equal(r.facts.cardOf(f).word, 'Finishing', 'a failed read keeps what is known');
  body = readBody(doneState({ branch: DROPPED }));
  t.mock.timers.tick(1999);
  await flush();
  assert.equal(r.asked(RUN_URL), 2);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(r.asked(RUN_URL), 3, 'after 2 s while it says Finishing');
  assert.equal(r.facts.cardOf(f).word, 'Done');
  r.facts.destroy();
});

test('a held run that ends with changes: Finishing, then Ready to ship with Create PR; a pull request frame reads In review, then Merged', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let body = readBody(doneState(), { finishing: true });
  const r = rig({ canCreatePr: () => true, snaps: [held(moment(7))], answers: { [RUN_URL]: () => body } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  assert.equal(r.facts.cardOf(f).word, 'Finishing');
  await flush();
  body = readBody(doneState());
  r.facts.again('r1');
  await flush();
  const a = r.facts.cardOf(f);
  assert.equal(a.state, 'ready');
  assert.deepEqual(a.result.act, { id: 'create-pr', label: 'Create PR' });
  body = readBody(doneState(), { extras: { pr: PR_OPEN, results: null } });
  r.facts.again(P);
  await flush();
  const b = r.facts.cardOf(f);
  assert.equal(b.state, 'in-review');
  assert.equal(b.result.act.id, 'view-pr');
  body = readBody(doneState(), { extras: { pr: { ...PR_OPEN, state: 'MERGED' }, results: null } });
  r.facts.again(P);
  await flush();
  assert.equal(r.facts.cardOf(f).state, 'merged');
  // The ref of an ended held run: the server's project, the tab's run id.
  const ref = r.facts.refOf(f);
  assert.equal(ref.projectKey, 'app-0001');
  assert.equal(ref.runId, 'r1');
  assert.equal(ref.pipelineId, P);
  r.facts.destroy();
});

test('the lineage: a run resumed and ended the same way again is read again, and the older read is not drawn until it lands', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const second = heldAnswer(readBody(stoppedState({ status: 'error', elapsedMs: 222000 })));
  const r = rig({ snaps: [held(helloCopy('error'))], answers: {
    [RUN_URL]: (n) => (n === 1 ? readBody(stoppedState({ status: 'error' })) : second.p) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.facts.cardOf(f).clock.ms, 189000);
  r.runStore.byRun.delete('r1');
  r.runStore.byRun.set('r2', held(helloCopy('error'), { runId: 'r2' }));
  assert.equal(r.facts.cardOf(f), null, 'the older read is not this ending');
  assert.equal(r.asked(RUN_URL), 2);
  second.release();
  await flush();
  assert.equal(r.facts.cardOf(f).clock.ms, 222000, 'the read of this ending');
  assert.equal(r.facts.refOf(f).runId, 'r2');
  r.facts.destroy();
});

test('a paused run\'s pending 30 s read: resumed under a new live id and ended, the read starts at once and is of this ending', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const pausedRun = { ...moment(3), status: 'paused' };
  const r = rig({ snaps: [held(pausedRun, { terminal: true })], answers: {
    [RUN_URL]: (n) => (n === 1 ? json(200, { state: restState(pausedRun), live: null, extras: null }) : readBody(doneState({ branch: DROPPED }))) } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  t.mock.timers.tick(5000);
  await flush();
  r.runStore.byRun.delete('r1');
  r.runStore.byRun.set('r2', held(moment(7), { runId: 'r2' }));
  r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 2, 'no wait for the paused run\'s timer');
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Done', 'the read of this ending');
  t.mock.timers.tick(30_000);
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'the old timer was dropped');
  r.facts.destroy();
});

test('a read that lands after the key moved is followed by one more read; again while a read is out: exactly one more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const first = heldAnswer(readBody(doneState()));
  const r = rig({ snaps: [held(moment(7))], answers: { [RUN_URL]: (n) => (n === 1 ? first.p : readBody(doneState({ branch: DROPPED }))) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  r.runStore.byRun.delete('r1');
  r.runStore.byRun.set('r2', held(moment(7), { runId: 'r2' }));
  r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 1, 'one read at a time');
  first.release();
  await flush();
  assert.equal(r.asked(RUN_URL), 2, 'the key moved while it was out');
  await flush();
  assert.equal(r.facts.cardOf(f).word, 'Done');
  r.facts.destroy();

  const out = heldAnswer(readBody(doneState()));
  const g = rig({ snaps: [held(moment(7))], answers: { [RUN_URL]: (n) => (n === 1 ? out.p : readBody(doneState())) } });
  g.facts.want([f]);
  g.facts.cardOf(f);
  g.facts.again('r1');
  g.facts.again('r1');
  assert.equal(g.asked(RUN_URL), 1);
  out.release();
  await flush(30);
  assert.equal(g.asked(RUN_URL), 2, 'exactly one more read');
  g.facts.destroy();
});

test('a paused and an interrupted held run: the tab\'s copy with the read merged, never Finishing; an interrupted one that cannot resume only opens', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const pausedRun = { ...moment(3), status: 'paused' };
  const p = rig({ snaps: [held(pausedRun, { terminal: true })], answers: { [RUN_URL]: json(200, { state: restState(pausedRun), live: null, extras: null }) } });
  const f = follow({ liveId: 'r1' });
  p.facts.want([f]);
  p.facts.cardOf(f);
  await flush();
  const a = p.facts.cardOf(f);
  assert.equal(a.state, 'paused');
  assert.notEqual(a.word, 'Finishing');
  assert.deepEqual(a.wait.act, { id: 'resume', label: 'Resume' });
  p.facts.destroy();
  const gone = { ...moment(3), status: 'interrupted' };
  const i = rig({ snaps: [held(gone, { terminal: true })], answers: {
    [RUN_URL]: json(200, { state: restState(gone, { resumable: false }), live: null, extras: null }) } });
  i.facts.want([f]);
  i.facts.cardOf(f);
  await flush();
  const b = i.facts.cardOf(f);
  assert.equal(b.state, 'paused');
  assert.notEqual(b.word, 'Finishing');
  assert.equal(b.wait.text, 'It cannot be resumed');
  assert.deepEqual(b.wait.act, OPEN);
  i.facts.destroy();
});

test('C4: an interrupted held run is not an ended run: drawn from the tab while its read is out, and the tab\'s resumePending outlives the read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const parked = { ...moment(3), status: 'interrupted', settled: true, resumePending: true };
  const read = heldAnswer(json(200, { state: restState({ ...moment(3), status: 'interrupted' }, { resumable: true }), live: null, extras: null }));
  const r = rig({ snaps: [held(parked, { terminal: true })], answers: { [RUN_URL]: () => read.p } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  const a = r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 1, 'its read is out');
  assert.ok(a, 'the tab\'s copy is drawn while the read is out, never nothing');
  assert.equal(a.state, 'paused');
  assert.match(a.word, /^Resuming at /, 'the tab\'s own Resume request in flight');
  read.release();
  await flush();
  const b = r.facts.cardOf(f);
  assert.equal(b.state, 'paused');
  assert.match(b.word, /^Resuming at /, 'the read is merged in: the server\'s copy never replaces the tab\'s');
  r.facts.destroy();
});

test('C4: an interrupted run takes whether it can resume from a read of its own lineage only', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const gone = { ...moment(3), status: 'interrupted' };
  let body = json(200, { state: restState(gone, { resumable: false }), live: null, extras: null });
  const r = rig({ snaps: [held(gone, { terminal: true })], answers: { [RUN_URL]: () => body } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.facts.cardOf(f).wait.text, 'It cannot be resumed');
  // Resumed and parked again under a new live id: its own read is out; the older lineage's answer decides nothing.
  const next = heldAnswer(json(200, { state: restState(gone, { resumable: true }), live: null, extras: null }));
  body = next.p;
  r.runStore.byRun.delete('r1');
  r.runStore.byRun.set('r2', held(gone, { runId: 'r2', terminal: true }));
  const c = r.facts.cardOf(f);
  assert.equal(r.asked(RUN_URL), 2, 'the new lineage is read');
  assert.notEqual(c.wait.text, 'It cannot be resumed', 'not from the older lineage\'s read');
  assert.deepEqual(c.wait.act, { id: 'resume', label: 'Resume' });
  next.release();
  await flush();
  assert.deepEqual(r.facts.cardOf(f).wait.act, { id: 'resume', label: 'Resume' });
  r.facts.destroy();
});

test('C4: a read of this lineage whose status is not the tab\'s is not the run: the tab\'s copy, with the read merged in', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ canCreatePr: () => true, snaps: [held({ ...moment(7), settled: true })], answers: {
    [RUN_URL]: readBody(stoppedState(), { extras: { pr: null, results: { filesChanged: 3, additions: 40, deletions: 2 } } }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  assert.equal(r.asked(RUN_URL), 1);
  const c = r.facts.cardOf(f);
  assert.equal(c.state, 'ready', 'the tab says it finished: never the read\'s stopped');
  assert.deepEqual(c.result.act, { id: 'create-pr', label: 'Create PR' });
  assert.deepEqual(c.changes, { files: 3, added: 40, removed: 2 }, 'what only the read holds is merged in');
  r.facts.destroy();
});

test('a workspace run read over REST is no one-project run: its first member\'s dropped branch does not make it Done', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const rows = [['by its target and branches', { target: 'workspace', workspaceId: 'ws1', branches: { a: { feature: 'f' }, b: { feature: 'f' } } }],
    ['by its target alone', { target: 'workspace', workspaceId: 'ws1' }], ['by its branches alone', { branches: { a: {}, b: {} } }]];
  for (const [name, over] of rows) {
    const r = rig({ answers: { [RUN_URL]: readBody(doneState({ branch: DROPPED, ...over })) } });
    const f = follow({ ended: true });
    r.facts.want([f]);
    await flush();
    const c = r.facts.cardOf(f);
    assert.equal(c.state, 'ready', name);
    assert.notEqual(c.short, 'Done', `${name}: another member may have work to ship`);
    r.facts.destroy();
  }
});

test('a failed run the tab holds without its step rows keeps the reason only the tab knows', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(helloCopy('error', { error: 'git push failed: no remote' }))], answers: {
    [RUN_URL]: json(200, { state: stoppedState({ status: 'error' }), live: null, extras: null }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  const c = r.facts.cardOf(f);
  assert.equal(c.state, 'failed');
  assert.equal(c.wait.title, 'git push failed: no remote');
  assert.equal(c.clock.ms, 189000, 'with the server\'s steps and time');
  r.facts.destroy();
});

/** A sequence's run as the server lists it (followsOf): one run, keyed by its sequence and position. */
const member = (position, over = {}) => follow({ key: `seq:${SEQ}:${position}`, sequence: SEQ, origin: 'sequence', ...over });

test('a sequence\'s run is a run of its own: its own card, its own actions, and no sequence is read', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ answers: {
    [RUN_URL]: json(200, { state: restState(moment(3)), live: live(), extras: null }),
    [`/api/ask/runs/${Q}`]: json(200, { state: restState(moment(1), { id: Q, title: 'Plan the work', status: 'done' }), live: null, extras: null }),
  } });
  const build = member(2, { title: 'Roles' });
  const plan = member(1, { run: Q, title: 'Plan the work', ended: true, plans: true });
  r.facts.want([build, plan]);
  for (let i = 0; i < 4; i++) { r.facts.cardOf(build); r.facts.cardOf(plan); await flush(); }
  const c = r.facts.cardOf(build);
  assert.equal(c.state, 'working');
  assert.equal(c.line.steps.length, moment(3).stepper.graph.nodes.filter((n) => n.kind === 'agent').length, 'its own steps, no stop of another run');
  assert.equal(r.facts.refOf(build).pipelineId, P, 'its actions go to itself');
  assert.equal(r.facts.refOf(plan).pipelineId, Q);
  assert.deepEqual([...r.facts.runsOf(build)], [P]);
  assert.deepEqual([...r.facts.runsOf(plan)], [Q]);
  assert.ok(!r.calls.some((u) => u.startsWith('/api/run-sequences/')), 'no sequence is read: the server lists its runs');
  assert.equal(typeof r.facts.again, 'function', 'a frame reads a run again (C4)');
  r.facts.destroy();
});

test('a sequence\'s first run with no row yet starts: the Worca row, and nothing is read', async () => {
  const r = rig();
  const f = member(1, { run: null, liveId: null });
  r.facts.want([f]);
  await flush();
  const c = r.facts.cardOf(f);
  assert.equal(c.state, 'starting');
  assert.deepEqual(c.agents.map((a) => [a.name, a.doing]), [['Worca', 'Getting the run ready']]);
  assert.deepEqual(r.calls, []);
  assert.equal(r.facts.cardOf(member(1, { run: null, ended: true })).word, 'Deleted', 'ended with no run: gone');
  r.facts.destroy();
});

// Chat flow D23, C9: the Plans card's rows are the planning run's own: the tasks of its step with task cells, by their
// status. A written plan is done; what builds it later is another run's card. None for any other run.
test('plansOf: a planning run\'s plans, from its tasks; a written plan is done; null for any other run', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ answers: {
    [RUN_URL]: json(200, { state: restState(moment(3)), live: live(), extras: null }),
    [`/api/runs/${P}/tasks`]: json(200, { tasks: [
      { node: 'n_implementer', id: 't1', title: 'Roles', status: 'done' }, { node: 'n_reviewer', id: 'x1', title: 'Other step', status: 'pending' },
      { node: 'n_implementer', id: 't2', title: 'Invites', status: 'running' }, { node: 'n_implementer', id: 't3', title: 'Emails', status: 'pending' },
      { node: 'n_implementer', id: 't4', title: 'Billing', status: 'error' } ] }),
  } });
  const f = member(1, { title: 'Plan the work', plans: true });
  r.facts.want([f]);
  for (let i = 0; i < 4; i++) { r.facts.plansOf(f); await flush(); }
  assert.deepEqual(r.facts.plansOf(f), { sub: '1 of 4 done', rows: [
    { mark: 'done', text: 'Roles', end: 'Done' },
    { mark: 'work', text: 'Invites', end: 'Planning' },
    { mark: 'todo', text: 'Emails', end: '' },
    { mark: 'failed', text: 'Billing', end: 'Failed' },
  ] });
  assert.equal(r.asked(`/api/runs/${P}/tasks`), 1, 'read once');
  assert.equal(r.facts.plansOf(member(2)), null, 'a build run has no plans');
  assert.equal(r.facts.plansOf(follow()), null, 'nor has any other run');
  assert.equal(r.facts.plansOf(member(1, { run: null, plans: true })), null, 'nor a planning run with no row yet');
  r.facts.destroy();
  assert.equal(r.facts.plansOf(f), null, 'nothing after destroy');
});

// ---- C10 and C4's failed reads: the plans follow their task cells, open their files, and a failed read waits ----

/** A planning run with ONE plan (task p1t1 of n_implementer): its slice row's status `row`, `over` on the run. */
const onePlan = (row, over = {}) => {
  const s = at(pipeline(), 'x:n_implementer:1:p1t1', { row, progressFacts: { tasks: { n_implementer: 1 } }, ...over });
  for (const r of s.steps) if (r.executionId === 'x:n_implementer:1:p1t1') r.taskTotal = 1;
  return s;
};
const TASKS_URL = `/api/runs/${P}/tasks`;
const FILES_URL = `/api/runs/${P}/artifacts`;
const planTask = (status, over = {}) => ({ node: 'n_implementer', id: 'p1t1', title: 'Roles', status, ...over });
const planF = () => member(1, { liveId: 'r1', title: 'Plan the work', plans: true });
/** Paint the Plans card `n` times, a microtask flush after each (a read that is out lands). */
const paints = async (r, f, n = 4) => { for (let i = 0; i < n; i++) { r.facts.plansOf(f); await flush(); } };

test('C10: one plan follows its cell: Planning, then Done once the cell moves (total unchanged); once more when the run ends; never on the tick', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let status = 'running';
  const r = rig({ snaps: [held(onePlan('start'))], answers: { [TASKS_URL]: () => json(200, { tasks: [planTask(status)] }) } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f);
  assert.deepEqual(r.facts.plansOf(f), { sub: '0 of 1 done', rows: [{ mark: 'work', text: 'Roles', end: 'Planning' }] });
  assert.equal(r.asked(TASKS_URL), 1);
  // An equal line: no read, on a paint or on the tick.
  t.mock.timers.tick(5000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 1, 'a list that does not move is read once');
  // A frame moves the step's cell to done; the total stays 1.
  status = 'done';
  r.runStore.byRun.set('r1', held(onePlan('done')));
  r.runStore.poke('r1', 'state');
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'the cell moved: read again');
  assert.deepEqual(r.facts.plansOf(f), { sub: '1 of 1 done', rows: [{ mark: 'done', text: 'Roles', end: 'Done' }] });
  t.mock.timers.tick(5000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2);
  // The run ends: its cells are as they were, and the tasks are read once more.
  r.runStore.byRun.set('r1', held(onePlan('done', { status: 'done', active: [] })));
  r.runStore.poke('r1', 'state');
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 3, 'the run ended: one more read');
  t.mock.timers.tick(60_000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 3, 'and no more');
  r.facts.destroy();
});

test('C10: a planning run that fails after its plan is written reads its tasks once more (its line is no full line)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(onePlan('done'))], answers: { [TASKS_URL]: () => json(200, { tasks: [planTask('done')] }) } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 1);
  r.runStore.byRun.set('r1', held(onePlan('done', { status: 'error', active: [] })));
  r.runStore.poke('r1', 'state');
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'the run failed: one more read, the cells unchanged');
  t.mock.timers.tick(60_000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2);
  r.facts.destroy();
});

test('C10: a cell that moves with no count moving (now to fail) reads again; a read that lands after that reads once more with no paint', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release;
  const out = new Promise((res) => { release = res; });
  let status = 'running';
  const r = rig({ snaps: [held(onePlan('start'))], answers: {
    [TASKS_URL]: (n) => (n === 2 ? out.then(() => json(200, { tasks: [planTask('running')] })) : json(200, { tasks: [planTask(status)] })) } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 1);
  // The plan's task fails while the run goes on: its cell moves from now to fail, 0 of 1 done either way.
  status = 'error';
  r.runStore.byRun.set('r1', held(onePlan('error')));
  r.runStore.poke('r1', 'state');
  await paints(r, f, 1);
  assert.equal(r.asked(TASKS_URL), 2, 'the cell moved: read again');
  // While that read is out the task runs again (now): the read lands, and reads once more by itself, no paint after it.
  r.runStore.byRun.set('r1', held(onePlan('start')));
  r.facts.plansOf(f);
  release();
  await flush(30);
  assert.equal(r.asked(TASKS_URL), 3, 'the key moved while the read was out: one more read, at once');
  assert.deepEqual(r.facts.plansOf(f).rows, [{ mark: 'failed', text: 'Roles', end: 'Failed' }]);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 3);
  r.facts.destroy();
});

test('C4: a tasks read that fails is read once more after 30 s, never at once, on a paint or on the tick; a later good read ends it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(onePlan('start'))], answers: {
    [TASKS_URL]: (n) => (n === 1 ? json(500, { error: 'down' }) : json(200, { tasks: [planTask('running')] })) } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f, 8);
  assert.equal(r.asked(TASKS_URL), 1, 'no read loop after a failure');
  assert.equal(r.facts.plansOf(f), null, 'no plan known yet');
  t.mock.timers.tick(29_999);
  await paints(r, f, 8);
  assert.equal(r.asked(TASKS_URL), 1, 'nothing before 30 s');
  t.mock.timers.tick(1);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'exactly one more read');
  assert.deepEqual(r.facts.plansOf(f).rows, [{ mark: 'work', text: 'Roles', end: 'Planning' }]);
  t.mock.timers.tick(120_000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'a good read ends the retries');
  r.facts.destroy();
});

test('C4: a tasks read that fails while the cells moved: still exactly one read, after 30 s, made for the new key', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let release;
  const held1 = new Promise((res) => { release = res; });
  const r = rig({ snaps: [held(onePlan('start'))], answers: {
    [TASKS_URL]: (n) => (n === 1 ? held1.then(() => json(503, { error: 'busy' })) : json(200, { tasks: [planTask('done')] })) } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 1);
  // The cell moves while the read is out; then the read fails.
  r.runStore.byRun.set('r1', held(onePlan('done')));
  r.runStore.poke('r1', 'state');
  await paints(r, f);
  release();
  await paints(r, f, 8);
  assert.equal(r.asked(TASKS_URL), 1, 'the failed read neither reads again at once nor beside its timer');
  t.mock.timers.tick(29_999);
  await paints(r, f, 8);
  assert.equal(r.asked(TASKS_URL), 1);
  t.mock.timers.tick(1);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'one read, after 30 s');
  assert.deepEqual(r.facts.plansOf(f), { sub: '1 of 1 done', rows: [{ mark: 'done', text: 'Roles', end: 'Done' }] });
  t.mock.timers.tick(120_000);
  await paints(r, f);
  assert.equal(r.asked(TASKS_URL), 2, 'it was made for the new key: nothing follows');
  r.facts.destroy();
});

test('C4: a files read that fails is read once more after 30 s, never on a paint or the tick; a good read ends it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const r = rig({ snaps: [held(moment(3))], answers: {
    [FILES_URL]: (n) => (n === 1 ? json(500, { error: 'down' }) : json(200, { artifacts: [{ relPath: 'out/plan.md' }], truncated: false })) } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  for (let i = 0; i < 8; i++) { r.facts.cardOf(f); await flush(); }
  assert.equal(r.asked(FILES_URL), 1, 'no read loop after a failure');
  t.mock.timers.tick(29_999);
  for (let i = 0; i < 8; i++) { r.facts.cardOf(f); await flush(); }
  assert.equal(r.asked(FILES_URL), 1, 'nothing before 30 s');
  t.mock.timers.tick(1);
  await flush(30);
  assert.equal(r.asked(FILES_URL), 2, 'exactly one more read');
  assert.equal(r.facts.cardOf(f).file.path, 'out/plan.md');
  t.mock.timers.tick(120_000);
  for (let i = 0; i < 4; i++) { r.facts.cardOf(f); await flush(); }
  assert.equal(r.asked(FILES_URL), 2, 'a good read ends the retries');
  r.facts.destroy();
});

test('C4: a files frame during the retry wait: its 400 ms read keeps the retry when it fails, and ends it when it is good', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  // The frame's read fails too: the retry still comes, 30 s after that read, once.
  let failUpTo = 2;
  const r = rig({ snaps: [held(moment(3))], answers: {
    [FILES_URL]: (n) => (n <= failUpTo ? json(500, { error: 'down' }) : json(200, { artifacts: [{ relPath: 'out/plan.md' }], truncated: false })) } });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush(30);
  assert.equal(r.asked(FILES_URL), 1);
  t.mock.timers.tick(10_000);
  r.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush(30);
  assert.equal(r.asked(FILES_URL), 2, 'the frame\'s read');
  t.mock.timers.tick(29_999);
  for (let i = 0; i < 4; i++) { r.facts.cardOf(f); await flush(); }
  assert.equal(r.asked(FILES_URL), 2, 'one retry, timed from the newest failure');
  t.mock.timers.tick(1);
  await flush(30);
  assert.equal(r.asked(FILES_URL), 3, 'the retry was not dropped');
  assert.equal(r.facts.cardOf(f).file.path, 'out/plan.md');
  t.mock.timers.tick(120_000);
  await flush(30);
  assert.equal(r.asked(FILES_URL), 3);
  r.facts.destroy();
  // The frame's read is good: no retry read follows it.
  failUpTo = 1;
  const s = rig({ snaps: [held(moment(3))], answers: r.answers });
  s.facts.want([f]);
  s.facts.cardOf(f);
  await flush(30);
  assert.equal(s.asked(FILES_URL), 1);
  t.mock.timers.tick(10_000);
  s.runStore.poke('r1', 'artifact');
  t.mock.timers.tick(400);
  await flush(30);
  assert.equal(s.asked(FILES_URL), 2);
  assert.equal(s.facts.cardOf(f).file.path, 'out/plan.md');
  t.mock.timers.tick(120_000);
  for (let i = 0; i < 4; i++) { s.facts.cardOf(f); await flush(); }
  assert.equal(s.asked(FILES_URL), 2, 'the good read ended the retry');
  s.facts.destroy();
});

test('C10: a plan row opens its task\'s own file: a document over a newer non-document, any cycle; none while it has no file', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const twoPlans = () => {
    const s = onePlan('start');
    s.progressFacts = { tasks: { n_implementer: 2 } };
    return s;
  };
  const r = rig({ snaps: [held(twoPlans())], answers: {
    [TASKS_URL]: json(200, { tasks: [planTask('done'), planTask('running', { id: 'p1t2', title: 'Invites' }),
      planTask('pending', { id: 'p1t3', title: 'Emails' })] }),
    [FILES_URL]: json(200, { truncated: false, artifacts: [
      { relPath: 'prompt.md', kind: 'prompt', stepKey: null, nodeId: null, cycle: null },
      { relPath: 'p1t1-plan.md', kind: 'plan', stepKey: 'x:n_implementer:2:p1t1', nodeId: 'n_implementer', cycle: 2 },
      { relPath: 'p1t1-data.json', kind: 'output', stepKey: 'x:n_implementer:1:p1t1', nodeId: 'n_implementer', cycle: 1 },
      { relPath: 'p1t2-shot.png', kind: 'output', stepKey: 'x:n_implementer:1:p1t2', nodeId: 'n_implementer', cycle: 1 },
      { relPath: 'p1t3-elsewhere.md', kind: 'plan', stepKey: 'x:n_reviewer:1:p1t3', nodeId: 'n_reviewer', cycle: 1 },
      { relPath: 'split.md', kind: 'output', stepKey: 'x:n_implementer:1', nodeId: 'n_implementer', cycle: 1 },
    ] }),
  } });
  const f = planF();
  r.facts.want([f]);
  await paints(r, f, 8);
  assert.deepEqual(r.facts.plansOf(f).rows, [
    { mark: 'done', text: 'Roles', end: 'Done', opens: { file: { run: P, path: 'p1t1-plan.md' } } },
    { mark: 'work', text: 'Invites', end: 'Planning', opens: { file: { run: P, path: 'p1t2-shot.png' } } },
    { mark: 'todo', text: 'Emails', end: '' },
  ]);
  assert.equal(r.asked(FILES_URL), 1, 'the files the run\'s card asks for');
  r.facts.destroy();
});

test('a hidden card\'s clock does not tick; a shown one\'s does, once a second', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let visible = false;
  const r = rig({ snaps: [held(moment(3))], shown: () => visible });
  const f = follow({ liveId: 'r1' });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush(20);
  const base = r.changes();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(r.changes(), base, 'nothing ticks while the card is hidden');
  visible = true;
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.changes(), base + 1);
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(r.changes(), base + 2);
  // An ended follow does not tick.
  r.facts.want([follow({ liveId: 'r1', ended: true })]);
  await flush();
  const after = r.changes();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(r.changes(), after);
  r.facts.destroy();
  t.mock.timers.tick(3000);
  await flush();
  assert.equal(r.changes(), after, 'nothing after destroy');
});

// C7 in the real app: onLog keeps what each step does now, onError keeps why it failed, and the run store hands both on.
test('app: the run store hands on a step\'s last tool line and the error', async () => {
  const ctx = await bootChat({ arms: () => null });
  hello(ctx, [liveRun({ runId: 'r7', pipelineId: Q, title: 'Build it' })]);
  await ctx.settle(4);
  const log = (o) => ctx.dispatch({ type: 'log', runId: 'r7', source: 'implementer', level: 'debug', ts: 5, ...o });
  log({ text: '→ Read src/a.mjs', executionId: 'x:n_impl:1' });
  log({ text: '→ Grep login', executionId: 'x:n_impl:1', sub: true, source: 'implementer ▸ Explore the login', ts: 6 });   // a helper's line: the agent's own stays
  log({ text: '→ Grep nobody', executionId: 'x:n_impl:1', sub: true });               // a helper's line that names no helper
  log({ text: 'Thinking about it', executionId: 'x:n_impl:1' });                     // no arrow: not a tool line
  log({ text: '→ Edit src/b.mjs', executionId: 'x:n_impl:1', level: 'info' });       // not the debug line
  log({ text: '→ Bash npm test', desc: 'Run the tests', executionId: 'x:n_rev:1', ts: 9 });
  log({ text: '→ Read src/c.mjs' });                                                  // no execution
  await ctx.settle(2);
  const snap = () => ctx.window.__np.askRunStore.get('r7');
  assert.deepEqual(snap().run.activity, {
    'x:n_impl:1': { text: 'Read src/a.mjs', desc: '', at: 5, subs: { 'Explore the login': { text: 'Grep login', desc: '', at: 6 } } },
    'x:n_rev:1': { text: 'Bash npm test', desc: 'Run the tests', at: 9 },
  });
  // Written again, an execution is the newest: the cap drops the quietest one, here the reviewer.
  log({ text: '→ Edit src/a.mjs', executionId: 'x:n_impl:1', ts: 11 });
  for (let i = 0; i < 63; i++) log({ text: `→ Read f${i}`, executionId: `x:n_s${i}:1` });
  await ctx.settle(2);
  const ids = Object.keys(snap().run.activity);
  assert.equal(ids.length, 64, 'the newest 64 executions');
  assert.equal(ids.at(-1), 'x:n_s62:1');
  assert.equal(ids.includes('x:n_rev:1'), false, 'the quietest went first');
  assert.deepEqual(snap().run.activity['x:n_impl:1'], { text: 'Edit src/a.mjs', desc: '', at: 11,
    subs: { 'Explore the login': { text: 'Grep login', desc: '', at: 6 } } }, 'the one written again stays, with its helpers');
  ctx.dispatch({ type: 'error', runId: 'r7', message: 'push refused: the remote has new work\n    at stack' });
  await ctx.settle(2);
  assert.equal(snap().run.error, 'push refused: the remote has new work', 'its first line');
  ctx.dispatch({ type: 'error', runId: 'r7', message: `push refused: ${'x'.repeat(300)}` });
  await ctx.settle(2);
  assert.equal(snap().run.error, `push refused: ${'x'.repeat(300)}`.slice(0, 200), 'at most 200 characters');
});

test('the tab\'s copy of why the reviewer stopped the run rides over the server\'s read of the ending', async () => {
  const own = { ...moment(3), status: 'stopped', active: [], reviewStop: { reason: 'The plan said stop.', nodeId: 'n_review' } };
  const r = rig({ snaps: [held(own)], answers: {
    [RUN_URL]: json(200, { state: stoppedState(), live: null, extras: null }) } });
  const f = follow({ liveId: 'r1', ended: true });
  r.facts.want([f]);
  r.facts.cardOf(f);
  await flush();
  const c = r.facts.cardOf(f);
  assert.equal(c.wait.title, 'Stopped by the reviewer');
  assert.equal(c.wait.text, 'The plan said stop.');
  assert.equal(c.wait.tip, 'The plan said stop.');
  r.facts.destroy();
});
