// test/run-sequence-grow.test.mjs — chat flow C15 (D7, D9): a run sequence that grows. Its member 1 is a planning run;
// when that run is done, growSequences reads its plan index and adds one build run per plan, on the branch of the one
// before. The index reader is a dep in most rows (a mock run's own plans.json is not a valid index); the first row reads
// a real run's index and stages its real plans.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import { getTicket, markTicketFired } from '../src/core/scheduler.mjs';
import {
  SEQUENCE_LIMITS, createRunSequence, newSequenceId, noteMemberPipeline, noteSequenceStates, readRunSequence, sequenceFilesDir, sequenceOfPipeline,
  cancelRest,
} from '../src/core/run-sequences.mjs';
import { growSequence, growSequences, GROW_MAX } from '../src/core/run-sequence-grow.mjs';
import { createPrAutoFinisher } from '../src/core/pr-auto-finish.mjs';
import { onSequenceEvent, readRunSequence as readSeq, sequenceOwner } from '../src/core/run-sequences.mjs';

useTempHome(after, 'worca-run-sequence-grow-');

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });
beforeEach(() => {
  getDb().exec('DELETE FROM run_sequence_members; DELETE FROM run_sequences; DELETE FROM scheduled_runs; DELETE FROM notifications;');
});

const T0 = Date.parse('2026-12-05T10:00:00Z');
const DIR = '/tmp/worca-seq-grow-proj';
const KEY = projectKey(DIR);
const BUILD = { id: 'wf_build', name: 'Build it', nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }] };
const DEFAULT = { id: 'wf_default', name: 'Default', nodes: [{ id: 'n_task', kind: 'task', config: {} }] };
const GROW = { v: 1, workflowId: 'wf_build', shared: { mock: true, tags: ['kind:x'] }, overlay: { nodes: { n_task: { model: 'x' } } }, state: 'pending' };

function makeGrowing({ dir = DIR, key = KEY, grow = GROW, actor = 'ana', source = null } = {}) {
  return createRunSequence({ id: newSequenceId(), title: 'Team accounts', projectKey: key, projectDir: dir, sourceBranch: 'main',
    pr: { open: 'draft', mode: 'one' }, grow, actor, now: T0,
    members: [{ title: 'Plan: Team accounts', dependsOn: [],
      request: { projectDir: dir, title: 'Plan: Team accounts', workflowId: 'wf_default', prompt: 'Plan team accounts',
        internal: { startedBy: actor, ...(source ? { startedBySource: source } : {}) } } }] });
}
let pidN = 0;
const nextPid = () => `c${(++pidN).toString(16).padStart(7, '0')}`;
/** Member 1's ticket fired and became a run with `status` (a seeded row, or the given run id). */
function planned(made, status = 'done', pid = null) {
  const id = pid || nextPid();
  if (!pid) seedPipelineRow({ id, projectKey: KEY, title: 'Plan', status, startedAt: new Date(T0).toISOString() });
  markTicketFired(made.members[0].ticketId, { pipelineId: id, now: T0 });
  noteMemberPipeline(made.members[0].ticketId, id);
  return id;
}
const members = (id) => getDb().prepare('SELECT * FROM run_sequence_members WHERE sequence_id = ? ORDER BY position').all(id);
const growOf = (id) => JSON.parse(getDb().prepare('SELECT grow FROM run_sequences WHERE id = ?').get(id).grow);
const ticketAt = (id, position) => getTicket(members(id).find((m) => m.position === position).ticket_id, { withRequest: true });

/** A plan index as readPlanIndex answers it: plans `[id, title, dependsOn ids, status?]`, in order. */
function indexOf(runId, plans) {
  return { ok: true, runId, runTitle: 'Plan', task: 'Team accounts', sweep: { changed: [], open: [] },
    plans: plans.map(([id, title, dependsOn = [], status = 'ready'], i) => ({ id, order: i + 1, title, file: `${id}.md`, dependsOn, status, attachments: [] })) };
}
const FOUR = [['roles', 'Roles and permissions'], ['invites', 'Invites', ['roles']], ['billing-data', 'Billing data', ['roles']],
  ['billing-page', 'Billing page', ['billing-data']]];

