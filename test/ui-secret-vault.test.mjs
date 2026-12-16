// test/ui-secret-vault.test.mjs — the secret vault's UI (docs/secrets.md, docs/design-system.md): the one state model,
// Settings › General › Secret vault over the real index.html, the Secrets at rest posture row, the setup assistant's
// choice and apply step, `worca setup`'s question, the note under secret fields and the proxy card's line. Counts only,
// never a value or a name; one primary per card; green only for a vault that is on; amber only where someone must act.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { vaultModel, kindsLine, secretsAtRestRow, SETTINGS_KEYS_IN_FILE_TEXT } from '../src/shared/secret-vault-view.mjs';
import { securityPosture } from '../src/core/security-posture.mjs';
import { paintSecretVault, loadSecretVaultCard, moveMessage } from '../ui/public/settings/secret-vault-card.mjs';
import { addVaultNote, forgetVaultNoteStatus, VAULT_NOTE_TEXT } from '../ui/public/settings/secret-vault-note.mjs';
import { vaultChoiceView } from '../ui/public/setup-assistant/step-models.mjs';
import { buildApplyBody } from '../ui/public/setup-assistant/answers.mjs';
import { statusLines } from '../src/core/secrets/status.mjs';
import { sidecarMode, VAULT_LOGIN_NOTE, SIDECAR_NOTE } from '../ui/public/settings-network-proxy.mjs';
import { keyStoreHint, vaultOffer } from '../src/core/secrets/offer.mjs';
import { planSetupApply } from '../src/core/setup/apply.mjs';
import { cmdSetup } from '../src/cli/setup.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const trackDom = useDomRelease(afterEach);
const counts = (vault = {}, files = {}) => ({ vault: { settings: 0, mcp: 0, plugin: 0, proxy: 0, ...vault }, files: { settings: 0, mcp: 0, plugin: 0, proxy: 0, ...files } });
const st = (over = {}) => ({ backend: 'fake', label: 'macOS Keychain', state: 'ready', vault: 'readable', checkedAt: '2026-11-26T10:00:00.000Z', counts: counts({ settings: 2, mcp: 1 }), ...over });

function page() {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const doc = dom.window.document;
  doc.documentElement.dataset.flags = '';
  return { doc, card: doc.getElementById('secret-vault-card') };
}

test('the model: each state has its words, its tone and at most one primary', () => {
  const cases = [
    [st(), 'on', 'On', 'ok', null],
    [st({ vault: 'none', counts: counts({}, { settings: 1 }) }), 'off', 'Off', 'neutral', 'turn-on'],
    [st({ counts: counts({ settings: 1 }, { mcp: 2 }) }), 'interrupted', 'Move not finished', 'attention', 'finish'],
    [st({ state: 'locked', vault: 'unknown' }), 'locked', 'Locked', 'attention', 'check'],
    [st({ state: 'unavailable', vault: 'none', counts: counts() }), 'unavailable', 'No key store', 'attention', 'check'],
    [st({ vault: 'unreadable' }), 'unreadable', 'Unreadable', 'attention', 'reset'],
    [{ state: 'container', label: 'Not available in a container' }, 'container', 'Not available', 'neutral', null],
  ];
  for (const [s, state, value, tone, primary] of cases) {
    const m = vaultModel(s, s.counts || {});
    assert.deepEqual([m.state, m.value, m.tone, m.primary], [state, value, tone, primary], state);
  }
  assert.equal(kindsLine(counts({ settings: 2, mcp: 1, proxy: 1 }).vault), '2 provider and model keys, 1 MCP secret, 1 proxy login');
});

test('Settings card: in the General pane after Security; loads with no flag', async () => {
  const { doc, card } = page();
  assert.equal(card.closest('.settings-pane').dataset.tab, 'general');
  assert.equal(card.previousElementSibling.id, 'security-card');
  assert.equal(card.dataset.flag, undefined);
  assert.equal(card.hidden, false);
  const urls = [];
  await loadSecretVaultCard(doc, { json: async (u) => { urls.push(u); return u === '/api/secrets/notice' ? { notice: null } : st(); } });
  assert.deepEqual(urls, ['/api/secrets/status', '/api/secrets/notice']);
  assert.equal(doc.getElementById('aboutSecretsRow'), null, 'the About row is gone: the card absorbed it');
});

