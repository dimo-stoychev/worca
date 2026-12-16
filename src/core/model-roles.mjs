// The one resolver for model roles (plans/setup-assistant-design.md D3–D5) and for every job's model (resolveJobModel /
// modelForJob: explicit > own slot > role > the run's model > Worca's role default > a refusal). Imports the settings
// cascade (its import closure reaches neither this module, config, title nor workflows) but never config.mjs
// statically: config imports this module, so its readers are registered (setRole…Reader) or imported lazily.
import { modelRolesSetting } from './settings.mjs';
import { MODEL_ENGINES } from './model-env.mjs';
import { effortOn } from '../shared/connections.mjs';
import { MODEL_ROLES, ROLE_LABELS, SLOT_ROLES, roleOf, roleOfJob, jobSlot, isCliDecides } from '../shared/model-roles.mjs';
import { jobRow, jobRole } from '../shared/model-jobs.mjs';
import { engineLabel } from '../shared/engine-switch.mjs';
import { roleDefaultFor, ROLE_DEFAULT_HARNESSES } from './role-defaults.mjs';
import { jobSlotPair, slotCatalogChecked } from './settings-cascade.mjs';

export { MODEL_ROLES, ROLE_LABELS, SLOT_ROLES, roleOf, roleOfJob, jobSlot };

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// The harnesses that run a catalog id, or null for an id no catalog layer knows. config.mjs registers the SAME
// synchronous reader the slot cascade uses (setCascadeModelOwnerReader → enginesOfModel: no listModels, no
// async), so a role costs what a slot pick already costs. Not imported here: config.mjs imports this module.
let roleOwnerReader = null;
export function setRoleModelOwnerReader(fn) { roleOwnerReader = typeof fn === 'function' ? fn : null; }
// Whether the effective catalog carries an id on an engine (config.mjs catalogHasModel), registered like the owner
// reader; unregistered, every id counts as carried. The owner reader cannot say "left the catalog": an unknown id
// reads as null (accepted) and any claude-* id as Claude's.
let roleCatalogReader = null;
export function setRoleCatalogReader(fn) { roleCatalogReader = typeof fn === 'function' ? fn : null; }
// Claude Code's sign-in state, read synchronously (config.mjs registers its memo: usually cold, so 'unknown', which
// keeps the Worca default — a signed-out user then gets the existing sign-in message, #1450 D-n).
let authReader = null;
export function setRoleAuthReader(fn) { authReader = typeof fn === 'function' ? fn : null; }
const readAuth = () => { try { return authReader?.() ?? 'unknown'; } catch { return 'unknown'; } };
/** Claude Code's sign-in state as the registered sync reader has it ('unknown' when cold). */
export const roleAuthState = () => readAuth();

/** `engine`'s pick for `role`, effort mapped to the nearest one the harness takes, or null when unset (D5: a harness
 *  without roles keeps today's fallbacks) or when its model is not in the catalog / not runnable on `engine` (a failed
 *  import after setup saved the role): the slot then falls back as for an empty role (D3). `roles` and `owners`
 *  are injectable for tests (`owners: null` skips the catalog check).
 *  @returns {{model:string, effort:(string|undefined), role:string, source:'role'}|null} */
export function resolveRoleModel(engine, role, { roles = modelRolesSetting(), owners = roleOwnerReader } = {}) {
  if (!MODEL_ENGINES.includes(engine) || !MODEL_ROLES.includes(role)) return null;
  const forEngine = isObj(roles) ? roles[engine] : null;
  const pick = isObj(forEngine) ? forEngine[role] : null;
  const model = isObj(pick) && typeof pick.model === 'string' ? pick.model.trim() : '';
  if (!model) return null;
  if (owners) {
    let harnesses = null;
    try { harnesses = owners(model); } catch { harnesses = null; }
    if (!Array.isArray(harnesses) || !harnesses.includes(engine)) return null;
  }
  const effort = typeof pick.effort === 'string' && pick.effort ? (effortOn(pick.effort, engine) || undefined) : undefined;
  return { model, effort, role, source: 'role' };
}

/**
 * #1450: what `role` on `engine` runs, stored or not.
 * - `kind:'role'` — the stored pick (as resolveRoleModel);
 * - `kind:'cli-decides'` — the stored "Let <tool> decide": no model flag;
 * - `kind:'worca-default'` — the role is empty or invalid and `floor` is on: Worca's default (role-defaults.mjs),
 *   when the catalog runs it on `engine` (`owners: null` skips that check);
 * - null — the tool decides (a harness with no Worca default, Claude Code signed out).
 */