/** Deps with a fake index reader and stager: the stager writes the plan into its folder, as the real one does. */
function fakeDeps(index, over = {}) {
  const w = { changed: [], ticks: 0, staged: [], reads: 0 };
  w.deps = {
    readPlanIndex: async (runId) => { w.reads += 1; return typeof index === 'function' ? index(runId) : index; },
    readWorkflow: async (id) => ({ wf_build: BUILD, wf_default: DEFAULT }[id] || null),
    planForTicket: async (request, dir) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'plan.md'), `# ${request.title}\n`);
      w.staged.push(dir);
      return { ok: true, request: { ...request, internal: { ...request.internal, planPath: join(dir, 'plan.md') } } };
    },
    changed: (...a) => { w.changed.push(a); },
    tick: async () => { w.ticks += 1; },
    ...over,
  };
  return w;
}

test('four plans become members 2 to 5, each dependsOn moved up by one: a real run\'s index and plans, staged under the sequence', async () => {
  const dir = gitDir('seq-grow');
  dirs.push(dir);
  const key = projectKey(dir);
  const p = await createPipeline(dir, { prompt: 'Plan team accounts', title: 'Planning run' });
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(p.id);
  for (const [id] of FOUR) {
    await writeFile(join(p.dir, `${id}.md`), `# ${id}\n\nBuild ${id}.\n`);
    recordArtifact(p.id, 'plan', `${id}.md`);
  }
  await writeFile(join(p.dir, 'plans.json'), JSON.stringify({ task: 'Team accounts',
    plans: FOUR.map(([id, title, dependsOn = []], i) => ({ id, order: i + 1, title, file: `${id}.md`, dependsOn })) }));
  recordArtifact(p.id, 'index', 'plans.json');
  const made = makeGrowing({ dir, key });
  planned(made, 'done', p.id);
  const w = fakeDeps(null);
  delete w.deps.readPlanIndex;
  delete w.deps.planForTicket;
  const out = await growSequences({ now: T0 + 1000, deps: w.deps });
  assert.deepEqual(out, { grown: 1, held: 0, failed: 0 });
  const rows = members(made.id);
  assert.deepEqual(rows.map((m) => [m.position, m.title, JSON.parse(m.depends_on)]), [
    [1, 'Plan: Team accounts', []], [2, 'Roles and permissions', []], [3, 'Invites', [2]], [4, 'Billing data', [2]], [5, 'Billing page', [4]]]);
  const r2 = JSON.parse(rows[1].request);
  assert.equal(r2.workflowId, 'wf_build');
  assert.equal(r2.mock, true); assert.deepEqual(r2.tags, ['kind:x']);
  assert.deepEqual(r2.overlay, { nodes: { n_task: { model: 'x' } } });
  assert.deepEqual(r2.plan, { artifact: { run: p.id, path: 'roles.md' }, files: [] });
  assert.ok(r2.internal.planPath.startsWith(sequenceFilesDir(made.id, 2)), r2.internal.planPath);
  assert.ok(existsSync(r2.internal.planPath), 'the plan is staged in the sequence\'s own folder');
  const v = readRunSequence(made.id);
  assert.deepEqual(v.grow, { state: 'done', workflowId: 'wf_build', plans: 4 });
  assert.equal(v.total, 4);
  assert.equal(growOf(made.id).at, new Date(T0 + 1000).toISOString());
  assert.deepEqual(sequenceOfPipeline(p.id), { id: made.id, title: 'Team accounts', position: 1, total: 4 });
});

test('a Grow that asks for the sync before the start gives it to member 2 alone (the first build run, on the source branch)', async () => {
  const made = makeGrowing({ grow: { ...GROW, syncBeforeStart: true } });
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR));
  await growSequences({ now: T0 + 1000, deps: w.deps });
  assert.equal(ticketAt(made.id, 2).request.syncBeforeStart, true);
  for (const k of [3, 4, 5]) assert.equal('syncBeforeStart' in ticketAt(made.id, k).request, false, `member ${k}`);
  const plain = makeGrowing();
  planned(plain);
  await growSequences({ now: T0 + 2000, deps: w.deps });
  assert.equal('syncBeforeStart' in ticketAt(plain.id, 2).request, false);
});

