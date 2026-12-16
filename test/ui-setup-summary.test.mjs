// test/ui-setup-summary.test.mjs
// Settings › General › Setup assistant: the saved setup in five rows (setupSummary in setup-assistant/answers.mjs,
// painted by setup-assistant/summary.mjs): runs start on, the network, and the model of each job on that harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { setupSummary } from '../ui/public/setup-assistant/answers.mjs';
import { paintSetupSummary } from '../ui/public/setup-assistant/summary.mjs';

const CATALOG = [{ id: 'opus', label: 'Claude Opus 5.5' }, { id: 'sonnet', label: 'Claude Sonnet 5.5' }, { id: 'haiku', label: 'Claude Haiku 5.5' },
  { id: 'gpt', label: 'GPT-6 Sol' }];
const saved = (settings = {}, proxy = {}) => ({ settings: { claudeAuth: 'ok', ...settings }, proxy: { settings: proxy }, providers: {}, catalog: CATALOG });
const values = (rows) => Object.fromEntries(rows.map((r) => [r.label, r.value]));

test('setupSummary: Claude Code, direct, the saved jobs with effort; an empty job reads Worca\'s default', () => {
  const rows = setupSummary(saved({
    modelRoles: { claude: { deep: { model: 'opus', effort: 'high' }, everyday: { model: 'sonnet' } } },
    roleDefaults: { claude: { deep: { model: 'opus' }, everyday: { model: 'sonnet' }, quick: { model: 'haiku' } } },
  }));
  assert.deepEqual(rows.map((r) => r.key), ['harness', 'network', 'deep', 'everyday', 'quick']);
  assert.deepEqual(values(rows), { 'Runs start on': 'Claude Code', Network: 'Direct',
    'Deep thinking': 'Claude Opus 5.5 at High', 'Everyday tasks': 'Claude Sonnet 5.5', 'Quick jobs': 'Claude Haiku 5.5' });
});

test('setupSummary: runs on Codex behind a proxy; a job left to the tool and one with no model', () => {
  const rows = setupSummary(saved({ runEngine: 'codex', modelRoles: { codex: { deep: { model: 'gpt' }, everyday: { cliDecides: true } } } },
    { enabled: true, upstream: 'http://proxy.acme.example:3128' }));
  assert.deepEqual(values(rows), { 'Runs start on': 'OpenAI Codex', Network: 'Corporate proxy, proxy.acme.example:3128',
    'Deep thinking': 'GPT-6 Sol', 'Everyday tasks': 'Let Codex decide', 'Quick jobs': 'No model' });
});

test('paintSetupSummary: a tile per fact with its mark (harness, network icon, model) and the effort apart; a failed read hides it', async () => {
  const { window } = new JSDOM('<div id="s" hidden></div>'); const doc = window.document; const node = doc.getElementById('s');
  const data = { '/api/settings': { modelRoles: { claude: { deep: { model: 'opus', effort: 'high' }, everyday: { model: 'sonnet' } } } }, '/api/proxy/status': { settings: { enabled: true, upstream: 'http://proxy.acme.example:3128' } },
    '/api/providers': {}, '/api/config': { models: CATALOG } };
  await paintSetupSummary(doc, node, async (u) => ({ ok: true, status: 200, data: data[u] }));
  assert.equal(node.hidden, false);
  const tiles = [...node.querySelectorAll('.gs-sum-tile')];
  for (const t of tiles) assert.deepEqual([...t.querySelector('.gs-sum-text').children].map((c) => c.className), ['gs-sum-value', 'gs-sum-label'], 'the answer on top, in bold; what it is under it');
  assert.deepEqual(tiles.map((t) => !!t.querySelector(':scope > .gs-sum-foot > .gs-sum-effort .ic')), [false, false, true, true, false], 'a job with a model: its effort in a foot band, led by the gauge');
  assert.deepEqual(tiles.map((t) => `${t.dataset.key}|${t.querySelector('.gs-sum-label').textContent}|${t.querySelector('.gs-sum-value').textContent}|${t.querySelector('.gs-sum-effort')?.textContent || ''}`),
    ['harness|Runs start on|Claude Code|', 'network|Network|Corporate proxy, proxy.acme.example:3128|', 'deep|Deep thinking|Claude Opus 5.5|High', 'everyday|Everyday tasks|Claude Sonnet 5.5|Default', 'quick|Quick jobs|No model|']);
  assert.equal(tiles[3].querySelector('.gs-sum-effort').title, 'Claude Code picks the effort', 'no effort set: Default, as the guide shows it');
  assert.ok(tiles.every((t) => t.querySelector('.mdl-mark')), 'every tile has a mark');
  assert.deepEqual(tiles.map((t) => t.classList.contains('wide')), [true, true, false, false, false], 'harness and network share a row; the jobs share the next');
  assert.equal(tiles[2].title, 'Deep thinking: Claude Opus 5.5 at High');
  await paintSetupSummary(doc, node, async (u) => (u === '/api/settings' ? { ok: false, status: 500, data: {} } : { ok: true, status: 200, data: data[u] }));
  assert.equal(node.hidden, true);
});
