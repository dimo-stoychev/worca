// test/secrets-start-prime.test.mjs — the vault's part of a start (secrets/flag.mjs startSecretVault): one bounded step
// for server and CLI. With a slow OS store, a chat channel worker started after the settle gets its vaulted token on
// its first start; with a never-answering store the start goes on within one limit, the config files keep their bytes
// and a save lands in the file; a home with nothing saved asks the store nothing; and both sources run it once, after
// the flag migration and before the egress proxy.
// WORCA_MOCK is removed first: under it the channel host never spawns a worker, so "no worker" would prove nothing.
delete process.env.WORCA_MOCK;
const { test, after } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { spawn, spawnSync } = await import('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { fileURLToPath } = await import('node:url');
const { peekKey, readFakeCalls, writeFakeState } = await import('./helpers/os-store-fake.mjs');
const { secretFiles, secretSlots, seedLiterals } = await import('./helpers/secret-literals.mjs');
const { tmpDir } = await import('./helpers/tmp.mjs');

const REPO = fileURLToPath(new URL('../', import.meta.url));
const CLI = fileURLToPath(new URL('../src/cli/worca-cc.mjs', import.meta.url));
const CHILD = fileURLToPath(new URL('./fixtures/secrets/settings-child.mjs', import.meta.url));
const ROOT = tmpDir('worca-start-prime-');
const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_FLAGS', 'WORCA_TEST_OS_STORE', 'WORCA_TEST_STORE_TIMEOUT_MS'];
const prev = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
mkdirSync(join(ROOT, 'home'), { recursive: true });
Object.assign(process.env, {
  HOME: join(ROOT, 'home'), USERPROFILE: join(ROOT, 'home'), WORCA_HOME: join(ROOT, 'unused'),
  WORCA_TEST_ALLOW_HOME_FALLBACK: '1',
});
delete process.env.WORCA_FLAGS;
after(() => {
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(ROOT, { recursive: true, force: true, maxRetries: 5 });
});

const { primeSettingsVaultIfEnabled } = await import('../src/core/settings.mjs');
const { readPluginConfig } = await import('../src/core/plugin-config.mjs');
const { writePluginsLock, pluginCurrentDir } = await import('../src/core/plugins-lock.mjs');
const { createChannelHost } = await import('../src/core/chat/channel-host.mjs');
const { osItemName } = await import('../src/core/secrets/os-store.mjs');
const { worcaHome } = await import('../src/core/projects.mjs');
const { readServerSource } = await import('../src/core/read-server-source.mjs');

// The fixture chat channel of test/channel-host.test.mjs; its worker logs only whether it got the seeded token, so no
// host redaction of the token's text can hide the answer.
const NAME = 'fixture-chat';
const SCHEMA = [{ key: 'token', type: 'text', label: 'Token', secret: true, required: true }];
const TOKEN = 'tok-start-prime-0001';
const WORKER = [
  'export function createChannelWorker(ctx) {',
  '  return {',
  "    async start() { ctx.log('info', 'token-match ' + (ctx.config.token === " + JSON.stringify(TOKEN) + ")); return { identity: 'fixture-bot' }; },",
  '    async stop() {},',
  '    async send() { return { ok: true }; },',
  '  };',
  '}',
].join('\n');

let n = 0;
/** A fresh Worca home (the per-home prime state must not carry over) with the fixture channel and a vaulted token. */
function freshHome() {
  const dir = mkdtempSync(join(ROOT, `case${++n}-`));
  const state = join(dir, 'fake', 'state.json');
  writeFakeState(state, { state: 'available' });
  Object.assign(process.env, { WORCA_HOME: join(dir, 'worca'), WORCA_TEST_OS_STORE: state });
  const cur = pluginCurrentDir(NAME);
  mkdirSync(join(cur, 'channel'), { recursive: true });
  writeFileSync(join(cur, 'worca-cc-plugin.json'), JSON.stringify({
    name: NAME, engines: { 'worca-cc-api': '>=2 <3' },
    chatChannels: [{ id: 'main', displayName: 'Fixture', platform: 'testchat', module: './channel/worker.mjs', configSchema: SCHEMA }],
  }));
  writeFileSync(join(cur, 'channel', 'worker.mjs'), WORKER);
  writePluginsLock({ [NAME]: { repoUrl: 'https://example.test/fixture.git', subdir: '', pinnedSha: 'f'.repeat(40), version: null, enabled: true, installedAt: '2026-08-12T00:00:00.000Z' } });
  const r = spawnSync(process.execPath, [CHILD, 'seed-plugin-secret', '--plugin', NAME, '--key', 'token', '--value', TOKEN],
    { cwd: REPO, env: process.env, encoding: 'utf8', timeout: 60_000 });
  assert.equal(r.status, 0, r.stderr);
  const item = osItemName(worcaHome());
  return { state, item, key: peekKey(state, item) };
}

async function waitFor(fn, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 25))) if (fn()) return true;
  return false;
}

