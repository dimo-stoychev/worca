// test/api-run-tasks.test.mjs — GET /api/runs/:id/tasks (plan 02 C4, 02-4): the items of a step that runs once per
// item, started or not, read from the run's task list (`listTasks`) and shaped by `taskEntryOf`. The route module alone
// on an Express app, over a seeded store in a temp home; a neutral node id (`n_b`, O6, O7).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { writeDecomposition, updateTaskStatus } from '../src/core/artifacts.mjs';
import { register } from '../ui/routes/runs/run-tasks.mjs';

useTempHome(after);
const projectDir = mkdtempSync(join(tmpdir(), 'worca-cc-runtasks-proj-'));
after(() => rmSync(projectDir, { recursive: true, force: true }));   // only a key source: nothing is written in it

let srv;
let base;
before(async () => {
  const app = express();
  register(app);
  srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }));

const get = async (id) => {
  const res = await fetch(`${base}/api/runs/${encodeURIComponent(id)}/tasks`);
  return { status: res.status, body: await res.json() };
};

test('tasks: every item of the list, started or not', async () => {
  const { id } = await seedPipeline(projectDir, { title: 'Expanding', status: 'running' });
  writeDecomposition(id, [
    { ordinal: 1, tasks: [
      { id: 'p1t1', title: 'Roles and permissions', file: 'tasks/p1-t1.md', nodeId: 'x:n_b:1:p1t1' },
      { id: 'p1t2', title: 'Invites', file: 'tasks/p1-t2.md', nodeId: 'x:n_b:1:p1t2' },
    ] },
    { ordinal: 2, tasks: [
      { id: 'p2t1', title: 'Billing data', file: 'tasks/p2-t1.md', nodeId: 'x:n_b:1:p2t1' },
      { id: 'p2t2', title: 'Billing page', file: 'tasks/p2-t2.md', nodeId: 'x:n_b:1:p2t2' },
    ] },
  ]);
  updateTaskStatus(id, 'p1t1', 'running', new Date().toISOString());
  const { status, body } = await get(id);
  assert.equal(status, 200);
  assert.deepEqual(body, { tasks: [
    { node: 'n_b', id: 'p1t1', title: 'Roles and permissions', phase: 1, status: 'running' },
    { node: 'n_b', id: 'p1t2', title: 'Invites', phase: 1, status: 'pending' },
    { node: 'n_b', id: 'p2t1', title: 'Billing data', phase: 2, status: 'pending' },
    { node: 'n_b', id: 'p2t2', title: 'Billing page', phase: 2, status: 'pending' },
  ] });
});

test('tasks: [] before any step expands', async () => {
  const { id } = await seedPipeline(projectDir, { title: 'Not yet', status: 'running' });
  assert.deepEqual(await get(id), { status: 200, body: { tasks: [] } });
});

test('tasks: 404 for an unknown run, a deleted one and a test try (Δ3)', async () => {
  assert.deepEqual(await get('0badbeef'), { status: 404, body: { error: 'pipeline not found' } });
  const gone = await seedPipeline(projectDir, { title: 'Deleted', status: 'done' });
  writeDecomposition(gone.id, [{ ordinal: 1, tasks: [{ id: 'p1t1', title: 'Kept for Statistics', nodeId: 'x:n_b:1:p1t1' }] }]);
  getDb().prepare('UPDATE pipelines SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), gone.id);
  assert.deepEqual(await get(gone.id), { status: 404, body: { error: 'pipeline not found' } });
  const trial = await seedPipeline(projectDir, { title: 'A workflow test try', status: 'done' });
  getDb().prepare('UPDATE pipelines SET is_test = 1 WHERE id = ?').run(trial.id);
  assert.deepEqual(await get(trial.id), { status: 404, body: { error: 'pipeline not found' } });
});
