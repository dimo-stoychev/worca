// test/ui-setup-guide-answers.test.mjs
// ui/public/setup-assistant/answers.mjs — the setup guide's pure answers module: the helpers moved from the old
// assistant (on the guide's step ids) and the ones the new steps need. No DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GUIDE_STEPS, stepId, TEST_PASS_MS, LOGIN_RETRY_STEPS, proxyKey, initialAnswers, rolePatch, diffRows, buildApplyBody, nextGate, networkAnswered,
  CLAUDE_MISSING_LINE, stepOfField, setupStepForSignIn, safeHttpUrl, teamNotice, askEngineOf, NO_CHANGES_LINE, TEAM_MATCHES_LINE,
  normalizeGheHost, copilotHostOf, copilotHostMove, GHE_HOST_LINE, COPILOT_MOVE_LINE,
  claudeMissing, runHarness, stepDiffers, resetStep, harnessCards, signInCommand, builtInModels, featuredModels, harnessModels, harnessModelCount,
  HARNESS_NAMES, harnessName, INSTALL_HINTS, installHint, welcomeFindings, picturesBody, TYPE_MODEL_ID, readyState, onlyRoleTestsFailed,
  syncImports, pendingCopilotModels, teamSwitch, modelsTab, namedImports, smartNamesOn, smartNamingLock,
} from '../ui/public/setup-assistant/answers.mjs';
import { normalizeGheHost as coreNormalizeGheHost, copilotBlockHost } from '../src/core/ghe-host.mjs';
import { checkRows } from './helpers/rows.mjs';

// ── fixtures ──
const SETTINGS = { uiLevel: 'simple', pipelineCostLimitUsd: 5, totalCostLimitUsd: null, costLimitResetPeriod: 'monthly',
  autoGeneratePrDescription: true, smartNaming: { suggestTitle: true, suggestBranch: true }, runEngine: null, modelRoles: {}, askEngine: null, askModels: {} };
const PROXY_OFF = { settings: { enabled: false }, login: null, state: 'off' };
const PROXY_ON = { settings: { enabled: true, upstream: 'http://proxy.acme.example:8080', auth: 'auto', noProxy: [] }, login: { domain: 'ACME', user: 'jdoe' }, state: 'ready' };
const PROVIDERS = { copilot: { connected: false, accountType: 'individual', login: null },
  openai: { configured: false, baseUrl: '' }, anthropic: { configured: false, baseUrl: '' }, broker: { enabled: false } };
const ON_TENANT = { connected: true, login: 'jdoe', accountType: 'ghe-com', enterpriseHost: 'acme.ghe.com', githubHost: 'acme.ghe.com' };
/** The providers answer with the credential broker on and its Copilot slot in `state` ('set' = signed in on the key page). */
const BROKER = (state, keyPage = 'https://keys.acme.example/') => ({ ...PROVIDERS, broker: { enabled: true, keyPage, providers: { copilot: { slot: 'cp', state } } } });
/** The /api/config rows as the server shapes them: built-ins carry custom false and their engine. */
const builtin = (id, label, engine = 'claude', extra = {}) => ({ id, label, engine, custom: false, ...extra });
const CATALOG = [builtin('claude-opus-5-5', 'Opus 5.5'), builtin('claude-sonnet-5-5', 'Sonnet 5.5'), builtin('claude-haiku-5-5', 'Haiku 5.5'),
  builtin('gpt-5.5', 'GPT-5.5', 'codex'), builtin('gpt-5.5-mini', 'GPT-5.5 mini', 'codex', { hidden: true })];
