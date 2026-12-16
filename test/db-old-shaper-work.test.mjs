// Plan 08, C6 (08-4): `oldShaperWork(db)` counts the old Shaper work still open, read only. C7 (08-5):
// `closeOldShaperWork(db)` closes it once, records it and says so. The seed (test/helpers/old-shaper-seed.mjs) is plan 08's
// Review focus 2: every row that is counted, beside rows that only look old.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { useTempHome } from './helpers/temp-home.mjs';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDb, OLD_SHAPER_IDS, oldShaperWork, closeOldShaperWork, removeClosedFeatureFiles, migrate, SCHEMA_VERSION, _resetForTests } from '../src/core/db.mjs';
import { reconcileStaleRunning } from '../src/core/artifacts.mjs';
import { seedOldShaperWork, addOldShaperSchema, SEED_NOW, SEEDED, dumpTables, stagedDir } from './helpers/old-shaper-seed.mjs';

useTempHome(after);

const NOW = SEED_NOW;

test('OLD_SHAPER_IDS holds the seven old ids, frozen', () => {
  assert.deepEqual([...OLD_SHAPER_IDS], ['wf_shape', 'wf_shape_ux', 'wf_shape_req', 'wf_shape_ux_req', 'wf_shape_slice_req', 'wf_shape_ux_slice_req', 'wf_shape_verify']);
  assert.ok(Object.isFrozen(OLD_SHAPER_IDS));
});

test('oldShaperWork counts each kind', () => {
  const db = getDb();
  seedOldShaperWork(db);
  const before = JSON.stringify(dumpTables(db));
  const w = oldShaperWork(db);
  assert.deepEqual(w.features, [{ id: 'f_open', title: 'Invites', status: 'active' }, { id: 'f_replan', title: 'Charts', status: 'replanning' }]);
  assert.deepEqual(w.runs, [{ id: 'r_interrupted', status: 'interrupted' }, { id: 'r_paused', status: 'paused' }, { id: 'r_running', status: 'running' }]);
  assert.deepEqual(w.tickets, [{ id: 't_firing', status: 'firing' }, { id: 't_id', status: 'scheduled' }, { id: 't_missed', status: 'missed' }, { id: 't_shape', status: 'scheduled' }]);
  assert.deepEqual(w.schedules, [{ id: 's_old', title: 'Nightly shape' }]);
  assert.deepEqual(w.presets, [{ id: 'rp_000000000001', name: 'Shape UX', workflowId: 'wf_shape_ux' }]);
  assert.deepEqual(w.projects, [{ key: 'app-00000001', workflowId: 'wf_shape' }]);
  assert.deepEqual(w.releases, [{ featureId: 'f_release', version: '1.4.0', runId: 'r_done' },
    { featureId: 'f_slices', version: '2.1.0', runId: 'r_sl2' }], "slice 2 has a NULL pipeline_id: its run is the fired ticket's (Δ12)");
  assert.deepEqual(w.workflows, [{ id: 'wf_mine_1', name: 'My Shaper', agents: ['featureVerifier'] },
    { id: 'wf_mine_3', name: 'My requirements', agents: ['requirementsDrafter', 'requirementsReviewer', 'requirementsRefiner'] }]);
  assert.equal(w.total, 10, 'features + runs + tickets + schedules');
  assert.equal(JSON.stringify(dumpTables(db)), before, 'it reads only');
});

