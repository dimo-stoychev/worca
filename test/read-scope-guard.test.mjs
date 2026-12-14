// test/read-scope-guard.test.mjs — the read scope (guardrail key `confineReads`): the key in a guardrail set, the
// guard's path decision, the hook CLI, the settings payload and the spawn options of a run that carries it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, writeFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateScopedRead, readGuardHookEntry, readScopeHolds, realTarget, READ_SCOPE_MATCHER } from '../src/core/file-read-guard.mjs';
import { buildSettingsPayload, buildClaudeArgs, stageClaudeInvocation } from '../src/core/engines/claude.mjs';
import { DEFAULT_GUARDRAILS, GUARDRAIL_PRESETS, sanitizeGuardrails, validateGuardrails, unionGuardrails,
  guardrailsToPermissionRules, detectPreset } from '../src/core/guardrails.mjs';
import { runOpts, READ_WRITE_TOOLS } from '../src/core/phases.mjs';
import { hostSpawnOpts } from '../src/core/engines/session-dispatch.mjs';
import { scriptBaseEnv, envForShell } from '../src/core/graph/script-runner.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const POSIX = { skip: process.platform === 'win32' ? 'symlinks are POSIX here' : false };
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = realpathSync.native(tmpDir('read-scope-')); dirs.push(d); return d; };
const REFUSED = /^read scope: /;

// ── the key ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('confineReads: off by default, and an off set has no such key (every existing set keeps its shape)', () => {
  assert.equal('confineReads' in DEFAULT_GUARDRAILS, false);
  assert.equal('confineReads' in sanitizeGuardrails(undefined), false);
  assert.equal('confineReads' in sanitizeGuardrails({ confineReads: false }), false);
  assert.equal('confineReads' in sanitizeGuardrails({ confineReads: 'yes' }), false, 'only true turns it on');
  assert.equal(sanitizeGuardrails({ confineReads: true }).confineReads, true);
  for (const id of ['permissive', 'normal', 'secure']) assert.equal('confineReads' in sanitizeGuardrails(GUARDRAIL_PRESETS[id]), false, id);
});

test('confineReads: validated as a boolean; other unknown keys are still refused', () => {
  assert.equal(validateGuardrails({ confineReads: true }).ok, true);
  assert.equal(validateGuardrails({ confineReads: false }).ok, true);
  assert.deepEqual(validateGuardrails({ confineReads: 'on' }).errors, ['confineReads must be a boolean']);
  assert.deepEqual(validateGuardrails({ confineWrites: true }).errors, ['unknown key "confineWrites"']);
});

test('confineReads: the Confined built-in is Strict plus the key, and adds no permission rule', () => {
  const strict = sanitizeGuardrails(GUARDRAIL_PRESETS.secure);
  const confined = sanitizeGuardrails(GUARDRAIL_PRESETS.confined);
  assert.deepEqual(confined, { ...strict, confineReads: true });
  assert.deepEqual(confined.envAllowlist, [], 'core names no variable of a plugin');
  assert.deepEqual(guardrailsToPermissionRules(confined), guardrailsToPermissionRules(strict));
  for (const t of ['WebFetch', 'WebSearch']) assert.ok(guardrailsToPermissionRules(confined).deny.includes(t), `${t} is denied as a whole tool, as in Strict`);
  assert.equal(guardrailsToPermissionRules({ confineReads: true }), null, 'the key alone is a hook, never a rule');
  assert.equal(detectPreset(confined), 'confined');
  assert.equal(detectPreset(strict), 'secure');
  assert.equal(detectPreset({ ...sanitizeGuardrails(GUARDRAIL_PRESETS.normal), confineReads: true }), null);
});