const check = (id, state, extra = {}) => ({ id, label: id, state, line: `${id} line`, ...extra });
const DETECT_PROXY = { checks: [check('claude', 'ok'), check('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), check('direct', 'no')] };
const saved = ({ settings = SETTINGS, proxy = PROXY_OFF, providers = PROVIDERS, catalog = CATALOG } = {}) => ({ settings, proxy, providers, catalog });
/** A detect answer: the claude row and the engines row, from `{ name: ready | 'missing' | 'signin' | 'cli' | 'broker' }`. */
const engineDetect = (engines, { claude = { state: 'ok', facts: { installed: true, auth: 'signed-in' } }, more = [] } = {}) => ({ checks: [
  check('claude', claude.state, { facts: claude.facts }),
  check('harnesses', 'warn', { facts: { engines: Object.entries(engines).map(([name, s]) => ({ name, label: name, ready: s === true,
    line: s === 'broker' ? 'Signed in on the key page, but the key is missing.' : 'x', ...(s === true ? {} : s === 'broker' ? { broker: true } : { cause: s }) })) } }),
  ...more,
] });
const SIGNED_OUT = { state: 'no', facts: { installed: true, auth: 'signed-out' } };

// ── ported from test/ui-setup-assistant.test.mjs :173 ──
test('pure helpers: proxyKey, initialAnswers, buildApplyBody, rolePatch, diffRows, nextGate, safeHttpUrl, small helpers', async () => {
  const n = { host: 'proxy.acme.example', port: '8080', auth: 'auto', noProxy: '' };
  await checkRows([
    { name: 'proxyKey: same values, same key; any one changed (the account too), another key', run: () => {
      assert.equal(proxyKey(n), proxyKey({ ...n }));
      for (const change of [{ host: 'p2.acme.example' }, { port: '8081' }, { auth: 'basic' }, { noProxy: '.corp' }, { domain: 'ACME' }, { user: 'jdoe' }]) assert.notEqual(proxyKey({ ...n, ...change }), proxyKey(n));
    } },
    { name: 'initialAnswers: a re-run keeps the saved proxy over detection; a first start fills a blank from HTTPS_PROXY; fix › models (and the old access) turns Copilot on', run: () => {
      const rerun = initialAnswers({ saved: saved({ proxy: PROXY_ON }), detect: { checks: [check('proxyEnv', 'ok', { facts: { host: 'other.example:3128' } })] }, entry: 'rerun' });
      assert.equal(rerun.network.host, 'proxy.acme.example');
      const first = initialAnswers({ saved: saved(), detect: DETECT_PROXY, entry: 'first' });
      assert.equal(first.network.mode, 'proxy'); assert.equal(first.network.host, 'proxy.acme.example'); assert.equal(first.network.port, '8080');
      assert.equal(first.found.proxy, 'proxy.acme.example:8080');
      assert.equal(initialAnswers({ saved: saved(), entry: 'fix', step: 'models' }).access.copilot, true);
      assert.equal(initialAnswers({ saved: saved(), entry: 'fix', step: 'access' }).access.copilot, true, 'the old id aliases');
      assert.equal(initialAnswers({ saved: saved(), entry: 'fix', step: 'roles' }).access.copilot, false);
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
    { name: 'diffRows: the cost-limit change marks exactly one row, Preferences; five rows in step order', run: () => {
      const s = saved(); const a = initialAnswers({ saved: s, entry: 'rerun' }); a.work.pipelineCostLimitUsd = 7;
      assert.deepEqual(diffRows(s, a).filter((r) => r.changed).map((r) => r.step), ['prefs']);
      assert.deepEqual(diffRows(s, a).map((r) => r.step), ['network', 'harness', 'models', 'roles', 'prefs']);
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
      assert.equal(diffRows(s, a).find((r) => r.step === 'models').changed, true);
      a.access.copilotAccount = 'business';
      assert.deepEqual(buildApplyBody(s, a).access.copilot, { importModels: ['gpt-6-sol'] }, 'the Plan control is hidden: accountType never rides');
      const stale = saved({ providers: BROKER('missing') }); const b = initialAnswers({ saved: stale, entry: 'rerun' });
      b.access.copilot = true; b.access.copilotConnected = true;
      assert.equal(buildApplyBody(stale, b).access, undefined, 'a stale connected answer against a saved missing sign-in sends no signIn');
    } },
    { name: 'nextGate(models): a connected Copilot passes with no consent step; the apply body never carries acknowledgeTerms', run: () => {
      const s = saved({ providers: { ...PROVIDERS, copilot: { ...PROVIDERS.copilot, connected: true } } });
      const a = initialAnswers({ saved: s, entry: 'rerun' });
      assert.equal(a.access.copilot, true); assert.equal('copilotAck' in a.access, false);
      assert.deepEqual(nextGate('models', a, { saved: s }), { ok: true, reason: '' });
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
      assert.equal(stepOfField('work.pipelineCostLimitUsd'), 'prefs');
      assert.equal(stepOfField('network.networkProxy'), 'network');
      assert.equal(stepOfField('nope'), 'review');
      assert.equal(setupStepForSignIn({ dataset: { provider: 'copilot' } }), 'models');
      assert.equal(setupStepForSignIn({ dataset: { provider: 'openai' } }), null);
      assert.deepEqual(GUIDE_STEPS.map((s) => [s.id, s.label]), [['welcome', 'Welcome'], ['network', 'Network'], ['harness', 'Harness'], ['models', 'Models'],
        ['roles', 'Roles'], ['prefs', 'Preferences'], ['review', 'Review']]);
      assert.equal(Object.isFrozen(GUIDE_STEPS), true);
      assert.deepEqual([...LOGIN_RETRY_STEPS], ['proxy-swap', 'proxy-login']);
    } },
  ]);
});

// ── GHE.com tenant (ported :284, :300, :325, :350) ──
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
  const tenant = (copilot = {}) => saved({ providers: { ...PROVIDERS, copilot: { ...ON_TENANT, ...copilot } } });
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

test('nextGate(models) with GHE.com: an empty or invalid host gives GHE_HOST_LINE before the sign-in gate; a moved connected account gives COPILOT_MOVE_LINE; a same-host plan change passes; broker on skips both', () => {
  const gate = (s, a) => nextGate('models', a, { saved: s });
  const fresh = saved(); const a = initialAnswers({ saved: fresh, entry: 'rerun' });
  a.access.copilot = true; a.access.copilotAccount = 'ghe-com';
  for (const host of ['', '   ', 'acme.ghe.com/x', 'ghe.com']) { a.access.copilotHost = host; assert.deepEqual(gate(fresh, a), { ok: false, reason: GHE_HOST_LINE }, JSON.stringify(host)); }
  a.access.copilotHost = ' https://Acme.ghe.com/ ';
  assert.deepEqual(gate(fresh, a), { ok: false, reason: 'Sign in to GitHub Copilot to continue' }, 'a valid host: the sign-in gate follows');
  a.access.copilot = false;
  assert.deepEqual(gate(fresh, a), { ok: true, reason: '' }, '"Pick at least one source" is gone: Built in is no switch');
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

// ── ported :2020, :2041, :2051 ──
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
  assert.deepEqual(nextGate('models', a, { saved: connected }), { ok: false, reason: COPILOT_MOVE_LINE });
  a.access.copilotHost = '';
  assert.deepEqual(nextGate('models', a, { saved: connected }), { ok: false, reason: GHE_HOST_LINE });
  const tenant = saved({ providers: { ...PROVIDERS, copilot: ON_TENANT } });
  const t = initialAnswers({ saved: tenant, entry: 'rerun' });
  assert.equal(t.access.copilotHost, 'acme.ghe.com');
  assert.deepEqual(nextGate('models', t, { saved: tenant }), { ok: true, reason: '' });
  t.access.copilotHost = 'other.ghe.com';
  assert.equal(buildApplyBody(tenant, t).access, undefined);
});

test('Models › Copilot: a saved GHE.com tenant is the account Apply keeps', () => {
  const s = saved({ providers: { ...PROVIDERS, copilot: ON_TENANT } });
  const a = initialAnswers({ saved: s, entry: 'rerun' });
  assert.equal(a.access.copilotAccount, 'ghe-com', 'the answer is the saved account type');
  assert.equal(buildApplyBody(s, a).access, undefined, 'nothing changed: no account change, so no sign-out of the tenant');
  a.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(s, a).access.copilot, { signIn: true, importModels: ['gpt-6-sol'] }, 'an import keeps the tenant: no accountType, so the server re-checks no host');
});

test('Models › Copilot: a tenant saved after the guide opened is never sent off its host, whatever plan the answers kept', () => {
  const individual = saved();
  const a = initialAnswers({ saved: individual, entry: 'rerun' });
  a.access.copilot = true;
  assert.equal(buildApplyBody(individual, a).access, undefined, 'a saved Individual account with its answer kept: no account change');
  const tenant = saved({ providers: { ...PROVIDERS, copilot: ON_TENANT } });
  assert.equal(a.access.copilotAccount, 'individual', 'the kept answer is still the old plan');
  assert.equal(buildApplyBody(tenant, a).access, undefined, 'the saved tenant is the account: nothing to move, nothing to sign out');
  a.access.importModels = ['gpt-6-sol'];
  assert.deepEqual(buildApplyBody(tenant, a).access.copilot, { signIn: true, importModels: ['gpt-6-sol'] }, 'an import rides on the tenant, never on the kept plan');
  const picked = initialAnswers({ saved: individual, entry: 'rerun' });
  picked.access.copilot = true; picked.access.copilotAccount = 'business';
  assert.deepEqual(buildApplyBody(individual, picked).access.copilot, { accountType: 'business', signIn: true });
});

// ── ported :2416, :2508, :2546 ──
test('AC-5.7: a partial team record merges over the saved one, so a matching record is no change (webui-3)', () => {
  const s = saved({ settings: { ...SETTINGS, sync: { beforeRun: true, remote: 'origin', refreshMinutes: 10, onDiverged: 'ask' } } });
  const team = { values: { work: { sync: { onDiverged: 'ask' } } }, keys: ['work.sync'], unmapped: [] };
  const same = initialAnswers({ saved: s, entry: 'team', team });
  assert.equal(buildApplyBody(s, same).work, undefined);
  assert.equal(nextGate('review', same, { saved: s, entry: 'team' }).finish, true);
  const diff = initialAnswers({ saved: s, entry: 'team', team: { ...team, values: { work: { sync: { onDiverged: 'rebase' } } } } });
  assert.deepEqual(buildApplyBody(s, diff).work, { sync: { beforeRun: true, remote: 'origin', refreshMinutes: 10, onDiverged: 'rebase' } });
});

test('nextGate: team entry finishes when nothing differs, with its own line; rerun and fix finish with theirs', () => {
  const s = saved();
  const a = initialAnswers({ saved: s, entry: 'team' });
  assert.deepEqual(nextGate('review', a, { saved: s, entry: 'team' }), { ok: true, finish: true, reason: TEAM_MATCHES_LINE });
  for (const entry of ['rerun', 'fix']) assert.deepEqual(nextGate('review', a, { saved: s, entry }), { ok: true, finish: true, reason: NO_CHANGES_LINE }, entry);
});

test('teamNotice: once per hash, "has" for a new home and "updated" for a changed one', () => {
  const homes = [{ home: 'acme/gateway', hash: 'h2', keys: ['work.uiLevel'] }];
  assert.equal(teamNotice(homes, {}).label, 'Your team has a recommended setup');
  assert.equal(teamNotice(homes, { 'acme/gateway': 'h1' }).label, 'Your team updated the recommended setup');
  assert.equal(teamNotice(homes, { 'acme/gateway': 'h2' }), null);
  assert.equal(teamNotice([{ home: 'x', hash: 'h', keys: [] }], {}), null);
  assert.equal(teamNotice([{ home: 'acme/gateway', hash: 'h3', keys: ['setup.uiLevel'] }], { 'acme/gateway': 'h2' }).hash, 'h3');
});

// ── ported :2620, :2630, :2640 ──
test('a signed-out Claude: the first start never says the setup works, and Review names it', () => {
  const s0 = saved(); const a = initialAnswers({ saved: s0, entry: 'first' });
  assert.deepEqual(a.harness.picked, ['claude']);
  const line = (detect) => nextGate('review', a, { saved: s0, entry: 'first', detect }).reason;
  assert.equal(line({ checks: [{ id: 'claude', state: 'no', facts: { installed: true } }] }), CLAUDE_MISSING_LINE);
  assert.equal(line({ checks: [{ id: 'claude', state: 'ok' }] }), 'Nothing to change: your current setup already works.');
  const row = diffRows(s0, a, { detect: { checks: [{ id: 'claude', state: 'no' }] } }).find((r) => r.step === 'models');
  assert.match(row.line, /^Built in \(not signed in\)/);
  const codexOnly = structuredClone(a); codexOnly.harness.picked = ['codex'];
  assert.match(diffRows(s0, codexOnly, { detect: { checks: [{ id: 'claude', state: 'no' }] } }).find((r) => r.step === 'models').line, /^Built in$/, 'Claude not picked: no sign-in note');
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
  const roles = diffRows(s, first).find((r) => r.step === 'roles');
  assert.deepEqual(roles.lines.slice(0, 3).map((l) => [l.role, l.model, !!l.defaulted]), [
    ['Deep thinking', 'claude-opus-5-5', true], ['Everyday tasks', 'claude-sonnet-5-5', true], ['Quick jobs', 'claude-haiku-5-5', true]]);
  assert.equal(roles.value, 'Worca’s picks');
  assert.equal(roles.line, 'Chat same as Everyday tasks, Pictures off');

  const mine = saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, modelRoles: { claude: { deep: { model: 'claude-haiku-5-5', effort: 'high' }, everyday: { cliDecides: true } } } } });
  const rerun = initialAnswers({ saved: mine, entry: 'rerun' });
  assert.deepEqual(rerun.models.modelRoles.claude.deep, { model: 'claude-haiku-5-5', effort: 'high' }, 'a saved role is never overwritten');
  assert.deepEqual(rerun.models.modelRoles.claude.everyday, { cliDecides: true });
  assert.deepEqual(rerun.models.modelRoles.claude.quick, { model: 'claude-haiku-5-5' }, 'only the empty one is filled');
  assert.equal(diffRows(mine, rerun).find((r) => r.step === 'roles').lines[1].fallback, 'Let Claude Code decide');

  const out = initialAnswers({ saved: saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS, claudeAuth: 'signed-out' } }), entry: 'first' });
  assert.equal(out.models.modelRoles.claude, undefined, 'signed out: no Claude default is preselected');
});

