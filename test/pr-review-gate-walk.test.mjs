// test/pr-review-gate-walk.test.mjs
// The pr-review plugin's default workflow walked through the real orchestrator in mock mode on a
// two-commit repo: task -> gate -> four reviewers -> challenge -> assemble -> or -> End. A code change
// reaches End with the assembled review, and its one impl review row is what the automation posts; a
// docs-only change reaches End with the skip note, and nothing else runs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, existsSync, symlinkSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readPipelineExtras } from '../src/core/artifacts.mjs';
import { runAgentExecution, toolsForMeta } from '../src/core/graph/executor.mjs';
import { runOpts } from '../src/core/phases.mjs';
import { buildClaudeArgs } from '../src/core/engines/claude.mjs';
import { runScriptExecution } from '../src/core/graph/script-runner.mjs';
import { buildReview } from '../src/core/automations.mjs';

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

// The challenge verdict a real run would write: one kept major with a consequence. The mock's own verdict has none.
const KEPT_MAJOR = {
  summary: 'One issue survived the challenge.',
  issues: [{ severity: 'major', title: 'Value exported without a check', detail: 'The value is used as it comes.\n\nConsequence: a caller gets a wrong result.',
    location: 'src/feature.mjs:2', lens: 'security', consequence: 'a caller gets a wrong result.', evidence: 'read src/feature.mjs' }],
  dropped: [],
};

async function walk(id, projectDir, { graph = template, challenge = null, guardrailsId = 'confined' } = {}) {
  await writeGraphWorkflow({ ...graph, id, name: 'PR review walk' });
  const bindings = {};
  const spawns = {};
  const orch = createOrchestrator({
    projectDir, workflowId: id, prompt: PROMPT, claude: { mock: true }, auto: true, scriptsDir: SCRIPTS_DIR, agentsDir: AGENTS_DIR, guardrailsId,
    runners: {
      verifier: async (ctx) => {
        bindings[ctx.nodeId] = ctx.bindings;
        spawns[ctx.nodeId] = Object.assign(runOpts(ctx, { role: 'reviewer', prompt: 'p', allowedTools: toolsForMeta(ctx.meta) }), { __ctx: ctx });
        const r = await runAgentExecution(ctx);
        if (challenge && ctx.nodeId === 'n_chal') writeFileSync(ctx.verdict.path, JSON.stringify(challenge));
        return r;
      },
      script: (ctx) => { bindings[ctx.nodeId] = ctx.bindings; return runScriptExecution(ctx); },
    },
  });
  const res = await orch.run();
  return { res, state: orch.getState(), bindings, spawns };
}

const ranNodes = (state) => state.steps.map((s) => s.nodeId);
const POSTED = (x) => x.kind === 'impl' || x.kind === 'impl-review' || !x.kind;
const posted = (r) => readPipelineExtras(r.state.id).reviews.filter(POSTED);
const codeRepo = () => repoWith('src/feature.mjs', 'export const x = 1; // gate-walk-marker\nexport const y = x;\n');

let code = null;
let docs = null;

test('walk: a code change runs task, gate, four reviewers, challenge, assemble, or and End in mock mode', { timeout: 120000 }, async () => {
  code = await walk('wf_pr_review_walk_code', codeRepo());
  assert.equal(code.res.status, 'done', String(code.res.detail));
  assert.equal(code.state.endReached, true);
  for (const id of ['n_gate', 'n_hold', ...REVIEWERS, 'n_chal', 'n_asm']) {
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
  for (const port of ['challenged', 'diff', 'scan']) {
    const p = code.bindings.n_asm?.[port]?.path;
    assert.ok(p && existsSync(p), `n_asm.${port}`);
  }
  assert.equal(basename(code.bindings.n_asm.challenged.path), 'pr-challenged-cycle1.md');
  assert.equal(basename(code.state.result.path), 'pr-review-cycle1.md');
  const rows = posted(code);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, 'impl');
  // The mock's canned issue names no consequence, so the code rule drops it: nothing is posted, and the score is 100.
  const issues = JSON.parse(readFileSync(join(dirname(code.state.result.path), 'pr-issues-cycle1.json'), 'utf8'));
  assert.deepEqual(issues.issues, []);
  assert.ok(issues.dropped.length > 0 && issues.dropped.every((d) => d.reason === 'no consequence'), JSON.stringify(issues.dropped));
  assert.deepEqual([rows[0].verdict, rows[0].score, rows[0].issues.length], ['comment', 100, 0]);
});

