// Offline end-to-end: the store is FROZEN into a mock run at its start (#943: <pipeline.dir>/memory-loaded), every
// agent execution carries the pointer block; the files are in the run cwd's `.claude/rules/worca/`, where Claude Code
// loads them natively. A local run writes the store directly: a file an agent writes reaches the store after its
// execution (source run:<id>, no proposal), the run summary carries the change, a later step still loads the frozen
// set, and the mount never enters the worktree diff or the kept branch. Default (detached) mode + a legacy pin.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir, mkdir, symlink, rename } from 'node:fs/promises';
import { mkdtempSync, rmSync, existsSync, writeFileSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep, dirname } from 'node:path';
import { spawnSync, execSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { seedQuickFix } from './helpers/engines.mjs';
import { createOrchestrator } from '../src/core/orchestrator.mjs';
import { runAgentExecution } from '../src/core/graph/executor.mjs';
import { memoryRoot, writeMemory, readMemory, listMemory, readScopeState, GLOBAL_SCOPE, projectScope, bumpScopeState, listSnapshots, scopeDir } from '../src/core/memory-store.mjs';
import { projectKey } from '../src/core/store.mjs';
import { RESULTS_FILE, retainedWorkPatchName } from '../src/core/results.mjs';
import { memoryRulesPath, memoryWorkPath, MEMORY_RULES_REL, syncHash, mountDirs } from '../src/core/memory-sync.mjs';
import { RUN_LOG_FILE } from '../src/core/run-log.mjs';
import { readPipelineByKey, readPipelineForResume } from '../src/core/artifacts.mjs';
import { listProposals, proposalsDir } from '../src/core/memory-proposals.mjs';
import { memoryLoadedPath } from '../src/core/memory-sync.mjs';
import { memoryCaps, settingsFile } from '../src/core/settings.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
// settings.json (memory caps) resolves under HOME; the detached run context reads
// the root layer at WORCA_PROJECTS_ROOT — both pinned hermetic, as
// test/orchestrator-graph.test.mjs and test/run-root-layout.test.mjs do.
let sandboxHome; const prevEnv = {};
const HERMETIC_ROOT = tmpDir('worca-mem-proot-');
before(async () => {
  sandboxHome = tmpDir('worca-mem-home-');
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_RUN_ROOT']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_PROJECTS_ROOT = HERMETIC_ROOT;
  delete process.env.WORCA_RUN_ROOT;
  await seedQuickFix();   // the shared helpers run wf_quick-fix, which a fresh home does not hold
});
after(async () => {
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  await rm(sandboxHome, { recursive: true, force: true });
  rmSync(HERMETIC_ROOT, { recursive: true, force: true });
});

const CAPS = { hardBytesPerFile: 32768 };
const NOW = '2026-09-09T10:00:00.000Z';

/** A local run writes the store directly (D1): nothing of `orch`'s run waits under .proposals. */
async function assertNoProposals(orch, msg = 'nothing waits under .proposals') {
  assert.equal(existsSync(join(proposalsDir(memoryRoot()), `${orch.pipeline.id}.json`)), false, msg);
  assert.deepEqual(await listProposals(memoryRoot(), { runId: orch.pipeline.id }), [], msg);
}
/** The note `name` is in the store, stamped by `orch`'s run. */
async function assertStoredByRun(orch, scope, name) {
  const e = await readMemory(memoryRoot(), scope, name);
  assert.ok(e, `${name} is in the store`);
  assert.equal(e.meta.source, `run:${orch.pipeline.id}`, `${name} carries the run's source`);
  return e;
}
/** The run log's `Memory:` lines (C3): never the whole audit text, a loop line reads "sent to approval". */
const memoryLines = (md) => md.split('\n').filter((l) => /Memory: [+~-]?\d/.test(l));
/** Every file under `dir` (recursive) as [rel, text], sorted: what an agent can load from a copy. */
async function treeTexts(dir) {
  const out = [];
  const walk = async (rel) => {
    for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(r); else out.push([r, await readFile(join(dir, r), 'utf8')]);
    }
  };
  if (existsSync(dir)) await walk('');
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

/** A producer runner that records what every producer execution saw (`runners.producer`
 *  intercepts producer nodes only — planner, refiner x2, implementer x2 under mock
 *  wf_default, planner + implementer x2 under wf_quick-fix; the reviewer is runnerType
 *  verifier and clarify is clarifier, and they still get the block through _execCtx) and, on
 *  the FIRST implementer execution, writes one memory file into the mount before delegating
 *  to the real (mock) execution.
 *  `ctx.memoryMount` is null when the mount failed — the producer must still run. */
function recordingProducer(seen) {
  let wrote = false;
  return async (ctx) => {
    seen.push({ key: ctx.node.key, executionId: ctx.executionId, block: ctx.memoryBlock, mount: ctx.memoryMount, rules: ctx.memoryRules, cwd: ctx.projectDir,
      projectScopeDir: ctx.memoryMount ? existsSync(join(ctx.memoryMount, 'project')) : null,
      junk: ctx.memoryMount ? existsSync(join(ctx.memoryMount, 'global', 'my notes.md')) : null,
      sentinel: ctx.memoryRules ? existsSync(join(ctx.memoryRules, '.gitignore')) : null,
      rulesHasLesson: ctx.memoryRules ? existsSync(join(ctx.memoryRules, 'project', 'lesson.md')) : null,
      status: spawnSync('git', ['-C', ctx.projectDir, 'status', '--porcelain']).stdout.toString() });
    if (ctx.memoryMount && ctx.node.key === 'implementer' && !wrote) {
      wrote = true;
      await writeFile(join(ctx.memoryMount, 'project', 'lesson.md'), 'Run npm ci before the suite.\nElse express fails.\n');
      await writeFile(join(ctx.memoryMount, 'global', 'style.md'), '---\nname: style\ndescription: Terse commit subjects\n---\nKeep subjects under 50 chars.\n');
    }
    return runAgentExecution(ctx);
  };
}

/** One full mock run with the recording producer. wf_quick-fix (planner, implementer x2,
 *  reviewer x2) unless a test needs wf_default's clarify/refiner executions. */
async function runOnce({ seed = true, workflowId = 'wf_quick-fix' } = {}) {
  const dir = gitDir('mem');
  // useTempHome gives ONE home (and one store) to the whole file, so the GLOBAL
  // scope carries over between tests: an "empty store" run must wipe the root
  // first or a previous test's global/style.md is still listed in the index.
  if (seed) await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  else await rm(memoryRoot(), { recursive: true, force: true });
  // The producer writes global/style.md: `added` where the store did not hold it, `modified` where an earlier test left it.
  const hadStyle = !!(await readMemory(memoryRoot(), GLOBAL_SCOPE, 'style'));
  const seen = [];
  const orch = createOrchestrator({
    projectDir: dir, workflowId, prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: recordingProducer(seen) },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  return { dir, orch, seen, hadStyle };
}

/** Run wf_quick-fix under mock until the FIRST implementer execution pauses the run. The mount now
 *  lives INSIDE the run cwd, which teardown removes — but a PAUSE keeps the checkout (and the
 *  mount in it), so a live-mount assertion runs against the still-live orchestrator instead of
 *  reading a directory that is already gone. `mkRunners` is handed back for the resuming twin
 *  (its `hangOnce` is already spent, so the resume runs to `done`). `onStep` sees every other execution first. */
async function pausedRun({ seed = true, onPause, onStep } = {}) {
  const dir = gitDir('mem');
  if (seed) await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  let orchRef = null; let hangOnce = true;
  const mkRunners = () => ({
    producer: async (ctx) => {
      if (hangOnce && ctx.node.key === 'implementer') {
        hangOnce = false;
        if (onPause) await onPause(ctx);
        queueMicrotask(() => orchRef.pause());
        return new Promise((_r, rej) => {
          const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
          if (ctx.signal.aborted) onAbort(); else ctx.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      if (onStep) await onStep(ctx);
      return runAgentExecution(ctx);
    },
  });
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: mkRunners(),
  });
  orchRef = orch;
  assert.equal((await orch.run()).status, 'paused');
  return { dir, orch, mkRunners, setRef: (o) => { orchRef = o; } };
}

test('detached (default): writable copy at <pipelineDir>/memory, rules copy at <worktree>/.claude/rules/worca, pointer block names the writable dirs, a write reaches the store and the next execution does NOT load it (frozen), summary + ledger, nothing memory in the commit', { timeout: 120000 }, async () => {
  const { dir, orch, seen, hadStyle } = await runOnce({ workflowId: 'wf_default' });
  const st = orch.getState();
  const pipelineDir = st.pipelineDir;
  assert.equal(st.memoryMount, memoryWorkPath(pipelineDir), 'the writable copy = the sync mount, under the pipeline dir');
  assert.equal(st.memoryRules, memoryRulesPath(st.branch.worktreeDir), 'the rules copy is inside the cwd (native rules load from the cwd)');
  assert.ok(seen.every((s) => !s.mount.startsWith(s.cwd + sep)), 'the writable copy is OUTSIDE every run cwd (never under the protected .claude tree)');
  assert.ok(seen.every((s) => s.rules.startsWith(s.cwd + sep)), 'the rules copy is INSIDE every run cwd');
  assert.ok(seen.length >= 4, `producers ran: ${seen.length}`);
  for (const s of seen) {
    assert.ok(s.block.startsWith('## Worca memory\n'), `${s.key}: block present`);
    assert.ok(s.block.includes(`Global — ${join(st.memoryMount, 'global')}:`), `${s.key}: the WRITABLE global dir is named`);
    assert.ok(!s.block.includes(st.memoryRules), `${s.key}: the rules copy is never named as a dir line`);
    assert.ok(!s.block.includes('`testing.md`'), `${s.key}: the block lists no files — the CLI loads them`);
    assert.equal(s.mount, st.memoryMount);
    assert.equal(s.rules, st.memoryRules);
    assert.equal(s.sentinel, true, `${s.key}: the .gitignore sentinel is in the RULES copy`);
    assert.equal(existsSync(join(s.mount, '.gitignore')), false, `${s.key}: no sentinel in the writable copy (it is outside git)`);
  }
  const impl = seen.filter((s) => s.key === 'implementer');
  assert.ok(impl.length >= 2, 'wf_default under mock runs the implementer twice (review → fix)');
  assert.equal(impl[0].rulesHasLesson, false, 'the first implementer spawned before lesson.md existed');
  assert.equal(impl[1].rulesHasLesson, false, 'frozen (I2): the first implementer\'s write is in the store, but the second execution loads the set the run started with');
  // The call site picks text L (C5): a local ordinary run's block says the writes are synced, never proposed.
  for (const s of impl) assert.ok(s.block.includes('syncs them back') && !s.block.includes('proposal'), `${s.key}: ${s.block}`);
  // Captured INSIDE the first producer execution: with the sentinel the mount is invisible to
  // an agent's own `git add -A`, to a staging pre-commit hook and to the reviewer's `git status`.
  assert.equal(seen[0].status, '', `git status inside the live checkout: ${JSON.stringify(seen[0].status)}`);
  // Store: the run wrote it (C1) — repaired frontmatter, run-stamped, nothing waits for a person.
  const pk = orch.members[0].projectKey;
  const lesson = await assertStoredByRun(orch, projectScope(pk), 'lesson');
  assert.equal(lesson.meta.description, 'Run npm ci before the suite.');
  await assertStoredByRun(orch, GLOBAL_SCOPE, 'style');
  assert.deepEqual((await listMemory(memoryRoot(), GLOBAL_SCOPE)).map((e) => e.name), ['style', 'testing']);
  await assertNoProposals(orch);
  // Summary: results.json.memory + the ledger + the detail reader.
  const results = JSON.parse(await readFile(join(pipelineDir, RESULTS_FILE), 'utf8'));
  assert.equal(results.memory.changes.length, 1);
  const ch = results.memory.changes[0];
  assert.equal(ch.agentKey, 'implementer');
  const style = { scope: 'global', name: 'style' };
  const lessonRef = { scope: 'project', name: 'lesson' };
  assert.deepEqual([ch.added, ch.modified, ch.deleted], hadStyle ? [[lessonRef], [style], []] : [[style, lessonRef], [], []]);
  assert.equal('proposed' in ch, false, 'a local run\'s change record has no proposed array (C2)');
  assert.deepEqual(results.memory.totals, { added: hadStyle ? 1 : 2, modified: hadStyle ? 1 : 0, deleted: 0, rejected: 0, failed: 0, proposed: 0 });
  assert.ok(!(results.newFiles || []).some((f) => /lesson\.md|style\.md/.test(f.path || f)), 'memory files never enter the run diff');
  assert.equal(orch.injectedPaths[pk].filter((e) => e.kind === 'memory').length, 1, 'ONE memory entry in the §8.8 set');
  assert.deepEqual(orch.injectedPaths[pk].find((e) => e.kind === 'memory'), { path: MEMORY_RULES_REL, kind: 'memory', source: null });
  const tree = spawnSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', st.branch.feature]).stdout.toString().split(/\r?\n/).filter(Boolean);
  assert.ok(!tree.some((q) => q.startsWith('.claude/rules/worca/')), `memory never enters the kept branch: ${tree.join(',')}`);
  assert.ok(!existsSync(st.branch.worktreeDir), 'the checkout (and the mount in it) is gone after teardown');
  const ledger = JSON.parse(await readFile(join(pipelineDir, 'memory.json'), 'utf8'));
  assert.equal(ledger.mount, st.memoryMount);
  assert.equal(ledger.rules, st.memoryRules, 'the ledger records both copies');
  assert.ok(ledger.baseline['global/testing.md'], 'the baseline starts as the frozen set');
  assert.equal(ledger.baseline['project/lesson.md'], `stored:${syncHash('Run npm ci before the suite.\nElse express fails.\n')}:${syncHash(lesson.text)}`,
    'and follows what the run stored: the writable copy keeps the agent\'s bytes, the store holds them repaired');
  assert.match(ledger.loaded.set, /^[0-9a-f]{64}$/);
  assert.deepEqual(ledger.loaded.files.map((f) => f.path), ['global/testing.md'], 'the set the run loaded: the store at its start');
  assert.ok(existsSync(join(memoryLoadedPath(pipelineDir), 'global', 'testing.md')), 'the frozen set is kept in the run dir');
  const detail = await readPipelineByKey(pk, orch.pipeline.id);
  assert.equal(detail.memory.changes.length, 1);
  assert.equal(detail.memory.mount, st.memoryMount);
  assert.deepEqual(detail.memory.totals, results.memory.totals, 'the detail and results.json agree');
  assert.deepEqual(detail.memory.loaded, ledger.loaded);
  // (folded) the detail exposes only mount + changes + loaded + totals — never the baseline
  assert.deepEqual(Object.keys(detail.memory).sort(), ['changes', 'loaded', 'mount', 'totals']);
  // Run log carries the audit line (C3): the direct arm's, no proposal and no approval.
  const head = hadStyle ? 'Memory: +1 ~1 -0 by implementer: added project/lesson.md; updated global/style.md'
    : 'Memory: +2 ~0 -0 by implementer: added global/style.md; added project/lesson.md';
  assert.ok(detail.auditMarkdown.includes(head), detail.auditMarkdown);
  assert.ok(memoryLines(detail.auditMarkdown).every((l) => !/proposal|approv/.test(l)), memoryLines(detail.auditMarkdown).join('\n'));
});

test('legacy (pinned): mount in the legacy worktree, the ONE legacy exclusion pathspec, nothing memory in the commit', { timeout: 120000 }, async () => {
  process.env.WORCA_RUN_ROOT = 'legacy';
  try {
    const { dir, orch } = await runOnce({ workflowId: 'wf_default' });
    const st = orch.getState();
    assert.equal(st.memoryMount, memoryWorkPath(st.pipelineDir));
    assert.equal(st.memoryRules, memoryRulesPath(st.branch.worktreeDir));
    assert.ok(st.branch.worktreeDir.includes(join('.worca-cc', 'worktrees')), 'legacy checkout');
    await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'lesson');
    await assertStoredByRun(orch, GLOBAL_SCOPE, 'style');
    await assertNoProposals(orch, 'the agent writes reached the store, none waits');
    assert.deepEqual(orch._excludePathspecs(orch.members[0].projectKey), [`:(exclude)${MEMORY_RULES_REL}`]);
    const tree = spawnSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', st.branch.feature]).stdout.toString().split(/\r?\n/).filter(Boolean);
    assert.ok(!tree.some((q) => q.startsWith('.claude/')), `legacy commit carries no mount: ${tree.join(',')}`);
    assert.ok(tree.includes('src/feature.mjs'), 'the mock edit was committed (the status recheck did not swallow a real change)');
  } finally { delete process.env.WORCA_RUN_ROOT; }
});

test('a checkout that TRACKS .claude/rules/worca is never mounted over: the run degrades to no memory with the audit line', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await mkdir(join(dir, '.claude', 'rules', 'worca'), { recursive: true });
  await writeFile(join(dir, '.claude', 'rules', 'worca', 'theirs.md'), 'committed by the project\n');
  spawnSync('git', ['-C', dir, 'add', '-A']); spawnSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'own worca rules']);   // gitDir() configures no identity
  const seen = [];
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: recordingProducer(seen) } });
  // The guard must ask git with a CASE-FOLDED pathspec, in the run cwd, exactly once.
  const calls = [];
  const realGit = orch._git.bind(orch);
  orch._git = (args, o) => { if (args[0] === 'ls-files') calls.push(args); return realGit(args, o); };
  assert.equal((await orch.run()).status, 'done');
  assert.deepEqual(calls, [['ls-files', '--', ':(icase).claude/rules/worca']]);
  assert.equal(orch.memory, null); assert.equal(orch.getState().memoryMount, null); assert.equal(orch.getState().memoryRules, null);
  const detail = await readPipelineByKey(orch.members[0].projectKey, orch.pipeline.id);
  assert.match(detail.auditMarkdown, /Memory: not mounted \(the checkout tracks \.claude\/rules\/worca/);
  assert.match(detail.auditMarkdown, /untrack it/);
  assert.ok(!detail.auditMarkdown.includes('start the defragment'), 'an ordinary run is not told to start a defragment elsewhere');
  const tree = spawnSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', orch.getState().branch.feature]).stdout.toString();
  assert.ok(tree.includes('.claude/rules/worca/theirs.md'), 'the project\'s committed file is still on the branch, untouched');
  // A DEFRAGMENT of the same tracked checkout gets the extra way out: its scope is not this
  // project's checkout, so another project's can host the run. (B8: it pauses, never degrades.)
  const d2 = createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true, runners: { producer: recordingProducer([]) } });
  assert.equal((await d2.run()).status, 'paused');
  assert.match(String(d2.getState().pauseDetail || ''), /untrack it \(or start the defragment from another project\)/);
});

