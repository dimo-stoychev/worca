import test from 'node:test';
import assert from 'node:assert/strict';
import { cardTarget, namedOf, scheduleFieldsOf, runBodyFromCard, runSourceOf } from '../src/shared/run-card-body.mjs';
import * as cardRender from '../src/core/chat/card-render.mjs';
import * as sourceSpec from '../src/core/ask/source-spec.mjs';
import { PROJECT_CARD, SCHEDULED_CARD, ISSUE_CARD, MODELS_CARD } from './fixtures/run-proposal-card.mjs';

// Card literals with the key set validateProposal returns (as test/chat-card-render.test.mjs).
const TARGET_NULLS = { projectKey: null, projectName: null, projectDir: null, workspaceId: null, workspaceName: null, members: null };
const RUN = { target: 'project', ...TARGET_NULLS, projectKey: 'demo-12345678', projectName: 'Demo', projectDir: '/p/demo',
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', memoryScope: null, brief: 'Fix the login bug',
  title: 'Login fix', sourceBranch: 'dev', featureBranch: 'fix/login', sourceBranchByKey: null, note: null, attachments: [] };
const NONE = { target: 'none', ...TARGET_NULLS, workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal',
  memoryScope: null, brief: 'Try a scratch idea', title: 'Scratch', sourceBranch: null, featureBranch: null,
  sourceBranchByKey: null, note: null, attachments: [] };
const SAME = { ...RUN, sameAsSource: true };
const WS = { target: 'workspace', ...TARGET_NULLS, workspaceId: 'ws_00c0ffee', workspaceName: 'Shop', members: [{ projectKey: 'demo-12345678' }],
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', memoryScope: null, brief: 'Bump deps', title: 'Deps',
  sourceBranch: 'main', featureBranch: 'chore/deps', sourceBranchByKey: null, note: null, attachments: [] };
const opts = { projectDirOf: (k) => (k === 'demo-12345678' ? '/p/demo' : null), threadId: 'ask_0123abcd', cardId: 'card_00000001' };
const ids = { askThreadId: 'ask_0123abcd', askCardId: 'card_00000001' };

test('one builder: card-render and source-spec re-export the shared functions', () => {
  assert.equal(cardRender.runBodyFromCard, runBodyFromCard);
  assert.equal(cardRender.cardTarget, cardTarget);
  assert.equal(sourceSpec.runSourceOf, runSourceOf);
});

test('every case of chat-card-render :53 against the new path, with no guardrailsId where the card did not name it', () => {
  assert.deepEqual(runBodyFromCard({ ...RUN, engine: 'codex', featureBranchDerived: true,
    nodes: { n_plan: { model: 'opus', effort: 'high' }, n_bad: { effort: 'x' } } }, opts),
  { prompt: 'Fix the login bug', workflowId: 'wf_default', title: 'Login fix', mock: false,
    ...ids, engine: 'codex', overlay: { nodes: { n_plan: { model: 'opus', effort: 'high' } } },
    featureBranch: 'fix/login', featureBranchSuggested: true, projectDir: '/p/demo', sourceBranch: 'dev' });
  assert.deepEqual(runBodyFromCard(NONE, { ...opts, projectDirOf: () => null }),
    { prompt: 'Try a scratch idea', workflowId: 'wf_default', title: 'Scratch', mock: false, ...ids, noProject: true });
  const same = runBodyFromCard({ ...SAME, featureBranch: 'ignored/when-same' }, opts);
  assert.equal(same.sameAsSource, true);
  assert.equal('featureBranch' in same, false);
  assert.equal('featureBranchSuggested' in same, false);
  assert.equal(same.sourceBranch, 'dev');
  assert.equal(same.projectDir, '/p/demo');
  assert.deepEqual(runBodyFromCard(WS, opts), { prompt: 'Bump deps', workflowId: 'wf_default', title: 'Deps', mock: false,
    ...ids, featureBranch: 'chore/deps', workspaceId: 'ws_00c0ffee', sourceBranch: 'main' });
  const wsSame = runBodyFromCard({ ...WS, featureBranch: undefined, sameAsSource: true }, opts);
  assert.equal(wsSame.sameAsSource, true);
  assert.equal(wsSame.workspaceId, 'ws_00c0ffee');
  const noWf = runBodyFromCard({ ...RUN, workflowId: undefined, nodes: { n_plan: { model: 'opus', effort: 'high' } } }, opts);
  assert.equal(noWf.workflowId, 'wf_default');
  assert.equal('overlay' in noWf, false, 'picks proposed for no workflow are not applied to the default');
  assert.equal(runBodyFromCard(RUN, { ...opts, projectDirOf: () => null }), null, 'a reader that knows no such project: null');
});

test('the browser passes no projectDirOf: the card\'s own projectDir', () => {
  const body = runBodyFromCard(PROJECT_CARD, { threadId: 't', cardId: 'c' });
  assert.equal(body.projectDir, '/repos/shareloom-app');
  assert.equal(body.prompt, PROJECT_CARD.brief);
  assert.equal(body.sourceBranch, 'main');
  assert.equal(body.featureBranch, 'fix/duplicate-invites');
});

