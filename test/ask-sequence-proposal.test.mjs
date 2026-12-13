// validateRunSequence (plan 05, C15, README S19): several plans in a row, checked as one proposal. Each member is
// checked by validateProposal with the shared settings; a `fromRun` reads the run's plan index (03-4), and the plans
// Sweep left open become the card's amber line (D17, WF23).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRunSequenceValidator, SEQUENCE_PROPOSAL_ERRORS } from '../src/core/ask/sequence-proposal.mjs';
import { GRAPH_BUILD_PLAN_WORKFLOW } from '../src/core/graph/build-plan-workflow.mjs';
import { GRAPH_SHAPER_WORKFLOW } from '../src/core/graph/shaper-workflow.mjs';
import { PROPOSAL_ERRORS } from '../src/core/ask/proposal.mjs';

const RUN = 'a1b2c3d4';
/** design-spec.md WF25's index as readPlanIndex answers it. */
const INDEX = (open = []) => ({
  ok: true, runId: RUN, runTitle: 'Plan the Team accounts', task: 'Team accounts: roles, invites, billing.',
  plans: [
    { id: 'p1t1', order: 1, title: 'Roles and permissions', file: 'p1t1-plan.md', dependsOn: [], status: 'ready', attachments: [] },
    { id: 'p2t1', order: 2, title: 'Invites', file: 'p2t1-plan.md', dependsOn: ['p1t1'], status: 'ready', attachments: [] },
    { id: 'p2t2', order: 3, title: 'Billing data', file: 'p2t2-plan.md', dependsOn: ['p1t1'], status: 'ready', attachments: [] },
    { id: 'p3t1', order: 4, title: 'Billing page', file: 'p3t1-plan.md', dependsOn: ['p2t2'], status: 'ready', attachments: ['team-accounts.fig'] },
  ].map((p) => (open.includes(p.title) ? { ...p, status: 'open' } : p)),
  sweep: { changed: [], open: [] },
});

/** A stand-in for validateProposal: the card a project proposal gets, built from the input it was handed. */
function fakeValidator({ fail = null, folder = false, warning = null, named = null } = {}) {
  const calls = [];
  const validateProposal = async (inp, opts) => {
    calls.push({ inp, opts });
    if (fail && fail(inp, calls.length)) return { ok: false, errors: [fail(inp, calls.length)] };
    const plan = inp.plan && inp.plan.artifact
      ? { from: 'run', name: inp.plan.artifact.path, run: inp.plan.artifact.run, runTitle: 'Plan the Team accounts', path: inp.plan.artifact.path, files: [...(inp.plan.files || [])] }
      : inp.plan ? { from: 'file', name: 'x.md', path: inp.plan.file, files: [] } : undefined;
    const card = {
      target: 'project', projectKey: inp.projectKey || 'acme', projectName: 'acme-web', projectDir: '/repos/acme-web',
      workspaceId: null, workflowId: inp.workflowId || 'wf_default', workflowName: ({ wf_build_plan: 'Build a plan', wf_planning: 'Plan the work' })[inp.workflowId] || 'Default',
      guardrailsId: inp.guardrailsId || 'normal', title: inp.title, brief: inp.brief || '', sourceBranch: inp.sourceBranch || null,
      featureBranch: 'feat/x', note: inp.note || '', attachments: [],
      ...(folder ? { workMode: 'folder' } : {}), ...(plan ? { plan } : {}),
      ...(inp.engine ? { engine: inp.engine } : {}), ...(inp.execEnv ? { execEnv: inp.execEnv } : {}),
      ...(inp.nodes ? { nodes: inp.nodes } : {}), ...(inp.tags ? { tags: inp.tags } : {}),
      ...(inp.pr && inp.pr.open ? { pr: { open: inp.pr.open } } : {}),
      ...(named ? { named } : {}), ...(warning ? { warning } : {}),
    };
    return { ok: true, card };
  };
  return { validateProposal, calls };
}