test('a store that answers after 300 ms: the settle is ready and the channel worker gets its token on its first start', async () => {
  const { state, item, key } = freshHome();
  writeFakeState(state, { state: 'available', items: { [item.account]: key }, delayMs: 300 });
  assert.equal(readPluginConfig(NAME, SCHEMA).token, null, 'control: before the settle the vaulted token reads as unset');
  assert.deepEqual(await primeSettingsVaultIfEnabled({ settle: true }), { state: 'ready' });
  const logs = [];
  const host = createChannelHost({ logger: (level, msg) => logs.push(msg) });
  try {
    host.start();
    assert.ok(await waitFor(() => logs.some((l) => l.includes('token-match'))), logs.join('\n'));
    assert.ok(logs.some((l) => l.includes('token-match true')), logs.join('\n'));
  } finally { await host.stop(); }
});

test('a never-answering store: the settle gives up as locked in time; the channel is unconfigured and spawns no worker', async () => {
  process.env.WORCA_TEST_STORE_TIMEOUT_MS = '200';
  try {
    const { state, item, key } = freshHome();
    writeFakeState(state, { state: 'never-answers', items: { [item.account]: key } });
    const t0 = Date.now();
    assert.deepEqual(await primeSettingsVaultIfEnabled({ settle: true }), { state: 'locked' });
    const ms = Date.now() - t0;
    assert.ok(ms >= 195 && ms <= 1200, `settled after ${ms} ms`);
    const logs = [];
    const host = createChannelHost({ logger: (level, msg) => logs.push(msg) });
    try {
      host.start();
      const [row] = host.status();
      assert.equal(row.state, 'unconfigured');
      assert.deepEqual(row.missingConfig, ['token']);
      assert.equal(row.detail, 'missing config: token');
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(!logs.some((l) => l.includes('token-match')), 'no worker started');
    } finally { await host.stop(); }
  } finally { delete process.env.WORCA_TEST_STORE_TIMEOUT_MS; }
});

test('no vault file: the readers\' settle is null and makes no store call', () => {
  const dir = mkdtempSync(join(ROOT, 'off-'));
  const state = join(dir, 'state.json');
  writeFakeState(state, { state: 'available' });
  const script = "const m = await import('./src/core/settings.mjs'); console.log(JSON.stringify(await m.primeSettingsVaultIfEnabled({ settle: true })));";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: REPO, encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, WORCA_HOME: join(dir, 'worca'), WORCA_TEST_OS_STORE: state },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'null');
  assert.deepEqual(readFakeCalls(state), []);
});

test('the vault off after a migration: the vault is still in use, the start settle is ready and the proxy login resolves', async () => {
  const dir = mkdtempSync(join(ROOT, 'migrated-'));
  const home = join(dir, 'home');
  mkdirSync(join(home, '.worca-cc'), { recursive: true });
  const state = join(dir, 'fake', 'state.json');
  writeFakeState(state, { state: 'available' });
  const env = { ...process.env, HOME: home, USERPROFILE: home, WORCA_HOME: home, WORCA_TEST_OS_STORE: state, WORCA_TEST_DEPLOYMENT: 'local' };
  for (const cmd of ['seed-literals', 'migrate']) {
    const r = spawnSync(process.execPath, [CHILD, cmd], { cwd: REPO, env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, r.stderr);
  }
  const settingsPath = join(home, '.worca-cc', 'settings.json');
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, 'utf8')), secretVault: { enabled: false } }), { mode: 0o600 });
  const keep = { WORCA_HOME: process.env.WORCA_HOME, WORCA_TEST_OS_STORE: process.env.WORCA_TEST_OS_STORE };
  Object.assign(process.env, { WORCA_HOME: home, WORCA_TEST_OS_STORE: state });
  try {
    const { readProxyLogin } = await import('../src/core/proxy-credentials.mjs');
    assert.match(JSON.parse(readFileSync(join(home, '.worca-cc', 'proxy-login.json'), 'utf8')).ntHash, /^worca:vault:v1:/);
    assert.deepEqual(await primeSettingsVaultIfEnabled({ settle: true }), { state: 'ready' });
    const login = readProxyLogin();
    assert.equal(login.error, undefined, login.error);
    assert.equal(login.ntHash.toString('hex'), secretSlots().find((s) => s.id === 'proxy').value);
  } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

