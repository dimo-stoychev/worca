// test/run-changes.test.mjs — Ask for changes on a plain run (plan 08, C5): the card, its start, the tool's rule and the
// chat's facts, with no feature. The plain cases of shape-changes moved here (08-3, Δ4); the feature half stays there.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { runChangesCard, applyRunChanges, runChangesFit, runChangesCheck, runLandingFacts, runThreadFacts,
  CHANGES_TEXT_MAX } from '../src/core/run-changes.mjs';
import { defaultRunChangesDeps } from '../src/core/ask/run-changes-deps.mjs';
import { findPipelineRowById, projectDirOfRow } from '../src/core/artifacts.mjs';
import { createThread, linkRun } from '../src/core/ask/store.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { useTempHome } from './helpers/temp-home.mjs';

useTempHome(after);   // runLandingFacts reads a round's origin from the pipelines table

const RUN = { pipelineId: 'aaaa0002', title: 'Add a chart', projectDir: '/p', finished: true,
  branch: { source: 'dev', feature: 'worca/charts-2' }, pr: { number: 41, url: 'https://x/pull/41', state: 'OPEN' }, rounds: 1 };
const runFacts = (over = {}) => ({ feature: null, run: { ...RUN, ...over } });
const fit = (input, over = {}) => { const facts = runFacts(over); return runChangesFit(input, facts.run, facts); };

test('the round card carries the same branch and the same PR; Start starts the round with the marker', async () => {
  const card = runChangesCard({ text: 'make it blue', run: RUN });
  assert.equal(card.type, 'changes');
  assert.equal(card.landing.kind, 'round');
  assert.equal(card.run.sourceBranch, 'worca/charts-2');
  assert.equal(card.run.sameAsSource, true);
  assert.equal(card.landing.target.pr.number, 41);
  const started = [];
  const r = await applyRunChanges(card, { startRun: async (body, extra) => { started.push({ body, extra }); return { status: 202, body: { runId: 'run-9' } }; } });
  assert.deepEqual(r, { ok: true, result: { runId: 'run-9', round: 2, pr: 41 } });
  assert.equal(started[0].body.sourceBranch, 'worca/charts-2');
  assert.equal(started[0].body.syncBeforeStart, false);
  assert.equal('shape' in started[0].body, false);
  assert.deepEqual(started[0].extra, { _roundOf: { pipelineId: 'aaaa0002', round: 2, request: 'make it blue' } });
});

test('the changes card of a dropped branch: sourceBranch is the source, no sameAsSource', () => {
  const card = runChangesCard({ text: 'make it blue', run: { ...RUN, pr: null,
    branch: { ...RUN.branch, branchKept: false, branchDeleted: { reason: 'unchanged', at: 'x' } } } });
  assert.equal(card.landing.kind, 'follow-up');
  assert.equal(card.run.sourceBranch, 'dev');
  assert.equal('sameAsSource' in card.run, false, 'never "same branch" on a branch that is gone');
});

test('the round number is read at Start: a fix round that ran since the card was posted moves it on', async () => {
  const card = runChangesCard({ text: 'make it blue', run: RUN });
  const started = [];
  const r = await applyRunChanges(card, { nextRound: (o) => (o === 'aaaa0002' ? 3 : 0),
    startRun: async (body, extra) => { started.push(extra); return { status: 202, body: { runId: 'run-9' } }; } });
  assert.equal(r.result.round, 3);
  assert.equal(started[0]._roundOf.round, 3);
});

test('D19: the round carries the origin\'s tags; no tags → no tags field', () => {
  const card = runChangesCard({ text: 'x', run: { ...RUN, tags: ['client:acme'] } });
  assert.deepEqual(card.run.tags, ['client:acme']);
  assert.equal('tags' in runChangesCard({ text: 'x', run: RUN }).run, false);
});

test('a refused start keeps the card proposed: the error comes back', async () => {
  const card = runChangesCard({ text: 'x', run: RUN });
  const r = await applyRunChanges(card, { startRun: async () => ({ status: 409, body: { error: 'branch in use' } }) });
  assert.deepEqual(r, { ok: false, status: 409, error: 'branch in use' });
});

