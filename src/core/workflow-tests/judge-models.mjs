// src/core/workflow-tests/judge-models.mjs — Part 4 (plans/workflow-tests-part4-plan.md D87, D105, P4-Q2): the models that can check
// criteria (the Claude models of Worca's catalog) and the one Worca suggests: one the workflow's latest tries did not write with, so it
// does not mark its own work (board 2's hint).
import { listModels, listModelsNow, claudeAuthForRoles } from '../config.mjs';
import { resolveJobModel, roleUnsetMessage, roleAuthState } from '../model-roles.mjs';
import { runsOn, connectionLabel } from '../../shared/connections.mjs';
import { resolveModelEnv } from '../config.mjs';
import { PROVIDER_MODE_ENV_KEYS } from '../model-env.mjs';
import { brokerEnabled } from '../broker-client.mjs';
import { readUserSignIn } from '../engines/claude-sign-in.mjs';
import { carryOverModelEnv } from '../engines/claude.mjs';
import { manifestModels } from '../broker-routing.mjs';
import { findPipelineRowById } from '../artifacts.mjs';
import { getDb, prepare } from '../db.mjs';
import { testError } from './store.mjs';
import { lastJudgeModel } from './criteria-store.mjs';

const FAMILY = ['opus', 'fable', 'sonnet', 'haiku'];
const familyOf = (id) => { const i = FAMILY.findIndex((f) => String(id).toLowerCase().includes(`-${f}-`)); return i < 0 ? FAMILY.length : i; };
const plainId = (id) => String(id || '').toLowerCase().replace(/\[1m\]$/, '');

