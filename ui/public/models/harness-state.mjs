// ui/public/models/harness-state.mjs — the short word for a harness that is not ready, from its readiness row
// (GET /api/engines: engines/readiness.mjs `cause`, `broker`). The Add model tiles, the Catalogue's group heads and
// the model picker say it where they said "Not ready"; the full reason stays in their title. Pure.

const WORDS = Object.freeze({ missing: 'Not installed', cli: "Can't run", signin: 'Not signed in' });

/** row = { cause?, broker? } | null; locked: the instance's lock on it (GET /api/engine-locks). A lock wins: the
 *  broker refuses the harness whatever its sign-in. No cause, or one this file does not know: "Not ready". */
export function notReadyWord(row, { locked = false } = {}) {
  if (locked || (row && row.broker)) return 'Locked';
  return row && typeof row.cause === 'string' && Object.hasOwn(WORDS, row.cause) ? WORDS[row.cause] : 'Not ready';
}
