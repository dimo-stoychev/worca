// Which model runs the Auto classifier (spec D14): WORCA_AUTO_MODEL (verbatim, an operator override, Claude only) >
// the classifier job's pick (model-roles.mjs modelForJob 'classifier': its slot, else its role — Everyday on Claude,
// Quick elsewhere — else the run's model, else Worca's role default) while the catalog carries it > none ('').
import { runsOn } from '../../shared/connections.mjs';

export const AUTO_MODEL_ENV = 'WORCA_AUTO_MODEL';

/**
 * @param {Array<{id:string}>} models the effective catalog (listModels)
 * @param {{env?:object, engine?:string, pick?:{model?:string|null}|null}} [o] `pick`: the classifier's job pick
 * @returns {string} a model id in the catalog's casing, or '' (no model flag)
 */
export function resolveAutoModel(models, { env = process.env, engine = 'claude', pick = null } = {}) {
  if (engine === 'claude') {
    const fromEnv = typeof env?.[AUTO_MODEL_ENV] === 'string' ? env[AUTO_MODEL_ENV].trim() : '';
    if (fromEnv) return fromEnv;
  }
  const id = typeof pick?.model === 'string' ? pick.model.trim().toLowerCase() : '';
  const hit = id ? (Array.isArray(models) ? models : []).find((m) => m && runsOn(m, engine) && String(m.id).toLowerCase() === id) : null;
  return hit ? hit.id : '';
}
