import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installedRuntimeBin } from '../src/core/computer-use/install.mjs';

test('installedRuntimeBin returns the installed binary, or null when absent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cu-inst-'));
  try {
    const bin = join(dir, 'worca-cu');
    writeFileSync(bin, '#!/bin/sh\n');
    chmodSync(bin, 0o755);
    const base = { env: {}, platform: 'darwin', arch: 'arm64' };
    assert.equal(await installedRuntimeBin({ ...base, resolvePackage: async () => ({ dir, version: '1.0.0' }), binPath: bin }), bin);
    assert.equal(await installedRuntimeBin({ ...base, resolvePackage: async () => null }), null);
    assert.equal(await installedRuntimeBin({ ...base, platform: 'linux' }), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