test('the grown members carry the source member 1 stored beside the same name; another name or no source leaves it out (#1898)', async () => {
  const w = fakeDeps((id) => indexOf(id, FOUR));
  const signed = makeGrowing({ actor: 'Ada Lovelace', source: 'header' });
  planned(signed);
  const other = makeGrowing({ actor: 'Ada Lovelace', source: 'header' });
  getDb().prepare('UPDATE run_sequences SET created_by = ? WHERE id = ?').run('bob', other.id);
  planned(other);
  const plain = makeGrowing();
  planned(plain);
  assert.deepEqual(await growSequences({ now: T0 + 1000, deps: w.deps }), { grown: 3, held: 0, failed: 0 });
  const pair = (id, k) => { const i = ticketAt(id, k).request.internal; return [i.startedBy, i.startedBySource]; };
  for (const k of [2, 3, 4, 5]) {
    assert.deepEqual(pair(signed.id, k), ['Ada Lovelace', 'header'], `member ${k}`);
    assert.deepEqual(pair(other.id, k), ['bob', undefined], `member ${k} of a sequence whose member 1 names another person`);
    assert.deepEqual(pair(plain.id, k), ['ana', undefined], `member ${k} of a sequence with no stored source`);
  }
});

test('member 2 is due now on the source branch, 3 to 5 wait under hold, each after the ticket before, from its branch', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR));
  await growSequences({ now: T0 + 1000, deps: w.deps });
  const t2 = ticketAt(made.id, 2);
  assert.equal(t2.status, 'scheduled');
  assert.equal(t2.after, null);
  assert.equal(t2.runAt, new Date(T0 + 1000).toISOString());
  assert.equal(t2.request.sourceBranch, 'main');
  let before = t2.id;
  for (const k of [3, 4, 5]) {
    const t = ticketAt(made.id, k);
    assert.deepEqual(t.after, { kind: 'ticket', id: before, policy: 'hold' }, `member ${k}`);
    assert.equal(t.sourceFromPrevious, true);
    assert.equal(t.request.sourceBranch, undefined);
    before = t.id;
  }
  // Member rows carry the stored request; the tickets carry no card link.
  for (const k of [2, 3, 4, 5]) {
    const t = ticketAt(made.id, k);
    assert.equal(t.askCardId ?? null, null);
    assert.equal(t.request.askCardId, undefined);
  }
});

test('the added runs start as the sequence\'s own person and project', async () => {
  const made = makeGrowing({ actor: 'bo' });
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR.slice(0, 2)));
  await growSequences({ now: T0, deps: w.deps });
  for (const k of [2, 3]) {
    const t = ticketAt(made.id, k);
    assert.equal(t.request.internal.startedBy, 'bo');
    assert.equal(t.request.projectDir, DIR);
    assert.equal(t.createdBy, 'bo');
    assert.equal(t.projectDir ?? DIR, DIR);
  }
});

test('one plan becomes one build run; a title of 200 characters is cut to 120', async () => {
  const made = makeGrowing();
  planned(made);
  const long = 'T'.repeat(200);
  const w = fakeDeps((id) => indexOf(id, [['only', long]]));
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 1, held: 0, failed: 0 });
  const rows = members(made.id);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].title, 'T'.repeat(120));
  assert.equal(JSON.parse(rows[1].request).title, 'T'.repeat(120));
  assert.equal(readRunSequence(made.id).total, 1);
});

test('an open plan holds it, names the plan and stores the count; nothing is added; force grows it', async () => {
  const made = makeGrowing();
  planned(made);
  const plans = [['roles', 'Roles'], ['invites', 'Invites', ['roles'], 'open'], ['billing', 'Billing', [], 'open']];
  const w = fakeDeps((id) => indexOf(id, plans));
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 1, failed: 0 });
  assert.equal(members(made.id).length, 1);
  const g = growOf(made.id);
  assert.equal(g.state, 'held');
  assert.equal(g.reason, 'open-plans');
  assert.equal(g.plans, 3);
  assert.deepEqual(g.open, [{ id: 'invites', title: 'Invites' }, { id: 'billing', title: 'Billing' }]);
  const v = readRunSequence(made.id);
  assert.equal(v.state, 'stopped');
  assert.deepEqual(v.stop, { position: 1, title: 'Plan: Team accounts', reason: 'open-plans', waiting: 0, alsoSkips: [] });
  // A held growth is not grown again by a later pass.
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 0 });
  assert.equal(w.reads, 1);
  // Build anyway: force grows it.
  const r = await growSequence(made.id, { force: true, now: T0 + 1000, deps: w.deps });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.view.state, 'waiting');
  assert.equal(r.view.stop, null);
  assert.deepEqual(r.view.grow, { state: 'done', workflowId: 'wf_build', plans: 3 });
  assert.deepEqual(members(made.id).map((m) => m.position), [1, 2, 3, 4]);
  // Force only answers a stop for open plans.
  assert.deepEqual(await growSequence(made.id, { force: true, now: T0, deps: w.deps }), { ok: false, error: 'This run sequence is not waiting on open plans.' });
});

