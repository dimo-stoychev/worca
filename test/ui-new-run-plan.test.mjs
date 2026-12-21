// test/ui-new-run-plan.test.mjs — New run's Plan source (plan 03 C11): the pane ui/public/new-run/plan-pane.mjs on its
// own (jsdom), then the form around it in the real app (the source button, the prefill, the submit).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createPlanPane } from '../ui/public/new-run/plan-pane.mjs';
import { RUN_PLAN_ERRORS, RUN_PLAN_MAX_CHARS } from '../src/shared/plan-input.mjs';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const trackDom = useDomRelease(after);   // the pane tests' own windows, released at the file's end: never the shared app's
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 10) => { for (let i = 0; i < n; i++) await tick(); };

function paneDoc() {
  const dom = trackDom(new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' }));
  return dom.window;
}
const ARTS = {
  artifacts: [
    { kind: 'plan', relPath: 'p1t1-plan.md' },
    { kind: 'review', relPath: 'review/cycle1.md' },
    { kind: 'log', relPath: 'run.log' },
    { kind: 'extra', relPath: 'extras/team-accounts.fig' },
    { kind: 'extra', relPath: 'extras/notes.md' },
  ],
};
function makePane({ arts = () => ARTS } = {}) {
  const window = paneDoc();
  const asked = [];
  const changes = { n: 0 };
  const pane = createPlanPane(window.document, {
    onListChange: () => { changes.n++; },
    fetchJson: async () => { throw new Error('the pane reads a run\'s files through artifactsOf'); },
    artifactsOf: async (id) => { asked.push(id); return arts(id); },
  });
  window.document.body.appendChild(pane.el);
  const q = (s) => pane.el.querySelector(s);
  const mode = (m) => q(`[data-plan-src="${m}"]`).click();
  const type = (sel, v) => { const i = q(sel); i.value = v; i.dispatchEvent(new window.Event('input', { bubbles: true })); };
  return { window, pane, q, mode, type, asked, changes };
}

test('the pane gives each of the three forms, and the request apart', async () => {
  const { pane, q, mode, type } = makePane();
  // Its parts, as C11 names them.
  assert.deepEqual([...pane.el.querySelectorAll('[data-plan-src]')].map((b) => b.textContent), ['From a run', 'From the project', 'Paste']);
  assert.equal(q('[data-plan-file]').placeholder, 'plans/billing-page.md');
  assert.equal(q('[data-plan-request]').placeholder, 'Anything to add to the plan, such as what to leave out');
  assert.match(pane.el.textContent, /Request \(optional\)/);
  assert.match(pane.el.textContent, /Run id/);
  assert.match(pane.el.textContent, /Path in the project/);

  // From a run: the id, the file picked from its list, the attached files ticked.
  type('[data-plan-run]', '3f9a1c2e');
  await settle();
  q('[data-plan-path]').value = 'p1t1-plan.md';
  q('input[type="checkbox"][value="team-accounts.fig"]').checked = true;
  assert.deepEqual(pane.value(), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] });
  assert.equal(pane.error(), null);
  q('input[type="checkbox"][value="team-accounts.fig"]').checked = false;
  assert.deepEqual(pane.value(), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } }, 'no files ticked: no files key');

  // From the project: the path as typed.
  mode('file');
  assert.equal(q('[data-plan-part="file"]').hidden, false);
  assert.equal(q('[data-plan-part="run"]').hidden, true);
  type('[data-plan-file]', '  plans/billing-page.md ');
  assert.deepEqual(pane.value(), { file: 'plans/billing-page.md' });
  assert.equal(q('[data-plan-src="file"]').getAttribute('aria-pressed'), 'true');

  // Paste: the text itself.
  mode('text');
  type('[data-plan-text]', '# Billing page\nBuild it.');
  assert.deepEqual(pane.value(), { text: '# Billing page\nBuild it.' });

  // The request is never part of the plan.
  type('[data-plan-request]', '  Leave out the invoices. ');
  assert.equal(pane.request(), 'Leave out the invoices.');
  assert.deepEqual(pane.value(), { text: '# Billing page\nBuild it.' });
  assert.ok(q('[data-plan-request]').closest('[data-plan-part]') === null, 'the request sits under all three forms');
});

