// The server's doors take a plan (plan 03 C7, README S13): planAtStart is the run handler's one call, and a ticket's
// stored plan has one form, written only by stagePlanForTicket (a schedule, Run after) or planForTicket (the CLI, a
// sequence member). An immediate start reads the plan and writes nothing until stage(); a fired ticket never reads the
// reference again, only its own copy under a stage folder worca owns.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import { scheduleStageDir } from '../src/core/scheduler.mjs';
import { planRefOf, readRunPlan } from '../src/core/run-plan.mjs';
import { PLAN_FOLDER_TAKEN, planAtStart, planForTicket, stagePlanForTicket } from '../src/core/run-plan-start.mjs';
import { RUN_PLAN_ERRORS as E, planCopyName } from '../src/shared/plan-input.mjs';

useTempHome(after, 'worca-run-plan-start-');

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });

const PLAN = '# Billing page\n\nAdd a billing page to settings. It lists invoices.\n';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const scratch = async (tag) => { const d = await mkdtemp(join(tmpdir(), `worca-run-plan-start-${tag}-`)); dirs.push(d); return d; };
const setRow = (id, sql, ...args) => getDb().prepare(`UPDATE pipelines SET ${sql} WHERE id = ?`).run(...args, id);

const AUTO = { id: 'wf_auto', name: 'Auto', auto: true, nodes: [] };
const DEFAULT = { id: 'wf_default', name: 'Default', nodes: [{ id: 'n_task', kind: 'task', config: {} }] };
const BUILD = { id: 'wf_x', name: 'Build it', nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }] };

/** An ended planning run with `p1t1-plan.md` indexed and two attached files. */
async function planningRun({ status = 'done' } = {}) {
  const dir = gitDir('run-plan-start');
  dirs.push(dir);
  const files = await scratch('extras');
  const extras = [];
  for (const [name, body] of [['notes.md', '# notes\n'], ['shot.png', 'png\n']]) {
    await writeFile(join(files, name), body);
    extras.push(join(files, name));
  }
  const p = await createPipeline(dir, { prompt: 'Plan the billing page', title: 'Planning run', extras });
  setRow(p.id, 'status = ?', status);
  await writeFile(join(p.dir, 'p1t1-plan.md'), PLAN);
  recordArtifact(p.id, 'plan', 'p1t1-plan.md');
  return { ...p, projectDir: dir, key: projectKey(dir) };
}

const targetOf = (run) => ({ noProject: false, projectDir: run.projectDir, projectKey: run.key, workspaceId: null });

test('stagePlanForTicket: a request with a plan comes back with the three internal keys', async () => {
  const run = await planningRun();
  const plan = { artifact: { run: run.id, path: 'p1t1-plan.md' }, files: ['notes.md'] };
  const read = await readRunPlan(plan, { projectDir: run.projectDir, projectKey: run.key });
  const stage = join(await scratch('stage'), 'plan');
  const request = { prompt: 'Build it', plan, internal: { extrasPaths: ['/stage/extras/brief.pdf'], startedBy: 'ana' } };
  const out = await stagePlanForTicket(request, read, stage);

  assert.notEqual(out, request, 'a new object');
  assert.deepEqual(request.internal, { extrasPaths: ['/stage/extras/brief.pdf'], startedBy: 'ana' }, 'the request given is not changed');
  assert.equal(out.prompt, 'Build it');
  assert.deepEqual(out.plan, plan, 'the stored request keeps the reference');
  assert.equal(out.internal.startedBy, 'ana');
  assert.ok(out.internal.planPath.endsWith(join('plan', planCopyName(sha(PLAN)))), out.internal.planPath);
  assert.equal(await readFile(out.internal.planPath, 'utf8'), PLAN);
  assert.deepEqual(out.internal.planRef, planRefOf(read));
  assert.deepEqual(out.internal.extrasPaths, ['/stage/extras/brief.pdf', join(stage, 'notes.md')], "the plan's files after the request's own");
  assert.equal(await readFile(join(stage, 'notes.md'), 'utf8'), '# notes\n');

  const bare = await stagePlanForTicket({ prompt: '' }, read, join(await scratch('stage2'), 'plan'));
  assert.equal(bare.internal.extrasPaths.length, 1, 'internal and its extrasPaths are made when missing');
  assert.equal(typeof bare.internal.planPath, 'string');
});

