// src/core/setup/detect.mjs — GET /api/setup/detect (D18): the setup guide's Welcome
// step. Each check answers ok | warn | no and one plain-words line; probes are injected so tests reach no
// network and spawn nothing. The Claude check is onboarding's detectClaude, so the Getting started tile
// never disagrees (D21).
import { detectClaude } from '../onboarding.mjs';
import { gitState } from '../git-available.mjs';
import { engineReadiness } from '../engines/readiness.mjs';
import { probeReachable, ANTHROPIC_API } from '../upstream-probe.mjs';
import { upstreamEnv } from '../proxy-credentials.mjs';
import { sidecarConfigured } from '../egress-sidecar-client.mjs';
import { loadUndici } from '../env-proxy.mjs';
import { CLAUDE_SIGNED_OUT_HINT } from '../model-test.mjs';
import { userLine } from '../settings-errors.mjs';
import { claudeCheckedWhere } from '../../shared/claude-sign-in.mjs';
import { readTeamSetupFile } from './team-file.mjs';
import { hasGh, ghHasLogin } from '../git-info.mjs';
import { homedir } from 'node:os';

export const DETECT_BUDGET_MS = 2500;
// The engines check starts every engine's CLI on its first, uncached run (engines/ready-cache.mjs), which can take
// several seconds; it gets 4× the budget (10 s) so that first run is not "Couldn't check this in time".
export const ENGINES_BUDGET_FACTOR = 4;
export const OLLAMA_URL = 'http://127.0.0.1:11434';
const TIMEOUT = Symbol('timeout');

/** One direct (no proxy) Agent, made on first use: the server's global dispatcher may route through the corporate proxy (env-proxy.mjs). */
let directAgent;
function directFetch(url, opts = {}) {
  const undici = loadUndici();
  if (!undici) return fetch(url, opts);       // no undici: Node's default dispatcher, as env-proxy.mjs falls back
  directAgent ??= new undici.Agent();
  // undici's own fetch: Node's built-in one refuses an Agent of another undici major ("invalid onRequestStart method").
  return undici.fetch(url, { ...opts, dispatcher: directAgent });
}

