// test/ask-turn-run-event.test.mjs — plan 06 C11 and C13 in AskTurn: a turn a run event woke (`turnOrigin: 'run-event'`)
// runs under capped limits with the chat's own built-in tools and only the worca grant, and the parent never applies
// the four actions it refuses (RUN_EVENT_PARENT_REFUSED), whatever the tool child answered.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTurn } from '../src/core/ask/turn.mjs';
import { createThread, appendMessage, getMessage } from '../src/core/ask/store.mjs';
import { ASK_BUILTIN_TOOLS, ASK_MCP_GRANTS } from '../src/core/ask/spawn.mjs';
import { RUN_EVENT_LIMITS, RUN_EVENT_NOT_APPLIED, RUN_EVENT_PARENT_REFUSED } from '../src/core/ask/run-events.mjs';

useTempHome(after);

const RESULT = (over = {}) => ({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.05,
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  modelUsage: {}, duration_ms: 40, num_turns: 1, session_id: 'sess-1', permission_denials: [], ...over });
const push = (onEvent, raw) => onEvent({ type: raw.type, raw });
const callTool = (onEvent, n, name, input, content) => {
  push(onEvent, { type: 'assistant', parent_tool_use_id: null, message: { id: `msg_${n}`, content: [{ type: 'tool_use', id: `toolu_${n}`, name, input }] } });
  push(onEvent, { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: `toolu_${n}`, content }] } });
};

/** One Claude turn whose model makes `calls` ([name, input, result] on the main stream); returns the spawn's options and
 *  the reply's card and notice blocks as stored. */
async function runWith({ deps = {}, calls = [], ...over } = {}) {
  const thread = createThread();
  const user = appendMessage(thread.id, { role: 'user', text: 'hello there' });
  const asst = appendMessage(thread.id, { role: 'assistant', text: '', status: 'streaming' });
  let spawn = null;
  const turn = createAskTurn({
    threadId: thread.id, assistantMessageId: asst.id, userMessageId: user.id,
    prompt: 'P', systemPrompt: 'SYS', restoredPrompt: 'R', model: 'claude-opus-5-5', effort: 'high',
    resumeSessionId: null, firstTurn: false, firstText: 'hello there', deterministicTitle: null, mock: null, attachmentNames: {},
    ...over,
    deps: {
      onFrame: () => {}, onOutOfTurn: () => {}, generateTitle: async () => '', failedBecauseSignedOut: async () => false,
      askLimits: () => ({ maxTurns: 400, maxBudgetUsd: null }),
      ...deps,
      runClaudeImpl: async (opts) => {
        spawn = opts;
        calls.forEach((c, i) => callTool(opts.onEvent, i + 1, ...c));
        for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
        push(opts.onEvent, RESULT());
        return { text: '', exitCode: 0 };
      },
    },
  });
  await turn.run();
  return { spawn, blocks: (getMessage(asst.id).blocks || []).filter((b) => b.kind === 'card' || b.kind === 'notice') };
}

const asked = (kind) => JSON.stringify({ ok: true, requested: { kind, runId: 'aaaa0001' } });
const WOKEN = { turnOrigin: 'run-event', limitsCap: RUN_EVENT_LIMITS };

test('a run-event turn spawns with maxTurns 12 and maxBudgetUsd 0.5', async () => {
  const { spawn } = await runWith(WOKEN);
  assert.equal(spawn.maxTurns, 12);
  assert.equal(spawn.maxBudgetUsd, 0.5);
  const low = await runWith({ ...WOKEN, deps: { askLimits: () => ({ maxTurns: 5, maxBudgetUsd: 0.2 }) } });
  assert.deepEqual([low.spawn.maxTurns, low.spawn.maxBudgetUsd], [5, 0.2], 'a lower setting stays');
  const person = await runWith({ turnOrigin: 'person' });
  assert.deepEqual([person.spawn.maxTurns, person.spawn.maxBudgetUsd], [400, null], 'no cap: the chat\'s own limits, as today');
});

test('a run-event turn\'s spawn holds Task, Read, Grep and Glob, and only the worca grant', async () => {
  const { spawn } = await runWith(WOKEN);
  assert.deepEqual(spawn.allowedTools, [...ASK_BUILTIN_TOOLS]);
  assert.deepEqual(spawn.allowedTools, ['Task', 'Read', 'Grep', 'Glob']);
  assert.deepEqual(spawn.mcpServerGrants, [...ASK_MCP_GRANTS]);
  assert.deepEqual(spawn.mcpServerGrants, ['mcp__worca']);
});