export function resolveRolePick(engine, role, { roles = modelRolesSetting(), owners = roleOwnerReader, claudeAuth, floor = true } = {}) {
  if (!MODEL_ENGINES.includes(engine) || !MODEL_ROLES.includes(role)) return null;
  const forEngine = isObj(roles) ? roles[engine] : null;
  if (isCliDecides(isObj(forEngine) ? forEngine[role] : null)) return { kind: 'cli-decides', role, source: 'cli-decides' };
  const hit = resolveRoleModel(engine, role, { roles, owners });
  if (hit) return { kind: 'role', ...hit };
  if (!floor) return null;
  const dflt = roleDefaultFor(engine, role, { claudeAuth: claudeAuth ?? readAuth() });
  if (!dflt) return null;
  if (owners) {
    let harnesses = null;
    try { harnesses = owners(dflt.model); } catch { harnesses = null; }
    if (!Array.isArray(harnesses) || !harnesses.includes(engine)) return null;
  }
  return { kind: 'worca-default', ...dflt };
}

/** A step's role pick (D4: judgement steps deep, the defragmenter quick, the rest everyday): the role tail steps share
 *  with every job (resolveGraph's roleFor, resolveStepModels). Step model resolution itself stays in resolveGraph. */
export function stepRolePick(engine, { key, name = '' } = {}, deps = {}) {
  return resolveRolePick(engine, roleOf(`steps.${key}`, { name }), deps);
}

// A catalog model's display label, registered by config.mjs (modelLabelOf); the id itself when none is registered.
let labelReader = null;
export function setRoleModelLabelReader(fn) { labelReader = typeof fn === 'function' ? fn : null; }
const labelOfModel = (id) => { try { return labelReader?.(id) || String(id ?? ''); } catch { return String(id ?? ''); } };

/** The refusal code of a job that has no model: its role is empty and Worca's default cannot run. */
export const ROLE_UNSET_CODE = 'model-role-unset';
/** What a refused job throws (requireJobModel): `status` 409, `code` ROLE_UNSET_CODE, the job, its role and engine. */
export class JobModelRefusal extends Error {
  constructor({ message, job = null, role = null, engine = null } = {}) {
    super(message);
    this.name = 'JobModelRefusal';
    this.code = ROLE_UNSET_CODE;
    this.status = 409;
    this.job = job;
    this.role = role;
    this.engine = engine;
  }
}
/** The person-facing refusal line. `reason`: 'signed-out' (Claude Code signed out, Worca's default needs it),
 *  'no-default-here' (Worca's default is not in the catalog) or 'not-ready' (`model`, the role's or the default's
 *  model, needs a sign-in and no other ready model can do the job). */
export function roleUnsetMessage({ job, role, engine = 'claude', reason = 'no-default-here', model = null } = {}) {
  const roleText = ROLE_LABELS[role] || role || 'model';
  const jobText = jobRow(job)?.label || job || 'This job';
  const tool = engineLabel(engine);
  const dfltId = model || roleDefaultFor(engine, role, { claudeAuth: 'signed-in' })?.model || null;
  const dflt = dfltId ? `Worca's default (${labelOfModel(dfltId)})` : "Worca's default";
  if (reason === 'not-ready') {
    return `${dfltId ? labelOfModel(dfltId) : jobText} (${roleText}) needs a sign-in, and no other ready model can do this. Sign in or set the ${roleText} role in Models › Jobs.`;
  }
  const why = reason === 'signed-out' ? `${tool} isn't signed in and ${dflt} needs it` : `${dflt} isn't in your model list`;
  return `Set the ${roleText} role in Models › Jobs: ${jobText} has no model, because ${why}. Or choose “Let ${tool} decide”.`;
}

const trimmed = (v) => (typeof v === 'string' ? v.trim() : '');
/**
 * SYNC core of the one job model resolver. The order IS the decision (plan §3.3): an explicit pick; the job's own slot
 * (read here unless the caller passes `own`; a borrowed slot lends its model only); the role (a stored "Let <tool>
 * decide" stops here, no model flag); the run's model when the engine runs it; Worca's role default; else a refusal on
 * Claude Code and Codex, `floor` or "the tool decides" elsewhere. Effort: the own slot's, else the role's (only when
 * the role's model won), else the table's default verbatim (never mapped).
 * Never throws for a known job; a TypeError for an unknown job id (a programming error).
 * @returns {{job:string, engine:string, role:(string|null), model:(string|null), effort:(string|undefined),
 *   source:string, stale:(string|null), refusal:(null|{code:string, job:string, role:string, engine:string, message:string})}}
 */