// A sandbox for spawned starts: HOME = the Worca home's parent, and a fake state file outside it.
function sandbox({ literals = true, fake = { state: 'available' } } = {}) {
  const dir = mkdtempSync(join(ROOT, `start${++n}-`));
  const home = join(dir, 'home');
  const worca = join(home, '.worca-cc');
  mkdirSync(worca, { recursive: true });
  const state = join(dir, 'fake', 'state.json');
  writeFakeState(state, fake);
  if (literals) seedLiterals({ home, worca });
  const env = { ...process.env, HOME: home, USERPROFILE: home, WORCA_HOME: home, NODE_TEST_CONTEXT: 'child-v8',
    WORCA_TEST_ALLOW_HOME_FALLBACK: '1', WORCA_TEST_OS_STORE: state, WORCA_TEST_STORE_TIMEOUT_MS: '300' };
  delete env.WORCA_HOST_PID;
  const files = Object.values(secretFiles(home, worca));
  const bytes = () => files.map((f) => (existsSync(f) ? readFileSync(f, 'hex') : null));
  const run = (args) => {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], { cwd: REPO, env, encoding: 'utf8', timeout: 60_000 });
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
    return { ...r, ms: Date.now() - t0 };
  };
  const start = () => JSON.parse(run([CHILD, 'start']).stdout.trim().split('\n').pop());
  return { home, worca, state, env, bytes, run, start, vaultFile: join(worca, 'worca-vault.enc') };
}
const refs = (sb) => {
  const files = secretFiles(sb.home, sb.worca);
  return Object.values(files).map((f) => readFileSync(f, 'utf8').split('worca:vault:v1:').length - 1);
};
const total = (m) => Object.values(m).reduce((a, b) => a + b, 0);

test('the first start moves the saved secrets once and the second moves nothing, through startSecretVault and the CLI', () => {
  const sb = sandbox();
  const first = sb.start();
  assert.equal(first.state, 'done');
  assert.equal(total(first.moved), secretSlots().length);
  const after = sb.bytes();
  const second = sb.start();
  assert.equal(second.state, 'done');
  assert.equal(total(second.moved), 0);
  assert.deepEqual(sb.bytes(), after);

  const cli = sandbox();
  const listed = cli.run([CLI, 'models', 'list']);
  assert.match(listed.stderr, /Worca moved 9 saved secrets into the vault/);
  assert.equal(total(refs(cli)), secretSlots().length);
  const bytes = cli.bytes();
  cli.run([CLI, 'models', 'list']);
  assert.deepEqual(cli.bytes(), bytes);
});

test('an empty home asks the OS key store nothing', () => {
  const sb = sandbox({ literals: false });
  assert.equal(sb.start().state, 'done');
  sb.run([CLI, 'models', 'list']);
  assert.deepEqual(readFakeCalls(sb.state), []);
});