test('Confined scrubs the environment exactly as Strict does; a script step gets its folder as a param instead', () => {
  process.env.READ_SCOPE_TEST_OTHER = 'x';
  process.env.PR_REVIEW_EVIDENCE_DIR = '/work/evidence';
  try {
    const env = (id) => { const g = sanitizeGuardrails(GUARDRAIL_PRESETS[id]); return scriptBaseEnv({ envScrub: g.envScrub, envAllowlist: g.envAllowlist }); };
    assert.equal('READ_SCOPE_TEST_OTHER' in env('confined'), false);
    assert.equal('PR_REVIEW_EVIDENCE_DIR' in env('confined'), false, 'no name is let through');
    assert.deepEqual(Object.keys(env('confined')).sort(), Object.keys(env('secure')).sort());
    assert.equal(envForShell({ params: { evidenceDir: '/work/evidence' } }, env('confined')).WORCA_PARAM_EVIDENCE_DIR, '/work/evidence');
  } finally {
    delete process.env.READ_SCOPE_TEST_OTHER;
    delete process.env.PR_REVIEW_EVIDENCE_DIR;
  }
});

test('confineReads: a union confines when any member does, and has no key when none does', () => {
  assert.equal(unionGuardrails([{ confineReads: true }, {}]).confineReads, true);
  assert.equal('confineReads' in unionGuardrails([{}, { envScrub: true }]), false);
});

// ── the decision ─────────────────────────────────────────────────────────────────────────────────────────────────────

const same = (p) => p;
const exists = () => ({});
const O = { platform: 'linux', real: same, lstat: exists, home: '/home/me' };
const ROOTS = ['/run/wt', '/run/scratch'];
const call = (tool_name, tool_input, cwd = '/run/wt') => ({ tool_name, tool_input, cwd });
const ok = (p, msg) => assert.equal(evaluateScopedRead(p, ROOTS, O), null, msg);
const no = (p, msg) => assert.match(evaluateScopedRead(p, ROOTS, O), REFUSED, msg);

test('Read: inside a root is allowed, absolute or relative to the working folder', () => {
  ok(call('Read', { file_path: '/run/wt/src/a.mjs' }));
  ok(call('Read', { file_path: '/run/wt/.github/workflows/ci.yml' }), 'a dot folder of the checkout');
  ok(call('Read', { file_path: '/run/scratch/note.md' }), 'another root');
  ok(call('Read', { file_path: 'src/a.mjs' }), 'relative');
  ok(call('Read', { file_path: './src/a.mjs' }));
  ok(call('Read', { file_path: '/run/wt' }), 'the root itself');
});

test('Read: outside every root is refused: absolute, /proc, a sibling with the same prefix, .., ~ and odd input', () => {
  for (const p of ['/etc/passwd', '/proc/self/environ', '/home/me/.ssh/id_rsa', '/run/wt-other/a', '/run', '/',
    '/run/wt/../secret', '../secret', 'src/../../secret', '/run/wt/a/../../../etc/passwd',
    '~', '~/.aws/credentials', '~root/.profile', '~/../x', '', ' ', '\0', '/run/wt/a\0b']) {
    no(call('Read', { file_path: p }), JSON.stringify(p));
  }
  for (const v of [undefined, null, 7, {}, ['/run/wt/a']]) no(call('Read', { file_path: v }), `file_path ${JSON.stringify(v)}`);
  no({ tool_name: 'Read', cwd: '/run/wt' }, 'no input');
  no(call('Read', 'x'), 'an input that is no object');
  no(null, 'no payload');
  no(call('Bash', { command: 'cat /etc/passwd' }), 'a tool the guard does not know is refused when it is asked');
});

test('Read: a relative path needs a working folder inside a root', () => {
  no({ tool_name: 'Read', tool_input: { file_path: 'a.mjs' } }, 'no cwd');
  no(call('Read', { file_path: 'a.mjs' }, '/etc'), 'a cwd outside');
  no(call('Read', { file_path: 'a.mjs' }, 'wt'), 'a relative cwd');
});

