// test/ui-setup-assistant.test.mjs
// ui/public/setup-assistant.mjs — the seven-step setup dialog (plans/setup-assistant-design.md D11, D18, D19):
// the pure diff / gate helpers, then the dialog itself in jsdom with no app.js boot. Every dialog gets a
// routed fake fetchJson that records each request, manual timers the test flushes, and an injected clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  SETUP_STEPS, TEST_PASS_MS, LOGIN_RETRY_STEPS, proxyKey, initialAnswers, rolePatch, diffRows, buildApplyBody, nextGate, networkAnswered, CLAUDE_MISSING_LINE,
  stepOfField, setupStepForSignIn, safeHttpUrl, openSetupAssistant, teamNotice, askEngineOf, NO_CHANGES_LINE,
  normalizeGheHost, copilotHostOf, copilotHostMove, GHE_HOST_LINE, COPILOT_MOVE_LINE,
} from '../ui/public/setup-assistant.mjs';
import { normalizeGheHost as coreNormalizeGheHost, copilotBlockHost } from '../src/core/ghe-host.mjs';
import { checkRows } from './helpers/rows.mjs';
import { backdropClick, pressEscape, discardPrompt, keepEditing, discardChanges } from './helpers/popups.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const UNREACHABLE = 'Worca could not be reached. Check that it is still running.';

// ── fixtures ──
const SETTINGS = { uiLevel: 'simple', pipelineCostLimitUsd: 5, totalCostLimitUsd: null, costLimitResetPeriod: 'monthly',
  autoGeneratePrDescription: true, smartNaming: { suggestTitle: true, suggestBranch: true }, runEngine: null, modelRoles: {}, askEngine: null, askModels: {} };
const PROXY_OFF = { settings: { enabled: false }, login: null, state: 'off' };
const PROXY_ON = { settings: { enabled: true, upstream: 'http://proxy.acme.example:8080', auth: 'auto', noProxy: [] }, login: { domain: 'ACME', user: 'jdoe' }, state: 'ready' };
const PROVIDERS = { copilot: { connected: false, accountType: 'individual', login: null },
  openai: { configured: false, baseUrl: '' }, anthropic: { configured: false, baseUrl: '' }, broker: { enabled: false } };
/** The providers answer with the credential broker on and its Copilot slot in `state` ('set' = signed in on the key page). */
const BROKER = (state, keyPage = 'https://keys.acme.example/') => ({ ...PROVIDERS, broker: { enabled: true, keyPage, providers: { copilot: { slot: 'cp', state } } } });
const CATALOG = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }];
const check = (id, state, extra = {}) => ({ id, label: id, state, line: `${id} line`, ...extra });
const DETECT = { checks: [check('claude', 'ok'), check('git', 'ok'), check('direct', 'ok')] };
const DETECT_PROXY = { checks: [check('claude', 'ok'), check('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), check('direct', 'no')] };
const saved = ({ settings = SETTINGS, proxy = PROXY_OFF, providers = PROVIDERS } = {}) => ({ settings, proxy, providers, catalog: CATALOG });

// ── the jsdom harness ──
const tick = () => new Promise((r) => setImmediate(r));
const settle = async (n = 12) => { for (let i = 0; i < n; i++) await tick(); };
const reply = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, data });
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }

/**
 * Open the dialog over routed fakes. `routes`: url (exact, or a prefix ending in '/') → an answer, or
 * (opts, n) => answer | Promise | throw. Returns the handle, the request log, timers and the clock.
 */