test('off without a vault: State and Still in files, Turn on only; off with a vault left keeps Check now and Export', () => {
  const { card } = page();
  const buttons = () => [...card.querySelectorAll('.sv-actions button')].map((b) => b.textContent);
  const rows = () => [...card.querySelectorAll('.sv-row')].map((r) => r.dataset.row);
  const off = { backend: 'none', label: null, state: 'off', vault: 'none', checkedAt: '2026-11-26T10:00:00.000Z', enabled: false, counts: counts({}, { settings: 1 }) };
  assert.equal(paintSecretVault(card, off).detail, 'Saved keys are in their files, readable only by your user. Turn on keeps them in the vault.');
  assert.deepEqual(rows(), ['state', 'files']);
  assert.deepEqual(buttons(), ['Turn on']);
  paintSecretVault(card, { ...off, counts: counts() });
  assert.deepEqual(rows(), ['state']);
  const left = paintSecretVault(card, st({ enabled: false }));
  assert.deepEqual([left.state, left.value, left.primary], ['off', 'Off', 'turn-on']);
  assert.equal(left.detail, 'Keys in the vault still work. New keys you save go to their files. Turn on moves them into the vault.');
  assert.deepEqual(buttons(), ['Turn on', 'Check now', 'Export to files']);
  assert.match(vaultModel({ state: 'locked', label: 'macOS Keychain' }, counts()).detail, /Keys stay in their files, readable only by your user\.$/);
  assert.doesNotMatch(vaultModel({ state: 'locked', label: 'macOS Keychain' }, counts({ mcp: 1 })).detail, /Keys stay in their files/);
  assert.match(moveMessage({ label: 'macOS Keychain', counts: counts() }), /^New keys you save go into the vault\./);
});

test('a move that failed after Turn on: the alert does not say nothing changed; 0 moved reads Secret vault on', async () => {
  for (const outcome of ['MOVE_BUSY', 'ok']) {
    const { doc, card } = page();
    const toasts = [];
    const json = async (url) => {
      if (url === '/api/secrets/status') return { state: 'off', vault: 'none', enabled: false, counts: counts() };
      if (url === '/api/secrets/notice') return { notice: null };
      if (outcome === 'ok') return { ok: true, moved: 0, status: st() };
      throw Object.assign(new Error('x'), { body: { error: 'The vault is on for new keys.', code: outcome } });
    };
    await loadSecretVaultCard(doc, { json, confirm: async () => true, notify: (t) => toasts.push(t) });
    card.querySelector('[data-act="turn-on"]').click();
    await new Promise((r) => setTimeout(r, 20));
    if (outcome === 'ok') assert.equal(toasts[0].title, 'Secret vault on');
    else assert.doesNotMatch(card.querySelector('.card-alert').textContent, /Nothing changed/);
  }
});

test('Settings card: rows, one badge each, counts by kind, the time only in a tooltip, one primary', () => {
  const { card } = page();
  for (const s of [st(), st({ vault: 'none', counts: counts({}, { settings: 1 }) }), st({ counts: counts({ settings: 1 }, { plugin: 1 }) }), st({ vault: 'unreadable' })]) {
    paintSecretVault(card, s, { now: Date.parse('2026-11-26T10:05:00Z') });
    assert.ok(card.querySelectorAll('.btn-primary').length <= 1);
    for (const row of card.querySelectorAll('.sv-row')) assert.ok(row.querySelector('.drow-label'));
    for (const b of card.querySelectorAll('.badge')) assert.match(b.className, /\b(green|grey|amber)\b/);
    const visible = card.querySelector('#secretVaultBody').textContent;
    assert.ok(!visible.includes('2026-11-26'), 'no raw timestamp in visible text');
    assert.ok(!/openai|sk-/.test(visible), 'no key name or value');
  }
  paintSecretVault(card, st(), { now: Date.parse('2026-11-26T10:05:00Z') });
  assert.equal(card.querySelector('[data-row="state"] .badge').className.includes('green'), true, 'green only for a vault that is on');
  assert.equal(card.querySelector('[data-row="vault"] .drow-help').textContent, '2 provider and model keys, 1 MCP secret');
  assert.equal(card.querySelector('[data-row="checked"]').title, '2026-11-26T10:00:00.000Z');
  assert.equal(card.querySelector('[data-row="checked"] .sv-when').textContent, '5 min ago');
  assert.deepEqual([...card.querySelectorAll('.sv-actions button')].map((b) => b.textContent), ['Check now', 'Export to files']);
  paintSecretVault(card, st({ vault: 'none', counts: counts({}, { settings: 1 }) }));
  assert.deepEqual([...card.querySelectorAll('.sv-actions button')].map((b) => [b.textContent, b.classList.contains('btn-primary')]), [['Turn on', true], ['Check now', false]]);
  paintSecretVault(card, { state: 'container' });
  assert.equal(card.querySelector('.sv-actions'), null, 'no action in a container');
  assert.match(card.textContent, /credential broker/i);
});