export function resolveJobModel(jobId, {
  engine = 'claude', scope = null, explicit = null, own, runModel = null, floor = null,
  roles = modelRolesSetting(), claudeAuth = readAuth(), owners = roleOwnerReader, inCatalog = roleCatalogReader,
} = {}) {
  const row = jobRow(jobId);
  if (!row) throw new TypeError(`unknown model job "${jobId}"`);
  const role = jobRole(engine, jobId);
  const dflt = row.effort;
  const eff = (e) => (typeof e === 'string' && e ? effortOn(e, engine) || undefined : undefined);
  const runs = (id) => {
    let h = null;
    try { h = owners ? owners(id) : null; } catch { h = null; }
    return !Array.isArray(h) || h.includes(engine);
  };
  let stale = null;
  const out = (model, effort, source, refusal = null) => ({ job: jobId, engine, role, model, effort, source, stale, refusal });
  const pick = trimmed(explicit?.model);
  if (pick) return out(pick, eff(explicit.effort) ?? dflt, 'explicit');
  const slotRead = own === undefined;
  const slot = slotRead ? (row.slot ? jobSlotPair(engine, row.slot, scope) : null) : own;
  let ownEff = row.borrowed ? undefined : eff(slot?.effort);
  const slotModel = trimmed(slot?.model);
  if (slotModel) {
    // A helper slot read here is the cascade's (utilityModelFor checks its catalog). The getter slots (Run naming, Agent
    // generation, Command summaries, Refiner: Claude-only, user-only) keep any stored id, so they are checked against
    // the catalog here: a stored model the catalog lost is `stale` and the role applies. The Ask slot is left to its
    // reader (ask/models.mjs pickDefault: a Chat pick the catalog lacks gives no default model, never another one).
    // A passed slot is checked against the engine's owners.
    const carried = (id) => { try { return !inCatalog || !!inCatalog(id, engine); } catch { return true; } };
    const ok = slotRead
      ? (row.slot === 'ask' || slotCatalogChecked(row.slot) || carried(slotModel))
      : runs(slotModel);
    if (ok) return out(slotModel, ownEff ?? dflt, 'slot');
    // The pair rule: an effort travels with its model, so a stale model's effort never rides on the fallback.
    stale = slotModel; ownEff = undefined;
  }
  if (role === null) return out(null, ownEff ?? dflt, 'none');
  const hit = resolveRolePick(engine, role, { roles, owners, claudeAuth, floor: false });
  if (hit?.kind === 'cli-decides') return out(null, ownEff, 'cli-decides');
  if (hit?.kind === 'role') return out(hit.model, ownEff ?? hit.effort ?? dflt, 'role');
  const run = trimmed(runModel);
  if (run && runs(run)) return out(run, ownEff ?? dflt, 'run-model');
  const d = resolveRolePick(engine, role, { roles: {}, owners, claudeAuth, floor: true });
  if (d?.kind === 'worca-default') return out(d.model, ownEff ?? dflt, 'worca-default');
  if (ROLE_DEFAULT_HARNESSES.includes(engine)) {
    const reason = engine === 'claude' && claudeAuth === 'signed-out' ? 'signed-out' : 'no-default-here';
    const message = roleUnsetMessage({ job: jobId, role, engine, reason });
    return out(null, ownEff ?? dflt, 'none', { code: ROLE_UNSET_CODE, job: jobId, role, engine, message });
  }
  if (trimmed(floor)) return out(trimmed(floor), ownEff ?? dflt, 'engine-floor');
  return out(null, ownEff ?? dflt, 'tool-decides');
}

const lazyProjectRolesFor = async (engine, projectDir) => (await import('./config.mjs')).projectRolesFor(engine, projectDir);
const lazyClaudeAuthForRoles = async () => (await import('./config.mjs')).claudeAuthForRoles();
const lazyStoreDir = async (key) => {
  try { return (await import('./artifacts.mjs')).readStoreMeta(key)?.path || null; } catch { return null; }
};

/**
 * What every ASYNC consumer calls: resolveJobModel with the job's scope applied. `ctx.scope`: `{ projectDir?,
 * projectKey?, workspace? }` (a projectKey alone maps to its store-meta dir for the team roles; the slot read gets the
 * scope as given). Roles: `ctx.roles`, else the project's team-layered roles (never in a workspace), else the person's.
 * The Claude sign-in: `ctx.claudeAuth`, else the sync memo; when that is 'unknown' and Worca's Claude default (or a
 * refusal) is at stake, the probe runs once and the pick is resolved again. `ctx.teamRoles` / `ctx.probeAuth` are the
 * test seams.
 */
