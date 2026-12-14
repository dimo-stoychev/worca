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
 *  the diff's paths). The gate records them in the scan; the hold step stops the review on one the pull request adds (linkIssues). */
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

// A link's path is the pull request's own text: one plain line, cut short.
const plainPath = (s) => JSON.stringify(String(s).replace(/[^\x20-\x7e]/g, '?').replace(/[`<>]/g, "'").slice(0, 120));

/** The review of a pull request that adds or changes a link out of the checkout: one major issue per such link of the
 *  scan's `linksOut`, in the shape of a kept challenge issue. Every word is the plugin's; of the pull request's text only
 *  the link's cleaned path is used, never its target. No reviewer reads such a checkout (scripts/pr-review-hold.mjs),
 *  and assemble posts these in place of a challenge result. */
export function linkIssues(links) {
  return (Array.isArray(links) ? links : []).filter((l) => l && l.fromPr === true && typeof l.path === 'string' && l.path).map((l) => ({
    severity: 'major', lens: 'security', title: 'Link out of the repository', location: l.path,
    detail: `This pull request adds or changes the symbolic link ${plainPath(l.path)}, which points outside the repository. The pull request was not reviewed: no reviewer is started on a checkout with such a link. Remove the link, or point it at a path inside the repository.`,
    consequence: 'a build, a test or a tool that follows the link reads or writes files outside the repository.',
    evidence: 'git lists the path as a symbolic link (mode 120000) whose target is outside the checkout.',
  }));
}

/** Stops a review that is not confined: the checkout and the task are the pull request's, so the agents that read them
 *  must be held to the run's folders (guardrails `confineReads`, which the script envelope reports as `ctx.confineReads`).
 *  Throwing pauses the run before anything is written, and nothing is posted. A bench check starts no agent. */
export function requireConfined(ctx, script) {
  if (ctx?.bench === true || ctx?.confineReads === true) return;
  throw new Error(`${script}: this run's guardrail set does not keep file reads inside the run's folders, so the review was not started. `
    + 'Run reviews with the Confined set (--guardrails confined, or guardrailsId "confined" on the rule or the run).');
}
