// Plan 03 C4 / C2 (03-1b): a run given a plan keeps it in its record. `pipelines.plan_ref` names the plan, the copy in
// `extras/` is indexed as kind `plan` (not `extra`), `rowToState` hands it back with the source run's title, archive
// removes the copy with the run folder (never a store `plans/` file of the same name), and `readPlanCopy` finds the
// copy among the run's attached files.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, rmdir, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createPipeline, readPipelineStateById, readPipelineForResume } from '../src/core/artifacts.mjs';
import { archivePipeline } from '../src/core/pipeline-delete.mjs';
import { projectKey, projectStorePath } from '../src/core/store.mjs';
import { getDb } from '../src/core/db.mjs';
import { readPlanCopy } from '../src/core/run-plan.mjs';
import { planCopyName } from '../src/shared/plan-input.mjs';

useTempHome(after, 'worca-run-plan-record-');

const dirs = [];
after(async () => { for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 10 }); });

const SHA = 'ab12cd34' + '0'.repeat(56);
const COPY = planCopyName(SHA);   // worca-plan-ab12cd34.md
const PLAN = '# Billing page\n\n1. Add the route.\n';
const kinds = (id) => getDb().prepare('SELECT kind, rel_path FROM artifacts WHERE pipeline_id = ? ORDER BY rel_path').all(id).map((r) => ({ ...r }));

/** A project, and a staged plan copy plus one other attached file, as the doors stage them (C2 stageRunPlan). */
async function staged() {
  const projectDir = gitDir('run-plan-record');
  const scratch = await mkdtemp(join(tmpdir(), 'worca-run-plan-record-stage-'));
  dirs.push(projectDir, scratch);
  await writeFile(join(scratch, COPY), PLAN);
  await writeFile(join(scratch, 'spec.md'), 'the spec\n');
  return { projectDir, extras: [join(scratch, COPY), join(scratch, 'spec.md')] };
}

test('createPipeline with planRef: plan_ref written, the copy indexed as plan (not extra), extras_names keeps its name', async () => {
  const { projectDir, extras } = await staged();
  const ref = { from: 'text', name: 'plan.md', bytes: PLAN.length, sha256: SHA };
  const p = await createPipeline(projectDir, { prompt: '', title: 'Billing page', extras, planRef: ref });
  assert.deepEqual(p.planRef, ref, 'createPipeline returns the planRef');
  assert.equal(p.promptText, '');
  const row = getDb().prepare('SELECT plan_ref, extras_names FROM pipelines WHERE id = ?').get(p.id);
  assert.deepEqual(JSON.parse(row.plan_ref), ref);
  assert.deepEqual(JSON.parse(row.extras_names).sort(), ['spec.md', COPY]);
  assert.deepEqual(kinds(p.id), [
    { kind: 'extra', rel_path: 'extras/spec.md' },
    { kind: 'plan', rel_path: `extras/${COPY}` },
    { kind: 'prompt', rel_path: 'prompt.md' },
  ]);
  assert.equal(await readFile(join(p.dir, 'extras', COPY), 'utf8'), PLAN);

  const plain = await createPipeline(projectDir, { prompt: 'no plan here', extras: [extras[1]] });
  assert.equal(plain.planRef, null);
  assert.equal(getDb().prepare('SELECT plan_ref FROM pipelines WHERE id = ?').get(plain.id).plan_ref, null);
  assert.deepEqual(kinds(plain.id).map((r) => r.kind), ['extra', 'prompt']);
  const named = await createPipeline(projectDir, { prompt: 'a file named like a copy, with no plan', extras: [extras[0]] });
  assert.deepEqual(kinds(named.id).map((r) => r.kind), ['extra', 'prompt'], 'only a run with planRef indexes its copy as plan');
});

