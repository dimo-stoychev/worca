// test/secrets-owner-home.test.mjs — settings.json lives under the OS home, its vault references in ONE Worca home's
// vault. Another Worca home never writes a reference there, a root change cannot strand the keys, and a process that
// started before the first key was vaulted still reads it. In process over the file-backed OS-store fake.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileFakeOsStore, writeFakeState } from './helpers/os-store-fake.mjs';
import { secretFiles, seedLiterals } from './helpers/secret-literals.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const ROOT = tmpDir('worca-owner-home-');
const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_FLAGS', 'WORCA_TEST_OS_STORE'];
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
delete process.env.WORCA_FLAGS;
after(() => {
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5 });
});

const { sealSecrets, setWorcaRoot, getWorcaRoot, writeSettingsKeys, resolveProviderSecret, readSettings } = await import('../src/core/settings.mjs');
const { startSecretVault } = await import('../src/core/secrets/flag.mjs');
const { _resetSettingsVaultForTests } = await import('../src/core/secrets/settings-vault.mjs');
const { clearSettingsVaultReader } = await import('../src/core/secrets/settings-resolver.mjs');
const { isVaultRef, newVaultRef } = await import('../src/core/secrets/refs.mjs');
const { createVault } = await import('../src/core/secrets/vault.mjs');
const { osItemName } = await import('../src/core/secrets/os-store.mjs');

const FIELD = 'providers.openai.apiKey';
const KEY = 'sk-acme-owner-home-0001';
let n = 0;

function fresh() {
  const dir = mkdtempSync(join(ROOT, `c${++n}-`));
  const home = join(dir, 'home');
  mkdirSync(join(home, '.worca-cc'), { recursive: true });
  const state = join(dir, 'fake', 'state.json');
  writeFakeState(state, { state: 'available' });
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORCA_HOME: home, WORCA_TEST_OS_STORE: state });
  _resetSettingsVaultForTests();
  clearSettingsVaultReader();   // each case is a new process as far as the resolver goes
  return { dir, home };
}
const item = (value, extra = {}) => ({ value, current: '', field: FIELD, vaulted: true, allowRef: false, ...extra });
const stored = (c) => JSON.parse(readFileSync(join(c.home, '.worca-cc', 'settings.json'), 'utf8'));

test('a save from another Worca home keeps the value in settings.json, never a reference only that home opens', async () => {
  const c = fresh();
  process.env.WORCA_HOME = join(c.dir, 'other');
  const { values, recheck } = await sealSecrets([item(KEY)]);
  assert.deepEqual(values, [KEY]);
  // The plain write is allowed even while the owning install's references are in the file.
  recheck({ providers: { anthropic: { apiKey: newVaultRef() } } });
});

test('another Worca home refuses a pasted reference and a copied one', async () => {
  const c = fresh();
  process.env.WORCA_HOME = join(c.dir, 'other');
  const ref = newVaultRef();
  await assert.rejects(sealSecrets([item(ref)]), { code: 'VAULT_REF_REFUSED' });
  await assert.rejects(sealSecrets([item(ref, { allowRef: true })]), { code: 'VAULT_REF_REFUSED' });
  assert.deepEqual((await sealSecrets([item(ref, { current: ref })])).values, [ref], 'a masked echo stays');
});

test('the owning home still vaults', async () => {
  fresh();
  const { values } = await sealSecrets([item(KEY)]);
  assert.ok(isVaultRef(values[0]));
});

async function vaulted() {
  const c = fresh();
  delete process.env.WORCA_HOME;   // the owning home follows settings.root
  const { values } = await sealSecrets([item(KEY)]);
  await writeSettingsKeys({ providers: { openai: { apiKey: values[0] } } });
  return c;
}
const rootByHand = (c, root) => writeFileSync(join(c.home, '.worca-cc', 'settings.json'), JSON.stringify({ ...stored(c), root }));

test('a root change is refused while the current folder\'s vault holds a settings key, and leaves no folder behind', async () => {
  const c = await vaulted();
  await assert.rejects(setWorcaRoot(join(c.dir, 'moved')), (err) => {
    assert.equal(err.code, 'VAULT_ROOT_KEYS');
    assert.match(err.message, /worca secrets export/);
    return true;
  });
  assert.equal(getWorcaRoot(), '');
  assert.equal(existsSync(join(c.dir, 'moved', '.worca-cc')), false);
  await setWorcaRoot('');                       // no change of folder: allowed
  await setWorcaRoot(c.home);                   // the same folder spelled out: allowed
});