test('tools: a finished plain run takes propose_changes (the same round card /reply posted)', () => {
  const r = fit({ pipelineId: 'aaaa0002', request: 'make it blue' });
  assert.equal(r.ok, true);
  assert.deepEqual(r.card, runChangesCard({ text: 'make it blue', run: RUN }));
  assert.equal(r.card.landing.title, 'Changes to Add a chart · same branch, same PR');
  assert.equal(fit({ pipelineId: 'aaaa0002', request: 'x' }, { finished: false }).error, 'the run is still going');
});

test('s2: a round carries the origin\'s tags and labels; none → no fields', () => {
  const card = runChangesCard({ text: 'x', run: { ...RUN, tags: ['client:acme'], labels: ['hotfix'] } });
  assert.deepEqual([card.run.tags, card.run.labels], [['client:acme'], ['hotfix']]);
  const bare = runChangesCard({ text: 'x', run: { ...RUN } });
  assert.equal(Object.hasOwn(bare.run, 'labels'), false);
});

// ── Guardrails: a Changes round and a follow-up take the set of the run they change ───────────────────────────────
test('guardrails: a round and a plain follow-up carry the changed run\'s guardrailsId; a run with none sends none', async () => {
  const round = runChangesCard({ text: 'x', run: { ...RUN, guardrailsId: 'normal' } });
  assert.equal(round.landing.kind, 'round');
  assert.equal(round.run.guardrailsId, 'normal');
  const merged = { ...RUN, guardrailsId: 'secure', pr: { number: 41, url: 'https://x/pull/41', state: 'MERGED' } };
  const fu = runChangesCard({ text: 'x', run: merged });
  assert.equal(fu.landing.kind, 'follow-up');
  assert.equal(fu.run.guardrailsId, 'secure');
  assert.equal(Object.hasOwn(runChangesCard({ text: 'x', run: RUN }).run, 'guardrailsId'), false);
  const bodies = [];
  const startRun = async (b) => { bodies.push(b); return { status: 200, body: { runId: 'r' } }; };
  await applyRunChanges(round, { startRun });
  await applyRunChanges(fu, { startRun });
  assert.deepEqual(bodies.map((b) => b.guardrailsId), ['normal', 'secure']);
});

test('guardrails: the landing facts of a plain run read its stored guardrails_id', () => {
  const deps = { findPipelineRowById: (id) => ({ id, target: 'project', status: 'done', title: 't', project_key: 'nope', branch: null, guardrails_id: 'normal' }),
    readPrState: () => null, readRunTags: () => [], readRunLabels: () => [] };
  assert.equal(runLandingFacts('tw000002', deps).run.guardrailsId, 'normal');
  const legacy = { ...deps, findPipelineRowById: (id) => ({ ...deps.findPipelineRowById(id), guardrails_id: null }) };
  assert.equal(runLandingFacts('tw000003', legacy).run.guardrailsId, null);
});

// ── Added in 08-3 (C5, Δ5) ─────────────────────────────────────────────────────────────────────────────────────
test('runChangesFit refuses word for word', () => {
  assert.equal(CHANGES_TEXT_MAX, 4000);
  assert.equal(fit({ pipelineId: 'aaaa0002', request: '  ' }).error, 'request is required');
  assert.equal(fit({ pipelineId: 'aaaa0002', request: 'x'.repeat(4001) }).error, 'request must be at most 4000 characters');
  assert.equal(fit({ pipelineId: 'aaaa0002', request: 'x' }, { finished: false }).error, 'the run is still going');
  assert.equal(runChangesFit({ pipelineId: 'aaaa0002', request: 'x' }, null, null).error, 'this run has no single branch to change');
  assert.equal(fit({ pipelineId: 'aaaa0002', request: 'x' }, { branch: { source: 'dev', feature: null } }).error, 'this run has no single branch to change');
});

const CARD = { type: 'changes', text: 'make it blue',
  landing: { kind: 'round', title: 'Changes to Add a chart · same branch, same PR', start: 'Start round 2',
    target: { roundOf: 'aaaa0002', round: 2, sourceBranch: 'worca/charts-2', pr: { number: 41, url: 'https://x/pull/41' } } },
  run: { prompt: 'make it blue', projectDir: '/p', sourceBranch: 'worca/charts-2', sameAsSource: true, syncBeforeStart: false },
  featureId: null, pipelineId: 'aaaa0002' };

const MERGED = { ...RUN, pr: { number: 41, url: 'https://x/pull/41', state: 'MERGED' } };
const FOLLOW_UP = { type: 'changes', text: 'add a legend',
  landing: { kind: 'follow-up', title: 'Follow-up to Add a chart · from dev, own PR', start: 'Start follow-up',
    target: { featureId: null, sourceBranch: 'dev', index: null } },
  run: { prompt: 'add a legend', projectDir: '/p', sourceBranch: 'dev' },
  featureId: null, pipelineId: 'aaaa0002' };

