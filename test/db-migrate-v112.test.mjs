// test/db-migrate-v112.test.mjs — ask_threads.widgets (plan 01, S4): the chat's widget column, one JSON document per
// chat (src/core/chat-widgets/store.mjs); NULL = none. A comment-only rung: the column comes from INCREMENTAL_COLUMNS,
// added by the hoisted repairSchemaGaps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const version = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('v112: a v111 DB gains ask_threads.widgets and keeps its rows', () => {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  assert.ok(SCHEMA_VERSION >= 112);
  assert.ok(cols(db, 'ask_threads').includes('widgets'), 'a fresh DB has it');
  db.exec("INSERT INTO ask_threads (id, title, created_at, updated_at) VALUES ('ask_00000001', 'kept', 't', 't')");
  db.exec('ALTER TABLE ask_threads DROP COLUMN widgets; PRAGMA user_version = 111');
  migrate(db);
  assert.equal(version(db), SCHEMA_VERSION);
  assert.ok(cols(db, 'ask_threads').includes('widgets'));
  assert.deepEqual({ ...db.prepare("SELECT title, widgets FROM ask_threads WHERE id = 'ask_00000001'").get() },
    { title: 'kept', widgets: null });
});
