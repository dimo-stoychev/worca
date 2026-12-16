// test/settings-computer-use.test.mjs — the `computerUse` machine settings: everything off by default,
// a realtime API key is only ever a ${VAR} reference or a vault secret, the real desktop needs an acknowledgement.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';
import { useTempHome } from './helpers/temp-home.mjs';

const home = tmpDir('worca-cu-settings-');
process.env.HOME = home; process.env.USERPROFILE = home;
useTempHome(after);
const S = await import('../src/core/settings.mjs');

const write = (obj) => { mkdirSync(join(home, '.worca-cc'), { recursive: true }); writeFileSync(S.settingsFile(), JSON.stringify(obj)); };
const base = { realDesktop: false, realDesktopAckAt: null, halted: false, haltedAt: null, haltedBy: null, runtimeBin: null,
  keys: { 'gemini-live': null, 'openai-realtime': null }, defaultProvider: 'gemini-live', defaultModel: null };

test('defaults: everything is off', () => {
  write({});
  assert.deepEqual(S.computerUseSettings(), base);
});

test('a literal realtime key is refused with the exact message; ${VAR} and vault references are accepted', () => {
  assert.throws(() => S.assertComputerUseInput({ ...base, keys: { ...base.keys, 'gemini-live': 'AIza-literal' } }),
    { message: 'computerUse.keys.gemini-live must be a ${VAR} reference or a vault secret; worca never stores a realtime API key in settings.json' });
  const vault = 'worca:vault:v1:' + 'A'.repeat(22);
  const ok = S.assertComputerUseInput({ ...base, keys: { 'gemini-live': '${GEMINI_KEY}', 'openai-realtime': vault } });
  assert.deepEqual(ok.keys, { 'gemini-live': '${GEMINI_KEY}', 'openai-realtime': vault });
});

test('realDesktop on needs an acknowledgement time; the runtime binary must be absolute; the provider is one of two', () => {
  assert.throws(() => S.assertComputerUseInput({ ...base, realDesktop: true }), /realDesktopAckAt/);
  assert.equal(S.assertComputerUseInput({ ...base, realDesktop: true, realDesktopAckAt: '2026-12-16T10:00:00.000Z' }).realDesktop, true);
  assert.throws(() => S.assertComputerUseInput({ ...base, runtimeBin: 'bin/rt' }), /runtimeBin/);
  assert.throws(() => S.assertComputerUseInput({ ...base, defaultProvider: 'nope' }), /defaultProvider/);
});

test('stored keys are masked on read; invalid stored data falls back to off', () => {
  write({ computerUse: { ...base, keys: { 'gemini-live': '${GEMINI_KEY}', 'openai-realtime': null } } });
  const m = S.computerUseSettingsMasked();
  assert.equal(m.keys['openai-realtime'], null);
  assert.match(m.keys['gemini-live'], /^•+/);
  assert.ok(!JSON.stringify(m).includes('GEMINI_KEY'));
  write({ computerUse: { realDesktop: true, keys: { 'gemini-live': 'literal' } } });
  assert.deepEqual(S.computerUseSettings(), base);
});

test('setComputerUse stores the shape and null clears it; the key is a POST key', async () => {
  write({});
  await S.setComputerUse({ ...base, defaultModel: 'm1' });
  assert.equal(S.computerUseSettings().defaultModel, 'm1');
  assert.deepEqual(S.computerUseStoreShape(S.computerUseSettings()), { ...base, defaultModel: 'm1' });
  await S.setComputerUse(null);
  assert.deepEqual(S.computerUseSettings(), base);
  assert.ok(S.SETTINGS_POST_KEYS.includes('computerUse'));
});