// ── new rows ──
test('stepId: the old ids alias to the new ones; unknown is welcome', () => {
  assert.deepEqual(['check', 'access', 'work'].map(stepId), ['welcome', 'models', 'prefs']);
  for (const s of [...GUIDE_STEPS.map((g) => g.id), 'apply', 'ready']) assert.equal(stepId(s), s);
  for (const s of ['nope', '', null, undefined, 3]) assert.equal(stepId(s), 'welcome', String(s));
});

test('stepOfField: work.runEngine goes to Harness, access to Models, models to Roles, work to Preferences', () => {
  assert.equal(stepOfField('work.runEngine'), 'harness');
  assert.equal(stepOfField('work.runEngineX'), 'prefs');
  assert.equal(stepOfField('access.openai.baseUrl'), 'models');
  assert.equal(stepOfField('models.modelRoles.claude.deep'), 'roles');
  assert.equal(stepOfField('work.execEnv'), 'prefs');
  assert.equal(stepOfField('network.login'), 'network');
  assert.equal(stepOfField(undefined), 'review');
});

test('harnessCards: ready, not ready (signin, cli, broker) and missing; a signed-out but installed Claude is pickable; a missing Claude is in missing; a saved run harness that is not ready stays in ready with notReady; Cursor\'s command and install text; no detect answer', () => {
  const d = engineDetect({ claude: 'signin', codex: true, copilot: 'signin', cursor: 'cli', gemini: 'broker', goose: 'missing', opencode: 'missing', qwen: 'missing' }, { claude: SIGNED_OUT });
  const c = harnessCards(d, { catalog: CATALOG });
  assert.deepEqual(c.ready.map((r) => [r.name, r.builtIn, r.signedIn]), [['claude', 3, false], ['codex', 1, true]], 'Claude installed but signed out is pickable');
  assert.equal(c.ready[1].label, 'OpenAI Codex');
  assert.deepEqual(c.notReady.map((r) => [r.name, r.line, r.command]), [
    ['copilot', 'Not signed in. GitHub Copilot CLI runs only on its own sign-in.', 'copilot login'],
    ['cursor', 'Installed, but it did not start when Worca checked it.', 'cursor-agent login'],
    ['gemini', 'Signed in on the key page, but the key is missing.', 'agy login'],
  ]);
  assert.deepEqual(c.missing.map((r) => [r.name, r.install]), [['goose', 'brew install block-goose-cli'], ['opencode', 'npm install -g @opencode/cli'], ['qwen', 'npm i -g @qwen-code/qwen-code']]);
  const gone = harnessCards(engineDetect({ claude: 'missing', cursor: 'missing' }, { claude: { state: 'no', facts: { installed: false, auth: null } } }));
  assert.deepEqual(gone.missing.slice(0, 2), [{ name: 'claude', label: 'Claude Code', install: 'npm install -g @anthropic-ai/claude-code' }, { name: 'codex', label: 'OpenAI Codex', install: 'npm install -g @openai/codex' }]);
  assert.deepEqual(gone.missing.find((r) => r.name === 'cursor'), { name: 'cursor', label: 'Cursor', install: null, text: 'Install the Cursor CLI (cursor-agent).' });
  assert.deepEqual(gone.ready, []);
  const noEngines = harnessCards({ checks: [check('claude', 'no', { facts: { installed: false, auth: null } })] });
  assert.equal(noEngines.missing[0].name, 'claude', 'the claude row alone says Claude is missing');
  const kept = harnessCards(d, { catalog: CATALOG, picked: ['copilot', 'goose'] });
  assert.deepEqual(kept.ready.map((r) => [r.name, !!r.notReady]), [['claude', false], ['codex', false], ['copilot', true], ['goose', true]]);
  assert.equal(kept.notReady.some((r) => r.name === 'copilot'), false, 'one card per harness');
  assert.equal(kept.missing.some((r) => r.name === 'goose'), false);
  assert.equal(signInCommand('cursor'), 'cursor-agent login'); assert.equal(signInCommand('codex'), 'codex login');
  const blind = harnessCards(null);
  assert.deepEqual(blind.ready.map((r) => r.name), ['claude']);
  assert.deepEqual(blind.notReady, []);
  assert.equal(blind.missing.length, 7);
  assert.deepEqual(HARNESS_NAMES, { copilot: 'GitHub Copilot CLI' });
  assert.equal(harnessName('copilot'), 'GitHub Copilot CLI'); assert.equal(harnessName('codex'), 'OpenAI Codex');
});

test('initialAnswers: harness.picked: the saved run harness even when not ready; Claude when pickable; else the first ready one; else empty; plus pickable harnesses with a role in saved.settings.modelRoles (a Codex that has only its #1450 defaults is not picked); no access.claude key', () => {
  const ready = engineDetect({ claude: true, codex: true, gemini: true });
  const DEFAULTS = { codex: { deep: { model: 'gpt-5.5' } }, claude: { deep: { model: 'claude-opus-5-5' } } };
  const plain = initialAnswers({ saved: saved({ settings: { ...SETTINGS, roleDefaults: DEFAULTS } }), detect: ready, entry: 'first' });
  assert.deepEqual(plain.harness.picked, ['claude'], 'Codex has only its #1450 defaults');
  assert.equal(plain.models.modelRoles.codex.deep.model, 'gpt-5.5', '#1450 filled the answers');
  assert.equal('claude' in plain.access, false);
  assert.deepEqual([plain.access.pickedImports, plain.access.openaiImportModels], [[], []]);
  const run = initialAnswers({ saved: saved({ settings: { ...SETTINGS, runEngine: 'copilot' } }), detect: ready, entry: 'rerun' });
  assert.deepEqual(run.harness.picked, ['copilot'], 'the saved run harness, though it is not ready');
  const roles = initialAnswers({ saved: saved({ settings: { ...SETTINGS, modelRoles: { codex: { quick: { cliDecides: true } }, gemini: { deep: { model: 'g' } }, goose: { deep: { model: 'x' } } } } }), detect: ready, entry: 'rerun' });
  assert.deepEqual(roles.harness.picked, ['claude', 'codex', 'gemini'], 'roles saved for pickable harnesses; never a missing one');
  const noClaude = engineDetect({ claude: 'missing', codex: 'signin', gemini: true }, { claude: { state: 'no', facts: { installed: false, auth: null } } });
  assert.deepEqual(initialAnswers({ saved: saved(), detect: noClaude, entry: 'first' }).harness.picked, ['gemini'], 'the first ready one');
  const nothing = engineDetect({ claude: 'missing' }, { claude: { state: 'no', facts: { installed: false, auth: null } } });
  assert.deepEqual(initialAnswers({ saved: saved(), detect: nothing, entry: 'first' }).harness.picked, []);
  const teamRun = initialAnswers({ saved: saved(), detect: ready, entry: 'first', team: { values: { work: { runEngine: 'codex' } }, keys: ['work.runEngine'] } });
  assert.deepEqual(teamRun.harness.picked, ['codex'], 'the run harness after the team fill');
  assert.equal(runHarness(teamRun), 'codex'); assert.equal(runHarness(plain), 'claude');
});