test('a path outside the project, an empty paste and a wrong run id stop Start with the C1 text', async () => {
  const { pane, mode, type } = makePane();
  // A run id that is not 8 hex characters.
  type('[data-plan-run]', '3f9a1c2');
  assert.equal(pane.error(), RUN_PLAN_ERRORS.artifactShape);
  assert.equal(pane.value(), null);
  type('[data-plan-run]', '3F9A1C2Z');
  assert.equal(pane.error(), RUN_PLAN_ERRORS.artifactShape);
  // A good id with no file picked yet.
  type('[data-plan-run]', 'deadbeef');
  assert.equal(pane.error(), RUN_PLAN_ERRORS.artifactShape);

  mode('file');
  for (const bad of ['', '/etc/passwd', '../secrets.md', 'plans/../../x.md', 'C:\\plans\\x.md', 'plans\\x.md']) {
    type('[data-plan-file]', bad);
    assert.equal(pane.error(), RUN_PLAN_ERRORS.filePath, JSON.stringify(bad));
    assert.equal(pane.value(), null);
  }
  type('[data-plan-file]', 'plans/billing-page.md');
  assert.equal(pane.error(), null);

  mode('text');
  type('[data-plan-text]', '   \n  ');
  assert.equal(pane.error(), RUN_PLAN_ERRORS.empty);
  assert.equal(pane.value(), null);
  type('[data-plan-text]', 'x'.repeat(RUN_PLAN_MAX_CHARS + 1));
  assert.equal(pane.error(), RUN_PLAN_ERRORS.tooLong(RUN_PLAN_MAX_CHARS + 1));
});

test('From a run lists the run\'s .md files and its attached files as Goes with the plan', async () => {
  const { pane, q, type, asked } = makePane();
  type('[data-plan-run]', '3f9a1c2e');
  await settle();
  assert.deepEqual(asked, ['3f9a1c2e']);
  const opts = [...q('[data-plan-path]').options].filter((o) => o.value).map((o) => o.value);
  assert.deepEqual(opts, ['p1t1-plan.md', 'review/cycle1.md'], '.md files only, never an attached file');
  const boxes = [...pane.el.querySelectorAll('[data-plan-files] input[type="checkbox"]')];
  assert.deepEqual(boxes.map((b) => b.value), ['team-accounts.fig', 'notes.md']);
  for (const b of boxes) assert.match(b.closest('label').textContent, /Goes with the plan/);
  assert.match(pane.el.querySelector('[data-plan-files]').textContent, /team-accounts\.fig/);
});

test('an older run\'s list never paints over a newer one', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const { q, type } = makePane({ arts: (id) => (id === 'aaaaaaaa' ? held.then(() => ({ artifacts: [{ kind: 'plan', relPath: 'old.md' }] })) : ARTS) });
  type('[data-plan-run]', 'aaaaaaaa');
  type('[data-plan-run]', 'bbbbbbbb');
  await settle();
  release();
  await settle();
  assert.deepEqual([...q('[data-plan-path]').options].filter((o) => o.value).map((o) => o.value), ['p1t1-plan.md', 'review/cycle1.md']);
});

test('set(): each form, the name and where it came from, and a note; the wanted file is sendable before the list lands', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const { pane, q } = makePane({ arts: () => held.then(() => ARTS) });
  pane.set({ artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] }, { name: 'p1t1-plan.md', runTitle: 'Billing plan' });
  assert.equal(q('[data-plan-src="run"]').getAttribute('aria-pressed'), 'true');
  assert.equal(q('[data-plan-run]').value, '3f9a1c2e');
  assert.deepEqual(pane.value(), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] });
  assert.match(q('[data-plan-show]').textContent, /p1t1-plan\.md · from Billing plan/);
  release();
  await settle();
  assert.equal(q('[data-plan-path]').value, 'p1t1-plan.md');
  assert.equal(q('input[type="checkbox"][value="team-accounts.fig"]').checked, true);
  assert.equal(q('input[type="checkbox"][value="notes.md"]').checked, false);

  pane.set({ text: '# Copy\nas given' }, { name: 'worca-plan-ab12cd34.md', note: 'The plan\'s source has changed or is gone: this run gets the copy the earlier run was given.' });
  assert.equal(q('[data-plan-src="text"]').getAttribute('aria-pressed'), 'true');
  assert.equal(q('[data-plan-text]').value, '# Copy\nas given');
  assert.match(q('[data-plan-note]').textContent, /this run gets the copy/);
  assert.equal(q('[data-plan-note]').hidden, false);

  pane.set({ file: 'plans/a.md' });
  assert.equal(q('[data-plan-file]').value, 'plans/a.md');
  assert.equal(q('[data-plan-note]').hidden, true, 'a set with no note clears the last one');
  assert.equal(q('[data-plan-show]').hidden, true);

  pane.set(null, { note: 'The earlier run\'s plan is gone. Choose a plan before you start.' });
  assert.equal(pane.value(), null);
  assert.notEqual(pane.error(), null);
  assert.match(q('[data-plan-note]').textContent, /Choose a plan before you start/);
});

