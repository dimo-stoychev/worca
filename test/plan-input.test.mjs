// The `plan` input's shapes and words (plan 03 C1, README S13): the limits, the copy's name, a plan's title and first
// sentence, the stored PlanRef, the refusal texts word for word, and the one sentence that refuses a workflow that
// writes its own plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_PLAN_MAX_CHARS, RUN_PLAN_CARD_TEXT_MAX, RUN_PLAN_FILES_MAX, RUN_PLAN_PATH_MAX, PLAN_ONLY_REQUEST,
  planCopyName, planTitle, planFirstSentence, parsePlanRef, RUN_PLAN_ERRORS, workflowPlanRefusal, planInputOfCard,
} from '../src/shared/plan-input.mjs';
import { AUTO_WORKFLOW_STUB, GRAPH_DEFAULT_WORKFLOW, GRAPH_LEAN_WORKFLOW } from '../src/core/graph/builtin-workflows.mjs';

const SHA = 'ab12cd34' + '0'.repeat(56);

test('the limits and the request with no request of its own', () => {
  assert.equal(RUN_PLAN_MAX_CHARS, 524288);
  assert.equal(RUN_PLAN_CARD_TEXT_MAX, 32000);
  assert.equal(RUN_PLAN_FILES_MAX, 8);
  assert.equal(RUN_PLAN_PATH_MAX, 512);
  assert.equal(PLAN_ONLY_REQUEST, 'Build the plan of record (your plan input) as written.');
});

test('planCopyName: worca-plan- and the first 8 of the sha256, .md', () => {
  assert.equal(planCopyName(SHA), 'worca-plan-ab12cd34.md');
});

test('planTitle: the first line without #, at most 80; else the name without its extension; else Plan', () => {
  assert.equal(planTitle('\n\n# Roles and permissions\nBody text.', 'p1t1-plan.md'), 'Roles and permissions');
  assert.equal(planTitle('  \n##   Spaced title  \n', 'x.md'), 'Spaced title');
  assert.equal(planTitle('Plain first line\n# Later heading', 'x.md'), 'Plain first line');
  assert.equal(planTitle('#\n\n# Real title', 'x.md'), 'Real title', 'a line that is only # is passed over');
  assert.equal(planTitle(`# ${'a'.repeat(100)}`, 'x.md'), 'a'.repeat(80));
  assert.equal(planTitle('', 'p1t1-plan.md'), 'p1t1-plan');
  assert.equal(planTitle('   \n\n', 'notes.v2.md'), 'notes.v2');
  assert.equal(planTitle('', ''), 'Plan');
  assert.equal(planTitle(null, undefined), 'Plan');
  assert.equal(planTitle('', '.md'), 'Plan');
});

test('planFirstSentence: the first sentence of the first paragraph that is not a heading, at most 200', () => {
  assert.equal(planFirstSentence('# Billing page\n\nAdd a billing page to settings. It lists invoices.'), 'Add a billing page to settings.');
  assert.equal(planFirstSentence('# T\n## Sub\nThe page shows\nall invoices! Then more.'), 'The page shows all invoices!');
  assert.equal(planFirstSentence('# Only a heading\n\n## And another'), '');
  assert.equal(planFirstSentence('No full stop at all'), 'No full stop at all');
  assert.equal(planFirstSentence('First paragraph with no stop\n\nSecond paragraph. More.'), 'First paragraph with no stop',
    'a sentence never runs on into the next paragraph');
  assert.equal(planFirstSentence('Intro line with no stop\n# Heading\nAfter. More.'), 'Intro line with no stop', 'a heading ends a paragraph');
  assert.equal(planFirstSentence('Version 1.2 ships today. Later.'), 'Version 1.2 ships today.');
  assert.equal(planFirstSentence(`${'w'.repeat(300)}.`), 'w'.repeat(200));
  assert.equal(planFirstSentence(''), '');
  assert.equal(planFirstSentence(null), '');
});

test('parsePlanRef: each of the three shapes; NULL, bad JSON, an unknown from → null', () => {
  const run = { from: 'run', run: '3f9a1c2e', path: 'p1t1-plan.md', name: 'p1t1-plan.md', bytes: 4210, sha256: SHA };
  const file = { from: 'file', path: 'plans/billing-page.md', name: 'billing-page.md', bytes: 1812, sha256: SHA };
  const text = { from: 'text', name: 'plan.md', bytes: 640, sha256: SHA };
  assert.deepEqual(parsePlanRef(JSON.stringify(run)), run);
  assert.deepEqual(parsePlanRef(JSON.stringify(file)), file);
  assert.deepEqual(parsePlanRef(JSON.stringify(text)), text);
  // A workspace file keeps its <projectKey>: prefix.
  assert.deepEqual(parsePlanRef(JSON.stringify({ ...file, path: 'wskey:plans/billing-page.md' })), { ...file, path: 'wskey:plans/billing-page.md' });
  // Keys outside the shape are dropped.
  assert.deepEqual(parsePlanRef(JSON.stringify({ ...text, extra: 1, path: 'x' })), text);
  for (const bad of [
    null, undefined, '', 'not json', '[]', 'null', '"x"', JSON.stringify({ ...run, from: 'tracker' }),
    JSON.stringify({ ...run, run: 'XYZ' }), JSON.stringify({ ...run, path: '' }), JSON.stringify({ ...file, path: 7 }),
    JSON.stringify({ ...text, name: '' }), JSON.stringify({ ...text, bytes: -1 }), JSON.stringify({ ...text, bytes: 1.5 }),
    JSON.stringify({ ...text, sha256: 'abc' }), JSON.stringify({ ...text, sha256: undefined }),
  ]) {
    assert.equal(parsePlanRef(bad), null, `refused: ${bad}`);
  }
});

