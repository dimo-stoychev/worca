// test/helpers/source-branch-current.mjs
// Server suites that start a branchless chat card on a git repo keep today's path under the "Chat runs: source branch"
// default (Auto (HEAD), `current`): each project they register says so explicitly. The setting is per project only.
import { rmSync } from 'node:fs';
import { tmpDir } from './tmp.mjs';

/** Set each REGISTERED project's own "Chat runs: source branch" to Auto (HEAD). */
export async function setCurrentSourceBranch(...projectDirs) {
  // Imported here: a suite may point HOME / WORCA_HOME at its sandbox before the core is first loaded.
  const { writeProjectSettings } = await import('../../src/core/settings-cascade.mjs');
  for (const projectDir of projectDirs) writeProjectSettings({ projectDir }, { 'chat.sourceBranch': 'current' });
}

/** Point HOME / USERPROFILE (where settings.json resolves, never WORCA_HOME) at a fresh dir, at module-eval time,
 *  before the server is imported, and restore both on the caller's `after` hook. */
export function useSandboxHome(after) {
  const prev = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const home = tmpDir('worca-cc-srcbranch-current-');
  process.env.HOME = home; process.env.USERPROFILE = home;
  after(() => {
    for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return home;
}