/** Chat flow C16: a planning workflow (it writes the plan index) under a neutral id, and the start's workflow gate. */
const PLANNING = { ...GRAPH_SHAPER_WORKFLOW, id: 'wf_planning', name: 'Plan the work' };
const RUNNABLE = { wf_build_plan: GRAPH_BUILD_PLAN_WORKFLOW, wf_planning: PLANNING };
async function assertRunnable(id) {
  if (RUNNABLE[id]) return RUNNABLE[id];
  throw Object.assign(new Error(`The workflow "${id}" no longer exists. Pick another one.`), { code: 'NOT_FOUND' });
}
/** The validators' planning dep (C13 / C16): only the planning template writes plans; plans first is possible. */
const PLANNING_DEP = { leaves: (tpl) => tpl === PLANNING, possible: async () => true };

function make({ index = INDEX(), validator = fakeValidator(), planning = null, assertRunnableWorkflow = assertRunnable } = {}) {
  const reads = [];
  const runnable = [];
  const { validateRunSequence } = createRunSequenceValidator({
    validateProposal: validator.validateProposal,
    readPlanIndex: async (id) => { reads.push(id); return typeof index === 'function' ? index(id) : index; },
    readWorkflow: async (id) => (id === 'wf_build_plan' ? GRAPH_BUILD_PLAN_WORKFLOW : id === 'wf_planning' ? PLANNING : null),
    assertRunnableWorkflow: async (id) => { runnable.push(id); return assertRunnableWorkflow(id); },
    ...(planning ? { planning } : {}),
  });
  return { validateRunSequence, reads, runnable, calls: validator.calls };
}

const PLANS = [
  { title: 'Roles', brief: 'Add roles' },
  { title: 'Invites', brief: 'Add invites', dependsOn: [1] },
];
const OPTS = { cardId: 'card_0000aaaa', attachments: [], timeZone: 'UTC', nowMs: 0 };

test('every error of C15, word for word', async () => {
  const { validateRunSequence } = make();
  const errs = async (input) => { const r = await validateRunSequence({ projectKey: 'acme', ...input }, OPTS); assert.equal(r.ok, false); return r.errors; };
  // Chat flow C16: exactly one of the three sources (the old sentence's pin moves to the plansFirst rows below).
  assert.deepEqual(await errs({ fromRun: RUN, plans: PLANS }), ['Give one of plansFirst, fromRun or plans.']);
  assert.deepEqual(await errs({}), ['Give one of plansFirst, fromRun or plans.']);
  assert.deepEqual(await errs({ plans: [PLANS[0]] }), ['One plan is one run. Use propose_run with plan.']);
  assert.deepEqual(await errs({ plans: Array.from({ length: 21 }, (_, i) => ({ title: `P${i}`, brief: 'x' })) }), ['A run sequence takes at most 20 plans.']);
  assert.deepEqual(await errs({ plans: [PLANS[0], { title: 'B', brief: 'b', plan: { file: 'b.md' } }] }), ['plans[2]: give plan or brief, not both']);
  assert.deepEqual(await errs({ plans: [PLANS[0], { title: 'B' }] }), ['plans[2]: a plan or a brief is required']);
  assert.deepEqual(await errs({ plans: [PLANS[0], { title: 'B', brief: 'b', dependsOn: [2] }] }), ['plans[2]: dependsOn may name only earlier plans']);
  assert.deepEqual(await errs({ plans: [{ ...PLANS[0], dependsOn: [0] }, PLANS[1]] }), ['plans[1]: dependsOn may name only earlier plans']);
  assert.deepEqual(await errs({ projectKey: undefined, workspaceId: 'ws_1', plans: PLANS }), ['A run sequence needs one Git project.']);
  assert.deepEqual(await errs({ projectKey: undefined, noProject: true, plans: PLANS }), ['A run sequence needs one Git project.']);
  for (const k of ['when', 'every', 'after']) {
    assert.deepEqual(await errs({ plans: PLANS, [k]: 'x' }), ['A run sequence starts now: drop when, every and after.'], k);
  }
  assert.deepEqual(await errs({ plans: PLANS, pr: { mode: 'each' } }), ['pr.mode must be "one" or "stacked"']);
  // A Folder project is a project validateProposal accepts: the sequence refuses it (one Git project only, Q8).
  const folder = make({ validator: fakeValidator({ folder: true }) });
  assert.deepEqual((await folder.validateRunSequence({ projectKey: 'acme', plans: PLANS }, OPTS)).errors, ['A run sequence needs one Git project.']);
  assert.equal(SEQUENCE_PROPOSAL_ERRORS.target, 'A run sequence needs one Git project.');
});

