// src/core/requirements/interview-model.mjs — the model and effort of a Claude interview call (A1.1 D2): the Requirements
// interview job (model-jobs.mjs `requirementsInterview`). Split out of interview.mjs so model-choice.mjs (9c) can use it
// without an import cycle; interview.mjs re-exports both.
import { listModels } from '../config.mjs';
import { modelForJob } from '../model-roles.mjs';
import { jobSlotPair } from '../settings-cascade.mjs';

const DEFAULTS = Object.freeze({ listModels, pickModel: modelForJob });

export const DEFAULT_INTERVIEW_EFFORT = 'medium';

/**
 * A1.1 D2: the model and effort of an interview call: the stored `requirementsInterview` pair while the catalog still
 * lists it (a failing catalog read: it counts), else the Everyday tasks role (a project's team role too, with
 * `deps.scope`), else Worca's Everyday default; the effort is the pair's, else the role's, else medium (the job table).
 * `source` is 'settings' when the stored pair was used. `refusal` when nothing can run (Claude Code signed out, nothing
 * set). `deps.interviewSlot` stands in for the stored pair (tests). Never throws.
 */
export async function interviewModel(deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  let own;
  if (typeof d.interviewSlot === 'function') { try { own = d.interviewSlot() || null; } catch { own = null; } }
  const ctx = { engine: 'claude', ...(d.scope ? { scope: d.scope } : {}) };
  let pick;
  try { pick = await d.pickModel('requirementsInterview', { ...ctx, ...(own !== undefined ? { own } : {}) }); } catch { pick = null; }
  if (!pick) return { model: null, effort: DEFAULT_INTERVIEW_EFFORT, source: 'default', refusal: null };
  // The stored effort (its pair, else the slot the resolver read): it stays when the stored model is lost, and an
  // effort-only pair still counts as a setting.
  let storedEffort = null;
  if (own !== undefined) storedEffort = own?.effort || null;
  else { try { storedEffort = jobSlotPair('claude', 'requirementsInterview', d.scope ?? null).effort || null; } catch { storedEffort = null; } }
  if (pick.source === 'slot' && pick.model) {
    try {
      const want = pick.model.toLowerCase();
      const hit = (await d.listModels(null)).find((m) => m && typeof m.id === 'string' && m.id.toLowerCase() === want);
      // The catalog's spelling, so label and cost lookups agree; a stored id the catalog lost falls back to the role.
      if (hit) pick = { ...pick, model: hit.id };
      else pick = await d.pickModel('requirementsInterview', { ...ctx, own: storedEffort ? { effort: storedEffort } : null });
    } catch { /* keep it */ }
  }
  const stored = pick.source === 'slot' || !!storedEffort;
  return { model: pick.model ?? null, effort: pick.effort || null, source: stored ? 'settings' : 'default', refusal: pick.refusal ?? null };
}
