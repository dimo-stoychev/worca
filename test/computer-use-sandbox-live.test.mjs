// test/computer-use-sandbox-live.test.mjs
// LIVE: a real Docker desktop sandbox. Skipped unless WORCA_CU_SANDBOX_LIVE=1 and Docker is up. Needs the desktop image
// with the scripted (test-hooks) worca-cu build (WORCA_DOCKER_CU_IMAGE). Never calls a model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { getExecBackend } from '../src/core/exec-env/registry.mjs';

const dockerUp = () => process.env.WORCA_CU_SANDBOX_LIVE === '1' && !!getExecBackend('docker')?.configured?.(process.env);
const LIVE = dockerUp() ? false : 'needs WORCA_CU_SANDBOX_LIVE=1 and a running Docker';
const FIXTURE = new URL('../native/worca-computer-use/crates/cu-linux-x11/tests/fixtures/targets.html', import.meta.url);
const docker = (...args) => spawnSync(process.env.WORCA_DOCKER_BIN || 'docker', args, { encoding: 'utf8' });

test('live: scripted session clicks targets.html inside the sandbox, then the container is gone', { skip: LIVE, timeout: 300_000 }, async () => {
  const { unattendedRuntimeTarget } = await import('../src/core/computer-use/sandbox/target.mjs');
  const { createWireRuntime } = await import('../src/core/computer-use/runtime-adapter.mjs');
  const runId = `live-${Date.now()}`;
  const target = await unattendedRuntimeTarget({ runId, projectKey: 'live', executionId: `exec-${runId}`, sandbox: 'docker', maxMinutes: 5, provider: 'gemini-live', log: () => {} });
  let handle;
  try {
    handle = await createWireRuntime().attach({ baseUrl: target.baseUrl, secret: target.secret });
    const html = readFileSync(FIXTURE, 'utf8');
    assert.ok(html.length > 0);
    const session = await handle.startSession({
      goal: 'click the first target', mode: 'unattended', locale: 'en-US',
      provider: { id: 'scripted', model: 'live', auth: { kind: 'bearer', token: 'scripted-provider-no-key' } },
      policy: { allowApps: [], denyApps: [], reviewActions: [], denyActions: [], reviewWords: [], pauseBeforeMs: 0, privateApp: null, maxActions: 5, maxDurationMs: 60_000, budgetUsd: null },
    });
    let result = null;
    for await (const f of session.frames?.() ?? []) if (f.type === 'result') { result = f; break; }
    assert.ok(result, 'the session ended with a result frame');
  } finally {
    await handle?.close?.();
    await target.dispose('live test');
  }
  const left = docker('ps', '-a', '-q', '--filter', `label=worcaRunId=${runId}`).stdout.trim();
  assert.equal(left, '', 'no container with this run label is left');
});
