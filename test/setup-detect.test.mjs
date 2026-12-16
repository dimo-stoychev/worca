// test/setup-detect.test.mjs
// GET /api/setup/detect (D18): src/core/setup/detect.mjs with injected probes (no network, no spawn),
// onboarding's detectClaude (D21), and the route (agent refusal, the probes override).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appServer } from './helpers/app-server.mjs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';

const home = useTempHome(after);
const REAL = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
process.env.HOME = home; process.env.USERPROFILE = home;      // settings.json lives under HOME, not WORCA_HOME

const { detectSetup, DETECT_CHECKS, defaultProbes } = await import('../src/core/setup/detect.mjs');
const { _testing: gitInfo } = await import('../src/core/git-info.mjs');
const { detectClaude } = await import('../src/core/onboarding.mjs');
const { CLAUDE_SIGNED_OUT_HINT } = await import('../src/core/model-test.mjs');
const { INTERNAL_KEY } = await import('../src/core/settings-errors.mjs');

const fast = (out) => async () => out;
const mockProbes = {
  claude: fast({ ready: true, bin: 'claude', hint: null, auth: 'signed-in', connected: true }),
  git: fast({ available: true, version: '2.47.0', reason: 'ok' }),
  gh: fast({ installed: true, signedIn: true }),
  sourceEnv: () => ({ HTTPS_PROXY: 'http://jdoe:secret@proxy.acme.example:8080', NO_PROXY: 'localhost' }),
  processEnv: () => ({}),
  direct: fast(false),
  engines: fast([{ name: 'claude', label: 'Claude Code', ready: true, reason: null }, { name: 'codex', label: 'Codex', ready: false, reason: 'not signed in' }]),
  ollama: fast({ models: 3 }),
  teamSetup: () => ({ found: false, path: '/h/.worca-cc/team-setup.json' }),
  docker: fast({ state: 'not-configured', server: 'Docker on this machine (context default)' }),
  e2b: fast({ keySet: false, installed: true, server: 'E2B Cloud' }),
  computerUse: fast({ platform: 'linux' }),
  computerUseSandbox: fast({ backend: null, image: null, ready: false }),
};

test('detectClaude: the tile and the check agree', async () => {
  const r = await detectClaude({ ready: () => ({ ready: true, bin: '/usr/local/bin/claude', hint: null }),
    probe: async () => ({ state: 'signed-out', source: 'cli', detail: null, configDirectory: '/tmp/scratch/.claude' }) });
  assert.deepEqual(r, { ready: true, bin: '/usr/local/bin/claude', hint: null, auth: 'signed-out', connected: false, configDirectory: '/tmp/scratch/.claude' });
  const unknown = await detectClaude({ ready: () => ({ ready: true, bin: 'claude', hint: null }), probe: async () => ({ state: 'unknown' }) });
  assert.equal(unknown.connected, true, "'unknown' never un-ticks the tile");
  let probed = false;
  const missing = await detectClaude({ ready: () => ({ ready: false, bin: 'claude', hint: null }), probe: async () => { probed = true; return { state: 'signed-in' }; } });
  assert.deepEqual([missing.connected, missing.auth, missing.configDirectory, probed], [false, null, null, false]);
  assert.equal(unknown.configDirectory, null, 'a probe without one (env, mock) passes none');
});

test('the Claude check names the folder it checked, only when signed out', async () => {
  const at = (c) => detectSetup({ probes: { ...mockProbes, claude: fast(c) } }).then(({ checks }) => checks.find((x) => x.id === 'claude'));
  const out = await at({ ready: true, auth: 'signed-out', configDirectory: '/tmp/scratch/.claude' });
  assert.equal(out.state, 'no');
  assert.equal(out.line, `${CLAUDE_SIGNED_OUT_HINT}. Worca checked /tmp/scratch/.claude. If your terminal is signed in, Worca may be running with a different HOME or CLAUDE_CONFIG_DIR.`);
  assert.deepEqual(out.facts, { installed: true, auth: 'signed-out', configDirectory: '/tmp/scratch/.claude' });
  const inn = await at({ ready: true, auth: 'signed-in', configDirectory: '/tmp/scratch/.claude' });
  assert.equal(inn.line, 'Claude Code is installed and signed in.');
  assert.deepEqual(inn.facts, { installed: true, auth: 'signed-in' }, 'signed in: no folder');
  assert.deepEqual((await at({ ready: true, auth: 'signed-out' })).facts, { installed: true, auth: 'signed-out' }, 'signed out with no folder');
  assert.deepEqual((await at({ ready: true, auth: 'unknown' })).facts, { installed: true, auth: 'unknown' });
  assert.deepEqual((await at({ ready: false, bin: null, hint: null, auth: null })).facts, { installed: false, auth: null }, 'not found');
  assert.deepEqual((await at({ ready: false, bin: null, hint: null })).facts, { installed: false, auth: null }, 'not found, no auth key');
  assert.deepEqual((await at({ ready: false, bin: null, hint: null, auth: 'signed-out' })).facts, { installed: false, auth: null }, 'not found: auth is null whatever the probe said');
});

