// test/no-real-claude-guard.test.mjs
// The guard that keeps `npm test` hermetic: no test may spawn the real `claude` (a caller that forgot
// claude:{mock}/claude:{bin}/WORCA_MOCK/WORCA_CLAUDE_BIN). 2026-08-30: the title kickoff did exactly that 157x per suite
// run — real haiku calls, ~/.claude.json bloat and 4.4 GB of stranded ~/.claude.json.tmp.* files. Two recorders, one
// log per suite (tools/test.mjs): the in-process guard every node process of the suite preloads
// (test/helpers/no-real-claude/preload.mjs: it records at the spawn call and runs a refusal in its place) and the PATH
// shim, first on PATH through the suite's own copy (writeGuardBin), for what the preload cannot see.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { basename, delimiter, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpDir } from './helpers/tmp.mjs';
import { answered, claudeAttempt, isClaudeName, preloadImport, preloadSettings, shellWords, withoutPreload } from './helpers/no-real-claude/preload.mjs';
import { writeGuardBin } from '../tools/test.mjs';

const SHIM_DIR = resolve('test/helpers/no-real-claude');
const SHIM = join(SHIM_DIR, 'claude');
const ASSERT = join(SHIM_DIR, 'assert-none.mjs');
const POSIX = { skip: process.platform === 'win32' ? 'the guard is a POSIX sh script' : false };
const UNDER_SUITE = { skip: process.env.WORCA_NO_REAL_CLAUDE_LOG ? false : 'only meaningful under tools/test.mjs (npm test)' };

function withLog(fn) {
  const dir = tmpDir('worca-cc-guard-');
  const log = join(dir, 'spawns.log');
  try { return fn(log, { ...process.env, WORCA_NO_REAL_CLAUDE_LOG: log }); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}

test('under tools/test.mjs the suite\'s guard dir is first on PATH and every node process preloads the guard, both on the suite\'s log', UNDER_SUITE, () => {
  const head = (process.env.PATH || '').split(delimiter)[0];
  assert.equal(basename(head), 'no-real-claude');
  if (process.platform !== 'win32') assert.match(readFileSync(join(head, 'claude'), 'utf8'), new RegExp(`exec '${SHIM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}' "\\$@"`));
  const opts = process.env.NODE_OPTIONS || '';
  const url = /--import=(\S*no-real-claude\/preload\.mjs\S*)/.exec(opts)?.[1];
  assert.ok(url, opts);
  assert.equal(preloadSettings(url).log, process.env.WORCA_NO_REAL_CLAUDE_LOG);
  assert.equal(preloadSettings(url).test, process.argv[1], 'the test file\'s children name it in their lines');
});

test('guard answers --version and --help like a capable build and logs nothing', POSIX, () => {
  withLog((log, env) => {
    const v = spawnSync(SHIM, ['--version'], { env, encoding: 'utf8' });
    assert.equal(v.status, 0, v.stderr);
    assert.match(v.stdout, /^\d+\.\d+\.\d+ \(Claude Code\)/, 'probeClaudeCapabilities parses a semver here');
    const h = spawnSync(SHIM, ['--help'], { env, encoding: 'utf8' });
    assert.equal(h.status, 0, h.stderr);
    assert.ok(h.stdout.includes('--mcp-config'), 'probeClaudeCapabilities reads this flag from --help');
    assert.ok(h.stdout.includes('--plugin-dir'), 'probeClaudeCapabilities reads this flag from --help (skills registry §4.1)');
    assert.ok(h.stdout.includes('--forward-subagent-text'), 'probeClaudeCapabilities reads this flag from --help (session groups)');
    assert.equal(existsSync(log), false, 'probes are not real spawns');
  });
});

test('guard refuses a prompt run with exit 97 and logs the invocation', POSIX, () => {
  withLog((log, env) => {
    const r = spawnSync(SHIM, ['-p', 'Write the title for this task:\n\nx', '--output-format', 'stream-json'],
      { env, encoding: 'utf8' });
    assert.equal(r.status, 97);
    assert.match(r.stderr, /REAL claude binary/);
    const entry = readFileSync(log, 'utf8');
    assert.match(entry, /\targs=-p Write the title/);
    assert.match(entry, new RegExp(`\\tpid=\\d+\\tppid=${process.pid}\\t`), 'ppid is the spawning test process');
  });
});

test('assert-none exits 0 when no spawn was logged and 1 (naming the offenders) otherwise', () => {
  withLog((log, env) => {
    const clean = spawnSync(process.execPath, [ASSERT], { env, encoding: 'utf8' });
    assert.equal(clean.status, 0, clean.stderr);
    writeFileSync(log, '2026-08-30T00:00:00Z\tpid=1\tppid=2\tcwd=/x\targs=-p hi\n');
    const dirty = spawnSync(process.execPath, [ASSERT], { env, encoding: 'utf8' });
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /1 test spawn\(s\) reached the real-claude guard/);
    assert.match(dirty.stderr, /args=-p hi/);
  });
});

