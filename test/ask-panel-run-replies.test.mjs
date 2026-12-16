// test/ask-panel-run-replies.test.mjs — the chat's own reply to a run event (plan 06 C14, D17): a woken turn that
// answered with nothing is not drawn; a woken reply with text is drawn under its head line. Both on a stored chat and
// in place, when the live turn ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel } from './helpers/ask-panel-harness.mjs';

const TID = 'askt_0000run1';
const settle = async (ctx) => { for (let i = 0; i < 8; i++) await ctx.tick(); ctx.flush(); };

/** The woken turn's own row: a quiet synthetic notice (startRunEventTurn's `synthetic: { quiet: true, event: 'run' }`). */
const woken = (seq, text = 'Run "Plan" finished') => ({ id: `askm_u000000${seq}`, threadId: TID, seq, role: 'user', text: `[worca event] ${text}`,
  blocks: [{ kind: 'notice', synthetic: true, quiet: true, event: 'run', text }], status: null, createdAt: 't' });
const reply = (seq, text, over = {}) => ({ id: `askm_a000000${seq}`, threadId: TID, seq, role: 'assistant', text, blocks: [], status: 'done',
  model: 'm', createdAt: 't', ...over });
const person = (seq, text) => ({ id: `askm_u000000${seq}`, threadId: TID, seq, role: 'user', text, blocks: [], status: null, createdAt: 't' });

async function openThread(messages) {
  const snap = { thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
    messages, attachments: [], runLinks: [], inFlight: null };
  const ctx = makePanel({ fetchHandler: (url, opts) => (url === `/api/ask/threads/${TID}` && (opts.method || 'GET').toUpperCase() === 'GET'
    ? { ok: true, status: 200, json: async () => snap } : { ok: true, status: 200, json: async () => ({}) }) });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  await settle(ctx);
  return ctx;
}

test('a silent woken reply is not drawn; a woken reply with text is drawn with its head line', async () => {
  const ctx = await openThread([woken(1), reply(2, ''), woken(3, 'Run "Plan" asks a question'), reply(4, 'The plan needs your pick of the database.'),
    person(5, 'thanks'), reply(6, '')]);
  const assistants = [...ctx.doc.querySelectorAll('.ask-transcript .ask-msg-assistant')];
  assert.equal(assistants.length, 3, 'every row is built (the cost stays in the totals)');
  assert.equal(assistants[0].hidden, true, 'a done reply with no text after a woken row is left out');
  assert.equal(assistants[1].hidden, false, 'a woken reply with text is drawn');
  assert.match(assistants[1].textContent, /pick of the database/);
  assert.ok(assistants[1].querySelector('.ask-activity'), 'with its head line');
  assert.equal(assistants[2].hidden, false, 'an empty reply to a person\'s message is still drawn');
  const users = [...ctx.doc.querySelectorAll('.ask-transcript .ask-msg-user')];
  assert.equal(users[0].hidden, true, 'the woken row stays quiet');
  assert.equal(users[2].hidden, false, 'the person\'s row shows');
});

test('in place: a live woken turn that ends with no text leaves the column; one that ends with text stays', async () => {
  const ctx = await openThread([woken(1)]);
  ctx.panel.pushServerFrame({ type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't', threadId: TID, messageId: 'askm_a0000002', seq: 1 });
  ctx.flush();
  const live = ctx.doc.querySelector('.ask-transcript .ask-msg-assistant');
  assert.ok(live, 'the live reply is built');
  assert.equal(live.hidden, false, 'a streaming reply shows (its orb)');
  ctx.panel.pushServerFrame({ type: 'ask-done', text: '', blocks: [], usage: null, costUsd: 0.01, durationMs: 5, model: 'm', status: 'done', threadTotals: {},
    threadId: TID, messageId: 'askm_a0000002', seq: 2 });
  await settle(ctx);
  const done = ctx.doc.querySelector('.ask-transcript .ask-msg-assistant');
  assert.equal(done.hidden, true, 'the silent reply is no longer drawn');

  const ctx2 = await openThread([woken(1)]);
  ctx2.panel.pushServerFrame({ type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't', threadId: TID, messageId: 'askm_a0000002', seq: 1 });
  ctx2.flush();
  ctx2.panel.pushServerFrame({ type: 'ask-done', text: 'The run failed at Implement: the tests did not build.', blocks: [], usage: null, costUsd: 0.01,
    durationMs: 5, model: 'm', status: 'done', threadTotals: {}, threadId: TID, messageId: 'askm_a0000002', seq: 2 });
  await settle(ctx2);
  const said = ctx2.doc.querySelector('.ask-transcript .ask-msg-assistant');
  assert.equal(said.hidden, false);
  assert.match(said.textContent, /tests did not build/);
});

test('an update to a reply that later gets text shows it again', async () => {
  const ctx = await openThread([woken(1), reply(2, '')]);
  const el = ctx.doc.querySelector('.ask-transcript .ask-msg-assistant');
  assert.equal(el.hidden, true);
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: reply(2, '', { blocks: [{ kind: 'notice', text: 'x' }] }) });
  await settle(ctx);
  assert.equal(ctx.doc.querySelector('.ask-transcript .ask-msg-assistant').hidden, true, 'still no text, still not drawn');
  ctx.panel.pushServerFrame({ type: 'ask-message', threadId: TID, message: reply(2, 'Now it says something.') });
  await settle(ctx);
  assert.equal(ctx.doc.querySelector('.ask-transcript .ask-msg-assistant').hidden, false, 'a reply that gained text is drawn');
});