test('fromRun reads the index: four members in order with dependsOn [], [1], [1], [3]', async () => {
  const { validateRunSequence, reads, calls } = make();
  const r = await validateRunSequence({ projectKey: 'acme', fromRun: RUN, workflowId: 'wf_build_plan' }, OPTS);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(reads, [RUN]);
  assert.deepEqual(r.card.members.map((m) => [m.position, m.title, m.dependsOn]), [
    [1, 'Roles and permissions', []], [2, 'Invites', [1]], [3, 'Billing data', [1]], [4, 'Billing page', [3]]]);
  // Each member is checked with its own plan (the run's file) and the shared settings, and keeps the card's plan.
  assert.deepEqual(calls.map((c) => c.inp.plan), [1, 2, 3, 4].map((i) => ({ artifact: { run: RUN, path: INDEX().plans[i - 1].file }, files: i === 4 ? ['team-accounts.fig'] : [] })));
  assert.ok(calls.every((c) => c.inp.projectKey === 'acme' && c.inp.workflowId === 'wf_build_plan' && c.opts === OPTS));
  assert.deepEqual(r.card.members[3].plan, { from: 'run', name: 'p3t1-plan.md', run: RUN, runTitle: 'Plan the Team accounts', path: 'p3t1-plan.md', files: ['team-accounts.fig'] });
  assert.equal(r.card.members[0].brief, undefined);
  assert.equal(r.card.title, 'Team accounts: roles, invites, billing.', 'the index task, when the input names no title');
  assert.equal(r.card.fromRun, RUN);
  // A refusal of the index passes through as it is.
  const gone = make({ index: { ok: false, error: `Run ${RUN} left no plan index (plans.json).` } });
  assert.deepEqual((await gone.validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS)).errors, [`Run ${RUN} left no plan index (plans.json).`]);
});

test("a member's plan error reads plans[2]: …", async () => {
  const validator = fakeValidator({ fail: (inp) => (inp.title === 'Invites' ? 'workflow "wf_default" does not take a plan' : null) });
  const { validateRunSequence } = make({ validator });
  const r = await validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.deepEqual(r, { ok: false, errors: ['plans[2]: workflow "wf_default" does not take a plan'] });
});