test('stepDiffers and resetStep: Harness puts back runEngine and the pick and leaves the other work keys; Preferences the reverse; an untouched guide differs on no step, with a ready Codex that has saved roles and with a missing Claude', () => {
  const detects = [engineDetect({ claude: true, codex: true }), engineDetect({ claude: 'missing', codex: true }, { claude: { state: 'no', facts: { installed: false, auth: null } } })];
  for (const detect of detects) {
    const s = saved({ settings: { ...SETTINGS, modelRoles: { codex: { deep: { model: 'gpt-5.5' } } } } });
    const base = initialAnswers({ saved: s, detect, entry: 'rerun' });
    const a = initialAnswers({ saved: s, detect, entry: 'rerun' });
    for (const g of GUIDE_STEPS) assert.equal(stepDiffers(g.id, s, a, base), false, `${g.id} untouched`);
  }
  const detect = detects[0]; const s = saved();
  const base = initialAnswers({ saved: s, detect, entry: 'rerun' });
  const a = initialAnswers({ saved: s, detect, entry: 'rerun' });
  a.work.runEngine = 'codex'; a.harness.picked = ['claude', 'codex']; a.work.uiLevel = 'expert';
  assert.equal(stepDiffers('harness', s, a, base), true); assert.equal(stepDiffers('prefs', s, a, base), true);
  const pickOnly = initialAnswers({ saved: s, detect, entry: 'rerun' }); pickOnly.harness.picked = ['claude', 'codex'];
  assert.equal(stepDiffers('harness', s, pickOnly, base), true, 'the pick alone differs');
  resetStep('harness', a, base);
  assert.equal(a.work.runEngine, null); assert.deepEqual(a.harness.picked, ['claude']); assert.equal(a.work.uiLevel, 'expert');
  assert.equal(stepDiffers('harness', s, a, base), false); assert.equal(stepDiffers('prefs', s, a, base), true);
  a.work.runEngine = 'codex'; a.harness.picked = ['codex'];
  resetStep('prefs', a, base);
  assert.equal(a.work.uiLevel, 'simple'); assert.equal(a.work.runEngine, 'codex'); assert.deepEqual(a.harness.picked, ['codex']);
  assert.notEqual(a.work, base.work, 'the reset copies');
  a.network.mode = 'proxy'; a.network.host = 'p.example';
  assert.equal(stepDiffers('network', s, a, base), true);
  resetStep('network', a, base); assert.equal(a.network.mode, 'direct');
  a.models.modelRoles.claude = { deep: { model: 'claude-opus-5-5' } };
  assert.equal(stepDiffers('roles', s, a, base), true);
  resetStep('roles', a, base); assert.deepEqual(a.models.modelRoles, {});
  a.access.openai = true; a.access.openaiUrl = 'http://x/v1';
  assert.equal(stepDiffers('models', s, a, base), true);
  resetStep('models', a, base); assert.equal(a.access.openai, false);
});

test('import lists: syncImports is the checklist picks plus the pending Copilot ids a role or Chat names; a Roles reset drops what only a role added and keeps the checklist; a Models reset keeps what a role names', () => {
  const list = [{ id: 'gpt-6-sol', catalogId: 'copilot-gpt-6-sol', name: 'GPT-6 Sol' }, { id: 'opus-x', catalogId: 'copilot-opus-x', name: 'Opus X' },
    { id: 'old', catalogId: 'copilot-old', name: 'Old', pickerEnabled: false }, { id: 'have', catalogId: 'copilot-have', name: 'Have', inCatalog: true },
    { id: 'dup-a', catalogId: 'copilot-dup-a', name: 'Dup' }, { id: 'dup-b', catalogId: 'copilot-dup-b', name: 'Dup' }];
  const pending = pendingCopilotModels(list);
  assert.deepEqual(pending.map((p) => [p.id, p.label]), [['copilot-gpt-6-sol', 'GPT-6 Sol (Copilot)'], ['copilot-opus-x', 'Opus X (Copilot)'],
    ['copilot-dup-a', 'Dup · dup-a (Copilot)'], ['copilot-dup-b', 'Dup · dup-b (Copilot)']]);
  const s = saved({ providers: { ...PROVIDERS, copilot: { ...PROVIDERS.copilot, connected: true } } });
  const base = initialAnswers({ saved: s, entry: 'rerun' });
  const a = initialAnswers({ saved: s, entry: 'rerun' });
  a.access.pickedImports = ['gpt-6-sol'];
  a.models.modelRoles.claude = { quick: { model: 'copilot-opus-x' } };
  a.models.askModel = { model: 'copilot-dup-b' };
  syncImports(a, pending);
  assert.deepEqual(a.access.importModels, ['gpt-6-sol', 'opus-x', 'dup-b']);
  assert.deepEqual(buildApplyBody(s, a).access.copilot.importModels, ['gpt-6-sol', 'opus-x', 'dup-b']);
  resetStep('roles', a, base, { pending });
  assert.deepEqual(a.access.importModels, ['gpt-6-sol'], 'the Roles reset drops what only a role added, the checklist stays');
  a.models.modelRoles.claude = { quick: { model: 'copilot-opus-x' } };
  a.access.openai = true; a.access.openaiUrl = 'http://127.0.0.1:11434/v1';
  a.access.openaiImportModels = ['llama3', 'qwen3'];
  a.models.modelRoles.claude.deep = { model: 'ollama-qwen3' };
  syncImports(a, pending);
  resetStep('models', a, base, { pending, openaiModels: [{ id: 'llama3', catalogId: 'ollama-llama3' }, { id: 'qwen3', catalogId: 'ollama-qwen3' }] });
  assert.deepEqual(a.access.pickedImports, []);
  assert.deepEqual(a.access.importModels, ['opus-x'], 'the Models reset keeps the Copilot model a role names');
  assert.deepEqual(a.access.openaiImportModels, ['qwen3'], 'and the OpenAI-compatible pick a role names');
  // Review cycle 2, issue 8: the kept pick keeps its source on, so Apply imports what the role names.
  assert.equal(a.access.openai, true, 'the OpenAI-compatible source stays on');
  assert.equal(a.access.openaiUrl, 'http://127.0.0.1:11434/v1');
  assert.deepEqual(buildApplyBody(s, a).access.openai, { baseUrl: 'http://127.0.0.1:11434/v1', importModels: ['qwen3'] });
  // A Copilot import a role names keeps Copilot on too, with no pending list (the ids imported now stand for it).
  const off = saved(); const offBase = initialAnswers({ saved: off, entry: 'rerun' });
  const cp = initialAnswers({ saved: off, entry: 'rerun' });
  cp.access.copilot = true; cp.access.importModels = ['opus-x']; cp.models.modelRoles.claude = { quick: { model: 'copilot-opus-x' } };
  resetStep('models', cp, offBase);
  assert.equal(cp.access.copilot, true); assert.deepEqual(cp.access.importModels, ['opus-x']);
  const plainReset = initialAnswers({ saved: off, entry: 'rerun' }); plainReset.access.openai = true; plainReset.access.openaiImportModels = ['llama3'];
  resetStep('models', plainReset, offBase);
  assert.equal(plainReset.access.openai, false, 'a pick no role names goes with its source');
  const fallback = initialAnswers({ saved: s, entry: 'rerun' });
  fallback.access.importModels = ['opus-x', 'gone']; fallback.models.modelRoles.claude = { deep: { model: 'copilot-opus-x' } };
  syncImports(fallback);
  assert.deepEqual(fallback.access.importModels, ['opus-x'], 'without a pending list the ids imported now stand for it');
  const many = Array.from({ length: 250 }, (_, i) => `m${i}`);
  const big = initialAnswers({ saved: s, entry: 'rerun' }); big.access.pickedImports = many; big.access.openaiImportModels = [...many, 'm1'];
  syncImports(big, []);
  assert.equal(big.access.pickedImports.length, 200); assert.equal(big.access.importModels.length, 200); assert.equal(big.access.openaiImportModels.length, 200);
  // At the cap the checklist picks give way: 199 picks and two role models import both role models (review minor).
  const edge = initialAnswers({ saved: s, entry: 'rerun' }); edge.access.pickedImports = many.slice(0, 199);
  edge.models.modelRoles.claude = { quick: { model: 'copilot-opus-x' } }; edge.models.askModel = { model: 'copilot-dup-b' };
  syncImports(edge, pending);
  assert.equal(edge.access.importModels.length, 200);
  assert.ok(edge.access.importModels.includes('opus-x') && edge.access.importModels.includes('dup-b'), 'no role model is cut');
  assert.deepEqual(edge.access.importModels.slice(0, 3), ['m0', 'm1', 'm2'], 'the picks keep their order');
});

