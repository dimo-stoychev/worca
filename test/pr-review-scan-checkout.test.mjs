import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';
import gate from '../plugins/pr-review/scripts/pr-review-gate.mjs';
import { scanCheckout, liveCheckOf } from '../plugins/pr-review/gate/scan-checkout.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

function repo(second) {
  const dir = tmpDir('scancheckout-');
  git(dir, 'init', '-q');
  const commit = (files, msg) => {
    for (const [rel, text] of Object.entries(files)) {
      const abs = join(dir, ...rel.split('/'));
      mkdirSync(join(abs, '..'), { recursive: true });
      writeFileSync(abs, text);
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', msg);
  };
  commit({ 'README.md': '# hi\n' }, 'first');
  git(dir, 'branch', 'pr-base');
  commit(second, 'change');
  return dir;
}

const exec = (cwd) => (args) => {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
};

test('scan-checkout: the runner and the gate agree', async () => {
  for (const second of [{ 'src/feature.mjs': 'export const a = 1;\n' }, { 'docs/a.md': 'text\n' }]) {
    const cwd = repo(second);
    const out = tmpDir('scancheckout-out-');
    const taskPath = join(out, 'task.md');
    writeFileSync(taskPath, 'Review this pull request.');
    const paths = { diff: join(out, 'd.md'), scan: join(out, 's.json'), skipped: join(out, 'k.md') };
    await gate({
      inputs: { task: { path: taskPath } },
      outputs: { diff: { path: paths.diff }, scan: { path: paths.scan }, skipped: { path: paths.skipped } },
      params: { base: 'pr-base', criteriaDir: '.worca/pr-review', maxDiffBytes: 512000 },
      ctx: { cwd, confineReads: true },
      log: () => {},
    });
    const gateScan = JSON.parse(readFileSync(paths.scan, 'utf8'));
    const args = { cwd, base: 'pr-base', criteriaDir: '.worca/pr-review', exec: exec(cwd) };
    assert.deepEqual(liveCheckOf(args), gateScan.liveCheck);
    assert.deepEqual(scanCheckout(args).scan.liveCheck, gateScan.liveCheck);
  }
});