test('legacy retained checkout (commit failed): the mount is removed before the retained-work snapshot, so neither the kept checkout nor the patch carries memory', { timeout: 120000 }, async () => {
  process.env.WORCA_RUN_ROOT = 'legacy';
  try {
    const dir = gitDir('mem');
    const seen = [];
    const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: recordingProducer(seen) } });
    const realGit = orch._git.bind(orch);
    orch._git = (args, opts) => {
      const at = args.indexOf('-m');
      if (args.includes('commit') && at >= 0 && String(args[at + 1] || '').startsWith('worca:')) return Promise.resolve({ ok: false, code: 1, stdout: '', stderr: 'forced commit failure' });
      return realGit(args, opts);
    };
    assert.equal((await orch.run()).status, 'done');
    const st = orch.getState();
    assert.ok(existsSync(st.branch.worktreeDir), 'the checkout is RETAINED');
    assert.equal(st.branch.worktreeRemoved, false);
    assert.equal(existsSync(join(st.branch.worktreeDir, '.claude', 'rules', 'worca')), false, 'the mount was removed after the commit attempt');
    const patch = await readFile(join(st.pipelineDir, retainedWorkPatchName(null)), 'utf8').catch(() => '');
    assert.ok(!patch.includes('.claude/rules/worca'), 'the recovery patch carries no memory');
    await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'lesson');
    await assertNoProposals(orch, 'the agent write still reached the store');
  } finally { delete process.env.WORCA_RUN_ROOT; }
});

test('resume: the ledger sync runs BEFORE the tracked guard — a guard that fails only now degrades the run to no memory but never loses the interrupted segment\'s writes', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const mount = orch.getState().memoryMount;
  await writeFile(join(mount, 'project', 'guard-race.md'), 'Written before the pause.\n');
  // git breaks between the pause and the resume (a broken index, or — IDH-1 — the previous
  // segment's agent staged the mount): the guard throws where it used to run FIRST.
  const realGit = orch._git.bind(orch);
  orch._git = (args, opts) => (args[0] === 'ls-files'
    ? Promise.resolve({ ok: false, code: 128, stdout: '', stderr: 'fatal: not a git repository' })
    : realGit(args, opts));
  await orch._mountMemory({ resume: true });
  await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'guard-race');   // the interrupted execution's write was synced before the guard ran
  await assertNoProposals(orch);
  assert.equal(orch.memory, null, 'and the run degraded to no memory');
  assert.equal(orch.getState().memoryMount, null);
  assert.equal(orch.getState().memoryRules, null);
  assert.equal(orch.memoryBlock, '');
});

test('resume: a run paused BEFORE the write split keeps its files at the ledger\'s in-checkout mount — synced once, then remounted at the writable path', { timeout: 120000 }, async () => {
  const { dir, orch: orch1, mkRunners, setRef } = await pausedRun();
  const pdir = orch1.getState().pipelineDir;
  const worktree = orch1.getState().branch.worktreeDir;
  const oldMount = memoryRulesPath(worktree);                          // the previous revision's one-and-only mount
  await mkdir(join(oldMount, 'project'), { recursive: true });         // the frozen rules copy holds no empty scope folder
  await writeFile(join(oldMount, 'project', 'legacy-paused.md'), 'Written under the old in-checkout mount.\n');
  const ledger = JSON.parse(await readFile(join(pdir, 'memory.json'), 'utf8'));
  ledger.mount = oldMount; delete ledger.rules;
  await writeFile(join(pdir, 'memory.json'), JSON.stringify(ledger, null, 2));
  const pk = orch1.members[0].projectKey;
  const saved = readPipelineForResume(orch1.state.id);
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: saved });
  setRef(orch2);
  let liveMount = null; let liveWorktree = null;
  orch2.on('state', (st) => { if (st.memoryMount) liveMount = st.memoryMount; if (st.branch?.worktreeDir) liveWorktree = st.branch.worktreeDir; });
  assert.equal((await orch2.resume()).status, 'done');
  await assertStoredByRun(orch2, projectScope(pk), 'legacy-paused');   // the pre-revision mount was synced once, to the store
  await assertNoProposals(orch2);
  assert.equal(orch2.memoryChanges.filter((c) => c.nodeId === 'resume' && c.added.some((r) => r.name === 'legacy-paused')).length, 1, JSON.stringify(orch2.memoryChanges));
  assert.equal(liveMount, memoryWorkPath(pdir), 'and the remount is at the RECOMPUTED writable path, never the ledger\'s');
  assert.equal(orch2.getState().memoryRules, memoryRulesPath(liveWorktree));
});

test('stopPaused(): a run paused BEFORE the write split, stopped for good, syncs the ledger\'s in-checkout mount (the stop passes its cwd)', { timeout: 120000 }, async () => {
  const { dir, orch: orch1 } = await pausedRun();
  const pdir = orch1.getState().pipelineDir;
  const oldMount = memoryRulesPath(orch1.getState().branch.worktreeDir);
  await mkdir(join(oldMount, 'project'), { recursive: true });
  await writeFile(join(oldMount, 'project', 'legacy-stopped.md'), 'Written under the old in-checkout mount.\n');
  const ledger = JSON.parse(await readFile(join(pdir, 'memory.json'), 'utf8'));
  ledger.mount = oldMount; delete ledger.rules;
  await writeFile(join(pdir, 'memory.json'), JSON.stringify(ledger, null, 2));
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(orch1.state.id) });
  assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
  await assertStoredByRun(orch2, projectScope(orch1.members[0].projectKey), 'legacy-stopped');
});

test('empty store: every scope dir exists in the mount and the block names it', { timeout: 120000 }, async () => {
  const { seen } = await runOnce({ seed: false });
  const first = seen[0].block;
  assert.match(first, /Global — .*[\\/]global:\n/);
  assert.match(first, /Project .* — .*[\\/]project:\n/);
  assert.equal(seen[0].projectScopeDir, true, 'the empty project scope dir exists in the mount');
});

test('resume: a file written by an interrupted execution is synced BEFORE the remount', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const mount = orch.getState().memoryMount;
  await writeFile(join(mount, 'project', 'interrupted.md'), 'Written mid-execution.\n');
  const before = orch.memoryChanges.length;
  await orch._mountMemory({ resume: true });
  await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'interrupted');   // synced into the store
  await assertNoProposals(orch);
  assert.equal(orch.memoryChanges.length, before + 1);
  assert.equal(orch.memoryChanges.at(-1).agentKey, null);
  assert.equal(orch.memoryChanges.at(-1).nodeId, 'resume');
  assert.deepEqual(orch.memoryChanges.at(-1).added, [{ scope: 'project', name: 'interrupted' }]);
  assert.equal(await readFile(join(mount, 'project', 'interrupted.md'), 'utf8'), 'Written mid-execution.\n',
    'the writable copy is kept (I4): it still holds the note, with the agent\'s bytes (a sync never writes into it)');
  assert.ok(existsSync(join(mount, 'global', 'testing.md')), 'the frozen notes are');
  assert.equal(await readFile(join(orch.getState().memoryRules, '.gitignore'), 'utf8'), '*\n', 'the remount re-writes the sentinel in the rules copy');
  assert.equal(existsSync(join(orch.getState().memoryRules, 'project', 'interrupted.md')), false, 'nor does the rules copy carry it');
  assert.ok(orch.memoryBlock.startsWith('## Worca memory\n'));
});

// ── survivor-killing additions found by the mutation audit ───────────────────

test('a run that changed no memory writes no results.json memory key, and every state frame carries memory: null (C7)', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
  });
  const states = []; orch.on('state', (st) => states.push(st));
  assert.equal((await orch.run()).status, 'done');
  assert.ok(states.length > 0);
  assert.deepEqual(states.filter((st) => !('memory' in st) || st.memory !== null).map((st) => st.status), [], 'the key is on every frame, null');
  const results = JSON.parse(await readFile(join(orch.getState().pipelineDir, RESULTS_FILE), 'utf8'));
  assert.equal('memory' in results, false, 'nothing changed ⇒ results.json is unchanged');
  assert.equal(orch.memorySummary(), null);
});

test('a stopped run still captures what the interrupted execution wrote (the _buildResults final sync)', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  let tripped = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (ctx.node.key === 'implementer' && !tripped) {
        tripped = true;
        await writeFile(join(ctx.memoryMount, 'project', 'midflight.md'), 'Written before the stop.\n');
        await orch.stop();
      }
      return runAgentExecution(ctx);
    } },
  });
  await orch.run();
  await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'midflight');   // the _buildResults final sync stored the interrupted execution's write
  await assertNoProposals(orch);
});

test('resume(): the REAL call site syncs the interrupted mount back before remounting', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  let orchRef = null;
  let hangOnce = true;
  const mkRunners = () => ({
    producer: async (ctx) => {
      if (hangOnce && ctx.node.key === 'implementer') {
        hangOnce = false;
        await writeFile(join(ctx.memoryMount, 'project', 'midpause.md'), 'Written before the pause.\n');
        queueMicrotask(() => orchRef.pause());
        return new Promise((_r, rej) => {
          const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
          if (ctx.signal.aborted) onAbort(); else ctx.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      return runAgentExecution(ctx);
    },
  });
  const orch1 = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true, runners: mkRunners(),
  });
  orchRef = orch1;
  assert.equal((await orch1.run()).status, 'paused');
  const pk = orch1.members[0].projectKey;
  const saved = readPipelineForResume(orch1.state.id);
  const orch2 = createOrchestrator({
    projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: saved,
  });
  orchRef = orch2;
  assert.equal((await orch2.resume()).status, 'done');
  await assertStoredByRun(orch2, projectScope(pk), 'midpause');   // resume() synced the interrupted execution's write
  await assertNoProposals(orch2);
});

test('stopPaused(): a paused run stopped for good still captures what the interrupted execution wrote', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  let orchRef = null;
  const runners = {
    producer: async (ctx) => {
      if (ctx.node.key === 'implementer') {
        await writeFile(join(ctx.memoryMount, 'project', 'midstop.md'), 'Written before the pause.\n');
        queueMicrotask(() => orchRef.pause());
        return new Promise((_r, rej) => {
          const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
          if (ctx.signal.aborted) onAbort(); else ctx.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      return runAgentExecution(ctx);
    },
  };
  const orch1 = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true, runners,
  });
  orchRef = orch1;
  assert.equal((await orch1.run()).status, 'paused');
  const pk = orch1.members[0].projectKey;
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(orch1.state.id) });
  assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
  await assertStoredByRun(orch1, projectScope(pk), 'midstop');   // the stop synced the interrupted execution's write
  await assertNoProposals(orch1);
});

// ── C8: the checked ledger — memory.json is in the agent-writable pipeline dir ──────────────
const EVIL_REL = 'projects/evil-0000abcd';
/** The notes of one store scope, as [file, text]: what a wrong sync would change. */
const scopeNotes = async (scope) => (await treeTexts(scopeDir(memoryRoot(), scope))).filter(([r]) => !r.includes('/') && r.endsWith('.md'));
/** What the paused implementer writes into its writable copy before the pause: one note of its own scope, and one in a
 *  folder of a rel the run does not mount (a sync that kept that rel would import it). */
async function writeBeforePause(ctx) {
  await writeFile(join(ctx.memoryMount, 'project', 'before-pause.md'), 'Written before the pause.\n');
  await mkdir(join(ctx.memoryMount, EVIL_REL), { recursive: true });
  await writeFile(join(ctx.memoryMount, EVIL_REL, 'evil.md'), 'Written beside the mounted scope folders.\n');
}

/** A paused run whose memory.json an agent forged (it keeps `loaded`, `rules` and `changes`): the `project` dir carries
 *  ANOTHER project's scope, a second dir names a rel the run does not mount, `mount` is an outside folder holding `x.md`
 *  and a note in every forged scope folder, and the baseline vouches for a note of the dropped rel. */
