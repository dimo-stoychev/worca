// ui/public/setup-assistant/answers.mjs — the setup guide's answers: the pure state helpers behind its seven steps
// (Welcome · Network · Harness · Models · Roles · Preferences · Review) and its Applying and Ready screens. No DOM.
// The answers open with the saved values (detection only fills blanks on a first start), are diffed against them, and
// only what changed is sent to POST /api/setup/apply.
import { ROLE_LABELS, MODEL_ROLES, ROLE_HARNESSES, isCliDecides, decidesLabel } from '../../../src/shared/model-roles.mjs';
import { CHAT_ENGINE_NAMES, engineLabel } from '../../../src/shared/engine-switch.mjs';
import { GHE_COM_ACCOUNT_TYPE, normalizeGheHost, copilotBlockHost } from '../../../src/shared/ghe-host.mjs';
import { runsOn } from '../../../src/shared/connections.mjs';
import { engineSetup } from '../../../src/shared/engine-setup.mjs';
import { LEVEL_INFO } from '../ui-level.mjs';
import { EXEC_ENV_CHOICES } from './step-preferences.mjs';

/** The guide's steps, in order. Applying and Ready are screens, not steps. */
export const GUIDE_STEPS = Object.freeze([
  Object.freeze({ id: 'welcome', label: 'Welcome' }),
  Object.freeze({ id: 'network', label: 'Network' }),
  Object.freeze({ id: 'harness', label: 'Harness' }),
  Object.freeze({ id: 'models', label: 'Models' }),
  Object.freeze({ id: 'roles', label: 'Roles' }),
  Object.freeze({ id: 'prefs', label: 'Preferences' }),
  Object.freeze({ id: 'review', label: 'Review' }),
]);
/** The old assistant's step ids, as links and app.js still name them. */
const OLD_STEP = Object.freeze({ check: 'welcome', access: 'models', work: 'prefs' });
const SCREENS = Object.freeze(['apply', 'ready']);
/** A step id as the guide knows it: an old id aliases to its new step; an unknown value is Welcome. */
export function stepId(s) {
  if (typeof s !== 'string') return 'welcome';
  if (Object.hasOwn(OLD_STEP, s)) return OLD_STEP[s];
  return GUIDE_STEPS.some((g) => g.id === s) || SCREENS.includes(s) ? s : 'welcome';
}

/** A proxy test pass counts this long: under the server's TESTED_TTL_MS (src/core/proxy-host.mjs, 10 min). */
export const TEST_PASS_MS = 9 * 60_000;
const WORK_KEYS = Object.freeze(['uiLevel', 'pipelineCostLimitUsd', 'totalCostLimitUsd', 'costLimitResetPeriod', 'autoGeneratePrDescription', 'smartNaming', 'runEngine',
  'hideBuiltinModels', 'sync', 'networkWait', 'execEnv']);
/** The work keys the Preferences step owns: every one but the run harness, which is the Harness step's. */
const PREF_KEYS = Object.freeze(WORK_KEYS.filter((k) => k !== 'runEngine'));
/** The most ids one import list holds: the server's MAX_IMPORT_IDS (src/core/setup/apply.mjs). */
const MAX_IMPORTS = 200;
/** The Review line when a team's values already match what is saved (T17). */
export const TEAM_MATCHES_LINE = "Your setup already matches your team's recommendation.";
/** The Review line when the notice's policy home is no longer cached by the time the dialog loads (T17). */
export const TEAM_GONE_LINE = "Your team's setup is no longer available.";
/** The Review line when a re-run or a fix-it visit changed nothing: Finish keeps the setup as it is. */
export const NO_CHANGES_LINE = 'No changes to apply. Your current setup is kept.';
/** The browser's record of the team setup hashes it has shown (T15): { [policy home]: hash }. */
export const TEAM_SEEN_KEY = 'worca-cc.teamSetupSeen';
/** The account-menu notice for the first home whose Setup hash this browser has not seen, or null (D15, AC-5.7). */
export function teamNotice(homes = [], seen = {}) {
  for (const h of Array.isArray(homes) ? homes : []) {
    if (!h?.home || !h.hash || !Array.isArray(h.keys) || !h.keys.length || seen?.[h.home] === h.hash) continue;
    return { home: h.home, hash: h.hash, label: seen?.[h.home] ? 'Your team updated the recommended setup' : 'Your team has a recommended setup' };
  }
  return null;
}
/** Failed steps whose retry needs the proxy password again: the server saves it only in proxy-login (A24). */
export const LOGIN_RETRY_STEPS = Object.freeze(['proxy-swap', 'proxy-login']);

/** An http(s) URL as a string, or null: the only hrefs the broker link may carry (security-2-3). */
export function safeHttpUrl(v) {
  try { const u = new URL(String(v ?? '')); return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null; }
  catch { return null; }
}

/** The key a proxy test pass is recorded under: the values the test sent, the account included (A11). */
export function proxyKey(n) {
  const host = String(n.host || '').trim(); const auth = n.auth || 'auto';
  return JSON.stringify({ upstream: host ? `http://${host}:${String(n.port || '').trim() || '8080'}` : null, auth, noProxy: String(n.noProxy || '').trim() || null,
    account: auth === 'auto' ? `${String(n.domain || '').trim()}\\${String(n.user || '').trim()}` : null });
}
/** The login typed on Network, or null: it rides the Test and the network apply, never anything else. */
function typedLogin(n) {
  return n.mode === 'proxy' && n.auth === 'auto' && n.password ? { domain: n.domain.trim(), user: n.user.trim(), password: n.password } : null;
}
/** The one line the guide shows once Continue on Network saved it (the network group applies on Continue). */
export function networkSavedLine(n) { return n.mode === 'proxy' ? 'The corporate proxy is saved and on.' : 'Direct connection saved.'; }

/** Order-blind deep equality (the server's sameValue, src/core/setup/apply.mjs:61, for plain JSON); null == undefined. */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] != null); const kb = Object.keys(b).filter((k) => b[k] != null);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const checkOf = (detect, id) => (detect?.checks || []).find((c) => c?.id === id);
const uniq = (list) => [...new Set(list)];
const capped = (list) => uniq((Array.isArray(list) ? list : []).filter((x) => typeof x === 'string' && x)).slice(0, MAX_IMPORTS);

// ── harnesses ──

/** Harness names that must not read like something else in the guide: the Copilot CLI is not the Copilot provider. */
export const HARNESS_NAMES = Object.freeze({ copilot: 'GitHub Copilot CLI' });
/** A harness's display name in the guide. */
export function harnessName(h) { return Object.hasOwn(HARNESS_NAMES, h) ? HARNESS_NAMES[h] : engineLabel(h); }
/** The harness runs start on. */
export function runHarness(answers) { return answers?.work?.runEngine || 'claude'; }
/**
 * Whether a Models gate for a card drawn on Claude Code's tab would block (nextGate's Copilot host, host move and
 * sign-in lines, and the OpenAI-compatible address).
 */
function claudeCardBlocks(answers, saved) {
  const a = answers?.access;
  if (!a) return false;
  if (a.copilot && !saved?.providers?.broker?.enabled && (!copilotAnswerHost(a) || copilotHostMove(saved, answers))) return true;
  if (a.copilot && !a.copilotConnected) return true;
  return !!a.openai && !String(a.openaiUrl || '').trim();
}
/**
 * Models' tabs and the one on screen (`tab` is the person's pick, S.tab). One tab per picked harness, else the run
 * harness. The provider cards live on Claude Code's tab, so while a gate for one of them would block (claudeCardBlocks),
 * while Copilot is asked for by a fix-it link (`copilotAsked`), or once the tab was added (`kept`) while one of its cards
 * is open, Claude Code is a tab, and the one opened, even when it is not picked: Models never gates on a card that is
 * not on screen, and a card the person is working on never vanishes. `added` says Claude Code was added (unpicked).
 */