test('Turn on: the confirm says what moves; a refusal shows in the card alert and survives the repaint', async () => {
  const { doc, card } = page();
  const asked = [];
  let enabled = 0;
  const json = async (url, body) => {
    if (url === '/api/secrets/status') return st({ vault: 'none', counts: counts({}, { settings: 2, proxy: 1 }) });
    if (url === '/api/secrets/notice') return { notice: null };
    if (url === '/api/secrets/enable') { enabled++; assert.deepEqual(body, { confirm: true }); throw Object.assign(new Error('x'), { body: { error: 'macOS Keychain did not pass its write and read check, so nothing was moved.' } }); }
    throw new Error(url);
  };
  await loadSecretVaultCard(doc, { json, confirm: async (o) => { asked.push(o); return true; }, notify: () => {} });
  card.querySelector('[data-act="turn-on"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(enabled, 1);
  assert.match(asked[0].message, /2 provider and model keys, 1 proxy login/);
  assert.match(card.querySelector('.card-alert').textContent, /Keys not moved.*Nothing changed/s);
  assert.match(moveMessage(st({ counts: counts({}, { mcp: 1 }) })), /1 MCP secret/);
});

test('Export: a danger confirm with the warning, then the command to copy; no request is sent', async () => {
  const { doc, card } = page();
  const urls = [];
  let opts = null;
  await loadSecretVaultCard(doc, { json: async (u) => { urls.push(u); return u === '/api/secrets/notice' ? { notice: null } : st(); },
    confirm: async (o) => { opts = o; return true; }, notify: () => {} });
  card.querySelector('[data-act="export"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(opts.danger, true);
  assert.match(JSON.stringify(opts.message), /plain text/);
  assert.equal(card.querySelector('.sv-export .copy-btn-text').textContent, 'worca secrets export');
  assert.deepEqual(urls, ['/api/secrets/status', '/api/secrets/notice'], 'export has no HTTP door');
});

test('Secrets at rest: Vault (green) natively, Files (0600) without it, files in a container; always a row', () => {
  const on = secretsAtRestRow({ container: false, vaultOn: true });
  assert.deepEqual([on.value, on.tone], ['Vault', 'ok']);
  assert.equal(secretsAtRestRow({ container: false, vaultOn: false }).value, 'Files (0600)');
  assert.match(secretsAtRestRow({ container: true, vaultOn: false }).detail, /not available in a container/);
  const p = securityPosture({ env: {}, secretVault: { container: false, vaultOn: true } });
  assert.equal(p.rows.at(-1).id, 'secrets');
  const remote = securityPosture({ env: {}, remoteMode: true, secretVault: { container: false, vaultOn: true } });
  assert.equal(remote.rows.find((r) => r.id === 'secrets').value, 'Vault', 'a native install with remote access keeps its vault');
  assert.equal(securityPosture({ env: {} }).rows.some((r) => r.id === 'secrets'), false, 'no facts: no row');
});

test('detection asks no key store: the hint and the offer read only the place, the setting, the fake state and the files', () => {
  assert.equal(keyStoreHint({ env: { NODE_TEST_CONTEXT: 'child-v8' } }).usable, false, 'a test never reaches the real store');
  assert.equal(keyStoreHint({ env: { WORCA_BOX: 'hardened' } }).reason, 'container');
  assert.equal(keyStoreHint({ env: {}, platform: 'darwin', keyring: () => ({}) }).label, 'macOS Keychain');
  assert.equal(keyStoreHint({ env: {}, platform: 'darwin', keyring: () => null }).usable, false);
  assert.equal(vaultOffer({ env: { WORCA_CONTAINER: '1' } }).state, 'container');
  const none = counts();
  const maybe = { kind: 'secret-service', label: 'Secret Service', usable: 'maybe' };
  assert.equal(vaultOffer({ env: {}, hint: maybe, counts: none, last: null }).state, 'unavailable', 'never says On without a key store');
  assert.equal(vaultOffer({ env: {}, hint: maybe, counts: none, last: { state: 'ready' } }).state, 'on');
  assert.equal(vaultOffer({ env: {}, hint: maybe, counts: counts({}, { mcp: 1 }), last: null }).offer, true);
  assert.equal(vaultOffer({ env: {}, hint: { ...maybe, usable: true }, counts: none, last: { state: 'unavailable' } }).state, 'unavailable');
});

test('setup assistant: the choice shows only with an offer; Move sends access.vault, which plans the vault-move step', async () => {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>'));
  const doc = dom.window.document;
  assert.equal(vaultChoiceView(doc, { vault: null }), null);
  assert.equal(vaultChoiceView(doc, { vault: { state: 'container' } }), null);
  assert.equal(vaultChoiceView(doc, { vault: { state: 'disabled', offer: false } }), null);
  const offer = { offer: true, state: 'off', label: 'macOS Keychain', inFiles: 3 };
  const picks = [];
  const s = vaultChoiceView(doc, { vault: offer, value: undefined, onPick: (v) => picks.push(v) });
  assert.equal(s.querySelector('.sg-keys-pick button[aria-pressed="true"] .sg-tile-name').textContent, 'In files', 'skippable: In files is the default');
  assert.equal(s.querySelector('.sg-keys-pick button[aria-pressed="true"] .sg-keys-line').textContent, '3 saved secrets stay in their files, readable only by your user.');
  assert.ok(s.querySelector('a[href*="secrets.md"]'));
  const press = (box, text) => [...box.querySelectorAll('.sg-keys-pick button')].find((b) => b.querySelector('.sg-tile-name').textContent === text).dispatchEvent(new dom.window.Event('click'));
  press(s, 'In the vault');
  press(vaultChoiceView(doc, { vault: offer, value: 'move', onPick: (v) => picks.push(v) }), 'In files');
  assert.deepEqual(picks, ['move', undefined], 'In the vault sends move; In files sends nothing (Keep is the default)');
  const on = vaultChoiceView(doc, { vault: { offer: false, state: 'on', label: 'macOS Keychain' } });
  assert.equal(on.querySelector('.sg-tile-name').textContent, 'Secret vault is on');
  const answers = { network: { mode: 'direct' }, access: { claude: true, copilot: false, openai: false, anthropic: false, importModels: [], vault: 'move' },
    models: { modelRoles: {}, testRoles: false }, work: {} };
  assert.equal(buildApplyBody({ providers: {}, settings: {} }, answers).access?.vault, 'move');
  const plan = await planSetupApply({ access: { vault: 'move' } }, { readSettings: () => ({}), checkProxy: async () => ({}) });
  assert.deepEqual(plan.steps.map((x) => x.id), ['vault-move']);
  await assert.rejects(planSetupApply({ access: { vault: 'yes' } }, { readSettings: () => ({}), checkProxy: async () => ({}) }), (e) => e.field === 'access.vault');
});

test('worca setup: asks once when there is something to move; y adds the vault-move step', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Readable, Writable } = await import('node:stream');
  const file = join(tmpDir('worca-setup-vault-'), 'team.json');
  writeFileSync(file, JSON.stringify({ version: 1, fields: {} }));
  const asked = [];
  const prompt = new Writable({ write(c, _e, cb) { asked.push(String(c)); cb(); } });
  const input = Readable.from(['\n'.repeat(9) + 'n\n']);
  const out = [];
  await cmdSetup(['--from', file], { out: (s) => out.push(s), err: () => {}, input, prompt, settings: () => ({}),
    catalog: async () => [], claudeAuth: async () => 'signed-in', vault: async () => ({ offer: true, inFiles: 2, label: 'macOS Keychain' }) });
  assert.ok(asked.some((q) => /Move the 2 saved secrets into the secret vault \(key in macOS Keychain\)\? \[y\/N\]/.test(q)), asked.join(''));
});

