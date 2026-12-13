// test/ui-memory-view.test.mjs — full-app-boot jsdom tests for the Settings → Memory tab, the
// memory-changed frame, the New-Pipeline Memory scope control and the Ask card handoff
// (agent-memory-design.md §10, §7.3).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { confirmDialog } from './helpers/confirm-modal.mjs';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { checkRows } from './helpers/rows.mjs';
import { useAppTimers } from './helpers/app-timers.mjs';
import { cardAlertOf, lastToast, edit, fieldErrorText } from './helpers/feedback.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));

const HEALTH = { files: 1, bytes: 40, oversized: 0, overHard: 0, invalidFrontmatter: 0, alwaysOnBytes: 25, alwaysOnFiles: 1, writesSinceDefrag: 2, lastWriteAt: '2026-09-09T10:00:00.000Z', lastDefragAt: null, lastDefragRunId: null, level: 'ok', reasons: [] };
const FILE = { name: 'testing', description: 'How the suite runs', paths: ['test/**'], source: 'user', updated: '2026-09-09T10:00:00.000Z', bytes: 40, hasFrontmatter: true };
const REPORT = { scope: 'global', project: null, files: [FILE], state: {}, health: HEALTH, defragRunId: null };
const FILE_BODY = { name: 'testing', text: '---\nname: testing\ndescription: How the suite runs\n---\nnpm ci first.\n', meta: FILE, body: 'npm ci first.\n' };
const PROJECTS = [{ key: 'alpha-00000001', name: 'alpha', path: '/Users/me/dev/alpha', exists: true }];
const WORKFLOWS = [
  { id: 'wf_default', name: 'Default', version: 2, nodes: [], wires: [] },
  { id: 'wf_memory_defrag', name: 'Memory defragment', version: 2, domain: 'shared', nodes: [], wires: [] },
];
const GUARDRAILS = [{ id: 'permissive', name: 'Permissive' }, { id: 'normal', name: 'Normal' }];

class WSStub {
  constructor() { this.readyState = 1; this.sent = []; this._listeners = {}; WSStub.last = this; }
  send() {} close() {}
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  _open() { (this._listeners.open || []).forEach((fn) => fn({})); }
  _message(obj) { (this._listeners.message || []).forEach((fn) => fn({ data: JSON.stringify(obj) })); }
}

const json = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });

async function boot({ fetchHandler, projects = PROJECTS } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4321/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = WSStub;
  window.requestAnimationFrame = globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
  window.cancelAnimationFrame = globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const calls = [];
  window.fetch = (url, opts) => {
    const u = String(url); const o = opts || {};
    const method = (o.method || 'GET').toUpperCase();
    calls.push({ url: u, method, body: o.body ? JSON.parse(o.body) : null, headers: o.headers || null });
    if (fetchHandler) { const r = fetchHandler(u, o); if (r) return r; }
    if (u.includes('/api/memory/global/files/testing')) {
      if (method !== 'GET') return json({ ok: true, name: 'testing' });
      return json(FILE_BODY);
    }
    if (u.includes('/api/memory/global/files/')) {
      if (method !== 'GET') return json({ ok: true });
      return Promise.resolve({ ok: false, status: 404, json: async () => ({ error: 'memory file not found' }) });
    }
    if (u.includes('/api/memory/global/history')) {
      if (method !== 'GET') return json({ ok: true });
      return json({ snapshots: [{ id: '20260909-100000-user', files: ['testing.md'] }] });
    }
    if (u.includes('/api/memory/global/defragment')) return json({ runId: 'defrag-run-1' });
    if (u.includes('/api/memory/global')) return json(REPORT);
    if (u.includes('/api/projects')) return json({ projects });
    if (u.endsWith('/api/workflows')) return json({ workflows: WORKFLOWS });
    if (u.includes('/api/workflows/')) return json(WORKFLOWS.find((w) => u.endsWith(w.id)) || WORKFLOWS[0]);
    if (u.includes('/api/agents')) return json({ agents: [], channels: [] });
    if (u.includes('/api/workspaces')) return json({ workspaces: [] });
    if (u.includes('/api/guardrails')) return json({ guardrails: GUARDRAILS, default: 'permissive' });   // an upgraded install: the defrag run still lifts it to Normal
    if (u.includes('/api/run') && method === 'POST') return json({ runId: 'run-uuid-1' });
    if (u.includes('/api/branches')) return json({ branches: ['main'], current: 'main' });
    return json({ config: { steps: {}, customModels: [] }, models: [], efforts: [], branches: [] });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch { /* read-only */ }
  }
  globalThis.window = window; globalThis.document = window.document;
  window.localStorage.clear();
  // The app restores the last project from localStorage; without it nothing is selected and both
  // the global defragment host and the New-Pipeline submit would be refused.
  window.localStorage.setItem('worca-cc.lastProject', 'alpha');
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await new Promise((r) => setTimeout(r, 0));
  if (WSStub.last) WSStub.last._open();
  await tick(); await tick();
  return { window, calls };
}
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true }));
const tick = () => new Promise((r) => setTimeout(r, 0));
// jsdom does NOT fire hashchange on a `location.hash =` assignment.
async function go(window, hash) {
  window.location.hash = hash;
  window.dispatchEvent(new window.Event('hashchange'));
  await tick(); await tick(); await tick();
}
const memPane = (window) => window.document.querySelector('.settings-pane[data-tab="memory"]');
const getCount = (calls) => calls.filter((c) => c.url.endsWith('/api/memory/global') && c.method === 'GET').length;

// Each row boots its own app: the second has no project registered.
test('#settings/memory paints health card, file list and history; with no project Defragment is disabled and says why', async () => {
  await checkRows([
    { name: '#settings/memory paints the health card, the file list and the history from the API', run: async () => {
      const { window, calls } = await boot();
      await go(window, 'settings/memory');
      const pane = memPane(window);
      assert.equal(pane.classList.contains('hidden'), false);
      assert.ok(calls.some((c) => c.url.endsWith('/api/memory/global') && c.method === 'GET'));
      assert.equal(pane.querySelector('.mem-health .badge').textContent, 'Healthy');
      assert.deepEqual([...pane.querySelectorAll('.mem-row')].map((r) => r.dataset.name), ['testing']);
      assert.deepEqual([...pane.querySelectorAll('.mem-snap')].map((r) => r.dataset.id), ['20260909-100000-user']);
      assert.equal(pane.querySelector('.mem-editor'), null, 'nothing selected yet');
      assert.equal(pane.querySelector('.mem-defrag').disabled, false, 'a registered project hosts the global run');
      assert.equal(pane.querySelector('.mem-host-hint').textContent, 'Runs on alpha. Pick another project on the New run page.');
      // GET with no body sends no content-type (request shapes stay byte-identical to the other fetches).
      const get = calls.find((c) => c.url.endsWith('/api/memory/global') && c.method === 'GET');
      assert.equal(get.headers, null, 'no content-type on a body-less request');
    } },
    { name: 'with NO project registered the Defragment button is disabled and says why', run: async () => {
      const { window } = await boot({ projects: [] });
      await go(window, 'settings/memory');
      const pane = memPane(window);
      assert.equal(pane.querySelector('.mem-defrag').disabled, true);
      assert.equal(pane.querySelector('.mem-host-hint').textContent, 'Register a project on the Projects page to host the global defragment run.');
    } },
  ]);
});