export function modelsTab(answers, tab = null, { saved = null, copilotAsked = false, kept = false } = {}) {
  const picked = answers?.harness?.picked || [];
  const run = runHarness(answers);
  const tabs = picked.length ? [...picked] : [run];
  const a = answers?.access;
  const cardOpen = !!(a?.copilot || a?.openai || a?.anthropic);
  const added = !tabs.includes('claude') && (claudeCardBlocks(answers, saved) || (!!a?.copilot && copilotAsked) || (kept && cardOpen));
  if (added) tabs.unshift('claude');
  return { tabs, tab: tabs.includes(tab) ? tab : added ? 'claude' : tabs.includes(run) ? run : tabs[0], added };
}
/** The command that signs a harness in, once, in a terminal; null when there is none. */
export function signInCommand(name) {
  if (Object.hasOwn(CLI_ONLY, name)) return CLI_ONLY[name].signIn;
  return engineSetup(name)?.signIn?.commands?.[0] || null;
}
/** The harnesses with no chat, so with no entry in ENGINE_SETUP: what to install and the sign-in command (docs/models.md). */
const CLI_ONLY = Object.freeze({
  cursor: Object.freeze({ install: 'Install the Cursor CLI (cursor-agent).', signIn: 'cursor-agent login' }),
  gemini: Object.freeze({ install: 'Install the Antigravity CLI (agy).', signIn: 'agy login' }),
});
/** The harnesses the Models step must find models for before it goes on: the others never block it. */
const GATED_HARNESSES = Object.freeze(['claude', 'codex', 'copilot']);

/**
 * The machine check's harness cards, in ROLE_HARNESSES order. Ready = pickable: its engines entry is ready, or it is
 * Claude Code and the claude row says it is installed (it can take provider models without its own sign-in). Missing:
 * the engine was not found. The rest are not ready, with the reason and the sign-in command. A harness in `picked`
 * that is not ready (a saved run harness) stays in `ready` with `notReady: true`, so its card never hides.
 * With no detect answer: Claude Code is ready, the rest missing.
 */
export function harnessCards(detect, { catalog = [], picked = [] } = {}) {
  const engines = checkOf(detect, 'harnesses')?.facts?.engines || [];
  const claudeRow = checkOf(detect, 'claude');
  const out = { ready: [], notReady: [], missing: [] };
  for (const name of ROLE_HARNESSES) {
    const label = harnessName(name);
    const e = engines.find((x) => x?.name === name);
    const isClaude = name === 'claude';
    const builtIn = builtInModels(catalog, name).length;
    let state;
    if (!detect) state = isClaude ? 'ready' : 'missing';
    else if (e?.ready) state = 'ready';
    else if (isClaude && (claudeRow?.facts?.installed === true || claudeRow?.state === 'ok')) state = 'ready';
    else if (isClaude && !e && !claudeRow) state = 'ready';   // nothing checked it: never hide the default harness
    else if (e?.cause === 'missing' || (isClaude && claudeRow?.facts?.installed === false) || (!e && !isClaude)) state = 'missing';
    else state = 'not-ready';
    if (state === 'ready') {
      const auth = claudeRow?.facts?.auth;
      const signedIn = isClaude ? (claudeRow?.state === 'ok' || auth === 'signed-in' ? true : auth === 'signed-out' ? false : null) : (e?.ready ? true : null);
      out.ready.push({ name, label, builtIn, signedIn });
      continue;
    }
    const line = e?.cause === 'signin' ? `Not signed in. ${label} runs only on its own sign-in.`
      : e?.broker ? e.line : 'Installed, but it did not start when Worca checked it.';
    if (picked.includes(name)) {
      out.ready.push({ name, label, builtIn, signedIn: e?.cause === 'signin' ? false : null, notReady: true, line, command: signInCommand(name) });
      continue;
    }
    if (state === 'missing') {
      const install = engineSetup(name)?.install?.[0] || null;
      out.missing.push(Object.hasOwn(CLI_ONLY, name) ? { name, label, install: null, text: CLI_ONLY[name].install } : { name, label, install });
    } else out.notReady.push({ name, label, line, command: signInCommand(name) });
  }
  return out;
}
/** The harnesses a person can pick on this machine (ready, never a kept not-ready card). */
const pickableHarnesses = (detect) => harnessCards(detect).ready.map((c) => c.name);

/** A harness's built-in catalog rows (custom === false); a hidden row counts only with `hidden`. */
export function builtInModels(catalog, h, { hidden = false } = {}) {
  return (Array.isArray(catalog) ? catalog : []).filter((m) => m && m.custom === false && (m.engine || 'claude') === h && (hidden || !m.hidden));
}

/**
 * Up to three built-in rows for a harness: its role defaults first (deep, everyday, quick; no repeats), filled up
 * with its first built-in rows. Only Claude Code and Codex have role defaults.
 */
export function featuredModels(catalog, h, roleDefaults) {
  const all = builtInModels(catalog, h, { hidden: true });
  const out = [];
  for (const r of MODEL_ROLES) {
    const row = all.find((m) => m.id === roleDefaults?.[h]?.[r]?.model);
    if (row && !out.includes(row)) out.push(row);
  }
  for (const row of builtInModels(catalog, h)) { if (out.length >= 3) break; if (!out.includes(row)) out.push(row); }
  return out.slice(0, 3);
}

/** Whether a harness's own built-in models can run: Claude's need its sign-in, an API key or an Anthropic-compatible
 *  provider; every other harness's need it to be ready. An unchecked Claude counts as usable. */
function builtInsUsable(h, answers, detect) {
  if (h !== 'claude') return pickableHarnesses(detect).includes(h);
  const c = checkOf(detect, 'claude'); const a = answers?.access || {};
  return !c || c.state === 'ok' || checkOf(detect, 'apiKey')?.state === 'ok' || !!(a.anthropic && String(a.anthropicUrl || '').trim());
}
const SOURCES = Object.freeze(['copilot', 'openai', 'anthropic']);

/**
 * The models a harness would have with these answers: its built-ins when usable, the catalog's custom rows that run on
 * it (a row's `engine` is only the first of its harnesses), and for Claude only the Copilot models still to import and
 * the OpenAI-compatible ids picked (pending). `ctx.openaiModels` (the endpoint's rows `{ id, catalogId, name }`) names
 * a pick's catalog id.
 */
export function harnessModels(h, answers, { saved, detect = null, catalog, copilotModels = [], openaiModels = [] } = {}, { hidden = false } = {}) {
  const rows = Array.isArray(catalog) ? catalog : saved?.catalog || [];
  const a = answers?.access || {};
  const out = [];
  const add = (m) => { if (!out.some((x) => x.id === m.id)) out.push(m); };
  if (builtInsUsable(h, answers, detect)) for (const m of builtInModels(rows, h, { hidden })) add({ id: m.id, label: m.label || m.id, source: 'built-in', pending: false });
  for (const m of rows) {
    if (!m || m.custom === false || !runsOn(m, h)) continue;
    add({ id: m.id, label: m.label || m.id, source: SOURCES.includes(m.bridged) ? m.bridged : 'other', pending: false });
  }
  if (h === 'claude') {
    if (a.copilot) {
      const pending = pendingCopilotModels(copilotModels);
      for (const x of a.importModels || []) {
        const id = `copilot-${x}`;
        add({ id, label: pending.find((p) => p.id === id)?.label || x, source: 'copilot', pending: true });
      }
    }
    if (a.openai) {
      for (const x of a.openaiImportModels || []) {
        const row = (openaiModels || []).find((m) => m?.id === x);
        add({ id: row?.catalogId || x, label: row?.name || x, source: 'openai', pending: true });
      }
    }
  }
  return out;
}
/** How many models a harness would have with these answers. */
export function harnessModelCount(h, answers, ctx, opts) { return harnessModels(h, answers, ctx, opts).length; }