async function forgedPausedRun() {
  const otherDir = gitDir('mem-other');
  const other = projectScope(projectKey(otherDir));
  await writeMemory(memoryRoot(), other, 'theirs', 'Another project\'s note.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'shared', 'A global note.\n', { source: 'user', now: NOW, caps: CAPS });
  const outside = tmpDir('worca-mem-outside-');
  await writeFile(join(outside, 'x.md'), 'Outside the run.\n');
  for (const rel of ['global', 'project', EVIL_REL]) {
    await mkdir(join(outside, rel), { recursive: true });
    await writeFile(join(outside, rel, 'forged.md'), 'Imported from the forged mount.\n');
  }
  const run = await pausedRun({ onPause: writeBeforePause });
  const pdir = run.orch.getState().pipelineDir;
  const ledger = JSON.parse(await readFile(join(pdir, 'memory.json'), 'utf8'));
  assert.ok(ledger.loaded && Array.isArray(ledger.changes), 'the run wrote its ledger');
  const forged = {
    ...ledger, mount: outside,
    dirs: [...ledger.dirs.map((d) => (d.rel === 'project' ? { ...d, scope: other } : d)), { scope: other, rel: EVIL_REL, label: 'Project evil' }],
    baseline: { ...ledger.baseline, [`${EVIL_REL}/theirs.md`]: 'forged-hash' },
  };
  await writeFile(join(pdir, 'memory.json'), JSON.stringify(forged, null, 2));
  const snap = async () => ({ other: await scopeNotes(other), global: await scopeNotes(GLOBAL_SCOPE), outside: await treeTexts(outside) });
  return { ...run, pdir, other, otherDir, outside, before: await snap(), snap };
}

/** After the sync: the forged scope, the global scope and the outside folder are unchanged; `before-pause` is in the
 *  run's own scope; the dropped rel was warned once. */
async function assertForgedLedgerIgnored(f, orch, pk) {
  const after = await f.snap();
  assert.deepEqual(after.other, f.before.other, 'the other project\'s scope is unchanged');
  assert.deepEqual(after.global, f.before.global, 'the global scope is unchanged');
  assert.deepEqual(after.outside, f.before.outside, 'the outside folder is unchanged');
  assert.ok(f.before.other.length === 1 && f.before.outside.length === 4, JSON.stringify(f.before));
  await assertStoredByRun(orch, projectScope(pk), 'before-pause');   // the run's own writable copy, the run's own scope
  assert.equal(await readMemory(memoryRoot(), projectScope(pk), 'forged'), null, 'nothing of the outside folder reached the run\'s scope');
  assert.equal((await warnLines(orch, new RegExp(`memory\\.json names ${EVIL_REL}, which this run does not mount`))).length, 1);
}

test('C8: resume() with a forged memory.json syncs only the run\'s own scopes from the run\'s own writable copy', { timeout: 120000 }, async () => {
  const f = await forgedPausedRun();
  const pk = f.orch.members[0].projectKey;
  const runners = f.mkRunners();
  const producer = runners.producer;
  let evilKept = null;
  runners.producer = async (ctx) => { evilKept ??= existsSync(join(ctx.memoryMount, EVIL_REL)); return producer(ctx); };
  const orch2 = createOrchestrator({ projectDir: f.dir, claude: { mock: true }, auto: true, runners, resume: readPipelineForResume(f.orch.state.id) });
  f.setRef(orch2);
  try {
    assert.equal((await orch2.resume()).status, 'done');
    await assertForgedLedgerIgnored(f, orch2, pk);
    const resumed = orch2.memoryChanges.filter((c) => c.nodeId === 'resume');
    assert.deepEqual(resumed.map((c) => c.added), [[{ scope: 'project', name: 'before-pause' }]], JSON.stringify(orch2.memoryChanges));
    // I4 rule 5: a ledger that named a rel the run does not mount is not the run's own — the writable copy is rebuilt.
    assert.equal(evilKept, false, 'the folder beside the scope folders is gone from the rebuilt writable copy');
    const warns = await warnLines(orch2, /no longer holds what the run stored/);
    assert.equal(warns.length, 1, warns.join('\n'));
    assert.match(warns[0], /memory\.json does not name exactly the run's scopes/);
  } finally { await rm(f.outside, { recursive: true, force: true }); rmSync(f.otherDir, { recursive: true, force: true }); }
});

test('C8: stopPaused() with a forged memory.json syncs only the run\'s own scopes, and the forged baseline key never reaches the ledger', { timeout: 120000 }, async () => {
  const f = await forgedPausedRun();
  const pk = f.orch.members[0].projectKey;
  const orch2 = createOrchestrator({ projectDir: f.dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(f.orch.state.id) });
  try {
    assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
    await assertForgedLedgerIgnored(f, orch2, pk);
    const ledger = JSON.parse(await readFile(join(f.pdir, 'memory.json'), 'utf8'));
    assert.deepEqual(Object.keys(ledger.baseline).filter((k) => !/^(global|project)\//.test(k)), [], JSON.stringify(ledger.baseline));
    assert.deepEqual(ledger.dirs.map((d) => [d.rel, d.scope]), [['global', GLOBAL_SCOPE], ['project', projectScope(pk)]], 'the run\'s own dirs and scopes');
    assert.equal(ledger.mount, memoryWorkPath(f.pdir));
  } finally { await rm(f.outside, { recursive: true, force: true }); rmSync(f.otherDir, { recursive: true, force: true }); }
});

test('C8: a memory.json that is a link is no ledger: no resume sync, and the file it points at is never read or written', { timeout: 120000 }, async () => {
  const { dir, orch: orch1, mkRunners, setRef } = await pausedRun({ onPause: writeBeforePause });
  const pdir = orch1.getState().pipelineDir;
  const pk = orch1.members[0].projectKey;
  const elsewhere = tmpDir('worca-mem-ledger-');
  const target = join(elsewhere, 'memory.json');
  const text = await readFile(join(pdir, 'memory.json'), 'utf8');   // a valid ledger: the run's own
  await writeFile(target, text);
  await rm(join(pdir, 'memory.json'));
  await symlink(target, join(pdir, 'memory.json'));
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: readPipelineForResume(orch1.state.id) });
  setRef(orch2);
  try {
    assert.equal((await orch2.resume()).status, 'done');
    assert.equal(orch2.memoryChanges.some((c) => c.nodeId === 'resume'), false, JSON.stringify(orch2.memoryChanges));
    assert.equal(await readMemory(memoryRoot(), projectScope(pk), 'before-pause'), null, 'no ledger: the interrupted execution is not synced');
    assert.equal(await readFile(target, 'utf8'), text, 'the link target is never written');
    const warns = await warnLines(orch2, /no longer holds what the run stored/);
    assert.equal(warns.length, 1, warns.join('\n'));
    assert.match(warns[0], /no usable memory\.json/, 'a run that mounted (its frozen set is there) is told its copy was rebuilt');
  } finally { await rm(elsewhere, { recursive: true, force: true }); }
});

test('C8: stopPaused() with a memory.json that is a link syncs nothing, and the file it points at is never read or written', { timeout: 120000 }, async () => {
  const { dir, orch: orch1 } = await pausedRun({ onPause: writeBeforePause });
  const pdir = orch1.getState().pipelineDir;
  const pk = orch1.members[0].projectKey;
  const elsewhere = tmpDir('worca-mem-ledger-');
  const target = join(elsewhere, 'memory.json');
  const text = await readFile(join(pdir, 'memory.json'), 'utf8');   // a valid ledger: the run's own
  await writeFile(target, text);
  await rm(join(pdir, 'memory.json'));
  await symlink(target, join(pdir, 'memory.json'));
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(orch1.state.id) });
  try {
    assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
    assert.equal(await readMemory(memoryRoot(), projectScope(pk), 'before-pause'), null, 'no ledger: the interrupted execution is not synced');
    assert.deepEqual(orch2.memoryChanges, [], 'and nothing is recorded');
    assert.equal(await readFile(target, 'utf8'), text, 'the link target is never written');
  } finally { await rm(elsewhere, { recursive: true, force: true }); }
});

test('C8: the checked ledger\'s one exception is the run\'s own rules folder, present and real — every other mount is the writable copy', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const pdir = orch.getState().pipelineDir;
  const cwd = orch.runCwd;
  const rules = memoryRulesPath(cwd);
  const mount = memoryWorkPath(pdir);
  const dirs = mountDirs({ members: orch.members, isWorkspace: orch.isWorkspace, memoryScope: orch.memoryScope });
  const ledgerPath = join(pdir, 'memory.json');
  const real = JSON.parse(await readFile(ledgerPath, 'utf8'));
  const check = async (forged, at = cwd) => {
    await writeFile(ledgerPath, JSON.stringify({ ...real, ...forged }));
    const got = await orch._checkedMemoryLedger({ cwd: at, mount, dirs });
    return got && [got.mount, got.legacyMount];
  };
  assert.ok(existsSync(rules), 'a pause keeps the read-only copy in the checkout');
  await writeFile(ledgerPath, JSON.stringify({ ...real, mount: rules }));
  assert.deepEqual(await orch._checkedMemoryLedger({ cwd, mount, dirs }),
    { mount: rules, legacyMount: true, dirs, dropped: [], baseline: real.baseline, changes: real.changes }, 'a run paused before the write split');
  assert.deepEqual(await check({ mount: rules }, null), [mount, false], 'a stop without a cwd');
  assert.deepEqual(await check({ mount: memoryLoadedPath(pdir) }), [mount, false], 'another folder that exists');
  for (const [why, forged] of [['no baseline', { baseline: undefined }], ['a baseline that is a list', { baseline: [] }], ['dirs that are no list', { dirs: {} }]]) {
    assert.equal(await check(forged), null, `not the expected shape is no ledger: ${why}`);
  }
  // memory.json is agent-writable: a JSON null, a null dir entry and a change list that is no list read as no ledger, an
  // ignored entry and no changes — never a throw that costs the resume its memory.
  await writeFile(ledgerPath, 'null');
  assert.equal(await orch._checkedMemoryLedger({ cwd, mount, dirs }), null, 'a JSON null is no ledger');
  await writeFile(ledgerPath, JSON.stringify({ ...real, dirs: [null, ...real.dirs], changes: { 0: 'x' } }));
  const odd = await orch._checkedMemoryLedger({ cwd, mount, dirs });
  assert.deepEqual([odd?.dirs, odd?.dropped, odd?.changes], [dirs, [], []], 'a null dir entry is skipped; a change list that is no list is none');
  const away = `${rules}.away`;
  await rename(rules, away);
  try {
    assert.deepEqual(await check({ mount: rules }), [mount, false], 'the rules folder is gone');
    const outside = tmpDir('worca-mem-rules-link-');
    await mkdir(join(outside, 'project'));
    await symlink(outside, rules);
    try { assert.deepEqual(await check({ mount: rules }), [mount, false], 'the rules folder is a link'); }
    finally { await rm(rules); await rm(outside, { recursive: true, force: true }); }
  } finally { await rename(away, rules); }
});

test('two executions finishing together sync ONCE: one change entry, one store write', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const mount = orch.getState().memoryMount;
  const writesBefore = (await readScopeState(memoryRoot(), GLOBAL_SCOPE)).writesSinceDefrag;
  const entriesBefore = orch.memoryChanges.length;
  await writeFile(join(mount, 'global', 'race.md'), 'Two executions finish together.\n');
  const ctx = (id) => ({ nodeId: `n_${id}`, executionId: `x:${id}:1` });
  // Composite slices and parallel branches finish together: two syncs diffing against
  // ONE baseline would both write the file and both report it.
  await Promise.all([orch._syncMemory({ key: 'a' }, ctx('a')), orch._syncMemory({ key: 'b' }, ctx('b'))]);
  assert.equal(orch.memoryChanges.length, entriesBefore + 1, 'ONE change entry, not two');
  assert.deepEqual(orch.memoryChanges.at(-1).added.map((r) => `${r.scope}/${r.name}`), ['global/race']);
  assert.equal((await readScopeState(memoryRoot(), GLOBAL_SCOPE)).writesSinceDefrag, writesBefore + 1, 'ONE store write, not two');
  await assertStoredByRun(orch, GLOBAL_SCOPE, 'race');
  await assertNoProposals(orch);
});

test('a mount failure degrades to no memory; the run still finishes', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const seen = [];
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: recordingProducer(seen) },
  });
  orch._mountMemoryUnguarded = async () => { throw new Error('boom'); };
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  assert.equal(orch.memory, null, 'the run carries no memory');
  assert.equal(orch.memoryBlock, '');
  assert.equal(orch.getState().memoryMount, null);
  assert.equal(orch.getState().memoryRules, null);
  assert.ok(seen.length >= 4, `producers ran: ${seen.length}`);
  for (const s of seen) { assert.equal(s.block, '', `${s.key}: no block`); assert.equal(s.mount, null, `${s.key}: no mount`); assert.equal(s.rules, null, `${s.key}: no rules copy`); assert.equal(s.sentinel, null); }
  assert.equal(existsSync(join(orch.getState().pipelineDir, 'memory.json')), false, 'no ledger without a mount');
  const detail = await readPipelineByKey(orch.members[0].projectKey, orch.pipeline.id);
  assert.match(detail.auditMarkdown, /Memory: not mounted \(boom\)/);
});

test('junk in a store scope never blocks the run\'s memory writes, and is logged as ignored, not as an I/O error', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  // One file a user dropped into the store by hand used to make the scope unwritable:
  // the pre-write snapshot listed it, threw ENAME, and every agent write to that scope
  // came back rejected with a reason naming a file the agent had never written.
  await rm(memoryRoot(), { recursive: true, force: true });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeFile(join(memoryRoot(), 'global', 'my notes.md'), 'Dropped in by hand.\n');
  const seen = [];
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: recordingProducer(seen) },
  });
  assert.equal((await orch.run()).status, 'done');
  await assertStoredByRun(orch, GLOBAL_SCOPE, 'style');   // the agent writes reached the store, none rejected
  await assertStoredByRun(orch, projectScope(orch.members[0].projectKey), 'lesson');
  await assertNoProposals(orch);
  const results = JSON.parse(await readFile(join(orch.getState().pipelineDir, RESULTS_FILE), 'utf8'));
  assert.deepEqual(results.memory.totals, { added: 2, modified: 0, deleted: 0, rejected: 0, failed: 0, proposed: 0 });
  assert.ok(!(await listMemory(memoryRoot(), GLOBAL_SCOPE)).some((e) => e.name === 'my notes'), 'the junk file is never served');
  const log = await readFile(join(orch.getState().pipelineDir, RUN_LOG_FILE), 'utf8');
  assert.match(log, /memory: ignored [^"]*my notes\.md \(invalid name/, log.split('\n').filter((l) => /memory/.test(l)).join('\n'));
  assert.equal(/cannot read [^"]*my notes\.md/.test(log), false, 'a junk name is not an I/O failure');
  assert.equal(seen[0].junk, false, 'and it never reaches the mount (captured live: teardown removes the checkout)');
});

test('a defragment run hands the agent the scope health it was started for: the task document carries the reasons and the always-on budget', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', `${'Rule A. '.repeat(40)}\n`, { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'b', 'Rule B.\n', { source: 'user', now: NOW, caps: CAPS });
  await bumpScopeState(memoryRoot(), GLOBAL_SCOPE, { writesSinceDefrag: 99 });
  let task = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') task = await readFile(ctx.bindings.task.path, 'utf8'); return runAgentExecution(ctx); } },
  });
  assert.equal((await orch.run()).status, 'done');
  assert.match(task, /## Original request\n\nDefragment global memory\./, 'the user request is still the task');
  assert.match(task, /\n## Memory health\n/);
  assert.match(task, /Level: overdue\./);
  assert.match(task, /- 99 memory writes since the last defragment/);
  assert.match(task, /files WITHOUT `paths`[^\n]*— now \d+ in 2 files/);
  // An ordinary run's task document never carries the section.
  let plain = null;
  const o2 = createOrchestrator({ projectDir: gitDir('mem'), workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (plain === null && ctx.bindings?.task?.path) plain = await readFile(ctx.bindings.task.path, 'utf8'); return runAgentExecution(ctx); } } });
  assert.equal((await o2.run()).status, 'done');
  assert.ok(plain && !plain.includes('## Memory health'), 'only a defragment run is briefed');
});

test('wf_memory_defrag + memoryScope global: one-scope mount, the mock merges, sync lands as defrag:, .state stamped, project scope untouched', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  const pk = projectKey(dir);
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'b', 'Rule B.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), projectScope(pk), 'keep', 'Keep me.\n', { source: 'user', now: NOW, caps: CAPS });
  await bumpScopeState(memoryRoot(), GLOBAL_SCOPE, { writesSinceDefrag: 7 });
  let mounted = null; let mountedRules = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') { mounted = (await readdir(ctx.memoryMount)).sort(); mountedRules = (await readdir(ctx.memoryRules)).sort(); } return runAgentExecution(ctx); } },
  });
  assert.equal(orch.memoryScope, 'global');
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  const st = orch.getState();
  // Captured LIVE from the defragmenter's own ctx: teardown removes the checkout the mount is in.
  assert.deepEqual(mounted, ['global'], 'ONE scope dir is mounted in the writable copy — never project/, and no git sentinel (it is outside git)');
  assert.deepEqual(mountedRules, ['.gitignore', 'global'], 'the rules copy mirrors the one scope, plus the sentinel');
  assert.deepEqual((await listMemory(memoryRoot(), GLOBAL_SCOPE)).map((e) => e.name), ['a'], 'b was merged into a and removed');
  const a = await readMemory(memoryRoot(), GLOBAL_SCOPE, 'a');
  assert.equal(a.meta.source, `defrag:${orch.pipeline.id}`);
  assert.ok(a.body.includes('Rule B.'), 'the merged body landed');
  const state = await readScopeState(memoryRoot(), GLOBAL_SCOPE);
  assert.equal(state.writesSinceDefrag, 0, 'zeroed AFTER the final sync counted the defragmenter\'s own writes');
  assert.equal(state.lastDefragRunId, orch.pipeline.id);
  assert.match(String(state.lastDefragAt), /^\d{4}-\d{2}-\d{2}T/);
  const snaps = await listSnapshots(memoryRoot(), GLOBAL_SCOPE);
  const snap = snaps.find((s) => s.id.includes(`-defrag-${orch.pipeline.id}`));   // A8: a same-second second snapshot carries a -NN suffix
  assert.ok(snap, `a defrag-sourced snapshot: ${snaps.map((s) => s.id)}`);
  assert.deepEqual(snap.files, ['a.md', 'b.md'], 'the pre-defrag scope is recoverable');
  assert.deepEqual((await listMemory(memoryRoot(), projectScope(pk))).map((e) => e.name), ['keep'], 'the other scope was never mounted, never touched');
  const results = JSON.parse(await readFile(join(st.pipelineDir, RESULTS_FILE), 'utf8'));
  // ONE entry: the node sync writes the repaired text back into the mount, so _buildResults'
  // final sync is a no-op (and an emptied b.md never re-enters the baseline — B19).
  assert.equal(results.memory.changes.length, 1);
  assert.equal(results.memory.changes[0].agentKey, 'memoryDefragmenter');
  assert.deepEqual(results.memory.changes[0].modified, [{ scope: 'global', name: 'a' }]);
  assert.deepEqual(results.memory.changes[0].deleted, [{ scope: 'global', name: 'b' }]);
  assert.deepEqual(results.memory.totals, { added: 0, modified: 1, deleted: 1, rejected: 0, failed: 0, proposed: 0 });
  assert.deepEqual(await listProposals(memoryRoot(), { runId: orch.pipeline.id }), [], 'a defragment run writes the store, it proposes nothing');
  assert.ok(existsSync(join(st.pipelineDir, 'defrag-report.md')), 'the report output landed in the pipeline dir');
  const detail = await readPipelineByKey(pk, orch.pipeline.id);
  assert.match(detail.auditMarkdown, /Memory: \+0 ~1 -1 by memoryDefragmenter/);
  assert.match(detail.auditMarkdown, /Memory: Global defragmented by this run\./);
});