test('the gh check: not installed, installed and signed out, signed in', async () => {
  const at = (g) => detectSetup({ probes: { ...mockProbes, gh: fast(g) } }).then(({ checks }) => checks.find((x) => x.id === 'gh'));
  assert.deepEqual(await at({ installed: false, signedIn: false }),
    { id: 'gh', label: 'GitHub CLI', state: 'no', line: 'GitHub CLI is not installed.', facts: { installed: false, signedIn: false } });
  assert.deepEqual(await at({ installed: true, signedIn: false }),
    { id: 'gh', label: 'GitHub CLI', state: 'warn', line: 'GitHub CLI is installed but not signed in.', facts: { installed: true, signedIn: false } });
  assert.deepEqual(await at({ installed: true, signedIn: true }),
    { id: 'gh', label: 'GitHub CLI', state: 'ok', line: 'GitHub CLI is installed and signed in.', facts: { installed: true, signedIn: true } });
  // The default probe: hasGh, then gh auth token only when installed; recheck re-runs gh --version (fresh: true).
  const calls = [];
  const answers = { version: true, token: false };
  gitInfo.setRunner(async (cmd, args) => { calls.push([cmd, ...args]); const ok = args[0] === '--version' ? answers.version : answers.token; return { ok, stdout: '', stderr: '', code: ok ? 0 : 1 }; });
  const host = process.env.GH_HOST; delete process.env.GH_HOST;
  try {
    assert.deepEqual(await defaultProbes().gh(), { installed: true, signedIn: false });
    assert.deepEqual(calls, [['gh', '--version'], ['gh', 'auth', 'token', '--hostname', 'github.com']]);
    answers.token = true; calls.length = 0;
    assert.deepEqual(await defaultProbes().gh(), { installed: true, signedIn: true });
    assert.deepEqual(calls, [['gh', 'auth', 'token', '--hostname', 'github.com']], 'no recheck: the memoised gh --version');
    answers.version = false; calls.length = 0;
    assert.deepEqual(await defaultProbes().gh(), { installed: true, signedIn: true }, 'memoised: still installed');
    calls.length = 0;
    assert.deepEqual(await defaultProbes({ recheck: true }).gh(), { installed: false, signedIn: false }, 'recheck asks gh --version again');
    assert.deepEqual(calls, [['gh', '--version']], 'not installed: no auth token call');
    assert.equal(await (await import('../src/core/git-info.mjs')).hasGh(), false, 'the fresh answer updates the memo');
    answers.version = true; process.env.GH_HOST = 'ghe.acme.example'; calls.length = 0;
    assert.deepEqual(await defaultProbes({ recheck: true }).gh(), { installed: true, signedIn: true });
    assert.deepEqual(calls, [['gh', '--version'], ['gh', 'auth', 'token', '--hostname', 'ghe.acme.example']], 'GH_HOST names the host');
  } finally {
    gitInfo.reset();
    if (host === undefined) delete process.env.GH_HOST; else process.env.GH_HOST = host;
  }
});

test('AC-3.1: every check, a state and a line, under 3 s', async () => {
  const t0 = Date.now();
  const { checks } = await detectSetup({ probes: mockProbes });
  assert.ok(Date.now() - t0 < 3000);
  assert.deepEqual(checks.map((c) => c.id), DETECT_CHECKS.map((c) => c.id));
  assert.equal(checks.length, 13);
  assert.deepEqual(checks.map((c) => c.id), ['claude', 'git', 'gh', 'proxyEnv', 'direct', 'harnesses', 'ollama', 'apiKey', 'docker', 'e2b', 'computerUse', 'computerUseSandbox', 'teamSetup']);
  for (const c of checks) {
    assert.ok(['ok', 'warn', 'no'].includes(c.state), c.id);
    assert.ok(c.line.length > 0, c.id);
    assert.doesNotMatch(c.line, INTERNAL_KEY, c.id);
  }
  const env = checks.find((c) => c.id === 'proxyEnv');
  assert.equal(env.state, 'ok');
  assert.equal(env.line, 'Your environment sends traffic through proxy.acme.example:8080.');
  assert.doesNotMatch(JSON.stringify(env), /secret|jdoe/);           // never echo proxy credentials
  const h = checks.find((c) => c.id === 'harnesses');
  assert.equal(h.label, 'Engines');
  assert.equal(h.line, '1 of 2 engines are ready.');
  assert.deepEqual(h.facts.engines.map((e) => e.line), ['Ready.', 'Not signed in.']);
});

