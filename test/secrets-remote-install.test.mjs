// test/secrets-remote-install.test.mjs — a native install with remote access (deployment `hosted`): the vault takes new
// keys, but nothing already in a file is moved. Turn on succeeds and says so, no surface offers or promises a move.
// In process over the file-backed OS-store fake.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _resetForTests } from '../src/core/db.mjs';
import { writeFakeState } from './helpers/os-store-fake.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { KEPT_IN_FILES_TEXT, vaultModel } from '../src/shared/secret-vault-view.mjs';

const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_FLAGS', 'WORCA_TEST_OS_STORE', 'WORCA_ALLOWED_HOSTS', 'WORCA_INSECURE_NO_IDENTITY_CHECK'];
const KEY = 'sk-acme-remote-0001';
const prev = {};
let root, userHome, srv, base;
const settingsFile = () => join(userHome, '.worca-cc', 'settings.json');
const settingsNow = () => JSON.parse(readFileSync(settingsFile(), 'utf8'));
const write = (obj) => writeFileSync(settingsFile(), JSON.stringify(obj), { mode: 0o600 });

before(async () => {
  root = tmpDir('worca-vault-remote-');
  for (const k of KEYS) prev[k] = process.env[k];
  userHome = join(root, 'home');
  mkdirSync(join(userHome, '.worca-cc'), { recursive: true });
  write({ secretVault: { enabled: false } });
  const state = join(root, 'fake', 'state.json');
  writeFakeState(state, { state: 'available' });
  Object.assign(process.env, {
    HOME: userHome, USERPROFILE: userHome, WORCA_HOME: userHome, WORCA_TEST_ALLOW_HOME_FALLBACK: '1', WORCA_TEST_OS_STORE: state,
    WORCA_ALLOWED_HOSTS: 'worca.example.com', WORCA_INSECURE_NO_IDENTITY_CHECK: '1',
  });
  delete process.env.WORCA_FLAGS;
  delete process.env.WORCA_PROJECTS_ROOT;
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

const enable = () => fetch(`${base}/api/secrets/enable`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ confirm: true }) });

test('Turn on with nothing in files: ok, the setting on, no note', async () => {
  const r = await enable();
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.deepEqual([body.ok, body.moved, body.note, body.status.enabled, body.status.moves], [true, 0, undefined, true, false]);
  assert.equal(settingsNow().secretVault, undefined);
});

test('Turn on with a key in a file: ok, the key stays, and the answer says why and what to do', async () => {
  write({ providers: { openai: { apiKey: KEY } }, secretVault: { enabled: false } });
  const r = await enable();
  const body = await r.json();
  assert.equal(r.status, 200, JSON.stringify(body));
  assert.deepEqual([body.moved, body.left, body.note], [0, 1, KEPT_IN_FILES_TEXT]);
  assert.equal(settingsNow().providers.openai.apiKey, KEY);
  assert.equal(body.status.enabled, true);
});

test('the card offers no move on such an install', () => {
  const base_ = { state: 'ready', vault: 'none', enabled: true, moves: false };
  for (const inVault of [0, 1]) {
    const m = vaultModel(base_, { vault: { settings: inVault }, files: { settings: 2 } });
    assert.deepEqual([m.state, m.primary], ['on', null], `in the vault: ${inVault}`);
    assert.match(m.detail, /stay there/);
  }
  const off = vaultModel({ state: 'off', enabled: false, moves: false }, { files: { settings: 1 } });
  assert.doesNotMatch(off.detail, /moves them/);
  const left = vaultModel({ ...base_, vault: 'readable', enabled: false }, { vault: { settings: 1 } });
  assert.doesNotMatch(left.detail, /moves them/);
});

test('the CLI status, the setup offer and the chat promise no move', async () => {
  write({ providers: { openai: { apiKey: KEY } } });
  const { statusLines } = await import('../src/core/secrets/status.mjs');
  const lines = statusLines({ label: 'Fake', backend: 'fake', state: 'ready', vault: 'none' }, { enabled: true, inFiles: 1, moves: false });
  assert.ok(lines.at(-1).endsWith(KEPT_IN_FILES_TEXT), lines.join('\n'));
  assert.doesNotMatch(lines.join('\n'), /next start/);

  const { vaultOffer } = await import('../src/core/secrets/offer.mjs');
  const offer = vaultOffer({ hint: { usable: true, label: 'Fake' }, last: null });
  assert.deepEqual([offer.offer, offer.state, offer.inFiles], [false, 'kept', 1]);

  const { secretsForChat, vaultLineFact } = await import('../src/core/ask/security-deps.mjs');
  const chat = await secretsForChat();
  assert.notEqual(chat.state, 'migration-pending');
  assert.match(chat.detail, /stay there/);
  assert.equal(await vaultLineFact(), 'on');

  const { cmdSecrets } = await import('../src/cli/secrets.mjs');
  const out = [];
  await cmdSecrets(['status'], { out: (l) => out.push(l), fail: (l) => out.push(l) });
  assert.doesNotMatch(out.join('\n'), /next start/);
  assert.match(out.join('\n'), /stay there/);
});