test('~ is refused unless both readings (the home folder and a folder named ~) stay inside a root', () => {
  const o = { ...O, home: '/run/wt/home' };
  assert.equal(evaluateScopedRead(call('Read', { file_path: '~/a' }), ROOTS, o), null, 'home inside a root, and <cwd>/~/a too');
  assert.match(evaluateScopedRead(call('Read', { file_path: '~/a' }, '/run/wt'), ROOTS, { ...O, home: '/home/me' }), REFUSED);
  assert.match(evaluateScopedRead(call('Read', { file_path: '~/a' }), ROOTS, { ...O, home: '' }), REFUSED, 'no home to resolve');
});

test('Grep and Glob: the path argument is held to the roots; with none it is the working folder', () => {
  ok(call('Grep', { pattern: 'x', path: '/run/wt/src' }));
  ok(call('Grep', { pattern: 'x', path: 'src' }));
  ok(call('Grep', { pattern: 'x' }), 'no path: the working folder');
  ok(call('Grep', { pattern: 'x', path: '' }), 'an empty path is the working folder too');
  ok(call('Grep', { pattern: 'CANARY', glob: '**/*.md' }));
  ok(call('Glob', { pattern: '**/*.mjs' }));
  ok(call('Glob', { pattern: 'src/*.mjs', path: '/run/scratch' }));
  no(call('Grep', { pattern: 'x', path: '/home/me' }));
  no(call('Grep', { pattern: 'x', path: '/proc/self' }));
  no(call('Grep', { pattern: 'x', path: '..' }));
  no(call('Grep', { pattern: 'x', path: '~' }));
  no(call('Grep', { pattern: 'x', path: 7 }));
  no(call('Grep', { pattern: 'x' }, '/home/me'), 'no path and a working folder outside');
  no({ tool_name: 'Grep', tool_input: { pattern: 'x' } }, 'no path and no working folder');
  no({ tool_name: 'Glob', tool_input: { pattern: '*' } }, 'no path and no working folder');
  no(call('Glob', { pattern: '**/*', path: '/etc' }));
  no(call('Glob', { pattern: '*' }, '/'));
});

test('Glob pattern and Grep glob: an absolute, ~ or .. pattern is refused (a pattern can name its own folder)', () => {
  for (const pattern of ['/etc/*', '/run/wt/**/*.mjs', '~/*', '../*', 'a/../../*', '{..,a}/*', 'C:/x/*', '\\\\host\\share\\*']) {
    no(call('Glob', { pattern }), `Glob ${pattern}`);
    no(call('Grep', { pattern: 'x', glob: pattern }), `Grep glob ${pattern}`);
  }
  no(call('Glob', {}), 'Glob needs a pattern');
  no(call('Glob', { pattern: 7 }));
  no(call('Grep', { pattern: 'x', glob: 7 }));
  ok(call('Grep', { pattern: '\\.\\./etc' }), 'a Grep search text is no path');
});

test('LS and NotebookRead are held the same way', () => {
  ok(call('LS', { path: '/run/wt/src' }));
  no(call('LS', { path: '/home/me' }));
  ok(call('NotebookRead', { notebook_path: '/run/wt/n.ipynb' }));
  no(call('NotebookRead', { notebook_path: '/home/me/n.ipynb' }));
});

test('no usable root allows nothing', () => {
  for (const roots of [[], null, ['wt'], ['/run/../x'], [7]]) {
    assert.match(evaluateScopedRead(call('Read', { file_path: '/run/wt/a' }), roots, O), REFUSED, JSON.stringify(roots));
  }
  const gone = (p) => { if (p === '/run/wt') throw new Error('ENOENT'); return p; };
  assert.match(evaluateScopedRead(call('Read', { file_path: '/run/wt/a' }), ['/run/wt'], { ...O, real: gone }), REFUSED, 'a root that does not exist');
});

