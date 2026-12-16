// test/api-run-sequences.test.mjs — run sequences over HTTP (plan 04, 04-1a): the API's door POST /api/run-sequences,
// GET /api/run-sequences/:id, the members run one after another on the branch of the one before, and a member's
// ticket is changed only from its sequence. Booted like test/api-schedules.test.mjs (mock mode, no scheduler timer).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';

useTempHome(after); // outer isolation: the runs finish ASYNC in-process
useSandboxHome(after); // settings.json (the enforced tags) resolves under HOME, never the developer's

let homeDir, prevHome, srv, base, mod, runs, schedulerTick, getDb, dir, folder, gitKey, folderKey;
const JSONH = { 'Content-Type': 'application/json' };
const call = (method, p, b) => fetch(`${base}${p}`, { method, headers: JSONH, ...(b === undefined ? {} : { body: JSON.stringify(b) }) });
const post = (p, b) => call('POST', p, b ?? {});
const settled = new Set(['done', 'stopped', 'error', 'paused', 'interrupted']);
const answered = new Set();
async function untilSettled(runId, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const e = runs.get(runId);
    if (e && settled.has(String(e.status || ''))) return e;
    // A mock wf_default run parks at its clarify question: answer it as auto mode would (api-schedules pattern).
    const pq = e && e.pendingQuestion;
    if (pq && !answered.has(`${runId}:${pq.id}`)) {
      answered.add(`${runId}:${pq.id}`);
      const payload = (pq.kind === 'clarify' || pq.kind === 'questions')
        ? { answers: (pq.questions || []).map((q) => ({ id: q.id, choice: (q.options || []).find((o) => o && o.trim()) || 'auto' })) }
        : { decision: 'continue' };
      await (await post('/api/answer', { runId, id: pq.id, payload })).arrayBuffer();
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`run ${runId} never settled`);
}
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
const memberTickets = (id) => getDb().prepare('SELECT ticket_id FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(id).map((r) => r.ticket_id);
const branchOf = (pipelineId) => JSON.parse(getDb().prepare('SELECT branch FROM pipelines WHERE id = ?').get(pipelineId).branch);
const three = () => ['Roles', 'Invites', 'Billing'].map((title) => ({ title, prompt: `Add ${title.toLowerCase()}` }));

before(async () => {
  homeDir = await mkdtemp(join(tmpdir(), 'worca-cc-seq-api-'));
  prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = homeDir;
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs'); // imported => no port bind, no scheduler timer
  ({ runs, schedulerTick } = mod);
  ({ getDb } = await import('../src/core/db.mjs'));
  const { addProject } = await import('../src/core/projects.mjs');
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  dir = gitDir('seq-api');
  folder = await mkdtemp(join(tmpdir(), 'worca-cc-seq-folder-'));
  gitKey = (await addProject({ name: 'Team app', path: dir })).find((p) => p.name === 'Team app').key;
  folderKey = (await addProject({ name: 'Notes', path: folder })).find((p) => p.name === 'Notes').key;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  delete process.env.WORCA_MOCK;
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rmWithRetry(homeDir);
  await rmWithRetry(dir);
  await rmWithRetry(folder);
});

let made = null; // the three-member sequence the first test makes and the second one drives to its end

test('POST /api/run-sequences: 400 for one member, for a forward dependsOn, for a Folder project; 201 { id } for three mock members', async () => {
  const bad = async (body, re) => {
    const r = await post('/api/run-sequences', body);
    const out = await r.json();
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(out.error, re);
  };
  const ok = { title: 'Team accounts', projectKey: gitKey, workflowId: 'wf_default', mock: true };
  await bad({ ...ok, members: three().slice(0, 1) }, /^A run sequence has 2 to 20 runs; this one has 1\.$/);
  await bad({ ...ok, members: three().map((m, i) => (i === 1 ? { ...m, dependsOn: [3] } : m)) }, /^Run 2 builds on run 3, which does not come before it\./);
  await bad({ ...ok, projectKey: folderKey, members: three() }, /^A run sequence needs one Git project\.$/);
  await bad({ ...ok, members: three(), colour: 'red' }, /^unknown field "colour"$/);
  // M4: the shared settings are checked as POST /api/run checks them, before anything is stored (a fired member's
  // ticket skips the overlay and strict-tag checks, and a bad set would fail every member and every Retry).
  await bad({ ...ok, members: three(), guardrailsId: 'nope' }, /^unknown guardrailsId "nope"$/);
  await bad({ ...ok, members: three(), guardrailsId: 7 }, /^guardrailsId must be a string$/);
  await bad({ ...ok, members: three(), overlay: { nodes: { n_nothere: { model: 'no-such-model' } } } }, /n_nothere/);
  await bad({ ...ok, members: three(), overlay: 'fast' }, /overlay/);
  await bad({ ...ok, members: three(), tags: ['spike'] }, /^tags: /);
  await bad({ ...ok, members: three(), engine: 'no-such-engine' }, /no-such-engine/);
  await bad({ ...ok, members: three(), execEnv: 7 }, /^execEnv must be a string$/);
  await bad({ ...ok, members: three(), nightMode: 'yes' }, /^nightMode must be true or false$/);
  await bad({ ...ok, members: three(), mock: 'yes' }, /^mock must be true or false$/);
  await bad({ ...ok, members: three(), labels: 'urgent' }, /^labels: labels must be a list of strings$/);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, 0, 'a refusal stores nothing');

  // The API's door answers like startRunHandler while the server drains (Δ4).
  mod.DRAIN.on = true;
  try {
    const r = await post('/api/run-sequences', { ...ok, members: three() });
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), mod.DRAIN_REFUSAL);
  } finally { mod.DRAIN.on = false; }
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, 0);

  const r = await post('/api/run-sequences', { ...ok, members: three() });
  const out = await r.json();
  assert.equal(r.status, 201, JSON.stringify(out));
  assert.match(out.id, /^seq_[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(out), ['id']);
  made = out.id;
  // Who started it and the source that named them ride every member's request (#1898): here the local machine.
  for (const row of getDb().prepare('SELECT request FROM run_sequence_members WHERE sequence_id = ?').all(made)) {
    assert.deepEqual(JSON.parse(row.request).internal, { startedBy: 'local', startedBySource: 'local' });
  }
  // The create ticked the scheduler: member 1 started at once.
  const [t1] = memberTickets(made);
  assert.ok(runs.get(t1), 'member 1 runs');
  assert.equal((await (await fetch(`${base}/api/run-sequences/seq_000000000000`)).json()).error, 'No run sequence seq_000000000000.');
  const bogus = await fetch(`${base}/api/run-sequences/nope`);
  assert.equal(bogus.status, 404);
  await bogus.arrayBuffer();
});

