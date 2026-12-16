// src/core/computer-use/halt.mjs
// The Computer use kill switch. The latch is a file, <worca home>/computer-use/HALT, so every process
// (server, runs, a second terminal) sees it; settings.computerUse.halted/haltedAt/haltedBy record who and when.
// isHalted() reads the file fresh on every call: it is the only authority.
import { mkdirSync, writeFileSync, rmSync, existsSync, watch } from 'node:fs';
import { join, dirname } from 'node:path';
import { worcaHome } from '../projects.mjs';
import { computerUseSettings, setComputerUse } from '../settings.mjs';

const POLL_MS = 1000;

/** The latch file. Resolved on every call: the home can move. */
export const haltFile = () => join(worcaHome(), 'computer-use', 'HALT');

export function isHalted() {
  return existsSync(haltFile());
}

async function record(patch) {
  const cur = computerUseSettings();
  await setComputerUse({ ...cur, ...patch });
}

/** Latch the halt for every process, then record who and when in settings. */
export async function haltAll({ by = null } = {}) {
  const file = haltFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${new Date().toISOString()}\n`);   // the latch first: the record may fail, the stop may not
  await record({ halted: true, haltedAt: new Date().toISOString(), haltedBy: by });
}

/** Remove the latch and the record. */
export async function clearHalt({ by = null } = {}) {
  rmSync(haltFile(), { force: true });
  await record({ halted: false, haltedAt: null, haltedBy: null });
}

/**
 * Call `cb()` once each time the latch appears. fs.watch on the folder is the fast path; a 1 s stat is the
 * fallback (a network folder, a missed event) so a halt written by another process is seen too.
 * @returns {() => void} unsubscribe
 */
export function onHalt(cb) {
  const file = haltFile();
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  let was = isHalted();
  const check = () => {
    const now = isHalted();
    if (now && !was) { was = true; try { cb(); } catch { /* a listener never breaks the latch */ } }
    else if (!now) was = false;
  };
  let watcher = null;
  try { watcher = watch(dir, check); watcher.on('error', () => {}); } catch { /* the poll covers it */ }
  const timer = setInterval(check, POLL_MS);
  timer.unref?.();
  return () => { clearInterval(timer); try { watcher?.close(); } catch { /* already closed */ } };
}
