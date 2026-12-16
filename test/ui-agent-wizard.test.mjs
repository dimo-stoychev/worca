// test/ui-agent-wizard.test.mjs — jsdom tests for the agent creation wizard.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));

const AGENTS = [
  { key: 'planner', displayName: 'Plan', description: 'architecture', color: 'violet', runnerType: 'producer', order: 1, origin: 'builtin' },
  { key: 'docsWriter', displayName: 'Docs Writer', description: 'writes docs', color: 'green', runnerType: 'producer', order: 42, origin: 'user' },
];
const CHANNELS = ['userPrompt', 'plan', 'review', 'checklist', 'code', 'workspace', 'clarify', 'decomposition'];

class WSStub {
  constructor() { this.readyState = 1; this.sent = []; this._listeners = {}; WSStub.last = this; }
  send(s) { this.sent.push(typeof s === 'string' ? JSON.parse(s) : s); }
  close() {}
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  _open() { (this._listeners.open || []).forEach((fn) => fn({})); }
  deliver(obj) { (this._listeners.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
}

async function boot({ fetchHandler } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = WSStub;
  window.confirm = () => true;
  window.fetch = (url, opts) => {
    const u = String(url);
    if (fetchHandler) { const r = fetchHandler(u, opts || {}); if (r) return r; }
    if (u.includes('/api/agents')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ agents: AGENTS, channels: CHANNELS }) });
    if (u.includes('/api/projects')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: [] }) });
    if (u.includes('/api/workspaces')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ workspaces: [] }) });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [] }) });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  if (WSStub.last) WSStub.last._open();
  return { window, ws: () => WSStub.last }; // ws accessor: Task 7's wizard tests destructure it
}
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true }));

test('Generate POSTs the wizard body, shows Step 2, subscribes by genId; agentgen-done lands on Step 3 with .value-bound fields', async () => {
  const posts = [];
  const { window, ws } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agents/generate') && opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ genId: 'agen_1' }) });
      }
      return null;
    },
  });
  window.location.hash = 'workflows/agents/new';
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  const doc = window.document;
  doc.querySelector('#agw-name').value = 'Docs Writer';
  doc.querySelector('#agw-name').dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.querySelector('#agw-purpose').value = 'write docs';
  doc.querySelector('#agw-purpose').dispatchEvent(new window.Event('input', { bubbles: true }));
  click(window, doc.querySelector('#agw-start'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].name, 'Docs Writer');
  assert.equal(posts[0].purpose, 'write docs');
  assert.equal(posts[0].userMarkdown, undefined, 'mode A sends no markdown');
  assert.equal(doc.querySelector('#agw-step-2').classList.contains('hidden'), false);
  assert.ok(ws().sent.some((m) => m.type === 'subscribe' && m.genId === 'agen_1'));

  ws().deliver({ type: 'agentgen-progress', genId: 'agen_1', phase: 'draft', message: 'drafting metadata…' });
  assert.equal(doc.querySelector('#agw-status').textContent, 'drafting metadata…');

  const md = '# Docs Writer\n<img src=x onerror="boom()">\n';
  ws().deliver({ type: 'agentgen-done', genId: 'agen_1', draft: {
    meta: { metaVersion: 2, key: 'docsWriter', displayName: 'Docs Writer', description: 'writes docs',
      runnerType: 'producer', order: 99, inputs: [{ id: 'plan', type: 'md' }],
      outputs: [{ id: 'review', type: 'md', filename: 'review-{cycle}.md' }] },
    markdown: md,
  } });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.querySelector('#agw-step-3').classList.contains('hidden'), false);
  const step3 = doc.querySelector('#agw-step-3');
  assert.equal(step3.querySelector('.agent-f-name').value, 'Docs Writer');
  assert.deepEqual([...step3.querySelectorAll('.agent-ports-in .pf-id')].map((i) => i.value), ['plan']);
  assert.equal(step3.querySelector('.agent-f-md').value, md, 'markdown bound via .value (inert)');
});

