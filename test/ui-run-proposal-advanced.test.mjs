// test/ui-run-proposal-advanced.test.mjs — plan 05 (05-6, C14): Advanced carries everything. The card's prefill
// (prefillFromProposal over a stub card ctx) handed to the real New run form: the models as the run-only lane (a hold with
// no run id, never rerunOf), the PR choice, the schedule, the preset, the plan, the requirements; and the card link, so a
// start there marks the card started (the server's flip for askThreadId/askCardId is pinned in test/ask-api-cards). The
// link belongs to the visit: leaving the form, another hand-off, a start, or a card answered elsewhere drops it.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { GRAPH_DEFAULT_WORKFLOW } from '../src/core/graph/builtin-workflows.mjs';
import { prefillFromProposal } from '../ui/public/chat/run-proposal-card.mjs';
import { scheduleFieldsOf } from '../src/shared/run-card-body.mjs';
import { proposalBlock } from './fixtures/run-proposal-card.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';


const TID = 'ask_00000001';
const CARD_ID = 'card_00a0c001';
const DIR = '/repos/shareloom-app';
const MODELS = [
  { id: 'claude-opus-5-5', efforts: ['medium', 'high'], harnesses: ['claude'] },
  { id: 'claude-haiku-4-5', efforts: ['medium', 'high'], harnesses: ['claude'] },
  { id: 'gpt-5.5', efforts: ['medium', 'high'], harnesses: ['codex'] },
];
const PROJECT = { target: 'project', projectKey: 'shareloom-app-0a1b2c3d', projectName: 'shareloom-app', projectDir: DIR,
  workspaceId: null, workspaceName: null, members: null };
