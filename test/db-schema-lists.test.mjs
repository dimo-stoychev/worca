// Plan 08, 08-12a (C14, S2, D12): the old Shaper's tables and columns leave the schema lists. A new database gets none
// of them; a database that has them keeps them and their rows (no table and no column is dropped). The round index
// stays: plain runs' rounds use it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDb, migrate, _resetForTests } from '../src/core/db.mjs';
import { SNAPSHOT, loadUpgradeSnapshot, addV60Shaper } from './helpers/upgrade-snapshot.mjs';

const SHAPER_TABLES = ['shape_features', 'shape_feature_slices', 'shape_plans', 'shape_feature_notes', 'shape_feature_figures'];
const homes = [];
const prevHome = process.env.WORCA_HOME;
after(() => {
  _resetForTests();
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  for (const h of homes) rmSync(h, { recursive: true, force: true });
});

/** A fresh home and its database, migrated to the current schema. */
function freshDb() {
  const home = mkdtempSync(join(tmpdir(), 'worca-cc-schema-lists-'));
  homes.push(home);
  process.env.WORCA_HOME = home;
  _resetForTests();
  return getDb();
}
const tables = (db) => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
const cols = (db, t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
const roundIndex = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pipelines_round_of'").get();
const count = (db, t) => db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n;

test('a new database has no shape_ table and no shape_stats, run_size or meta column', () => {
  const db = freshDb();
  assert.deepEqual([...tables(db)].filter((t) => t.startsWith('shape_')), []);
  for (const c of ['shape_stats', 'run_size']) assert.equal(cols(db, 'pipelines').has(c), false, `pipelines.${c}`);
  assert.equal(cols(db, 'pipeline_events').has('meta'), false, 'pipeline_events.meta');
  assert.ok(cols(db, 'pipeline_events').has('actor'), 'the attribution column stays');
  assert.ok(roundIndex(db), 'idx_pipelines_round_of exists');
});

test('a database that had them keeps them and their rows (the v60 snapshot)', () => {
  freshDb();
  const db = loadUpgradeSnapshot();
  for (const t of ['shape_features', 'shape_feature_slices']) assert.equal(count(db, t), SNAPSHOT.tables[t].length, t);
  assert.ok(SNAPSHOT.tables.shape_features.length > 0, 'the fixture has features');
  assert.ok(tables(db).has('shape_plans'));
  for (const c of ['shape_stats', 'run_size']) assert.ok(cols(db, 'pipelines').has(c), `pipelines.${c} kept`);
  const sized = SNAPSHOT.tables.pipelines.filter((p) => p.run_size != null).length;
  assert.equal(db.prepare('SELECT count(*) AS n FROM pipelines WHERE run_size IS NOT NULL').get().n, sized);
  assert.ok(roundIndex(db), 'idx_pipelines_round_of exists');
});

test('a v115 database with all five tables and the three columns keeps them and their rows', () => {
  const db = freshDb();
  addV60Shaper(db);
  db.exec(`CREATE TABLE IF NOT EXISTS shape_feature_notes (id TEXT PRIMARY KEY, feature_id TEXT NOT NULL, kind TEXT NOT NULL,
      text TEXT NOT NULL, run_index INTEGER, created_by TEXT, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS shape_feature_figures (feature_id TEXT PRIMARY KEY, care TEXT NOT NULL, figures TEXT NOT NULL,
      recorded_at TEXT NOT NULL, updated_at TEXT NOT NULL);`);
  if (!cols(db, 'pipeline_events').has('meta')) db.exec('ALTER TABLE pipeline_events ADD COLUMN meta TEXT');
  const at = '2026-01-01T00:00:00Z';
  db.prepare(`INSERT INTO shape_features (id, title, project_dir, origin_pipeline_id, outline, workflow_id, status, ship_mode, created_at, updated_at)
    VALUES ('f_1', 'Invites', '/p', 'p_1', '{}', 'wf_shape', 'shipped', 'one', ?, ?)`).run(at, at);
  db.prepare("INSERT INTO shape_feature_slices (feature_id, idx, title) VALUES ('f_1', 1, 'Run 1')").run();
  db.prepare("INSERT INTO shape_plans (thread_id, card_id, created_at) VALUES ('t_1', 'c_1', ?)").run(at);
  db.prepare("INSERT INTO shape_feature_notes (id, feature_id, kind, text, created_at) VALUES ('n_1', 'f_1', 'idea', 'x', ?)").run(at);
  db.prepare("INSERT INTO shape_feature_figures (feature_id, care, figures, recorded_at, updated_at) VALUES ('f_1', 'lean', '{}', ?, ?)").run(at, at);
  const before = Object.fromEntries(SHAPER_TABLES.map((t) => [t, count(db, t)]));
  assert.deepEqual(Object.values(before), [1, 1, 1, 1, 1]);
  db.exec('PRAGMA user_version = 115');
  migrate(db);
  assert.deepEqual(Object.fromEntries(SHAPER_TABLES.map((t) => [t, count(db, t)])), before);
  for (const c of ['shape_stats', 'run_size']) assert.ok(cols(db, 'pipelines').has(c), `pipelines.${c} kept`);
  assert.ok(cols(db, 'pipeline_events').has('meta'), 'pipeline_events.meta kept');
  assert.ok(roundIndex(db), 'idx_pipelines_round_of exists');
});