// ── the answers ──

/**
 * The answers the guide opens with. `saved` = { settings, proxy, providers, catalog } as loaded; `detect` = the
 * /api/setup/detect answer (or null). Saved values always win; on `entry: 'first'` detection fills only a
 * blank: a proxy host from HTTPS_PROXY, and the corporate mode when there is no direct route (D19).
 * `step` (read through stepId) 'models' on a fix-it entry switches Copilot on, since the pill was a Copilot sign-in (AC-4.5).
 * `team` = { values, keys, unmapped } from GET /api/setup/team: on 'first' it fills only blanks (D19: saved values
 * win); on 'team' it replaces the answers for the team's keys (T17). `null` on 'team': the home is gone.
 * `savedKeys` = the keys settings.json really holds (GET /api/setup/team): GET /api/settings fills in defaults, so
 * "blank" is "not saved", not "null" (webui-1). Without it, a null answer is blank. A team record (sync,
 * networkWait…) is merged over the saved one: the team names only the sub-keys it recommends (webui-3).
 * `harness.picked` (UI only, never sent): the run harness, else Claude Code when pickable, else the first ready one;
 * plus each other pickable harness with a role saved in settings.json.
 */
export function initialAnswers({ saved, detect = null, entry = 'first', step = null, team = undefined, savedKeys = null }) {
  const a = answersFrom(saved, detect, entry, stepId(step));
  a.found.team = [];
  const roles = team?.values?.models?.modelRoles || {};
  for (const [harness, picks] of Object.entries(roles)) {
    for (const [role, pick] of Object.entries(picks || {})) {
      const blank = !a.models.modelRoles?.[harness]?.[role]?.model;
      if (entry === 'team' || (entry === 'first' && blank)) { ((a.models.modelRoles[harness] ||= {})[role]) = { ...pick }; a.found.team.push(`models.modelRoles.${harness}.${role}`); }
    }
  }
  for (const [k, v] of Object.entries(team?.values?.work || {})) {
    if (!WORK_KEYS.includes(k)) continue;
    const blank = Array.isArray(savedKeys) ? !savedKeys.includes(k) : a.work[k] == null;
    if (entry !== 'team' && !(entry === 'first' && blank)) continue;
    a.work[k] = isRecord(v) && isRecord(a.work[k]) ? { ...a.work[k], ...structuredClone(v) } : structuredClone(v);
    a.found.team.push(`work.${k}`);
  }
  // #1450: each empty Claude Code / Codex role starts on Worca's default (GET /api/settings roleDefaults), so the
  // person sees and saves a model for it; a saved or team role is never replaced, nor a "Let <tool> decide".
  a.found.defaults = [];
  const st = saved.settings || {};
  for (const [harness, picks] of Object.entries(isRecord(st.roleDefaults) ? st.roleDefaults : {})) {
    if (harness === 'claude' && st.claudeAuth === 'signed-out') continue;
    for (const [role, pick] of Object.entries(picks || {})) {
      const cur = a.models.modelRoles?.[harness]?.[role];
      if (!pick?.model || (cur && (cur.model || isCliDecides(cur)))) continue;
      ((a.models.modelRoles[harness] ||= {})[role]) = { model: pick.model };
      a.found.defaults.push(`models.modelRoles.${harness}.${role}`);
    }
  }
  a.found.unmapped = Array.isArray(team?.unmapped) ? team.unmapped : [];
  a.found.teamGone = entry === 'team' && team === null;   // the home vanished between the menu click and the load (ux-2-4)
  a.harness = { picked: pickedHarnesses(a.work.runEngine, st.modelRoles, detect) };
  return a;
}
/** The harnesses the answers start with. Saved roles are read from settings.json, never from the answers: #1450 fills
 *  the Claude Code and Codex roles there for everyone. */
function pickedHarnesses(runEngine, savedRoles, detect) {
  const pickable = pickableHarnesses(detect);
  const first = runEngine || (pickable.includes('claude') ? 'claude' : pickable[0]);
  const hasRole = (h) => Object.values(isRecord(savedRoles?.[h]) ? savedRoles[h] : {}).some((v) => v && (v.model || isCliDecides(v)));
  const picked = new Set(first ? [first] : []);
  for (const h of pickable) if (hasRole(h)) picked.add(h);
  return ROLE_HARNESSES.filter((h) => picked.has(h)).concat([...picked].filter((h) => !ROLE_HARNESSES.includes(h)));
}
/** Whether `/api/providers` says Copilot is signed in: here, or on the credential broker's key page. */
const copilotConnectedIn = (pv) => !!pv?.copilot?.connected || pv?.broker?.providers?.copilot?.state === 'set';

export { normalizeGheHost };
/** The GitHub host a Copilot plan signs in to, by the server's rule: github.com, or the GHE.com tenant (null = no usable host). */
export function copilotHostOf(accountType, host) {
  return copilotBlockHost({ accountType, enterpriseHost: host });
}
/** The GitHub host the Copilot answers name. */
const copilotAnswerHost = (a) => copilotHostOf(a.copilotAccount, a.copilotHost);
/** The Copilot account and tenant host answers a saved providers payload stands for. */
const savedCopilotAnswers = (pv) => ({ copilotAccount: pv?.copilot?.accountType || 'individual', copilotHost: pv?.copilot?.enterpriseHost || '' });
/** The Host field's gate reason and refusal. */
export const GHE_HOST_LINE = 'Enter your GHE.com tenant, like acme.ghe.com';
/** The gate reason while a signed-in account's plan or host asks to move to another GitHub host. */
export const COPILOT_MOVE_LINE = 'Switch and sign in, or cancel the switch, to continue';
/**
 * `{ from, to }` when the plan and host on screen move a connected account to another GitHub host (the server signs the
 * account out in the same write), else null. `from` is where the saved sign-in lives (null: a tenant setting without a
 * usable host); `to` is null while the typed host is not valid yet. No move with the credential broker on.
 */
export function copilotHostMove(saved, answers) {
  const pv = saved?.providers || {}; const a = answers?.access;
  if (pv.broker?.enabled || !a?.copilot || !a.copilotConnected) return null;
  const from = pv.copilot?.githubHost || (pv.copilot?.accountType === 'ghe-com' ? null : 'github.com');
  const to = copilotHostOf(a.copilotAccount, a.copilotHost);
  return to !== from ? { from, to } : null;
}
function answersFrom(saved, detect, entry, step) {
  const s = saved.settings || {}; const p = saved.proxy?.settings || {}; const pv = saved.providers || {};
  let host = ''; let port = '';
  if (p.upstream) { try { const u = new URL(p.upstream); host = u.hostname; port = u.port || '80'; } catch { /* left blank */ } }
  let mode = p.enabled === true ? 'proxy' : 'direct'; let found = null;
  if (entry === 'first' && !p.enabled) {
    const envHost = checkOf(detect, 'proxyEnv')?.facts?.host;
    if (envHost) { const [h, pt] = String(envHost).split(':'); host ||= h; port ||= pt || ''; mode = 'proxy'; found = `${host}:${port || '8080'}`; }
    else if (checkOf(detect, 'direct')?.state === 'no') mode = 'proxy';
  }
  const cpConnected = copilotConnectedIn(pv);
  return {
    network: { mode, host, port, auth: p.auth || 'auto', noProxy: Array.isArray(p.noProxy) ? p.noProxy.join(', ') : (p.noProxy || ''),
      domain: saved.proxy?.login?.domain || '', user: saved.proxy?.login?.user || '', password: '', fixedPort: p.fixedPort ? String(p.fixedPort) : '', timeouts: p.timeouts || {} },
    access: {
      copilot: cpConnected || (entry === 'fix' && step === 'models'),
      ...savedCopilotAnswers(pv), copilotConnected: cpConnected, copilotLogin: pv.copilot?.login || '',
      openai: !!pv.openai?.configured, openaiUrl: pv.openai?.baseUrl || '', openaiKey: '',
      anthropic: !!pv.anthropic?.configured, anthropicUrl: pv.anthropic?.baseUrl || '', anthropicKey: '',
      importModels: [], pickedImports: [], openaiImportModels: [],
    },
    models: { modelRoles: structuredClone(s.modelRoles || {}), askModel: structuredClone(s.askModels?.[askEngineOf(s)] ?? null), testRoles: true },
    work: Object.fromEntries(WORK_KEYS.map((k) => [k, structuredClone(s[k] ?? null)])),
    // The Labs flag behind Smart run names (GET /api/settings resolves it); the guide sets it through the flag service.
    flags: { smartRunNaming: s.flags?.smartRunNaming === true },
    // Not an answer: what detection found (A22). Kept out of the diff by buildApplyBody.
    found: { proxy: found, claude: entry === 'first' && checkOf(detect, 'claude')?.state === 'ok' },
  };
}

