// test/computer-use-keys.test.mjs — which key a realtime session runs on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveCuProviderKey } from '../src/core/computer-use/keys.mjs';

const settings = (keys = {}, providers) => ({ computerUse: { keys }, ...(providers ? { providers } : {}) });

test('a provider key in settings wins; ${ENV} refs resolve against env', () => {
  assert.deepEqual(resolveCuProviderKey('gemini-live', { settings: settings({ 'gemini-live': 'g-key' }), env: {} }), { ok: true, token: 'g-key' });
  assert.deepEqual(resolveCuProviderKey('gemini-live', { settings: settings({ 'gemini-live': '${G}' }), env: { G: 'from-env' } }), { ok: true, token: 'from-env' });
});

test('openai-realtime falls back to providers.openai', () => {
  const s = settings({}, { openai: { apiKey: 'sk-openai' } });
  assert.deepEqual(resolveCuProviderKey('openai-realtime', { settings: s, env: {} }), { ok: true, token: 'sk-openai' });
  assert.equal(resolveCuProviderKey('openai-realtime', { settings: settings({ 'openai-realtime': 'own' }, { openai: { apiKey: 'sk-openai' } }), env: {} }).token, 'own');
});

test('gemini-live without its own key is noKey, even with an OpenAI key', () => {
  assert.deepEqual(resolveCuProviderKey('gemini-live', { settings: settings({}, { openai: { apiKey: 'sk' } }), env: {} }), { ok: false, code: 'noKey' });
});

test('the broker refuses realtime sessions', () => {
  const env = { WORCA_BROKER_URL: 'https://broker.example' };
  assert.deepEqual(resolveCuProviderKey('openai-realtime', { settings: settings({ 'openai-realtime': 'k' }), env }), { ok: false, code: 'broker' });
});

test('every resolveProviderSecret call passes env and the field', () => {
  const src = readFileSync(new URL('../src/core/computer-use/keys.mjs', import.meta.url), 'utf8');
  const calls = src.match(/resolveProviderSecret\([^)]*\)/g) ?? [];
  assert.ok(calls.length >= 1);
  for (const c of calls) assert.equal(c.split(',').length, 3, c);
});
