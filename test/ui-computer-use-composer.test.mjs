// test/ui-computer-use-composer.test.mjs — the Computer use card on the canvas: spawn defaults, the inspector's fields
// (priced realtime models only, the attended note), the flag gate, and edits that land in config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open } from './helpers/composer-shell.mjs';
import { renderNodeInspector } from '../ui/public/graph/inspector.mjs';

const ports = () => ({ inputs: [], outputs: [] });
const panel = (s) => s.el.insBody.querySelector('.ins-panel');
const field = (s, name) => s.el.insBody.querySelector(`[data-field="${name}"]`);
const edit = (s, name, value) => {
  const el = field(s, name);
  el.value = value;
  el.dispatchEvent(new s.win.Event('change', { bubbles: true }));
};
import { REALTIME_PRICES } from '../src/core/list-prices.mjs';
const opts = (doc) => ({ template: { nodes: [], wires: [] }, portsFn: ports, realtimePrices: REALTIME_PRICES, doc });
const card = (config) => ({ id: 'n_cu', kind: 'computer-use', config });

test('spawning a computer-use card starts attended on the settings default provider', async () => {
  const s = await open({ template: null });
  s.c.setModels({ computerUse: { defaultProvider: 'openai-realtime', prices: REALTIME_PRICES } });
  const node = s.c.spawn({ kind: 'computer-use' });
  assert.equal(node.kind, 'computer-use');
  assert.deepEqual(node.config, { mode: 'attended', provider: 'openai-realtime' });
});

test('flag off: the card renders its head but no fields; on: all fields, the note, and priced realtime models only', async () => {
  const s = await open({ template: null });
  const off = renderNodeInspector(card({}), opts(s.doc));
  assert.equal(off.querySelector('[data-field]'), null);
  s.doc.documentElement.dataset.flags = 'computerUse';
  const on = renderNodeInspector(card({ provider: 'openai-realtime' }), opts(s.doc));
  assert.deepEqual([...on.querySelectorAll('[data-field]')].map((e) => e.dataset.field),
    ['goal', 'mode', 'provider', 'model', 'judgeModel', 'app', 'maxActions', 'maxMinutes', 'budgetUsd']);
  assert.match(on.textContent, /Move the mouse or press Esc twice to take control\./);
  const models = [...on.querySelector('[data-field="model"]').options];
  assert.deepEqual(models.map((o) => o.value), ['gpt-realtime', 'gpt-realtime-mini']);
  assert.ok(models.every((o) => /\$[\d.]+ in \/ \$[\d.]+ out/.test(o.textContent)));
  assert.deepEqual([...on.querySelector('[data-field="judgeModel"]').options].map((o) => o.value), ['gpt-4.1-mini']);
  assert.deepEqual([...on.querySelector('[data-field="mode"]').options].map((o) => o.textContent),
    ['Attended on this computer', 'Unattended in a sandbox']);
});

test('realtime models never reach an agent model picker', async () => {
  const s = await open({ template: null });
  s.c.setModels({ models: [{ id: 'sonnet', label: 'Sonnet' }] });
  const agent = renderNodeInspector({ id: 'n_a', kind: 'agent', key: 'planner', config: {} }, { ...opts(s.doc), models: [{ id: 'sonnet', label: 'Sonnet' }], meta: { key: 'planner' } });
  assert.doesNotMatch(agent.textContent, /gpt-realtime|gemini-live/);
});

test('editing the card writes config: text, numbers (empty clears), and a provider switch drops model picks', async () => {
  const s = await open({ template: null });
  s.doc.documentElement.dataset.flags = 'computerUse';
  s.c.setModels({ computerUse: { prices: REALTIME_PRICES } });
  const node = s.c.spawn({ kind: 'computer-use' });
  assert.ok(panel(s), 'the inspector is painted for the spawned card');
  edit(s, 'goal', 'Open Notes');
  edit(s, 'model', 'gemini-live-2.5-flash-native-audio');
  edit(s, 'maxActions', '50');
  edit(s, 'budgetUsd', '1.5');
  assert.deepEqual(node.config, { mode: 'attended', provider: 'gemini-live', goal: 'Open Notes', model: 'gemini-live-2.5-flash-native-audio', maxActions: 50, budgetUsd: 1.5 });
  edit(s, 'maxActions', '');
  assert.equal('maxActions' in node.config, false);
  edit(s, 'provider', 'openai-realtime');
  assert.equal(node.config.provider, 'openai-realtime');
  assert.equal('model' in node.config, false);
  assert.deepEqual([...field(s, 'model').options].map((o) => o.value), ['gpt-realtime', 'gpt-realtime-mini']);
});

test('Sandbox field: shown only when Mode is Unattended; Automatic clears it, Docker and E2B write it', async () => {
  const s = await open({ template: null });
  s.doc.documentElement.dataset.flags = 'computerUse';
  s.c.setModels({ computerUse: { prices: REALTIME_PRICES } });
  const node = s.c.spawn({ kind: 'computer-use' });
  assert.equal(field(s, 'sandbox'), null);
  edit(s, 'mode', 'unattended');
  assert.deepEqual([...field(s, 'sandbox').options].map((o) => [o.value, o.textContent]), [['', 'Automatic'], ['docker', 'Docker'], ['e2b', 'E2B']]);
  edit(s, 'sandbox', 'e2b');
  assert.equal(node.config.sandbox, 'e2b');
  edit(s, 'sandbox', '');
  assert.equal('sandbox' in node.config, false);
  edit(s, 'mode', 'attended');
  assert.equal(field(s, 'sandbox'), null);
});
