// v116 (plan 08, C7, 08-5): the ladder closes the old Shaper work once, after a backup of the database taken before its
// transaction. With no old work there is no backup and no notice; a backup that cannot be written stops the upgrade.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getDb, migrate, SCHEMA_VERSION, _resetForTests } from '../src/core/db.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedOldShaperWork } from './helpers/old-shaper-seed.mjs';

useTempHome(after);
const homes = [];
after(() => { _resetForTests(); for (const h of homes) { try { chmodSync(h, 0o755); } catch { /* gone */ } rmSync(h, { recursive: true, force: true }); } });

/** A database file stamped 115 in a home of its own, seeded or not, closed. → its path. */
function v115File({ seed }) {
  const home = mkdtempSync(join(tmpdir(), 'worca-cc-v116-'));
  homes.push(home);
  process.env.WORCA_HOME = home;
  _resetForTests();
  const db = getDb();
  if (seed) seedOldShaperWork(db, { folders: false });
  const file = db.prepare('PRAGMA database_list').all().find((r) => r.name === 'main').file;
  db.exec('PRAGMA user_version = 115');
  _resetForTests();
  return file;
}
const notices = (db) => db.prepare("SELECT message FROM notifications WHERE title = 'Old Shaper work closed'").all();

test('SCHEMA_VERSION is past 116 (117: chat flow, run_sequences.grow)', () => {
  assert.ok(SCHEMA_VERSION >= 117);
});

test('a v115 database with no old work reaches 116 with no backup and no notice', () => {
  const file = v115File({ seed: false });
  const db = getDb();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.ok(!existsSync(`${file}.pre-v116.bak`));
  assert.deepEqual(notices(db), []);
  assert.equal(db.prepare("SELECT 1 FROM store_meta WHERE key = 'old-shaper-closed'").get(), undefined);
});

test('with old work: the backup exists before the first change', () => {
  const file = v115File({ seed: true });
  const db = getDb();
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(db.prepare("SELECT status FROM pipelines WHERE id = 'r_paused'").get().status, 'stopped');
  const bak = new DatabaseSync(`${file}.pre-v116.bak`, { readOnly: true });
  try {
    assert.equal(bak.prepare('PRAGMA user_version').get().user_version, 115);
    assert.equal(bak.prepare("SELECT status FROM pipelines WHERE id = 'r_paused'").get().status, 'paused');
  } finally { bak.close(); }
  assert.equal(notices(db).length, 1);
  assert.equal(JSON.parse(db.prepare("SELECT data FROM store_meta WHERE key = 'old-shaper-closed'").get().data).backup, `${file}.pre-v116.bak`);
});

test('the upgrade stops with the sentence of C7 when the backup cannot be written, and the version stays 115', () => {
  const file = v115File({ seed: true });
  const dir = join(file, '..');
  const plain = new DatabaseSync(file);
  plain.exec('PRAGMA journal_mode = DELETE');   // no -wal/-shm to create in a folder that cannot be written
  plain.close();
  chmodSync(dir, 0o555);
  const db = new DatabaseSync(file);
  try {
    assert.throws(() => migrate(db), (err) => {
      assert.equal(err.message.split(': ')[0], `worca cannot take the pre-v116 database backup at ${file}.pre-v116.bak`);
      assert.match(err.message, /\. This upgrade closes old Shaper work, so it refuses to run without one\. Free disk space or make /);
      assert.ok(err.message.endsWith(`make ${dir} writable and start worca again.`), err.message);
      return true;
    });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 115);
    assert.equal(db.prepare("SELECT status FROM pipelines WHERE id = 'r_paused'").get().status, 'paused');
  } finally { db.close(); chmodSync(dir, 0o755); }
});

test('a second start changes nothing', () => {
  v115File({ seed: true });
  const db = getDb();
  const snap = () => JSON.stringify(['pipelines', 'scheduled_runs', 'schedules', 'shape_features', 'notifications', 'store_meta', 'pipeline_events']
    .map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()));
  const before = snap();
  migrate(db);
  _resetForTests();
  const again = getDb();
  assert.equal(again.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  assert.equal(JSON.stringify(['pipelines', 'scheduled_runs', 'schedules', 'shape_features', 'notifications', 'store_meta', 'pipeline_events']
    .map((t) => again.prepare(`SELECT * FROM ${t} ORDER BY 1`).all())), before);
});

test('a preset alone is old work too (Δ11): the backup is taken and the notice names it', () => {
  const home = mkdtempSync(join(tmpdir(), 'worca-cc-v116-'));
  homes.push(home);
  process.env.WORCA_HOME = home;
  _resetForTests();
  const first = getDb();
  first.prepare("INSERT INTO run_presets (id, name, setup, created_at, updated_at) VALUES ('rp_000000000009', 'Old', ?, 'x', 'x')")
    .run(JSON.stringify({ workflowId: 'wf_shape_ux' }));
  const file = first.prepare('PRAGMA database_list').all().find((r) => r.name === 'main').file;
  first.exec('PRAGMA user_version = 115');
  _resetForTests();
  const db = getDb();
  assert.ok(existsSync(`${file}.pre-v116.bak`));
  assert.deepEqual(notices(db).map((r) => r.message), [`1 preset now uses the default workflow. A copy of the database from before is at ${file}.pre-v116.bak.`]);
});
