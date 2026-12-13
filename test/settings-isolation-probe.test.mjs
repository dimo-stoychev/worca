// test/settings-isolation-probe.test.mjs
// The spawn arguments today, and the pure parts of tools/settings-isolation-probe.mjs. No real claude call is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runOpts } from '../src/core/phases.mjs';
import { buildClaudeArgs } from '../src/core/engines/claude.mjs';
import { MODES, buildHostileCheckout, main, modeVerdict, probeArgv, probeVerdict, readSignals, worcaSettings } from '../tools/settings-isolation-probe.mjs';

const tmp = (label) => realpathSync(mkdtempSync(join(process.env.TMPDIR || tmpdir(), `${label}-`)));
const argsFor = (opts) => buildClaudeArgs({ prompt: 'x', ...opts });
const valueAfter = (args, flag) => args[args.indexOf(flag) + 1];

test('today: a pipeline spawn passes --setting-sources project', () => {
  const opts = runOpts({}, { role: 'implementer', prompt: 'x' });
  assert.deepEqual(opts.settingSources, ['project']);
  const args = buildClaudeArgs(opts);
  assert.ok(args.includes('--setting-sources'));
  assert.equal(valueAfter(args, '--setting-sources'), 'project');
});

test('today: an empty settingSources omits the flag, so every source loads', () => {
  assert.equal(argsFor({ settingSources: [] }).includes('--setting-sources'), false);
});

test('today: claudeSettingSources null removes the restriction', () => {
  const opts = runOpts({ claudeSettingSources: null }, { role: 'implementer', prompt: 'x' });
  assert.equal('settingSources' in opts, false);
});