test('a promised release whose run already has a version, or has no pull request run, names no run', () => {
  const db = getDb();
  db.prepare("UPDATE pipelines SET release_version = '1.3.0' WHERE id = 'r_done'").run();
  db.prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status, ship_mode, release_version,
    created_at, updated_at) VALUES ('f_nopr', 'Exports', '/p/app', 'r_done', '{}', 'wf_shape', 'active', 'stacked', '2.0.0', ?, ?)`).run(NOW, NOW);
  db.prepare("INSERT INTO pipelines (id, project_key, status, phase, pr_url) VALUES ('r_slice2', 'app-00000001', 'done', 'done', 'https://github.com/acme/app/pull/52')").run();
  db.prepare("INSERT INTO pipelines (id, project_key, status, phase, pr_url) VALUES ('r_slice1', 'app-00000001', 'done', 'done', 'https://github.com/acme/app/pull/51')").run();
  const slice = db.prepare('INSERT INTO shape_feature_slices (feature_id, idx, title, pipeline_id) VALUES (?,?,?,?)');
  slice.run('f_nopr', 1, 'One', 'r_slice1');
  slice.run('f_nopr', 2, 'Two', 'r_slice2');
  slice.run('f_nopr', 3, 'Three', null);
  db.prepare("INSERT INTO pipelines (id, project_key, status, phase) VALUES ('r_slice4', 'app-00000001', 'paused', 'plan')").run();
  slice.run('f_nopr', 4, 'Four', 'r_slice4');   // the highest slice has no pull request yet: never its run
  const feat = db.prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status, ship_mode,
    release_version, release_at, created_at, updated_at) VALUES (?, ?, '/p/app', 'r_done', '{}', 'wf_shape', 'active', ?, ?, ?, ?, ?)`);
  feat.run('f_released', 'Released', 'one', '0.9.0', NOW, NOW, NOW);   // already released
  feat.run('f_noship', 'No ship', null, '0.8.0', null, NOW, NOW);      // a version with no ship mode promises nothing
  const w = oldShaperWork(db);
  assert.deepEqual(w.releases, [{ featureId: 'f_nopr', version: '2.0.0', runId: 'r_slice2' }, { featureId: 'f_release', version: '1.4.0', runId: null },
    { featureId: 'f_slices', version: '2.1.0', runId: 'r_sl2' }]);
});

