// test/db-migrate-v111.test.mjs — ask_run_links.origin (plan 06, S20): where a chat's run link came from (card,
// sequence, track, feature, fix; NULL reads as track). A comment-only rung: the column comes from INCREMENTAL_COLUMNS,
// added by the hoisted repairSchemaGaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const version = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('v111: a v110 DB gains ask_run_links.origin and keeps its rows', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  assert.ok(SCHEMA_VERSION >= 111);
  assert.ok(cols(db, 'ask_run_links').includes('origin'), 'a fresh DB has it');
  db.exec("INSERT INTO ask_threads (id, title, created_at, updated_at) VALUES ('ask_00000001', 'kept', 't', 't')");
  db.exec("INSERT INTO ask_run_links (thread_id, run_id, status, created_at) VALUES ('ask_00000001', 'run-1', 'running', 't')");
  db.exec('ALTER TABLE ask_run_links DROP COLUMN origin; PRAGMA user_version = 110');
  migrate(db);
  assert.equal(version(db), SCHEMA_VERSION);
  assert.ok(cols(db, 'ask_run_links').includes('origin'));
  assert.deepEqual({ ...db.prepare("SELECT status, origin FROM ask_run_links WHERE thread_id = 'ask_00000001' AND run_id = 'run-1'").get() },
    { status: 'running', origin: null });
});