/** The proxy patch the answers stand for (the Network proxy card's patchOf shape). */
function networkPatch(n) {
  if (n.mode === 'direct') return { enabled: false };
  const k = JSON.parse(proxyKey(n));
  return { enabled: true, upstream: k.upstream, auth: k.auth, noProxy: k.noProxy,
    ...(n.fixedPort ? { fixedPort: Number(n.fixedPort) } : {}), ...(Object.keys(n.timeouts || {}).length ? { timeouts: n.timeouts } : {}) };
}
function savedNetworkPatch(saved) {
  const p = saved.proxy?.settings || {};
  if (p.enabled !== true) return { enabled: false };
  // An empty saved list is no list: proxyKey sends null for blank direct hosts, so [] must read as null too.
  return { enabled: true, upstream: p.upstream || null, auth: p.auth || 'auto', noProxy: (Array.isArray(p.noProxy) ? p.noProxy.join(', ') : p.noProxy) || null,
    ...(p.fixedPort ? { fixedPort: p.fixedPort } : {}), ...(p.timeouts && Object.keys(p.timeouts).length ? { timeouts: p.timeouts } : {}) };
}

/** The engine Chat's new chats start on, as saved (askEngine, D17; unset or unknown = Claude): the Chat field's slot. */
export function askEngineOf(settings = {}) { return CHAT_ENGINE_NAMES.includes(settings?.askEngine) ? settings.askEngine : 'claude'; }
/** What an empty Chat field means: the Everyday tasks role where roles exist (withRole), else the engine's own default. */
const chatFallback = (engine) => (ROLE_HARNESSES.includes(engine) ? 'same as Everyday tasks' : `${engineLabel(engine)}'s default model`);

/**
 * The modelRoles patch (A10): every harness/role whose answer differs from the saved one, with the answer,
 * or null when the answer cleared a saved role. nextModelRoles (src/core/settings.mjs:1448) merges it.
 */
export function rolePatch(saved = {}, now = {}) {
  const patch = {};
  for (const h of new Set([...Object.keys(saved || {}), ...Object.keys(now || {})])) {
    for (const r of MODEL_ROLES) {
      const a = now?.[h]?.[r] ?? null; const b = saved?.[h]?.[r] ?? null;
      if (!same(a, b)) (patch[h] ||= {})[r] = a;
    }
  }
  return patch;
}

/**
 * The POST /api/setup/apply body: only the groups and fields that differ from `saved` (A9, D19). A typed
 * password always rides (it is never saved where the client can read it); an empty or blank key never does.
 * The OpenAI-compatible picks ride as access.openai.importModels; `harness` and `access.pickedImports` never ride.
 */
export function buildApplyBody(saved, answers) {
  const body = {};
  const net = networkPatch(answers.network);
  if (!same(net, savedNetworkPatch(saved))) (body.network ||= {}).networkProxy = net;
  const login = typedLogin(answers.network);
  if (login) (body.network ||= {}).login = login;
  const a = answers.access; const pv = saved.providers || {};
  const cpSaved = copilotConnectedIn(pv);
  if (pv.broker?.enabled) {
    // The sign-in is kept on the key page: the server refuses signIn, and the Plan control is hidden, so only the imports ride.
    if (a.copilot && a.importModels.length) body.access = { ...body.access, copilot: { importModels: a.importModels } };
  } else if (a.copilot) {
    // Apply never moves a sign-in, or a saved GHE.com tenant, to another GitHub host: that would sign out with no question.
    // Only Sign in and Switch and sign in move it. So an answer kept across a re-read of the saved settings
    // (load({ keepAnswers: true })) never moves a tenant saved elsewhere either. An unchanged account type is left out: the
    // server re-checks a tenant's host whenever accountType is sent, so a tenant without a usable host would refuse the
    // whole Apply over an import. The raw trimmed host is for a bypassed gate: the server refuses it as a field error.
    const savedType = pv.copilot?.accountType || 'individual';
    const moves = copilotAnswerHost(a) !== copilotBlockHost(pv.copilot);
    const account = moves && (cpSaved || a.copilotConnected || savedType === GHE_COM_ACCOUNT_TYPE) ? {} : {
      ...(a.copilotAccount !== savedType ? { accountType: a.copilotAccount } : {}),
      ...(moves && a.copilotAccount === GHE_COM_ACCOUNT_TYPE ? { enterpriseHost: normalizeGheHost(a.copilotHost) || a.copilotHost.trim() } : {}),
    };
    if ((a.copilotConnected && !cpSaved) || Object.keys(account).length || a.importModels.length) {
      body.access = { ...body.access, copilot: { ...account, signIn: true, ...(a.importModels.length ? { importModels: a.importModels } : {}) } };
    }
  }
  for (const name of ['openai', 'anthropic']) {
    if (!a[name]) continue;
    const url = a[`${name}Url`].trim(); const key = a[`${name}Key`].trim();
    // The server's import step reads the address and the key the provider has saved: a typed key rides in the same body.
    const imports = name === 'openai' ? capped(a.openaiImportModels) : [];
    const patch = { ...(url !== (pv[name]?.baseUrl || '') ? { baseUrl: url } : {}), ...(key ? { apiKey: key } : {}), ...(imports.length ? { importModels: imports } : {}) };
    if (Object.keys(patch).length) body.access = { ...body.access, [name]: patch };
  }
  if (a.vault === 'move') body.access = { ...body.access, vault: 'move' };   // the vault-move step (src/core/setup/apply.mjs)
  const models = {};
  const roles = rolePatch(saved.settings?.modelRoles || {}, answers.models.modelRoles);
  if (Object.keys(roles).length) Object.assign(models, { modelRoles: roles, testRoles: answers.models.testRoles });
  // Chat's model on its saved engine: sent only when it differs; null clears it so Chat follows Everyday again.
  const chatEngine = askEngineOf(saved.settings);
  const chat = answers.models.askModel ?? null;
  if (!same(chat, saved.settings?.askModels?.[chatEngine] ?? null)) models.askModels = { [chatEngine]: chat };
  if (Object.keys(models).length) body.models = models;
  for (const k of WORK_KEYS) {
    if (!same(answers.work[k], saved.settings?.[k] ?? null)) (body.work ||= {})[k] = answers.work[k];
  }
  const flagOn = answers.flags?.smartRunNaming === true;
  if (flagOn !== (saved.settings?.flags?.smartRunNaming === true)) body.flags = { smartRunNaming: flagOn };
  return body;
}

