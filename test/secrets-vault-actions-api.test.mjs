// test/secrets-vault-actions-api.test.mjs — Settings › General › Secret vault's routes, in process over the file-backed
// OS-store fake: the status carries the counts by kind (never a value or a name), and the actions (check, enable,
// reset) need a same-origin JSON request with a confirm. In a container every action answers 409 and the status is
// "not available" with no key store call.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _resetForTests } from '../src/core/db.mjs';
import { isVaultRef } from '../src/core/secrets/refs.mjs';
import { dropItem, readFakeCalls, writeFakeState } from './helpers/os-store-fake.mjs';
import { MIGRATE_LOCK_FILE } from '../src/core/secrets/files.mjs';
import { _resetSettingsVaultForTests } from '../src/core/secrets/settings-vault.mjs';
import { osItemName } from '../src/core/secrets/os-store.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_FLAGS', 'WORCA_TEST_OS_STORE', 'WORCA_TEST_STORE_TIMEOUT_MS', 'WORCA_CONTAINER'];
const KEY = 'sk-acme-vault-ui-0001';
let root, userHome, state, srv, base;
const prev = {};
const settingsFile = () => join(userHome, '.worca-cc', 'settings.json');

before(async () => {
  root = tmpDir('worca-vault-actions-');
  for (const k of KEYS) prev[k] = process.env[k];
  userHome = join(root, 'home');
  const worca = userHome;   // the default Worca home owns settings.json (settings-vault.mjs ownsSettingsHome)
  mkdirSync(join(userHome, '.worca-cc'), { recursive: true });
  writeFileSync(settingsFile(), JSON.stringify({ providers: { openai: { apiKey: KEY } } }, null, 2) + '\n', { mode: 0o600 });
  state = join(root, 'fake', 'state.json');
  writeFakeState(state, { state: 'available' });
  Object.assign(process.env, {
    HOME: userHome, USERPROFILE: userHome, WORCA_HOME: worca, WORCA_TEST_ALLOW_HOME_FALLBACK: '1',
    WORCA_TEST_OS_STORE: state, WORCA_TEST_STORE_TIMEOUT_MS: '300',
  });
  delete process.env.WORCA_FLAGS;
  delete process.env.WORCA_PROJECTS_ROOT;
  delete process.env.WORCA_CONTAINER;
  _resetForTests();
  const { app } = await import('../ui/server.mjs');
  srv = http.createServer(app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});

after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  _resetForTests();
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

const status = async () => (await fetch(`${base}/api/secrets/status`)).json();
const post = (path, body, headers = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('status: counts by kind, never a value or a key name', async () => {
  const s = await status();
  assert.equal(s.state, 'ready');
  assert.equal(s.counts.files.settings, 1);
  assert.equal(s.counts.vault.settings, 0);
  const text = JSON.stringify(s);
  assert.ok(!text.includes(KEY) && !text.includes('openai'), text);
});

test('actions: a confirm, JSON and the same origin are required', async () => {
  assert.equal((await post('/api/secrets/enable', {})).status, 400, 'no confirm');
  const notJson = await fetch(`${base}/api/secrets/enable`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'confirm' });
  assert.equal(notJson.status, 415);
  assert.equal((await post('/api/secrets/enable', { confirm: true }, { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post('/api/secrets/reset', {})).status, 400);
  assert.equal(JSON.parse(readFileSync(settingsFile(), 'utf8')).providers.openai.apiKey, KEY, 'nothing moved');
});

test('Check now, then Turn on: the check passes, the key moves, the counts follow; Reset refuses a readable vault', async () => {
  const c = await (await post('/api/secrets/check', {})).json();
  assert.equal(c.ok, true);
  const r = await post('/api/secrets/enable', { confirm: true });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.moved, 1);
  assert.ok(isVaultRef(JSON.parse(readFileSync(settingsFile(), 'utf8')).providers.openai.apiKey));
  assert.equal(body.status.counts.vault.settings, 1);
  assert.equal(body.status.counts.files.settings, 0);
  const reset = await post('/api/secrets/reset', { confirm: true });
  assert.equal(reset.status, 409);
});

test('Reset from Settings: its own route and confirm (no terminal prompt) move an unreadable vault aside; an agent caller is refused', async () => {
  const home = join(userHome, '.worca-cc');
  dropItem(state, osItemName(home));                   // the key item is gone: the vault cannot be opened
  const keep = { WORCA_AGENT_USER: process.env.WORCA_AGENT_USER, WORCA_AGENT_HOME: process.env.WORCA_AGENT_HOME };
  Object.assign(process.env, { WORCA_AGENT_USER: 'worca-agent', WORCA_AGENT_HOME: join(root, 'agent') });
  try {
    const agent = await post('/api/secrets/reset', { confirm: true });
    assert.equal(agent.status, 403, 'a possible agent caller never resets');
    assert.ok(existsSync(join(home, 'worca-vault.enc')));
  } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
  const r = await post('/api/secrets/reset', { confirm: true });
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.equal(body.outcome, 'moved');
  assert.equal(existsSync(join(home, 'worca-vault.enc')), false);
  assert.ok(readdirSync(home).some((f) => f.startsWith('worca-vault.enc.unreadable-')));
});

const settingsNow = () => JSON.parse(readFileSync(settingsFile(), 'utf8'));
const exported = () => writeFileSync(settingsFile(), JSON.stringify({ providers: { openai: { apiKey: KEY } }, secretVault: { enabled: false } }), { mode: 0o600 });

test('after an export: status off with no store call; a failed check keeps it off; Turn on turns it on and moves', async () => {
  _resetSettingsVaultForTests();   // the Reset case above dropped the key item this process had primed
  exported();
  const calls = readFakeCalls(state).length;
  const s = await status();
  assert.deepEqual([s.state, s.enabled, s.counts.files.settings], ['off', false, 1]);
  assert.equal(readFakeCalls(state).length, calls, 'the key store was not asked');

  writeFakeState(state, { state: 'available', failProbe: 'set-denied' });
  const refused = await post('/api/secrets/enable', { confirm: true });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, 'STORE_CHECK');
  assert.deepEqual(settingsNow().secretVault, { enabled: false }, 'a failed check leaves it off');

  writeFakeState(state, { state: 'available' });
  const on = await post('/api/secrets/enable', { confirm: true });
  const body = await on.json();
  assert.equal(on.status, 200, JSON.stringify(body));
  assert.deepEqual([body.moved, body.status.enabled, body.status.state], [1, true, 'ready']);
  assert.equal(settingsNow().secretVault, undefined);
  assert.ok(isVaultRef(settingsNow().providers.openai.apiKey));
});

test('Turn on while another process moves the keys: it stays on and says so', async () => {
  const home = join(userHome, '.worca-cc');
  rmSync(join(home, 'worca-vault.enc'), { force: true });
  exported();
  writeFileSync(join(home, MIGRATE_LOCK_FILE), JSON.stringify({ pid: process.ppid, token: 'foreign', at: new Date().toISOString() }));
  process.env.WORCA_TEST_MIGRATE_WAIT_MS = '100';
  try {
    const r = await post('/api/secrets/enable', { confirm: true });
    const body = await r.json();
    assert.equal(r.status, 409, JSON.stringify(body));
    assert.equal(body.code, 'MOVE_BUSY');
    assert.equal(body.error, 'The vault is on for new keys. Another Worca process is moving the keys. Try again in a minute.');
    assert.equal(settingsNow().secretVault, undefined);
  } finally {
    delete process.env.WORCA_TEST_MIGRATE_WAIT_MS;
    rmSync(join(home, MIGRATE_LOCK_FILE), { force: true });
  }
});

test('a vault left with the setting off: a failed Turn on is cleared by a passed Check', async () => {
  assert.equal((await post('/api/secrets/enable', { confirm: true })).status, 200, 'a vault to leave behind');
  const stored = settingsNow();
  writeFileSync(settingsFile(), JSON.stringify({ ...stored, secretVault: { enabled: false } }), { mode: 0o600 });
  const keep = readFileSync(state, 'utf8');
  writeFileSync(state, JSON.stringify({ ...JSON.parse(keep), failProbe: 'set-denied' }));
  assert.equal((await post('/api/secrets/enable', { confirm: true })).status, 409);
  assert.equal((await status()).reason, 'store-check');
  writeFileSync(state, keep);
  assert.equal((await (await post('/api/secrets/check', {})).json()).ok, true);
  const s = await status();
  assert.deepEqual([s.state, s.reason, s.enabled], ['ready', null, false]);
});

test('in a container: status says not available with no key store call, and every action answers 409', async () => {
  const before = readFakeCalls(state).length;
  process.env.WORCA_CONTAINER = '1';
  try {
    const s = await status();
    assert.equal(s.state, 'container');
    for (const p of ['/api/secrets/check', '/api/secrets/enable', '/api/secrets/reset']) {
      const r = await post(p, { confirm: true });
      assert.equal(r.status, 409, p);
      assert.equal((await r.json()).code, 'VAULT_CONTAINER');
    }
    assert.equal(readFakeCalls(state).length, before, 'the key store was not asked');
  } finally { delete process.env.WORCA_CONTAINER; }
});