test('no index: failed, no-plans, with the reader\'s sentence; 20 plans: too-many', async () => {
  const made = makeGrowing();
  const pid = planned(made);
  const w = fakeDeps({ ok: false, error: `Run ${pid} left no plan index (plans.json).` });
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 1 });
  assert.deepEqual(readRunSequence(made.id).grow, { state: 'failed', workflowId: 'wf_build', reason: 'no-plans', text: `Run ${pid} left no plan index (plans.json).` });
  assert.equal(readRunSequence(made.id).stop.reason, 'no-plans');
  assert.equal(GROW_MAX, SEQUENCE_LIMITS.max - 1);
  const many = makeGrowing();
  planned(many);
  const twenty = Array.from({ length: 20 }, (_, i) => [`p${i + 1}`, `Plan ${i + 1}`]);
  const w2 = fakeDeps((id) => indexOf(id, twenty));
  assert.deepEqual(await growSequences({ now: T0, deps: w2.deps }), { grown: 0, held: 0, failed: 1 });
  assert.deepEqual(readRunSequence(many.id).grow, { state: 'failed', workflowId: 'wf_build', reason: 'too-many',
    text: 'It wrote 20 plans; a run sequence builds at most 19 after its planning run.' });
  // Nineteen is the most it builds.
  const nineteen = makeGrowing();
  planned(nineteen);
  const w3 = fakeDeps((id) => indexOf(id, twenty.slice(0, 19)));
  assert.deepEqual(await growSequences({ now: T0, deps: w3.deps }), { grown: 1, held: 0, failed: 0 });
  assert.equal(members(nineteen.id).length, 20);
});

test('a member that cannot be prepared: refused, Run 2: … (its second plan, the build runs counted from 1), and what was staged for it is removed', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR));
  const stage = w.deps.planForTicket;
  w.deps.planForTicket = async (request, dir, scope) => (dir.endsWith(`${made.id}/3`) ? { ok: false, error: 'The plan file is gone.' } : stage(request, dir, scope));
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 1 });
  assert.deepEqual(readRunSequence(made.id).grow, { state: 'failed', workflowId: 'wf_build', reason: 'refused', text: 'Run 2: The plan file is gone.' });
  assert.equal(members(made.id).length, 1);
  assert.equal(existsSync(sequenceFilesDir(made.id, 2)), false, 'member 2\'s staged plan went with the refusal');
});

test('a member whose staging throws after writing: refused, and its own folder goes too', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR));
  const stage = w.deps.planForTicket;
  w.deps.planForTicket = async (request, dir, scope) => {
    const r = await stage(request, dir, scope);
    if (dir.endsWith(`${made.id}/3`)) throw new Error('the disk filled up');
    return r;
  };
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 1 });
  assert.equal(readRunSequence(made.id).grow.text, 'the disk filled up');
  for (const k of [2, 3]) assert.equal(existsSync(sequenceFilesDir(made.id, k)), false, `member ${k}'s folder`);
});

test('a build workflow deleted since, or one that no longer takes a plan: refused', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR), { readWorkflow: async () => null });
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 1 });
  assert.deepEqual(readRunSequence(made.id).grow, { state: 'failed', workflowId: 'wf_build', reason: 'refused',
    text: 'The workflow "wf_build" no longer exists. Pick another one.' });
  const other = makeGrowing();
  planned(other);
  const w2 = fakeDeps((id) => indexOf(id, FOUR), { readWorkflow: async () => DEFAULT });
  await growSequences({ now: T0, deps: w2.deps });
  assert.equal(readRunSequence(other.id).grow.text, '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  assert.equal(members(other.id).length, 1);
});