test('symlinks: a link inside a root that leaves it is refused; a root reached through a link is allowed', POSIX, () => {
  const base = tmp();
  const wt = join(base, 'wt');
  const out = join(base, 'outside');
  mkdirSync(join(wt, 'src'), { recursive: true });
  mkdirSync(out);
  writeFileSync(join(wt, 'src', 'a.txt'), 'in');
  writeFileSync(join(out, 'secret.txt'), 'out');
  symlinkSync(join(out, 'secret.txt'), join(wt, 'link.txt'));
  symlinkSync(out, join(wt, 'linkdir'));
  symlinkSync(wt, join(base, 'alias'));
  symlinkSync(join(base, 'nowhere'), join(wt, 'dangling'));
  const ev = (tool, input, cwd = wt) => evaluateScopedRead({ tool_name: tool, tool_input: input, cwd }, [wt]);
  assert.equal(ev('Read', { file_path: join(wt, 'src', 'a.txt') }), null);
  assert.equal(ev('Read', { file_path: join(wt, 'src', 'missing.txt') }), null, 'a file that is not there yet, in a real folder of the root');
  assert.match(ev('Read', { file_path: join(wt, 'link.txt') }), REFUSED);
  assert.match(ev('Read', { file_path: 'link.txt' }), REFUSED);
  assert.match(ev('Read', { file_path: join(wt, 'linkdir', 'secret.txt') }), REFUSED);
  assert.match(ev('Grep', { pattern: 'out', path: 'linkdir' }), REFUSED);
  assert.match(ev('Glob', { pattern: '*', path: join(wt, 'linkdir') }), REFUSED);
  assert.match(ev('Read', { file_path: join(wt, 'dangling') }), REFUSED, 'a dangling link');
  assert.match(ev('Read', { file_path: join(out, 'secret.txt') }), REFUSED);
  // The root named through a link: both spellings of a file in it are allowed.
  const viaAlias = (p) => evaluateScopedRead({ tool_name: 'Read', tool_input: { file_path: p }, cwd: wt }, [join(base, 'alias')]);
  assert.equal(viaAlias(join(base, 'alias', 'src', 'a.txt')), null);
  assert.equal(viaAlias(join(wt, 'src', 'a.txt')), null);
});

test('symlinks: a Read through a linked folder lands, by realTarget, in the folder outside every root and is refused', POSIX, () => {
  const base = tmp();
  const wt = join(base, 'wt');
  const scratch = join(base, 'scratch');
  const other = join(base, 'other');
  for (const d of [wt, scratch, other]) mkdirSync(d);
  writeFileSync(join(other, 'secret.txt'), 'out');
  symlinkSync(other, join(wt, 'linkdir'));
  const fp = join(wt, 'linkdir', 'secret.txt');
  assert.equal(realTarget(fp, { platform: process.platform, real: (p) => realpathSync.native(p), lstat: lstatSync }), join(other, 'secret.txt'));
  assert.equal(realTarget(join(wt, 'linkdir', 'new', 'x.txt'), { platform: process.platform, real: (p) => realpathSync.native(p), lstat: lstatSync }), join(other, 'new', 'x.txt'), 'a missing tail is added to the real folder');
  assert.match(evaluateScopedRead({ tool_name: 'Read', tool_input: { file_path: fp }, cwd: wt }, [wt, scratch]), REFUSED);
  assert.match(evaluateScopedRead({ tool_name: 'Read', tool_input: { file_path: 'linkdir/secret.txt' }, cwd: wt }, [wt, scratch]), REFUSED);
});

