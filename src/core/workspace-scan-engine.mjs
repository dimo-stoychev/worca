// Which engine a Workspace scan runs on, and the models it runs with there. Server-side logic kept out of
// ui/server.mjs (its size cap): the server's scanModelsFor / workspacePickUsable delegate here.
import { assertWorkspaceScanInput } from './settings.mjs';
import { resolveScanModels, pickEngine } from './workspace-scan-run.mjs';
import { scanFallbackPicks } from './model-roles.mjs';
import { selectRunEngine } from './engines/index.mjs';

/**
 * The engine ONE scan runs on, first that is set: `body.engine`, `body.models.engine`, the workspace pick's engine
 * (re-scans), the Settings pick's engine, then the run-engine default. A legacy pick with no engine does not choose.
 * @param {object} body
 * @param {{workspace?:object|null, settingsPick?:object|null, runEngineDefault:()=>string}} ctx
 * @returns {{engine:string}|{error:string}}
 */
export function scanEngineFor(body, { workspace = null, settingsPick = null, runEngineDefault } = {}) {
  const b = body && typeof body === 'object' ? body : {};
  if (b.engine !== undefined && b.engine !== null && typeof b.engine !== 'string') return { error: 'engine must be a string' };
  const named = (pick) => (pick && typeof pick.engine === 'string' && pick.engine.trim() ? pick.engine.trim() : '');
  const chosen = (typeof b.engine === 'string' && b.engine.trim())
    || named(b.models) || named(workspace && workspace.scanModels) || named(settingsPick);
  try { return { engine: selectRunEngine(chosen || runEngineDefault()) }; } catch (err) { return { error: err.message }; }
}

/** A stored pick this scan can use: an object for THIS engine that the catalog still accepts. */
export function scanPickUsable(pick, models, engine, allowNullScan = false) {
  if (!pick || typeof pick !== 'object' || pickEngine(pick) !== engine) return false;
  if (!Array.isArray(models) || !models.length) return true;
  try { assertWorkspaceScanInput(engine !== 'claude' ? { ...pick, engine } : pick, models, { allowNullScan }); return true; } catch { return false; }
}

/**
 * The scan's models on `engine` (D18, D19): see resolveScanModels. Claude keeps today's chain; any other engine
 * falls back through scanFallbackPicks and answers `{needsModel:true, engine, models}` when nothing is usable.
 * A re-scan on Claude with no usable pick and no role also asks (D20).
 * @param {{body?:object, projectPaths:string[], workspace?:object|null, engine?:string}} req
 * @param {{listModels:Function, primaryMemberOf:Function, workspaceScanModels:Function, modelForJob:Function, resolveJobModel:Function, jobScanModels:Function, defaults:object, claudeAuth?:string}} deps
 */
export async function scanModelsForScan({ body, projectPaths, workspace = null, engine = 'claude' }, deps) {
  const models = await deps.listModels(deps.primaryMemberOf(projectPaths));
  const settingsPick = deps.workspaceScanModels();
  const wsPick = workspace && workspace.scanModels ? workspace.scanModels : null;
  if (engine === 'claude') {
    // The scan job (`workspaceScan`): Settings › Runs › Workspaces, the Everyday role, Worca's default.
    const pick = await deps.modelForJob('workspaceScan', { engine: 'claude', scope: { workspace: true }, own: settingsPick ? { model: settingsPick.scanModel } : null });
    if (pick.refusal && !(body && body.models) && !scanPickUsable(wsPick, models, 'claude')) return { refusal: pick.refusal, models };
    // Only a STORED role stands in for a pick-less workspace's scan pick (Settings or a Worca default never do: the page asks).
    const rolePick = deps.resolveJobModel('workspaceScan', { scope: { workspace: true }, own: null });
    const roleScan = rolePick.source === 'role' || rolePick.source === 'cli-decides' ? deps.jobScanModels(null, deps.defaults, rolePick) : null;
    if (workspace && !(body && body.models) && !scanPickUsable(wsPick, models, 'claude') && !scanPickUsable(roleScan, models, 'claude', true)) {
      return { needsModel: true, models };
    }
    return resolveScanModels({
      engine, explicit: body && body.models,
      stored: deps.jobScanModels(settingsPick, deps.defaults, pick), storedSource: settingsPick ? 'settings' : pick.source === 'worca-default' ? 'default' : 'role',
      workspacePick: wsPick, models,
    });
  }
  const out = resolveScanModels({
    engine, explicit: body && body.models, workspacePick: wsPick, stored: settingsPick, storedSource: 'settings',
    fallbacks: scanFallbackPicks(engine, { claudeAuth: deps.claudeAuth }), models,
  });
  return out.needsModel ? { ...out, models } : out;
}
