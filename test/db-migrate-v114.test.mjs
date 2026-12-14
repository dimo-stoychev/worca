// test/db-migrate-v114.test.mjs — plan 04 C1 (README S16): run_sequences and run_sequence_members, with the indexes on
// the member's ticket and pipeline. New tables, IF NOT EXISTS; no existing table changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const SEQ_COLS = ['id', 'title', 'project_key', 'project_dir', 'source_branch', 'pr_open', 'pr_mode', 'pr_url', 'stop_key',
  'ended_at', 'canceled_at', 'ask_thread_id', 'ask_card_id', 'created_by', 'created_at', 'updated_at',
  'grow'];   // v117 (chat flow C15): last, as the incremental column lands on an older table
const MEMBER_COLS = ['sequence_id', 'position', 'title', 'depends_on', 'request', 'ticket_id', 'pipeline_id', 'skipped_at', 'attempts'];
const INDEXES = ['idx_run_sequence_members_ticket', 'idx_run_sequence_members_pipeline'];
const cols = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
const version = (db) => db.prepare('PRAGMA user_version').get().user_version;
const indexes = (db, t) => db.prepare(`PRAGMA index_list(${t})`).all().map((i) => i.name);
const rows = (db, t, order) => db.prepare(`SELECT * FROM ${t} ORDER BY ${order}`).all().map((r) => ({ ...r }));
const schema = (db) => db.prepare("SELECT type, name, sql FROM sqlite_master WHERE name LIKE '%run_sequence%' ORDER BY name").all().map((r) => ({ ...r }));

const assertTables = (db) => {
  assert.deepEqual(cols(db, 'run_sequences'), SEQ_COLS);
  assert.deepEqual(cols(db, 'run_sequence_members'), MEMBER_COLS);
  for (const i of INDEXES) assert.ok(indexes(db, 'run_sequence_members').includes(i), i);
};

test('v114: a database at 113 gains run_sequences and run_sequence_members with their two indexes; a second open changes nothing', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  assert.ok(SCHEMA_VERSION >= 114);
  db.exec('DROP TABLE run_sequence_members; DROP TABLE run_sequences; PRAGMA user_version = 113');
  db.prepare(`INSERT INTO scheduled_runs (id, title, project_key, project_dir, run_at, request, status, created_at, updated_at)
    VALUES ('t-1', 'Roles', 'proj-00000001', '/p', '2026-12-03T10:00:00.000Z', '{}', 'scheduled', '2026-12-03T09:00:00.000Z', '2026-12-03T09:00:00.000Z')`).run();
  const before = rows(db, 'scheduled_runs', 'id');
  migrate(db);
  assert.equal(version(db), SCHEMA_VERSION);
  assertTables(db);
  assert.deepEqual(rows(db, 'scheduled_runs', 'id'), before, 'no existing table changes');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM run_sequences').get().n, 0);
  // The defaults of C1.
  db.prepare(`INSERT INTO run_sequences (id, title, project_key, project_dir, source_branch, created_at, updated_at)
    VALUES ('seq_000000000001', 'Team accounts', 'proj-00000001', '/p', 'main', 'x', 'x')`).run();
  db.prepare("INSERT INTO run_sequence_members (sequence_id, position, title, request) VALUES ('seq_000000000001', 1, 'Roles', '{}')").run();
  const s = db.prepare('SELECT pr_open, pr_mode FROM run_sequences').get();
  assert.deepEqual({ ...s }, { pr_open: 'none', pr_mode: 'one' });
  const m = db.prepare('SELECT depends_on, attempts FROM run_sequence_members').get();
  assert.deepEqual({ ...m }, { depends_on: '[]', attempts: '[]' });
  const shape = schema(db);
  migrate(db);
  assert.deepEqual(schema(db), shape, 'a second open changes nothing');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM run_sequence_members').get().n, 1);
});

test('v114: a database stamped 114 without the tables gets them from the schema-gap repair', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  db.exec('DROP TABLE run_sequence_members; DROP TABLE run_sequences');
  migrate(db);
  assertTables(db);
  assert.equal(version(db), SCHEMA_VERSION);
  // Only the members' table missing: it comes back with its indexes.
  db.exec('DROP TABLE run_sequence_members');
  migrate(db);
  assertTables(db);
});
