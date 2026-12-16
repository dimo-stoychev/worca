// 05-1 (C6, README S12): the quiet line. A notice with a lead draws the lead, a space, then the text; a quiet
// synthetic notice stays hidden. One makePanel per row (no app.js boot).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePanel, openChat } from './helpers/ask-panel-harness.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const TID = 'ask_00000001';
const snapBody = (messages) => ({
  thread: { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} },
  messages, attachments: [], runLinks: [], inFlight: null,
});
const handlerFor = (snap) => (url) => {
  if (url.startsWith(`/api/ask/threads/${TID}`)) return { ok: true, status: 200, json: async () => snap };
  if (url.startsWith('/api/ask/threads')) return { ok: true, status: 200, json: async () => ({ threads: [{ id: TID, title: 'T', updatedAt: 't', createdAt: 't', totals: {}, runLinks: 0, inFlight: false }] }) };
  return { ok: true, status: 200, json: async () => ({}) };
};
const row = (id, seq, role, text, blocks) => ({ id, threadId: TID, seq, role, text, blocks, status: role === 'assistant' ? 'done' : null, reason: null,
  model: null, effort: null, usage: null, costUsd: null, durationMs: null, createdAt: 't' });

test('a notice with a lead draws the lead then the text; a quiet synthetic one stays hidden', async () => {
  const snap = snapBody([
    row('askm_00000001', 1, 'system', 'You answered: Write the tests first? Yes', [{ kind: 'notice', lead: 'You answered', text: 'Write the tests first? Yes' }]),
    row('askm_00000002', 2, 'user', 'The person pressed the widget button "Fix it". Its proposal card follows.',
      [{ kind: 'notice', synthetic: true, lead: 'You pressed', text: 'Fix it' }]),
    row('askm_00000003', 3, 'user', 'event', [{ kind: 'notice', synthetic: true, quiet: true, lead: 'You pressed', text: 'Hidden' }]),
    row('askm_00000004', 4, 'system', 'Run started', [{ kind: 'notice', text: 'Run started' }]),
  ]);
  const ctx = makePanel({ fetchHandler: handlerFor(snap) });
  await openChat(ctx, TID);
  const notices = [...ctx.doc.querySelectorAll('.ask-notice')];
  const answered = notices.find((n) => n.textContent.includes('Write the tests'));
  assert.ok(answered, 'the system row draws its notice');
  const [lead, gap, text] = answered.childNodes;
  assert.equal(lead.className, 'ask-notice-lead');
  assert.equal(lead.textContent, 'You answered');
  assert.equal(gap.nodeType, 3, 'a space text node: .ask-notice is not flex');
  assert.equal(gap.textContent, ' ');
  assert.equal(text.className, 'ask-notice-text');
  assert.equal(text.textContent, 'Write the tests first? Yes');
  assert.equal(answered.textContent, 'You answered Write the tests first? Yes');
  const pressed = notices.find((n) => n.textContent.includes('Fix it'));
  assert.equal(pressed.querySelector('.ask-notice-lead').textContent, 'You pressed');
  // A quiet synthetic notice is not drawn, and its row is hidden.
  assert.equal(notices.some((n) => n.textContent.includes('Hidden')), false);
  const quietRow = [...ctx.doc.querySelectorAll('.ask-msg-user')].find((r) => !r.querySelector('.ask-notice'));
  assert.ok(quietRow && quietRow.hidden, 'the quiet row is hidden');
  // A notice with no lead keeps today's one span.
  const plain = notices.find((n) => n.textContent === 'Run started');
  assert.equal(plain.querySelector('.ask-notice-lead'), null);
  assert.equal(plain.children.length, 1);
});

test('the lead\'s look: a 12px gap, the text after it in --ink-2 (beside .ask-notice)', () => {
  const css = readStyleCss();
  assert.ok(css.includes('.ask-notice-lead{margin-right:12px;}'));
  assert.ok(css.includes('.ask-notice-lead + .ask-notice-text{color:var(--ink-2);}'));
});
