// propose_run_sequence (plan 05 C15, README S19): a tool family (sequence-tools.mjs) the MCP child lists through
// deps.toolFamilies, with propose_run's scope steps; the parent's turn checks the proposal again with
// checkThreadProposal and posts the `run-sequence` card, and its `replaces` supersedes the chat's own older card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTools } from '../src/core/ask/tools.mjs';
import { ASK_LIMITS } from '../src/core/ask/limits.mjs';
import { defaultSequenceDeps } from '../src/core/ask/sequence-deps.mjs';
import { sequenceToolFamily, PROPOSE_RUN_SEQUENCE_DESCRIPTION } from '../src/core/ask/sequence-tools.mjs';
import { validateRunSequence } from '../src/core/ask/sequence-proposal.mjs';
import { createAskTurn } from '../src/core/ask/turn.mjs';
import { labelForTool } from '../src/core/ask/events.mjs';
import { createThread, appendMessage, getMessage } from '../src/core/ask/store.mjs';

useTempHome(after);

const DESCRIPTION = 'Propose several runs in a row. Worca starts them by itself when the person asked for the work in their message (the answer says start \"now\"); otherwise it becomes a card the person starts (start \"card\", with why). Each run builds one plan and starts on the branch of the run before it; if one fails, the rest wait. Give plansFirst (a large task: a workflow that writes plans runs first, then each plan is built), fromRun (a run that left a plan index, plans.json) or plans (2 to 20, each with a plan or a brief). One plan is one run: use propose_run with plan. One Git project only. Returns {ok:true, card, start} or {ok:false, errors}.';

test('listed through the families; its description, exact', () => {
  const bundle = defaultSequenceDeps();
  assert.deepEqual(bundle.toolFamilies, [sequenceToolFamily]);
  assert.equal(bundle.sequences.validate, validateRunSequence);
  const tools = createAskTools({ limits: ASK_LIMITS, ...bundle });
  const def = tools.list().find((d) => d.name === 'propose_run_sequence');
  assert.ok(def, 'listed');
  assert.equal(def.description, DESCRIPTION);
  assert.equal(PROPOSE_RUN_SEQUENCE_DESCRIPTION, DESCRIPTION);
  assert.equal(labelForTool('mcp__worca__propose_run_sequence'), 'Preparing runs');
  const props = def.inputSchema.properties;
  for (const k of ['title', 'fromRun', 'plans', 'plansFirst', 'projectKey', 'workflowId', 'sourceBranch', 'pr', 'guardrailsId', 'engine', 'execEnv', 'nodes', 'tags', 'note', 'replaces', 'size', 'confirm']) {
    assert.ok(props[k], k);
  }
  // Chat flow C16: plansFirst names the workflow that writes plans and the task; size is propose_run's own.
  assert.deepEqual([props.plansFirst.type, props.plansFirst.additionalProperties, props.plansFirst.required], ['object', false, ['workflowId', 'brief']]);
  assert.deepEqual(Object.keys(props.plansFirst.properties), ['workflowId', 'brief']);
  assert.equal(props.plansFirst.properties.brief.maxLength, 32000);
  const runSize = createAskTools({ limits: ASK_LIMITS }).list().find((d) => d.name === 'propose_run').inputSchema.properties.size;
  const shape = ({ description: _d, ...rest }) => rest;
  assert.deepEqual(shape(props.size), shape(runSize), 'the same counts and limits; each tool says what they do there');
  assert.equal(props.plans.minItems, 2, 'plans is still 2 to 20');
  for (const d of [props.title.description, props.plans.items.properties.title.description]) assert.match(d, /at most 5 words/, 'titles the chat writes are asked short');
  assert.deepEqual(props.pr.properties.mode.enum, ['one', 'stacked']);
  assert.deepEqual(props.pr.properties.open.enum, ['none', 'draft', 'ready']);
  // No sequences bundle: no tool.
  assert.ok(!createAskTools({ limits: ASK_LIMITS }).list().some((d) => d.name === 'propose_run_sequence'));
  assert.ok(!createAskTools({ limits: ASK_LIMITS, toolFamilies: [sequenceToolFamily] }).list().some((d) => d.name === 'propose_run_sequence'));
});

