// v113: seed AND refresh the shipped Build a plan workflow (wf_build_plan, plan 03 C8, README S15) as a v2 row — the
// V60 (Promo video) shape for a fifth shipped graph. A fresh DB and a DB stamped at v112 both gain it; an archived row
// or a user's own live row holding the id is never resurrected or rewritten; a user-edited seed is left alone by the
// refresh that runs on every later bump.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { migrate, getDb, SCHEMA_VERSION } from '../src/core/db.mjs';
import { listWorkflows } from '../src/core/workflows.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { realPortsFn } from './helpers/graph-ports.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { checkRows } from './helpers/rows.mjs';
import {
  GRAPH_BUILD_PLAN_WORKFLOW as CUR, BUILD_PLAN_WORKFLOW_ID as ID, buildPlanGraphFingerprint,
} from '../src/core/graph/build-plan-workflow.mjs';

useTempHome(after);

const rowFor = (db) => db.prepare('SELECT * FROM workflows WHERE id = ?').get(ID);
const freshMigrated = () => { const db = new DatabaseSync(':memory:'); migrate(db); return db; };

test('a fresh home lists wf_build_plan under the coding domain, and the stored graph validates', async () => {
  assert.ok(SCHEMA_VERSION >= 113);
  assert.equal(getDb().prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
  const listed = (await listWorkflows()).find((w) => w.id === ID);
  assert.ok(listed, 'listed in the Workflows Library');
  assert.equal(listed.name, 'Build a plan');
  assert.equal(listed.domain, 'coding');
  assert.equal(listed.version, 2);

  const db = freshMigrated();
  try {
    const row = rowFor(db);
    assert.equal(row.origin, null, 'a worca seed, not a plugin row');
    assert.equal(row.archived_at, null);
    const graph = JSON.parse(row.graph);
    assert.equal(buildPlanGraphFingerprint(graph), buildPlanGraphFingerprint(CUR));
    const { errors } = validateGraph({ ...CUR, nodes: graph.nodes, wires: graph.wires }, realPortsFn());
    assert.deepEqual(errors, [], JSON.stringify(errors, null, 1));
  } finally { db.close(); }
});

test('v113: a v112 DB gains the Build a plan row and keeps its rows', () => {
  const db = freshMigrated();
  try {
    db.prepare(`INSERT INTO workflows (id, name, version, domain, origin, steps, feedbacks, graph, created_at, updated_at, archived_at)
      VALUES ('wf_user_mine', 'Mine', 2, 'coding', NULL, '[]', '[]', '{"nodes":[],"wires":[]}', 't', 't', NULL)`).run();
    const before = db.prepare('SELECT * FROM workflows WHERE id <> ? ORDER BY id').all(ID);
    assert.ok(before.length >= 4, 'the other seeds and the user row are there');
    db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
    db.exec('PRAGMA user_version = 112');
    migrate(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const row = rowFor(db);
    assert.ok(row, 'seeded on the ladder');
    assert.equal(row.name, 'Build a plan');
    assert.equal(row.domain, 'coding');
    assert.equal(buildPlanGraphFingerprint(JSON.parse(row.graph)), buildPlanGraphFingerprint(CUR));
    assert.deepEqual(db.prepare('SELECT * FROM workflows WHERE id <> ? ORDER BY id').all(ID), before,
      'the other seeds and the user row are byte-identical');
  } finally { db.close(); }
});

test('a database dev stamped 113 (its v113 was pipelines.started_by_source, with no Build a plan row) gains the row', () => {
  const db = freshMigrated();
  try {
    db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
    db.exec('PRAGMA user_version = 113');
    migrate(db);
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, SCHEMA_VERSION);
    const row = rowFor(db);
    assert.ok(row, 'seeded: it has started_by_source, so dev stamped it');
    assert.equal(buildPlanGraphFingerprint(JSON.parse(row.graph)), buildPlanGraphFingerprint(CUR));
  } finally { db.close(); }
});

test('INSERT OR IGNORE: an archived row or a user\'s own live row holding the id is never resurrected or rewritten', async () => {
  const holding = (archivedAt) => {
    const db = freshMigrated();
    db.prepare('DELETE FROM workflows WHERE id = ?').run(ID);
    db.prepare(`INSERT INTO workflows (id, name, version, domain, origin, steps, feedbacks, graph, created_at, updated_at, archived_at)
      VALUES (?, 'Mine', 2, 'coding', NULL, '[]', '[]', '{"nodes":[],"wires":[]}', 't', 't', ?)`).run(ID, archivedAt);
    db.exec('PRAGMA user_version = 112');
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
    { name: 'a user\'s own live row with the id is left byte-identical', run: () => {
      const db = holding(null);
      try {
        const row = rowFor(db);
        assert.equal(row.name, 'Mine');
        assert.equal(row.graph, '{"nodes":[],"wires":[]}', 'not a shipped shape: the refresh leaves it alone');
      } finally { db.close(); }
    } },
  ]);
});

test('the refresh on a later bump leaves a user-edited seed and a pinned current seed alone', async () => {
  await checkRows([
    { name: 'a seed the user re-wired (a shape worca never shipped) is not touched', run: () => {
      const db = freshMigrated();
      try {
        const edited = { nodes: CUR.nodes, wires: CUR.wires.filter((w) => w.id !== 'w3') };
        db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify(edited), ID);
        db.exec('PRAGMA user_version = 112');
        migrate(db);
        assert.deepEqual(JSON.parse(rowFor(db).graph), edited);
      } finally { db.close(); }
    } },
    { name: 'the current shape with a user\'s model pin and viewport keeps both', run: () => {
      const db = freshMigrated();
      try {
        const nodes = CUR.nodes.map((n) => (n.id === 'n_review' ? { ...n, config: { ...n.config, model: 'opus-pinned' } } : n));
        const stored = { nodes, wires: CUR.wires, canvas: { x: 10, y: 20, scale: 0.7 } };
        db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(JSON.stringify(stored), ID);
        db.exec('PRAGMA user_version = 112');
        migrate(db);
        assert.deepEqual(JSON.parse(rowFor(db).graph), stored);
      } finally { db.close(); }
    } },
  ]);
});
