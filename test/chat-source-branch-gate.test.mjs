// test/chat-source-branch-gate.test.mjs — the one gate (src/core/chat-source-branch-gate.mjs) that decides which git
// targets of a chat run card have no branch under "Chat asks me" and "Fixed branch": branchNeeds
// against fakes, targetsForBody's never-rejecting resolution, cardBranchGate's top-level mode, and the one-decider grep.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SERVER_MJS } from '../src/core/read-server-source.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { branchNeeds, cardBranchGate, targetsForBody, fixedSources, fixedSourceRefusal } from '../src/core/chat-source-branch-gate.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);

const T = (key, extra = {}) => ({ key, name: key, path: `/repos/${key}`, row: { key, name: key, path: `/repos/${key}`, vcs: 'git' }, ...extra });
/** Fake deps: per-key modes ({ mode, source }), `user` as the no-project answer under null, everything git unless told otherwise. */
function deps({ modes = {}, user = { mode: 'current', source: 'default' }, gitOn = true, folder = [], notRepo = [], seen = [] } = {}) {
  return {
    gitOn: () => gitOn,
    modeOf: (key) => { seen.push(key); return key && modes[key] ? modes[key] : user; },
    workModeOf: (t) => (folder.includes(t.key) || !gitOn ? 'folder' : 'git'),
    isGitRepo: (path) => !notRepo.some((k) => path.endsWith(`/${k}`)),
  };
}

test('a git project with no branch: one entry under require only', () => {
  assert.deepEqual(branchNeeds([T('api')], {}, deps({ modes: { api: { mode: 'require', source: 'project' } } })),
    [{ key: 'api', name: 'api', mode: 'require', source: 'project' }]);
  for (const mode of ['current', 'decide', 'fixed']) {
    assert.deepEqual(branchNeeds([T('api')], {}, deps({ modes: { api: { mode, source: 'user' } } })), [], mode);
  }
});

test('a card-wide branch covers every target; sourceBranchByKey covers only its member', () => {
  const d = deps({ user: { mode: 'require', source: 'user' } });
  assert.deepEqual(branchNeeds([T('api'), T('web')], { sourceBranch: 'dev' }, d), []);
  assert.deepEqual(branchNeeds([T('api'), T('web')], { sourceBranch: '  ' }, d).map((n) => n.key), ['api', 'web'], 'a blank branch is no branch');
  assert.deepEqual(branchNeeds([T('api'), T('web')], { sourceBranchByKey: { api: 'main' } }, d).map((n) => n.key), ['web']);
});

test('Folder, git off and non-repo targets are never in needs, in all 4 modes', () => {
  for (const mode of ['current', 'require', 'decide', 'fixed']) {
    const user = { mode, source: 'user' };
    for (const extra of [{ folder: ['api'] }, { gitOn: false }, { notRepo: ['api'] }]) {
      assert.deepEqual(branchNeeds([T('api')], {}, deps({ user, ...extra })), []);
      assert.deepEqual(fixedSources([T('api')], {}, deps({ user, ...extra })), []);
    }
  }
});

test('an unregistered member reads the no-project mode; a throwing mode read counts as current', () => {
  const seen = [];
  const out = branchNeeds([T('api', { row: null })], {}, deps({ modes: { api: { mode: 'current', source: 'project' } }, user: { mode: 'require', source: 'user' }, seen }));
  assert.deepEqual(seen, [null]);
  assert.deepEqual(out, [{ key: 'api', name: 'api', mode: 'require', source: 'user' }]);
  const boom = { ...deps(), modeOf: () => { throw new Error('db gone'); } };
  assert.deepEqual(branchNeeds([T('api')], {}, boom), []);
  assert.deepEqual(cardBranchGate([T('api')], boom), { mode: 'current', source: 'default', branch: null, needs: [] });
  assert.deepEqual(branchNeeds(null, null, deps()), [], 'no targets, no throw');
});

test('cardBranchGate: the project\'s mode, the user layer\'s for a workspace, and the same needs as branchNeeds', () => {
  const d = deps({ modes: { api: { mode: 'require', source: 'project' }, web: { mode: 'current', source: 'project' } }, user: { mode: 'current', source: 'user' } });
  assert.deepEqual(cardBranchGate([T('api')], d), { mode: 'require', source: 'project', branch: null, needs: branchNeeds([T('api')], {}, d) });
  const members = [T('api', { member: true }), T('web', { member: true })];
  const gate = cardBranchGate(members, d);
  assert.deepEqual({ mode: gate.mode, source: gate.source }, { mode: 'current', source: 'user' });
  assert.deepEqual(gate.needs, [{ key: 'api', name: 'api', mode: 'require', source: 'project' }]);
  assert.deepEqual(cardBranchGate([], d), { mode: 'current', source: 'user', branch: null, needs: [] });
});