const NOTES_PLAN = { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['notes.md'] };

test('set() of a run plan whose list lacks a wanted file: value() drops the file and onListChange runs once', async () => {
  const { pane, changes } = makePane({ arts: () => ({ artifacts: [{ kind: 'plan', relPath: 'p1t1-plan.md' }] }) });
  pane.set(NOTES_PLAN);
  await settle();
  assert.deepEqual(pane.value(), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } });
  assert.equal(changes.n, 1);
});

test('a list that holds the wanted file keeps it ticked and stays quiet', async () => {
  const { pane, changes } = makePane();
  pane.set(NOTES_PLAN);
  await settle();
  assert.deepEqual(pane.value().files, ['notes.md']);
  assert.equal(changes.n, 0);
});

test('a list that cannot be read keeps the wanted plan and stays quiet', async () => {
  for (const arts of [() => null, () => { throw new Error('down'); }]) {
    const { pane, q, changes } = makePane({ arts });
    pane.set(NOTES_PLAN);
    await settle();
    assert.deepEqual(pane.value(), NOTES_PLAN);
    assert.match(q('.plan-part .hint:not([hidden])').textContent, /Could not list the files of run 3f9a1c2e\./);
    assert.equal(changes.n, 0);
  }
});

test('a late list for an earlier run id changes nothing and calls nothing', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const { pane, q, type, changes } = makePane({ arts: (id) => (id === 'aaaaaaaa' ? held.then(() => ({ artifacts: [{ kind: 'plan', relPath: 'old.md' }] })) : ARTS) });
  type('[data-plan-run]', 'aaaaaaaa');
  pane.set({ artifact: { run: 'bbbbbbbb', path: 'p1t1-plan.md' }, files: ['notes.md'] });
  await settle();
  const after = changes.n;
  release();
  await settle();
  assert.equal(changes.n, after);
  assert.deepEqual([...q('[data-plan-path]').options].filter((o) => o.value).map((o) => o.value), ['p1t1-plan.md', 'review/cycle1.md']);
});

// ---- the form around the pane (the real app) -------------------------------------------------------------------

const PROJECTS = [{ name: 'shop', path: '/a/shop', exists: true, key: 'shop-1234abcd' }];
const TAKES = { id: 'wf_build_plan', name: 'Build a plan', version: 2, nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }, { id: 'n_impl', kind: 'agent', key: 'implementer' }], wires: [] };
const PLANS = { id: 'wf_lean', name: 'Lean', version: 2, nodes: [{ id: 'n_task', kind: 'task', config: {} }, { id: 'n_plan', kind: 'agent', key: 'planner' }], wires: [] };

// One boot of app.js for the file (test/helpers/shared-app-boot.mjs), reset before each test; each test opens New run.
const json = (body, status = 200) => Promise.resolve({ ok: status < 300, status, json: async () => body });
// The file's answers (the app loads its projects and workflows at boot); each test records its own posts.
const formApi = (u) => {
  if (u.includes('/api/projects')) return json({ projects: PROJECTS });
  if (u.includes('/api/workflows/wf_build_plan')) return json(TAKES);
  if (u.includes('/api/workflows/wf_lean')) return json(PLANS);
  if (u.endsWith('/api/workflows')) return json({ workflows: [{ id: 'wf_default', name: 'Default', version: 2 }, { id: 'wf_build_plan', name: 'Build a plan', version: 2 }, { id: 'wf_lean', name: 'Lean', version: 2 }] });
  if (/\/api\/runs\/[0-9a-f]{8}\/artifacts/.test(u)) return json(ARTS);
  return null;
};
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: formApi });

