// test/pr-review-walk-proof.test.mjs
// Proof that the PR review workflow shape walks: a script gate hands one diff to four
// reviewers, a challenger, and an assemble script, all through the real orchestrator in
// mock mode on a two-commit repo. The fixture lives in test/fixtures/pr-review-walk.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readPipelineExtras, listArtifacts } from '../src/core/artifacts.mjs';
import { normalizeReview } from '../src/core/protocol.mjs';
import { buildReview } from '../src/core/automations.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { loadScriptRegistry } from '../src/core/script-registry.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';
import { firstAddedLines } from './fixtures/pr-review-walk/scripts/proofAssemble.mjs';

useTempHome(after);

const FIX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'pr-review-walk');
const AGENTS_DIR = join(FIX, 'agents');
const SCRIPTS_DIR = join(FIX, 'scripts');
const template = JSON.parse(readFileSync(join(FIX, 'workflow.json'), 'utf8'));
const REVIEWERS = ['n_sec', 'n_core', 'n_tests', 'n_design'];

const bindingsByNode = {};
let run = null;

function twoCommitRepo() {
  const dir = gitDir('prwalk');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'feature.mjs'),
    'export function parse(input) {\n  // walk-proof-marker\n  return input.trim();\n}\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'feature'], { cwd: dir });
  return dir;
}

before(async () => {
  const projectDir = twoCommitRepo();
  await writeGraphWorkflow(template);
  const orch = createOrchestrator({
    projectDir, workflowId: template.id, prompt: 'review the change', claude: { mock: true }, auto: true,
    scriptsDir: SCRIPTS_DIR, agentsDir: AGENTS_DIR,
    runners: {
      verifier: (ctx) => { bindingsByNode[ctx.nodeId] = ctx.bindings; return runAgentExecution(ctx); },
    },
  });
  const res = await orch.run();
  run = { res, state: orch.getState() };
});

test('walk fixture: the graph validates against its own script and agent sidecars', () => {
  const agents = loadAgentRegistry(AGENTS_DIR);
  const scripts = loadScriptRegistry({ scriptsDir: SCRIPTS_DIR, userScriptsDir: null, includePlugins: false, agentKeys: null });
  const v = validateGraph(template, registryPortsFn(agents, scripts));
  assert.deepEqual(v.errors, []);
});

test('walk: gate, four reviewers, challenge, assemble and End run on a two-commit repo in mock mode', { timeout: 120000 }, () => {
  assert.equal(run.res.status, 'done', run.res.error);
  assert.equal(run.state.endReached, true);
  assert.deepEqual(run.state.warnings, []);
  for (const id of ['n_gate', ...REVIEWERS, 'n_chal', 'n_asm', 'n_end']) {
    const rows = run.state.steps.filter((s) => s.nodeId === id);
    assert.equal(rows.length, 1, `${id} ran once`);
  }
});

test('walk: every reviewer is handed the gate\'s diff file with the second commit\'s change', () => {
  for (const id of REVIEWERS) {
    const p = bindingsByNode[id]?.diff?.path;
    assert.ok(p, `${id} has a diff binding`);
    assert.ok(existsSync(p), `${id} diff file exists`);
    assert.match(readFileSync(p, 'utf8'), /walk-proof-marker/);
  }
});

test('walk: the assemble script receives the challenged issues, the diff and every reviewer verdict', async () => {
  const id = run.state.id;
  const arts = await listArtifacts(id);
  const env = arts.find((a) => a.relPath === 'scripts/n_asm-c1.envelope.json');
  assert.ok(env, JSON.stringify(arts));
  const dir = dirname(reviewPath());
  const envelope = JSON.parse(readFileSync(join(dir, env.relPath), 'utf8'));
  const inputIds = Array.isArray(envelope.inputs) ? envelope.inputs.map((i) => i.id ?? i) : Object.keys(envelope.inputs);
  assert.ok(inputIds.includes('challenged') && inputIds.includes('diff'), JSON.stringify(envelope.inputs));
  const review = readFileSync(reviewPath(), 'utf8');
  const line = review.split('\n').find((l) => l.startsWith('received:'));
  assert.ok(line, 'the received audit line is present');
  for (const f of ['security-review-cycle1.json', 'core-review-cycle1.json', 'tests-review-cycle1.json', 'design-review-cycle1.json', 'challenge-cycle1.json']) {
    assert.ok(line.includes(f), `${f} in: ${line}`);
  }
  const row = implRows()[0];
  assert.ok(row.issues.some((i) => i.title === 'Unhandled empty-string input'), JSON.stringify(row.issues));
});

test('walk: the End result is the assemble review and the run leaves exactly one impl review row', () => {
  const p = run.state.result?.path;
  assert.ok(p, 'the run has a result path');
  assert.equal(p, reviewPath());
  assert.ok(existsSync(p));
  const rows = implRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'impl');
  assert.equal(rows[0].cycle, 1);
});

test('walk: the impl row is a valid verdict the review automation can post', () => {
  const row = implRows()[0];
  const n = normalizeReview(row);
  assert.equal(n.summary, row.summary);
  assert.ok(n.issues.length > 0);
  for (const i of n.issues) for (const k of ['severity', 'title', 'detail', 'location']) assert.ok(k in i, `issue has ${k}`);
  const posted = buildReview([row], { files: ['src/feature.mjs'] });
  assert.equal(posted.event, 'COMMENT');
  assert.ok(posted.body && posted.body.trim().length > 0);
  assert.ok((posted.comments || []).some((c) => c.path === 'src/feature.mjs'), JSON.stringify(posted));
  const inline = posted.comments.find((c) => c.path === 'src/feature.mjs');
  assert.equal(inline.line, 1, 'the first line the second commit added');
});

test('fixture: a file-only location is anchored to the first added line, not to the hunk start', () => {
  const diff = [
    'diff --git a/src/a.mjs b/src/a.mjs', '--- a/src/a.mjs', '+++ b/src/a.mjs',
    '@@ -1,4 +1,5 @@', ' one', ' two', '-three', '+THREE', '+four', ' five',
    '@@ -20,2 +21,3 @@', ' x', '+late', ' y',
    'diff --git a/src/gone.mjs b/src/gone.mjs', '--- a/src/gone.mjs', '+++ /dev/null', '@@ -1 +0,0 @@', '-bye',
    'diff --git a/src/b.mjs b/src/b.mjs', '--- /dev/null', '+++ b/src/b.mjs', '@@ -0,0 +1,2 @@', '+first', '+second',
  ].join('\n');
  assert.deepEqual([...firstAddedLines(diff)], [['src/a.mjs', 3], ['src/b.mjs', 1]]);
});

function implRows() {
  return readPipelineExtras(run.state.id).reviews.filter((r) => r.kind === 'impl' || r.kind === 'impl-review' || !r.kind);
}
function reviewPath() { return run.state.result.path; }