export async function modelForJob(jobId, ctx = {}) {
  const { scope = null, teamRoles, probeAuth, roles: given, claudeAuth: auth, ...rest } = ctx;
  const engine = rest.engine || 'claude';
  let roles = given;
  if (roles === undefined) {
    let projectDir = scope?.projectDir || null;
    if (!projectDir && scope?.projectKey && !scope?.workspace) projectDir = await lazyStoreDir(scope.projectKey);
    if (projectDir && !scope?.workspace) {
      try { roles = (await (teamRoles ?? lazyProjectRolesFor)(engine, projectDir))?.roles; } catch { roles = undefined; }
    }
    if (roles === undefined) roles = modelRolesSetting();
  }
  const claudeAuth = auth ?? readAuth();
  const run = (a) => resolveJobModel(jobId, { ...rest, engine, scope, roles, claudeAuth: a });
  const pick = run(claudeAuth);
  if (engine === 'claude' && claudeAuth === 'unknown' && (pick.source === 'worca-default' || pick.refusal)) {
    let probed = 'unknown';
    try { probed = (await (probeAuth ?? lazyClaudeAuthForRoles)()) || 'unknown'; } catch { probed = 'unknown'; }
    if (probed !== 'unknown') return run(probed);
  }
  return pick;
}

/** modelForJob that throws a JobModelRefusal (status 409, code ROLE_UNSET_CODE) when the job has no model. */
export async function requireJobModel(jobId, ctx = {}) {
  const pick = await modelForJob(jobId, ctx);
  if (pick.refusal) throw new JobModelRefusal(pick.refusal);
  return pick;
}

/** Workspace scan's models: the stored pick, else the defaults with the scan job's pick (model-jobs.mjs
 *  `workspaceScan`: the Everyday tasks role, else Worca's default) as the scan model. Under "Let <tool> decide" or on a
 *  tool-decides engine `scanModel` is null: no model flag. The sub-agent alias (agentModel/agentEffort) keeps its
 *  default: aliases are role-less. Pure. */
export function jobScanModels(stored, defaults, pick) {
  if (stored) return stored;
  return { ...defaults, scanModel: pick?.model ?? null, scanEffort: pick?.effort ?? defaults.scanEffort };
}

/** The picks a Workspace scan on a non-Claude `engine` falls back to when no scan pick fits, in order, as
 *  `[source, pick]`, built from the job resolver's answer for `workspaceScan` (one resolver: dev's resolveJobModel):
 *  slot -> 'engine-setting', role -> 'role', worca-default -> 'engine-default', and "Let <tool> decide" (cli-decides)
 *  -> a 'role' pick with a null scan model (no model flag). No model (none, tool-decides) gives no pick: the scan asks.
 *  Claude (which has its own chain) gets [].
 *  @param {string} engine
 *  @param {{roles?:object, claudeAuth?:string, owners?:Function, inCatalog?:Function}} [deps] resolveJobModel's test seams
 *  @returns {Array<['engine-setting'|'role'|'engine-default', {engine:string, scanModel:(string|null), scanEffort:(string|null), agentModel:null, agentEffort:null}]>} */
export function scanFallbackPicks(engine, deps = {}) {
  if (!engine || engine === 'claude') return [];
  const seams = {};
  for (const k of ['roles', 'claudeAuth', 'owners', 'inCatalog']) if (deps[k] !== undefined) seams[k] = deps[k];
  const r = resolveJobModel('workspaceScan', { engine, scope: { workspace: true }, ...seams });
  const source = { slot: 'engine-setting', role: 'role', 'worca-default': 'engine-default', 'cli-decides': 'role' }[r.source];
  if (!source) return [];
  if (!r.model && r.source !== 'cli-decides') return [];
  return [[source, { engine, scanModel: r.model || null, scanEffort: r.effort || null, agentModel: null, agentEffort: null }]];
}

/** What a role shows when no source on this machine serves the team's model (D13, AC-5.3). */
export const NO_SOURCE_LINE = 'None of your sources offer it.';

