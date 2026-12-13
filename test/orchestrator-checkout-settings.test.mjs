// A run started with noCheckoutSettings hands the mode to every agent node, logs it once and resumes with it.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { rmSync } from 'node:fs';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedQuickFix } from './helpers/engines.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';
import { setNightMode, setNightModeToggle } from '../src/core/settings.mjs';

useTempHome(after);
let sandboxHome; const prevEnv = {};
const HERMETIC_ROOT = tmpDir('worca-cks-proot-');
before(async () => {
  sandboxHome = tmpDir('worca-cks-home-');
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_RUN_ROOT']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_PROJECTS_ROOT = HERMETIC_ROOT;
  delete process.env.WORCA_RUN_ROOT;
  await seedQuickFix();
});
after(async () => {
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await rm(sandboxHome, { recursive: true, force: true });
  rmSync(HERMETIC_ROOT, { recursive: true, force: true });
});

const LINE = 'Checkout settings: not loaded for this run';

async function runIt(extra) {
  const ctxs = []; const logs = [];
  const runners = { producer: async (ctx) => { ctxs.push(ctx); return runAgentExecution(ctx); } };
  const orch = createOrchestrator({ projectDir: gitDir('cks'), workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners, ...extra });
  orch.on('log', (l) => logs.push(l));
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  return { orch, ctxs, logs };
}

test('a run started without checkout settings hands the mode to every agent node, logs it once and resumes with it', { timeout: 120000 }, async () => {
  const { orch, ctxs, logs } = await runIt({ noCheckoutSettings: true });
  assert.ok(ctxs.length >= 3, `producers ran: ${ctxs.length}`);
  for (const c of ctxs) assert.equal(c.noCheckoutSettings, true, `${c.node.key} carries the mode`);
  const lines = logs.filter((l) => l.source === 'orchestrator' && l.level === 'info' && l.text.startsWith(LINE));
  assert.equal(lines.length, 1);
  assert.equal(orch._buildResumePoint(null).noCheckoutSettings, true);
});

test('a run without the option is unchanged', { timeout: 120000 }, async () => {
  const { orch, ctxs, logs } = await runIt({});
  assert.ok(ctxs.length >= 3);
  for (const c of ctxs) assert.equal('noCheckoutSettings' in c, false);
  assert.equal(logs.some((l) => l.text.startsWith(LINE)), false);
  assert.equal('noCheckoutSettings' in orch._buildResumePoint(null), false);
});

// The run's own helper spawns in its checkout (title, Auto classifier, Away decider) get the mode too.
test('the run title, Auto classifier and Away decider spawns load no checkout settings in the mode', { timeout: 120000 }, async () => {
  const mk = (extra) => createOrchestrator({ projectDir: gitDir('cks-helpers'), workflowId: 'wf_quick-fix', prompt: 'x', claude: { mock: true }, ...extra });
  const free = mk({ noCheckoutSettings: true });
  const o = free._checkoutFreeSpawnOpts();
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.disableSlashCommands, true);
  assert.ok(o.noSettingSources === true || JSON.stringify(o.settingSources) === '["user"]');
  assert.equal((await free._titleGenOpts()).strictMcpConfig, true, 'run title');
  assert.equal((await free._titleGenOpts()).disableSlashCommands, true);
  let seen;
  free.pipeline = { dir: gitDir('cks-pipe') };
  await free._autoRound({ registry: {}, models: [], model: 'm', fingerprint: '', extras: [], taskText: 'x', round: 1,
    classify: async (i) => { seen = i; throw Object.assign(new Error('stop'), { name: 'ClassifierError', costUsd: 0, usage: {} }); } }).catch(() => {});
  assert.equal(seen.strictMcpConfig, true, 'Auto classifier');
  assert.equal(seen.disableSlashCommands, true);
  const plain = mk({});
  assert.deepEqual(plain._checkoutFreeSpawnOpts(), {});
  assert.equal('strictMcpConfig' in (await plain._titleGenOpts()), false);
});

// The Away decider never loads the user source: in the mode it loads no settings source at all, even on a run that keeps `user`.
test('the Away decider spawn loads no settings source in the mode, even when the run keeps the user source', { timeout: 120000 }, async () => {
  await setNightMode({ enabled: true, strategy: 'analysis', graceMinutes: 1 });
  await setNightModeToggle('on');
  after(async () => { await setNightMode(null); await setNightModeToggle('auto'); });
  const decide = async (extra) => {
    let t = Date.parse('2026-09-27T12:00:00Z'); let seq = 0; const timers = new Map();
    const clock = { now: () => t, setTimeout: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; }, clearTimeout: (id) => { timers.delete(id); } };
    const seen = [];
    const run = async (o) => {
      seen.push(o);
      o.onEvent({ type: 'result', text: '', costUsd: 0, isError: false, usage: { input_tokens: 1, output_tokens: 1 } });
      return { text: '{"decisions":[{"id":"a","choice":"y","confidence":90,"rationale":"fits","reversible":true,"scores":{}}]}' };
    };
    const orch = createOrchestrator({ projectDir: gitDir('cks-away'), nightClock: clock, nightRunClaude: run, claude: { model: 'claude-sonnet-5-5' }, ...extra });
    orch._settingSources = null;                     // the run keeps the person's own settings (the `user` source)
    const p = orch._ask({ id: 'c1', kind: 'clarify', questions: [{ id: 'a', question: 'A?', options: ['x', 'y'] }] });
    for (const end = Date.now() + 5000; orch.pendingQuestion && Date.now() < end;) {
      for (const [id, tm] of [...timers]) if (tm.at <= t) { timers.delete(id); tm.fn(); }
      await new Promise((r) => setTimeout(r, 2));
    }
    assert.deepEqual(await p, { answers: [{ id: 'a', choice: 'y' }] });
    assert.equal(seen.length, 1);
    return { orch, spawn: seen[0] };
  };
  const free = await decide({ noCheckoutSettings: true });
  assert.deepEqual(free.orch._checkoutFreeSpawnOpts().settingSources, ['user'], 'the run\'s other helpers keep the user source');
  assert.equal(free.spawn.noSettingSources, true);
  assert.equal(free.spawn.settingSources, undefined);
  assert.equal(free.spawn.strictMcpConfig, true);
  assert.equal(free.spawn.disableSlashCommands, true);
  const plain = await decide({});
  assert.equal('noSettingSources' in plain.spawn, false);
  assert.deepEqual(plain.spawn.settingSources, ['project']);
});
