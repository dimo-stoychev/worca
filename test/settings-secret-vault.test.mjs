// test/settings-secret-vault.test.mjs — the secretVault.enabled setting (docs/secrets.md), graduated from the
// secretVault flag.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdirSync, readFileSync, rmSync, statSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { secretVaultSettingOn, setSecretVaultEnabled, migrateLegacySecretVaultFlag, migrateSecretVaultFlag,
  settingsFile, readSettings, SETTINGS_POST_KEYS } from '../src/core/settings.mjs';
import { tmpDir } from './helpers/tmp.mjs';

let home; const prev = {};
before(() => {
  home = tmpDir('worca-secretvault-setting-');
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_FLAGS']) prev[k] = process.env[k];
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORCA_TEST_ALLOW_HOME_FALLBACK: '1' });
  delete process.env.WORCA_FLAGS;
  mkdirSync(join(home, '.worca-cc'), { recursive: true });
});
after(() => {
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(home, { recursive: true, force: true });
});

const write = (s) => writeFileSync(settingsFile(), JSON.stringify(s));
const read = () => JSON.parse(readFileSync(settingsFile(), 'utf8'));

test('on by default; only false is stored; turning on removes the key and an empty object', async () => {
  write({});
  assert.equal(secretVaultSettingOn(), true);
  assert.deepEqual(await setSecretVaultEnabled(false), { secretVaultEnabled: false });
  assert.deepEqual(read(), { secretVault: { enabled: false } });
  assert.equal(secretVaultSettingOn(), false);
  assert.deepEqual(await setSecretVaultEnabled(true), { secretVaultEnabled: true });
  assert.deepEqual(read(), {});
  write({ theme: 'dark', secretVault: { enabled: false, other: 1 } });
  await setSecretVaultEnabled(true);
  assert.deepEqual(read(), { theme: 'dark', secretVault: { other: 1 } });
});

test('not a POST /api/settings key', () => {
  assert.ok(!SETTINGS_POST_KEYS.includes('secretVault'));
});

test('a boolean only', async () => {
  write({});
  for (const bad of [null, undefined, 'false', 0, {}]) {
    await assert.rejects(setSecretVaultEnabled(bad), /secretVault\.enabled must be true or false/);
  }
  assert.deepEqual(read(), {});
});

test('turning on also clears a leftover old false, so it cannot answer again', async () => {
  write({ flags: { secretVault: false, smartRunNaming: true } });
  assert.equal(secretVaultSettingOn(), false);
  await setSecretVaultEnabled(true);
  assert.deepEqual(read(), { flags: { smartRunNaming: true } });
  assert.equal(secretVaultSettingOn(), true);
});

test('the old flag: false becomes enabled false, true just goes; other flags stay; a second run writes nothing', async () => {
  write({ flags: { secretVault: false, smartRunNaming: true } });
  assert.equal(await migrateSecretVaultFlag(), true);
  assert.deepEqual(read(), { flags: { smartRunNaming: true }, secretVault: { enabled: false } });
  const mtime = statSync(settingsFile()).mtimeMs;
  assert.equal(await migrateSecretVaultFlag(), false);
  assert.equal(statSync(settingsFile()).mtimeMs, mtime);
  assert.deepEqual(migrateLegacySecretVaultFlag({ flags: { secretVault: true } }), { changed: true, settings: {} });
  assert.deepEqual(migrateLegacySecretVaultFlag({ theme: 'dark' }), { changed: false, settings: { theme: 'dark' } });
});

test('a stored setting wins over a leftover flag; the reader honours the old value while unset', () => {
  assert.deepEqual(migrateLegacySecretVaultFlag({ flags: { secretVault: false }, secretVault: { enabled: true } }).settings, { secretVault: { enabled: true } });
  assert.equal(secretVaultSettingOn({ flags: { secretVault: false } }), false);
  assert.equal(secretVaultSettingOn({ flags: { secretVault: true } }), true);
  assert.equal(secretVaultSettingOn({ flags: { secretVault: false }, secretVault: { enabled: true } }), true);
  assert.equal(secretVaultSettingOn({ secretVault: { enabled: false } }), false);
  assert.equal(secretVaultSettingOn({}), true);
});

test('WORCA_FLAGS is not read for it', () => {
  write({});
  process.env.WORCA_FLAGS = '-secretVault';
  assert.equal(secretVaultSettingOn(), true);
  delete process.env.WORCA_FLAGS;
});

test('a home that cannot be written still reads the old value', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  write({ flags: { secretVault: false } });
  chmodSync(join(home, '.worca-cc'), 0o500);
  try {
    assert.equal(await migrateSecretVaultFlag(), false);
    assert.equal(secretVaultSettingOn(), false);
    assert.deepEqual(readSettings().flags, { secretVault: false });
  } finally { chmodSync(join(home, '.worca-cc'), 0o700); }
});