/** The comparable form of an upstream model id: claude-opus-5.5, anthropic/claude-opus-5.5 and claude-opus-5-5 are one model. */
export function upstreamKey(id) {
  return String(id ?? '').trim().toLowerCase()
    .replace(/^[a-z0-9._-]+\//, '')     // vendor prefix (OpenRouter anthropic/…)
    .replace(/\[1m\]$/, '')
    .replace(/-\d{8}$/, '')             // dated snapshot
    .replace(/\./g, '-');
}

// Lower ranks win (D13's order): the harness sign-in, a Copilot import, an API-key / OpenRouter entry; a sign-in
// whose state is unknown last, so a probe gap never beats a source that is known to work.
const SOURCE_RANK = Object.freeze({ copilot: 1, openai: 2, anthropic: 2 });
const runsOnEngine = (r, engine) => (Array.isArray(r.harnesses) ? r.harnesses.includes(engine) : (r.engine || 'claude') === engine);
// Only a harness built-in (no `custom`) or the person's own entry (`custom: 'global'`, config.mjs listModels) may
// serve a team role. Policy, plugin and project rows are excluded: a team artifact must never pick a source it added.
const ownRow = (r) => !r.custom || r.custom === 'global';

/**
 * D13: the catalog entry that serves `upstream` on `engine` here, or why none does. Pure: `catalog` is listModels()
 * rows (bridged rows carry `bridged`, `upstreamModel`, `needsSignIn`), `claudeAuth` probeClaudeAuth().state.
 * @returns {{id:string, source:string}|{id:null, line:string}}
 */
export function mapUpstreamModel(upstream, engine, { catalog = [], claudeAuth = 'unknown' } = {}) {
  const want = upstreamKey(upstream);
  let best = null;
  for (const r of Array.isArray(catalog) ? catalog : []) {
    if (!r || typeof r.id !== 'string' || !want || !ownRow(r) || !runsOnEngine(r, engine)) continue;
    let rank = -1; let source = null;
    if (r.bridged) {
      if (!r.needsSignIn && upstreamKey(r.upstreamModel) === want) { rank = SOURCE_RANK[r.bridged] ?? 3; source = r.bridged; }
    } else if (!r.custom && upstreamKey(r.id) === want) {
      // A harness built-in (config.mjs PREDEFINED_MODELS / CODEX_BUILTIN_MODELS): served by that harness's own sign-in.
      const state = engine === 'claude' ? claudeAuth : 'signed-in';
      rank = state === 'signed-in' ? 0 : state === 'unknown' ? 4 : -1; source = 'signin';
    }
    if (rank >= 0 && (!best || rank < best.rank)) best = { id: r.id, source, rank };
  }
  return best ? { id: best.id, source: best.source } : { id: null, line: NO_SOURCE_LINE };
}

/**
 * D17: the upstream name a catalog id is shared as: the harness built-in id it stands for, or null. A Copilot or
 * OpenRouter entry for a built-in model shares the built-in id. A custom or unknown id is never shared (T24): it would
 * name a source of this machine and serve nobody else.
 */
export function shareUpstream(id, catalog = []) {
  const rows = Array.isArray(catalog) ? catalog : [];
  const row = rows.find((r) => r?.id === id);
  if (!row) return null;
  const raw = row.upstreamModel || id;
  const builtin = rows.find((r) => r && !r.bridged && !r.custom && upstreamKey(r.id) === upstreamKey(raw));
  return builtin ? builtin.id : null;
}

/**
 * D15: the roles runs on one project use for `engine`. `team` is the project's `models.roles` entry from
 * fieldsForRun ({ kind, value }) or null. Default: the person's own role wins. Soft: the team's does. A team role no
 * source serves is left out (the person's role or today's fallback applies) and listed in `unmapped`.
 */
export function projectRoles(engine, { user = {}, team = null, catalog = [], claudeAuth = 'unknown' } = {}) {
  const mine = isObj(user?.[engine]) ? user[engine] : {};
  const theirs = isObj(team?.value?.[engine]) ? team.value[engine] : {};
  const out = { ...mine }; const unmapped = [];
  for (const role of MODEL_ROLES) {
    const pick = theirs[role];
    if (!isObj(pick) || typeof pick.model !== 'string') continue;
    const mineSet = isObj(mine[role]) && (isCliDecides(mine[role]) || (typeof mine[role].model === 'string' && !!mine[role].model.trim()));
    if (team.kind !== 'soft' && mineSet) continue;
    const hit = mapUpstreamModel(pick.model, engine, { catalog, claudeAuth });
    if (!hit.id) { unmapped.push({ role, upstream: pick.model, line: hit.line }); continue; }
    out[role] = { model: hit.id, ...(pick.effort ? { effort: pick.effort } : {}) };
  }
  return { roles: { ...(isObj(user) ? user : {}), [engine]: out }, unmapped };
}
