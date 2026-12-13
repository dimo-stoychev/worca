// test/secrets-flag.test.mjs — the secret vault's one gate (secrets/flag.mjs): on, file present and in use over the
// setting, the vault file and a container; and the setting changes no written byte, mode, file name or deny rule.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';

const HOME = tmpDir('worca-secrets-flag-');
const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, ALLOW: process.env.WORCA_TEST_ALLOW_HOME_FALLBACK, FLAGS: process.env.WORCA_FLAGS, WH: process.env.WORCA_HOME, BOX: process.env.WORCA_BOX };
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
delete process.env.WORCA_FLAGS;
after(() => {
  for (const [k, v] of [['HOME', prev.HOME], ['USERPROFILE', prev.USERPROFILE], ['WORCA_TEST_ALLOW_HOME_FALLBACK', prev.ALLOW], ['WORCA_FLAGS', prev.FLAGS], ['WORCA_HOME', prev.WH], ['WORCA_BOX', prev.BOX]]) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  rmSync(HOME, { recursive: true, force: true });
});

const { secretVaultEnabled, vaultFilePresent, vaultInUse } = await import('../src/core/secrets/flag.mjs');
const { VAULT_FILE } = await import('../src/core/secrets/files.mjs');
const { writeSettingsKeys, settingsFile, setSecretVaultEnabled } = await import('../src/core/settings.mjs');
const { guardrailsToPermissionRules, GUARDRAIL_PRESETS } = await import('../src/core/guardrails.mjs');
const { ASK_DENY_RULES } = await import('../src/core/ask/deny-rules.mjs');
const { checkAskCommand } = await import('../src/core/ask/command-policy.mjs');

const setVault = async (on) => setSecretVaultEnabled(on);

test('on, file present and in use: the setting × the vault file × a container', async () => {
  const worca = tmpDir('worca-secrets-flag-home-');
  const rows = [];
  for (const enabled of [true, false]) {
    for (const file of [false, true]) {
      for (const container of [false, true]) {
        await setVault(enabled);
        rmSync(join(worca, VAULT_FILE), { force: true });
        if (file) writeFileSync(join(worca, VAULT_FILE), 'x');
        if (container) process.env.WORCA_BOX = 'hardened'; else delete process.env.WORCA_BOX;
        rows.push([enabled, file, container]);
        const at = JSON.stringify({ enabled, file, container });
        assert.equal(secretVaultEnabled(), enabled && !container, at);
        assert.equal(vaultFilePresent({ home: worca }), file && !container, at);
        assert.equal(vaultInUse({ home: worca }), !container && (enabled || file), at);
      }
    }
  }
  assert.equal(rows.length, 8);
  delete process.env.WORCA_BOX;
  await setVault(true);
  rmSync(worca, { recursive: true, force: true });
});

test('a Worca home that cannot be resolved: no vault file and not in use', () => {
  delete process.env.WORCA_HOME;
  delete process.env.WORCA_TEST_ALLOW_HOME_FALLBACK;
  try {
    assert.equal(vaultFilePresent(), false);
    assert.equal(vaultInUse(), false);
  } finally { process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1'; }
});

test('the setting changes no written byte, file mode, file name or deny rule', async () => {
  const snapshot = async (on) => {
    rmSync(join(HOME, '.worca-cc'), { recursive: true, force: true });
    mkdirSync(join(HOME, '.worca-cc'), { recursive: true });
    if (!on) await setVault(false);
    await writeSettingsKeys({ a: 1 });
    const file = settingsFile();
    const { secretVault: _s, ...rest } = JSON.parse(readFileSync(file, 'utf8'));
    return {
      rest,
      mode: process.platform === 'win32' ? null : statSync(file).mode & 0o777,
      names: readdirSync(join(HOME, '.worca-cc')).sort(),
      rules: guardrailsToPermissionRules(GUARDRAIL_PRESETS.normal),
      ask: [...ASK_DENY_RULES],
      cmd: checkAskCommand('secret-tool lookup service worca', { cwd: '/w/proj', home: join(HOME, '.worca-cc'), userHome: HOME }),
    };
  };
  const off = await snapshot(false);
  const on = await snapshot(true);
  assert.deepEqual(on, off);
  if (process.platform !== 'win32') assert.equal(off.mode, 0o600);
});
