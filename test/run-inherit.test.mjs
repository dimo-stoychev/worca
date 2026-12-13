// A run worca starts from an earlier run keeps what the person gave that run: its attached files and its run choices
// (src/core/run-inherit.mjs), while the workflow it ran on still exists. A mockup attached to run 1 must reach runs 2..N.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { link, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createPipeline } from '../src/core/artifacts.mjs';
import { inheritedSetup, inheritFromRun, stagedFilesOf, stageInheritedFiles, copyRunFiles, INHERITED_SETUP_KEYS, runFileNames, stageRunFiles } from '../src/core/run-inherit.mjs';
import { scheduleStageDir } from '../src/core/scheduler.mjs';
import { getDb } from '../src/core/db.mjs';
import { runBodyFromCard } from '../src/core/chat/card-render.mjs';
import { applyRunChanges } from '../src/core/run-changes.mjs';
import { writeGraphWorkflow, GRAPH_DEFAULT_WORKFLOW } from '../src/core/workflows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after, 'worca-run-inherit-');

/** The saved workflow the recorded setups name: a round takes over a workflow only while it still exists. */
const savedWorkflow = (id, name) => writeGraphWorkflow({ id, name, nodes: GRAPH_DEFAULT_WORKFLOW.nodes, wires: GRAPH_DEFAULT_WORKFLOW.wires });
before(() => savedWorkflow('wf_custom', 'Custom'));

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });

// The per-agent picks the person made, as the run's manifest records them (orchestrator: manifest.runOverlay).
const PICKED = { nodes: { implement: { model: 'gpt-5', effort: 'high' } } };
const setManifest = (id, extra) => getDb().prepare('UPDATE pipelines SET stepper = ? WHERE id = ?').run(JSON.stringify({ graph: { nodes: [] }, ...extra }), id);
const setPicked = (id, runOverlay) => setManifest(id, { runOverlay });
const runDirOf = (p) => p.dir;   // createPipeline's run folder
/** A file outside the run folder its agent could not read, and links to it put in the run's extras folder. */
async function plantLinks(runDir) {
  const scratch = tmpDir('worca-run-inherit-secret-');
  dirs.push(scratch);
  const secret = join(scratch, 'secret.txt');
  await writeFile(secret, 'not for the agent\n');
  await symlink(secret, join(runDir, 'extras', 'linked.txt'));
  await link(secret, join(runDir, 'extras', 'hard.txt'));
  return secret;
}

const SETUP = {
  workflowId: 'wf_custom', engine: 'codex', guardrailsId: 'normal', mcpOptOut: ['figma'], mock: true, nightMode: true,
  humanInLoop: false, sourceBranch: 'main', tags: ['t1'], pr: { open: 'draft' },
  // run_setup's overlay is the full snapshot: a model for every agent, the defaults of the day included.
  overlay: { nodes: { implement: { model: 'gpt-5', effort: 'high' }, review: { model: 'opus', effort: '' }, gone: { model: 'old-model', effort: '' } } },
};

async function runWithFiles(setup = SETUP) {
  const projectDir = gitDir('run-inherit');
  const scratch = tmpDir('worca-run-inherit-files-');
  dirs.push(projectDir, scratch);
  const mockup = join(scratch, 'mockup.html');
  await writeFile(mockup, '<h1>mockup</h1>\n');
  return createPipeline(projectDir, { prompt: 'Build it like the mockup', title: 'Run 1', extras: [mockup], runSetup: JSON.stringify(setup) });
}

test('inheritedSetup keeps how the run runs, never its task, target, branch, guardrails, tags or PR', async () => {
  const p = await runWithFiles();
  setPicked(p.id, PICKED);
  assert.deepEqual(inheritedSetup(p.id), { engine: 'codex', mock: true, nightMode: true, mcpOptOut: ['figma'], humanInLoop: false });
  assert.deepEqual(Object.keys(inheritedSetup(p.id)).sort(), [...INHERITED_SETUP_KEYS].sort());
  // With the workflow: the picks the person made go along (they name that workflow's nodes), never the full snapshot.
  const w = inheritedSetup(p.id, { workflow: true });
  assert.equal(w.workflowId, 'wf_custom');
  assert.deepEqual(w.overlay, PICKED);
});