const TEAM_NONE = { file: { found: false }, homes: [] };
async function open({ entry = 'first', step = 'check', settings = SETTINGS, proxy = PROXY_OFF, providers = PROVIDERS, detect = DETECT, routes = {}, level = 'simple',
  team = TEAM_NONE, teamHome = null, deps = undefined } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><button id="opener">open</button></body></html>', { url: 'http://localhost/' });
  const { window } = dom; const doc = window.document;
  if (level) doc.documentElement.dataset.level = level;
  const log = []; const counts = new Map();
  const table = {
    '/api/settings': reply(settings), '/api/proxy/status': reply(proxy), '/api/providers': reply(providers),
    '/api/config': reply({ models: CATALOG }), '/api/setup/detect': detect ? reply(detect) : reply({ error: 'no' }, 500),
    '/api/proxy/test': reply({ ok: true, results: [{ host: 'api.anthropic.com', ok: true, ms: 12 }] }),
    '/api/setup/team': reply(team),
    ...routes,
  };
  const fetchJson = async (url, opts = {}) => {
    log.push({ url, method: opts.method || 'GET', body: opts.body === undefined ? undefined : structuredClone(opts.body) });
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
  const handle = openSetupAssistant({ doc, fetchJson, entry, step, team: teamHome, timers, deps, now: () => clock.t, onClose: (how, info) => { closes.push(how); closeInfos.push(info); } });
  await settle();
  const $ = (sel) => doc.querySelector(`#setup-modal ${sel}`);
  const h = {
    window, doc, handle, log, closes, closeInfos, clock, queue, $,
    $$: (sel) => [...doc.querySelectorAll(`#setup-modal ${sel}`)],
    field: (name) => [...doc.querySelectorAll('#setup-modal [data-sa-field]')].find((n) => n.dataset.saField === name),
    title: () => $('#setup-title').textContent,
    status: () => $('.sa-status'),
    next: () => $('.sa-next'),
    /** Run every queued timer once (the ones they queue wait for the next flush). */
    async flush() { const due = queue.splice(0); for (const t of due) await t.f(); await settle(); },
    async click(sel) { const n = typeof sel === 'string' ? $(sel) : sel; assert.ok(n, `no ${sel}`); n.click(); await settle(); },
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
    async goTo(id) { handle.goTo(id); await settle(); },
    settle,
    applies: () => log.filter((r) => r.url === '/api/setup/apply' && r.method === 'POST'),
    writes: () => log.filter((r) => r.method !== 'GET'),
    close() { handle.close(); window.close(); },
  };
  return h;
}

/** The window regains focus, as when the person comes back from the key page's tab. */
const focus = async (h) => { h.window.dispatchEvent(new h.window.Event('focus')); await h.settle(); };
const providerReads = (h) => h.log.filter((r) => r.url === '/api/providers').length;

/** From an open re-run: per-run limit 5 → 7, Review, Apply. */
async function applyLimit(h, value = '7') {
  await h.goTo('work');
  await h.type('work.pipelineCostLimitUsd', value);
  await h.goTo('review');
  await h.click('.sa-next');
}
const STEPS3 = [{ id: 'proxy-swap', label: 'Proxy' }, { id: 'copilot-signin', label: 'Copilot' }, { id: 'role-test.deep', label: 'Deep thinking' }];
const NET_STEPS = [{ id: 'proxy-swap', label: 'Network proxy' }, { id: 'proxy-login', label: 'Proxy login' }];

/**
 * The server side of "Network applies on Next": a network-only apply answers 202 'stp_net…' and, once its done
 * frame arrived, GET /api/proxy/status returns the applied values. Any other apply answers 202 'stp_1'.
 */
function netServer({ proxy = PROXY_OFF } = {}) {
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

/** Model access: Copilot on, device flow through to "connected" (no notice: sign-in is enabled at once). `pollAnswers`: one per poll. */
async function signInCopilot(h, { pollAnswers = [reply({ ok: true, login: 'jdoe' })] } = {}) {
  if (!h.$('.sa-src-copilot').checked) await h.toggle('.sa-src-copilot');
  assert.equal(h.$('.sa-cp-ack'), null, 'no notice switch');
  assert.equal(h.$('.sa-cp-signin').disabled, false, 'Sign in is ready straight away');
  await h.click('.sa-cp-signin');
  assert.equal(h.$('.mv-cp-code').textContent, 'ABCD-1234');
  for (let i = 0; i < pollAnswers.length; i++) await h.flush();
}
const COPILOT_ROUTES = (pollAnswers = [reply({ ok: true, login: 'jdoe' })]) => ({
  '/api/providers/copilot/login': reply({ deviceCode: 'd1', userCode: 'ABCD-1234', interval: 0 }),
  '/api/providers/copilot/login/': (_o, n) => { const a = pollAnswers[Math.min(n, pollAnswers.length) - 1]; if (a === 'throw') throw new Error('down'); return a; },
  '/api/providers/copilot/models': reply({ models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5', catalogId: 'copilot-claude-opus-5-5', inCatalog: false }] }),
});

// ── 1. pure functions ──

test('pure helpers: proxyKey, initialAnswers, buildApplyBody, rolePatch, diffRows, nextGate, safeHttpUrl, small helpers', async () => {
  const n = { host: 'proxy.acme.example', port: '8080', auth: 'auto', noProxy: '' };
  await checkRows([
    { name: 'proxyKey: same values, same key; any one changed (the account too), another key', run: () => {
      assert.equal(proxyKey(n), proxyKey({ ...n }));
      for (const change of [{ host: 'p2.acme.example' }, { port: '8081' }, { auth: 'basic' }, { noProxy: '.corp' }, { domain: 'ACME' }, { user: 'jdoe' }]) assert.notEqual(proxyKey({ ...n, ...change }), proxyKey(n));
    } },
    { name: 'initialAnswers: a re-run keeps the saved proxy over detection; a first start fills a blank from HTTPS_PROXY; fix › access turns Copilot on', run: () => {
      const rerun = initialAnswers({ saved: saved({ proxy: PROXY_ON }), detect: { checks: [check('proxyEnv', 'ok', { facts: { host: 'other.example:3128' } })] }, entry: 'rerun' });
      assert.equal(rerun.network.host, 'proxy.acme.example');
      const first = initialAnswers({ saved: saved(), detect: DETECT_PROXY, entry: 'first' });
      assert.equal(first.network.mode, 'proxy'); assert.equal(first.network.host, 'proxy.acme.example'); assert.equal(first.network.port, '8080');
      assert.equal(first.found.proxy, 'proxy.acme.example:8080');
      assert.equal(initialAnswers({ saved: saved(), entry: 'fix', step: 'access' }).access.copilot, true);
    } },
    { name: 'buildApplyBody: nothing changed → {}; only the per-run limit → { work: { pipelineCostLimitUsd: 7 } }; a blank key never rides', run: () => {
      const s = saved(); const a = initialAnswers({ saved: s, entry: 'rerun' });
      assert.deepEqual(buildApplyBody(s, a), {});
      a.work.pipelineCostLimitUsd = 7;
      assert.deepEqual(buildApplyBody(s, a), { work: { pipelineCostLimitUsd: 7 } });
      for (const key of ['', '   ']) {
        const b = initialAnswers({ saved: s, entry: 'rerun' }); b.access.openai = true; b.access.openaiUrl = 'https://llm.acme.example/v1'; b.access.openaiKey = key;
        assert.equal(buildApplyBody(s, b).access.openai.apiKey, undefined);
      }
    } },
    { name: 'rolePatch: a cleared saved role is null; unchanged roles → {} and no models group', run: () => {
      const roles = { claude: { quick: { model: 'claude-haiku-5-5', effort: 'low' } } };
      assert.deepEqual(rolePatch(roles, { claude: { quick: null } }), { claude: { quick: null } });
      assert.deepEqual(rolePatch(roles, structuredClone(roles)), {});
      const s = saved({ settings: { ...SETTINGS, modelRoles: roles } });
      assert.equal(buildApplyBody(s, initialAnswers({ saved: s, entry: 'rerun' })).models, undefined);
    } },
    { name: 'diffRows: the cost-limit change marks exactly one row', run: () => {
      const s = saved(); const a = initialAnswers({ saved: s, entry: 'rerun' }); a.work.pipelineCostLimitUsd = 7;
      assert.deepEqual(diffRows(s, a).filter((r) => r.changed).map((r) => r.group), ['work']);
    } },
    { name: 'nextGate(network): a fresh pass for exactly the shown values, under TEST_PASS_MS; the saved proxy needs one too', run: () => {
      const s = saved({ proxy: PROXY_ON }); const a = initialAnswers({ saved: s, entry: 'rerun' }); const now = 5_000_000;
      const gate = (answers, tested, t = now) => nextGate('network', answers, { saved: s, tested, now: t });
      assert.deepEqual(gate(a, null), { ok: false, reason: 'Test the connection to continue' });
      const tested = { key: proxyKey(a.network), at: now };
      assert.equal(gate(a, tested).ok, true);
      assert.equal(gate(a, { ...tested, at: now - TEST_PASS_MS }).ok, false);
      for (const change of [{ host: 'p2.acme.example' }, { port: '8081' }, { auth: 'basic' }, { noProxy: '.corp' }]) {
        assert.equal(gate({ ...a, network: { ...a.network, ...change } }, tested).ok, false, JSON.stringify(change));
      }
    } },
    { name: 'nextGate(review): nothing changed is Finish with the empty line on a re-run, a fix and a first start; an unknown entry still says "Nothing changed."', run: () => {
      const s = saved(); const a = initialAnswers({ saved: s, entry: 'rerun' });
      for (const entry of ['rerun', 'fix']) assert.deepEqual(nextGate('review', a, { saved: s, entry }), { ok: true, finish: true, reason: NO_CHANGES_LINE }, entry);
      assert.deepEqual(nextGate('review', a, { saved: s, entry: 'other' }), { ok: false, reason: 'Nothing changed.' });
      const f = nextGate('review', a, { saved: s, entry: 'first' });
      assert.equal(f.ok, true); assert.equal(f.finish, true);
    } },
    { name: 'buildApplyBody with the broker on: importModels alone, never signIn', run: () => {
      const s = saved({ providers: BROKER('set') }); const a = initialAnswers({ saved: s, entry: 'rerun' });
      assert.equal(a.access.copilot, true);
      assert.equal(buildApplyBody(s, a).access, undefined, 'nothing to import: no copilot block');
      a.access.importModels = ['gpt-6-sol'];
      assert.deepEqual(buildApplyBody(s, a).access, { copilot: { importModels: ['gpt-6-sol'] } });
      assert.equal(diffRows(s, a).find((r) => r.group === 'access').changed, true);
      a.access.copilotAccount = 'business';
      assert.deepEqual(buildApplyBody(s, a).access.copilot, { importModels: ['gpt-6-sol'] }, 'the Plan control is hidden: accountType never rides');
      const stale = saved({ providers: BROKER('missing') }); const b = initialAnswers({ saved: stale, entry: 'rerun' });
      b.access.copilot = true; b.access.copilotConnected = true;
      assert.equal(buildApplyBody(stale, b).access, undefined, 'a stale connected answer against a saved missing sign-in sends no signIn');
    } },
    { name: 'nextGate(access): a connected Copilot passes with no consent step; the apply body never carries acknowledgeTerms', run: () => {
      const s = saved({ providers: { ...PROVIDERS, copilot: { ...PROVIDERS.copilot, connected: true } } });
      const a = initialAnswers({ saved: s, entry: 'rerun' });
      assert.equal(a.access.copilot, true); assert.equal('copilotAck' in a.access, false);
      assert.deepEqual(nextGate('access', a, { saved: s }), { ok: true, reason: '' });
      a.access.copilotAccount = 'business';
      assert.equal('acknowledgeTerms' in buildApplyBody(s, a).access.copilot, false);
    } },
    { name: 'Chat model: answers start from askModels[askEngine]; unchanged → no models group; a pick or a clear rides as models.askModels', run: () => {
      assert.equal(askEngineOf({}), 'claude'); assert.equal(askEngineOf({ askEngine: 'codex' }), 'codex'); assert.equal(askEngineOf({ askEngine: 'nope' }), 'claude');
      const s = saved({ settings: { ...SETTINGS, askEngine: 'codex', askModels: { codex: { model: 'gpt-5.5', effort: 'high' } } } });
      const a = initialAnswers({ saved: s, entry: 'rerun' });
      assert.deepEqual(a.models.askModel, { model: 'gpt-5.5', effort: 'high' });
      assert.equal(buildApplyBody(s, a).models, undefined);
      a.models.askModel = null;
      assert.deepEqual(buildApplyBody(s, a).models, { askModels: { codex: null } });
      a.models.askModel = { model: 'gpt-5.5-mini' };
      assert.deepEqual(buildApplyBody(s, a).models, { askModels: { codex: { model: 'gpt-5.5-mini' } } });
      const none = saved();
      assert.equal(initialAnswers({ saved: none, entry: 'rerun' }).models.askModel, null);
    } },
    { name: 'safeHttpUrl: http(s) only', run: () => {
      assert.equal(safeHttpUrl('https://keys.acme.example/'), 'https://keys.acme.example/');
      assert.equal(safeHttpUrl('http://localhost:4317/x'), 'http://localhost:4317/x');
      for (const bad of ['javascript:x', ' javascript:alert(1)', 'data:text/html,x', '//evil.example', '']) assert.equal(safeHttpUrl(bad), null, bad);
    } },
    { name: 'stepOfField, setupStepForSignIn, the step list and the login retry steps', run: () => {
      assert.equal(stepOfField('work.pipelineCostLimitUsd'), 'work');
      assert.equal(stepOfField('network.networkProxy'), 'network');
      assert.equal(stepOfField('nope'), 'review');
      assert.equal(setupStepForSignIn({ dataset: { provider: 'copilot' } }), 'access');
      assert.equal(setupStepForSignIn({ dataset: { provider: 'openai' } }), null);
      assert.equal(SETUP_STEPS.length, 7);
      assert.deepEqual([...LOGIN_RETRY_STEPS], ['proxy-swap', 'proxy-login']);
    } },
  ]);
});

// ── 1b. GHE.com tenant: the browser's host rule and the move helper ──

const GHE_ACCEPTED = ['acme.ghe.com', ' https://Acme.GHE.com/ ', 'a.ghe.com', 'a-b.ghe.com', `${'a'.repeat(63)}.ghe.com`];
const GHE_REFUSED = ['', 'ghe.com', 'http://acme.ghe.com', 'acme.ghe.com/x', 'acme.ghe.com:443', 'u@acme.ghe.com', 'a.b.ghe.com', '-a.ghe.com', 'a-.ghe.com',
  `${'a'.repeat(64)}.ghe.com`, 'acme.ghe.com//', 'acme.ghe.com?x', null, 42];

test('GHE.com host: the browser copy equals src/core normalizeGheHost and copilotBlockHost on every fixture', () => {
  for (const v of GHE_ACCEPTED) {
    assert.equal(typeof coreNormalizeGheHost(v), 'string', `core accepts ${JSON.stringify(v)}`);
    assert.equal(normalizeGheHost(v), coreNormalizeGheHost(v), JSON.stringify(v));
  }
  for (const v of GHE_REFUSED) {
    assert.equal(coreNormalizeGheHost(v), null, `core refuses ${JSON.stringify(v)}`);
    assert.equal(normalizeGheHost(v), null, JSON.stringify(v));
  }
  for (const accountType of ['individual', 'business', 'enterprise', 'ghe-com', '']) {
    for (const host of [...GHE_ACCEPTED, ...GHE_REFUSED]) {
      assert.equal(copilotHostOf(accountType, host), copilotBlockHost({ accountType, enterpriseHost: host }), `${accountType} ${JSON.stringify(host)}`);
    }
  }
});

test('copilotHostMove: github.com↔tenant and tenant↔tenant move; Individual/Business/Enterprise and the same tenant typed differently do not; not connected or broker on is null', () => {
  const providersOn = (copilot) => ({ ...PROVIDERS, copilot: { connected: true, login: 'jdoe', ...copilot } });
  const onGithub = saved({ providers: providersOn({ accountType: 'individual', enterpriseHost: null, githubHost: 'github.com' }) });
  const onTenant = saved({ providers: providersOn({ accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com' }) });
  const answers = (s, plan, host = '') => { const a = initialAnswers({ saved: s, entry: 'rerun' }); a.access.copilotAccount = plan; a.access.copilotHost = host; return a; };
  assert.equal(initialAnswers({ saved: onTenant, entry: 'rerun' }).access.copilotHost, 'acme.ghe.com', 'the saved host starts the answer');
  assert.equal(initialAnswers({ saved: onGithub, entry: 'rerun' }).access.copilotHost, '');
  assert.equal(copilotHostMove(onGithub, initialAnswers({ saved: onGithub, entry: 'rerun' })), null, 'untouched');
  assert.deepEqual(copilotHostMove(onGithub, answers(onGithub, 'ghe-com', ' https://Acme.ghe.com/ ')), { from: 'github.com', to: 'acme.ghe.com' });
  assert.deepEqual(copilotHostMove(onGithub, answers(onGithub, 'ghe-com', 'acme.ghe.com/x')), { from: 'github.com', to: null }, 'a host not valid yet still moves');
  assert.deepEqual(copilotHostMove(onTenant, answers(onTenant, 'ghe-com', 'globex.ghe.com')), { from: 'acme.ghe.com', to: 'globex.ghe.com' });
  assert.deepEqual(copilotHostMove(onTenant, answers(onTenant, 'business', 'acme.ghe.com')), { from: 'acme.ghe.com', to: 'github.com' });
  assert.equal(copilotHostMove(onTenant, answers(onTenant, 'ghe-com', ' https://ACME.ghe.com/ ')), null, 'the same tenant typed differently');
  for (const plan of ['business', 'enterprise', 'individual']) assert.equal(copilotHostMove(onGithub, answers(onGithub, plan)), null, plan);
  const hostless = saved({ providers: providersOn({ accountType: 'ghe-com', enterpriseHost: null, githubHost: null }) });
  assert.deepEqual(copilotHostMove(hostless, answers(hostless, 'individual')), { from: null, to: 'github.com' }, 'a saved tenant setting without a usable host moves to anything');
  const off = initialAnswers({ saved: saved(), entry: 'rerun' }); off.access.copilotAccount = 'ghe-com'; off.access.copilotHost = 'acme.ghe.com';
  assert.equal(copilotHostMove(saved(), off), null, 'not connected');
  const noCopilot = answers(onGithub, 'ghe-com', 'acme.ghe.com'); noCopilot.access.copilot = false;
  assert.equal(copilotHostMove(onGithub, noCopilot), null, 'Copilot off');
  const brokered = saved({ providers: BROKER('set') });
  assert.equal(copilotHostMove(brokered, answers(brokered, 'ghe-com', 'acme.ghe.com')), null, 'broker on');
  assert.equal(typeof GHE_HOST_LINE, 'string'); assert.equal(typeof COPILOT_MOVE_LINE, 'string');
});

test('buildApplyBody(GHE.com): the host rides (normalized) only for a sign-in not made yet; a saved or in-dialog sign-in and a saved tenant are never moved; broker on is imports only', () => {
  const tenant = (copilot = {}) => saved({ providers: { ...PROVIDERS, copilot: { connected: true, login: 'jdoe', accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com', ...copilot } } });
  const fresh = saved(); const a = initialAnswers({ saved: fresh, entry: 'rerun' });
  a.access.copilot = true; a.access.copilotAccount = 'ghe-com'; a.access.copilotHost = ' https://Acme.GHE.com/ ';
  a.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(fresh, a).access.copilot, { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', signIn: true, importModels: ['gpt-6-sol'] });
  a.access.copilotHost = ' acme.ghe.com/x ';
  assert.equal(buildApplyBody(fresh, a).access.copilot.enterpriseHost, 'acme.ghe.com/x', 'a bypassed gate reaches the server as typed, trimmed');
  a.access.copilotConnected = true; a.access.copilotLogin = 'jdoe'; a.access.importModels = [];
  assert.deepEqual(buildApplyBody(fresh, a).access.copilot, { signIn: true }, 'signed in in the dialog: Apply moves nothing');
  const s = tenant(); const same = initialAnswers({ saved: s, entry: 'rerun' });
  assert.equal(buildApplyBody(s, same).access, undefined, 'unchanged: no copilot block');
  same.access.copilotHost = ' https://ACME.ghe.com/ ';
  assert.equal(buildApplyBody(s, same).access, undefined, 'the same tenant typed differently is no change');
  for (const [plan, host] of [['ghe-com', 'globex.ghe.com'], ['business', 'acme.ghe.com'], ['individual', 'acme.ghe.com']]) {
    const b = initialAnswers({ saved: s, entry: 'rerun' }); b.access.copilotAccount = plan; b.access.copilotHost = host;
    assert.equal(buildApplyBody(s, b).access, undefined, `${plan} ${host}: only Switch and sign in moves the saved sign-in`);
    b.access.importModels = ['gpt-6-sol'];
    assert.deepEqual(buildApplyBody(s, b).access.copilot, { signIn: true, importModels: ['gpt-6-sol'] }, `${plan} ${host}: an import rides on the saved account`);
  }
  const brokered = saved({ providers: BROKER('set') }); const c = initialAnswers({ saved: brokered, entry: 'rerun' });
  c.access.copilotAccount = 'ghe-com'; c.access.copilotHost = 'acme.ghe.com'; c.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(brokered, c).access, { copilot: { importModels: ['gpt-6-sol'] } }, 'broker on: imports only');
});

test('nextGate(access) with GHE.com: an empty or invalid host gives GHE_HOST_LINE before the sign-in gate; a moved connected account gives COPILOT_MOVE_LINE; a same-host plan change passes; broker on skips both', () => {
  const gate = (s, a) => nextGate('access', a, { saved: s });
  const fresh = saved(); const a = initialAnswers({ saved: fresh, entry: 'rerun' });
  a.access.copilot = true; a.access.claude = true; a.access.copilotAccount = 'ghe-com';
  for (const host of ['', '   ', 'acme.ghe.com/x', 'ghe.com']) { a.access.copilotHost = host; assert.deepEqual(gate(fresh, a), { ok: false, reason: GHE_HOST_LINE }, JSON.stringify(host)); }
  a.access.copilotHost = ' https://Acme.ghe.com/ ';
  assert.deepEqual(gate(fresh, a), { ok: false, reason: 'Sign in to GitHub Copilot to continue' }, 'a valid host: the sign-in gate follows');
  a.access.copilot = false; a.access.claude = false;
  assert.deepEqual(gate(fresh, a), { ok: false, reason: 'Pick at least one source' }, 'no source first');
  const onGithub = saved({ providers: { ...PROVIDERS, copilot: { connected: true, login: 'jdoe', accountType: 'individual', enterpriseHost: null, githubHost: 'github.com' } } });
  const b = initialAnswers({ saved: onGithub, entry: 'rerun' });
  assert.deepEqual(gate(onGithub, b), { ok: true, reason: '' });
  b.access.copilotAccount = 'business';
  assert.deepEqual(gate(onGithub, b), { ok: true, reason: '' }, 'Business uses github.com too');
  b.access.copilotAccount = 'ghe-com'; b.access.copilotHost = '';
  assert.deepEqual(gate(onGithub, b), { ok: false, reason: GHE_HOST_LINE }, 'the host gate comes before the move gate');
  b.access.copilotHost = 'acme.ghe.com';
  assert.deepEqual(gate(onGithub, b), { ok: false, reason: COPILOT_MOVE_LINE });
  const brokered = saved({ providers: BROKER('set') }); const c = initialAnswers({ saved: brokered, entry: 'rerun' });
  c.access.copilotAccount = 'ghe-com'; c.access.copilotHost = '';
  assert.deepEqual(gate(brokered, c), { ok: true, reason: '' }, 'broker on: no host gate');
});

// ── 2. the dialog ──

test('corporate Copilot path: proxy test → Next applies the network → device sign-in → roles → Apply, in one dialog (AC-4.2, AC-4.3)', async () => {
  const net = netServer();
  const h = await open({ detect: DETECT_PROXY, routes: { ...COPILOT_ROUTES(), ...net.routes } });
  try {
    assert.ok(h.doc.querySelector('#setup-modal .card.setup-card.dlg'), 'the card is laid out by layoutDialog');
    assert.equal(h.$('.sa-step-of').textContent, 'Step 1 of 7');
    await h.click('.sa-next');                               // Start
    assert.equal(h.title(), 'How does this machine reach the internet?');
    assert.match(h.$('.sa-found').textContent, /Found in your environment: proxy\.acme\.example:8080/);
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.click('.sa-test');
    assert.equal(h.next().disabled, false, 'a pass for the shown values');
    await h.click('.sa-change');
    await h.type('network.networkProxy.port', '8081');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.type('network.login.domain', 'ACME');
    await h.type('network.login.user', 'jdoe');
    await h.type('network.login.password', 'S3cret!');
    h.$('.sa-test').focus();
    await h.click('.sa-test');
    assert.equal(h.doc.activeElement, h.$('.sa-test'), 'the repaint keeps focus on Test, not the first control at the top');
    const testBody = h.log.filter((r) => r.url === '/api/proxy/test').at(-1).body;
    assert.deepEqual(testBody.login, { domain: 'ACME', user: 'jdoe', password: 'S3cret!' }, 'the Test carries the typed login');
    await h.click('.sa-next');                               // Next on Network: a network-only apply
    assert.equal(h.applies().length, 1);
    assert.deepEqual(Object.keys(h.applies()[0].body), ['network'], 'only the network group');
    assert.equal(h.applies()[0].body.network.networkProxy.upstream, 'http://proxy.acme.example:8081');
    assert.equal(h.applies()[0].body.network.login.password, 'S3cret!');
    assert.equal(h.title(), 'How does this machine reach the internet?', 'it waits on Network');
    assert.equal(h.status().textContent, 'Working…');
    assert.equal(h.$$('.sa-net-apply li.sa-row').length, 2, 'its progress shows inline');
    assert.equal(h.field('network.login.password').value, '', 'the password is scrubbed after the 202');
    await net.done(h);
    assert.equal(h.title(), 'Where should Worca get its models?');
    assert.equal(h.$('.sa-net-saved').textContent, 'The corporate proxy is saved and on.');
    assert.equal(h.log.filter((r) => r.url === '/api/proxy/status').length, 2, 'the saved values were reloaded');
    await signInCopilot(h);
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    await h.click('.sa-next');                               // → Models
    await h.pick(h.$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model'), 'copilot-claude-opus-5-5');
    await h.click('.sa-next'); await h.click('.sa-next');    // → How you work → Review
    const netRow = h.$('.sa-review tr[data-group="network"]');
    assert.match(netRow.textContent, /Saved/);
    assert.doesNotMatch(netRow.textContent, /Changed/);
    assert.equal(h.next().textContent, 'Apply');
    await h.click('.sa-next');
    const urls = h.log.map((r) => r.url);
    assert.equal(urls.includes('/api/providers/copilot/acknowledge'), false, 'no acknowledge call');
    assert.ok(h.log.indexOf(h.applies()[0]) < urls.indexOf('/api/providers/copilot/login'), 'the network applied before the Copilot calls');
    assert.equal(h.log.some((r) => r.url === '/api/settings' && r.method === 'POST'), false, 'no POST /api/settings');
    assert.equal(h.doc.documentElement.dataset.level, 'simple');
    const body = h.applies()[1].body;
    assert.equal(body.access.copilot.signIn, true);
    assert.equal('acknowledgeTerms' in body.access.copilot, false);
    assert.ok(body.access.copilot.importModels.includes('claude-opus-5-5'));
    assert.equal(body.work?.uiLevel, undefined);
    assert.equal(body.network, undefined, 'the final Apply sends no network group');
    assert.equal(h.title(), 'Setting up Worca…');
  } finally { h.close(); }
});
test('Network gate: each of host, port, Login and No proxy hosts re-locks Next after a pass; the pass expires on screen (qa-1-1, ux-2-4)', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try {
    assert.equal(h.title(), 'How does this machine reach the internet?');
    const edits = [
      ['host', () => h.type('network.networkProxy', 'p2.acme.example')],
      ['port', () => h.type('network.networkProxy.port', '3128')],
      ['login', () => h.pick('network.networkProxy.auth', 'basic')],
      ['go direct to', () => h.type('network.networkProxy.noProxy', '.corp.acme.example')],
    ];
    for (const [name, edit] of edits) {
      await h.click('.sa-test');
      assert.equal(h.next().disabled, false, `${name}: passed`);
      await edit();
      assert.equal(h.next().disabled, true, `${name}: re-locked`);
      assert.equal(h.status().textContent, 'Test the connection to continue', name);
    }
    await h.click('.sa-test');
    assert.equal(h.next().disabled, false);
    h.clock.t += TEST_PASS_MS;
    await h.flush();                                         // the pass timer repaints the foot, no input
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
  } finally { h.close(); }
});

test('Network gate: changing a field back to the tested value without a new test keeps Next locked', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
  try {
    await h.click('.sa-test');
    assert.equal(h.next().disabled, false);
    await h.type('network.networkProxy', 'p2.acme.example');
    await h.type('network.networkProxy', 'proxy.acme.example');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    await h.pick('network.networkProxy.auth', 'basic');
    await h.pick('network.networkProxy.auth', 'auto');
    assert.equal(h.next().disabled, true, 'Login back to the tested value');
  } finally { h.close(); }
});

test('keyboard: a step change moves focus into the dialog, and Tab / Shift+Tab wrap inside it', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    const inside = () => h.$('.setup-card').contains(h.doc.activeElement);
    h.next().focus();
    await h.click('.sa-next');                               // Start → Network
    assert.equal(h.title(), 'How does this machine reach the internet?');
    assert.ok(inside(), `focus is on ${h.doc.activeElement?.tagName}`);
    await h.click('.sa-back');
    assert.ok(inside(), 'Back keeps focus inside');
    const tab = (shiftKey) => {
      const e = new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      h.doc.activeElement.dispatchEvent(e);
      return e.defaultPrevented;
    };
    await h.click('.sa-next');
    const list = h.$$('button:not([disabled]), input:not([disabled]), select:not([disabled])');
    list.at(-1).focus();
    assert.equal(tab(false), true);
    assert.equal(h.doc.activeElement, list[0], 'Tab on the last control wraps to the first');
    assert.equal(tab(true), true);
    assert.equal(h.doc.activeElement, list.at(-1), 'Shift+Tab on the first wraps to the last');
  } finally { h.close(); }
});

test('the second button: none when the step is as saved, Use saved values once it differs, which puts it back', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.goTo('work');
    assert.equal(h.$('.sa-skip'), null, 'nothing to discard and Next is open: Back and Next only');
    await h.type('work.pipelineCostLimitUsd', '9');
    assert.equal(h.$('.sa-skip').textContent, 'Use saved values');
    await h.click('.sa-skip');
    assert.equal(h.title(), 'Check and apply');
    await h.goTo('work');
    assert.equal(h.$('[data-sa-field="work.pipelineCostLimitUsd"]').value, '5', 'the saved limit is back');
    assert.equal(h.$('.sa-skip'), null);
  } finally { h.close(); }
});

test('Network › More: timeouts show their defaults and only a changed one is sent; the port note only with a running proxy', async () => {
  const value = (h, k) => h.$(`[data-sa-field="network.networkProxy.timeouts.${k}"]`).value;
  let h = await open({ entry: 'rerun', proxy: { ...PROXY_ON, running: false } });
  try {
    await h.goTo('network');
    await h.click('.sa-more');
    assert.deepEqual(['connectMs', 'authMs', 'idleMs'].map((k) => value(h, k)), ['60', '60', '300']);
    assert.equal(h.$('.sa-step').textContent.includes('Leave it empty and Worca picks a free port each time it starts.'), true, 'what empty means, always');
    assert.equal(h.$('[data-sa-field="network.networkProxy.fixedPort"]').placeholder, 'Automatic');
    assert.equal(h.$('.sa-step').textContent.includes('Programs already using the old port'), false, 'nothing running: no switch note');
    await h.type('network.networkProxy.timeouts.idleMs', '300');                 // the default again: not sent
    await h.type('network.networkProxy.timeouts.connectMs', '90');
    await h.click('.sa-test');
    const sent = h.log.filter((r) => r.url === '/api/proxy/test').at(-1).body.networkProxy;
    assert.deepEqual(sent.timeouts, { connectMs: 90000 });
  } finally { h.close(); }
  h = await open({ entry: 'rerun', proxy: { ...PROXY_ON, running: true } });
  try {
    await h.goTo('network');
    await h.click('.sa-more');
    assert.equal(h.$('.sa-step').textContent.includes('Takes effect at once. Programs already using the old port keep it until Worca restarts.'), true, 'a running proxy: the switch note');
  } finally { h.close(); }
});

test('Network: Reset to defaults puts login mode, no proxy hosts, local port and timeouts back; host and account stay', async () => {
  const saved = { ...PROXY_ON, settings: { ...PROXY_ON.settings, auth: 'basic', noProxy: ['intranet.example.com'], fixedPort: 18080, timeouts: { connectMs: 90000 } } };
  const h = await open({ entry: 'rerun', proxy: saved });
  try {
    await h.goTo('network');
    await h.click('.sa-more');
    await h.click('.sa-reset');
    const v = (f) => h.$(`[data-sa-field="${f}"]`).value;
    assert.equal(v('network.networkProxy.auth'), 'auto');
    assert.equal(v('network.networkProxy.noProxy'), '');
    assert.equal(v('network.networkProxy.fixedPort'), '');
    assert.equal(v('network.networkProxy.timeouts.connectMs'), '60');
    assert.equal(v('network.networkProxy'), 'proxy.acme.example', 'the proxy address has no default');
    assert.equal(v('network.login.user'), 'jdoe', 'nor does the account');
    assert.equal(h.next().disabled, true, 'like any edit, the reset needs a new Test');
  } finally { h.close(); }
});

test('Network: Auto-detect fills host, port and a manual bypass list, says where they came from, and needs a new Test', async () => {
  const found = { found: true, source: 'manual', host: 'proxy.example.com', port: 3128, noProxy: ['*.corp.example.com'], also: [], line: 'From your macOS proxy settings.' };
  const h = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/proxy/detect': reply(found) } });
  try {
    await h.goTo('network');
    await h.click('.sa-detect');
    const v = (f) => h.$(`[data-sa-field="${f}"]`).value;
    assert.deepEqual([v('network.networkProxy'), v('network.networkProxy.port'), v('network.networkProxy.noProxy')], ['proxy.example.com', '3128', '*.corp.example.com']);
    assert.equal(h.$('.sa-detect-line').textContent, 'From your macOS proxy settings.');
    assert.equal(h.next().disabled, true, 'detected values still need a Test');
  } finally { h.close(); }
  const none = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/proxy/detect': reply({ found: false, source: 'none', line: 'No proxy is set in your macOS settings.' }) } });
  try {
    await none.goTo('network');
    await none.click('.sa-detect');
    assert.equal(none.$('[data-sa-field="network.networkProxy"]').value, 'proxy.acme.example', 'nothing found: the address stays');
    assert.equal(none.$('.sa-detect-line').textContent, 'No proxy is set in your macOS settings.');
  } finally { none.close(); }
});

test('re-run gate: the saved proxy still needs a Test; Skip keeps it and the body has no network (product-1-1)', async () => {
  const h = await open({ entry: 'rerun', proxy: PROXY_ON, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.click('.sa-next');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
    assert.equal(h.$('.sa-skip').textContent, 'Skip step', 'Next is blocked: the way past keeps the saved proxy');
    await h.click('.sa-skip');
    assert.equal(h.title(), 'Where should Worca get its models?');
    await applyLimit(h);
    const body = h.applies()[0].body;
    assert.equal(body.network, undefined);
    assert.deepEqual(body, { work: { pipelineCostLimitUsd: 7 } });
  } finally { h.close(); }
});

test('a failing Test on the collapsed "Found" row opens the fields', async () => {
  const h = await open({ detect: DETECT_PROXY, routes: { '/api/proxy/test': reply({ ok: false, results: [{ host: 'api.anthropic.com', ok: false, error: 'refused' }] }) } });
  try {
    await h.click('.sa-next');
    assert.equal(h.field('network.networkProxy'), undefined, 'collapsed');
    await h.click('.sa-test');
    assert.ok(h.field('network.networkProxy'), 'the host input shows');
    assert.equal(h.next().disabled, true);
  } finally { h.close(); }
});

test('UNTESTED: Next on Network stays on Network with the error, and Next stays locked once an input clears it (qa-1-1)', async () => {
  const err = { field: 'network.networkProxy', code: 'UNTESTED', error: 'Test these proxy settings first…' };
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': reply(err, 400) } });
  try {
    await h.type('network.networkProxy.port', '3128');
    await h.click('.sa-test');
    await h.click('.sa-next');
    assert.equal(h.applies().length, 1);
    assert.equal(h.title(), 'How does this machine reach the internet?');
    assert.equal(h.status().textContent, err.error);
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.field('network.networkProxy').getAttribute('aria-invalid'), 'true');
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    await h.type('network.networkProxy.noProxy', '');
    assert.equal(h.next().disabled, true);
    assert.equal(h.status().textContent, 'Test the connection to continue');
  } finally { h.close(); }
});

test('Network applies on Next: unchanged values post nothing (D19); Direct after a saved proxy applies; a typed account needs its own Test', async () => {
  await checkRows([
    { name: 're-run, saved proxy unchanged: Test, Next moves on with no apply', run: async () => {
      const h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON });
      try {
        await h.click('.sa-test');
        await h.click('.sa-next');
        assert.equal(h.title(), 'Where should Worca get its models?');
        assert.equal(h.applies().length, 0);
        assert.equal(h.$('.sa-net-saved'), null, 'nothing new was saved');
      } finally { h.close(); }
    } },
    { name: 're-run, Direct unchanged: Next moves on with no apply', run: async () => {
      const h = await open({ entry: 'rerun', step: 'network' });
      try {
        await h.click('.sa-next');
        assert.equal(h.title(), 'Where should Worca get its models?');
        assert.equal(h.applies().length, 0);
      } finally { h.close(); }
    } },
    { name: 'Direct after a saved proxy: Next posts { enabled: false }; Review finishes with the saved row', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'rerun', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.click('.seg button[data-value="direct"]');
        await h.click('.sa-next');
        assert.deepEqual(h.applies()[0].body, { network: { networkProxy: { enabled: false } } });
        await net.done(h);
        assert.equal(h.title(), 'Where should Worca get its models?');
        assert.equal(h.$('.sa-net-saved').textContent, 'Direct connection saved.');
        await h.goTo('review');
        const li = h.$('.sa-review tr[data-group="network"]');
        assert.ok(li, 'a re-run lists the saved network row');
        assert.match(li.textContent, /Saved/);
        assert.equal(h.next().textContent, 'Finish');
        assert.equal(h.status().textContent, 'Direct connection saved. Nothing else to change.');
        await h.click('.sa-next');
        await h.click('.sa-continue');
        assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
      } finally { h.close(); }
    } },
    { name: 'editing the domain, user or password after a pass needs a new Test', run: async () => {
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON });
      try {
        for (const [f, v] of [['network.login.domain', 'OTHER'], ['network.login.user', 'jane'], ['network.login.password', 'x']]) {
          await h.click('.sa-test');
          assert.equal(h.next().disabled, false, f);
          await h.type(f, v);
          assert.equal(h.next().disabled, true, `${f}: re-locked`);
        }
      } finally { h.close(); }
    } },
    { name: 'Skip all after Network applied: the dialog says the proxy is saved and on', run: async () => {
      const net = netServer();
      const h = await open({ entry: 'first', step: 'network', routes: net.routes });
      try {
        await h.click('.seg button[data-value="proxy"]');
        await h.type('network.networkProxy', 'proxy.acme.example');
        await h.click('.sa-test');
        await h.click('.sa-next');
        await net.done(h);
        await h.click('.sa-back');                            // back to Network: the line stays
        assert.equal(h.$('.sa-net-saved').textContent, 'The corporate proxy is saved and on.');
        await h.click('.sa-next');                            // unchanged now: no second apply
        assert.equal(h.applies().length, 1);
        assert.equal(h.$('.sa-net-saved').textContent, 'The corporate proxy is saved and on.');
      } finally { h.close(); }
    } },
  ]);
});
test('Apply rows: one per step, a spinner on the first unfinished one, frames fill them, Continue / Retry / Back to review (AC-4.6)', async () => {
  await checkRows([
    { name: 'three steps, running then waiting; a frame marks Done and moves the spinner; done ok → Continue → onClose(done)', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
      try {
        await applyLimit(h);
        assert.equal(h.$('.sa-step-of').textContent, 'Step 7 of 7');
        let rows = h.$$('.sa-apply li.sa-row');
        assert.equal(rows.length, 3);
        assert.equal(rows[0].dataset.state, 'running'); assert.ok(rows[0].querySelector('.mk-phase-spin'));
        assert.deepEqual(rows.slice(1).map((r) => r.dataset.state), ['pending', 'pending']);
        assert.ok(rows[1].querySelector('.mk-phase-dot'));
        assert.equal(h.$('.confirm-actions').children.length, 0, 'no button while it runs');
        assert.equal(h.status().textContent, 'Working…');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'proxy-swap', state: 'ok', line: 'Saved. New connections use it now.' } });
        rows = h.$$('.sa-apply li.sa-row');
        assert.equal(rows[0].querySelector('.badge').textContent, 'Done');
        assert.match(rows[0].textContent, /Saved\. New connections use it now\./);
        assert.equal(rows[1].dataset.state, 'running');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
        assert.equal(h.title(), 'Worca is ready');
        assert.equal(h.$('.confirm-actions').children.length, 0, 'no button while finishSetup is asked');
        await h.settle();
        await h.click('.sa-continue');
        assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: undefined, readyShown: true });
        assert.equal(h.doc.getElementById('setup-modal'), null);
      } finally { h.close(); }
    } },
    { name: 'a failed step with retry → Retry posts the kept body with fromStep; retry null → Back to review', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: STEPS3 }, 202) } });
      try {
        await applyLimit(h);
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'copilot-signin', state: 'failed', line: 'Sign-in failed.' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'copilot-signin' });
        assert.equal(h.title(), 'Setup stopped');
        assert.equal(h.$('.badge.red').textContent, 'Failed');
        assert.ok(h.$('.sa-close'));
        await h.click('.sa-retry');
        assert.deepEqual(h.applies()[1].body, { work: { pipelineCostLimitUsd: 7 }, fromStep: 'copilot-signin' });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: null });
        assert.equal(h.$('.sa-back-review'), null, 'the old job id is ignored');
      } finally { h.close(); }
      const g = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
      try {
        await applyLimit(g);
        g.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: null });
        assert.ok(g.$('.sa-back-review'));
        await g.click('.sa-back-review');
        assert.equal(g.title(), 'Check and apply');
      } finally { g.close(); }
    } },
    { name: 'frames that beat the 202 are replayed for their id only (qa-1-2)', run: async () => {
      const held = deferred();
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': () => held.promise } });
      try {
        await applyLimit(h);
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'proxy-swap', state: 'ok', line: 'early line' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_other', result: { id: 'role-test.deep', state: 'failed', line: 'other job' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
        held.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await settle();
        assert.ok(h.$('.sa-continue'));
        assert.match(h.$('.sa-apply li[data-step="proxy-swap"]').textContent, /early line/);
        assert.doesNotMatch(h.$('.sa-apply').textContent, /other job/);
      } finally { h.close(); }
    } },
    { name: 'the poll fallback: no frames, GET /api/setup/apply/:id done ok → Continue', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202),
        '/api/setup/apply/': reply({ id: 'stp_1', done: true, ok: true, results: STEPS3.map((s) => ({ ...s, state: 'ok', line: 'ok' })) }) } });
      try {
        await applyLimit(h);
        assert.equal(h.queue[0]?.ms, 2000);
        await h.flush();
        assert.ok(h.log.some((r) => r.url === '/api/setup/apply/stp_1'));
        assert.ok(h.$('.sa-continue'));
        assert.equal(h.$$('.sa-apply .badge.green').length, 3);
      } finally { h.close(); }
    } },
    { name: 'a Retry POST held open shows only Working…; frames for the new id buffer until its 202 (qa-2-1, ux-2-2)', run: async () => {
      const held = deferred();
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': (_o, n) => (n === 1 ? reply({ id: 'stp_1', steps: STEPS3 }, 202) : held.promise) } });
      try {
        await applyLimit(h);
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'copilot-signin' });
        await h.click('.sa-retry');
        assert.equal(h.$('.confirm-actions').children.length, 0);
        assert.equal(h.status().textContent, 'Working…');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', result: { id: 'copilot-signin', state: 'ok', line: 'Signed in.' } });
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_2', done: true, ok: true });
        held.resolve(reply({ id: 'stp_2', steps: STEPS3.slice(1) }, 202)); await settle();
        assert.ok(h.$('.sa-continue'));
      } finally { h.close(); }
    } },
    { name: '409 SETUP_RUNNING polls the running id at once and paints its rows (architect-2-3)', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ code: 'SETUP_RUNNING', id: 'stp_9', error: 'busy' }, 409),
        '/api/setup/apply/': reply({ id: 'stp_9', done: false, results: [{ id: 'proxy-swap', label: 'Proxy', state: 'ok', line: 'running job row' }] }) } });
      try {
        await applyLimit(h);
        assert.equal(h.queue[0]?.ms, 0);
        await h.flush();
        assert.ok(h.log.some((r) => r.url === '/api/setup/apply/stp_9'));
        assert.match(h.$('.sa-apply').textContent, /running job row/);
      } finally { h.close(); }
    } },
    { name: 'five failed polls in a row: lost job, Close and Back to review, not busy (ux-2-3)', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202),
        '/api/setup/apply/': reply({ error: 'No such setup apply.' }, 404) } });
      try {
        await applyLimit(h);
        for (let i = 0; i < 5; i++) await h.flush();
        assert.equal(h.status().textContent, 'Worca lost track of this setup. Check the rows, then go back to review.');
        assert.ok(h.$('.sa-close')); assert.ok(h.$('.sa-back-review'));
        assert.equal(h.$('.setup-card').dataset.fbState, undefined);
        pressEscape(h.window); await settle();
        assert.deepEqual(h.closes, ['later'], 'Escape closes a finished Apply');
        assert.equal(discardPrompt(h.doc), null);
      } finally { h.close(); }
    } },
  ]);
});