test('#settings/memory names runs from /api/history: the title links to the run; the link never opens the file', async () => {
  const RUN_FILE = { ...FILE, source: 'run:cc3b6fce' };
  const { window } = await boot({ fetchHandler: (u) => {
    if (u.endsWith('/api/history')) return json({ pipelines: [{ id: 'cc3b6fce', projectKey: 'alpha-00000001', title: 'Fix login redirect', status: 'done', startedAt: '2026-09-09T09:00:00.000Z' }] });
    if (u.includes('/api/memory/global/history')) return json({ snapshots: [{ id: '20260909-100000-run-cc3b6fce', files: ['testing.md'] }] });
    if (u.endsWith('/api/memory/global')) return json({ ...REPORT, files: [RUN_FILE] });
    return null;
  } });
  await go(window, 'settings/memory');
  for (let i = 0; i < 6; i += 1) await tick();
  const pane = memPane(window);
  const snapLink = pane.querySelector('.mem-snap-src a');
  assert.ok(snapLink, 'the History entry names its run');
  assert.equal(snapLink.textContent, 'Fix login redirect');
  assert.equal(snapLink.getAttribute('href'), '#history/alpha-00000001/cc3b6fce');
  assert.equal(pane.querySelector('.mem-snap').dataset.id, '20260909-100000-run-cc3b6fce');
  const metaLink = pane.querySelector('.mem-row[data-name="testing"] .mem-row-meta a');
  assert.equal(metaLink.textContent, 'Fix login redirect');
  assert.doesNotMatch(pane.querySelector('.mem-row-meta').textContent, /run[:-][0-9a-f]{8}/);
  metaLink.focus();
  metaLink.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await tick(); await tick();
  assert.equal(pane.querySelector('.mem-editor'), null, 'Enter on the link does not open the file');
  click(window, metaLink);
  window.location.hash = metaLink.getAttribute('href');   // jsdom does not follow a link's href on a synthetic click
  await tick(); await tick();
  assert.equal(window.location.hash, '#history/alpha-00000001/cc3b6fce');
  assert.equal(pane.querySelector('.mem-editor'), null, 'clicking the link does not open the file');
});

test('#settings/memory/<name> opens the editor; Save PUTs the text; Delete confirms then DELETEs and routes back', async () => {
  const { window, calls } = await boot();
  await go(window, 'settings/memory/testing');
  const pane = memPane(window);
  const ed = pane.querySelector('.mem-editor');
  assert.ok(ed, 'the deep link opened the editor');
  assert.equal(ed.querySelector('.mem-name').value, 'testing');
  assert.ok(ed.querySelector('.mem-text').value.startsWith('---\nname: testing\n'));
  assert.ok(pane.querySelector('.mem-row[data-name="testing"]').classList.contains('on'));
  ed.querySelector('.mem-text').value = '---\nname: testing\ndescription: Tests\n---\nedited\n';
  click(window, ed.querySelector('.mem-save'));
  await tick(); await tick(); await tick();
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.url.endsWith('/api/memory/global/files/testing'), true);
  assert.deepEqual(put.body, { text: '---\nname: testing\ndescription: Tests\n---\nedited\n' });
  assert.deepEqual(lastToast(window.document), { tone: 'ok', title: 'Memory saved', detail: 'testing.md', action: '' },
    'the success message survives the reload as a toast (#555)');
  assert.equal(window.document.getElementById('memory-msg').textContent, '');
  click(window, memPane(window).querySelector('.mem-delete'));
  const message = await confirmDialog(window);
  assert.match(message, /Delete “testing\.md”/);
  await tick(); await tick();
  const del = calls.find((c) => c.method === 'DELETE');
  assert.ok(del && del.url.endsWith('/api/memory/global/files/testing'));
  assert.equal(window.location.hash, '#settings/memory', 'back to the list route');
});

test('New file: editable name with a client-side check, Save PUTs to that name and routes; Cancel clears the editor without a hash change', async () => {
  const { window, calls } = await boot();
  await checkRows([
    { name: 'New file: an editable name, a client-side name check, then Save PUTs to that name and routes to it', run: async () => {
      await go(window, 'settings/memory');
      const pane = memPane(window);
      click(window, pane.querySelector('.mem-new'));
      await tick();
      const ed = pane.querySelector('.mem-editor');
      assert.equal(ed.querySelector('.mem-name').readOnly, false);
      ed.querySelector('.mem-name').value = 'bad name';
      ed.querySelector('.mem-text').value = 'x\n';
      click(window, ed.querySelector('.mem-save'));
      await tick();
      // #555: the name rule is a field error on the name input; the editor is not repainted.
      assert.match(fieldErrorText(ed.querySelector('.mem-name')), /letters, digits/);
      assert.equal(pane.querySelector('.mem-msg').textContent, '');
      assert.ok(!calls.some((c) => c.method === 'PUT'), 'no request for an invalid name');
      const ed2 = pane.querySelector('.mem-editor');
      assert.equal(ed2, ed, 'the refused save kept the editor the user typed into');
      ed2.querySelector('.mem-name').value = 'new-topic';
      ed2.querySelector('.mem-text').value = 'x\n';
      click(window, ed2.querySelector('.mem-save'));
      await tick(); await tick(); await tick();
      const put = calls.find((c) => c.method === 'PUT');
      assert.ok(put && put.url.endsWith('/api/memory/global/files/new-topic'));
      assert.equal(window.location.hash, '#settings/memory/new-topic', 'a saved new file routes to itself');
    } },
    { name: 'New file then Cancel clears the editor even though the hash never changed', run: async () => {
      await go(window, 'settings/memory');
      const pane = memPane(window);
      click(window, pane.querySelector('.mem-new'));
      await tick();
      assert.ok(pane.querySelector('.mem-editor'));
      click(window, pane.querySelector('.mem-cancel'));
      await tick();
      assert.equal(pane.querySelector('.mem-editor'), null, 'the editor is gone without a hashchange');
      assert.equal(window.location.hash, '#settings/memory');
    } },
  ]);
});