test('a run whose person picked no agent models passes on no picks, even with a full snapshot in its setup', async () => {
  const p = await runWithFiles();
  const w = inheritedSetup(p.id, { workflow: true });
  assert.equal(w.workflowId, 'wf_custom');
  assert.equal(w.overlay, undefined);
});

/** A folder worca owns, for copies of a run's files. */
async function stageDest() {
  const dest = tmpDir('worca-run-inherit-stage-');
  dirs.push(dest);
  return join(dest, 'extras');
}

// Findings 1 and 2: later runs read copies worca made, not the origin's extras folder by a stored path.
test('copyRunFiles: copies outlive the run folder; a link, a hard link or a name outside extras is never copied', async () => {
  const p = await runWithFiles();
  const runDir = runDirOf(p);
  await plantLinks(runDir);
  const dest = await stageDest();
  const staged = await copyRunFiles(runDir, ['mockup.html', 'linked.txt', 'hard.txt', 'missing.txt', '../escape.txt'], dest);
  assert.deepEqual(staged, [join(dest, 'mockup.html')]);
  assert.ok(!staged[0].startsWith(runDir), 'staged outside the run folder');
  await rm(runDir, { recursive: true, force: true });   // Archive removes the run folder
  assert.equal(await readFile(staged[0], 'utf8'), '<h1>mockup</h1>\n');
});

test("copyRunFiles: an extras folder swapped for the agent's own, holding a link, gives nothing", async () => {
  const p = await runWithFiles();
  const runDir = runDirOf(p);
  const { rename, mkdir } = await import('node:fs/promises');
  await rename(join(runDir, 'extras'), join(runDir, 'extras-moved'));
  await mkdir(join(runDir, 'extras'));
  const scratch = tmpDir('worca-run-inherit-secret-');
  dirs.push(scratch);
  await writeFile(join(scratch, 'secret.txt'), 'secret\n');
  await symlink(join(scratch, 'secret.txt'), join(runDir, 'extras', 'mockup.html'));
  assert.deepEqual(await copyRunFiles(runDir, ['mockup.html'], await stageDest()), []);
  await rm(join(runDir, 'extras'), { recursive: true });
  await symlink(scratch, join(runDir, 'extras'));   // the folder itself a link
  await writeFile(join(scratch, 'mockup.html'), 'outside\n');
  assert.deepEqual(await copyRunFiles(runDir, ['mockup.html'], await stageDest()), []);
});

test("a run started from a run gets copies worca owns, never the origin's files; a link put there is left out, the rest still goes", async () => {
  const p = await runWithFiles();
  const runDir = runDirOf(p);
  await plantLinks(runDir);
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run(JSON.stringify(['mockup.html', 'linked.txt', 'hard.txt']), p.id);
  const got = await inheritFromRun({ prompt: 'fix' }, p.id);
  assert.equal(got.extrasPaths.length, 1, 'only the regular file: a Watch PR fix run is never refused over the others');
  assert.ok(got.extrasPaths[0].startsWith(scheduleStageDir('')), got.extrasPaths[0]);
  assert.equal(await readFile(got.extrasPaths[0], 'utf8'), '<h1>mockup</h1>\n');
  await got.drop();
  assert.equal(existsSync(got.extrasPaths[0]), false, 'dropped once the new run has its own copy');
  assert.deepEqual((await stageInheritedFiles('ffffffff')).paths, []);
});

