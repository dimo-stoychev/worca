// test/api-schedule-page.test.mjs — the Schedules page's server reads over HTTP: past starts
// (GET /api/schedules/history) and each series' Last run on GET /api/schedules.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { appServer } from './helpers/app-server.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after); // outer isolation: the server module keeps its DB open

const MIN = 60_000;
const HOUR = 3600_000;
const DIR = '/tmp/worca-sched-page-proj';
const REQ = { projectDir: DIR, prompt: 'Upgrade dependencies', workflowId: 'wf_default' };
const nightly = { freq: 'daily', time: '02:00', tz: 'UTC', anchor: '2026-01-01' };
const iso = (ms) => new Date(ms).toISOString();

let homeDir, prevHome, srv, base, mod, getDb, S;
const JSONH = { 'Content-Type': 'application/json' };
const call = (method, p, b) => fetch(`${base}${p}`, { method, headers: JSONH, ...(b === undefined ? {} : { body: JSON.stringify(b) }) });
const post = (p, b) => call('POST', p, b ?? {});
/** { status, body }: every body is read, so no socket stays busy at `srv.close()`. */
const getRes = async (p) => { const r = await fetch(`${base}${p}`); return { status: r.status, body: await r.json() }; };
const get = async (p) => (await getRes(p)).body;

/** A one-off due at `at`, fired as run `pid` (a pipelines row with `status`). */
function firedAt(at, { pid, status = 'done', title = null, ...row } = {}) {
  const t = S.createTicket({ projectDir: DIR, title, runAtMs: at, request: REQ, now: at - HOUR });
  seedPipelineRow({ id: pid, status, startedAt: iso(at), updatedAt: iso(at), ...row });
  S.markTicketFired(t.id, { pipelineId: pid, now: at });
  return t;
}