test('Step 3 Save POSTs /api/agents; a 409 keeps the user on Step 3 with the error verbatim', async () => {
  const posts = [];
  let status = 409;
  const { window, ws } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agents/generate') && opts.method === 'POST') return Promise.resolve({ ok: true, status: 200, json: async () => ({ genId: 'agen_2' }) });
      if (u.endsWith('/api/agents') && opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        return status === 409
          ? Promise.resolve({ ok: false, status: 409, json: async () => ({ error: 'a user agent "docsWriter" already exists' }) })
          : Promise.resolve({ ok: true, status: 201, json: async () => ({ meta: { key: 'docsWriter', origin: 'user' }, markdown: '# x' }) });
      }
      return null;
    },
  });
  window.location.hash = 'workflows/agents/new';
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  const doc = window.document;
  doc.querySelector('#agw-name').value = 'Docs Writer';
  doc.querySelector('#agw-name').dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.querySelector('#agw-purpose').value = 'p';
  doc.querySelector('#agw-purpose').dispatchEvent(new window.Event('input', { bubbles: true }));
  click(window, doc.querySelector('#agw-start'));
  await new Promise((r) => setTimeout(r, 0));
  ws().deliver({ type: 'agentgen-done', genId: 'agen_2', draft: {
    meta: { metaVersion: 2, key: 'docsWriter', displayName: 'Docs Writer', color: 'green',
      runnerType: 'producer', order: 99, inputs: [{ id: 'plan', type: 'md' }],
      outputs: [{ id: 'review', type: 'md', filename: 'review-{cycle}.md' }] },
    markdown: '# x' } });
  await new Promise((r) => setTimeout(r, 0));
  click(window, doc.querySelector('#agw-save'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(posts.length, 1);
  assert.equal(posts[0].meta.displayName, 'Docs Writer');
  assert.equal(posts[0].meta.metaVersion, 2);
  assert.equal(posts[0].meta.outputs[0].filename, 'review-{cycle}.md');
  // The wizard derives the key from the FINAL display name (agent-store.mjs:56),
  // so a Step-3 rename still renames the agent. The card editor is the only
  // caller that PUTs a key.
  assert.equal(posts[0].meta.key, undefined);
  assert.equal(doc.querySelector('#agw-step-3').classList.contains('hidden'), false, 'still on step 3');
  assert.match(doc.querySelector('#agw-msg').textContent, /already exists/);
  status = 201;
  click(window, doc.querySelector('#agw-save'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(window.location.hash, '#workflows/agents', 'navigated to the Library\'s Agents tab on success');
});

test('agentgen-error returns to Step 1; leave-guard POSTs stop + unsubscribes a live gen', async () => {
  const stops = [];
  const { window, ws } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agents/generate') && opts.method === 'POST') return Promise.resolve({ ok: true, status: 200, json: async () => ({ genId: 'agen_3' }) });
      if (u.endsWith('/api/agents/generate/stop') && opts.method === 'POST') { stops.push(JSON.parse(opts.body)); return Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }); }
      return null;
    },
  });
  window.location.hash = 'workflows/agents/new';
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  const doc = window.document;
  doc.querySelector('#agw-name').value = 'X';
  doc.querySelector('#agw-name').dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.querySelector('#agw-purpose').value = 'p';
  doc.querySelector('#agw-purpose').dispatchEvent(new window.Event('input', { bubbles: true }));
  click(window, doc.querySelector('#agw-start'));
  await new Promise((r) => setTimeout(r, 0));
  ws().deliver({ type: 'agentgen-error', genId: 'agen_3', message: 'builder exploded' });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(doc.querySelector('#agw-step-1').classList.contains('hidden'), false);
  assert.match(doc.querySelector('#agw-step1-hint').textContent, /builder exploded/);
  // restart then navigate away -> leave-guard stop
  click(window, doc.querySelector('#agw-start'));
  await new Promise((r) => setTimeout(r, 0));
  window.location.hash = 'new';
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(stops.length, 1);
  assert.ok(ws().sent.some((m) => m.type === 'unsubscribe' && m.genId === 'agen_3'));
});