test("a workflow that no longer exists is never taken over, nor its picks; no recorded setup or no run gives nothing", async () => {
  const p = await runWithFiles({ ...SETUP, workflowId: 'wf_shape_slice_req' });
  setPicked(p.id, PICKED);
  const got = await inheritFromRun({ prompt: 'x' }, p.id, { workflow: true });
  assert.equal(got.body.workflowId, undefined, 'a round of an old Shaper run starts on the default workflow');
  assert.equal(got.body.overlay, undefined, 'the picks never go without their workflow');
  assert.equal(got.body.engine, 'codex', 'the rest of the setup still goes');
  await got.drop();
  assert.deepEqual(inheritedSetup('ffffffff'), {});
  assert.deepEqual((await stageInheritedFiles('ffffffff')).paths, []);
  assert.deepEqual((await stageInheritedFiles(null)).paths, []);
});

test('a workflow that still exists is taken over: a built-in or a saved row, a Shape-named one too', async () => {
  await savedWorkflow('wf_shape', 'Shape');   // the name is free again: a person's own workflow
  for (const id of ['wf_shape', 'wf_lean_build']) {
    const p = await runWithFiles({ ...SETUP, workflowId: id });
    const got = await inheritFromRun({ prompt: 'x' }, p.id, { workflow: true });
    assert.equal(got.body.workflowId, id, `a round of a run on ${id} keeps its workflow`);
    await got.drop();
  }
});

test("inheritFromRun: the body's own fields win, a named workflow stays, and the attached files come along", async () => {
  const p = await runWithFiles();
  const got = await inheritFromRun({ prompt: 'fix', engine: 'claude', mock: false }, p.id, { workflow: true });
  assert.equal(got.body.engine, 'claude');
  assert.equal(got.body.mock, false);
  assert.equal(got.body.workflowId, 'wf_custom');
  assert.deepEqual(got.body.mcpOptOut, ['figma']);
  assert.equal(got.extrasPaths.length, 1);
  assert.equal(await readFile(got.extrasPaths[0], 'utf8'), '<h1>mockup</h1>\n');
  assert.deepEqual(stagedFilesOf(got.extrasPaths).map((f) => f.name), ['mockup.html']);
  const named = await inheritFromRun({ prompt: 'fix', workflowId: 'wf_pr_fix' }, p.id, { workflow: true });
  assert.equal(named.body.workflowId, 'wf_pr_fix');
  assert.equal(named.body.overlay, undefined);
  // Plan 08: an old `shape` key is not read: the body inherits the workflow as a plain one does.
  const shaped = await inheritFromRun({ prompt: 'fix', shape: { slices: 'off' } }, p.id, { workflow: true });
  assert.equal(shaped.body.workflowId, 'wf_custom');
  const none = await inheritFromRun({ prompt: 'x' }, null);
  assert.deepEqual([none.body, none.extrasPaths], [{ prompt: 'x' }, []]);
});

test("Start from a chat platform sends the card's Pull request when done pick, as the browser's Start does", () => {
  const card = { brief: 'b', workflowId: 'wf_default', guardrailsId: 'normal', projectKey: 'k', pr: { open: 'draft', slices: 'each' } };
  const body = runBodyFromCard(card, { projectDirOf: () => '/p', threadId: 't', cardId: 'c' });
  assert.deepEqual(body.pr, { open: 'draft' }, 'plan 08: an old slices mode is not sent');
  const none = runBodyFromCard({ ...card, pr: undefined }, { projectDirOf: () => '/p', threadId: 't', cardId: 'c' });
  assert.equal(none.pr, undefined, 'no pick: the setting decides');
});

