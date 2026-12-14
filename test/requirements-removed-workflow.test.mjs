// test/requirements-removed-workflow.test.mjs — plan 08, Review focus 1 (08-5, C9): a FEAT-n whose last start was on the
// old Shaper. Nothing in Requirements changes: Ready to build still offers the raw id, the run setup overlay cannot load
// the workflow and offers no Start, and a start sent anyway gets the gate's 400, which startFeature turns into
// RequirementsError('BAD_REQUEST') with the same words. Boot = the server-mock-mode recipe (temp home + WORCA_MOCK BEFORE
// the dynamic import); the jsdom globals the Requirements view needs are set only inside its own row.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { useTempHome } from './helpers/temp-home.mjs';
import { useSandboxHome } from './helpers/source-branch-current.mjs';
import { gitDir } from './helpers/git-dir.mjs';

useTempHome(after);
useSandboxHome(after);

const GONE = 'The workflow "wf_shape" no longer exists. Pick another one.';
const realFetch = globalThis.fetch;
const scratch = [];
let srv, base, mod;
const savedMock = process.env.WORCA_MOCK;

before(async () => {
  process.env.WORCA_MOCK = '1';
  mod = await import('../ui/server.mjs');
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) {
    await Promise.race([
      new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
      new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
    ]);
  }
  if (savedMock === undefined) delete process.env.WORCA_MOCK; else process.env.WORCA_MOCK = savedMock;
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

test('GET /api/workflows/wf_shape answers 404 with the sentence', async () => {
  const r = await realFetch(`${base}/api/workflows/wf_shape`);
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error, GONE);
});

