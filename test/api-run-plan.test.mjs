// test/api-run-plan.test.mjs — `plan` at the server's doors (plan 03 C7, README S13): POST /api/run, schedules, Run after
// and fired tickets take a plan. The real handler in mock mode over a temp home; an immediate start reads the plan and
// copies it only right before the run is registered (D16), a ticket copies it when queued and fires from that copy.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs, { existsSync, readdirSync, rmSync } from 'node:fs';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { createPipeline, recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { getTicket, scheduleStageDir } from '../src/core/scheduler.mjs';
import { RUN_PLAN_ERRORS as E, planCopyName } from '../src/shared/plan-input.mjs';
import { PLAN_FOLDER_TAKEN } from '../src/core/run-plan-start.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';

useTempHome(after, 'worca-api-run-plan-');
useSandboxHome(after);   // settings.json (the chat's reply to runs) resolves under HOME
const prevMock = process.env.WORCA_MOCK;
const prevFlags = process.env.WORCA_FLAGS;
process.env.WORCA_MOCK = '1';
process.env.WORCA_FLAGS = 'requirements';

const PLAN = '# Billing page\n\nAdd a billing page to settings. It lists invoices.\n';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const COPY = planCopyName(sha(PLAN));
let mod; let runs; let dir; let branch; let n = 0;
const dirs = [];
const started = [];

before(async () => {
  mod = await import('../ui/server.mjs');
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });   // no flag gates the chat's reply to a card's run: off in this HOME
  ({ runs } = mod);
  dir = gitDir('api-run-plan');
  dirs.push(dir);
  branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
});
after(async () => {
  await stopAndSettle(runs, (e) => started.includes(e.id));
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10 });
  if (prevMock === undefined) delete process.env.WORCA_MOCK; else process.env.WORCA_MOCK = prevMock;
  if (prevFlags === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prevFlags;
});

const setRow = (id, sql, ...args) => getDb().prepare(`UPDATE pipelines SET ${sql} WHERE id = ?`).run(...args, id);
const extrasDir = (runId) => join(tmpdir(), `orchestrator-extras-${runId}`);
const nextId = () => `0000${(++n).toString(16).padStart(4, '0')}-${Date.now().toString(16).slice(-4)}-4000-8000-000000000000`;
async function until(fn, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('condition never became true');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** startRunHandler as POST /api/run does, with a known run id. */
async function send(body, { runId = nextId(), req = {} } = {}) {
  let out = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { out = { status: this.statusCode, body: b }; return this; } };
  await mod._testing.startRunHandler({ body: { projectDir: dir, workflowId: 'wf_auto', mock: true, ...body }, headers: {}, _startedBy: 'test', _runId: runId, ...req }, res);
  if (out.status === 200) started.push(out.body.runId || runId);
  return { ...out, runId };
}

/** An ended planning run of the same project, with `p1t1-plan.md` indexed and two attached files. */
async function planningRun({ text = PLAN } = {}) {
  const files = await mkdtemp(join(tmpdir(), 'worca-api-run-plan-x-'));
  dirs.push(files);
  const extras = [];
  for (const [name, body] of [['notes.md', '# notes\n'], ['shot.png', 'png\n']]) {
    await writeFile(join(files, name), body);
    extras.push(join(files, name));
  }
  const p = await createPipeline(dir, { prompt: 'Plan the billing page', title: 'Planning run', extras });
  setRow(p.id, 'status = ?', 'done');
  await writeFile(join(p.dir, 'p1t1-plan.md'), text);
  recordArtifact(p.id, 'plan', 'p1t1-plan.md');
  return p;
}
const artifactPlan = (p, more = {}) => ({ artifact: { run: p.id, path: 'p1t1-plan.md' }, ...more });

/** The started run's own pipeline folder, once createPipeline has copied its extras. */
const pipelineOf = (runId) => until(() => runs.get(runId)?.orch?.pipeline?.dir && runs.get(runId).orch.pipeline);
const planRefRow = (pid) => JSON.parse(getDb().prepare('SELECT plan_ref FROM pipelines WHERE id = ?').get(pid).plan_ref);