for (const [what, ownVault] of [['no vault', false], ['a vault of its own', true]]) {
  test(`setting the root back is allowed from a folder with ${what} that does not hold the keys`, async () => {
    const c = await vaulted();
    const wrong = join(c.dir, 'wrong');
    mkdirSync(join(wrong, '.worca-cc'), { recursive: true });
    if (ownVault) {
      const home = join(wrong, '.worca-cc');
      await createVault({ home, store: fileFakeOsStore(process.env.WORCA_TEST_OS_STORE, { item: osItemName(home) }) })
        .put({ store: 'mcp', field: 'f', value: 'x' });
    }
    rootByHand(c, wrong);
    await setWorcaRoot('');
    assert.equal(getWorcaRoot(), '');
  });
}

test('a root change is refused when the current folder\'s vault cannot be opened', async () => {
  const c = await vaulted();
  writeFakeState(process.env.WORCA_TEST_OS_STORE, { state: 'locked' });
  await assert.rejects(setWorcaRoot(join(c.dir, 'moved')), (err) => {
    assert.equal(err.code, 'VAULT_ROOT_KEYS');
    assert.match(err.message, /worca secrets status/);
    return true;
  });
});

test('a key sealed while the root changes is not written: its folder no longer owns settings.json', async () => {
  const c = fresh();
  delete process.env.WORCA_HOME;
  const { values, recheck } = await sealSecrets([item(KEY)]);
  assert.ok(isVaultRef(values[0]));
  recheck(readSettings());                      // the root unchanged: the write goes ahead
  await setWorcaRoot(join(c.dir, 'moved'));     // no reference in the file yet: allowed
  assert.throws(() => recheck(readSettings()), (err) => {
    assert.equal(err.code, 'VAULT_UNREACHABLE');
    assert.match(err.message, /root folder changed.*Save it again/);
    return true;
  });
});

test('a root change is allowed with no reference in settings.json', async () => {
  const c = fresh();
  await writeSettingsKeys({ providers: { openai: { apiKey: KEY } } });
  await setWorcaRoot(join(c.dir, 'moved'));
  assert.equal(getWorcaRoot(), join(c.dir, 'moved'));
});

test('another Worca home reads nothing for the owning home\'s references (the stated limit)', async () => {
  const c = fresh();
  const { values } = await sealSecrets([item(KEY)]);
  _resetSettingsVaultForTests();
  clearSettingsVaultReader();   // the other install is another process: it holds no key of this home
  process.env.WORCA_HOME = join(c.dir, 'other');
  await startSecretVault({ reason: 'cli', deployment: 'local', log: () => {} });
  assert.equal(resolveProviderSecret(values[0], process.env, FIELD), '');
});

for (const [what, enabled] of [['on', true], ['off', false]]) {
  test(`a process started on an empty home with the vault ${what} reads a key another process vaults later`, async () => {
    const c = fresh();
    if (!enabled) writeFileSync(join(c.home, '.worca-cc', 'settings.json'), JSON.stringify({ secretVault: { enabled: false } }));
    const started = await startSecretVault({ reason: 'cli', deployment: 'local', log: () => {} });
    assert.equal(started.state, enabled ? 'done' : 'off');
    const script = `const s = await import('./src/core/settings.mjs');
      await s.setSecretVaultEnabled(true);
      const { values } = await s.sealSecrets([${JSON.stringify(item(KEY))}]);
      await s.writeSettingsKeys({ providers: { openai: { apiKey: values[0] } } });`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: REPO, env: process.env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
    const ref = stored(c).providers.openai.apiKey;
    assert.ok(isVaultRef(ref), r.stderr);
    let got = '';
    for (let i = 0; i < 100 && !got; i++) {
      got = resolveProviderSecret(ref, process.env, FIELD);
      if (!got) await new Promise((res) => setTimeout(res, 20));
    }
    assert.equal(got, KEY);
  });
}

test('a settings.json that does not parse moves nothing at start (a stored off cannot be seen in it)', async () => {
  const c = fresh();
  const worca = join(c.home, '.worca-cc');
  seedLiterals({ home: c.home, worca });
  const files = secretFiles(c.home, worca);
  writeFileSync(files.settings, '{ "secretVault": { "enabled": false }, ');
  const login = readFileSync(files.proxy, 'utf8');
  const r = await startSecretVault({ reason: 'cli', deployment: 'local', log: () => {} });
  assert.deepEqual([r.state, r.reason], ['skipped', 'settings-unreadable']);
  assert.equal(readFileSync(files.proxy, 'utf8'), login);
});
