// test/pr-review-gate-walk.test.mjs
// The pr-review plugin's default workflow walked through the real orchestrator in mock mode on a
// two-commit repo: task -> gate -> four reviewers -> challenge -> or -> End. A code change reaches
// End with the challenge's output; a docs-only change reaches End with the skip note, and nothing
// else runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readPipelineExtras } from '../src/core/artifacts.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';

useTempHome(after);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = JSON.parse(readFileSync(join(ROOT, 'plugins', 'pr-review', 'workflows', 'default.json'), 'utf8'));
const SCRIPTS_DIR = join(ROOT, 'plugins', 'pr-review', 'scripts');
const AGENTS_DIR = join(ROOT, 'plugins', 'pr-review', 'agents');
const REVIEWERS = ['n_sec', 'n_core', 'n_tests', 'n_design'];
const PROMPT = 'Review this pull request. The run\'s checkout is its head (abc1234): diff it against `HEAD~1` with `git diff HEAD~1...HEAD`. Say what is wrong.';

function repoWith(rel, text) {
  const dir = gitDir('prgatewalk');
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), text);
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'change'], { cwd: dir });
  return dir;
}

async function walk(id, projectDir) {
  await writeGraphWorkflow({ ...template, id, name: 'PR review walk' });
  const bindings = {};
  const orch = createOrchestrator({
    projectDir, workflowId: id, prompt: PROMPT, claude: { mock: true }, auto: true, scriptsDir: SCRIPTS_DIR, agentsDir: AGENTS_DIR,
    runners: { verifier: (ctx) => { bindings[ctx.nodeId] = ctx.bindings; return runAgentExecution(ctx); } },
  });
  const res = await orch.run();
  return { res, state: orch.getState(), bindings };
}

const ranNodes = (state) => state.steps.map((s) => s.nodeId);

let code = null;
let docs = null;

test('walk: a code change runs task, gate, the four reviewers, challenge, or and End in mock mode', { timeout: 120000 }, async () => {
  code = await walk('wf_pr_review_walk_code', repoWith('src/feature.mjs', 'export const x = 1; // gate-walk-marker\n'));
  assert.equal(code.res.status, 'done', String(code.res.detail));
  assert.equal(code.state.endReached, true);
  for (const id of ['n_gate', ...REVIEWERS, 'n_chal']) {
    assert.equal(ranNodes(code.state).filter((n) => n === id).length, 1, `${id} ran once`);
  }
  for (const id of REVIEWERS) {
    const b = code.bindings[id];
    assert.match(readFileSync(b.diff.path, 'utf8'), /gate-walk-marker/, id);
    assert.equal(JSON.parse(readFileSync(b.scan.path, 'utf8')).version, 1, id);
  }
  for (const port of ['security', 'core', 'tests', 'design', 'diff', 'scan']) {
    const p = code.bindings.n_chal?.[port]?.path;
    assert.ok(p && existsSync(p), `n_chal.${port}`);
  }
  assert.equal(basename(code.state.result.path), 'pr-challenged-cycle1.md');
});

test('walk: a docs-only change ends at End through skipped and starts nothing else', { timeout: 120000 }, async () => {
  docs = await walk('wf_pr_review_walk_docs', repoWith('docs/notes.md', '# Notes\n\nSome words.\n'));
  assert.equal(docs.res.status, 'done', String(docs.res.detail));
  assert.equal(docs.state.endReached, true);
  assert.equal(basename(docs.state.result.path), 'pr-skip-cycle1.md');
  const extra = ranNodes(docs.state).filter((n) => !['preflight', 'n_task', 'n_gate', 'n_out', 'n_end', 'done'].includes(n));
  assert.deepEqual(extra, []);
});

const POSTED = (x) => x.kind === 'impl' || x.kind === 'impl-review' || !x.kind;

test('walk: no verdict of the gate, the reviewers or the challenge is a review the automation would post', () => {
  for (const r of [code, docs]) {
    assert.equal(r.res.status, 'done', String(r.res.detail));
    assert.deepEqual(readPipelineExtras(r.state.id).reviews.filter(POSTED), []);
  }
  const kinds = readPipelineExtras(code.state.id).reviews.map((x) => x.kind);
  for (const k of ['pr-security-review', 'pr-core-review', 'pr-tests-review', 'pr-design-review', 'pr-challenge']) {
    assert.ok(kinds.includes(k), `${k} in ${kinds.join(', ')}`);
  }
});
