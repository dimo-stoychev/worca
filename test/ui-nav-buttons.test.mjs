// test/ui-nav-buttons.test.mjs — sidebar menu items are buttons, not links.
// They must drive the hash router exactly like the anchors did (reload restore,
// back/forward, deep links), while producing no browser status-bar link preview.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { applyFlags } from '../ui/public/flags.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..', 'ui', 'public');
const appPath = join(root, 'app.js');
const PROJECT = '/tmp/proj';
const html = readIndexHtml();

const tick = () => new Promise((r) => setTimeout(r, 0));
const click = (window, node) =>
  node.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
const hidden = (doc, view) =>
  doc.querySelector(`[data-view="${view}"]`).classList.contains('hidden');

async function boot(url = 'http://localhost:4317/') {
  const dom = trackDom(new JSDOM(html, { url }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  let lastWs = null;
  window.WebSocket = class { constructor() { this.readyState = 1; this._l = {}; lastWs = this; }
    send() {} close() {} addEventListener(t, fn) { (this._l[t] ||= []).push(fn); } };
  // The Statistics page reads one snapshot (the moved-rows rows open it).
  const STATS = { range: 'month', bucket: 'day', windowStartMs: Date.now() - 30 * 864e5, windowEndMs: Date.now(), prev: null, budget: null, series: [],
    totals: { spentUsd: 0, pipelineSpendUsd: 0, ask: { spendUsd: 0, sessions: 0, turns: 0 }, workedMs: 0, runs: 0, finished: 0, stopped: 0, failed: 0, paused: 0, running: 0, prsOpened: 0, prsMerged: 0 } };
  // The moved pages' first reads (ui-addons-pages and ui-ask-side-shell answer them the same way).
  const PAGES = [['/api/stats', STATS], ['/api/providers', {}], ['/api/models', { models: [], predefined: [], efforts: [] }], ['/api/plugins', { plugins: [], orphans: [] }],
    ['/api/marketplaces', { marketplaces: [] }], ['/api/mcp/sets/', { set: { id: 'general', name: 'General', group: 'general', greyed: false, home: null, usedBy: [] }, members: [] }], ['/api/mcp/sets', { newer: false, sets: [] }], ['/api/team-metrics/scopes', { projects: [], workspaces: [], scopes: { projects: [], workspaces: [] }, anyEnabled: false }],
    ['/api/policy/scopes', { projects: [], workspaces: [], scopes: { projects: [], workspaces: [] }, homes: [], requirements: [], blockedPlugins: [], anyEnabled: false }]];
  const page = (u) => { const hit = PAGES.find(([p]) => String(u).startsWith(p)); return hit ? Promise.resolve({ ok: true, status: 200, json: async () => hit[1] }) : null; };
  window.fetch = (u) => page(u) || (String(u).includes('/api/projects')
    ? Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: [{ name: 'proj', path: PROJECT, exists: true }] }) })
    : Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [], pipelines: 0, projects: 0, workspaces: 0 }) }));
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  window.localStorage.clear();
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await tick();
  const open = () => lastWs._l.open?.forEach((fn) => fn());
  const recv = (obj) => lastWs._l.message.forEach((fn) => fn({ data: JSON.stringify(obj) }));
  open();
  return { window, recv };
}

const live = (runId, extra = {}) => ({
  runId, title: runId, projectDir: PROJECT, status: 'running', kind: 'run',
  startedAt: '10:00:00', pendingQuestion: null, ...extra,
});

// ---- behavior: buttons drive the same hash router ----