test('three mock members run one after another, each on the branch of the one before, and GET shows done 3 of 3', async () => {
  assert.ok(made, 'the first test made the sequence');
  const tickets = memberTickets(made);
  let previousFeature = null;
  for (const [i, t] of tickets.entries()) {
    await until(async () => { await schedulerTick(); return runs.get(t); }, 60000);
    const e = await untilSettled(t);
    assert.equal(e.status, 'done', `member ${i + 1}`);
    const b = branchOf(e.pipelineId);
    assert.ok(b.feature, `member ${i + 1} left a feature branch`);
    if (previousFeature) assert.equal(b.source, previousFeature, `member ${i + 1} builds on member ${i}`);
    previousFeature = b.feature;
  }
  const view = await until(async () => {
    const v = await (await fetch(`${base}/api/run-sequences/${made}`)).json();
    return v.done === 3 ? v : null;
  });
  assert.equal(view.state, 'done');
  assert.equal(view.total, 3);
  assert.deepEqual(view.members.map((m) => [m.position, m.title, m.state]), [[1, 'Roles', 'done'], [2, 'Invites', 'done'], [3, 'Billing', 'done']]);
  assert.ok(view.members.every((m) => /^[0-9a-f]{8}$/.test(m.run)), 'each member names its run (wireRun, C5)');
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequence_members WHERE sequence_id = ? AND pipeline_id IS NULL').get(made).n, 0);
  // A member whose run id the wire missed takes it from its fired ticket on the next tick (C5's reconcile).
  getDb().prepare('UPDATE run_sequence_members SET pipeline_id = NULL WHERE sequence_id = ? AND position = 2').run(made);
  await schedulerTick();
  assert.equal(getDb().prepare('SELECT pipeline_id FROM run_sequence_members WHERE sequence_id = ? AND position = 2').get(made).pipeline_id, view.members[1].run);
});