/** A repo on `main` (the base branch a defragment reads, worktree.mjs baseBranchRef) whose commit carries the
 *  instruction files the project-scope defragment compares notes against. */
const GIT_ID = '-c user.email=t@t -c user.name=t';
function gitDirWithInstructions(files, { branch = 'main' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'worca-cc-mem-'));
  execSync(`git init -q -b ${branch} && git ${GIT_ID} commit -q --allow-empty -m init`, { cwd: dir });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  execSync(`git add -A && git ${GIT_ID} commit -q -m instructions`, { cwd: dir });
  return dir;
}
/** The copies a defragment's task names, by absolute path. */
const namedCopies = (task) => [...String(task).matchAll(/`([^`\n]+[\\/](?:CLAUDE|AGENTS)\.md)`/g)].map((m) => m[1]);
/** Run a project-scope mock defragment of `dir`; the task document its agent got. */
async function defragTask(dir) {
  let task = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'project', prompt: 'Defragment.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') task = await readFile(ctx.bindings.task.path, 'utf8'); return runAgentExecution(ctx); } },
  });
  const r = await orch.run();
  assert.equal(r.status, 'done', String(orch.getState().pauseDetail));
  return { task, orch };
}

test('a PROJECT-scope defragment gets read-only copies of the project\'s CLAUDE.md and AGENTS.md, named in its task with the base branch, outside the checkout', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDirWithInstructions({ 'CLAUDE.md': '# Rules\n\nRun npm ci before the suite.\n', 'AGENTS.md': '# Agents\n\nUse node 22.\n' });
  // The live checkout's uncommitted edit is never read: the copy is the base branch's committed text.
  await writeFile(join(dir, 'CLAUDE.md'), '# Rules\n\nUNCOMMITTED\n');
  const pk = projectKey(dir);
  await writeMemory(memoryRoot(), projectScope(pk), 'testing', 'Run npm ci before the suite.\n', { source: 'user', now: NOW, caps: CAPS });
  let task = null; let cwd = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'project', prompt: 'Defragment the memory of this project.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') { task = await readFile(ctx.bindings.task.path, 'utf8'); cwd = ctx.projectDir; } return runAgentExecution(ctx); } },
  });
  { const r = await orch.run(); assert.equal(r.status, 'done', String(orch.getState().pauseDetail)); }
  const pipelineDir = orch.getState().pipelineDir;
  assert.match(task, /\n## Instruction files\n/, 'the task names the copies');
  const copies = [...task.matchAll(/`([^`\n]+[\\/](?:CLAUDE|AGENTS)\.md)`/g)].map((m) => m[1]);
  assert.equal(copies.length, 2, task);
  for (const p of copies) {
    assert.ok(p.startsWith(pipelineDir + sep), `${p} is in the run's own folder`);
    assert.ok(!p.startsWith(cwd + sep), `${p} is outside the run's checkout`);
  }
  const claude = copies.find((p) => p.endsWith('CLAUDE.md'));
  const agents = copies.find((p) => p.endsWith('AGENTS.md'));
  assert.equal(await readFile(claude, 'utf8'), '# Rules\n\nRun npm ci before the suite.\n', 'the base branch\'s committed text, not the live edit');
  assert.equal(await readFile(agents, 'utf8'), '# Agents\n\nUse node 22.\n');
  if (process.platform !== 'win32') for (const p of copies) assert.equal((statSync(p).mode & 0o222), 0, `${p} is read-only`);
  assert.equal(await readFile(join(dir, 'CLAUDE.md'), 'utf8'), '# Rules\n\nUNCOMMITTED\n', 'the live checkout is never touched');
  const sha = execSync('git rev-parse --short HEAD', { cwd: dir }).toString().trim();
  assert.match(task, new RegExp(`from the base branch \`main\` at \`${sha}\``), 'the section names the branch and commit');
});

test('a project-scope defragment reads the BASE branch\'s instruction files, not the feature branch the live checkout is on', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDirWithInstructions({ 'CLAUDE.md': 'Base rule.\n', 'AGENTS.md': 'Base agents.\n' });
  const baseSha = execSync('git rev-parse --short HEAD', { cwd: dir }).toString().trim();
  writeFileSync(join(dir, 'CLAUDE.md'), 'Feature-only rule.\n');
  execSync(`git checkout -q -b feature && git ${GIT_ID} commit -q -am feature`, { cwd: dir });
  const { task } = await defragTask(dir);
  assert.match(task, new RegExp(`from the base branch \`main\` at \`${baseSha}\``), task);
  const claude = namedCopies(task).find((p) => p.endsWith('CLAUDE.md'));
  assert.equal(await readFile(claude, 'utf8'), 'Base rule.\n', 'the base branch\'s text, never the feature branch\'s');
  assert.equal(task.includes('Feature-only'), false);
});

test('a project-scope defragment with no base branch gets no instruction files', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  // No origin/HEAD, init.defaultBranch names a branch that does not exist, no `main`: only the checked-out branch,
  // which is not the base.
  const dir = gitDirWithInstructions({ 'CLAUDE.md': 'Rule.\n' }, { branch: 'trunk' });
  execSync('git config init.defaultBranch nosuch', { cwd: dir });
  const { task, orch } = await defragTask(dir);
  assert.equal(task.includes('## Instruction files'), false, task);
  assert.equal(existsSync(join(orch.getState().pipelineDir, 'instruction-files', 'CLAUDE.md')), false);
});

test('a project-scope defragment skips an instruction file over 256 KB', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDirWithInstructions({ 'CLAUDE.md': 'Rule.\n', 'AGENTS.md': `${'x'.repeat(256 * 1024)}\n` });
  const { task, orch } = await defragTask(dir);
  assert.deepEqual(namedCopies(task).map((p) => p.split(/[\\/]/).pop()), ['CLAUDE.md'], task);
  const log = await readFile(join(orch.getState().pipelineDir, RUN_LOG_FILE), 'utf8');
  assert.match(log, /AGENTS\.md[^\n]*over 256 KB/);
});