test('the card has the named values (S19) and steps [Decomposer, Implementer, Reviewer]', async () => {
  const validator = fakeValidator({ named: ['engine', 'guardrails', 'models', 'pr', 'tags'] });
  const { validateRunSequence } = make({ validator });
  const nodes = { n_impl: { model: 'claude-opus-5-5' } };
  const r = await validateRunSequence({ projectKey: 'acme', title: 'Team accounts', workflowId: 'wf_build_plan', sourceBranch: 'dev',
    plans: [{ title: 'Roles', brief: 'Add roles' }, { title: 'Invites', plan: { file: 'docs/invites.md' }, dependsOn: [1], workflowId: 'wf_x' }],
    pr: { open: 'draft', mode: 'stacked' }, guardrailsId: 'secure', engine: 'claude', nodes, tags: ['team:web'], note: 'Two parts.' }, OPTS);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.card, {
    type: 'run-sequence', title: 'Team accounts', projectKey: 'acme', projectName: 'acme-web', projectDir: '/repos/acme-web',
    workflowId: 'wf_build_plan', workflowName: 'Build a plan', steps: ['Decomposer', 'Implementer', 'Reviewer'], sourceBranch: 'dev',
    pr: { open: 'draft', mode: 'stacked' }, named: ['engine', 'guardrails', 'models', 'pr', 'tags'], note: 'Two parts.',
    guardrailsId: 'secure', engine: 'claude', nodes, tags: ['team:web'],
    members: [
      { position: 1, title: 'Roles', brief: 'Add roles', dependsOn: [] },
      { position: 2, title: 'Invites', plan: { from: 'file', name: 'x.md', path: 'docs/invites.md', files: [] }, dependsOn: [1], workflowId: 'wf_x' },
    ],
  });
  // Nothing named: no value keys, the PR left to the project, one PR at the end, and a title from the members.
  const plain = await make().validateRunSequence({ projectKey: 'acme', plans: [...PLANS, { title: 'Billing', brief: 'b' }] }, OPTS);
  assert.equal(plain.card.title, 'Roles and 2 more');
  assert.deepEqual(plain.card.pr, { open: null, mode: 'one' });
  assert.deepEqual(plain.card.named, []);
  for (const k of ['guardrailsId', 'engine', 'execEnv', 'nodes', 'tags', 'note', 'warning', 'fromRun']) assert.ok(!(k in plain.card), k);
  assert.equal(plain.card.sourceBranch, null);
});