test("a member's ticket: run now, cancel and change from the Schedules routes answer 409 with SEQUENCE_TICKET_REFUSAL", async () => {
  const { createRunSequence, newSequenceId, SEQUENCE_TICKET_REFUSAL } = await import('../src/core/run-sequences.mjs');
  const { getTicket } = await import('../src/core/scheduler.mjs');
  const { validateScheduleChange } = await import('../src/core/ask/schedule-deps.mjs');
  // Made in the core, not through the door: no tick starts member 1, so both tickets stay scheduled.
  const s = createRunSequence({ id: newSequenceId(), title: 'Held', projectKey: gitKey, projectDir: dir, sourceBranch: 'main', pr: {},
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir: dir, title, prompt: title, mock: true }, dependsOn: [] })) });
  try {
    for (const m of s.members) {
      const asks = [
        ['POST', `/api/schedules/${m.ticketId}/run-now`, undefined],
        ['DELETE', `/api/schedules/${m.ticketId}`, undefined],
        ['PATCH', `/api/schedules/${m.ticketId}`, { afterPolicy: 'any' }],
      ];
      for (const [method, path, body] of asks) {
        const r = await call(method, path, body);
        assert.equal(r.status, 409, `${method} ${path}`);
        assert.deepEqual(await r.json(), { error: SEQUENCE_TICKET_REFUSAL });
      }
      // The chat's own check (change_schedule, the turn's re-check) refuses every member, member 1 included: its
      // ticket carries no hold, so only the real sequence reader knows it (integration reach, schedule-deps.mjs).
      for (const action of ['move', 'run_now', 'cancel']) {
        assert.deepEqual(await validateScheduleChange({ id: m.ticketId, action, when: 'tomorrow 06:00' }, { timeZone: 'UTC' }),
          { ok: false, errors: [SEQUENCE_TICKET_REFUSAL] }, `${m.title} ${action}`);
      }
      const t = getTicket(m.ticketId);
      assert.equal(t.status, 'scheduled');
      assert.equal(t.after ? t.after.policy : null, m === s.members[0] ? null : 'hold');
    }
    // An unknown ticket still answers the route's own 404 first.
    const r = await call('DELETE', '/api/schedules/zzzzzzzz');
    assert.equal(r.status, 404);
    await r.arrayBuffer();
  } finally {
    getDb().prepare("UPDATE scheduled_runs SET status = 'canceled' WHERE id IN (" + s.members.map(() => '?').join(',') + ')').run(...s.members.map((m) => m.ticketId));
  }
});

test('M6: a create that throws after prepare leaves no staged folder, and a tick that throws after a create still answers 201', async () => {
  const routes = await import('../ui/routes/runs/run-sequences.mjs');
  const seq = await import('../src/core/run-sequences.mjs');
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const id = seq.newSequenceId();
  mkdirSync(seq.sequenceFilesDir(id, 1), { recursive: true });
  writeFileSync(join(seq.sequenceFilesDir(id, 1), 'plan.md'), '# Plan\n');
  assert.throws(() => routes.createPreparedSequence({ id }, () => { throw new Error('database is locked'); }), /database is locked/);
  assert.equal(existsSync(seq.sequenceFilesDir(id, 1)), false, 'the staged folder went with the failed create');
  const out = {};
  const res = { status(n) { out.status = n; return this; }, json(b) { out.body = b; return this; } };
  const errs = [];
  const realError = console.error;
  console.error = (...a) => { errs.push(a.join(' ')); };
  try {
    await routes.created(res, { id: 'seq_0123456789ab' }, { tick: async () => { throw new Error('tick broke'); } });
  } finally { console.error = realError; }
  assert.deepEqual(out, { status: 201, body: { id: 'seq_0123456789ab' } });
  assert.ok(errs.some((e) => /tick broke/.test(e)), 'the failed tick is logged');
});

