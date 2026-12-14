// test/artifacts-record.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { recordArtifact } from '../src/core/artifacts.mjs';
import { getDb } from '../src/core/db.mjs';
import { addV60Shaper } from './helpers/upgrade-snapshot.mjs';

useTempHome(after);

test('recordArtifact stamps attribution on the first insert', async () => {
  const { id } = await seedPipeline(process.cwd(), { title: 'A', status: 'done' });
  recordArtifact(id, 'plan', 'plans/plan.md', { stepKey: 'exec-1', nodeId: 'planner', cycle: 0 });
  const row = getDb().prepare(
    'SELECT step_key, node_id, cycle, created_at FROM artifacts WHERE pipeline_id=? AND kind=? AND rel_path=?',
  ).get(id, 'plan', 'plans/plan.md');
  assert.equal(row.step_key, 'exec-1');
  assert.equal(row.node_id, 'planner');
  assert.equal(row.cycle, 0);
  assert.ok(row.created_at, 'created_at is stamped');
});

// One row per FILE, attributed to whoever LAST wrote it. A fix loop rewrites the
// same paths every cycle — deck-manifest.md, deck/deck.html, and shots/sNN.png,
// which the audit deletes and recreates — so first-write-wins left a three-cycle
// run claiming its rebuilt deliverables came from cycle 1, which for the reshot
// screenshots was not merely stale but false. created_at stays first-seen,
// because listRunArtifacts orders by it.
test('recordArtifact re-attributes a rewritten file to the latest writer', async () => {
  const { id } = await seedPipeline(process.cwd(), { title: 'B', status: 'done' });
  recordArtifact(id, 'plan', 'plans/plan.md', { stepKey: 'exec-1', nodeId: 'planner', cycle: 0 });
  const first = getDb().prepare('SELECT created_at FROM artifacts WHERE pipeline_id=? AND rel_path=?')
    .get(id, 'plans/plan.md').created_at;
  recordArtifact(id, 'plan', 'plans/plan.md', { stepKey: 'exec-2', nodeId: 'refiner', cycle: 1 });

  const rows = getDb().prepare('SELECT step_key, node_id, cycle, created_at FROM artifacts WHERE pipeline_id=? AND kind=? AND rel_path=?')
    .all(id, 'plan', 'plans/plan.md');
  assert.equal(rows.length, 1, 'still one row per file — the path is the identity');
  assert.equal(rows[0].step_key, 'exec-2');
  assert.equal(rows[0].node_id, 'refiner');
  assert.equal(rows[0].cycle, 1);
  assert.equal(rows[0].created_at, first, 'created_at is first-seen and never moves');
});

// Plan 08 (08-11): a run record no longer carries the old Shaper's parts. An audit row's `meta` is never written
// (whatever a caller passes), and the run's `shapeStats` / `runSize` neither reach their columns nor come back.
// 08-12a: a fresh home no longer has those columns; an older home keeps them, unread.
const columnsOf = (table) => getDb().prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

test('an audit row stores no meta: a meta option is ignored, the line and actor are written', async () => {
  assert.equal(columnsOf('pipeline_events').includes('meta'), false, 'a fresh home has no meta column (08-12a)');
  const mod = await import('../src/core/artifacts.mjs');
  assert.equal('metaFits' in mod, false, 'the size cap of the record is gone');
  const { id, dir } = await seedPipeline(process.cwd(), { title: 'M', status: 'done' });
  const meta = { v: 1, kind: 'decision', by: 'you', source: 'stop', facts: { option: 'another' } };
  await mod.appendAudit(dir, 'Gate **another** by ann.', { actor: 'ann', meta });
  mod.appendAuditById(id, 'Stopped to ask.', { meta });
  const rows = getDb().prepare('SELECT text, actor FROM pipeline_events WHERE pipeline_id = ? ORDER BY id').all(id);
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { text: 'Gate **another** by ann.', actor: 'ann' },
    { text: 'Stopped to ask.', actor: null },
  ]);
});

test('writeState writes no shape_stats or run_size, and rowToState reads no shapeStats', async () => {
  const { readPipelineStateById } = await import('../src/core/artifacts.mjs');
  assert.deepEqual(columnsOf('pipelines').filter((c) => c === 'shape_stats' || c === 'run_size'), [], 'a fresh home has neither column (08-12a)');
  addV60Shaper(getDb());                     // an older home: the columns are there
  const { id } = await seedPipeline(process.cwd(), { title: 'S', status: 'done',
    shapeStats: { questions: { asked: 2, skipped: 0 } }, runSize: 'M' });
  const row = getDb().prepare('SELECT shape_stats, run_size FROM pipelines WHERE id = ?').get(id);
  assert.deepEqual({ ...row }, { shape_stats: null, run_size: null });
  // A row an older build wrote keeps its column; nothing reads it back into the run's state.
  getDb().prepare('UPDATE pipelines SET shape_stats = ?, run_size = ? WHERE id = ?').run('{"questions":{"asked":1}}', 'S', id);
  const st = readPipelineStateById(id);
  assert.equal('shapeStats' in st, false);
  assert.equal('runSize' in st, false);
});

test('recordArtifact without attribution never erases the attribution already there', async () => {
  const { id } = await seedPipeline(process.cwd(), { title: 'B2', status: 'done' });
  recordArtifact(id, 'plan', 'plans/plan.md', { stepKey: 'exec-1', nodeId: 'planner', cycle: 0 });
  recordArtifact(id, 'plan', 'plans/plan.md');                       // a 2-arg legacy call
  const row = getDb().prepare('SELECT step_key, node_id, cycle FROM artifacts WHERE pipeline_id=? AND kind=? AND rel_path=?')
    .get(id, 'plan', 'plans/plan.md');
  assert.equal(row.step_key, 'exec-1');
  assert.equal(row.node_id, 'planner');
  assert.equal(row.cycle, 0);
});