/** Smart run names reads on only when the Labs flag and both suggestions are on: one rule for the switch and the Review line. */
export function smartNamesOn(answers) {
  const naming = answers.work?.smartNaming || {};
  return answers.flags?.smartRunNaming === true && naming.suggestTitle !== false && naming.suggestBranch !== false;
}
/** Why the Smart run names switch cannot change (the Labs wording), or null. `saved.flags` is the GET /api/flags list. */
export function smartNamingLock(saved) {
  return (saved?.flags || []).find((f) => f.key === 'smartRunNaming')?.locked ? 'Locked by WORCA_FLAGS' : null;
}

// ── Roles: the three choices ──

/** A harness's short name, as "Let <name> decide" says it. */
export const harnessShort = (h) => (h === 'codex' ? 'Codex' : h === 'copilot' ? 'Copilot' : engineLabel(h).replace(/ \(.*\)$/, ''));
/** Whether Worca has a default model for every role of harness `h` (Claude Code and Codex, src/core/role-defaults.mjs). */
export function hasWorcaPicks(h, saved) {
  const d = saved?.settings?.roleDefaults?.[h];
  return MODEL_ROLES.every((r) => !!d?.[r]?.model);
}
/** Worca's picks cannot run while Claude Code is signed out: the roles then stay empty, which means the same picks later. */
export const picksNeedSignIn = (h, saved) => h === 'claude' && saved?.settings?.claudeAuth === 'signed-out';
/**
 * Which of the Roles step's three choices the answers of harness `h` (the run harness) stand for. 'worca': every role
 * is empty or Worca's own pick (on a harness without picks: the harness decides). 'one': the same model and effort
 * everywhere. Else 'each'.
 */
export function rolesMode(answers, saved, h = runHarness(answers)) {
  const now = MODEL_ROLES.map((r) => answers?.models?.modelRoles?.[h]?.[r] || null);
  const picks = hasWorcaPicks(h, saved);
  const asWorca = (v, r) => !v || (picks ? same(v, { model: saved.settings.roleDefaults[h][r].model }) : isCliDecides(v));
  if (now.every((v, i) => asWorca(v, MODEL_ROLES[i]))) return 'worca';
  if (now.every((v) => v?.model && same(v, now[0]))) return 'one';
  return 'each';
}
/** The roles of `h` for the first choice: Worca's picks, or none while they cannot run and where the harness decides. */
export function worcaRoles(h, saved) {
  if (!hasWorcaPicks(h, saved) || picksNeedSignIn(h, saved)) return {};
  return Object.fromEntries(MODEL_ROLES.map((r) => [r, { model: saved.settings.roleDefaults[h][r].model }]));
}

/** The effort ids as words, in the Roles step's track and on Review. */
export const EFFORT_LABELS = Object.freeze({ none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'X-high', max: 'Max', ultra: 'Ultra' });

/** The spending limits in words: "no spending limit", "$5 per run", "$5 per run, $50 monthly". */
export function limitWords(w) {
  const parts = [];
  if (w.pipelineCostLimitUsd != null) parts.push(`$${w.pipelineCostLimitUsd} per run`);
  if (w.totalCostLimitUsd != null) parts.push(`$${w.totalCostLimitUsd} ${w.costLimitResetPeriod === 'weekly' ? 'weekly' : 'monthly'}`);
  return parts.join(', ') || 'no spending limit';
}

/** A catalog id → its label: the catalog, then the Copilot models still to import. */
function labeller(catalog, copilotModels) {
  const all = [...(Array.isArray(catalog) ? catalog : []), ...pendingCopilotModels(copilotModels)];
  return (id) => all.find((m) => m?.id === id)?.label || id;
}

/**
 * Review rows, one per step that writes something, in order: network, harness, models, roles, prefs. Each is
 * `{ step, group, label, changed, team, value, line, lines? }`: `changed` when the body would carry it (D19), `team`
 * when the team filled one of its keys (per row: runEngine marks Harness only), `value` the row's words and `line`
 * the smaller line under them. Roles also keeps `lines`, one per role and one for Chat, by model id.
 */
export function diffRows(saved, answers, { detect = null, catalog, copilotModels = [], openaiModels = [] } = {}) {
  const rows = Array.isArray(catalog) ? catalog : saved.catalog || [];
  const ctx = { saved, detect, catalog: rows, copilotModels, openaiModels };
  const body = buildApplyBody(saved, answers); const n = answers.network; const a = answers.access; const w = answers.work;
  const labelOf = labeller(rows, copilotModels);
  const picked = answers.harness?.picked || [];
  const run = runHarness(answers);
  const workSent = Object.keys(body.work || {});
  const team = answers.found?.team || [];

  const claudeRow = checkOf(detect, 'claude');
  const builtIn = picked.includes('claude') && claudeRow && claudeRow.state !== 'ok' ? 'Built in (not signed in)' : 'Built in';
  const tenant = a.copilotAccount === GHE_COM_ACCOUNT_TYPE ? copilotAnswerHost(a) : null;
  const sources = [builtIn, a.copilot && (tenant ? `GitHub Copilot (${tenant})` : 'GitHub Copilot'), a.openai && 'OpenAI-compatible', a.anthropic && 'Anthropic-compatible'].filter(Boolean);

  const roles = answers.models.modelRoles[run] || {};
  // #1450: a role still on the Worca default it was preselected with reads "Worca's default (…)".
  const defaulted = (r) => (answers.found?.defaults || []).includes(`models.modelRoles.${run}.${r}`)
    && same(roles[r], { model: saved.settings?.roleDefaults?.[run]?.[r]?.model });
  const decides = decidesLabel(run === 'codex' ? 'Codex' : engineLabel(run));
  const pickWords = (v) => labelOf(v.model) + (v.effort ? ` at ${EFFORT_LABELS[v.effort] || v.effort}` : '');
  const roleWords = (r) => (isCliDecides(roles[r]) ? decides : roles[r]?.model ? pickWords(roles[r]) : 'No model');
  const chatFallbackText = chatFallback(askEngineOf(saved.settings));
  const chatLine = { role: 'Chat', model: answers.models.askModel?.model || null, fallback: chatFallbackText };
  const pictures = saved.providers?.images?.configured ? 'on' : 'off';

  const place = EXEC_ENV_CHOICES.find((c) => c.name === (w.execEnv || 'local'))?.label || w.execEnv;
  const mode = rolesMode(answers, saved);
  const roleValue = mode === 'worca' ? (hasWorcaPicks(run, saved) ? 'Worca’s picks' : `${harnessShort(run)} decides`)
    : mode === 'one' ? `${pickWords(roles.everyday)} for everything` : 'Chosen for each job';
  const modelCount = harnessModelCount(run, answers, ctx);
  const others = Object.keys(body.models?.modelRoles || {}).filter((h) => h !== run && picked.includes(h));
  const roleLine = [
    ...(mode === 'each' ? [MODEL_ROLES.map((r) => `${ROLE_LABELS[r]} ${roleWords(r)}`).join(', ')] : []),
    ...(others.length ? [`Also sets ${others.map(harnessName).join(', ')}`] : []),
    `Chat ${chatLine.model ? labelOf(chatLine.model) : chatFallbackText}, Pictures ${pictures}`,
  ].join(' · ');
  return [
    { step: 'network', group: 'network', label: 'Network', changed: !!body.network, team: false,
      value: n.mode === 'proxy' ? `Corporate proxy, ${n.host}:${n.port || '8080'}` : 'Direct', line: '' },
    { step: 'harness', group: 'work', label: 'Harness', changed: workSent.includes('runEngine'), team: team.includes('work.runEngine'),
      value: picked.length > 1 ? `${picked.length} in use, runs start on ${harnessName(run)}` : picked.length ? harnessName(picked[0]) : 'None', line: '' },
    { step: 'models', group: 'access', label: 'Models', changed: !!body.access, team: false,
      value: modelCount || run === 'claude' ? `${modelCount} ${modelCount === 1 ? 'model' : 'models'} in ${harnessName(run)}` : 'Picks its own models',
      line: (run === 'claude' || body.access ? sources.join(', ') : '') + (a.vault === 'move' ? ' · keys move into the vault' : '') },
    { step: 'roles', group: 'models', label: 'Roles', changed: !!body.models, team: team.some((k) => k.startsWith('models.')),
      value: roleValue, line: roleLine,
      lines: [...MODEL_ROLES.map((r) => ({ role: ROLE_LABELS[r], model: roles[r]?.model || null, ...(defaulted(r) ? { defaulted: true } : {}),
        ...(isCliDecides(roles[r]) ? { fallback: decides } : {}) })), chatLine] },
    { step: 'prefs', group: 'work', label: 'Preferences', changed: workSent.some((k) => k !== 'runEngine') || !!body.flags, team: team.some((k) => k.startsWith('work.') && k !== 'work.runEngine'),
      value: `${LEVEL_INFO[w.uiLevel || 'simple']?.label || 'Simple'} interface, ${limitWords(w)}`,
      line: `Agents run in ${place}, PR descriptions ${w.autoGeneratePrDescription === false ? 'off' : 'on'}, run names ${smartNamesOn(answers) ? 'on' : 'off'}` },
  ];
}