test("Ask for changes: a round starts on the changed run's engine, mock, MCP opt-outs, workflow and files; the card's fields win", async () => {
  const p = await runWithFiles();
  const seen = [];
  const deps = { inherit: inheritFromRun, nextRound: () => 2, startRun: async (body, extra) => { seen.push({ body, extra }); return { status: 200, body: { runId: 'r2' } }; } };
  const card = { type: 'changes', text: 'make the header match', landing: { kind: 'round', target: { roundOf: p.id, round: 2 } },
    run: { prompt: 'make the header match', projectDir: '/p', sourceBranch: 'feat/a', sameAsSource: true, guardrailsId: 'strict' } };
  const r = await applyRunChanges(card, deps);
  assert.equal(r.ok, true);
  const { body, extra } = seen[0];
  assert.equal(body.engine, 'codex');
  assert.equal(body.mock, true, 'a mock run is never changed by a real one');
  assert.equal(body.workflowId, 'wf_custom');
  assert.deepEqual(body.mcpOptOut, ['figma']);
  assert.equal(body.guardrailsId, 'strict');
  assert.equal(extra._roundOf.pipelineId, p.id);
  assert.equal(extra._extrasPaths.length, 1);
  // Without the reader (an older caller) the card's body goes as it is.
  seen.length = 0;
  await applyRunChanges(card, { ...deps, inherit: undefined });
  assert.deepEqual(seen[0].body, card.run);
});

// Finding 3: the person's OK to run an engine that cannot enforce the guardrails goes with that engine and guardrail set.
test("a run started from a run keeps the origin's consent to an unguarded engine, only on its engine and guardrails", async () => {
  const p = await runWithFiles();
  assert.equal((await inheritFromRun({ prompt: 'x' }, p.id)).body.allowUnguardedEngine, undefined, 'no consent recorded: none given');
  setManifest(p.id, { allowUnguardedEngine: true });
  assert.equal((await inheritFromRun({ prompt: 'x' }, p.id)).body.allowUnguardedEngine, true);
  assert.equal((await inheritFromRun({ prompt: 'x', guardrailsId: 'normal' }, p.id)).body.allowUnguardedEngine, true, 'the same guardrail set');
  assert.equal((await inheritFromRun({ prompt: 'x', engine: 'gemini' }, p.id)).body.allowUnguardedEngine, undefined, 'another engine');
  assert.equal((await inheritFromRun({ prompt: 'x', guardrailsId: 'strict' }, p.id)).body.allowUnguardedEngine, undefined, 'stricter rules');
  assert.equal((await inheritFromRun({ prompt: 'x', allowUnguardedEngine: false }, p.id)).body.allowUnguardedEngine, false, "the body's own word wins");
  const seen = [];
  const card = { type: 'changes', text: 'tweak', landing: { kind: 'round', target: { roundOf: p.id, round: 2 } }, run: { prompt: 'tweak', projectDir: '/p' } };
  await applyRunChanges(card, { inherit: inheritFromRun, nextRound: () => 2, startRun: async (body) => { seen.push(body); return { status: 200, body: { runId: 'r2' } }; } });
  assert.deepEqual([seen[0].engine, seen[0].allowUnguardedEngine], ['codex', true], 'the round starts on the engine, with the OK');
});

test("a refused round drops the copies of the origin's files at once", async () => {
  const p = await runWithFiles();
  let handed = null;
  const card = { type: 'changes', text: 'tweak', landing: { kind: 'round', target: { roundOf: p.id, round: 2 } }, run: { prompt: 'tweak', projectDir: '/p' } };
  const r = await applyRunChanges(card, { inherit: inheritFromRun, nextRound: () => 2,
    startRun: async (_b, extra) => { handed = extra; return { status: 409, body: { error: 'refused', code: 'engine-refused' } }; } });
  assert.equal(r.ok, false);
  assert.equal(typeof handed._dropOnceCopied, 'function');
  assert.equal(existsSync(handed._extrasPaths[0]), false);
});

// Plan 03 C3: a file of one run reaches another run by name (O12: some of one run's files go with one plan).
async function runWithThreeFiles() {
  const projectDir = gitDir('run-inherit');
  const scratch = tmpDir('worca-run-inherit-files-');
  dirs.push(projectDir, scratch);
  const files = [];
  for (const [name, body] of [['a.fig', 'fig\n'], ['b.md', '# b\n'], ['c.png', 'png\n']]) {
    const f = join(scratch, name);
    await writeFile(f, body);
    files.push(f);
  }
  return createPipeline(projectDir, { prompt: 'Plan the billing page', title: 'Planning run', extras: files });
}