test('rowToState carries planRef and the source run\'s title; a deleted source reads exists: false', async () => {
  const { projectDir, extras } = await staged();
  const source = await createPipeline(projectDir, { prompt: 'Plan the billing page', title: 'Source run' });
  const ref = { from: 'run', run: source.id, path: 'p1t1-plan.md', name: 'p1t1-plan.md', bytes: PLAN.length, sha256: SHA };
  const p = await createPipeline(projectDir, { prompt: '', title: 'Billing page', extras: [extras[0]], planRef: ref });
  assert.deepEqual(readPipelineStateById(p.id).planRef,
    { ...ref, source: { id: source.id, key: projectKey(projectDir), title: 'Source run', exists: true } });
  assert.deepEqual(readPipelineForResume(p.id).state.planRef.sha256, SHA, 'resume reads it through rowToState');
  getDb().prepare('UPDATE pipelines SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), source.id);
  assert.deepEqual(readPipelineStateById(p.id).planRef.source, { id: source.id, key: null, title: null, exists: false });

  const textRef = { from: 'text', name: 'plan.md', bytes: 4, sha256: SHA };
  const t = await createPipeline(projectDir, { prompt: '', extras: [extras[0]], planRef: textRef });
  assert.deepEqual(readPipelineStateById(t.id).planRef, textRef, 'a text plan has no source');
  const none = await createPipeline(projectDir, { prompt: 'x' });
  assert.equal(readPipelineStateById(none.id).planRef, undefined);
  getDb().prepare('UPDATE pipelines SET plan_ref = ? WHERE id = ?').run('{"from":"nope"}', none.id);
  assert.equal(readPipelineStateById(none.id).planRef, undefined, 'an unreadable plan_ref reads as none');
});

test('archiving a run with a plan removes its copy with the run folder and never touches <store>/plans/<name>', async () => {
  const { projectDir, extras } = await staged();
  const p = await createPipeline(projectDir, { prompt: '', extras, planRef: { from: 'text', name: 'plan.md', bytes: 4, sha256: SHA } });
  getDb().prepare("UPDATE pipelines SET status = 'done' WHERE id = ?").run(p.id);
  const key = projectKey(projectDir);
  const storePlan = join(projectStorePath(key), 'plans', COPY);
  await mkdir(join(projectStorePath(key), 'plans'), { recursive: true });
  await writeFile(storePlan, 'a store plan of the same name\n');
  assert.ok(existsSync(join(p.dir, 'extras', COPY)));
  const res = await archivePipeline({ key, id: p.id });
  assert.equal(res.ok, true);
  assert.equal(existsSync(join(p.dir, 'extras', COPY)), false, 'the copy went with the run folder');
  assert.equal(await readFile(storePlan, 'utf8'), 'a store plan of the same name\n');
  assert.ok(getDb().prepare('SELECT plan_ref FROM pipelines WHERE id = ?').get(p.id).plan_ref, 'archive keeps plan_ref');
});

test('readPlanCopy: finds the copy among the extras by its name; a missing copy is an error naming it', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'worca-run-plan-record-copy-'));
  dirs.push(scratch);
  const extras = [{ name: 'spec.md', path: join(scratch, 'spec.md') }, { name: COPY, path: join(scratch, COPY) }];
  await writeFile(extras[0].path, 'the spec\n');
  await writeFile(extras[1].path, PLAN);
  const planRef = { from: 'text', name: 'plan.md', bytes: PLAN.length, sha256: SHA };
  assert.deepEqual(await readPlanCopy({ planRef }, extras), { text: PLAN, name: COPY, path: extras[1].path });
  assert.equal(await readPlanCopy({ planRef: null }, extras), null, 'no planRef: no plan');
  assert.equal(await readPlanCopy(null, extras), null);
  const missing = `The copy of this run's plan is missing: extras/${COPY}.`;
  await assert.rejects(readPlanCopy({ planRef }, [extras[0]]), { message: missing }, 'not among the extras');
  await rm(extras[1].path);
  await assert.rejects(readPlanCopy({ planRef }, extras), { message: missing }, 'listed, but gone from disk');
  await mkdir(extras[1].path);
  await assert.rejects(readPlanCopy({ planRef }, extras), { message: missing }, 'not a regular file');
  // The run folder is agent-writable: a link planted at the copy's name is no copy, and its target is never read.
  await rmdir(extras[1].path);
  const secret = join(scratch, 'secret.txt');
  await writeFile(secret, '# not for the agent\n');
  await symlink(secret, extras[1].path);
  await assert.rejects(readPlanCopy({ planRef }, extras), { message: missing }, 'a link at the copy\'s name');
});