test('#555: a refused memory Save is a card alert in the editor; nothing is lost', async () => {
  const { window } = await boot({
    fetchHandler: (u, o) => (o.method === 'PUT' ? Promise.resolve({ ok: false, status: 422, json: async () => ({ error: 'frontmatter: name must match the file' }) }) : null),
  });
  await go(window, 'settings/memory/testing');
  const pane = memPane(window);
  const ed = pane.querySelector('.mem-editor');
  ed.querySelector('.mem-text').value = 'edited\n';
  click(window, ed.querySelector('.mem-save'));
  await tick(); await tick(); await tick();
  assert.equal(pane.querySelector('.mem-editor'), ed, 'the editor stays as typed');
  assert.deepEqual(cardAlertOf(ed), { title: 'Not saved', detail: 'frontmatter: name must match the file' });
  assert.ok(ed.querySelector('.card-alert').nextElementSibling.classList.contains('mem-actions'), 'directly above the buttons');
  assert.equal(ed.querySelector('.mem-save').dataset.fbState, undefined);
  assert.equal(ed.querySelector('.mem-text').value, 'edited\n');
  assert.equal(lastToast(window.document), null);
});

test('memory-changed refetches only the open global tab (not other scopes/views); leaving the tab destroys the controller so later frames paint nothing', async () => {
  const { window, calls } = await boot();
  await checkRows([
    { name: 'a memory-changed frame for global refetches the open tab; other scopes and other views do not', run: async () => {
      await go(window, 'settings/memory');
      const before = getCount(calls);
      WSStub.last._message({ type: 'memory-changed', scope: 'projects/alpha-00000001' });
      await tick(); await tick();
      assert.equal(getCount(calls), before, 'another scope: no refetch');
      WSStub.last._message({ type: 'memory-changed', scope: 'global' });
      await tick(); await tick();
      assert.equal(getCount(calls), before + 1, 'the open tab refetched');
      await go(window, 'settings/guardrails');
      const after = getCount(calls);
      WSStub.last._message({ type: 'memory-changed', scope: 'global' });
      await tick(); await tick();
      assert.equal(getCount(calls), after, 'not open: no refetch');
    } },
    { name: 'leaving the tab destroys the controller: the host is empty and a later frame paints nothing', run: async () => {
      await go(window, 'settings/memory');
      assert.ok(window.document.getElementById('memory-host').childNodes.length > 0);
      await go(window, 'settings/guardrails');
      assert.equal(window.document.getElementById('memory-host').childNodes.length, 0, 'destroy() emptied the host');
    } },
  ]);
});

// Each row boots its own app: both start from a clean editor on #settings/memory/testing.
// COMMENT_POKE_MS (250) runs on driven timers, enabled after the boot inside each row.
test('a memory-changed frame never clobbers a dirty editor: it warns, keeps focus/selection, and the next Space never reloads the file', async (t) => {
  await checkRows([
    { name: 'a memory-changed frame never clobbers a dirty editor — it warns instead', run: async () => {
      const { window } = await boot();
      await go(window, 'settings/memory/testing');
      const pane = memPane(window);
      pane.querySelector('.mem-text').value = 'my unsaved edit\n';
      const timers = useAppTimers(t);
      try {
        WSStub.last._message({ type: 'memory-changed', scope: 'global' });
        await timers.settle();
        assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the edit survived');
        const msg = window.document.getElementById('memory-msg');
        assert.match(msg.textContent, /changed on disk while you were editing/);
        assert.ok(msg.classList.contains('warn'));
        // A SECOND frame (a burst of remembers, a run end) must not "forget" that the editor is dirty.
        await timers.advance(300);   // > COMMENT_POKE_MS (250)
        WSStub.last._message({ type: 'memory-changed', scope: 'global' });
        await timers.advance(300);
        assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the edit survived the second frame too');
      } finally {
        t.mock.timers.reset();
      }
    } },
    { name: 'a memory-changed frame keeps focus and the selection in the dirty textarea; the next Space never reloads the file', run: async () => {
      const { window, calls } = await boot();
      await go(window, 'settings/memory/testing');
      const ta = memPane(window).querySelector('.mem-text');
      ta.value = 'my unsaved edit\n';
      ta.focus();
      ta.setSelectionRange(3, 10);
      const fileGets = () => calls.filter((c) => c.url.endsWith('/api/memory/global/files/testing') && c.method === 'GET').length;
      const before = fileGets();
      const timers = useAppTimers(t);
      try {
        WSStub.last._message({ type: 'memory-changed', scope: 'global' });
        await timers.advance(300);   // > COMMENT_POKE_MS (250)
        const active = window.document.activeElement;
        assert.ok(active && active.classList.contains('mem-text'), `focus stayed in the textarea, got ${active && active.className}`);
        assert.equal(active.value, 'my unsaved edit\n');
        assert.deepEqual([active.selectionStart, active.selectionEnd], [3, 10], 'the selection survived the repaint');
        active.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        await timers.settle();
        assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the draft is intact');
        assert.equal(fileGets(), before, 'Space never reloaded the file from disk');
        assert.match(window.document.getElementById('memory-msg').textContent, /changed on disk while you were editing/, 'the warning stays');
      } finally {
        t.mock.timers.reset();
      }
    } },
  ]);
});

test('Defragment never discards a dirty draft', async () => {
  const { window, calls } = await boot();
  await go(window, 'settings/memory/testing');
  memPane(window).querySelector('.mem-text').value = 'my unsaved edit\n';
  click(window, memPane(window).querySelector('.mem-defrag'));
  await tick(); await tick(); await tick(); await tick();
  assert.ok(calls.some((c) => c.url.endsWith('/api/memory/global/defragment') && c.method === 'POST'), 'the run was started');
  assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the draft survived the reload');
  assert.match(lastToast(window.document).title, /Defragment run started\./);
});

test('two loads in flight: the LAST one issued wins, whatever order the responses land in', async () => {
  let slow = true;
  const { window } = await boot({
    fetchHandler: (u, o) => {
      if (slow && u.endsWith('/api/memory/global') && (o.method || 'GET') === 'GET') {
        slow = false;
        return new Promise((r) => setTimeout(() => r({ ok: true, status: 200, json: async () => REPORT }), 25));
      }
      return null;
    },
  });
  window.location.hash = 'settings/memory/testing';
  window.dispatchEvent(new window.Event('hashchange'));
  await tick();
  await go(window, 'settings/memory');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(memPane(window).querySelector('.mem-editor'), null, 'the stale load did not repaint the editor');
});