test("the child's scope steps", async () => {
  const seen = [];
  const replaced = [];
  let pin = { projectKey: 'acme' };
  const tools = createAskTools({
    limits: ASK_LIMITS, toolFamilies: [sequenceToolFamily],
    sequences: { validate: async (inp, opts) => { seen.push({ inp, opts }); return { ok: true, card: { type: 'run-sequence' } }; } },
    pinnedScope: () => pin,
    viewer: 'ann@example.com',
    listAttachments: () => [{ id: 'att_1' }],
    schedules: { timeZone: () => 'Europe/Sofia', now: () => 42, defaults: () => ({ overlap: 'skip' }) },
    replacesCheck: (input) => { replaced.push(input.replaces); return input.replaces === 'card_0000dead' ? 'replaces: card_0000dead is not one of your proposals in this chat' : null; },
    buildCatalog: async () => ({ workspaces: [] }),
  });
  const plans = [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }];
  // A named project outside the chat's scope is refused; the validator never runs.
  const out = await tools.call('propose_run_sequence', { projectKey: 'other', plans });
  assert.equal(out.ok, false);
  assert.match(out.errors[0], /other/);
  assert.equal(seen.length, 0);
  // No target: the chat's scope; the opts of propose_run.
  assert.deepEqual(await tools.call('propose_run_sequence', { plans }), { ok: true, card: { type: 'run-sequence' } });
  assert.equal(seen[0].inp.projectKey, 'acme');
  assert.deepEqual(seen[0].opts, { attachments: [{ id: 'att_1' }], timeZone: 'Europe/Sofia', nowMs: 42, scheduleDefaults: { overlap: 'skip' }, owner: 'ann@example.com' });
  // A chat with no scope proposes noProject (the check then refuses: one Git project only).
  pin = null;
  await tools.call('propose_run_sequence', { plans });
  assert.equal(seen[1].inp.noProject, true);
  // replaces goes through the same check as propose_run's.
  pin = { projectKey: 'acme' };
  const bad = await tools.call('propose_run_sequence', { plans, projectKey: 'acme', replaces: 'card_0000dead' });
  assert.deepEqual(bad, { ok: false, errors: ['replaces: card_0000dead is not one of your proposals in this chat'] });
  assert.deepEqual(replaced, ['card_0000dead']);
  assert.equal(seen.length, 2);
});

// ---- the parent ----
const RESULT = () => ({
  type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01,
  usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: {}, duration_ms: 5, num_turns: 1, session_id: 'sess-s', permission_denials: [],
});
const push = (onEvent, raw) => onEvent({ type: raw.type, raw });
const proposeSequence = (input, result = '{"ok":true}') => async (opts) => {
  push(opts.onEvent, { type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__worca__propose_run_sequence', input }] } });
  push(opts.onEvent, { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: result }] }, tool_use_result: result });
  await new Promise((r) => setImmediate(r));
  push(opts.onEvent, RESULT());
  return { text: '', exitCode: 0 };
};
const SEQ_CARD = (title) => ({ type: 'run-sequence', title, projectKey: 'demo-00000001', projectName: 'demo', projectDir: '/repos/demo',
  workflowId: 'wf_build_plan', workflowName: 'Build a plan', steps: ['Implementer', 'Reviewer'], sourceBranch: null, pr: { open: null, mode: 'one' }, named: [],
  members: [{ position: 1, title: 'A', brief: 'a', dependsOn: [] }, { position: 2, title: 'B', brief: 'b', dependsOn: [1] }] });