test('an unregistered target uses modeOf(null): the real cascade answers current by default, whatever settings.json holds', () => {
  const home = tmpDir('worca-gate-home-');
  const keys = ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK'];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  const dir = gitDir('gate-unregistered');
  try {
    mkdirSync(join(home, '.worca-cc'), { recursive: true });
    writeFileSync(join(home, '.worca-cc', 'settings.json'), JSON.stringify({ chat: { sourceBranch: 'current' } }));
    const target = { key: 'gate-unreg', name: 'gate-unreg', path: dir, row: null };
    assert.deepEqual(branchNeeds([target], {}), []);
    assert.deepEqual(cardBranchGate([target]).mode, 'current');
  } finally {
    for (const k of keys) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
    rmSync(home, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('targetsForBody resolves to [] for noProject, an unknown workspace and a missing dir, without rejecting', async () => {
  assert.deepEqual(await targetsForBody({ noProject: true }), []);
  assert.deepEqual(await targetsForBody({ workspaceId: 'wks-nope-00000000' }), []);
  assert.deepEqual(await targetsForBody({ projectDir: join(tmpdir(), 'worca-gate-missing-dir-xyz') }), []);
  assert.deepEqual(await targetsForBody(null), []);
  const dir = tmpDir('worca-gate-plain-');
  after(() => rmSync(dir, { recursive: true, force: true }));
  const [t] = await targetsForBody({ projectDir: dir });
  assert.equal(t.path, dir);
  assert.equal(t.row, null, 'an unregistered dir has no row');
  assert.equal(typeof t.key, 'string');
});

test('R-arch-12: one decider — each gate function is called only by its named callers', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === 'node_modules' || n === 'vendor') continue; if (statSync(p).isDirectory()) walk(p); else if (/\.(mjs|js)$/.test(n)) files.push(p); } };
  walk(join(root, 'src')); walk(join(root, 'ui'));
  const callers = (name) => files.filter((f) => readFileSync(f, 'utf8').split('\n')
    .some((line) => line.includes(`${name}(`) && !/export (async )?function/.test(line))).map((f) => relative(root, f).split('\\').join('/')).sort();
  assert.deepEqual(callers('chatSourceBranchMode'), ['src/core/chat-source-branch-gate.mjs', SERVER_MJS]);   // the server's chat context header reads it too
  assert.deepEqual(callers('branchNeeds'), ['src/core/ask/proposal.mjs', 'src/core/chat-source-branch-gate.mjs']);
  // ui/routes/runs/run-sequences.mjs: the run sequence card's door applies the same gate as a card start (plan 04 D19, C4 step 4).
  assert.deepEqual(callers('chatCardBranchGate'), ['ui/routes/runs/run-sequences.mjs', SERVER_MJS]);
  assert.deepEqual(callers('fixedSources'), ['src/core/ask/proposal.mjs', 'src/core/chat-source-branch-gate.mjs']);
  assert.deepEqual(callers('cardBranchGate'), ['ui/routes/new-run/run-defaults.mjs']);
});

test('sourceBranchRefusal: the 400 body names the members by key, in the card\'s words', async () => {
  const { sourceBranchRefusal } = await import('../src/core/chat-source-branch-gate.mjs');
  const needs = [{ key: 'api-1', name: 'api', mode: 'require', source: 'user' }, { key: 'web-2', name: 'web', mode: 'require', source: 'project' }];
  assert.deepEqual(sourceBranchRefusal(needs.slice(0, 1)), { error: 'Pick a source branch to start this run.', code: 'source-branch-required', members: ['api-1'] });
  assert.deepEqual(sourceBranchRefusal(needs, { workspace: true }), { error: 'Pick a source branch for: api, web.', code: 'source-branch-required', members: ['api-1', 'web-2'] });
});

test('fixedSources: a fixed git target with its stored branch; not one with its own branch', () => {
  const d = deps({ modes: { api: { mode: 'fixed', source: 'project', branch: 'release/x' }, web: { mode: 'fixed', source: 'project' } } });
  assert.deepEqual(fixedSources([T('api'), T('web')], {}, d), [
    { key: 'api', name: 'api', path: '/repos/api', branch: 'release/x' }, { key: 'web', name: 'web', path: '/repos/web', branch: null }]);
  assert.deepEqual(fixedSources([T('api'), T('web')], { sourceBranchByKey: { api: 'main' } }, d).map((e) => e.key), ['web']);
  assert.deepEqual(fixedSources([T('api')], { sourceBranch: 'main' }, d), []);
  assert.deepEqual(fixedSources(null, null, d), []);
});

test('fixedSourceRefusal: missing, no name, stale (project vs workspace), remote-only', async () => {
  const e = (key, branch) => ({ key, name: key, path: `/repos/${key}`, branch });
  const answer = (map) => async (entry) => { const r = map[entry.key]; if (r instanceof Error) throw r; return r; };
  const ok = { ok: true, remoteOnly: false };
  assert.equal(await fixedSourceRefusal([e('api', 'x')], { resolveRef: answer({ api: ok }) }), null);
  assert.equal(await fixedSourceRefusal([e('api', 'x')], { resolveRef: answer({ api: { ok: true, remoteOnly: true } }) }), null, 'remote-only is accepted');
  const gone = await fixedSourceRefusal([e('api', 'release/x')], { resolveRef: answer({ api: { ok: false, kind: 'missing' } }) });
  assert.equal(gone.code, 'source-branch-fixed-missing');
  assert.deepEqual([gone.members, gone.branch], [['api'], 'release/x']);
  assert.match(gone.error, /"release\/x" no longer exists/);
  assert.match(gone.error, /Settings › Chat › Chat runs: source branch/);
  const none = await fixedSourceRefusal([e('api', null)], { resolveRef: async () => { throw new Error('not called'); } });
  assert.match(none.error, /No branch is picked/);
  assert.equal(await fixedSourceRefusal([e('api', 'x')], { resolveRef: answer({ api: { ok: false, kind: 'stale' } }) }), null, 'a stale project falls through');
  assert.equal(await fixedSourceRefusal([e('api', 'x')], { resolveRef: answer({ api: new Error('boom') }) }), null, 'a throwing resolve is stale');
  const unchecked = await fixedSourceRefusal([e('api', 'x'), e('web', 'y')], { workspace: true, resolveRef: answer({ api: ok, web: { ok: false, kind: 'stale' } }) });
  assert.deepEqual(unchecked.members, ['web']);
  assert.match(unchecked.error, /could not be reached/);
});