test('preload: only a `claude` that reaches the guard or a file outside the test roots is an attempt; the answered commands, a test\'s fake and a missing binary are not', POSIX, () => {
  const dir = tmpDir('worca-cc-guard-attempt-');
  try {
    const fakes = join(dir, 'fakes');
    mkdirSync(fakes);
    writeFileSync(join(fakes, 'claude'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(fakes, 'claude'), 0o755);
    const onGuard = { env: { PATH: `${SHIM_DIR}:/usr/bin` } };
    assert.deepEqual(claudeAttempt('claude', ['-p', 'x'], onGuard), { target: SHIM, kind: 'guard', answered: false });
    assert.deepEqual(claudeAttempt(SHIM, ['-p', 'x']), { target: SHIM, kind: 'guard', answered: false }, 'an absolute path to the shim too');
    for (const args of [['--version'], ['--help'], ['auth', 'status']]) assert.equal(claudeAttempt('claude', args, onGuard), null, args.join(' '));
    assert.deepEqual(claudeAttempt('claude', ['auth', 'login'], onGuard)?.kind, 'guard');
    assert.equal(claudeAttempt('claude', ['-p', 'x'], { env: { PATH: `${fakes}:${SHIM_DIR}` } }), null, 'a test\'s fake first on PATH');
    assert.equal(claudeAttempt(join(fakes, 'claude'), ['-p', 'x']), null, 'claude:{bin} / WORCA_CLAUDE_BIN to a fake');
    assert.equal(claudeAttempt('claude', ['-p', 'x'], { env: { PATH: join(dir, 'none') } }), null, 'nothing to run: ENOENT');
    assert.equal(claudeAttempt('claudette', ['-p', 'x'], onGuard), null);
    // An install outside every root (a hand-built PATH, an absolute path): the real binary, refused; even an answered
    // command is answered by the guard there (never logged), so no real binary starts.
    const outside = { env: { PATH: fakes }, roots: [join(dir, 'elsewhere')] };
    assert.deepEqual(claudeAttempt('claude', ['-p', 'x'], outside), { target: join(fakes, 'claude'), kind: 'real', answered: false });
    assert.deepEqual(claudeAttempt('claude', ['--version'], outside), { target: join(fakes, 'claude'), kind: 'real', answered: true });
    // options.env without PATH: child_process looks in /usr/bin:/bin, never the parent's PATH.
    assert.equal(claudeAttempt('claude', ['-p', 'x'], { env: { HOME: dir }, roots: [] }), null);
    assert.ok(isClaudeName('C:\\npm\\claude.cmd') && isClaudeName('/x/claude.exe') && !isClaudeName('/x/claude-code'));
    assert.ok(answered(['--version', 'x']) && !answered(['-p', '--version']) && !answered([]));
    assert.deepEqual(shellWords(' "claude"  -p x '), ['claude', '-p', 'x']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('refuse.mjs, which runs in place of a caught spawn, answers and refuses exactly as the shim does', POSIX, () => {
  withLog((log, env) => {
    for (const args of [['--version'], ['--help'], ['auth', 'status'], ['-p', 'x']]) {
      const shim = spawnSync(SHIM, args, { env, encoding: 'utf8' });
      const node = spawnSync(process.execPath, [join(SHIM_DIR, 'refuse.mjs'), ...args], { env, encoding: 'utf8' });
      assert.deepEqual([node.status, node.stdout, node.stderr], [shim.status, shim.stdout, shim.stderr], args.join(' '));
    }
  });
});

test('preload: a suite started inside a test drops the outer guard token and keeps every other option', () => {
  const outer = preloadImport({ log: '/outer/real claude.log', tmp: '/t', test: '/r/test/a.test.mjs' });
  assert.doesNotMatch(outer, /[\s&"'|;<>]/, 'one NODE_OPTIONS word, whatever the paths hold, that no shell splits');
  assert.deepEqual(preloadSettings(outer.slice('--import='.length)), { log: '/outer/real claude.log', tmp: '/t', test: '/r/test/a.test.mjs' });
  assert.equal(withoutPreload(`--max-old-space-size=64 ${outer} --require "/a b/x.js"`), '--max-old-space-size=64 --require "/a b/x.js"');
  assert.equal(withoutPreload(outer), '');
  assert.equal(withoutPreload(undefined), '');
});

test('the suite\'s guard dir sends a scrubbed spawn\'s line to the suite\'s log (the env lost WORCA_NO_REAL_CLAUDE_LOG; PATH survives)', POSIX, () => {
  const dir = tmpDir('worca-cc-guard-bin-');
  try {
    const log = join(dir, 'it\'s here', 'spawns.log');
    const bin = writeGuardBin(join(dir, 'no-real-claude'), log);
    const r = spawnSync('sh', ['-c', 'claude -p scrubbed'], { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: 'utf8' });
    assert.equal(r.status, 97, r.stderr);
    assert.match(readFileSync(log, 'utf8'), /\targs=-p scrubbed\n$/);
    const v = spawnSync(join(bin, 'claude'), ['--version'], { env: { PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
    assert.equal(v.status, 0, v.stderr);
    const own = join(dir, 'own.log');
    spawnSync(join(bin, 'claude'), ['-p', 'own'], { env: { PATH: '/usr/bin:/bin', WORCA_NO_REAL_CLAUDE_LOG: own } });
    assert.match(readFileSync(own, 'utf8'), /\targs=-p own\n$/, 'a log the env names still wins');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// The two holes of the PATH shim alone (2026-12-13): a chat turn's claude runs with a scrubbed env, so the shim never saw
// the run's log and a file-list run stayed green; and a spawn whose process ended (forceExit, the engine's group kill at
// exit) before the shim wrote was never recorded.
test('a file-list run goes red on a claude spawn with a scrubbed env, from the test and through the engine, and names the file; the legal ways stay green', POSIX, () => {
  const dir = tmpDir('worca-cc-guard-run-');
  try {
    const engine = JSON.stringify(pathToFileURL(resolve('src/core/claude-runner.mjs')).href);
    const head = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { spawnSync } from 'node:child_process';\n"
      + "import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';\nimport { tmpdir } from 'node:os';\nimport { join } from 'node:path';\n"
      + "const scrubbed = { PATH: process.env.PATH };\nconst cwd = mkdtempSync(join(tmpdir(), 'guard-fixture-'));\n";
    const offender = join(dir, 'offender.test.mjs');
    writeFileSync(offender, head
      + "test('claude -p with only PATH', () => { assert.equal(spawnSync('claude', ['-p', 'x'], { env: scrubbed }).status, 97); });\n"
      + `test('a chat-turn-like spawn through the engine', async () => { const { runClaude } = await import(${engine});\n`
      + "  await assert.rejects(runClaude({ bin: 'claude', prompt: 'from-engine', cwd, envScrub: true, envAllowlist: [] })); });\n");
    const legal = join(dir, 'legal.test.mjs');
    writeFileSync(legal, head
      + "const fake = join(cwd, 'claude');\n"
      + "writeFileSync(fake, `#!/bin/sh\\necho '{\"type\":\"result\",\"subtype\":\"success\",\"is_error\":false,\"result\":\"fake ok\"}'\\n`);\n"
      + "chmodSync(fake, 0o755);\nprocess.env.WORCA_CLAUDE_BIN = fake;   // before the engine loads: DEFAULT_BIN reads it once\n"
      + "test('the answered commands', () => { for (const a of [['--version'], ['--help'], ['auth', 'status']]) assert.equal(spawnSync('claude', a, { env: scrubbed }).status, 0, a.join(' ')); });\n"
      + `test('a mock run, a WORCA_CLAUDE_BIN run, a claude:{bin} run', async () => { const { runClaude } = await import(${engine});\n`
      + "  await runClaude({ mock: true, prompt: 'x', cwd });\n"
      + "  assert.equal((await runClaude({ prompt: 'x', cwd, envScrub: true, envAllowlist: [] })).text, 'fake ok');\n"
      + "  assert.equal((await runClaude({ bin: fake, prompt: 'x', cwd, envScrub: true, envAllowlist: [] })).text, 'fake ok'); });\n");
    const outerLog = process.env.WORCA_NO_REAL_CLAUDE_LOG;
    const outerBefore = outerLog && existsSync(outerLog) ? readFileSync(outerLog, 'utf8') : '';
    const run = (files) => spawnSync(process.execPath, [resolve('tools/test.mjs'), ...files],
      { encoding: 'utf8', timeout: 120_000, env: { ...process.env, NODE_TEST_CONTEXT: undefined, WORCA_CLAUDE_BIN: undefined, ORCH_CLAUDE_BIN: undefined, WORCA_MOCK: undefined, ORCH_MOCK: undefined } });
    const red = run([offender, legal]);
    assert.equal(red.status, 1, red.stdout + red.stderr);
    assert.match(red.stdout, /ℹ pass 4\b/, red.stdout);
    assert.match(red.stdout, /ℹ fail 0\b/, 'red from the guard, not from a test');
    assert.match(red.stderr, /2 test spawn\(s\) reached the real-claude guard/, red.stderr);
    const lines = red.stderr.split('\n').filter((l) => /\targs=/.test(l));
    assert.equal(lines.length, 2, red.stderr);
    assert.ok(lines.every((l) => l.includes(`test=${offender}`) || l.includes('test=' + offender.replace(/^\/private/, ''))), red.stderr);
    assert.match(lines[0], /\targs=-p x$/);
    assert.match(lines[1], /\targs=-p from-engine /);
    assert.ok(!lines.some((l) => l.includes('legal.test.mjs')), red.stderr);
    const green = run([legal]);
    assert.equal(green.status, 0, green.stdout + green.stderr);
    assert.match(green.stdout, /ℹ pass 2\b/);
    if (outerLog) assert.equal(existsSync(outerLog) ? readFileSync(outerLog, 'utf8') : '', outerBefore, 'the inner suite never writes the outer suite\'s log');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
