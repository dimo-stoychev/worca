// test/workflows-resolve-graph-factory.test.mjs — resolveGraph's factory model layer (src/core/factory-models.mjs): the
// built-in graphs pin no model, the factory defaults sit at the template's old position, a factory default that needs
// the Claude Code sign-in is dropped while signed out (with a note), and a user-set one is listed in `signInBlocked`.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { resolveGraph, writeGraphWorkflow, readWorkflow } from '../src/core/workflows.mjs';
import { loadAgentRegistry } from '../src/core/agent-registry.mjs';
import { addGlobalModel, removeGlobalModel } from '../src/core/settings.mjs';
import { setNodeModel } from '../src/core/config.mjs';
import { WORKSPACE_SCAN_DEFAULT_MODELS } from '../src/core/graph/builtin-workflows.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
const prev = {};
let home;
let reg;
const KEYS = ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK'];
const GW = 'gw-s46';
/** A saved workflow laid out as the old wf_shape (its constant left in plan 08, 08-12a): the plan role review n_roles
 *  with Product as its second opinion. Saved, so a factory default reads source `default` where the built-in read
 *  `template`. */
let SHAPE;
function planRolesGraph() {
  const agent = (id, key, config = {}) => ({ id, kind: 'agent', key, x: 0, y: 0, config });
  const wire = (n, from, to, config) => { const [a, ap] = from.split('.'); const [b, bp] = to.split('.');
    return { id: `w${n}`, from: { node: a, port: ap }, to: { node: b, port: bp }, ...(config ? { config } : {}) }; };
  const roles = [['product', 'Product'], ['architect', 'Architect'], ['qa', 'QA'], ['ux', 'UX'], ['security', 'Security'],
    ['devops', 'DevOps and infrastructure'], ['release', 'Release'], ['fit', 'Project fit'], ['devil', "Devil's advocate"]].map(([key, label]) => ({ key, label }));
  return { name: 'Plan role reviews', domain: 'coding', nodes: [
    { id: 'n_task', kind: 'task', x: 0, y: 0, config: {} },
    agent('n_clarify', 'clarify', { maxQuestions: 3 }), agent('n_plan', 'planner'),
    agent('n_refine', 'refiner', { approve: { kind: 'plan', port: 'plan' }, awaitAll: true }),
    agent('n_impl', 'implementer'), agent('n_review', 'reviewer'),
    { id: 'n_end', kind: 'end', x: 0, y: 0, config: {} },
    agent('n_roles', 'planReviewer', { roleReview: { roles, source: 'picked', target: 'plan', checklist: 'perspectives', sink: 'refiner', secondOpinion: 'product' } }),
  ], wires: [
    wire(1, 'n_task.task', 'n_clarify.task'), wire(2, 'n_task.task', 'n_plan.task'), wire(3, 'n_clarify.answers', 'n_plan.answers'),
    wire(4, 'n_plan.plan', 'n_roles.plan'), wire(5, 'n_roles.plan', 'n_refine.plan'), wire(6, 'n_roles.findings', 'n_refine.findings'),
    wire(7, 'n_refine.revise', 'n_roles.revise', { maxCycles: 2, onExhausted: 'clean' }), wire(8, 'n_refine.plan', 'n_impl.plan'),
    wire(9, 'n_refine.plan', 'n_review.plan'), wire(10, 'n_impl.done', 'n_review.done'), wire(11, 'n_review.review', 'n_impl.fix', { maxCycles: 3 }),
    wire(12, 'n_review.pass', 'n_end.result'),
  ] };
}
before(async () => {
  home = tmpDir('worca-factory-home-');
  for (const k of KEYS) prev[k] = process.env[k];
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  writeUser({});
  await addGlobalModel({ id: GW, label: 'Copilot Claude Sonnet 4.6', efforts: ['medium', 'high', 'xhigh'], env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  await addGlobalModel({ id: 'gw-one', label: 'Gateway one-effort', efforts: ['medium'], env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  reg = loadAgentRegistry();
  SHAPE = (await writeGraphWorkflow(planRolesGraph())).id;
});
after(() => {
  for (const k of KEYS) { if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k]; }
  rmSync(home, { recursive: true, force: true });
});
/** The user settings file, keeping the routed catalog entries addGlobalModel stored (`models`). */
function writeUser(obj) {
  mkdirSync(join(home, '.worca-cc'), { recursive: true });
  const file = join(home, '.worca-cc', 'settings.json');
  const models = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).models : undefined;
  writeFileSync(file, JSON.stringify({ ...(models ? { models } : {}), ...obj }));
}
beforeEach(() => writeUser({}));

const ROLES_COPILOT = { modelRoles: { claude: { deep: { model: GW, effort: 'medium' }, everyday: { model: GW, effort: 'medium' }, quick: { model: GW } } } };
const auth = (state) => { const fn = async () => { fn.calls += 1; return { state, source: 'cli', detail: null }; }; fn.calls = 0; return fn; };
const pairOf = (nc) => [nc.model, nc.effort];
const resolve = (wf, opts = {}, dir = gitDir('factory')) => resolveGraph(dir, wf, reg, undefined, opts);

test('signed in, no settings: a plan role review, defrag and scan resolve to today\'s values', async () => {
  const signedIn = auth('signed-in');
  const shape = await resolve(SHAPE, { claudeAuth: signedIn });
  assert.deepEqual(pairOf(shape.nodes.n_roles), ['claude-sonnet-5-5', 'medium']);
  assert.deepEqual(shape.nodes.n_roles.roles, { product: { model: 'claude-opus-5-5', effort: 'medium', source: 'default' } }, 'a saved workflow: default');
  assert.equal(shape.nodes.n_roles.wanted, undefined);
  const defrag = await resolve('wf_memory_defrag', { claudeAuth: signedIn });
  assert.deepEqual(pairOf(defrag.nodes.n_defrag), ['claude-haiku-5-5', undefined], 'no defrag factory pick: the Quick jobs step\'s Worca default');
  const scan = await resolve('wf_workspace_scan', { claudeAuth: signedIn, isWorkspace: true });
  for (const id of ['n_scan', 'n_usage']) {
    const nc = scan.nodes[id];
    assert.deepEqual([nc.model, nc.effort, nc.subagentModel, nc.subagentEffort], [WORKSPACE_SCAN_DEFAULT_MODELS.scanModel, 'medium', 'sonnet', 'medium'], id);
  }
  assert.deepEqual(pairOf(scan.nodes.n_synth), ['claude-sonnet-5', 'medium']);
  assert.equal(shape.factoryNotes, undefined);
  assert.equal(shape.signInBlocked, undefined);
  assert.deepEqual(shape.nodes, (await resolve(SHAPE)).nodes, 'identical to the unprobed resolve');
});

test('auth unknown / no claudeAuth: no probe, identical result keys and nodes', async () => {
  writeUser(ROLES_COPILOT);
  const unknown = auth('unknown');
  const a = await resolve(SHAPE, { claudeAuth: unknown });
  const b = await resolve(SHAPE);
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.deepEqual(a.nodes, b.nodes);
  assert.equal('factoryNotes' in a || 'signInBlocked' in a, false);
  assert.ok(unknown.calls <= 1);
  assert.deepEqual(pairOf(b.nodes.n_roles), [GW, 'medium'], 'the Deep role beats the factory');
});

test('signed out, Copilot roles: n_roles takes the roles (no step note: the role beats the factory), Product varies the effort', async () => {
  writeUser(ROLES_COPILOT);
  const out = auth('signed-out');
  const r = await resolve(SHAPE, { claudeAuth: out });
  const nc = r.nodes.n_roles;
  assert.deepEqual(pairOf(nc), [GW, 'medium']);
  assert.equal(nc.wanted, undefined, 'the role is the pick: the factory default was never wanted');
  assert.deepEqual(nc.roles.product, { effort: 'high', source: 'default', wanted: { model: 'claude-opus-5-5', effort: 'medium' } });
  assert.deepEqual(r.factoryNotes.map((n) => [n.setting, n.nodeId, n.role || null]), [['secondOpinion', 'n_roles', 'product']]);
  assert.deepEqual(r.factoryNotes[0].used, { model: GW, effort: 'high' });
  assert.equal(r.signInBlocked, undefined, 'routed role models need no sign-in');
  assert.equal(out.calls, 1, 'one probe for many candidates');
});

test('signed out: an empty role leaves the node null AND lists it in roleUnset', async () => {
  const r = await resolve('wf_memory_defrag', { claudeAuth: auth('signed-out') });
  assert.equal(r.nodes.n_defrag.model, undefined);
  assert.equal(r.nodes.n_defrag.wanted, undefined, 'no factory pick to want');
  assert.equal(r.factoryNotes, undefined);
  assert.equal(r.signInBlocked, undefined);
  assert.deepEqual(r.roleUnset.map((u) => [u.nodeId, u.role]), [['n_defrag', 'quick']]);
  assert.equal((await resolve('wf_memory_defrag', { claudeAuth: auth('signed-in') })).roleUnset, undefined);
});

test('an ignore (Auto) run lists nothing in roleUnset', async () => {
  const r = await resolve('wf_memory_defrag', { claudeAuth: auth('signed-out'), ignoreProjectOverrides: true });
  assert.equal(r.roleUnset, undefined);
});

test('signed out, a routed Quick role model on the defrag node is never dropped or refused', async () => {
  await addGlobalModel({ id: 'claude-sonnet-5', label: 'Sonnet 5 (gateway)', efforts: ['medium'], env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } });
  writeUser({ modelRoles: { claude: { quick: { model: 'claude-sonnet-5' } } } });
  try {
    const out = auth('signed-out');
    const r = await resolve('wf_memory_defrag', { claudeAuth: out });
    assert.equal(r.nodes.n_defrag.model, 'claude-sonnet-5');
    assert.equal(r.factoryNotes, undefined);
    assert.equal(r.roleUnset, undefined);
    assert.equal(out.calls, 0, 'no candidate needs the sign-in: no probe');
  } finally { await removeGlobalModel('claude-sonnet-5'); writeUser({}); }
});

test('signed out, a model whose own catalog env signs the CLI in: no factory drop and no refusal', async () => {
  const bedrock = { CLAUDE_CODE_USE_BEDROCK: '1', AWS_PROFILE: 'x' };
  await addGlobalModel({ id: 'claude-sonnet-5', label: 'Sonnet 5 (key)', efforts: ['medium'], env: { ANTHROPIC_API_KEY: 'sk-test' } });
  await addGlobalModel({ id: 'claude-opus-5-5', label: 'Opus 5.5 (Bedrock)', efforts: ['medium', 'high'], env: bedrock });
  try {
    const out = auth('signed-out');
    writeUser({ modelRoles: { claude: { quick: { model: 'claude-sonnet-5' } } } });
    const defrag = await resolve('wf_memory_defrag', { claudeAuth: out });
    assert.equal(defrag.nodes.n_defrag.model, 'claude-sonnet-5');
    assert.equal(defrag.factoryNotes, undefined);
    assert.equal(defrag.signInBlocked, undefined);
    assert.equal(out.calls, 0, 'no candidate needs the sign-in: no probe');
    writeUser({ stepModels: { claude: { planReviewer: { model: 'claude-opus-5-5' } } } });
    const shape = await resolve(SHAPE, { claudeAuth: out });
    assert.equal(shape.nodes.n_roles.model, 'claude-opus-5-5');
    assert.equal(shape.nodes.n_roles.roles.product.model, 'claude-opus-5-5', 'the second opinion keeps its factory default too');
    assert.equal(shape.signInBlocked, undefined);
  } finally {
    await removeGlobalModel('claude-sonnet-5');
    await removeGlobalModel('claude-opus-5-5');
  }
});

test('signed out, a catalog env that signs nothing in still needs the sign-in: an unset ${VAR} key, a switched-off cloud flag', async () => {
  delete process.env.WORCA_TEST_UNSET_KEY;
  await addGlobalModel({ id: 'claude-sonnet-5', label: 'Sonnet 5 (no key)', efforts: ['medium'], env: { ANTHROPIC_API_KEY: '${WORCA_TEST_UNSET_KEY}' } });
  await addGlobalModel({ id: 'claude-opus-5-5', label: 'Opus 5.5 (flag off)', efforts: ['medium'], env: { CLAUDE_CODE_USE_BEDROCK: '0' } });
  try {
    writeUser({ modelRoles: { claude: { quick: { model: 'claude-sonnet-5' } } } });
    const defrag = await resolve('wf_memory_defrag', { claudeAuth: auth('signed-out') });
    assert.equal(defrag.nodes.n_defrag.model, 'claude-sonnet-5', 'a stored role is never replaced');
    assert.deepEqual(defrag.signInBlocked.map((b) => [b.model, b.source]), [['claude-sonnet-5', 'role']]);
    writeUser({ stepModels: { claude: { planReviewer: { model: 'claude-opus-5-5' } } } });
    const shape = await resolve(SHAPE, { claudeAuth: auth('signed-out') });
    assert.deepEqual(shape.signInBlocked.map((b) => [b.model, b.source]), [['claude-opus-5-5', 'slot']]);
  } finally {
    await removeGlobalModel('claude-sonnet-5');
    await removeGlobalModel('claude-opus-5-5');
  }
});

test('second opinion falls back with a 1-effort model: no effort, wanted recorded', async () => {
  writeUser({ modelRoles: { claude: { deep: { model: 'gw-one', effort: 'medium' } } } });
  const r = await resolve(SHAPE, { claudeAuth: auth('signed-out') });
  assert.deepEqual(pairOf(r.nodes.n_roles), ['gw-one', 'medium']);
  assert.deepEqual(r.nodes.n_roles.roles.product, { source: 'default', wanted: { model: 'claude-opus-5-5', effort: 'medium' } });
  assert.deepEqual(r.factoryNotes.at(-1).used, { model: 'gw-one', effort: null });
});

test('precedence: run overlay > project node pick > user step slot > factory; overlay and project role picks > helper job > factory', async () => {
  const dir = gitDir('factory-prec');
  writeUser({ stepModels: { claude: { planReviewer: { model: 'claude-haiku-4-5' } } }, secondOpinionModel: { model: 'claude-sonnet-5', effort: 'high' } });
  let r = await resolve(SHAPE, {}, dir);
  assert.equal(r.nodes.n_roles.model, 'claude-haiku-4-5', 'the user step slot beats the factory');
  assert.deepEqual(r.nodes.n_roles.roles.product, { model: 'claude-sonnet-5', effort: 'high', source: 'slot' }, 'the helper job beats the factory');
  await setNodeModel(dir, SHAPE, 'n_roles', { model: 'claude-opus-5-5', effort: 'high', roles: { product: { model: 'claude-haiku-4-5' } } });
  r = await resolve(SHAPE, {}, dir);
  assert.deepEqual(pairOf(r.nodes.n_roles), ['claude-opus-5-5', 'high'], 'the project node pick beats the slot');
  assert.deepEqual(r.nodes.n_roles.roles.product, { model: 'claude-haiku-4-5', source: 'project' });
  r = await resolve(SHAPE, { overlay: { nodes: { n_roles: { model: 'claude-sonnet-5', effort: '', roles: { product: { model: 'claude-opus-5-5' } } } } } }, dir);
  assert.equal(r.nodes.n_roles.model, 'claude-sonnet-5', 'the run overlay beats the project');
  assert.deepEqual(r.nodes.n_roles.roles.product, { model: 'claude-opus-5-5', source: 'run' });
  writeUser({ modelRoles: { claude: { deep: { model: 'claude-haiku-4-5' } } } });
  r = await resolve(SHAPE);
  assert.equal(r.nodes.n_roles.model, 'claude-haiku-4-5', 'the Deep role beats the factory');
  writeUser({});
  r = await resolve(SHAPE);
  assert.equal(r.nodes.n_roles.model, 'claude-sonnet-5-5', 'with no role, the factory default fills the slot');
});

test('user-set Second-opinion reviewer beats the factory and needs no factory note', async () => {
  writeUser({ ...ROLES_COPILOT, secondOpinionModel: { model: 'gw-one' } });
  const r = await resolve(SHAPE, { claudeAuth: auth('signed-out') });
  assert.deepEqual(r.nodes.n_roles.roles.product, { model: 'gw-one', source: 'slot' });
  assert.equal(r.factoryNotes, undefined, 'the role covers the step and the user set the second opinion: nothing dropped');
});

test('user-set sign-in step model while signed out: kept, listed in signInBlocked with source slot', async () => {
  writeUser({ ...ROLES_COPILOT, stepModels: { claude: { planReviewer: { model: 'claude-opus-5-5' } } }, secondOpinionModel: { model: 'claude-opus-5-5' } });
  const r = await resolve(SHAPE, { claudeAuth: auth('signed-out') });
  assert.equal(r.nodes.n_roles.model, 'claude-opus-5-5', 'a user value is never replaced');
  assert.deepEqual(r.signInBlocked, [
    { nodeId: 'n_roles', node: 'Plan Review', model: 'claude-opus-5-5', source: 'slot' },
    { nodeId: 'n_roles', node: 'Plan Review', role: 'Product', model: 'claude-opus-5-5', source: 'slot' },
  ]);
  assert.equal(r.factoryNotes, undefined);
  const signedIn = await resolve(SHAPE, { claudeAuth: auth('signed-in') });
  assert.equal(signedIn.signInBlocked, undefined);
});

test('codex: identical nodes, wanted source default (a saved workflow), zero probe calls', async () => {
  writeUser(ROLES_COPILOT);
  const out = auth('signed-out');
  const r = await resolve(SHAPE, { engine: 'codex', claudeAuth: out });
  assert.equal(out.calls, 0);
  assert.deepEqual(r.nodes, (await resolve(SHAPE, { engine: 'codex' })).nodes);
  assert.deepEqual(r.nodes.n_roles.wanted, { model: 'claude-sonnet-5-5', effort: 'medium', source: 'default' });
  assert.deepEqual(r.nodes.n_roles.roles.product, { source: 'default', wanted: { model: 'claude-opus-5-5', effort: 'medium' } });
  assert.equal(r.factoryNotes, undefined);
  assert.equal(r.signInBlocked, undefined);
});

test('a saved copy of Shaper on Codex: the factory drop is recorded with source default', async () => {
  const shape = await readWorkflow(SHAPE);
  const saved = await writeGraphWorkflow({ ...structuredClone(shape), id: undefined, name: 'My shaper copy', domain: 'coding' });
  const r = await resolve(saved.id, { engine: 'codex' });
  assert.deepEqual(r.nodes.n_roles.wanted, { model: 'claude-sonnet-5-5', effort: 'medium', source: 'default' });
  assert.deepEqual(r.nodes.n_roles.roles.product, { source: 'default', wanted: { model: 'claude-opus-5-5', effort: 'medium' } }, 'the second opinion\'s factory default too');
});

test('the emitted config is the authored config', async () => {
  const r = await resolve('wf_workspace_scan', { isWorkspace: true });
  for (const id of ['n_scan', 'n_usage', 'n_synth']) assert.deepEqual(r.nodes[id].config, {}, id);
  const s = await resolve(SHAPE);
  assert.equal('model' in s.nodes.n_roles.config, false);
  assert.equal(s.nodes.n_roles.config.roleReview.secondOpinion, 'product');
  assert.equal('model' in s.nodes.n_roles.config.roleReview.roles.find((x) => x.key === 'product'), false);
});

test('every engine has roles: a Copilot run takes its steps from the Copilot roles, never from Claude\'s', async () => {
  writeUser({ modelRoles: {
    claude: { deep: { model: 'claude-opus-5-5' }, everyday: { model: 'claude-sonnet-5-5' } },
    copilot: { deep: { model: 'copilot/claude-fable-5.1', effort: 'high' }, everyday: { model: 'copilot/claude-sonnet-5.5', effort: 'medium' } },
  } });
  const r = await resolve('wf_default', { engine: 'copilot' });
  const byKey = (k) => Object.values(r.nodes).find((n) => n.authoredKey === k);
  assert.deepEqual(pairOf(byKey('planner')), ['copilot/claude-fable-5.1', 'high'], 'Plan: the Copilot Deep thinking role');
  assert.deepEqual(pairOf(byKey('implementer')), ['copilot/claude-sonnet-5.5', 'medium'], 'Implement: the Copilot Everyday tasks role');
  const claude = await resolve('wf_default');
  assert.equal(byKeyOf(claude, 'planner').model, 'claude-opus-5-5', 'a Claude run keeps the Claude roles');
});
const byKeyOf = (r, k) => Object.values(r.nodes).find((n) => n.authoredKey === k);

// --- #1450: no silent Claude Code default -----------------------------------
const byKeyAll = (r, k) => Object.values(r.nodes).filter((n) => n.authoredKey === k);

test('an empty role on Claude resolves to Worca\'s default with modelSource worca-default; signed out it stays empty (null)', async () => {
  writeUser({});
  const r = await resolve('wf_default', { claudeAuth: auth('signed-in') });
  assert.deepEqual([byKeyOf(r, 'planner').model, byKeyOf(r, 'planner').modelSource], ['claude-opus-5-5', 'worca-default']);
  assert.deepEqual([byKeyOf(r, 'implementer').model, byKeyOf(r, 'implementer').modelSource], ['claude-sonnet-5-5', 'worca-default']);
  assert.equal(byKeyOf(r, 'planner').effort, undefined);
  const out = await resolve('wf_default', { claudeAuth: auth('signed-out') });
  assert.deepEqual([byKeyOf(out, 'planner').model, byKeyOf(out, 'planner').modelSource], [undefined, null]);
  assert.equal(out.signInBlocked, undefined, 'a Worca default never applies signed out, so it never blocks');
  const unknown = await resolve('wf_default');
  assert.equal(byKeyOf(unknown, 'planner').model, 'claude-opus-5-5', 'no auth seam (mock, tests): the default applies');
});

test('cliDecides, a run model and a template pin carry their own modelSource', async () => {
  writeUser({ modelRoles: { claude: { deep: { cliDecides: true } } } });
  const r = await resolve('wf_default', { claudeAuth: auth('signed-in') });
  assert.deepEqual([byKeyOf(r, 'planner').model, byKeyOf(r, 'planner').modelSource], [undefined, 'cli-decides']);
  assert.equal(byKeyOf(r, 'implementer').modelSource, 'worca-default', 'the other roles still take their defaults');
  writeUser({});
  const run = await resolve('wf_default', { runModel: 'claude-haiku-5-5' });
  assert.deepEqual([byKeyOf(run, 'planner').model, byKeyOf(run, 'planner').modelSource], [undefined, 'run-model']);
  await writeGraphWorkflow({
    id: 'wf_src_tpl', name: 'Src tpl', domain: 'coding',
    nodes: [{ id: 'n_task', kind: 'task', x: 0, y: 0, config: {} },
      { id: 'n_plan', kind: 'agent', key: 'planner', x: 300, y: 0, config: { model: 'claude-sonnet-5-5' } },
      { id: 'n_end', kind: 'end', x: 600, y: 0, config: {} }],
    wires: [{ id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_plan', port: 'task' } },
      { id: 'w2', from: { node: 'n_plan', port: 'plan' }, to: { node: 'n_end', port: 'result' } }],
  });
  assert.equal((await resolve('wf_src_tpl')).nodes.n_plan.modelSource, 'template');
  writeUser({ modelRoles: { claude: { deep: { model: 'claude-haiku-4-5' } } } });
  assert.equal(byKeyOf(await resolve('wf_default'), 'planner').modelSource, 'role');
});

test('Auto: an empty stage gets the Worca default, a classifier pick is source auto, your roles are ignored', async () => {
  writeUser({ modelRoles: { claude: { deep: { model: 'claude-haiku-4-5' }, everyday: { model: 'claude-haiku-4-5' } } } });
  const planId = Object.values((await resolve('wf_default')).nodes).find((n) => n.authoredKey === 'planner').nodeId;
  const r = await resolve('wf_default', { ignoreProjectOverrides: true, overlay: { nodes: { [planId]: { model: 'claude-fable-5-2' } } } });
  assert.deepEqual([r.nodes[planId].model, r.nodes[planId].modelSource], ['claude-fable-5-2', 'auto']);
  for (const nc of byKeyAll(r, 'implementer')) assert.deepEqual([nc.model, nc.modelSource], ['claude-sonnet-5-5', 'worca-default']);
});

test('codex: the derived Worca defaults, zero probe calls', async () => {
  writeUser({});
  const out = auth('signed-out');
  const r = await resolve('wf_default', { engine: 'codex', claudeAuth: out });
  assert.equal(out.calls, 0);
  assert.deepEqual([byKeyOf(r, 'planner').model, byKeyOf(r, 'planner').modelSource], ['gpt-5.6-sol', 'worca-default']);
  assert.equal(byKeyOf(r, 'implementer').model, 'gpt-6.2-sol');
});

test('an effort-only node takes the role\'s model (Worca default) at its own effort; the resolve reports the sign-in', async () => {
  writeUser({});
  await writeGraphWorkflow({
    id: 'wf_src_eff', name: 'Src effort', domain: 'coding',
    nodes: [{ id: 'n_task', kind: 'task', x: 0, y: 0, config: {} },
      { id: 'n_plan', kind: 'agent', key: 'planner', x: 300, y: 0, config: { effort: 'high' } },
      { id: 'n_end', kind: 'end', x: 600, y: 0, config: {} }],
    wires: [{ id: 'w1', from: { node: 'n_task', port: 'task' }, to: { node: 'n_plan', port: 'task' } },
      { id: 'w2', from: { node: 'n_plan', port: 'plan' }, to: { node: 'n_end', port: 'result' } }],
  });
  const r = await resolve('wf_src_eff', { claudeAuth: auth('signed-in') });
  assert.deepEqual([r.nodes.n_plan.model, r.nodes.n_plan.effort, r.nodes.n_plan.modelSource], ['claude-opus-5-5', 'high', 'worca-default']);
  assert.equal(r.claudeAuth, 'signed-in');
  writeUser({ modelRoles: { claude: { deep: { model: 'claude-sonnet-5-5', effort: 'low' } } } });
  const role = await resolve('wf_src_eff', { claudeAuth: auth('signed-in') });
  assert.deepEqual([role.nodes.n_plan.model, role.nodes.n_plan.effort, role.nodes.n_plan.modelSource], ['claude-sonnet-5-5', 'high', 'role']);
  writeUser({});
  const out = await resolve('wf_src_eff', { claudeAuth: auth('signed-out') });
  assert.deepEqual([out.nodes.n_plan.model, out.nodes.n_plan.modelSource], [undefined, null]);
  assert.equal(out.claudeAuth, 'signed-out');
});
