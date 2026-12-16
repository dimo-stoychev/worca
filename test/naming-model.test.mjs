import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateNamingUsd, resolveNamingModel } from '../src/core/naming.mjs';

const CLAUDE = { kind: 'signin', engine: 'claude' };
const row = (id, extra = {}) => ({ id, label: id, efforts: ['low', 'medium', 'high'], engine: 'claude', connection: CLAUDE, harnesses: ['claude'], ...extra });

test('estimateNamingUsd prices about 300 tokens in and 30 out; null when unpriced', () => {
  const rows = [row('claude-haiku-5-5')];
  assert.ok(Math.abs(estimateNamingUsd({ model: 'claude-haiku-5-5' }, rows) - (300 * 0.1 + 30 * 0.5) / 1e6) < 1e-12);
  assert.equal(estimateNamingUsd({ model: 'nope' }, rows), null);
  assert.equal(estimateNamingUsd(null, rows), null);
});
test('resolveNamingModel: the job pick while the catalog carries it (catalog casing, effort clamped); no cheapest-ready pick', () => {
  const rows = [row('claude-opus-5-5'), row('claude-haiku-5-5', { efforts: ['minimal', 'low'] }), row('claude-sonnet-5-5')];
  const set = resolveNamingModel({ model: 'CLAUDE-SONNET-5-5', effort: 'high', source: 'slot' }, rows, () => null);
  assert.deepEqual(set, { model: 'claude-sonnet-5-5', effort: 'high', source: 'settings', stale: null, refusal: null }, 'catalog casing');
  const noEffort = resolveNamingModel({ model: 'claude-haiku-5-5', effort: 'high', source: 'slot' }, rows, () => null);
  assert.equal(noEffort.effort, null, 'an effort the model does not offer is dropped');
  const dflt = resolveNamingModel({ model: 'claude-haiku-5-5', effort: 'low', source: 'worca-default' }, rows, () => null);
  assert.deepEqual(dflt, { model: 'claude-haiku-5-5', effort: 'low', source: 'default', stale: null, refusal: null });
  const role = resolveNamingModel({ model: 'claude-opus-5-5', effort: 'low', source: 'role' }, rows, () => null);
  assert.deepEqual([role.model, role.source], ['claude-opus-5-5', 'role']);
  assert.deepEqual(resolveNamingModel({ model: 'gone', source: 'slot' }, rows, () => null), { model: null, effort: null, source: 'default', stale: 'gone', refusal: null });
  assert.deepEqual(resolveNamingModel({ model: null }, [], () => null), { model: null, effort: null, source: 'default', stale: null, refusal: null });
});

test('no stored pick: the Quick role, else Worca\'s default; no cheapest-ready pick', async () => {
  const { resolveJobModel } = await import('../src/core/model-roles.mjs');
  const rows = [row('claude-opus-5-5'), row('claude-haiku-5-5', { efforts: ['minimal', 'low'] }), row('claude-haiku-4-5')];
  const base = { owners: () => ['claude'], claudeAuth: 'signed-in', own: null };
  assert.equal(resolveNamingModel(resolveJobModel('naming', { ...base, roles: { claude: { quick: { model: 'claude-opus-5-5' } } } }), rows).model, 'claude-opus-5-5');
  assert.equal(resolveNamingModel(resolveJobModel('naming', { ...base, roles: {} }), rows).model, 'claude-haiku-5-5');
});

test('a refusal answers fallback without spawning', async () => {
  const { suggestNames } = await import('../src/core/naming.mjs');
  const calls = [];
  const refusal = { code: 'model-role-unset', role: 'quick', message: 'Set the Quick jobs role in Models › Jobs.' };
  const r = await suggestNames({ prompt: 'Add a README badge' }, { settings: () => ({ types: ['feat'], suggestTitle: true, suggestBranch: true, pattern: '{type}/{slug}' }),
    pickModel: async () => ({ model: null, refusal }), run: async (o) => { calls.push(o); return { text: '{}' }; } });
  assert.deepEqual([r.source, r.error], ['fallback', refusal.message]);
  assert.equal(calls.length, 0);
});

test('"Let Claude Code decide": run naming and group naming run with no model flag (never the fallback); an effort-only slot keeps its effort', async () => {
  const { suggestNames, suggestGroupName, namingRuns } = await import('../src/core/naming.mjs');
  const cli = resolveNamingModel({ model: null, effort: 'high', source: 'cli-decides', stale: null, refusal: null }, [row('claude-haiku-5-5')]);
  assert.deepEqual(cli, { model: null, effort: 'high', source: 'cli-decides', stale: null, refusal: null });
  assert.equal(namingRuns(cli), true);
  assert.equal(namingRuns(resolveNamingModel({ model: null, source: 'none', refusal: { code: 'model-role-unset', message: 'x' } }, [])), false, 'a refusal never runs');
  assert.equal(namingRuns(resolveNamingModel({ model: 'gone', source: 'slot' }, [])), false, 'a stale stored id never runs');
  const calls = [];
  const named = await suggestNames({ prompt: 'Add a README badge' }, { settings: () => ({ types: ['feat'], suggestTitle: true, suggestBranch: true, pattern: '{type}/{slug}' }),
    pickModel: async () => cli, run: async (o) => { calls.push(o); return { text: '{"title":"Add a README badge","type":"feat","slug":"readme-badge"}' }; } });
  assert.equal(named.source, 'model', JSON.stringify(named));
  const group = await suggestGroupName({ chats: [{ title: 'Docs', firstMessage: 'Fix the README' }] },
    { pickModel: async () => cli, run: async (o) => { calls.push(o); return { text: '{"name":"Docs work"}' }; } });
  assert.deepEqual([group.source, group.name], ['model', 'Docs work']);
  assert.deepEqual(calls.map((o) => [o.model, o.effort]), [[undefined, 'high'], [undefined, 'high']], 'no --model; the slot effort');
});