test("the start's own gates (review 2, majors A and B): a sequence every fire would refuse is refused at the door, before anything is stored", async () => {
  const count = () => getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n;
  const before = count();
  const refused = async (body, status, re) => {
    const r = await post('/api/run-sequences', body);
    const out = await r.json();
    assert.equal(r.status, status, JSON.stringify({ body, out }));
    assert.match(out.error, re);
    return out;
  };
  const ok = { title: 'Team accounts', projectKey: gitKey, workflowId: 'wf_default', mock: true };
  const at = (i, over) => three().map((m, j) => (j === i ? { ...m, ...over } : m));
  // A blank brief: the handler answers "prompt or promptMarkdown is required" on every start.
  await refused({ ...ok, members: at(0, { prompt: '   ' }) }, 400, /^Run 1 needs a plan or a brief, not both\.$/);
  // Workflows the handler refuses on a fired ticket (no shape, no scan target, no memory scope).
  await refused({ ...ok, members: at(1, { workflowId: 'wf_workspace_scan' }) }, 400,
    /^The workflow "wf_workspace_scan" cannot run in a run sequence: the workspace scan starts from the Workspaces view\.$/);
  await refused({ ...ok, workflowId: 'wf_memory_defrag', members: three() }, 400, /cannot run in a run sequence: the Memory defragment workflow needs memoryScope/);
  // Plan 08 (08-8b): the Verifier's old workflow is gone like every old Shaper id: the start's gate answers the sentence.
  await refused({ ...ok, members: at(2, { workflowId: 'wf_shape_verify' }) }, 400, /^The workflow "wf_shape_verify" no longer exists\. Pick another one\.$/);
  // Plan 08, C7 (Δ10): an old Shaper id is gone, not refused for a sequence: the sentence alone.
  await refused({ ...ok, members: at(1, { workflowId: 'wf_shape' }) }, 400, /^The workflow "wf_shape" no longer exists\. Pick another one\.$/);
  // An overlay on Auto (overlayWorkflowRefusal): Auto picks its agents when the run starts.
  await refused({ ...ok, workflowId: 'wf_auto', members: three(), overlay: { nodes: { n_plan: { model: 'claude-opus-5-5', effort: '' } } } }, 400,
    /^overlay needs a saved workflow/);
  // The engine gate: Codex cannot hold the Normal set's permission rules (the handler's 409 on every fire).
  const eng = await refused({ ...ok, members: three(), engine: 'codex', guardrailsId: 'normal' }, 409, /codex/i);
  assert.equal(eng.code, 'engine-refused');
  // Enforced tags: a required dimension with no value anywhere (fireTicket would skip every member's ticket).
  const CC = { key: 'cc', label: 'Cost centre', values: ['4410', '4420'], required: true };
  // The user layer (settings.json under the sandbox HOME) is read in a test only with the fallback allowed.
  const prevFallback = process.env.WORCA_TEST_ALLOW_HOME_FALLBACK;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  try {
    await (await post('/api/settings', { tagDimensions: [CC], enforceTags: true })).arrayBuffer();
    const tag = await refused({ ...ok, members: three() }, 422, /^Add Cost centre to start$/);
    assert.deepEqual(tag.fields, { tags: 'Add Cost centre to start' });
    assert.equal(count(), before, 'no refusal stored a sequence');
    // A pre-filled tag is what every member's ticket keeps.
    await (await post('/api/settings', { tagDimensions: [{ ...CC, default: '4420' }], enforceTags: true })).arrayBuffer();
    const r = await post('/api/run-sequences', { ...ok, members: three() });
    const out = await r.json();
    assert.equal(r.status, 201, JSON.stringify(out));
    const { getTicket } = await import('../src/core/scheduler.mjs');
    const tickets = memberTickets(out.id);
    for (const t of tickets) assert.deepEqual(getTicket(t, { withRequest: true }).request.tags, ['cc:4420']);
    await (await post(`/api/run-sequences/${out.id}/cancel`, {})).arrayBuffer();
    if (runs.get(tickets[0])) {
      await (await post('/api/stop', { runId: tickets[0] })).arrayBuffer();
      await untilSettled(tickets[0]);
    }
  } finally {
    await (await post('/api/settings', { tagDimensions: [], enforceTags: false })).arrayBuffer();
    getDb().prepare("DELETE FROM run_tags WHERE key = 'cc'").run();
    if (prevFallback === undefined) delete process.env.WORCA_TEST_ALLOW_HOME_FALLBACK; else process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = prevFallback;
  }
});