test('two passes grow it once, and the second removes nothing the first staged (the second pass held inside the first\'s window)', async () => {
  const made = makeGrowing();
  planned(made);
  let release;
  const held = new Promise((r) => { release = r; });
  let asked = null;
  const first = fakeDeps(async (id) => { asked = true; await held; return indexOf(id, FOUR); });
  const p1 = growSequences({ now: T0, deps: first.deps });
  while (!asked) await new Promise((r) => setImmediate(r));
  // The second pass comes while the first holds the index read: it grows nothing and touches no folder.
  const second = fakeDeps((id) => indexOf(id, FOUR));
  assert.deepEqual(await growSequences({ now: T0, deps: second.deps }), { grown: 0, held: 0, failed: 0 });
  assert.deepEqual(await growSequence(made.id, { force: true, now: T0, deps: second.deps }),
    { ok: false, error: 'This run sequence is busy. Try again in a moment.' });
  assert.equal(second.reads, 0);
  assert.deepEqual(second.staged, []);
  release();
  assert.deepEqual(await p1, { grown: 1, held: 0, failed: 0 });
  assert.deepEqual(members(made.id).map((m) => m.position), [1, 2, 3, 4, 5]);
  for (const k of [2, 3, 4, 5]) assert.ok(existsSync(join(sequenceFilesDir(made.id, k), 'plan.md')), `member ${k}'s plan is staged`);
  // A third pass after it: grown already, nothing more.
  assert.deepEqual(await growSequences({ now: T0, deps: second.deps }), { grown: 0, held: 0, failed: 0 });
  assert.equal(members(made.id).length, 5);
  assert.equal(getDb().prepare('SELECT COUNT(*) AS n FROM scheduled_runs').get().n, 5, 'one ticket per member, once');
});

test('a second grower that read pending before the first wrote done adds nothing and removes nothing', async () => {
  // Two processes would both stage, then meet in the transaction: the one that finds the growth done adds no row.
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR.slice(0, 2)));
  const stage = w.deps.planForTicket;
  let once = false;
  w.deps.planForTicket = async (request, dir, scope) => {
    const r = await stage(request, dir, scope);
    if (!once) {   // the other grower finishes while this one stages
      once = true;
      getDb().prepare('UPDATE run_sequences SET grow = ? WHERE id = ?').run(JSON.stringify({ ...GROW, state: 'done', plans: 2 }), made.id);
    }
    return r;
  };
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 0 });
  assert.equal(members(made.id).length, 1, 'no second insert');
  assert.ok(existsSync(join(sequenceFilesDir(made.id, 2), 'plan.md')), 'the other grower\'s staged plan stays');
  assert.equal(w.ticks, 0);
});

test('folders an earlier try left are emptied first', async () => {
  const made = makeGrowing();
  planned(made);
  for (const k of [2, 7]) {
    mkdirSync(sequenceFilesDir(made.id, k), { recursive: true });
    writeFileSync(join(sequenceFilesDir(made.id, k), 'old.md'), 'old');
  }
  mkdirSync(sequenceFilesDir(made.id, 1), { recursive: true });
  writeFileSync(join(sequenceFilesDir(made.id, 1), 'keep.md'), 'member 1');
  const w = fakeDeps((id) => indexOf(id, FOUR.slice(0, 2)));
  await growSequences({ now: T0, deps: w.deps });
  assert.deepEqual(readdirSync(sequenceFilesDir(made.id, 2)), ['plan.md']);
  assert.equal(existsSync(sequenceFilesDir(made.id, 7)), false);
  assert.ok(existsSync(join(sequenceFilesDir(made.id, 1), 'keep.md')), 'the planning run\'s folder is not touched');
});

