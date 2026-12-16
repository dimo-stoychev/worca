// test/helpers/setup-guide-rig.mjs
// The jsdom rig of the setup guide (ui/public/setup-assistant/guide.mjs), lifted from the old dialog's own harness
// (test/ui-setup-assistant.test.mjs): a routed fake fetchJson that records each request, manual timers the test
// flushes, an injected clock, the handle's onFrame, and the fixtures the guide's test files share.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { openSetupAssistant } from '../../ui/public/setup-assistant/guide.mjs';

export const UNREACHABLE = 'Worca could not be reached. Check that it is still running.';

// ── fixtures ──
export const SETTINGS = { uiLevel: 'simple', pipelineCostLimitUsd: 5, totalCostLimitUsd: null, costLimitResetPeriod: 'monthly',
  autoGeneratePrDescription: true, smartNaming: { suggestTitle: true, suggestBranch: true }, runEngine: null, modelRoles: {}, askEngine: null, askModels: {} };
export const PROXY_OFF = { settings: { enabled: false }, login: null, state: 'off' };
export const PROXY_ON = { settings: { enabled: true, upstream: 'http://proxy.acme.example:8080', auth: 'auto', noProxy: [] }, login: { domain: 'ACME', user: 'jdoe' }, state: 'ready' };
export const PROVIDERS = { copilot: { connected: false, accountType: 'individual', login: null },
  openai: { configured: false, baseUrl: '' }, anthropic: { configured: false, baseUrl: '' }, broker: { enabled: false } };