test('no guardrailsId unless named', () => {
  assert.equal('guardrailsId' in runBodyFromCard({ ...RUN, guardrailsId: 'secure' }, opts), true, 'an old card with a non-normal set names it');
  assert.equal('guardrailsId' in runBodyFromCard(RUN, opts), false, 'an old card on normal does not');
  assert.equal(runBodyFromCard({ ...RUN, named: ['guardrails'] }, opts).guardrailsId, 'normal', 'a new card that named normal sends it');
  assert.equal('guardrailsId' in runBodyFromCard({ ...RUN, guardrailsId: 'secure', named: ['engine'], engine: 'codex' }, opts), false,
    'a new card\'s named list decides, not the value');
  assert.equal('guardrailsId' in runBodyFromCard({ ...NONE, guardrailsId: 'secure', named: [] }, opts), false);
});

test('no execEnv key without card.execEnv', () => {
  assert.equal('execEnv' in runBodyFromCard(RUN, opts), false);
  assert.equal(runBodyFromCard({ ...RUN, execEnv: 'e2b' }, opts).execEnv, 'e2b');
  assert.equal(runBodyFromCard({ ...NONE, execEnv: 'e2b' }, opts).execEnv, 'e2b', 'No project too');
});

test('a scheduled card sends scheduleFieldsOf; an after with sourceFromPrevious drops the branches', () => {
  const rep = runBodyFromCard(SCHEDULED_CARD, { threadId: 't', cardId: 'c' });
  assert.deepEqual(rep.repeat, { rule: SCHEDULED_CARD.schedule.rule, overlap: 'skip', maxFailures: 3 });
  assert.equal(rep.sourceBranch, 'main');
  const once = runBodyFromCard({ ...RUN, schedule: { kind: 'once', runAt: '2026-12-04T02:00:00.000Z' } }, opts);
  assert.equal(once.scheduledFor, '2026-12-04T02:00:00.000Z');
  const after = { kind: 'after', after: { kind: 'run', id: 'p1', title: 'Bump' }, policy: 'success' };
  const keep = runBodyFromCard({ ...RUN, schedule: after }, opts);
  assert.deepEqual([keep.after, keep.afterPolicy, keep.sourceBranch, 'sourceFromPrevious' in keep],
    [{ kind: 'run', id: 'p1', title: 'Bump' }, 'success', 'dev', false]);
  const chained = runBodyFromCard({ ...WS, sourceBranchByKey: { 'demo-12345678': 'dev' }, schedule: { ...after, sourceFromPrevious: true } }, opts);
  assert.equal(chained.sourceFromPrevious, true);
  assert.equal('sourceBranch' in chained, false);
  assert.equal('sourceBranchByKey' in chained, false);
  const fromProject = runBodyFromCard({ ...RUN, schedule: { ...after, sourceFromPrevious: true } }, opts);
  assert.equal('sourceBranch' in fromProject, false);
  assert.equal(runBodyFromCard({ ...NONE, schedule: { kind: 'once', runAt: 'x' } }, opts).scheduledFor, 'x', 'No project schedules too');
});

test('scheduleFieldsOf: once, repeat, after; anything else null', () => {
  assert.deepEqual(scheduleFieldsOf({ kind: 'once', runAt: 'r' }), { scheduledFor: 'r' });
  assert.deepEqual(scheduleFieldsOf({ kind: 'repeat', rule: { freq: 'daily' }, overlap: 'queue', maxFailures: 0 }),
    { repeat: { rule: { freq: 'daily' }, overlap: 'queue', maxFailures: 0 } });
  assert.deepEqual(scheduleFieldsOf({ kind: 'after', after: { kind: 'ticket', id: 't1', title: 'T', extra: 1 } }),
    { after: { kind: 'ticket', id: 't1', title: 'T' }, afterPolicy: 'done' });
  assert.equal(scheduleFieldsOf(null), null);
  assert.equal(scheduleFieldsOf({ kind: 'later' }), null);
});

test('a preset card applies applyPresetStart', () => {
  const preset = { id: 'rp_00000001', name: 'Night shift', workflowId: 'wf_default',
    setup: { humanInLoop: false, mcpOptOut: ['figma'], overlay: { nodes: { n_plan: { model: 'sonnet', fanOut: 2 } } } } };
  const body = runBodyFromCard({ ...RUN, preset, nodes: { n_plan: { model: 'opus', effort: 'high' } } }, opts);
  assert.equal(body.presetId, 'rp_00000001');
  assert.equal(body.humanInLoop, false);
  assert.deepEqual(body.mcpOptOut, ['figma']);
  assert.deepEqual(body.overlay.nodes.n_plan, { model: 'opus', effort: 'high', fanOut: 2 }, 'the preset\'s hidden keys under the card\'s picks');
});