test('it never matches by prefix: rows on wf_shaper and wf_plans are not counted', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE pipelines (id TEXT PRIMARY KEY, status TEXT, shape_stats TEXT);
    CREATE TABLE scheduled_runs (id TEXT PRIMARY KEY, status TEXT, request TEXT);
    CREATE TABLE schedules (id TEXT PRIMARY KEY, title TEXT, status TEXT, request TEXT);
    CREATE TABLE run_presets (id TEXT PRIMARY KEY, name TEXT, setup TEXT);
    CREATE TABLE project_config (project_key TEXT PRIMARY KEY, active_workflow_id TEXT);`);
  for (const id of ['wf_shaper', 'wf_plans', 'wf_shape_mine', 'WF_SHAPE']) {
    db.prepare("INSERT INTO pipelines VALUES (?, 'paused', NULL)").run(`r_${id}`);
    db.prepare("INSERT INTO scheduled_runs VALUES (?, 'scheduled', ?)").run(`t_${id}`, JSON.stringify({ workflowId: id }));
    db.prepare("INSERT INTO schedules VALUES (?, 'x', 'active', ?)").run(`s_${id}`, JSON.stringify({ workflowId: id }));
    db.prepare('INSERT INTO run_presets VALUES (?, ?, ?)').run(`rp_${id}`, id, JSON.stringify({ workflowId: id }));
    db.prepare('INSERT INTO project_config VALUES (?, ?)').run(`k_${id}`, id);
  }
  db.prepare("INSERT INTO scheduled_runs VALUES ('t_bad', 'scheduled', 'not json')").run();
  const w = oldShaperWork(db);
  for (const k of ['features', 'runs', 'tickets', 'schedules', 'presets', 'projects', 'releases', 'workflows']) assert.deepEqual(w[k], [], k);
  assert.equal(w.total, 0);
});

test('a schema without the tables gives zeros; a feature table without the ship columns counts every active feature', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE pipelines (id TEXT PRIMARY KEY)');
  assert.deepEqual(oldShaperWork(db), { features: [], runs: [], tickets: [], schedules: [], presets: [], projects: [], releases: [], workflows: [], total: 0 });
  db.exec("CREATE TABLE shape_features (id TEXT PRIMARY KEY, title TEXT, status TEXT); CREATE TABLE workflows (id TEXT PRIMARY KEY, name TEXT, graph TEXT)");
  db.prepare("INSERT INTO shape_features VALUES ('f_a', 'A', 'active'), ('f_b', 'B', 'canceled'), ('f_c', 'C', 'replanning')").run();
  db.prepare("INSERT INTO workflows VALUES ('wf_x', 'X', 'not json'), ('wf_y', 'Y', ?)").run(JSON.stringify({ nodes: [{ id: 'n_1', key: 'requirementsDrafter' }] }));
  const w = oldShaperWork(db);
  assert.deepEqual(w.features, [{ id: 'f_a', title: 'A', status: 'active' }, { id: 'f_c', title: 'C', status: 'replanning' }]);
  assert.deepEqual(w.releases, [], 'no release is promised without the columns');
  assert.deepEqual(w.workflows, [], 'no archived_at column: no read');
  assert.equal(w.total, 2);
});

// ---- 08-5 (C7): the step closes the old work, once, and says so --------------------------------------------------
const homes = [];
after(() => { _resetForTests(); for (const h of homes) rmSync(h, { recursive: true, force: true }); });
/** A database of its own: every 08-5 row starts from the seed alone. */
function freshDb() {
  const home = mkdtempSync(join(tmpdir(), 'worca-cc-osw-'));
  homes.push(home);
  process.env.WORCA_HOME = home;
  _resetForTests();
  return getDb();
}
const mainFile = (db) => db.prepare('PRAGMA database_list').all().find((r) => r.name === 'main').file;
const statusOf = (db, table, id) => db.prepare(`SELECT status FROM ${table} WHERE id = ?`).get(id).status;
const requestOf = (db, table, id) => JSON.parse(db.prepare(`SELECT request FROM ${table} WHERE id = ?`).get(id).request);
const notices = (db) => db.prepare("SELECT scope, kind, severity, title, message FROM notifications WHERE title = 'Old Shaper work closed'").all()
  .map((r) => ({ ...r }));
const closedMeta = (db) => db.prepare("SELECT kind, data FROM store_meta WHERE key = 'old-shaper-closed'").get();
const STOP_LINE = 'Stopped: this run was started by the old Shaper, which this version of Worca no longer has. Its branch and its work stay.';
const TICKET_REASON = 'started by the old Shaper, which this version of Worca no longer has';
const UNTOUCHED = { shape_features: ['f_shipped'], pipelines: ['r_plain', 'r_mine', 'r_stopped', 'r_error', 'r_sl1'],
  scheduled_runs: ['t_fired', 't_mine', 't_bad', 't_sl2'], schedules: ['s_plans', 's_ended', 's_bad'],
  run_presets: ['rp_000000000002', 'rp_000000000003'], workflows: ['wf_mine_1', 'wf_mine_2', 'wf_mine_3', 'wf_mine_4'] };
const rowsOf = (db) => Object.fromEntries(Object.entries(UNTOUCHED).map(([t, ids]) => [t,
  ids.map((id) => db.prepare(`SELECT * FROM ${t} WHERE id = ?`).get(id))]));

test('the step closes the ten pieces and nothing else', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  const before = rowsOf(db);
  const reqBefore = db.prepare('SELECT * FROM req_starts').all();
  const projectBefore = db.prepare("SELECT * FROM project_config WHERE project_key = 'lib-00000002'").get();
  assert.ok(closeOldShaperWork(db));
  for (const id of SEEDED.features) assert.equal(statusOf(db, 'shape_features', id), 'canceled', id);
  for (const id of SEEDED.runs) assert.equal(statusOf(db, 'pipelines', id), 'stopped', id);
  for (const id of SEEDED.tickets) {
    const t = db.prepare('SELECT status, fail_reason FROM scheduled_runs WHERE id = ?').get(id);
    assert.deepEqual([t.status, t.fail_reason], ['canceled', TICKET_REASON], id);
  }
  const s = db.prepare("SELECT status, pause_reason FROM schedules WHERE id = 's_old'").get();
  assert.deepEqual([s.status, s.pause_reason], ['paused', 'user']);
  assert.deepEqual(JSON.parse(db.prepare("SELECT setup FROM run_presets WHERE id = 'rp_000000000001'").get().setup), { title: 'Kept' });
  assert.equal(db.prepare("SELECT active_workflow_id FROM project_config WHERE project_key = 'app-00000001'").get().active_workflow_id, null);
  assert.equal(statusOf(db, 'shape_features', 'f_release'), 'active', 'a shipped feature keeps its status');
  assert.deepEqual(rowsOf(db), before, 'the rows that only look old are untouched');
  assert.deepEqual(db.prepare("SELECT * FROM project_config WHERE project_key = 'lib-00000002'").get(), projectBefore);
  assert.deepEqual(db.prepare('SELECT * FROM req_starts').all(), reqBefore, 'req_starts is Requirements\' own (S28)');
});

test('the three runs are stopped with no resume point and one event line each; the boot\'s resume takes none', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  closeOldShaperWork(db);
  for (const id of SEEDED.runs) {
    const r = db.prepare('SELECT status, resume_point, updated_at FROM pipelines WHERE id = ?').get(id);
    assert.deepEqual([r.status, r.resume_point], ['stopped', null], id);
    assert.notEqual(r.updated_at, SEED_NOW, `${id}: updated_at is now`);
    assert.deepEqual(db.prepare('SELECT text FROM pipeline_events WHERE pipeline_id = ?').all(id).map((e) => e.text), [STOP_LINE], id);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM pipelines WHERE status IN ('paused', 'interrupted') AND shape_stats IS NOT NULL").get().n, 0);
  const res = reconcileStaleRunning({ pidAlive: () => false, now: Date.now() + 86_400_000 });
  for (const id of SEEDED.runs) assert.ok(!res.ids.includes(id), id);
  for (const id of SEEDED.runs) assert.equal(statusOf(db, 'pipelines', id), 'stopped', id);
});

test('a request with shape and no id gets wf_shape; one with an id keeps it', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  closeOldShaperWork(db);
  assert.equal(requestOf(db, 'scheduled_runs', 't_shape').workflowId, 'wf_shape');
  assert.deepEqual(requestOf(db, 'scheduled_runs', 't_shape').shape, { perspectives: ['product'] });
  assert.equal(requestOf(db, 'schedules', 's_old').workflowId, 'wf_shape');
  assert.equal(requestOf(db, 'scheduled_runs', 't_id').workflowId, 'wf_shape_req');
});

test('a shaped schedule paused BEFORE the step gets wf_shape too, uncounted: the step stays idempotent', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  const add = db.prepare('INSERT INTO schedules (id, title, project_key, request, rule, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)');
  add.run('s_paused', 'Paused shape', 'app-00000001', JSON.stringify({ prompt: 'x', shape: { perspectives: ['product'] } }), '{}', 'paused', NOW, NOW);
  add.run('s_failing', 'Failing shape', 'app-00000001', JSON.stringify({ shape: {} }), '{}', 'paused', NOW, NOW);   // paused by its failures
  add.run('s_ended2', 'Ended shape 2', 'app-00000001', JSON.stringify({ shape: {} }), '{}', 'ended', NOW, NOW);
  add.run('s_named', 'Named', 'app-00000001', JSON.stringify({ shape: {}, workflowId: 'wf_default' }), '{}', 'paused', NOW, NOW);
  assert.deepEqual(oldShaperWork(db).schedules.map((s) => s.id), ['s_old'], 'a paused schedule is not counted');
  const rec = closeOldShaperWork(db);
  assert.deepEqual(rec.schedules.map((s) => s.id), ['s_old'], 'nor recorded as paused by the step');
  for (const id of ['s_paused', 's_failing']) {
    assert.equal(requestOf(db, 'schedules', id).workflowId, 'wf_shape', id);
    assert.equal(statusOf(db, 'schedules', id), 'paused', id);
  }
  assert.deepEqual(requestOf(db, 'schedules', 's_paused').shape, { perspectives: ['product'] });
  assert.equal(requestOf(db, 'schedules', 's_ended2').workflowId, undefined, 'an ended schedule never runs again');
  assert.equal(requestOf(db, 'schedules', 's_named').workflowId, 'wf_default', 'a named id is kept');
  assert.equal(closeOldShaperWork(db), null, 'a second call returns null');
});

test('with nothing else open, a shaped schedule paused before the step still gets wf_shape (and the step returns null)', () => {
  const db = freshDb();
  db.prepare('INSERT INTO schedules (id, title, project_key, request, rule, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('s_alone', 'Alone', 'app-00000001', JSON.stringify({ shape: {} }), '{}', 'paused', NOW, NOW);
  assert.equal(closeOldShaperWork(db), null);
  assert.equal(requestOf(db, 'schedules', 's_alone').workflowId, 'wf_shape');
});

test('the promised releases move to the run their pull request belongs to; a NULL-slice release finds its run', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  closeOldShaperWork(db);
  for (const [fid, rid, version] of SEEDED.releases) {
    assert.equal(db.prepare('SELECT release_version FROM pipelines WHERE id = ?').get(rid).release_version, version, rid);
    assert.ok(db.prepare('SELECT release_at FROM shape_features WHERE id = ?').get(fid).release_at, `${fid}.release_at is set`);
  }
  assert.equal(db.prepare("SELECT release_version FROM pipelines WHERE id = 'r_sl1'").get().release_version, null, 'not the first slice');
});

test('the record names every changed row and its status before, with the staged folder of each feature', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  const rec = closeOldShaperWork(db);
  assert.equal(typeof rec.at, 'string');
  assert.equal(rec.backup, null, 'a database already at 116: no backup was taken');
  assert.deepEqual(rec.features, [{ id: 'f_open', was: 'active', files: stagedDir('feature-files-f_open') }, { id: 'f_replan', was: 'replanning', files: null }]);
  assert.deepEqual(rec.runs, [{ id: 'r_interrupted', was: 'interrupted' }, { id: 'r_paused', was: 'paused' }, { id: 'r_running', was: 'running' }]);
  assert.deepEqual(rec.tickets, [{ id: 't_firing', was: 'firing' }, { id: 't_id', was: 'scheduled' }, { id: 't_missed', was: 'missed' }, { id: 't_shape', was: 'scheduled' }]);
  assert.deepEqual(rec.schedules, [{ id: 's_old', was: 'active' }]);
  assert.deepEqual(rec.presets, [{ id: 'rp_000000000001', workflowId: 'wf_shape_ux' }]);
  assert.deepEqual(rec.projects, [{ key: 'app-00000001', workflowId: 'wf_shape' }]);
  assert.deepEqual(rec.releases, SEEDED.releases.map(([featureId, runId, version]) => ({ featureId, version, runId })));
  assert.deepEqual(rec.workflows.map((w) => w.name), SEEDED.workflows);
  const meta = closedMeta(db);
  assert.equal(meta.kind, 'migration');
  assert.deepEqual(JSON.parse(meta.data), rec);
});

test('the notice is exact, and the backup it names was taken before the step (the ladder)', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  db.exec('PRAGMA user_version = 115');
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const file = `${mainFile(db)}.pre-v116.bak`;
  assert.ok(existsSync(file));
  const n = SEEDED.features.length + SEEDED.runs.length + SEEDED.tickets.length + SEEDED.schedules.length;
  assert.deepEqual(notices(db), [{ scope: 'schedule', kind: 'ended', severity: 'problem', title: 'Old Shaper work closed',
    message: `Worca closed ${n} pieces of old Shaper work: ${SEEDED.features.length} features, ${SEEDED.runs.length} runs stopped, `
      + `${SEEDED.tickets.length} queued runs canceled, ${SEEDED.schedules.length} schedule paused. Finished runs, their branches and pull `
      + 'requests are untouched. 1 preset and 1 project default now use the default workflow. '
      + `${SEEDED.releases.length} draft releases moved to the run their pull request belongs to. `
      + `${SEEDED.workflows.length} saved workflows use a step that is gone: ${SEEDED.workflows.join(', ')}. `
      + `A copy of the database from before is at ${file}.` }]);
  assert.equal(JSON.parse(closedMeta(db).data).backup, file);
  assert.equal(db.prepare("SELECT read_at FROM notifications WHERE title = 'Old Shaper work closed'").get().read_at, null, 'a problem is unread');
});

test('a second call returns null and writes nothing', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  assert.ok(closeOldShaperWork(db));
  const before = JSON.stringify([dumpTables(db), notices(db), closedMeta(db), db.prepare('SELECT * FROM pipeline_events ORDER BY id').all()]);
  assert.equal(closeOldShaperWork(db), null);
  assert.equal(JSON.stringify([dumpTables(db), notices(db), closedMeta(db), db.prepare('SELECT * FROM pipeline_events ORDER BY id').all()]), before);
});

test('the staged files of a closed feature: removeClosedFeatureFiles removes only those, once', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  closeOldShaperWork(db);
  assert.equal(removeClosedFeatureFiles(db), 1);
  assert.ok(!existsSync(stagedDir('feature-files-f_open')), "f_open's folder is gone");
  assert.ok(existsSync(join(stagedDir('feature-files-f_shipped'), 'extras', 'b.fig')), "f_shipped's folder stays");
  assert.ok(existsSync(join(stagedDir('t_shape'), 'extras', 'c.txt')), "a ticket's folder stays");
  assert.equal(removeClosedFeatureFiles(db), 0);
});

test('removeClosedFeatureFiles never follows a record that names another folder', () => {
  const db = freshDb();
  seedOldShaperWork(db);
  const rec = closeOldShaperWork(db);
  const forged = { ...rec, features: [{ id: '../t_shape', was: 'active', files: stagedDir('t_shape') }, { id: 'f_open', was: 'active', files: stagedDir('t_shape') }] };
  db.prepare("UPDATE store_meta SET data = ? WHERE key = 'old-shaper-closed'").run(JSON.stringify(forged));
  assert.equal(removeClosedFeatureFiles(db), 0);
  assert.ok(existsSync(stagedDir('t_shape')));
  assert.ok(existsSync(stagedDir('feature-files-f_open')));
});

test('a promised release alone is moved', () => {
  const db = freshDb();
  seedOldShaperWork(db, { folders: false });
  db.exec(`DELETE FROM shape_features WHERE id IN ('f_open', 'f_replan', 'f_slices'); DELETE FROM scheduled_runs; DELETE FROM schedules;
    DELETE FROM run_presets; DELETE FROM project_config; DELETE FROM workflows;
    UPDATE pipelines SET status = 'done' WHERE id IN ('r_paused', 'r_interrupted', 'r_running')`);
  assert.equal(oldShaperWork(db).total, 0);
  const rec = closeOldShaperWork(db);
  assert.ok(rec, 'a movable release alone makes the step act');
  assert.deepEqual(rec.releases, [{ featureId: 'f_release', version: '1.4.0', runId: 'r_done' }]);
  assert.equal(db.prepare("SELECT release_version FROM pipelines WHERE id = 'r_done'").get().release_version, '1.4.0');
  assert.deepEqual(notices(db).map((x) => x.message), ['1 draft release moved to the run its pull request belongs to.']);
  assert.equal(closeOldShaperWork(db), null);
});

// A fresh database has no shape_ table since 08-12a: the step still resets the preset (its feature write is skipped).
test('a preset alone is reset and recorded', () => {
  const db = freshDb();
  db.prepare("INSERT INTO run_presets (id, name, setup, created_at, updated_at) VALUES ('rp_000000000009', 'Old', ?, ?, ?)")
    .run(JSON.stringify({ workflowId: 'wf_shape' }), SEED_NOW, SEED_NOW);
  const rec = closeOldShaperWork(db);
  assert.ok(rec, 'a preset alone makes the step act');
  assert.deepEqual(rec.presets, [{ id: 'rp_000000000009', workflowId: 'wf_shape' }]);
  assert.deepEqual(JSON.parse(db.prepare("SELECT setup FROM run_presets WHERE id = 'rp_000000000009'").get().setup), {});
  assert.deepEqual(notices(db).map((x) => x.message), ['1 preset now uses the default workflow.'], 'Δ63: no pieces, no first two sentences');
  assert.equal(closeOldShaperWork(db), null);
});

test('a release that cannot be moved, alone: null, nothing written', () => {
  const db = freshDb();
  addOldShaperSchema(db);   // a home from before 08-12a: a fresh one has no shape_ table
  db.prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status, ship_mode, release_version,
    created_at, updated_at) VALUES ('f_nopr', 'Exports', '/p/app', 'r_x', '{}', 'wf_shape', 'active', 'one', '2.0.0', ?, ?)`).run(SEED_NOW, SEED_NOW);
  assert.deepEqual(oldShaperWork(db).releases, [{ featureId: 'f_nopr', version: '2.0.0', runId: null }]);
  const before = JSON.stringify(dumpTables(db));
  assert.equal(closeOldShaperWork(db), null);
  assert.equal(JSON.stringify(dumpTables(db)), before);
  assert.equal(closedMeta(db), undefined);
  assert.deepEqual(notices(db), []);
});

test('a hand-seeded schema without the tables: the step gives null', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE pipelines (id TEXT PRIMARY KEY)');
  assert.equal(closeOldShaperWork(db), null);
  assert.equal(removeClosedFeatureFiles(db), 0);
});
