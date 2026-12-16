// test/checkout-merge-back.test.mjs — fastForwardSource: a merge back whose source branch is checked out in
// Worca's own idle checkout of another run (a round's feature, tried locally) fast-forwards in that checkout.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, readFile, rm, mkdtemp, mkdir } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { templateRepo } from './helpers/git-dir.mjs';
import { getDb } from '../src/core/db.mjs';
import { worcaHome } from '../src/core/projects.mjs';
import { actionsPidFile } from '../src/core/actions/registry.mjs';
import { checkoutRun, fastForwardSource } from '../src/core/checkout.mjs';

useTempHome(after, 'worca-cc-ff-source-');

const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const sha = (cwd, ref) => git(cwd, ['rev-parse', ref]).stdout.trim();
const created = [];
function freshRepo() {
  const dir = templateRepo('ffs', { branch: 'main', user: true, files: { 'README.md': '# hi\n' } });
  created.push(dir);
  return dir;
}
after(() => Promise.all(created.map((d) => rm(d, { recursive: true, force: true }))));

async function seedDoneRun(repo, feature) {
  const { id, key } = await seedPipeline(repo, { status: 'done',
    branch: { source: 'main', feature, runRootMode: 'detached', worktreeRemoved: true, branchKept: true } });
  getDb().prepare(`UPDATE pipelines SET branch = json_set(branch, '$.worktreeDir', ?) WHERE id = ?`)
    .run(join(worcaHome(), 'runs', id, 'repos', key), id);
  return { id, key };
}

/** A commit on top of `base` that adds next.txt (what the next round committed), made without touching `base`. */
function nextCommit(repo, base) {
  git(repo, ['checkout', '-q', '-b', `next-${base.replace(/\W/g, '-')}`, base]);
  spawnSync('sh', ['-c', 'echo next > next.txt && git add next.txt && git commit -qm next'], { cwd: repo });
  const to = sha(repo, 'HEAD');
  git(repo, ['checkout', '-q', 'main']);
  return to;
}

const message = 'worca: fast-forward to the next round';

test('the source checked out nowhere: a plain fast-forward, no holder', async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/free']);
  const to = nextCommit(repo, 'feat/free');
  const r = await fastForwardSource({ projectDir: repo, base: 'feat/free', to, message, busy: new Set() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.holder, undefined);
  assert.equal(sha(repo, 'feat/free'), to);
});

test("an idle Worca checkout holds the source: it is fast-forwarded there and shows the new work", async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/tried']);
  const { id } = await seedDoneRun(repo, 'feat/tried');
  const { members: [m] } = await checkoutRun({ id });
  const to = nextCommit(repo, 'feat/tried');
  const r = await fastForwardSource({ projectDir: repo, base: 'feat/tried', to, message, busy: new Set() });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.holder, id);
  assert.equal(r.commits, 1);
  assert.equal(sha(repo, 'feat/tried'), to);
  assert.equal(await readFile(join(m.worktreeDir, 'next.txt'), 'utf8'), 'next\n', 'the checkout itself moved');
  assert.equal(git(m.worktreeDir, ['status', '--porcelain']).stdout, '');
});

test('a Worca checkout with a running action or terminal is left alone: in-use, naming its run', async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/busy']);
  const { id } = await seedDoneRun(repo, 'feat/busy');
  const { members: [m] } = await checkoutRun({ id });
  const before = sha(repo, 'feat/busy');
  const to = nextCommit(repo, 'feat/busy');
  const r = await fastForwardSource({ projectDir: repo, base: 'feat/busy', to, message, busy: new Set([id]) });
  assert.deepEqual([r.ok, r.kind, r.holder], [false, 'in-use', id]);
  assert.deepEqual(r.paths.map((p) => realpathSync(p)), [realpathSync(m.worktreeDir)]);
  assert.match(r.error, /running action or an open terminal/);
  assert.equal(sha(repo, 'feat/busy'), before);
  assert.equal(existsSync(join(m.worktreeDir, 'next.txt')), false);
});

test('busy defaults to the live action and terminal pid files', async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/pid']);
  const { id } = await seedDoneRun(repo, 'feat/pid');
  await checkoutRun({ id });
  const to = nextCommit(repo, 'feat/pid');
  const pidFile = actionsPidFile(worcaHome());
  await mkdir(join(worcaHome(), 'actions'), { recursive: true });
  await writeFile(pidFile, JSON.stringify([{ instanceId: `web:${id}:svc`, ownerPid: process.pid }]));
  try {
    const r = await fastForwardSource({ projectDir: repo, base: 'feat/pid', to, message });
    assert.deepEqual([r.ok, r.kind, r.holder], [false, 'in-use', id]);
  } finally {
    await rm(pidFile, { force: true });
  }
});

test('a Worca checkout with uncommitted changes is not touched: dirty, naming its run and folder', async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/dirty']);
  const { id } = await seedDoneRun(repo, 'feat/dirty');
  const { members: [m] } = await checkoutRun({ id });
  await writeFile(join(m.worktreeDir, 'README.md'), '# my edit\n');
  const before = sha(repo, 'feat/dirty');
  const to = nextCommit(repo, 'feat/dirty');
  const r = await fastForwardSource({ projectDir: repo, base: 'feat/dirty', to, message, busy: new Set() });
  assert.deepEqual([r.ok, r.kind, r.holder], [false, 'dirty', id]);
  assert.deepEqual(r.paths.map((p) => realpathSync(p)), [realpathSync(m.worktreeDir)]);
  assert.equal(sha(repo, 'feat/dirty'), before);
  assert.equal(await readFile(join(m.worktreeDir, 'README.md'), 'utf8'), '# my edit\n');
});

test("a worktree that is not Worca's, or a folder Worca only linked, is never fast-forwarded: in-use, no holder", async () => {
  const repo = freshRepo(); git(repo, ['branch', 'feat/foreign']);
  const wt = await mkdtemp(join(tmpdir(), 'worca-cc-ffs-foreign-')); created.push(wt);
  await rm(wt, { recursive: true, force: true });
  assert.equal(git(repo, ['worktree', 'add', '-q', wt, 'feat/foreign']).status, 0);
  const to = nextCommit(repo, 'feat/foreign');
  const r = await fastForwardSource({ projectDir: repo, base: 'feat/foreign', to, message, busy: new Set() });
  assert.deepEqual([r.ok, r.kind, r.holder], [false, 'in-use', undefined]);
  assert.equal(existsSync(join(wt, 'next.txt')), false);

  // useExisting links the person's own folder: it stays theirs.
  const repo2 = freshRepo(); git(repo2, ['branch', 'feat/linked']);
  const { id } = await seedDoneRun(repo2, 'feat/linked');
  const wt2 = await mkdtemp(join(tmpdir(), 'worca-cc-ffs-linked-')); created.push(wt2);
  await rm(wt2, { recursive: true, force: true });
  assert.equal(git(repo2, ['worktree', 'add', '-q', wt2, 'feat/linked']).status, 0);
  await checkoutRun({ id, useExisting: true });
  const to2 = nextCommit(repo2, 'feat/linked');
  const r2 = await fastForwardSource({ projectDir: repo2, base: 'feat/linked', to: to2, message, busy: new Set() });
  assert.deepEqual([r2.ok, r2.kind, r2.holder], [false, 'in-use', undefined]);
  assert.equal(existsSync(join(wt2, 'next.txt')), false);
});