test('a sequence canceled while its plans were staged is not grown, and what was staged for it is removed', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR));
  const stage = w.deps.planForTicket;
  w.deps.planForTicket = async (request, dir, scope) => {
    const r = await stage(request, dir, scope);
    if (dir.endsWith(`${made.id}/5`)) assert.equal(cancelRest(made.id, { now: T0 }).ok, true);
    return r;
  };
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 0, held: 0, failed: 0 });
  assert.equal(members(made.id).length, 1);
  for (const k of [2, 3, 4, 5]) assert.equal(existsSync(sequenceFilesDir(made.id, k)), false, `member ${k}'s folder`);
  assert.equal(readRunSequence(made.id).state, 'canceled');
  assert.equal(w.ticks, 0);
});

test('a growth that throws is a refused stop, and another sequence\'s stop is still told in the same pass', async () => {
  const bad = makeGrowing();
  planned(bad);
  const other = createRunSequence({ id: newSequenceId(), title: 'Other', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: {}, now: T0,
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir: DIR, title, prompt: title }, dependsOn: [] })) });
  const pid = nextPid();
  seedPipelineRow({ id: pid, projectKey: KEY, title: 'One', status: 'error', startedAt: new Date(T0).toISOString() });
  markTicketFired(other.members[0].ticketId, { pipelineId: pid, now: T0 });
  noteMemberPipeline(other.members[0].ticketId, pid);
  const w = fakeDeps(async () => { throw new Error('the index disk is gone'); });
  const out = await growSequences({ now: T0, deps: w.deps });
  assert.deepEqual(out, { grown: 0, held: 0, failed: 1 });
  assert.deepEqual(readRunSequence(bad.id).grow, { state: 'failed', workflowId: 'wf_build', reason: 'refused', text: 'the index disk is gone' });
  const told = [];
  assert.deepEqual(await noteSequenceStates({ now: T0, tell: async (view, stop) => { told.push([view.id, stop.reason]); return null; } }),
    { stopped: 2, ended: 0 });
  assert.deepEqual(told.sort(), [[bad.id, 'refused'], [other.id, 'failed']].sort());
});

test('after growth the change is sent and the scheduler is ticked; a tick that throws changes nothing', async () => {
  const made = makeGrowing();
  planned(made);
  const w = fakeDeps((id) => indexOf(id, FOUR.slice(0, 2)), { tick: async () => { w.ticks += 1; throw new Error('tick down'); } });
  assert.deepEqual(await growSequences({ now: T0, deps: w.deps }), { grown: 1, held: 0, failed: 0 });
  assert.deepEqual(w.changed, [['run-groups-changed', 'grown'], ['schedules-changed', 'created']]);
  assert.equal(w.ticks, 1);
  assert.equal(members(made.id).length, 3);
});

test('a planning run that failed is an ordinary stop; one still working, or done but still live, is not grown', async () => {
  const failed = makeGrowing();
  planned(failed, 'error');
  const working = makeGrowing();
  planned(working, 'running');
  const live = makeGrowing();
  const livePid = planned(live, 'done');
  const w = fakeDeps((id) => indexOf(id, FOUR));
  assert.deepEqual(await growSequences({ now: T0, isLive: (id) => id === livePid, deps: w.deps }), { grown: 0, held: 0, failed: 0 });
  assert.equal(w.reads, 0);
  const v = readRunSequence(failed.id);
  assert.equal(v.state, 'stopped');
  assert.equal(v.stop.reason, 'failed');
  assert.deepEqual(v.grow, { state: 'pending', workflowId: 'wf_build' });
  assert.equal(readRunSequence(working.id).state, 'working');
  // A plain sequence is never grown.
  assert.deepEqual(await growSequence(createRunSequence({ id: newSequenceId(), title: 'Plain', projectKey: KEY, projectDir: DIR, sourceBranch: 'main',
    pr: {}, now: T0, members: ['A', 'B'].map((title) => ({ title, request: { projectDir: DIR, title, prompt: title } })) }).id, { force: true, deps: w.deps }),
  { ok: false, error: 'This run sequence is not waiting on open plans.' });
});