test('a hung probe becomes warn and never holds the answer', async () => {
  const { checks } = await detectSetup({ probes: { ...mockProbes, git: () => new Promise(() => {}) }, budgetMs: 100 });
  assert.deepEqual(checks.find((c) => c.id === 'git'), { id: 'git', label: 'Git', state: 'warn', line: "Couldn't check this in time.", timedOut: true });
  assert.ok(!('timedOut' in checks.find((c) => c.id === 'claude')), 'a normal row has no timedOut key');
});

test('the engines facts keep cause and broker', async () => {
  const { checks } = await detectSetup({ probes: { ...mockProbes, engines: fast([
    { name: 'claude', label: 'Claude Code', ready: true, reason: null },
    { name: 'codex', label: 'Codex', ready: false, reason: 'codex was not found', cause: 'missing' },
    { name: 'gemini', label: 'Gemini', ready: false, reason: 'sign in through the broker', broker: true },
  ]) } });
  const [ready, missing, broker] = checks.find((c) => c.id === 'harnesses').facts.engines;
  assert.equal(missing.cause, 'missing');
  assert.ok(!('broker' in missing));
  assert.equal(broker.broker, true);
  assert.ok(!('cause' in broker));
  assert.ok(!('cause' in ready) && !('broker' in ready), 'a ready entry has neither');
});

test('the answer names the platform', async () => {
  assert.equal((await detectSetup({ probes: mockProbes, platform: 'win32' })).platform, 'win32');
  assert.equal((await detectSetup({ probes: mockProbes })).platform, process.platform);
});

test('the default budget keeps a hung probe under 3 s', async () => {
  const t0 = Date.now();
  const { checks } = await detectSetup({ probes: { ...mockProbes, direct: () => new Promise(() => {}) } });
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(checks.find((c) => c.id === 'direct').state, 'warn');
});

test('the engines check gets 4× the budget: a slow first run (every CLI started) still answers', async () => {
  const slow = (ms, v) => () => new Promise((r) => setTimeout(() => r(v), ms));
  const engines = [{ name: 'claude', label: 'Claude Code', ready: true, reason: null }];
  const { checks } = await detectSetup({ probes: { ...mockProbes, engines: slow(250, engines), git: slow(250, { available: true }) }, budgetMs: 100 });
  assert.equal(checks.find((c) => c.id === 'harnesses').state, 'ok', '250 ms is inside the engines check\'s 400');
  assert.equal(checks.find((c) => c.id === 'git').line, "Couldn't check this in time.", 'every other check keeps the plain budget');
});

test('a throwing probe is warn with a fixed line that echoes nothing', async () => {
  const { checks } = await detectSetup({ probes: { ...mockProbes, git: async () => { throw new Error('spawn failed http://jdoe:secret@proxy.acme.example'); } } });
  assert.deepEqual(checks.find((c) => c.id === 'git'), { id: 'git', label: 'Git', state: 'warn', line: "Couldn't check this." }, 'a probe that threw never reads as timed out');
  assert.doesNotMatch(JSON.stringify(checks), /spawn failed/);
});

test('a long engine reason is cut to 160 characters in its line; facts keep it whole', async () => {
  const reason = 'x'.repeat(300);
  const { checks } = await detectSetup({ probes: { ...mockProbes, engines: fast([{ name: 'claude', label: 'Claude Code', ready: true, reason: null }, { name: 'codex', label: 'Codex', ready: false, reason }]) } });
  const h = checks.find((c) => c.id === 'harnesses');
  const shown = h.facts.engines[1].line;
  assert.ok(shown.length <= 160 && shown.endsWith('…'), shown.length);
  assert.equal(h.facts.engines[1].reason, reason);
});