test('source, tags, pr and memoryScope as today', () => {
  const issue = runBodyFromCard(ISSUE_CARD, { threadId: 't', cardId: 'c' });
  assert.equal('prompt' in issue, false);
  assert.deepEqual(issue.source, { type: 'plugin', plugin: 'github-source', sourceId: 'issues', taskId: '517' });
  assert.deepEqual(runBodyFromCard({ ...RUN, tags: ['kind:spike'] }, opts).tags, ['kind:spike']);
  assert.equal('tags' in runBodyFromCard({ ...RUN, tags: [] }, opts), false);
  // Plan 08: a stored card's old slices mode is not sent, for a project or a workspace.
  assert.deepEqual(runBodyFromCard({ ...RUN, pr: { open: 'draft', slices: 'each' } }, opts).pr, { open: 'draft' });
  assert.deepEqual(runBodyFromCard({ ...WS, pr: { open: 'none', slices: 'each' } }, opts).pr, { open: 'none' });
  assert.equal('pr' in runBodyFromCard({ ...RUN, pr: { slices: 'one' } }, opts), false, 'slices alone is no pick');
  assert.equal('pr' in runBodyFromCard({ ...NONE, pr: { open: 'draft' } }, opts), false, 'No project: nothing about branches or targets');
  assert.equal(runBodyFromCard({ ...RUN, workflowId: 'wf_memory_defrag', memoryScope: 'team' }, opts).memoryScope, 'team');
  assert.equal('memoryScope' in runBodyFromCard({ ...RUN, memoryScope: 'team' }, opts), false);
  assert.deepEqual(runBodyFromCard(MODELS_CARD, { threadId: 't', cardId: 'c' }).overlay,
    { nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' }, n_rev: { model: 'claude-opus-5-5', effort: 'high' } } });
});

test('namedOf derives an old card\'s keys: guardrailsId secure is named, normal is not', () => {
  assert.deepEqual(namedOf({ named: ['pr', 'engine'] }), ['pr', 'engine'], 'a stored list is taken as it is');
  assert.deepEqual(namedOf({ named: [], engine: 'codex' }), []);
  assert.deepEqual(namedOf(RUN), []);
  assert.deepEqual(namedOf({ ...RUN, guardrailsId: 'secure' }), ['guardrails']);
  assert.deepEqual(namedOf({ ...RUN, preset: { id: 'rp_1' }, tags: ['a:b'], attachments: [{ id: 'att_1' }], pr: { open: 'none' },
    nodes: { n: { model: 'm' } }, guardrailsId: 'strict', execEnv: 'e2b', engine: 'codex' }),
  ['engine', 'execEnv', 'guardrails', 'models', 'pr', 'attachments', 'tags', 'preset'], 'C2\'s order');
  assert.deepEqual(namedOf({ ...RUN, pr: {}, nodes: {}, tags: [], guardrailsId: '' }), []);
  assert.deepEqual(namedOf(null), []);
});

test('runSourceOf: the POST /api/run source of a card\'s reference', () => {
  assert.equal(runSourceOf(null), null);
  assert.equal(runSourceOf({ type: 'url' }), null);
  assert.deepEqual(runSourceOf({ type: 'plugin', plugin: 'p', sourceId: 's', taskId: 't', profile: 'x', inputs: { a: 1 }, title: 'shown only' }),
    { type: 'plugin', plugin: 'p', sourceId: 's', taskId: 't', profile: 'x', inputs: { a: 1 } });
});

// 03-4 (plan 03 C9): a card's plan reaches POST /api/run as the request's Plan; a plan with no request sends no prompt.
test('runBodyFromCard sends card.plan through planInputOfCard', () => {
  const RUN_PLAN = { from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', runTitle: 'Plan the Copy link button', path: 'p1t1-plan.md', files: [] };
  const run = runBodyFromCard({ ...RUN, brief: '', plan: RUN_PLAN }, opts);
  assert.deepEqual(run.plan, { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } });
  assert.equal('prompt' in run, false, 'no empty prompt beside a plan (Δ4)');
  assert.deepEqual(runBodyFromCard({ ...RUN, plan: { ...RUN_PLAN, files: ['team-accounts.fig'] } }, opts).plan,
    { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] });
  const file = runBodyFromCard({ ...RUN, plan: { from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] } }, opts);
  assert.deepEqual(file.plan, { file: 'plans/billing-page.md' });
  assert.equal(file.prompt, 'Fix the login bug', 'a request beside the plan is sent as the prompt');
  assert.deepEqual(runBodyFromCard({ ...NONE, brief: '', plan: { from: 'text', name: 'plan.md', files: [], first: 'Do it.', text: '# P\n\nDo it.' } },
    { ...opts, projectDirOf: () => null }),
  { workflowId: 'wf_default', title: 'Scratch', mock: false, ...ids, noProject: true, plan: { text: '# P\n\nDo it.' } });
  for (const card of [RUN, { ...RUN, plan: null }]) {
    const body = runBodyFromCard(card, opts);
    assert.equal('plan' in body, false);
    assert.equal(body.prompt, 'Fix the login bug');
  }
});
