// src/core/ask/run-changes-deps.mjs — the plain-run bundle of propose_changes (plan 08, C5): present only when the
// turn has a thread. The rule lives in src/core/run-changes.mjs (runChangesCheck), over the thread's run links.
import { runChangesCheck } from '../run-changes.mjs';
import { listRunLinks } from './store.mjs';
import { readPrState, findPipelineRowById } from '../artifacts.mjs';
import { readRunTags } from '../run-tags-store.mjs';
import { readRunLabels } from '../run-labels-store.mjs';

export function defaultRunChangesDeps({ threadId = null } = {}) {
  if (!threadId) return {};
  const deps = { readPrState, findPipelineRowById, readRunTags, readRunLabels };
  const links = () => { try { return listRunLinks(threadId); } catch { return []; } };
  return { runChanges: {
    follows: () => links().length > 0,
    check: (input) => {
      try { const r = runChangesCheck(input, links(), deps); return r.ok ? { ok: true } : { ok: false, error: r.error }; }
      catch (err) { return { ok: false, error: `could not read this chat's work: ${err && err.message ? err.message : err}` }; }
    },
  } };
}