// Review cycle 2, issue 2: what a provider's Close (or a Models reset) would drop that a role or Chat names.
test('namedImports: the Copilot and OpenAI-compatible imports a role or Chat names, by catalog id; Anthropic has none', () => {
  const a = initialAnswers({ saved: saved(), entry: 'rerun' });
  a.access.importModels = ['opus-x', 'gpt-6-sol']; a.access.openaiImportModels = ['llama3', 'qwen3'];
  a.models.modelRoles.claude = { deep: { model: 'copilot-opus-x' } }; a.models.askModel = { model: 'ollama-qwen3' };
  assert.deepEqual(namedImports(a, 'copilot'), ['opus-x']);
  assert.deepEqual(namedImports(a, 'openai', [{ id: 'qwen3', catalogId: 'ollama-qwen3' }]), ['qwen3']);
  assert.deepEqual(namedImports(a, 'openai'), [], 'without the endpoint rows a pick stands for its own id');
  assert.deepEqual(namedImports(a, 'anthropic'), []);
});

// Review cycle 2, issue 3: every Models gate for a card on Claude Code's tab brings that tab, not only Copilot's sign-in.
test('modelsTab: Claude Code\'s tab shows, unpicked, while a gate for one of its cards would block (Copilot sign-in, GHE.com host, host move, OpenAI address), or once kept while a card is open', () => {
  const s = saved();
  const codex = () => { const a = initialAnswers({ saved: s, entry: 'rerun' }); a.harness.picked = ['codex']; a.work.runEngine = 'codex'; return a; };
  const tabsOf = (a, opts = {}) => modelsTab(a, null, { saved: s, ...opts });
  assert.deepEqual(tabsOf(codex()), { tabs: ['codex'], tab: 'codex', added: false });
  const openai = codex(); openai.access.openai = true;
  assert.deepEqual(tabsOf(openai), { tabs: ['claude', 'codex'], tab: 'claude', added: true }, 'the OpenAI address gate');
  openai.access.openaiUrl = 'http://llm.local/v1';
  assert.deepEqual(tabsOf(openai).tabs, ['codex'], 'an address: no gate');
  assert.deepEqual(tabsOf(openai, { kept: true }).tabs, ['claude', 'codex'], 'kept while its card is open');
  openai.access.openai = false;
  assert.deepEqual(tabsOf(openai, { kept: true }).tabs, ['codex'], 'no card open: kept means nothing');
  const host = codex(); Object.assign(host.access, { copilot: true, copilotConnected: true, copilotAccount: 'ghe-com', copilotHost: '' });
  assert.deepEqual(tabsOf(host).tabs, ['claude', 'codex'], 'the GHE.com host gate');
  const moving = codex(); Object.assign(moving.access, { copilot: true, copilotConnected: true, copilotAccount: 'ghe-com', copilotHost: 'acme.ghe.com' });
  assert.deepEqual(tabsOf(moving).tabs, ['claude', 'codex'], 'a host move asks');
  const signedIn = codex(); Object.assign(signedIn.access, { copilot: true, copilotConnected: true });
  assert.deepEqual(tabsOf(signedIn).tabs, ['codex'], 'a signed-in Copilot on github.com: no gate');
  assert.deepEqual(tabsOf(signedIn, { copilotAsked: true }).tabs, ['claude', 'codex'], 'asked for by a fix-it link');
  const both = codex(); both.harness.picked = ['claude', 'codex']; both.access.openai = true;
  assert.deepEqual(modelsTab(both, 'codex', { saved: s }), { tabs: ['claude', 'codex'], tab: 'codex', added: false }, 'a picked Claude Code is not added');
});

test('teamSwitch: Undo puts each team-filled key back to its no-team value (a Claude role to Worca\'s default) and keeps a key edited since; Use it puts the team values back; found.team and found.defaults follow', () => {
  const ROLE_DEFAULTS = { claude: { deep: { model: 'claude-opus-5-5' }, quick: { model: 'claude-haiku-5-5' } } };
  const s = saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS } });
  const team = { values: { models: { modelRoles: { claude: { deep: { model: 'claude-sonnet-5-5' } } } }, work: { uiLevel: 'expert', pipelineCostLimitUsd: 9 } }, keys: [] };
  const detect = engineDetect({ claude: true });
  const on = initialAnswers({ saved: s, detect, entry: 'first', team, savedKeys: [] });
  const off = initialAnswers({ saved: s, detect, entry: 'first' });
  assert.deepEqual(on.found.team, ['models.modelRoles.claude.deep', 'work.uiLevel', 'work.pipelineCostLimitUsd']);
  const a = initialAnswers({ saved: s, detect, entry: 'first', team, savedKeys: [] });
  a.work.pipelineCostLimitUsd = 3;   // edited since
  teamSwitch(a, on, off, false);
  assert.deepEqual(a.models.modelRoles.claude.deep, { model: 'claude-opus-5-5' }, 'a Claude role goes back to Worca\'s default');
  assert.equal(a.work.uiLevel, 'simple');
  assert.equal(a.work.pipelineCostLimitUsd, 3, 'a key edited since is kept');
  assert.deepEqual(a.found.team, []);
  assert.deepEqual(a.found.defaults, off.found.defaults);
  assert.ok(a.found.defaults.includes('models.modelRoles.claude.deep'));
  teamSwitch(a, on, off, true);
  assert.deepEqual(a.models.modelRoles.claude.deep, { model: 'claude-sonnet-5-5' });
  assert.equal(a.work.uiLevel, 'expert'); assert.equal(a.work.pipelineCostLimitUsd, 3);
  assert.deepEqual(a.found.team, on.found.team); assert.deepEqual(a.found.defaults, on.found.defaults);
  assert.notEqual(a.models.modelRoles.claude.deep, on.models.modelRoles.claude.deep, 'a copy, not the set\'s object');
  // The harness pick follows Undo and Use it while it is untouched (review M5): a team that sets runEngine codex.
  const ready = engineDetect({ claude: true, codex: true });
  const runTeam = { values: { work: { runEngine: 'codex' } }, keys: [] };
  const on2 = initialAnswers({ saved: s, detect: ready, entry: 'first', team: runTeam, savedKeys: [] });
  const off2 = initialAnswers({ saved: s, detect: ready, entry: 'first' });
  assert.deepEqual([on2.harness.picked, off2.harness.picked], [['codex'], ['claude']]);
  const b = initialAnswers({ saved: s, detect: ready, entry: 'first', team: runTeam, savedKeys: [] });
  teamSwitch(b, on2, off2, false);
  assert.equal(b.work.runEngine, off2.work.runEngine);
  assert.deepEqual(b.harness.picked, ['claude'], 'Undo puts the pick back with runEngine');
  teamSwitch(b, on2, off2, true);
  assert.equal(b.work.runEngine, 'codex');
  assert.deepEqual(b.harness.picked, ['codex'], 'Use it brings the team pick back');
  b.harness.picked = ['codex', 'claude'];   // edited since
  teamSwitch(b, on2, off2, false);
  assert.deepEqual(b.harness.picked, ['codex', 'claude'], 'an edited pick is kept');
  assert.notEqual(b.harness.picked, off2.harness.picked);
});

