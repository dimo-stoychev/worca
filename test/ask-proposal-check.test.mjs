// checkThreadProposal (05-1, C1 and C3): a proposal's check with or without a chat turn. It writes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProposalChecker, PROPOSAL_TOOLS, replacesError } from '../src/core/ask/proposal-check.mjs';
import { scopeRefusalText } from '../src/core/ask/scope.mjs';

const TID = 'ask_0000aaaa';
const OLD = 'card_0000beef';
const cardBlock = (over = {}, card = {}) => ({ kind: 'card', id: OLD, state: 'proposed', card: { target: 'project', projectKey: 'demo-00000001', brief: 'x', ...card }, ...over });

/** A checker on fakes; `calls.validate` records each validator call as [input, opts]. */
function rig({ thread = { id: TID, context: { pinned: true, projectKey: 'demo-00000001', timeZone: 'Europe/Sofia' } }, cards = {}, members = {}, validate, ...over } = {}) {
  const calls = { validate: [], threads: [], minted: 0 };
  const checker = createProposalChecker({
    getThread: (id) => { calls.threads.push(id); return id === TID ? thread : null; },
    listAttachments: (id) => (id === TID ? [{ id: 'att_1', name: 'a.txt' }] : []),
    findCard: (id, cardId) => (id === TID && cards[cardId] ? { message: { id: 'askm_1', blocks: [cards[cardId]] }, block: cards[cardId] } : null),
    workspaceMemberKeys: async (id) => members[id] || [],
    // A map is the checker's own (both tools); a function is propose_run's validator.
    validate: validate && typeof validate === 'object' ? validate
      : { propose_run: validate || (async (input, opts) => { calls.validate.push([input, opts]); return { ok: true, card: { ...input } }; }) },
    scheduleDefaults: () => ({ ifMissed: 'skip' }),
    lookupTask: 'LOOKUP',
    newCardId: () => { calls.minted += 1; return 'card_1234abcd'; },
    now: () => 1700000000000,
    ...over,
  });
  return { check: checker.checkThreadProposal, calls };
}
const TURN = { scope: { projectKey: 'demo-00000001' }, gated: true, timeZone: 'America/New_York', claudeAuth: 'signed-in' };

test('PROPOSAL_TOOLS is propose_run and propose_run_sequence (05-5)', () => {
  assert.deepEqual(PROPOSAL_TOOLS, ['propose_run', 'propose_run_sequence']);
  assert.equal(Object.isFrozen(PROPOSAL_TOOLS), true);
});

test('the sequence tool: checked by its own validator, with the same scope steps and opts; the default map holds both', async () => {
  const seqCalls = [];
  const runCalls = [];
  const { check } = rig({ validate: {
    propose_run: async (input) => { runCalls.push(input); return { ok: true, card: { ...input } }; },
    propose_run_sequence: async (input, opts) => { seqCalls.push([input, opts]); return { ok: true, card: { type: 'run-sequence', ...input } }; },
  } });
  const plans = [{ title: 'A', brief: 'a' }, { title: 'B', brief: 'b' }];
  const r = await check({ threadId: TID, tool: 'propose_run_sequence', input: { plans }, turn: TURN });
  assert.deepEqual(r, { ok: true, card: { type: 'run-sequence', plans, projectKey: 'demo-00000001' }, cardId: 'card_1234abcd' });
  assert.equal(runCalls.length, 0);
  assert.equal(seqCalls[0][1].cardId, 'card_1234abcd');
  assert.equal(seqCalls[0][1].timeZone, 'America/New_York');
  const out = await check({ threadId: TID, tool: 'propose_run_sequence', input: { plans, projectKey: 'other-00000002' } });
  assert.equal(out.outOfScope, true);
  // The real default map: a sequence with one plan is refused by validateRunSequence's own words.
  const real = createProposalChecker({ getThread: () => ({ id: TID, context: { pinned: true, projectKey: 'demo-00000001' } }), listAttachments: () => [], scheduleDefaults: () => ({}) });
  assert.deepEqual(await real.checkThreadProposal({ threadId: TID, tool: 'propose_run_sequence', input: { plans: [plans[0]] }, turn: TURN }),
    { ok: false, errors: ['One plan is one run. Use propose_run with plan.'] });
});

test('replaces may name a run-sequence card of this chat; another typed card is not one of yours', () => {
  const seq = cardBlock({}, { type: 'run-sequence' });
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: seq }), null);
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: cardBlock({ state: 'started' }, { type: 'run-sequence' }) }), `replaces: ${OLD} is started; propose without replaces`);
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: cardBlock({}, { type: 'sequence-stop' }) }), `replaces: ${OLD} is not one of your proposals in this chat`);
});

test('an unknown tool is refused; a chat that is gone is refused', async () => {
  const { check, calls } = rig();
  assert.deepEqual(await check({ threadId: TID, tool: 'propose_workflow', input: {} }), { ok: false, errors: ['unknown proposal tool "propose_workflow"'] });
  assert.deepEqual(calls.threads, [], 'the tool is checked first');
  assert.deepEqual(await check({ threadId: 'ask_ffffffff', tool: 'propose_run', input: { brief: 'x' } }), { ok: false, errors: ['chat not found'] });
  assert.equal(calls.validate.length, 0);
});

