// test/db-migrate-dev-v112.test.mjs — v111/v112 had two meanings. The branch's ladder (ask_run_links.origin,
// ask_threads.widgets, then 113–116) is the one kept. Dev's #1829 rungs (v111: two expression indexes over
// scheduled_runs.request for the old Shaper's feature tickets; v112: every Shaper id's node rows moved into wf_shape)
// were never released and are not in the merged ladder. A database a dev build stamped 112 runs 113–116: the hoisted
// repairSchemaGaps adds origin, widgets and run_sequences, and v116 drops the two indexes. Its moved wf_shape node
// rows stay, unread. A database the branch stamped 116 only gains dev's incremental columns and table.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { getDb, migrate, SCHEMA_VERSION, _resetForTests } from '../src/core/db.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedOldShaperWork } from './helpers/old-shaper-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
after(() => _resetForTests());

const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const stamp = (db) => db.prepare('PRAGMA user_version').get().user_version;
function shape(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const out = {};
  for (const { name } of tables) out[name] = cols(db, name).sort();
  out['#indexes'] = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
  return out;
}
const FRESH = (() => { const db = new DatabaseSync(':memory:'); migrate(db); return shape(db); })();

// Dev's v111 DDL at ab80944a6 (src/core/db.mjs SLICE_FEATURE_INDEX_DDL / VERIFY_FEATURE_INDEX_DDL), literal.
const DEV_V111_INDEXES = `CREATE INDEX IF NOT EXISTS idx_scheduled_runs_slice_feature ON scheduled_runs (json_extract(CASE WHEN json_valid(request) THEN request END, '$.shape.slice.feature'));
  CREATE INDEX IF NOT EXISTS idx_scheduled_runs_verify_feature ON scheduled_runs (json_extract(CASE WHEN json_valid(request) THEN request END, '$.shape.verify.featureId'));`;
const OLD_INDEXES = ['idx_scheduled_runs_slice_feature', 'idx_scheduled_runs_verify_feature'];
// What a dev build stamped 112 never had: the branch's v111–v116 objects and its two seed rows.
const NOT_ON_DEV = `ALTER TABLE ask_run_links DROP COLUMN origin; ALTER TABLE ask_threads DROP COLUMN widgets;
  DROP TABLE run_sequence_members; DROP TABLE run_sequences;
  DELETE FROM workflows WHERE id IN ('wf_build_plan', 'wf_plans');`;
const indexNames = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name);
const seedIds = (db) => db.prepare("SELECT id FROM workflows WHERE id IN ('wf_build_plan', 'wf_plans') ORDER BY id").all().map((r) => r.id);
const closedRow = (db) => db.prepare("SELECT data FROM store_meta WHERE key = 'old-shaper-closed'").get();
const NOW = '2026-12-05T10:00:00.000Z';

test('fresh: neither old-Shaper run-group index', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  assert.equal(stamp(db), SCHEMA_VERSION);
  for (const name of OLD_INDEXES) assert.ok(!indexNames(db).includes(name), name);
  assert.ok(cols(db, 'ask_run_links').includes('origin'));
  assert.ok(cols(db, 'ask_threads').includes('widgets'));
  assert.ok(cols(db, 'run_sequences').length > 0, 'run_sequences');
  assert.deepEqual(seedIds(db), ['wf_build_plan', 'wf_plans']);
  assert.ok(cols(db, 'automation_rules').includes('options'));
  for (const c of ['due_at', 'activity_at', 'follow_up', 'comment_attempts', 'comment_retry_at', 'comment_stopped']) assert.ok(cols(db, 'automation_events').includes(c), c);
  assert.ok(cols(db, 'automation_posted_comments').length > 0, 'automation_posted_comments');
  // A second migrate runs no v116 rung: only the reconcile could make them, and it never does.
  migrate(db);
  for (const name of OLD_INDEXES) assert.ok(!indexNames(db).includes(name), `after a second migrate: ${name}`);
});

