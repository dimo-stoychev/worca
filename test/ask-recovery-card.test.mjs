// test/ask-recovery-card.test.mjs — the recovery question card (ui/public/ask/recovery-card.mjs), moved out of
// ui/public/shape/step-card.mjs (plan 08, slice 08-2): Retry beside one give-up button, the error and the network note.
// Cases cut from test/ui-shape-step-card.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { renderRecoveryCard, recoveryTitle } from '../ui/public/ask/recovery-card.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const flush = () => new Promise((r) => setTimeout(r, 0));
const recovery = (options) => ({ id: 'r1', kind: 'recovery', recovery: { cls: 'auth', message: 'token expired', options } });

test('recoveryTitle: the step label names what failed, else a plain title', () => {
  assert.equal(recoveryTitle('Build'), 'Build failed');
  assert.equal(recoveryTitle(''), 'A step failed');
  assert.equal(recoveryTitle(), 'A step failed');
});

function mount(render, pq, submit = async () => true) {
  const parent = doc.createElement('div');
  const panel = doc.createElement('div');
  panel.className = 'qpanel';
  parent.appendChild(panel);
  doc.body.appendChild(parent);
  const posts = [];
  const parentClicks = [];
  parent.addEventListener('click', () => parentClicks.push(1));
  render(panel, pq, { doc, title: 'Review needs a decision', chip: 'Gate', wireCopy: ' on A → B (w1)', tagLevel: (el, l) => { el.dataset.minLevel = l; },
    submit: (p) => { posts.push(p); return submit(p); } });
  return { panel, posts, parentClicks, $: (s) => panel.querySelector(s), $$: (s) => [...panel.querySelectorAll(s)] };
}

test('the recovery card shows Abort when the options name abort, else Pause — never both', async () => {
  const a = mount(renderRecoveryCard, recovery([{ id: 'retry' }, { id: 'abort' }]));
  assert.deepEqual(a.$$('.qpanel-foot button').map((b) => b.textContent), ['Abort', 'Retry']);
  assert.equal(a.$('.recovery-pause'), null);
  assert.match(a.$('.issue-detail').textContent, /token expired/);
  a.$('.recovery-abort').click();
  await flush();
  assert.deepEqual(a.posts, [{ decision: 'abort' }]);
  assert.equal(a.parentClicks.length, 0);

  const p = mount(renderRecoveryCard, recovery([{ id: 'retry' }, { id: 'pause' }]));
  assert.deepEqual(p.$$('.qpanel-foot button').map((b) => b.textContent), ['Pause', 'Retry']);
  assert.equal(p.$('.recovery-abort'), null);
  p.$('.recovery-pause').click();
  await flush();
  p.$('.recovery-retry').click();
  await flush();
  assert.deepEqual(p.posts, [{ decision: 'pause' }, { decision: 'retry' }]);

  const old = mount(renderRecoveryCard, recovery(undefined));
  assert.deepEqual(old.$$('.qpanel-foot button').map((b) => b.textContent), ['Pause', 'Retry']);
});

test('the recovery card keeps the network note', () => {
  const pq = recovery([{ id: 'retry' }, { id: 'pause' }]);
  pq.recovery.network = { host: 'api.example.com', until: Date.now() + 60_000 };
  const { $ } = mount(renderRecoveryCard, pq);
  assert.match($('.recovery-network').textContent, /api\.example\.com is unreachable/);
});