const CARD = Object.freeze({
  ...PROJECT, workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', memoryScope: null,
  sourceBranchByKey: null, note: null, attachments: [],
  title: 'Rewrite the invite token signer', brief: 'Replace the HMAC signer with Ed25519 keys.',
  sourceBranch: 'main', featureBranch: 'feat/ed25519-invites',
});
/** A workflow that takes a plan (Default writes its own, and New run refuses a plan for it). */
const TAKES_PLAN = { id: 'wf_build_plan', name: 'Build a plan', version: 2, nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }, { id: 'n_impl', kind: 'agent', key: 'implementer' }], wires: [] };
const PRESET = { id: 'rp_0a1b2c3d', name: 'Careful', scope: { kind: 'project', ref: 'shareloom-app-0a1b2c3d' }, workflowName: 'Default',
  setup: { workflowId: 'wf_default', guardrailsId: 'normal', engine: 'claude', overlay: { nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' } } } } };

const waitFor = async (pred, ms = 4000) => {
  const end = Date.now() + ms;
  while (!pred()) { if (Date.now() > end) throw new Error('waitFor timed out'); await new Promise((r) => setTimeout(r, 0)); }
};
const ok = (body, status = 200) => Promise.resolve({ ok: status < 300, status, json: async () => body });

/** The fetch arms a card's prefill meets, for the boot (the project list is read once, at boot) and every test.
 *  `box` is the current test's: `box.presets`, and `box.replies` answers the next POSTs in order. */
let box = { posts: [], replies: [], presets: [] };
const handler = (url, opts) => {
  const method = (opts && opts.method) || 'GET';
  if (url.endsWith('/api/projects')) return ok({ projects: [{ name: 'shareloom-app', key: 'shareloom-app-0a1b2c3d', path: DIR, exists: true }] });
  if (url.includes('/api/workflows/wf_default')) return ok(GRAPH_DEFAULT_WORKFLOW);
  if (url.includes('/api/workflows/wf_build_plan')) return ok(TAKES_PLAN);
  if (url.endsWith('/api/workflows')) return ok({ workflows: [{ id: 'wf_default', name: 'Default', version: 2 }, { id: 'wf_build_plan', name: 'Build a plan', version: 2 }] });
  if (url.includes('/api/guardrails')) return ok({ guardrails: [{ id: 'permissive', name: 'Permissive', settings: null }, { id: 'normal', name: 'Normal', settings: {} }] });
  if (url.includes('/api/presets') && method === 'GET') return ok({ presets: box.presets });
  if (url.includes('/api/run-defaults')) {
    return ok({ engine: { value: 'claude', source: 'default' }, execEnv: { value: 'local', source: 'default' },
      pr: { open: { value: 'none', source: 'default' }, slices: { value: 'each', source: 'default' } } });
  }
  if (url.includes('/api/config')) return ok({ config: { steps: {}, customModels: [], activeWorkflowId: 'wf_default' }, models: MODELS, efforts: ['medium', 'high'] });
  if (url.includes('/api/branches')) return ok({ status: 'ok', branches: ['main', 'dev'], current: 'main', defaultBranch: 'main' });
  if (url.endsWith('/api/run') && method === 'POST') {
    box.posts.push(JSON.parse(opts.body));
    return box.replies.shift() || ok({ runId: `run-${box.posts.length}` });
  }
  return null;
};
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: handler });

/** The New run form, fresh, with this test's presets. */
async function bootNew({ presets = [], flags = null } = {}) {
  box = { posts: [], replies: [], presets };
  await app.fresh({ hash: '#new', ...(flags ? { flags } : {}) });
  await app.settle(12);
  return { box, doc: app.document, win: app.window };
}

/** The card's own prefill, through the card module (the stub ctx of a card in chat TID). */
async function prefillOf(card, { requirements = [] } = {}) {
  const ctx = { threadId: () => TID, runDefaults: async () => ({ guardrails: 'normal' }), requirementsFor: () => requirements };
  return prefillFromProposal(proposalBlock(card, { id: CARD_ID }), ctx);
}
async function openWith(t, prefill) {
  t.win.__np.openNewPipeline(prefill);
  await waitFor(() => t.doc.querySelector('#title').value === prefill.title);
  await app.settle(30);
}
async function submit(t) {
  const n = t.box.posts.length;
  t.doc.querySelector('#run-form').dispatchEvent(new t.win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => t.box.posts.length > n);
  await app.settle(8);
  return t.box.posts[t.box.posts.length - 1];
}

test('models arrive as the run-only lane, no rerunOf on submit; Normal and the PR choice survive Advanced and Start', async () => {
  const t = await bootNew();
  const nodes = { n_plan: { model: 'claude-haiku-4-5', effort: 'medium' }, n_impl: { model: 'claude-opus-5-5', effort: 'high' } };
  const p = await prefillOf({ ...CARD, nodes, named: ['guardrails', 'models', 'pr'], pr: { open: 'draft' } });
  await openWith(t, p);
  const d = t.doc;
  assert.equal(d.querySelector('#guardrailsSelect').value, 'normal', 'the hold did not reset the set to Permissive');
  assert.equal(d.querySelector('#workflowSelect').value, 'wf_default');
  assert.equal(d.querySelector('#prOpen').value, 'draft');
  assert.equal(d.querySelector('.agent-row[data-node-id="n_plan"] .step-model').value, 'claude-haiku-4-5', 'the card\'s Planner pick shows');
  assert.equal(d.querySelector('#rerun-notes').hidden, true, 'a card is no rerun: no notes');
  const body = await submit(t);
  assert.deepEqual(body.overlay, { nodes });
  assert.equal('rerunOf' in body, false);
  assert.equal(body.guardrailsId, 'normal');
  assert.deepEqual(body.pr, { open: 'draft' });
  assert.equal(body.title, CARD.title);
  assert.equal(body.prompt, CARD.brief);
});

test('a Codex card keeps Codex through Advanced and Start', async () => {
  const t = await bootNew();
  const nodes = { n_impl: { model: 'gpt-5.5', effort: 'high' } };
  await openWith(t, await prefillOf({ ...CARD, engine: 'codex', nodes, named: ['engine', 'models'] }));
  assert.equal(t.doc.querySelector('#engineSelect').value, 'codex');
  const body = await submit(t);
  assert.equal(body.engine, 'codex');
  assert.deepEqual(body.overlay, { nodes });
});

test('the PR choice, and the schedule through scheduleFieldsOf (08-7b: a card\'s Shaper slices are not sent)', async () => {
  const t = await bootNew();
  const schedule = { kind: 'repeat', rule: { freq: 'daily', interval: 1, time: '03:30', tz: 'Europe/Sofia' }, overlap: 'skip', maxFailures: 3 };
  await openWith(t, await prefillOf({ ...CARD, schedule, pr: { open: 'ready', slices: 'one' }, named: ['pr'] }));
  assert.equal(t.doc.querySelector('#new-sched').hidden, false, 'the form reads as Schedule');
  assert.equal(t.doc.querySelector('#prSlices'), null, 'New run has no slices field');
  const body = await submit(t);
  assert.deepEqual(body.repeat, scheduleFieldsOf(schedule).repeat);
  assert.deepEqual(body.pr, { open: 'ready' });

  // A later card that names neither leaves neither from the first one.
  await openWith(t, await prefillOf({ ...CARD, title: 'Second card' }));
  assert.equal(t.doc.querySelector('#new-sched').hidden, true);
  const plain = await submit(t);
  for (const k of ['repeat', 'scheduledFor', 'pr']) assert.equal(k in plain, false, k);
});

test('an after-run card keeps its own source branch unless it chains on the run before it', async () => {
  const t = await bootNew();
  const after = { kind: 'ticket', id: 'tk_0a1b2c3d', title: 'Bump dependencies' };
  await openWith(t, await prefillOf({ ...CARD, sourceBranch: 'dev', schedule: { kind: 'after', after, policy: 'done' } }));
  const own = await submit(t);
  assert.deepEqual(own.after, after);
  assert.equal(own.sourceBranch, 'dev');
  assert.equal('sourceFromPrevious' in own, false);

  await openWith(t, await prefillOf({ ...CARD, title: 'Chained', sourceBranch: null, schedule: { kind: 'after', after, policy: 'done', sourceFromPrevious: true } }));
  const chained = await submit(t);
  assert.equal(chained.sourceFromPrevious, true);
  assert.equal('sourceBranch' in chained, false);
});

test('the preset: applied through applyPreset, its id on the start, no models hold', async () => {
  const t = await bootNew({ presets: [PRESET] });
  const card = { ...CARD, nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' } },
    preset: { id: PRESET.id, workflowId: 'wf_default', setup: PRESET.setup }, named: ['models', 'preset'] };
  const p = await prefillOf(card);
  assert.equal('rerun' in p, false);
  await openWith(t, p);
  assert.equal(t.doc.querySelector('#presetSelect').value, PRESET.id);
  const body = await submit(t);
  assert.equal(body.presetId, PRESET.id);
  assert.equal('rerunOf' in body, false);
  assert.deepEqual(body.overlay, PRESET.setup.overlay);
});

test("a preset that differs from the card: the card's own picks win, the preset fills the rest (M10)", async () => {
  const other = { id: 'rp_0e0f0a0b', name: 'Loose', scope: { kind: 'project', ref: 'shareloom-app-0a1b2c3d' }, workflowName: 'Default',
    setup: { workflowId: 'wf_default', guardrailsId: 'permissive', engine: 'claude', sourceBranch: 'dev', nightMode: true } };
  const t = await bootNew({ presets: [other] });
  const card = { ...CARD, engine: 'codex', guardrailsId: 'normal', sourceBranch: 'main',
    preset: { id: other.id, workflowId: 'wf_default', setup: other.setup }, named: ['guardrails', 'engine', 'preset'] };
  await openWith(t, await prefillOf(card));
  assert.equal(t.doc.querySelector('#presetSelect').value, other.id);
  const body = await submit(t);
  assert.equal(body.presetId, other.id);
  assert.equal(body.guardrailsId, 'normal', "the card's set, not the preset's Permissive");
  assert.equal(body.engine, 'codex');
  assert.equal(body.sourceBranch, 'main');
  assert.equal(body.featureBranch, CARD.featureBranch);
  assert.equal(body.nightMode, true, 'what the card does not name comes from the preset');
  assert.equal(body.askCardId, CARD_ID);
});

/** A project preset that differs from the card (Permissive, its own workflow or branches). */
const loosePreset = (setup) => ({ id: 'rp_0e0f0a0c', name: 'Loose', scope: { kind: 'project', ref: 'shareloom-app-0a1b2c3d' }, workflowName: 'X',
  setup: { workflowId: 'wf_default', guardrailsId: 'permissive', engine: 'claude', ...setup } });

test("M10: the card's workflow wins over its preset's (a card on Default, a preset on Build a plan)", async () => {
  const other = loosePreset({ workflowId: 'wf_build_plan' });
  const t = await bootNew({ presets: [other] });
  const card = { ...CARD, preset: { id: other.id, workflowId: 'wf_build_plan', setup: other.setup }, named: ['guardrails', 'preset'] };
  await openWith(t, await prefillOf(card));
  const body = await submit(t);
  assert.equal(body.presetId, other.id);
  assert.equal(body.workflowId, 'wf_default');
});

test("M10: a card on its source branch stays there when its preset names a feature branch", async () => {
  const other = loosePreset({ featureBranch: 'feat/from-preset' });
  const t = await bootNew({ presets: [other] });
  const card = { ...CARD, featureBranch: null, sameAsSource: true, preset: { id: other.id, workflowId: 'wf_default', setup: other.setup }, named: ['guardrails', 'preset'] };
  await openWith(t, await prefillOf(card));
  const body = await submit(t);
  assert.equal(body.presetId, other.id);
  assert.equal(body.sameAsSource, true);
});

test('the plan: the Plan source, the plan set, the brief as the pane\'s Request', async () => {
  const t = await bootNew();
  const plan = { from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] };
  await openWith(t, await prefillOf({ ...CARD, workflowId: 'wf_build_plan', workflowName: 'Build a plan', title: 'Billing page', brief: 'Leave out the invoices.', plan }));
  const pane = t.doc.querySelector('#plan-pane');
  assert.equal(pane.classList.contains('hidden'), false);
  assert.equal(pane.querySelector('[data-plan-file]').value, 'plans/billing-page.md');
  assert.equal(pane.querySelector('[data-plan-request]').value, 'Leave out the invoices.');
  const body = await submit(t);
  assert.deepEqual(body.plan, { file: 'plans/billing-page.md' });
  assert.equal(body.prompt, 'Leave out the invoices.');
});

