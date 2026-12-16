// test/db-shape-stats-columns.test.mjs — pipelines columns that are INCREMENTAL_COLUMNS, healed on every open (no
// SCHEMA_VERSION of their own). The old Shaper's shape_stats and run_size left the lists in 08-12a (db-schema-lists).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const cols = (db) => db.prepare('PRAGMA table_info(pipelines)').all().map((c) => c.name);

// #990 slice 6: pipelines.review_stats (a run's per-role review counts) is healed the same way, with no version bump
// (#990's own step is v84; #1145 and #1142 took v85, #1142 v86, PR-when-done #1156 v87 and Requirements A6.1 v88 after it,
// and feat/workflow-tests' rungs 89–91 sit above them).
test('pipelines has review_stats on a fresh DB and on a current DB missing it; the stamp stays SCHEMA_VERSION', () => {
  assert.ok(SCHEMA_VERSION >= 84);
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh);
  assert.ok(cols(fresh).includes('review_stats'));

  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('ALTER TABLE pipelines DROP COLUMN review_stats');
  migrate(db);
  assert.ok(cols(db).includes('review_stats'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});

// The run clock (elapsed time as a clock): pipelines.elapsed_ms + elapsed_since, healed the same way, no version bump.
test('pipelines has elapsed_ms and elapsed_since on a fresh DB and on a current DB missing them; the stamp stays SCHEMA_VERSION', () => {
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh);
  assert.ok(cols(fresh).includes('elapsed_ms') && cols(fresh).includes('elapsed_since'));

  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('ALTER TABLE pipelines DROP COLUMN elapsed_ms; ALTER TABLE pipelines DROP COLUMN elapsed_since');
  migrate(db);
  assert.ok(cols(db).includes('elapsed_ms') && cols(db).includes('elapsed_since'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const info = db.prepare('PRAGMA table_info(pipelines)').all().find((c) => c.name === 'elapsed_ms');
  assert.equal(info.notnull, 1, 'elapsed_ms is NOT NULL');
  assert.equal(String(info.dflt_value), '0', 'elapsed_ms defaults to 0 (no figure)');
});

// Rerun: pipelines.rerun_of + extras_names are healed the same way, with no version bump.
test('pipelines has rerun_of and extras_names on a fresh DB and on a current DB missing them; the stamp stays SCHEMA_VERSION', () => {
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh);
  assert.ok(cols(fresh).includes('rerun_of') && cols(fresh).includes('extras_names'));

  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('ALTER TABLE pipelines DROP COLUMN rerun_of; ALTER TABLE pipelines DROP COLUMN extras_names');
  migrate(db);
  assert.ok(cols(db).includes('rerun_of') && cols(db).includes('extras_names'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});

// Plan 03 (C4): pipelines.plan_ref is healed the same way, with no version bump.
test('pipelines has plan_ref on a fresh DB and on a current DB missing it; the stamp stays SCHEMA_VERSION', () => {
  const fresh = new DatabaseSync(':memory:');
  migrate(fresh);
  assert.ok(cols(fresh).includes('plan_ref'));

  const db = new DatabaseSync(':memory:');
  migrate(db);
  db.exec('ALTER TABLE pipelines DROP COLUMN plan_ref');
  migrate(db);
  assert.ok(cols(db).includes('plan_ref'));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});
