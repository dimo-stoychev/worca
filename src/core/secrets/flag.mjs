// src/core/secrets/flag.mjs — the one gate the secret vault's callers use. "The vault is on": the secretVault.enabled
// setting is on (the default) and Worca runs natively. "The vault is in use": on, or the home's vault file exists. Kept
// apart from files.mjs so the guardrail and Ask modules that take the secret file names do not import the settings chain.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { worcaHome } from '../projects.mjs';
import { readSettingsStrict, secretVaultSettingOn, settingsFile } from '../settings.mjs';
import { VAULT_FILE } from './files.mjs';
import { vaultUnavailableHere } from './place.mjs';
import { watchSettingsVaultFile } from './settings-resolver.mjs';

/**
 * Whether the vault is on here: the setting is on (read fresh on every call) and Worca runs natively. Gates sealing new
 * values and migration. In a container it is false: the egress sidecar holds the proxy login and the credential broker
 * the model keys, so nothing is sealed or moved (docs/secrets.md, "With the other setups").
 */
export function secretVaultEnabled() {
  return vaultUnavailableHere(process.env) === null && secretVaultSettingOn();
}

/** Whether `home` (default the Worca home) holds a vault file, natively. One existsSync, no store call; never throws. */
export function vaultFilePresent({ home } = {}) {
  if (vaultUnavailableHere(process.env)) return false;
  try {
    return existsSync(join(home ?? worcaHome(), VAULT_FILE));
  } catch {
    return false;
  }
}

/**
 * Whether the vault is in use for `home` (default the Worca home): it is on, or the home's vault file exists (a
 * migration left it, and the setting is off since). Reading, releasing, status, reset and export gate on this.
 * No store call; never throws (a home that cannot be resolved gives false).
 */
export function vaultInUse({ home } = {}) {
  if (vaultUnavailableHere(process.env)) return false;
  try {
    const h = home ?? worcaHome();
    return secretVaultEnabled() || vaultFilePresent({ home: h });
  } catch {
    return false;
  }
}

/**
 * For a process that skips the prime because `home` has no vault file yet: remember the file, so a key another process
 * vaults later is still read (the first read primes). No store call and nothing more loaded until then; never throws.
 */
export function watchForVault({ home, env } = {}) {
  if (vaultUnavailableHere(process.env)) return;
  try {
    const h = resolve(home ?? worcaHome());
    watchSettingsVaultFile(join(h, VAULT_FILE), () => {
      import('./settings-vault.mjs').then((m) => m.primeSettingsVault({ home: h, env })).catch(() => {});
    });
  } catch { /* no resolvable home: nothing to watch */ }
}

const NOTHING = () => ({ moved: { settings: 0, mcp: 0, plugin: 0, proxy: 0 }, left: 0, keys: [] });

export const START_TIMEOUT_LINE = '[worca] vault: the OS key store did not answer in time; Worca started without it and tries again at the next start';

/**
 * The vault's part of a server or CLI start, under ONE deadline (the store time limit plus 250 ms) over the store
 * selection, the prime, the lock wait, the checks and the moves. Not in use: `off`. On, with no vault file and no
 * secret in a config file: `done` without asking the OS store. Otherwise the settled prime, then the migration. At the
 * deadline the start goes on, the migration stops before its next put or swap and the next start retries:
 * `{ state: 'skipped', reason: 'timeout' }`, with no `code`. Never rejects.
 * @returns {Promise<object>}
 */
export async function startSecretVault({ reason = 'start', deployment, home, env = process.env, log } = {}) {
  try {
    if (!vaultInUse({ home })) {
      watchForVault({ home, env });
      return { state: 'off' };
    }
    const { storeTimeoutMs } = await import('./os-store.mjs');
    const abort = new AbortController();
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        try { (log ?? ((l) => console.warn(l)))(START_TIMEOUT_LINE); } catch { /* a broken logger never fails the start */ }
        resolve({ state: 'skipped', reason: 'timeout', ...NOTHING() });
      }, storeTimeoutMs(env) + 250);
    });
    const work = (async () => {
      if (secretVaultEnabled() && !vaultFilePresent({ home })) {
        const { secretCounts } = await import('./summary.mjs');
        if (!Object.values(secretCounts({ home }).files).some((n) => n > 0)) {
          watchForVault({ home, env });
          return { state: 'done', ...NOTHING() };
        }
      }
      if (abort.signal.aborted) return { state: 'skipped', reason: 'timeout', ...NOTHING() };
      // A vault left with the setting off is primed too, so its readers work and its dropped entries settle.
      const { primeSettingsVaultIfEnabled } = await import('../settings.mjs');
      await primeSettingsVaultIfEnabled({ home, env, settle: true });
      // A settings.json that does not parse reads as {}: a stored `enabled: false` cannot be seen, so nothing moves.
      if (existsSync(settingsFile()) && !readSettingsStrict()) return { state: 'skipped', reason: 'settings-unreadable', ...NOTHING() };
      return migrateSecretsIfEnabled({ reason, deployment, home, env, log, signal: abort.signal });
    })().catch(() => ({ state: 'failed', code: 'io', ...NOTHING() }));
    return await Promise.race([work, late]).finally(() => clearTimeout(timer));
  } catch {
    return { state: 'failed', code: 'io', ...NOTHING() };
  }
}

/**
 * The secret migration's gate (D2): with the vault off `{ state: 'off' }` and nothing more is loaded; with it on,
 * migrate.mjs's `migrateSecrets(opts)`. The only importer of migrate.mjs. Never rejects.
 * @returns {Promise<object>}
 */
export async function migrateSecretsIfEnabled(opts = {}) {
  if (!secretVaultEnabled()) return { state: 'off' };
  try {
    const { migrateSecrets } = await import('./migrate.mjs');
    return await migrateSecrets(opts);
  } catch {
    return { state: 'failed', code: 'io', moved: { settings: 0, mcp: 0, plugin: 0, proxy: 0 }, left: 0 };
  }
}