test('claudeMissing: Claude picked with no models gives CLAUDE_MISSING_LINE on a first-start Review; a connected provider or an unpicked Claude does not', () => {
  const s = saved();
  const detect = engineDetect({ claude: 'signin', codex: true }, { claude: SIGNED_OUT });
  const a = initialAnswers({ saved: s, detect, entry: 'first' });
  assert.deepEqual(a.harness.picked, ['claude']);
  assert.equal(claudeMissing(a, { saved: s, detect }), true);
  assert.equal(nextGate('review', a, { saved: s, detect, entry: 'first' }).reason, CLAUDE_MISSING_LINE);
  const withKey = { checks: [...detect.checks, check('apiKey', 'ok')] };
  assert.equal(claudeMissing(a, { saved: s, detect: withKey }), false, 'an API key makes the built-ins usable');
  const custom = saved({ catalog: [...CATALOG, { id: 'gw-opus', label: 'Gateway Opus', custom: 'global', engine: 'claude' }] });
  assert.equal(claudeMissing(a, { saved: custom, detect }), false, 'a provider model counts');
  const codexOnly = structuredClone(a); codexOnly.harness.picked = ['codex'];
  assert.equal(claudeMissing(codexOnly, { saved: s, detect }), false, 'Claude not picked');
});

test('diffRows: Team per row: runEngine marks Harness only, another work key marks Preferences only', () => {
  const s = saved();
  const rows = (team) => diffRows(s, initialAnswers({ saved: s, entry: 'first', team, savedKeys: [] })).filter((r) => r.team).map((r) => r.step);
  assert.deepEqual(rows({ values: { work: { runEngine: 'codex' } } }), ['harness']);
  assert.deepEqual(rows({ values: { work: { uiLevel: 'expert' } } }), ['prefs']);
  assert.deepEqual(rows({ values: { models: { modelRoles: { claude: { deep: { model: 'claude-opus-5-5' } } } } } }), ['roles']);
  const a = initialAnswers({ saved: s, entry: 'rerun' }); a.work.runEngine = 'codex';
  assert.deepEqual(diffRows(s, a).filter((r) => r.changed).map((r) => r.step), ['harness'], 'runEngine changes Harness only');
});

test('featuredModels: the role defaults first, no repeats, filled from the catalog; empty for an empty catalog', () => {
  const cat = [builtin('a', 'A'), builtin('b', 'B'), builtin('c', 'C'), builtin('d', 'D'), builtin('x', 'X', 'codex')];
  assert.deepEqual(featuredModels(cat, 'claude', { claude: { deep: { model: 'd' }, everyday: { model: 'd' }, quick: { model: 'b' } } }).map((m) => m.id), ['d', 'b', 'a']);
  assert.deepEqual(featuredModels(cat, 'claude', null).map((m) => m.id), ['a', 'b', 'c']);
  assert.deepEqual(featuredModels(cat, 'codex', {}).map((m) => m.id), ['x']);
  assert.deepEqual(featuredModels(cat, 'claude', { claude: { deep: { model: 'nope' } } }).map((m) => m.id), ['a', 'b', 'c'], 'an unknown default is skipped');
  assert.deepEqual(featuredModels([], 'claude', { claude: { deep: { model: 'a' } } }), []);
});

test('picturesBody: an unchanged masked key is left out; an empty price is \'\'; a number is a number; Type a model id with nothing typed sends \'\'', () => {
  const savedRow = { keyMasked: 'sk-…abcd', keyRef: null };
  assert.deepEqual(picturesBody({ service: 'openai', model: 'gpt-image-2', apiKey: 'sk-…abcd', price: '', baseUrl: ' https://api.openai.com/v1 ' }, savedRow),
    { service: 'openai', model: 'gpt-image-2', price: '', baseUrl: 'https://api.openai.com/v1' });
  assert.deepEqual(picturesBody({ apiKey: ' sk-new ', price: '0.04' }, savedRow), { apiKey: 'sk-new', price: 0.04 });
  assert.deepEqual(picturesBody({ price: 'cheap' }, savedRow), { price: 'cheap' });
  assert.deepEqual(picturesBody({ model: TYPE_MODEL_ID }, savedRow), { model: '' });
  assert.deepEqual(picturesBody({ apiKey: '' }, savedRow), { apiKey: '' }, 'a cleared key rides as empty');
  assert.deepEqual(picturesBody({ apiKey: '${IMG_KEY}' }, { keyRef: '${IMG_KEY}' }), {}, 'an unchanged reference is left out');
});

test('builtInModels and harnessModels: built-ins only when usable; a custom row counts for every harness it runs on, with its bridged source; Copilot and OpenAI picks count for Claude only', () => {
  assert.deepEqual(builtInModels(CATALOG, 'codex').map((m) => m.id), ['gpt-5.5']);
  assert.deepEqual(builtInModels(CATALOG, 'codex', { hidden: true }).map((m) => m.id), ['gpt-5.5', 'gpt-5.5-mini']);
  assert.deepEqual(builtInModels([{ id: 'no-engine', custom: false }], 'claude').map((m) => m.id), ['no-engine'], 'no engine is Claude');
  const cat = [...CATALOG,
    { id: 'cp-opus', label: 'Opus (Copilot)', custom: 'global', engine: 'claude', bridged: 'copilot', harnesses: ['claude', 'codex'] },
    { id: 'gw', label: 'Gateway', custom: 'global', engine: 'claude' }];
  const s = saved({ catalog: cat });
  const out = engineDetect({ claude: 'signin', codex: 'signin' }, { claude: SIGNED_OUT });
  const a = initialAnswers({ saved: s, detect: out, entry: 'first' });
  assert.deepEqual(harnessModels('claude', a, { saved: s, detect: out }).map((m) => [m.id, m.source]), [['cp-opus', 'copilot'], ['gw', 'other']], 'signed out: no built-ins');
  assert.deepEqual(harnessModels('codex', a, { saved: s, detect: out }).map((m) => [m.id, m.source]), [['cp-opus', 'copilot']], 'the row runs on Codex too');
  const signedIn = engineDetect({ claude: true, codex: true });
  assert.equal(harnessModelCount('claude', a, { saved: s, detect: signedIn }), 5);
  assert.equal(harnessModelCount('codex', a, { saved: s, detect: signedIn }), 2);
  assert.equal(harnessModelCount('codex', a, { saved: s, detect: signedIn }, { hidden: true }), 3);
  const anth = structuredClone(a); anth.access.anthropic = true; anth.access.anthropicUrl = 'https://llm.acme.example';
  assert.equal(harnessModelCount('claude', anth, { saved: s, detect: out }), 5, 'an Anthropic-compatible provider runs the built-ins');
  anth.access.anthropicUrl = ' ';
  assert.equal(harnessModelCount('claude', anth, { saved: s, detect: out }), 2, 'not without an address');
  const picks = structuredClone(a);
  picks.access.copilot = true; picks.access.importModels = ['gpt-6-sol'];
  picks.access.openai = true; picks.access.openaiImportModels = ['qwen3'];
  const ctx = { saved: s, detect: out, copilotModels: [{ id: 'gpt-6-sol', catalogId: 'copilot-gpt-6-sol', name: 'GPT-6 Sol' }], openaiModels: [{ id: 'qwen3', catalogId: 'ollama-qwen3', name: 'Qwen 3' }] };
  assert.deepEqual(harnessModels('claude', picks, ctx).slice(2), [
    { id: 'copilot-gpt-6-sol', label: 'GPT-6 Sol (Copilot)', source: 'copilot', pending: true },
    { id: 'ollama-qwen3', label: 'Qwen 3', source: 'openai', pending: true }]);
  assert.equal(harnessModelCount('codex', picks, ctx), 1, 'the picks count for Claude only');
  picks.access.copilot = false; picks.access.openai = false;
  assert.equal(harnessModelCount('claude', picks, ctx), 2, 'a source switched off imports nothing');
});