test('the requirements ride only where the flag is on', async () => {
  const on = await bootNew({ flags: { requirements: true } });
  await openWith(on, await prefillOf(CARD, { requirements: [{ seq: 7 }] }));
  assert.deepEqual((await submit(on)).requirements, [{ seq: 7 }]);

  const off = await bootNew({ flags: { requirements: false } });
  await openWith(off, await prefillOf({ ...CARD, title: 'Flag off' }, { requirements: [{ seq: 7 }] }));
  assert.equal('requirements' in (await submit(off)), false);
});

test('a start from New run marks the card started: the link and the Runs in pick ride once', async () => {
  const t = await bootNew();
  await openWith(t, await prefillOf(CARD));
  const body = await submit(t);
  assert.equal(body.askThreadId, TID);
  assert.equal(body.askCardId, CARD_ID);
  assert.equal(body.execEnv, 'local', 'named even at the default: the server would take the card\'s otherwise');
  // The start used the link: the next Start from the same form is a plain run.
  t.doc.querySelector('#title').value = 'Again';
  t.doc.querySelector('#prompt').value = 'Once more.';
  const again = await submit(t);
  for (const k of ['askThreadId', 'askCardId']) assert.equal(k in again, false, k);
  assert.equal('execEnv' in again, false, 'no link: the default stays unsent');
});

