// test/release-ci-verdict.test.mjs — tools/release-ci-verdict.mjs: when a release tag may publish on dev CI's
// verdict instead of running the suite again, and the release workflow's wiring around it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { awaitCiVerdict, ciRunVerdict, versionOnlyChange } from '../tools/release-ci-verdict.mjs';

const pkg = (version, extra = {}) => JSON.stringify({ name: '@worca/app', version, dependencies: { tar: '7.5.23' }, ...extra }, null, 2);
const shrink = (version, top = version) => JSON.stringify({ name: '@worca/app', version: top, lockfileVersion: 3, packages: { '': { name: '@worca/app', version }, 'node_modules/tar': { version: '7.5.23' } } }, null, 2);

test('versionOnlyChange: a bump of package.json and npm-shrinkwrap.json versions is version-only', () => {
  const v = versionOnlyChange(['package.json', 'npm-shrinkwrap.json'],
    { 'package.json': pkg('1.21.0'), 'npm-shrinkwrap.json': shrink('1.21.0') },
    { 'package.json': pkg('1.22.0-rc.1'), 'npm-shrinkwrap.json': shrink('1.22.0-rc.1') });
  assert.deepEqual(v, { ok: true, reason: 'the tagged commit changes only the version' });
});

test('versionOnlyChange: any other changed file, a dependency change, or nothing changed is not version-only', () => {
  const before = { 'package.json': pkg('1.21.0'), 'npm-shrinkwrap.json': shrink('1.21.0') };
  assert.match(versionOnlyChange(['package.json', 'src/core/db.mjs'], before, before).reason, /more than the version: src\/core\/db\.mjs/);
  assert.match(versionOnlyChange(['package.json'], before, { 'package.json': pkg('1.22.0', { dependencies: { tar: '8.0.2' } }) }).reason, /package\.json changes more than its version/);
  const dep = JSON.parse(shrink('1.22.0')); dep.packages['node_modules/tar'].version = '8.0.2';
  assert.match(versionOnlyChange(['npm-shrinkwrap.json'], before, { 'npm-shrinkwrap.json': JSON.stringify(dep) }).reason, /npm-shrinkwrap\.json changes more/);
  assert.equal(versionOnlyChange([], before, before).ok, false);
  assert.match(versionOnlyChange(['package.json'], { 'package.json': '' }, before).reason, /not readable JSON/);
});

const run = (over) => ({ path: '.github/workflows/ci.yml', event: 'push', status: 'completed', conclusion: 'success', run_number: 10, run_attempt: 1, ...over });

test('ciRunVerdict reads only ci.yml push runs, the newest run and attempt winning', () => {
  assert.equal(ciRunVerdict(null), 'missing');
  assert.equal(ciRunVerdict([run({ path: '.github/workflows/parity-docker.yml' }), run({ event: 'pull_request' })]), 'missing');
  assert.equal(ciRunVerdict([run()]), 'success');
  assert.equal(ciRunVerdict([run({ status: 'in_progress', conclusion: null })]), 'pending');
  assert.equal(ciRunVerdict([run({ conclusion: 'cancelled' })]), 'failure');
  assert.equal(ciRunVerdict([run({ conclusion: 'failure', run_attempt: 1 }), run({ run_attempt: 2 })]), 'success', 'a green re-run counts');
  assert.equal(ciRunVerdict([run({ run_number: 11, conclusion: 'failure' }), run()]), 'failure');
});

const clock = () => { let t = 0; return { now: () => t, sleep: async (ms) => { t += ms; } }; };

test('awaitCiVerdict waits out a pending run, gives up on a missing one after missingMs, and times out', async () => {
  let calls = 0;
  const pendingThenGreen = async () => (++calls < 3 ? [run({ status: 'queued', conclusion: null })] : [run()]);
  assert.equal(await awaitCiVerdict({ listRuns: pendingThenGreen, waitMs: 60_000, everyMs: 10_000, ...clock() }), 'success');
  assert.equal(calls, 3);
  assert.equal(await awaitCiVerdict({ listRuns: async () => [], waitMs: 60_000, missingMs: 30_000, everyMs: 10_000, ...clock() }), 'missing');
  assert.equal(await awaitCiVerdict({ listRuns: async () => [run({ status: 'in_progress', conclusion: null })], waitMs: 40_000, everyMs: 10_000, ...clock() }), 'timeout');
  assert.equal(await awaitCiVerdict({ listRuns: async () => [run({ conclusion: 'failure' })], waitMs: 1, ...clock() }), 'failure');
});

test('release workflow: publishes on ci-verdict or the fallback shards, and later jobs read their direct needs', () => {
  const yml = readFileSync(new URL('../.github/workflows/release-npm-app.yml', import.meta.url), 'utf8');
  assert.match(yml, /run: node tools\/release-ci-verdict\.mjs/);
  assert.match(yml, /actions: read/);
  assert.match(yml, /if: \$\{\{ needs\.ci-verdict\.outputs\.reuse != 'true' \}\}/, 'the shards run only when dev CI cannot be reused');
  assert.match(yml, /needs: \[ci-verdict, test\]\n\s+if: \$\{\{ !cancelled\(\) && needs\.ci-verdict\.result == 'success' && \(needs\.test\.result == 'success' \|\| \(needs\.test\.result == 'skipped' && needs\.ci-verdict\.outputs\.reuse == 'true'\)\) \}\}/);
  // A job's block runs from `  <job>:` to the next two-space-indented key.
  const jobBlock = (job) => new RegExp(`^  ${job}:\\n((?:(?!  [a-z-]+:\\n).*\\n)*)`, 'm').exec(yml)?.[1] ?? '';
  for (const [job, cond] of [['image', "needs.build-and-publish.result == 'success'"], ['release', "needs.image.result == 'success'"], ['notify-platform', "needs.release.result == 'success'"]]) {
    assert.ok(jobBlock(job).includes(`if: \${{ !cancelled() && `) && jobBlock(job).includes(cond), `${job} tests !cancelled() and ${cond}`);
  }
});