test('the one pull request does not open when the planning run ends: a second pass inside the first pass\'s growth window ends nothing', async () => {
  const made = makeGrowing();
  const pid = planned(made);
  // The PR finisher over the real store: its settle path runs the server's pass (growth, then the states), and the
  // ended event hands the sequence to it, as ui/routes/runs/run-sequences.mjs wires them.
  const pa = { [pid]: { open: 'draft', scope: 'project' } };
  const opened = [];
  const events = [];
  let release;
  const held = new Promise((r) => { release = r; });
  let asked = false;
  const slow = fakeDeps(async (id) => { asked = true; await held; return indexOf(id, FOUR.slice(0, 2)); });
  const quick = fakeDeps((id) => indexOf(id, FOUR.slice(0, 2)));
  const pass = async (deps) => { await growSequences({ now: T0, deps }); return noteSequenceStates({ now: T0 }); };
  const fin = createPrAutoFinisher({
    readRunPrAuto: (id) => pa[id] || null,
    setRunPrOutcome: (id, o) => { if (!pa[id] || pa[id].outcome?.final) return false; pa[id].outcome = o; return true; },
    logToRun: () => {}, readState: () => null, addNotification: () => null, changed: () => {},
    withBillTo: (_who, fn) => fn(), accountCheck: async () => ({ ok: true }), pushRemoteUrls: async () => [],
    readRunSequence: (id) => readSeq(id), sequenceOwner,
    setSequencePrUrl: () => true,
    openSequencePr: async (view) => { opened.push(view.id); return { ok: true, url: 'https://github.com/o/r/pull/9' }; },
    noteSequenceStates: () => pass(slow.deps),
  });
  const off = onSequenceEvent((e) => { events.push(e.type); if (e.type === 'ended') void fin.onSequenceEnded(e.id); });
  try {
    // Pass 1: the planning run settles; its pass holds the growth's index read.
    const first = fin.afterSettled({ id: pid, status: 'done', startedBy: 'ana', projectDir: DIR, target: 'project' });
    while (!asked) await new Promise((r) => setImmediate(r));
    // Pass 2 (the scheduler's tick) inside that window: growth is busy, the planning run is settled, nothing ends.
    assert.deepEqual(await pass(quick.deps), { stopped: 0, ended: 0 });
    assert.equal(readSeq(made.id).state, 'working');
    assert.equal(await fin.onSequenceEnded(made.id), null, 'the end step, asked anyway, opens nothing');
    assert.deepEqual([opened, events, quick.reads], [[], [], 0]);
    release();
    await first;
    assert.deepEqual(members(made.id).map((m) => m.position), [1, 2, 3]);
    assert.equal(readSeq(made.id).state, 'waiting');
    assert.deepEqual(opened, []);
    assert.deepEqual(events, []);
    assert.equal(pa[pid].outcome.status, 'waiting');
    assert.equal(pa[pid].outcome.final, false);
  } finally { off(); }
});

// Review cycle 3 M3: with no reader given, the growth's checks read a workflow as the run will use it (its live version
// under workflowTests), never the draft row.
test('workflowTests on: with no reader given, Plan again\'s checks read the live version the run will use', async () => {
  const { planningWorkflowRefusal, growWorkflowRefusal } = await import('../src/core/run-sequence-grow.mjs');
  const { catalogPlanning } = await import('../src/core/ask/catalog.mjs');
  const { withLiveVersion } = await import('./helpers/workflow-live.mjs');
  const { GRAPH_DEFAULT_WORKFLOW } = await import('../src/core/graph/builtin-workflows.mjs');
  const leavesPlans = (tpl) => catalogPlanning().leaves(tpl);
  assert.equal(await planningWorkflowRefusal('wf_plans', { leavesPlans }), null, 'precondition: as shipped it plans');
  assert.equal(await growWorkflowRefusal('wf_build_plan', {}), null, 'precondition: as shipped it builds');
  await withLiveVersion('wf_plans', { live: GRAPH_DEFAULT_WORKFLOW }, async () => {
    assert.match(await planningWorkflowRefusal('wf_plans', { leavesPlans }), /leaves no plan index \(plans\.json\)/);
  });
  await withLiveVersion('wf_build_plan', { live: GRAPH_DEFAULT_WORKFLOW }, async () => {
    assert.match(await growWorkflowRefusal('wf_build_plan', {}), /writes its own plan, so it cannot take one/);
  });
  await withLiveVersion('wf_plans', { draft: GRAPH_DEFAULT_WORKFLOW }, async () => {
    assert.equal(await planningWorkflowRefusal('wf_plans', { leavesPlans }), null, 'a draft mid-edit does not refuse');
  });
});
