// test/ui-settings-workspace-scan.test.mjs — Settings › Runs › Workspaces (the scan models card).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { lastToast, edit } from './helpers/feedback.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { ENGINE_NAMES, engineChoiceLabel, engineLabel } from '../src/shared/engine-switch.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));

const CATALOG = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['medium', 'high', 'xhigh', 'max'], harnesses: ['claude'] },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', efforts: ['medium', 'high', 'xhigh', 'max'], harnesses: ['claude'] },
  { id: 'gpt-5.5', label: 'GPT-5.5', efforts: [], harnesses: ['codex'] },
  { id: 'dual-max', label: 'Dual', efforts: ['none', 'medium', 'high', 'max'], harnesses: ['claude', 'codex'] },
];
const DEFAULTS = { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' };
const SETTINGS = {
  autoWorkflowModel: '', autoWorkflowModelEffective: { model: 'claude-sonnet-5', source: 'default' },
  workspaceScan: null, workspaceScanDefault: DEFAULTS, runEngine: null,
  app: {}, theme: {}, chat: {},
};

const settle = async (window, n = 3) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };

async function boot({ configOk = true } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} addEventListener() {} };
  const posts = [];
  const box = { settings: { ...SETTINGS } };
  window.fetch = (url, opts = {}) => {
    const u = String(url);
    const method = (opts.method || 'GET').toUpperCase();
    if (u.includes('/api/settings')) {
      if (method === 'POST') {
        const body = JSON.parse(opts.body);
        posts.push(body);
        box.settings = { ...box.settings, ...body };
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ ...box.settings }) });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ ...box.settings }) });
    }
    if (u.includes('/api/budget'))
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ pipelineLimitUsd: null, totalLimitUsd: null, resetPeriod: 'monthly', windowStartMs: 0, windowEndMs: 0, msUntilReset: 0, windowSpendUsd: 0, allTimeSpendUsd: 0, remainingUsd: null, blocked: false }) });
    if (u.includes('/api/projects'))
      return Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: [] }) });
    if (!configOk) return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'catalog unreachable' }) });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: CATALOG, efforts: ['medium', 'high'] }) });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch { /* keep */ }
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const openSettings = async () => {
    window.location.hash = 'settings';
    window.dispatchEvent(new window.Event('hashchange'));
    await tick(); await tick(); await tick();
  };
  const setSettings = (patch) => { box.settings = { ...SETTINGS, ...patch }; };
  return { window, posts, tick, openSettings, setSettings };
}

const vals = (doc) => ['wsScanModel', 'wsScanEffort', 'wsAgentModel', 'wsAgentEffort'].map((id) => doc.getElementById(id).value);

test('the Workspaces card (Runs tab) shows the defaults; Save posts the four picks, Use default posts null, a scan model change repaints its efforts', async () => {
  const { window, openSettings, posts, tick } = await boot(); await openSettings();
  const doc = window.document;
  await checkRows([
    { name: 'the Workspaces card sits on the Runs tab between Machine load and Wait for the network and shows the defaults', run: async () => {
      const runsIds = [...doc.querySelectorAll('.settings-pane[data-tab="runs"] section.card.settings-card')].map((c) => c.id);
      assert.deepEqual(runsIds, ['budget-settings-card', 'smart-naming-settings-card', 'night-settings-card', 'schedule-settings-card', 'chat-settings-card', 'sync-settings-card', 'pr-settings-card', 'actions-settings-card', 'run-limits-settings-card', 'ws-scan-models-card', 'network-wait-settings-card', 'network-proxy-settings-card', 'e2b-settings-card']);
      assert.equal(doc.querySelector('#ws-scan-models-card h2').textContent.trim(), 'Workspaces');
      assert.equal(doc.getElementById('ws-scan-models-card').dataset.minLevel, 'advanced');
      assert.deepEqual(vals(doc), ['claude-sonnet-5', 'medium', 'sonnet', 'medium']);
    } },
    { name: 'Save posts the four picks; Use default posts null; changing the scan model repaints its efforts', run: async () => {
      assert.equal(doc.getElementById('wsScanModelsSave').disabled, true, 'Save starts disabled');
      edit(window, doc.getElementById('wsScanModel'), 'claude-opus-5-5');
      edit(window, doc.getElementById('wsScanEffort'), 'xhigh');
      edit(window, doc.getElementById('wsAgentModel'), 'fable');
      edit(window, doc.getElementById('wsAgentEffort'), 'high');
      doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
      assert.deepEqual(posts.at(-1), { workspaceScan: { scanModel: 'claude-opus-5-5', scanEffort: 'xhigh', agentModel: 'fable', agentEffort: 'high' } });
      assert.deepEqual(lastToast(doc), { tone: 'ok', title: 'Saved', detail: 'Applies to the next scan.', action: '' });
      doc.getElementById('wsScanModelsReset').click(); await tick(); await tick();
      assert.deepEqual(posts.at(-1), { workspaceScan: null });
    } },
  ]);
});

