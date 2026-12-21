// test/cli-extras.test.mjs — `worca --extras a,b` started now (#1484): same-name files each reach the run's extras/
// folder under their own names, and a file that cannot be read is refused before anything starts.
// The --at side is in test/cli-schedule.test.mjs.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempHome } from './helpers/temp-home.mjs';
import { templateRepo } from './helpers/git-dir.mjs';
import { getDb } from '../src/core/db.mjs';
import { runDirForRow } from '../src/core/artifacts.mjs';

const CLI = resolve(fileURLToPath(import.meta.url), '..', '..', 'src', 'cli', 'worca-cc.mjs');
useTempHome(after, 'worca-cc-cliextras-home-');
const repo = templateRepo('cliextras-repo', { branch: 'main', user: true, files: { 'seed.txt': 'seed\n' } });
after(() => rm(repo, { recursive: true, force: true }));

const runCli = (args) => spawnSync(process.execPath, [CLI, ...args], {
  env: { ...process.env, WORCA_MOCK: '1' }, encoding: 'utf8', cwd: repo,
});
const latest = () => getDb().prepare('SELECT * FROM pipelines ORDER BY rowid DESC LIMIT 1').get();

test('worca --extras a/notes.md,b/notes.md started now copies both into the run\'s extras folder', async () => {
  mkdirSync(join(repo, 'a')); mkdirSync(join(repo, 'b'));
  writeFileSync(join(repo, 'a', 'notes.md'), 'AAA');
  writeFileSync(join(repo, 'b', 'notes.md'), 'BBB');
  const r = runCli(['--project', repo, '--prompt', 'Same-name extras', '--extras', 'a/notes.md,b/notes.md', '--workflow', 'auto', '--mock', '--yes']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const row = latest();
  assert.deepEqual(JSON.parse(row.extras_names), ['notes.md', 'notes-2.md']);
  const dir = await runDirForRow(row);
  assert.equal(readFileSync(join(dir, 'extras', 'notes.md'), 'utf8'), 'AAA');
  assert.equal(readFileSync(join(dir, 'extras', 'notes-2.md'), 'utf8'), 'BBB');
});

const count = () => getDb().prepare('SELECT COUNT(*) AS n FROM pipelines').get().n;
function assertRefused(args, code) {
  const before = count();
  const r = runCli(['--project', repo, '--prompt', 'Refused extra', ...args, '--workflow', 'auto', '--mock', '--yes']);
  assert.equal(r.status, 2, `${r.stdout}\n${r.stderr}`);
  const lines = r.stderr.trim().split('\n');
  assert.equal(lines.length, 1, r.stderr);
  assert.match(lines[0], new RegExp(`^worca: Could not copy the attached file ".*" \\(${code}\\)\\.$`));
  assert.equal(count(), before);
  return lines[0];
}

test('a missing --extras file is refused with one plain line, exit 2, and no run', () => {
  const line = assertRefused(['--extras', 'a/notes.md,nope/gone.md'], 'ENOENT');
  assert.match(line, /gone\.md/);
});

test('an --extras folder is refused (EISDIR) and no run starts', () => {
  assertRefused(['--extras', 'a'], 'EISDIR');
});

test('an unreadable --extras file is refused (EACCES) and no run starts',
  { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
    const f = join(repo, 'locked.md');
    writeFileSync(f, 'x');
    chmodSync(f, 0o000);
    try { assertRefused(['--extras', 'locked.md'], 'EACCES'); } finally { chmodSync(f, 0o600); }
  });

test('--extras with a --plan file starts with the plan and the extra', () => {
  writeFileSync(join(repo, 'plan.md'), '# Plan\n\nDo the thing.\n');
  const r = runCli(['--project', repo, '--prompt', 'Plan and extra', '--plan', 'plan.md', '--extras', 'a/notes.md', '--workflow', 'auto', '--mock', '--yes']);
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(JSON.parse(latest().extras_names).includes('notes.md'));
});