// Table-driven: every check's other states, one row each.
for (const [name, over, id, state, line] of [
  ['claude missing', { claude: fast({ ready: false, bin: null, hint: null }) }, 'claude', 'no', 'Claude Code was not found on this machine.'],
  ['claude signed out', { claude: fast({ ready: true, auth: 'signed-out' }) }, 'claude', 'no', CLAUDE_SIGNED_OUT_HINT],
  ['claude unknown', { claude: fast({ ready: true, auth: 'unknown' }) }, 'claude', 'warn', "Claude Code is installed. Worca couldn't tell whether it is signed in."],
  ['git missing', { git: fast({ available: false, reason: 'not-on-path' }) }, 'git', 'no', 'Git was not found on this machine.'],
  ['git probe-failed', { git: fast({ available: false, reason: 'probe-failed' }) }, 'git', 'warn', "Git didn't answer when Worca checked it."],
  ['git forced-off', { git: fast({ available: false, reason: 'forced-off' }) }, 'git', 'warn', 'Worca is set not to use Git here (WORCA_GIT=0).'],
  ['git not-probed', { git: fast({ available: false, reason: 'not-probed' }) }, 'git', 'warn', "Git hasn't been checked yet."],
  ['no proxy env', { sourceEnv: () => ({}) }, 'proxyEnv', 'no', 'No proxy is set in your environment.'],
  ['scheme-less proxy env', { sourceEnv: () => ({ HTTPS_PROXY: 'jdoe:secret@proxy.acme.example:8080' }) }, 'proxyEnv', 'ok', 'Your environment sends traffic through proxy.acme.example:8080.'],
  ['direct ok', { direct: fast(true) }, 'direct', 'ok', 'api.anthropic.com answers directly.'],
  ['no engine ready', { engines: fast([{ name: 'claude', label: 'Claude Code', ready: false, reason: null }]) }, 'harnesses', 'no', 'No engine is ready on this machine.'],
  ['no ollama', { ollama: fast(null) }, 'ollama', 'no', 'No Ollama is running on port 11434.'],
  // With the corporate proxy on, sourceEnv holds only the proxy variables; the key is read from the full env.
  ['api key set, proxy on', { processEnv: () => ({ ANTHROPIC_API_KEY: 'sk-ant-zzz' }) }, 'apiKey', 'ok', 'ANTHROPIC_API_KEY is set in your environment.'],
  ['api key only in sourceEnv', { sourceEnv: () => ({ ANTHROPIC_API_KEY: 'sk-ant-zzz' }) }, 'apiKey', 'no', 'ANTHROPIC_API_KEY is not set.'],
]) {
  test(`detect row: ${name}`, async () => {
    const { checks } = await detectSetup({ probes: { ...mockProbes, ...over } });
    const c = checks.find((x) => x.id === id);
    assert.deepEqual([c.state, c.line], [state, line]);
    assert.doesNotMatch(JSON.stringify(checks), /secret|sk-ant-zzz/);
  });
}

// ── the route ──
let srv, base, testing;
before(async () => {
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  testing = mod._testing;
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  testing?.resetSetup();
  if (srv) await new Promise((r) => srv.close(r));
  delete process.env.WORCA_MOCK;
  process.env.HOME = REAL.HOME; process.env.USERPROFILE = REAL.USERPROFILE;
});
beforeEach(() => testing?.resetSetup());

test('Docker: running, missing and down, from the Local sandbox backend\'s status; nothing is started', async () => {
  const at = (d) => detectSetup({ probes: { ...mockProbes, docker: fast(d) } }).then(({ checks }) => checks.find((c) => c.id === 'docker'));
  const up = await at({ state: 'connected', server: 'Docker on this machine (context default), Docker 27.3.1', running: 0 });
  assert.deepEqual([up.state, up.line, up.facts], ['ok', 'Docker is running here. Runs can use the Local sandbox (Docker).', { state: 'up' }]);
  const missing = await at({ state: 'not-configured', server: 'x', error: 'not installed' });
  assert.deepEqual([missing.state, missing.facts.state], ['no', 'missing']);
  const down = await at({ state: 'unreachable', server: 'x', error: 'Cannot connect to the Docker daemon' });
  assert.deepEqual([down.state, down.facts.state], ['warn', 'down']);
  assert.match(down.line, /installed but not running/);
});

