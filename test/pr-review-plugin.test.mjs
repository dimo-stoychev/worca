// test/pr-review-plugin.test.mjs — the shipped pr-review plugin lints and its gate case runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { validatePluginDir } from '../src/core/plugin-manifest.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN = resolve(ROOT, 'plugins', 'pr-review');

test('plugin: validatePluginDir reports no errors', () => {
  const v = validatePluginDir(PLUGIN);
  const errors = v.problems.filter((p) => p.level === 'error');
  const warnings = v.problems.filter((p) => p.level !== 'error').map((p) => p.message);
  assert.deepEqual(errors, [], `warnings: ${warnings.join(' | ')}`);
  assert.deepEqual(warnings, [], 'a warning must be recorded in DEVIATIONS.md');
});

test('plugin: worca plugin validate --run-cases passes the shipped gate case', { timeout: 120000 }, () => {
  const home = tmpDir('prplugin-home-');
  const r = spawnSync(process.execPath, ['src/cli/worca-cc.mjs', 'plugin', 'validate', './plugins/pr-review', '--run-cases'], {
    cwd: ROOT, encoding: 'utf8',
    env: { ...process.env, WORCA_HOME: home, HOME: home, NO_COLOR: '1', FORCE_COLOR: '0' },
  });
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /✓ prReviewGate\/not-a-checkout/);
  assert.match(r.stdout, /✓ prReviewReplyGate\/no-thread/);
  assert.match(r.stdout, /✓ prReviewReplyAssemble\/missing-reply-verdict/);
  assert.match(r.stdout, /✓ prReviewAssemble\/missing-challenge-verdict/);
  assert.match(r.stdout, /✓ prReviewHold\/link-from-the-pull-request\tblocking/);
  assert.match(r.stdout, /✓ prReviewHold\/link-on-the-base-branch\tclean/);
  assert.match(r.stdout, /6 passed, 0 failed/);
});

test('plugin: linked into a temp home, the gate registers and the workflow imports as wfp_pr-review_default', async () => {
  const home = tmpDir('prplugin-link-');
  const saved = process.env.WORCA_HOME;
  process.env.WORCA_HOME = home;
  try {
    const { linkPlugin } = await import('../src/core/plugin-store.mjs');
    const { loadScriptRegistry } = await import('../src/core/script-registry.mjs');
    const { loadAgentRegistry } = await import('../src/core/agent-registry.mjs');
    const { importPluginWorkflows } = await import('../src/core/plugin-workflows.mjs');
    await linkPlugin('pr-review', PLUGIN);
    const gate = loadScriptRegistry().prReviewGate;
    assert.ok(gate, 'prReviewGate is registered');
    assert.equal(gate.origin, 'plugin:pr-review');
    for (const key of ['prReviewReplyGate', 'prReviewReplyAssemble', 'prReviewAssemble']) {
      assert.equal(loadScriptRegistry()[key]?.origin, 'plugin:pr-review', key);
    }
    assert.ok(loadAgentRegistry().prReviewReply, 'prReviewReply is registered');
    const r = await importPluginWorkflows('pr-review', PLUGIN);
    assert.deepEqual(r.skipped, []);
    assert.ok(r.imported.includes('wfp_pr-review_default'), `imported: ${r.imported.join(', ')}`);
    assert.ok(r.imported.includes('wfp_pr-review_reply'), `imported: ${r.imported.join(', ')}`);
  } finally {
    if (saved === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = saved;
  }
});

test('plugin: the manifest names pr-review 0.1.0 and the marketplace lists it', () => {
  const m = JSON.parse(readFileSync(resolve(PLUGIN, 'worca-cc-plugin.json'), 'utf8'));
  assert.equal(m.name, 'pr-review');
  assert.equal(m.version, '0.1.0');
  const market = JSON.parse(readFileSync(resolve(ROOT, 'worca-cc-marketplace.json'), 'utf8'));
  assert.ok(market.plugins.includes('plugins/pr-review'));
});

test('plugin: every script and agent sidecar key starts with prReview', () => {
  for (const dir of ['scripts', 'agents']) {
    const base = resolve(PLUGIN, dir);
    if (!existsSync(base)) continue;
    for (const f of readdirSync(base).filter((n) => n.endsWith('.meta.json'))) {
      const { key } = JSON.parse(readFileSync(resolve(base, f), 'utf8'));
      assert.ok(key.startsWith('prReview'), `${dir}/${f}: ${key}`);
    }
  }
});

test('plugin: no security.md, core.md or core-contributors.txt is shipped', () => {
  for (const n of ['security.md', 'core.md', 'core-contributors.txt']) {
    assert.equal(existsSync(resolve(PLUGIN, 'criteria', n)) || existsSync(resolve(PLUGIN, n)), false, n);
  }
});