test("M5 at the route: a member fired 4 minutes ago whose run is still starting reads working, and Retry and Skip refuse it (the route's live probe)", async () => {
  const { createRunSequence, newSequenceId, SEQUENCE_REFUSALS } = await import('../src/core/run-sequences.mjs');
  // Made in the core, not through the door: no tick starts member 1. Its ticket then reads fired with no run row yet.
  const s = createRunSequence({ id: newSequenceId(), title: 'Slow start', projectKey: gitKey, projectDir: dir, sourceBranch: 'main', pr: {},
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir: dir, title, prompt: title, mock: true }, dependsOn: [] })) });
  const t1 = s.members[0].ticketId;
  getDb().prepare("UPDATE scheduled_runs SET status = 'fired', updated_at = ? WHERE id = ?").run(new Date(Date.now() - 4 * 60_000).toISOString(), t1);
  // A run still starting (a slow clone, a big copy): live in the runs Map, no pipeline row yet.
  runs.set(t1, { id: t1, kind: 'run', status: 'starting', orch: {}, events: [], pendingQuestion: null });
  const view = async () => { const r = await fetch(`${base}/api/run-sequences/${s.id}`); return r.json(); };
  try {
    assert.equal((await view()).members[0].state, 'working');
    for (const verb of ['retry', 'skip']) {
      const r = await post(`/api/run-sequences/${s.id}/${verb}`, {});
      assert.equal(r.status, 409, verb);
      assert.deepEqual(await r.json(), { error: SEQUENCE_REFUSALS.notStopped });
    }
    assert.equal(memberTickets(s.id)[0], t1, 'no second ticket on member 1');
  } finally { runs.delete(t1); }
  // The control: with nothing live, the same member reads failed (the route's probe, not the clock, kept it working).
  assert.equal((await view()).members[0].state, 'failed');
  const r = await post(`/api/run-sequences/${s.id}/cancel`, {});
  assert.equal(r.status, 200);
  await r.arrayBuffer();
});

test("plan 08 (Δ69): a member whose live run waits on its clarify question reads needs-you (the server's liveAskOf)", async () => {
  const r = await post('/api/run-sequences', { title: 'Asks first', projectKey: gitKey, workflowId: 'wf_default', mock: true, members: three() });
  const out = await r.json();
  assert.equal(r.status, 201, JSON.stringify(out));
  const t1 = memberTickets(out.id)[0];
  const view = async () => (await fetch(`${base}/api/run-sequences/${out.id}`)).json();
  try {
    // A mock wf_default run parks at its clarify question: the run is live, its row active, its ask open.
    const e = await until(async () => { await schedulerTick(); const x = runs.get(t1); return x && x.pendingQuestion && x.pipelineId ? x : null; }, 60000);
    assert.equal(e.pendingQuestion.kind, 'clarify');
    const v = await until(async () => { const x = await view(); return x.members[0].run ? x : null; });
    assert.equal(v.members[0].state, 'needs-you');
    assert.equal(v.state, 'needs-you');
  } finally {
    await (await post(`/api/run-sequences/${out.id}/cancel`, {})).arrayBuffer();
    if (runs.get(t1)) { await (await post('/api/stop', { runId: t1 })).arrayBuffer(); await untilSettled(t1); }
  }
});

