// src/core/pr-base.mjs — the base branch of a stack's last merged PR (pipelines.pr_base).
//
// A run sequence and a Run-after chain without a fork are stacks: every run starts from the branch of the run before
// it, so the last run's branch holds the work of every run. When that run's PR is merged into the branch the first run
// started from, the whole stack is merged (run-model.mjs groupModel `landed`), whatever PR the runs before it have or
// lack. A squash merge leaves no ancestry to prove it, so the PR's base is asked of its host: once per PR, and only for
// the PR that decides (the last run's, already MERGED, base not read yet). No list read asks for it.
import { persistPrBase, prTargetsOfRun, readPrState } from './artifacts.mjs';
import { prBaseOf } from './git-info.mjs';

/** How long a failed read waits before the next try (a host's limit window sets its own time). */
export const PR_BASE_RETRY_MS = 10 * 60 * 1000;
const waitUntil = new Map();   // pipelineId → ms before which it is not asked again (Infinity while a read is in flight)

const merged = (state) => String(state || '').toUpperCase() === 'MERGED';

/**
 * The runs whose PR base decides their group's state. `groups` is listRunGroups' answer (its run sequences count; a
 * planning run is no run of the stack), `chains` is runChains' (a chain with `source` is a stack).
 * @returns {string[]} pipeline ids, each once
 */
export function prBaseWanted({ groups = [], chains = [] } = {}) {
  const ids = new Set();
  for (const g of groups || []) {
    if (!g || g.kind !== 'sequence') continue;
    const last = (g.members || []).filter((m) => m && !m.plans).pop();
    if (last && last.pipelineId && last.pr && last.pr.url && merged(last.pr.state) && !last.pr.base) ids.add(String(last.pipelineId));
  }
  for (const c of chains || []) {
    if (!c || !c.source) continue;
    const last = (c.members || [])[(c.members || []).length - 1];
    if (last && last.pipelineId && last.prUrl && merged(last.prState) && !last.prBase) ids.add(String(last.pipelineId));
  }
  return [...ids];
}

/**
 * Read and store the base of each run's recorded PR, one after the other. A failed read writes nothing and is asked
 * again after PR_BASE_RETRY_MS (or the host's limit window); a run already being read is skipped. Never throws.
 * @returns {Promise<number>} how many bases were written
 */
export async function fillPrBases(ids, { read = prBaseOf, now = Date.now } = {}) {
  let written = 0;
  for (const id of [...new Set(ids || [])]) {
    if ((waitUntil.get(id) || 0) > now()) continue;
    waitUntil.set(id, Infinity);
    let next = now() + PR_BASE_RETRY_MS;
    try {
      const known = readPrState(id);
      if (!known || !known.url || known.base) { waitUntil.delete(id); continue; }   // no PR, or its base is known
      // The project's folder when it is still here (gh reads its host from it); a PR URL is enough without one.
      const t = prTargetsOfRun(id).find((x) => x.prUrl === known.url) || null;
      const res = await read({ projectDir: t ? t.projectDir : null, prUrl: known.url });
      if (res && res.ok && persistPrBase(id, known.url, res.base)) written++;
      if (res && res.ok) next = 0;
      else if (res && Number.isFinite(res.retryAt)) next = Math.max(next, res.retryAt);
    } catch (err) { console.error(`[worca] PR base of run ${id}: ${err?.message || err}`); }
    if (next) waitUntil.set(id, next); else waitUntil.delete(id);
  }
  return written;
}

export const _testing = { reset() { waitUntil.clear(); } };
