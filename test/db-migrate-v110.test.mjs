// test/db-migrate-v110.test.mjs — ask_threads.active_design_id (several designs per chat, docs/design.md): the chat's
// active design. A comment-only rung: the column comes from INCREMENTAL_COLUMNS, added by the hoisted repairSchemaGaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const version = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('v110: a v109 DB gains ask_threads.active_design_id and keeps its rows', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  assert.ok(SCHEMA_VERSION >= 110);
  assert.ok(cols(db, 'ask_threads').includes('active_design_id'), 'a fresh DB has it');
  db.exec("INSERT INTO ask_threads (id, title, created_at, updated_at) VALUES ('ask_00000001', 'kept', 't', 't')");
  db.exec('ALTER TABLE ask_threads DROP COLUMN active_design_id; PRAGMA user_version = 109');
  migrate(db);
  assert.equal(version(db), SCHEMA_VERSION);
  assert.ok(cols(db, 'ask_threads').includes('active_design_id'));
  assert.deepEqual({ ...db.prepare("SELECT title, active_design_id FROM ask_threads WHERE id = 'ask_00000001'").get() },
    { title: 'kept', active_design_id: null });
});