test('runChangesCard: a round card, a follow-up card, and nothing with no run', () => {
  assert.deepEqual(runChangesCard({ text: 'make it blue', run: RUN }), CARD);
  assert.deepEqual(runChangesCard({ text: 'add a legend', run: MERGED }), FOLLOW_UP);
  assert.equal(runChangesCard({ text: 'x', run: null }), null);
});

const rowDeps = { findPipelineRowById, readPrState: () => null, readRunTags: () => [], readRunLabels: () => [] };
seedPipelineRow({ id: 'c0de0001', projectKey: 'k-rc', status: 'done', title: 'Add a chart', branch: { source: 'dev', feature: 'feat/x' } });
seedPipelineRow({ id: 'c0de0002', projectKey: 'k-rc', status: 'done', title: 'make it blue',
  branch: { source: 'feat/x', feature: 'feat/x', sameAsSource: true, roundOf: { pipelineId: 'c0de0001', round: 2, request: 'make it blue' } } });

test('runLandingFacts: a test run\'s row gives projectDirOfRow(row)', () => {
  const row = { id: 'ab000001', target: 'project', status: 'done', title: 't', project_key: 'demo-1a2b3c4d', is_test: 1, branch: null };
  const facts = runLandingFacts('ab000001', { ...rowDeps, findPipelineRowById: () => row });
  assert.ok(projectDirOfRow(row));
  assert.equal(facts.run.projectDir, projectDirOfRow(row));
  assert.equal(facts.feature, null);
});

test('runLandingFacts: a link to a round run gives round 1\'s facts with rounds: 2', () => {
  const facts = runLandingFacts('c0de0002', rowDeps);
  assert.equal(facts.run.pipelineId, 'c0de0001');
  assert.equal(facts.run.title, 'Add a chart');
  assert.equal(facts.run.rounds, 2);
  assert.equal(facts.run.finished, true);
  assert.equal(runLandingFacts('', rowDeps), null);
  assert.equal(runLandingFacts('dead0001', rowDeps), null, 'no row');
});

test('runChangesCheck: a chat that does not follow the run', () => {
  assert.deepEqual(runChangesCheck({ pipelineId: '1a2b3c4d', request: 'x' }, [{ pipelineId: 'c0de0001' }], rowDeps),
    { ok: false, error: 'this chat does not follow run 1a2b3c4d' });
  assert.equal(runChangesCheck({ request: 'x' }, [{ pipelineId: 'c0de0001' }], rowDeps).error, 'this chat does not follow run (none)');
});

test('runChangesCheck matches a link to a round of the asked run', () => {
  const r = runChangesCheck({ pipelineId: 'c0de0001', request: 'make it red' }, [{ pipelineId: 'c0de0002' }], rowDeps);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.card.landing.target.roundOf, r.card.landing.target.round], ['c0de0001', 3]);
});

test('runThreadFacts: the followed run\'s status, PR and rounds; none → null', () => {
  assert.deepEqual(runThreadFacts({ ...RUN, status: 'done' }),
    { run: { id: 'aaaa0002', title: 'Add a chart', status: 'done', finished: true, pr: { number: 41, state: 'open' }, rounds: 1 } });
  assert.equal(runThreadFacts(null), null);
});

test('defaultRunChangesDeps: no thread gives {}; a thread with one linked run follows()', () => {
  assert.deepEqual(defaultRunChangesDeps({ threadId: null }), {});
  assert.deepEqual(defaultRunChangesDeps(), {});
  const bare = createThread();
  assert.equal(defaultRunChangesDeps({ threadId: bare.id }).runChanges.follows(), false);
  const t = createThread();
  linkRun(t.id, { runId: 'run-c0de0001', pipelineId: 'c0de0001', cardId: 'card_c0de0001' });
  const rc = defaultRunChangesDeps({ threadId: t.id }).runChanges;
  assert.equal(rc.follows(), true);
  assert.deepEqual(rc.check({ pipelineId: 'c0de0001', request: 'make it blue' }), { ok: true });
  assert.deepEqual(rc.check({ pipelineId: 'beef0001', request: 'x' }), { ok: false, error: 'this chat does not follow run beef0001' });
});