test('sidebar buttons route via the hash, and back/forward (a plain hashchange) still routes', async () => {
  const { window } = await boot();
  const doc = window.document;
  await checkRows([
    { name: 'clicking a menu button routes via the hash (view, hash, active, aria-current)', run: async () => {
      const btn = doc.querySelector('.nav button[data-nav="runs"]');
      assert.ok(btn, 'sidebar Runs button exists');
      click(window, btn);
      await tick();
      assert.equal(window.location.hash, '#runs', 'hash follows the click');
      assert.equal(hidden(doc, 'runs'), false, 'Runs view shown');
      assert.ok(btn.classList.contains('active'), 'button highlighted');
      assert.equal(btn.getAttribute('aria-current'), 'page', 'active state exposed to AT');
      assert.equal(doc.getElementById('runs-new').getAttribute('aria-current'), null, 'New run is never lit as the open page');
      assert.equal(doc.getElementById('runs-new').dataset.minLevel, 'simple', 'New run shows at every level (its place moved from the top bar)');
      assert.equal(doc.getElementById('runs-new').closest('[data-min-level]:not(#runs-new)'), null, 'no gated parent hides it below Expert');
    } },
    { name: 'back/forward (a plain hashchange) still routes', run: async () => {
      click(window, doc.querySelector('.nav button[data-nav="runs"]'));
      await tick();
      click(window, doc.querySelector('.nav button[data-nav="workflows"]'));
      await tick();
      assert.equal(window.location.hash, '#workflows', 'the Workflows row routes');
      window.location.hash = 'runs';                          // what Back does
      window.dispatchEvent(new window.Event('hashchange'));
      await tick();
      assert.equal(hidden(doc, 'runs'), false, 'Back restored the Runs view');
    } },
    // Settings lives in the account menu: app.js's navLinks takes #acct-settings beside the
    // `.nav button[data-nav]` rows, so it routes and lights like them.
    { name: 'Settings in the account menu routes via the hash, lights while open, and closes the menu', run: async () => {
      click(window, doc.getElementById('side-acct'));
      assert.equal(doc.getElementById('acct-menu').hidden, false);
      const btn = doc.getElementById('acct-settings');
      click(window, btn);
      await tick();
      assert.equal(window.location.hash, '#settings');
      assert.equal(doc.querySelector('[data-view="settings"]').classList.contains('hidden'), false);
      assert.ok(btn.classList.contains('active'));
      assert.equal(btn.getAttribute('aria-current'), 'page');
      assert.equal(doc.getElementById('acct-menu').hidden, true, 'a route closes the menu');
      click(window, doc.querySelector('.nav button[data-nav="runs"]'));
      await tick();
      assert.equal(btn.getAttribute('aria-current'), null, 'leaving Settings clears it');
    } },
    { name: 'New run (the Runs page head) routes to the New view; no sidebar row is lit there', run: async () => {
      click(window, doc.querySelector('.nav button[data-nav="runs"]'));
      await tick();
      click(window, doc.getElementById('runs-new'));
      await tick();
      assert.equal(window.location.hash, '#new');
      assert.equal(doc.querySelector('[data-view="new"]').classList.contains('hidden'), false);
      assert.deepEqual([...doc.querySelectorAll('.nav button.active')], [], 'the sidebar has no New run row to light');
    } },
  ]);
});

test('reload on #running/<id> keeps the Runs view (no reset to New)', async () => {
  const { window } = await boot('http://localhost:4317/#running/auth-fix');
  const doc = window.document;
  await tick(); await tick();   // let boot's showView + the detail mount settle
  assert.equal(hidden(doc, 'new'), true, 'must not fall back to the New view');
  assert.equal(hidden(doc, 'runs'), false, 'Runs view restored from the deep link');
  assert.ok(doc.querySelector('#run-shell').classList.contains('detail-open'),
    'the deep link lands on the detail screen, not the list');
});

test('F-5: an unknown address opens Chat, rewrites the hash and says so; an empty one is silent', async () => {
  const { window } = await boot();
  const doc = window.document;
  const toastTitles = () => [...doc.querySelectorAll('#toasts .toast .tt')].map((n) => n.textContent);
  await checkRows([
    { name: '#nope and #statistics fall back to Chat with an "Unknown address" toast', run: async () => {
      for (const bad of ['nope', 'statistics']) {
        click(window, doc.querySelector('.nav button[data-nav="runs"]'));
        await tick();
        assert.equal(hidden(doc, 'runs'), false);
        window.location.hash = bad;
        window.dispatchEvent(new window.Event('hashchange'));
        await tick();
        assert.equal(window.location.hash, '#chat');
        assert.equal(hidden(doc, 'chat'), false, `${bad}: Chat shown`);
        assert.equal(hidden(doc, 'runs'), true, `${bad}: the previous page is hidden`);
        assert.ok(toastTitles().includes('Unknown address'));
      }
    } },
    { name: 'an empty hash shows Chat and raises no toast', run: async () => {
      doc.getElementById('toasts').replaceChildren();
      click(window, doc.querySelector('.nav button[data-nav="runs"]'));
      await tick();
      window.location.hash = '';
      window.dispatchEvent(new window.Event('hashchange'));
      await tick();
      assert.equal(hidden(doc, 'chat'), false);
      assert.deepEqual(toastTitles(), []);
    } },
  ]);
});