test('walk: a kept major reaches the review as request_changes', { timeout: 120000 }, async () => {
  const r = await walk('wf_pr_review_walk_major', codeRepo(), { challenge: KEPT_MAJOR });
  assert.equal(r.res.status, 'done', String(r.res.detail));
  const rows = posted(r);
  assert.equal(rows.length, 1);
  const scan = JSON.parse(readFileSync(r.bindings.n_asm.scan.path, 'utf8'));
  assert.deepEqual(Object.values(scan.reviewers).map((x) => x.needed), [true, true, true, false], 'design is not needed for this change');
  assert.deepEqual([rows[0].verdict, rows[0].score], ['request_changes', 76]);   // (30·0.35 + 20 + 30) / 80 = 75.6
  assert.match(rows[0].summary, /\[fix\] Security/);
  const review = buildReview([rows[0]], { files: ['src/feature.mjs'], verdictFields: true });
  assert.equal(review.event, 'REQUEST_CHANGES');
  assert.equal(review.score, 76);
  assert.equal(review.comments.length, 1);
  assert.deepEqual([review.comments[0].path, review.comments[0].line], ['src/feature.mjs', 2]);
  assert.match(review.comments[0].body, /<!-- pr-review:issue [0-9a-f]{12} -->$/);
  // Without the flag the same row posts as a comment, as today.
  assert.equal(buildReview([rows[0]], { files: ['src/feature.mjs'] }).event, 'COMMENT');
});

test('walk: a challenge result with no list of issues stops the run and posts nothing', { timeout: 120000 }, async () => {
  for (const challenge of [{}, { summary: 'All clear.', findings: [] }]) {
    const r = await walk(`wf_pr_review_walk_open_${Object.keys(challenge).length}`, codeRepo(), { challenge });
    assert.notEqual(r.res.status, 'done', JSON.stringify(challenge));
    assert.notEqual(r.state.endReached, true);
    assert.match(JSON.stringify([r.res, r.state.steps.filter((s) => s.nodeId === 'n_asm')]), /is not a challenge result/);
    assert.deepEqual(posted(r), []);
  }
});

test('walk: a docs-only change ends at End through skipped and starts nothing else', { timeout: 120000 }, async () => {
  docs = await walk('wf_pr_review_walk_docs', repoWith('docs/notes.md', '# Notes\n\nSome words.\n'));
  assert.equal(docs.res.status, 'done', String(docs.res.detail));
  assert.equal(docs.state.endReached, true);
  assert.equal(basename(docs.state.result.path), 'pr-skip-cycle1.md');
  const extra = ranNodes(docs.state).filter((n) => !['preflight', 'n_task', 'n_gate', 'n_out', 'n_end', 'done'].includes(n));
  assert.deepEqual(extra, []);
  assert.deepEqual(posted(docs), [], 'a skipped run posts nothing');
});

test('walk: a project copy under its own id with requestChanges never gives comment', { timeout: 120000 }, async () => {
  const copy = structuredClone(template);
  copy.nodes.find((n) => n.id === 'n_asm').config.params = { requestChanges: 'never' };
  const r = await walk('wf_project_review', codeRepo(), { graph: copy, challenge: KEPT_MAJOR });
  assert.equal(r.res.status, 'done', String(r.res.detail));
  const rows = posted(r);
  assert.deepEqual([rows.length, rows[0].verdict, rows[0].issues.length], [1, 'comment', 1]);
});

test('walk: only the assemble verdict is a review the automation would post', () => {
  assert.equal(code.res.status, 'done', String(code.res.detail));
  assert.equal(posted(code).length, 1);
  const kinds = readPipelineExtras(code.state.id).reviews.map((x) => x.kind);
  for (const k of ['pr-security-review', 'pr-core-review', 'pr-tests-review', 'pr-design-review', 'pr-challenge']) {
    assert.ok(kinds.includes(k), `${k} in ${kinds.join(', ')}`);
  }
});

// ── only a confined run is reviewed; a link out of the checkout ────────────────────────────
const POSIX = { timeout: 120000, skip: process.platform === 'win32' ? 'symlinks are POSIX here' : false };
const git = (dir, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir });
const AGENTS = [...REVIEWERS, 'n_chal'];

