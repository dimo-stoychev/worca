// ui/public/scan-engine-picks.mjs — the engine rules of the workspace scan pickers (the create wizard, the
// pick-a-model window and Settings › Runs › Workspaces), kept here so the three surfaces cannot drift apart. The
// Engine select shows the engine the scan really runs on, the model list holds only the models that engine runs,
// and a pick is sent with its engine unless it is an untouched Claude pick (the server reads an engine-less pick
// as Claude, and such a pick follows the default run engine).
import { ENGINE_NAMES, engineChoiceLabel, engineLabel, pinsSubagentModel } from '../../src/shared/engine-switch.mjs';
import { runsOn } from '../../src/shared/connections.mjs';

const knownEngine = (e) => typeof e === 'string' && ENGINE_NAMES.includes(e);

/** One option per engine: `{ value, label }`, beta engines marked "(beta)". */
export function scanEngineOptions() {
  return ENGINE_NAMES.map((e) => ({ value: e, label: engineChoiceLabel(e) }));
}

/** The engine a scan runs on, in the server's order without a request: the edited pick's engine, then the Settings
 *  pick's (wizard and window), then the default run engine, else Claude. An unknown name is skipped. */
export function scanEngineShown({ pick = null, settingsPick = null, runEngine = null } = {}) {
  for (const e of [pick && pick.engine, settingsPick && settingsPick.engine, runEngine]) if (knownEngine(e)) return e;
  return 'claude';
}

/** The catalog rows `engine` runs, in catalog order. A hidden or signed-out row is kept only when it is `keep` (the
 *  stored pick); a project-only model never is. */
export function scanModelsOn(catalog, engine, keep = null) {
  return (Array.isArray(catalog) ? catalog : []).filter((m) => m && runsOn(m, engine) && m.custom !== 'project'
    && (!m.hidden || m.id === keep) && (!m.needsSignIn || m.id === keep));
}

/** The model a picker starts on off Claude with no pick for the engine: its Everyday tasks role, then that role's
 *  default, then the first listed model. null only when `list` is empty. */
export function scanStartModel(engine, data, list) {
  const rows = Array.isArray(list) ? list : [];
  const listed = (id) => typeof id === 'string' && rows.some((m) => m.id === id);
  for (const id of [data?.modelRoles?.[engine]?.everyday?.model, data?.roleDefaults?.[engine]?.everyday?.model]) if (listed(id)) return id;
  return rows[0]?.id ?? null;
}

/** No model runs on the engine: the catalog has rows, none for it. An empty catalog is a failed GET, never "empty". */
export function scanListEmpty(catalog, list) {
  return Array.isArray(catalog) && catalog.length > 0 && list.length === 0;
}

/** The engine a scan's 409 refusal names (its error starts `engine <name>:`), else the engine the surface sent. */
export function scanRefusalEngine(data, known = null) {
  const m = /^engine ([a-z][a-z0-9-]*):/.exec(String((data && data.error) || ''));
  if (m && knownEngine(m[1])) return m[1];
  return knownEngine(known) ? known : null;
}

/** The pick a surface saves or posts. `read` holds the five selects as strings. The engine rides along when the
 *  selector was touched, the stored pick names one, or it is not Claude; off Claude the project-agent fields are null. */
export function scanPickToSend({ read, engineTouched = false, storedPick = null }) {
  const engine = knownEngine(read.engine) ? read.engine : 'claude';
  const agents = pinsSubagentModel(engine);
  const out = {
    scanModel: read.scanModel, scanEffort: read.scanEffort || null,
    agentModel: agents ? read.agentModel : null, agentEffort: agents ? read.agentEffort : null,
  };
  const storedEngine = !!storedPick && typeof storedPick.engine === 'string' && !!storedPick.engine;
  if (engineTouched || storedEngine || engine !== 'claude') out.engine = engine;
  return out;
}

/** The consent dialog's words for a scan. */
export function scanLabels(engine) {
  const name = engineLabel(engine);
  return { title: `Not scanned on ${name}`, confirmLabel: `Scan on ${name}` };
}

/** The note under the pickers. */
export function scanNoteText({ engine, listEmpty, untouched, hasPickForEngine }) {
  const name = engineLabel(engine);
  if (listEmpty) return `No model in your catalog runs on ${name}; add one on the Models page.`;
  if (pinsSubagentModel(engine)) return '';
  const order = untouched && !hasPickForEngine
    ? ` Until you change a field, the scan uses ${name}'s Workspace scan setting, else your Everyday tasks role, else ${name}'s default.`
    : '';
  return `Project agents run on the scan model on ${name}.${order}`;
}
