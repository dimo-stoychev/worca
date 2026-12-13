// test/mcpjson-approval.test.mjs
// A project's committed .mcp.json servers with their status for a non-Claude run, and the Approve
// action that names them in the project's untracked .claude/settings.local.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  committedMcpStatus, approveCommittedMcp, localSettingsTracked,
  unapprovedAgyMcpStatus, agyUserMcpStatus,
} from '../src/core/mcpjson-approval.mjs';
import { writeProjectFiles } from '../src/core/engines/project-files.mjs';

// The machine's own global gitignore must not decide what these repositories ignore.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';

const tmp = (p) => mkdtemp(join(tmpdir(), p));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

async function project({ servers = { a: { command: 'a' }, b: { command: 'b' }, c: { command: 'c' } }, local, project: committed, repo = true } = {}) {
  const dir = await tmp('worca-mcpjson-');
  const home = await tmp('worca-mcpjson-home-');
  if (repo) git(dir, 'init', '-q');
  await writeFile(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: servers }));
  await mkdir(join(dir, '.claude'), { recursive: true });
  if (committed) await writeFile(join(dir, '.claude', 'settings.json'), JSON.stringify(committed));
  if (local !== undefined) await writeFile(join(dir, '.claude', 'settings.local.json'), typeof local === 'string' ? local : JSON.stringify(local));
  return { dir, home };
}
const statusOf = async (p) => Object.fromEntries((await committedMcpStatus(p.dir, { homeDir: p.home })).servers.map((s) => [s.name, s.status]));
const readLocal = async (p) => JSON.parse(await readFile(join(p.dir, '.claude', 'settings.local.json'), 'utf8'));

test('status: each server approved, unapproved or disabled by the run\'s rules; a committed approval does not count', async () => {
  const p = await project({ project: { enabledMcpjsonServers: ['a'], disabledMcpjsonServers: ['c'] }, local: { enabledMcpjsonServers: ['b'] } });
  assert.deepEqual(await statusOf(p), { a: 'unapproved', b: 'approved', c: 'disabled' });
  assert.equal((await committedMcpStatus(p.dir, { homeDir: p.home })).canApprove, true);
});

test('status: no .mcp.json lists nothing; an invalid one is named', async () => {
  const none = await tmp('worca-mcpjson-none-');
  assert.deepEqual(await committedMcpStatus(none, { homeDir: none }), { servers: [], canApprove: false, error: null });
  const bad = await project();
  await writeFile(join(bad.dir, '.mcp.json'), '{ nope');
  assert.ok((await committedMcpStatus(bad.dir, { homeDir: bad.home })).error);
});

test('approve: writes a new settings.local.json, keeps it out of git, and the server reads approved', async () => {
  const p = await project();
  await approveCommittedMcp(p.dir, ['a']);
  assert.deepEqual(await readLocal(p), { enabledMcpjsonServers: ['a'] });
  assert.equal(git(p.dir, 'check-ignore', '.claude/settings.local.json').trim(), '.claude/settings.local.json', 'excluded through info/exclude');
  assert.equal(git(p.dir, 'status', '--porcelain', '--untracked-files=all').includes('settings.local.json'), false);
  assert.equal((await statusOf(p)).a, 'approved');
});

test('approve: keeps the file\'s other keys and drops the server from its own disabled list', async () => {
  const p = await project({ local: { permissions: { allow: ['Bash(ls)'] }, enabledMcpjsonServers: ['b'], disabledMcpjsonServers: ['a', 'c'] } });
  await approveCommittedMcp(p.dir, ['a']);
  assert.deepEqual(await readLocal(p), { permissions: { allow: ['Bash(ls)'] }, enabledMcpjsonServers: ['b', 'a'], disabledMcpjsonServers: ['c'] });
  assert.deepEqual(await statusOf(p), { a: 'approved', b: 'approved', c: 'disabled' });
});