test('E2B: a key and the SDK is ok, a key alone warns, no key is no; the key never shows', async () => {
  const { e2bFacts } = await import('../src/core/setup/detect.mjs');
  assert.deepEqual(e2bFacts({ E2B_API_KEY: 'e2b_secret_acme' }, () => true), { keySet: true, installed: true, server: 'E2B Cloud' });
  assert.equal(e2bFacts({ E2B_API_KEY: 'k', E2B_DOMAIN: 'e2b.acme.example' }, () => true).server, 'api.e2b.acme.example');
  assert.equal(e2bFacts({ E2B_API_KEY: 'k', E2B_API_URL: 'https://sandbox.acme.example/api' }).server, 'sandbox.acme.example');
  const at = (e) => detectSetup({ probes: { ...mockProbes, e2b: fast(e) } }).then(({ checks }) => checks.find((c) => c.id === 'e2b'));
  const ok = await at(e2bFacts({ E2B_API_KEY: 'e2b_secret_acme' }, () => true));
  assert.equal(ok.state, 'ok'); assert.match(ok.line, /E2B Cloud/); assert.doesNotMatch(JSON.stringify(ok), /secret/);
  assert.equal((await at({ keySet: true, installed: false, server: 'E2B Cloud' })).state, 'warn');
  assert.equal((await at({ keySet: false, installed: true, server: 'E2B Cloud' })).state, 'no');
});

test('Computer use (macOS): not-macOS, not installed, all granted, and some missing', async () => {
  const at = (probe) => detectSetup({ probes: { ...mockProbes, computerUse: probe } }).then(({ checks }) => checks.find((c) => c.id === 'computerUse'));
  const granted = { 'screen-recording': 'granted', accessibility: 'granted', 'input-monitoring': 'granted', microphone: 'not-determined' };
  const other = await at(fast({ platform: 'linux' }));
  assert.deepEqual([other.label, other.state, other.line, other.facts], ['Computer use (macOS)', 'no', 'Computer use runs on macOS for now.', { platform: 'linux' }]);
  const none = await at(fast({ installed: false, hint: 'The computer-use runtime is not installed.' }));
  assert.deepEqual([none.state, none.line, none.facts], ['no', 'The computer-use runtime is not installed.', { installed: false }]);
  const ok = await at(fast({ installed: true, permissions: granted }));
  assert.deepEqual([ok.state, ok.facts], ['ok', { installed: true, permissions: granted }]);
  assert.match(ok.line, /installed and has the permissions it needs/);
  const permissions = { ...granted, 'screen-recording': 'denied', 'input-monitoring': 'not-determined' };
  const warn = await at(fast({ installed: true, permissions }));
  assert.equal(warn.state, 'warn');
  assert.equal(warn.line, 'Computer use needs: Screen Recording, Input Monitoring.');
  assert.deepEqual(warn.facts, { installed: true, permissions, missing: ['screen-recording', 'input-monitoring'] });
  const boom = await at(async () => { throw new Error('secret /Users/jdoe/x failed'); });
  assert.deepEqual([boom.state, boom.line], ['warn', "Couldn't check this."]);
  assert.doesNotMatch(JSON.stringify(boom), /secret|jdoe/);
});

test('Computer use sandbox: no backend, image not built, no E2B template, ready, and a probe that throws', async () => {
  const at = (probe) => detectSetup({ probes: { ...mockProbes, computerUseSandbox: probe } }).then(({ checks }) => checks.find((c) => c.id === 'computerUseSandbox'));
  const none = await at(fast({ backend: null, image: null, ready: false }));
  assert.deepEqual([none.label, none.state, none.line, none.facts], ['Computer use sandbox', 'no', 'Unattended computer use needs Docker or E2B.', { backend: null }]);
  const docker = await at(fast({ backend: 'docker', image: 'worca-cu-desktop:1', ready: false }));
  assert.deepEqual([docker.state, docker.line, docker.facts], ['warn', 'Docker is ready; the desktop image is built on the first unattended session (a few minutes).', { backend: 'docker', ready: false }]);
  const e2b = await at(fast({ backend: 'e2b', image: 'worca-cu-desktop', ready: false }));
  assert.deepEqual([e2b.state, e2b.line, e2b.facts], ['warn', 'Build the E2B desktop template once: npm run e2b:build-desktop', { backend: 'e2b', ready: false }]);
  const ok = await at(fast({ backend: 'docker', image: 'worca-cu-desktop:1', ready: true }));
  assert.deepEqual([ok.state, ok.line, ok.facts], ['ok', 'Unattended sessions run in Docker (worca-cu-desktop:1).', { backend: 'docker', image: 'worca-cu-desktop:1', ready: true }]);
  const boom = await at(async () => { throw new Error('secret /Users/jdoe/x failed'); });
  assert.deepEqual([boom.state, boom.line], ['warn', "Couldn't check this."]);
  assert.doesNotMatch(JSON.stringify(boom), /secret|jdoe/);
});