// ---- the pages that moved into the account popup (the sidebar merge) ----
const MOVED = [['stats', 'stats'], ['team-metrics', 'team-metrics'], ['requirements', 'requirements'], ['marketplace', 'marketplace'],
  ['connectors', 'connectors'], ['models', 'models'], ['team-policy', 'team-policy']];
const go = async (window, hash) => { window.location.hash = hash; window.dispatchEvent(new window.Event('hashchange')); for (let i = 0; i < 4; i += 1) await tick(); };
const shown = (doc) => [...doc.querySelectorAll('section.view')].filter((v) => !v.classList.contains('hidden')).map((v) => v.dataset.view);

test('clicking each moved row routes to its view and closes the popup', async () => {
  const { window } = await boot();
  const doc = window.document;
  applyFlags({ requirements: true }, doc);             // Requirements is a Labs page: off, its address opens Chat
  await checkRows(MOVED.map(([view]) => ({ name: view, run: async () => {
    await go(window, 'runs');
    click(window, doc.getElementById('side-acct'));
    assert.equal(doc.getElementById('acct-menu').hidden, false, 'the popup is open');
    click(window, doc.querySelector(`#acct-menu .mi-page[data-nav="${view}"]`));
    for (let i = 0; i < 4; i += 1) await tick();
    assert.equal(window.location.hash, `#${view}`);
    assert.deepEqual(shown(doc), [view]);
    assert.equal(doc.getElementById('acct-menu').hidden, true, 'a page row closes the popup');
  } })));
});

test('each old address opens its page: the moved views and MOVED_ROUTES (#plugins, #settings/mcp, #providers)', async () => {
  const { window } = await boot();
  const doc = window.document;
  applyFlags({ requirements: true }, doc);             // Requirements is a Labs page: off, its address opens Chat
  const want = [...MOVED, ['plugins', 'marketplace'], ['settings/mcp', 'connectors'], ['providers', 'models']];
  await checkRows(want.map(([hash, view]) => ({ name: `#${hash}`, run: async () => {
    await go(window, 'runs');
    await go(window, hash);
    assert.deepEqual(shown(doc), [view]);
    assert.equal(doc.querySelector(`#acct-menu .mi-page[data-nav="${view}"]`).getAttribute('aria-current'), 'page', 'its popup row says it is open');
  } })));
});

test('on #models the Models row has aria-current=page and the spend card\'s button does not', async () => {
  const { window } = await boot();
  const doc = window.document;
  const spendBtn = doc.createElement('button');            // the spend card's Details-style button (renderSpendCard: data-nav, no .mi-page)
  spendBtn.dataset.nav = 'models';
  doc.getElementById('acct-spend').append(spendBtn);
  await go(window, 'models');
  assert.equal(doc.querySelector('#acct-menu .mi-page[data-nav="models"]').getAttribute('aria-current'), 'page');
  assert.equal(spendBtn.hasAttribute('aria-current'), false, 'only the page rows light up');
  assert.deepEqual([...doc.querySelectorAll('#acct-menu [aria-current="page"]')].map((n) => n.dataset.nav), ['models']);
  await go(window, 'runs');
  assert.equal(doc.querySelector('#acct-menu .mi-page[data-nav="models"]').hasAttribute('aria-current'), false, 'left: unlit');
});

test('the quick strip\'s buttons route and light up like the nav', async () => {
  const { window } = await boot();
  const doc = window.document;
  for (const view of ['chat', 'runs', 'schedules', 'workflows']) {
    await go(window, view === 'runs' ? 'workflows' : 'runs');
    const q = doc.querySelector(`#side-quick button[data-nav="${view}"]`);
    click(window, q);
    for (let i = 0; i < 4; i += 1) await tick();
    assert.equal(window.location.hash.split('/')[0], `#${view}`, view);
    assert.ok(q.classList.contains('active'), `${view} lit`);
    assert.equal(q.getAttribute('aria-current'), 'page');
    assert.equal(doc.querySelector(`.nav button[data-nav="${view}"]`).getAttribute('aria-current'), 'page', 'the menu row with it');
    assert.deepEqual([...doc.querySelectorAll('#side-quick [aria-current="page"]')].map((b) => b.dataset.nav), [view], 'one at a time');
  }
});
