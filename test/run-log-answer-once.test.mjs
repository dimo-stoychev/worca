// test/run-log-answer-once.test.mjs
// A step's answer is logged once: the result event's text is skipped when it only repeats the turn's own messages
// (Claude Code: the last message; Codex / Gemini / Goose / Copilot / Cursor: joined with '\n'; OpenCode: a blank line).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOrchestrator } from '../src/core/orchestrator.mjs';

// As the orchestrator sets them: a v2 row's step key is its execution id.
const X1 = { executionId: 'x:n_impl:1', stepKey: 'x:n_impl:1' };
const X2 = { executionId: 'x:n_rev:1', stepKey: 'x:n_rev:1' };
const text = (t, extra = {}) => ({ type: 'text', text: t, parentId: null, from: 'assistant', blocks: [t], ...extra });
const result = (t, extra = {}) => ({ type: 'result', text: t, isError: false, costUsd: 0, ...extra });

/** The info rows the agent's own source logged, for [role, event, attr] tuples through ONE orchestrator. A tuple
 *  whose role is a function runs it on the orchestrator instead (a step ending with no result). */
function answers(events) {
  const orch = createOrchestrator({ projectDir: '/tmp/proj', claude: { mock: true } });
  const logs = [];
  orch.on('log', (l) => logs.push(l));
  for (const [role, evt, attr] of events) {
    if (typeof role === 'function') role(orch);
    else orch._onAgentEvent(role, evt, attr);
  }
  return logs.filter((l) => l.level === 'info' && !String(l.source).startsWith('orchestrator')).map((l) => [l.source, l.text]);
}

test('Claude Code: the result repeats the last message, so the answer is one row (real stream-json frames)', () => {
  const rows = answers([
    ['implementer', { type: 'assistant', raw: { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '980' }] } } }, X1],
    ['implementer', { type: 'result', raw: { type: 'result', subtype: 'success', is_error: false, result: '980', total_cost_usd: 0 } }, X1],
  ]);
  assert.deepEqual(rows, [['implementer', '980']]);
});

test('joined results (Codex and others with \\n, OpenCode with a blank line) repeat the messages: no extra row', () => {
  for (const joined of ['first part\nsecond part', 'first part\n\nsecond part', '  first part \n second part  ']) {
    const rows = answers([
      ['implementer', text('first part'), X1],
      ['implementer', text('second part'), X1],
      ['implementer', result(joined), X1],
    ]);
    assert.deepEqual(rows, [['implementer', 'first part'], ['implementer', 'second part']], JSON.stringify(joined));
  }
});

test('a result with text no message showed is logged: a different answer, or no message at all', () => {
  assert.deepEqual(answers([['implementer', text('working on it'), X1], ['implementer', result('Done: 3 files changed'), X1]]),
    [['implementer', 'working on it'], ['implementer', 'Done: 3 files changed']]);
  assert.deepEqual(answers([['implementer', result('980'), X1]]), [['implementer', '980']]);
});

test('a sub-agent\'s text is not the step\'s answer: the main result is still logged', () => {
  const rows = answers([
    ['implementer', text('980', { parentId: 'toolu_sub' }), X1],
    ['implementer', result('980'), X1],
  ]);
  assert.equal(rows.filter(([, t]) => t === '980').length, 2);
  assert.equal(rows.at(-1)[0], 'implementer');
});

test('per step execution and per turn: another step, or a resumed turn, is judged on its own messages', () => {
  const rows = answers([
    ['implementer', text('980'), X1],
    ['reviewer', result('980'), X2],            // another execution: its own result, logged
    ['implementer', result('980'), X1],         // repeats X1's message: skipped
    ['implementer', text('again'), X1],         // a resumed turn of X1
    ['implementer', result('980'), X1],         // the earlier turn's text no longer counts: logged
  ]);
  assert.deepEqual(rows, [['implementer', '980'], ['reviewer', '980'], ['implementer', 'again'], ['implementer', '980']]);
});

test('a session member\'s result (sessionBooked) is judged the same way', () => {
  assert.deepEqual(answers([
    ['implementer', text('980'), X1],
    ['implementer', result('980', { sessionBooked: true }), X1],
  ]), [['implementer', '980']]);
  assert.deepEqual(answers([
    ['implementer', text('working on it'), X1],
    ['implementer', result('Done', { sessionBooked: true }), X1],
  ]), [['implementer', 'working on it'], ['implementer', 'Done']]);
});

test('a step that ends with no result (paused, stopped, failed, retried) leaves no answer behind', () => {
  let left;
  const rows = answers([
    ['implementer', text('980'), X1],
    [(o) => { o._closeOpenTurns(X1.stepKey); left = o._answerTexts?.has(X1.executionId); }],
    ['implementer', result('980'), X1],       // the next turn's result: nothing of the ended turn counts, so it is logged
  ]);
  assert.equal(left, false);
  assert.deepEqual(rows, [['implementer', '980'], ['implementer', '980']]);
});
