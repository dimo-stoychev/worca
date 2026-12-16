// test/run-replies.test.mjs — isSilentRunReply (plan 06 C14, D17): a woken reply with no text and no card is not drawn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSilentRunReply } from '../src/shared/run-replies.mjs';

const wokeRow = { id: 'askm_00000001', role: 'user', text: '[worca event] run 3f9a1c2e "Plan" ended: done.',
  blocks: [{ kind: 'notice', synthetic: true, quiet: true, event: 'run', text: 'Run "Plan" finished' }] };
const reply = (over = {}) => ({ id: 'askm_00000002', role: 'assistant', text: '', status: 'done', blocks: [], ...over });

test('isSilentRunReply: done and empty after a run-event row yes; with text, with a card, after a person\'s row, or still streaming no', () => {
  assert.equal(isSilentRunReply(reply(), wokeRow), true, 'done, no text, after a woken row');
  assert.equal(isSilentRunReply(reply({ text: '  \n ' }), wokeRow), true, 'whitespace is no text');
  assert.equal(isSilentRunReply(reply({ blocks: [{ kind: 'tool', name: 'get_run' }] }), wokeRow), true, 'a tool call alone draws nothing');
  assert.equal(isSilentRunReply(reply({ text: 'The run asks which plans to write.' }), wokeRow), false, 'with text');
  assert.equal(isSilentRunReply(reply({ blocks: [{ kind: 'card', id: 'card_00000001', state: 'proposed', card: {} }] }), wokeRow), false, 'with a card');
  assert.equal(isSilentRunReply(reply(), { id: 'u', role: 'user', text: 'hi', blocks: [] }), false, 'after a person\'s row');
  assert.equal(isSilentRunReply(reply(), { ...wokeRow, blocks: [{ kind: 'notice', synthetic: true, quiet: true, text: 'Switched' }] }), false,
    'after another event\'s row (no event run)');
  assert.equal(isSilentRunReply(reply({ status: 'streaming' }), wokeRow), false, 'still streaming');
  assert.equal(isSilentRunReply(reply({ status: 'error' }), wokeRow), false, 'an error says so');
  assert.equal(isSilentRunReply(reply(), null), false, 'no row before it');
  assert.equal(isSilentRunReply(null, wokeRow), false);
  assert.equal(isSilentRunReply(wokeRow, wokeRow), false, 'a user row is never a reply');
});