function seed(blocks = []) {
  const thread = createThread();
  const earlier = appendMessage(thread.id, { role: 'assistant', text: 'here', blocks, status: 'done' });
  const user = appendMessage(thread.id, { role: 'user', text: 'build these in a row' });
  const asst = appendMessage(thread.id, { role: 'assistant', text: '', status: 'streaming' });
  return { thread, earlier, user, asst };
}
function makeTurn(s, deps = {}) {
  const outOfTurn = [];
  const seqCalls = [];
  const runCalls = [];
  const turn = createAskTurn({
    threadId: s.thread.id, assistantMessageId: s.asst.id, userMessageId: s.user.id,
    prompt: 'P', systemPrompt: 'SYS', restoredPrompt: 'R', model: 'claude-opus-5-5', effort: 'high',
    resumeSessionId: null, firstTurn: false, firstText: 'build these in a row', deterministicTitle: null, mock: null, attachmentNames: {},
    pinnedScope: { projectKey: 'demo-00000001' },
    deps: {
      onFrame: () => {}, onOutOfTurn: (f) => outOfTurn.push(f), generateTitle: async () => '',
      failedBecauseSignedOut: async () => false, claudeAuthState: async () => 'unknown',
      validateProposal: async (input) => { runCalls.push(input); return { ok: true, card: { target: 'project', title: 'run' } }; },
      validateRunSequence: async (input, opts) => { seqCalls.push({ input, opts }); return { ok: true, card: SEQ_CARD(input.title || 'Seq') }; },
      clearPendingCardComments: () => 0,
      ...deps,
    },
  });
  return { turn, outOfTurn, seqCalls, runCalls };
}
const cardsOf = (id) => getMessage(id).blocks.filter((b) => b.kind === 'card');

test('the parent checks again and posts a run-sequence card; replaces supersedes', async () => {
  const s = seed([{ kind: 'card', id: 'card_0000cafe', state: 'proposed', card: SEQ_CARD('Old') }]);
  const { turn, outOfTurn, seqCalls, runCalls } = makeTurn(s, {
    runClaudeImpl: proposeSequence({ title: 'New', plans: [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }], replaces: 'card_0000cafe' }),
  });
  await turn.run();
  assert.equal(runCalls.length, 0, 'never the run check');
  assert.equal(seqCalls.length, 1);
  assert.equal(seqCalls[0].input.projectKey, 'demo-00000001', "the turn's scope fills the target");
  assert.match(seqCalls[0].opts.cardId, /^card_[0-9a-f]{8}$/);
  const [fresh] = cardsOf(s.asst.id);
  assert.equal(fresh.state, 'proposed');
  assert.equal(fresh.card.type, 'run-sequence');
  assert.equal(fresh.card.title, 'New');
  assert.equal(fresh.id, seqCalls[0].opts.cardId);
  const [old] = cardsOf(s.earlier.id);
  assert.equal(old.state, 'superseded', 'a sequence card is the chat\'s own proposal: replaces takes it');
  assert.equal(old.supersededBy, fresh.id);
  assert.ok(outOfTurn.some((f) => f.type === 'ask-message' && f.message.id === s.earlier.id));
});

test('a refused sequence is a notice, and no card', async () => {
  const s = seed();
  const { turn } = makeTurn(s, {
    validateRunSequence: async () => ({ ok: false, errors: ['One plan is one run. Use propose_run with plan.'] }),
    runClaudeImpl: proposeSequence({ plans: [{ title: 'A', brief: 'a' }] }, '{"ok":false}'),
  });
  await turn.run();
  const blocks = getMessage(s.asst.id).blocks;
  assert.equal(blocks.filter((b) => b.kind === 'card').length, 0);
  assert.ok(blocks.some((b) => b.kind === 'notice' && b.text === 'Proposal rejected: One plan is one run. Use propose_run with plan.'));
});