test('a stale load whose FILE response lands last never repaints the editor', async () => {
  let slow = true;
  const { window } = await boot({
    fetchHandler: (u, o) => {
      if (slow && u.includes('/api/memory/global/files/testing') && (o.method || 'GET') === 'GET') {
        slow = false;
        return new Promise((r) => setTimeout(() => r({ ok: true, status: 200, json: async () => FILE_BODY }), 25));
      }
      return null;
    },
  });
  window.location.hash = 'settings/memory/testing';
  window.dispatchEvent(new window.Event('hashchange'));
  await tick(); await tick();
  await go(window, 'settings/memory');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(memPane(window).querySelector('.mem-editor'), null, 'the late file response was dropped');
  assert.equal(memPane(window).querySelector('.mem-row.on'), null, 'and it selected no row');
});

test('a malformed escape in the hash is not decoded and does not throw', async () => {
  const { window } = await boot();
  await go(window, 'settings/memory/%E0%A4%A');
  const pane = memPane(window);
  assert.ok(pane.querySelector('.mem-health'), 'the tab still painted');
  assert.match(window.document.getElementById('memory-msg').textContent, /not found/);
});

test('New Pipeline Memory scope: row only for wf_memory_defrag, run body carries memoryScope + brief + guardrails; a workspace target disables it and falls back to Default', async () => {
  const { window, calls } = await boot();
  await checkRows([
    { name: 'New Pipeline: the Memory scope row shows only for wf_memory_defrag and the run body carries memoryScope, a synthesised brief and the normal guardrails', run: async () => {
      await go(window, 'new');
      const doc = window.document;
      const row = doc.getElementById('memory-scope-row');
      assert.equal(row.hidden, true, 'hidden for Default');
      const sel = doc.getElementById('workflowSelect');
      sel.value = 'wf_memory_defrag';
      sel.dispatchEvent(new window.Event('change'));
      await tick(); await tick();
      assert.equal(row.hidden, false);
      click(window, doc.querySelector('#memory-scope-seg button[data-scope="project"]'));
      assert.equal(doc.querySelector('#memory-scope-seg button[data-scope="project"]').classList.contains('on'), true);
      assert.equal(doc.querySelector('#memory-scope-seg button[data-scope="global"]').getAttribute('aria-pressed'), 'false');
      doc.getElementById('start-btn').closest('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      await tick(); await tick(); await tick();
      const run = calls.find((c) => c.url.endsWith('/api/run') && c.method === 'POST');
      assert.ok(run, 'the form posted');
      assert.equal(run.body.workflowId, 'wf_memory_defrag');
      assert.equal(run.body.memoryScope, 'project');
      assert.equal(run.body.prompt, 'Defragment the memory of project alpha.');
      assert.equal(run.body.title, 'Memory defragment: alpha');
      assert.equal(run.body.guardrailsId, 'normal', 'the wrappers run it with Normal; Permissive was never chosen');
      sel.value = 'wf_default';
      sel.dispatchEvent(new window.Event('change'));
      await tick();
      assert.equal(row.hidden, true);
      doc.getElementById('prompt').value = 'ship it';
      doc.getElementById('start-btn').closest('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
      await tick(); await tick(); await tick();
      const plain = calls.filter((c) => c.url.endsWith('/api/run') && c.method === 'POST').pop();
      assert.equal('memoryScope' in plain.body, false, 'a legacy run body is unchanged');
      assert.equal(plain.body.guardrailsId, 'permissive', 'and its guardrail key is the picked set, sent as is');
    } },
    { name: 'New Pipeline: a workspace target disables Memory defragment and falls back to Default', run: async () => {
      await go(window, 'new');
      const doc = window.document;
      doc.getElementById('workflowSelect').value = 'wf_memory_defrag';
      doc.getElementById('workflowSelect').dispatchEvent(new window.Event('change'));
      await tick(); await tick();
      click(window, doc.querySelector('#target-seg button[data-target="workspace"]'));
      await tick(); await tick(); await tick(); await tick();
      const opt = [...doc.getElementById('workflowSelect').options].find((o) => o.value === 'wf_memory_defrag');
      assert.equal(opt.disabled, true);
      assert.equal(opt.title, 'Memory defragment runs on one project');
      assert.equal(doc.getElementById('workflowSelect').value, 'wf_default', 'the selection fell back');
      assert.equal(doc.getElementById('memory-scope-row').hidden, true);
    } },
  ]);
});

test('an Ask card handoff carrying memoryScope paints the seg and rides the next run body', async () => {
  const { window, calls } = await boot();
  window.__np.openNewPipeline({
    target: 'project', projectDir: '/Users/me/dev/alpha', workflowId: 'wf_memory_defrag',
    guardrailsId: 'normal', prompt: 'Defragment the memory of project alpha.', title: 'Memory defragment: alpha',
    memoryScope: 'project', featureBranch: '',
  });
  window.dispatchEvent(new window.Event('hashchange'));
  await tick(); await tick(); await tick(); await tick(); await tick();
  const doc = window.document;
  assert.equal(doc.querySelector('#memory-scope-seg button[data-scope="project"]').classList.contains('on'), true);
  assert.equal(doc.getElementById('memory-scope-row').hidden, false);
  doc.getElementById('start-btn').closest('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); await tick(); await tick();
  const run = calls.find((c) => c.url.endsWith('/api/run') && c.method === 'POST');
  assert.ok(run, 'the form posted');
  assert.equal(run.body.memoryScope, 'project', 'the proposal scope was not silently turned into global');
});

// ---- History detail: the Memory tab's rows (agent-memory-design.md §6 / B6; run page restyle 11, C9) ----
// buildHdMemory is the saved screen's Memory tab body (the Overview's chips became that tab); the History screen itself
// is exercised by test/ui-history-detail-tabs.test.mjs, so the rows are driven through the same test hook it uses. A
// row is a plain link (an <a>: this file's click helper sends a plain Event, which jsdom does not follow), so each case
// reads its href.
const HD_STATE = {
  id: 'p1', status: 'done', startedAt: '2026-09-09T10:00:00Z', totalActiveMs: 1000, totalCostUsd: 0.1,
  stepper: null, steps: [], active: [], warnings: [], wireDeliveries: {}, gate: null,
};

test('History memory rows: added/updated link to the Memory view, refused writes link to the stored file, removed and FAILED writes open nothing (failed red with reason)', async () => {
  const { window } = await boot();
  await checkRows([
    { name: 'History memory rows: added and updated notes link to their Memory view, a removed one is no link; the Overview has no memory block', run: async () => {
      const doc = window.document;
      const sec = doc.createElement('div');
      const record = { id: 'p1', projectKey: 'alpha-00000001', title: 't' };
      const data = {
        state: HD_STATE,
        results: null,
        memory: { changes: [{ nodeId: 'n_impl', agentKey: 'implementer',
          added: [{ scope: 'global', name: 'testing' }],
          modified: [{ scope: 'project', name: 'conv' }],
          deleted: [{ scope: 'global', name: 'old' }],
          rejected: [] }] },
      };
      window.__np.buildHdMemory(sec, record, data);
      const rows = [...sec.querySelectorAll('.rmem-row')];
      assert.deepEqual(rows.map((r) => [r.tagName, r.getAttribute('href'), r.querySelector('.rmem-path').textContent]), [
        ['A', '#settings/memory/testing', 'global/testing.md'],
        ['A', '#projects/alpha-00000001/memory/conv', 'project/conv.md'],
        ['DIV', null, 'global/old.md'],
      ], 'the mount-relative scope resolved to this run\'s project');
      const ov = doc.createElement('div');
      window.__np.buildHdOverview(ov, record, data);
      assert.equal(ov.querySelector('.hd-ov-mem:not(.hd-ov-skills)'), null, 'the Overview has no Memory changes block');
    } },
    { name: 'History memory rows: a refused write links to the stored file; a project row with no key does not', run: async () => {
      const doc = window.document;
      const sec = doc.createElement('div');
      window.__np.buildHdMemory(sec, { id: 'p1', projectKey: 'alpha-00000001', title: 't' }, {
        state: HD_STATE, results: null,
        memory: { changes: [{ nodeId: 'n', agentKey: null, added: [], modified: [], deleted: [],
          rejected: [{ scope: 'global', name: 'huge', reason: 'over the 32768-byte cap' }] }] },
      });
      const rej = sec.querySelector('.rmem-row');
      assert.equal(rej.tagName, 'A');
      assert.equal(rej.getAttribute('href'), '#settings/memory/huge');
      assert.equal(rej.querySelector('.rmem-state').title, 'over the 32768-byte cap');
      assert.ok(rej.querySelector('.rmem-state').classList.contains('is-bad'));
      const sec2 = doc.createElement('div');
      window.__np.buildHdMemory(sec2, { id: 'p2', projectKey: '', title: 't' }, {
        state: HD_STATE, results: null,
        memory: { changes: [{ nodeId: 'n', agentKey: null, added: [{ scope: 'project', name: 'lesson' }], modified: [], deleted: [], rejected: [] }] },
      });
      assert.equal(sec2.querySelector('.rmem-row').tagName, 'DIV', 'no project key, nothing to open');
    } },
    { name: 'History memory rows: a FAILED write is a red row with the reason as title, and no link — there is nothing in the store to open', run: async () => {
      const doc = window.document;
      const sec = doc.createElement('div');
      window.__np.buildHdMemory(sec, { id: 'p1', projectKey: 'alpha-00000001', title: 't' }, {
        state: HD_STATE, results: null,
        memory: { changes: [{ nodeId: 'n', agentKey: 'implementer', added: [], modified: [], deleted: [], rejected: [],
          failed: [{ scope: 'project', name: 'trap', reason: 'written into the read-only rules copy — Claude requested permissions to edit /x which is a sensitive file.' }] }] },
      });
      const row = sec.querySelector('.rmem-row');
      assert.ok(row, 'the failed row renders');
      assert.equal(row.tagName, 'DIV', 'never a link: no stored file to open');
      assert.equal(row.querySelector('.rmem-path').textContent, 'project/trap.md');
      const st = row.querySelector('.rmem-state');
      assert.equal(st.textContent, 'failed');
      assert.ok(st.classList.contains('is-bad'), 'red, as a refused write');
      assert.match(st.title, /read-only rules copy/);
    } },
  ]);
});

// ---- Settings › Memory: the Defragment model card (memory-defrag-model.mjs) ----
const DM_CATALOG = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['medium', 'high', 'xhigh', 'max'], custom: false },
  { id: 'claude-haiku-4-5', label: 'Haiku 4.5', efforts: ['medium', 'high'], custom: false },
];
/** GET /api/settings answers `stored`; POST echoes what it was sent (the server's own shape). */
function dmHandler(posts, stored = { model: 'claude-opus-5-5', effort: 'high' }) {
  return (u, o) => {
    const method = (o.method || 'GET').toUpperCase();
    if (u === '/api/settings' && method === 'POST') {
      const body = JSON.parse(o.body);
      posts.push(body);
      const md = body.memoryDefrag && body.memoryDefrag.model ? { model: body.memoryDefrag.model, effort: body.memoryDefrag.effort || null } : { model: null, effort: null };
      return json({ memoryDefrag: md, memoryDefragDefault: 'claude-sonnet-5' });
    }
    if (u === '/api/settings') return json({ memoryDefrag: stored, memoryDefragDefault: 'claude-sonnet-5' });
    if (u === '/api/config') return json({ config: { steps: {}, customModels: [] }, models: DM_CATALOG, efforts: ['medium', 'high', 'xhigh', 'max'] });
    return null;
  };
}
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };




test('Settings › Memory: the defragment model lives in Engines › Helper jobs; the Memory tab links there (Expert)', async () => {
  const { window } = await boot({ fetchHandler: dmHandler([]) });
  await go(window, 'settings/memory');
  await settle();
  assert.equal(window.document.getElementById('mem-defrag-model-card'), null, 'no card of its own');
  const link = window.document.querySelector('.mem-model-link a');
  assert.equal(link.getAttribute('href'), '#models/jobs/helpers/claude', 'no run engine set: Claude\'s helper job');
  assert.equal(link.closest('.mem-model-link').dataset.minLevel, 'expert');
});

// A defragment run takes its run engine's own "Memory defragment" job (orchestrator.mjs defragSlotPair). A harness
// without that job (Cursor, Copilot) has an empty slot (settings-cascade.mjs utilityModelFor), so its run falls to that
// harness's own Quick jobs role (model-roles.mjs withRole): the link names that harness's Roles, never Claude's job.
test('Settings › Memory: the defragment link names the run engine\'s Helper jobs when it has the job, else its Roles', async () => {
  const HELPER_LINE = 'The model every Memory defragment run uses is a helper job: Models › Jobs › Helper jobs.';
  const ROLE_LINE = 'The model every Memory defragment run uses is the Quick jobs role: Models › Jobs › Roles.';
  for (const [runEngine, want, line] of [
    ['codex', '#models/jobs/helpers/codex', HELPER_LINE],
    ['cursor', '#models/jobs/roles/cursor', ROLE_LINE],
    ['copilot', '#models/jobs/roles/copilot', ROLE_LINE],
    ['claude', '#models/jobs/helpers/claude', HELPER_LINE],
    // A hand-edited settings.json naming no harness: Claude's job, and nothing throws on the way.
    ['constructor', '#models/jobs/helpers/claude', HELPER_LINE],
  ]) {
    const base = dmHandler([]);
    const { window } = await boot({ fetchHandler: (u, o) => (u === '/api/settings' && (o.method || 'GET').toUpperCase() === 'GET'
      ? json({ memoryDefrag: { model: null, effort: null }, memoryDefragDefault: 'claude-sonnet-5', runEngine }) : base(u, o)) });
    const errors = [];
    window.addEventListener('error', (e) => errors.push(String(e.error?.message || e.message)));
    await go(window, 'settings/memory');
    await settle();
    const p = window.document.querySelector('.mem-model-link');
    assert.equal(p.querySelector('a').getAttribute('href'), want, `run engine ${runEngine}`);
    assert.equal(p.textContent.replace(/\s+/g, ' ').trim(), line, `run engine ${runEngine}: the line names what the run reads`);
    assert.deepEqual(errors, [], `run engine ${runEngine}: nothing threw`);
  }
  // The run engine changed in another tab: the settings-changed frame's re-read repaints the link.
  let runEngine = 'claude';
  const base = dmHandler([]);
  const { window } = await boot({ fetchHandler: (u, o) => (u === '/api/settings' && (o.method || 'GET').toUpperCase() === 'GET'
    ? json({ memoryDefrag: { model: null, effort: null }, memoryDefragDefault: 'claude-sonnet-5', runEngine }) : base(u, o)) });
  await go(window, 'settings/memory');
  await settle();
  assert.equal(window.document.querySelector('.mem-model-link a').getAttribute('href'), '#models/jobs/helpers/claude');
  runEngine = 'codex';
  WSStub.last._message({ type: 'settings-changed' });
  await settle();
  assert.equal(window.document.querySelector('.mem-model-link a').getAttribute('href'), '#models/jobs/helpers/codex', 'repainted on the frame');
  runEngine = 'cursor';
  WSStub.last._message({ type: 'settings-changed' });
  await settle();
  const p = window.document.querySelector('.mem-model-link');
  assert.equal(p.querySelector('a').getAttribute('href'), '#models/jobs/roles/cursor', 'repainted to Cursor\'s Roles');
  assert.match(p.textContent, /is the Quick jobs role: Models › Jobs › Roles\.$/, 'and its words with it');
});