test('GET /api/setup/detect answers the 13 checks from the injected probes', async () => {
  testing.setSetupProbes(mockProbes);
  const r = await fetch(`${base}/api/setup/detect`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.deepEqual(body.checks.map((c) => c.id), DETECT_CHECKS.map((c) => c.id));
  assert.equal(body.checks.length, 13);
  assert.equal(body.platform, process.platform);
  assert.doesNotMatch(JSON.stringify(body), /secret|jdoe/);
});

test('GET /api/setup/detect refuses an agent caller', async () => {
  process.env.WORCA_AGENT_USER = 'worca-agent';
  process.env.WORCA_AGENT_HOME = join(home, 'agent');
  try {
    const r = await fetch(`${base}/api/setup/detect`);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).code, 'AGENT_CALLER_BLOCKED');   // G1: the global gate answers before the route's own check
  } finally { delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME; }
});

test('teamSetup: found, missing and refused, in plain words', async () => {
  const at = (r) => detectSetup({ probes: { ...mockProbes, teamSetup: () => r } }).then(({ checks }) => checks.find((c) => c.id === 'teamSetup'));
  assert.deepEqual(await at({ found: true, ok: true, path: '~/.worca-cc/team-setup.json', source: 'home', doc: { fields: { 'setup.uiLevel': {} } } }),
    { id: 'teamSetup', label: 'Team setup', state: 'ok', line: 'Found a team setup in ~/.worca-cc/team-setup.json.', facts: { path: '~/.worca-cc/team-setup.json', source: 'home', fields: 1 } });
  assert.equal((await at({ found: false })).line, 'No team setup file was found.');
  const bad = await at({ found: true, ok: false, path: '~/.worca-cc/team-setup.json', field: 'networkProxy', error: 'A team setup never carries network settings: “networkProxy”. Remove it and try again.' });
  assert.equal(bad.state, 'warn');
  assert.equal(bad.line, 'The team setup in ~/.worca-cc/team-setup.json was not used: A team setup never carries network settings: “networkProxy”. Remove it and try again.');
  assert.equal(bad.facts.field, 'networkProxy');
});

test('GET /api/setup/team and POST /api/setup/team/draft refuse an agent caller', async () => {
  // The same switch as 'GET /api/setup/detect refuses an agent caller' above: agentMayBeCaller reads these two vars.
  process.env.WORCA_AGENT_USER = 'worca-agent';
  process.env.WORCA_AGENT_HOME = join(home, 'agent');
  try {
    for (const [url, opts] of [['/api/setup/team', {}], ['/api/setup/team?homes=1', {}],
      ['/api/setup/team/draft', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }]]) {
      const r = await fetch(`${base}${url}`, opts);
      assert.equal(r.status, 403, url);
      assert.equal((await r.json()).code, 'AGENT_CALLER_BLOCKED', url);   // G1: the global gate answers first
    }
  } finally { delete process.env.WORCA_AGENT_USER; delete process.env.WORCA_AGENT_HOME; }
});

test('GET /api/setup/team answers { file, homes, savedKeys }; ?homes=1 answers { homes }; the draft carries no proxy or provider', async () => {
  const team = await (await fetch(`${base}/api/setup/team`)).json();
  assert.deepEqual(Object.keys(team).sort(), ['file', 'homes', 'savedKeys']);
  // savedKeys: the shareable keys settings.json really holds, never a value and never networkProxy (webui-1).
  const { settingsFile } = await import('../src/core/settings.mjs');
  const fs = await import('node:fs');
  const file = settingsFile(); const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  fs.mkdirSync(join(home, '.worca-cc'), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...(before ? JSON.parse(before) : {}), uiLevel: 'advanced', networkProxy: { enabled: false } }));
  try {
    const saved = (await (await fetch(`${base}/api/setup/team`)).json()).savedKeys;
    assert.ok(saved.includes('uiLevel')); assert.ok(!saved.includes('networkProxy')); assert.ok(!saved.includes('networkWait'));
  } finally { if (before === null) fs.unlinkSync(file); else fs.writeFileSync(file, before); }
  assert.deepEqual(Object.keys(await (await fetch(`${base}/api/setup/team?homes=1`)).json()), ['homes']);
  const draft = await (await fetch(`${base}/api/setup/team/draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
  assert.equal(draft.doc.schema, 1);
  assert.ok(Array.isArray(draft.warnings));
  assert.doesNotMatch(draft.text, /networkProxy|providers|apiKey|token/i);
});