/** The providers answer with the credential broker on and its Copilot slot in `state` ('set' = signed in on the key page). */
export const BROKER = (state, keyPage = 'https://keys.acme.example/') => ({ ...PROVIDERS, broker: { enabled: true, keyPage, providers: { copilot: { slot: 'cp', state } } } });
/** Two Claude Code built-ins (`custom: false`, as GET /api/config marks them), so a signed-in Claude has models. */
export const CATALOG = [{ id: 'claude-opus-5-5', label: 'Opus 5.5', custom: false }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5', custom: false }];
export const check = (id, state, extra = {}) => ({ id, label: id, state, line: `${id} line`, ...extra });
export const DETECT = { checks: [check('claude', 'ok'), check('git', 'ok'), check('direct', 'ok')] };
export const DETECT_PROXY = { checks: [check('claude', 'ok'), check('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), check('direct', 'no')] };
export const saved = ({ settings = SETTINGS, proxy = PROXY_OFF, providers = PROVIDERS } = {}) => ({ settings, proxy, providers, catalog: CATALOG });
export const TEAM_NONE = { file: { found: false }, homes: [] };
export const STEPS3 = [{ id: 'proxy-swap', label: 'Proxy' }, { id: 'copilot-signin', label: 'Copilot' }, { id: 'role-test.deep', label: 'Deep thinking' }];
export const NET_STEPS = [{ id: 'proxy-swap', label: 'Network proxy' }, { id: 'proxy-login', label: 'Proxy login' }];

// ── the jsdom harness ──
export const tick = () => new Promise((r) => setImmediate(r));
export const settle = async (n = 12) => { for (let i = 0; i < n; i++) await tick(); };
export const reply = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, data });
export function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }

/**
 * Open the guide over routed fakes. `routes`: url (exact, or a prefix ending in '/') → an answer, or
 * (opts, n) => answer | Promise | throw. Returns the handle, the request log, timers and the clock.
 */
export async function open({ entry = 'first', step = 'welcome', settings = SETTINGS, proxy = PROXY_OFF, providers = PROVIDERS, detect = DETECT, routes = {}, level = 'simple',
  team = TEAM_NONE, teamHome = null, teamLabel = null, deps = undefined } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="opener">open</button></body></html>', { url: 'http://localhost/' });
  const { window } = dom; const doc = window.document;
  if (level) doc.documentElement.dataset.level = level;
  doc.getElementById('opener').focus();   // the guide opens from a button, which keeps the focus until then
  const log = []; const counts = new Map();
  const table = {
    '/api/settings': reply(settings), '/api/proxy/status': reply(proxy), '/api/providers': reply(providers),
    '/api/config': reply({ models: CATALOG }), '/api/setup/detect': detect ? reply(detect) : reply({ error: 'no' }, 500),
    '/api/proxy/test': reply({ ok: true, results: [{ host: 'api.anthropic.com', ok: true, ms: 12 }] }),
    '/api/setup/team': reply(team),
    ...routes,
  };
  const fetchJson = async (url, opts = {}) => {
    log.push({ url, method: opts.method || 'GET', body: opts.body === undefined ? undefined : structuredClone(opts.body),
      ...(opts.headers ? { headers: { ...opts.headers } } : {}) });
    const key = Object.prototype.hasOwnProperty.call(table, url) ? url : Object.keys(table).find((k) => k.endsWith('/') && url.startsWith(k));
    if (!key) return reply({ error: `no route ${url}` }, 404);
    const n = (counts.get(key) || 0) + 1; counts.set(key, n);
    const r = table[key];
    return typeof r === 'function' ? r(opts, n) : structuredClone(r);
  };
  const queue = []; let seq = 0;
  const timers = {
    setTimeout: (f, ms) => { const id = ++seq; queue.push({ id, f, ms }); return id; },
    clearTimeout: (id) => { const i = queue.findIndex((t) => t.id === id); if (i >= 0) queue.splice(i, 1); },
  };
  const clock = { t: 1_000_000 };
  const closes = []; const closeInfos = [];
  const handle = openSetupAssistant({ doc, fetchJson, entry, step, team: teamHome, teamLabel, timers, deps, now: () => clock.t,
    onClose: (how, info) => { closes.push(how); closeInfos.push(info); } });
  await settle();
  const $ = (sel) => doc.querySelector(`#setup-modal ${sel}`);
  const h = {
    window, doc, handle, log, closes, closeInfos, clock, queue, $,
    $$: (sel) => [...doc.querySelectorAll(`#setup-modal ${sel}`)],
    field: (name) => [...doc.querySelectorAll('#setup-modal [data-sa-field]')].find((n) => n.dataset.saField === name),
    /** The guide's state (read-only use: S.answers, S.step). */
    state: () => handle._testing.state(),
    title: () => $('#setup-title').textContent,
    sub: () => $('p.sg-sub').textContent,
    step: () => $('.sg-body').dataset.step,
    status: () => $('.sg-status'),
    next: () => $('.sg-primary'),
    /** The labels of the foot's buttons, in document order. */
    footButtons: () => [...doc.querySelectorAll('#setup-modal .sg-foot button')].map((b) => b.textContent),
    navStep: (id) => $(`.sg-nav-step[data-step="${id}"]`),
    /** Run every queued timer once (the ones they queue wait for the next flush). */
    async flush() { const due = queue.splice(0); for (const t of due) await t.f(); await settle(); },
    async click(sel) { const n = typeof sel === 'string' ? $(sel) : sel; assert.ok(n, `no ${sel}`); n.click(); await settle(); },
    async nav(id) { await h.click(`.sg-nav-step[data-step="${id}"]`); },
    /** Models: open the row of `key` ('builtin.claude', 'copilot', …) unless it is open. */
    async openRow(key) { if ($(`button.sg-src[data-value="${key}"]`)?.getAttribute('aria-expanded') === 'false') await h.click(`button.sg-src[data-value="${key}"]`); },
    /** Models: Add a provider, then the tile of `name`. */
    async connect(name) { if (!$('.sg-add-tile')) await h.click('.sg-add-provider'); await h.click(`.sg-add-tile[data-value="${name}"]`); },
    /** Roles: choose 'worca' | 'one' | 'each'. */
    async rolesMode(mode) { const r = $(`.sg-opt-radio[value="${mode}"]`); assert.ok(r, `no ${mode}`); if (!r.checked) await h.toggle(`.sg-opt-radio[value="${mode}"]`); },
    async type(sel, value) {
      const n = typeof sel === 'string' ? (h.field(sel) || $(sel)) : sel; assert.ok(n, `no ${sel}`);
      n.value = value; n.dispatchEvent(new window.Event('input', { bubbles: true })); await settle();
    },
    async pick(sel, value) {
      const n = typeof sel === 'string' ? (h.field(sel) || $(sel)) : sel; assert.ok(n, `no ${sel}`);
      n.value = value; n.dispatchEvent(new window.Event('change', { bubbles: true })); await settle();
    },
    async toggle(sel) {
      const n = $(sel); assert.ok(n, `no ${sel}`);
      n.checked = !n.checked; n.dispatchEvent(new window.Event('change', { bubbles: true })); await settle();
    },
    /** The handle's goTo (app.js's second openSetup), not a click in the guide. */
    async goTo(id) { handle.goTo(id); await settle(); },
    settle,
    applies: () => log.filter((r) => r.url === '/api/setup/apply' && r.method === 'POST'),
    writes: () => log.filter((r) => r.method !== 'GET'),
    close() { handle.close(); window.close(); },
  };
  return h;
}

/** The window regains focus, as when the person comes back from the key page's tab. */
export const focus = async (h) => { h.window.dispatchEvent(new h.window.Event('focus')); await h.settle(); };
export const providerReads = (h) => h.log.filter((r) => r.url === '/api/providers').length;

/** From an open re-run: per-run limit 5 → 7 on Preferences, Review, Apply (needs the Preferences painter). */
export async function applyLimit(h, value = '7') {
  await h.nav('prefs');
  await h.type('work.pipelineCostLimitUsd', value);
  await h.nav('review');
  await h.click('.sg-primary');
}

/**
 * The server side of "Network applies on Continue": a network-only apply answers 202 'stp_net…' and, once its done
 * frame arrived, GET /api/proxy/status returns the applied values. Any other apply answers 202 'stp_1'.
 */
export function netServer({ proxy = PROXY_OFF } = {}) {
  const st = { proxy, applied: [], ids: [] };
  const routes = {
    '/api/proxy/status': () => reply(st.proxy),
    '/api/setup/apply': (o, n) => {
      if (!o.body.network) return reply({ id: 'stp_1', steps: STEPS3 }, 202);
      st.applied.push(o.body.network); st.ids.push(`stp_net${n}`);
      return reply({ id: st.ids.at(-1), steps: NET_STEPS }, 202);
    },
  };
  /** The done frame for apply `n` (1-based): ok, or failed at `failAt` with `line`. */
  async function done(h, { n = st.applied.length, ok = true, failAt = null, line = 'It failed.' } = {}) {
    const id = st.ids[n - 1];
    if (ok) {
      const np = st.applied[n - 1].networkProxy;
      if (np) {
        st.proxy = np.enabled ? { settings: { enabled: true, upstream: np.upstream, auth: np.auth, noProxy: np.noProxy ? [np.noProxy] : [] },
          login: st.applied[n - 1].login ? { domain: st.applied[n - 1].login.domain, user: st.applied[n - 1].login.user } : st.proxy.login, state: 'ready' }
          : { ...PROXY_OFF, login: st.proxy.login };
      }
      for (const r of NET_STEPS) h.handle.onFrame({ type: 'setup-apply', id, result: { ...r, state: 'ok', line: 'Saved.' } });
    } else h.handle.onFrame({ type: 'setup-apply', id, result: { id: failAt, label: failAt, state: 'failed', line, retry: failAt } });
    h.handle.onFrame({ type: 'setup-apply', id, done: true, ok, retry: ok ? null : failAt });
    await h.settle();
  }
  return { st, routes, done };
}

/** The Copilot device-flow routes: a code, its polls (`pollAnswers`, one per poll; 'throw' rejects) and the models list. */
export const COPILOT_ROUTES = (pollAnswers = [reply({ ok: true, login: 'jdoe' })]) => ({
  '/api/providers/copilot/login': reply({ deviceCode: 'd1', userCode: 'ABCD-1234', interval: 0 }),
  '/api/providers/copilot/login/': (_o, n) => { const a = pollAnswers[Math.min(n, pollAnswers.length) - 1]; if (a === 'throw') throw new Error('down'); return a; },
  '/api/providers/copilot/models': reply({ models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', catalogId: 'copilot-claude-opus-5-5', inCatalog: false }] }),
});