test('tools the scope cannot hold are refused by the hook: a command line, a skill, a web fetch, an MCP tool', () => {
  for (const t of ['Bash', 'BashOutput', 'Skill', 'WebFetch', 'mcp__files__read_file', 'mcp__x']) {
    no(call(t, { command: 'cat /etc/hosts', file_path: '/run/wt/a', path: '/run/wt' }), t);
    assert.equal(new RegExp(`^(?:${READ_SCOPE_MATCHER})$`).test(t), true, `${t} reaches the hook`);
    assert.equal(readScopeHolds(t), false, t);
  }
  for (const t of ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Task', 'Agent', 'TodoWrite', 'Read(//x/**)']) assert.equal(readScopeHolds(t), true, t);
  for (const t of ['Write', 'Edit', 'Task']) assert.equal(new RegExp(`^(?:${READ_SCOPE_MATCHER})$`).test(t), false, `${t} is left to the run's rules`);
  for (const t of ['ToolSearch', 'WebSearch', 'Monitor', 'KillShell', '', null]) assert.equal(readScopeHolds(t), false, String(t));
});

// ── the hook ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('hook entry: the read tools and the tools it refuses, the CLI with --within and every folder, a failed launch refuses', () => {
  const e = readGuardHookEntry({ allowedDirs: ['/run/wt', '/run/s $x`y`'] });
  assert.equal(e.matcher, READ_SCOPE_MATCHER);
  assert.equal(READ_SCOPE_MATCHER, 'Read|Grep|Glob|LS|NotebookRead|Bash|BashOutput|Skill|WebFetch|mcp__.*');
  const cmd = e.hooks[0].command;
  assert.match(cmd, /file-read-guard-cli\.mjs" "--within" "\/run\/wt" "\/run\/s \\\$x\\`y\\`" \|\| exit 2$/);
  for (const bad of [{}, { allowedDirs: [] }, { allowedDirs: ['wt'] }, { allowedDirs: ['/a', 7] }, { allowedDirs: '/a' }, { allowedDirs: ['/a/../b'] },
    { allowedDirs: ['/'] }, { allowedDirs: ['//'] }, { allowedDirs: ['/a', '/'] }, { allowedDirs: [''] }, { allowedDirs: ['.'] }, { allowedDirs: ['~/x'] }]) {
    assert.throws(() => readGuardHookEntry(bad), /allowedDirs/, JSON.stringify(bad));
  }
  // The one-file form is unchanged.
  assert.equal(readGuardHookEntry('/w/copy.pdf').matcher, '*');
});

test('hook CLI: exit 0 inside, exit 2 outside, exit 2 on a payload it cannot read or no folder at all', POSIX, () => {
  const base = tmp();
  const wt = join(base, 'wt');
  mkdirSync(wt);
  writeFileSync(join(wt, 'a.txt'), 'in');
  writeFileSync(join(base, 'secret.txt'), 'out');
  const cli = fileURLToPath(new URL('../src/core/file-read-guard-cli.mjs', import.meta.url));
  const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { input, encoding: 'utf8' });
  const payload = (tool_name, tool_input) => JSON.stringify({ tool_name, tool_input, cwd: wt });
  assert.equal(run(['--within', wt], payload('Read', { file_path: join(wt, 'a.txt') })).status, 0);
  assert.equal(run(['--within', wt], payload('Grep', { pattern: 'x' })).status, 0);
  const out = run(['--within', wt], payload('Read', { file_path: join(base, 'secret.txt') }));
  assert.equal(out.status, 2);
  assert.match(out.stderr, REFUSED);
  assert.equal(run(['--within', wt], payload('Grep', { pattern: 'x', path: base })).status, 2);
  assert.equal(run(['--within', wt], payload('Glob', { pattern: '*', path: base })).status, 2);
  assert.equal(run(['--within', wt], 'not json').status, 2);
  assert.equal(run(['--within', wt], '').status, 2);
  assert.equal(run(['--within'], payload('Read', { file_path: join(wt, 'a.txt') })).status, 2, 'no folder allows nothing');
});

test('the real hook command through a shell: allows inside, refuses outside', POSIX, () => {
  const base = tmp();
  const wt = join(base, 'w t');
  mkdirSync(wt);
  writeFileSync(join(wt, 'a.txt'), 'in');
  const cmd = readGuardHookEntry({ allowedDirs: [wt] }).hooks[0].command;
  const sh = (input) => spawnSync('/bin/sh', ['-c', cmd], { input, encoding: 'utf8' }).status;
  assert.equal(sh(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: join(wt, 'a.txt') }, cwd: wt })), 0);
  assert.equal(sh(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: '/etc/hosts' }, cwd: wt })), 2);
});

