// test/draft-release.test.mjs — the PR-state pass over runs (exactly one draft release, only after the merge), the
// version hint, and git-info's latestTag / createDraftRelease.
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { writeStoreMeta } from '../src/core/artifacts.mjs';
import { draftReleasesOnMerge, recordRunRelease, releaseVersionHint } from '../src/core/draft-release.mjs';
import { createDraftRelease, latestTag, _testing as gitInfo } from '../src/core/git-info.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after, 'worca-draft-release-');
const tmp = [];
after(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });
afterEach(() => gitInfo.reset());
const mkTmp = () => { const d = tmpDir('worca-draft-release-repo-'); tmp.push(d); return d; };

// A done run with a pull request and a stored release choice (the single-run Ship it dialog's recordRunRelease).
let seq = 0;
function releasedRun({ version = 'v1.12.0', target = 'main' } = {}) {
  const n = ++seq;
  const dir = mkTmp();
  writeStoreMeta(`dr-${n}`, 'project', { key: `dr-${n}`, path: dir, name: `Run ${n}` });
  const id = `pipe_dr${n}`;
  seedPipelineRow({ id, projectKey: `dr-${n}`, status: 'done' });
  const prUrl = `https://github.com/me/repo${n}/pull/9`;
  getDb().prepare('UPDATE pipelines SET pr_url = ? WHERE id = ?').run(prUrl, id);
  if (version) assert.equal(recordRunRelease(id, { version, target }), true);
  return { id, n, prUrl, dir };
}
const releaseRow = (id) => ({ ...getDb().prepare('SELECT release_url, release_at, release_error FROM pipelines WHERE id = ?').get(id) });

test('MERGED → exactly one draft release with the stored version; not before the merge; not twice', async () => {
  const r = releasedRun();
  const calls = [];
  let state = 'OPEN';
  const deps = { prState: async ({ prUrl }) => (prUrl === r.prUrl ? state : 'OPEN'), createRelease: async (a) => { calls.push(a); return { ok: true, url: 'https://github.com/me/repo/releases/tag/v1.12.0' }; } };
  await draftReleasesOnMerge(deps);
  assert.equal(calls.length, 0, 'not before the merge');
  state = 'MERGED';
  await draftReleasesOnMerge(deps);
  await draftReleasesOnMerge(deps);
  assert.equal(calls.length, 1, 'exactly once');
  assert.deepEqual({ tag: calls[0].tag, prUrl: calls[0].prUrl, target: calls[0].target }, { tag: 'v1.12.0', prUrl: r.prUrl, target: 'main' });
  const row = releaseRow(r.id);
  assert.equal(row.release_url, 'https://github.com/me/repo/releases/tag/v1.12.0');
  assert.ok(row.release_at);
});

test('a failed create stores release_error and is never called again; a run without a release is never asked', async () => {
  const r = releasedRun();
  const none = releasedRun({ version: null });
  const seen = []; const calls = [];
  // Earlier tests' runs may still be pending: count this run's calls only.
  const deps = { prState: async ({ prUrl }) => { seen.push(prUrl); return 'MERGED'; }, createRelease: async (a) => { calls.push(a.prUrl); return { ok: false, error: 'tag exists' }; } };
  const out = await draftReleasesOnMerge(deps);
  assert.ok(out.failed.some((x) => x.id === r.id && x.error === 'tag exists'));
  await draftReleasesOnMerge(deps);
  assert.equal(calls.filter((u) => u === r.prUrl).length, 1);
  assert.equal(releaseRow(r.id).release_error, 'tag exists');
  assert.ok(!seen.includes(none.prUrl));
});

test('a single run\'s choice (recordRunRelease) gets one draft release after MERGED', async () => {
  const dir = mkTmp();
  writeStoreMeta('dr-run', 'project', { key: 'dr-run', path: dir, name: 'Run' });
  seedPipelineRow({ id: 'pipe_drrun', projectKey: 'dr-run', status: 'done' });
  getDb().prepare("UPDATE pipelines SET pr_url = 'https://github.com/me/solo/pull/4' WHERE id = 'pipe_drrun'").run();
  assert.equal(recordRunRelease('pipe_drrun', { version: 'v2.0.0', target: 'main' }), true);
  const calls = [];
  const deps = { prState: async ({ prUrl }) => (prUrl.includes('/solo/') ? 'MERGED' : 'OPEN'),
    createRelease: async (a) => { calls.push(a); return { ok: true, url: 'https://github.com/me/solo/releases/tag/v2.0.0' }; } };
  await draftReleasesOnMerge(deps);
  await draftReleasesOnMerge(deps);
  const mine = calls.filter((c) => c.prUrl === 'https://github.com/me/solo/pull/4');
  assert.equal(mine.length, 1);
  assert.deepEqual({ tag: mine[0].tag, target: mine[0].target, projectDir: mine[0].projectDir }, { tag: 'v2.0.0', target: 'main', projectDir: dir });
  assert.equal(releaseRow('pipe_drrun').release_url, 'https://github.com/me/solo/releases/tag/v2.0.0');
  assert.equal(recordRunRelease('pipe_drrun', { version: 'v3.0.0' }), false, 'claimed: the choice no longer changes');
});

test('releaseVersionHint: last tag + minor, else package.json, else nothing', async () => {
  const git = (d, ...a) => execFileSync('git', a, { cwd: d, stdio: 'ignore' });
  const tagged = mkTmp();
  git(tagged, 'init', '-q');
  git(tagged, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x');
  git(tagged, 'tag', 'v1.11.0');
  assert.equal((await releaseVersionHint(tagged)).version, 'v1.12.0');
  assert.equal(await latestTag(tagged), 'v1.11.0');
  const pkg = mkTmp();
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ version: '1.4.0' }));
  assert.deepEqual(await releaseVersionHint(pkg), { version: 'v1.4.0', from: 'package', lastTag: null, packageVersion: '1.4.0' });
  assert.equal((await releaseVersionHint(mkTmp())).version, null);
});

test('createDraftRelease: one gh release create --draft on the PR\'s repo; Azure → ok:false with no gh call', async () => {
  const seen = [];
  gitInfo.setRunner(async (cmd, args) => { seen.push([cmd, ...args]); return { ok: true, code: 0, stdout: 'https://github.com/me/repo/releases/tag/v1.12.0\n', stderr: '' }; });
  const r = await createDraftRelease({ prUrl: 'https://github.com/me/repo/pull/9', tag: 'v1.12.0', target: 'main' });
  assert.deepEqual(r, { ok: true, url: 'https://github.com/me/repo/releases/tag/v1.12.0' });
  const gh = seen.filter((a) => a[0] === 'gh');
  assert.equal(gh.length, 1);
  assert.deepEqual(gh[0], ['gh', 'release', 'create', 'v1.12.0', '--draft', '--repo', 'me/repo', '--title', 'v1.12.0', '--generate-notes', '--target', 'main']);
  seen.length = 0;
  const az = await createDraftRelease({ prUrl: 'https://dev.azure.com/o/p/_git/r/pullrequest/5', tag: 'v1.12.0' });
  assert.equal(az.ok, false);
  assert.ok(az.error);
  assert.equal(seen.filter((a) => a[0] === 'gh').length, 0);
});