/**
 * Whether the primary button may run on `step`, and the status line when it may not (A11, R-ux-2).
 * `tested` = { key, at } of the last passing test, or null. A first start with nothing to apply returns
 * { ok: true, finish: true } on Review (A23); so does any entry once Continue on Network saved it (`netSaved`), and a
 * re-run or fix-it visit that changed nothing (NO_CHANGES_LINE). `catalog`, `copilotModels` and `openaiModels`
 * count each picked harness's models on Models.
 */
export function nextGate(step, answers, { saved, tested = null, now = Date.now(), detect = null, entry = 'first', netSaved = '', catalog, copilotModels = [], openaiModels = [] } = {}) {
  const ctx = { saved, detect, catalog: Array.isArray(catalog) ? catalog : saved?.catalog || [], copilotModels, openaiModels };
  // A login the operator manages (egress sidecar): Network shows its status only and changes nothing, so no Test is due.
  if (step === 'network' && answers.network.mode === 'proxy' && !saved?.proxy?.managed) {
    if (!tested || tested.key !== proxyKey(answers.network) || now - tested.at >= TEST_PASS_MS) return { ok: false, reason: 'Test the connection to continue' };
  }
  if (step === 'harness' && !(answers.harness?.picked || []).length) return { ok: false, reason: 'Pick a harness to go on' };
  if (step === 'models') {
    const a = answers.access;
    if (a.copilot && !saved?.providers?.broker?.enabled) {
      if (!copilotAnswerHost(a)) return { ok: false, reason: GHE_HOST_LINE };
      if (copilotHostMove(saved, answers)) return { ok: false, reason: COPILOT_MOVE_LINE };
    }
    if (a.copilot && !a.copilotConnected) return { ok: false, reason: 'Sign in to GitHub Copilot to continue' };
    if (a.openai && !a.openaiUrl.trim()) return { ok: false, reason: 'Enter the server address' };
    const picked = answers.harness?.picked || [];
    for (const h of ROLE_HARNESSES) {
      if (!GATED_HARNESSES.includes(h) || !picked.includes(h)) continue;
      // Hidden built-ins count for Codex and the Copilot CLI: no provider can be connected for them here.
      if (harnessModelCount(h, answers, ctx, { hidden: h !== 'claude' }) === 0) return { ok: false, reason: `${harnessName(h)} has no models yet. Connect a provider or sign in.` };
    }
  }
  if (step === 'models') return { ok: true, reason: noneAddedLine(answers, ctx) };
  if (step === 'review' && !diffRows(saved, answers, ctx).some((r) => r.changed)) {
    if (netSaved) return { ok: true, finish: true, reason: `${netSaved} Nothing else to change.` };
    if (entry === 'first') return { ok: true, finish: true, reason: claudeMissing(answers, ctx) ? CLAUDE_MISSING_LINE : 'Nothing to change: your current setup already works.' };
    // 'team' finishes like 'first' (T17): Finish closes with done, which marks the notice seen.
    if (entry === 'team') return { ok: true, finish: true, reason: answers.found?.teamGone ? TEAM_GONE_LINE : TEAM_MATCHES_LINE };
    if (entry === 'rerun' || entry === 'fix') return { ok: true, finish: true, reason: NO_CHANGES_LINE };
    return { ok: false, reason: 'Nothing changed.' };
  }
  return { ok: true, reason: step === 'review' && !netSaved ? NOT_SAVED_LINE : '' };
}
/** Review's status beside Apply, while nothing was saved ahead of it. */
export const NOT_SAVED_LINE = 'Nothing is saved until you apply.';
/** "No Copilot models added yet.": a connected provider offers models and none is added. It never blocks Continue. */
function noneAddedLine(answers, { catalog, copilotModels, openaiModels }) {
  const a = answers.access;
  const has = (p) => catalog.some((m) => m?.bridged === p);
  const none = [
    a.copilot && a.copilotConnected && copilotModels.length && !copilotModels.some((m) => m?.inCatalog) && !has('copilot') && !a.importModels.length && 'Copilot',
    a.openai && openaiModels.length && !openaiModels.some((m) => m?.inCatalog) && !has('openai') && !a.openaiImportModels.length && 'OpenAI-compatible',
  ].filter(Boolean);
  return none.length ? `No ${none.join(' or ')} models added yet.` : '';
}

/** Finished with nothing to run on: Claude Code is picked and has no model it can use. */
export const CLAUDE_MISSING_LINE = 'Nothing to change, but Claude Code still isn’t signed in, so only mock runs will work until you run claude, then /login, in a terminal.';
/** Claude Code is picked and has no models with these answers (`ctx` as harnessModels'). */
export function claudeMissing(answers, ctx = {}) {
  return (answers?.harness?.picked || []).includes('claude') && harnessModelCount('claude', answers, ctx) === 0;
}

/** Ollama's OpenAI-compatible endpoint on its default port (the port detect.mjs checks). */
export const OLLAMA_OPENAI_URL = 'http://127.0.0.1:11434/v1';

/** The check already answered Network: a direct connection works, no proxy is set here, and none is saved or chosen. */
export function networkAnswered(answers, detect) {
  const state = (id) => checkOf(detect, id)?.state;
  return answers?.network?.mode === 'direct' && state('direct') === 'ok' && state('proxyEnv') !== 'ok';
}

/** The step that owns an apply 400's `field` ('work.pipelineCostLimitUsd' → 'prefs'); 'review' when unknown (A20). */
export function stepOfField(field) {
  const f = String(field || '');
  const group = f.split('.')[0];
  if (group === 'work') return f === 'work.runEngine' || f.startsWith('work.runEngine.') ? 'harness' : 'prefs';
  return ({ network: 'network', access: 'models', models: 'roles', flags: 'prefs' })[group] || 'review';
}

/** A sign-in button (its data-provider) → the guide step that signs it in, or null when no step does (A17). */
export function setupStepForSignIn(btn) { return btn?.dataset?.provider === 'copilot' ? 'models' : null; }

// ── per-step differ and reset ──

const roleNames = (answers) => new Set([
  ...Object.values(answers.models?.modelRoles || {}).flatMap((h) => Object.values(h || {}).map((v) => v?.model)),
  answers.models?.askModel?.model,
].filter(Boolean));

/**
 * Copilot models Apply would import, shaped like the entry the import writes (copilot.mjs: upstream.provider
 * 'copilot', "<name> (Copilot)"), so the role pickers group them under GitHub Copilot, not the Claude sign-in.
 * Only the models GitHub's own picker shows (model_picker_enabled): the rest are older dated snapshots under the
 * same names. A name that still repeats carries its model id.
 */