test('stageRunFiles: copies only the names asked for; an unknown or linked name is in missing', async () => {
  const p = await runWithThreeFiles();
  const dest = tmpDir('worca-run-inherit-dest-');
  dirs.push(dest);
  const got = await stageRunFiles(p.id, ['a.fig', 'z.md'], dest);
  assert.deepEqual(got, { paths: [join(dest, 'a.fig')], missing: ['z.md'] });
  assert.equal(await readFile(join(dest, 'a.fig'), 'utf8'), 'fig\n');
  assert.equal(existsSync(join(dest, 'b.md')), false, 'a name not asked for is not copied');
  assert.equal(existsSync(join(dest, 'c.png')), false, 'a name not asked for is not copied');
  // A link or a hard link put in the run's extras folder, even under a name the run lists, is never copied.
  await plantLinks(runDirOf(p));
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run(JSON.stringify(['a.fig', 'b.md', 'c.png', 'linked.txt', 'hard.txt']), p.id);
  const dest2 = join(dest, 'second');
  assert.deepEqual(await stageRunFiles(p.id, ['linked.txt', 'b.md', 'hard.txt'], dest2),
    { paths: [join(dest2, 'b.md')], missing: ['linked.txt', 'hard.txt'] });
  assert.equal(existsSync(join(dest2, 'linked.txt')), false);
  assert.equal(existsSync(join(dest2, 'hard.txt')), false);
  // A file on disk in extras/ that the run never listed is not one of its files.
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run(JSON.stringify(['a.fig']), p.id);
  assert.deepEqual(await stageRunFiles(p.id, ['b.md'], join(dest, 'third')), { paths: [], missing: ['b.md'] });
  // No run, a deleted run, a bad id or bad names: everything asked for is missing; it never throws.
  assert.deepEqual(await stageRunFiles('ffffffff', ['a.fig'], dest), { paths: [], missing: ['a.fig'] });
  assert.deepEqual(await stageRunFiles(null, ['a.fig'], dest), { paths: [], missing: ['a.fig'] });
  assert.deepEqual(await stageRunFiles(p.id, null, dest), { paths: [], missing: [] });
  assert.deepEqual(await stageRunFiles(p.id, ['../a.fig'], join(dest, 'fourth')), { paths: [], missing: ['../a.fig'] });
  getDb().prepare('UPDATE pipelines SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), p.id);
  assert.deepEqual(await stageRunFiles(p.id, ['a.fig'], join(dest, 'fifth')), { paths: [], missing: ['a.fig'] });
  assert.equal(existsSync(join(dest, 'fifth')), false);
});

test('runFileNames: extras_names first, else the extra rows', async () => {
  const p = await runWithThreeFiles();
  const row = () => getDb().prepare('SELECT * FROM pipelines WHERE id = ?').get(p.id);
  assert.deepEqual((await runFileNames(row())).sort(), ['a.fig', 'b.md', 'c.png']);
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run(JSON.stringify(['b.md', '', 7]), p.id);
  assert.deepEqual(await runFileNames(row()), ['b.md'], 'the kept list wins, and only its names');
  getDb().prepare('UPDATE pipelines SET extras_names = NULL WHERE id = ?').run(p.id);
  assert.deepEqual((await runFileNames(row())).sort(), ['a.fig', 'b.md', 'c.png'], 'a run from before the column: its extra rows');
  getDb().prepare('UPDATE pipelines SET extras_names = ? WHERE id = ?').run('not json', p.id);
  assert.deepEqual((await runFileNames(row())).sort(), ['a.fig', 'b.md', 'c.png'], 'a broken list: its extra rows');
});