async function openForm({ attached = null, flags = '', arts = null } = {}) {
  const posts = [];
  const fetchHandler = (u, opts) => {
    if (arts && /\/api\/runs\/[0-9a-f]{8}\/artifacts/.test(u)) return arts();
    if (u.endsWith('/api/run') && opts && opts.method === 'POST') { posts.push(JSON.parse(opts.body)); return json({ runId: `run-${posts.length}` }); }
    return null;
  };
  await app.fresh({
    fetchHandler, hash: 'new',
    ...(attached ? { session: { 'worca-cc.attach.newrun': JSON.stringify({ items: attached, scope: {} }) } } : {}),
    ...(flags ? { flags: Object.fromEntries(flags.split(/\s+/).map((k) => [k, true])) } : {}),
  });
  // The one form outlives each test: back to the Prompt source, as a freshly loaded form starts.
  app.document.querySelector('#source-seg button[data-src="prompt"]').click();
  await settle();
  return { window: app.window, doc: app.document, posts };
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

test('New run: Plan is a third source; the pane shows, the request rides as prompt, the plan as plan', async () => {
  const ctx = await openForm();
  const btn = ctx.doc.querySelector('#source-seg button[data-src="plan"]');
  assert.ok(btn, 'a Plan button in #source-seg');
  assert.equal(btn.textContent, 'Plan');
  assert.ok(ctx.doc.querySelector('input[name="source"][value="plan"]'), 'its radio');
  const pane = ctx.doc.querySelector('#plan-pane');
  assert.equal(pane.classList.contains('hidden'), true);
  await pickProject(ctx);
  await pickWorkflow(ctx, 'wf_build_plan');
  btn.click();
  assert.equal(pane.classList.contains('hidden'), false);
  assert.equal(ctx.doc.querySelector('#prompt-pane').classList.contains('hidden'), true);
  pane.querySelector('[data-plan-src="file"]').click();
  type(ctx, '#plan-pane [data-plan-file]', 'plans/billing-page.md');
  ctx.doc.querySelector('#title').value = 'Billing';
  let body = await submit(ctx);
  assert.deepEqual(body.plan, { file: 'plans/billing-page.md' });
  assert.equal('prompt' in body, false, 'no request: no prompt');
  assert.equal('promptMarkdown' in body, false);
  assert.equal(body.workflowId, 'wf_build_plan');

  // A start clears the task; Reuse last puts the plan back.
  assert.equal(pane.querySelector('[data-plan-file]').value, '');
  ctx.doc.querySelector('#reuse-task-btn').click();
  await settle();
  assert.equal(pane.classList.contains('hidden'), false, 'Reuse last goes back to the Plan source');
  assert.equal(pane.querySelector('[data-plan-file]').value, 'plans/billing-page.md');

  type(ctx, '#plan-pane [data-plan-request]', 'Leave out the invoices.');
  body = await submit(ctx);
  assert.deepEqual(body.plan, { file: 'plans/billing-page.md' });
  assert.equal(body.prompt, 'Leave out the invoices.');
});

test('New run: a pane error stops Start with the C1 text, and nothing is sent', async () => {
  const ctx = await openForm();
  await pickProject(ctx);
  await pickWorkflow(ctx, 'wf_build_plan');
  ctx.doc.querySelector('#source-seg button[data-src="plan"]').click();
  ctx.doc.querySelector('#plan-pane [data-plan-src="file"]').click();
  type(ctx, '#plan-pane [data-plan-file]', '../outside.md');
  ctx.doc.querySelector('#title').value = 'X';
  await submit(ctx);
  assert.equal(ctx.posts.length, 0);
  assert.match(ctx.doc.querySelector('#run-form').textContent, new RegExp(RUN_PLAN_ERRORS.filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('New run: a workflow that writes its own plan is named under the picker and Start is off', async () => {
  const ctx = await openForm();
  await pickProject(ctx);
  await pickWorkflow(ctx, 'wf_lean');
  // A refused Start first: it clears the form's field errors, and the note under the picker is not one of them.
  ctx.doc.querySelector('#title').value = '';
  await submit(ctx);
  assert.equal(ctx.posts.length, 0);
  const note = ctx.doc.querySelector('#planWorkflowNote');
  assert.ok(note);
  assert.equal(note.hidden, true, 'the prompt source: no word about plans');
  ctx.doc.querySelector('#source-seg button[data-src="plan"]').click();
  await settle(8);
  assert.equal(note.hidden, false);
  assert.equal(note.textContent, RUN_PLAN_ERRORS.workflowPlans('Lean'));
  assert.equal(ctx.doc.querySelector('#start-btn').disabled, true);
  ctx.doc.querySelector('#plan-pane [data-plan-src="text"]').click();
  type(ctx, '#plan-pane [data-plan-text]', '# A plan');
  ctx.doc.querySelector('#title').value = 'X';
  await submit(ctx);
  assert.equal(ctx.posts.length, 0, 'Enter in a field cannot start it either');
  await pickWorkflow(ctx, 'wf_build_plan');
  assert.equal(note.hidden, true);
  assert.equal(ctx.doc.querySelector('#start-btn').disabled, false);
  await pickWorkflow(ctx, 'wf_auto');
  assert.equal(note.hidden, true, 'Auto takes a plan');
  ctx.doc.querySelector('#source-seg button[data-src="prompt"]').click();
  await pickWorkflow(ctx, 'wf_lean');
  assert.equal(note.hidden, true, 'back on Prompt: no refusal');
  assert.equal(ctx.doc.querySelector('#start-btn').disabled, false);
});

test('a prefill with plan and prompt: the Plan source, the plan set, the request in the pane\'s field, the source kept at every level', async () => {
  const ctx = await openForm();
  ctx.window.__np.openNewPipeline({
    target: 'project', projectDir: '/a/shop', workflowId: 'wf_build_plan', title: 'Billing page',
    prompt: 'Leave out the invoices.', plan: { file: 'plans/billing-page.md' }, planShow: { name: 'billing-page.md' },
  });
  await settle(30);
  const pane = ctx.doc.querySelector('#plan-pane');
  assert.equal(pane.classList.contains('hidden'), false);
  assert.equal(ctx.doc.querySelector('input[name="source"][value="plan"]').checked, true);
  assert.equal(ctx.doc.querySelector('#source-seg button[data-src="plan"]').getAttribute('aria-pressed'), 'true');
  assert.equal(pane.querySelector('[data-plan-file]').value, 'plans/billing-page.md');
  assert.equal(pane.querySelector('[data-plan-request]').value, 'Leave out the invoices.', 'the request stays beside the plan');
  assert.equal(ctx.doc.querySelector('#prompt').value, '', 'never in the Prompt field');
  assert.equal(ctx.doc.querySelector('#source-field').dataset.levelKeep, '1');
  const body = await submit(ctx);
  assert.deepEqual(body.plan, { file: 'plans/billing-page.md' });
  assert.equal(body.prompt, 'Leave out the invoices.');
  assert.equal(body.title, 'Billing page');

  // A later prefill with no plan goes back to Prompt and lets the source field hide again.
  ctx.window.__np.openNewPipeline({ target: 'project', projectDir: '/a/shop', prompt: 'Fix it', title: 'Fix' });
  await settle(30);
  assert.equal(pane.classList.contains('hidden'), true);
  assert.equal(ctx.doc.querySelector('#prompt').value, 'Fix it');
  assert.equal(ctx.doc.querySelector('#source-field').dataset.levelKeep, undefined);
});

test('a prefill whose plan is gone (planShow alone) opens the Plan source with its note, and Start asks for a plan', async () => {
  const ctx = await openForm();
  ctx.window.__np.openNewPipeline({ target: 'project', projectDir: '/a/shop', workflowId: 'wf_build_plan', title: 'Billing page', prompt: 'Leave out the invoices.',
    plan: null, planShow: { name: 'billing.md', note: 'The earlier run\'s plan is gone. Choose a plan before you start.' } });
  await settle(30);
  const pane = ctx.doc.querySelector('#plan-pane');
  assert.equal(pane.classList.contains('hidden'), false);
  assert.match(pane.querySelector('[data-plan-note]').textContent, /Choose a plan before you start/);
  assert.equal(pane.querySelector('[data-plan-request]').value, 'Leave out the invoices.');
  assert.equal(ctx.doc.querySelector('#prompt').value, '');
  await submit(ctx);
  assert.equal(ctx.posts.length, 0, 'nothing to send yet');
});

test('an older workflow check never paints over a newer one', async () => {
  const ctx = await openForm();
  let release;
  const held = new Promise((r) => { release = r; });
  const base = ctx.window.fetch;
  ctx.window.fetch = globalThis.fetch = (url, opts) => (String(url).includes('/api/workflows/wf_lean')
    ? held.then(() => ({ ok: true, status: 200, json: async () => PLANS })) : base(url, opts));
  await pickProject(ctx);
  ctx.doc.querySelector('#source-seg button[data-src="plan"]').click();
  const sel = ctx.doc.querySelector('#workflowSelect');
  sel.value = 'wf_lean';
  sel.dispatchEvent(new ctx.window.Event('change', { bubbles: true }));
  await settle(4);
  await pickWorkflow(ctx, 'wf_auto');
  release();
  await settle(14);
  assert.equal(ctx.doc.querySelector('#planWorkflowNote').hidden, true, 'Auto is picked: the late Lean answer says nothing');
  assert.equal(ctx.doc.querySelector('#start-btn').disabled, false);
});

// A prefilled plan that brings notes.md, with an attached notes.md: the pill follows what the run's list says.
async function prefilledNotes(listAnswer) {
  let release;
  const held = new Promise((r) => { release = r; });
  const ctx = await openForm({ arts: () => held.then(() => { const a = listAnswer(); return a ? json(a) : json({}, 500); }) });
  ctx.window.__np.openNewPipeline({
    target: 'project', projectDir: '/a/shop', plan: NOTES_PLAN, extras: [{ name: 'notes.md', dataBase64: 'eA==' }],
  });
  await settle(30);
  type(ctx, '#prompt', '@notes.md @notes-2.md');
  await settle();
  const pill = () => ctx.doc.querySelector('#extrasPills .extra-pill-name').textContent;
  const label = () => ctx.doc.querySelector('#extrasPills .extra-pill-x').getAttribute('aria-label');
  const mentions = () => [...ctx.doc.querySelector('#prompt').parentNode.querySelector('.ta-hl-back').querySelectorAll('.mention-ok')].map((n) => n.textContent);
  assert.equal(pill(), 'notes-2.md', 'before the list lands the plan reserves notes.md');
  const events = [];
  const planEl = ctx.doc.querySelector('#plan-pane');
  for (const t of ['input', 'change']) planEl.addEventListener(t, () => events.push(t));
  release();
  await settle(30);
  return { ctx, pill, label, mentions, events };
}

test('a prefilled plan whose run list lacks notes.md: the pill, its remove label and the @mention read notes.md once the list lands', async () => {
  const r = await prefilledNotes(() => ({ artifacts: [{ kind: 'plan', relPath: 'p1t1-plan.md' }] }));
  assert.equal(r.pill(), 'notes.md');
  assert.equal(r.label(), 'Remove notes.md');
  assert.deepEqual(r.mentions(), ['@notes.md']);
  assert.deepEqual(r.events, []);
  assert.deepEqual(r.ctx.posts, []);
});

test('a prefilled plan whose run list has notes.md keeps the pill at notes-2.md', async () => {
  const r = await prefilledNotes(() => ARTS);
  assert.equal(r.pill(), 'notes-2.md');
  assert.equal(r.label(), 'Remove notes-2.md');
  assert.deepEqual(r.mentions(), ['@notes-2.md']);
});

test('a prefilled plan whose run list cannot be read keeps notes-2.md and says so in the pane', async () => {
  const r = await prefilledNotes(() => null);
  assert.equal(r.pill(), 'notes-2.md');
  assert.match(r.ctx.doc.querySelector('#plan-pane').textContent, /Could not list the files of run 3f9a1c2e\./);
});