test('planForTicket: a request with no plan comes back unchanged', async () => {
  const request = { prompt: 'x', internal: { extrasPaths: [] } };
  const out = await planForTicket(request, join(await scratch('none'), 'plan'), { projectDir: null, projectKey: null });
  assert.equal(out.ok, true);
  assert.equal(out.request, request, 'the same object');
});

test('planForTicket: a plan that does not resolve gives { ok: false, error } with the S13 text', async () => {
  const run = await planningRun();
  setRow(run.id, "archived_at = datetime('now')");
  const stage = join(await scratch('arch'), 'plan');
  const out = await planForTicket({ prompt: '', plan: { artifact: { run: run.id, path: 'p1t1-plan.md' } } }, stage,
    { projectDir: run.projectDir, projectKey: run.key });
  assert.deepEqual(out, { ok: false, error: E.archived(run.id) });
  assert.equal(existsSync(stage), false, 'nothing staged');

  const text = { text: PLAN };
  assert.deepEqual(await planForTicket({ plan: text, source: { type: 'plugin', plugin: 'jira', id: 'A-1' } }, stage, {}), { ok: false, error: E.tracker });
  assert.deepEqual(await planForTicket({ plan: text, source: { type: 'markdown', promptText: 'x' } }, stage, {}), { ok: false, error: E.withSource });
  assert.deepEqual(await planForTicket({ plan: { text: 1 } }, stage, {}), { ok: false, error: E.shape });

  const ok = await planForTicket({ prompt: '', plan: text }, stage, { projectDir: run.projectDir, projectKey: run.key });
  assert.equal(ok.ok, true);
  assert.equal(await readFile(ok.request.internal.planPath, 'utf8'), PLAN.trim());
});

test('planAtStart: the order of refusals, and nothing written before stage()', async () => {
  const run = await planningRun();
  const target = targetOf(run);
  const plan = { artifact: { run: run.id, path: 'p1t1-plan.md' }, files: ['notes.md'] };
  const at = (body, more = {}) => planAtStart(body, { runId: 'r-' + Math.random().toString(16).slice(2), target, workflow: AUTO, ...more });

  assert.deepEqual(await at({ prompt: 'x' }), { plan: null }, 'no plan');
  assert.deepEqual(await at({ plan: { text: 'x', file: 'a.md' } }), { refusal: E.shape });
  const plugin = { type: 'plugin', plugin: 'jira', id: 'A-1' };
  assert.deepEqual(await at({ plan, source: plugin }, { workflow: DEFAULT, sched: { repeat: {} } }), { refusal: E.tracker }, 'tracker first');
  assert.deepEqual(await at({ plan, source: { type: 'markdown', promptText: 'x' } }, { workflow: DEFAULT }), { refusal: E.withSource });
  assert.deepEqual(await at({ plan }, { workflow: DEFAULT, sched: { repeat: { rule: {} } } }), { refusal: E.repeat }, 'repeat before the workflow');
  assert.deepEqual(await at({ plan }, { workflow: DEFAULT }), { refusal: E.workflowPlans('Default') });
  assert.deepEqual(await at({ plan }, { target: { noProject: true, projectDir: null, projectKey: null, workspaceId: null } }), { refusal: E.noProject });
  assert.deepEqual(await at({ plan: { file: 'plans/x.md' } }, { target: { noProject: true, projectDir: null, projectKey: null, workspaceId: null } }), { refusal: E.noProject });
  const missing = { artifact: { run: run.id, path: 'nope.md' } };
  assert.deepEqual(await at({ plan: missing }), { refusal: E.notThere(run.id, 'nope.md') }, 'a read refusal is an answer, not a throw');

  const runId = `t${Date.now().toString(16)}`;
  const folder = join(tmpdir(), `orchestrator-extras-${runId}`, 'plan');
  dirs.push(join(tmpdir(), `orchestrator-extras-${runId}`));
  const got = await planAtStart({ plan, title: '' }, { runId, target, workflow: BUILD });
  assert.ok(got.plan, 'a workflow that takes a plan');
  assert.equal(got.plan.title, 'Billing page');
  assert.deepEqual(got.plan.ref, planRefOf(got.plan.read));
  const copy = planCopyName(sha(PLAN));
  assert.deepEqual(got.plan.extras, [join(folder, 'notes.md'), join(folder, copy)], 'the files, then the copy last');
  assert.equal(existsSync(folder), false, 'nothing is written before stage()');
  assert.deepEqual(await got.plan.stage(), {});
  assert.equal(await readFile(join(folder, copy), 'utf8'), PLAN);
  assert.equal(await readFile(join(folder, 'notes.md'), 'utf8'), '# notes\n');
  await got.plan.drop();
  assert.equal(existsSync(folder), false, 'drop() removes the copy');
});

