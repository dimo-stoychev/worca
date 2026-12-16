// src/core/computer-use/runtime-bin.mjs — find the computer-use runtime binary and ask it two things (`info`,
// `permissions request`). It never launches the runtime for a session: createWireRuntime().launch({binPath}) does that.
import { access, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { worcaHome } from '../projects.mjs';
import { PERMISSIONS, isValidInfo } from '../../shared/computer-use/protocol.mjs';

export const COMPUTER_USE_RUNTIME = Object.freeze({
  id: 'computer-use',
  label: 'Worca computer-use runtime',
  envVar: 'WORCA_CU_RUNTIME_BIN',
  packages: Object.freeze({ 'darwin-arm64': '@worca/computer-use-darwin-arm64', 'darwin-x64': '@worca/computer-use-darwin-x64' }),
  binInPackage: 'WorcaComputerUse.app/Contents/MacOS/worca-cu',
});

const HINTS = Object.freeze({
  'unsupported-platform': 'Computer use runs on macOS for now.',
  'not-installed': 'The computer-use runtime is not installed. Run `worca computer-use install`, or set WORCA_CU_RUNTIME_BIN to WorcaComputerUse.app/Contents/MacOS/worca-cu.',
  'not-executable': 'WORCA_CU_RUNTIME_BIN points at a file Worca cannot run.',
});

/** Where `worca computer-use install` puts packages: <worcaHome>/computer-use/<package name>/. */
export const installDir = () => join(worcaHome(), 'computer-use');

/** Default package lookup: the installed package folder and its version, or null. */
export async function resolveInstalledPackage(name) {
  const dir = join(installDir(), ...name.split('/'));
  try {
    const pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    return { dir, version: typeof pkg.version === 'string' ? pkg.version : null };
  } catch { return null; }
}

const canRun = (p) => access(p, constants.X_OK).then(() => true, () => false);

/**
 * @returns {Promise<{ok: true, bin: string, source: 'env'|'installed', version: string|null}
 *   | {ok: false, reason: 'unsupported-platform'|'not-installed'|'not-executable', hint: string}>}
 */
export async function resolveComputerUseRuntimeBin({ env = process.env, platform = process.platform, arch = process.arch, resolvePackage = resolveInstalledPackage, binPath } = {}) {
  const fail = (reason) => ({ ok: false, reason, hint: HINTS[reason] });
  const override = env[COMPUTER_USE_RUNTIME.envVar];
  if (override && override.trim()) {
    return (await canRun(override)) ? { ok: true, bin: override, source: 'env', version: null } : fail('not-executable');
  }
  const name = COMPUTER_USE_RUNTIME.packages[`${platform}-${arch}`];
  if (!name) return fail('unsupported-platform');
  const pkg = await resolvePackage(name);
  if (!pkg) return fail('not-installed');
  const bin = binPath ?? join(pkg.dir, ...COMPUTER_USE_RUNTIME.binInPackage.split('/'));
  if (!(await canRun(bin))) return fail('not-installed');
  return { ok: true, bin, source: 'installed', version: pkg.version ?? null };
}

function scrubbedEnv() {
  const env = {};
  for (const k of ['PATH', 'HOME', 'TMPDIR', 'LANG']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

// Run `<bin> <args>`, collect stdout (capped), resolve {ok, stdout} or {ok:false, reason}.
function runOnce({ bin, args, timeoutMs, spawn }) {
  return new Promise((resolve) => {
    let child;
    let out = '';
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; clearTimeout(timer); resolve(v); };
    const timer = setTimeout(() => { try { child?.kill('SIGKILL'); } catch { /* already gone */ } done({ ok: false, reason: 'timeout' }); }, timeoutMs);
    try {
      child = spawn(bin, args, { env: scrubbedEnv(), stdio: ['ignore', 'pipe', 'ignore'] });
    } catch { return done({ ok: false, reason: 'spawn' }); }
    child.on('error', () => done({ ok: false, reason: 'spawn' }));
    child.stdout.on('data', (d) => { if (out.length < 65536) out += d; });
    child.on('close', (code) => done(code === 0 ? { ok: true, stdout: out } : { ok: false, reason: 'protocol', exit: code }));
  });
}

const RUN_HINTS = Object.freeze({
  timeout: 'The computer-use runtime did not answer in time.',
  spawn: 'Worca could not start the computer-use runtime.',
  protocol: 'The computer-use runtime gave an answer Worca does not understand. Reinstall it with `worca computer-use install`.',
});

/** @returns {Promise<{ok: true, info: object} | {ok: false, reason: 'timeout'|'spawn'|'protocol', hint: string}>} */
export async function runtimeInfo({ bin, timeoutMs = 2000, spawn = nodeSpawn }) {
  const r = await runOnce({ bin, args: ['info', '--json'], timeoutMs, spawn });
  if (!r.ok) return { ok: false, reason: r.reason, hint: RUN_HINTS[r.reason] };
  let info;
  try { info = JSON.parse(r.stdout); } catch { info = undefined; }
  if (!isValidInfo(info)) return { ok: false, reason: 'protocol', hint: RUN_HINTS.protocol };
  return { ok: true, info };
}

/** Ask the runtime to request a macOS permission. Rejects (without spawning) on an unknown permission or a bad answer. */
export async function requestRuntimePermission({ bin, permission, timeoutMs = 30000, spawn = nodeSpawn }) {
  if (!PERMISSIONS.includes(permission)) throw new Error(`unknown permission: ${String(permission).slice(0, 50)}`);
  const r = await runOnce({ bin, args: ['permissions', 'request', permission], timeoutMs, spawn });
  if (!r.ok) throw new Error(RUN_HINTS[r.reason]);
  let res;
  try { res = JSON.parse(r.stdout); } catch { res = null; }
  if (!res || res.permission !== permission || typeof res.state !== 'string' || typeof res.openedSettings !== 'boolean') throw new Error(RUN_HINTS.protocol);
  return res;
}
