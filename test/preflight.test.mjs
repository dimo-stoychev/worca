// test/preflight.test.mjs
// Verifies that preflight detection branches the agent instruction by the
// kind of graphify install (cli / skill / output-cached). Wrong wording is
// the root cause of agents never invoking graphify — a CLI instruction makes
// an agent try Bash, a Skill instruction makes it try the Skill tool.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { EventEmitter } from 'node:events';
import { writeFileSync, chmodSync } from 'node:fs';
import { detectTools, buildInstruction, runGraphifyUpdate, _resetToolProbeCache } from '../src/core/preflight.mjs';
import { checkRows } from './helpers/rows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const POSIX_SHIM = { skip: process.platform === 'win32' ? 'fake claude shim is a POSIX shell script (no .exe stand-in on Windows)' : false };

const tmpDirs = [];
async function makeTmpDir() {
  const dir = tmpDir('worca-cc-preflight-');
  tmpDirs.push(dir);
  return dir;
}
after(async () => {
  await Promise.all(tmpDirs.map((d) => rm(d, { recursive: true, force: true })));
});
beforeEach(() => {
  _resetToolProbeCache();
});

test('buildInstruction: wording per install kind (skill → Skill tool, cli → Bash, output-cached → read), code-review-graph, no tool, no <projectDir> token', async () => {
  await checkRows([
    { name: 'buildInstruction: skill kind tells the agent to use the Skill tool, not Bash', run: () => {
      const text = buildInstruction('graphify', 'skill');
      assert.match(text, /Skill/, 'must name the Skill tool');
      assert.match(text, /Skill\(skill:\s*"graphify"/, 'must show the exact Skill invocation');
      assert.match(text, /not.*Bash|do NOT.*run.*Bash/i, 'must warn NOT to run via Bash');
    } },
    { name: 'buildInstruction: cli kind tells the agent to run via Bash', run: () => {
      const text = buildInstruction('graphify', 'cli');
      assert.match(text, /Bash/, 'must mention Bash');
      assert.match(text, /graphify-out/, 'must point at the output dir');
      assert.doesNotMatch(text, /Skill\(/, 'must not suggest the Skill tool for a CLI install');
    } },
    { name: 'buildInstruction: output-cached kind tells the agent to read the cached graph', run: () => {
      const text = buildInstruction('graphify', 'output-cached');
      assert.match(text, /graphify-out/, 'must point at the cached output dir');
      assert.match(text, /read|GRAPH_REPORT|graph\.json/i, 'must instruct to READ, not run/invoke');
      assert.doesNotMatch(text, /Skill\(/, 'must not suggest the Skill tool when only output is cached');
      assert.doesNotMatch(text, /\bRun it via Bash\b/, 'must not suggest running a binary');
    } },
    { name: 'buildInstruction: code-review-graph instruction is CLI-shaped', run: () => {
      const text = buildInstruction('code-review-graph', 'cli');
      assert.match(text, /code-review-graph/);
      assert.match(text, /Bash/);
    } },
    { name: 'buildInstruction: no tool → empty string', run: () => {
      assert.equal(buildInstruction(null, null), '');
      assert.equal(buildInstruction(undefined, undefined), '');
    } },
    { name: 'buildInstruction: never leaks the literal <projectDir> token', run: () => {
      for (const kind of ['skill', 'cli', 'output-cached']) {
        const text = buildInstruction('graphify', kind);
        assert.doesNotMatch(text, /<projectDir>/, `${kind} instruction must not contain <projectDir>`);
        assert.match(text, /graphify-out/, `${kind} instruction must still point at graphify-out/`);
      }
    } },
  ]);
});

test('detectTools: no tooling → null tool; a graphify-out/ dir → output-cached with "read" wording', async () => {
  await checkRows([
    { name: 'detectTools: project with no tooling returns null tool + empty instruction', run: async () => {
      const dir = await makeTmpDir();
      // Use a HOME override so detection cannot accidentally find a real skill at
      // ~/.claude/skills/graphify/SKILL.md on the host. detectGraphify reads HOME
      // via os.homedir(), which honors $HOME on POSIX.
      const prevHome = process.env.HOME;
      const prevPath = process.env.PATH;
      process.env.HOME = dir;
      process.env.PATH = ''; // no `which graphify`, no `pipx`, no `pip`
      try {
        const tools = await detectTools(dir);
        assert.equal(tools.tool, null);
        assert.equal(tools.kind, null);
        assert.equal(tools.instruction, '');
        assert.equal(tools.graphify, false);
        assert.equal(tools.codeReviewGraph, false);
      } finally {
        process.env.HOME = prevHome;
        process.env.PATH = prevPath;
      }
    } },
    { name: 'detectTools: graphify-out/ in project → kind=output-cached, "read" wording', run: async () => {
      _resetToolProbeCache();   // the file's beforeEach, once per former test
      const dir = await makeTmpDir();
      await mkdir(join(dir, 'graphify-out'), { recursive: true });
      const prevHome = process.env.HOME;
      const prevPath = process.env.PATH;
      process.env.HOME = dir; // no skill file under this fake home
      process.env.PATH = '';  // no CLI on PATH
      try {
        const tools = await detectTools(dir);
        assert.equal(tools.tool, 'graphify');
        assert.equal(tools.kind, 'output-cached');
        assert.match(tools.instruction, /graphify-out/);
        assert.match(tools.instruction, /read|GRAPH_REPORT|graph\.json/i);
        assert.doesNotMatch(tools.instruction, /Skill\(/);
      } finally {
        process.env.HOME = prevHome;
        process.env.PATH = prevPath;
      }
    } },
  ]);
});

test('detectTools: skill file under HOME → kind=skill, Skill-tool wording', POSIX_SHIM, async () => {
  const dir = await makeTmpDir();
  const fakeHome = await makeTmpDir();
  await mkdir(join(fakeHome, '.claude', 'skills', 'graphify'), { recursive: true });
  // SKILL.md must exist for the skill probe to succeed.
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(fakeHome, '.claude', 'skills', 'graphify', 'SKILL.md'), '# graphify\n', 'utf8');
  const prevHome = process.env.HOME;
  const prevPath = process.env.PATH;
  process.env.HOME = fakeHome;
  process.env.PATH = '';
  try {
    const tools = await detectTools(dir);
    assert.equal(tools.tool, 'graphify');
    assert.equal(tools.kind, 'skill');
    assert.match(tools.instruction, /Skill\(skill:\s*"graphify"/);
  } finally {
    process.env.HOME = prevHome;
    process.env.PATH = prevPath;
  }
});

test('detectTools: CLI on PATH wins over a skill file (priority order)', POSIX_SHIM, async () => {
  const dir = await makeTmpDir();
  const fakeHome = await makeTmpDir();
  await mkdir(join(fakeHome, '.claude', 'skills', 'graphify'), { recursive: true });
  const { writeFile, chmod } = await import('node:fs/promises');
  await writeFile(join(fakeHome, '.claude', 'skills', 'graphify', 'SKILL.md'), '# graphify\n', 'utf8');

  // Fake `which` + `graphify` on a controlled PATH so whichOk('graphify') succeeds
  // without depending on what's installed on the host.
  const binDir = await makeTmpDir();
  const which = '#!/bin/sh\n[ "$1" = graphify ] && echo "' + binDir + '/graphify" && exit 0\nexit 1\n';
  await writeFile(join(binDir, 'which'), which, 'utf8');
  await writeFile(join(binDir, 'graphify'), '#!/bin/sh\nexit 0\n', 'utf8');
  await chmod(join(binDir, 'which'), 0o755);
  await chmod(join(binDir, 'graphify'), 0o755);

  const prevHome = process.env.HOME;
  const prevPath = process.env.PATH;
  process.env.HOME = fakeHome;
  process.env.PATH = binDir;
  try {
    const tools = await detectTools(dir);
    assert.equal(tools.tool, 'graphify');
    assert.equal(tools.kind, 'cli', 'CLI on PATH must win over a skill file');
    assert.match(tools.instruction, /Bash/);
    assert.doesNotMatch(tools.instruction, /Skill\(/);
  } finally {
    process.env.HOME = prevHome;
    process.env.PATH = prevPath;
  }
});

test('detectTools: CLI probes are memoized per PATH (fs checks stay live); _resetToolProbeCache forgets them', async () => {
  const dir = await makeTmpDir();
  const d = probeDeps({ platform: 'linux', env: { PATH: '/nope' } });
  const graphifyProbes = () => d.existsCalls.filter((p) => p === '/nope/graphify').length;

  const prevHome = process.env.HOME;
  process.env.HOME = dir; // no skill file under this fake home
  try {
    const first = await detectTools(dir, d.probe);
    assert.equal(first.tool, null);
    await mkdir(join(dir, 'graphify-out'));
    const second = await detectTools(dir, d.probe);
    assert.equal(second.kind, 'output-cached', 'the graphify-out check stays live');
    assert.equal(graphifyProbes(), 1, 'the second call answers from the memo');
    _resetToolProbeCache();
    await detectTools(dir, d.probe);
    assert.equal(graphifyProbes(), 2, 'a reset probes again');
  } finally {
    process.env.HOME = prevHome;
  }
});

// ---- PATH lookup in-process (no `which`; Windows included) ----
const WIN_ENV = { Path: 'C:\\Users\\u\\.local\\bin;C:\\Windows\\system32', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
function probeDeps({ platform = 'win32', env = WIN_ENV, files = [], execFn, readFile } = {}) {
  const calls = [];
  const existsCalls = [];
  return {
    calls,
    existsCalls,
    probe: {
      platform,
      env,
      exists: (p) => { existsCalls.push(p); return files.includes(p); },
      exec: async (cmd, args) => { calls.push([cmd, ...args]); return execFn ? execFn(cmd, args) : null; },
      ...(readFile && { readFile }),
    },
  };
}

test('detectTools on win32: graphify.exe in a Path folder (PATHEXT) is the graphify CLI', async () => {
  const d = probeDeps({ files: ['C:\\Users\\u\\.local\\bin\\graphify.EXE'] });
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.tool, 'graphify');
  assert.equal(r.kind, 'cli');
  assert.equal(r.graphify, true);
  assert.deepEqual(d.calls.filter(([c]) => c !== 'pipx' && !c.startsWith('pip')), []);
  assert.equal(d.calls.some(([c]) => c === 'graphify'), false);
});

test('detectTools on win32: no graphify on Path and none from pip/pipx is not a CLI', async () => {
  const d = probeDeps();
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.notEqual(r.kind, 'cli');
  assert.equal(r.graphify, false);
  assert.equal(d.calls.some(([c]) => c === 'which' || c === 'where'), false);
});

test('detectTools on win32: code-review-graph.exe on Path is detected', async () => {
  const d = probeDeps({ files: ['C:\\Windows\\system32\\code-review-graph.EXE'] });
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.codeReviewGraph, true);
  assert.equal(r.tool, 'code-review-graph');
});

test('detectTools: pip show graphifyy (the PyPI name) counts as the graphify CLI', async () => {
  const d = probeDeps({
    platform: 'linux',
    env: { PATH: '/nope' },
    execFn: (cmd, args) => (cmd === 'pip' && args.join(' ') === 'show graphifyy' ? 'Name: graphifyy\nVersion: 0.9.32' : null),
  });
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.kind, 'cli');
});

test('detectTools: the CLI probes are cached per PATH for 60 s', async () => {
  const d = probeDeps();
  const dir = await makeTmpDir();
  await detectTools(dir, d.probe);
  const first = d.existsCalls.length;
  assert.ok(first > 0);
  await detectTools(dir, d.probe);
  assert.equal(d.existsCalls.length, first, 'same PATH: no new probes');
  await detectTools(dir, { ...d.probe, env: { ...WIN_ENV, Path: 'C:\\other' } });
  assert.ok(d.existsCalls.length > first, 'a new PATH probes again');
  const second = d.existsCalls.length;
  _resetToolProbeCache();
  await detectTools(dir, d.probe);
  assert.ok(d.existsCalls.length > second, 'reset probes again');
});

// ---- graphify / code-review-graph "found" means the build can spawn it ----
const NPM_DIR = '/w/npm';
const NODE_SHIM = (target) => `@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\r\n` +
  `IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n)\r\n\r\n` +
  `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\${target}" %*\r\n`;
const SHIM_PATH = join(NPM_DIR, 'graphify.cmd');
const SHIM_SCRIPT = join(NPM_DIR, 'node_modules', 'graphify', 'cli.js');
const npmShimDeps = () => probeDeps({
  env: { Path: NPM_DIR, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
  files: [SHIM_PATH, SHIM_SCRIPT],
  readFile: () => NODE_SHIM('node_modules\\graphify\\cli.js'),
});
const fakeSpawn = () => {
  const calls = [];
  const spawn = (file, args, opts) => {
    calls.push({ file, args, opts });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => child.emit('close', 0));
    return child;
  };
  return { calls, spawn };
};

test('detectTools on win32: an npm graphify.cmd shim that runs a node script resolves to node plus the script', async () => {
  const d = npmShimDeps();
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.tool, 'graphify');
  assert.equal(r.kind, 'cli');
});

test('detectTools on win32: a graphify.cmd shim that names no node script or exe is not the graphify CLI', async () => {
  const d = probeDeps({
    env: { Path: NPM_DIR, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    files: [SHIM_PATH, `${NPM_DIR}\\graphify.CMD`],
    readFile: () => '@echo off\r\npython "%~dp0\\graphify.py" %*\r\n',
  });
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.graphify, false);
  assert.notEqual(r.kind, 'cli');
});

test('detectTools on win32: code-review-graph.cmd that cannot be resolved is not detected', async () => {
  const d = probeDeps({
    env: { Path: NPM_DIR, PATHEXT: '.COM;.EXE;.BAT;.CMD' },
    files: [join(NPM_DIR, 'code-review-graph.cmd'), `${NPM_DIR}\\code-review-graph.CMD`],
    readFile: () => '@echo off\r\npython "%~dp0\\crg.py" %*\r\n',
  });
  const r = await detectTools(await makeTmpDir(), d.probe);
  assert.equal(r.codeReviewGraph, false);
});

test('detectTools on POSIX: a graphify file without the executable bit is not detected; with it, it is', { skip: process.platform === 'win32' }, async () => {
  const bin = await makeTmpDir();
  const file = join(bin, 'graphify');
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o644);
  const probe = { platform: 'linux', env: { PATH: bin }, exec: async () => null };
  const proj = await makeTmpDir();
  const prevHome = process.env.HOME;
  process.env.HOME = proj;
  try {
    assert.equal((await detectTools(proj, probe)).graphify, false);
    chmodSync(file, 0o755);
    _resetToolProbeCache();
    assert.equal((await detectTools(proj, probe)).kind, 'cli');
  } finally {
    process.env.HOME = prevHome;
  }
});

test('runGraphifyUpdate on win32 spawns node with the shim script, then update and the dir', async () => {
  const d = npmShimDeps();
  const dir = await makeTmpDir();
  const s = fakeSpawn();
  const r = await runGraphifyUpdate({ dir, cwd: dir, timeoutMs: 2000, probe: { ...d.probe, spawn: s.spawn } });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].file, process.execPath);
  assert.deepEqual(s.calls[0].args, [SHIM_SCRIPT, 'update', dir]);
  assert.ok(!s.calls[0].opts.shell);
  assert.equal(r.ok, true);
});

test('runGraphifyUpdate spawns nothing when graphify is not found', async () => {
  const d = probeDeps({ env: { Path: '' } });
  const dir = await makeTmpDir();
  const s = fakeSpawn();
  const r = await runGraphifyUpdate({ dir, cwd: dir, timeoutMs: 2000, probe: { ...d.probe, spawn: s.spawn } });
  assert.equal(s.calls.length, 0);
  assert.equal(r.ok, false);
  assert.match(r.stderr, /not found/);
});