test('a stored scan model that left the catalog is shown as not installed and Save refuses it', async () => {
  const { window, openSettings, posts, setSettings, tick } = await boot();
  setSettings({ workspaceScan: { ...DEFAULTS, scanModel: 'gone-model' } }); await openSettings();
  const doc = window.document;
  const sel = doc.getElementById('wsScanModel');
  assert.equal(sel.value, 'gone-model');
  assert.equal(sel.options[sel.selectedIndex].disabled, true);
  assert.match(doc.getElementById('wsScanModelsNote').textContent, /no longer in the catalog/);
  const before = posts.length;
  assert.equal(doc.getElementById('wsScanModelsSave').disabled, true, 'the painted card is clean');
  doc.getElementById('wsScanModelsSave').click(); await tick();
  assert.equal(posts.length, before, 'nothing posted');
  assert.equal(doc.getElementById('wsScanModelsMsg'), null, 'no save line');
});

// The sidebar lists the Runs cards as links; a card kept on screen below its mode keeps its link.
test('the Workspaces card link in the Settings sidebar follows the card: kept in Simple while a scan setup is stored', async () => {
  const { window, setSettings, tick } = await boot();
  const link = () => window.document.querySelector('#settings-tabs .settings-sub a[data-card="ws-scan-models-card"]');
  const openSettings = async () => {   // the Runs tab, re-entered so Settings loads again
    for (const h of ['settings', 'settings/runs']) { window.location.hash = h; window.dispatchEvent(new window.Event('hashchange')); await tick(); await tick(); await tick(); }
  };
  setSettings({ workspaceScan: { ...DEFAULTS } }); await openSettings();
  assert.equal(window.document.getElementById('ws-scan-models-card').dataset.levelKeep, '1');
  assert.equal(link().dataset.levelKeep, '1', 'the link stays with its card');
  assert.equal(link().dataset.minLevel, 'advanced');
  setSettings({ workspaceScan: null }); await openSettings();
  assert.equal('levelKeep' in link().dataset, false, 'default setup: hidden with the card again');
});

// The Engine select (issue #1690): the engine the scan runs on, only its models, and the pick saved with its engine.
const CODEX_PICK = { scanModel: 'dual-max', scanEffort: 'medium', agentModel: null, agentEffort: null, engine: 'codex' };
const modelIds = (doc) => [...doc.getElementById('wsScanModel').options].map((o) => o.value);
const agentRowsHidden = (doc) => ['wsAgentModel', 'wsAgentEffort'].map((id) => doc.getElementById(id).closest('.field').hidden);

test('the Engine select lists every engine, beta ones marked (beta), and shows the default run engine for a stored pick with no engine', async () => {
  const { window, openSettings, setSettings } = await boot();
  setSettings({ runEngine: 'codex', workspaceScan: { ...DEFAULTS, scanModel: 'claude-opus-5-5' } }); await openSettings();
  const doc = window.document;
  const sel = doc.getElementById('wsScanEngine');
  assert.deepEqual([...sel.options].map((o) => o.value), [...ENGINE_NAMES]);
  assert.deepEqual([...sel.options].map((o) => o.textContent), ENGINE_NAMES.map(engineChoiceLabel));
  assert.equal(sel.value, 'codex');
  assert.deepEqual(modelIds(doc), ['gpt-5.5', 'dual-max'], 'only the models codex runs');
  assert.equal(doc.getElementById('wsScanModel').value, 'gpt-5.5');
});

test('picking codex lists only codex models, hides the project-agent rows, and Save posts the pick with its engine', async () => {
  const { window, openSettings, posts, tick } = await boot(); await openSettings();
  const doc = window.document;
  assert.deepEqual(agentRowsHidden(doc), [false, false]);
  edit(window, doc.getElementById('wsScanEngine'), 'codex');
  assert.deepEqual(modelIds(doc), ['gpt-5.5', 'dual-max']);
  assert.equal(doc.getElementById('wsScanModel').value, 'gpt-5.5', 'the Claude model is replaced by the engine\'s first model');
  assert.deepEqual(agentRowsHidden(doc), [true, true], 'both project-agent rows are hidden');
  doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
  assert.deepEqual(posts.at(-1), { workspaceScan: { scanModel: 'gpt-5.5', scanEffort: null, agentModel: null, agentEffort: null, engine: 'codex' } });
});

