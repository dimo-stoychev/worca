// The exec manifest's scope classification (E9): this project's store is expected, another run's folder is cross,
// and the runs folder follows WORCA_HOME.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { createScopeWatch } from '../src/core/graph/exec-manifest.mjs';

const home = useTempHome(after, 'worca-exec-manifest-');
const base = tmpDir('worca-exec-manifest-scope-');
const runRoot = join(base, 'elsewhere', 'abc12345');            // not under a `runs` folder
const store = join(base, 'store', 'proj-1');
const pipe = join(store, 'pipelines', '06-11-26-quieter-8c0801a5');
const ctx = { projectDir: join(runRoot, 'repos', 'proj-1'), runRoot, pipelineDir: pipe, pipelineId: '06-11-26-quieter-8c0801a5', nodeId: 'n_impl', executionId: 'x:n_impl:1' };
const SID = '0b6f2c1e-1111-4222-8333-944455556666';
const read = (file_path) => ({ name: 'Read', input: { file_path } });
const classify = (p) => {
  const w = createScopeWatch(ctx);
  w.observe({ type: 'tool', calls: [read(p)] });
  const r = w.result({ sessionId: SID });
  return { notable: r.notable.find((x) => x.path === p), expected: r.expected.find((x) => x.path === p) };
};

test('a file in this project\'s store is expected: own-store', () => {
  assert.equal(classify(join(store, 'memory', 'project', 'x.md')).expected?.why, 'own-store');
  assert.equal(classify(join(store, 'plans', 'older-plan-v3.md')).notable?.cross, undefined, 'another run\'s plan stays notable');
  assert.ok(classify(join(store, 'plans', 'older-plan-v3.md')).notable);
});

test('another run\'s pipeline folder stays cross; another project\'s store is plain notable', () => {
  const other = classify(join(store, 'pipelines', '06-11-26-other-11111111', 'plan.md'));
  assert.equal(other.notable?.cross, true);
  const sibling = classify(join(base, 'store', 'proj-2', 'plans', 'y.md'));
  assert.ok(sibling.notable && !sibling.notable.cross && !sibling.expected);
});

test('the runs folder follows WORCA_HOME, whatever the run root is', () => {
  const p = join(home, '.worca-cc', 'runs', 'other', 'f.txt');
  const r = classify(p);
  assert.equal(r.notable?.cross, true);
});

test("a settings-free spawn's manifest says so; any other manifest is unchanged", async () => {
  const { readFileSync } = await import('node:fs');
  const { writeExecManifest, EXEC_MANIFEST_FILE } = await import('../src/core/graph/exec-manifest.mjs');
  const dir = tmpDir('worca-exec-manifest-mode-');
  const mctx = { pipelineDir: dir, projectDir: dir, nodeId: 'n', executionId: 'x:n:1' };
  const lines = async (opts) => {
    await writeExecManifest(mctx, { opts, prompt: 'p', systemPrompt: 's' });
    const all = readFileSync(join(dir, EXEC_MANIFEST_FILE), 'utf8').trim().split('\n');
    return JSON.parse(all[all.length - 1]);
  };
  const plain = await lines({});
  assert.equal('noCheckoutSettings' in plain.settings, false);
  const free = await lines({ noCheckoutSettings: true, noSettingSources: true });
  assert.equal(free.settings.noCheckoutSettings, true);
  assert.notEqual(free.settings.worca, plain.settings.worca);
  assert.equal((await lines({ noCheckoutSettings: false })).settings.worca, plain.settings.worca);
});