const CLOUDS = Object.freeze({ CLAUDE_CODE_USE_VERTEX: 'Google Vertex AI', CLAUDE_CODE_USE_BEDROCK: 'Amazon Bedrock', CLAUDE_CODE_USE_FOUNDRY: 'Microsoft Foundry' });
// The CLI's own rule (model-env.mjs `cliTruthy`, not exported): only 1, true, yes, on are on.
const isOn = (v) => typeof v === 'string' && ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
// `own`: the model's env. A cloud switch it sets itself (even to '0') is its own word, so an ambient one does not apply.
const cloudIn = (env, own = null) => { for (const k of PROVIDER_MODE_ENV_KEYS) if (env && isOn(env[k]) && !(own && k in own)) return CLOUDS[k]; return null; };
const has = (env, keys) => !!env && keys.some((k) => typeof env[k] === 'string' && env[k].trim());
const apiKeyIn = (env) => has(env, ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']);
const tokenIn = (env) => has(env, ['CLAUDE_CODE_OAUTH_TOKEN']);
const baseUrlIn = (env) => has(env, ['ANTHROPIC_BASE_URL']);
const safeModelEnv = (id) => { try { return resolveModelEnv(id); } catch { return undefined; } };
const userClaude = () => { try { const u = readUserSignIn(); return { env: (u && u.env) || {}, settings: (u && u.settings) || {} }; } catch { return { env: {}, settings: {} }; } };

/** N3 (P4-Q17): who pays for a check with `m`, as far as Worca can see, in P4-Q17's order: the broker; the model's own
 *  routing (a cloud, a key, its connection or endpoint); what is set where Worca runs; what is in the person's Claude Code
 *  settings (env, an `apiKeyHelper`, AWS commands); "Claude sign-in" last. Only key presence is read, never a value. Worca
 *  cannot see managed Claude Code settings; P4-Q17 says so. */
export function paysFor(m, { modelEnv, processEnv = process.env, userEnv = {}, userSettings = {} } = {}) {
  if (brokerEnabled(processEnv)) return "Worca's credential broker";
  // Your Claude Code settings env goes OVER the model env at spawn, except over Worca's in-process bridge (carryOverModelEnv,
  // engines/claude.mjs), so a cloud it switches on pays even when the model env turns that cloud off.
  const yours = carryOverModelEnv(modelEnv) ? cloudIn(userEnv) : '';
  const own = cloudIn(modelEnv);
  if (own) return own;
  if (yours) return `${yours}, set in your Claude Code settings`;
  const label = connectionLabel(m);
  if (label !== 'Claude sign-in' || (modelEnv && 'ANTHROPIC_BASE_URL' in modelEnv)) return label === 'Claude sign-in' ? 'Custom endpoint' : label;
  // A row that otherwise reads as signed in. The CLI drops a key when a cloud switch is on, so a cloud set elsewhere beats the
  // model's key; the model env goes over the env where Worca runs, so a switch it sets itself wins there.
  const here = cloudIn(processEnv, modelEnv);
  if (here) return `${here}, set where Worca runs`;
  if (apiKeyIn(modelEnv)) return "An API key in this model's settings";
  if (tokenIn(modelEnv)) return "A Claude sign-in token in this model's settings";
  if (baseUrlIn(processEnv)) return 'Custom endpoint, set where Worca runs';
  if (apiKeyIn(processEnv)) return 'An API key set where Worca runs';
  if (tokenIn(processEnv)) return 'A Claude sign-in token set where Worca runs';
  if (baseUrlIn(userEnv)) return 'Custom endpoint, set in your Claude Code settings';
  const st = userSettings || {};
  if (has(st, ['apiKeyHelper'])) return 'An API key helper in your Claude Code settings';
  if (has(st, ['awsAuthRefresh', 'awsCredentialExport'])) return 'Amazon Bedrock, set in your Claude Code settings';
  if (apiKeyIn(userEnv)) return 'An API key set in your Claude Code settings';
  if (tokenIn(userEnv)) return 'A Claude sign-in token set in your Claude Code settings';
  return 'Claude sign-in';
}

/** P4-Q2, P4-Q17: the catalog's models that run on Claude Code, whatever their connection, as `{ id, label, pays }` in the
 *  catalog's order. `pays` names who pays for a check with it (`paysFor`). The deps exist for tests. */
export function claudeModels(catalog, { envOf = safeModelEnv, processEnv = process.env, userEnv, userSettings, claudeAuth = roleAuthState() } = {}) {
  const u = userEnv === undefined || userSettings === undefined ? userClaude() : null;
  const uEnv = userEnv ?? u.env;
  const uSet = userSettings ?? u.settings;
  return (Array.isArray(catalog) ? catalog : []).filter((m) => m && typeof m.id === 'string' && !m.hidden && runsOn(m, 'claude'))
    .map((m) => {
      const pays = paysFor(m, { modelEnv: envOf(m.id), processEnv, userEnv: uEnv, userSettings: uSet });
      // Ready: no provider sign-in missing, and a row the Claude sign-in pays for only while Claude Code is not signed out.
      const ready = !m.needsSignIn && !(pays === 'Claude sign-in' && claudeAuth === 'signed-out');
      return { id: m.id, label: m.label || m.id, pays, ready };
    });
}

export function suggestJudgeModel(models, writers = new Set(), { deep = null } = {}) {
  const used = new Set([...writers].map(plainId));
  const ready = models.filter((m) => m && m.ready !== false);
  const follow = (m, suggested = true) => ({ ...m, suggested, follows: true });
  // 1. the Deep thinking role's model (or Worca's default for it), when listed, ready and not a writer
  const d = deep ? ready.find((m) => plainId(m.id) === plainId(deep)) : null;
  if (d && !used.has(plainId(d.id))) return follow(d);
  // 2. the family order over the ready, non-"(1M)" models, skipping writers
  const plain = ready.filter((m) => !/\[1m\]$/i.test(m.id));
  const pool = (plain.length ? plain : ready).map((m, i) => ({ m, i }))
    .sort((x, y) => familyOf(x.m.id) - familyOf(y.m.id) || x.i - y.i).map((x) => x.m);
  if (!pool.length) return null;
  const free = pool.find((m) => !used.has(plainId(m.id)));
  // 3. every ready model is a writer: the first one, not suggested
  return free ? follow(free) : follow(pool[0], false);
}

/** The models the workflow's latest 10 finished real tries wrote with (their run manifests, `pipelines.stepper`). */
export function writerModelsOf(workflowId, { limit = 10 } = {}) {
  getDb();
  const rows = prepare(`SELECT pipeline_id FROM wf_test_tries WHERE workflow_id = ? AND status IN ('passed', 'failed') AND mock = 0
      AND pipeline_id IS NOT NULL ORDER BY id DESC LIMIT ?`).all(workflowId, limit);
  const out = new Set();
  for (const r of rows) {
    const row = findPipelineRowById(r.pipeline_id);
    let stepper = null;
    try { stepper = row && row.stepper ? JSON.parse(row.stepper) : null; } catch { stepper = null; }
    if (stepper) manifestModels(stepper, out);
  }
  return out;
}

const FOLLOWED_TTL_MS = 10_000;
const followedMemo = new Map();   // `${workflowId}|${auth}` → { at, value }
/** Test seam: forget the memoised followed judges. */
export function _resetFollowedJudgeForTests() { followedMemo.clear(); }

/**
 * The model an example with criteria and no `judge.model` is checked with (the workflow-test judge job: the Deep
 * thinking role, else Worca's default), as suggestJudgeModel orders it: skipping writers and models that are not
 * ready. Sync (the readers are); the async callers warm the sign-in first (claudeAuthForRoles). Memoised 10 s per
 * workflow and sign-in state; `fresh` reads again. The judge runs in judgeScratch(), not a project: the person's roles.
 * @returns {{model:string|null, suggested:object|null, refusal:object|null}}
 */
export function followedJudge(workflowId, { catalog, writers, fresh = false } = {}) {
  const key = `${workflowId}|${roleAuthState()}`;
  const hit = followedMemo.get(key);
  if (!fresh && hit && Date.now() - hit.at < FOLLOWED_TTL_MS) return hit.value;
  const rows = catalog ?? listModelsNow();
  const pick = resolveJobModel('workflowTestJudge', { engine: 'claude' });
  const deep = pick.source === 'role' || pick.source === 'worca-default' ? pick.model : null;
  const models = claudeModels(rows);
  let w = writers;
  if (w === undefined) { try { w = writerModelsOf(workflowId); } catch { w = new Set(); } }
  // A Deep role on a hidden built-in still resolves (hidden only keeps it out of the pickers).
  const hidden = deep && !models.some((m) => plainId(m.id) === plainId(deep))
    ? claudeModels((Array.isArray(rows) ? rows : []).filter((m) => m && plainId(m.id) === plainId(deep)).map((m) => ({ ...m, hidden: false }))) : [];
  const suggested = suggestJudgeModel([...hidden, ...models], w, { deep });
  let refusal = null;
  if (!suggested) {
    const reason = pick.refusal ? (roleAuthState() === 'signed-out' ? 'signed-out' : 'no-default-here') : deep ? 'not-ready' : 'no-default-here';
    refusal = { code: 'model-role-unset', role: 'deep', message: roleUnsetMessage({ job: 'workflowTestJudge', role: 'deep', engine: 'claude', reason, model: deep }) };
  }
  // The ids a kept judge may still use (judgeModelOfExample): listed (a hidden Deep model too) and ready.
  const readyIds = new Set([...hidden, ...models].filter((m) => m.ready !== false).map((m) => plainId(m.id)));
  const value = { model: suggested ? suggested.id : null, suggested, refusal, readyIds };
  followedMemo.set(key, { at: Date.now(), value });
  return value;
}

/** The judge an example is checked with: its own stored `judge.model`; else (criteria and no judge) the model of its
 *  last answered check while that model is still listed and ready, so a new writer or a role change never moves an
 *  example whose checks are on record (its answers and trust are kept per model); else the followed one; else null.
 *  Sync. `deps.last` (workflowId, exampleId) => model|null is the test seam. */
export function judgeModelOfExample(ex, { last = lastJudgeModel } = {}) {
  if (!ex) return null;
  if (ex.judge && typeof ex.judge.model === 'string' && ex.judge.model) return ex.judge.model;
  const criteria = Array.isArray(ex.criteria) ? ex.criteria : [];
  if (!criteria.some((c) => String(c && typeof c === 'object' ? c.text : c || '').trim())) return null;
  const followed = followedJudge(ex.workflowId);
  let kept = null;
  if (ex.id != null) { try { kept = last(ex.workflowId, ex.id); } catch { kept = null; } }
  if (kept && followed.readyIds && followed.readyIds.has(plainId(kept))) return kept;
  return followed.model;
}

export async function judgeModelsView(workflowId, { catalog = () => listModels() } = {}) {
  try { await claudeAuthForRoles(); } catch { /* unknown */ }
  const rows = await catalog();
  const models = claudeModels(rows);
  const f = followedJudge(workflowId, { fresh: true, catalog: rows });
  return { models, suggested: f.suggested, refusal: f.refusal };
}

export async function checkJudgeModel(model, { catalog = () => listModels() } = {}) {
  // Validators ignore `hidden` (config.mjs: pickers skip it): a model saved before built-ins were hidden still validates.
  const rows = await catalog();
  if (!(Array.isArray(rows) ? rows : []).some((m) => m && m.id === model && typeof m.id === 'string' && runsOn(m, 'claude'))) {
    throw testError('pick one of the AI models in the list to check your criteria', 'BAD_REQUEST');
  }
}

/** A body `judge.model` is validated and kept; else `fields` unchanged: an unpinned example follows the Deep thinking
 *  role at check time (followedJudge), it is never pinned at save time. */
export async function withJudgeModel(workflowId, fields, was = null, { catalog = () => listModels() } = {}) {
  if (fields.judge && fields.judge.model) await checkJudgeModel(fields.judge.model, { catalog });
  return fields;
}
