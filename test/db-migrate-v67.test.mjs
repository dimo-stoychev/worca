// test/db-migrate-v67.test.mjs — v67: the round-of index (plain runs' rounds use it). The old Shaper's notes table
// and slices.kind left the lists (08-12a).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const roundIndex = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name='idx_pipelines_round_of'").get();

test('fresh DB is at v67 or later with the round index', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  assert.ok(SCHEMA_VERSION >= 67);
  assert.ok(roundIndex(db));
});

test('a v66 DB upgrades: the round index appears', () => {
  const db = new DatabaseSync(':memory:'); migrate(db);
  db.exec('DROP INDEX idx_pipelines_round_of');
  db.exec('PRAGMA user_version = 66');
  migrate(db);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.ok(roundIndex(db));
});