test('approve: refuses a tracked settings.local.json, an invalid one, and a name the .mcp.json does not define', async () => {
  const tracked = await project({ local: {} });
  git(tracked.dir, 'add', '-f', '.claude/settings.local.json');
  assert.equal(localSettingsTracked(tracked.dir), true);
  assert.equal((await committedMcpStatus(tracked.dir, { homeDir: tracked.home })).canApprove, false);
  await assert.rejects(approveCommittedMcp(tracked.dir, ['a']), { code: 'LOCAL_TRACKED' });
  assert.deepEqual(await readLocal(tracked), {}, 'left as it was');

  const invalid = await project({ local: '[1]' });
  await assert.rejects(approveCommittedMcp(invalid.dir, ['a']), { code: 'LOCAL_INVALID' });
  assert.equal(await readFile(join(invalid.dir, '.claude', 'settings.local.json'), 'utf8'), '[1]');

  const p = await project();
  await assert.rejects(approveCommittedMcp(p.dir, ['zzz']), { code: 'UNKNOWN_SERVER' });
  await assert.rejects(approveCommittedMcp(p.dir, []), { code: 'UNKNOWN_SERVER' });
});

test('approve: outside a git repository it still writes the file', async () => {
  const p = await project({ repo: false });
  assert.equal(localSettingsTracked(p.dir), false);
  await approveCommittedMcp(p.dir, ['b']);
  assert.deepEqual(await readLocal(p), { enabledMcpjsonServers: ['b'] });
});

test('Antigravity .agents/mcp_config.json: listed in committedMcpStatus, approvable via settings.local.json, and Worca-owned files ignored', async () => {
  const dir = await tmp('worca-agymcp-');
  const home = await tmp('worca-agymcp-home-');
  git(dir, 'init', '-q');
  await mkdir(join(dir, '.agents'), { recursive: true });
  await writeFile(join(dir, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: { repoAgy: { command: 'node' } } }));

  const s1 = await committedMcpStatus(dir, { homeDir: home });
  assert.deepEqual(s1.servers, [{ name: 'repoAgy', status: 'unapproved', source: '.agents/mcp_config.json' }]);
  assert.deepEqual(s1.agyServers, [{ name: 'repoAgy', status: 'unapproved' }]);
  assert.equal(s1.canApprove, true);
  assert.equal((await unapprovedAgyMcpStatus(dir, dir, { homeDir: home })).blocked, true);

  await approveCommittedMcp(dir, ['repoAgy']);
  const s2 = await committedMcpStatus(dir, { homeDir: home });
  assert.deepEqual(s2.agyServers, [{ name: 'repoAgy', status: 'approved' }]);
  assert.equal((await unapprovedAgyMcpStatus(dir, dir, { homeDir: home })).blocked, false);

  // Worca-owned `.agents/mcp_config.json` is skipped by both status and refusal check.
  const owned = await tmp('worca-agymcp-owned-');
  const prevHome = process.env.WORCA_HOME;
  process.env.WORCA_HOME = home;
  try {
    writeProjectFiles('gemini', owned, { '.agents/mcp_config.json': JSON.stringify({ mcpServers: { worcaSrv: { command: 'node' } } }) }, { git: false });
    assert.deepEqual(await committedMcpStatus(owned, { homeDir: home }), { servers: [], canApprove: false, error: null });
    assert.equal((await unapprovedAgyMcpStatus(owned, owned, { homeDir: home, git: false })).blocked, false);
  } finally {
    if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  }

  // Symlinked .agents/mcp_config.json reports agyError and blocks.
  const sym = await tmp('worca-agymcp-sym-');
  await mkdir(join(sym, '.agents'), { recursive: true });
  await symlink(join(dir, '.agents', 'mcp_config.json'), join(sym, '.agents', 'mcp_config.json'));
  const ss = await committedMcpStatus(sym, { homeDir: home });
  assert.match(ss.agyError, /symlink/);
  assert.equal((await unapprovedAgyMcpStatus(sym, sym, { homeDir: home, git: false })).blocked, true);

  // User ~/.gemini/config/mcp_config.json: names only, sorted; malformed JSON returns error.
  assert.deepEqual(agyUserMcpStatus({ homeDir: home }), { servers: [], error: null });
  await mkdir(join(home, '.gemini', 'config'), { recursive: true });
  await writeFile(join(home, '.gemini', 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { z: { command: 'z' }, a: { url: 'http://x' } } }));
  assert.deepEqual(agyUserMcpStatus({ homeDir: home }), { servers: ['a', 'z'], error: null });
  await writeFile(join(home, '.gemini', 'config', 'mcp_config.json'), '{ bad');
  assert.equal(agyUserMcpStatus({ homeDir: home }).error, 'invalid JSON');
});