before(async () => {
  homeDir = tmpDir('worca-cc-sched-page-');
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs'); // imported => no port bind, no scheduler timer
  ({ getDb } = await import('../src/core/db.mjs'));
  S = await import('../src/core/scheduler.mjs');
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  delete process.env.WORCA_MOCK;
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rm(homeDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
beforeEach(() => {
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM schedules; DELETE FROM notifications; DELETE FROM pipelines;');
});

test('GET /api/schedules/history answers starts and is not captured by /api/schedules/:id', async () => {
  const now = Date.now();
  const older = firedAt(now - 3 * HOUR, { pid: 'pg-old', status: 'error', elapsedMs: 2000 });
  const newer = firedAt(now - HOUR, { pid: 'pg-new', status: 'done', elapsedMs: 5000 });
  const waiting = S.createTicket({ projectDir: DIR, runAtMs: now + HOUR, request: REQ, now });
  const r = await getRes('/api/schedules/history');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ['starts']);
  assert.deepEqual(r.body.starts.map((s) => s.ticketId), [newer.id, older.id]);
  assert.equal(r.body.starts[0].outcome, 'finished');
  assert.equal(r.body.starts[0].durationMs, 5000);
  assert.equal(r.body.starts[1].outcome, 'error');
  assert.equal(r.body.starts.some((s) => s.ticketId === waiting.id), false);
  // limit, from and to reach the read.
  assert.deepEqual((await get('/api/schedules/history?limit=1')).starts.map((s) => s.ticketId), [newer.id]);
  assert.deepEqual((await get('/api/schedules/history?limit=1&offset=1')).starts.map((s) => s.ticketId), [older.id]);
  assert.deepEqual((await get('/api/schedules/history?offset=0')).starts.map((s) => s.ticketId), [newer.id, older.id]);
  const fromTo = `from=${encodeURIComponent(iso(now - 3 * HOUR))}&to=${encodeURIComponent(iso(now - 2 * HOUR))}`;
  assert.deepEqual((await get(`/api/schedules/history?${fromTo}`)).starts.map((s) => s.ticketId), [older.id]);
  assert.deepEqual((await get(`/api/schedules/history?from=${encodeURIComponent(iso(now - 2 * HOUR))}`)).starts.map((s) => s.ticketId), [newer.id]);
  // An item read by id still works beside it.
  const one = await getRes(`/api/schedules/${waiting.id}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.item.id, waiting.id);
});

test('history refuses a bad limit, offset, from or to with 400', async () => {
  const bad = async (q, error) => {
    const r = await getRes(`/api/schedules/history?${q}`);
    assert.equal(r.status, 400, q);
    assert.deepEqual(r.body, { error }, q);
  };
  await bad('limit=0', 'invalid limit');
  await bad('limit=-3', 'invalid limit');
  await bad('limit=ten', 'invalid limit');
  await bad('limit=1.5', 'invalid limit');
  await bad('limit=1&limit=2', 'invalid limit');
  await bad('offset=-1', 'invalid offset');
  await bad('offset=two', 'invalid offset');
  await bad('offset=1.5', 'invalid offset');
  await bad('offset=1&offset=2', 'invalid offset');
  const at = encodeURIComponent(new Date().toISOString());
  await bad(`from=${at}&from=${at}`, 'invalid from');
  await bad('from=yesterday', 'invalid from');
  await bad('from=2026-12-01T00:00:00', 'invalid from');
  await bad('to=2026-13-45T00:00:00Z', 'invalid to');
  await bad('to=', 'invalid to');
  // A limit above the cap is clamped, not refused.
  assert.equal((await getRes('/api/schedules/history?limit=100000')).status, 200);
});

test('GET /api/schedules: schedules carry lastRun; chains are unchanged; stoppedChains lists a stopped plain chain', async () => {
  const now = Date.now();
  const ran = S.createSchedule({ title: 'Nightly', projectDir: DIR, request: REQ, rule: nightly, now: now - 3 * 24 * HOUR }).schedule;
  const fresh = S.createSchedule({ title: 'Fresh', projectDir: DIR, request: REQ, rule: nightly, now }).schedule;
  const occ = S.createTicket({ scheduleId: ran.id, projectDir: DIR, runAtMs: now - 2 * HOUR, request: REQ, now: now - 3 * HOUR });
  seedPipelineRow({ id: 'pl-ran', status: 'done', startedAt: iso(now - 2 * HOUR), elapsedMs: 4200 });
  S.markTicketFired(occ.id, { pipelineId: 'pl-ran', now: now - 2 * HOUR });
  const missed = S.createTicket({ scheduleId: ran.id, projectDir: DIR, runAtMs: now - HOUR, request: REQ, now: now - 3 * HOUR });
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id = ?").run(missed.id);
  // A chain, so `chains` is not empty.
  seedPipelineRow({ id: 'pl-chain', status: 'running', title: 'First', startedAt: iso(now - 10 * MIN) });
  S.createTicket({ projectDir: DIR, title: 'Second', after: { kind: 'pipeline', id: 'pl-chain' }, sourceFromPrevious: true, request: REQ, now });
  // A plain chain that stopped: in stoppedChains only.
  const stopped = await stoppedChain('pl-stop');

  const r = await getRes('/api/schedules');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(Object.keys(r.body), ['schedules', 'tickets', 'chains', 'stoppedChains', 'counts', 'defaults']);
  const rows = new Map(r.body.schedules.map((s) => [s.id, s]));
  assert.deepEqual(rows.get(ran.id).lastRun, { at: iso(now - 2 * HOUR), outcome: 'finished', durationMs: 4200, pipelineId: 'pl-ran' });
  assert.equal(rows.get(fresh.id).lastRun, null);
  assert.ok(r.body.schedules.every((s) => 'lastRun' in s));
  // The rest of a row is as it was.
  assert.equal(rows.get(ran.id).title, 'Nightly');
  assert.equal(rows.get(ran.id).kind, 'recurring');
  // `chains` is exactly what the scheduler's chain read gives.
  assert.ok(r.body.chains.length >= 1);
  assert.equal(JSON.stringify(r.body.chains), JSON.stringify(S.runChains({ isLive: mod.liveProbe, keepDone: true })));
  assert.equal(r.body.chains.some((c) => c.id === stopped.chainId), false);
  assert.deepEqual(r.body.stoppedChains.map((c) => c.id), [stopped.chainId]);
  assert.deepEqual(r.body.stoppedChains[0].members.map((m) => [m.ticketId, m.ticketStatus]), [[null, null], [stopped.t2.id, 'missed'], [stopped.t3.id, 'missed']]);
  assert.equal(JSON.stringify(r.body.stoppedChains), JSON.stringify(S.runChains({ isLive: mod.liveProbe, stoppedOnly: true })));
});

// ── Task 2: a plain chain that stopped, its two bulk actions, resolving one notice ──

/** A stand-in open tab: every frame the server broadcasts lands in `frames`. */
function listen() {
  const frames = [];
  const ws = { OPEN: 1, readyState: 1, send: (t) => frames.push(JSON.parse(t)) };
  mod._testing.sockets.add(ws);
  return { frames, changed: () => frames.filter((f) => /-changed$/.test(f.type)).map((f) => [f.type, f.action]), close: () => mod._testing.sockets.delete(ws) };
}
const status = (id) => S.getTicket(id).status;
/** run 1 (`pid`) ended with an error; tickets 2 and 3 after it were missed, each with an open missed notice. */
async function stoppedChain(pid, { hold = false } = {}) {
  const { addNotification } = await import('../src/core/notifications.mjs');
  const now = Date.now();
  seedPipelineRow({ id: pid, title: 'First', status: 'error', startedAt: iso(now - HOUR), updatedAt: iso(now - 30 * MIN), branch: { source: 'main', feature: `worca/first-${pid}` } });
  const t2 = S.createTicket({ projectDir: DIR, title: 'Second', after: { kind: 'pipeline', id: pid }, afterPolicy: hold ? 'hold' : undefined, sourceFromPrevious: true, request: REQ, now: now - HOUR });
  const t3 = S.createTicket({ projectDir: DIR, title: 'Third', after: { kind: 'ticket', id: t2.id }, afterPolicy: hold ? 'hold' : undefined, sourceFromPrevious: true, request: REQ, now: now - HOUR + 1 });
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?)").run(t2.id, t3.id);
  const n2 = addNotification({ kind: 'missed', ticketId: t2.id, message: 'was missed' });
  const n3 = addNotification({ kind: 'missed', ticketId: t3.id, message: 'was missed' });
  return { chainId: `p:${pid}`, t2, t3, n2, n3 };
}
const notice = (id) => getDb().prepare('SELECT resolved_at, read_at FROM notifications WHERE id = ?').get(id);

test('GET /api/schedules: a waiting after-ticket carries its working predecessor\'s run clock (runningSince), and only while it works', async () => {
  const now = Date.now();
  const since = now - 12 * MIN;
  seedPipelineRow({ id: 'pl-clock', status: 'running', title: 'Defragment: store', startedAt: iso(now - HOUR), updatedAt: iso(now), elapsedMs: 2 * MIN, elapsedSince: since });
  const byRun = S.createTicket({ projectDir: DIR, title: 'Next', after: { kind: 'pipeline', id: 'pl-clock' }, sourceFromPrevious: true, request: REQ, now });
  const head = firedAt(now - HOUR, { pid: 'pl-clock-t', status: 'running', title: 'Statistics page', elapsedMs: 0, elapsedSince: now - 64 * MIN });
  const byTicket = S.createTicket({ projectDir: DIR, title: 'After it', after: { kind: 'ticket', id: head.id }, sourceFromPrevious: true, request: REQ, now });
  const afterOf = async (id) => (await get('/api/schedules')).tickets.find((t) => t.id === id).after;
  assert.equal((await afterOf(byRun.id)).runningSince, since - 2 * MIN);
  assert.equal((await afterOf(byTicket.id)).runningSince, now - 64 * MIN);
  for (const status of ['paused', 'done']) {
    getDb().prepare('UPDATE pipelines SET status = ? WHERE id IN (?, ?)').run(status, 'pl-clock', 'pl-clock-t');
    const a = await afterOf(byRun.id);
    assert.equal('runningSince' in a, false, status);
    assert.equal(a.status, status);
    assert.equal('runningSince' in (await afterOf(byTicket.id)), false, status);
  }
});

test('cancel-waiting cancels the scheduled and missed members only', async () => {
  const now = Date.now();
  seedPipelineRow({ id: 'pl-c1', title: 'One', status: 'done', startedAt: iso(now - HOUR), branch: { source: 'main', feature: 'worca/one' } });
  const t2 = S.createTicket({ projectDir: DIR, title: 'Two', after: { kind: 'pipeline', id: 'pl-c1' }, sourceFromPrevious: true, request: REQ, now: now - HOUR });
  seedPipelineRow({ id: 'pl-c2', title: 'Two', status: 'running', startedAt: iso(now - 10 * MIN) });
  S.markTicketFired(t2.id, { pipelineId: 'pl-c2', now: now - 10 * MIN });
  const t3 = S.createTicket({ projectDir: DIR, title: 'Three', after: { kind: 'ticket', id: t2.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 1 });
  const t4 = S.createTicket({ projectDir: DIR, title: 'Four', after: { kind: 'ticket', id: t3.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 2 });
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id = ?").run(t4.id);
  const tab = listen();
  try {
    const r = await post('/api/schedules/chains/cancel-waiting', { chainId: 'p:pl-c1' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { canceled: 2 });
    assert.deepEqual(tab.changed(), [['schedules-changed', 'cancel-waiting'], ['notifications-changed', null]]);
  } finally { tab.close(); }
  assert.equal(status(t2.id), 'fired', 'a started run stays');
  assert.equal(status(t3.id), 'canceled');
  assert.equal(status(t4.id), 'canceled');
  assert.equal(getDb().prepare('SELECT status FROM pipelines WHERE id = ?').get('pl-c1').status, 'done');
  // A stopped chain is found too; nothing left to cancel answers 0.
  const { chainId, t2: s2, t3: s3 } = await stoppedChain('pl-c9');
  assert.deepEqual(await (await post('/api/schedules/chains/cancel-waiting', { chainId })).json(), { canceled: 2 });
  assert.equal(status(s2.id), 'canceled');
  assert.equal(status(s3.id), 'canceled');
});

test('cancel-waiting: 404 for an unknown chain, 409 for a sequence member, 400 for a bad body', async () => {
  const bad = async (body, code, error) => {
    const r = await post('/api/schedules/chains/cancel-waiting', body);
    assert.equal(r.status, code, JSON.stringify(body));
    assert.deepEqual(await r.json(), { error }, JSON.stringify(body));
  };
  await bad({ chainId: 'p:nope' }, 404, 'That row of runs is gone. Reload the page.');
  const { chainId, t2, t3 } = await stoppedChain('pl-held', { hold: true });
  const { SEQUENCE_TICKET_REFUSAL } = await import('../src/core/run-sequences.mjs');
  await bad({ chainId }, 409, SEQUENCE_TICKET_REFUSAL);
  assert.equal(status(t2.id), 'missed', 'nothing was canceled');
  assert.equal(status(t3.id), 'missed');
  await bad({}, 400, 'invalid chainId');
  await bad({ chainId: 42 }, 400, 'invalid chainId');
  await bad({ chainId: [chainId] }, 400, 'invalid chainId');
  await bad({ chainId: 'x:pl-held' }, 400, 'invalid chainId');
  await bad({ chainId: 'p:' }, 400, 'invalid chainId');
  await bad({ chainId: 'p:a/b' }, 400, 'invalid chainId');
  await bad({ chainId: `p:${'a'.repeat(81)}` }, 400, 'invalid chainId');
  await bad({ chainId: ' p:pl-held' }, 400, 'invalid chainId');
  await bad({ chainId, force: true }, 400, 'unknown field "force"');
  // The same checks guard start-anyway.
  const r = await post('/api/schedules/chains/start-anyway', { chainId, x: 1 });
  assert.equal(r.status, 400);
  assert.deepEqual(await r.json(), { error: 'unknown field "x"' });
  const r2 = await post('/api/schedules/chains/start-anyway', { chainId: 't:' });
  assert.equal(r2.status, 400);
  assert.deepEqual(await r2.json(), { error: 'invalid chainId' });
});

test('cancel-waiting: a second call while the first runs answers busy', async () => {
  const page = await import('../ui/routes/scheduled-runs/schedule-page.mjs');
  const { chainId, t2, t3 } = await stoppedChain('pl-busy');
  const real = page.chainVerbs.cancelWaitingMembers;
  let release;
  const held = new Promise((r) => { release = r; });
  let calls = 0;
  // Only the first call is held: a second one that got past the guard would answer at once (and fail the row).
  page.chainVerbs.cancelWaitingMembers = async (...a) => { calls += 1; if (calls === 1) await held; return real(...a); };
  try {
    const first = post('/api/schedules/chains/cancel-waiting', { chainId });
    while (calls === 0) await new Promise((r) => setImmediate(r));
    const second = await post('/api/schedules/chains/cancel-waiting', { chainId });
    assert.equal(second.status, 409);
    assert.deepEqual(await second.json(), { error: 'This row of runs is busy. Try again in a moment.' });
    // Start anyway on the same chain waits its turn too.
    const third = await post('/api/schedules/chains/start-anyway', { chainId });
    assert.equal(third.status, 409);
    assert.deepEqual(await third.json(), { error: 'This row of runs is busy. Try again in a moment.' });
    assert.equal(calls, 1);
    release();
    const r = await first;
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { canceled: 2 });
  } finally { release(); page.chainVerbs.cancelWaitingMembers = real; }
  assert.equal(status(t2.id), 'canceled');
  assert.equal(status(t3.id), 'canceled');
  // Free again once it answered.
  assert.deepEqual(await (await post('/api/schedules/chains/cancel-waiting', { chainId })).json(), { error: 'That row of runs is gone. Reload the page.' });
});

test('start-anyway re-arms the members after N, resolves their notices and answers what run-now answers', async () => {
  // The verb: run-now is asked FIRST, with nothing written yet; once it started N, the members after N wait again.
  const { startChainAnyway } = await import('../src/core/schedule-chains.mjs');
  const a = await stoppedChain('pl-arm');
  const seen = [];
  const out = await startChainAnyway(a.chainId, { by: 'ada', isLive: mod.liveProbe, runNow: async (id) => {
    seen.push([id, status(a.t2.id), status(a.t3.id), notice(a.n3.id).resolved_at !== null]);
    return { status: 200, body: { runId: id, status: 'fired' } };
  } });
  assert.deepEqual(out, { status: 200, body: { runId: a.t2.id, status: 'fired' } });
  assert.deepEqual(seen, [[a.t2.id, 'missed', 'missed', false]], 'nothing is re-armed before run-now answered');
  assert.equal(status(a.t3.id), 'scheduled', 'after N started, the member after it waits again');
  assert.ok(notice(a.n3.id).resolved_at, 'and its missed notice is resolved');
  assert.deepEqual(S.getTicket(a.t3.id).after, { kind: 'ticket', id: a.t2.id, policy: 'done' }, 'on its own predecessor');
  assert.equal(notice(a.n2.id).resolved_at, null, 'N\'s own notice is left to run-now');
  // A later member that is not missed (still scheduled: the cascade had not reached it) is left as it is.
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM notifications; DELETE FROM pipelines;');
  const b = await stoppedChain('pl-arm2');
  const t4 = S.createTicket({ projectDir: DIR, title: 'Fourth', after: { kind: 'ticket', id: b.t3.id }, sourceFromPrevious: true, request: REQ, now: Date.now() });
  await startChainAnyway(b.chainId, { by: 'grace', runNow: async () => ({ status: 200, body: { status: 'fired' } }) });
  assert.equal(status(b.t3.id), 'scheduled');
  assert.equal(S.getTicket(b.t3.id).updatedBy, 'grace', 'the re-arm names who asked');
  assert.equal(status(t4.id), 'scheduled');
  assert.equal(S.getTicket(t4.id).updatedBy, null, 'never touched');

  // A refusal or a failed fire re-arms nothing: the members after N stay missed with their notices open.
  for (const answer of [{ status: 409, body: { error: 'Start ‘First’ first, or change its source branch' } }, { status: 200, body: { status: 'failed', failReason: 'x' } }]) {
    getDb().exec('DELETE FROM scheduled_runs; DELETE FROM notifications; DELETE FROM pipelines;');
    const c = await stoppedChain('pl-no');
    assert.deepEqual(await startChainAnyway(c.chainId, { by: 'ada', runNow: async () => answer }), answer);
    assert.equal(status(c.t3.id), 'missed', JSON.stringify(answer));
    assert.equal(notice(c.n3.id).resolved_at, null, JSON.stringify(answer));
    assert.equal(S.getTicket(c.t3.id).updatedBy, null, JSON.stringify(answer));
  }

  // Over HTTP: the answer is the run-now answer for N (here its fire fails: the first run's branch is gone), and a
  // failed fire leaves the members after it as they were.
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM notifications; DELETE FROM pipelines;');
  const { chainId, t2, t3, n3 } = await stoppedChain('pl-any');
  const tab = listen();
  let r;
  try {
    r = await post('/api/schedules/chains/start-anyway', { chainId });
    r = { status: r.status, body: await r.json() };
    assert.ok(tab.changed().some(([t, a]) => t === 'schedules-changed' && a === 'start-anyway'), JSON.stringify(tab.changed()));
  } finally { tab.close(); }
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.runId, t2.id, 'run N is the first missed member');
  assert.deepEqual(r.body, { runId: t2.id, status: 'failed', failReason: 'branch worca/first-pl-any no longer exists', pipelineId: null });
  assert.equal(status(t2.id), 'failed', 'run-now fired it');
  assert.equal(status(t3.id), 'missed', 'N did not start: nothing after it waits for it');
  assert.equal(notice(n3.id).resolved_at, null);
});

test('start-anyway: run-now refuses N (its source run never ran) and nothing is written or sent', async () => {
  // A -> B -> C -> D, all tickets on the previous run's branch; A was canceled, so the cascade missed B, C and D.
  const now = Date.now();
  const { addNotification } = await import('../src/core/notifications.mjs');
  const a = S.createTicket({ projectDir: DIR, title: 'A', runAtMs: now + HOUR, request: REQ, now: now - HOUR });
  const b = S.createTicket({ projectDir: DIR, title: 'B', after: { kind: 'ticket', id: a.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 1 });
  const c = S.createTicket({ projectDir: DIR, title: 'C', after: { kind: 'ticket', id: b.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 2 });
  const d = S.createTicket({ projectDir: DIR, title: 'D', after: { kind: 'ticket', id: c.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 3 });
  S.cancelTicket(a.id, { now: now - MIN });
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?, ?)").run(b.id, c.id, d.id);
  const nc = addNotification({ kind: 'missed', ticketId: c.id, message: 'was missed' });
  const tab = listen();
  let r;
  try {
    r = await post('/api/schedules/chains/start-anyway', { chainId: `t:${a.id}` });
    r = { status: r.status, body: await r.json() };
    assert.deepEqual(tab.changed(), [], 'a refusal sends no frame');
  } finally { tab.close(); }
  assert.deepEqual(r, { status: 409, body: { error: 'Start ‘A’ first, or change its source branch' } });
  for (const t of [b, c, d]) assert.equal(status(t.id), 'missed', t.title);
  assert.equal(S.getTicket(c.id).updatedBy, null);
  assert.equal(notice(nc.id).resolved_at, null);
});

test('start-anyway re-arms only the members after N on its own branch of a fork', async () => {
  // Root (error) forks: A -> A2 and B -> B2, every ticket missed by the cascade. N is A (the first missed in order).
  const { startChainAnyway } = await import('../src/core/schedule-chains.mjs');
  const now = Date.now();
  seedPipelineRow({ id: 'pl-fork', title: 'Root', status: 'error', startedAt: iso(now - HOUR), updatedAt: iso(now - 30 * MIN), branch: { source: 'main', feature: 'worca/root' } });
  const mk = (title, after, k) => S.createTicket({ projectDir: DIR, title, after, sourceFromPrevious: true, request: REQ, now: now - HOUR + k });
  const ta = mk('A', { kind: 'pipeline', id: 'pl-fork' }, 1);
  const tb = mk('B', { kind: 'pipeline', id: 'pl-fork' }, 2);
  const ta2 = mk('A2', { kind: 'ticket', id: ta.id }, 3);
  const tb2 = mk('B2', { kind: 'ticket', id: tb.id }, 4);
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?, ?, ?)").run(ta.id, tb.id, ta2.id, tb2.id);
  const asked = [];
  await startChainAnyway('p:pl-fork', { by: 'ada', runNow: async (id) => { asked.push(id); return { status: 200, body: { status: 'fired' } }; } });
  assert.deepEqual(asked, [ta.id]);
  assert.equal(status(ta2.id), 'scheduled', 'A2 waits for A again');
  assert.equal(status(tb.id), 'missed', 'the other branch is left as it is');
  assert.equal(status(tb2.id), 'missed');
  assert.equal(S.getTicket(tb2.id).updatedBy, null, 'and names nobody');
});

test('cancel-waiting: the count the confirm named must still wait, else 409 and nothing canceled', async () => {
  const { chainId, t2, t3 } = await stoppedChain('pl-count');
  // One more run joins the row after the confirm opened on "Cancel the 2 that wait".
  const t4 = S.createTicket({ projectDir: DIR, title: 'Fourth', after: { kind: 'ticket', id: t3.id }, sourceFromPrevious: true, request: REQ, now: Date.now() });
  const tab = listen();
  try {
    const r = await post('/api/schedules/chains/cancel-waiting', { chainId, expect: 2 });
    assert.equal(r.status, 409);
    assert.deepEqual(await r.json(), { error: 'This row changed: 3 runs wait now, not 2. Nothing was canceled.' });
    assert.deepEqual(tab.changed(), []);
  } finally { tab.close(); }
  for (const t of [t2, t3, t4]) assert.notEqual(status(t.id), 'canceled', t.title);
  for (const expect of [0, -1, 1.5, '3', null]) {
    const r = await post('/api/schedules/chains/cancel-waiting', { chainId, expect });
    assert.equal(r.status, 400, JSON.stringify(expect));
    assert.deepEqual(await r.json(), { error: 'invalid expect' });
  }
  // start-anyway takes no count.
  const r2 = await post('/api/schedules/chains/start-anyway', { chainId, expect: 3 });
  assert.equal(r2.status, 400);
  assert.deepEqual(await r2.json(), { error: 'unknown field "expect"' });
  assert.deepEqual(await (await post('/api/schedules/chains/cancel-waiting', { chainId, expect: 3 })).json(), { canceled: 3 });
});

test('start-anyway: 409 when nothing is missed; 404 for an unknown chain', async () => {
  const answer = async (chainId) => { const r = await post('/api/schedules/chains/start-anyway', { chainId }); return { status: r.status, body: await r.json() }; };
  assert.deepEqual(await answer('p:nope'), { status: 404, body: { error: 'That row of runs is gone. Reload the page.' } });
  // An open chain with no missed member: nothing to start, and nothing changes.
  const now = Date.now();
  seedPipelineRow({ id: 'pl-live', title: 'Live', status: 'running', startedAt: iso(now - MIN) });
  const w = S.createTicket({ projectDir: DIR, title: 'Next', after: { kind: 'pipeline', id: 'pl-live' }, sourceFromPrevious: true, request: REQ, now });
  const tab = listen();
  try {
    assert.deepEqual(await answer('p:pl-live'), { status: 409, body: { error: 'Nothing in this row is waiting to start.' } });
    assert.deepEqual(tab.changed(), [], 'a refusal sends no frame');
  } finally { tab.close(); }
  assert.equal(status(w.id), 'scheduled');
  // A stopped chain whose members were all canceled since is gone.
  const { chainId, t2, t3 } = await stoppedChain('pl-none');
  getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id IN (?, ?)").run(t2.id, t3.id);
  assert.deepEqual(await answer(chainId), { status: 404, body: { error: 'That row of runs is gone. Reload the page.' } });
  // A held member: the sequence refusal, and nothing re-armed or started.
  const h = await stoppedChain('pl-hold', { hold: true });
  const { SEQUENCE_TICKET_REFUSAL } = await import('../src/core/run-sequences.mjs');
  assert.deepEqual(await answer(h.chainId), { status: 409, body: { error: SEQUENCE_TICKET_REFUSAL } });
  assert.equal(status(h.t2.id), 'missed');
  assert.equal(status(h.t3.id), 'missed');
});

test('POST /api/notifications/:id/resolve resolves and marks read once; 404 for an unknown id', async () => {
  const { addNotification, unreadCount } = await import('../src/core/notifications.mjs');
  const n = addNotification({ kind: 'failed', ticketId: 'tk-x', message: 'could not start' });
  const info = addNotification({ kind: 'completed', severity: 'info', ticketId: 'tk-x', message: 'finished' });
  const answer = async (id) => { const r = await post(`/api/notifications/${id}/resolve`); return { status: r.status, body: await r.json() }; };
  assert.deepEqual(await answer(n.id + 1000), { status: 404, body: { error: 'No such notice.' } });
  assert.deepEqual(await answer('abc'), { status: 400, body: { error: 'invalid notification id' } });
  assert.deepEqual(await answer('1.5'), { status: 400, body: { error: 'invalid notification id' } });
  assert.equal(unreadCount('schedule'), 1);
  const tab = listen();
  try {
    assert.deepEqual(await answer(n.id), { status: 200, body: { ok: true, resolved: 1 } });
    assert.deepEqual(tab.changed(), [['notifications-changed', null]]);
  } finally { tab.close(); }
  const row = (await get('/api/notifications')).notifications.find((x) => x.id === n.id);
  assert.ok(row.resolvedAt);
  assert.ok(row.readAt);
  assert.equal(row.unread, false);
  assert.equal(unreadCount('schedule'), 0, 'the badge drops');
  // Once only: a second resolve changes nothing, stamps stay.
  assert.deepEqual(await answer(n.id), { status: 200, body: { ok: true, resolved: 0 } });
  assert.equal((await get('/api/notifications')).notifications.find((x) => x.id === n.id).resolvedAt, row.resolvedAt);
  // An info row is never a problem to resolve; its read stamp from creation is kept.
  assert.deepEqual(await answer(info.id), { status: 200, body: { ok: true, resolved: 0 } });
  assert.equal(notice(info.id).resolved_at, null);
  assert.equal(notice(info.id).read_at, info.readAt);
  // A problem read before keeps its read time; only resolved_at is new.
  const early = addNotification({ kind: 'missed', ticketId: 'tk-y', message: 'was missed' });
  getDb().prepare("UPDATE notifications SET read_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(early.id);
  assert.deepEqual(await answer(early.id), { status: 200, body: { ok: true, resolved: 1 } });
  assert.equal(notice(early.id).read_at, '2026-01-01T00:00:00.000Z');
  assert.ok(notice(early.id).resolved_at);
});

test('POST /api/notifications/resolve resolves the open problems among its ids, once; 400 for a bad body', async () => {
  const { addNotification, unreadCount } = await import('../src/core/notifications.mjs');
  const a = addNotification({ kind: 'failed', ticketId: 'tk-a', message: 'could not start' });
  const b = addNotification({ kind: 'missed', scheduleId: 'sch-b', message: 'was missed' });
  const keep = addNotification({ kind: 'missed', ticketId: 'tk-k', message: 'was missed' });
  const info = addNotification({ kind: 'completed', severity: 'info', ticketId: 'tk-a', message: 'finished' });
  const done = addNotification({ kind: 'run_error', ticketId: 'tk-d', message: 'ended with an error.' });
  getDb().prepare("UPDATE notifications SET resolved_at = '2026-01-01T00:00:00.000Z', read_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(done.id);
  const answer = async (body) => { const r = await post('/api/notifications/resolve', body); return { status: r.status, body: await r.json() }; };
  const bad = { status: 400, body: { error: 'invalid ids' } };
  const tab = listen();
  try {
    for (const body of [{}, { ids: [] }, { ids: Array.from({ length: 501 }, (_, i) => i + 1) }, { ids: [String(a.id)] }, { ids: [a.id], extra: 1 },
      { ids: [1.5] }, { ids: a.id }, { ids: [Number.MAX_SAFE_INTEGER + 1] }]) {
      assert.deepEqual(await answer(body), bad, JSON.stringify(body).slice(0, 60));
    }
    assert.deepEqual(tab.changed(), [], 'a refusal sends no frame');
    assert.equal(notice(a.id).resolved_at, null, 'a refusal writes nothing');
    // The same id twice counts once; an info row, a resolved row and an id with no row change nothing and are no error.
    assert.deepEqual(await answer({ ids: [a.id, b.id, a.id, info.id, done.id, done.id + 1000] }), { status: 200, body: { ok: true, resolved: 2 } });
    assert.deepEqual(tab.changed(), [['notifications-changed', null]]);
  } finally { tab.close(); }
  for (const id of [a.id, b.id]) { assert.ok(notice(id).resolved_at); assert.ok(notice(id).read_at); }
  assert.equal(notice(keep.id).resolved_at, null, 'an id not asked for stays open');
  assert.equal(notice(info.id).resolved_at, null);
  assert.equal(notice(info.id).read_at, info.readAt);
  assert.equal(notice(done.id).resolved_at, '2026-01-01T00:00:00.000Z');
  assert.equal(unreadCount('schedule'), 1);
  // 500 ids is the most one request takes.
  assert.deepEqual(await answer({ ids: Array.from({ length: 500 }, (_, i) => keep.id + i) }), { status: 200, body: { ok: true, resolved: 1 } });
});

test('start-anyway: a 200 that did not start N (skipped) re-arms nothing; neither does a member behind a canceled one', async () => {
  const { startChainAnyway } = await import('../src/core/schedule-chains.mjs');
  // Run-now answers 200 with the ticket's own status: `skipped` when a fire-time rule refused it, or a resume ticket's
  // run is no longer paused. N did not start, so nothing after it may wait for it.
  const skipped = { status: 200, body: { runId: 'x', status: 'skipped', failReason: 'the run is now "done"' } };
  const a = await stoppedChain('pl-skip');
  assert.deepEqual(await startChainAnyway(a.chainId, { by: 'ada', runNow: async () => skipped }), skipped);
  assert.equal(status(a.t3.id), 'missed');
  assert.equal(notice(a.n3.id).resolved_at, null);
  assert.equal(S.getTicket(a.t3.id).updatedBy, null);
  // A run-now that leaves N still about to fire (scheduled: a --wait terminal holds it) re-arms as a fired one does.
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM notifications; DELETE FROM pipelines;');
  const w = await stoppedChain('pl-held-wait');
  await startChainAnyway(w.chainId, { by: 'ada', runNow: async () => ({ status: 200, body: { status: 'scheduled' } }) });
  assert.equal(status(w.t3.id), 'scheduled');

  // N (missed) -> C (canceled) -> D (missed): D can never follow N through C.
  getDb().exec('DELETE FROM scheduled_runs; DELETE FROM notifications; DELETE FROM pipelines;');
  const { addNotification } = await import('../src/core/notifications.mjs');
  const b = await stoppedChain('pl-thru');
  const d = S.createTicket({ projectDir: DIR, title: 'Fourth', after: { kind: 'ticket', id: b.t3.id }, sourceFromPrevious: true, request: REQ, now: Date.now() });
  getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id = ?").run(b.t3.id);
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id = ?").run(d.id);
  const nd = addNotification({ kind: 'missed', ticketId: d.id, message: 'was missed' });
  await startChainAnyway(b.chainId, { by: 'ada', runNow: async () => ({ status: 200, body: { status: 'fired' } }) });
  assert.equal(status(b.t3.id), 'canceled');
  assert.equal(status(d.id), 'missed', 'behind a canceled member');
  assert.equal(notice(nd.id).resolved_at, null);
  assert.equal(S.getTicket(d.id).updatedBy, null);
});

test('cancel-waiting gives a Chat card that scheduled a canceled member back its Start', async () => {
  const { createThread, appendMessage, findCard } = await import('../src/core/ask/store.mjs');
  const thread = createThread();
  const a = await stoppedChain('pl-card');
  const card = S.createTicket({ projectDir: DIR, title: 'Card run', after: { kind: 'ticket', id: a.t3.id }, sourceFromPrevious: true, request: REQ,
    askThreadId: thread.id, askCardId: 'card_0c0c0c01', now: Date.now() });
  appendMessage(thread.id, { role: 'assistant', text: '', status: 'done',
    blocks: [{ kind: 'card', id: 'card_0c0c0c01', state: 'scheduled', runId: card.id, card: { title: 'Card run', brief: 'x', workflowId: 'wf_default' } }] });
  const r = await post('/api/schedules/chains/cancel-waiting', { chainId: a.chainId, expect: 3 });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { canceled: 3 });
  assert.equal(status(card.id), 'canceled');
  const b = findCard(thread.id, 'card_0c0c0c01').block;
  assert.equal(b.state, 'proposed', 'the card can be started again');
  assert.equal(b.runId, null);
});

test('a row that extends a FINISHED run sequence: both chain actions act on its plain members', async () => {
  const { createRunSequence, SEQUENCE_TICKET_REFUSAL } = await import('../src/core/run-sequences.mjs');
  const { startChainAnyway } = await import('../src/core/schedule-chains.mjs');
  const now = Date.now();
  // A sequence of two that ran and finished; Q runs after its last run, P after Q.
  const seq = createRunSequence({ id: 'seq_0d0d0d0d0d01', title: 'Seq', projectDir: DIR, projectKey: 'sched-page', sourceBranch: 'main',
    members: [{ title: 'S1', request: REQ, dependsOn: [] }, { title: 'S2', request: REQ, dependsOn: [1] }], now: now - 3 * HOUR });
  const [s1, s2] = getDb().prepare('SELECT ticket_id FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(seq.id).map((x) => x.ticket_id);
  for (const [tid, pid, h] of [[s1, 'pl-seq1', 2], [s2, 'pl-seq2', 1]]) {
    seedPipelineRow({ id: pid, title: pid, status: 'done', startedAt: iso(now - h * HOUR), branch: { source: 'main', feature: `worca/${pid}` } });
    S.markTicketFired(tid, { pipelineId: pid, now: now - h * HOUR });
    getDb().prepare('UPDATE run_sequence_members SET pipeline_id = ? WHERE ticket_id = ?').run(pid, tid);
  }
  const q = S.createTicket({ projectDir: DIR, title: 'Q', after: { kind: 'ticket', id: s2 }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 1 });
  const p = S.createTicket({ projectDir: DIR, title: 'P', after: { kind: 'ticket', id: q.id }, sourceFromPrevious: true, request: REQ, now: now - HOUR + 2 });
  const chain = S.runChains({ keepDone: true }).find((c) => c.members.some((m) => m.ticketId === q.id));
  assert.ok(chain, 'one row holds the sequence run, Q and P');
  // Cancel the 2 that wait: the plain members, never the sequence's.
  const r = await post('/api/schedules/chains/cancel-waiting', { chainId: chain.id, expect: 2 });
  assert.deepEqual({ status: r.status, body: await r.json() }, { status: 200, body: { canceled: 2 } });
  assert.equal(status(q.id), 'canceled');
  assert.equal(status(p.id), 'canceled');
  assert.equal(status(s1), 'fired');
  assert.equal(status(s2), 'fired');
  // Stopped there (Q and P missed): Start run 2 anyway starts Q.
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?)").run(q.id, p.id);
  const asked = [];
  const out = await startChainAnyway(chain.id, { by: 'ada', runNow: async (id) => { asked.push(id); return { status: 200, body: { status: 'fired' } }; } });
  assert.deepEqual(out, { status: 200, body: { status: 'fired' } });
  assert.deepEqual(asked, [q.id]);
  assert.equal(status(p.id), 'scheduled');
  // While the sequence still goes, the row is its sequence's to answer.
  getDb().prepare("UPDATE pipelines SET status = 'running' WHERE id = 'pl-seq2'").run();
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?)").run(q.id, p.id);
  const r2 = await post('/api/schedules/chains/cancel-waiting', { chainId: chain.id });
  assert.deepEqual({ status: r2.status, body: await r2.json() }, { status: 409, body: { error: SEQUENCE_TICKET_REFUSAL } });
  assert.equal(status(q.id), 'missed');
  // Finished again, with S2 skipped and its ticket left missed: that ticket is the sequence's, never counted or touched.
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = 'pl-seq2'").run();
  getDb().prepare('UPDATE run_sequence_members SET skipped_at = ? WHERE ticket_id = ?').run(iso(now), s2);
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id = ?").run(s2);
  const r3 = await post('/api/schedules/chains/cancel-waiting', { chainId: chain.id, expect: 2 });
  assert.deepEqual({ status: r3.status, body: await r3.json() }, { status: 200, body: { canceled: 2 } });
  assert.equal(status(s2), 'missed');
  getDb().prepare("UPDATE scheduled_runs SET status = 'missed' WHERE id IN (?, ?)").run(q.id, p.id);
  const asked2 = [];
  await startChainAnyway(chain.id, { by: 'ada', runNow: async (id) => { asked2.push(id); return { status: 200, body: { status: 'fired' } }; } });
  assert.deepEqual(asked2, [q.id], 'run N is the first missed member that is not the sequence\'s');
});