test('the field note: shown while the vault takes saves, never in a container or with the setting off', async () => {
  for (const [state, want] of [['ready', true], ['container', false], ['locked', false]]) {
    forgetVaultNoteStatus();
    const { doc } = page();
    const wrap = doc.createElement('div'); const input = doc.createElement('input'); wrap.append(input); doc.body.append(wrap);
    addVaultNote(input, { fetchFn: async () => ({ ok: true, json: async () => ({ state, vault: 'readable' }) }) });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(wrap.querySelector('.sv-field-note')?.textContent === VAULT_NOTE_TEXT, want, state);
  }
  forgetVaultNoteStatus();
  const { doc } = page();
  const wrap = doc.createElement('div'); const input = doc.createElement('input'); wrap.append(input); doc.body.append(wrap);
  addVaultNote(input, { fetchFn: async () => ({ ok: true, json: async () => ({ state: 'ready', vault: 'readable', enabled: false }) }) });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(wrap.querySelector('.sv-field-note'), null);
  forgetVaultNoteStatus();
});

test('a Worca home that keeps settings keys in settings.json: no note on a settings key field, and the words say so', async () => {
  forgetVaultNoteStatus();
  const { doc } = page();
  const field = () => { const w = doc.createElement('div'); const i = doc.createElement('input'); w.append(i); doc.body.append(w); return i; };
  const status = { state: 'ready', vault: 'readable', enabled: true, settingsKeys: false };
  const fetchFn = async () => ({ ok: true, json: async () => status });
  const key = field(); const other = field();
  addVaultNote(key, { fetchFn, settingsKey: true });
  addVaultNote(other, { fetchFn });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(key.parentElement.querySelector('.sv-field-note'), null);
  assert.equal(other.parentElement.querySelector('.sv-field-note')?.textContent, VAULT_NOTE_TEXT);
  forgetVaultNoteStatus();

  const has = (t) => assert.ok(t.includes(SETTINGS_KEYS_IN_FILE_TEXT), t);
  for (const s of [status, { ...status, state: 'off' }]) has(vaultModel(s, {}).detail);
  assert.equal(vaultModel({ ...status, settingsKeys: true }, {}).detail.includes(SETTINGS_KEYS_IN_FILE_TEXT), false);
  has(moveMessage(status));
  has(secretsAtRestRow({ container: false, vaultOn: true, settingsKeys: false }).detail);
  assert.ok(statusLines({ state: 'ready', label: 'K', vault: 'readable' }, { settingsKeys: false }).includes(SETTINGS_KEYS_IN_FILE_TEXT));
  assert.equal(statusLines({ state: 'ready', label: 'K', vault: 'readable' }).includes(SETTINGS_KEYS_IN_FILE_TEXT), false);
  has(vaultChoiceView(doc, { vault: { offer: false, state: 'on', label: 'K', settingsKeys: false } }).textContent);
});

test('proxy card: natively with the login in the vault it says so; in a container it keeps saying the sidecar', () => {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>'));
  const doc = dom.window.document;
  const f = { where: doc.createElement('small'), loginRows: [], fixedRow: null, login: {}, logout: {}, save: {}, detect: {}, test: {}, enabled: {}, host: {}, port: {}, auth: { value: 'auto' }, noProxy: {}, connectS: {}, authS: {}, idleS: {} };
  sidecarMode(f, { loginInVault: true });
  assert.deepEqual([f.where.hidden, f.where.textContent], [false, VAULT_LOGIN_NOTE]);
  sidecarMode(f, { sidecar: true, loginInVault: true });
  assert.equal(f.where.textContent, SIDECAR_NOTE);
  sidecarMode(f, {});
  assert.equal(f.where.hidden, true);
});