/** host:port only: a proxy URL may carry user:password, and a scheme-less value (proxy:8080) is common. */
function proxyHostOf(raw) {
  const s = String(raw).trim();
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`);
    return u.hostname ? (u.port ? `${u.hostname}:${u.port}` : u.hostname) : null;
  } catch { return null; }
}

/**
 * The default probes. `sourceEnv` is the env before the local proxy took HTTPS_PROXY (proxy-host.mjs); with
 * the egress proxy on it holds only the proxy variables, so non-proxy checks read `processEnv` instead.
 */
export function defaultProbes({ sourceEnv = () => upstreamEnv(process.env), recheck = false } = {}) {
  return {
    claude: () => detectClaude({ recheck }),
    git: () => gitState({ fresh: recheck }),
    // gh auth token has no timeout of its own: the row's budget bounds the answer.
    gh: async () => {
      const installed = await hasGh({ fresh: recheck });
      return { installed, signedIn: installed ? await ghHasLogin(process.env.GH_HOST || 'github.com') : false };
    },
    sourceEnv,
    processEnv: () => process.env,
    direct: () => probeReachable(ANTHROPIC_API, { timeoutMs: DETECT_BUDGET_MS - 300, fetch: directFetch }),
    engines: () => engineReadiness({ force: recheck }),
    ollama: async () => {
      try {
        const res = await directFetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(1500) });
        if (!res.ok) return null;
        const body = await res.json().catch(() => ({}));
        return { models: Array.isArray(body.models) ? body.models.length : 0 };
      } catch { return null; }   // nothing listening on 11434 is the normal "absent", not a failed check
    },
    teamSetup: () => { const r = readTeamSetupFile(); return r.path ? { ...r, path: r.path.replace(homedir(), '~') } : r; },
    // The Local sandbox backend's own status (`docker version`, then a count of its containers): it never starts Docker.
    docker: async () => (await import('../exec-env/backends/docker.mjs')).dockerBackend.status({ env: process.env }),
    e2b: async () => e2bFacts(process.env, (await import('../exec-env/backends/e2b.mjs')).e2bInstalled),
    computerUse: () => computerUseFacts(),
    // Never builds an image or a template and never prompts: sandboxReadiness only looks (target.mjs).
    computerUseSandbox: async () => (await import('../computer-use/sandbox/target.mjs')).sandboxReadiness({ env: process.env }),
    vault: () => vaultFacts(),
  };
}

/**
 * What the computer-use runtime has on this machine: whether it is installed and its macOS permission states.
 * `info` never prompts. A runtime that is found but does not answer throws, which detectSetup turns into the generic warn.
 */
export async function computerUseFacts({ platform = process.platform, resolve, info } = {}) {
  if (platform !== 'darwin') return { platform };
  const rt = await import('../computer-use/runtime-bin.mjs');
  const found = await (resolve ?? rt.resolveComputerUseRuntimeBin)();
  if (!found.ok) return { installed: false, hint: found.hint };
  const got = await (info ?? rt.runtimeInfo)({ bin: found.bin });
  if (!got.ok) throw new Error('computer-use runtime did not answer');
  return { installed: true, permissions: got.info.permissions };
}

// The permissions a session needs, in the order the row names them.
const CU_REQUIRED = Object.freeze([['screen-recording', 'Screen Recording'], ['accessibility', 'Accessibility'], ['input-monitoring', 'Input Monitoring']]);

/**
 * The secret vault offer for the Models step (docs/secrets.md). It never calls the OS key store: no Keychain
 * prompt during detection (offer.mjs).
 */
export async function vaultFacts({ env = process.env } = {}) {
  const { vaultOffer } = await import('../secrets/offer.mjs');
  const o = vaultOffer({ env });
  return { offer: o.offer, state: o.state, label: o.label, inFiles: o.inFiles, ...(o.settingsKeys === false ? { settingsKeys: false } : {}) };
}

/** What the E2B backend needs, read from `env` with no network call: the key, the SDK and the server it would use.
 *  Never the key itself. */
export function e2bFacts(env = process.env, installed = () => false) {
  const keySet = !!String(env.E2B_API_KEY || '').trim();
  const url = String(env.E2B_API_URL || '').trim() || (env.E2B_DOMAIN ? `https://api.${env.E2B_DOMAIN}` : '');
  let server = 'E2B Cloud';
  if (url) { try { server = new URL(url).host; } catch { server = 'the E2B_API_URL server'; } }
  return { keySet, installed: !!installed(), server };
}

const row = (id, label, state, line, facts, timedOut) => ({ id, label, state, line, ...(facts ? { facts } : {}), ...(timedOut ? { timedOut: true } : {}) });

