// test/helpers/ship-world.mjs — the gh/git stub a ship or a PR test runs against (D24, D25). The old Shaper's
// three-slice ship world (shipKit) left with it (plan 08, 08-12a).
import { spawnSync } from 'node:child_process';
import { withEnv } from './with-env.mjs';
import { _testing as gitInfo } from '../../src/core/git-info.mjs';

export const NO_ADO = { WORCA_ADO_TOKEN: undefined, WORCA_ADO_READ_TOKEN: undefined, WORCA_ADO_WRITE_TOKEN: undefined, AZURE_DEVOPS_EXT_PAT: undefined };
export const REMOTES_V = 'origin\thttps://github.com/me/repo.git (fetch)\norigin\thttps://github.com/me/repo.git (push)\n';
export const okRun = (stdout) => Promise.resolve({ ok: true, stdout, stderr: '', code: 0 });
export const failRun = (stderr) => Promise.resolve({ ok: false, stdout: '', stderr, code: 1 });
export const argOf = (argv, flag) => argv[argv.indexOf(flag) + 1];
export const ghCalls = (seen, sub) => seen.filter((a) => a[0] === 'gh' && a[1] === 'pr' && a[2] === sub);
export const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

/** No Azure token, and the git-info runner reset after `fn`. */
export async function withShip(fn) {
  try { return await withEnv(NO_ADO, fn); } finally { gitInfo.reset(); }
}

/** gh/git stub for the ship: `gh pr create` answers `create`, `git describe --tags` answers `describe`, every argv is
 *  recorded. Anything it does not know answers '' (so the world repo's real tags are never seen). */
export function stubShip(seen, { create = () => okRun('https://github.com/me/repo/pull/9\n'), ready = () => okRun(''), push = () => okRun(''), describe = null } = {}) {
  gitInfo.setRunner((cmd, args) => {
    seen.push([cmd, ...args]);
    if (cmd === 'gh' && args[0] === '--version') return okRun('gh 2.x');
    if (cmd === 'git' && args[0] === 'remote') return okRun(REMOTES_V);
    if (cmd === 'git' && args[0] === 'describe') return describe ? okRun(`${describe}\n`) : failRun('fatal: No names found');
    if (cmd === 'git' && args[0] === 'push') return push(args);
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'create') return create(args);
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'ready') return ready(args);
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view' && args.includes('body')) return okRun('Some body');
    if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view') return okRun('https://github.com/me/repo/pull/3\n');
    return okRun('');
  });
}