test('secrets: scrubbed after the 202; a failed network apply stays on Network and its Retry asks for the password again (security-1-1, security-2-1)', async () => {
  const run = async (retryAt) => {
    const net = netServer({ proxy: PROXY_ON });
    const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
    try {
      await h.type('network.networkProxy.port', '3128');
      await h.type('network.login.password', 'pw-1');
      await h.click('.sa-test');
      await h.click('.sa-next');
      const first = h.applies()[0].body;
      assert.equal(first.network.login.password, 'pw-1');
      assert.equal(h.field('network.login.password').value, '', 'the password was scrubbed');
      await net.done(h, { ok: false, failAt: retryAt, line: 'The proxy refused it.' });
      assert.equal(h.title(), 'How does this machine reach the internet?', 'a failure stays on Network');
      assert.equal(h.status().textContent, 'The proxy refused it.');
      assert.ok(h.status().classList.contains('err'));
      assert.match(h.$('.sa-net-apply').textContent, /The proxy refused it\./);
      assert.equal(h.field('network.networkProxy').disabled, true, 'the planned proxy values are read-only');
      assert.equal(h.next().textContent, 'Retry');
      assert.equal(h.next().disabled, true);
      await h.type('network.login.password', 'pw-2');
      assert.equal(h.next().disabled, false);
      await h.click('.sa-next');
      const again = h.applies()[1].body;
      assert.equal(again.fromStep, retryAt);
      assert.equal(again.network.login.password, 'pw-2');
      assert.equal(again.network.networkProxy.upstream, 'http://proxy.acme.example:3128');
      const bodies = h.log.map((r) => JSON.stringify(r.body ?? null));
      const tests = h.log.filter((r) => r.url === '/api/proxy/test').map((r) => h.log.indexOf(r));
      assert.deepEqual(bodies.map((b, i) => (b.includes('pw-1') ? i : -1)).filter((i) => i >= 0), [...tests, h.log.indexOf(h.applies()[0])].sort((a, b) => a - b));
      assert.deepEqual(bodies.map((b, i) => (b.includes('pw-2') ? i : -1)).filter((i) => i >= 0), [h.log.indexOf(h.applies()[1])]);
      await net.done(h, { n: 2 });
      assert.equal(h.title(), 'Where should Worca get its models?');
    } finally { h.close(); }
  };
  await checkRows([
    { name: 'retry at proxy-swap', run: () => run('proxy-swap') },
    { name: 'retry at proxy-login', run: () => run('proxy-login') },
    { name: 'the final Apply: keys scrubbed after the 202; Retry at copilot-signin posts at once without them', run: async () => {
      const h = await open({ entry: 'rerun', step: 'access', routes: { '/api/setup/apply': (_o, n) => reply({ id: `stp_${n}`, steps: STEPS3 }, 202) } });
      try {
        await h.toggle('.sa-src-openai');
        await h.type('access.openai.baseUrl', 'https://llm.acme.example/v1');
        await h.type('access.openai.apiKey', 'sk-secret');
        await h.goTo('review');
        await h.click('.sa-next');
        assert.equal(h.applies()[0].body.access.openai.apiKey, 'sk-secret');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'copilot-signin' });
        await h.click('.sa-retry');
        const again = h.applies()[1].body;
        assert.equal(again.fromStep, 'copilot-signin');
        assert.equal(again.network, undefined);
        assert.equal(again.access?.openai?.apiKey, undefined);
      } finally { h.close(); }
    } },
    { name: 'Skip after a failed network apply re-reads what is saved and moves on', run: async () => {
      const net = netServer({ proxy: PROXY_ON });
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: net.routes });
      try {
        await h.type('network.networkProxy.port', '3128');
        await h.click('.sa-test');
        await h.click('.sa-next');
        await net.done(h, { ok: false, failAt: 'proxy-swap' });
        const reads = h.log.filter((r) => r.url === '/api/proxy/status').length;
        await h.click('.sa-skip');
        assert.equal(h.log.filter((r) => r.url === '/api/proxy/status').length, reads + 1);
        assert.equal(h.title(), 'Where should Worca get its models?');
        assert.equal(h.applies().length, 1);
      } finally { h.close(); }
    } },
    { name: 'Back in login-retry mode returns to the failed Apply screen', run: async () => {
      const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_ON, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
      try {
        await h.type('network.login.password', 'pw-1');
        await h.click('.sa-test');
        await h.goTo('review');
        await h.click('.sa-next');
        h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: false, retry: 'proxy-login' });
        await h.click('.sa-retry');
        await h.click('.sa-back');
        assert.equal(h.title(), 'Setup stopped');
        assert.ok(h.$('.sa-close')); assert.ok(h.$('.sa-retry'));
      } finally { h.close(); }
    } },
  ]);
});
test('a 400 field error returns to its step, marks the input and shows the server line', async () => {
  const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ field: 'work.pipelineCostLimitUsd', error: 'x' }, 400) } });
  try {
    await applyLimit(h);
    assert.equal(h.title(), 'How do you want to work?');
    assert.equal(h.status().textContent, 'x');
    assert.ok(h.status().classList.contains('err'));
    assert.equal(h.field('work.pipelineCostLimitUsd').getAttribute('aria-invalid'), 'true');
    assert.equal(h.$('.setup-card').dataset.fbState, undefined);
    await h.type('work.pipelineCostLimitUsd', '7');
    assert.equal(h.status().textContent, '');
    assert.equal(h.field('work.pipelineCostLimitUsd').hasAttribute('aria-invalid'), false, 'the cleared error leaves no aria-invalid');
  } finally { h.close(); }
});

test('rejected requests: a failed load offers Try again; a rejected apply clears busy and says Worca is unreachable (ux-1-2, ux-2-1)', async () => {
  await checkRows([
    { name: 'load fails, Try again succeeds, the error clears', run: async () => {
      const h = await open({ routes: { '/api/settings': (_o, n) => { if (n === 1) throw new Error('down'); return reply(SETTINGS); } } });
      try {
        assert.equal(h.$('.badge.red').textContent, 'Couldn\'t load your settings.');
        assert.match(h.status().textContent, /^Couldn't load your settings\. Worca could not be reached/);
        assert.equal(h.next().disabled, true);
        await h.click('.sa-reload');
        assert.equal(h.title(), 'Let’s set up Worca');
        assert.ok(h.$('.sa-check'));
        assert.equal(h.status().textContent, '');
        assert.equal(h.next().disabled, false);
      } finally { h.close(); }
    } },
    { name: 'a rejected apply POST', run: async () => {
      const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': () => { throw new Error('down'); } } });
      try {
        await applyLimit(h);
        assert.equal(h.$('.setup-card').dataset.fbState, undefined);
        assert.ok(h.next());
        assert.equal(h.status().textContent, UNREACHABLE);
      } finally { h.close(); }
    } },
  ]);
});

test('re-run: saved values in the fields, only changed rows on Review, nothing changed offers Finish (AC-4.4)', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.goTo('review');
    assert.equal(h.$$('.sa-review tbody tr').length, 0);
    assert.equal(h.$('.sa-review-empty').textContent, NO_CHANGES_LINE);
    assert.equal(h.next().disabled, false);
    assert.equal(h.status().textContent, NO_CHANGES_LINE);
    assert.equal(h.next().textContent, 'Finish');
    await h.goTo('work');
    assert.equal(h.field('work.pipelineCostLimitUsd').value, '5');
    await h.type('work.pipelineCostLimitUsd', '7');
    await h.goTo('review');
    const rows = h.$$('.sa-review tbody tr');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].querySelector('.badge.amber').textContent, 'Changed');
    await h.click(rows[0].querySelector('.sa-change'));
    assert.equal(h.title(), 'How do you want to work?');
  } finally { h.close(); }
});