test('nextGate(harness) and nextGate(models): the per-harness line in GUIDE order; ungated harnesses never block; a ready Codex with hidden built-ins does not block', () => {
  const s = saved();
  const a = initialAnswers({ saved: s, entry: 'rerun' });
  a.harness.picked = [];
  assert.deepEqual(nextGate('harness', a, { saved: s }), { ok: false, reason: 'Pick a harness to go on' });
  a.harness.picked = ['claude'];
  assert.deepEqual(nextGate('harness', a, { saved: s }), { ok: true, reason: '' });
  const out = engineDetect({ claude: 'signin', codex: 'signin', copilot: 'signin', gemini: 'signin' }, { claude: SIGNED_OUT });
  a.harness.picked = ['gemini', 'copilot', 'codex', 'claude'];
  const gate = (answers, detect = out, sv = s) => nextGate('models', answers, { saved: sv, detect }).reason;
  assert.equal(gate(a), 'Claude Code has no models yet. Connect a provider or sign in.');
  a.harness.picked = ['gemini', 'copilot', 'codex'];
  assert.equal(gate(a), 'OpenAI Codex has no models yet. Connect a provider or sign in.');
  a.harness.picked = ['gemini', 'copilot'];
  assert.equal(gate(a), 'GitHub Copilot CLI has no models yet. Connect a provider or sign in.');
  a.harness.picked = ['gemini'];
  assert.equal(gate(a), '', 'ungated harnesses never block');
  const hiddenOnly = saved({ catalog: [builtin('gpt-hidden', 'Hidden', 'codex', { hidden: true })] });
  a.harness.picked = ['codex'];
  assert.equal(gate(a, engineDetect({ codex: true }), hiddenOnly), '', 'hidden built-ins count for a ready Codex');
  a.harness.picked = ['claude'];
  assert.equal(gate(a, engineDetect({ claude: true }), saved({ catalog: [builtin('claude-x', 'X', 'claude', { hidden: true })] })), 'Claude Code has no models yet. Connect a provider or sign in.', 'hidden Claude built-ins do not');
  a.access.anthropic = true; a.access.anthropicUrl = 'https://llm.acme.example';
  assert.equal(gate(a), '', 'a connected provider is enough');
});

test('buildApplyBody: OpenAI-compatible picks ride access.openai.importModels; harness never rides; runEngine rides in work', () => {
  const s = saved({ providers: { ...PROVIDERS, openai: { configured: true, baseUrl: 'http://127.0.0.1:11434/v1' } } });
  const a = initialAnswers({ saved: s, entry: 'rerun' });
  assert.deepEqual(buildApplyBody(s, a), {});
  a.access.openaiImportModels = ['llama3', 'qwen3'];
  a.access.pickedImports = ['nope'];
  a.harness.picked = ['claude', 'codex'];
  assert.deepEqual(buildApplyBody(s, a), { access: { openai: { importModels: ['llama3', 'qwen3'] } } });
  a.access.openaiKey = 'sk-x';
  assert.deepEqual(buildApplyBody(s, a).access.openai, { apiKey: 'sk-x', importModels: ['llama3', 'qwen3'] }, 'a typed key rides in the same body');
  a.access.openai = false;
  assert.equal(buildApplyBody(s, a).access, undefined, 'OpenAI-compatible off sends no import');
  a.work.runEngine = 'codex';
  assert.deepEqual(buildApplyBody(s, a), { work: { runEngine: 'codex' } });
  assert.equal(JSON.stringify(buildApplyBody(s, a)).includes('picked'), false);
});

test('diffRows: the five values and lines', () => {
  const ROLE_DEFAULTS = { claude: { deep: { model: 'claude-opus-5-5' } } };
  const s = saved({ settings: { ...SETTINGS, roleDefaults: ROLE_DEFAULTS }, providers: { ...PROVIDERS, images: { configured: true } } });
  const detect = engineDetect({ claude: true, codex: true });
  const a = initialAnswers({ saved: s, detect, entry: 'first' });
  a.models.modelRoles.claude.everyday = { cliDecides: true };
  a.models.modelRoles.claude.quick = { model: 'copilot-gpt-6-sol' };
  a.access.copilot = true; a.access.copilotConnected = true; a.access.importModels = ['gpt-6-sol'];
  a.access.copilotAccount = 'ghe-com'; a.access.copilotHost = 'acme.ghe.com';
  a.access.openai = true; a.access.vault = 'move';
  const copilotModels = [{ id: 'gpt-6-sol', catalogId: 'copilot-gpt-6-sol', name: 'GPT-6 Sol' }];
  const rows = diffRows(s, a, { detect, copilotModels });
  const by = Object.fromEntries(rows.map((r) => [r.step, r]));
  assert.deepEqual(rows.map((r) => [r.step, r.group, r.label]), [['network', 'network', 'Network'], ['harness', 'work', 'Harness'], ['models', 'access', 'Models'],
    ['roles', 'models', 'Roles'], ['prefs', 'work', 'Preferences']]);
  assert.equal(by.network.value, 'Direct');
  assert.equal(by.harness.value, 'Claude Code');
  assert.equal(by.models.value, '4 models in Claude Code');
  assert.equal(by.models.line, 'Built in, GitHub Copilot (acme.ghe.com), OpenAI-compatible · keys move into the vault');
  assert.equal(by.roles.value, 'Chosen for each job');
  assert.equal(by.roles.line, 'Deep thinking Opus 5.5, Everyday tasks Let Claude Code decide, Quick jobs GPT-6 Sol (Copilot) · Chat same as Everyday tasks, Pictures on');
  assert.equal(by.prefs.value, 'Simple interface, $5 per run');
  assert.equal(by.prefs.line, 'Agents run in Local, PR descriptions on, run names off');

  a.network = { ...a.network, mode: 'proxy', host: 'proxy.acme.example', port: '' };
  a.harness.picked = ['claude', 'codex']; a.work.runEngine = 'codex';
  a.models.modelRoles.codex = {}; a.models.askModel = { model: 'claude-haiku-5-5' };
  Object.assign(a.work, { uiLevel: 'expert', totalCostLimitUsd: 50, costLimitResetPeriod: 'weekly', execEnv: 'docker', autoGeneratePrDescription: false,
    smartNaming: { suggestTitle: true, suggestBranch: false } });
  const again = Object.fromEntries(diffRows(saved({ settings: s.settings }), a, { detect }).map((r) => [r.step, r]));
  assert.equal(again.network.value, 'Corporate proxy, proxy.acme.example:8080');
  assert.equal(again.harness.value, '2 in use, runs start on OpenAI Codex');
  assert.equal(again.models.value, '1 model in OpenAI Codex');
  assert.equal(again.roles.value, 'Codex decides');
  assert.match(again.roles.line, /Chat Haiku 5\.5, Pictures off$/);
  assert.equal(again.prefs.value, 'Expert interface, $5 per run, $50 weekly');
  assert.equal(again.prefs.line, 'Agents run in Local sandbox (Docker), PR descriptions off, run names off');
  a.work.execEnv = 'e2b'; a.work.totalCostLimitUsd = 10; a.work.costLimitResetPeriod = 'monthly';
  const third = Object.fromEntries(diffRows(s, a, { detect }).map((r) => [r.step, r]));
  assert.match(third.prefs.value, /\$10 monthly$/);
  assert.match(third.prefs.line, /^Agents run in E2B sandbox/);
});