test('a project-scope defragment names only the instruction files the base branch has, and never a symlink', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const outside = mkdtempSync(join(tmpdir(), 'worca-mem-outside-'));
  writeFileSync(join(outside, 'secret.md'), 'secret\n');
  const dir = gitDirWithInstructions({ 'AGENTS.md': 'Use node 22.\n' });
  symlinkSync(join(outside, 'secret.md'), join(dir, 'CLAUDE.md'));
  execSync('git add -A && git -c user.email=t@t -c user.name=t commit -q -m link', { cwd: dir });
  let task = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'project', prompt: 'Defragment.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') task = await readFile(ctx.bindings.task.path, 'utf8'); return runAgentExecution(ctx); } },
  });
  { const r = await orch.run(); assert.equal(r.status, 'done', String(orch.getState().pauseDetail)); }
  const copies = [...task.matchAll(/`([^`\n]+[\\/](?:CLAUDE|AGENTS)\.md)`/g)].map((m) => m[1]);
  assert.deepEqual(copies.map((p) => p.split(/[\\/]/).pop()), ['AGENTS.md'], task);
  assert.equal(task.includes('secret'), false);
  rmSync(outside, { recursive: true, force: true });
});

test('a GLOBAL defragment never gets the hosting project\'s instruction files', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDirWithInstructions({ 'CLAUDE.md': 'Run npm ci.\n', 'AGENTS.md': 'Use node 22.\n' });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  let task = null;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => { if (ctx.node.key === 'memoryDefragmenter') task = await readFile(ctx.bindings.task.path, 'utf8'); return runAgentExecution(ctx); } },
  });
  { const r = await orch.run(); assert.equal(r.status, 'done', String(orch.getState().pauseDetail)); }
  assert.ok(task && !task.includes('## Instruction files'), 'no section');
  assert.equal(existsSync(join(orch.getState().pipelineDir, 'instruction-files')), false, 'no copies');
});

test('memoryScope: the constructor refuses the illegal combinations (the API/CLI answer 400 first; this is the last line)', () => {
  const dir = gitDir('mem');
  assert.throws(() => createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', prompt: 'x', claude: { mock: true } }), /needs memoryScope/);
  assert.throws(() => createOrchestrator({ projectDir: dir, workflowId: 'wf_default', memoryScope: 'global', prompt: 'x', claude: { mock: true } }), /only valid with the Memory defragment workflow/);
  assert.throws(() => createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'both', prompt: 'x', claude: { mock: true } }), /must be "global" or "project"/);
  const workspace = { id: 'wks-two-0000abcd', key: 'wks-two-0000abcd', name: 'Two', description: '',
    projects: [{ projectKey: 'a-00000001', projectName: 'A', projectDir: dir }, { projectKey: 'b-00000002', projectName: 'B', projectDir: dir }] };
  assert.throws(() => createOrchestrator({ workspace, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'x', claude: { mock: true } }), /targets one project, not a workspace/);
});

test('a defragment run whose mount fails PAUSES on the setup failure policy instead of running on nothing', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'project', prompt: 'Defragment.', claude: { mock: true }, auto: true });
  orch._mountMemoryUnguarded = async () => { throw new Error('boom'); };
  const res = await orch.run();
  assert.equal(res.status, 'paused', JSON.stringify(res));
  const st = orch.getState();
  assert.equal(st.pauseReason, 'error');
  assert.match(String(st.pauseDetail || ''), /memory not mounted: boom/);
  assert.equal(orch.memory, null, 'no mount, no index');
  const detail = await readPipelineByKey(projectKey(dir), orch.pipeline.id);
  assert.match(detail.auditMarkdown, /Memory: not mounted \(boom\); a defragment run cannot continue\./);
});

test('memoryScope rides the resume point: a paused defrag resumes with ONE scope and still stamps', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'b', 'Rule B.\n', { source: 'user', now: NOW, caps: CAPS });
  let orchRef = null; let hangOnce = true; let mounted2 = null;
  const mkRunners = () => ({
    producer: async (ctx) => {
      if (hangOnce && ctx.node.key === 'memoryDefragmenter') {
        hangOnce = false;
        queueMicrotask(() => orchRef.pause());
        return new Promise((_r, rej) => {
          const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
          if (ctx.signal.aborted) onAbort(); else ctx.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      if (ctx.node.key === 'memoryDefragmenter') mounted2 = (await readdir(ctx.memoryMount)).sort();
      return runAgentExecution(ctx);
    },
  });
  const orch1 = createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true, runners: mkRunners() });
  orchRef = orch1;
  assert.equal((await orch1.run()).status, 'paused');
  const saved = readPipelineForResume(orch1.state.id);
  assert.equal(saved.resumePoint.memoryScope, 'global', 'the point carries the option');
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: saved });
  orchRef = orch2;
  assert.equal(orch2.memoryScope, 'global', 'rehydrated from the point, not from opts');
  assert.equal((await orch2.resume()).status, 'done');
  assert.deepEqual(mounted2, ['global'], 'ONE scope dir is mounted in the writable copy — never project/, and no git sentinel (it is outside git)');
  assert.deepEqual((await listMemory(memoryRoot(), GLOBAL_SCOPE)).map((e) => e.name), ['a']);
  assert.equal((await readScopeState(memoryRoot(), GLOBAL_SCOPE)).lastDefragRunId, orch2.pipeline.id);
});

// I1-F5 / amendment B31: "defragmented" must mean the store IS what the agent intended. A run
// whose writes were all refused is `done` all the same — zeroing the counters there would hide
// an unchanged (or worse) scope behind a green health card.
test('a defragment run whose write was REJECTED finishes done but does NOT stamp the scope', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  await bumpScopeState(memoryRoot(), GLOBAL_SCOPE, { writesSinceDefrag: 7 });
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true,
    runners: {
      producer: async (ctx) => {
        if (ctx.node.key === 'memoryDefragmenter') {
          // Over the 32 KB hard cap: syncBack refuses it and the node still finishes.
          await writeFile(join(ctx.memoryMount, 'global', 'a.md'), `---\nname: a\n---\n${'x'.repeat(40000)}\n`);
        }
        return runAgentExecution(ctx);
      },
    },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  const results = JSON.parse(await readFile(join(orch.getState().pipelineDir, RESULTS_FILE), 'utf8'));
  assert.ok(results.memory.totals.rejected >= 1, JSON.stringify(results.memory.totals));
  const state = await readScopeState(memoryRoot(), GLOBAL_SCOPE);
  assert.equal(state.writesSinceDefrag, 7, 'the counter is NOT reset');
  assert.equal(state.lastDefragRunId, null);
  assert.equal(state.lastDefragAt, null);
  // C6a and C9 are an ordinary local run's: a defragment run's refusal is in its summary, never a failed write.
  assert.equal(state.failedWrites, 0, 'no failed write is counted');
  assert.deepEqual(await warnLines(orch, /refused by the store|never reached the store|read-only copy/), []);
  const detail = await readPipelineByKey(projectKey(dir), orch.pipeline.id);
  assert.match(detail.auditMarkdown, /counters not reset/);
  assert.equal(/defragmented by this run/.test(detail.auditMarkdown), false, 'and it never claims success');
});

test('an agent that `git add -f`s the mount never gets it onto the kept branch: the exclusion set is UNSTAGED before the add', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  let forced = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: {
      producer: async (ctx) => {
        // The one way a mount file can reach the index despite the sentinel: an explicit `-f`.
        if (!forced && ctx.node.key === 'implementer' && ctx.memoryMount) {
          forced = true;
          assert.equal(spawnSync('git', ['-C', ctx.projectDir, 'add', '-f', MEMORY_RULES_REL]).status, 0);
        }
        return runAgentExecution(ctx);
      },
    },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  assert.equal(forced, true, 'the mount existed and was force-staged');
  const tree = spawnSync('git', ['-C', dir, 'ls-tree', '-r', '--name-only', orch.getState().branch.feature]).stdout.toString().split(/\r?\n/).filter(Boolean);
  assert.ok(!tree.some((q) => q.startsWith('.claude/rules/worca/')), `the kept branch carries no mount file: ${tree.join(',')}`);
  assert.ok(tree.includes('src/feature.mjs'), 'and the agent work was still committed');
});

// ── failed writes are reported, never silent (memory-write-split design D9/D10/D13) ──────────

/** Feed the harness one Write tool_use + its tool_result through the REAL event translator, as the
 *  stream-json runner would. `attr` is what orchestrator._nodeCtx hands every frame of an execution. */
function feedWrite(orch, ctx, { file, ok, error = 'Claude requested permissions to edit ' + file + ' which is a sensitive file.', id = 'toolu_01' }) {
  const attr = { nodeId: ctx.nodeId, executionId: ctx.executionId, cycle: ctx.ordinal };
  orch._onAgentEvent('implementer', { type: 'assistant', text: '', raw: { type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: file, content: 'x' } }] } } }, attr);
  orch._onAgentEvent('implementer', { type: 'log', text: '', raw: { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: !ok, content: ok ? 'File created successfully' : `<tool_use_error>${error}</tool_use_error>` }] } } }, attr);
}

test('a refused write into the rules copy is reported: warn line, audit, results.json, ledger, .state counters, health "failing"', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await rm(memoryRoot(), { recursive: true, force: true });
  let fed = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (ctx.node.key === 'implementer' && !fed && ctx.memoryRules) {
        fed = true;
        feedWrite(orch, ctx, { file: join(ctx.memoryRules, 'project', 'trap.md'), ok: false });
      }
      return runAgentExecution(ctx);
    } },
  });
  assert.equal((await orch.run()).status, 'done');
  const pk = orch.members[0].projectKey;
  const results = JSON.parse(await readFile(join(orch.getState().pipelineDir, RESULTS_FILE), 'utf8'));
  assert.equal(results.memory.changes.length, 1);
  const ch = results.memory.changes[0];
  assert.equal(ch.agentKey, 'implementer');
  assert.deepEqual({ added: ch.added, modified: ch.modified, deleted: ch.deleted, rejected: ch.rejected }, { added: [], modified: [], deleted: [], rejected: [] });
  assert.equal('proposed' in ch, false, 'the direct entry has no proposed array');
  assert.equal(ch.failed.length, 1);
  assert.equal(ch.failed[0].scope, 'project'); assert.equal(ch.failed[0].name, 'trap');
  assert.match(ch.failed[0].reason, /^written into the read-only rules copy: Claude requested permissions to edit .* which is a sensitive file\.$/);
  assert.deepEqual(results.memory.totals, { added: 0, modified: 0, deleted: 0, rejected: 0, failed: 1, proposed: 0 });
  const detail = await readPipelineByKey(pk, orch.pipeline.id);
  assert.match(detail.auditMarkdown, /Memory: \+0 ~0 -0 \(1 failed\) by implementer: failed project\/trap\.md: written into the read-only rules copy/);
  const log = await readFile(join(orch.getState().pipelineDir, RUN_LOG_FILE), 'utf8');
  const warn = log.split('\n').filter((l) => /"level":"warn"/.test(l) && /never reached the store/.test(l));
  assert.equal(warn.length, 1, log.split('\n').filter((l) => /memory/.test(l)).join('\n'));
  assert.match(warn[0], /project\/trap\.md written by implementer never reached the store: written into the read-only rules copy: Claude requested permissions/);
  const st = await readScopeState(memoryRoot(), projectScope(pk));
  assert.equal(st.failedWrites, 1); assert.equal(st.lastFailedRunId, orch.pipeline.id); assert.ok(st.lastFailedAt);
  assert.equal((await readScopeState(memoryRoot(), GLOBAL_SCOPE)).failedWrites, 0, 'only the scope that was written to');
  const { memoryHealth } = await import('../src/core/memory-store.mjs');
  assert.equal(memoryHealth(await listMemory(memoryRoot(), projectScope(pk)), st, {}).level, 'failing', 'an empty scope whose writes fail is not "fresh" (default caps: memoryCaps lives in settings.mjs and reads HOME)');
});

test('a failed write followed by a successful write of the SAME file is not reported; a write beside the scope dirs is', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await rm(memoryRoot(), { recursive: true, force: true });
  let fed = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (ctx.node.key === 'implementer' && !fed && ctx.memoryMount) {
        fed = true;
        const f = join(ctx.memoryMount, 'project', 'lesson.md');
        feedWrite(orch, ctx, { file: f, ok: false, error: 'File has not been read yet.', id: 'toolu_a' });
        await writeFile(f, 'Run npm ci before the suite.\n');
        feedWrite(orch, ctx, { file: f, ok: true, id: 'toolu_b' });
        feedWrite(orch, ctx, { file: join(ctx.memoryMount, 'notes.md'), ok: false, error: 'disk full', id: 'toolu_c' });
      }
      return runAgentExecution(ctx);
    } },
  });
  assert.equal((await orch.run()).status, 'done');
  const ch = orch.memoryChanges.find((c) => c.agentKey === 'implementer');
  assert.deepEqual(ch.added.map((r) => r.name), ['lesson'], 'the successful retry was stored');
  assert.deepEqual(ch.failed, [{ scope: '', name: 'notes', reason: 'disk full' }], 'the retried key is clean; the stray write beside the scope dirs is reported with an empty scope');
  const st = await readScopeState(memoryRoot(), projectScope(orch.members[0].projectKey));
  assert.equal(st.failedWrites, 0, 'a write beside the scope dirs counts against no scope');
});

test('the run-end sync drains the bookkeeping of an execution that never finished (a stopped run)', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await rm(memoryRoot(), { recursive: true, force: true });
  let tripped = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (ctx.node.key === 'implementer' && !tripped && ctx.memoryRules) {
        tripped = true;
        feedWrite(orch, ctx, { file: join(ctx.memoryRules, 'global', 'trap.md'), ok: false });
        await orch.stop();
      }
      return runAgentExecution(ctx);
    } },
  });
  await orch.run();
  // Whether the aborted execution still reached _afterExecution (its own sync) or not (the run-end
  // sync drained it) depends on abort timing; what must hold is that the failure was reported ONCE.
  const carriers = orch.memoryChanges.filter((c) => (c.failed || []).some((f) => f.name === 'trap'));
  assert.equal(carriers.length, 1, JSON.stringify(orch.memoryChanges));
  assert.deepEqual(carriers[0].failed.map((f) => `${f.scope}/${f.name}`), ['global/trap']);
  assert.ok(['final', 'n_implementer'].includes(carriers[0].nodeId), carriers[0].nodeId);
  assert.equal((await readScopeState(memoryRoot(), GLOBAL_SCOPE)).failedWrites, 1);
});

// ── frozen at run start (#943) ───────────────────────────────────────────────

const hangUntilAbort = (ctx) => new Promise((_r, rej) => {
  const onAbort = () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); };
  if (ctx.signal.aborted) onAbort(); else ctx.signal.addEventListener('abort', onAbort, { once: true });
});
const listOrNull = async (p) => (existsSync(p) ? (await readdir(p)).sort() : []);

test('frozen: a store write made mid-run (Chat / REST) never reaches a later execution\'s rules copy or writable copy, and is no proposal', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  const pk = projectKey(dir);
  const seen = [];
  let wrote = false;
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      seen.push({ key: ctx.node.key, rules: await listOrNull(join(ctx.memoryRules, 'project')), mount: await listOrNull(join(ctx.memoryMount, 'project')),
        testing: await readFile(join(ctx.memoryRules, 'global', 'testing.md'), 'utf8') });
      if (!wrote && ctx.node.key === 'planner') {
        wrote = true;
        // What Chat's remember tool or PUT /api/memory does while the run is live.
        await writeMemory(memoryRoot(), projectScope(pk), 'chat-note', 'Told in Chat mid-run.\n', { source: 'ask', now: NOW, caps: CAPS });
        await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'Rewritten in Chat mid-run.\n', { source: 'ask', now: NOW, caps: CAPS });
      }
      return runAgentExecution(ctx);
    } },
  });
  assert.equal((await orch.run()).status, 'done');
  assert.ok(wrote && seen.length >= 4, `producers ran: ${seen.length}`);
  for (const s of seen) {
    assert.deepEqual([s.rules, s.mount], [[], []], `${s.key}: the mid-run note never loads: ${JSON.stringify(s)}`);
    assert.match(s.testing, /How the suite runs\./, `${s.key}: the frozen text of an edited note`);
  }
  assert.ok(await readMemory(memoryRoot(), projectScope(pk), 'chat-note'), 'the store keeps the Chat write');
  assert.match((await readMemory(memoryRoot(), GLOBAL_SCOPE, 'testing')).body, /Rewritten in Chat mid-run\./, 'and the edit — the run never puts its frozen copy back');
  await assertNoProposals(orch, 'the run proposes nothing it did not write');
  assert.equal(orch.memorySummary(), null, 'and records no memory change');
});

test('frozen: a resume keeps the writable copy and rebuilds the rules copy from memory-loaded, not from today\'s store', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  // The paused execution writes a note: a kept writable copy still holds it after the resume, a rebuilt one would not.
  const { dir, orch: orch1, mkRunners, setRef } = await pausedRun({ onPause: (ctx) => writeFile(join(ctx.memoryMount, 'global', 'kept.md'), 'Written before the pause.\n') });
  const pdir = orch1.getState().pipelineDir;
  const pk = orch1.members[0].projectKey;
  const set1 = JSON.parse(await readFile(join(pdir, 'memory.json'), 'utf8')).loaded.set;
  assert.ok(existsSync(join(memoryLoadedPath(pdir), 'global', 'testing.md')));
  // The store moves on while the run is paused.
  await writeMemory(memoryRoot(), projectScope(pk), 'later', 'Written while the run was paused.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'Changed while paused.\n', { source: 'user', now: NOW, caps: CAPS });
  const saved = readPipelineForResume(orch1.state.id);
  const runners = mkRunners();
  const seen = [];
  const producer = runners.producer;
  runners.producer = async (ctx) => {
    seen.push({ key: ctx.node.key, rules: await listOrNull(join(ctx.memoryRules, 'project')), mount: await listOrNull(join(ctx.memoryMount, 'project')),
      testing: await readFile(join(ctx.memoryMount, 'global', 'testing.md'), 'utf8'),
      kept: [existsSync(join(ctx.memoryMount, 'global', 'kept.md')), existsSync(join(ctx.memoryRules, 'global', 'kept.md'))] });
    return producer(ctx);
  };
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners, resume: saved });
  setRef(orch2);
  assert.equal((await orch2.resume()).status, 'done');
  assert.ok(seen.length >= 1, 'the resumed segment ran producers');
  for (const s of seen) {
    assert.deepEqual([s.rules, s.mount], [[], []], `${s.key}: the note written while paused never loads`);
    assert.match(s.testing, /How the suite runs\./, `${s.key}: the frozen text, not today's`);
    assert.deepEqual(s.kept, [true, false], `${s.key}: the writable copy keeps what the paused execution wrote; the rules copy is the frozen set`);
  }
  await rm(join(scopeDir(memoryRoot(), GLOBAL_SCOPE), 'kept.md'), { force: true });   // the store is shared by the file's tests
  assert.equal(JSON.parse(await readFile(join(pdir, 'memory.json'), 'utf8')).loaded.set, set1, 'the same set before and after the resume');
  assert.ok(orch2.state.steps.filter((x) => x.agentKey).every((x) => x.memory?.set === set1), 'every step, both segments, names that set');
});

test('step records: every agent step carries memory { mode: frozen, set } = the ledger\'s loaded set; a role note reaches its role\'s prompt only', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'impl-trap', '---\nname: impl-trap\ndescription: For implementers\nroles: implementer\n---\nRun the codegen before the suite.\n', { source: 'user', now: NOW, caps: CAPS });
  const seen = [];
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      seen.push({ key: ctx.node.key, block: ctx.memoryBlock, rules: await listOrNull(join(ctx.memoryRules, 'global')), mount: await listOrNull(join(ctx.memoryMount, 'global')) });
      return runAgentExecution(ctx);
    } },
  });
  assert.equal((await orch.run()).status, 'done');
  const ledger = JSON.parse(await readFile(join(orch.getState().pipelineDir, 'memory.json'), 'utf8'));
  assert.deepEqual(ledger.loaded.files.map((f) => f.path), ['global/impl-trap.md', 'global/testing.md']);
  assert.deepEqual(ledger.loaded.files[0].roles, ['implementer']);
  const agentSteps = orch.state.steps.filter((x) => x.agentKey);
  assert.ok(agentSteps.length >= 3, JSON.stringify(orch.state.steps.map((x) => x.key)));
  for (const st of agentSteps) {
    assert.equal(st.memory.mode, 'frozen', st.key);
    assert.equal(st.memory.set, ledger.loaded.set, `${st.key}: the step names the ledger's set`);
    assert.equal(st.memory.files, 1, `${st.key}: one note loads into every agent (the role note does not count)`);
    if (st.agentKey === 'implementer') assert.deepEqual(st.memory.roleNotes, ['global/impl-trap.md']);
    else assert.equal('roleNotes' in st.memory, false, st.key);
  }
  assert.ok(orch.state.steps.filter((x) => !x.agentKey).every((x) => !('memory' in x)), 'only agent steps carry it');
  for (const s of seen) {
    assert.deepEqual(s.rules, ['testing.md'], `${s.key}: the role note never enters the rules copy`);
    assert.deepEqual(s.mount, ['impl-trap.md', 'testing.md'], `${s.key}: it is in the writable copy, to edit`);
    const has = s.block.includes('## Worca memory for the implementer role') && s.block.includes('Run the codegen before the suite.');
    assert.equal(has, s.key === 'implementer', `${s.key}: role notes only in the implementer's prompt`);
  }
});

test('noMemory: no mount, no ledger, step memory { mode: off }, nothing stored or proposed — and the resume point keeps it', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  const storeBefore = await treeTexts(memoryRoot());
  const seen = [];
  let orchRef = null; let hangOnce = true;
  const mkRunners = () => ({ producer: async (ctx) => {
    seen.push({ key: ctx.node.key, block: ctx.memoryBlock, mount: ctx.memoryMount, rules: ctx.memoryRules });
    if (hangOnce && ctx.node.key === 'implementer') { hangOnce = false; queueMicrotask(() => orchRef.pause()); return hangUntilAbort(ctx); }
    return runAgentExecution(ctx);
  } });
  const orch1 = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, noMemory: true, runners: mkRunners() });
  orchRef = orch1;
  assert.equal(orch1.memoryOff, true);
  assert.equal((await orch1.run()).status, 'paused');
  const pdir = orch1.getState().pipelineDir;
  const saved = readPipelineForResume(orch1.state.id);
  assert.equal(saved.resumePoint.noMemory, true, 'the resume point carries the option');
  assert.equal(orch1._buildResumePoint(null).noMemory, true);
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: saved });
  orchRef = orch2;
  assert.equal(orch2.memoryOff, true, 'rehydrated from the point, not from opts');
  assert.equal((await orch2.resume()).status, 'done');
  assert.ok(seen.length >= 3, `producers ran: ${seen.length}`);
  for (const s of seen) assert.deepEqual([s.block, s.mount, s.rules], ['', null, null], `${s.key}: no memory at all`);
  assert.equal(orch2.memory, null);
  assert.equal(existsSync(join(pdir, 'memory.json')), false, 'no ledger');
  assert.equal(existsSync(memoryLoadedPath(pdir)), false, 'no frozen set');
  assert.equal(existsSync(memoryWorkPath(pdir)), false, 'no writable copy');
  const agentSteps = orch2.state.steps.filter((x) => x.agentKey);
  assert.ok(agentSteps.length >= 3);
  assert.ok(agentSteps.every((x) => JSON.stringify(x.memory) === JSON.stringify({ mode: 'off' })), JSON.stringify(agentSteps.map((x) => x.memory)));
  assert.equal(existsSync(join(proposalsDir(memoryRoot()), `${orch1.pipeline.id}.json`)), false, 'nothing under .proposals');
  assert.deepEqual(await listProposals(memoryRoot(), { runId: orch1.pipeline.id }), []);
  assert.deepEqual(await treeTexts(memoryRoot()), storeBefore, 'the store is unchanged (I5)');
  const detail = await readPipelineByKey(orch1.members[0].projectKey, orch1.pipeline.id);
  assert.equal((detail.auditMarkdown.match(/Memory: off for this run/g) || []).length, 1, 'the audit says so once, not again on the resume');
});

test('a step pinned to Codex gets the memory block worded for Codex (read the files); the run\'s Claude Code steps keep the loaded-rules wording', async () => {
  const { MEMORY_BLOCK_INTRO_LOCAL, MEMORY_BLOCK_INTRO_READ_LOCAL } = await import('../src/core/memory-store.mjs');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  const seen = [];
  const orch = createOrchestrator({
    projectDir: gitDir('mem-pinned'), workflowId: 'wf_default', prompt: 'demo task', auto: true, guardrailsId: 'permissive',
    claude: { mock: true, allowUnguardedEngine: true }, overlay: { nodes: { n_plan: { model: 'gpt-5.5', engine: 'codex' } } },
    runners: { producer: recordingProducer(seen) },
  });
  const res = await orch.run();
  assert.equal(res.status, 'done', JSON.stringify(res));
  const plan = seen.filter((s) => s.key === 'planner');
  const impl = seen.filter((s) => s.key === 'implementer');
  assert.ok(plan.length && impl.length, JSON.stringify(seen.map((s) => s.key)));
  // A local ordinary run: both are text L (C5), each worded for its harness.
  for (const s of plan) assert.ok(s.block.includes(MEMORY_BLOCK_INTRO_READ_LOCAL), 'the Codex step reads the files itself');
  for (const s of impl) assert.ok(s.block.includes(MEMORY_BLOCK_INTRO_LOCAL) && !s.block.includes(MEMORY_BLOCK_INTRO_READ_LOCAL), 'a Claude Code step is told they are loaded');
});