/** Run `fn` while every fs.promises.mkdir of a path matching `re` first calls `onHit(path)` once. */
async function onMkdir(re, onHit, fn) {
  const real = fs.promises.mkdir;
  let hit = null;
  fs.promises.mkdir = async function (p, ...rest) {
    if (!hit && re.test(String(p))) { hit = String(p); await onHit(hit); }
    return real.call(this, p, ...rest);
  };
  syncBuiltinESMExports();
  try { return { out: await fn(), hit: () => hit }; } finally { fs.promises.mkdir = real; syncBuiltinESMExports(); }
}

/** A chat card the start names, proposed. */
async function proposedCard() {
  const store = await import('../src/core/ask/store.mjs');
  const thread = store.createThread({});
  const cardId = `card_${Math.random().toString(16).slice(2, 10).padEnd(8, '0')}`;
  store.appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id: cardId, state: 'proposed', card: { title: 'x', brief: 'x' } }] });
  return { store, threadId: thread.id, cardId };
}

test('a plan on Default is refused: "Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.', async () => {
  const r = await send({ plan: { text: PLAN }, workflowId: 'wf_default' });
  assert.equal(r.status, 400);
  assert.equal(r.body.error, '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  assert.equal(r.body.error, E.workflowPlans('Default'));
  const none = await send({});
  assert.equal(none.status, 400, 'no prompt and no plan is still refused');
  assert.match(none.body.error, /prompt or promptMarkdown is required/);
});

test('a plan on wf_auto starts with no prompt; extras hold worca-plan-<sha8>.md; plan_ref names the source run', async () => {
  const src = await planningRun();
  const r = await send({ plan: artifactPlan(src) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const opts = runs.get(r.runId).orch.opts;
  assert.equal(opts.prompt, undefined, 'no request of its own');
  assert.equal(opts.planRef.from, 'run');
  assert.equal(opts.planRef.run, src.id);
  assert.equal(opts.extras.at(-1), join(extrasDir(r.runId), 'plan', COPY), 'the copy is the last extra');
  const p = await pipelineOf(r.runId);
  assert.equal(await readFile(join(p.dir, 'extras', COPY), 'utf8'), PLAN);
  assert.deepEqual(planRefRow(p.id), { from: 'run', run: src.id, path: 'p1t1-plan.md', name: 'p1t1-plan.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN) });
  await until(() => !existsSync(join(extrasDir(r.runId), 'plan')));   // the staged copy goes once the run has its own
});

test("the run's title is the plan's first heading and is kept", async () => {
  const r = await send({ plan: { text: PLAN } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { opts } = runs.get(r.runId).orch;
  assert.equal(opts.title, 'Billing page');
  assert.equal(opts.titleLocked, true, 'no generated title');
  const typed = await send({ plan: { text: PLAN }, title: 'My own' });
  assert.equal(runs.get(typed.runId).orch.opts.title, 'My own', 'a typed title wins');
});

test('a plan with repeat is refused; with a plugin source is refused; with a markdown source is refused', async () => {
  const plan = { text: PLAN };
  const repeat = await send({ plan, repeat: { rule: { freq: 'daily', time: '09:00', tz: 'UTC' } } });
  assert.deepEqual([repeat.status, repeat.body.error], [400, 'A plan is built once. It cannot repeat on a schedule.']);
  const plugin = await send({ plan, source: { type: 'plugin', plugin: 'p', sourceId: 's', taskId: 't' } });
  assert.deepEqual([plugin.status, plugin.body.error], [400, 'A run takes a plan or a tracker task, not both.']);
  const md = await send({ plan, source: { type: 'markdown', promptText: '# x' } });
  assert.deepEqual([md.status, md.body.error], [400, 'A plan goes with prompt or promptMarkdown, not with source.']);
});

test('Run after with a plan stages it at queue time; archiving the source before the ticket fires does not stop it', async () => {
  const src = await planningRun();
  const r = await send({ plan: artifactPlan(src, { files: ['notes.md'] }), after: { kind: 'pipeline', id: src.id } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const ticket = getTicket(r.body.runId, { withRequest: true });
  const { request } = ticket;
  assert.deepEqual(request.plan, artifactPlan(src, { files: ['notes.md'] }), 'the stored request keeps the reference');
  assert.equal(request.internal.planPath, join(scheduleStageDir(ticket.id), 'plan', COPY));
  assert.equal(request.internal.planRef.sha256, sha(PLAN));
  assert.deepEqual(request.internal.extrasPaths, [join(scheduleStageDir(ticket.id), 'plan', 'notes.md')]);
  // Archive the source: its row is archived and its files are gone.
  setRow(src.id, "archived_at = datetime('now')");
  await rm(src.dir, { recursive: true, force: true });
  const fired = await mod._testing.fireTicket(getTicket(ticket.id, { withRequest: true }));
  assert.equal(fired.ok, true, JSON.stringify(fired));
  started.push(ticket.id);
  const p = await pipelineOf(ticket.id);
  assert.equal(await readFile(join(p.dir, 'extras', COPY), 'utf8'), PLAN);
  assert.equal(await readFile(join(p.dir, 'extras', 'notes.md'), 'utf8'), '# notes\n');
  assert.equal(planRefRow(p.id).run, src.id);
  assert.equal(runs.get(ticket.id).orch.opts.title, 'Billing page');
});

test('a fired ticket never reads the reference again: the source file is rewritten after queuing, the run builds the queued copy', async () => {
  const src = await planningRun();
  const r = await send({ plan: artifactPlan(src), scheduledFor: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  await writeFile(join(src.dir, 'p1t1-plan.md'), '# Rewritten\n');
  const fired = await mod._testing.fireTicket(getTicket(r.body.runId, { withRequest: true }));
  assert.equal(fired.ok, true, JSON.stringify(fired));
  started.push(r.body.runId);
  const p = await pipelineOf(r.body.runId);
  assert.equal(planRefRow(p.id).sha256, sha(PLAN), 'the queued sha256 is the one on the new run');
  assert.equal(await readFile(join(p.dir, 'extras', COPY), 'utf8'), PLAN);
});

test('a fired ticket whose staged copy is gone is refused: This scheduled run lost the copy of its plan. Schedule it again.', async () => {
  const src = await planningRun();
  const queue = async () => (await send({ plan: artifactPlan(src), scheduledFor: new Date(Date.now() + 3600_000).toISOString() })).body.runId;
  const fire = async (id) => mod._testing.fireTicket(getTicket(id, { withRequest: true }));

  const lost = await queue();
  await unlink(getTicket(lost, { withRequest: true }).request.internal.planPath);
  const a = await fire(lost);
  assert.equal(a.ok, false);
  assert.equal(a.error, 'This scheduled run lost the copy of its plan. Schedule it again.');
  assert.equal(runs.has(lost), false, 'nothing started');

  // A planPath outside its own stage folder is never trusted, even where a file of the right name reads.
  const forged = await queue();
  const other = await queue();
  const req = getTicket(forged, { withRequest: true }).request;
  const elsewhere = getTicket(other, { withRequest: true }).request.internal.planPath;
  getDb().prepare('UPDATE scheduled_runs SET request = ? WHERE id = ?').run(JSON.stringify({ ...req, internal: { ...req.internal, planPath: elsewhere } }), forged);
  const b = await fire(forged);
  assert.deepEqual([b.ok, b.error], [false, E.copyGone]);
  assert.equal(runs.has(forged), false);
});

test('a card that moves while Schedule stages its plan is refused 409 and the …/plan copy goes with the stage folder', async () => {
  const src = await planningRun();
  const { store, threadId, cardId } = await proposedCard();
  const { out: r, hit } = await onMkdir(/[/\\]scheduled[/\\][^/\\]+[/\\]plan$/, () => {
    store.updateCardBlock(threadId, cardId, { state: 'dismissed' });
  }, () => send({ plan: artifactPlan(src), scheduledFor: new Date(Date.now() + 3600_000).toISOString(), askThreadId: threadId, askCardId: cardId, sourceBranch: branch }));
  assert.ok(hit(), 'the plan was staged');
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error, /no longer proposed \(dismissed\)/);
  assert.equal(existsSync(hit()), false, 'the …/plan copy is gone');
});

test('a start refused after its plan was read leaves nothing under the temp folder', async () => {
  const src = await planningRun();
  const r = await send({ plan: artifactPlan(src, { files: ['notes.md'] }), sourceBranch: 'no-such-branch' });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(existsSync(join(extrasDir(r.runId), 'plan')), false);
});

test('Δ1: the card race after staging drops the copy', async () => {
  const src = await planningRun();
  const { store, threadId, cardId } = await proposedCard();
  const runId = nextId();
  const { out: r, hit } = await onMkdir(new RegExp(`orchestrator-extras-${runId}[/\\\\]plan$`), () => {
    store.updateCardBlock(threadId, cardId, { state: 'dismissed' });
  }, () => send({ plan: artifactPlan(src, { files: ['notes.md'] }), askThreadId: threadId, askCardId: cardId, sourceBranch: branch }, { runId }));
  assert.ok(hit(), 'staged');
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.match(r.body.error, /no longer proposed/);
  await until(() => !existsSync(join(extrasDir(runId), 'plan')));
});

test('Δ1: a test try whose runner refuses the orchestrator drops the copy', async () => {
  const runId = nextId();
  const r = await send({ projectDir: undefined, noProject: true, plan: { text: PLAN } },
    { runId, req: { _workflowTest: { use: 1, onOrch: () => { throw new Error('held elsewhere'); } } } });
  assert.equal(r.status, 500, JSON.stringify(r.body));
  assert.equal(r.body.error, 'held elsewhere');
  await until(() => !existsSync(join(extrasDir(runId), 'plan')));
  assert.equal(runs.has(runId), false);
});

test('M2: a run that ends inside run() before its pipeline exists still drops its staged plan copy', async () => {
  const src = await planningRun();
  const runId = nextId();
  const realSet = runs.set;
  runs.set = function (k, entry) {
    // The broker preflight, an engine check or the MCP gate refusing inside run(), before createPipeline.
    if (k === runId && entry && entry.orch) entry.orch.run = async () => { throw new Error('refused before the pipeline'); };
    return realSet.call(this, k, entry);
  };
  let r;
  try { r = await send({ plan: artifactPlan(src) }, { runId }); } finally { runs.set = realSet; }
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await until(() => runs.get(runId)?.settled);
  assert.equal(runs.get(runId).status, 'error');
  assert.ok(!runs.get(runId).orch.pipeline, 'no pipeline was made');
  await until(() => !existsSync(join(extrasDir(runId), 'plan')));
});

test('a workspace run and a run with no project take a plan', async () => {
  const { createWorkspace } = await import('../src/core/workspaces.mjs');
  const { projectKey } = await import('../src/core/store.mjs');
  const members = [gitDir('api-run-plan-ws-a'), gitDir('api-run-plan-ws-b')];
  dirs.push(...members);
  const ws = await createWorkspace({ name: 'plan ws', projectPaths: members });
  const keyB = projectKey(members[1]);
  fs.mkdirSync(join(members[1], 'plans'));
  await writeFile(join(members[1], 'plans', 'x.md'), PLAN);
  const plan = { file: `${keyB}:plans/x.md` };
  const now = await send({ projectDir: undefined, workspaceId: ws.id, plan });
  assert.equal(now.status, 200, JSON.stringify(now.body));
  assert.deepEqual(runs.get(now.runId).orch.opts.planRef, { from: 'file', path: plan.file, name: 'x.md', bytes: Buffer.byteLength(PLAN), sha256: sha(PLAN) });
  const later = await send({ projectDir: undefined, workspaceId: ws.id, plan, scheduledFor: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(later.status, 202, JSON.stringify(later.body));
  const { internal } = getTicket(later.body.runId, { withRequest: true }).request;
  assert.equal(await readFile(internal.planPath, 'utf8'), PLAN, 'a workspace schedule stages the plan too');
  const other = await send({ projectDir: undefined, workspaceId: ws.id, plan: { file: 'nope:plans/x.md' } });
  assert.deepEqual([other.status, other.body.error], [400, 'nope is not a project of this workspace.']);

  const bare = await send({ projectDir: undefined, noProject: true, plan: { text: PLAN } });
  assert.equal(bare.status, 200, JSON.stringify(bare.body));
  assert.equal(runs.get(bare.runId).orch.opts.planRef.from, 'text');
  const file = await send({ projectDir: undefined, noProject: true, plan: { file: 'plans/x.md' } });
  assert.deepEqual([file.status, file.body.error], [400, 'A run with no project takes a plan as text only.']);
});

test("files: the named attached files of the source run reach the new run; an unknown name is refused", async () => {
  const src = await planningRun();
  const r = await send({ plan: artifactPlan(src, { files: ['notes.md'] }) });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = await pipelineOf(r.runId);
  assert.equal(await readFile(join(p.dir, 'extras', 'notes.md'), 'utf8'), '# notes\n');
  assert.equal(existsSync(join(p.dir, 'extras', 'shot.png')), false, 'only the named files');
  const bad = await send({ plan: artifactPlan(src, { files: ['nope.md'] }) });
  assert.deepEqual([bad.status, bad.body.error], [400, `Run ${src.id} has no attached file "nope.md".`]);
});

test('an upload named like the copy never replaces the plan; an upload named plan is refused', async () => {
  const other = Buffer.from('not the plan\n').toString('base64');
  const textCopy = planCopyName(sha(PLAN.trim()));   // a text plan is trimmed before it is hashed
  const r = await send({ plan: { text: PLAN }, extras: [{ name: textCopy, dataBase64: other }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = await pipelineOf(r.runId);
  assert.equal(await readFile(join(p.dir, 'extras', textCopy), 'utf8'), PLAN.trim(), "the run's copy has the plan's bytes");

  const runId = nextId();
  const taken = await send({ plan: { text: PLAN }, extras: [{ name: 'plan', dataBase64: other }] }, { runId });
  assert.deepEqual([taken.status, taken.body.error], [400, PLAN_FOLDER_TAKEN]);
  assert.equal(runs.has(runId), false);
  assert.deepEqual(readdirSync(extrasDir(runId)), ['plan'], 'the upload is left; no copy was written');
  rmSync(extrasDir(runId), { recursive: true, force: true });
});

test("with requirements attached, a plan keeps the requirements' text in the request", async () => {
  const { emptySpec } = await import('../src/core/requirements/spec.mjs');
  const { createFeature, createStart } = await import('../src/core/requirements/store.mjs');
  const { addProject } = await import('../src/core/projects.mjs');
  const key = (await addProject({ name: 'plan-reqs', path: dir })).find((x) => x.name === 'plan-reqs').key;
  const spec = { ...emptySpec(), goal: { text: 'G', measure: '' }, criteria: [{ id: 'R-po-1', text: 'alpha criterion' }] };
  const f = createFeature({ scopeType: 'project', scopeKey: key, title: 'Invoices', description: 'd' });
  createStart({ featureSeq: f.seq, version: 1, runId: `old-run-${f.seq}`, spec, title: 'Invoices', ready: true });
  const r = await send({ plan: { text: PLAN }, requirements: [{ seq: f.seq }] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const { opts } = runs.get(r.runId).orch;
  assert.match(String(opts.prompt), /alpha criterion/, "the requirements' text stays the request");
  assert.equal(opts.planRef.from, 'text');
});

test("an upload named like one of the plan's attached files is renamed, not replaced by it (start and schedule)", async () => {
  const src = await planningRun();
  const up = [{ name: 'notes.md', dataBase64: Buffer.from('mine').toString('base64') }];
  const r = await send({ plan: artifactPlan(src, { files: ['notes.md'] }), extras: up });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const p = await pipelineOf(r.runId);
  assert.equal(await readFile(join(p.dir, 'extras', 'notes.md'), 'utf8'), '# notes\n', "the plan's file keeps its name");
  assert.equal(await readFile(join(p.dir, 'extras', 'notes-2.md'), 'utf8'), 'mine', 'the upload is kept under a distinct name');
  const s = await send({ plan: artifactPlan(src, { files: ['notes.md'] }), extras: up, scheduledFor: new Date(Date.now() + 3600_000).toISOString() });
  assert.equal(s.status, 202, JSON.stringify(s.body));
  const paths = getTicket(s.body.runId, { withRequest: true }).request.internal.extrasPaths.map((x) => x.split('/').slice(-2).join('/'));
  assert.deepEqual(paths, ['extras/notes-2.md', 'plan/notes.md']);
});