test("a database dev stamped 112 reaches 116 with the branch's schema", () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec(NOT_ON_DEV);
  db.exec(DEV_V111_INDEXES);
  db.prepare("INSERT INTO config_workflow_nodes (project_key, workflow_id, node_id, model) VALUES ('app-00000001', 'wf_shape', 'n_plan', 'opus')").run();
  db.prepare('INSERT INTO scheduled_runs (id, title, project_key, run_at, request, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('t_slice', 'Slice', 'app-00000001', NOW, JSON.stringify({ shape: { slice: { feature: 'f_1' } } }), 'scheduled', NOW, NOW);
  db.exec('PRAGMA user_version = 112');
  for (const name of OLD_INDEXES) assert.ok(indexNames(db).includes(name), `set up: ${name}`);
  migrate(db);
  assert.equal(stamp(db), SCHEMA_VERSION);
  assert.deepEqual(shape(db), FRESH, 'every table, column and index a fresh DB has, and no other');
  assert.deepEqual(seedIds(db), ['wf_build_plan', 'wf_plans'], 'the seed rows are back');
  assert.equal(db.prepare("SELECT status FROM scheduled_runs WHERE id = 't_slice'").get().status, 'canceled');
  assert.ok(closedRow(db), 'old-shaper-closed is recorded');
  const node = () => ({ ...db.prepare("SELECT * FROM config_workflow_nodes WHERE workflow_id = 'wf_shape'").get() });
  assert.equal(node().model, 'opus', 'the moved wf_shape row stays');
  const snap = () => JSON.stringify([shape(db), node(), db.prepare('SELECT * FROM scheduled_runs ORDER BY id').all(),
    db.prepare('SELECT key, data FROM store_meta ORDER BY key').all()]);
  const before = snap();
  migrate(db);
  assert.equal(snap(), before, 'a second migrate changes nothing');
});

test('a dev-112 file database with old work gets a .pre-v116.bak stamped 112', () => {
  process.env.WORCA_HOME = tmpDir('worca-cc-dev112-');
  _resetForTests();
  const first = getDb();
  seedOldShaperWork(first, { folders: false });
  first.exec(NOT_ON_DEV);
  first.exec(DEV_V111_INDEXES);
  const file = first.prepare('PRAGMA database_list').all().find((r) => r.name === 'main').file;
  first.exec('PRAGMA user_version = 112');
  _resetForTests();
  const db = getDb();
  assert.equal(stamp(db), SCHEMA_VERSION);
  assert.ok(existsSync(`${file}.pre-v116.bak`));
  const bak = new DatabaseSync(`${file}.pre-v116.bak`, { readOnly: true });
  try {
    assert.equal(stamp(bak), 112);
    assert.equal(bak.prepare("SELECT status FROM pipelines WHERE id = 'r_paused'").get().status, 'paused');
  } finally { bak.close(); }
  assert.equal(db.prepare("SELECT status FROM pipelines WHERE id = 'r_paused'").get().status, 'stopped');
  for (const name of OLD_INDEXES) assert.ok(!indexNames(db).includes(name), name);
});

test("a database the branch stamped 116 gains dev's automation columns and table and is not re-laddered", () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec(`ALTER TABLE automation_rules DROP COLUMN options; ALTER TABLE automation_events DROP COLUMN due_at;
    ALTER TABLE automation_events DROP COLUMN activity_at; ALTER TABLE automation_events DROP COLUMN follow_up;
    ALTER TABLE automation_events DROP COLUMN comment_attempts; ALTER TABLE automation_events DROP COLUMN comment_retry_at;
    ALTER TABLE automation_events DROP COLUMN comment_stopped;
    DROP TABLE automation_posted_comments; DELETE FROM workflows WHERE id = 'wf_plans'`);
  assert.equal(stamp(db), SCHEMA_VERSION);
  migrate(db);
  assert.equal(stamp(db), SCHEMA_VERSION);
  assert.deepEqual(shape(db), FRESH, 'every table, column and index a fresh DB has');
  assert.deepEqual(seedIds(db), ['wf_build_plan'], 'no seed re-run: wf_plans stays absent');
  assert.equal(closedRow(db), undefined, 'no old-shaper-closed row');
});
