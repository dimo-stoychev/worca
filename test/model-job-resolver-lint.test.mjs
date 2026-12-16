// test/model-job-resolver-lint.test.mjs — every job picks its model through ONE resolver (src/core/model-roles.mjs
// resolveJobModel / modelForJob), and only src/core/settings-cascade.mjs reads a `models.*` setting. The lower-level
// helpers keep an exact per-file count map, each entry with why it is not a job pick, so a new bypass cannot hide.
//
// COMMENTS ARE STRIPPED BEFORE MATCHING (as in test/model-pick-cleaner-single.test.mjs). Definitions are excluded by the
// `(?<!function\s)` look-behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { posix } from './helpers/posix-path.mjs';

const ROOTS = ['src', 'ui'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'vendor']);
const CASCADE = 'src/core/settings-cascade.mjs';

function files() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      if (SKIP_DIRS.has(e)) continue;
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(mjs|js)$/.test(e)) out.push(posix(p));
    }
  };
  for (const r of ROOTS) walk(r);
  return out;
}

/** Blank out line and block comments, preserving line count. */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:"'`\\])\/\/[^\n]*/g, (m, p1) => p1 + ' '.repeat(m.length - p1.length));
}

const SOURCES = new Map(files().map((f) => [f, stripComments(readFileSync(f, 'utf8'))]));

const RAW_READ = /resolveSetting\(\s*['"`]models\./g;
const call = (name) => new RegExp(`(?<!function\\s)\\b${name}\\s*\\(`, 'g');
/** file:line of every match of `re` outside `allowed` files. */
function hits(re, allowed = new Set()) {
  const out = [];
  for (const [f, src] of SOURCES) {
    if (allowed.has(f)) continue;
    for (const m of src.matchAll(new RegExp(re.source, re.flags))) out.push(`${f}:${src.slice(0, m.index).split('\n').length}`);
  }
  return out;
}
/** { file: count } of `re` over every file. */
function counts(re) {
  const out = {};
  for (const [f, src] of SOURCES) {
    const n = (src.match(new RegExp(re.source, re.flags)) || []).length;
    if (n) out[f] = n;
  }
  return out;
}

test('self-check: each regex matches its literal samples and skips a definition', () => {
  for (const sample of ["resolveSetting(`models.${e}.ask`)", "resolveSetting( 'models.claude.ask')", 'resolveSetting("models.codex.steps.x")']) {
    assert.ok(new RegExp(RAW_READ.source).test(sample), sample);
  }
  assert.ok(!new RegExp(RAW_READ.source).test("resolveSetting('askEngine')"));
  assert.ok(call('withRole').test('withRole(x, y)'));
  assert.ok(call('utilityModelFor').test('  utilityModelFor(engine, job)'));
  assert.ok(!call('utilityModelFor').test('export function utilityModelFor(engine, job, scope = null) {'));
  assert.ok(!call('withRole').test('const withRoleCount = 1'));
  assert.ok(SOURCES.size > 100, 'the walker reads the tree');
});

test('raw `models.*` setting reads live only in settings-cascade.mjs', () => {
  assert.deepEqual(hits(RAW_READ, new Set([CASCADE])), []);
  assert.ok((counts(RAW_READ)[CASCADE] || 0) >= 1, 'the cascade still reads them (jobSlotPair, stepSlotLayers)');
});

test('the old role helpers are gone: withRole, roleModelFor, withScanRole, resolvedModelPair, defragSlotPair', () => {
  for (const name of ['withRole', 'roleModelFor', 'withScanRole', 'resolvedModelPair']) assert.deepEqual(hits(call(name)), [], name);
  assert.deepEqual(hits(call('defragSlotPair'), new Set([CASCADE])), []);
});

test('utilityModelFor: the cascade\'s own slot reader plus the role-less second-opinion reads', () => {
  assert.deepEqual(counts(call('utilityModelFor')), {
    [CASCADE]: 1,                         // jobSlotPair: every job's slot read
    'src/core/workflows.mjs': 1,          // the second opinion's slot: role-less, never a job pick (model-jobs.mjs secondOpinion)
  });
});

test('resolveRolePick: the resolver and the run-defaults view only (the Shaper team\'s fill role left in 08-12a)', () => {
  assert.deepEqual(counts(call('resolveRolePick')), {
    'src/core/model-roles.mjs': 3,            // resolveJobModel's role and Worca-default reads, stepRolePick
    'ui/routes/new-run/run-defaults.mjs': 1,  // shows what each role resolves to; no job pick
  });
});

test('roleDefaultFor: Worca\'s role defaults are read by the resolver and a few named step and display paths', () => {
  assert.deepEqual(counts(call('roleDefaultFor')), {
    'src/core/model-roles.mjs': 2,            // resolveRolePick's floor, roleUnsetMessage's default label
    'src/core/run-harness.mjs': 2,            // _nodeModelPair's frozen-cell default, the broker preflight's model list
    'src/core/workflows.mjs': 1,              // roleFor's Auto arm (Auto skips the person's roles)
    'src/core/memory-defrag-model.mjs': 1,    // defragDefaultModel: Settings › Memory's "(default)"
    'src/core/setup/apply.mjs': 1,            // the setup guide's role tests: a job with no pick is tested on Worca's pick
  });
});