test('chat flow C15: plansFirst answers 201 with one member, the planning run (plans: true), and GET carries grow; the door refuses the rest', async () => {
  const bad = async (body, error) => {
    const r = await post('/api/run-sequences', body);
    assert.deepEqual([r.status, (await r.json()).error], [400, error], JSON.stringify(body));
  };
  const ok = { title: 'Team accounts', projectKey: gitKey, workflowId: 'wf_build_plan', mock: true,
    plansFirst: { workflowId: 'wf_plans', prompt: 'Plan team accounts' } };
  const before = getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n;
  await bad({ ...ok, members: three() }, 'Give members or plansFirst, not both.');
  await bad({ ...ok, workflowId: 'wf_default' }, '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  await bad({ ...ok, pr: { open: 'draft', mode: 'stacked' } }, 'Plans first opens one pull request at the end.');
  await bad({ ...ok, plansFirst: { ...ok.plansFirst, colour: 'red' } }, 'plansFirst: unknown field "colour"');
  // The build workflow's checks are a member workflow's: an overlay it does not take is refused too.
  const over = await post('/api/run-sequences', { ...ok, overlay: { nodes: { n_nothere: { model: 'no-such-model' } } } });
  assert.equal(over.status, 400);
  assert.match((await over.json()).error, /n_nothere/);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, before, 'a refusal stores nothing');
  const r = await post('/api/run-sequences', ok);
  const out = await r.json();
  assert.equal(r.status, 201, JSON.stringify(out));
  const t1 = memberTickets(out.id)[0];
  try {
    const v = await (await fetch(`${base}/api/run-sequences/${out.id}`)).json();
    assert.deepEqual(v.members.map((m) => [m.position, m.title, m.plans === true]), [[1, 'Plan: Team accounts', true]]);
    assert.deepEqual([v.grow.state, v.grow.workflowId, v.done, v.total], ['pending', 'wf_build_plan', 0, 0], 'no build run yet');
    // Build anyway answers only a stop for open plans.
    const build = await post(`/api/run-sequences/${out.id}/build`, {});
    assert.deepEqual([build.status, (await build.json()).error], [409, 'This run sequence is not waiting on open plans.']);
  } finally {
    await (await post(`/api/run-sequences/${out.id}/cancel`, {})).arrayBuffer();
    if (runs.get(t1)) { await (await post('/api/stop', { runId: t1 })).arrayBuffer(); await untilSettled(t1); }
  }
  // A plain sequence reads grow: null, and its members carry no plans key.
  const plain = await (await fetch(`${base}/api/run-sequences/${made}`)).json();
  assert.equal(plain.grow, null);
  assert.ok(plain.members.every((m) => !('plans' in m)));
});

test('chat flow C16: a planning workflow that leaves no plan index is refused with its sentence (the door\'s real reader)', async () => {
  const before = getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n;
  const r = await post('/api/run-sequences', { title: 'Team accounts', projectKey: gitKey, workflowId: 'wf_build_plan', mock: true,
    plansFirst: { workflowId: 'wf_default', prompt: 'Plan team accounts' } });
  assert.deepEqual([r.status, (await r.json()).error],
    [400, 'The workflow "Default" leaves no plan index (plans.json), so nothing can be built from it.']);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, before, 'a refusal stores nothing');
});

