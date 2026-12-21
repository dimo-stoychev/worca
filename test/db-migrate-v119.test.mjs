// test/db-migrate-v119.test.mjs — v119: old conflict-resolve runs become by:'resolve' rounds of the run they fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, SCHEMA_VERSION } from '../src/core/db.mjs';

const fresh = () => { const db = new DatabaseSync(':memory:'); migrate(db); return db; };
const add = (db, id, startedAt, title, branch, archived = null) => {
  const b = typeof branch === 'string' ? branch : JSON.stringify(branch);
  db.prepare('INSERT INTO pipelines (id, project_key, title, branch, started_at, archived_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, 'p-00000001', title, b, startedAt, archived);
};
const branchOf = (db, id) => db.prepare('SELECT branch FROM pipelines WHERE id = ?').get(id).branch;
const roundOf = (db, id) => JSON.parse(branchOf(db, id)).roundOf;
const remigrate = (db) => { db.exec('PRAGMA user_version = 118'); migrate(db); };

test('a fresh DB is stamped 119 or later', () => {
  const db = fresh();
  assert.ok(SCHEMA_VERSION >= 119);
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});

test("an old resolve run becomes a by:'resolve' round of its origin; numbers follow the origin's highest round, in start order", () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'feat/o' });
  add(db, 'W', '2026-01-02T00:00:00Z', 'watch', { name: 'feat/o', roundOf: { pipelineId: 'O', round: 2, request: 'fix ci', by: 'watch' } });
  add(db, 'A', '2026-01-03T00:00:00Z', 'Resolve conflicts with dev: O', { name: 'feat/o', resolves: { runId: 'O' } });
  add(db, 'B', '2026-01-04T00:00:00Z', 'something else', { name: 'feat/o', resolves: { runId: 'A' }, mergeIn: { ref: 'origin/main' } });
  const w = branchOf(db, 'W');
  remigrate(db);
  assert.deepEqual(roundOf(db, 'A'), { pipelineId: 'O', round: 3, request: 'Resolve conflicts with dev', by: 'resolve' });
  assert.deepEqual(roundOf(db, 'B'), { pipelineId: 'O', round: 4, request: 'Resolve conflicts with origin/main', by: 'resolve' });
  assert.equal(branchOf(db, 'W'), w);
});

test('never rewrites a row that has roundOf, valid or not; skips self, missing parent, non-JSON branch', () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'x' });
  add(db, 'R1', '2026-01-02T00:00:00Z', 't', { resolves: { runId: 'O' }, roundOf: { pipelineId: 'O', round: 2, request: 'r', by: 'watch' } });
  add(db, 'R2', '2026-01-03T00:00:00Z', 't', { resolves: { runId: 'O' }, roundOf: { round: 1 } });
  add(db, 'S', '2026-01-04T00:00:00Z', 't', { resolves: { runId: 'S' } });
  add(db, 'M', '2026-01-05T00:00:00Z', 't', { resolves: { runId: 'nope' } });
  add(db, 'J', '2026-01-06T00:00:00Z', 't', 'not json');
  add(db, 'L', '2026-01-07T00:00:00Z', 'Resolve conflicts with dev: O', { resolves: { runId: 'O' } });
  const ids = ['R1', 'R2', 'S', 'M', 'J'];
  const before = ids.map((i) => branchOf(db, i));
  remigrate(db);
  assert.deepEqual(ids.map((i) => branchOf(db, i)), before);
  assert.deepEqual(roundOf(db, 'L'), { pipelineId: 'O', round: 3, request: 'Resolve conflicts with dev', by: 'resolve' }, 'a later row is still backfilled');
});

test('a fix of a stored round takes the round\'s origin, one hop', () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'feat/o' });
  add(db, 'W', '2026-01-02T00:00:00Z', 'watch', { name: 'feat/o', roundOf: { pipelineId: 'O', round: 2, request: 'fix ci', by: 'watch' } });
  add(db, 'C', '2026-01-03T00:00:00Z', 'Resolve conflicts with dev: W', { name: 'feat/o', resolves: { runId: 'W' } });
  remigrate(db);
  assert.deepEqual(roundOf(db, 'C'), { pipelineId: 'O', round: 3, request: 'Resolve conflicts with dev', by: 'resolve' });
});

test('idempotent', () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'x' });
  add(db, 'A', '2026-01-02T00:00:00Z', 'Resolve conflicts with dev: O', { resolves: { runId: 'O' } });
  add(db, 'B', '2026-01-03T00:00:00Z', 'Resolve conflicts with dev: A', { resolves: { runId: 'A' } });
  remigrate(db);
  const first = ['O', 'A', 'B'].map((i) => branchOf(db, i));
  remigrate(db);
  assert.deepEqual(['O', 'A', 'B'].map((i) => branchOf(db, i)), first);
});

test('a minimal hand-seeded DB without a branch column still migrates', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE pipelines (id TEXT PRIMARY KEY)');
  db.exec('PRAGMA user_version = 117');
  assert.doesNotThrow(() => migrate(db));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
});

test('archived rows are included', () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'x' }, '2026-02-01T00:00:00Z');
  add(db, 'A', '2026-01-02T00:00:00Z', 'Resolve conflicts with dev: O', { resolves: { runId: 'O' } }, '2026-02-01T00:00:00Z');
  remigrate(db);
  assert.deepEqual(roundOf(db, 'A'), { pipelineId: 'O', round: 2, request: 'Resolve conflicts with dev', by: 'resolve' });
});

test('a row that throws is skipped; later rows are still backfilled', () => {
  const db = fresh();
  add(db, 'O', '2026-01-01T00:00:00Z', 'origin', { name: 'x' });
  add(db, 'A', '2026-01-02T00:00:00Z', 'Resolve conflicts with dev: O', { resolves: { runId: 'O' } });
  add(db, 'B', '2026-01-03T00:00:00Z', 'Resolve conflicts with dev: O', { resolves: { runId: 'O' } });
  // A trigger stands in for any per-row failure: the update of A aborts.
  db.exec("CREATE TRIGGER boom BEFORE UPDATE ON pipelines WHEN NEW.id = 'A' BEGIN SELECT RAISE(ABORT, 'boom'); END");
  remigrate(db);
  assert.equal(roundOf(db, 'A'), undefined);
  assert.deepEqual(roundOf(db, 'B'), { pipelineId: 'O', round: 2, request: 'Resolve conflicts with dev', by: 'resolve' });
});
