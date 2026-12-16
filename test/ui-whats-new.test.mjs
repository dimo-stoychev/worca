// test/ui-whats-new.test.mjs — the Runs list carries no "What's new" note: the one-time note of the runs redesign
// (§5a.9) is retired. The app boot follows test/ui-runs-view.test.mjs's boot() (no shared harness, by convention).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

const trackDom = useDomRelease(afterEach);
/** The key the retired note stored its dismissal under. */
const OLD_KEY = 'worca-cc.whatsNew.runsRedesign';

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));
async function boot(saved, { blocked = false } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/#runs' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  let lastWs = null;
  window.WebSocket = class {
    constructor() { this.readyState = 1; this._l = {}; lastWs = this; }
    send() {} close() {}
    addEventListener(t, fn) { (this._l[t] ||= []).push(fn); }
  };
  const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
  window.fetch = (u) => {
    const s = String(u);
    if (s.endsWith('/api/run-groups')) return ok({ groups: [] });
    if (s.includes('/api/projects')) return ok({ projects: [] });
    if (s.endsWith('/api/history')) return ok({ pipelines: [] });
    if (s.endsWith('/api/schedules')) return ok({ schedules: [], tickets: [], counts: {}, chains: [] });
    return ok({ config: { steps: {}, customModels: [] }, models: [], efforts: [], pipelines: 0, projects: 0, workspaces: 0 });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch { /* read-only */ }
  }
  globalThis.window = window;
  globalThis.document = window.document;
  // One browser across both boots: carry the saved keys over, as a reload keeps localStorage.
  window.localStorage.clear();
  for (const [k, v] of saved) window.localStorage.setItem(k, v);
  if (blocked) {
    // Chrome with site data blocked: reading `localStorage` itself throws.
    const denied = { configurable: true, get() { throw new window.DOMException('Access is denied for this document.', 'SecurityError'); } };
    Object.defineProperty(window, 'localStorage', denied);
    Object.defineProperty(globalThis, 'localStorage', denied);
  }
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  lastWs._l.open?.forEach((fn) => fn());
  lastWs._l.message.forEach((fn) => fn({ data: JSON.stringify({ type: 'hello', runs: [] }) }));
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  const keys = () => new Map(Object.keys(window.localStorage).map((k) => [k, window.localStorage.getItem(k)]));
  return { window, doc: window.document, keys };
}

test('app: with site data blocked the app still boots and shows the list, with no note', async () => {
  const errors = [];
  const onErr = (e) => errors.push(e);
  process.on('uncaughtException', onErr);
  process.on('unhandledRejection', onErr);
  try {
    const { doc } = await boot(new Map(), { blocked: true });
    assert.ok(doc.querySelector('#runs-list').textContent.trim(), 'the list paints its state');
    assert.equal(doc.querySelector('#runs-whats-new, .whats-new'), null);
    assert.deepEqual(errors.map(String), []);
  } finally {
    process.off('uncaughtException', onErr);
    process.off('unhandledRejection', onErr);
  }
});

test('app: #runs shows no note, on a first visit and in a browser that dismissed the old one', async () => {
  for (const saved of [new Map(), new Map([[OLD_KEY, '1']])]) {
    const { doc, keys } = await boot(saved);
    assert.equal(doc.querySelector('#runs-whats-new, .whats-new'), null, `saved keys: ${[...saved.keys()]}`);
    assert.ok(doc.querySelector('#runs-list'), 'the list is there');
    assert.equal(keys().get(OLD_KEY), saved.get(OLD_KEY), 'the old key is neither written nor cleared');
  }
});