test('Settings › Memory: a settings-changed frame re-reads the card and reloads the scope — keeping a draft, with no conflict warning', async () => {
  const posts = [];
  const { window, calls } = await boot({ fetchHandler: dmHandler(posts) });
  await go(window, 'settings/memory/testing');
  await settle();
  memPane(window).querySelector('.mem-text').value = 'my unsaved edit\n';
  const settingsGets = () => calls.filter((c) => c.url === '/api/settings' && c.method === 'GET').length;
  const [s0, m0] = [settingsGets(), getCount(calls)];
  WSStub.last._message({ type: 'settings-changed' });
  await settle();
  assert.ok(settingsGets() > s0, 'the setting was re-read');
  assert.equal(getCount(calls), m0 + 1, 'the scope reloaded: the health hint names the model');
  assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the draft survived');
  assert.doesNotMatch(window.document.getElementById('memory-msg').textContent, /changed on disk/, 'a settings change is not a memory conflict');
});




// Each row boots its own app: the second needs a clean editor.
test('conflict-warning ordering: a settings-changed reload overtaking a memory-changed one keeps the warning; a clean editor owes none', async () => {
  await checkRows([
    { name: 'Settings › Memory: a settings-changed reload that overtakes a memory-changed one keeps the conflict warning', run: async () => {
      let release = null; let holdNext = false;
      const base = dmHandler([]);
      const { window } = await boot({ fetchHandler: (u, o) => {
        if (holdNext && u.endsWith('/api/memory/global') && (o.method || 'GET').toUpperCase() === 'GET') {
          holdNext = false;
          return new Promise((res) => { release = () => res({ ok: true, status: 200, json: async () => REPORT }); });
        }
        return base(u, o);
      } });
      await go(window, 'settings/memory/testing');
      await settle();
      memPane(window).querySelector('.mem-text').value = 'my unsaved edit\n';
      holdNext = true;
      WSStub.last._message({ type: 'memory-changed', scope: 'global' });   // its GET hangs…
      await settle();
      assert.ok(release, 'the frame\'s reload is in flight');
      WSStub.last._message({ type: 'settings-changed' });                  // …and this keepDraft reload overtakes it
      await settle();
      release();
      await settle();
      assert.equal(memPane(window).querySelector('.mem-text').value, 'my unsaved edit\n', 'the draft survived');
      assert.match(window.document.getElementById('memory-msg').textContent, /changed on disk while you were editing/, 'the conflict the frame came to report is not swallowed');
    } },
    { name: 'Settings › Memory: a memory-changed reload of a CLEAN editor owes no warning to a later settings-changed one', run: async () => {
      const { window } = await boot({ fetchHandler: dmHandler([]) });
      await go(window, 'settings/memory/testing');
      await settle();
      WSStub.last._message({ type: 'memory-changed', scope: 'global' });   // nothing typed yet: a plain refresh
      await settle();
      memPane(window).querySelector('.mem-text').value = 'typed after the refresh\n';
      WSStub.last._message({ type: 'settings-changed' });
      await settle();
      assert.equal(memPane(window).querySelector('.mem-text').value, 'typed after the refresh\n', 'the draft survived');
      assert.doesNotMatch(window.document.getElementById('memory-msg').textContent, /changed on disk/, 'the refresh found a clean editor: nothing to report');
    } },
  ]);
});

