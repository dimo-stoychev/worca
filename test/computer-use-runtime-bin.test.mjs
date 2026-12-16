import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  COMPUTER_USE_RUNTIME, resolveComputerUseRuntimeBin, runtimeInfo, requestRuntimePermission,
} from '../src/core/computer-use/runtime-bin.mjs';
import { fakeCuRuntimeBin } from './helpers/fake-cu-runtime.mjs';

const dir = () => mkdtempSync(join(tmpdir(), 'cu-bin-'));
const exe = (d, name = 'worca-cu') => { const p = join(d, name); writeFileSync(p, '#!/bin/sh\n'); chmodSync(p, 0o755); return p; };
const NOT_INSTALLED = 'The computer-use runtime is not installed. Run `worca computer-use install`, or set WORCA_CU_RUNTIME_BIN to WorcaComputerUse.app/Contents/MacOS/worca-cu.';

test('resolve: env override wins', async () => {
  const bin = exe(dir());
  const r = await resolveComputerUseRuntimeBin({ env: { WORCA_CU_RUNTIME_BIN: bin }, platform: 'linux', arch: 'x64', resolvePackage: () => { throw new Error('no'); } });
  assert.deepEqual(r, { ok: true, bin, source: 'env', version: null });
});

test('resolve: darwin-arm64 package', async () => {
  const root = dir();
  const bin = exe(root);
  const seen = [];
  const r = await resolveComputerUseRuntimeBin({ env: {}, platform: 'darwin', arch: 'arm64', resolvePackage: (name) => { seen.push(name); return { dir: root, version: '1.2.3' }; }, binPath: bin });
  assert.deepEqual(seen, ['@worca/computer-use-darwin-arm64']);
  assert.equal(r.ok, true); assert.equal(r.source, 'installed'); assert.equal(r.version, '1.2.3');
});

test('resolve: darwin-x64 package', async () => {
  const root = dir();
  const bin = join(root, ...COMPUTER_USE_RUNTIME.binInPackage.split('/'));
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(bin, '..'), { recursive: true });
  exe(join(bin, '..'));
  const seen = [];
  const r = await resolveComputerUseRuntimeBin({ env: {}, platform: 'darwin', arch: 'x64', resolvePackage: (name) => { seen.push(name); return { dir: root, version: '2.0.0' }; } });
  assert.deepEqual(seen, ['@worca/computer-use-darwin-x64']);
  assert.deepEqual(r, { ok: true, bin, source: 'installed', version: '2.0.0' });
});

test('resolve: linux and win32 unsupported', async () => {
  for (const platform of ['linux', 'win32']) {
    const r = await resolveComputerUseRuntimeBin({ env: {}, platform, arch: 'x64', resolvePackage: () => null });
    assert.deepEqual(r, { ok: false, reason: 'unsupported-platform', hint: 'Computer use runs on macOS for now.' });
  }
});

test('resolve: not installed hint text', async () => {
  const r = await resolveComputerUseRuntimeBin({ env: {}, platform: 'darwin', arch: 'arm64', resolvePackage: () => null });
  assert.deepEqual(r, { ok: false, reason: 'not-installed', hint: NOT_INSTALLED });
});

test('resolve: not executable', async () => {
  const d = dir();
  const p = join(d, 'plain'); writeFileSync(p, 'x'); chmodSync(p, 0o644);
  const r = await resolveComputerUseRuntimeBin({ env: { WORCA_CU_RUNTIME_BIN: p }, platform: 'darwin', arch: 'arm64' });
  assert.deepEqual(r, { ok: false, reason: 'not-executable', hint: 'WORCA_CU_RUNTIME_BIN points at a file Worca cannot run.' });
});

test('runtimeInfo: valid info from fake runtime', async () => {
  const r = await runtimeInfo({ bin: fakeCuRuntimeBin(dir()) });
  assert.equal(r.ok, true);
  assert.equal(r.info.platform, 'macos');
});

test('runtimeInfo: invalid stdout is protocol failure', async () => {
  const r = await runtimeInfo({ bin: fakeCuRuntimeBin(dir(), { infoStdout: 'garbage' }) });
  assert.equal(r.ok, false); assert.equal(r.reason, 'protocol'); assert.ok(r.hint);
});

test('runtimeInfo: timeout', async () => {
  const r = await runtimeInfo({ bin: fakeCuRuntimeBin(dir(), { infoHang: true }), timeoutMs: 300 });
  assert.equal(r.ok, false); assert.equal(r.reason, 'timeout');
});

test('requestRuntimePermission: unknown permission rejected without spawn', async () => {
  let spawned = 0;
  await assert.rejects(requestRuntimePermission({ bin: '/x', permission: 'camera', spawn: () => { spawned++; } }), /unknown permission/);
  assert.equal(spawned, 0);
});

test('requestRuntimePermission: passes result through', async () => {
  const r = await requestRuntimePermission({ bin: fakeCuRuntimeBin(dir()), permission: 'accessibility' });
  assert.deepEqual(r, { permission: 'accessibility', state: 'denied', openedSettings: true, restartNeeded: true });
});