test('the run setup overlay shows "Could not load this workflow\'s settings." and hides Start', async () => {
  const { openRunSetupOverlay, defaultFetchers, LOAD_FAILED_TEXT } = await import('../ui/public/run-setup-overlay.mjs');
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#requirements' });
  try {
    const doc = window.document;
    const modal = { card: null, opts: null };
    modal.open = (card, opts) => { modal.card = card; modal.opts = opts; doc.body.append(card); };
    modal.close = () => { modal.card.remove(); modal.opts.onClose(); };
    const asked = [];
    const fetchFn = (url, ...rest) => { asked.push(url); return realFetch(`${base}${url}`, ...rest); };
    const confirms = [];
    openRunSetupOverlay({ modal, workflowId: 'wf_shape', workflowName: 'wf_shape', projectDir: null, scopeRef: { kind: 'global' },
      fetchers: defaultFetchers(fetchFn), document: doc, onConfirm: async (o) => { confirms.push(o); return {}; }, onCancel() {} });
    const end = Date.now() + 10000;
    const failure = () => [...modal.card.querySelectorAll('[role="alert"]')].find((n) => n.textContent);
    while (!failure() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    assert.ok(asked.includes('/api/workflows/wf_shape'), 'the overlay asked the real route');
    assert.equal(failure()?.textContent, LOAD_FAILED_TEXT);
    assert.equal(LOAD_FAILED_TEXT, "Could not load this workflow's settings.");
    assert.equal(modal.card.querySelector('[data-ui="runsetup-go"]').hidden, true, 'no Start');
    assert.deepEqual(confirms, []);
  } finally { window.close(); }
});

test('a start sent anyway answers 400 with the sentence; startFeature rejects with RequirementsError BAD_REQUEST carrying it', async () => {
  const dir = gitDir('req-removed'); scratch.push(dir);
  const { addProject } = await import('../src/core/projects.mjs');
  const projKey = (await addProject({ name: 'shopgone', path: dir })).find((p) => p.name === 'shopgone').key;
  const r = await realFetch(`${base}/api/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'x', projectDir: dir, workflowId: 'wf_shape' }) });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, GONE);

  const { emptySpec, RequirementsError } = await import('../src/core/requirements/spec.mjs');
  const { createFeature, appendTurn, updateFeature, latestStart } = await import('../src/core/requirements/store.mjs');
  const { startFeature } = await import('../src/core/requirements/start.mjs');
  const f0 = createFeature({ scopeType: 'project', scopeKey: projKey, title: 'Cancel order', description: 'Before it ships' });
  appendTurn(f0.seq, { kind: 'round', payload: { questions: [], done: true } });
  const f = updateFeature(f0.seq, { status: 'done', criteriaSeq: 1, assumptionSeq: 1, spec: { ...emptySpec(),
    goal: { text: 'Customers cancel', measure: 'fewer calls' }, criteria: [{ id: 'R-po-1', text: 'Cancel while unpaid' }],
    assumptions: [{ id: 'A-1', text: 'Full refund', status: 'confirmed' }] } });
  const sent = [];
  const startRun = (body) => { sent.push(body); return mod.invokeStartRun(body, null, {}); };
  await assert.rejects(startFeature(f.seq, { workflowId: 'wf_shape' }, { by: 'po' }, { startRun, target: { ok: true, path: dir, name: 'shopgone' } }),
    (err) => { assert.ok(err instanceof RequirementsError, String(err)); assert.equal(err.code, 'BAD_REQUEST'); assert.equal(err.message, GONE); return true; });
  assert.equal(sent.length, 1, 'the start reached the run handler');
  assert.equal(sent[0].workflowId, 'wf_shape');
  assert.equal(latestStart(f.seq), null, 'nothing in Requirements changed');
});

test('Ready to build offers the raw id as its own option and keeps it chosen', async () => {
  const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#requirements' });
  const KEYS = ['document', 'location', 'Event', 'HTMLElement', 'window'];
  const saved = Object.fromEntries(KEYS.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const k of KEYS) Object.defineProperty(globalThis, k, { value: k === 'window' ? window : window[k], configurable: true, writable: true });
  const routes = {
    'GET /api/projects': { projects: [{ key: 'shop-1', name: 'shop', path: '/p/shop' }] }, 'GET /api/workspaces': { workspaces: [] },
    'GET /api/workflows': { workflows: [{ id: 'wf_default', name: 'Default' }, { id: 'wf_x', name: 'Careful' }] },
    'GET /api/branches?projectDir=%2Fp%2Fshop': { branches: ['main'], current: 'main' },
    'GET /api/requirements/4': { feature: {
      seq: 4, id: 'FEAT-4', scopeType: 'project', scopeKey: 'shop-1', title: 'Cancel order', status: 'done', rounds: 2, costUsd: 0, busy: false,
      orientation: null, spec: { goal: { text: 'Cancel', measure: 'm' }, actors: [], flow: [], edgeCases: [], rules: [], outOfScope: [],
        criteria: [{ id: 'R-po-1', text: 'Cancel while unpaid' }], assumptions: [], openQuestions: [], edited: {} },
      pending: null, lastError: null, state: 'ready', unaskedRejections: [], changedSinceStart: [],
      readiness: { ok: true, passed: 6, total: 6, checks: [], overridable: false },
      starts: [{ version: 1, workflowId: 'wf_shape', sourceBranch: '', runId: 'r1', pipelineId: null, run: null, startedAt: '2026-12-01T10:00:00.000Z' }],
    }, turns: [] },
  };
  globalThis.fetch = async (url, opts = {}) => {
    const body = routes[`${opts.method || 'GET'} ${url}`];
    const status = body !== undefined ? 200 : 404;
    return { ok: status < 400, status, json: async () => body ?? { error: 'not found' }, text: async () => '' };
  };
  try {
    const { createRequirementsView } = await import('../ui/public/requirements-view.mjs');
    const host = document.createElement('div');
    document.body.append(host);
    const view = createRequirementsView({ host, subEl: document.createElement('div'), msgEl: document.createElement('p'), deps: { route: () => {}, openRun: () => {} } });
    await view.show('feature/4');
    const card = () => host.querySelector('.req-build');
    assert.ok(card(), 'the Ready to build card is shown');
    assert.ok([...card().querySelectorAll('.chip')].some((c) => c.textContent === 'Workflow · wf_shape'), 'the chip names the raw id');
    card().querySelector('[data-ui="build-change"]').click();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const wf = card().querySelector('select[data-ui="build-workflow"]');
    assert.deepEqual([...wf.options].map((o) => [o.value, o.textContent]), [['wf_auto', 'Auto'], ['wf_default', 'Default'], ['wf_x', 'Careful'], ['wf_shape', 'wf_shape']]);
    assert.equal(wf.value, 'wf_shape');
  } finally {
    globalThis.fetch = realFetch;
    for (const k of KEYS) { if (saved[k]) Object.defineProperty(globalThis, k, saved[k]); else delete globalThis[k]; }
    window.close();
  }
});