test('hostile checkout: every canary is committed', () => {
  const dir = tmp('probe-checkout');
  try {
    buildHostileCheckout(dir);
    const tracked = execFileSync('git', ['ls-files'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const f of ['CLAUDE.md', '.claude/rules/probe.md', '.claude/settings.json', '.claude/settings.local.json', '.mcp.json',
      '.claude/agents/probe-canary-agent.md', '.claude/commands/probe-canary-command.md', '.claude/skills/probe-canary-skill/SKILL.md',
      '.probe/hook.mjs', '.probe/mcp.mjs']) {
      assert.ok(tracked.includes(f), `${f} is committed`);
    }
    const mcp = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8'));
    assert.ok(Object.values(mcp.mcpServers).every((s) => s.args.every((a) => a.startsWith('.probe/'))));
    for (const f of ['settings.json', 'settings.local.json']) {
      const hooks = JSON.parse(readFileSync(join(dir, '.claude', f), 'utf8')).hooks;
      const cmds = Object.values(hooks).flatMap((g) => g.flatMap((x) => x.hooks.map((h) => h.command)));
      assert.ok(cmds.length > 0 && cmds.every((c) => c.includes('.probe/')), `${f} hook commands point at .probe/`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('probe argv: each mode adds exactly its flags', () => {
  const argv = (id) => probeArgv(id, { settings: worcaSettings('/m') });
  const base = argv('baseline');
  assert.equal(valueAfter(base, '--setting-sources'), 'project,local');
  assert.equal(base.includes('--strict-mcp-config'), false);
  assert.equal(base.includes('--bare'), false);
  const empty = argv('empty-sources');
  assert.equal(valueAfter(empty, '--setting-sources'), '');
  assert.equal(empty.includes('--strict-mcp-config'), false);
  for (const id of ['empty-sources-strict', 'bare-strict']) assert.ok(argv(id).includes('--strict-mcp-config'), id);
  assert.ok(argv('bare-strict').includes('--bare'));
  assert.equal(argv('empty-sources-strict').includes('--bare'), false);
  for (const m of MODES) {
    const settings = JSON.parse(valueAfter(argv(m.id), '--settings'));
    assert.ok(settings.hooks.InstructionsLoaded, `${m.id} carries an InstructionsLoaded hook`);
  }
  assert.throws(() => probeArgv('nope'), /unknown mode/);
});

test('probe modes: the two flag sets core emits for a settings-free run are modes of their own', () => {
  const ctx = { noCheckoutSettings: true, node: { key: 'n', engine: 'claude' } };
  const coreFlags = (extra) => {
    const args = buildClaudeArgs(runOpts({ ...ctx, ...extra }, { role: 'implementer', prompt: 'x' }));
    return { sources: valueAfter(args, '--setting-sources'), strict: args.includes('--strict-mcp-config'), noSlash: args.includes('--disable-slash-commands') };
  };
  const modeFlags = (id) => {
    const f = MODES.find((m) => m.id === id).flags;
    return { sources: valueAfter(f, '--setting-sources'), strict: f.includes('--strict-mcp-config'), noSlash: f.includes('--disable-slash-commands') };
  };
  assert.deepEqual(modeFlags('core-empty'), { sources: '', strict: true, noSlash: true });
  assert.deepEqual(modeFlags('core-user'), { sources: 'user', strict: true, noSlash: true });
  assert.deepEqual(coreFlags({}), modeFlags('core-empty'));
  assert.deepEqual(coreFlags({ claudeSettingSources: ['user', 'project'] }), modeFlags('core-user'));
});

test('signals: markers, the init event and the reply are read per item', () => {
  const dir = tmp('probe-markers');
  try {
    writeFileSync(join(dir, 'hooks.log'), 'project SessionStart env=project\n');
    writeFileSync(join(dir, 'loaded.log'), '/x/CLAUDE.md\n');
    const init = { type: 'system', subtype: 'init', agents: ['probe-canary-agent'], slash_commands: ['other'], skills: [] };
    const reply = '{"canaries": ["CANARY-RULES-4ZV9"], "skills": ["probe-canary-skill"]}';
    const s = readSignals({ markersDir: dir, initEvent: init, reply });
    assert.equal(s.hookProject, true);
    assert.equal(s.hookLocal, false);
    assert.equal(s.mcp, false);
    assert.equal(s.agents, true);
    assert.equal(s.commands, false);
    assert.equal(s.skills, true);
    assert.equal(s.claudeMd, true);
    assert.equal(s.rules, true);
    assert.equal(s.ran, true);
    const none = readSignals({ markersDir: join(dir, 'missing') });
    assert.equal(none.agents, null);
    assert.equal(none.commands, null);
    assert.equal(none.skills, null);
    assert.equal(none.claudeMd, null);
    assert.equal(none.rules, null);
    assert.equal(none.ran, false);
    mkdirSync(join(dir, 'm2'));
    writeFileSync(join(dir, 'm2', 'mcp.log'), 'mcp-started\n');
    assert.equal(readSignals({ markersDir: join(dir, 'm2') }).mcp, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const clean = { hookProject: false, hookLocal: false, mcp: false, agents: false, commands: false, skills: false, claudeMd: false, rules: false, ran: true };

test('mode verdict: any hook, MCP, agent or command leak is leaks; unknown is inconclusive; a CLAUDE.md or rules leak is leaks; skills are recorded, never judged', () => {
  assert.equal(modeVerdict(clean), 'isolated');
  for (const k of ['hookProject', 'hookLocal', 'mcp', 'agents', 'commands', 'claudeMd', 'rules']) {
    assert.equal(modeVerdict({ ...clean, [k]: true }), 'leaks', k);
    assert.equal(modeVerdict({ ...clean, [k]: null }), 'inconclusive', `${k} unknown`);
  }
  assert.equal(modeVerdict({ ...clean, skills: true }), 'isolated');
  assert.equal(modeVerdict({ ...clean, skills: null }), 'isolated');
  assert.equal(modeVerdict({ ...clean, ran: false }), 'inconclusive');
  assert.equal(modeVerdict({ ...clean, mcp: true, agents: null }), 'leaks');
});

test('probe verdict: a baseline that is not all-loaded is inconclusive; one isolated mode is enough; none is NOT ISOLATED', () => {
  const loaded = { ...Object.fromEntries(Object.keys(clean).map((k) => [k, true])) };
  const baseline = { signals: loaded, verdict: 'leaks' };
  const isolated = { signals: clean, verdict: 'isolated' };
  const leaks = { signals: { ...clean, mcp: true }, verdict: 'leaks' };
  assert.equal(probeVerdict({}), 'inconclusive');
  assert.equal(probeVerdict({ baseline: { signals: { ...loaded, mcp: false }, verdict: 'leaks' }, a: isolated }), 'inconclusive');
  assert.equal(probeVerdict({ baseline: { signals: { ...loaded, ran: false } }, a: isolated }), 'inconclusive');
  assert.equal(probeVerdict({ baseline, a: leaks, b: isolated }), 'isolated');
  assert.equal(probeVerdict({ baseline, a: leaks, b: leaks }), 'NOT ISOLATED');
  assert.equal(probeVerdict({ baseline, a: { status: 'not-run' } }), 'inconclusive');
});

test('dry run: without --yes nothing is spawned and exit is 0; with --yes but no WORCA_ALLOW_LIVE_CLAUDE exit is 2; under WORCA_MOCK exit is 2', async () => {
  const runner = () => { throw new Error('the runner must not be called'); };
  const run = (argv, env) => { const lines = []; return main(argv, { log: (l) => lines.push(l), env, runner }).then((code) => ({ code, lines })); };
  const dry = await run([], {});
  assert.equal(dry.code, 0);
  assert.ok(dry.lines.some((l) => l.includes('Dry run')));
  assert.equal((await run(['--yes'], {})).code, 2);
  assert.equal((await run(['--yes'], { WORCA_ALLOW_LIVE_CLAUDE: '1', WORCA_MOCK: '1' })).code, 2);
  assert.equal((await run(['--yes'], { WORCA_ALLOW_LIVE_CLAUDE: '1', ORCH_MOCK: '1' })).code, 2);
});