test('a store that never answers or only hangs the write: the start ends within one limit, files unchanged, a save lands in the file; the next start moves', () => {
  for (const fake of [{ state: 'never-answers' }, { state: 'available', failProbe: 'timeout', failSetKey: 'never-answers' }, { state: 'unavailable' }]) {
    const name = JSON.stringify(fake);
    const sb = sandbox({ fake });
    const before = sb.bytes();
    const script = "const { startSecretVault } = await import('./src/core/secrets/flag.mjs'); const t0 = Date.now();"
      + " const r = await startSecretVault({ reason: 'start', deployment: 'local' }); console.log(JSON.stringify({ r, ms: Date.now() - t0 })); process.exit(0);";
    const out = JSON.parse(sb.run(['--input-type=module', '-e', script]).stdout.trim().split('\n').pop());
    assert.ok(out.ms < 300 + 250 + 1500, `${name}: ${out.ms} ms`);
    assert.notEqual(out.r.state, 'done', name);
    assert.deepEqual(sb.bytes(), before, name);
    assert.equal(existsSync(sb.vaultFile), false, name);
    sb.run([CHILD, 'save-plain', '--value', 'plain-while-hung-1']);
    assert.ok(readFileSync(secretFiles(sb.home, sb.worca).settings, 'utf8').includes('plain-while-hung-1'), name);
    writeFakeState(sb.state, { state: 'available' });
    assert.equal(sb.start().state, 'done', name);
    assert.ok(!readFileSync(secretFiles(sb.home, sb.worca).settings, 'utf8').includes('plain-while-hung-1'), `${name}: moved at the next start`);
  }
});

test('with a vault file and a store that never answers, the start still ends within one limit', () => {
  const sb = sandbox();
  assert.equal(sb.start().state, 'done');
  const before = sb.bytes();
  writeFakeState(sb.state, { state: 'never-answers' });
  const script = "const { startSecretVault } = await import('./src/core/secrets/flag.mjs'); const t0 = Date.now();"
    + " await startSecretVault({ reason: 'start', deployment: 'local' }); console.log(Date.now() - t0); process.exit(0);";
  const ms = Number(sb.run(['--input-type=module', '-e', script]).stdout.trim().split('\n').pop());
  assert.ok(ms < 300 + 250 + 1500, `${ms} ms`);
  assert.deepEqual(sb.bytes(), before);
});

test('a real server start with a hung store and a vaulted proxy login reaches listening within one limit', async () => {
  const sb = sandbox();
  assert.equal(sb.start().state, 'done');
  const settingsPath = secretFiles(sb.home, sb.worca).settings;
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, 'utf8')), networkProxy: { enabled: true, upstream: 'http://proxy.acme.example:8080' } }), { mode: 0o600 });
  writeFakeState(sb.state, { state: 'never-answers' });
  const LIMIT = 4000;
  const env = { ...sb.env, PORT: '0', WORCA_TEST_STORE_TIMEOUT_MS: String(LIMIT), WORCA_MOCK: '1' };
  delete env.WORCA_ALLOWED_HOSTS;
  const t0 = Date.now();
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'ui/server.mjs'], { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    assert.ok(await waitFor(() => out.includes('[worca-ui] listening on'), 30_000), out);
    // One limit plus the server's own start; a second wait on the store would add another LIMIT.
    assert.ok(Date.now() - t0 < LIMIT * 2, `listening after ${Date.now() - t0} ms\n${out}`);
    assert.match(out, /did not answer in time/);
  } finally { child.kill(); }
});

test('both sources start the vault once, after the flag migration and before the egress proxy, which then does not wait again', () => {
  const server = readServerSource();
  const cli = readFileSync(join(REPO, 'src/cli/worca-cc.mjs'), 'utf8');
  for (const [name, src] of [['server', server], ['cli', cli]]) {
    const count = (needle) => src.split(needle).length - 1;
    assert.equal(count('startSecretVault({'), 1, name);
    assert.equal(count('await migrateSecretVaultFlag()'), 1, name);
    const start = src.indexOf('startSecretVault({');
    assert.ok(src.indexOf('await migrateSecretVaultFlag()') < start, `${name}: the flag migration first`);
    assert.ok(start < src.indexOf('await startLiveEgress('), `${name}: before the proxy`);
  }
  assert.ok(server.includes('vaultSettled: true,'));
  assert.ok(cli.includes('vaultSettled: startsVault,'));
  assert.ok(server.indexOf('await migrateKeepAwakeFlag()') < server.indexOf('await migrateSecretVaultFlag()'));
  assert.ok(server.indexOf('startSecretVault({') < server.indexOf('channelHost.start();'));
  const branch = cli.indexOf('if (startsVault) {');
  assert.ok(branch > 0 && cli.indexOf('startSecretVault({') > branch && cli.indexOf('startSecretVault({') < cli.indexOf('\n  }\n', branch));
});