test('chat flow C15, workflowTests on: the door checks the workflows\' live versions, the ones the runs will use, not their drafts', async () => {
  const { withLiveVersion } = await import('./helpers/workflow-live.mjs');
  const { GRAPH_DEFAULT_WORKFLOW } = await import('../src/core/graph/builtin-workflows.mjs');
  const body = { title: 'Team accounts', projectKey: gitKey, workflowId: 'wf_build_plan', mock: true,
    plansFirst: { workflowId: 'wf_plans', prompt: 'Plan team accounts' } };
  const before = getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n;
  const refused = async (error) => {
    const r = await post('/api/run-sequences', body);
    const out = await r.json();
    assert.equal(r.status, 400, JSON.stringify(out));
    assert.match(out.error, error);
  };
  await withLiveVersion('wf_plans', { live: GRAPH_DEFAULT_WORKFLOW },
    () => refused(/^The workflow ".+" leaves no plan index \(plans\.json\), so nothing can be built from it\.$/));
  await withLiveVersion('wf_build_plan', { live: GRAPH_DEFAULT_WORKFLOW }, () => refused(/writes its own plan, so it cannot take one/));
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, before, 'a refusal stores nothing');
  // The reverse: both drafts mid-edit, both live versions fine. The door lets it through.
  const r = await withLiveVersion('wf_plans', { draft: GRAPH_DEFAULT_WORKFLOW },
    () => withLiveVersion('wf_build_plan', { draft: GRAPH_DEFAULT_WORKFLOW }, () => post('/api/run-sequences', body)));
  const out = await r.json();
  assert.equal(r.status, 201, JSON.stringify(out));
  const t1 = memberTickets(out.id)[0];
  await (await post(`/api/run-sequences/${out.id}/cancel`, {})).arrayBuffer();
  if (runs.get(t1)) { await (await post('/api/stop', { runId: t1 })).arrayBuffer(); await untilSettled(t1); }
});

test('chat flow C15 (review focus 4): the one pull request does not open when the planning run ends; the sequence is not ended', async () => {
  const seqs = await import('../src/core/run-sequences.mjs');
  const routes = await import('../ui/routes/runs/run-sequences.mjs');
  const { markTicketFired } = await import('../src/core/scheduler.mjs');
  const { seedPipelineRow } = await import('./helpers/db-seed.mjs');
  const made = seqs.createRunSequence({ id: seqs.newSequenceId(), title: 'One PR later', projectKey: gitKey, projectDir: dir, sourceBranch: 'main',
    pr: { open: 'draft', mode: 'one' }, grow: { v: 1, workflowId: 'wf_build_plan', shared: {}, state: 'pending' },
    members: [{ title: 'Plan: One PR later', request: { projectDir: dir, title: 'Plan', prompt: 'Plan it', mock: true }, dependsOn: [] }] });
  const ended = [];
  const off = seqs.onSequenceEvent((e) => { if (e && e.id === made.id) ended.push(e.type); });
  try {
    // The planning run ends: done, the only member, its sequence still to grow.
    seedPipelineRow({ id: '7b000001', projectKey: gitKey, title: 'Plan', status: 'done', startedAt: new Date().toISOString() });
    markTicketFired(made.members[0].ticketId, { pipelineId: '7b000001' });
    seqs.noteMemberPipeline(made.members[0].ticketId, '7b000001');
    assert.equal(seqs.readRunSequence(made.id).state, 'working', 'every member settled, the plans not runs yet: working, never done');
    // The pass reads its plans (the seeded run wrote no index): a growth stop, never the end that opens the one PR.
    await routes.noteSequenceStatesNow();
    const v = seqs.readRunSequence(made.id);
    assert.deepEqual([v.state, v.stop && v.stop.reason, v.endedAt], ['stopped', 'no-plans', null]);
    assert.ok(!ended.includes('ended'), 'no ended event: the pull request step never ran');
    assert.equal(getDb().prepare('SELECT ended_at FROM run_sequences WHERE id = ?').get(made.id).ended_at, null);
  } finally {
    if (typeof off === 'function') off();
    await (await post(`/api/run-sequences/${made.id}/cancel`, {})).arrayBuffer();
  }
});