/** One entry per D18 check, in display order. `run(p)` returns the probe's raw answer; `read(raw)` turns it into a row. */
export const DETECT_CHECKS = Object.freeze([
  // facts on every arm: installed, and auth ('signed-in' | 'signed-out' | 'unknown'; null when the CLI is not found).
  { id: 'claude', label: 'Claude Code', run: (p) => p.claude(), read: (c) => {
    const facts = { installed: !!c.ready, auth: c.ready ? c.auth : null };
    return !c.ready ? ['no', c.hint ? userLine(c.hint, 'Claude Code') : 'Claude Code was not found on this machine.', facts]
      : c.auth === 'signed-in' ? ['ok', 'Claude Code is installed and signed in.', facts]
        : c.auth === 'signed-out' ? (c.configDirectory
          ? ['no', `${CLAUDE_SIGNED_OUT_HINT}. ${claudeCheckedWhere(c.configDirectory)}`, { ...facts, configDirectory: c.configDirectory }]
          : ['no', CLAUDE_SIGNED_OUT_HINT, facts])
          : ['warn', "Claude Code is installed. Worca couldn't tell whether it is signed in.", facts];
  } },
  { id: 'git', label: 'Git', run: (p) => p.git(), read: (g) =>
    g.available ? ['ok', g.version ? `Git ${g.version} is installed.` : 'Git is installed.']
      : g.reason === 'probe-failed' ? ['warn', "Git didn't answer when Worca checked it."]
        : g.reason === 'forced-off' ? ['warn', 'Worca is set not to use Git here (WORCA_GIT=0).']
          : g.reason === 'not-probed' ? ['warn', "Git hasn't been checked yet."]
            : ['no', 'Git was not found on this machine.'] },
  { id: 'gh', label: 'GitHub CLI', run: (p) => p.gh(), read: (g) => {
    const facts = { installed: !!g?.installed, signedIn: !!g?.signedIn };
    return !facts.installed ? ['no', 'GitHub CLI is not installed.', facts]
      : facts.signedIn ? ['ok', 'GitHub CLI is installed and signed in.', facts]
        : ['warn', 'GitHub CLI is installed but not signed in.', facts];
  } },
  // Next to the egress sidecar the box's HTTPS_PROXY is the sidecar itself (http://egress:3128), never the corporate proxy:
  // the Network step reads the sidecar's proxy from GET /api/proxy/status instead.
  { id: 'proxyEnv', label: 'Proxy in your environment', run: (p) => (sidecarConfigured(p.processEnv ? p.processEnv() : {}) ? {} : p.sourceEnv()), read: (env) => {
    const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy;
    const host = raw ? proxyHostOf(raw) : null;
    const noProxy = env.NO_PROXY || env.no_proxy || '';
    return host ? ['ok', `Your environment sends traffic through ${host}.`, { host, noProxy }] : ['no', 'No proxy is set in your environment.'];
  } },
  { id: 'direct', label: 'Direct connection', run: (p) => p.direct(), read: (up) =>
    up ? ['ok', 'api.anthropic.com answers directly.']
      : ['no', "api.anthropic.com can't be reached directly. On a company network this usually means a proxy is needed."] },
  { id: 'harnesses', label: 'Engines', budgetFactor: ENGINES_BUDGET_FACTOR, run: (p) => p.engines(), read: (list) => {
    const ready = list.filter((e) => e.ready);
    // Each engine is its own sub-row in the dialog: `line` is a short, guarded reason; the full one stays in `reason` (ux-2-1).
    const why = (r) => { const t = userLine(r, 'Engines'); return t.length > 160 ? `${t.slice(0, 159).trimEnd()}…` : t; };
    // cause ('missing' | 'cli' | 'signin') and broker pass through only when the readiness gave them.
    const facts = { engines: list.map(({ name, label, ready: r, reason, cause, broker }) =>
      ({ name, label, ready: r, reason, line: reason ? why(reason) : r ? 'Ready.' : 'Not ready.',
        ...(cause ? { cause } : {}), ...(broker ? { broker: true } : {}) })) };
    if (!ready.length) return ['no', 'No engine is ready on this machine.', facts];
    if (ready.length === list.length) return ['ok', `All ${list.length} engines are ready.`, facts];
    return ['warn', `${ready.length} of ${list.length} engines are ready.`, facts];
  } },
  { id: 'ollama', label: 'Local Ollama', run: (p) => p.ollama(), read: (o) =>
    o ? ['ok', `Ollama is running here with ${o.models} model${o.models === 1 ? '' : 's'}.`, { models: o.models }]
      : ['no', 'No Ollama is running on port 11434.'] },
  { id: 'apiKey', label: 'Anthropic API key', run: (p) => p.processEnv(), read: (env) =>
    env.ANTHROPIC_API_KEY ? ['ok', 'ANTHROPIC_API_KEY is set in your environment.'] : ['no', 'ANTHROPIC_API_KEY is not set.'] },
  // Where agents can run (docs/choose-a-setup.md): the Local sandbox needs a running Docker, E2B a key.
  { id: 'docker', label: 'Docker', budgetFactor: 2, run: (p) => p.docker(), read: (d) =>
    d?.state === 'connected' ? ['ok', 'Docker is running here. Runs can use the Local sandbox (Docker).', { state: 'up' }]
      : d?.state === 'not-configured' ? ['no', 'Docker is not installed here (or not on Worca’s PATH).', { state: 'missing' }]
        : ['warn', 'Docker is installed but not running. Start it to use the Local sandbox (Docker).', { state: 'down' }] },
  { id: 'e2b', label: 'E2B sandbox', run: (p) => p.e2b(), read: (e) =>
    e?.keySet && e.installed ? ['ok', `An E2B key is set for ${e.server}. Runs can use the E2B sandbox.`, { configured: true, server: e.server }]
      : e?.keySet ? ['warn', 'E2B_API_KEY is set, but the e2b package is not installed with Worca.', { configured: false }]
        : ['no', 'E2B_API_KEY is not set.', { configured: false }] },
  { id: 'computerUse', label: 'Computer use (macOS)', budgetFactor: 1, run: (p) => p.computerUse(), read: (c) => {
    if (c?.platform) return ['no', 'Computer use runs on macOS for now.', { platform: c.platform }];
    if (!c?.installed) return ['no', c?.hint || 'The computer-use runtime is not installed.', { installed: false }];
    const missing = CU_REQUIRED.filter(([k]) => !['granted', 'not-applicable'].includes(c.permissions?.[k]));
    return missing.length
      ? ['warn', `Computer use needs: ${missing.map(([, l]) => l).join(', ')}.`, { installed: true, permissions: c.permissions, missing: missing.map(([k]) => k) }]
      : ['ok', 'The computer-use runtime is installed and has the permissions it needs.', { installed: true, permissions: c.permissions }];
  } },
  { id: 'computerUseSandbox', label: 'Computer use sandbox', budgetFactor: 1, run: (p) => p.computerUseSandbox(), read: (s) =>
    !s?.backend ? ['no', 'Unattended computer use needs Docker or E2B.', { backend: null }]
      : s.ready ? ['ok', `Unattended sessions run in ${s.backend === 'docker' ? 'Docker' : 'E2B'} (${s.image}).`, { backend: s.backend, image: s.image, ready: true }]
        : s.backend === 'docker' ? ['warn', 'Docker is ready; the desktop image is built on the first unattended session (a few minutes).', { backend: 'docker', ready: false }]
          : ['warn', 'Build the E2B desktop template once: npm run e2b:build-desktop', { backend: 'e2b', ready: false }] },
  // The team setup file (D16, T13): ~/.worca-cc/team-setup.json or WORCA_TEAM_SETUP; a refusal names the field.
  { id: 'teamSetup', label: 'Team setup', run: (p) => p.teamSetup(), read: (t) =>
    !t?.found ? ['no', 'No team setup file was found.']
      : !t.ok ? ['warn', `The team setup in ${t.path || 'WORCA_TEAM_SETUP'} was not used: ${t.error}`, { path: t.path, field: t.field }]
        : ['ok', `Found a team setup in ${t.path}.`, { path: t.path, source: t.source, fields: Object.keys(t.doc?.fields || {}).length }] },
]);

