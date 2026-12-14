// test/helpers/upgrade-snapshot.mjs — load test/fixtures/upgrade-snapshot/dev-v60.json into the current DB as a v60
// database and run the real migration, as an upgrade does.
import { readFileSync } from 'node:fs';
import { getDb, migrate, SCHEMA_VERSION } from '../../src/core/db.mjs';

export const SNAPSHOT = JSON.parse(readFileSync(new URL('../fixtures/upgrade-snapshot/dev-v60.json', import.meta.url), 'utf8'));
const ORDER = ['pipelines', 'pipeline_steps', 'schedules', 'scheduled_runs', 'shape_features', 'shape_feature_slices'];

/** The old Shaper's tables and run columns as a v60 database had them (plan 08, 08-12a: the ladder no longer makes them,
 *  so a fresh database lacks them). A recorded dev database still carries them, rows and all. */
export const V60_SHAPER_DDL = `
CREATE TABLE IF NOT EXISTS shape_features (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, project_dir TEXT NOT NULL, origin_pipeline_id TEXT NOT NULL, source_branch TEXT,
  outline TEXT NOT NULL, request_base TEXT NOT NULL DEFAULT '{}', perspectives TEXT NOT NULL DEFAULT '[]', workflow_id TEXT NOT NULL,
  approve_each INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'active', proposed INTEGER, merges INTEGER NOT NULL DEFAULT 0,
  removals INTEGER NOT NULL DEFAULT 0, replaces TEXT, replaced_by TEXT, replan_ticket_id TEXT, created_by TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ship_mode TEXT, ship_pr_url TEXT, shipped_at TEXT
);
CREATE TABLE IF NOT EXISTS shape_feature_slices (
  feature_id TEXT NOT NULL, idx INTEGER NOT NULL, slice_id TEXT, title TEXT NOT NULL, ticket_id TEXT, pipeline_id TEXT, draft_pr_url TEXT,
  PRIMARY KEY (feature_id, idx), FOREIGN KEY (feature_id) REFERENCES shape_features (id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS shape_plans (thread_id TEXT NOT NULL, card_id TEXT NOT NULL, title TEXT, created_at TEXT NOT NULL, PRIMARY KEY (thread_id, card_id));
`;
export const V60_SHAPER_RUN_COLUMNS = ['shape_stats', 'run_size'];

/** Puts the v60 Shaper tables and run columns into `db` where they are missing. */
export function addV60Shaper(db) {
  db.exec(V60_SHAPER_DDL);
  const have = new Set(db.prepare('PRAGMA table_info(pipelines)').all().map((c) => c.name));
  for (const c of V60_SHAPER_RUN_COLUMNS) if (!have.has(c)) db.exec(`ALTER TABLE pipelines ADD COLUMN ${c} TEXT`);
}

export function loadUpgradeSnapshot(snap = SNAPSHOT) {
  const db = getDb();                                  // a fresh temp home: migrated to SCHEMA_VERSION
  // Back to the recorded version (the test/db-migrate-v61.test.mjs recipe), so migrate() runs the real v61 step.
  if (snap.schemaVersion === 60 && SCHEMA_VERSION >= 61) db.exec('DROP TABLE run_group_members; DROP TABLE run_groups; PRAGMA user_version = 60');
  if (snap.schemaVersion === 60) addV60Shaper(db);
  for (const t of ORDER) {
    const rows = snap.tables[t] || [];
    if (!rows.length) continue;
    const have = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
    const cols = Object.keys(rows[0]).filter((c) => have.has(c));
    const ins = db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
    for (const r of rows) ins.run(...cols.map((c) => (r[c] === undefined ? null : r[c])));
  }
  migrate(db);
  return db;
}