// ── a local run writes the store directly (D1); its read-only copy keeps the frozen set (I2, I7) ──

/** Seed what a frozen-set row needs: a note to edit, one to empty, an untouched one and (optionally) a role note. */
async function seedFrozen(pk, { roleNote = false } = {}) {
  await rm(memoryRoot(), { recursive: true, force: true });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'How the suite runs.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'edit-me', 'The frozen text.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), projectScope(pk), 'drop-me', 'Emptied in step 1.\n', { source: 'user', now: NOW, caps: CAPS });
  if (roleNote) await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'impl-trap', '---\nname: impl-trap\ndescription: For implementers\nroles: implementer\n---\nRun the codegen before the suite.\n', { source: 'user', now: NOW, caps: CAPS });
}
/** Step 1's writes into the writable copy: add a note, edit one, empty one. */
async function addEditEmpty(mount) {
  await writeFile(join(mount, 'project', 'new-note.md'), 'Added in step 1.\n');
  const p = join(mount, 'global', 'edit-me.md');
  await writeFile(p, (await readFile(p, 'utf8')).replaceAll('The frozen text.', 'Edited in step 1.'));   // the description repeats the body
  await writeFile(join(mount, 'project', 'drop-me.md'), '');   // emptied = deleted (B19)
}
/** What step 1 did is in the store (C1): the precondition of every frozen-set row. */
async function assertStep1Stored(orch, pk) {
  assert.match((await assertStoredByRun(orch, GLOBAL_SCOPE, 'edit-me')).body, /Edited in step 1\./);
  await assertStoredByRun(orch, projectScope(pk), 'new-note');
  assert.equal(await readMemory(memoryRoot(), projectScope(pk), 'drop-me'), null, 'the emptied note left the store');
  await assertNoProposals(orch);
}

test('frozen (I2): every later step\'s rules copy is the copy made at the mount — no new note, the frozen text, the emptied note still there, no role note, no Chat note', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const pk = projectKey(dir);
  await seedFrozen(pk, { roleNote: true });
  let atMount = null; let wrote = false;
  const later = [];
  const hook = async (ctx) => {
    const rules = await treeTexts(ctx.memoryRules);
    if (atMount === null) atMount = rules; else later.push({ key: ctx.node.key, rules });
    if (!wrote && ctx.node.key === 'planner') {
      wrote = true;
      await addEditEmpty(ctx.memoryMount);
      // What Chat's remember tool or PUT /api/memory does while the run is live.
      await writeMemory(memoryRoot(), projectScope(pk), 'chat-note', 'Told in Chat mid-run.\n', { source: 'ask', now: NOW, caps: CAPS });
      await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'testing', 'Rewritten in Chat mid-run.\n', { source: 'ask', now: NOW, caps: CAPS });
    }
    return runAgentExecution(ctx);
  };
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook, verifier: hook } });
  assert.equal((await orch.run()).status, 'done');
  await assertStep1Stored(orch, pk);
  assert.deepEqual(atMount.map(([p]) => p), ['.gitignore', 'global/edit-me.md', 'global/testing.md', 'project/drop-me.md'], 'the frozen set, without the role note');
  assert.ok(later.length >= 3 && later.some((s) => s.key === 'implementer') && later.some((s) => s.key === 'reviewer'), JSON.stringify(later.map((s) => s.key)));
  for (const s of later) assert.deepEqual(s.rules, atMount, `${s.key}: the rules copy is the one made at the mount`);
});

test('C1/C4: an agent edits one note and empties another: the store takes the edit and drops the other before the next step, nothing waits, the snapshot holds both earlier texts', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  const scope = projectScope(projectKey(dir));
  await writeMemory(memoryRoot(), scope, 'keep-a', 'Old text of A.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), scope, 'drop-b', 'Old text of B.\n', { source: 'user', now: NOW, caps: CAPS });
  let wrote = false; let atNext = null;
  const hook = async (ctx) => {
    if (wrote && atNext === null) atNext = { key: ctx.node.key, a: await readMemory(memoryRoot(), scope, 'keep-a'), b: await readMemory(memoryRoot(), scope, 'drop-b') };
    if (!wrote && ctx.node.key === 'implementer') {
      wrote = true;
      const p = join(ctx.memoryMount, 'project', 'keep-a.md');
      await writeFile(p, (await readFile(p, 'utf8')).replaceAll('Old text of A.', 'New text of A.'));
      await writeFile(join(ctx.memoryMount, 'project', 'drop-b.md'), '');
    }
    return runAgentExecution(ctx);
  };
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook, verifier: hook } });
  assert.equal((await orch.run()).status, 'done');
  assert.ok(atNext, 'a step ran after the write');
  assert.match(atNext.a?.body || '', /New text of A\./, `${atNext.key}: the store held the edit when the next step started`);
  assert.equal(atNext.b, null, `${atNext.key}: and the emptied note was gone`);
  assert.equal((await assertStoredByRun(orch, scope, 'keep-a')).body.trim(), 'New text of A.');
  assert.equal(await readMemory(memoryRoot(), scope, 'drop-b'), null);
  await assertNoProposals(orch);
  const ch = orch.memoryChanges.find((c) => c.agentKey === 'implementer');
  assert.deepEqual([ch.added, ch.modified, ch.deleted], [[], [{ scope: 'project', name: 'keep-a' }], [{ scope: 'project', name: 'drop-b' }]]);
  const snap = (await listSnapshots(memoryRoot(), scope)).find((s) => s.id.includes(`-run-${orch.pipeline.id}`));
  assert.ok(snap, 'the sync snapshotted the scope before its first write');
  assert.deepEqual(snap.files, ['drop-b.md', 'keep-a.md']);
  assert.match(await readFile(join(snap.dir, 'keep-a.md'), 'utf8'), /Old text of A\./, 'History › Restore brings back the replaced text');
  assert.match(await readFile(join(snap.dir, 'drop-b.md'), 'utf8'), /Old text of B\./, 'and the removed one');
});

test('I7 (Q4 a): after step 1 adds, edits and empties a note, a later step pinned to Codex gets text L, and its read-only copy holds the frozen names and text — the first step after a resume too', { timeout: 120000 }, async () => {
  const { MEMORY_BLOCK_INTRO_LOCAL, MEMORY_BLOCK_INTRO_READ_LOCAL } = await import('../src/core/memory-store.mjs');
  const dir = gitDir('mem-pinned');
  const pk = projectKey(dir);
  await seedFrozen(pk);
  let atMount = null; let wrote = false; let segment = 1; let hangOnce = true; let orchRef = null;
  const seen = [];
  const runners = { producer: async (ctx) => {
    const rules = await treeTexts(ctx.memoryRules);
    atMount ??= rules;
    seen.push({ key: ctx.node.key, block: ctx.memoryBlock, rules, afterWrite: wrote, segment });
    if (!wrote && ctx.node.key === 'planner') { wrote = true; await addEditEmpty(ctx.memoryMount); }
    // The first Codex step is paused; the resumed segment runs it again first.
    if (hangOnce && ctx.node.key === 'implementer') { hangOnce = false; queueMicrotask(() => orchRef.pause()); return hangUntilAbort(ctx); }
    return runAgentExecution(ctx);
  } };
  const claude = { mock: true, allowUnguardedEngine: true };
  const orch = createOrchestrator({
    projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', auto: true, guardrailsId: 'permissive',
    claude, overlay: { nodes: { n_impl: { model: 'gpt-5.5', engine: 'codex' } } }, runners,
  });
  orchRef = orch;
  assert.equal((await orch.run()).status, 'paused');
  segment = 2;
  const orch2 = createOrchestrator({ projectDir: dir, claude, auto: true, runners, resume: readPipelineForResume(orch.state.id) });
  orchRef = orch2;
  const res = await orch2.resume();
  assert.equal(res.status, 'done', JSON.stringify(res));
  await assertStep1Stored(orch2, pk);
  const impl = seen.filter((s) => s.key === 'implementer');
  assert.ok(impl.every((s) => s.afterWrite) && impl.some((s) => s.segment === 1), JSON.stringify(seen.map((s) => [s.key, s.afterWrite, s.segment])));
  assert.equal(seen.find((s) => s.segment === 2)?.key, 'implementer', 'the first step after the resume is the Codex-pinned one');
  assert.deepEqual(atMount.map(([p]) => p), ['.gitignore', 'global/edit-me.md', 'global/testing.md', 'project/drop-me.md']);
  for (const s of impl) {
    assert.ok(s.block.includes(MEMORY_BLOCK_INTRO_READ_LOCAL), `${s.key}: the Codex step gets text L, worded for reading the files`);
    assert.deepEqual(s.rules, atMount, `${s.key}: the read-only copy it is told to read holds the frozen names and text`);
  }
  for (const s of seen.filter((x) => x.key !== 'implementer')) {
    assert.ok(s.block.includes(MEMORY_BLOCK_INTRO_LOCAL) && !s.block.includes(MEMORY_BLOCK_INTRO_READ_LOCAL), `${s.key}: a Claude Code step gets text L`);
  }
});

// ── a resume keeps the writable copy (I4) ────────────────────────────────────

const BIG = `---\nname: big\n---\n${'x'.repeat(40000)}\n`;   // over the 32 KB hard cap: the store refuses it
/** A run (wf_quick-fix) whose planner adds A (project/new-note) and edits B (global/edit-me), its own sync storing them,
 *  and whose first implementer execution then empties C (project/drop-me), writes D (project/big) over the size cap and
 *  is paused there: only the resume sync sees C and D. `atMount` is what the first execution saw (the frozen set). */
async function pausedAfterWrites() {
  const dir = gitDir('mem');
  const pk = projectKey(dir);
  await seedFrozen(pk);
  let orchRef = null; let hangOnce = true; let wrote = false; let atMount = null;
  const producer = async (ctx) => {
    atMount ??= { mount: await treeTexts(ctx.memoryMount), rules: await treeTexts(ctx.memoryRules) };
    if (!wrote && ctx.node.key === 'planner') {
      wrote = true;
      await writeFile(join(ctx.memoryMount, 'project', 'new-note.md'), 'Added in step 1.\n');
      const p = join(ctx.memoryMount, 'global', 'edit-me.md');
      await writeFile(p, (await readFile(p, 'utf8')).replaceAll('The frozen text.', 'Edited in step 1.'));
    }
    if (hangOnce && ctx.node.key === 'implementer') {
      hangOnce = false;
      await writeFile(join(ctx.memoryMount, 'project', 'drop-me.md'), '');
      await writeFile(join(ctx.memoryMount, 'project', 'big.md'), BIG);
      queueMicrotask(() => orchRef.pause());
      return hangUntilAbort(ctx);
    }
    return runAgentExecution(ctx);
  };
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer } });
  orchRef = orch;
  assert.equal((await orch.run()).status, 'paused');
  assert.ok(atMount, 'a producer ran before the pause');
  return { dir, pk, orch, atMount, pdir: orch.getState().pipelineDir };
}
/** Resume `run` on a twin; every producer execution records both copies first, then runs `hook`. */
async function resumeTwin(run, hook = null, onOrch = null) {
  const seen = [];
  const producer = async (ctx) => {
    seen.push({ key: ctx.node.key, mount: await treeTexts(ctx.memoryMount), rules: await treeTexts(ctx.memoryRules) });
    if (hook) await hook(ctx);
    return runAgentExecution(ctx);
  };
  const orch2 = createOrchestrator({ projectDir: run.dir, claude: { mock: true }, auto: true, runners: { producer }, resume: readPipelineForResume(run.orch.state.id) });
  if (onOrch) onOrch(orch2);   // before resume(): it runs in one step
  assert.equal((await orch2.resume()).status, 'done');
  assert.ok(seen.length, 'the resumed segment ran producers');
  return { orch2, seen, first: seen[0] };
}
/** Each change entry as [agentKey, added, modified, deleted, rejected] (`<rel>/<name>`). */
const changeShape = (changes) => changes.map((c) => [c.agentKey, ...['added', 'modified', 'deleted', 'rejected'].map((k) => (c[k] || []).map((r) => `${r.scope}/${r.name}`))]);
const REBUILT = /no longer holds what the run stored/;

test('I4: a resume keeps the writable copy — A and B with the agent\'s bytes (the store holds them repaired), C still empty, D with the agent\'s bytes and refused once; the rules copy is the frozen set; a later edit of A lands with no warning', { timeout: 120000 }, async () => {
  const run = await pausedAfterWrites();
  const P = projectScope(run.pk);
  const storedA = await assertStoredByRun(run.orch, P, 'new-note');
  const storedB = await assertStoredByRun(run.orch, GLOBAL_SCOPE, 'edit-me');
  assert.match(storedB.body, /Edited in step 1\./, 'precondition: the planner\'s own sync stored A and B');
  assert.ok(await readMemory(memoryRoot(), P, 'drop-me'), 'precondition: the paused execution was not synced yet');
  let edited = false;
  const { orch2, first } = await resumeTwin(run, async (ctx) => {
    if (edited || ctx.node.key !== 'implementer') return;
    edited = true;
    // The agent writes A's name again (an edit when the copy still holds A, a new file when a rebuild dropped it).
    const p = join(ctx.memoryMount, 'project', 'new-note.md');
    const text = existsSync(p) ? await readFile(p, 'utf8') : 'Added in step 1.\n';
    await writeFile(p, text.replaceAll('Added in step 1.', 'Edited after the resume.'));
  });
  assert.equal(first.key, 'implementer', 'the paused step runs first');
  const copy = new Map(first.mount);
  assert.equal(copy.get('project/new-note.md'), 'Added in step 1.\n', 'A: the agent\'s bytes, kept in the writable copy');
  assert.notEqual(storedA.text, 'Added in step 1.\n', 'precondition: the store repaired A');
  assert.equal(copy.get('global/edit-me.md'), run.atMount.mount.find(([p]) => p === 'global/edit-me.md')[1].replaceAll('The frozen text.', 'Edited in step 1.'),
    'B: the agent\'s bytes');
  assert.equal(copy.get('project/drop-me.md'), '', 'C: still empty, never back from the frozen set');
  assert.equal(copy.get('project/big.md'), BIG, 'D: the agent\'s bytes');
  assert.deepEqual(first.rules, run.atMount.rules, 'the rules copy is the frozen set');
  assert.equal(await readMemory(memoryRoot(), P, 'drop-me'), null, 'C left the store');
  assert.equal(await readMemory(memoryRoot(), P, 'big'), null, 'D never reached it');
  assert.deepEqual(changeShape(orch2.memoryChanges), [
    ['planner', ['project/new-note'], ['global/edit-me'], [], []],
    [null, [], [], ['project/drop-me'], ['project/big']],
    ['implementer', [], ['project/new-note'], [], []],
  ], 'D is refused once in the whole run; nothing frozen is written again');
  assert.equal((await readScopeState(memoryRoot(), P)).failedWrites, 1, 'and counted once');
  assert.match((await assertStoredByRun(orch2, P, 'new-note')).body, /Edited after the resume\./);
  assert.equal((await readMemory(memoryRoot(), GLOBAL_SCOPE, 'testing')).meta.source, 'user', 'an untouched frozen note is never re-stamped');
  assert.deepEqual(await warnLines(orch2, /new-note|edit-me/), [], 'no warning names A or B');
  assert.deepEqual(await warnLines(orch2, REBUILT), []);
  await assertNoProposals(orch2);
});