test('a named project outside the stored scope is refused with scopeRefusalText and outOfScope', async () => {
  const { check, calls } = rig();
  const r = await check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'other-00000002', brief: 'x' } });
  assert.deepEqual(r, { ok: false, errors: [scopeRefusalText({ projectKey: 'demo-00000001' }, { projectKey: 'other-00000002' })], outOfScope: true });
  assert.equal(calls.validate.length, 0);
  // A workspace scope takes its members; a named member is in scope.
  const ws = rig({ thread: { id: TID, context: { pinned: true, workspaceId: 'wks-team-0000abcd' } }, members: { 'wks-team-0000abcd': ['a-00000001'] } });
  assert.equal((await ws.check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'a-00000001', brief: 'x' } })).ok, true);
  const out = await ws.check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'b-00000002', brief: 'x' } });
  assert.equal(out.outOfScope, true);
  // A member reader that throws counts no member.
  const broken = rig({ thread: { id: TID, context: { pinned: true, workspaceId: 'wks-team-0000abcd' } }, workspaceMemberKeys: async () => { throw new Error('gone'); } });
  assert.equal((await broken.check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'a-00000001', brief: 'x' } })).outOfScope, true);
});

test('no target takes the stored scope; a gated chat with none adds noProject: true', async () => {
  const { check, calls } = rig();
  await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } });
  assert.deepEqual(calls.validate[0][0], { brief: 'x', projectKey: 'demo-00000001' });
  const none = rig({ thread: { id: TID, context: { pinned: false } } });
  await none.check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } });
  assert.deepEqual(none.calls.validate[0][0], { brief: 'x', noProject: true });
  // A No-project chat refuses a named project (no turn: always gated); noProject: true is never gated.
  assert.equal((await none.check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'demo-00000001', brief: 'x' } })).outOfScope, true);
  await none.check({ threadId: TID, tool: 'propose_run', input: { noProject: true, brief: 'y' } });
  assert.deepEqual(none.calls.validate[1][0], { noProject: true, brief: 'y' });
});

test('turn values win: a turn with gated false checks with no gate', async () => {
  const { check, calls } = rig();
  const r = await check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'other-00000002', brief: 'x' }, turn: { ...TURN, gated: false, scope: null } });
  assert.equal(r.ok, true);
  await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' }, turn: { ...TURN, gated: false, scope: null } });
  assert.deepEqual(calls.validate[1][0], { brief: 'x' }, 'no gate, no scope: nothing is filled');
  // The turn's scope, not the stored one.
  const named = await check({ threadId: TID, tool: 'propose_run', input: { projectKey: 'demo-00000001', brief: 'x' }, turn: { ...TURN, scope: { projectKey: 'turn-00000003' } } });
  assert.deepEqual(named.errors, [scopeRefusalText({ projectKey: 'turn-00000003' }, { projectKey: 'demo-00000001' })]);
  await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' }, turn: TURN });
  const [, opts] = calls.validate.at(-1);
  assert.equal(opts.timeZone, 'America/New_York', 'the turn\'s time zone');
  assert.equal(opts.claudeAuth, 'signed-in', 'the turn\'s sign-in answer');
});

test('the attachments, the time zone of the thread and the viewer reach the validator', async () => {
  const { check, calls } = rig();
  const r = await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' }, viewer: 'eve' });
  assert.equal(r.ok, true);
  const [, opts] = calls.validate[0];
  assert.deepEqual(opts, { cardId: 'card_1234abcd', attachments: [{ id: 'att_1', name: 'a.txt' }], timeZone: 'Europe/Sofia', nowMs: 1700000000000,
    scheduleDefaults: { ifMissed: 'skip' }, lookupTask: 'LOOKUP', owner: 'eve' });
  // No viewer, no owner key; no turn, no claudeAuth key.
  await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } });
  assert.equal('owner' in calls.validate[1][1], false);
  assert.equal('claudeAuth' in calls.validate[1][1], false);
});

test('today\'s fallbacks: a throwing ledger gives [], throwing schedule defaults {}; only a validator throw is a refusal', async () => {
  const { check, calls } = rig({ listAttachments: () => { throw new Error('db gone'); }, scheduleDefaults: () => { throw new Error('bad settings'); } });
  assert.equal((await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } })).ok, true);
  assert.deepEqual(calls.validate[0][1].attachments, []);
  assert.deepEqual(calls.validate[0][1].scheduleDefaults, {});
  const thrown = rig({ validate: async () => { throw new Error('validator blew up'); } });
  assert.deepEqual(await thrown.check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } }), { ok: false, errors: ['validator blew up'] });
  const refused = rig({ validate: async () => ({ ok: false, errors: ['brief is required'] }) });
  assert.deepEqual(await refused.check({ threadId: TID, tool: 'propose_run', input: {} }), { ok: false, errors: ['brief is required'] });
});