/**
 * Run every check in parallel, each under `budgetMs` (times its budgetFactor, the engines check). Never throws.
 * A row that ran out of time carries `timedOut: true`; a probe that threw does not.
 * @returns {Promise<{checks: Array<{id,label,state:'ok'|'warn'|'no',line,facts?,timedOut?}>, ms:number, platform:string, vault?:object}>}
 */
export async function detectSetup({ probes = defaultProbes(), budgetMs = DETECT_BUDGET_MS, now = Date.now, platform = process.platform } = {}) {
  const t0 = now();
  const checks = await Promise.all(DETECT_CHECKS.map(async ({ id, label, run, read, budgetFactor = 1 }) => {
    let timer;
    try {
      const raw = await Promise.race([Promise.resolve().then(() => run(probes)),
        new Promise((r) => { timer = setTimeout(() => r(TIMEOUT), budgetMs * budgetFactor); timer.unref?.(); })]);
      if (raw === TIMEOUT) return row(id, label, 'warn', "Couldn't check this in time.", null, true);
      const [state, line, facts] = read(raw ?? null);
      return row(id, label, state, line, facts);
    } catch {
      return row(id, label, 'warn', "Couldn't check this.");   // never echo err.message: it may hold a credentialed URL (A14)
    } finally { clearTimeout(timer); }
  }));
  let vault = null;
  try { vault = probes.vault ? await probes.vault() : null; } catch { vault = null; }
  return { checks, ms: now() - t0, platform, ...(vault ? { vault } : {}) };
}