test('a card answered elsewhere: the 409 drops the link and says so; the form stays', async () => {
  const t = await bootNew();
  await openWith(t, await prefillOf(CARD));
  t.box.replies.push(ok({ error: 'card is started' }, 409));
  const body = await submit(t);
  assert.equal(body.askCardId, CARD_ID);
  assert.match(t.doc.querySelector('#run-form').textContent, /no longer linked to the proposal in Chat/);
  assert.equal(t.doc.querySelector('#title').value, CARD.title, 'the form keeps what it holds');
  const again = await submit(t);
  assert.equal('askCardId' in again, false);
  assert.equal(again.title, CARD.title);
});

test('leaving New run drops the link; so does another hand-off', async () => {
  const t = await bootNew();
  await openWith(t, await prefillOf(CARD));
  app.go('#runs');
  await app.settle(8);
  app.go('#new');
  await app.settle(12);
  t.doc.querySelector('#title').value = 'Typed';
  t.doc.querySelector('#prompt').value = 'Something else.';
  const body = await submit(t);
  assert.equal('askCardId' in body, false);

  await openWith(t, await prefillOf(CARD));
  await openWith(t, { target: 'project', projectDir: DIR, workflowId: 'wf_default', prompt: 'Plain hand-off', title: 'Plain' });
  const plain = await submit(t);
  assert.equal('askCardId' in plain, false);
});
