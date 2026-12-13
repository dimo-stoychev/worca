// src/shared/run-landing.mjs — where "Ask for changes" lands on a plain run, and the verbs a Changes card accepts.
// Pure, no imports: the server mints the Changes card from it, the browser loads it through the Shaper's landing and
// route files, and the tests assert it directly. Plan 08 (C5, 08-3): the plain half of src/shared/shape/landing.mjs.
export const isMerged = (pr) => !!pr && String(pr.state || '').toUpperCase() === 'MERGED';
/** The branch a round commits onto: the run's feature branch, or its source when it ran on the source branch. */
export const roundHead = (b) => (b ? (b.sameAsSource ? b.source : b.feature) || null : null);
const prRef = (pr) => (pr && pr.url ? { number: pr.number ?? null, url: pr.url } : null);

/** A round on `origin`'s branch: round `rounds + 1`. `before`: a feature not shipped yet (its round lands before Ship). */
export function round({ origin, label, rounds = 1, pr, before = false }) {
  const head = roundHead(origin && origin.branch);
  if (!head) return null;
  const n = (Number(rounds) || 1) + 1;
  const where = before ? 'same branch, before Ship' : pr ? 'same branch, same PR' : 'same branch';
  return { kind: 'round', title: `Changes to ${label} · ${where}`, start: `Start round ${n}`,
    target: { roundOf: origin.pipelineId, round: n, sourceBranch: head, pr: prRef(pr) } };
}

/**
 * A finished plain run: a round on its branch, or once its PR is merged a follow-up from its base. A branch dropped at
 * teardown because the run changed nothing (branchDeleted, 07-3 C14) is gone too: a follow-up from its base, unless the
 * run worked on its source branch (its rounds land there). Null while it is still going or when no branch landed (a
 * scan, a workspace run).
 * @param {{pipelineId: string, title: string, label?: string, finished?: boolean, branch: object|null, pr: object|null, rounds?: number}|null} run
 * @returns {{kind: 'round'|'follow-up', title: string, start: string, target: object}|null}
 */
export function runLanding(run) {
  if (!run || run.finished === false || !roundHead(run.branch)) return null;
  if (isMerged(run.pr) || (run.branch.branchDeleted && !run.branch.sameAsSource)) {
    const base = run.branch.source || 'the base';
    return { kind: 'follow-up', title: `Follow-up to ${run.title} · from ${base}, own PR`, start: 'Start follow-up',
      target: { featureId: null, sourceBranch: run.branch.source || null, index: null } };
  }
  return round({ origin: run, label: run.label || run.title, rounds: run.rounds, pr: run.pr });
}

export function changesCardVerb(body) {
  const v = body && body.verb;
  return v === 'start' || v === 'not-now' ? { ok: true, verb: v } : { ok: false, error: 'verb must be start or not-now' };
}