test('chat flow C3: the answer carries start, from the verdict the child can take, with the turn\'s origin read at the call', async () => {
  const asked = [];
  let verdict = { start: 'now' };
  const deps = { limits: ASK_LIMITS, toolFamilies: [sequenceToolFamily], turnOrigin: 'person',
    sequences: { validate: async (inp) => (inp.title === 'bad' ? { ok: false, errors: ['nope'] } : { ok: true, card: { type: 'run-sequence' } }) },
    pinnedScope: () => ({ projectKey: 'acme' }),
    startVerdict: (a) => { asked.push(a); return verdict; } };
  const tools = createAskTools(deps);
  const plans = [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }];
  assert.deepEqual(await tools.call('propose_run_sequence', { plans, confirm: 'deletes the old tables' }), { ok: true, card: { type: 'run-sequence' }, start: 'now' });
  assert.deepEqual(asked[0], { card: { type: 'run-sequence' }, input: { plans, confirm: 'deletes the old tables' }, origin: 'person' });
  verdict = { start: 'card', code: 'confirm', why: 'deletes the old tables' };
  deps.turnOrigin = 'event';   // set after the tools were built, as mcp-stdio.mjs does (a run-event turn never reaches it: the tool is not on its list)
  assert.deepEqual(await tools.call('propose_run_sequence', { plans }), { ok: true, card: { type: 'run-sequence' }, start: 'card', why: 'deletes the old tables' });
  assert.equal(asked[1].origin, 'event');
  assert.deepEqual(await tools.call('propose_run_sequence', { plans, title: 'bad' }), { ok: false, errors: ['nope'] });
  assert.equal(asked.length, 2, 'a refusal asks no verdict');
});

// Review cycle 3 M3: the chat's plans-first check reads the planning workflow as the run will use it (its live version
// under workflowTests), never the draft row, with the validator's own default reader.
test('chat flow C16, workflowTests on: plans first checks the planning workflow\'s live version, not its draft', async () => {
  const { createRunSequenceValidator } = await import('../src/core/ask/sequence-proposal.mjs');
  const { catalogPlanning } = await import('../src/core/ask/catalog.mjs');
  const { withLiveVersion } = await import('./helpers/workflow-live.mjs');
  const { GRAPH_DEFAULT_WORKFLOW } = await import('../src/core/graph/builtin-workflows.mjs');
  const card = (inp) => ({ target: 'project', workMode: 'git', projectKey: 'acme', projectName: 'Acme', projectDir: '/tmp/acme',
    title: inp.title || 'Plan', brief: inp.brief, workflowId: inp.workflowId, workflowName: inp.workflowId, sourceBranch: 'main', named: [] });
  const { validateRunSequence: check } = createRunSequenceValidator({
    validateProposal: async (inp) => ({ ok: true, card: card(inp) }),
    planning: catalogPlanning(),
  });
  const input = { projectKey: 'acme', title: 'Team accounts', workflowId: 'wf_build_plan',
    plansFirst: { workflowId: 'wf_plans', brief: 'Plan team accounts' }, size: { parts: 4, areas: 3, unknowns: 'some', risk: 'low' } };
  const opts = { cardId: 'card_0000aaaa', attachments: [], timeZone: 'UTC', nowMs: 0 };
  const ok = await check(input, opts);
  assert.equal(ok.ok, true, `precondition: as shipped it plans: ${JSON.stringify(ok.errors)}`);
  await withLiveVersion('wf_plans', { live: GRAPH_DEFAULT_WORKFLOW }, async () => {
    const r = await check(input, opts);
    assert.equal(r.ok, false);
    assert.match(r.errors[0], /leaves no plan index \(plans\.json\), so nothing can be built from it\.$/);
  });
  await withLiveVersion('wf_plans', { draft: GRAPH_DEFAULT_WORKFLOW }, async () => {
    const r = await check(input, opts);
    assert.equal(r.ok, true, `a draft mid-edit does not refuse: ${JSON.stringify(r.errors)}`);
  });
});
