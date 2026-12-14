// test/ui-new-run-plan-requirements.test.mjs — New run's Plan source (plan 03 C11) with requirements attached. The
// attached list is read from sessionStorage when app.js loads (app.js newRunAttachStore), so this case boots the app
// itself with the list in storage, apart from test/ui-new-run-plan.test.mjs's one shared boot.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

const trackDom = useDomRelease(afterEach);
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await tick(); };
const ARTS = { artifacts: [] };

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));
const PROJECTS = [{ name: 'shop', path: '/a/shop', exists: true, key: 'shop-1234abcd' }];
const TAKES = { id: 'wf_build_plan', name: 'Build a plan', version: 2, nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }, { id: 'n_impl', kind: 'agent', key: 'implementer' }], wires: [] };
const PLANS = { id: 'wf_lean', name: 'Lean', version: 2, nodes: [{ id: 'n_task', kind: 'task', config: {} }, { id: 'n_plan', kind: 'agent', key: 'planner' }], wires: [] };

async function bootApp({ attached = null, flags = '' } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/#new' }));
  const { window } = dom;
  if (attached) window.sessionStorage.setItem('worca-cc.attach.newrun', JSON.stringify({ items: attached, scope: {} }));
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} addEventListener() {} };
  const posts = [];
  const json = (body, status = 200) => Promise.resolve({ ok: status < 300, status, json: async () => body });
  window.fetch = (url, opts) => {
    const u = String(url);
    if (u.includes('/api/projects')) return json({ projects: PROJECTS });
    if (u.includes('/api/workflows/wf_build_plan')) return json(TAKES);
    if (u.includes('/api/workflows/wf_lean')) return json(PLANS);
    if (u.endsWith('/api/workflows')) return json({ workflows: [{ id: 'wf_default', name: 'Default', version: 2 }, { id: 'wf_build_plan', name: 'Build a plan', version: 2 }, { id: 'wf_lean', name: 'Lean', version: 2 }] });
    if (/\/api\/runs\/[0-9a-f]{8}\/artifacts/.test(u)) return json(ARTS);
    if (u.endsWith('/api/run') && opts && opts.method === 'POST') { posts.push(JSON.parse(opts.body)); return json({ runId: `run-${posts.length}` }); }
    return json({ config: { steps: {}, customModels: [] }, models: [], efforts: [] });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await settle();
  if (flags) window.document.documentElement.dataset.flags = flags;
  return { window, doc: window.document, posts };
}
async function pickProject(ctx) {
  const psel = ctx.doc.querySelector('#projectSelect');
  psel.value = '/a/shop';
  psel.dispatchEvent(new ctx.window.Event('change', { bubbles: true }));
  await settle();
}
async function pickWorkflow(ctx, id) {
  const sel = ctx.doc.querySelector('#workflowSelect');
  sel.value = id;
  sel.dispatchEvent(new ctx.window.Event('change', { bubbles: true }));
  await settle(14);
}
async function submit(ctx) {
  ctx.doc.querySelector('#run-form').dispatchEvent(new ctx.window.Event('submit', { bubbles: true, cancelable: true }));
  await settle(14);
  return ctx.posts[ctx.posts.length - 1];
}
const type = (ctx, sel, v) => { const i = ctx.doc.querySelector(sel); i.value = v; i.dispatchEvent(new ctx.window.Event('input', { bubbles: true })); };

test('requirements beside a plan are still sent, and the plan\'s title stands: no title is suggested from them', async () => {
  const ctx = await bootApp({ attached: [{ seq: 7, id: 'F-7', title: 'Cancel order', criteriaCount: 1, startable: true }], flags: 'requirements' });
  await pickProject(ctx);
  await pickWorkflow(ctx, 'wf_build_plan');
  ctx.doc.querySelector('#source-seg button[data-src="plan"]').click();
  ctx.doc.querySelector('#plan-pane [data-plan-src="text"]').click();
  type(ctx, '#plan-pane [data-plan-text]', '# Billing page\nBuild it.');
  ctx.doc.querySelector('#title').value = '';
  const body = await submit(ctx);
  assert.deepEqual(body.requirements, [{ seq: 7 }]);
  assert.deepEqual(body.plan, { text: '# Billing page\nBuild it.' });
  assert.equal('title' in body && body.title, false, `no suggested title: ${body.title}`);

  // The prompt source keeps today's suggestion (a start clears the attached list: a fresh form).
  const ctx2 = await bootApp({ attached: [{ seq: 7, id: 'F-7', title: 'Cancel order', criteriaCount: 1, startable: true }], flags: 'requirements' });
  await pickProject(ctx2);
  ctx2.doc.querySelector('#title').value = '';
  const plain = await submit(ctx2);
  assert.deepEqual(plain.requirements, [{ seq: 7 }]);
  assert.equal(plain.title, 'Cancel order');
  assert.equal('plan' in plain, false);
});