test('a run-event turn: pause_run\'s ok result is not applied, and the reply says Not applied: a reply to a run event does not act. Ask again in this chat.', async () => {
  assert.equal(RUN_EVENT_NOT_APPLIED, 'Not applied: a reply to a run event does not act. Ask again in this chat.');
  const seen = [];
  const { blocks } = await runWith({ ...WOKEN, deps: { chatAction: async (req) => { seen.push(req); return { ok: true, block: { state: 'applied', card: { type: 'receipt' } } }; } },
    calls: [['mcp__worca__pause_run', { runId: 'aaaa0001' }, asked('pause')]] });
  assert.deepEqual(seen, [], 'never applied');
  assert.deepEqual(blocks.map((b) => [b.kind, b.text]), [['notice', RUN_EVENT_NOT_APPLIED]]);
  for (const name of RUN_EVENT_PARENT_REFUSED) {
    const r = await runWith({ ...WOKEN, deps: { chatAction: async (req) => { seen.push(req); return { ok: true, block: { state: 'applied', card: { type: 'receipt' } } }; } },
      calls: [[`mcp__worca__${name}`, { runId: 'aaaa0001' }, asked(name)]] });
    assert.deepEqual(r.blocks.map((b) => [b.kind, b.text]), [['notice', RUN_EVENT_NOT_APPLIED]], name);
  }
  assert.deepEqual(seen, [], 'none of the four reached chatAction');
  const stop = await runWith({ ...WOKEN, deps: { chatAction: async (req) => { seen.push(req); return { ok: true, block: { state: 'proposed', card: { type: 'run-stop' } } }; } },
    calls: [['mcp__worca__propose_stop_run', { runId: 'aaaa0001' }, asked('stop')]] });
  assert.deepEqual(stop.blocks.map((b) => [b.kind, b.state]), [['card', 'proposed']], 'a card the turn proposes still lands');
});

test('a person\'s turn applies pause_run as today', async () => {
  const seen = [];
  const { blocks } = await runWith({ turnOrigin: 'person', deps: { chatAction: async (req) => { seen.push(req); return { ok: true, block: { state: 'applied', card: { type: 'receipt' } } }; } },
    calls: [['mcp__worca__pause_run', { runId: 'aaaa0001' }, asked('pause')]] });
  assert.deepEqual(seen, [{ kind: 'pause', runId: 'aaaa0001' }]);
  assert.deepEqual(blocks.map((b) => [b.kind, b.state]), [['card', 'applied']]);
  const event = await runWith({ turnOrigin: 'event', deps: { chatAction: async (req) => { seen.push(req); return { ok: true, block: { state: 'applied', card: { type: 'receipt' } } }; } },
    calls: [['mcp__worca__pause_run', { runId: 'aaaa0001' }, asked('pause')]] });
  assert.equal(seen.length, 2, 'an event turn applies it too');
  assert.deepEqual(event.blocks.map((b) => [b.kind, b.state]), [['card', 'applied']]);
});

test('a locked-down engine: the watchdog stops a woken turn at 12 steps; the $0.50 cap holds only where worca has a price', async () => {
  const waitAbort = (signal) => new Promise((r) => { if (signal.aborted) return r(); signal.addEventListener('abort', r, { once: true }); });
  const abortErr = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const codexTurn = async (rates, runClaudeImpl) => {
    const thread = createThread();
    const user = appendMessage(thread.id, { role: 'user', text: 'q' });
    const asst = appendMessage(thread.id, { role: 'assistant', text: '', status: 'streaming' });
    const frames = [];
    const turn = createAskTurn({ threadId: thread.id, assistantMessageId: asst.id, userMessageId: user.id, prompt: 'P', systemPrompt: 'S',
      restoredPrompt: 'R', model: 'gpt-5.5', effort: 'low', engine: 'codex', ...WOKEN,
      deps: { onFrame: (f) => frames.push(f), generateTitle: async () => '', codexPreflight: async () => ({}), memoryMount: async () => null,
        codexLockdown: () => ['--disable', 'shell_tool'], codexAskSupport: async () => ({}), chatModelRates: () => rates,
        askLimits: () => ({ maxTurns: 400, maxBudgetUsd: null }), runClaudeImpl } });
    await turn.run();
    return { done: frames.find((f) => f.type === 'ask-done'), blocks: getMessage(asst.id).blocks || [] };
  };
  const steps = await codexTurn(null, async (o) => {
    o.onEvent({ type: 'session', sessionId: 'codex:t', init: true });
    for (let i = 0; i < 13; i++) o.onEvent({ type: 'tool', parentId: null, calls: [{ name: 'mcp__worca__list_runs', input: {}, toolUseId: `t${i}` }] });
    await waitAbort(o.signal); throw abortErr();
  });
  assert.equal(steps.done.reason, 'max_turns');
  assert.ok(steps.blocks.some((b) => b.text === 'Stopped: reached the 12-turn limit (Settings → Chat)'));
  const spend = async (rates) => codexTurn(rates, async (o) => {
    o.onEvent({ type: 'session', sessionId: 'codex:t', init: true });
    o.onEvent({ type: 'result', subtype: 'success', isError: false, text: 'ok', usage: { input_tokens: 10, output_tokens: 1 }, costUsd: 0.6 });
    for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
    if (o.signal.aborted) throw abortErr();
    return { text: 'ok', exitCode: 0 };
  });
  const priced = await spend({ input: 1, output: 1, cacheRead: 0, cacheWrite: 0 });
  assert.equal(priced.done.reason, 'max_budget', 'a priced engine is capped at $0.5');
  assert.ok(priced.blocks.some((b) => b.text === 'Stopped: reached the $0.5 per-turn cap (Settings → Chat)'));
  const unpriced = await spend(null);
  assert.notEqual(unpriced.done.reason, 'max_budget', 'an engine with no price keeps its own (here: no) budget');
});
