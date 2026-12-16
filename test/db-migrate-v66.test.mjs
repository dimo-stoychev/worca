// test/db-migrate-v66.test.mjs — v66: the draft release columns on pipelines, INCREMENTAL_COLUMNS added by the
// hoisted repairSchemaGaps (a comment rung only). The old Shaper's shape_features columns left the lists (08-12a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const RELEASE = ['release_version', 'release_target', 'release_url', 'release_at', 'release_error'];
const cols = (db, table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);

test('fresh DB is at v66 or later with the release columns on pipelines', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  assert.ok(SCHEMA_VERSION >= 66);
  for (const c of RELEASE) assert.ok(cols(db, 'pipelines').includes(c), `pipelines.${c}`);
});

test('a v65 DB gains the five columns and reaches the current version', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  for (const c of RELEASE) db.exec(`ALTER TABLE pipelines DROP COLUMN ${c}`);
  db.exec('PRAGMA user_version = 65');
  assert.ok(!cols(db, 'pipelines').includes('release_version'));
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  for (const c of RELEASE) assert.ok(cols(db, 'pipelines').includes(c), `pipelines.${c}`);
});