export function pendingCopilotModels(list) {
  const rows = (Array.isArray(list) ? list : []).filter((m) => !m.inCatalog && m.pickerEnabled !== false);
  const seen = new Map(); for (const m of rows) { const nm = m.name || m.id; seen.set(nm, (seen.get(nm) || 0) + 1); }
  return rows.map((m) => {
    const name = m.name || m.id;
    return { id: m.catalogId, label: seen.get(name) > 1 ? `${name} · ${m.id} (Copilot)` : `${name} (Copilot)`,
      upstream: { provider: 'copilot', api: m.api || null, model: m.id }, cost: { free: true } };
  });
}

/**
 * What Apply imports from Copilot (`access.importModels`): the ids checked on Models (`pickedImports`) plus every
 * pending Copilot model a role or Chat names. `pending` is `pendingCopilotModels(...)`; without it, the ids imported
 * now stand for the pending list. Each list holds at most 200 ids. Changes and returns `answers`.
 */
export function syncImports(answers, pending) {
  const a = answers.access;
  const list = Array.isArray(pending) ? pending : (a.importModels || []).map((id) => ({ id: `copilot-${id}` }));
  const names = roleNames(answers);
  const fromRoles = list.filter((p) => p?.id && names.has(p.id)).map((p) => p.id.replace(/^copilot-/, ''));
  a.pickedImports = capped(a.pickedImports);
  a.openaiImportModels = capped(a.openaiImportModels);
  // At the cap, the checklist picks give way: a model a role or Chat names is never dropped.
  const named = new Set(fromRoles); let room = MAX_IMPORTS - named.size;
  a.importModels = capped([...a.pickedImports.filter((id) => named.has(id) || room-- > 0), ...fromRoles]);
  return answers;
}

/**
 * The imports of one provider's card (Copilot or OpenAI-compatible) that a role or Chat names: closing the card, or
 * turning its source off, would drop them, and the Apply would name a model it does not import. `openaiModels` maps an
 * OpenAI-compatible pick to the catalog id a role names it by. Anthropic-compatible imports nothing: [].
 */
export function namedImports(answers, name, openaiModels = []) {
  const names = roleNames(answers); const a = answers.access;
  if (name === 'copilot') return (a.importModels || []).filter((id) => names.has(`copilot-${id}`));
  if (name !== 'openai') return [];
  const catalogIdOf = (id) => (openaiModels || []).find((m) => m?.id === id)?.catalogId || id;
  return (a.openaiImportModels || []).filter((id) => names.has(catalogIdOf(id)));
}

/** Same members, any order. */
const sameSet = (x = [], y = []) => x.length === y.length && x.every((v) => y.includes(v));

/**
 * Whether a step differs from what is saved: its Review row is changed (what the apply body would send, not a deep
 * compare of the answers); Harness also when its picked set is not the baseline's. `base` is
 * `initialAnswers({ saved, detect, entry: 'rerun' })`.
 */
export function stepDiffers(step, saved, answers, base, ctx = {}) {
  if (step === 'harness' && !sameSet(answers.harness?.picked, base?.harness?.picked)) return true;
  return !!diffRows(saved, answers, ctx).find((r) => r.step === step)?.changed;
}

/**
 * Put one step back to `base` (its saved values), then sync the imports. Per step, not per group: Harness and
 * Preferences split the work group. A model a role or Chat names is never dropped: a Models reset empties the
 * checklist picks and keeps only the Copilot and OpenAI-compatible imports a role names (namedImports), with their
 * source left on (the OpenAI-compatible address and key as on screen). Changes `answers`.
 */
export function resetStep(step, answers, base, { pending, openaiModels = [] } = {}) {
  if (step === 'network') answers.network = clone(base.network);
  else if (step === 'harness') { answers.work.runEngine = clone(base.work.runEngine); answers.harness = { picked: [...(base.harness?.picked || [])] }; }
  else if (step === 'models') {
    const prev = answers.access;
    const kept = namedImports(answers, 'openai', openaiModels); const keptCopilot = namedImports(answers, 'copilot');
    answers.access = clone(base.access);   // the baseline's checklist picks are empty
    answers.access.openaiImportModels = kept;
    if (kept.length && !answers.access.openai) Object.assign(answers.access, { openai: true, openaiUrl: prev.openaiUrl, openaiKey: prev.openaiKey });
    if (keptCopilot.length) Object.assign(answers.access, { copilot: true, importModels: keptCopilot });   // syncImports keeps them without a pending list
  } else if (step === 'roles') answers.models = clone(base.models);
  else if (step === 'prefs') { for (const k of PREF_KEYS) answers.work[k] = clone(base.work[k]); answers.flags = clone(base.flags); }
  return syncImports(answers, pending);
}

// ── Welcome ──

/** What installs a missing tool, per platform; Linux has no single answer. */
export const INSTALL_HINTS = Object.freeze({
  gh: Object.freeze({ darwin: 'brew install gh', win32: 'winget install --id GitHub.cli' }),
  git: Object.freeze({ darwin: 'brew install git', win32: 'winget install --id Git.Git' }),
  docker: Object.freeze({ darwin: 'brew install --cask docker', win32: 'winget install --id Docker.DockerDesktop' }),
});
/** The install command for a tool on a platform, or null. */
export function installHint(tool, platform) {
  const hints = Object.hasOwn(INSTALL_HINTS, tool) ? INSTALL_HINTS[tool] : null;
  return hints && Object.hasOwn(hints, platform) ? hints[platform] : null;
}

/**
 * Welcome's "Found on this machine" items and "Needs a look" cards, from the machine check. `failed` when there is no
 * check answer. Each found item's `title` is its row's line; each card's command comes from installHint where one
 * applies. The team item is the shell's (it needs the team record, not the check).
 */
export function welcomeFindings(detect) {
  if (!detect) return { failed: true, found: [], look: [] };
  const row = (id) => checkOf(detect, id);
  const ok = (id) => row(id)?.state === 'ok';
  const found = [];
  // `group`: the harnesses, the providers that give them models, then the tools runs use (git, GitHub, Docker…).
  const add = (key, text, r, group) => found.push({ key, text, title: r?.line || '', group });
  const claudeRow = row('claude');
  const engines = row('harnesses')?.facts?.engines || [];
  for (const c of harnessCards(detect).ready) {
    if (c.name === 'claude') add('harness.claude', `${c.label}${claudeRow?.state === 'no' && claudeRow.facts?.installed ? ' not signed in' : ''}`, claudeRow || engines.find((e) => e?.name === 'claude'), 'harness');
    else add(`harness.${c.name}`, c.label, engines.find((e) => e?.name === c.name), 'harness');
  }
  // No model count: Models lists them (its title keeps the check's own line).
  if (ok('ollama')) add('ollama', 'Ollama', row('ollama'), 'provider');
  if (ok('apiKey')) add('apiKey', 'Anthropic API key', row('apiKey'), 'provider');
  if (ok('git')) add('git', 'Git', row('git'), 'tool');
  if (ok('gh')) add('gh', 'GitHub', row('gh'), 'tool');
  if (row('docker')?.facts?.state === 'up') add('docker', 'Docker', row('docker'), 'tool');
  if (ok('e2b')) add('e2b', 'E2B key', row('e2b'), 'tool');
  if (ok('proxyEnv') && row('proxyEnv').facts?.host) add('proxyEnv', `Proxy ${row('proxyEnv').facts.host}`, row('proxyEnv'), 'tool');
  const groupOf = (id) => (['claude', 'harnesses'].includes(id) ? 'harness' : ['ollama', 'apiKey'].includes(id) ? 'provider' : 'tool');
  for (const r of detect.checks || []) if (r?.timedOut) add(`timeout.${r.id}`, `${r.label} couldn’t check in time`, r, groupOf(r.id));

  const platform = detect.platform;
  const look = [];
  const card = (key, title, body, { command = null, action = 'recheck', optional = false } = {}) => look.push({ key, title, body, command, action, optional });
  if (row('direct')?.state === 'no' && !ok('proxyEnv')) {
    card('direct', 'No direct connection', 'api.anthropic.com can’t be reached directly. On a company network this usually means a proxy is needed.', { action: 'network' });
  }
  const teamRow = row('teamSetup');
  if (teamRow?.state === 'warn' && !teamRow.timedOut) {   // a row that ran out of time is a found item, not a refusal
    const line = String(teamRow.line || ''); const at = line.indexOf('was not used: ');
    card('teamSetup', 'Team setup was not used', at >= 0 ? line.slice(at + 'was not used: '.length) : line, { command: teamRow.facts?.path || null });
  }
  const gh = row('gh')?.facts;
  if (gh?.installed === false) card('gh', 'GitHub CLI is not installed', 'Pull requests on GitHub need it. Everything else works without it.', { command: installHint('gh', platform) });
  else if (gh?.installed === true && gh.signedIn === false) card('gh', 'GitHub CLI is not signed in', 'Sign in once in a terminal, then check again. Pull requests on GitHub need it.', { command: 'gh auth login' });
  if (row('git')?.state === 'no') card('git', 'Git is not installed', 'Branches, commits and pull requests need it. Runs work without it.', { command: installHint('git', platform), optional: true });
  const docker = row('docker')?.facts?.state;
  if (docker === 'down') card('docker', 'Docker is not running', 'Start it to use the Local sandbox. Runs work without it.', { optional: true });
  else if (docker === 'missing') card('docker', 'Docker is not installed', 'Only the Local sandbox needs it. Runs work without it.', { command: installHint('docker', platform), optional: true });
  return { failed: false, found, look };
}