test('RUN_PLAN_ERRORS: the texts of README S13, word for word', () => {
  const E = RUN_PLAN_ERRORS;
  assert.equal(E.workflowPlans('Default'), '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  assert.equal(E.notThere('3f9a1c2e', 'p1t1-plan.md'), 'The plan is not there: run 3f9a1c2e has no file "p1t1-plan.md".');
  assert.equal(E.archived('3f9a1c2e'), 'Run 3f9a1c2e was archived and its files are gone.');
  assert.equal(E.otherProject, 'A plan must come from a run of the same project.');
  assert.equal(E.notEnded('3f9a1c2e'), 'Run 3f9a1c2e is still working. Its plan can be built once it has ended.');
  assert.equal(E.tooLong(524289), 'The plan is too long (524,289 characters; the limit is 524,288).');
  assert.equal(E.repeat, 'A plan is built once. It cannot repeat on a schedule.');
  assert.equal(E.tracker, 'A run takes a plan or a tracker task, not both.');
});

test('RUN_PLAN_ERRORS: the rest of plan 03 C1, word for word', () => {
  const E = RUN_PLAN_ERRORS;
  assert.equal(E.shape, 'plan must be one of { artifact: { run, path } }, { file } or { text }.');
  assert.equal(E.artifactShape, 'plan.artifact needs run, an 8-character run id, and path, the file\'s path in that run.');
  assert.equal(E.filesShape, 'plan.files goes with plan.artifact only: at most 8 file names.');
  assert.equal(E.filePath, 'A plan file must be a path inside the project, such as plans/billing-page.md.');
  assert.equal(E.empty, 'The plan is empty.');
  assert.equal(E.fileNotThere('plans/x.md'), 'The plan is not there: the project has no file "plans/x.md".');
  assert.equal(E.notMember('wskey'), 'wskey is not a project of this workspace.');
  assert.equal(E.noFile('3f9a1c2e', 'a.fig'), 'Run 3f9a1c2e has no attached file "a.fig".');
  assert.equal(E.noProject, 'A run with no project takes a plan as text only.');
  assert.equal(E.withSource, 'A plan goes with prompt or promptMarkdown, not with source.');
  assert.equal(E.copyGone, 'This scheduled run lost the copy of its plan. Schedule it again.');
  assert.equal(E.cardText, 'A plan as text is at most 32,000 characters in a proposal. Name a file instead.');
  assert.ok(Object.isFrozen(E), 'the table cannot be changed by a caller');
});

test('workflowPlanRefusal: Auto and a workflow whose Task step seeds the plan store give null; another gives the sentence with its name', () => {
  assert.equal(workflowPlanRefusal(AUTO_WORKFLOW_STUB), null);
  assert.equal(workflowPlanRefusal(GRAPH_DEFAULT_WORKFLOW),
    '"Default" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  const seeded = {
    ...GRAPH_LEAN_WORKFLOW,
    name: 'Build it',
    nodes: GRAPH_LEAN_WORKFLOW.nodes.map((n) => (n.kind === 'task' ? { ...n, config: { planStoreSeed: true } } : n)),
  };
  assert.equal(workflowPlanRefusal(seeded), null);
  assert.equal(workflowPlanRefusal({ ...seeded, nodes: GRAPH_LEAN_WORKFLOW.nodes }),
    '"Build it" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
  // The id alone never makes Auto.
  assert.equal(workflowPlanRefusal({ id: 'wf_auto', name: 'Auto' }),
    '"Auto" writes its own plan, so it cannot take one. Pick a workflow that takes a plan, or Auto.');
});

test('planInputOfCard: the three forms, and no files key when the list is empty', () => {
  assert.deepEqual(planInputOfCard({ from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', runTitle: 'Plan the Copy link button',
    path: 'p1t1-plan.md', files: [] }), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } });
  assert.deepEqual(planInputOfCard({ from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', path: 'p1t1-plan.md',
    files: ['team-accounts.fig'] }), { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] });
  assert.deepEqual(planInputOfCard({ from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] }),
    { file: 'plans/billing-page.md' });
  assert.deepEqual(planInputOfCard({ from: 'text', name: 'plan.md', files: [], first: 'x', text: 'x' }), { text: 'x' });
  const files = ['a.fig'];
  const out = planInputOfCard({ from: 'run', run: '3f9a1c2e', path: 'p.md', files });
  assert.notEqual(out.files, files, 'the card\'s list is copied, never shared with the request');
});
