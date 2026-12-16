// v115: seed AND refresh the shipped Shaper workflow (wf_plans, plan 07 C15, README S2/S23) as a v2 row — the V113
// (Build a plan) shape for one more shipped graph. A fresh DB and a DB stamped at v114 both gain it; an archived row
// or a person's own live row holding the id is never resurrected or rewritten; a person-edited seed is left alone by
// the refresh that runs on every later bump, and a deleted row is not seeded again.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { migrate, getDb, SCHEMA_VERSION } from '../src/core/db.mjs';
import { listWorkflows } from '../src/core/workflows.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { realPortsFn } from './helpers/graph-ports.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { checkRows } from './helpers/rows.mjs';
import {
  GRAPH_SHAPER_WORKFLOW as CUR, SHAPER_WORKFLOW_ID as ID, shaperGraphFingerprint,
} from '../src/core/graph/shaper-workflow.mjs';

useTempHome(after);

const rowFor = (db) => db.prepare('SELECT * FROM workflows WHERE id = ?').get(ID);
const freshMigrated = () => { const db = new DatabaseSync(':memory:'); migrate(db); return db; };

test('a fresh home lists wf_plans, named Shaper, under coding, and the stored graph validates', async () => {
  assert.ok(SCHEMA_VERSION >= 115);
  assert.equal(getDb().prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const listed = (await listWorkflows()).filter((w) => w.id === ID);
  assert.equal(listed.length, 1, 'listed once in the Workflows Library');
  assert.equal(listed[0].name, 'Shaper');
  assert.equal(listed[0].domain, 'coding');
  assert.equal(listed[0].version, 2);

  const db = freshMigrated();
  try {
    const row = rowFor(db);
    assert.equal(row.origin, null, 'a worca seed, not a plugin row');
    assert.equal(row.archived_at, null);
    const graph = JSON.parse(row.graph);
    assert.equal(shaperGraphFingerprint(graph), shaperGraphFingerprint(CUR));
    const { errors } = validateGraph({ ...CUR, nodes: graph.nodes, wires: graph.wires }, realPortsFn());
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
  } finally { db.close(); }
});

test('a DB stamped at v114 migrates to the current version and gains the seed; the other seeds are untouched', () => {
  const db = freshMigrated();
  try {
    db.prepare(`INSERT INTO workflows (id, name, version, domain, origin, steps, feedbacks, graph, created_at, updated_at, archived_at)
      VALUES ('wf_user_mine', 'Mine', 2, 'coding', NULL, '[]', '[]', '{"nodes":[],"wires":[]}', 't', 't', NULL)`).run();
    const before = db.prepare('SELECT * FROM workflows WHERE id <> ? ORDER BY id').all(ID);
    assert.ok(before.length >= 5, 'the other seeds and the user row are there');
    db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
    db.exec('PRAGMA user_version = 114');
    migrate(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const row = rowFor(db);
    assert.ok(row, 'seeded on the ladder');
    assert.equal(row.name, 'Shaper');
    assert.equal(row.domain, 'coding');
    assert.equal(shaperGraphFingerprint(JSON.parse(row.graph)), shaperGraphFingerprint(CUR));
    assert.deepEqual(db.prepare('SELECT * FROM workflows WHERE id <> ? ORDER BY id').all(ID), before,
      'the other seeds and the user row are byte-identical');
  } finally { db.close(); }
});

test('INSERT OR IGNORE: an archived row or a person\'s own live row holding the id is never resurrected or rewritten', async () => {
  const holding = (archivedAt) => {
    const db = freshMigrated();
    db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
    db.prepare(`INSERT INTO workflows (id, name, version, domain, origin, steps, feedbacks, graph, created_at, updated_at, archived_at)
      VALUES (?, 'Mine', 2, 'coding', NULL, '[]', '[]', '{"nodes":[],"wires":[]}', 't', 't', ?)`).run(ID, archivedAt);
    db.exec('PRAGMA user_version = 114');
    migrate(db);
    return db;
  };
  await checkRows([
    { name: 'an archived row keeps the id and is not resurrected', run: () => {
      const db = holding('t');
      try {
        const row = rowFor(db);
        assert.equal(row.archived_at, 't');
        assert.equal(row.name, 'Mine');
        assert.equal(row.graph, '{"nodes":[],"wires":[]}');
      } finally { db.close(); }
    } },
    { name: 'a person\'s own live row with the id is left byte-identical', run: () => {
      const db = holding(null);
      try {
        const row = rowFor(db);
        assert.equal(row.name, 'Mine');
        assert.equal(row.graph, '{"nodes":[],"wires":[]}', 'not a shipped shape: the refresh leaves it alone');
      } finally { db.close(); }
    } },
  ]);
});

test('the refresh on a later bump leaves a person-edited seed and a pinned current seed alone', async () => {
  await checkRows([
    { name: 'a seed the person re-wired (a shape worca never shipped) is not touched', run: () => {
      const db = freshMigrated();
      try {
        const edited = { nodes: CUR.nodes, wires: CUR.wires.filter((w) => w.id !== 'w6') };
        db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify(edited), ID);
        db.exec('PRAGMA user_version = 114');
        migrate(db);
        assert.deepEqual(JSON.parse(rowFor(db).graph), edited);
      } finally { db.close(); }
    } },
    { name: 'the current shape with a person\'s model pin and viewport keeps both', run: () => {
      const db = freshMigrated();
      try {
        const nodes = CUR.nodes.map((n) => (n.id === 'n_sweep' ? { ...n, config: { ...n.config, model: 'opus-pinned' } } : n));
        const stored = { nodes, wires: CUR.wires, canvas: { x: 10, y: 20, scale: 0.7 } };
        db.prepare('UPDATE workflows SET graph = ?, name = ? WHERE id = ?').run(JSON.stringify(stored), 'My plans', ID);
        db.exec('PRAGMA user_version = 114');
        migrate(db);
        assert.deepEqual(JSON.parse(rowFor(db).graph), stored);
        assert.equal(rowFor(db).name, 'My plans');
      } finally { db.close(); }
    } },
  ]);
});

test('a deleted wf_plans is not brought back by a later bump', async () => {
  // Stamped at the seed's own rung or later, a bump must not re-run the INSERT (deleteWorkflow really DELETEs).
  // The stamps extend by themselves as SCHEMA_VERSION grows.
  const stamps = Array.from({ length: SCHEMA_VERSION - 114 }, (_, i) => 115 + i);
  await checkRows([
    { name: 'db.mjs seeds at its own rung, never at every bump', run: () => {
      const src = readFileSync(new URL('../src/core/db.mjs', import.meta.url), 'utf8');
      assert.ok(src.includes('if (current < 115) applySchemaV115(db);'), 'the one-shot rung is v115');
    } },
    ...stamps.map((stamped) => ({ name: `stamped ${stamped}: the deletion stands`, run: () => {
      const db = freshMigrated();
      try {
        db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
        db.exec(`PRAGMA user_version = ${stamped}`);
        migrate(db);
        assert.equal(rowFor(db), undefined);
      } finally { db.close(); }
    } })),
  ]);
});