test('planAtStart: an upload named plan in the run folder refuses stage() with the collision text', async () => {
  const run = await planningRun();
  const runId = `u${Date.now().toString(16)}`;
  const parent = join(tmpdir(), `orchestrator-extras-${runId}`);
  dirs.push(parent);
  await mkdir(parent, { recursive: true });
  await writeFile(join(parent, 'plan'), 'an upload');
  const got = await planAtStart({ plan: { text: PLAN } }, { runId, target: targetOf(run), workflow: AUTO });
  assert.deepEqual(await got.plan.stage(), { refusal: PLAN_FOLDER_TAKEN });
  assert.equal(await readFile(join(parent, 'plan'), 'utf8'), 'an upload', 'the upload is left as it was');
});

test("planAtStart: a source file named like the plan's copy is listed once, as the copy", async () => {
  const run = await planningRun();
  const copy = planCopyName(sha(PLAN));
  await writeFile(join(run.dir, 'extras', copy), 'an older copy\n');
  const { recordArtifact: record } = await import('../src/core/artifacts.mjs');
  record(run.id, 'extra', join('extras', copy));
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run(JSON.stringify(['notes.md', 'shot.png', copy]), run.id);
  const runId = `c${Date.now().toString(16)}`;
  dirs.push(join(tmpdir(), `orchestrator-extras-${runId}`));
  const got = await planAtStart({ plan: { artifact: { run: run.id, path: 'p1t1-plan.md' }, files: ['notes.md', copy] } }, { runId, target: targetOf(run), workflow: AUTO });
  assert.ok(got.plan, JSON.stringify(got));
  const folder = join(tmpdir(), `orchestrator-extras-${runId}`, 'plan');
  assert.deepEqual(got.plan.extras, [join(folder, 'notes.md'), join(folder, copy)]);
});

test('planAtStart: a schedule reads the plan now and writes nothing', async () => {
  const run = await planningRun();
  const runId = `s${Date.now().toString(16)}`;
  const got = await planAtStart({ plan: { artifact: { run: run.id, path: 'p1t1-plan.md' } } },
    { runId, sched: { runAtMs: Date.now() + 60_000 }, target: targetOf(run), workflow: AUTO });
  assert.equal(got.plan.read.text, PLAN);
  assert.deepEqual(got.plan.extras, []);
  assert.deepEqual(await got.plan.stage(), {});
  await got.plan.drop();
  assert.equal(existsSync(join(tmpdir(), `orchestrator-extras-${runId}`)), false);
});

