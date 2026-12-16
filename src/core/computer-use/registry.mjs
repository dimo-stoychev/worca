// src/core/computer-use/registry.mjs
// The live computer-use sessions of this process, so "Stop all" can kill every runtime at once.
const live = new Map();

/** @returns {Map<string, object>} sid → Controller (the live map itself; do not mutate) */
export const liveSessions = () => live;
export const registerLive = (ctrl) => { live.set(ctrl.sid, ctrl); };
export const unregisterLive = (sid) => { live.delete(sid); };

/** Kill the runtime of every live session. @returns {Promise<number>} how many sessions were killed */
export async function killAllLive({ by = null } = {}) {
  const all = [...live.values()];
  await Promise.all(all.map((c) => Promise.resolve(c.kill?.({ by })).catch(() => {})));
  return all.length;
}
