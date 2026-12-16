// Build a plan is an ordinary seeded workflow (plan 03 D6, D13; README S15; the owner's O6, O7): nothing is keyed on
// its id or its name. Only its own file and the seed lines in db.mjs name it, and "takes a plan" is read from the graph.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ALLOWED = new Set(['src/core/graph/build-plan-workflow.mjs', 'src/core/db.mjs']);
const NAMES = ['wf_build_plan', 'BUILD_PLAN_WORKFLOW_ID', 'Build a plan'];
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

test('nothing outside its own file and the seed lines names Build a plan', () => {
  const hits = [];
  let scanned = 0;
  for (const top of ['src', 'ui', 'tools']) {
    for (const p of files(join(ROOT, top))) {
      const rel = relative(ROOT, p).split(sep).join('/');
      scanned += 1;
      if (ALLOWED.has(rel)) continue;
      const text = readFileSync(p, 'utf8');
      for (const name of NAMES) if (text.includes(name)) hits.push(`${rel}: ${name}`);
    }
  }
  assert.ok(scanned > 100, `scanned ${scanned} files`);
  assert.deepEqual(hits, [], hits.join('\n'));
  // The two allowed files really are the ones that name it (a moved seed would leave this scan blind).
  assert.match(readFileSync(join(ROOT, 'src/core/graph/build-plan-workflow.mjs'), 'utf8'), /'wf_build_plan'/);
  assert.match(readFileSync(join(ROOT, 'src/core/db.mjs'), 'utf8'), /GRAPH_BUILD_PLAN_WORKFLOW/);
});

test('takes a plan is read from the graph only', () => {
  const src = readFileSync(join(ROOT, 'src/shared/graph/takes-plan.mjs'), 'utf8');
  assert.doesNotMatch(src, /wf_/);
  assert.match(src, /planStoreSeed/);
});
