// test/pr-review-measure-walk.test.mjs — the measurement harness end to end in mock mode, at no cost: the plugin
// is linked into a temp home, the fixture set runs through the real CLI, and nothing reaches a host.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { makeRepo } from './fixtures/pr-review-measure/make-repo.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const FIX = join(ROOT, 'test/fixtures/pr-review-measure');
const home = useTempHome(after, 'worca-cc-measure-walk-');

test('walk: the fixture set runs in mock mode, writes a report with two rows, cost 0, and posts nothing', { timeout: 300000 }, async () => {
  const { linkPlugin } = await import('../src/core/plugin-store.mjs');
  const { importPluginWorkflows } = await import('../src/core/plugin-workflows.mjs');
  await linkPlugin('pr-review', join(ROOT, 'plugins', 'pr-review'));
  const imported = await importPluginWorkflows('pr-review', join(ROOT, 'plugins', 'pr-review'));
  assert.ok(imported.imported.includes('wfp_pr-review_default'));

  const { repo, head } = makeRepo(tmpDir('worca-cc-measure-walk-repo-'));
  const dir = tmpDir('worca-cc-measure-walk-out-');
  const set = JSON.parse(readFileSync(join(FIX, 'set.json'), 'utf8'));
  for (const c of set.cases) Object.assign(c, { repo, head });
  writeFileSync(join(dir, 'set.json'), JSON.stringify(set));
  // A fake gh in front of PATH: any call to a host would be logged here.
  const bin = join(dir, 'bin');
  const ghLog = join(dir, 'gh.log');
  spawnSync('mkdir', ['-p', bin]);
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "$@" >> "${ghLog}"\nexit 1\n`);
  chmodSync(join(bin, 'gh'), 0o755);

  const out = join(dir, 'out');
  const r = spawnSync(process.execPath, ['plugins/pr-review/measure/measure.mjs', '--set', join(dir, 'set.json'), '--out', out,
    '--worca', `${process.execPath} src/cli/worca-cc.mjs`, '--bar', join(FIX, 'bar.json'), '--judgements', join(FIX, 'judgements.json')], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, HOME: home, WORCA_HOME: home, WORCA_MOCK: '1', GH_TOKEN: 'not-a-token', PATH: `${bin}${delimiter}${process.env.PATH}` },
  });
  assert.ok(r.status === 0 || r.status === 1, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /^Silent mode: nothing is posted; host tokens are removed from the review runs\.$/m);

  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  assert.deepEqual([report.version, report.workflow, report.tolerance], [1, 'wfp_pr-review_default', 3]);
  assert.match(report.cli, /\d+\.\d+\.\d+/);
  assert.deepEqual(report.rows.map((x) => [x.id, x.kind, x.outcome, x.costUsd, x.error]), [
    ['shell-concat', 'planted', 'verdict', 0, null],
    ['real-style', 'real', 'verdict', 0, null],
  ], JSON.stringify(report.rows, null, 2));
  for (const row of report.rows) {
    assert.match(row.runId, /^[0-9a-f]{8}$/);
    assert.deepEqual(row.warnings, []);
    assert.ok(Array.isArray(row.issues));
    assert.ok(readFileSync(join(out, 'cases', row.id, 'review.md'), 'utf8').includes('### Worca review'));
  }
  // Mock reviewers raise mock issues, so only the shape of the catch figures is checked.
  const [plantedRow, realRow] = report.rows;
  assert.equal(plantedRow.match.caught.length + plantedRow.match.missed.length, 2);
  assert.deepEqual(Object.keys(realRow.judge).sort(), ['invalid', 'unjudged', 'valid']);
  assert.equal(report.totals.outages, 0);
  assert.deepEqual(report.totals.cost, { mean: 0, median: 0, max: 0, total: 0 });
  assert.deepEqual(report.totals.checks.map((c) => c.key), ['minCatchRate', 'maxUnexpectedPerReview', 'minValidShare', 'maxCostPerReviewUsd', 'maxOutages']);
  assert.ok(readFileSync(join(out, 'report.md'), 'utf8').includes('| shell-concat | planted | verdict |'));
  assert.equal(existsSync(ghLog), false, 'gh was never called');
  assert.equal(existsSync(join(out, 'work')), false);
});
