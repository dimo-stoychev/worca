// test/pr-review-reply-walk.test.mjs
// The plugin's reply workflow walked through the real orchestrator in mock mode on a two-commit
// repo: task -> gate -> agent -> assemble -> or -> End. A thread with an issue reaches End through
// the assemble script and stores a verdict core turns into a reply; a task with no thread reaches
// End through the gate's skip note and stores none.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { writeGraphWorkflow } from '../src/core/workflows.mjs';
import { readReviewVerdict } from '../src/core/artifacts.mjs';
import { threadText, replyFromVerdict } from '../src/core/automations.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { loadScriptRegistry } from '../src/core/script-registry.mjs';
import { registryPortsFn } from '../src/core/graph/registry-ports.mjs';
import { validateGraph } from '../src/shared/graph/validate.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';

useTempHome(after);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = join(ROOT, 'plugins', 'pr-review');
const template = JSON.parse(readFileSync(join(PLUGIN, 'workflows', 'reply.json'), 'utf8'));
const SCRIPTS_DIR = join(PLUGIN, 'scripts');
const AGENTS_DIR = join(PLUGIN, 'agents');

const THREAD = {
  id: 'T1', path: 'src/feature.mjs', line: 2,
  comments: [
    { id: 'c1', user: { login: 'worca-bot' }, body: '**major**: Input is not validated\n\nparse() trims without a type check.\n\nConsequence: a number input throws.\n\n<!-- pr-review:issue 0123456789ab -->', created_at: '2026-01-01T00:00:00Z' },
    { id: 'c2', user: { login: 'dev' }, author_association: 'MEMBER', body: 'It is validated by the caller.', created_at: '2026-01-02T00:00:00Z' },
  ],
};

function repo() {
  const dir = gitDir('prreplywalk');
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'feature.mjs'), 'export function parse(input) {\n  return input.trim();\n}\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'feature'], { cwd: dir });
  return dir;
}

async function walk(id, prompt, runners) {
  await writeGraphWorkflow({ ...template, id, name: 'PR reply walk' });
  const orch = createOrchestrator({
    projectDir: repo(), workflowId: id, prompt, claude: { mock: true }, auto: true, guardrailsId: 'confined',
    scriptsDir: SCRIPTS_DIR, agentsDir: AGENTS_DIR, ...(runners ? { runners } : {}),
  });
  const res = await orch.run();
  return { res, state: orch.getState() };
}

const taskWith = () => `Answer the author.${threadText(THREAD, { postedIds: new Set(['c1']) })}`;

test('walk fixture: the reply graph validates against the plugin sidecars', () => {
  const agents = loadAgentRegistry(AGENTS_DIR);
  const scripts = loadScriptRegistry({ scriptsDir: SCRIPTS_DIR, userScriptsDir: null, includePlugins: false, agentKeys: null });
  assert.deepEqual(validateGraph(template, registryPortsFn(agents, scripts)).errors, []);
});

test('walk: a thread with an issue runs gate, reply, assemble and End', { timeout: 120000 }, async () => {
  const r = await walk('wf_pr_reply_walk_kept', taskWith());
  assert.equal(r.res.status, 'done', String(r.res.detail ?? r.res.error));
  assert.equal(r.state.endReached, true);
  for (const id of ['n_rgate', 'n_reply', 'n_rasm', 'n_end']) {
    assert.equal(r.state.steps.filter((s) => s.nodeId === id).length, 1, `${id} ran once`);
  }
  const verdict = readReviewVerdict(r.state.id, ['impl']);
  assert.ok(verdict, 'an impl verdict is stored');
  assert.deepEqual(replyFromVerdict(verdict), { disposition: 'kept', body: replyFromVerdict(verdict).body });
});

test('walk: a runners.verifier wrapper rewriting the agent verdict to withdrawn gives status closed and disposition withdrawn', { timeout: 120000 }, async () => {
  const runners = {
    verifier: async (ctx) => {
      const out = await runAgentExecution(ctx);
      const f = readdirSync(ctx.pipelineDir).find((n) => /^pr-reply-agent-cycle\d+\.json$/.test(n));
      assert.ok(f, 'the agent wrote its verdict');
      const p = join(ctx.pipelineDir, f);
      writeFileSync(p, JSON.stringify({ ...JSON.parse(readFileSync(p, 'utf8')), disposition: 'withdrawn', reply: 'You are right, withdrawn.', reason: 'caller validates' }));
      return out;
    },
  };
  const r = await walk('wf_pr_reply_walk_withdrawn', taskWith(), runners);
  assert.equal(r.res.status, 'done', String(r.res.detail ?? r.res.error));
  const verdict = readReviewVerdict(r.state.id, ['impl']);
  assert.equal(verdict.closed?.[0]?.status ?? verdict.issues?.[0]?.status, 'closed');
  assert.equal(replyFromVerdict(verdict).disposition, 'withdrawn');
});

test('walk: a task with no thread ends at End through skipped and writes no impl verdict', { timeout: 120000 }, async () => {
  const r = await walk('wf_pr_reply_walk_skip', 'Just a task with no thread.');
  assert.equal(r.res.status, 'done', String(r.res.detail ?? r.res.error));
  assert.equal(r.state.endReached, true);
  assert.equal(r.state.steps.filter((s) => s.nodeId === 'n_reply').length, 0);
  assert.equal(readReviewVerdict(r.state.id, ['impl']), null);
});
