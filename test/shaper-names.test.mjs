// The Shaper is an ordinary seeded workflow (plan 07 C15, README S23; the owner's O6, O7): nothing is keyed on its id,
// its id constant or its agents' keys. Only its own graph file, the seed lines in db.mjs and the three agent sidecars
// name them; the agents' prompts, every other source file and the tools do not. The scan is plan-not-keyed's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set([
  'src/core/graph/shaper-workflow.mjs',
  'src/core/db.mjs',
  'agents/planSizer.meta.json',
  'agents/planWriter.meta.json',
  'agents/planSweep.meta.json',
]);
// Whole words: OLD_SHAPER_WORKFLOW_IDS (the old Shaper's ids) is not SHAPER_WORKFLOW_ID.
const NAMES = [/\bwf_plans\b/, /\bSHAPER_WORKFLOW_ID\b/, /\bplanSizer\b/, /\bplanWriter\b/, /\bplanSweep\b/];
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor']);
const TEXT_RE = /\.(mjs|js|cjs|json|html|css|md|py|sh)$/;

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* files(p);
    else if (e.isFile() && TEXT_RE.test(e.name)) yield p;
  }
}

test('only the graph file, the three agent files and db.mjs name wf_plans, the three agent keys or SHAPER_WORKFLOW_ID', () => {
  const hits = [];
  let scanned = 0;
  for (const top of ['src', 'ui', 'agents', 'tools']) {
    for (const p of files(join(ROOT, top))) {
      const rel = relative(ROOT, p).split(sep).join('/');
      scanned += 1;
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(p, 'utf8');
      for (const name of NAMES) if (name.test(text)) hits.push(`${rel}: ${name.source}`);
    }
  }
  assert.ok(scanned > 100, `scanned ${scanned} files`);
  assert.deepEqual(hits, [], hits.join('\n'));
  // The allowed files really are the ones that name it (a moved seed or a renamed key would leave this scan blind).
  const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
  assert.match(read('src/core/graph/shaper-workflow.mjs'), /SHAPER_WORKFLOW_ID = 'wf_plans'/);
  assert.match(read('src/core/db.mjs'), /GRAPH_SHAPER_WORKFLOW/);
  assert.match(read('agents/planSizer.meta.json'), /"key": "planSizer"/);
  assert.match(read('agents/planWriter.meta.json'), /"key": "planWriter"/);
  assert.match(read('agents/planSweep.meta.json'), /"key": "planSweep"/);
});
