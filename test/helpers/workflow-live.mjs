// test/helpers/workflow-live.mjs — a stored workflow whose live version (the workflowTests flag) differs from its draft
// row, for a test of a check that must read the workflow as the run will use it (chat flow C15). Shared by the door,
// Plan again, the growth's reader and the chat's sequence check.
//
// `live` and `draft` are `{ nodes, wires }` graphs; either one left out keeps the stored graph. The flag is on only
// inside `fn`; the row, its live version and WORCA_FLAGS are put back after it, pass or fail. The db is imported when
// called, so a file that sets its homes before importing the server gets the same module.

/** @returns {Promise<*>} what `fn` returns */
export async function withLiveVersion(id, { live = null, draft = null } = {}, fn) {
  const { getDb, tx } = await import('../../src/core/db.mjs');
  const { insertVersionTx, setLiveVersionTx } = await import('../../src/core/workflow-revisions.mjs');
  const db = getDb();
  const stored = db.prepare('SELECT graph, live_version_no FROM workflows WHERE id = ?').get(id);
  if (!stored) throw new Error(`withLiveVersion: no stored workflow ${id}`);
  const text = (g) => (g ? JSON.stringify({ nodes: g.nodes, wires: g.wires }) : stored.graph);
  const prevFlags = process.env.WORCA_FLAGS;
  const FINGERPRINT = 'test-live-version';
  try {
    process.env.WORCA_FLAGS = 'workflowTests';
    // Raw writes: a save through writeGraphWorkflow would snapshot the row while the flag is on.
    db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(text(live), id);
    tx(() => {
      const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id);
      setLiveVersionTx(id, insertVersionTx(row, { fingerprint: FINGERPRINT }));
    });
    db.prepare('UPDATE workflows SET graph = ? WHERE id = ?').run(text(draft), id);
    return await fn();
  } finally {
    db.prepare('UPDATE workflows SET graph = ?, live_version_no = ? WHERE id = ?').run(stored.graph, stored.live_version_no ?? null, id);
    db.prepare('DELETE FROM workflow_revisions WHERE workflow_id = ? AND fingerprint = ?').run(id, FINGERPRINT);
    if (prevFlags === undefined) delete process.env.WORCA_FLAGS;
    else process.env.WORCA_FLAGS = prevFlags;
  }
}