test('welcomeFindings: the found items, the timed-out item, each needs-a-look card with its platform command; null detect is failed', () => {
  assert.deepEqual(welcomeFindings(null), { failed: true, found: [], look: [] });
  const d = engineDetect({ claude: 'signin', codex: true, copilot: 'missing' }, { claude: SIGNED_OUT, more: [
    check('ollama', 'ok', { facts: { models: 3 } }), check('git', 'ok'), check('gh', 'ok', { facts: { installed: true, signedIn: true } }),
    check('docker', 'ok', { facts: { state: 'up' } }), check('e2b', 'ok', { facts: { configured: true } }), check('apiKey', 'ok'),
    check('proxyEnv', 'ok', { facts: { host: 'proxy.acme.example:8080' } }), check('direct', 'no'),
    { id: 'teamSetup', label: 'Team setup', state: 'warn', line: 'Couldn’t check this in time.', timedOut: true },
  ] });
  d.platform = 'darwin';
  const f = welcomeFindings(d);
  assert.equal(f.failed, false);
  assert.deepEqual(f.found.map((x) => `${x.group}:${x.text}`), ['harness:Claude Code not signed in', 'harness:OpenAI Codex', 'provider:Ollama', 'provider:Anthropic API key',
    'tool:Git', 'tool:GitHub', 'tool:Docker', 'tool:E2B key', 'tool:Proxy proxy.acme.example:8080', 'tool:Team setup couldn’t check in time']);
  assert.equal(f.found[0].title, 'claude line'); assert.equal(f.found[2].title, 'ollama line', 'Ollama shows no count; its title keeps the line');
  assert.deepEqual(f.look, [], 'a proxy in the environment answers the failed direct route');

  const look = (checks, platform) => welcomeFindings({ checks, platform }).look;
  assert.deepEqual(look([check('direct', 'no'), check('proxyEnv', 'no')]), [{ key: 'direct', title: 'No direct connection',
    body: 'api.anthropic.com can’t be reached directly. On a company network this usually means a proxy is needed.', command: null, action: 'network', optional: false }]);
  assert.deepEqual(look([{ id: 'teamSetup', state: 'warn', line: 'The team setup in /home/me/.worca-cc/team-setup.json was not used: “setup.uiLevel” must be simple.', facts: { path: '/home/me/.worca-cc/team-setup.json' } }]),
    [{ key: 'teamSetup', title: 'Team setup was not used', body: '“setup.uiLevel” must be simple.', command: '/home/me/.worca-cc/team-setup.json', action: 'recheck', optional: false }]);
  assert.deepEqual(look([check('gh', 'no', { facts: { installed: false, signedIn: false } })], 'darwin'), [{ key: 'gh', title: 'GitHub CLI is not installed',
    body: 'Pull requests on GitHub need it. Everything else works without it.', command: 'brew install gh', action: 'recheck', optional: false }]);
  assert.equal(look([check('gh', 'no', { facts: { installed: false, signedIn: false } })], 'win32')[0].command, 'winget install --id GitHub.cli');
  assert.equal(look([check('gh', 'no', { facts: { installed: false, signedIn: false } })], 'linux')[0].command, null);
  assert.deepEqual(look([check('gh', 'warn', { facts: { installed: true, signedIn: false } })]), [{ key: 'gh', title: 'GitHub CLI is not signed in',
    body: 'Sign in once in a terminal, then check again. Pull requests on GitHub need it.', command: 'gh auth login', action: 'recheck', optional: false }]);
  assert.deepEqual(look([check('gh', 'warn', { timedOut: true })]), [], 'a gh row that timed out is no card');
  assert.deepEqual(look([check('git', 'no')], 'win32'), [{ key: 'git', title: 'Git is not installed', body: 'Branches, commits and pull requests need it. Runs work without it.',
    command: 'winget install --id Git.Git', action: 'recheck', optional: true }]);
  assert.deepEqual(look([check('docker', 'warn', { facts: { state: 'down' } })], 'darwin'), [{ key: 'docker', title: 'Docker is not running',
    body: 'Start it to use the Local sandbox. Runs work without it.', command: null, action: 'recheck', optional: true }]);
  assert.deepEqual(look([check('docker', 'no', { facts: { state: 'missing' } })], 'darwin'), [{ key: 'docker', title: 'Docker is not installed',
    body: 'Only the Local sandbox needs it. Runs work without it.', command: 'brew install --cask docker', action: 'recheck', optional: true }]);
  assert.equal(installHint('docker', 'win32'), 'winget install --id Docker.DockerDesktop');
  assert.equal(installHint('git', 'linux'), null); assert.equal(installHint('nope', 'darwin'), null);
  assert.equal(Object.isFrozen(INSTALL_HINTS), true);
});

test('readyState: the four titles and subtitles', () => {
  const job = (...states) => ({ results: new Map(states.map(([id, state]) => [id, { id, state }])) });
  assert.deepEqual(readyState({ job: job(['settings', 'ok'], ['role-test.claude.deep', 'ok'], ['role-test.claude.quick', 'ok']), testRoles: true, missing: [] }),
    { title: 'Worca is ready', sub: 'Every model answered a test call.' });
  assert.deepEqual(readyState({ job: job(['settings', 'ok']), testRoles: true, missing: [] }), { title: 'Worca is ready', sub: 'Your setup is saved. The models were not tested.' });
  assert.deepEqual(readyState({ job: null, testRoles: false }), { title: 'Worca is ready', sub: 'Your setup is saved. The models were not tested.' });
  assert.deepEqual(readyState({ job: job(['role-test.claude.deep', 'failed'], ['role-test.claude.quick', 'ok']), testRoles: true }),
    { title: 'Almost ready', sub: 'One model did not answer its test call.' });
  assert.deepEqual(readyState({ job: { results: [{ id: 'role-test.claude.deep', state: 'failed' }, { id: 'role-test.codex.deep', state: 'failed' }] }, testRoles: true }),
    { title: 'Almost ready', sub: '2 models did not answer their test calls.' });
  assert.deepEqual(readyState({ job: job(['role-test.claude.deep', 'ok']), testRoles: true, missing: ['provider'] }),
    { title: 'Setup saved', sub: 'Sign in to a model provider to start running.' });
  assert.equal(onlyRoleTestsFailed(job(['settings', 'ok'], ['role-test.claude.deep', 'failed']).results), true);
  assert.equal(onlyRoleTestsFailed(job(['settings', 'failed'], ['role-test.claude.deep', 'failed']).results), false);
  assert.equal(onlyRoleTestsFailed(job(['settings', 'ok']).results), false, 'nothing failed');
  assert.equal(onlyRoleTestsFailed(null), false);
});

test('Smart run names: flag answer, one rule for switch and summary, body, reset, field routing, lock', () => {
  const on = saved({ settings: { ...SETTINGS, flags: { smartRunNaming: true } } });
  const off = saved();
  assert.deepEqual(initialAnswers({ saved: off, entry: 'rerun' }).flags, { smartRunNaming: false });
  assert.deepEqual(initialAnswers({ saved: on, entry: 'rerun' }).flags, { smartRunNaming: true });
  // smartNamesOn: the flag and both suggestions.
  const both = { suggestTitle: true, suggestBranch: true };
  assert.equal(smartNamesOn({ flags: { smartRunNaming: false }, work: { smartNaming: both } }), false);
  assert.equal(smartNamesOn({ flags: { smartRunNaming: true }, work: { smartNaming: both } }), true);
  assert.equal(smartNamesOn({ flags: { smartRunNaming: true }, work: { smartNaming: { suggestTitle: true, suggestBranch: false } } }), false);
  // The body: untouched sends nothing; a flipped flag answer sends the flag.
  const a = initialAnswers({ saved: off, entry: 'rerun' });
  assert.deepEqual(buildApplyBody(off, a), {});
  a.flags.smartRunNaming = true;
  assert.deepEqual(buildApplyBody(off, a), { flags: { smartRunNaming: true } });
  // The Review line and its changed mark follow the same rule.
  const row = (s, x) => diffRows(s, x, {}).find((r) => r.step === 'prefs');
  assert.match(row(off, a).line, /run names on$/);
  assert.equal(row(off, a).changed, true);
  const b = initialAnswers({ saved: off, entry: 'rerun' });
  assert.match(row(off, b).line, /run names off$/);
  assert.equal(row(off, b).changed, false);
  // A team value that turns one suggestion off, or a team record with the flag off, reads off in both places.
  const c = initialAnswers({ saved: on, entry: 'rerun' }); c.work.smartNaming = { suggestTitle: false };
  assert.equal(smartNamesOn(c), false);
  assert.match(row(on, c).line, /run names off$/);
  const d = initialAnswers({ saved: off, entry: 'rerun' }); d.work.smartNaming = both;
  assert.equal(smartNamesOn(d), false);
  // Reset on Preferences restores the flag answer.
  resetStep('prefs', a, initialAnswers({ saved: off, entry: 'rerun' }));
  assert.equal(a.flags.smartRunNaming, false);
  assert.equal(stepOfField('flags.smartRunNaming'), 'prefs');
  assert.equal(smartNamingLock({ flags: [{ key: 'smartRunNaming', locked: true }] }), 'Locked by WORCA_FLAGS');
  assert.equal(smartNamingLock({ flags: [{ key: 'smartRunNaming', locked: false }] }), null);
  assert.equal(smartNamingLock({}), null);
});
