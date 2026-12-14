// plugins/pr-review/gate/scan-checkout.mjs — the base-diff scan, shared by the gate and the evidence
// runner so both decide "live check needed" the same way: load the criteria from the BASE branch, take
// the -U0 diff, parse it and scan it. The changed paths are read from `--name-status -z`, never from header text.
import { realpathSync } from 'node:fs';
import { join, posix, sep } from 'node:path';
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

/** The links committed at HEAD that leave the checkout, as `{ path, target, fromPr }`: git's tree mode 120000 and the
 *  link's own text. One leaves when its target is absolute, when its text climbs out with `..`, or when the place it
 *  really lands (through other links) is outside `top`. `fromPr`: the pull request adds or changes it (`changed` holds
 *  the diff's paths). A reviewer's search of the checkout could walk through such a link, so the gate stops on any. */
export function linksOut({ top, exec, changed = [], real = realpathSync.native }) {
  let topReal;
  try { topReal = real(top); } catch { topReal = top; }
  const inTop = (p) => p === topReal || p.startsWith(topReal.endsWith(sep) ? topReal : topReal + sep);
  const changedSet = new Set(changed);
  const out = [];
  for (const row of exec(['ls-tree', '-r', '-z', '--full-tree', 'HEAD']).split('\0')) {
    const m = /^120000 blob ([0-9a-f]+)\t([\s\S]+)$/.exec(row);
    if (!m) continue;
    const [, sha, path] = m;
    const target = exec(['cat-file', 'blob', sha]);
    const t = target.replaceAll('\\', '/');
    const lexical = posix.normalize(posix.join(posix.dirname(path), t));
    let leaves = !t || t.startsWith('/') || /^[a-zA-Z]:/.test(t) || lexical === '..' || lexical.startsWith('../');
    if (!leaves) {
      try { leaves = !inTop(real(join(top, path))); } catch { /* it lands nowhere, and its text stays inside */ }
    }
    if (leaves) out.push({ path, target, fromPr: changedSet.has(path) });
  }
  return out;
}
