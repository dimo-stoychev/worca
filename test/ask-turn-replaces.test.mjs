// 05-1 (C3): a proposal with `replaces` supersedes the chat's own open card — in the store, the live reply or an
// out-of-turn ask-message, and the old card's parked comment ids. AskTurn over the REAL store (temp home).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTurn } from '../src/core/ask/turn.mjs';
import { createThread, appendMessage, getMessage, updateCardBlock } from '../src/core/ask/store.mjs';

useTempHome(after);

const RESULT = () => ({
  type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01,
  usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: {}, duration_ms: 5, num_turns: 1, session_id: 'sess-r', permission_denials: [],
});
const push = (onEvent, raw) => onEvent({ type: raw.type, raw });
const toolCall = (onEvent, n, input, result) => {
  push(onEvent, { type: 'assistant', parent_tool_use_id: null, message: { id: `msg_${n}`, content: [{ type: 'tool_use', id: `toolu_${n}`, name: 'mcp__worca__propose_run', input }] } });
  push(onEvent, { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content: result }] }, tool_use_result: result });
};
/** A reply that calls propose_run once per input, letting each proposal's hook finish before the next call. */
const proposeAll = (inputs, result = '{"ok":true}') => async (opts) => {
  for (const [i, input] of inputs.entries()) {
    toolCall(opts.onEvent, i + 1, input, result);
    await new Promise((r) => setImmediate(r));
  }
  push(opts.onEvent, RESULT());
  return { text: '', exitCode: 0 };
};
const runCard = (id, state = 'proposed', over = {}) => ({ kind: 'card', id, state, card: { target: 'project', projectKey: 'demo-00000001', brief: 'old', title: 'Old' }, ...over });

/** A chat whose EARLIER reply holds `blocks`; then the user row and the streaming reply of this turn. */
function seed(blocks = []) {
  const thread = createThread();
  const earlier = appendMessage(thread.id, { role: 'assistant', text: 'here', blocks, status: 'done' });
  const user = appendMessage(thread.id, { role: 'user', text: 'make it smaller' });
  const asst = appendMessage(thread.id, { role: 'assistant', text: '', status: 'streaming' });
  return { thread, earlier, user, asst };
}

function makeTurn(s, deps = {}) {
  const outOfTurn = [];
  const cleared = [];
  const turn = createAskTurn({
    threadId: s.thread.id, assistantMessageId: s.asst.id, userMessageId: s.user.id,
    prompt: 'P', systemPrompt: 'SYS', restoredPrompt: 'R', model: 'claude-opus-5-5', effort: 'high',
    resumeSessionId: null, firstTurn: false, firstText: 'make it smaller', deterministicTitle: null, mock: null, attachmentNames: {},
    pinnedScope: { projectKey: 'demo-00000001' },
    deps: {
      onFrame: () => {},
      onOutOfTurn: (f) => outOfTurn.push(f),
      generateTitle: async () => '',
      failedBecauseSignedOut: async () => false,
      claudeAuthState: async () => 'unknown',
      validateProposal: async (input) => ({ ok: true, card: { target: 'project', projectKey: input.projectKey, brief: input.brief, title: input.brief } }),
      clearPendingCardComments: (id) => { cleared.push(id); return 1; },
      ...deps,
    },
  });
  return { turn, outOfTurn, cleared };
}
const cardsOf = (messageId) => getMessage(messageId).blocks.filter((b) => b.kind === 'card');

test('a proposal with replaces supersedes an open card of an earlier reply: the store, an ask-message out of turn, the comment ids cleared', async () => {
  for (const state of ['proposed', 'dismissed']) {
    const s = seed([runCard('card_0000beef', state)]);
    const { turn, outOfTurn, cleared } = makeTurn(s, { runClaudeImpl: proposeAll([{ brief: 'smaller', replaces: 'card_0000beef' }]) });
    await turn.run();
    const [fresh] = cardsOf(s.asst.id);
    assert.equal(fresh.state, 'proposed');
    assert.match(fresh.id, /^card_[0-9a-f]{8}$/);
    const [old] = cardsOf(s.earlier.id);
    assert.equal(old.state, 'superseded', state);
    assert.equal(old.supersededBy, fresh.id);
    const frames = outOfTurn.filter((f) => f.type === 'ask-message');
    assert.equal(frames.length, 1);
    assert.equal(frames[0].message.id, s.earlier.id, 'the message re-read after the write');
    assert.equal(frames[0].message.blocks.find((b) => b.id === 'card_0000beef').state, 'superseded');
    assert.deepEqual(cleared, ['card_0000beef']);
  }
});