test('an Ask card handoff carrying an engine picks it on New Pipeline, keeps it visible in Simple, and sends it', async () => {
  const { window, calls } = await boot();
  window.__np.openNewPipeline({
    target: 'project', projectDir: '/Users/me/dev/alpha', workflowId: 'wf_default',
    guardrailsId: 'normal', prompt: 'Fix the cart total rounding.', title: 'Fix rounding', featureBranch: '', engine: 'codex',
  });
  window.dispatchEvent(new window.Event('hashchange'));
  await tick(); await tick(); await tick(); await tick(); await tick();
  const doc = window.document;
  assert.equal(doc.getElementById('engineSelect').value, 'codex');
  assert.equal(doc.getElementById('engine-row').dataset.levelKeep, '1', 'a non-Claude engine shows even in Simple');
  doc.getElementById('start-btn').closest('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); await tick(); await tick();
  const run = calls.find((c) => c.url.endsWith('/api/run') && c.method === 'POST');
  assert.ok(run, 'the form posted');
  assert.equal(run.body.engine, 'codex');
});

// ── Defragment ▾ › Schedule… (the split on the health card) ──────────────────────────────────────────────────
// The schedule dialog module is shared by every boot of this file (only app.js is cache-busted): close it in each row.
const DEF_SERIES = { id: 'sch_def', kind: 'recurring', title: 'Memory defragment (global)', projectDir: '/Users/me/dev/alpha', workspaceId: null,
  rule: { freq: 'weekly', interval: 1, weekdays: ['mo'], time: '09:00', tz: Intl.DateTimeFormat().resolvedOptions().timeZone, anchor: '2026-01-05', end: { type: 'never' } },
  overlap: 'skip', maxFailures: 3, failureStreak: 0, ifMissed: 'skip', graceMin: 30, status: 'active', pauseReason: null, runsCount: 0,
  nextRunAt: new Date(Date.now() + 86_400_000).toISOString(), lastRun: null, summary: { workflowId: 'wf_memory_defrag', memoryScope: 'global', prompt: 'Defragment global memory.' } };
const SCHED_ANSWER = { runId: 'tk_def', scheduleId: 'sch_def' };
// The person's own schedule defaults (Settings › Runs › Scheduled runs), none of them the built-in ones (run, 360, 3):
// the Memory page opens the dialog before the Schedules page ever loaded, so the dialog must read them itself.
const MY_SCHED_DEFAULTS = { ifMissed: 'skip', graceMin: 30, maxFailures: 5 };
const schedHandler = (posts) => (u, o) => {
  const method = String((o && o.method) || 'GET').toUpperCase();
  if (u === '/api/settings' && method === 'GET') return json({ config: { steps: {}, customModels: [] }, models: [], efforts: [], branches: [], schedule: MY_SCHED_DEFAULTS });
  if (u.endsWith('/api/run') && method === 'POST') { posts.push(JSON.parse(o.body)); return Promise.resolve({ ok: true, status: 202, json: async () => SCHED_ANSWER }); }
  if (u.includes('/api/schedules/history')) return json({ starts: [] });
  // The page opens #schedules/s:<id> only when its list holds that series.
  if (u.includes('/api/schedules')) return json({ schedules: posts.length ? [DEF_SERIES] : [], tickets: [], chains: [], stoppedChains: [], counts: { scheduled: 0, missed: 0, recurring: posts.length ? 1 : 0 }, defaults: { ifMissed: 'skip', graceMin: 30, maxFailures: 3 } });
  return null;
};
const settleN = async (n = 12) => { for (let i = 0; i < n; i++) await tick(); };
const sdlg = (window) => window.document.getElementById('schedule-dialog');
async function closeSchedDialog(window) {
  const d = sdlg(window);
  if (d) { click(window, d.querySelector('.sx-ns-cancel')); await settleN(6); }
}
function withDomParser(window, fn) {
  const real = globalThis.DOMParser;
  globalThis.DOMParser = window.DOMParser;
  return Promise.resolve().then(fn).finally(() => { globalThis.DOMParser = real; });
}
const defragMenuOf = (window) => window.document.querySelector('.mem-defrag-menu');

test('Defragment ▾: the caret opens a one-item menu (Schedule…); Escape and an outside press close it; a repaint closes it too', async () => {
  const { window } = await boot();
  await go(window, 'settings/memory');
  const pane = memPane(window);
  const caret = pane.querySelector('.mem-defrag-more');
  assert.ok(caret, 'the split has a caret');
  assert.equal(caret.disabled, false);
  click(window, caret);
  await tick();
  const menu = defragMenuOf(window);
  assert.ok(menu, 'the menu opened');
  assert.equal(menu.parentElement, caret.closest('.btn-split'), 'inside the split (the mini split drops it below)');
  assert.deepEqual([...menu.querySelectorAll('.menu-item .wfv-menu-l')].map((n) => n.textContent), ['Schedule…']);
  assert.equal(caret.getAttribute('aria-expanded'), 'true');
  menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(defragMenuOf(window), null, 'Escape closes it');
  assert.equal(window.document.activeElement, caret, 'and hands the focus back to the caret');
  assert.equal(caret.getAttribute('aria-expanded'), 'false');

  click(window, caret);
  await tick();
  assert.ok(defragMenuOf(window));
  window.document.body.dispatchEvent(new window.Event('pointerdown', { bubbles: true }));
  assert.equal(defragMenuOf(window), null, 'an outside press closes it');

  // A memory-changed repaint rebuilds the card: the open menu goes with its old caret, and the focus lands on the new one.
  click(window, caret);
  await tick();
  assert.ok(defragMenuOf(window));
  WSStub.last._message({ type: 'memory-changed', scope: 'global' });
  await settleN(8);
  assert.equal(defragMenuOf(window), null, 'the repaint closed the menu');
  const fresh = memPane(window).querySelector('.mem-defrag-more');
  assert.notEqual(fresh, caret, 'the card was rebuilt');
  assert.equal(fresh.getAttribute('aria-expanded'), 'false');
  assert.equal(window.document.activeElement, fresh, 'the focus stays on the split');
  // A second click opens it again (menu.mjs's current menu was closed, not left behind).
  click(window, fresh);
  await tick();
  assert.ok(defragMenuOf(window), 'the new caret opens it');
  click(window, fresh);
  await tick();
  assert.equal(defragMenuOf(window), null, 'and its second click closes it');
});

test('Defragment ▾ › Schedule… opens the New schedule dialog over Settings, preset to Memory defragment, Global, the host project and weekly Monday 09:00; Schedule posts and lands on the series', async () => {
  const posts = [];
  const { window } = await boot({ fetchHandler: schedHandler(posts) });
  await withDomParser(window, async () => {
    await go(window, 'settings/memory');
    click(window, memPane(window).querySelector('.mem-defrag-more'));
    await tick();
    click(window, defragMenuOf(window).querySelector('.menu-item'));
    await settleN(14);
    const d = sdlg(window);
    assert.ok(d, 'the dialog opened');
    assert.equal(window.location.hash, '#settings/memory', 'over the page shown now');
    assert.equal(d.querySelector('#sx-ns-workflow').value, 'wf_memory_defrag');
    assert.equal(d.querySelector('#sx-ns-project').value, 'p:/Users/me/dev/alpha', 'the global run\'s host project');
    assert.equal(d.querySelector('.sx-ns-scope').hidden, false, 'the Memory row shows');
    assert.deepEqual([...d.querySelectorAll('.sx-ns-scopes [aria-pressed="true"]')].map((b) => b.dataset.scope), ['global']);
    assert.equal(d.querySelector('#sx-ns-task').hidden, true, 'a defragment takes no task');
    assert.deepEqual([...d.querySelectorAll('.sx-ns-presets [aria-pressed="true"]')].map((b) => b.dataset.preset), ['weekly']);
    assert.deepEqual([...d.querySelectorAll('.sx-ns-days [aria-pressed="true"]')].map((b) => b.dataset.day), ['mo']);
    assert.equal(d.querySelector('#sx-ns-at').value, '09:00');
    click(window, d.querySelector('.sx-ns-ok'));
    await settleN(20);
    assert.equal(posts.length, 1, 'one POST');
    const body = posts[0];
    assert.deepEqual(Object.keys(body).sort(), ['graceMin', 'guardrailsId', 'ifMissed', 'memoryScope', 'projectDir', 'prompt', 'repeat', 'title', 'workflowId']);
    assert.equal(body.ifMissed, 'skip', 'the person\'s own defaults, not the built-in ones');
    assert.equal(body.graceMin, 30);
    assert.equal(body.repeat.maxFailures, 5);
    assert.equal(body.workflowId, 'wf_memory_defrag');
    assert.equal(body.memoryScope, 'global');
    assert.equal(body.projectDir, '/Users/me/dev/alpha');
    assert.equal(body.prompt, 'Defragment global memory.');
    assert.equal(body.title, 'Memory defragment (global)');
    assert.equal(body.guardrailsId, 'normal');
    assert.equal(body.repeat.rule.freq, 'weekly');
    assert.deepEqual(body.repeat.rule.weekdays, ['mo']);
    assert.equal(body.repeat.rule.time, '09:00');
    assert.equal(window.location.hash, '#schedules/s:sch_def', 'lands on the new series');
    assert.equal(sdlg(window), null, 'the dialog closed');
  });
});

test('Defragment ▾ › Schedule… after the Schedules page loaded and the defaults changed since: the POST carries the CURRENT defaults, not the page\'s old copy', async () => {
  const posts = [];
  let cur = { ifMissed: 'run', graceMin: 360, maxFailures: 3 };   // what the server answers now
  const base = schedHandler(posts);
  const { window } = await boot({ fetchHandler: (u, o) => {
    const method = String((o && o.method) || 'GET').toUpperCase();
    if (u === '/api/settings' && method === 'GET') return json({ config: { steps: {}, customModels: [] }, models: [], efforts: [], branches: [], schedule: cur });
    if (u.includes('/api/schedules') && !u.includes('/history') && method === 'GET') {
      return json({ schedules: posts.length ? [DEF_SERIES] : [], tickets: [], chains: [], stoppedChains: [], counts: { scheduled: 0, missed: 0, recurring: posts.length ? 1 : 0 }, defaults: cur });
    }
    return base(u, o);
  } });
  await withDomParser(window, async () => {
    await go(window, 'schedules');
    await settleN(14);
    // Settings › Runs › Scheduled runs saved elsewhere (another tab, Chat): the Schedules page's copy is now stale.
    cur = { ...MY_SCHED_DEFAULTS };
    WSStub.last._message({ type: 'settings-changed' });
    await go(window, 'settings/memory');
    click(window, memPane(window).querySelector('.mem-defrag-more'));
    await tick();
    click(window, defragMenuOf(window).querySelector('.menu-item'));
    await settleN(14);
    const d = sdlg(window);
    assert.ok(d, 'the dialog opened');
    click(window, d.querySelector('.sx-ns-ok'));
    await settleN(20);
    assert.equal(posts.length, 1, 'one POST');
    assert.equal(posts[0].ifMissed, 'skip', 'the defaults as they are now');
    assert.equal(posts[0].graceMin, 30);
    assert.equal(posts[0].repeat.maxFailures, 5);
    await closeSchedDialog(window);
  });
});

test('Defragment ▾ › Schedule…: Cancel stays on Settings › Memory and posts nothing; the focus lands on the current caret after a repaint', async () => {
  const posts = [];
  const { window } = await boot({ fetchHandler: schedHandler(posts) });
  await withDomParser(window, async () => {
    await go(window, 'settings/memory');
    click(window, memPane(window).querySelector('.mem-defrag-more'));
    await tick();
    click(window, defragMenuOf(window).querySelector('.menu-item'));
    await settleN(14);
    assert.ok(sdlg(window), 'the dialog opened');
    WSStub.last._message({ type: 'memory-changed', scope: 'global' });   // the card rebuilds under the dialog
    await settleN(8);
    await closeSchedDialog(window);
    assert.equal(sdlg(window), null);
    assert.equal(posts.length, 0, 'nothing was posted');
    assert.equal(window.location.hash, '#settings/memory', 'Cancel leaves the page as it is');
    assert.equal(window.document.activeElement, memPane(window).querySelector('.mem-defrag-more'), 'the focus is on the caret shown now');
  });
});

test('Defragment ▾ › Schedule…: a host project removed while the dialog\'s lists load opens nothing (no other project stands in)', async () => {
  const posts = [];
  const BETA = { key: 'beta-00000002', name: 'beta', path: '/Users/me/dev/beta', exists: true };
  let projects = [...PROJECTS, BETA];
  let release;
  const held = new Promise((r) => { release = r; });
  const sched = schedHandler(posts);
  const { window } = await boot({ projects, fetchHandler: (u, o) => {
    if (u.includes('/api/projects')) return json({ projects });
    if (u.includes('/api/workspaces')) return held.then(() => json({ workspaces: [] }));   // Advanced reads the workspaces first
    return sched(u, o);
  } });
  await withDomParser(window, async () => {
    await go(window, 'settings/memory');
    window.document.documentElement.dataset.level = 'advanced';
    click(window, memPane(window).querySelector('.mem-defrag-more'));
    await tick();
    click(window, defragMenuOf(window).querySelector('.menu-item'));
    await settleN(6);
    projects = [BETA];   // alpha, the host, is removed meanwhile
    WSStub.last._message({ type: 'projects-changed', action: 'deleted', key: PROJECTS[0].key });
    await settleN(8);
    release();
    await settleN(14);
    const d = sdlg(window);
    if (d) {
      const target = d.querySelector('#sx-ns-project').value;
      await closeSchedDialog(window);
      assert.fail(`a dialog opened on ${target}`);
    }
    assert.equal(posts.length, 0);
    assert.equal(window.location.hash, '#settings/memory', 'the page stays');
  });
});

test('Defragment ▾ with no project registered: the caret is disabled and says why', async () => {
  const { window } = await boot({ projects: [] });
  await go(window, 'settings/memory');
  const caret = memPane(window).querySelector('.mem-defrag-more');
  assert.equal(caret.disabled, true);
  assert.equal(caret.title, 'Register a project on the Projects page to host the global defragment run.');
});