test('walk: a run with another guardrail set stops at the gate: no reviewer starts and nothing is posted', { timeout: 120000 }, async () => {
  const r = await walk('wf_pr_review_walk_open', codeRepo(), { guardrailsId: 'secure' });
  assert.notEqual(r.res.status, 'done');
  assert.notEqual(r.state.endReached, true);
  assert.match(JSON.stringify([r.res, r.state.steps.filter((s) => s.nodeId === 'n_gate')]), /Confined set/);
  assert.deepEqual(ranNodes(r.state).filter((n) => AGENTS.includes(n) || n === 'n_asm'), []);
  assert.deepEqual(posted(r), []);
});

test('walk: a link out of the checkout that the pull request adds starts no reviewer and is posted as one blocking issue', POSIX, async () => {
  const dir = repoWith('README.md', '# hi\n');
  symlinkSync('/etc', join(dir, 'vendor-out'));
  writeFileSync(join(dir, 'notes.md'), '# Notes\n');   // a docs-only change otherwise: the link must not ride a skip
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'link');
  const r = await walk('wf_pr_review_walk_link', dir);
  assert.equal(r.res.status, 'done', String(r.res.detail));
  assert.equal(r.state.endReached, true);
  assert.deepEqual(ranNodes(r.state).filter((n) => AGENTS.includes(n)), [], 'no reviewer and no challenge ran');
  assert.equal(ranNodes(r.state).filter((n) => n === 'n_asm').length, 1);
  assert.equal(basename(r.state.result.path), 'pr-review-cycle1.md');
  const rows = posted(r);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].kind, rows[0].verdict], ['impl', 'request_changes']);
  assert.deepEqual(rows[0].issues.map((i) => [i.severity, i.title, i.location]), [['major', 'Security · Link out of the repository', 'vendor-out']]);
  assert.doesNotMatch(JSON.stringify(rows[0]), /\/etc/);
  const review = buildReview([rows[0]], { files: ['vendor-out', 'notes.md'], verdictFields: true });
  assert.equal(review.event, 'REQUEST_CHANGES');
});

test('walk: a link out of the checkout that only the base branch has does not stop the review', POSIX, async () => {
  const dir = gitDir('prgatewalk');
  symlinkSync('/etc', join(dir, 'vendor-out'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base link');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'feature.mjs'), 'export const x = 1;\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'change');
  const r = await walk('wf_pr_review_walk_baselink', dir, { challenge: KEPT_MAJOR });
  assert.equal(r.res.status, 'done', String(r.res.detail));
  for (const id of [...AGENTS, 'n_asm']) assert.equal(ranNodes(r.state).filter((n) => n === id).length, 1, id);
  assert.deepEqual(JSON.parse(readFileSync(r.bindings.n_asm.scan.path, 'utf8')).linksOut, [{ path: 'vendor-out', target: '/etc', fromPr: false }]);
  assert.deepEqual(posted(r)[0].issues.map((i) => i.title), ['Security · Value exported without a check']);
});

test('walk: the tools a review agent is spawned with: no Bash, Skill, WebFetch, ToolSearch or MCP, and the read scope on', () => {
  assert.equal(code.res.status, 'done', String(code.res.detail));
  for (const id of AGENTS) {
    const o = code.spawns[id];
    const args = buildClaudeArgs(o);
    assert.equal(args[args.indexOf('--tools') + 1], 'Read,Write,Edit,Grep,Glob', id);
    assert.equal(args[args.indexOf('--allowedTools') + 1], 'Read,Write,Edit,Grep,Glob', id);
    assert.match(args[args.indexOf('--settings') + 1], /--within/, id);
    assert.deepEqual(o.mcpServerGrants, [], id);
    // What the same agent would get on a run that is not confined (the gate refuses such a run): the role's own list
    // joins the agent's `Read, Grep, Glob, Write`.
    const open = buildClaudeArgs(runOpts({ ...o.__ctx, claudeOpts: { ...o.__ctx.claudeOpts, confineReads: undefined } }, { role: 'reviewer', prompt: 'p', allowedTools: toolsForMeta(o.__ctx.meta) }));
    assert.equal(open[open.indexOf('--tools') + 1], 'Read,Write,Edit,Bash,Grep,Glob,Skill,WebFetch,ToolSearch', id);
  }
});
