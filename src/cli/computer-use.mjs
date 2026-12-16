// src/cli/computer-use.mjs — `worca computer-use install|status`: fetch the pinned @worca/computer-use-darwin-* package
// into <worcaHome>/computer-use/<package>/, checking its integrity against runtime-bin-manifest.json first.
import { createHash } from 'node:crypto';
import { mkdir, rm, writeFile, rename, readFile, readdir } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { COMPUTER_USE_RUNTIME, installDir, resolveComputerUseRuntimeBin } from '../core/computer-use/runtime-bin.mjs';

const HELP = `worca computer-use <cmd>
  install    Download the pinned computer-use runtime into ~/.worca-cc/computer-use/ and check its integrity.
  status     Show whether the runtime is found, and where.`;

const REGISTRY = 'https://registry.npmjs.org';

export const loadManifest = async () => JSON.parse(await readFile(new URL('../core/computer-use/runtime-bin-manifest.json', import.meta.url), 'utf8'));

/** True when `bytes` match an npm `sha512-<base64>` integrity string. */
export const integrityMatches = (bytes, integrity) => {
  const m = /^sha512-(.+)$/.exec(String(integrity));
  return !!m && createHash('sha512').update(bytes).digest('base64') === m[1];
};

async function defaultFetchTarball(name, version) {
  const res = await fetch(`${REGISTRY}/${name.replace('/', '%2f')}/${version}`);
  if (!res.ok) throw new Error(`the registry has no ${name}@${version} (HTTP ${res.status})`);
  const url = (await res.json())?.dist?.tarball;
  if (typeof url !== 'string' || !url.startsWith(`${REGISTRY}/`)) throw new Error('the registry gave no usable tarball address');
  const tar = await fetch(url);
  if (!tar.ok) throw new Error(`the download failed (HTTP ${tar.status})`);
  return Buffer.from(await tar.arrayBuffer());
}

function defaultExtract(bytes, dest) {
  const r = spawnSync('tar', ['-xzf', '-', '--strip-components=1', '-C', dest], { input: bytes });
  if (r.status !== 0) throw new Error('could not unpack the package');
}

/** True when a process with this pid exists (EPERM still means it exists). */
const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

export async function cmdComputerUse(argv, {
  out = (s) => process.stdout.write(`${s}\n`), fail = (m) => { throw new Error(m); },
  platform = process.platform, arch = process.arch, manifest = loadManifest, fetchTarball = defaultFetchTarball, extract = defaultExtract,
  root = installDir,
} = {}) {
  const sub = argv[0];
  if (!sub || sub === 'help' || argv.includes('--help')) { out(HELP); return 0; }
  if (sub === 'status') {
    const r = await resolveComputerUseRuntimeBin({ platform, arch });
    out(r.ok ? `${COMPUTER_USE_RUNTIME.label}: ${r.bin} (${r.source}${r.version ? ` ${r.version}` : ''})` : `${COMPUTER_USE_RUNTIME.label}: ${r.hint}`);
    return r.ok ? 0 : 1;
  }
  if (sub !== 'install') { out(HELP); return 2; }
  const name = COMPUTER_USE_RUNTIME.packages[`${platform}-${arch}`];
  if (!name) return fail('Computer use runs on macOS for now.');
  const m = await manifest();
  const integrity = m.integrity?.[name];
  if (!integrity || !String(integrity).startsWith('sha512-')) return fail(`No release of ${name} is pinned yet, so there is nothing safe to install.`);
  let bytes;
  try { bytes = await fetchTarball(name, m.version); } catch (e) { return fail(`Could not download ${name}@${m.version}: ${e.message}`); }
  if (!integrityMatches(bytes, integrity)) return fail(`${name}@${m.version} does not match its pinned integrity; nothing was installed.`);
  const dest = join(root(), ...name.split('/'));
  const staging = `${dest}.tmp-${process.pid}`;
  const previous = `${dest}.old-${process.pid}`;
  try {
    // Folders a crashed earlier run left beside the install.
    // A folder whose owner process is still alive belongs to a running install: leave it.
    const stale = (await readdir(dirname(dest)).catch(() => [])).filter((f) => {
      const m = new RegExp(`^${basename(dest).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(?:old|tmp)-(\\d+)$`).exec(f);
      return !!m && !pidAlive(Number(m[1]));
    });
    await Promise.all(stale.map((f) => rm(join(dirname(dest), f), { recursive: true, force: true })));
    await mkdir(staging, { recursive: true });
    await extract(bytes, staging);
    await mkdir(dirname(dest), { recursive: true });
    // Keep the working install until the new one is in place.
    try { await rename(dest, previous); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    try {
      await rename(staging, dest);
      await writeFile(join(dest, '.worca-installed'), `${m.version}\n`);
    } catch (e) {
      await rm(dest, { recursive: true, force: true });
      await rename(previous, dest).catch(() => {});
      throw e;
    }
    await rm(previous, { recursive: true, force: true });
  } catch (e) {
    await rm(staging, { recursive: true, force: true });
    return fail(`Could not install ${name}@${m.version}: ${e.message}`);
  }
  out(`Installed ${COMPUTER_USE_RUNTIME.label} ${m.version} into ${dest}`);
  return 0;
}