// ── the icon picker on Step 3 (agent-icon plan §4.5, D8, m2) ───────────────────────────────────────────────
/** Boot, generate a draft and land on Step 3; `reply` answers the create POST. */
async function toStepThree(reply, draftMeta = {}) {
  const posts = [];
  const { window, ws } = await boot({
    fetchHandler: (u, opts) => {
      if (u.endsWith('/api/agent-icons')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ icons: [] }) });
      if (u.endsWith('/api/agents/generate') && opts.method === 'POST') return Promise.resolve({ ok: true, status: 200, json: async () => ({ genId: 'agen_i' }) });
      if (u.endsWith('/api/agents') && opts.method === 'POST') {
        posts.push(JSON.parse(opts.body));
        return Promise.resolve(reply);
      }
      return null;
    },
  });
  window.location.hash = 'workflows/agents/new';
  window.dispatchEvent(new window.Event('hashchange'));
  await new Promise((r) => setTimeout(r, 0));
  const doc = window.document;
  for (const [id, v] of [['#agw-name', 'Docs Writer'], ['#agw-purpose', 'p']]) {
    doc.querySelector(id).value = v;
    doc.querySelector(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  click(window, doc.querySelector('#agw-start'));
  await new Promise((r) => setTimeout(r, 0));
  ws().deliver({ type: 'agentgen-done', genId: 'agen_i', draft: {
    meta: { metaVersion: 2, key: 'docsWriter', displayName: 'Docs Writer', color: 'green', runnerType: 'producer', order: 99,
      inputs: [{ id: 'plan', type: 'md' }], outputs: [{ id: 'review', type: 'md', filename: 'review-{cycle}.md' }], ...draftMeta },
    markdown: '# x' } });
  await new Promise((r) => setTimeout(r, 0));
  return { window, doc, posts, step3: doc.querySelector('#agw-step-3') };
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };

test('Step 3 carries the picker, and the create POST carries meta.icon / meta.iconImage', async () => {
  const created = { ok: true, status: 201, json: async () => ({ meta: { key: 'docsWriter', origin: 'user' }, markdown: '# x' }) };
  const a = await toStepThree(created, { icon: '<path d="M1 1"/>' });
  assert.ok(a.step3.querySelector('.aip-root'), 'the picker is on step 3');
  click(a.window, a.doc.querySelector('#agw-save'));
  await settle();
  assert.equal(a.posts[0].meta.icon, '<path d="M1 1"/>');
  assert.equal('iconImage' in a.posts[0].meta, false);

  const b = await toStepThree(created, { iconImage: 'data:image/png;base64,AAAA' });
  click(b.window, b.doc.querySelector('#agw-save'));
  await settle();
  assert.equal(b.posts[0].meta.iconImage, 'data:image/png;base64,AAAA');
  assert.equal('icon' in b.posts[0].meta, false);
});

test('a staged icon that was not added shows the message in #agw-msg and sends no request', async () => {
  const { window, doc, posts, step3 } = await toStepThree({ ok: true, status: 201, json: async () => ({ meta: { key: 'docsWriter' } }) });
  click(window, step3.querySelector('.aip-paste-toggle'));
  const paste = step3.querySelector('.aip-paste');
  paste.value = '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/></svg>';
  paste.dispatchEvent(new window.Event('input', { bubbles: true }));
  click(window, doc.querySelector('#agw-save'));
  await settle();
  assert.equal(posts.length, 0);
  const msg = doc.querySelector('#agw-msg');
  assert.equal(msg.textContent, 'Add this icon to the gallery or cancel it before saving.');
  assert.ok(msg.classList.contains('err'));
});

test('a server 400 icon refusal shows in #agw-msg', async () => {
  const rule = 'icon: not a recognised SVG fragment';
  const { window, doc, posts } = await toStepThree({ ok: false, status: 400, json: async () => ({ error: rule }) }, { icon: '<path d="M1 1"/>' });
  click(window, doc.querySelector('#agw-save'));
  await settle();
  assert.equal(posts.length, 1);
  assert.equal(doc.querySelector('#agw-msg').textContent, rule);
});
