// src/cli/run-plan-flags.mjs — `--plan PATH` and `--plan-run ID:PATH` as the request's `plan` (plan 03 C12). One
// reading for every CLI door: the bare run, a schedule (`--at`, `--after`; `--every` is refused by the caller) and
// `worca run --preset`. Only the shape is checked here; the readers (src/core/run-plan.mjs) read the file safely.
import { realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { normalizeRunPlan } from '../core/run-plan.mjs';
import { RUN_PLAN_ERRORS as E } from '../shared/plan-input.mjs';

export const PLAN_FLAGS_BOTH = 'Give --plan or --plan-run, not both.';

const given = (v) => v !== undefined && v !== null && v !== false;

/** `abs` relative to `root` ('' for the root itself, which normalizeRunPlan refuses), or null when it is outside. */
function inside(root, abs) {
  const rel = relative(root, abs);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return rel.split(sep).join('/');
}

/** The real path of `p`: of its nearest folder that exists, with the rest of `p` below it (the reader answers for a
 *  file that is not there). */
function realOf(p) {
  const rest = [];
  for (let at = p; ; at = dirname(at)) {
    try { return join(realpathSync(at), ...rest.reverse()); } catch { /* not there: one folder up */ }
    if (dirname(at) === at) return null;
    rest.push(basename(at));
  }
}

/**
 * The request's `plan` from the CLI's flags (C12). `--plan` resolves against `cwd` and is made relative to
 * `projectDir` (a project reached through a link is compared by real paths too); a path outside the project is
 * `filePath`. `--plan-run` splits at the first `:` into the run id and the file's path in that run.
 * @param {{ plan?: string, planRun?: string }} flags
 * @param {{ projectDir: string, cwd: string }} where
 * @returns {{ plan: object|null } | { error: string }}
 */
export function planFromFlags(flags, { projectDir, cwd }) {
  const file = flags ? flags.plan : undefined;
  const ref = flags ? flags.planRun : undefined;
  if (given(file) && given(ref)) return { error: PLAN_FLAGS_BOTH };
  let raw = null;
  if (given(file)) {
    const abs = resolve(cwd, String(file));
    let rel = inside(resolve(projectDir), abs);
    if (rel === null) {
      const root = realOf(resolve(projectDir));
      const real = realOf(abs);
      rel = root && real ? inside(root, real) : null;
    }
    if (rel === null) return { error: E.filePath };
    raw = { file: rel };
  } else if (given(ref)) {
    const [run, ...path] = String(ref).split(':');   // no colon: an empty path, which normalizeRunPlan refuses
    raw = { artifact: { run, path: path.join(':') } };
  } else {
    return { plan: null };
  }
  const n = normalizeRunPlan(raw);
  return n.ok ? { plan: n.plan } : { error: n.error };
}
