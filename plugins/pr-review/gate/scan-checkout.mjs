// plugins/pr-review/gate/scan-checkout.mjs — the base-diff scan, shared by the gate and the evidence
// runner so both decide "live check needed" the same way: load the criteria from the BASE branch, take
// the -U0 diff, parse it and scan it. The changed paths are read from `--name-status -z`, never from header text.
import { parseUnifiedDiff, parseNameStatus } from './diff.mjs';
import { loadCriteria, DEFAULTS_DIR } from './criteria.mjs';
import { scanDiff } from './scan.mjs';

// No --diff-filter: every kind of change is reviewed, a type change (file to symlink) included. --ignore-submodules=none:
// a submodule pointer change is shown whatever the base's .gitmodules says.
export const DIFF_ARGS = ['-c', 'core.quotepath=off', 'diff', '--no-color', '--no-ext-diff', '--ignore-submodules=none'];

/** `exec(gitArgs)` runs git in the checkout and returns stdout; it throws when git fails. */
export function scanCheckout({ cwd, base, criteriaDir, exec }) {
  const loaded = loadCriteria({ cwd, base, dir: criteriaDir, defaultsDir: DEFAULTS_DIR });
  const u0 = exec([...DIFF_ARGS, '-U0', `${base}...HEAD`]);
  const paths = parseNameStatus(exec([...DIFF_ARGS, '--name-status', '-z', `${base}...HEAD`]));
  const scan = scanDiff(parseUnifiedDiff(u0, paths), loaded.criteria);
  return { criteria: loaded.criteria, sources: loaded.sources, warnings: loaded.warnings, scan, paths };   // paths: one per diff section
}

export const liveCheckOf = (args) => scanCheckout(args).scan.liveCheck;
