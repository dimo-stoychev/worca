import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cmdComputerUse, integrityMatches } from '../src/cli/computer-use.mjs';

const NAME = '@worca/computer-use-darwin-arm64';
const bytes = Buffer.from('tarball');
const good = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

async function run(over = {}) {
  const home = await mkdtemp(join(tmpdir(), 'cu-install-'));
  const lines = [];
  const errors = [];
  const code = await cmdComputerUse(['install'], {
    out: (s) => lines.push(s), fail: (m) => { errors.push(m); return 1; },
    platform: 'darwin', arch: 'arm64', root: () => home,
    manifest: async () => ({ version: '1.0.0', integrity: { [NAME]: good } }),
    fetchTarball: async () => bytes,
    extract: async (_b, dest) => writeFile(join(dest, 'worca-cu'), 'bin'),
    ...over,
  });
  return { home, lines, errors, code, dest: join(home, '@worca', 'computer-use-darwin-arm64') };
}

test('integrityMatches checks the sha512', () => {
  assert.equal(integrityMatches(bytes, good), true);
  assert.equal(integrityMatches(Buffer.from('x'), good), false);
});

test('install: a matching package is unpacked and marked', async () => {
  const r = await run();
  assert.equal(r.code, 0);
  assert.equal(await readFile(join(r.dest, 'worca-cu'), 'utf8'), 'bin');
  assert.equal((await readFile(join(r.dest, '.worca-installed'), 'utf8')).trim(), '1.0.0');
});

test('install: a placeholder or wrong integrity installs nothing', async () => {
  for (const integrity of ['PLACEHOLDER', 'sha512-AAAA']) {
    const r = await run({ manifest: async () => ({ version: '1.0.0', integrity: { [NAME]: integrity } }) });
    assert.equal(r.errors.length, 1);
    assert.deepEqual(await readdir(r.home), []);
  }
});

test('install: a failed extract keeps the old install and leaves no staging folder', async () => {
  const r = await run();
  const again = await cmdComputerUse(['install'], {
    out: () => {}, fail: (m) => { r.errors.push(m); return 1; },
    platform: 'darwin', arch: 'arm64', root: () => r.home,
    manifest: async () => ({ version: '2.0.0', integrity: { [NAME]: good } }),
    fetchTarball: async () => bytes,
    extract: async () => { throw new Error('boom'); },
  });
  assert.equal(again, 1);
  assert.equal((await readFile(join(r.dest, '.worca-installed'), 'utf8')).trim(), '1.0.0');
  assert.deepEqual((await readdir(join(r.home, '@worca'))).sort(), ['computer-use-darwin-arm64']);
});

test('install: non-macOS is refused', async () => {
  const r = await run({ platform: 'linux', arch: 'x64' });
  assert.equal(r.errors.length, 1);
});

test('install: a failure after the swap restores the old install, and stale folders are cleared', async () => {
  const r = await run();
  await mkdir(`${r.dest}.old-99999999`, { recursive: true });
  await mkdir(`${r.dest}.tmp-99999998`, { recursive: true });
  const again = await cmdComputerUse(['install'], {
    out: () => {}, fail: (m) => { r.errors.push(m); return 1; },
    platform: 'darwin', arch: 'arm64', root: () => r.home,
    manifest: async () => ({ version: '2.0.0', integrity: { [NAME]: good } }),
    fetchTarball: async () => bytes,
    // A folder where the marker file goes makes the post-swap write fail.
    extract: async (_b, dest) => mkdir(join(dest, '.worca-installed')),
  });
  assert.equal(again, 1);
  assert.equal((await readFile(join(r.dest, '.worca-installed'), 'utf8')).trim(), '1.0.0');
  assert.deepEqual(await readdir(join(r.home, '@worca')), ['computer-use-darwin-arm64']);
});

test('install: a folder owned by a live process is not swept', async () => {
  const r = await run();
  const live = `${r.dest}.old-${process.ppid}`;
  await mkdir(live, { recursive: true });
  const again = await cmdComputerUse(['install'], {
    out: () => {}, fail: (m) => { r.errors.push(m); return 1; },
    platform: 'darwin', arch: 'arm64', root: () => r.home,
    manifest: async () => ({ version: '2.0.0', integrity: { [NAME]: good } }),
    fetchTarball: async () => bytes,
    extract: async (_b, dest) => writeFile(join(dest, 'worca-cu'), 'bin'),
  });
  assert.equal(again, 0);
  assert.ok((await readdir(join(r.home, '@worca'))).includes(`computer-use-darwin-arm64.old-${process.ppid}`));
});