test('a stored codex pick re-saved with the engine untouched keeps engine codex; its efforts are the ones codex runs', async () => {
  const { window, openSettings, posts, setSettings, tick } = await boot();
  setSettings({ workspaceScan: CODEX_PICK }); await openSettings();
  const doc = window.document;
  assert.equal(doc.getElementById('wsScanEngine').value, 'codex');
  assert.deepEqual([...doc.getElementById('wsScanEffort').options].map((o) => o.value), ['minimal', 'medium', 'high'], 'a Claude Code model on codex: its efforts mapped onto codex\'s four defaults (none as minimal, max as high)');
  assert.equal(doc.getElementById('wsScanModelsSave').disabled, true);
  edit(window, doc.getElementById('wsScanEffort'), 'high');
  doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
  assert.deepEqual(posts.at(-1), { workspaceScan: { ...CODEX_PICK, scanEffort: 'high' } });
});

test('an untouched Claude card saves today\'s 4-key body', async () => {
  const { window, openSettings, posts, setSettings, tick } = await boot();
  setSettings({ workspaceScan: { ...DEFAULTS } }); await openSettings();
  const doc = window.document;
  edit(window, doc.getElementById('wsScanEffort'), 'high');
  doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
  assert.deepEqual(posts.at(-1), { workspaceScan: { ...DEFAULTS, scanEffort: 'high' } });
  assert.deepEqual(Object.keys(posts.at(-1).workspaceScan), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort']);
});

test('an engine change the card dropped (Reset repaints it) is forgotten: the next Claude Save is today\'s 4-key body', async () => {
  const { window, openSettings, posts, setSettings, tick } = await boot();
  setSettings({ workspaceScan: { ...DEFAULTS } }); await openSettings();
  const doc = window.document;
  edit(window, doc.getElementById('wsScanEngine'), 'codex');
  doc.getElementById('wsScanModelsReset').click(); await tick(); await tick(); await tick();
  assert.deepEqual(posts.at(-1), { workspaceScan: null });
  assert.equal(doc.getElementById('wsScanEngine').value, 'claude', 'the repaint shows the run engine again');
  edit(window, doc.getElementById('wsScanEffort'), 'high');
  doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
  assert.deepEqual(posts.at(-1), { workspaceScan: { ...DEFAULTS, scanEffort: 'high' } });
  assert.deepEqual(Object.keys(posts.at(-1).workspaceScan), ['scanModel', 'scanEffort', 'agentModel', 'agentEffort']);
});

test('switching codex → claude refills the agent rows with sonnet · medium', async () => {
  const { window, openSettings, setSettings } = await boot();
  setSettings({ workspaceScan: CODEX_PICK }); await openSettings();
  const doc = window.document;
  assert.deepEqual(agentRowsHidden(doc), [true, true]);
  edit(window, doc.getElementById('wsScanEngine'), 'claude');
  assert.deepEqual(agentRowsHidden(doc), [false, false]);
  assert.deepEqual(['wsAgentModel', 'wsAgentEffort'].map((id) => doc.getElementById(id).value), ['sonnet', 'medium']);
  assert.equal(doc.getElementById('wsScanModel').value, 'dual-max', 'a model Claude also runs stays');
});

test('an engine no catalog model runs shows the Models-page note and Save does not post; an empty catalog (failed GET) blocks nothing', async () => {
  const { window, openSettings, posts, tick } = await boot(); await openSettings();
  const doc = window.document;
  edit(window, doc.getElementById('wsScanEngine'), 'gemini');
  assert.equal(doc.getElementById('wsScanModelsNote').textContent, `No model in your catalog runs on ${engineLabel('gemini')}; add one on the Models page.`);
  const before = posts.length;
  doc.getElementById('wsScanModelsSave').click(); await tick(); await tick();
  assert.equal(posts.length, before, 'nothing posted');

  const failed = await boot({ configOk: false });
  failed.setSettings({ runEngine: 'gemini' }); await failed.openSettings();
  const d2 = failed.window.document;
  assert.equal(d2.getElementById('wsScanEngine').value, 'gemini');
  assert.doesNotMatch(d2.getElementById('wsScanModelsNote').textContent, /Models page/, 'a failed GET is not "no model runs here"');
});

test('the stale warning still wins the note line on Claude, and a codex card shows the engine note', async () => {
  const { window, openSettings, setSettings } = await boot();
  setSettings({ workspaceScan: { ...DEFAULTS, scanModel: 'gone-model' } }); await openSettings();
  assert.match(window.document.getElementById('wsScanModelsNote').textContent, /no longer in the catalog/);
  edit(window, window.document.getElementById('wsScanEngine'), 'codex');
  assert.equal(window.document.getElementById('wsScanModel').value, 'gone-model', 'a model the catalog lacks stays');
  assert.match(window.document.getElementById('wsScanModelsNote').textContent, /no longer in the catalog/, 'an engine change keeps the stale warning');
  const codex = await boot();
  codex.setSettings({ workspaceScan: CODEX_PICK }); await codex.openSettings();
  assert.equal(codex.window.document.getElementById('wsScanModelsNote').textContent, `Project agents run on the scan model on ${engineLabel('codex')}.`);
});