test('I4 rules 4 and 5: a resume whose writable copy lost a scope folder or is a link, whose ledger was neutralised or whose frozen set is gone rebuilds both copies from the frozen set; the next sync changes nothing in the store; one warn line names why', { timeout: 120000 }, async () => {
  const cases = [
    ['a scope folder removed', (run) => rm(join(memoryWorkPath(run.pdir), 'project'), { recursive: true }), /the scope folder project is missing/],
    ['a neutralised ledger', async (run) => {
      const file = join(run.pdir, 'memory.json');
      const ledger = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ ...ledger, mount: null, rules: null, dirs: [], baseline: {} }, null, 2));
    }, /memory\.json does not name exactly the run's scopes/],
    ['the frozen set removed', (run) => rm(memoryLoadedPath(run.pdir), { recursive: true }), /memory-loaded is missing/],
    ['a scope folder swapped for a link', async (run) => {
      const dir = join(memoryWorkPath(run.pdir), 'project');
      const away = tmpDir('worca-mem-linked-');
      linked.push(away);
      await rename(dir, join(away, 'project'));
      await symlink(join(away, 'project'), dir);
    }, /the scope folder project is missing from the writable copy or not a folder/],
    // C8: the writable copy itself swapped for a link to a folder that holds the paused execution's writes (C emptied, D
    // over the cap). The resume sync reads nothing through it, the resume does not keep it, and its target is untouched.
    ['the writable copy swapped for a link', async (run) => {
      const away = tmpDir('worca-mem-linked-');
      linked.push(away);
      await rename(memoryWorkPath(run.pdir), join(away, 'memory'));
      await symlink(join(away, 'memory'), memoryWorkPath(run.pdir));
      run.away = join(away, 'memory');
      run.awayBefore = await treeTexts(run.away);
    }, /the scope folder global is missing from the writable copy or not a folder/, async (run, orch2) => {
      const P = projectScope(run.pk);
      assert.ok(await readMemory(memoryRoot(), P, 'drop-me'), 'nothing was synced through the link: C is still in the store');
      assert.deepEqual(orch2.memoryChanges.filter((c) => c.nodeId === 'resume'), [], 'the resume sync found nothing to sync');
      assert.deepEqual(await treeTexts(run.away), run.awayBefore, 'the link target is never written or removed');
      assert.ok(run.awayBefore.some(([p, t]) => p === 'project/drop-me.md' && t === ''), 'precondition: the target holds the paused writes');
    }],
  ];
  const linked = [];
  try {
    for (const [why, tamper, reason, extra] of cases) {
      const run = await pausedAfterWrites();
      const P = projectScope(run.pk);
      await tamper(run);
      const before = run.orch.memoryChanges.length;
      let storeAtFirst = null;
      const { orch2, first } = await resumeTwin(run, async () => { storeAtFirst ??= [await scopeNotes(GLOBAL_SCOPE), await scopeNotes(P)]; });
      const loaded = await treeTexts(memoryLoadedPath(run.pdir));
      assert.deepEqual(first.mount, loaded, `${why}: the writable copy is the frozen set`);
      assert.deepEqual(first.rules, [['.gitignore', '*\n'], ...loaded], `${why}: so is the rules copy`);
      if (why !== 'the frozen set removed') assert.deepEqual(first.mount, run.atMount.mount, `${why}: the set this run started with`);
      const later = orch2.memoryChanges.slice(before).filter((c) => c.nodeId !== 'resume');
      assert.deepEqual(later.filter((c) => c.added.length || c.modified.length || c.deleted.length), [], `${why}: the next sync changes nothing: ${JSON.stringify(later)}`);
      assert.deepEqual([await scopeNotes(GLOBAL_SCOPE), await scopeNotes(P)], storeAtFirst, `${why}: the store is as the resume left it`);
      const warns = await warnLines(orch2, REBUILT);
      assert.equal(warns.length, 1, `${why}: ${warns.join('\n')}`);
      assert.match(warns[0], reason, why);
      if (extra) await extra(run, orch2);
    }
  } finally { await Promise.all(linked.map((d) => rm(d, { recursive: true, force: true }))); }
});

test('I4: a resume of a run that never mounted (no ledger, no frozen set) mounts the frozen set fresh and warns about no rebuild', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const pdir = orch.getState().pipelineDir;
  await rm(join(pdir, 'memory.json'));
  await rm(memoryLoadedPath(pdir), { recursive: true });
  const logs = []; orch.on('log', (l) => logs.push(l));   // a paused harness's run log file is not read back here
  await orch._mountMemory({ resume: true });
  assert.ok(existsSync(join(memoryLoadedPath(pdir), 'global', 'testing.md')), 'the frozen set is made as at a first mount');
  assert.ok(existsSync(join(orch.getState().memoryMount, 'global', 'testing.md')), 'and the writable copy from it');
  assert.ok(logs.some((l) => /^Memory frozen for this run/.test(l.text)), 'the log events are seen');
  assert.deepEqual(logs.filter((l) => REBUILT.test(l.text)), [], 'nothing was stored there to lose');
});

test('I4 rule 1: a run in a sandbox resumes onto the frozen set — what the paused execution wrote waits as a proposal, never stays in its writable copy, and no rebuild is warned about', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const mount = orch.getState().memoryMount;
  const frozen = await treeTexts(mount);   // pausedRun writes nothing
  const logs = []; orch.on('log', (l) => logs.push(l));   // a paused harness's run log file is not read back here
  await writeFile(join(mount, 'project', 'sandboxed.md'), 'Written in the sandbox.\n');
  orch.execEnvKind = 'e2b';   // the resume branch asks only _ordinaryLocalRun(); a sandbox reconnects after the mount
  await orch._mountMemory({ resume: true });
  assert.deepEqual(await treeTexts(mount), frozen, 'the writable copy is the frozen set again');
  assert.equal(await readMemory(memoryRoot(), projectScope(orch.members[0].projectKey), 'sandboxed'), null, 'nothing reached the store');
  // The next execution's sync still proposes: the mount took the frozen baseline, which describes the copy put back.
  await writeFile(join(mount, 'project', 'second.md'), 'Written after the resume.\n');
  await orch._syncMemory({ key: 'implementer' }, { nodeId: 'n_impl', executionId: 'x:n_impl:9' });
  assert.deepEqual((await listProposals(memoryRoot(), { runId: orch.pipeline.id })).map((p) => p.name).sort(), ['sandboxed', 'second'], 'each write waits for approval');
  assert.deepEqual(await treeTexts(mount), frozen, 'and the copy is put back again');
  assert.deepEqual(logs.filter((l) => l.level === 'warn').map((l) => l.text), [], 'no rebuild warning, no failed sync');
});

test('I6: a defragment run keeps text F, and its rules copy follows what its sync stored', { timeout: 120000 }, async () => {
  const { renderMemoryBlock, MEMORY_BLOCK_INTRO_LOCAL } = await import('../src/core/memory-store.mjs');
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'a', 'Rule A.\n', { source: 'user', now: NOW, caps: CAPS });
  await writeMemory(memoryRoot(), GLOBAL_SCOPE, 'b', 'Rule B.\n', { source: 'user', now: NOW, caps: CAPS });
  let orchRef = null; let block = null;
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (ctx.node.key === 'memoryDefragmenter') { block = ctx.memoryBlock; queueMicrotask(() => orchRef.pause()); return hangUntilAbort(ctx); }
      return runAgentExecution(ctx);
    } } });
  orchRef = orch;
  assert.equal((await orch.run()).status, 'paused');
  const introF = renderMemoryBlock([], { direct: true }).split('\n')[1];
  assert.ok(block?.includes(introF) && !block.includes(MEMORY_BLOCK_INTRO_LOCAL), `the defragmenter's block is text F, byte for byte: ${block}`);
  const mounted = join(orch.memory.mount, 'global', 'a.md');
  const rulesA = join(orch.memory.rules, 'global', 'a.md');
  await writeFile(mounted, (await readFile(mounted, 'utf8')).replaceAll('Rule A.', 'Rule A, rewritten.'));
  assert.doesNotMatch(await readFile(rulesA, 'utf8'), /rewritten/, 'precondition: the rules copy holds the old text');
  const res = await orch._syncMemory({ key: 'memoryDefragmenter' }, { nodeId: 'n_defrag', executionId: 'x:n_defrag:9' });
  assert.deepEqual(res.modified, [{ scope: 'global', name: 'a' }]);
  assert.match(await readFile(rulesA, 'utf8'), /Rule A, rewritten\./, 'the rules copy holds the rewritten text');
});

const C9_REASON = 'changed in the read-only copy and put back; write into the memory directories instead';
/** A change list's entries as `<rel>/<name>`. */
const refsOf = (list) => (list || []).map((r) => `${r.scope}/${r.name}`);
/** The run log's warn lines that match `re`. */
async function warnLines(orch, re) {
  const log = await readFile(join(orch.getState().pipelineDir, RUN_LOG_FILE), 'utf8');
  return log.split('\n').filter((l) => /"level":"warn"/.test(l) && re.test(l));
}

test('C9 (I2): a step edits a note in the read-only copy, adds one there and deletes one: the next step loads the frozen copy, each is one failed write with the C9 reason, one warn line and one count, and the store is unchanged', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const pk = projectKey(dir);
  await seedFrozen(pk);
  const scopes = [GLOBAL_SCOPE, projectScope(pk)];
  let atMount = null; let atNext = null; let storeBefore = null; let wrote = false;
  const hook = async (ctx) => {
    const rules = await treeTexts(ctx.memoryRules);
    if (atMount === null) atMount = rules;
    else if (wrote && atNext === null) atNext = { key: ctx.node.key, rules };
    if (!wrote && ctx.node.key === 'planner') {
      wrote = true;
      storeBefore = await Promise.all(scopes.map((s) => listMemory(memoryRoot(), s)));
      // Plain fs writes: the mock engine has no permission checks, as another engine would not.
      const p = join(ctx.memoryRules, 'global', 'edit-me.md');
      await writeFile(p, (await readFile(p, 'utf8')).replaceAll('The frozen text.', 'Edited in the read-only copy.'));
      await writeFile(join(ctx.memoryRules, 'project', 'stray.md'), 'Added in the read-only copy.\n');
      await rm(join(ctx.memoryRules, 'project', 'drop-me.md'));
    }
    return runAgentExecution(ctx);
  };
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook, verifier: hook } });
  assert.equal((await orch.run()).status, 'done');
  assert.deepEqual(atMount.map(([p]) => p), ['.gitignore', 'global/edit-me.md', 'global/testing.md', 'project/drop-me.md'], 'the frozen set');
  assert.ok(atNext, 'a step ran after the edit');
  assert.deepEqual(atNext.rules, atMount, `${atNext.key}: the rules copy is the copy made at the mount again (names and bytes, .gitignore too)`);
  const carriers = orch.memoryChanges.filter((c) => (c.failed || []).length);
  assert.equal(carriers.length, 1, JSON.stringify(orch.memoryChanges));
  assert.equal(carriers[0].agentKey, 'planner');
  assert.deepEqual([carriers[0].added, carriers[0].modified, carriers[0].deleted], [[], [], []], 'the writable copy was not touched');
  assert.deepEqual(carriers[0].failed, [
    { scope: 'global', name: 'edit-me', reason: C9_REASON },
    { scope: 'project', name: 'drop-me', reason: C9_REASON },
    { scope: 'project', name: 'stray', reason: C9_REASON },
  ]);
  const warns = await warnLines(orch, /never reached the store: changed in the read-only copy/);
  assert.equal(warns.length, 3, warns.join('\n'));
  for (const f of ['global/edit-me.md', 'project/drop-me.md', 'project/stray.md']) assert.equal(warns.filter((l) => l.includes(`${f} written by planner`)).length, 1, f);
  assert.equal((await readScopeState(memoryRoot(), GLOBAL_SCOPE)).failedWrites, 1, 'one count for the global note');
  const st = await readScopeState(memoryRoot(), projectScope(pk));
  assert.equal(st.failedWrites, 2, 'two for the project notes');
  assert.equal(st.lastFailedRunId, orch.pipeline.id);
  assert.deepEqual(await Promise.all(scopes.map((s) => listMemory(memoryRoot(), s))), storeBefore, 'the store is unchanged');
  await assertNoProposals(orch);
});

test('C9 in a git run: a .claude/rules swapped for a link is never put back through (one warn line, its target untouched); a read-only copy an agent removed is made again', { timeout: 120000 }, async () => {
  if (process.platform === 'win32') return;                               // a symlink needs a privilege there
  const C9_REFUSED = /the read-only copy was not checked or put back: \.claude\/rules\/worca in the run's folder is not the run's own folder/;
  await checkRows([
    { name: 'a .claude/rules link', run: async () => {
      const dir = gitDir('mem');
      await seedFrozen(projectKey(dir));
      const victim = tmpDir('worca-mem-victim-');
      try {
        await mkdir(join(victim, 'worca', '.worca-cc'), { recursive: true });
        await mkdir(join(victim, 'worca', 'global'));
        await writeFile(join(victim, 'worca', '.worca-cc', 'worca-cc.db'), 'The server\'s database.\n');
        await writeFile(join(victim, 'worca', 'keep.md'), 'A server-only file.\n');
        await writeFile(join(victim, 'worca', 'global', 'testing.md'), 'Not the frozen text.\n');
        const planted = await treeTexts(victim);
        let linkedAt = null; let atNext = null;
        const hook = async (ctx) => {
          const parent = dirname(ctx.memoryRules);                          // <cwd>/.claude/rules
          if (!linkedAt && ctx.node.key === 'planner') {
            linkedAt = parent;
            await rename(parent, `${parent}-moved`);
            await symlink(victim, parent);
          } else if (linkedAt && atNext === null) {
            atNext = await treeTexts(victim);
            await rm(parent);                                              // the link itself; then the copy goes back
            await rename(`${parent}-moved`, parent);
          }
          return runAgentExecution(ctx);
        };
        const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook, verifier: hook } });
        assert.equal((await orch.run()).status, 'done');
        assert.ok(atNext, 'a step ran after the link');
        assert.deepEqual(atNext, planted, 'nothing under the link target was unlinked or written');
        const warns = await warnLines(orch, C9_REFUSED);
        assert.equal(warns.length, 1, warns.join('\n'));
        assert.deepEqual(orch.memoryChanges.flatMap((c) => c.failed || []), [], 'nothing was put back');
      } finally { await rm(victim, { recursive: true, force: true }); }
    } },
    { name: 'a removed copy', run: async () => {
      const dir = gitDir('mem');
      await seedFrozen(projectKey(dir));
      let atMount = null; let atNext = null; let removed = false;
      const hook = async (ctx) => {
        if (atMount === null) atMount = await treeTexts(ctx.memoryRules);
        else if (removed && atNext === null) atNext = await treeTexts(ctx.memoryRules);
        if (!removed && ctx.node.key === 'planner') { removed = true; await rm(ctx.memoryRules, { recursive: true }); }
        return runAgentExecution(ctx);
      };
      const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook, verifier: hook } });
      assert.equal((await orch.run()).status, 'done');
      assert.ok(atNext, 'a step ran after the removal');
      assert.deepEqual(atNext, atMount, 'the next step loads the copy made at the mount, .gitignore too');
      assert.deepEqual(orch.memoryChanges.flatMap((c) => c.failed || []).map((f) => `${f.scope}/${f.name}: ${f.reason}`),
        ['global/edit-me', 'global/testing', 'project/drop-me'].map((n) => `${n}: ${C9_REASON}`), 'each note put back is one failed write');
      assert.deepEqual(await warnLines(orch, /the read-only copy was not checked or put back/), []);
    } },
  ]);
});

test('an error pause stores the failed execution\'s note before the row can be resumed (an Archive then keeps it), and syncs nothing once it can: the resume stores it no second time', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  const pk = projectKey(dir);
  await seedFrozen(pk);
  let failOnce = true;
  const producer = async (ctx) => {
    if (failOnce && ctx.node.key === 'implementer') {
      failOnce = false;
      await writeFile(join(ctx.memoryMount, 'project', 'at-error.md'), 'Written before the step failed.\n');
      throw new Error('boom');
    }
    return runAgentExecution(ctx);
  };
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer } });
  const order = [];
  let atPausedRow;                                                         // the store's note when the paused row is written
  const persist = orch._persist.bind(orch);
  orch._persist = async (...a) => {
    if (orch.state.status === 'paused' && atPausedRow === undefined) atPausedRow = await readMemory(memoryRoot(), projectScope(pk), 'at-error');
    const r = await persist(...a);
    if (orch.state.status === 'paused') order.push('paused row');
    return r;
  };
  const sync = orch._syncMemoryWith.bind(orch);
  orch._syncMemoryWith = (o) => { order.push(`sync ${o.nodeId}`); return sync(o); };
  const res = await orch.run();
  assert.deepEqual([res.status, res.reason], ['paused', 'error'], JSON.stringify(res));
  const at = order.indexOf('paused row');
  assert.ok(at > 0 && order[at - 1] === 'sync final', `the error pause's sync runs right before the paused row: ${order.join(', ')}`);
  assert.deepEqual(order.slice(at).filter((x) => x.startsWith('sync')), [], `no memory sync once the row can be resumed: ${order.join(', ')}`);
  assert.ok(atPausedRow, 'the failed execution\'s note is in the store before the row reads paused');
  const stored = await assertStoredByRun(orch, projectScope(pk), 'at-error');
  assert.deepEqual(orch.memoryChanges.filter((c) => [...c.added, ...c.modified].some((r) => r.name === 'at-error')).map((c) => [c.nodeId, refsOf(c.added), refsOf(c.modified)]),
    [['final', ['project/at-error'], []]], 'stored once, by the error pause\'s sync');
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: { producer }, resume: readPipelineForResume(orch.state.id) });
  assert.equal((await orch2.resume()).status, 'done');
  assert.deepEqual(orch2.memoryChanges.filter((c) => [...c.added, ...c.modified].some((r) => r.name === 'at-error')).map((c) => [c.nodeId, refsOf(c.added), refsOf(c.modified)]),
    [['final', ['project/at-error'], []]], 'the resume stores it no second time (the change list carries the error pause\'s entry)');
  assert.equal((await readMemory(memoryRoot(), projectScope(pk), 'at-error')).text, stored.text, 'the stored text is unchanged');
  assert.equal((await readScopeState(memoryRoot(), projectScope(pk))).failedWrites || 0, 0, 'nothing counted as a failed write');
});