test('a card of this reply is updated in the reducer', async () => {
  const s = seed();
  let first = null;
  const { turn, outOfTurn, cleared } = makeTurn(s, {
    runClaudeImpl: async (opts) => {
      toolCall(opts.onEvent, 1, { brief: 'big' }, '{"ok":true}');
      await new Promise((r) => setImmediate(r));
      first = cardsOf(s.asst.id)[0].id;
      toolCall(opts.onEvent, 2, { brief: 'smaller', replaces: first }, '{"ok":true}');
      await new Promise((r) => setImmediate(r));
      push(opts.onEvent, RESULT());
      return { text: '', exitCode: 0 };
    },
  });
  await turn.run();
  const cards = cardsOf(s.asst.id);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards.map((c) => c.state), ['superseded', 'proposed']);
  assert.equal(cards[0].id, first);
  assert.equal(cards[0].supersededBy, cards[1].id);
  assert.equal(outOfTurn.filter((f) => f.type === 'ask-message').length, 0, 'the live reply carries it');
  assert.deepEqual(cleared, [first]);
});

test('a refused replaces adds no card and flips nothing', async () => {
  for (const [result, notice] of [['{"ok":true}', true], ['{"ok":false,"errors":["replaces: card_0000beef is started; propose without replaces"]}', false]]) {
    const s = seed([runCard('card_0000beef', 'started', { runId: 'run-1' })]);
    let validated = false;
    const { turn, outOfTurn, cleared } = makeTurn(s, {
      validateProposal: async () => { validated = true; return { ok: true, card: {} }; },
      runClaudeImpl: proposeAll([{ brief: 'smaller', replaces: 'card_0000beef' }], result),
    });
    await turn.run();
    const blocks = getMessage(s.asst.id).blocks;
    assert.equal(blocks.filter((b) => b.kind === 'card').length, 0);
    const notices = blocks.filter((b) => b.kind === 'notice').map((b) => b.text);
    assert.deepEqual(notices, notice ? ['Proposal rejected: replaces: card_0000beef is started; propose without replaces'] : [],
      'a notice only when the MCP child did not refuse');
    assert.equal(validated, false);
    assert.equal(cardsOf(s.earlier.id)[0].state, 'started');
    assert.equal('supersededBy' in cardsOf(s.earlier.id)[0], false);
    assert.deepEqual([outOfTurn.filter((f) => f.type === 'ask-message').length, cleared.length], [0, 0]);
  }
});

test('a card started meanwhile is not superseded', async () => {
  const s = seed([runCard('card_0000beef')]);
  const { turn, outOfTurn, cleared } = makeTurn(s, {
    // The person presses Start on the old card while the new one is checked.
    validateProposal: async (input) => {
      updateCardBlock(s.thread.id, 'card_0000beef', { state: 'started', runId: 'run-2' });
      return { ok: true, card: { target: 'project', projectKey: input.projectKey, brief: input.brief } };
    },
    runClaudeImpl: proposeAll([{ brief: 'smaller', replaces: 'card_0000beef' }]),
  });
  await turn.run();
  assert.equal(cardsOf(s.asst.id).length, 1, 'the new card still lands');
  const [old] = cardsOf(s.earlier.id);
  assert.equal(old.state, 'started');
  assert.equal('supersededBy' in old, false);
  assert.deepEqual([outOfTurn.filter((f) => f.type === 'ask-message').length, cleared.length], [0, 0]);
});

test('the turn checks through createProposalChecker: its reader reaches the validator as owner, its scope and time zone too', async () => {
  for (const reader of ['eve', null]) {
    const s = seed();
    let opts = null;
    let input = null;
    const { turn } = makeTurn(s, {
      validateProposal: async (i, o) => { input = i; opts = o; return { ok: true, card: { target: 'project', projectKey: i.projectKey } }; },
      runClaudeImpl: proposeAll([{ brief: 'x' }]),
    });
    turn.reader = reader;
    await turn.run();
    assert.equal(input.projectKey, 'demo-00000001', 'the pinned scope fills the target');
    assert.equal(opts.timeZone, turn.timeZone);
    if (reader) assert.equal(opts.owner, 'eve');
    else assert.equal('owner' in opts, false);
  }
});

test('a Stop while the revised proposal is checked leaves the old card open: no supersede, no comment ids cleared', async () => {
  const s = seed([runCard('card_0000beef')]);
  let release = null;
  let asked = null;
  const askedP = new Promise((r) => { asked = r; });
  const { turn, outOfTurn, cleared } = makeTurn(s, {
    validateProposal: async (input) => {
      asked();
      await new Promise((r) => { release = r; });
      return { ok: true, card: { target: 'project', projectKey: input.projectKey, brief: input.brief } };
    },
    runClaudeImpl: async (opts) => {
      toolCall(opts.onEvent, 1, { brief: 'smaller', replaces: 'card_0000beef' }, '{"ok":true}');
      await askedP;
      turn.stop();
      const err = new Error('aborted'); err.name = 'AbortError';
      throw err;
    },
  });
  await turn.run();
  release();
  for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r));
  const [old] = cardsOf(s.earlier.id);
  assert.equal(old.state, 'proposed');
  assert.equal('supersededBy' in old, false);
  assert.equal(cardsOf(s.asst.id).length, 0);
  assert.deepEqual([outOfTurn.filter((f) => f.type === 'ask-message').length, cleared.length], [0, 0]);
});