test('planAtStart: a fired ticket reads only its copy under its own stage folder', async () => {
  const run = await planningRun();
  const read = await readRunPlan({ artifact: { run: run.id, path: 'p1t1-plan.md' } }, { projectDir: run.projectDir, projectKey: run.key });
  const ticket = { id: `0000aaaa-${Date.now().toString(16).padStart(4, '0').slice(-4)}-4000-8000-000000000001`, runAt: new Date().toISOString() };
  const queued = await stagePlanForTicket({ plan: { artifact: { run: run.id, path: 'p1t1-plan.md' } } }, read, join(scheduleStageDir(ticket.id), 'plan'));
  dirs.push(scheduleStageDir(ticket.id));
  const fire = (stored, workflow = AUTO) => planAtStart(queued, { internal: { ticket }, stored, runId: ticket.id, target: targetOf(run), workflow });

  // The source is rewritten after queuing: the fired ticket never reads it.
  await writeFile(join(run.dir, 'p1t1-plan.md'), '# Rewritten\n');
  const got = await fire(queued.internal);
  assert.equal(got.plan.title, 'Billing page', 'the title of the queued copy');
  assert.deepEqual(got.plan.ref, queued.internal.planRef);
  assert.equal(got.plan.read, null);
  assert.deepEqual(got.plan.extras, [queued.internal.planPath]);
  assert.deepEqual(await got.plan.stage(), {});
  await got.plan.drop();
  assert.ok(existsSync(queued.internal.planPath), "drop() never removes a ticket's copy");

  assert.deepEqual(await fire(queued.internal, DEFAULT), { refusal: E.workflowPlans('Default') });

  // A planPath outside the ticket's stage folder is never trusted, even when it reads.
  const elsewhere = join(await scratch('else'), planCopyName(read.sha256));
  await writeFile(elsewhere, PLAN);
  assert.deepEqual(await fire({ ...queued.internal, planPath: elsewhere }), { refusal: E.copyGone });
  const other = join(scheduleStageDir('0000bbbb-0000-4000-8000-000000000002'), 'plan', planCopyName(read.sha256));
  dirs.push(scheduleStageDir('0000bbbb-0000-4000-8000-000000000002'));
  await mkdir(join(other, '..'), { recursive: true });
  await writeFile(other, PLAN);
  assert.deepEqual(await fire({ ...queued.internal, planPath: other }), { refusal: E.copyGone }, "another ticket's folder");
  assert.deepEqual(await fire({ ...queued.internal, planPath: `${scheduleStageDir(ticket.id)}/../0000bbbb-0000-4000-8000-000000000002/plan/${planCopyName(read.sha256)}` }), { refusal: E.copyGone });
  // Under its own folder, but not the copy its planRef names.
  const renamed = join(scheduleStageDir(ticket.id), 'plan', 'other.md');
  await writeFile(renamed, PLAN);
  assert.deepEqual(await fire({ ...queued.internal, planPath: renamed }), { refusal: E.copyGone });
  // A link in its place, a missing copy, no planRef: lost.
  const linked = join(scheduleStageDir(ticket.id), 'plan', 'linked.md');
  await symlink(elsewhere, linked);
  assert.deepEqual(await fire({ ...queued.internal, planPath: linked }), { refusal: E.copyGone });
  assert.deepEqual(await fire({ ...queued.internal, planRef: null }), { refusal: E.copyGone });
  assert.deepEqual(await fire({}), { refusal: E.copyGone });
  await rm(queued.internal.planPath);
  assert.deepEqual(await fire(queued.internal), { refusal: E.copyGone });
});

test("planAtStart: a run sequence member's fired ticket reads its copy under the sequence's folder; another sequence's folder is refused (04-1a Δ9)", async () => {
  const { createRunSequence, newSequenceId, sequenceFilesDir } = await import('../src/core/run-sequences.mjs');
  const run = await planningRun();
  const plan = { artifact: { run: run.id, path: 'p1t1-plan.md' } };
  const seqOf = () => {
    const id = newSequenceId();
    const members = [1, 2].map((k) => ({ title: `Run ${k}`, request: { projectDir: run.projectDir, prompt: 'x' }, dependsOn: [] }));
    const made = createRunSequence({ id, title: 'Team accounts', projectKey: run.key, projectDir: run.projectDir, sourceBranch: 'main', pr: {}, members });
    dirs.push(sequenceFilesDir(id));
    return made;
  };
  const mine = seqOf();
  const theirs = seqOf();
  const staged = await planForTicket({ plan }, sequenceFilesDir(mine.id, 2), { projectDir: run.projectDir, projectKey: run.key });
  assert.equal(staged.ok, true, JSON.stringify(staged));
  const ticket = { id: mine.members[1].ticketId, runAt: new Date().toISOString() };
  const fire = (stored, t = ticket) => planAtStart(staged.request, { internal: { ticket: t }, stored, runId: t.id, target: targetOf(run), workflow: AUTO });

  const got = await fire(staged.request.internal);
  assert.equal(got.plan?.title, 'Billing page', JSON.stringify(got));
  assert.deepEqual(got.plan.extras, [staged.request.internal.planPath]);
  // The same copy, fired by a ticket of another sequence (or of no sequence): not its folder.
  assert.deepEqual(await fire(staged.request.internal, { id: theirs.members[1].ticketId, runAt: ticket.runAt }), { refusal: E.copyGone });
  assert.deepEqual(await fire(staged.request.internal, { id: '0000cccc-0000-4000-8000-000000000003', runAt: ticket.runAt }), { refusal: E.copyGone });
  // Another member's folder of the same sequence is not this member's either.
  assert.deepEqual(await fire(staged.request.internal, { id: mine.members[0].ticketId, runAt: ticket.runAt }), { refusal: E.copyGone });
});