test('a cardId is minted when none is given and returned', async () => {
  const { check, calls } = rig({ validate: async (input, opts) => ({ ok: true, card: { id: opts.cardId }, notes: ['n'] }) });
  assert.deepEqual(await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } }), { ok: true, card: { id: 'card_1234abcd' }, cardId: 'card_1234abcd', notes: ['n'] });
  assert.equal(calls.minted, 1);
  const given = await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' }, cardId: 'card_99990000' });
  assert.equal(given.cardId, 'card_99990000');
  assert.equal(calls.minted, 1, 'a given id is kept');
  assert.equal('notes' in (await rig().check({ threadId: TID, tool: 'propose_run', input: { brief: 'x' } })), false);
});

test('replaces: the four errors of C3, word for word; a valid one names a proposed or dismissed card of this chat', async () => {
  const cards = {
    [OLD]: cardBlock(),
    card_0000d15d: cardBlock({ id: 'card_0000d15d', state: 'dismissed' }),
    card_00057a27: cardBlock({ id: 'card_00057a27', state: 'started', runId: 'r1' }),
    card_000000f1: cardBlock({ id: 'card_000000f1', state: 'superseded', supersededBy: OLD }),
    card_0000ab1e: cardBlock({ id: 'card_0000ab1e' }, { type: 'metrics' }),
    card_0005a9e0: cardBlock({ id: 'card_0005a9e0' }, { shape: { slices: 'auto' } }),
    card_00009d9e: cardBlock({ id: 'card_00009d9e' }, { nudge: { size: 'large' } }),
  };
  const { check, calls } = rig({ cards });
  const run = (replaces, turn = TURN) => check({ threadId: TID, tool: 'propose_run', input: { brief: 'x', replaces }, turn });
  assert.deepEqual(await run(OLD, null), { ok: false, errors: ["replaces is only for the chat's own proposals"] });
  for (const bad of ['card_123', 'CARD_0000BEEF', 42, ' card_0000beef']) {
    assert.deepEqual(await run(bad), { ok: false, errors: ['replaces must be the id of a proposal card in this chat (card_…)'] }, String(bad));
  }
  for (const id of ['card_0000f00d', 'card_0000ab1e', 'card_0005a9e0', 'card_00009d9e']) {
    assert.deepEqual(await run(id), { ok: false, errors: [`replaces: ${id} is not one of your proposals in this chat`] }, id);
  }
  assert.deepEqual(await run('card_00057a27'), { ok: false, errors: ['replaces: card_00057a27 is started; propose without replaces'] });
  assert.deepEqual(await run('card_000000f1'), { ok: false, errors: ['replaces: card_000000f1 is superseded; propose without replaces'] });
  assert.equal(calls.validate.length, 0, 'a refused replaces never reaches the validator');
  assert.equal((await run(OLD)).ok, true);
  assert.equal((await run('card_0000d15d')).ok, true);
  // Absent (or null / empty) is no replaces at all, with or without a turn.
  assert.equal((await run(undefined, null)).ok, true);
  assert.equal((await run(null, null)).ok, true);
});

test('a button\'s proposal (turn: null) with replaces is refused: replaces is only for the chat\'s own proposals', async () => {
  const { check, calls } = rig({ cards: { [OLD]: cardBlock() } });
  assert.deepEqual(await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x', replaces: OLD } }),
    { ok: false, errors: ["replaces is only for the chat's own proposals"] });
  assert.equal(calls.validate.length, 0);
});

test('a card with from cannot be replaced', async () => {
  const from = cardBlock({ from: { widget: 'w1', button: 'b1' } });
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: from }), `replaces: ${OLD} is not one of your proposals in this chat`);
  const { check } = rig({ cards: { [OLD]: from } });
  assert.deepEqual((await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x', replaces: OLD }, turn: TURN })).errors,
    [`replaces: ${OLD} is not one of your proposals in this chat`]);
  // The pure check: no replaces is no error; a missing card is not one of yours.
  assert.equal(replacesError({ brief: 'x' }, null), null);
  assert.equal(replacesError({ replaces: OLD }, null), `replaces: ${OLD} is not one of your proposals in this chat`);
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: cardBlock() }), null);
});

test('chat flow C4: a card Worca is starting is not replaced (a cleared starting is null and replaces as before)', async () => {
  const starting = cardBlock({ starting: true });
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: starting }), `replaces: ${OLD} is starting; propose without replaces`);
  const seqStarting = cardBlock({ starting: true }, { type: 'run-sequence' });
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: seqStarting }), `replaces: ${OLD} is starting; propose without replaces`);
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: cardBlock({ starting: null }) }), null);
  assert.equal(replacesError({ replaces: OLD }, { message: {}, block: cardBlock({ state: 'dismissed', starting: null }) }), null);
  const { check } = rig({ cards: { [OLD]: starting } });
  assert.deepEqual((await check({ threadId: TID, tool: 'propose_run', input: { brief: 'x', replaces: OLD }, turn: TURN })).errors,
    [`replaces: ${OLD} is starting; propose without replaces`]);
});