test('fix: nothing changed on Review offers Finish, which posts nothing and closes without an apply', async () => {
  const h = await open({ entry: 'fix', step: 'network' });
  try {
    await h.goTo('review');
    assert.equal(h.$('.sa-review-empty').textContent, NO_CHANGES_LINE);
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    assert.equal(h.status().textContent, NO_CHANGES_LINE);
    await h.click('.sa-next');
    await h.click('.sa-continue');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos, [{ applied: false, next: undefined, readyShown: true }]);
    assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

test('a first start with nothing to apply ends on Finish, without a POST (A23)', async () => {
  const h = await open();
  try {
    await h.goTo('review');
    assert.equal(h.next().textContent, 'Finish');
    assert.equal(h.status().textContent, 'Nothing to change: your current setup already works.');
    await h.click('.sa-next');
    assert.deepEqual(h.closes, [], 'Finish paints the ready screen first');
    await h.click('.sa-continue');
    assert.deepEqual(h.closes, ['done']);
    assert.equal(h.applies().length, 0);
  } finally { h.close(); }
});

test('the head: Step N of 7, the title and the subtitle on every step (ux-1-3)', async () => {
  const titles = ['Let’s set up Worca', 'How does this machine reach the internet?', 'Where should Worca get its models?', 'Which models should do the work?', 'How do you want to work?', 'Check and apply'];
  const subs = { first: ['Worca checks this machine, then asks only what it could not find.', 'Worca’s agents use this route for every model call.',
    'Turn on every source you can use. You need at least one.', 'Each role sets the model for every job that has none of its own. Chat can have a model of its own.', 'You can change all of these later in Settings.',
    'Worca will save these settings, sign in, import the models and test each one.'] };
  subs.rerun = [...subs.first]; subs.rerun[0] = 'Status of your local setup.'; subs.rerun[5] = 'Only the rows marked Changed will be written.';
  for (const entry of ['first', 'rerun']) {
    const h = await open({ entry, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
    try {
      for (let i = 0; i < 6; i++) {
        await h.goTo(SETUP_STEPS[i].id);
        assert.equal(h.$('.sa-step-of').textContent, `Step ${i + 1} of 7`);
        assert.equal(h.title(), titles[i]);
        assert.equal(h.$('p.sa-sub').textContent, subs[entry][i], `${entry} ${SETUP_STEPS[i].id}`);
      }
      await applyLimit(h);
      assert.equal(h.$('.sa-step-of').textContent, 'Step 7 of 7');
      assert.equal(h.title(), 'Setting up Worca…');
      assert.equal(h.$('p.sa-sub').textContent, 'Each change runs in order and shows its result.');
    } finally { h.close(); }
  }
});

test('entry steps and the handle: fix › network, fix › access with Copilot on, goTo(access) turns Copilot on, never mid-apply (AC-4.5)', async () => {
  let h = await open({ entry: 'fix', step: 'network' });
  try { assert.equal(h.title(), 'How does this machine reach the internet?'); assert.equal(h.$('.sa-later').textContent, 'Cancel'); assert.equal(h.$('.sa-back').textContent, 'Back'); } finally { h.close(); }
  h = await open({ entry: 'fix', step: 'access' });
  try { assert.equal(h.$('.sa-src-copilot').checked, true); } finally { h.close(); }
  h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    assert.equal(h.$('.sa-later').textContent, 'Cancel');
    await h.goTo('access');
    assert.equal(h.title(), 'Where should Worca get its models?');
    assert.equal(h.$('.sa-src-copilot').checked, true);
    await h.click('.sa-skip');                                // keep access as saved
    await applyLimit(h);
    await h.goTo('network');
    assert.equal(h.title(), 'Setting up Worca…', 'goTo is a no-op on Apply');
  } finally { h.close(); }
});

test('the role-test switch sits on Review, only with changed roles, and its value rides the apply body', async () => {
  const h = await open({ entry: 'rerun', routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('models');
    assert.equal(h.$('.sa-test-roles'), null, 'not on the Models step');
    await h.goTo('review');
    assert.equal(h.$('.sa-test-roles'), null, 'no changed roles: no tests to run, no switch');
    await h.goTo('models');
    await h.pick(h.$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model'), 'claude-opus-5-5');
    await h.goTo('review');
    assert.equal(h.$('.sa-test-roles').checked, true, 'on by default');
    await h.toggle('.sa-test-roles');
    await h.click('.sa-next');
    assert.equal(h.applies()[0].body.models.testRoles, false);
  } finally { h.close(); }
});

test('Models step: Copilot models still to import group under GitHub Copilot; old snapshots are left out; a repeated name shows its id', async () => {
  const copilot = { connected: true, accountType: 'individual', login: 'jdoe' };
  const models = [
    { id: 'gpt-6-sol', name: 'GPT-6 Sol', api: 'responses', catalogId: 'copilot-gpt-6-sol', inCatalog: false, pickerEnabled: true },
    { id: 'gpt-4o-2024-05-13', name: 'GPT-4o', api: 'chat', catalogId: 'copilot-gpt-4o-2024-05-13', inCatalog: false, pickerEnabled: false },
    { id: 'gpt-5.6-a', name: 'GPT-5.6', api: 'responses', catalogId: 'copilot-gpt-5.6-a', inCatalog: false, pickerEnabled: true },
    { id: 'gpt-5.6-b', name: 'GPT-5.6', api: 'responses', catalogId: 'copilot-gpt-5.6-b', inCatalog: false, pickerEnabled: true },
  ];
  const h = await open({ entry: 'rerun', providers: { ...PROVIDERS, copilot }, routes: { '/api/providers/copilot/models': reply({ models }) } });
  try {
    await h.goTo('access');
    await h.goTo('models');
    await h.flush();
    const sel = h.$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model');
    const group = [...sel.querySelectorAll('optgroup')].find((g) => g.label === 'GitHub Copilot');
    assert.ok(group, 'a GitHub Copilot group');
    const labels = [...group.querySelectorAll('option')].map((o) => o.textContent);
    assert.ok(labels.includes('GPT-6 Sol (Copilot)'));
    assert.ok(labels.includes('GPT-5.6 · gpt-5.6-a (Copilot)') && labels.includes('GPT-5.6 · gpt-5.6-b (Copilot)'));
    assert.equal(labels.some((l) => l.startsWith('GPT-4o')), false, 'not in GitHub\'s picker: left out');
    const signin = [...sel.querySelectorAll('optgroup')].find((g) => g.label === 'Claude sign-in');
    assert.equal([...(signin?.querySelectorAll('option') || [])].some((o) => /Copilot/.test(o.textContent)), false, 'none under the Claude sign-in');
  } finally { h.close(); }
});

test('Model access › Claude: Sign in again shows the terminal steps; Check again reads past the cache', async () => {
  let signedIn = true;
  const recheck = () => reply({ checks: [check('claude', signedIn ? 'ok' : 'no'), check('git', 'ok'), check('direct', 'ok')] });
  const h = await open({ entry: 'rerun', routes: { '/api/setup/detect?recheck=1': () => recheck() } });
  try {
    await h.goTo('access');
    assert.match(h.$('.sa-claude').textContent, /Claude Code is signed in/);
    await h.click('.sa-claude-relogin');
    assert.match(h.$('.sa-claude').textContent, /run claude, then \/logout and \/login/);
    await h.click('.sa-recheck');
    assert.ok(h.log.some((r) => r.url === '/api/setup/detect?recheck=1'));
    assert.match(h.$('.sa-claude').textContent, /Checked just now: signed in\./);
    assert.equal(h.$('.sa-recheck'), null, 'the steps close once it is signed in');
    signedIn = false;
    await h.click('.sa-claude-relogin');
    await h.click('.sa-recheck');
    assert.match(h.$('.sa-claude').textContent, /Run claude, then \/login, in a terminal/, 'signed out now: the usual Check row');
    assert.match(h.$('.sa-claude').textContent, /Checked just now: still not signed in\./);
  } finally { h.close(); }
});

test('Model access › Claude: Check again is busy while it checks, then says what it found every time, and why when it fails', async () => {
  const dir = '/tmp/scratch-home/.claude';
  const signedOut = { checks: [check('claude', 'no', { facts: { configDirectory: dir } }), check('git', 'ok'), check('direct', 'ok')] };
  let gate = null; let fail = false;
  const answer = async () => { if (gate) await gate.promise; return fail ? reply({ error: 'detect broke' }, 500) : reply(signedOut); };
  const h = await open({ entry: 'rerun', detect: signedOut, routes: { '/api/setup/detect?recheck=1': () => answer() } });
  try {
    await h.goTo('access');
    const where = () => h.$('.sa-claude .sa-claude-where')?.textContent;
    assert.equal(where(), `Worca checked ${dir}. If your terminal is signed in, Worca may be running with a different HOME or CLAUDE_CONFIG_DIR.`);
    gate = deferred();
    const b = h.$('.sa-recheck'); b.focus();
    await h.click(b);
    assert.equal(b.textContent, 'Checking…');
    assert.equal(b.disabled, true, 'busy while the detect runs');
    assert.equal(h.doc.activeElement, b, 'the pressed button keeps the focus');
    b.dispatchEvent(new h.window.Event('click', { bubbles: true }));   // a press on the disabled button still dispatches
    await h.settle();
    await h.goTo('access');                                             // a repaint while it checks
    assert.equal(h.$('.sa-recheck').textContent, 'Checking…', 'a repaint keeps it busy');
    assert.equal(h.$('.sa-recheck').disabled, true);
    gate.resolve(); gate = null; await h.settle();
    assert.equal(h.log.filter((r) => r.url === '/api/setup/detect?recheck=1').length, 1, 'one check for the two presses');
    assert.equal(h.$('.sa-recheck').textContent, 'Check again');
    assert.equal(h.$('.sa-recheck').disabled, false);
    assert.match(h.$('.sa-claude').textContent, /Checked just now: still not signed in\./, 'an unchanged answer still shows it was asked');
    assert.ok(where(), 'still signed out: where it was checked stays');
    fail = true;
    await h.click('.sa-recheck');
    assert.match(h.$('.sa-claude').textContent, /Couldn't check just now: detect broke/);
    assert.doesNotMatch(h.$('.sa-claude').textContent, /Checked just now/, 'the old answer is replaced');
    assert.equal(h.$('.sa-recheck').disabled, false, 'usable again after a failure');
    fail = false;
    const signedIn = { checks: [check('claude', 'ok'), check('git', 'ok'), check('direct', 'ok')] };
    signedOut.checks = signedIn.checks;
    await h.click('.sa-recheck');
    assert.match(h.$('.sa-claude').textContent, /Claude Code is signed in.*Checked just now: signed in\./);
    assert.equal(where(), undefined, 'signed in: no folder line');
  } finally { h.close(); }
});

test('Model access › Claude: a Check row that names no folder (CLI not found) shows no "Worca checked" line', async () => {
  const notFound = { checks: [check('claude', 'no'), check('git', 'ok'), check('direct', 'ok')] };
  const h = await open({ entry: 'rerun', detect: notFound });
  try {
    await h.goTo('access');
    assert.ok(h.$('.sa-claude .sa-recheck'), 'the Check row is shown');
    assert.equal(h.$('.sa-claude .sa-claude-where'), null);
    assert.doesNotMatch(h.$('.sa-claude').textContent, /Worca checked/);
  } finally { h.close(); }
});

test('Models step: Default model for Chat shows what Chat uses now (Everyday), posts model + effort for Chat\'s engine, no role-test switch', async () => {
  const settings = { ...SETTINGS, modelRoles: { claude: { everyday: { model: 'claude-haiku-5-5' } } } };
  const h = await open({ entry: 'rerun', settings, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('models');
    const sel = () => h.$('.inherit-field[data-setting="models.claude.ask"] .inherit-model');
    assert.ok(sel(), 'the Chat field renders for the saved Chat engine');
    assert.equal(sel().value, '', 'nothing stored: it follows the role');
    assert.equal(sel().options[0].textContent, 'Same as Everyday tasks · Haiku 5.5');
    assert.equal(sel().dataset.saField, 'models.askModels.claude');
    await h.pick(sel(), 'claude-opus-5-5');
    await h.pick(h.$('.inherit-field[data-setting="models.claude.ask"] .inherit-effort'), 'high');
    await h.goTo('review');
    assert.equal(h.$('.sa-test-roles'), null, 'a Chat-only change runs no role tests');
    const lines = [...h.$$('.sa-review tr[data-group="models"] .sa-review-lines li')].map((li) => li.textContent);
    assert.ok(lines.some((l) => /^Chat.*Opus 5\.5$/.test(l)), lines.join(' | '));
    await h.click('.sa-next');
    assert.deepEqual(h.applies()[0].body.models, { askModels: { claude: { model: 'claude-opus-5-5', effort: 'high' } } });
  } finally { h.close(); }
});

test('Models step: the Chat empty choice tracks the Everyday pick live; a Copilot model to import picked for Chat is imported', async () => {
  const copilot = { connected: true, accountType: 'individual', login: 'jdoe' };
  const h = await open({ entry: 'rerun', providers: { ...PROVIDERS, copilot },
    routes: { ...COPILOT_ROUTES(), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('access');
    await h.goTo('models');
    await h.flush();
    const chat = () => h.$('.inherit-field[data-setting="models.claude.ask"] .inherit-model');
    assert.equal(chat().options[0].textContent, 'Same as Everyday tasks');
    await h.pick(h.$('.inherit-field[data-setting="models.claude.roles.everyday"] .inherit-model'), 'claude-haiku-5-5');
    assert.equal(chat().options[0].textContent, 'Same as Everyday tasks · Haiku 5.5');
    await h.pick(chat(), 'copilot-claude-opus-5-5');
    await h.goTo('review');
    await h.click('.sa-next');
    const body = h.applies().at(-1).body;
    assert.ok(body.access.copilot.importModels.includes('claude-opus-5-5'));
    assert.equal(body.models.askModels.claude.model, 'copilot-claude-opus-5-5');
  } finally { h.close(); }
});

test('Model access › Copilot: Use another account asks first, signs out, then runs the device sign-in here', async () => {
  const providers = { ...PROVIDERS, copilot: { connected: true, accountType: 'individual', login: 'jdoe' } };
  const h = await open({ entry: 'rerun', providers, routes: { ...COPILOT_ROUTES([reply({ ok: true, login: 'acme-dev' })]), '/api/providers/copilot/logout': reply({ ok: true }) } });
  try {
    await h.goTo('access');
    assert.match(h.$('.sa-cp').textContent, /Connected as @jdoe/);
    await h.click('.sa-cp-switch');
    assert.match(h.$('.sa-cp').textContent, /Models bridged through Copilot stop working until you sign in again\./);
    assert.equal(h.log.some((r) => r.url === '/api/providers/copilot/logout'), false, 'nothing happens before the confirm');
    await h.click('.sa-cp-switch-go');
    assert.ok(h.log.some((r) => r.url === '/api/providers/copilot/logout' && r.method === 'POST'));
    assert.equal(h.$('.mv-cp-code').textContent, 'ABCD-1234', 'the device sign-in starts in the dialog');
    await h.flush();
    assert.match(h.$('.sa-cp').textContent, /Connected as @acme-dev/);
  } finally { h.close(); }
});

test('Model access › Copilot: the waiting line names the host the sign-in started on; github.com when the answer names none', async () => {
  const tenant = { ...COPILOT_ROUTES(), '/api/providers/copilot/login': reply({ deviceCode: 'd1', userCode: 'ABCD-1234', interval: 0, host: 'acme.ghe.com', verificationUri: 'https://acme.ghe.com/login/device' }) };
  const h = await open({ routes: tenant });
  try {
    await h.goTo('access');
    if (!h.$('.sa-src-copilot').checked) await h.toggle('.sa-src-copilot');
    await h.click('.sa-cp-signin');
    assert.equal(h.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
    assert.equal(h.$('.mv-cp-open').href, 'https://acme.ghe.com/login/device');
  } finally { h.close(); }
  const plain = await open({ routes: COPILOT_ROUTES() });
  try {
    await plain.goTo('access');
    if (!plain.$('.sa-src-copilot').checked) await plain.toggle('.sa-src-copilot');
    await plain.click('.sa-cp-signin');
    assert.equal(plain.$('.mv-cp-status').textContent, 'Waiting for approval on github.com…');
  } finally { plain.close(); }
});

// ── Model access › Copilot › a GHE.com tenant ──

const copilotOn = (over = {}) => ({ ...PROVIDERS, copilot: { connected: false, login: null, accountType: 'individual', enterpriseHost: null, githubHost: 'github.com', ...over } });
/** What the server answers once the tenant is saved: the PATCH answer is providersState(). */
const TENANT = (over = {}) => copilotOn({ accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com', ...over });
const TENANT_LOGIN = { deviceCode: 'd1', userCode: 'ABCD-1234', verificationUri: 'https://acme.ghe.com/login/device', interval: 0, host: 'acme.ghe.com' };
/** The Copilot routes for a tenant: PATCH /api/providers/copilot, then the login and its polls on acme.ghe.com. */
const TENANT_ROUTES = ({ patch = reply(TENANT()), pollAnswers = [reply({ ok: true, login: 'jdoe' })] } = {}) => ({
  ...COPILOT_ROUTES(pollAnswers), '/api/providers/copilot': patch, '/api/providers/copilot/login': reply(TENANT_LOGIN),
});
const planButton = (h, plan) => h.$(`.sa-copilot .seg button[data-value="${plan}"]`);
const hostField = (h) => h.field('access.copilot.enterpriseHost');
const patches = (h) => h.log.filter((r) => r.url === '/api/providers/copilot' && r.method === 'PATCH');
const logins = (h) => h.log.filter((r) => r.url === '/api/providers/copilot/login' && r.method === 'POST');

test('Model access › Copilot › GHE.com tenant: host field for GHE.com only; Sign in PATCHes plan and host before the login; the wait and the link name the tenant; Apply sends no account change', async () => {
  const h = await open({ entry: 'rerun', routes: { ...TENANT_ROUTES(), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('access');
    assert.deepEqual(h.$$('.sa-copilot .seg button').map((b) => b.textContent), ['Individual', 'Business', 'Enterprise', 'GHE.com tenant']);
    assert.equal(hostField(h), undefined, 'no host field for Individual');
    await h.click(planButton(h, 'ghe-com'));
    assert.equal(planButton(h, 'ghe-com').getAttribute('aria-pressed'), 'true');
    assert.equal(hostField(h).closest('.field').querySelector('label').textContent, 'GHE.com host');
    assert.equal(hostField(h).placeholder, 'acme.ghe.com');
    assert.match(hostField(h).closest('.field').textContent, /Your tenant, like acme\.ghe\.com\. Sign-in, models and quota then use it\./);
    assert.equal(h.status().textContent, GHE_HOST_LINE, 'Next waits for a host');
    await h.type('access.copilot.enterpriseHost', ' https://Acme.ghe.com/ ');
    await h.click('.sa-cp-signin');
    assert.equal(patches(h).length, 1);
    assert.deepEqual(patches(h)[0].body, { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', agreedSignOut: null });
    assert.ok(h.log.indexOf(patches(h)[0]) < h.log.indexOf(logins(h)[0]), 'the plan is saved before the sign-in starts');
    assert.equal(h.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
    assert.equal(h.$('.mv-cp-open').getAttribute('href'), 'https://acme.ghe.com/login/device');
    assert.equal(h.$('.mv-cp-open').textContent, 'Open acme.ghe.com/login/device');
    await h.flush();
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    assert.equal(h.status().textContent, '', 'signed in on the tenant: nothing asks to move');
    await h.goTo('review');
    await h.click('.sa-next');
    assert.deepEqual(h.applies().at(-1).body.access.copilot, { signIn: true }, 'the tenant is saved already: Apply sends no account change');
  } finally { h.close(); }
});

test('GHE.com without a valid host: Sign in refuses with GHE_HOST_LINE, the host field marked aria-invalid, and no PATCH or login sent', async () => {
  const h = await open({ entry: 'rerun', routes: TENANT_ROUTES() });
  try {
    await h.goTo('access');
    await h.click(planButton(h, 'ghe-com'));
    for (const typed of ['', 'acme.ghe.com/x']) {
      if (typed) await h.type('access.copilot.enterpriseHost', typed);
      await h.click('.sa-cp-signin');
      assert.equal(h.status().textContent, GHE_HOST_LINE, JSON.stringify(typed));
      assert.ok(h.status().classList.contains('err'), 'shown as the error');
      assert.equal(hostField(h).getAttribute('aria-invalid'), 'true');
      assert.equal(h.doc.activeElement, hostField(h));
      assert.equal(patches(h).length, 0); assert.equal(logins(h).length, 0);
      assert.equal(h.$('.mv-cp-code'), null);
      assert.equal(h.$('.sa-cp-signin').disabled, false, 'nothing is in flight');
    }
  } finally { h.close(); }
});

test('Sign in with the saved plan and host sends no PATCH; a refused PATCH shows its message and starts no login', async () => {
  const same = await open({ entry: 'rerun', providers: TENANT(), routes: TENANT_ROUTES() });
  try {
    await same.goTo('access');
    assert.equal(hostField(same).value, 'acme.ghe.com', 'the saved host fills the field');
    await same.click('.sa-cp-signin');
    assert.equal(patches(same).length, 0, 'the saved plan and host: nothing to save');
    assert.equal(logins(same).length, 1);
    assert.equal(same.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
  } finally { same.close(); }
  // Only a refusal that names the host marks the host field; any other (a settings write error) leaves it alone.
  const HOST_ERROR = 'enterpriseHost must be a GHE.com host like acme.ghe.com, with no path, port or credentials';
  for (const [patch, text, marked] of [[reply({ error: 'Not allowed here' }, 400), 'Not allowed here', false], [reply({ error: HOST_ERROR }, 400), HOST_ERROR, true],
    [reply({}, 200), "Couldn't save the GitHub Copilot plan", false]]) {
    const refused = await open({ entry: 'rerun', routes: TENANT_ROUTES({ patch }) });
    try {
      await refused.goTo('access');
      await refused.click(planButton(refused, 'ghe-com'));
      await refused.type('access.copilot.enterpriseHost', 'acme.ghe.com');
      await refused.click('.sa-cp-signin');
      assert.equal(patches(refused).length, 1);
      assert.equal(logins(refused).length, 0, 'no login after a refused save, or an answer that is not the providers state');
      assert.equal(refused.status().textContent, text);
      assert.equal(hostField(refused).getAttribute('aria-invalid'), marked ? 'true' : null, text);
      assert.equal(refused.$('.sa-cp-signin').disabled, false, 'Sign in is ready again');
      assert.equal(refused.$('.mv-cp-code'), null);
    } finally { refused.close(); }
  }
});

const polls = (h) => h.log.filter((r) => r.url.startsWith('/api/providers/copilot/login/'));

test('a plan pick or a host edit while a code is pending cancels it: the code box goes, no poll runs, no answer changes', async () => {
  const pick = await open({ entry: 'rerun', providers: TENANT(), routes: TENANT_ROUTES() });
  try {
    await pick.goTo('access');
    await pick.click('.sa-cp-signin');
    assert.equal(pick.$('.mv-cp-code').textContent, 'ABCD-1234');
    assert.equal(pick.queue.length, 1, 'the poll is armed');
    await pick.click(planButton(pick, 'business'));
    assert.equal(pick.$('.mv-cp-code'), null, 'the code box is gone');
    assert.equal(pick.queue.length, 0, 'no poll timer is left');
    await pick.flush();
    assert.equal(polls(pick).length, 0, 'the dropped code is never polled');
    assert.doesNotMatch(pick.$('.sa-copilot').textContent, /Connected as/);
    assert.equal(pick.$('.sa-cp-signin').disabled, false);
  } finally { pick.close(); }

  const edit = await open({ entry: 'rerun', providers: TENANT(), routes: TENANT_ROUTES() });
  try {
    await edit.goTo('access');
    await edit.click('.sa-cp-signin');
    assert.equal(edit.queue.length, 1);
    await edit.type('access.copilot.enterpriseHost', 'globex.ghe.com');
    assert.equal(edit.$('.mv-cp-code'), null, 'a host edit drops the code too');
    assert.equal(edit.queue.length, 0);
    await edit.flush();
    assert.equal(polls(edit).length, 0);
    assert.equal(hostField(edit).value, 'globex.ghe.com', 'what was typed stays');
    assert.equal(edit.log.some((r) => r.url === '/api/providers/copilot/models'), false);
  } finally { edit.close(); }

  // A poll already on the wire when the plan changes: its approval must not connect the answer or load models.
  const gate = deferred();
  const inFlight = await open({ entry: 'rerun', providers: TENANT(), routes: { ...TENANT_ROUTES(), '/api/providers/copilot/login/': () => gate.promise } });
  try {
    await inFlight.goTo('access');
    await inFlight.click('.sa-cp-signin');
    const flushing = inFlight.flush();
    await inFlight.settle();
    assert.equal(polls(inFlight).length, 1, 'the poll is on the wire');
    await inFlight.click(planButton(inFlight, 'business'));
    gate.resolve(reply({ ok: true, login: 'jdoe' }));
    await flushing; await inFlight.settle();
    assert.doesNotMatch(inFlight.$('.sa-copilot').textContent, /Connected as/);
    assert.equal(inFlight.log.some((r) => r.url === '/api/providers/copilot/models'), false, 'no models for a superseded sign-in');
    assert.equal(inFlight.queue.length, 0);
  } finally { inFlight.close(); }
});

test('a plan change while the save is in flight starts no login; the Sign in button stays disabled until that save answers', async () => {
  const save = deferred();
  const h = await open({ entry: 'rerun', routes: { ...TENANT_ROUTES(), '/api/providers/copilot': (_o, n) => (n === 1 ? save.promise : reply(copilotOn({ accountType: 'business' }))) } });
  try {
    await h.goTo('access');
    await h.click(planButton(h, 'ghe-com'));
    await h.type('access.copilot.enterpriseHost', 'acme.ghe.com');
    await h.click('.sa-cp-signin');
    assert.equal(patches(h).length, 1);
    assert.equal(h.$('.sa-cp-signin').disabled, true, 'busy while the save is out');
    await h.click(planButton(h, 'business'));
    assert.equal(h.$('.sa-cp-signin').disabled, true, 'a plan change does not free the button before the save answers');
    save.resolve(reply(TENANT()));
    await h.settle();
    assert.equal(logins(h).length, 0, 'the overtaken sign-in starts no login');
    assert.equal(h.$('.mv-cp-code'), null);
    assert.equal(h.$('.sa-cp-signin').disabled, false, 'free once the save answered');
    assert.equal(planButton(h, 'business').getAttribute('aria-pressed'), 'true', 'the screen keeps the new plan');
    await h.click('.sa-cp-signin');
    assert.equal(patches(h).length, 2);
    assert.deepEqual(patches(h)[1].body, { accountType: 'business', agreedSignOut: null }, 'the saved tenant is replaced by what the screen shows');
    assert.equal(logins(h).length, 1);
  } finally { h.close(); }
});

const moveAsk = (h) => h.$('.sa-cp-move');

test('connected on github.com: picking GHE.com asks inline (sign-out line names @jdoe and github.com), blocks Next with COPILOT_MOVE_LINE and sends nothing; Cancel restores Individual and the saved host; Switch and sign in PATCHes once and signs in on the tenant', async () => {
  const h = await open({ entry: 'rerun', providers: copilotOn({ connected: true, login: 'jdoe' }), routes: TENANT_ROUTES() });
  try {
    await h.goTo('access');
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    assert.equal(moveAsk(h), null, 'nothing asked yet');
    await h.click(planButton(h, 'ghe-com'));
    assert.ok(moveAsk(h), 'the ask shows');
    assert.ok(moveAsk(h).querySelector('.badge.amber'));
    assert.equal(moveAsk(h).querySelector('.sa-cp-move-title').textContent, 'Switch to your GHE.com tenant?', 'no valid host yet');
    assert.match(moveAsk(h).textContent, /This signs you out of GitHub Copilot \(@jdoe\), because the sign-in belongs to github\.com\./);
    assert.equal(h.$('.sa-cp-switch'), null, 'Use another account is not offered while the ask is up');
    assert.equal(h.writes().length, 0, 'nothing sent by a pick');
    // A confirm while the host is not valid sends nothing.
    await h.click('.sa-cp-move-go');
    assert.equal(h.status().textContent, GHE_HOST_LINE); assert.ok(h.status().classList.contains('err'));
    assert.equal(hostField(h).getAttribute('aria-invalid'), 'true');
    assert.equal(h.writes().length, 0);
    // The title follows the typed host in place, without rebuilding the field.
    const field = hostField(h); const title = moveAsk(h).querySelector('.sa-cp-move-title');
    await h.type('access.copilot.enterpriseHost', ' https://Acme.ghe.com/ ');
    assert.equal(hostField(h), field, 'the host field is not rebuilt by typing');
    assert.equal(title.isConnected, true);
    assert.equal(title.textContent, 'Switch to acme.ghe.com?');
    assert.equal(h.status().textContent, COPILOT_MOVE_LINE);
    assert.equal(h.next().disabled, true, 'Next waits for the choice');
    assert.equal(h.writes().length, 0);
    // Cancel: back to Individual and the saved host, nothing sent.
    await h.click('.sa-cp-move-cancel');
    assert.equal(planButton(h, 'individual').getAttribute('aria-pressed'), 'true');
    assert.equal(moveAsk(h), null); assert.equal(hostField(h), undefined);
    assert.ok(h.$('.sa-cp-switch'), 'Use another account is back');
    assert.equal(h.writes().length, 0, 'Cancel sends nothing');
    assert.equal(h.next().disabled, false);
    await h.click(planButton(h, 'ghe-com'));
    assert.equal(hostField(h).value, '', 'the saved host (none) came back, not the cancelled text');
    // Switch and sign in: one PATCH, then the device flow on the tenant.
    await h.type('access.copilot.enterpriseHost', 'acme.ghe.com');
    await h.click('.sa-cp-move-go');
    assert.equal(patches(h).length, 1, 'one save, no second one from the sign-in');
    assert.deepEqual(patches(h)[0].body, { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', agreedSignOut: { host: 'github.com', login: 'jdoe' } });
    assert.equal(logins(h).length, 1);
    assert.ok(h.log.indexOf(patches(h)[0]) < h.log.indexOf(logins(h)[0]));
    assert.equal(moveAsk(h), null);
    assert.equal(h.$('.mv-cp-code').textContent, 'ABCD-1234');
    assert.equal(h.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
    await h.flush();
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    assert.equal(moveAsk(h), null, 'signed in on the tenant: no ask');
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
});

test('connected: a Business pick (same GitHub host) asks nothing and keeps Use another account', async () => {
  const h = await open({ entry: 'rerun', providers: copilotOn({ connected: true, login: 'jdoe' }), routes: TENANT_ROUTES() });
  try {
    await h.goTo('access');
    await h.click(planButton(h, 'business'));
    assert.equal(moveAsk(h), null);
    assert.ok(h.$('.sa-cp-switch'), 'Use another account stays');
    assert.equal(h.next().disabled, false);
    assert.equal(h.writes().length, 0);
  } finally { h.close(); }
});

test('connected: leaving a tenant for Individual asks, and a server that keeps the sign-in (a token from the shell) starts no new flow', async () => {
  const h = await open({ entry: 'rerun', providers: TENANT({ connected: true, login: 'jdoe' }),
    routes: { ...TENANT_ROUTES({ patch: reply(copilotOn({ connected: true, login: 'jdoe' })) }) } });
  try {
    await h.goTo('access');
    assert.equal(hostField(h).value, 'acme.ghe.com');
    await h.click(planButton(h, 'individual'));
    assert.equal(moveAsk(h).querySelector('.sa-cp-move-title').textContent, 'Switch to github.com?');
    assert.match(moveAsk(h).textContent, /because the sign-in belongs to acme\.ghe\.com\./);
    await h.click('.sa-cp-move-go');
    assert.deepEqual(patches(h).map((r) => r.body), [{ accountType: 'individual', agreedSignOut: { host: 'acme.ghe.com', login: 'jdoe' } }]);
    assert.equal(logins(h).length, 0, 'the server still holds a sign-in: nothing to sign in to');
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    assert.equal(moveAsk(h), null);
    assert.equal(h.$('.mv-cp-code'), null);
  } finally { h.close(); }
});

test('Skip step and the ask\'s Cancel wait while a Copilot save is in flight: the move goes on, on the answers on screen, and signs in once', async () => {
  const save = deferred();
  const h = await open({ entry: 'rerun', providers: copilotOn({ connected: true, login: 'jdoe' }), routes: { ...TENANT_ROUTES(), '/api/providers/copilot': () => save.promise } });
  try {
    await h.goTo('access');
    await h.click(planButton(h, 'ghe-com'));
    await h.type('access.copilot.enterpriseHost', 'acme.ghe.com');
    await h.click('.sa-cp-move-go');
    assert.equal(patches(h).length, 1);
    assert.equal(h.$('.sa-skip').textContent, 'Skip step');
    assert.equal(h.$('.sa-skip').disabled, true, 'Skip would reset the answers the save and the sign-in are about to use');
    assert.equal(h.$('.sa-cp-move-cancel').disabled, true, 'the save is already out: Cancel cannot send nothing');
    await h.click('.sa-skip'); await h.click('.sa-cp-move-cancel');
    assert.equal(h.title(), 'Where should Worca get its models?', 'still on the step');
    assert.equal(planButton(h, 'ghe-com').getAttribute('aria-pressed'), 'true');
    save.resolve(reply(TENANT()));
    await h.settle();
    assert.equal(patches(h).length, 1, 'no second save');
    assert.equal(logins(h).length, 1);
    assert.equal(h.$('.mv-cp-code').textContent, 'ABCD-1234');
    assert.equal(h.$('.sa-skip').disabled, false, 'free once the save answered');
  } finally { h.close(); }
});

test('Skip step with a code pending drops the code and its poll, so nothing connects the reset answers; a poll already on the wire is ignored', async () => {
  const pending = await open({ entry: 'rerun', providers: copilotOn(), routes: TENANT_ROUTES() });
  try {
    await pending.goTo('access');
    await pending.click(planButton(pending, 'ghe-com'));
    await pending.type('access.copilot.enterpriseHost', 'acme.ghe.com');
    await pending.click('.sa-cp-signin');
    assert.equal(pending.queue.length, 1, 'the poll is armed');
    await pending.click('.sa-skip');
    assert.equal(pending.queue.length, 0, 'no poll timer is left');
    await pending.flush();
    assert.equal(polls(pending).length, 0);
    await pending.goTo('access');
    assert.equal(pending.$('.mv-cp-code'), null);
    assert.equal(planButton(pending, 'ghe-com').getAttribute('aria-pressed'), 'true', 'the reset answers are the saved tenant');
    assert.equal(hostField(pending).value, 'acme.ghe.com');
    assert.equal(pending.$('.sa-cp-signin').disabled, false);
  } finally { pending.close(); }

  const gate = deferred();
  const inFlight = await open({ entry: 'rerun', providers: TENANT(), routes: { ...TENANT_ROUTES(), '/api/providers/copilot/login/': () => gate.promise } });
  try {
    await inFlight.goTo('access');
    await inFlight.click('.sa-cp-signin');
    const flushing = inFlight.flush(); await inFlight.settle();
    assert.equal(polls(inFlight).length, 1, 'the poll is on the wire');
    await inFlight.click('.sa-skip');
    gate.resolve(reply({ ok: true, login: 'jdoe' }));
    await flushing; await inFlight.settle();
    await inFlight.goTo('access');
    assert.doesNotMatch(inFlight.$('.sa-copilot').textContent, /Connected as/);
    assert.equal(inFlight.log.some((r) => r.url === '/api/providers/copilot/models'), false, 'no models for a superseded sign-in');
  } finally { inFlight.close(); }
});

const OLD_MODELS = { models: [{ id: 'old-model', name: 'Old Account Model', catalogId: 'copilot-old-model', inCatalog: false }] };

test('a model list on the wire when a move overtakes it is dropped: the old account\'s models never show, and the next Models step asks again', async () => {
  // The sign-in's own list: its poll answered ok, /models is pending, then Individual → GHE.com tenant is confirmed.
  const tail = deferred();
  const h = await open({ entry: 'rerun', providers: copilotOn(), routes: { ...TENANT_ROUTES(), '/api/providers/copilot/models': (_o, n) => (n === 1 ? tail.promise : reply({ models: [] })) } });
  try {
    await h.goTo('access');
    await h.click('.sa-cp-signin');
    const flushing = h.flush(); await h.settle();
    await h.click(planButton(h, 'ghe-com'));
    await h.type('access.copilot.enterpriseHost', 'acme.ghe.com');
    await h.click('.sa-cp-move-go');
    assert.equal(logins(h).length, 2, 'the move signs in on the tenant');
    tail.resolve(reply(OLD_MODELS));
    await flushing; await h.settle();
    await h.goTo('models');
    assert.doesNotMatch(h.$('.sa-roles').textContent, /Old Account Model/);
  } finally { h.close(); }

  // The Models step's own fetch: Back to Model access and a host edit overtake it.
  const list = deferred();
  const step = await open({ entry: 'rerun', providers: copilotOn({ connected: true, login: 'jdoe' }),
    routes: { ...TENANT_ROUTES(), '/api/providers/copilot/models': (_o, n) => (n === 1 ? list.promise : reply({ models: [{ ...OLD_MODELS.models[0], id: 'new-model', name: 'New Account Model', catalogId: 'copilot-new-model' }] })) } });
  const modelReads = () => step.log.filter((r) => r.url === '/api/providers/copilot/models').length;
  try {
    await step.goTo('models');
    assert.equal(modelReads(), 1);
    await step.goTo('access');
    await step.click(planButton(step, 'ghe-com'));
    list.resolve(reply(OLD_MODELS)); await step.settle();
    await step.goTo('models');
    assert.equal(modelReads(), 2, 'the dropped list leaves the step free to ask again');
    assert.doesNotMatch(step.$('.sa-roles').textContent, /Old Account Model/);
    assert.match(step.$('.sa-roles').textContent, /New Account Model/);
  } finally { step.close(); }
});

test('a refusal on screen goes with the plan pick or the ask\'s Cancel that makes it moot', async () => {
  const ask = await open({ entry: 'rerun', providers: copilotOn({ connected: true, login: 'jdoe' }), routes: TENANT_ROUTES() });
  try {
    await ask.goTo('access');
    for (const leave of [() => ask.click('.sa-cp-move-cancel'), () => ask.click(planButton(ask, 'individual'))]) {
      await ask.click(planButton(ask, 'ghe-com'));
      await ask.click('.sa-cp-move-go');
      assert.equal(ask.status().textContent, GHE_HOST_LINE);
      await leave();
      assert.equal(ask.status().textContent, '', 'the host line is stale once the plan is not GHE.com');
      assert.equal(ask.status().classList.contains('err'), false);
      assert.equal(ask.next().disabled, false);
    }
  } finally { ask.close(); }
  const signIn = await open({ entry: 'rerun', routes: TENANT_ROUTES() });
  try {
    await signIn.goTo('access');
    await signIn.click(planButton(signIn, 'ghe-com'));
    await signIn.click('.sa-cp-signin');
    assert.equal(signIn.status().textContent, GHE_HOST_LINE);
    await signIn.click(planButton(signIn, 'individual'));
    assert.equal(signIn.status().textContent, 'Sign in to GitHub Copilot to continue', 'only the gate speaks now');
    assert.equal(signIn.status().classList.contains('err'), false);
  } finally { signIn.close(); }
});

test('Use another account: one sign-out at a time (the button waits for its answer); a plan pick meanwhile leaves the account signed out and starts no sign-in', async () => {
  const out = deferred();
  const providers = { ...PROVIDERS, copilot: { connected: true, accountType: 'individual', login: 'jdoe' } };
  const h = await open({ entry: 'rerun', providers, routes: { ...COPILOT_ROUTES(), '/api/providers/copilot/logout': () => out.promise } });
  const logouts = () => h.log.filter((r) => r.url === '/api/providers/copilot/logout').length;
  try {
    await h.goTo('access');
    await h.click('.sa-cp-switch');
    await h.click('.sa-cp-switch-go');
    assert.equal(logouts(), 1);
    assert.equal(h.$('.sa-cp-switch-go').disabled, true, 'a second click is refused while the first is out');
    await h.click('.sa-cp-switch-go');
    assert.equal(logouts(), 1);
    await h.click(planButton(h, 'business'));
    out.resolve(reply({ ok: true })); await h.settle();
    assert.equal(logins(h).length, 0, 'overtaken: no sign-in the person did not ask for');
    assert.equal(h.$('.mv-cp-code'), null);
    assert.doesNotMatch(h.$('.sa-copilot').textContent, /Connected as/, 'the server is signed out, and the screen says so');
    assert.equal(h.$('.sa-cp-signin').disabled, false);
  } finally { h.close(); }
});

// ── Model access › Copilot › a GHE.com tenant: the saved sign-in is never dropped unasked ──

const HOST_FIELD = 'access.copilot.enterpriseHost';
const ON_TENANT = { connected: true, accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com', login: 'jdoe' };
/**
 * The provider side of the server: PATCH /api/providers/copilot saves the host (a host change signs out), the device
 * flow answers for the SAVED host, and an approved poll connects it. `st.copilot` is what GET /api/providers returns.
 */
function copilotServer(copilot = PROVIDERS.copilot, { patch = null, routes = {} } = {}) {
  const st = { copilot: { ...copilot }, patches: [] };
  const hostOf = (c) => (c.accountType === 'ghe-com' ? c.enterpriseHost : 'github.com');
  const view = () => ({ ...PROVIDERS, copilot: { ...st.copilot, githubHost: hostOf(st.copilot) || null } });
  return { st, routes: {
    ...COPILOT_ROUTES(),
    '/api/providers': () => (st.down ? reply({ error: 'Down.' }, 500) : reply(view())),
    '/api/providers/copilot': (o) => {
      st.patches.push(o.body);
      if (patch) return patch(o);
      const was = hostOf(st.copilot);
      const enterpriseHost = o.body.accountType === 'ghe-com' ? o.body.enterpriseHost.toLowerCase().replace(/^https:\/\//, '').replace(/\/$/, '') : null;
      st.copilot = { ...st.copilot, accountType: o.body.accountType, enterpriseHost };
      if (hostOf(st.copilot) !== was) Object.assign(st.copilot, { connected: false, login: null });
      return reply(view());
    },
    '/api/providers/copilot/login': () => {
      const host = hostOf(st.copilot);
      return reply({ deviceCode: 'd1', userCode: 'ABCD-1234', interval: 0, host, verificationUri: `https://${host}/login/device` });
    },
    '/api/providers/copilot/login/': () => { Object.assign(st.copilot, { connected: true, login: 'jdoe' }); return reply({ ok: true, login: 'jdoe' }); },
    ...routes,
  } };
}
const plan = (h, v) => h.click(`.sa-copilot .seg button[data-value="${v}"]`);
const pressedPlan = (h) => h.$('.sa-copilot .seg button[aria-pressed="true"]')?.dataset.value;
const copilotWrites = (h) => h.writes().filter((r) => r.url.startsWith('/api/providers/')).map((r) => `${r.method} ${r.url}`);
const SAVE = 'PATCH /api/providers/copilot'; const LOGIN = 'POST /api/providers/copilot/login';
async function onAccess(server, { entry = 'rerun' } = {}) {
  const h = await open({ entry, providers: { ...PROVIDERS, copilot: server.st.copilot }, routes: server.routes });
  await h.goTo('access');
  if (!h.$('.sa-src-copilot').checked) await h.toggle('.sa-src-copilot');
  return h;
}

test('Model access › Copilot: Sign in saves the tenant first, then runs the device flow there; every line names it', async () => {
  const server = copilotServer(undefined, { routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  const h = await onAccess(server, { entry: 'first' });
  try {
    await plan(h, 'ghe-com');
    await h.type(HOST_FIELD, 'https://Acme.ghe.com/');
    await h.click('.sa-cp-signin');
    assert.deepEqual(copilotWrites(h), [SAVE, LOGIN]);
    assert.deepEqual(server.st.patches, [{ accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', agreedSignOut: null }]);
    assert.equal(h.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
    assert.match(h.$('.mv-cp-signin-box').textContent, /enter it on acme\.ghe\.com/);
    assert.equal(h.$('.mv-cp-open').href, 'https://acme.ghe.com/login/device');
    assert.doesNotMatch(h.$('.sa-copilot').textContent, /github\.com/);
    assert.equal(h.$('.sa-cp-saved').textContent, 'GitHub Copilot is saved on acme.ghe.com. It stays saved if you close setup.');
    await h.flush();
    assert.match(h.$('.sa-cp').textContent, /Connected as @jdoe on acme\.ghe\.com/);
    assert.equal(h.next().disabled, false);
    await h.goTo('review');
    const row = h.$('.sa-review tr[data-group="access"]');
    assert.match(row.textContent, /GitHub Copilot \(acme\.ghe\.com\)/);
    assert.match(row.querySelector('.sa-review-marks').textContent, /Changed/, 'Apply still checks the sign-in');
    await h.click('.sa-next');
    assert.deepEqual(h.applies()[0].body.access, { copilot: { signIn: true } }, 'the tenant is saved already: Apply sends no account change');
  } finally { h.close(); }
});

test('Model access › Copilot: a saved GHE.com tenant is selected with its host editable; the same host saves nothing', async () => {
  const h = await onAccess(copilotServer(ON_TENANT));
  try {
    assert.equal(pressedPlan(h), 'ghe-com');
    assert.equal(h.field(HOST_FIELD).value, 'acme.ghe.com');
    assert.equal(h.field(HOST_FIELD).disabled, false);
    assert.match(h.$('.sa-cp').textContent, /Connected as @jdoe on acme\.ghe\.com/);
    assert.equal(h.$('.sa-cp-signin'), null);
    await h.type(HOST_FIELD, 'https://ACME.ghe.com/');
    assert.equal(h.$('.sa-cp-signin'), null, 'the same host, typed another way');
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
  const off = copilotServer({ ...ON_TENANT, connected: false });
  const g = await onAccess(off);
  try {
    await g.click('.sa-cp-signin');
    assert.deepEqual(copilotWrites(g), [LOGIN], 'nothing to save');
    assert.equal(g.$('.mv-cp-status').textContent, 'Waiting for approval on acme.ghe.com…');
  } finally { g.close(); }
  const none = await onAccess(copilotServer({ ...ON_TENANT, connected: false, enterpriseHost: null }));
  try {
    assert.equal(pressedPlan(none), 'ghe-com');
    assert.equal(none.field(HOST_FIELD).value, '');
    assert.match(none.$('.sa-copilot').textContent, /No valid GHE\.com host is saved\./);
  } finally { none.close(); }
});

test('Model access › Copilot: a move names the signed-in account in its question and in the save; Cancel changes nothing', async () => {
  const PLAIN = { connected: true, accountType: 'individual', login: 'jdoe' };
  await checkRows([
    { name: 'plan → tenant', from: PLAIN, pick: 'ghe-com', host: 'acme.ghe.com', to: 'acme.ghe.com', was: 'github.com', body: { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com' } },
    { name: 'tenant → plan', from: ON_TENANT, pick: 'business', to: 'github.com', was: 'acme.ghe.com', body: { accountType: 'business' } },
    { name: 'tenant A → tenant B', from: ON_TENANT, host: 'other.ghe.com', to: 'other.ghe.com', was: 'acme.ghe.com', body: { accountType: 'ghe-com', enterpriseHost: 'other.ghe.com' } },
  ].map((c) => ({ name: c.name, run: async () => {
    const server = copilotServer(c.from);
    const h = await onAccess(server);
    const move = async () => { if (c.pick) await plan(h, c.pick); if (c.host) await h.type(HOST_FIELD, c.host); };
    try {
      await move();
      assert.equal(h.status().textContent, COPILOT_MOVE_LINE);
      const ask = h.$('.sa-cp-move').textContent;
      assert.ok(ask.includes(`Switch to ${c.to}?`), ask);
      assert.ok(ask.includes(`This signs you out of GitHub Copilot (@jdoe), because the sign-in belongs to ${c.was}.`), ask);
      await h.click('.sa-cp-move-cancel');
      assert.equal(h.$('.sa-cp-move'), null);
      assert.deepEqual(copilotWrites(h), []);
      assert.match(h.$('.sa-cp').textContent, /Connected as @jdoe/);
      await move();
      await h.click('.sa-cp-move-go');
      assert.deepEqual(copilotWrites(h), [SAVE, LOGIN]);
      assert.deepEqual(server.st.patches, [{ ...c.body, agreedSignOut: { host: c.was, login: 'jdoe' } }]);
      assert.equal(h.$('.mv-cp-status').textContent, `Waiting for approval on ${c.to}…`);
      assert.equal(h.$('.sa-cp'), null, 'signed out');
      assert.equal(h.next().disabled, true);
    } finally { h.close(); }
  } })));
});

test('Model access › Copilot: a sign-in made elsewhere since the dialog opened is asked about too', async () => {
  const server = copilotServer();
  const h = await onAccess(server);
  try {
    await plan(h, 'ghe-com');
    await h.type(HOST_FIELD, 'acme.ghe.com');
    Object.assign(server.st.copilot, { connected: true, login: 'jdoe' });        // another tab signs in on github.com
    await h.click('.sa-cp-signin');
    assert.match(h.$('.sa-cp-move').textContent, /\(@jdoe\), because the sign-in belongs to github\.com\./);
    assert.equal(h.doc.activeElement, h.$('.sa-cp-move-cancel'), 'the question takes the focus, on its safe answer');
    assert.deepEqual(copilotWrites(h), []);
    await h.type(HOST_FIELD, 'other.ghe.com');
    assert.equal(h.$('.sa-cp-move-title').textContent, 'Switch to other.ghe.com?');
    assert.deepEqual(copilotWrites(h), []);
  } finally { h.close(); }
});

const PLAIN_OUT = { connected: false, accountType: 'individual', login: null };
const PLAIN_IN = { connected: true, accountType: 'individual', login: 'jdoe' };
// Signed out at open: Sign in reads the move and writes nothing. Signed in at open: the switch saves the same host, which signs nobody out.
const MOVED_ELSEWHERE = [
  { name: 'Sign in', from: PLAIN_OUT, press: '.sa-cp-signin', writes: [] },
  { name: 'Switch and sign in', from: PLAIN_IN, press: '.sa-cp-move-go', writes: [SAVE] },
];

test('Model access › Copilot: a host already moved and signed in elsewhere shows that sign-in, with no new code', async () => {
  await checkRows(MOVED_ELSEWHERE.map((c) => ({ name: c.name, run: async () => {
    const server = copilotServer(c.from);
    const h = await onAccess(server);
    try {
      await plan(h, 'ghe-com');
      await h.type(HOST_FIELD, 'acme.ghe.com');
      server.st.copilot = { ...ON_TENANT, login: 'acme-dev' };    // another tab switched and signed in
      await h.click(c.press);
      assert.deepEqual(copilotWrites(h), c.writes);
      assert.match(h.$('.sa-cp').textContent, /Connected as @acme-dev on acme\.ghe\.com/);
      assert.equal(h.$('.mv-cp-code'), null);
      assert.equal(h.next().disabled, false);
    } finally { h.close(); }
  } })));
});

test('Model access › Copilot: Use another account signs out only the account the row names', async () => {
  const server = copilotServer({ connected: true, accountType: 'individual', login: 'jdoe' }, { routes: { '/api/providers/copilot/logout': reply({ ok: true }) } });
  const h = await onAccess(server);
  try {
    await h.click('.sa-cp-switch');
    server.st.copilot = { ...ON_TENANT, login: 'carol' };                     // another tab, while the question is up
    await h.click('.sa-cp-switch-go');
    assert.deepEqual(copilotWrites(h), []);
    assert.match(h.$('.sa-cp').textContent, /Connected as @carol on acme\.ghe\.com/);
    assert.equal(pressedPlan(h), 'ghe-com', 'an untouched pick follows what is saved');
    assert.equal(h.$('.sa-cp-switch-go'), null);
    assert.ok(h.$('.sa-cp-switch'), 'it can be asked again, about this account');
  } finally { h.close(); }
});

const CHANGED = reply({ error: 'The sign-in changed.', code: 'COPILOT_SIGN_IN_CHANGED' }, 409);

test('Model access › Copilot: a save the server refuses for another sign-in reads again and asks about it', async () => {
  const PLAIN = { connected: true, accountType: 'individual', login: 'jdoe' };
  await checkRows([
    { name: 'after the yes', from: PLAIN, asked: true },
    { name: 'with no question asked: signed out at the read', from: { ...PLAIN, connected: false, login: null }, asked: false },
  ].map((c) => ({ name: c.name, run: async () => {
    // @carol signs in on github.com between the dialog's read and its first save.
    let refused = false;
    const server = copilotServer(c.from, { patch: () => {
      if (!refused) { refused = true; Object.assign(server.st.copilot, { connected: true, login: 'carol' }); return CHANGED; }
      Object.assign(server.st.copilot, { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', connected: false, login: null });
      return reply({ ...PROVIDERS, copilot: { ...server.st.copilot, githubHost: 'acme.ghe.com' } });
    } });
    const h = await onAccess(server);
    try {
      await plan(h, 'ghe-com');
      await h.type(HOST_FIELD, 'acme.ghe.com');
      await h.click(c.asked ? '.sa-cp-move-go' : '.sa-cp-signin');
      assert.ok(h.$('.sa-cp-move').textContent.includes('(@carol), because the sign-in belongs to github.com.'), h.$('.sa-cp-move').textContent);
      assert.deepEqual(copilotWrites(h), [SAVE], 'no sign-in started');
      assert.equal(h.$('.sa-cp-saved'), null);
      await h.click('.sa-cp-move-go');
      assert.deepEqual(copilotWrites(h), [SAVE, SAVE, LOGIN]);
      assert.deepEqual(server.st.patches.map((p) => p.agreedSignOut),
        [c.asked ? { host: 'github.com', login: 'jdoe' } : null, { host: 'github.com', login: 'carol' }]);
    } finally { h.close(); }
  } })));
});

test('Model access › Copilot: a sign-out the server refuses for another account shows that account and starts no sign-in', async () => {
  const sent = [];
  const server = copilotServer({ connected: true, accountType: 'individual', login: 'jdoe' }, { routes: {
    '/api/providers/copilot/logout': (o) => { sent.push(o.body); server.st.copilot = { ...ON_TENANT, login: 'carol' }; return CHANGED; },
  } });
  const h = await onAccess(server);
  try {
    await h.click('.sa-cp-switch');
    await h.click('.sa-cp-switch-go');
    assert.deepEqual(sent, [{ agreedSignOut: { host: 'github.com', login: 'jdoe' } }]);
    assert.deepEqual(copilotWrites(h), ['POST /api/providers/copilot/logout'], 'no sign-in started');
    assert.match(h.$('.sa-cp').textContent, /Connected as @carol on acme\.ghe\.com/);
    assert.equal(h.$('.sa-cp-switch-go'), null);
  } finally { h.close(); }
});

test('Model access › Copilot: a host moved and signed in elsewhere leaves nothing to discard', async () => {
  await checkRows(MOVED_ELSEWHERE.map((c) => ({ name: c.name, run: async () => {
    const server = copilotServer(c.from);
    const h = await open({ entry: 'fix', step: 'access', providers: { ...PROVIDERS, copilot: server.st.copilot }, routes: server.routes });
    try {
      await plan(h, 'ghe-com');
      await h.type(HOST_FIELD, 'https://acme.ghe.com');
      server.st.copilot = { ...ON_TENANT, login: 'acme-dev' };
      await h.click(c.press);
      await h.click('.sa-later');
      assert.equal(discardPrompt(h.doc), null);
      assert.deepEqual(h.closes, ['later']);
    } finally { h.close(); }
  } })));
});

test('Model access › Copilot: the dialog stays open while the sign-out is being saved', async () => {
  const gate = deferred();
  const server = copilotServer({ connected: true, accountType: 'individual', login: 'jdoe' }, { patch: () => gate.promise });
  const h = await onAccess(server);
  try {
    await plan(h, 'business');
    await plan(h, 'ghe-com');
    await h.type(HOST_FIELD, 'acme.ghe.com');
    await h.click('.sa-cp-move-go');
    await h.click('.sa-later');
    assert.equal(discardPrompt(h.doc), null);
    h.doc.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await h.settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, []);
    gate.resolve(reply({ error: 'Settings are read-only here.' }, 400));
    await h.settle();
    await h.click('.sa-later');
    assert.ok(discardPrompt(h.doc), 'once the save answered, closing asks as before');
  } finally { h.close(); }
});

test('Model access › Copilot: an Apply refused for moving a sign-in reads the settings again and shows who is signed in', async () => {
  const refusal = 'GitHub Copilot is signed in on acme.ghe.com, and Apply never signs you out.';
  const server = copilotServer({ connected: true, accountType: 'individual', login: 'jdoe' },
    { routes: { '/api/setup/apply': reply({ field: 'access.copilot', code: 'COPILOT_HOST_MOVE', error: refusal }, 400) } });
  const h = await onAccess(server);
  try {
    await plan(h, 'business');
    server.st.copilot = { ...ON_TENANT, login: 'carol' };                     // another tab moves and signs in
    await h.goTo('review');
    await h.click('.sa-next');
    assert.equal(h.title(), 'Where should Worca get its models?');
    assert.equal(h.status().textContent, refusal);
    assert.match(h.$('.sa-cp').textContent, /Connected as @carol on acme\.ghe\.com/);
    assert.doesNotMatch(h.$('.sa-copilot').textContent, /jdoe/);
    assert.ok(h.$('.sa-cp-move'), 'the kept pick is on another host: it asks before moving');
  } finally { h.close(); }
});

test('Model access › Copilot: a host saved at Sign in is kept by Cancel, named on Review and counted as applied', async () => {
  const server = copilotServer();
  const h = await open({ entry: 'fix', step: 'access', routes: server.routes });   // Copilot is on as it opens
  try {
    await plan(h, 'ghe-com');
    await h.type(HOST_FIELD, 'acme.ghe.com');
    await h.click('.sa-cp-signin');
    await h.click('.mv-cp-cancel');
    await h.click('.sa-later');
    assert.equal(discardPrompt(h.doc), null, 'nothing unsaved is left to discard');
    assert.deepEqual(h.closes, ['later']);
  } finally { h.close(); }
  const g = await onAccess(copilotServer(ON_TENANT));
  try {
    await plan(g, 'individual');
    await g.click('.sa-cp-move-go');
    await g.click('.sa-skip');                               // signed out: Skip step keeps the saved host
    await g.goTo('review');
    const row = g.$('.sa-review tr[data-group="access"]');
    assert.match(row.querySelector('.sa-review-marks').textContent, /Saved/);
    assert.equal(g.status().textContent, 'GitHub Copilot is saved on github.com. Nothing else to change.');
    await g.click('.sa-next');
    await g.click('.sa-continue');
    assert.equal(g.closeInfos.at(-1).applied, true);
  } finally { g.close(); }
});

test('Model access › Copilot: the saved line goes once another tab moves the saved host', async () => {
  const server = copilotServer();
  const h = await onAccess(server);
  try {
    await plan(h, 'ghe-com');
    await h.type(HOST_FIELD, 'acme.ghe.com');
    await h.click('.sa-cp-signin');
    await h.click('.mv-cp-cancel');
    assert.equal(h.$('.sa-cp-saved').textContent, 'GitHub Copilot is saved on acme.ghe.com. It stays saved if you close setup.');
    server.st.copilot = { connected: true, accountType: 'individual', login: 'carol' };   // another tab moves it back and signs in
    await h.click('.sa-cp-signin');
    assert.match(h.$('.sa-cp').textContent, /Connected as @carol/);
    assert.equal(pressedPlan(h), 'individual', 'an untouched pick follows what is saved');
    assert.equal(h.$('.sa-cp-saved'), null, 'nothing is saved on acme.ghe.com any more');
    await h.goTo('review');
    assert.doesNotMatch(h.$('.sa-review tr[data-group="access"] .sa-review-marks')?.textContent || '', /Saved/);
    assert.doesNotMatch(h.status().textContent, /acme\.ghe\.com/);
  } finally { h.close(); }
});

test('Model access › Copilot: a refusal that answers an overtaken save shows the sign-in read, not the refusal, and takes no focus', async () => {
  await checkRows([
    // Signed out elsewhere: there is nothing new to ask about, and the refusal is for a pick the person left.
    { name: 'signed out elsewhere', now: { connected: false, login: null }, check: (h) => {
      assert.notEqual(h.status().textContent, 'The sign-in changed.');
      assert.doesNotMatch(h.$('.sa-copilot').textContent, /Connected as/);
    } },
    // Another account elsewhere: the move question is drawn about it, and the person keeps typing the host.
    { name: 'another account elsewhere', now: { login: 'carol' }, check: (h) => {
      assert.ok(h.$('.sa-cp-move').textContent.includes('(@carol)'), h.$('.sa-cp-move').textContent);
    } },
  ].map((c) => ({ name: c.name, run: async () => {
    const gate = deferred();
    const server = copilotServer({ connected: true, accountType: 'individual', login: 'jdoe' }, { patch: () => gate.promise });
    const h = await onAccess(server);
    try {
      await plan(h, 'ghe-com');
      await h.type(HOST_FIELD, 'acme.ghe.com');
      await h.click('.sa-cp-move-go');                         // the save is out, agreeing to sign @jdoe out
      h.field(HOST_FIELD).focus();
      await h.type(HOST_FIELD, 'other.ghe.com');               // the person moves on: that save is overtaken
      Object.assign(server.st.copilot, c.now);                 // another tab changed the sign-in meanwhile
      gate.resolve(CHANGED); await h.settle();
      c.check(h);
      assert.equal(h.doc.activeElement, h.field(HOST_FIELD), 'the focus stays in the host field');
      assert.equal(h.field(HOST_FIELD).value, 'other.ghe.com');
      assert.deepEqual(copilotWrites(h), [SAVE], 'no sign-in started');
    } finally { h.close(); }
  } })));
});

test('Model access › Copilot: the broker keeps the sign-in, so no Plan, host or save', async () => {
  const providers = { ...BROKER('set'), copilot: ON_TENANT };
  const h = await open({ entry: 'fix', step: 'access', providers });
  try {
    assert.equal(h.$('.sa-copilot .seg'), null);
    assert.equal(h.field(HOST_FIELD), undefined);
    assert.equal(h.$('.sa-cp-signin'), null);
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
});

test('Model access › Copilot: after a re-read, an untouched account follows what is saved; a picked one stays', async () => {
  for (const [picked, expected] of [[null, 'ghe-com'], ['business', 'business']]) {
    const server = copilotServer(undefined, { routes: { '/api/setup/apply': reply({ error: 'Changed elsewhere.', code: 'SETTINGS_CHANGED' }, 409) } });
    const h = await open({ entry: 'rerun', routes: server.routes });
    try {
      if (picked) {
        await h.goTo('access');                              // a link to this step switches Copilot on
        await plan(h, picked);
        await h.toggle('.sa-src-copilot');                   // off again: the pick is kept, nothing blocks Apply
      }
      server.st.copilot = { ...ON_TENANT };                     // another tab saves a tenant
      await applyLimit(h);                                   // 409 SETTINGS_CHANGED: reload, keep the answers
      await h.goTo('access');
      assert.equal(pressedPlan(h), expected);
      if (!picked) assert.equal(h.field(HOST_FIELD).value, 'acme.ghe.com');
    } finally { h.close(); }
  }
});

test('buildApplyBody and nextGate: a tenant host rides only when no saved sign-in or saved tenant would move', () => {
  const none = saved();
  const a = initialAnswers({ saved: none, entry: 'rerun' });
  assert.equal(a.access.copilotHost, '');
  Object.assign(a.access, { copilot: true, copilotAccount: 'ghe-com', copilotHost: ' https://Acme.ghe.com/ ' });
  assert.deepEqual(buildApplyBody(none, a).access.copilot, { accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', signIn: true });
  const connected = saved({ providers: { ...PROVIDERS, copilot: { connected: true, accountType: 'individual', login: 'jdoe' } } });
  assert.equal(buildApplyBody(connected, a).access, undefined, 'a saved sign-in moves only through Sign in, which asks');
  a.access.copilotConnected = true;
  assert.equal(buildApplyBody(none, a).access.copilot.enterpriseHost, undefined, 'a sign-in made in the dialog moves only through Sign in too');
  assert.deepEqual(nextGate('access', a, { saved: connected }), { ok: false, reason: COPILOT_MOVE_LINE });
  a.access.copilotHost = '';
  assert.deepEqual(nextGate('access', a, { saved: connected }), { ok: false, reason: GHE_HOST_LINE });
  const tenant = saved({ providers: { ...PROVIDERS, copilot: ON_TENANT } });
  const t = initialAnswers({ saved: tenant, entry: 'rerun' });
  assert.equal(t.access.copilotHost, 'acme.ghe.com');
  assert.deepEqual(nextGate('access', t, { saved: tenant }), { ok: true, reason: '' });
  t.access.copilotHost = 'other.ghe.com';
  assert.equal(buildApplyBody(tenant, t).access, undefined);
});

test('Model access › Copilot: a saved GHE.com tenant is the account Apply keeps', () => {
  const providers = { ...PROVIDERS, copilot: ON_TENANT };
  const s = saved({ providers });
  const a = initialAnswers({ saved: s, entry: 'rerun' });
  assert.equal(a.access.copilotAccount, 'ghe-com', 'the answer is the saved account type');
  assert.equal(buildApplyBody(s, a).access, undefined, 'nothing changed: no account change, so no sign-out of the tenant');
  a.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(s, a).access.copilot, { signIn: true, importModels: ['gpt-6-sol'] }, 'an import keeps the tenant: no accountType, so the server re-checks no host');
});

test('Model access › Copilot: a tenant saved after the wizard opened is never sent off its host, whatever plan the answers kept', () => {
  const individual = saved();
  const a = initialAnswers({ saved: individual, entry: 'rerun' });
  a.access.copilot = true;
  assert.equal(buildApplyBody(individual, a).access, undefined, 'a saved Individual account with its answer kept: no account change');
  // Another tab saves a GHE.com tenant, and the wizard re-reads the saved settings but keeps its answers (load({ keepAnswers: true })).
  const copilot = { connected: true, accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com', login: 'jdoe' };
  const tenant = saved({ providers: { ...PROVIDERS, copilot } });
  assert.equal(a.access.copilotAccount, 'individual', 'the kept answer is still the old plan');
  assert.equal(buildApplyBody(tenant, a).access, undefined, 'the saved tenant is the account: nothing to move, nothing to sign out');
  a.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(tenant, a).access.copilot, { signIn: true, importModels: ['gpt-6-sol'] }, 'an import rides on the tenant, never on the kept plan');
  // A plan the person picks while no tenant is saved still rides.
  const picked = initialAnswers({ saved: individual, entry: 'rerun' });
  picked.access.copilot = true; picked.access.copilotAccount = 'business';
  assert.deepEqual(buildApplyBody(individual, picked).access.copilot, { accountType: 'business', signIn: true });
});

test('Model access › a saved API key: the field says how to replace it', async () => {
  const providers = { ...PROVIDERS, openai: { configured: true, baseUrl: 'https://llm.example.com/v1', keyMasked: 'sk-…1234' } };
  const h = await open({ entry: 'rerun', providers });
  try {
    await h.goTo('access');
    if (!h.$('.sa-src-openai').checked) await h.toggle('.sa-src-openai');
    assert.match(h.$('.sa-key').closest('.field').textContent, /A key is saved\. Type a new one to replace it\./);
    assert.equal(h.$('.sa-key').placeholder, 'sk-…1234');
  } finally { h.close(); }
});

test('Copilot: Skip on Models drops picked imports (qa-2-2); a status-0 poll is tried again (ux-2-5)', async () => {
  const h = await open({ routes: { ...COPILOT_ROUTES(['throw', reply({ ok: true, login: 'jdoe' })]), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('access');
    await signInCopilot(h, { pollAnswers: ['throw', 'ok'] });
    assert.equal(h.log.filter((r) => r.url.startsWith('/api/providers/copilot/login/')).length, 2, 'the unreachable poll was re-armed');
    assert.match(h.$('.sa-copilot').textContent, /Connected as @jdoe/);
    await h.click('.sa-next');                                // → Models
    await h.pick(h.$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model'), 'copilot-claude-opus-5-5');
    await h.click('.sa-skip');
    await h.goTo('review');
    await h.click('.sa-next');
    const body = h.applies()[0].body;
    assert.equal(body.access.copilot.signIn, true);
    assert.equal(body.access.copilot.importModels, undefined);
    assert.equal(body.models, undefined);
  } finally { h.close(); }
});

test('server text renders as text: a Copilot login, a result line and a detect line (security-2-5)', async () => {
  const evil = '<img src=x onerror=1>';
  const h = await open({ detect: { checks: [{ id: 'claude', label: 'Claude Code', state: 'ok', line: evil }] },
    routes: { ...COPILOT_ROUTES([reply({ ok: true, login: evil })]), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    assert.match(h.$('.sa-check').textContent, /<img src=x onerror=1>/);
    await h.goTo('access');
    await signInCopilot(h);
    assert.match(h.$('.sa-copilot').textContent, /@<img src=x onerror=1>/);
    await h.goTo('review');
    await h.click('.sa-next');
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', result: { id: 'proxy-swap', state: 'ok', line: evil } });
    assert.match(h.$('.sa-apply').textContent, /<img src=x onerror=1>/);
    assert.equal(h.doc.querySelectorAll('#setup-modal img').length, 0);
  } finally { h.close(); }
});

test('foot order: Cancel, then Use saved values, then Back and Next side by side in one group', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.goTo('work');
    await h.type('work.pipelineCostLimitUsd', '9');
    assert.deepEqual([...h.doc.querySelectorAll('#setup-modal .confirm-actions button')].map((b) => b.textContent),
      ['Cancel', 'Use saved values', 'Back', 'Next']);
    // Back and Next are one group, so a narrow foot wraps before them, never between them.
    assert.equal(h.$('.sa-back').parentElement, h.$('.sa-next').parentElement);
    assert.ok(h.$('.sa-next').parentElement.classList.contains('sa-nav'));
  } finally { h.close(); }
});

test('close rules: Skip all / Cancel close at once untouched and ask after an edit; Escape on an edit asks; a backdrop click never closes (AC-4.1)', async () => {
  let h = await open();
  try {
    assert.equal(h.$('.sa-later').textContent, 'Skip all');
    await h.click('.sa-later');
    assert.deepEqual(h.closes, ['later']);
    assert.equal(discardPrompt(h.doc), null);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun' });                         // a middle step has Cancel too; untouched it closes at once
  try {
    await h.goTo('work');
    assert.equal(h.$('.sa-later').textContent, 'Cancel');
    await h.click('.sa-later'); await settle();
    assert.equal(discardPrompt(h.doc), null);
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun' });                         // after an edit, Cancel asks: Keep editing stays, Discard closes
  try {
    await h.goTo('work');
    await h.type('work.pipelineCostLimitUsd', '9');
    await h.click('.sa-later'); await settle();
    assert.ok(discardPrompt(h.doc), 'Discard changes?');
    keepEditing(h.doc); await settle();
    assert.equal(h.title(), 'How do you want to work?');
    assert.deepEqual(h.closes, []);
    await h.click('.sa-later'); await settle();
    discardChanges(h.doc); await settle();
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.doc.getElementById('setup-modal'), null);
  } finally { h.close(); }
  h = await open({ entry: 'rerun' });
  try {
    await h.goTo('work');
    await h.type('work.pipelineCostLimitUsd', '9');
    pressEscape(h.window); await settle();
    assert.ok(discardPrompt(h.doc), 'Discard changes?');
    keepEditing(h.doc); await settle();
    assert.equal(h.title(), 'How do you want to work?');
    backdropClick(h.window, h.doc.getElementById('setup-modal')); await settle();
    assert.ok(h.doc.getElementById('setup-modal'), 'a backdrop click never closes it');
    assert.deepEqual(h.closes, []);
  } finally { h.close(); }
});

test('credential broker: no key input, no Copilot sign-in, the key page link only for http(s) (security-1-2, security-1-3)', async () => {
  for (const [keyPage, href] of [['https://keys.acme.example/', 'https://keys.acme.example/'], ['javascript:x', null], ['data:text/html,x', null], ['//evil.example', null]]) {
    const providers = { ...PROVIDERS, openai: { configured: true, baseUrl: 'https://llm.acme.example/v1' }, anthropic: { configured: true, baseUrl: 'https://a.acme.example' },
      broker: { enabled: true, keyPage } };
    const h = await open({ entry: 'fix', step: 'access', providers });
    try {
      assert.equal(h.$('.sa-src-openai').checked, true); assert.equal(h.$('.sa-src-anthropic').checked, true);
      assert.equal(h.$$('.sa-key').length, 0, 'no API key input');
      assert.equal(h.field('access.openai.apiKey'), undefined);
      assert.equal(h.$('.sa-cp-signin'), null, 'no Copilot sign-in');
      const links = h.$$('.sa-broker a.link');
      if (href) {
        assert.equal(links.length, 3);
        for (const a of links) { assert.equal(a.getAttribute('href'), href); assert.equal(a.rel, 'noopener noreferrer'); assert.equal(a.target, '_blank'); }
      } else assert.equal(links.length, 0, keyPage);
    } finally { h.close(); }
  }
});

// ── the Copilot sign-in kept by the credential broker ──

const bySeq = (...answers) => (_o, n) => answers[Math.min(n, answers.length) - 1];
const copilotRow = (h) => h.$('.sa-cp');
const SIGNED_IN = /signed in on the key page/;
const MODEL_GROUPS = (h) => [...h.$$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model optgroup')].map((g) => g.label);

test('broker: a key-page sign-in is picked up when the window regains focus (saved and answers)', async () => {
  const route = () => ({ '/api/providers': bySeq(reply(BROKER('missing')), reply(BROKER('set'))) });
  const h = await open({ entry: 'fix', step: 'access', routes: route() });
  try {
    assert.equal(h.status().textContent, 'Sign in to GitHub Copilot to continue'); assert.equal(h.next().disabled, true);
    assert.match(copilotRow(h).textContent, /Sign in on the key page, then come back here\./);
    assert.equal(providerReads(h), 1);
    await focus(h);
    assert.equal(providerReads(h), 2);
    assert.match(copilotRow(h).textContent, SIGNED_IN); assert.ok(copilotRow(h).querySelector('.badge.green'));
    assert.equal(h.status().textContent, ''); assert.equal(h.next().disabled, false);
    pressEscape(h.window);
    assert.equal(discardPrompt(h.doc), null, 'a refresh alone never makes the dialog dirty');
    assert.deepEqual(h.closes, ['later']);
  } finally { h.close(); }
  // The saved providers follow too: Skip resets the step from them.
  const g = await open({ entry: 'fix', step: 'access', routes: route() });
  try {
    await focus(g);
    await g.toggle('.sa-src-openai');
    assert.equal(g.next().disabled, true);
    await g.click('.sa-skip');
    await g.goTo('access');
    assert.match(copilotRow(g).textContent, SIGNED_IN);
    assert.equal(g.next().disabled, false);
  } finally { g.close(); }
});

test('broker: Check again re-reads the sign-in; one read at a time', async () => {
  const held = deferred();
  const h = await open({ entry: 'fix', step: 'access', routes: { '/api/providers': bySeq(reply(BROKER('missing')), held.promise, reply(BROKER('set'))) } });
  try {
    assert.equal(h.$('.sa-cp-recheck').disabled, false);
    await h.click('.sa-cp-recheck');
    assert.equal(h.$('.sa-cp-recheck').disabled, true);
    await focus(h);
    assert.equal(providerReads(h), 2, 'a focus during a read sends no second one');
    held.resolve(reply(BROKER('missing'))); await h.settle();
    assert.equal(h.$('.sa-cp-recheck').disabled, false);
    assert.match(copilotRow(h).textContent, /Checked again just now\./);
    assert.equal(h.next().disabled, true);
    await h.click('.sa-cp-recheck');
    assert.match(copilotRow(h).textContent, SIGNED_IN);
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
  const f = await open({ entry: 'fix', step: 'access', routes: { '/api/providers': bySeq(reply(BROKER('missing')), reply({ error: 'The broker is down.' }, 500)) } });
  try {
    await f.click('.sa-cp-recheck');
    assert.equal(f.status().textContent, 'The broker is down.');
    assert.doesNotMatch(copilotRow(f).textContent, /Checked again just now\./);
    assert.equal(f.$('.sa-cp-recheck').disabled, false, 'the button is usable again');
    assert.equal(f.next().disabled, true);
  } finally { f.close(); }
});

test('broker: no refresh during an apply, none after close', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', providers: BROKER('set'), routes: { '/api/setup/apply': () => held.promise } });
  try {
    await applyLimit(h);
    assert.equal(h.applies().length, 1);
    const before = providerReads(h);
    await focus(h);
    assert.equal(providerReads(h), before, 'none while the apply POST is held');
    held.resolve(reply({ id: 'stp_1', steps: STEPS3 }, 202)); await h.settle();
    assert.equal(h.$('.sa-step-of').textContent, 'Step 7 of 7');
    await focus(h);
    assert.equal(providerReads(h), before, 'none on the Apply step');
    const removed = []; const off = h.window.removeEventListener.bind(h.window);
    h.window.removeEventListener = (type, ...rest) => { removed.push(type); return off(type, ...rest); };
    h.handle.close();
    assert.ok(removed.includes('focus'), 'the focus listener is removed on close');
    await focus(h);
    assert.equal(providerReads(h), before, 'none after close');
  } finally { h.window.close(); }
});

test('no broker: focus does not re-read the providers', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.goTo('access');
    assert.equal(providerReads(h), 1);
    await focus(h);
    assert.equal(providerReads(h), 1);
  } finally { h.close(); }
});

test('broker: Copilot models load on Models and Apply imports them without a sign-in', async () => {
  const h = await open({ entry: 'rerun', providers: BROKER('set'), routes: { ...COPILOT_ROUTES(), '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await h.goTo('models'); await h.flush();
    assert.ok(h.log.some((r) => r.url === '/api/providers/copilot/models'), 'the models were requested');
    assert.ok(MODEL_GROUPS(h).includes('GitHub Copilot'));
    await h.pick(h.$('.inherit-field[data-setting="models.claude.roles.deep"] .inherit-model'), 'copilot-claude-opus-5-5');
    await h.goTo('review');
    await h.click('.sa-next');
    assert.deepEqual(h.applies()[0].body.access.copilot, { importModels: ['claude-opus-5-5'] });
  } finally { h.close(); }
});

test('broker: a sign-in found on focus while on Models fetches the Copilot models', async () => {
  const h = await open({ entry: 'fix', step: 'access', routes: { ...COPILOT_ROUTES(), '/api/providers': bySeq(reply(BROKER('missing')), reply(BROKER('set'))) } });
  try {
    await h.goTo('models'); await h.flush();
    assert.equal(h.log.some((r) => r.url === '/api/providers/copilot/models'), false, 'not connected: no request');
    await focus(h); await h.flush();
    assert.ok(h.log.some((r) => r.url === '/api/providers/copilot/models'));
    assert.ok(MODEL_GROUPS(h).includes('GitHub Copilot'));
  } finally { h.close(); }
});

test('broker: a keep-answers reload (409 SETTINGS_CHANGED) syncs the Copilot answers', async () => {
  const h = await open({ entry: 'rerun', routes: { '/api/providers': bySeq(reply(BROKER('missing')), reply(BROKER('set'))),
    '/api/setup/apply': reply({ code: 'SETTINGS_CHANGED', error: 'Your settings changed elsewhere.' }, 409) } });
  try {
    await h.goTo('access');
    assert.equal(h.next().disabled, true);
    await applyLimit(h);
    assert.equal(h.title(), 'Check and apply');
    await h.goTo('access');
    assert.match(copilotRow(h).textContent, SIGNED_IN);
    assert.equal(h.next().disabled, false);
  } finally { h.close(); }
});

// ── source checks ──

test('CSS: 290px layout, --ink-2 scoping and no ink-3 under .setup- (AC-4.7, fit-1-1)', () => {
  const css = readStyleCss();
  assert.match(css, /\.setup-card \.sa-row\{[^}]*flex-wrap:wrap[^}]*min-width:0[^}]*\}/);
  assert.ok(css.includes('.setup-card .sa-pair{display:flex;flex-wrap:wrap;gap:8px;}'));
  assert.ok(css.includes('.setup-card .sa-pair > *{flex:1 1 100px;min-width:0;}'));
  assert.ok(css.includes('.setup-card .dlg-foot .confirm-actions{flex-wrap:wrap;}'));   // Share and Continue stack at 290px
  // The head and foot rules always show in the wizard, not only while content scrolls under them.
  assert.ok(css.includes('.setup-card.dlg > .dlg-head::after,.setup-card.dlg > .dlg-foot::before{opacity:1;}'));
  // Wizard foot: the first button (Back / Cancel / Close / Share) on the left, Skip and the primary on the right.
  assert.ok(css.includes('.setup-card .dlg-foot .confirm-actions > :first-child:not(:last-child){margin-right:auto;}'));
  assert.ok(css.includes('.badge.team{background:var(--blue-bg);color:var(--blue-ink-strong);}'));
  assert.ok(css.includes('.setup-card .sa-team-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;color:var(--ink-2);}'));
  assert.ok(css.includes('.setup-modal .card.setup-card{width:min(640px,100%);}'));
  assert.ok(css.includes('.setup-card .hint{color:var(--ink-2);}'));
  // An error line stays red: .setup-card .hint comes after .hint.err with the same specificity (webui-4).
  assert.ok(css.indexOf('.setup-card .hint.err{color:var(--red-ink);}') > css.indexOf('.setup-card .hint{color:var(--ink-2);}'));
  assert.ok(css.includes('.setup-card .input::placeholder{color:var(--ink-2);}'));
  assert.ok(css.includes('.setup-card .input[aria-invalid="true"].input::placeholder{color:var(--ink-2);}'));
  assert.equal(/sa-muted/.test(css), false);
  const setupRules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter((r) => /(^|\n)\s*\.setup-/.test(r));
  assert.ok(setupRules.length >= 16);
  for (const r of setupRules) assert.equal(r.includes('ink-3'), false, r);
  for (const cls of ['sa-step-of', 'sa-sub', 'sa-step', 'sa-rows', 'sa-row', 'sa-row-main', 'sa-row-line', 'sa-pair', 'sa-broker', 'sa-status']) {
    assert.ok(new RegExp(`\\.setup-card \\.${cls}[{ ]`).test(css), cls);
  }
});

test('module source: no HTML sinks, no CSS.escape; built on layoutDialog and guardModal; the docs name the dialog', () => {
  const src = read('ui/public/setup-assistant.mjs');
  for (const bad of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'CSS.escape']) assert.equal(src.includes(bad), false, bad);
  assert.match(src, /import \{ layoutDialog \} from '\.\/dialog-layout\.mjs'/);
  assert.ok(src.includes('guardModal('));
  assert.ok(src.includes("kind: 'form'"));
  assert.ok(read('docs/setup-assistant.md').includes('## The dialog'));
  // A finished re-run goes to the welcome only when it applied something. Source check: booting app.js in jsdom is the heavy suite.
  assert.ok(read('ui/public/app.js').includes("entry === 'rerun' && how === 'done' && applied"));
  // The ready screen's three calls and the close rule live in app.js; booting it in jsdom is the heavy suite, so a source check.
  const app = read('ui/public/app.js');
  assert.ok(app.includes("setOnboardingPrefs({ setupFinished: true })") && app.includes('loadOnboarding({ recheck: true })'));
  assert.ok(app.includes('if (next) location.hash = next;') && app.includes('if (readyShown || finishing) { gs.welcomeShown = true;') && app.includes('else showWelcome();'));
  const gs = read('docs/getting-started.md');
  assert.ok(gs.includes('Skip all')); assert.ok(gs.includes('Setup assistant › **Run setup**'));
});

const bodyOf = (w) => (typeof w.body === 'string' ? JSON.parse(w.body) : w.body);
const TEAM_FILE = { file: { found: true, ok: true, path: '~/.worca-cc/team-setup.json', hash: 'aaaa', warnings: [], unmapped: [],
  values: { work: { pipelineCostLimitUsd: 8, uiLevel: 'advanced' } }, keys: ['work.pipelineCostLimitUsd', 'work.uiLevel'] }, homes: [] };

const TEAM_CHECK = { id: 'teamSetup', label: 'Team setup', state: 'ok', line: 'Found a team setup in ~/.worca-cc/team-setup.json.' };

test('AC-5.4: a first start pre-fills blanks from the team file and marks the rows Team', async () => {
  // Both team keys must be blank in what is saved, or D19 keeps the saved values (qa-2-2).
  const h = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, uiLevel: null, pipelineCostLimitUsd: null },
    detect: { ...DETECT, checks: [...DETECT.checks, TEAM_CHECK] } });
  try {
    assert.equal(h.$('.sa-check tr[data-check="teamSetup"] .badge.team').textContent, 'Team');
    assert.equal(h.$('.sa-check tr[data-check="claude"] .badge.team'), null);          // only the teamSetup ok row
    await h.goTo('review');
    const work = h.$('.sa-review tr[data-group="work"]');
    assert.equal(work.querySelector('.badge.team').textContent, 'Team');
    assert.match(work.textContent, /Advanced interface · per run \$8/);
  } finally { h.close(); }
});

test('AC-5.4: blank means "not in settings.json": defaulted keys of a fresh home take the team values (webui-1)', async () => {
  // A fresh home: GET /api/settings fills in defaults, so uiLevel and networkWait are not null, but savedKeys is empty.
  const team = { ...TEAM_FILE, savedKeys: [], file: { ...TEAM_FILE.file,
    values: { work: { pipelineCostLimitUsd: 8, uiLevel: 'advanced', networkWait: { enabled: true, maxWaitMin: 60 } } },
    keys: ['work.pipelineCostLimitUsd', 'work.uiLevel', 'work.networkWait'] } };
  const h = await open({ entry: 'first', team, settings: { ...SETTINGS, pipelineCostLimitUsd: null, networkWait: { enabled: true, maxWaitMin: 240 } },
    routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202) } });
  try {
    await h.goTo('review');
    assert.match(h.$('.sa-review tr[data-group="work"]').textContent, /Advanced interface · per run \$8/);
    await h.click('.sa-next');
    const work = bodyOf(h.applies()[0]).work;
    assert.equal(work.uiLevel, 'advanced');
    assert.equal(work.pipelineCostLimitUsd, 8);
    assert.deepEqual(work.networkWait, { enabled: true, maxWaitMin: 60 });
  } finally { h.close(); }
  // A key the person saved keeps its value even when the team names it.
  const kept = await open({ entry: 'first', team: { ...team, savedKeys: ['uiLevel'] }, settings: { ...SETTINGS, pipelineCostLimitUsd: null } });
  try {
    await kept.goTo('review');
    assert.match(kept.$('.sa-review tr[data-group="work"]').textContent, /Simple interface · per run \$8/);
  } finally { kept.close(); }
});

test('AC-5.7: a partial team record merges over the saved one, so a matching record is no change (webui-3)', () => {
  const s = saved({ settings: { ...SETTINGS, sync: { beforeRun: true, remote: 'origin', refreshMinutes: 10, onDiverged: 'ask' } } });
  const team = { values: { work: { sync: { onDiverged: 'ask' } } }, keys: ['work.sync'], unmapped: [] };
  const same = initialAnswers({ saved: s, entry: 'team', team });
  assert.equal(buildApplyBody(s, same).work, undefined);
  assert.equal(nextGate('review', same, { saved: s, entry: 'team' }).finish, true);
  const diff = initialAnswers({ saved: s, entry: 'team', team: { ...team, values: { work: { sync: { onDiverged: 'rebase' } } } } });
  assert.deepEqual(buildApplyBody(s, diff).work, { sync: { beforeRun: true, remote: 'origin', refreshMinutes: 10, onDiverged: 'rebase' } });
});

test('the Check step: one table row per check, then one sub-row per engine under Engines', async () => {
  const engines = check('harnesses', 'warn', { label: 'Engines', line: '1 of 2 engines are ready.', facts: { engines: [
    { name: 'claude', label: 'Claude', ready: true, line: 'Ready.' },
    { name: 'goose', label: 'Goose', ready: false, line: 'Install the Goose CLI.' }] } });
  const h = await open({ entry: 'first', detect: { checks: [check('claude', 'ok'), engines, check('git', 'ok')] } });
  try {
    const rows = h.$$('.sa-check tbody tr');
    assert.deepEqual(rows.map((r) => r.dataset.check || `engine:${r.dataset.engine}`), ['claude', 'harnesses', 'engine:claude', 'engine:goose', 'git']);
    const goose = h.$('.sa-check tr.sa-check-sub[data-engine="goose"]');
    assert.equal(goose.querySelector('.sa-check-mark .badge.grey').textContent, 'No');
    assert.equal(goose.querySelector('.sa-check-name').textContent, 'Goose');
    assert.equal(goose.querySelector('.sa-check-line').textContent, 'Install the Goose CLI.');
    assert.equal(h.$('.sa-check tr[data-check="harnesses"] .sa-check-line').textContent, '1 of 2 engines are ready.');
  } finally { h.close(); }
});

test('the Check step: the Team setup row shows only with something to report', async () => {
  const none = { id: 'teamSetup', label: 'Team setup', state: 'no', line: 'No team setup file was found.' };
  let h = await open({ entry: 'rerun', detect: { checks: [...DETECT.checks, none] } });
  try { assert.equal(h.$('.sa-check tr[data-check="teamSetup"]'), null, 'no file and no policy home: no row'); } finally { h.close(); }
  const homes = [{ home: 'acme/gateway', hash: 'bbbb', unmapped: [], values: { work: { totalCostLimitUsd: 40 } }, keys: ['work.totalCostLimitUsd'] }];
  h = await open({ entry: 'rerun', team: { file: { found: false }, homes }, detect: { checks: [...DETECT.checks, none] } });
  try {
    const tr = h.$('.sa-check tr[data-check="teamSetup"]');
    assert.equal(tr.querySelector('.sa-check-mark .badge.green').textContent, 'OK');
    assert.equal(tr.querySelector('.sa-check-line').textContent, 'Your team policy recommends a setup (acme/gateway).');
    assert.equal(tr.querySelector('.badge.team').textContent, 'Team');
  } finally { h.close(); }
  h = await open({ entry: 'rerun', detect: { checks: [...DETECT.checks, TEAM_CHECK] } });
  try { assert.match(h.$('.sa-check tr[data-check="teamSetup"]').textContent, /Found a team setup/); } finally { h.close(); }
});

test('the Check step: a refused team file gets the amber Check badge and no Team chip', async () => {
  const warn = { ...TEAM_CHECK, state: 'warn', line: 'The team setup in ~/.worca-cc/team-setup.json was not used: A team setup never carries network settings: “networkProxy”. Remove it and try again.' };
  const h = await open({ entry: 'first', detect: { ...DETECT, checks: [...DETECT.checks, warn] } });
  try {
    const li = h.$('.sa-check tr[data-check="teamSetup"]');
    assert.equal(li.querySelector('.badge.amber').textContent, 'Check');
    assert.equal(li.querySelector('.badge.team'), null);
    assert.match(li.textContent, /“networkProxy”/);
  } finally { h.close(); }
});

test('AC-5.4: saved values win on a first start: the team fills only what is blank', async () => {
  const h = await open({ entry: 'first', team: TEAM_FILE, settings: { ...SETTINGS, pipelineCostLimitUsd: 3 } });
  try {
    await h.goTo('review');
    assert.match(h.$('.sa-review tr[data-group="work"]').textContent, /per run \$3/);
  } finally { h.close(); }
});

test('AC-5.7: entry team opens on Review, lists only changed rows and writes nothing before Apply', async () => {
  const team = { file: { found: false }, homes: [{ home: 'acme/gateway', hash: 'bbbb', unmapped: [], values: { work: { totalCostLimitUsd: 40 } }, keys: ['work.totalCostLimitUsd'] }] };
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gateway', team, routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: [] }, 202) } });
  try {
    const rows = h.$$('.sa-review tbody tr');
    assert.deepEqual(rows.map((r) => r.dataset.group), ['work']);
    assert.equal(rows[0].querySelector('.badge.amber').textContent, 'Changed');
    assert.equal(rows[0].querySelector('.badge.team').textContent, 'Team');
    assert.equal(h.next().textContent, 'Apply');
    assert.deepEqual(h.writes(), []);                 // no POST /api/settings, no POST /api/setup/apply
    await h.click('.sa-next');
    assert.deepEqual(h.writes().map((w) => w.url), ['/api/setup/apply']);
    assert.deepEqual(bodyOf(h.writes()[0]).work, { totalCostLimitUsd: 40 });
    assert.equal(bodyOf(h.writes()[0]).network, undefined);
  } finally { h.close(); }
});

test('AC-5.7: entry team with nothing differing says it already matches and offers an enabled Finish', async () => {
  const team = { file: { found: false }, homes: [{ home: 'acme/gateway', hash: 'cccc', unmapped: [], values: { work: { pipelineCostLimitUsd: 5 } }, keys: ['work.pipelineCostLimitUsd'] }] };
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gateway', team });
  try {
    assert.equal(h.$$('.sa-review tbody tr').length, 0);
    assert.equal(h.$('.sa-review-empty').textContent, "Your setup already matches your team's recommendation.");
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    await h.click('.sa-next');
    await h.click('.sa-continue');
    assert.deepEqual(h.closes, ['done']);
    assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

test('nextGate: team entry finishes when nothing differs, with its own line; rerun and fix finish with theirs', () => {
  const s = saved();
  const a = initialAnswers({ saved: s, entry: 'team' });
  assert.deepEqual(nextGate('review', a, { saved: s, entry: 'team' }), { ok: true, finish: true, reason: "Your setup already matches your team's recommendation." });
  for (const entry of ['rerun', 'fix']) assert.deepEqual(nextGate('review', a, { saved: s, entry }), { ok: true, finish: true, reason: NO_CHANGES_LINE }, entry);
});

test('an unmapped team role says none of your sources offer it on Models and on Review', async () => {
  const team = { ...TEAM_FILE, file: { ...TEAM_FILE.file, unmapped: [{ harness: 'claude', role: 'deep', upstream: 'claude-opus-5-5', line: 'None of your sources offer it.' }] } };
  // With the person's own Deep thinking model, the line says it is kept.
  const mine = await open({ entry: 'first', team, settings: { ...SETTINGS, modelRoles: { claude: { deep: { model: 'claude-sonnet-5-5' } } } } });
  try {
    for (const step of ['models', 'review']) {
      await mine.goTo(step);
      const li = mine.$('.sa-team-unmapped li');
      assert.equal(li.querySelector('.sa-row-main > div').textContent, 'Deep thinking · claude-opus-5-5', step);
      assert.equal(li.querySelector('.sa-row-line').textContent, 'None of your sources offer it. Your pick is kept.', step);
    }
  } finally { mine.close(); }
  // Without one, nothing is "kept" (ux-2-1).
  const none = await open({ entry: 'first', team });
  try {
    await none.goTo('models');
    assert.equal(none.$('.sa-team-unmapped li .sa-row-line').textContent, 'None of your sources offer it.');
  } finally { none.close(); }
});

test('entry team with a vanished home says so and offers an enabled Finish', async () => {
  const h = await open({ entry: 'team', step: 'review', teamHome: 'acme/gone', team: TEAM_NONE });
  try {
    assert.equal(h.$('.sa-review-empty').textContent, "Your team's setup is no longer available.");
    assert.equal(h.next().textContent, 'Finish'); assert.equal(h.next().disabled, false);
    await h.click('.sa-next');
    await h.click('.sa-continue');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.writes(), []);
  } finally { h.close(); }
});

test('teamNotice: once per hash, "has" for a new home and "updated" for a changed one', () => {
  const homes = [{ home: 'acme/gateway', hash: 'h2', keys: ['work.uiLevel'] }];
  assert.equal(teamNotice(homes, {}).label, 'Your team has a recommended setup');
  assert.equal(teamNotice(homes, { 'acme/gateway': 'h1' }).label, 'Your team updated the recommended setup');
  assert.equal(teamNotice(homes, { 'acme/gateway': 'h2' }), null);
  assert.equal(teamNotice([{ home: 'x', hash: 'h', keys: [] }], {}), null);
  // the ?homes=1 shape (policy keys) is enough
  assert.equal(teamNotice([{ home: 'acme/gateway', hash: 'h3', keys: ['setup.uiLevel'] }], { 'acme/gateway': 'h2' }).hash, 'h3');
});

test('AC-5.6: Share as team setup downloads the draft as team-setup.json; it is disabled while fetching', async () => {
  const held = deferred();
  const h = await open({ entry: 'rerun', routes: {
    '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202),
    '/api/setup/team/draft': () => held.promise,
  } });
  try {
    await applyLimit(h);
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
    await h.settle();
    const kids = [...h.$('.confirm-actions').children].map((b) => b.textContent);
    assert.deepEqual(kids, ['Share as team setup', 'Continue']);
    const clicks = []; h.window.HTMLAnchorElement.prototype.click = function () { clicks.push(this.download); };
    const revoked = [];
    h.window.URL.createObjectURL = () => 'blob:x'; h.window.URL.revokeObjectURL = (u) => { revoked.push(u); };
    await h.click('.sa-share');
    assert.equal(h.status().textContent, 'Preparing the team setup…');
    assert.equal(h.$('.sa-share').disabled, true);           // a double click cannot download twice
    held.resolve(reply({ doc: { schema: 1, fields: {} }, text: '{"schema":1}\n', warnings: [] }));
    await settle();
    assert.deepEqual(clicks, ['team-setup.json']);
    assert.equal(h.status().textContent, 'Saved team-setup.json. It has no network settings, model sources or keys.');
    assert.equal(h.$('.sa-share').disabled, false);
    assert.equal(h.window.document.activeElement, h.$('.sa-share'));      // focus survives the foot repaint (ux-2-2)
    assert.equal(h.status().getAttribute('role'), 'status');
    assert.equal(h.log.filter((r) => r.url === '/api/setup/team/draft').length, 1);
    assert.deepEqual(revoked, []);            // not at once: Firefox can cancel a download whose URL is revoked at once
    await new Promise((r) => setTimeout(r, 1100));
    assert.deepEqual(revoked, ['blob:x']);
  } finally { h.close(); }
});

test('Share: a failed draft shows the server error in the err class', async () => {
  const h = await open({ entry: 'rerun', routes: {
    '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202),
    '/api/setup/team/draft': reply({ error: 'Worca could not prepare the team setup. Try again.' }, 500),
  } });
  try {
    await applyLimit(h);
    h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
    await h.settle();
    await h.click('.sa-share');
    assert.equal(h.status().textContent, 'Worca could not prepare the team setup. Try again.');
    assert.ok(h.status().classList.contains('err'));
  } finally { h.close(); }
});

test('Models step: roles for Claude and every engine the check found ready, with the engine switch at every level', async () => {
  const engines = check('harnesses', 'warn', { label: 'Engines', line: '2 of 3 engines are ready.', facts: { engines: [
    { name: 'claude', label: 'Claude', ready: true, line: 'Ready.' },
    { name: 'copilot', label: 'Copilot', ready: true, line: 'Ready.' },
    { name: 'goose', label: 'Goose', ready: false, line: 'Install the Goose CLI.' }] } });
  const h = await open({ entry: 'rerun', detect: { checks: [check('claude', 'ok'), engines, check('git', 'ok')] } });
  try {
    await h.goTo('models');
    const sw = h.$('.sa-roles .engine-switch');
    assert.ok(sw, 'two engines: a switch');
    assert.equal(sw.dataset.minLevel, undefined, 'shown at every interface level, not Expert only');
    assert.deepEqual(h.$$('.sa-roles .engine-switch button').map((b) => b.dataset.engine), ['claude', 'copilot'], 'Goose is not ready: no roles step for it');
    assert.ok(h.$('.inherit-field[data-setting="models.copilot.roles.deep"]'), 'the Copilot roles are there to set');
    assert.equal(h.$('.inherit-field[data-setting="models.goose.roles.deep"]'), null);
  } finally { h.close(); }
});

test('a signed-out Claude: the first start never says the setup works, and Review names it', () => {
  const s0 = saved(); const a = initialAnswers({ saved: s0, entry: 'first' });
  a.access.claude = true;
  const line = (detect) => nextGate('review', a, { saved: s0, entry: 'first', detect }).reason;
  assert.equal(line({ checks: [{ id: 'claude', state: 'no' }] }), CLAUDE_MISSING_LINE);
  assert.equal(line({ checks: [{ id: 'claude', state: 'ok' }] }), 'Nothing to change: your current setup already works.');
  const row = diffRows(s0, a, { detect: { checks: [{ id: 'claude', state: 'no' }] } }).find((r) => r.group === 'access');
  assert.match(row.value, /Claude Code \(not signed in\)/);
});

test('networkAnswered: only a working direct connection, no proxy in the environment, none chosen', () => {
  const a = { network: { mode: 'direct' } };
  const d = (direct, proxyEnv) => ({ checks: [{ id: 'direct', state: direct }, { id: 'proxyEnv', state: proxyEnv }] });
  assert.equal(networkAnswered(a, d('ok', 'no')), true);
  assert.equal(networkAnswered(a, d('no', 'no')), false, 'direct failed: the proxy question is the point');
  assert.equal(networkAnswered(a, d('ok', 'ok')), false, 'a proxy is set here');
  assert.equal(networkAnswered({ network: { mode: 'proxy' } }, d('ok', 'no')), false);
  assert.equal(networkAnswered(a, null), false, 'no check, no answer');
});

test('#1450: empty Claude Code roles start on Worca\'s defaults, a saved role or "Let Claude Code decide" is kept, Review says so', () => {
  const ROLE_DEFAULTS = { claude: { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-sonnet-5-5' }, quick: { model: 'claude-haiku-5-5' } } };
  const s = saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-in' } });
  const first = initialAnswers({ saved: s, entry: 'first' });
  assert.deepEqual(first.models.modelRoles.claude, { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-sonnet-5-5' }, quick: { model: 'claude-haiku-5-5' } });
  assert.deepEqual(buildApplyBody(s, first).models.modelRoles.claude, first.models.modelRoles.claude, 'the defaults ride the apply body');
  const lines = diffRows(s, first).find((r) => r.group === 'models').lines;
  assert.deepEqual(lines.slice(0, 3).map((l) => [l.role, l.model, !!l.defaulted]), [
    ['Deep thinking', 'claude-opus-5-5', true], ['Everyday tasks', 'claude-sonnet-5-5', true], ['Quick jobs', 'claude-haiku-5-5', true]]);
  assert.match(diffRows(s, first).find((r) => r.group === 'models').value, /^Deep thinking · Worca’s default \(Opus 5\.5\)/);

  const mine = saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, modelRoles: { claude: { deep: { model: 'claude-haiku-5-5', effort: 'high' }, everyday: { cliDecides: true } } } } });
  const rerun = initialAnswers({ saved: mine, entry: 'rerun' });
  assert.deepEqual(rerun.models.modelRoles.claude.deep, { model: 'claude-haiku-5-5', effort: 'high' }, 'a saved role is never overwritten');
  assert.deepEqual(rerun.models.modelRoles.claude.everyday, { cliDecides: true });
  assert.deepEqual(rerun.models.modelRoles.claude.quick, { model: 'claude-haiku-5-5' }, 'only the empty one is filled');
  const rerunLines = diffRows(mine, rerun).find((r) => r.group === 'models').lines;
  assert.equal(rerunLines[1].fallback, 'Let Claude Code decide');

  const out = initialAnswers({ saved: saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-out' } }), entry: 'first' });
  assert.equal(out.models.modelRoles.claude, undefined, 'signed out: no Claude default is preselected');
});

// ── the ready screen ──
const READY = { missing: [] };
const NO_PROVIDER = { missing: ['provider'] };
const readyDeps = (result) => ({ finishSetup: async () => result });
const applyToReady = async (h) => {
  await h.goTo('work'); await h.type('work.pipelineCostLimitUsd', '7'); await h.goTo('review'); await h.click('.sa-next');
  h.handle.onFrame({ type: 'setup-apply', id: 'stp_1', done: true, ok: true });
  await h.settle();
};
const buttons = (h) => [...h.$('.confirm-actions').children].map((b) => b.textContent);
const levelCalls = (h) => h.log.filter((r) => String(r.url).includes('/api/worca-level'));

test('the ready screen: first run with a provider -> Start your first run to #new and no Share; no level request', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(READY), routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await applyToReady(h);
    assert.equal(h.title(), 'Worca is ready');
    assert.equal(h.$('.sa-level-hint'), null);
    assert.equal(h.$('.sa-ready-missing'), null);
    assert.deepEqual(buttons(h), ['Start your first run']);
    assert.equal(h.$('.sa-share'), null);
    await h.click('.sa-continue');
    assert.deepEqual(h.closes, ['done']); assert.deepEqual(h.closeInfos.at(-1), { applied: true, next: '#new', readyShown: true });
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

test('the ready screen: a re-run -> Continue with Share after an Apply, no #new', async () => {
  const h = await open({ entry: 'rerun', deps: readyDeps(READY), routes: { '/api/setup/apply': reply({ id: 'stp_1', steps: STEPS3 }, 202) } });
  try {
    await applyToReady(h);
    assert.deepEqual(buttons(h), ['Share as team setup', 'Continue']);
    await h.click('.sa-continue');
    assert.equal(h.closeInfos.at(-1).next, undefined);
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

test('the ready screen: a missing provider -> the sign-in line and Continue, even on a first run', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(NO_PROVIDER) });
  try {
    await h.goTo('review'); await h.click('.sa-next');
    assert.equal(h.$('.sa-ready-missing').textContent, 'Sign in to a model provider to start running.');
    assert.deepEqual(buttons(h), ['Continue']);
    await h.click('.sa-continue');
    assert.deepEqual(h.closeInfos.at(-1), { applied: false, next: undefined, readyShown: true });
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

test('finishSetup null -> plain ready screen', async () => {
  const h = await open({ entry: 'rerun', deps: readyDeps(null) });
  try {
    await h.goTo('review'); await h.click('.sa-next');
    assert.equal(h.title(), 'Worca is ready');
    assert.equal(h.$('.sa-ready-missing'), null);
    assert.deepEqual(buttons(h), ['Continue']);
  } finally { h.close(); }
});

test('Finish with nothing to apply also shows the ready screen', async () => {
  let calls = 0;
  const h = await open({ entry: 'first', deps: { finishSetup: async () => { calls++; return NO_PROVIDER; } } });
  try {
    await h.goTo('review');
    assert.equal(h.next().textContent, 'Finish');
    await h.click('.sa-next');
    assert.equal(calls, 1); assert.deepEqual(h.closes, []);
    assert.ok(h.$('.sa-ready-missing'));
    assert.equal(h.applies().length, 0);
  } finally { h.close(); }
});

test('Escape on the ready screen: closes as later, no #welcome-modal, nothing else opens (R-po-3)', async () => {
  const h = await open({ entry: 'first', deps: readyDeps(READY) });
  try {
    await h.goTo('review'); await h.click('.sa-next');
    pressEscape(h.window); await h.settle();
    assert.deepEqual(h.closes, ['later']); assert.equal(h.closeInfos.at(-1).readyShown, true);
    assert.equal(h.closeInfos.at(-1).next, undefined);
    assert.equal(h.doc.getElementById('welcome-modal'), null);
    assert.equal(h.doc.querySelector('.viewer-modal'), null);
    assert.equal(levelCalls(h).length, 0);
  } finally { h.close(); }
});

test('Escape while the ready screen is still being asked reports finishing, so the app skips the welcome (D-11)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const h = await open({ entry: 'first', deps: { finishSetup: () => gate } });
  try {
    await h.goTo('review'); await h.click('.sa-next');
    pressEscape(h.window); await h.settle();
    assert.deepEqual(h.closes, ['later']);
    assert.equal(h.closeInfos.at(-1).finishing, true);
    assert.equal(h.closeInfos.at(-1).readyShown, false);
  } finally { release({ missing: [] }); h.close(); }
});

const NOTE = 'The corporate proxy login on this instance is managed by the operator. Worca shows its status only.';
const PROXY_MANAGED = { ...PROXY_ON, sidecar: true, managed: true, managedNote: NOTE, upstream: 'proxy.acme.example:8080',
  login: { domain: 'ACME', user: 'svc-worca', label: 'ACME\\svc-worca' }, line: 'ready: via proxy.acme.example:8080 (NTLMv2) as ACME\\svc-worca.' };

test('Network with a login the operator manages: who is logged in and the state, no form, no Test needed', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: PROXY_MANAGED });
  try {
    const text = h.$('.sa-managed').textContent;
    assert.match(text, /managed by the operator/);
    assert.match(text, /Logged in as ACME\\svc-worca to proxy\.acme\.example:8080\./);
    assert.match(text, /ready: via proxy\.acme\.example:8080/);
    for (const f of ['network.networkProxy', 'network.login.domain', 'network.login.password']) assert.equal(h.field(f), undefined, f);
    assert.equal(h.$('.sa-test'), null);
    assert.equal(h.next().disabled, false, 'nothing to test: the operator owns the login');
    assert.equal(nextGate('network', { network: { mode: 'proxy' } }, { saved: { proxy: PROXY_MANAGED } }).ok, true);
  } finally { h.close(); }
});

test('Network with a managed login the proxy rejected: the line says the operator replaces the login file, not "log in again"', async () => {
  const { stateLine } = await import('../src/core/proxy-credentials.mjs');
  const line = stateLine({ state: 'needs-login', managed: true, login: { label: 'ACME\\svc-worca', rejected: { at: '2026-11-20T10:00:00.000Z' } } });
  const h = await open({ entry: 'fix', step: 'network', proxy: { ...PROXY_MANAGED, state: 'needs-login', line } });
  try {
    const text = h.$('.sa-managed').textContent;
    assert.match(text, /operator manages this login: they must replace the login file/);
    assert.doesNotMatch(text, /Log in again|worca proxy login/);
    assert.doesNotMatch(text, /Logged in as/, 'a rejected login is not shown as logged in');
  } finally { h.close(); }
});

// ── Where agents run (How you work; docs/choose-a-setup.md) ──
const DETECT_SANDBOXES = { checks: [...DETECT.checks, check('docker', 'ok'), check('e2b', 'no')] };
const POSTURE_NATIVE = { where: 'native', whereLabel: 'Native install', rows: [] };
const POSTURE_BOX = { where: 'hardened', whereLabel: 'Hardened box', rows: [
  { id: 'broker', label: 'Credential broker', status: 'on', value: 'On', tone: 'ok', detail: 'The broker holds the model key. Worca and its agents hold none.' },
  { id: 'network', label: 'Outbound network', status: 'unknown', value: 'Sidecar', tone: 'neutral', detail: 'Through the egress sidecar.' }] };

test('Where agents run: Local and the Docker sandbox the check found; a pick is the default execution environment', async () => {
  const h = await open({ entry: 'rerun', detect: DETECT_SANDBOXES, routes: { '/api/security/posture': reply(POSTURE_NATIVE) } });
  try {
    await h.goTo('work');
    const pick = h.$('.sa-where-pick');
    assert.deepEqual([...pick.querySelectorAll('button')].map((b) => b.dataset.value), ['local', 'docker'], 'no E2B: its check is no');
    assert.equal(pick.querySelector('[aria-pressed="true"]').dataset.value, 'local');
    assert.match(h.$('.sa-where-line').textContent, /not sandboxed/);
    const link = h.$('.sa-where-guide a');
    assert.equal(link.getAttribute('href'), 'https://github.com/worca-org/worca/blob/dev/docs/choose-a-setup.md');
    assert.equal(link.target, '_blank');
    await h.click(pick.querySelector('[data-value="docker"]'));
    assert.match(h.$('.sa-where-line').textContent, /own container/);
    await h.goTo('review');
    assert.match(h.$('.sa-review tr[data-group="work"]').textContent, /agents in Local sandbox \(Docker\)/);
    await h.click('.sa-next');
    assert.equal(h.applies()[0].body.work.execEnv, 'docker');
  } finally { h.close(); }
});

test('Where agents run: no sandbox found offers Local only and says how to get one; untouched, nothing is sent', async () => {
  const h = await open({ entry: 'rerun' });
  try {
    await h.goTo('work');
    assert.equal(h.$('.sa-where-pick'), null, 'one choice is a plain line, not a one-button control');
    assert.match(h.$('.sa-where-line').textContent, /^Local · Agents run on this machine/);
    assert.match(h.$('.sa-where-none').textContent, /Start Docker .* set an E2B key/);
    assert.equal(buildApplyBody(saved(), initialAnswers({ saved: saved(), entry: 'rerun' })).work, undefined);
  } finally { h.close(); }
});

test('Where agents run: a saved sandbox stays offered and Local clears it', async () => {
  const h = await open({ entry: 'rerun', settings: { ...SETTINGS, execEnv: 'e2b' } });
  try {
    await h.goTo('work');
    assert.equal(h.$('.sa-where-pick [aria-pressed="true"]').dataset.value, 'e2b');
    await h.click(h.$('.sa-where-pick [data-value="local"]'));
    await h.goTo('review'); await h.click('.sa-next');
    assert.equal(h.applies()[0].body.work.execEnv, null);
  } finally { h.close(); }
});

test('Where agents run in the hardened box: the posture instead of a choice', async () => {
  const h = await open({ entry: 'rerun', detect: DETECT_SANDBOXES, routes: { '/api/security/posture': reply(POSTURE_BOX) } });
  try {
    await h.goTo('work');
    assert.equal(h.$('.sa-where-pick'), null);
    const rows = h.$$('.sa-where-posture [data-posture]');
    assert.deepEqual(rows.map((r) => r.dataset.posture), ['broker', 'network']);
    assert.match(rows[0].textContent, /On.*Credential broker/);
    assert.equal(rows[0].querySelector('.badge').className, 'badge green posture-badge', 'the Security card\'s chip: green for a protection that is on');
    assert.equal(rows[1].querySelector('.badge').textContent, 'Sidecar');
    assert.equal(rows[1].querySelector('.badge').className, 'badge grey posture-badge');
    assert.match(h.$('.sa-where-posture').closest('.sa-section').textContent, /runs in the hardened box/);
    assert.ok(h.$('.sa-where-guide a'));
  } finally { h.close(); }
});

test('Network in a container: the password note names the sidecar, and More has no local proxy port', async () => {
  const h = await open({ entry: 'fix', step: 'network', proxy: { ...PROXY_ON, sidecar: true, managed: false } });
  try {
    assert.match(h.$('.sa-sidecar-note').textContent, /egress sidecar holds the login/);
    await h.click('.sa-more');
    assert.equal(h.field('network.networkProxy.fixedPort'), undefined);
    assert.ok(h.field('network.networkProxy.timeouts.connectMs'));
  } finally { h.close(); }
});