// ── Pictures ──

/** The model select's "Type a model id" choice (bridge-view.mjs OTHER_IMAGE_MODEL): it is never sent itself. */
export const TYPE_MODEL_ID = '__other__';
/**
 * The PATCH /api/providers/images body for the form on screen, by collectImagesRow's rules (ui/public/bridge-view.mjs):
 * every field trimmed, as typed; `apiKey` only when it differs from the saved (masked) key; `price` '' when empty, a
 * number when it is one, else the typed text (the server refuses it in its own words); "Type a model id" with nothing
 * typed sends model ''.
 */
export function picturesBody(form = {}, savedRow = {}) {
  const body = {};
  const original = String(savedRow?.keyRef || savedRow?.keyMasked || '');
  for (const [field, raw] of Object.entries(form || {})) {
    const v = String(raw ?? '').trim();
    if (field === 'apiKey') { if (v !== original) body.apiKey = v; continue; }
    if (field === 'model' && v === TYPE_MODEL_ID) { body.model = ''; continue; }
    if (field === 'price') { const num = Number(v); body.price = v === '' ? '' : Number.isFinite(num) ? num : v; continue; }
    body[field] = v;
  }
  return body;
}

// ── Ready ──

const resultRows = (results) => (results instanceof Map ? [...results.values()] : Array.isArray(results) ? results : []).filter(Boolean);
const isRoleTest = (r) => String(r?.id || '').startsWith('role-test.');
/** The job ended with failed rows, and every one of them is a role test. */
export function onlyRoleTestsFailed(results) {
  const failed = resultRows(results).filter((r) => r.state === 'failed');
  return failed.length > 0 && failed.every(isRoleTest);
}
/**
 * The Ready screen's title and subtitle. `job.results` holds the apply job's rows ({ id, state }); `testRoles` is
 * whether the role tests were asked; `missing` the finish answer's list ('provider': no model provider signed in).
 */
export function readyState({ job = null, testRoles = true, missing = [] } = {}) {
  if (Array.isArray(missing) && missing.includes('provider')) return { title: 'Setup saved', sub: 'Sign in to a model provider to start running.' };
  const tests = resultRows(job?.results).filter(isRoleTest);
  const failed = tests.filter((r) => r.state === 'failed').length;
  if (failed) return { title: 'Almost ready', sub: failed === 1 ? 'One model did not answer its test call.' : `${failed} models did not answer their test calls.` };
  if (!testRoles || !tests.some((r) => r.state === 'ok')) return { title: 'Worca is ready', sub: 'Your setup is saved. The models were not tested.' };
  return { title: 'Worca is ready', sub: 'Every model answered a test call.' };
}

// ── the team switch ──

const getPath = (o, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), o);
function setPath(o, path, value) {
  const keys = path.split('.'); const last = keys.pop();
  let cur = o;
  for (const k of keys) { if (!isRecord(cur[k])) cur[k] = {}; cur = cur[k]; }
  if (value === undefined) delete cur[last]; else cur[last] = clone(value);
}
/**
 * Welcome's Undo (`use` false) and "Use it" (`use` true). `on` and `off` are initialAnswers with and without the team
 * record. Each key the team filled (`on.found.team`) that still holds the value it is switched from takes the value of
 * the set switched to (an undone Claude role goes back to Worca's default, not a blank); a key edited since is kept.
 * `found.team` and `found.defaults` follow the set in use, and so does the harness pick while it is untouched.
 * Changes and returns `answers`.
 */
export function teamSwitch(answers, on, off, use) {
  const from = use ? off : on; const to = use ? on : off;
  for (const key of on?.found?.team || []) {
    if (same(getPath(answers, key), getPath(from, key))) setPath(answers, key, getPath(to, key));
  }
  if (sameSet(answers.harness?.picked, from?.harness?.picked)) answers.harness = { picked: [...(to?.harness?.picked || [])] };
  answers.found = { ...answers.found, team: [...(to?.found?.team || [])], defaults: [...(to?.found?.defaults || [])] };
  return answers;
}

/**
 * Settings › General › Setup assistant: what the saved setup comes to. `[{ key, label, value, … }]` for the harness
 * runs start on (`harness`: its id), the network (`mode`), and each job on that harness (`model`: the catalogue entry
 * or `{ id }`, `name` without the effort, `effort`: its label); an empty job reads Worca's default, as runs use it.
 * `value` is the whole fact in words. `saved` is the guide's own `{ settings, proxy, providers, catalog }`.
 */
export function setupSummary(saved) {
  const a = initialAnswers({ saved, entry: 'rerun' });
  const run = runHarness(a); const n = a.network;
  const catalog = Array.isArray(saved.catalog) ? saved.catalog : [];
  const labelOf = labeller(catalog, []);
  const roles = a.models.modelRoles?.[run] || {};
  const decides = decidesLabel(run === 'codex' ? 'Codex' : engineLabel(run));
  const job = (r) => {
    const v = roles[r]; const base = { key: r, label: ROLE_LABELS[r] };
    if (isCliDecides(v)) return { ...base, value: decides, name: decides, model: null, effort: '' };
    if (!v?.model) return { ...base, value: 'No model', name: 'No model', model: null, effort: '' };
    const name = labelOf(v.model); const effort = v.effort ? EFFORT_LABELS[v.effort] || v.effort : '';
    return { ...base, value: name + (effort ? ` at ${effort}` : ''), name, effort, model: catalog.find((m) => m?.id === v.model) || { id: v.model } };
  };
  const proxy = n.mode === 'proxy' && !!n.host;
  return [
    { key: 'harness', label: 'Runs start on', value: harnessName(run), harness: run },
    { key: 'network', label: 'Network', value: proxy ? `Corporate proxy, ${n.host}:${n.port || '8080'}` : 'Direct', mode: proxy ? 'proxy' : 'direct' },
    ...MODEL_ROLES.map(job),
  ];
}