// ── the settings payload and the spawn ───────────────────────────────────────────────────────────────────────────────

test('settings payload: the scope rides the one inline --settings as a PreToolUse hook a user setting cannot switch off', () => {
  const { settings } = buildSettingsPayload(null, { readGuard: { allowedDirs: ['/run/wt'] } });
  assert.equal(settings.disableAllHooks, false);
  assert.deepEqual(settings.hooks.PreToolUse.map((h) => h.matcher), [READ_SCOPE_MATCHER]);
  assert.equal(buildSettingsPayload(null, {}), null, 'absent: nothing');
  assert.throws(() => buildSettingsPayload(null, { readGuard: { allowedDirs: [] } }), /allowedDirs/, 'never a silent no-guard');
});

test('settings-free argv: the scope stays in --settings beside --setting-sources ""', () => {
  const args = buildClaudeArgs({ prompt: 'p', permissionMode: 'acceptEdits', noSettingSources: true, strictMcpConfig: true,
    disableSlashCommands: true, readGuard: { allowedDirs: ['/run/wt'] } });
  const s = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.match(s.hooks.PreToolUse[0].hooks[0].command, /--within/);
  assert.equal(args[args.indexOf('--setting-sources') + 1], '');
});

test('staging: the scope keeps no decision log (the one-file guard still does)', () => {
  const plain = stageClaudeInvocation({ prompt: 'p', permissionMode: 'acceptEdits', readGuard: { allowedDirs: ['/run/wt'] } });
  assert.equal(plain.dir, null);
  assert.equal('readGuardLog' in plain, false);
  const one = stageClaudeInvocation({ prompt: 'p', permissionMode: 'acceptEdits', readGuard: '/w/copy.pdf' });
  try { assert.match(one.readGuardLog, /read-guard\.jsonl$/); } finally { rmSync(one.dir, { recursive: true, force: true }); }
});

const CTX = (claudeOpts, extra = {}) => ({
  projectDir: '/run/wt', runRoot: null, memoryMount: '/run/memory', pipelineDir: '/home/store/pipelines/p1',
  outputs: { out: { path: '/home/store/out/o.md' } }, bindings: { diff: { path: '/home/store/in/diff.md' } },
  verdict: { path: '/home/store/pipelines/p1/verdict.json' }, node: { key: 'reviewer' }, claudeOpts, ...extra,
});
const ARGS = { role: 'reviewer', prompt: 'p', allowedTools: READ_WRITE_TOOLS };

test('runOpts: a run whose set confines reads gets the scope over its checkout, its mounts and its own run folders', () => {
  const o = runOpts(CTX({ confineReads: true }), ARGS);
  assert.deepEqual(o.readGuard, { allowedDirs: ['/run/wt', '/run/memory', '/home/store/out', '/home/store/in', '/home/store/pipelines/p1'] });
  const withFiles = runOpts(CTX({ confineReads: true }, { extras: [{ name: 'spec.pdf', path: '/home/me/docs/spec.pdf' }] }), ARGS);
  assert.deepEqual(withFiles.readGuard.allowedDirs.slice(-1), ['/home/me/docs/spec.pdf'], 'a file attached to the run: that file, not its folder');
  assert.equal(evaluateScopedRead(call('Read', { file_path: '/home/me/docs/spec.pdf' }), withFiles.readGuard.allowedDirs, O), null);
  assert.match(evaluateScopedRead(call('Read', { file_path: '/home/me/docs/other.pdf' }), withFiles.readGuard.allowedDirs, O), REFUSED);
  assert.equal('readGuard' in runOpts(CTX({}), ARGS), false, 'off: the spawn options are what they were');
  assert.equal('readGuard' in runOpts(CTX({ confineReads: false }), ARGS), false);
});