test('open plans: two, one, or none (member 1\'s warning or none)', async () => {
  const two = await make({ index: INDEX(['Invites', 'Billing page']) }).validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.equal(two.card.warning, '2 plans still have open points: Invites, Billing page.');
  const one = await make({ index: INDEX(['Invites']), validator: fakeValidator({ warning: 'Implementer uses Claude Opus 5.5: premium.' }) })
    .validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.equal(one.card.warning, '1 plan still has open points: Invites.', 'the open plans take the place of the pick warning');
  const pick = await make({ validator: fakeValidator({ warning: 'Implementer uses Claude Opus 5.5: premium.' }) })
    .validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.equal(pick.card.warning, 'Implementer uses Claude Opus 5.5: premium.');
  const none = await make().validateRunSequence({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.ok(!('warning' in none.card));
});

test('plans written out carry no open-plans line', async () => {
  const { validateRunSequence, reads } = make({ index: INDEX(['Invites']) });
  const r = await validateRunSequence({ projectKey: 'acme', plans: PLANS }, OPTS);
  assert.equal(r.ok, true);
  assert.deepEqual(reads, [], 'no index is read');
  assert.ok(!('warning' in r.card));
  assert.ok(!('fromRun' in r.card));
});

test('M9: member titles are one line within the door\'s 120 characters; a blank one takes the checked title; a non-string is refused', async () => {
  const { validateRunSequence } = make({ validator: fakeValidator() });
  const long = 'L'.repeat(130);
  const r = await validateRunSequence({ projectKey: 'acme', title: 'Team\naccounts', plans: [
    { title: long, brief: 'Add roles' },
    { title: '   ', brief: 'Add invites', dependsOn: [1] },
    { title: 'Billing\r\n  data', brief: 'Store billing' },
  ] }, OPTS);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.card.title, 'Team accounts', 'the sequence title is one line too');
  const [m1, m2, m3] = r.card.members.map((m) => m.title);
  assert.equal(m1.length, 120);
  assert.ok(m1.endsWith('…'));
  assert.equal(m2, 'Run 2', 'a blank title and a blank checked title: never empty');
  assert.equal(m3, 'Billing data');
  const { validateRunSequence: v2 } = make({ validator: fakeValidator() });
  assert.deepEqual((await v2({ projectKey: 'acme', plans: [PLANS[0], { title: { x: 1 }, brief: 'b' }] }, OPTS)).errors, ['plans[2]: title must be a string']);
  assert.deepEqual((await v2({ projectKey: 'acme', title: ['x'], plans: PLANS }, OPTS)).errors, ['title must be a string']);
  // A plan index title of 150 characters (C10 allows 200) fits the door's rule.
  const idx = INDEX();
  idx.plans[0] = { ...idx.plans[0], title: 'P'.repeat(150) };
  const { validateRunSequence: v3 } = make({ index: idx });
  const f = await v3({ projectKey: 'acme', fromRun: RUN }, OPTS);
  assert.equal(f.ok, true, JSON.stringify(f));
  assert.equal(f.card.members[0].title.length, 120);
});

test('M9: every card the validator answers starts at the door: card → sequenceInputFromCard → prepareRunSequence', async () => {
  const { sequenceInputFromCard } = await import('../src/core/run-sequence-card.mjs');
  const { prepareRunSequence } = await import('../src/core/run-sequences.mjs');
  const { validateRunSequence } = make({ validator: fakeValidator() });
  const r = await validateRunSequence({ projectKey: 'acme', title: 'T'.repeat(300), plans: [
    { title: 'x'.repeat(500), brief: 'Add roles' }, { title: ' \n ', brief: 'Add invites', dependsOn: [1] },
  ] }, OPTS);
  assert.equal(r.ok, true, JSON.stringify(r));
  const input = sequenceInputFromCard(r.card, { threadId: 'ask_00000001', cardId: 'card_00000001', actor: 'ana', sourceBranch: 'main' });
  const p = await prepareRunSequence(input, {
    projectDirOf: async () => '/repos/acme-web', workModeOf: async () => 'git', currentBranch: async () => 'main',
    branchExists: async () => true, readWorkflow: async (id) => ({ id, name: 'Default', nodes: [] }), scopePrOpen: async () => 'none',
  });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.deepEqual(p.prepared.members.map((m) => m.title.length), [120, 'Run 2'.length]);
});

test('chat flow C3: confirm is read and refused with propose_run\'s words; it reaches neither a member nor the card', async () => {
  const BAD = 'confirm is one line of at most 120 characters.';
  const v = make();
  const good = await v.validateRunSequence({ plans: PLANS, confirm: 'removes the v1 API' }, OPTS);
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.ok(!Object.hasOwn(good.card, 'confirm'));
  assert.ok(v.calls.every((c) => !Object.hasOwn(c.inp, 'confirm')), 'members never see it');
  const plain = await make().validateRunSequence({ plans: PLANS }, OPTS);
  assert.deepEqual(good.card, plain.card);
  for (const confirm of ['x'.repeat(121), 'a\nb', 7, ' ']) {
    const w = make();
    assert.deepEqual(await w.validateRunSequence({ plans: PLANS, confirm }, OPTS), { ok: false, errors: [BAD] }, JSON.stringify(confirm));
    assert.equal(w.calls.length, 0, 'refused before any member is checked');
  }
});

// ── Chat flow C16: plans first. One planning run, checked like any run; the build workflow, the plans it leaves and the
// count (C13) are the sequence's own checks. ──
const LARGE = { parts: 4, areas: 3, unknowns: 'some', risk: 'low' };
const BRIEF = 'Team accounts: roles, invites, billing.';
const PF = (over = {}) => ({ projectKey: 'acme', title: 'Team accounts', workflowId: 'wf_build_plan',
  plansFirst: { workflowId: 'wf_planning', brief: BRIEF }, size: LARGE, ...over });

test('plansFirst makes a card with plansFirst and its one planning member, checked like any run', async () => {
  const v = make({ planning: PLANNING_DEP });
  const r = await v.validateRunSequence(PF({ sourceBranch: 'dev', pr: { open: 'draft' }, guardrailsId: 'secure' }), OPTS);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(v.calls.length, 1, 'its one member is checked once');
  assert.deepEqual(v.calls[0].inp, { projectKey: 'acme', sourceBranch: 'dev', guardrailsId: 'secure', pr: { open: 'draft' },
    title: 'Plan: Team accounts', brief: BRIEF, workflowId: 'wf_planning' });
  assert.equal(v.calls[0].opts, OPTS);
  assert.deepEqual(v.runnable, ['wf_build_plan'], 'the build workflow gets the start\'s workflow gate');
  assert.deepEqual(r.card, {
    type: 'run-sequence', title: 'Team accounts', projectKey: 'acme', projectName: 'acme-web', projectDir: '/repos/acme-web',
    workflowId: 'wf_build_plan', workflowName: 'Build a plan', steps: ['Decomposer', 'Implementer', 'Reviewer'], sourceBranch: 'dev',
    pr: { open: 'draft', mode: 'one' }, named: [],
    plansFirst: { workflowId: 'wf_planning', workflowName: 'Plan the work', steps: ['Plan sizer', 'Plan writer', 'Plan sweep'] },
    members: [{ position: 1, title: 'Plan: Team accounts', brief: BRIEF, dependsOn: [], workflowId: 'wf_planning' }],
  });
  for (const k of ['size', 'confirm', 'fromRun']) assert.ok(!(k in r.card), k);
  // No title: the card and its member take the member's own checked title; never an empty member list.
  const untitled = await make({ validator: fakeValidator({ fail: () => null }), planning: PLANNING_DEP })
    .validateRunSequence(PF({ title: undefined }), OPTS);
  assert.equal(untitled.ok, true, JSON.stringify(untitled.errors));
  assert.equal(untitled.card.members.length, 1);
  assert.ok(untitled.card.title && untitled.card.members[0].title, 'never blank');
  // pr.mode one is accepted as it is.
  assert.equal((await make({ planning: PLANNING_DEP }).validateRunSequence(PF({ pr: { mode: 'one' } }), OPTS)).card.pr.mode, 'one');
});

test('plansFirst: its shape, word for word', async () => {
  const errs = async (input, planning = PLANNING_DEP) => {
    const v = make({ planning });
    const r = await v.validateRunSequence(input, OPTS);
    assert.equal(r.ok, false, JSON.stringify(input));
    return r.errors;
  };
  const ONE_OF = ['Give one of plansFirst, fromRun or plans.'];
  assert.deepEqual(await errs(PF({ fromRun: RUN })), ONE_OF, 'plansFirst with fromRun');
  assert.deepEqual(await errs(PF({ plans: PLANS })), ONE_OF, 'plansFirst with plans');
  assert.deepEqual(await errs(PF({ fromRun: RUN, plans: PLANS })), ONE_OF, 'all three');
  assert.deepEqual(await errs(PF({ plansFirst: 'plan it' })), ['plansFirst must be an object.']);
  assert.deepEqual(await errs(PF({ plansFirst: [] })), ['plansFirst must be an object.']);
  assert.deepEqual(await errs(PF({ plansFirst: { workflowId: 'wf_planning', brief: BRIEF, prompt: 'x' } })), ['plansFirst: unknown field "prompt"']);
  assert.deepEqual(await errs(PF({ plansFirst: { brief: BRIEF } })), ['plansFirst needs the workflowId of the workflow that plans.']);
  assert.deepEqual(await errs(PF({ plansFirst: { workflowId: 'wf_planning', brief: '  ' } })), ['plansFirst needs a brief.']);
  assert.deepEqual(await errs(PF({ workflowId: undefined })), ['plansFirst needs workflowId, the workflow that builds each plan.']);
  assert.deepEqual(await errs(PF({ nodes: { n_impl: { model: 'claude-opus-5-5' } } })), ['nodes cannot be given with plansFirst.']);
  assert.deepEqual(await errs(PF({ pr: { mode: 'stacked' } })), ['Plans first opens one pull request at the end.']);
  assert.deepEqual(await errs(PF({ size: undefined })), ['plansFirst needs size.']);
  assert.deepEqual(await errs(PF({ size: undefined }), null), ['plansFirst needs size.'], 'with or without the planning dep');
  assert.deepEqual(await errs(PF({ size: { parts: 0, areas: 1, unknowns: 'none', risk: 'low' } })),
    ['size needs parts (1 to 20), areas (1 to 12), unknowns (none, some, many) and risk (low, high).']);
  assert.deepEqual(await errs(PF({ workspaceId: 'ws_1', projectKey: undefined })), ['A run sequence needs one Git project.']);
  for (const k of ['when', 'every', 'after']) {
    assert.deepEqual(await errs(PF({ [k]: 'x' })), ['A run sequence starts now: drop when, every and after.'], k);
  }
});

test('a planning brief over the limit is refused as a run\'s is', async () => {
  const long = 'x'.repeat(32_001);
  const validator = fakeValidator({ fail: (inp) => (inp.brief.length > 32_000 ? PROPOSAL_ERRORS.briefTooLong : null) });
  const v = make({ validator, planning: PLANNING_DEP });
  const r = await v.validateRunSequence(PF({ plansFirst: { workflowId: 'wf_planning', brief: long } }), OPTS);
  assert.deepEqual(r, { ok: false, errors: [`plansFirst: ${PROPOSAL_ERRORS.briefTooLong}`] });
  assert.equal(v.calls[0].inp.brief, long, 'the brief reaches the run check as it was given');
  assert.deepEqual(v.runnable, [], 'nothing past the member is asked');
  // A member refusal of any kind reads the same way (a project, a guardrail set, a branch).
  const proj = make({ validator: fakeValidator({ fail: () => 'unknown projectKey "nope"' }), planning: PLANNING_DEP });
  assert.deepEqual((await proj.validateRunSequence(PF({ projectKey: 'nope' }), OPTS)).errors, ['plansFirst: unknown projectKey "nope"']);
  // A Folder project is refused as every sequence is.
  const folder = make({ validator: fakeValidator({ folder: true }), planning: PLANNING_DEP });
  assert.deepEqual((await folder.validateRunSequence(PF(), OPTS)).errors, ['A run sequence needs one Git project.']);
});

test('a build workflow that cannot run is refused as a member\'s is; one that takes no plan with today\'s sentence', async () => {
  const gone = make({ planning: PLANNING_DEP });
  assert.deepEqual((await gone.validateRunSequence(PF({ workflowId: 'wf_nope' }), OPTS)).errors, ['The workflow "wf_nope" no longer exists. Pick another one.']);
  assert.deepEqual(gone.runnable, ['wf_nope']);
  const archived = make({ planning: PLANNING_DEP, assertRunnableWorkflow: async () => { throw Object.assign(new Error('workflow "wf_old" was archived'), { code: 'ARCHIVED' }); } });
  assert.deepEqual((await archived.validateRunSequence(PF({ workflowId: 'wf_old' }), OPTS)).errors, ['workflow "wf_old" was archived']);
  // The planning workflow as the build: it takes no plan.
  const noPlan = make({ planning: PLANNING_DEP });
  const { RUN_PLAN_ERRORS } = await import('../src/shared/plan-input.mjs');
  assert.deepEqual((await noPlan.validateRunSequence(PF({ workflowId: 'wf_planning' }), OPTS)).errors, [RUN_PLAN_ERRORS.workflowPlans('Plan the work')]);
});

test('a planning workflow that leaves no plans is refused with its sentence', async () => {
  const v = make({ planning: PLANNING_DEP });
  const r = await v.validateRunSequence(PF({ plansFirst: { workflowId: 'wf_build_plan', brief: BRIEF } }), OPTS);
  assert.deepEqual(r.errors, ['The workflow "Build a plan" leaves no plan index (plans.json), so nothing can be built from it.']);
  // A planning dep that throws reads as "leaves none": a card that could not build is never shown.
  const boom = make({ planning: { leaves: () => { throw new Error('boom'); }, possible: async () => true } });
  assert.deepEqual((await boom.validateRunSequence(PF(), OPTS)).errors,
    ['The workflow "Plan the work" leaves no plan index (plans.json), so nothing can be built from it.']);
  // Without the dep (a validator a test builds) the check is off.
  assert.equal((await make().validateRunSequence(PF({ plansFirst: { workflowId: 'wf_build_plan', brief: BRIEF } }), OPTS)).ok, true);
});

test('chat flow C13: a small count is refused with its sentence; size.person plan passes; without the dep the gate is off', async () => {
  const SMALL = { parts: 1, areas: 1, unknowns: 'none', risk: 'low' };
  const MEDIUM = { parts: 2, areas: 2, unknowns: 'none', risk: 'low' };
  const v = make({ planning: PLANNING_DEP });
  assert.deepEqual((await v.validateRunSequence(PF({ size: SMALL }), OPTS)).errors,
    ['This counts as a small task (1 part, 1 area, no open decisions, low risk): one run is enough. Use propose_run. Pass size.person "plan" only if the person asked for a plan first.']);
  assert.deepEqual((await v.validateRunSequence(PF({ size: MEDIUM }), OPTS)).errors,
    ['This counts as a medium task (2 parts, 2 areas, no open decisions, low risk): one run is enough. Use propose_run. Pass size.person "plan" only if the person asked for a plan first.']);
  assert.equal((await v.validateRunSequence(PF({ size: { ...SMALL, person: 'plan' } }), OPTS)).ok, true, 'the person asked for a plan first');
  assert.equal((await v.validateRunSequence(PF({ size: { ...SMALL, person: 'run' } }), OPTS)).ok, false, 'run is not plan');
  assert.equal((await v.validateRunSequence(PF(), OPTS)).ok, true, 'a large count passes');
  assert.equal((await make().validateRunSequence(PF({ size: SMALL }), OPTS)).ok, true, 'no dep, no gate');
  // A size on plans or fromRun is read (its shape refused) and never gated.
  assert.equal((await v.validateRunSequence({ projectKey: 'acme', plans: PLANS, size: SMALL }, OPTS)).ok, true);
  assert.deepEqual((await v.validateRunSequence({ projectKey: 'acme', plans: PLANS, size: { parts: 1 } }, OPTS)).errors,
    ['size needs parts (1 to 20), areas (1 to 12), unknowns (none, some, many) and risk (low, high).']);
  assert.ok(v.calls.every((c) => !Object.hasOwn(c.inp, 'size')), 'no member sees the size');
});

test('chat flow C16: a plansFirst card starts at the door: card → sequenceInputFromCard → prepareRunSequence', async () => {
  const { sequenceInputFromCard } = await import('../src/core/run-sequence-card.mjs');
  const { prepareRunSequence } = await import('../src/core/run-sequences.mjs');
  const r = await make({ planning: PLANNING_DEP }).validateRunSequence(PF({ title: 'T'.repeat(300) }), OPTS);
  assert.equal(r.ok, true, JSON.stringify(r));
  const input = sequenceInputFromCard(r.card, { threadId: 'ask_00000001', cardId: 'card_00000001', actor: 'ana', sourceBranch: 'main' });
  assert.ok(!('members' in input), 'never members beside plansFirst');
  assert.deepEqual(input.plansFirst, { workflowId: 'wf_planning', prompt: BRIEF, title: r.card.members[0].title });
  const templates = { wf_build_plan: GRAPH_BUILD_PLAN_WORKFLOW, wf_planning: PLANNING };
  const p = await prepareRunSequence(input, {
    projectDirOf: async () => '/repos/acme-web', workModeOf: async () => 'git', currentBranch: async () => 'main',
    branchExists: async () => true, readWorkflow: async (id) => templates[id] || null, scopePrOpen: async () => 'none',
    leavesPlans: async (tpl) => PLANNING_DEP.leaves(tpl),
  });
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.prepared.members.length, 1);
  assert.equal(p.prepared.members[0].title.length, 120);
});