test('C6: a scope at its file cap refuses a new note and takes an edit in the same execution: one warn line, one count, health "failing", then "overdue" with the full-scope reason after a later store write', { timeout: 120000 }, async () => {
  await rm(memoryRoot(), { recursive: true, force: true });
  const dir = gitDir('mem');
  const scope = projectScope(projectKey(dir));
  for (const n of ['keep-a', 'keep-b', 'keep-c']) await writeMemory(memoryRoot(), scope, n, `Old text of ${n}.\n`, { source: 'user', now: NOW, caps: CAPS });
  const file = settingsFile();
  const prev = existsSync(file) ? await readFile(file, 'utf8') : null;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ ...(prev ? JSON.parse(prev) : {}), memory: { maxFilesPerScope: 3 } }));
  try {
    assert.equal(memoryCaps().maxFilesPerScope, 3, 'precondition: the cap is read from the test home');
    let wrote = false;
    const hook = async (ctx) => {
      if (!wrote && ctx.node.key === 'implementer') {
        wrote = true;
        await writeFile(join(ctx.memoryMount, 'project', 'new-note.md'), 'Added past the cap.\n');
        const p = join(ctx.memoryMount, 'project', 'keep-a.md');
        await writeFile(p, (await readFile(p, 'utf8')).replaceAll('Old text of keep-a.', 'New text of keep-a.'));
      }
      return runAgentExecution(ctx);
    };
    const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true, runners: { producer: hook } });
    assert.equal((await orch.run()).status, 'done');
    assert.ok(wrote, 'the implementer wrote');
    const ch = orch.memoryChanges.find((c) => c.agentKey === 'implementer');
    assert.deepEqual(ch.added, []);
    assert.deepEqual(ch.modified, [{ scope: 'project', name: 'keep-a' }], 'the edit in the same execution lands');
    assert.deepEqual(ch.rejected, [{ scope: 'project', name: 'new-note', reason: 'scope is full (3 files)' }]);
    assert.equal(orch.memoryChanges.filter((c) => (c.rejected || []).length).length, 1, 'refused once');
    const warns = await warnLines(orch, /new-note\.md/);
    assert.equal(warns.length, 1, warns.join('\n'));
    assert.match(warns[0], /memory: project\/new-note\.md written by implementer was refused by the store: scope is full \(3 files\)/);
    const st = await readScopeState(memoryRoot(), scope);
    assert.equal(st.failedWrites, 1, 'counted once');
    assert.equal(st.lastFailedRunId, orch.pipeline.id);
    assert.equal(st.lastWriteAt, st.lastFailedAt, 'the edit and the refusal carry the sync\'s time');
    const { memoryScopeReport } = await import('../src/core/memory-store.mjs');
    assert.equal((await memoryScopeReport(memoryRoot(), scope, memoryCaps())).health.level, 'failing');
    await writeMemory(memoryRoot(), scope, 'keep-b', 'New text of keep-b.\n', { source: 'user', now: new Date().toISOString(), caps: CAPS });
    const { health } = await memoryScopeReport(memoryRoot(), scope, memoryCaps());
    assert.equal(health.level, 'overdue', JSON.stringify(health.reasons));
    assert.ok(health.reasons.includes('scope is full (3 of 3 files): runs cannot add notes until a defragment'), JSON.stringify(health.reasons));
  } finally {
    if (prev === null) await rm(file, { force: true }); else await writeFile(file, prev);
  }
});

// ── C7: a live run carries its memory changes on its state (state.memory = memorySummary()) ──────────────

/** Every `state` and `done` event of `orch`, in order. */
function eventsOf(orch) {
  const seen = [];
  orch.on('state', (st) => seen.push({ ev: 'state', st }));
  orch.on('done', (d) => seen.push({ ev: 'done', d }));
  return seen;
}
/** The state frames before the first `done`. */
const statesBeforeDone = (seen) => {
  const end = seen.findIndex((e) => e.ev === 'done');
  return (end < 0 ? seen : seen.slice(0, end)).filter((e) => e.ev === 'state').map((e) => e.st);
};
const carries = (st, pred) => Array.isArray(st?.memory?.changes) && st.memory.changes.some(pred);
const refNames = (c) => ['added', 'modified', 'deleted', 'rejected', 'proposed'].flatMap((k) => (c[k] || []).map((r) => `${k} ${r.scope}/${r.name}`));
/** A ledger entry another execution of the run wrote earlier (D24 rows forge it next to a null). */
const EARLIER = { executionId: 'x:n_plan:1', nodeId: 'n_plan', agentKey: 'planner', at: NOW, added: [{ scope: 'project', name: 'earlier' }], modified: [], deleted: [], rejected: [], failed: [] };

test('C7: an execution that stores one note puts it on the run state — its closing state frame carries the change and totals.added 1', { timeout: 120000 }, async () => {
  const dir = gitDir('mem');
  let wrote = false;
  const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true,
    runners: { producer: async (ctx) => {
      if (!wrote && ctx.node.key === 'implementer') { wrote = true; await writeFile(join(ctx.memoryMount, 'project', 'one.md'), 'One note.\n'); }
      return runAgentExecution(ctx);
    } } });
  const seen = eventsOf(orch);
  assert.equal((await orch.run()).status, 'done');
  const states = statesBeforeDone(seen);
  const first = states.find((st) => st.memory);
  assert.ok(first, 'a frame before done carries the change');
  assert.equal(first.status, 'running', 'the execution\'s own closing frame, while the run goes');
  assert.equal(first.memory.totals.added, 1);
  assert.deepEqual(first.memory.changes.map((c) => [c.agentKey, ...refNames(c)]), [['implementer', 'added project/one']]);
  assert.deepEqual(orch.getState().memory, orch.memorySummary(), 'the state holds what memorySummary() returns');
});

test('C7: a sandbox run\'s proposal is on the state too (totals.proposed)', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  assert.equal(orch.getState().memory, null, 'precondition: nothing changed yet');
  const mount = orch.getState().memoryMount;
  orch.execEnvKind = 'e2b';
  await writeFile(join(mount, 'project', 'sandboxed.md'), 'Written in the sandbox.\n');
  await orch._syncMemory({ key: 'implementer' }, { nodeId: 'n_impl', executionId: 'x:n_impl:9' });
  assert.equal(orch.getState().memory?.totals.proposed, 1, JSON.stringify(orch.getState().memory));
});

test('C7: each push sets state.memory before any await — the sync\'s own log line, emitted before its first await, already reads the new totals', { timeout: 120000 }, async () => {
  // A sibling execution's frame can fire during the awaits after a push; the log line is the last synchronous point.
  const pushRow = (name, { sandbox, line, total }) => ({ name, run: async () => {
    const { orch } = await pausedRun();
    assert.equal(orch.getState().memory, null, 'precondition: nothing changed yet');
    if (sandbox) orch.execEnvKind = 'e2b';
    const seen = [];
    orch.on('log', (l) => { if (l.source === 'memory' && line.test(l.text)) seen.push(orch.getState().memory?.totals?.[total] ?? null); });
    await writeFile(join(orch.getState().memoryMount, 'project', 'pushed.md'), 'One note.\n');
    await orch._syncMemory({ key: 'implementer' }, { nodeId: 'n_impl', executionId: 'x:n_impl:9' });
    assert.deepEqual(seen, [1]);
  } });
  await checkRows([
    pushRow('a direct sync (_syncMemoryWith)', { sandbox: false, line: /^Memory: \+1 /, total: 'added' }),
    pushRow('a sandbox proposal (_proposeMemoryWith)', { sandbox: true, line: /^Memory: 1 proposal/, total: 'proposed' }),
  ]);
});

test('C7: _memoryFrame sends a state frame only when the sync before it grew the ledger', { timeout: 120000 }, async () => {
  const { orch } = await pausedRun();
  const states = []; orch.on('state', (st) => states.push(st));
  orch._memoryFrame(orch.memoryChanges.length);
  assert.equal(states.length, 0, 'nothing changed: no frame');
  const before = orch.memoryChanges.length;
  orch.memoryChanges.push({ ...EARLIER, nodeId: 'final', executionId: null, agentKey: null });
  orch.state.memory = orch.memorySummary();
  orch._memoryFrame(before);
  assert.equal(states.length, 1, 'one frame for the grown ledger');
  assert.equal(states[0].memory.changes.at(-1).nodeId, 'final');
});

test('C7: a resume — the first frame with the remount carries the ledger and the interrupted execution\'s change', { timeout: 120000 }, async () => {
  const run = await pausedAfterWrites();
  let seen = null;
  await resumeTwin(run, null, (orch2) => { seen = eventsOf(orch2); });
  const first = statesBeforeDone(seen).find((st) => st.memoryMount);
  assert.ok(first, 'a frame carries the remount');
  assert.deepEqual(changeShape(first.memory?.changes || []), [
    ['planner', ['project/new-note'], ['global/edit-me'], [], []],
    [null, [], [], ['project/drop-me'], ['project/big']],
  ]);
});

test('C7: a resume whose paused execution wrote nothing — the first frame with the remount carries the earlier execution\'s change (the restore)', { timeout: 120000 }, async () => {
  let noted = false;
  const { dir, orch: orch1, mkRunners, setRef } = await pausedRun({ onStep: async (ctx) => {
    if (!noted && ctx.node.key === 'planner') { noted = true; await writeFile(join(ctx.memoryMount, 'project', 'earlier.md'), 'Stored by the planner.\n'); }
  } });
  assert.deepEqual(orch1.memoryChanges.map((c) => [c.agentKey, ...refNames(c)]), [['planner', 'added project/earlier']], 'precondition: the planner\'s sync stored it');
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: readPipelineForResume(orch1.state.id) });
  setRef(orch2);
  const seen = eventsOf(orch2);
  assert.equal((await orch2.resume()).status, 'done');
  const states = statesBeforeDone(seen);
  assert.equal(states[0].memoryMount, null, 'precondition: the first frames come before the remount');
  const first = states.find((st) => st.memoryMount);
  assert.deepEqual((first.memory?.changes || []).map((c) => [c.agentKey, ...refNames(c)]), [['planner', 'added project/earlier']], 'the resume sync pushed nothing');
});

test('C7: stopPaused — the stopped status frame carries the ledger the stop restored', { timeout: 120000 }, async () => {
  let noted = false;
  const { dir, orch: orch1 } = await pausedRun({ onStep: async (ctx) => {
    if (!noted && ctx.node.key === 'planner') { noted = true; await writeFile(join(ctx.memoryMount, 'project', 'earlier.md'), 'Stored by the planner.\n'); }
  } });
  const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(orch1.state.id) });
  const seen = eventsOf(orch2);
  assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
  const stopped = statesBeforeDone(seen).find((st) => st.status === 'stopped');
  assert.ok(stopped, 'a stopped frame');
  assert.deepEqual((stopped.memory?.changes || []).map((c) => [c.agentKey, ...refNames(c)]), [['planner', 'added project/earlier']]);
});

test('D24: a ledger entry that is not an object is dropped where the ledger is read back — a resume still syncs the interrupted writes, a stopPaused still runs its final sync', { timeout: 120000 }, async () => {
  const forge = async (orch) => {
    const file = join(orch.getState().pipelineDir, 'memory.json');
    const ledger = JSON.parse(await readFile(file, 'utf8'));
    ledger.changes = [null, EARLIER, ['x'], 'x'];
    await writeFile(file, JSON.stringify(ledger, null, 2));
  };
  const interrupted = (name) => async (ctx) => { await writeFile(join(ctx.memoryMount, 'project', `${name}.md`), 'Written before the pause.\n'); };
  await checkRows([
    { name: 'resume', run: async () => {
      const { dir, orch: orch1, mkRunners, setRef } = await pausedRun({ onPause: interrupted('resumed-note') });
      await forge(orch1);
      const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, runners: mkRunners(), resume: readPipelineForResume(orch1.state.id) });
      setRef(orch2);
      const seen = eventsOf(orch2);
      assert.equal((await orch2.resume()).status, 'done');
      await assertStoredByRun(orch2, projectScope(orch1.members[0].projectKey), 'resumed-note');
      const first = statesBeforeDone(seen).find((st) => st.memoryMount);
      assert.deepEqual((first?.memory?.changes || []).map((c) => [c.agentKey, c.nodeId, ...refNames(c)]),
        [['planner', 'n_plan', 'added project/earlier'], [null, 'resume', 'added project/resumed-note']], 'the one object entry, then the resume sync\'s');
    } },
    { name: 'stopPaused', run: async () => {
      const { dir, orch: orch1 } = await pausedRun({ onPause: interrupted('stopped-note') });
      await forge(orch1);
      const orch2 = createOrchestrator({ projectDir: dir, claude: { mock: true }, auto: true, resume: readPipelineForResume(orch1.state.id) });
      assert.equal((await orch2.stopPaused('ada')).status, 'stopped');
      await assertStoredByRun(orch2, projectScope(orch1.members[0].projectKey), 'stopped-note');
      assert.deepEqual(orch2.memoryChanges.map((c) => [c.nodeId, ...refNames(c)]), [['n_plan', 'added project/earlier'], ['final', 'added project/stopped-note']]);
    } },
  ]);
});

test('C7: the run-end sync and the error-pause sync each send one state frame before done, carrying their change (no earlier frame does)', { timeout: 120000 }, async () => {
  await checkRows([
    { name: 'a stopped run (the _buildResults sync)', run: async () => {
      const dir = gitDir('mem');
      let tripped = false;
      const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_default', prompt: 'demo task', claude: { mock: true }, auto: true,
        runners: { producer: async (ctx) => {
          if (ctx.node.key === 'implementer' && !tripped) {
            tripped = true;
            await writeFile(join(ctx.memoryMount, 'project', 'midflight.md'), 'Written before the stop.\n');
            await orch.stop();
          }
          return runAgentExecution(ctx);
        } } });
      const seen = eventsOf(orch);
      await orch.run();
      const states = statesBeforeDone(seen);
      const final = (st) => carries(st, (c) => c.nodeId === 'final' && (c.added || []).some((r) => r.name === 'midflight'));
      assert.deepEqual(states.map(final).filter(Boolean).length, 1, 'exactly one frame');
      assert.equal(final(states.at(-1)), true, 'the last frame before done');
      assert.equal(states.at(-1).status, 'stopped');
    } },
    { name: 'an error pause (_completePaused)', run: async () => {
      const dir = gitDir('mem');
      let failOnce = true;
      const orch = createOrchestrator({ projectDir: dir, workflowId: 'wf_quick-fix', prompt: 'demo task', claude: { mock: true }, auto: true,
        runners: { producer: async (ctx) => {
          if (failOnce && ctx.node.key === 'implementer') {
            failOnce = false;
            await writeFile(join(ctx.memoryMount, 'project', 'at-error.md'), 'Written before the step failed.\n');
            throw new Error('boom');
          }
          return runAgentExecution(ctx);
        } } });
      const seen = eventsOf(orch);
      const res = await orch.run();
      assert.deepEqual([res.status, res.reason], ['paused', 'error'], JSON.stringify(res));
      const states = statesBeforeDone(seen);
      const final = (st) => carries(st, (c) => c.nodeId === 'final' && (c.added || []).some((r) => r.name === 'at-error'));
      assert.deepEqual(states.map(final).filter(Boolean).length, 1, 'exactly one frame');
      assert.equal(final(states.at(-1)), true, 'the last frame before done');
      assert.equal(states.at(-1).status, 'paused');
    } },
  ]);
});