test('runOpts: the scope holds in the settings-free mode and reaches a session host spawn', () => {
  const o = runOpts(CTX({ confineReads: true }, { noCheckoutSettings: true, claudeSettingSources: ['project'] }), ARGS);
  assert.equal(o.noSettingSources, true);
  assert.ok(o.readGuard.allowedDirs.includes('/run/wt'));
  const args = buildClaudeArgs(o);
  assert.match(args[args.indexOf('--settings') + 1], /--within/);
  const host = hostSpawnOpts(o, { hostSessionId: null, definitions: {}, maxBudgetUsd: null, dispatchText: 'D' });
  assert.deepEqual(host.readGuard, o.readGuard);
});

test('runOpts: a confined agent is offered only tools the scope holds, and no MCP grant; an open run keeps its list', () => {
  const o = runOpts(CTX({ confineReads: true }, { node: { key: 'reviewer', tools: ['Read', 'Grep', 'Glob', 'Write'] }, mcpServerGrants: ['mcp__files'] }), ARGS);
  assert.deepEqual(o.allowedTools, ['Read', 'Write', 'Edit', 'Grep', 'Glob'], 'the role list without Bash and Skill');
  assert.deepEqual(o.tools, ['Read', 'Write', 'Edit', 'Grep', 'Glob'], 'no WebFetch, no ToolSearch');
  assert.deepEqual(o.mcpServerGrants, []);
  const args = buildClaudeArgs(o);
  assert.equal(args[args.indexOf('--tools') + 1], 'Read,Write,Edit,Grep,Glob');
  assert.doesNotMatch(args.filter((a) => !a.startsWith('{')).join(' '), /Bash|Skill|WebFetch|ToolSearch|mcp__files/);
  const open = runOpts(CTX({}, { mcpServerGrants: ['mcp__files'] }), ARGS);
  assert.deepEqual(open.allowedTools, READ_WRITE_TOOLS);
  assert.deepEqual(open.tools, [...READ_WRITE_TOOLS, 'WebFetch', 'ToolSearch']);
  assert.deepEqual(open.mcpServerGrants, ['mcp__files']);
});

// ── the run's helper spawns that read files: the Away decider and the Auto classifier ─────────────────────────────
test('the Away decider under a read scope: only tools the scope holds, and the scope itself; without one it is what it was', async () => {
  const { runNightAnalysis } = await import('../src/core/night/analysis.mjs');
  const q = [{ id: 'q1', question: 'a?', options: ['a', 'b'] }];
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: '{}' }; };
  await runNightAnalysis({ questions: q, cwd: '/run/wt', task: 't', planPaths: ['/home/store/pipelines/p1/task.md'], run, readDirs: ['/run/wt', '/home/store/pipelines/p1/task.md'] }).catch(() => {});
  await runNightAnalysis({ questions: q, cwd: '/run/wt', task: 't', planPaths: [], run }).catch(() => {});
  assert.deepEqual(seen[0].readGuard, { allowedDirs: ['/run/wt', '/home/store/pipelines/p1/task.md'] });
  assert.ok(seen[0].allowedTools.every(readScopeHolds) && seen[0].tools.every(readScopeHolds));
  assert.match(buildClaudeArgs(seen[0])[buildClaudeArgs(seen[0]).indexOf('--settings') + 1], /--within/);
  assert.equal('readGuard' in seen[1], false);
  assert.deepEqual(seen[1].allowedTools, ['Read', 'Grep', 'Glob']);
});

test('the Auto classifier under a read scope carries it to its spawn; without one it is what it was', async () => {
  const { classifyTask } = await import('../src/core/auto/classify.mjs');
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: '' }; };
  await classifyTask({ taskText: 'x', cwd: '/run/wt', repoLook: true, maxAttempts: 1, readDirs: ['/run/wt'] }, { run }).catch(() => {});
  await classifyTask({ taskText: 'x', cwd: '/run/wt', repoLook: true, maxAttempts: 1 }, { run }).catch(() => {});
  assert.deepEqual(seen[0].readGuard, { allowedDirs: ['/run/wt'] });
  assert.ok(seen[0].tools.every(readScopeHolds));
  assert.equal('readGuard' in seen[1], false);
});
