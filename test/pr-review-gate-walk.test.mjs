// test/pr-review-gate-walk.test.mjs
// The pr-review plugin's skeleton workflow walked through the real orchestrator in mock mode on a
// two-commit repo: task -> gate -> or -> End. A code change reaches End with the gate's diff; a
// docs-only change reaches End with the skip note, and nothing else runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readPipelineExtras } from '../src/core/artifacts.mjs';

useTempHome(after);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = JSON.parse(readFileSync(join(ROOT, 'plugins', 'pr-review', 'workflows', 'default.json'), 'utf8'));
const SCRIPTS_DIR = join(ROOT, 'plugins', 'pr-review', 'scripts');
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
  const orch = createOrchestrator({
    projectDir, workflowId: id, prompt: PROMPT, claude: { mock: true }, auto: true, scriptsDir: SCRIPTS_DIR,
  });
  const res = await orch.run();
  return { res, state: orch.getState() };
}

const ranNodes = (state) => state.steps.map((s) => s.nodeId);

let code = null;
let docs = null;

test('walk: a code change runs task, gate, or and End in mock mode', { timeout: 120000 }, async () => {
  code = await walk('wf_pr_review_walk_code', repoWith('src/feature.mjs', 'export const x = 1;\n'));
  assert.equal(code.res.status, 'done', String(code.res.detail));
  assert.equal(code.state.endReached, true);
  assert.equal(ranNodes(code.state).filter((n) => n === 'n_gate').length, 1);
  assert.match(basename(code.state.result.path), /^pr-diff-cycle1\.md$/);
});

test('walk: a docs-only change ends at End through skipped and starts nothing else', { timeout: 120000 }, async () => {
  docs = await walk('wf_pr_review_walk_docs', repoWith('docs/notes.md', '# Notes\n\nSome words.\n'));
  assert.equal(docs.res.status, 'done', String(docs.res.detail));
  assert.equal(docs.state.endReached, true);
  assert.equal(basename(docs.state.result.path), 'pr-skip-cycle1.md');
  const extra = ranNodes(docs.state).filter((n) => !['preflight', 'n_task', 'n_gate', 'n_out', 'n_end', 'done'].includes(n));
  assert.deepEqual(extra, []);
});

test("walk: the gate's verdict is never a review the automation would post", () => {
  for (const r of [code, docs]) {
    assert.equal(r.res.status, 'done', String(r.res.detail));
    const rows = readPipelineExtras(r.state.id).reviews.filter((x) => x.kind === 'impl' || x.kind === 'impl-review' || !x.kind);
    assert.deepEqual(rows, []);
  }
});
