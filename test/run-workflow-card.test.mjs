// test/run-workflow-card.test.mjs — the Live workflow card's model (run page restyle 12, C11): what the card at the end of
// the run page's Overview says and shows, from the run status line (S3) and the one stored choice of its switch (D15).
// Pure: no app boot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workflowCard, workflowOpenStored, setWorkflowOpen, WORKFLOW_OPEN_KEY, WELL_H } from '../ui/public/run-workflow-card.mjs';
import { STATIC_HOST_H } from '../ui/public/graph/run-hosts.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';

/** A line as runLineFor returns it: only `tone`, `at` and `foot` are read (S3). */
const line = (tone, at = { index: 1, of: 5, label: 'Plan' }, foot = { prev: '', word: '', next: '' }) => ({ tone, at, foot, steps: [] });
const card = (over = {}) => workflowCard({ graph: true, status: 'running', line: line('running'), count: 5, ran: 2, running: 1,
  narrow: false, stored: null, ...over });
/** A store over a Map, as localStorage reads. */
const memStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, m };
};
const throwing = () => ({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });

test('statusText: one sentence per tone, the step and its place', () => {
  const rows = [
    [{ line: line('running'), running: 1 }, 'Plan is running · step 2 of 5'],
    [{ line: line('running'), running: 0 }, 'Plan is running · step 2 of 5'],
    [{ line: line('running'), running: 3 }, 'Plan and 2 more are running · step 2 of 5'],
    [{ line: line('asking') }, 'Plan is asking · step 2 of 5'],
    [{ line: line('paused') }, 'Paused at Plan · step 2 of 5'],
    [{ line: line('failed') }, 'Failed at Plan · step 2 of 5'],
    [{ line: line('stopped') }, 'Stopped at Plan · step 2 of 5'],
    [{ line: line('done', null), ran: 5 }, 'Finished · all 5 steps done'],
    [{ line: line('review', null), ran: 5 }, 'Finished · all 5 steps done'],
    [{ line: line('merged', null), ran: 5 }, 'Finished · all 5 steps done'],
    [{ line: line('done', null), count: 1, ran: 1 }, 'Finished · 1 step done'],
    [{ line: line('merged', null), ran: 3 }, 'Finished · 3 of 5 steps done'],
    [{ line: line('done', null), count: 0, ran: 0 }, 'Finished'],
    [{ line: line('starting', null) }, ''],
    [{ line: null }, ''],
  ];
  for (const [over, want] of rows) assert.equal(card(over).statusText, want, JSON.stringify(over));
});

test('statusText without the line\'s step: Paused, Failed and Stopped alone, the others say nothing', () => {
  const rows = [['running', ''], ['asking', ''], ['paused', 'Paused'], ['failed', 'Failed'], ['stopped', 'Stopped']];
  for (const [tone, want] of rows) assert.equal(card({ line: line(tone, null), running: 2 }).statusText, want, tone);
});

test('caption: the step before and the next one, in the line\'s own words', () => {
  const cap = (foot) => card({ line: line('running', undefined, foot) }).caption;
  assert.equal(cap({ prev: 'Decompose', word: 'Next:', next: 'Review Implementation' }), 'After Decompose · next Review Implementation');
  assert.equal(cap({ prev: '', word: 'Next:', next: 'Plan' }), 'next Plan');
  assert.equal(cap({ prev: 'Plan', word: 'Not reached:', next: 'Docs' }), 'After Plan · not reached Docs');
  assert.equal(cap({ prev: 'Plan', word: '', next: 'Docs' }), 'After Plan');
  assert.equal(cap({ prev: '', word: '', next: '' }), '');
  assert.equal(card({ line: null }).caption, '', 'no line, no caption');
});

test('show: only a run with a graph manifest has the card', () => {
  assert.equal(card().show, true);
  assert.equal(card({ graph: false }).show, false);
});

test('ended: the line\'s tone decides, whatever the status says; without a line the status does', () => {
  for (const tone of ['failed', 'stopped', 'done', 'review', 'merged']) {
    const c = card({ line: line(tone), status: 'running', narrow: true });
    assert.equal(c.title, 'Workflow', tone);
    assert.equal(c.switchLabel, 'Show the workflow', tone);
    assert.equal(c.view, 'whole', `${tone}: the whole graph on a narrow screen too`);
  }
  for (const tone of ['starting', 'running', 'asking', 'paused']) {
    const c = card({ line: line(tone), status: 'stopped' });
    assert.equal(c.title, 'Live workflow', tone);
    assert.equal(c.switchLabel, 'Show the live workflow', tone);
  }
  for (const status of ['done', 'stopped', 'error']) {
    const c = card({ line: null, status, narrow: true });
    assert.equal(c.title, 'Workflow', status);
    assert.equal(c.view, 'whole', status);
  }
  for (const status of ['running', 'paused', '', undefined]) assert.equal(card({ line: null, status }).title, 'Live workflow', String(status));
});

test('open with nothing stored: as each state is drawn; a stored choice wins over every tone', () => {
  for (const tone of ['starting', 'running', 'asking', 'failed']) assert.equal(card({ line: line(tone) }).open, true, tone);
  for (const tone of ['paused', 'stopped', 'done', 'review', 'merged']) assert.equal(card({ line: line(tone) }).open, false, tone);
  assert.equal(card({ line: null, status: 'running' }).open, true, 'no line: open while it goes');
  for (const status of ['done', 'stopped', 'error']) assert.equal(card({ line: null, status }).open, false, `no line, ${status}`);
  for (const tone of ['starting', 'running', 'asking', 'paused', 'failed', 'stopped', 'done', 'review', 'merged']) {
    assert.equal(card({ line: line(tone), stored: '1' }).open, true, `'1' on ${tone}`);
    assert.equal(card({ line: line(tone), stored: '0' }).open, false, `'0' on ${tone}`);
  }
});

test('view: the running step only on a narrow screen while the run goes', () => {
  assert.equal(card({ narrow: true }).view, 'step');
  assert.equal(card({ narrow: false }).view, 'whole');
  assert.equal(card({ narrow: true, line: line('paused') }).view, 'step', 'a paused run still goes');
  assert.equal(card({ narrow: true, line: line('done', null) }).view, 'whole');
});

test('storage: one choice for every run, under its own key', () => {
  const s = memStore();
  assert.equal(WORKFLOW_OPEN_KEY, 'worca-cc.run.showWorkflow');
  assert.equal(workflowOpenStored(s), null, 'nothing stored');
  setWorkflowOpen(false, s);
  assert.equal(s.m.get(WORKFLOW_OPEN_KEY), '0', '"off" is stored');
  assert.equal(workflowOpenStored(s), '0');
  setWorkflowOpen(true, s);
  assert.equal(workflowOpenStored(s), '1');
  s.setItem(WORKFLOW_OPEN_KEY, 'yes');
  assert.equal(workflowOpenStored(s), null, 'only "1" and "0" count');
  const old = memStore();
  old.setItem('worca-cc.run.liveView', '0');
  assert.equal(workflowOpenStored(old), null, 'the old Live view key is not read');
});

test('storage blocked: the switch still holds for the visit', () => {
  const t = throwing();
  setWorkflowOpen(false, t);
  assert.equal(workflowOpenStored(t), '0', 'a throwing store keeps the last choice');
  setWorkflowOpen(true, t);
  assert.equal(workflowOpenStored(t), '1');
  // The default store: reading globalThis.localStorage itself throws under blocked site data.
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  try {
    setWorkflowOpen(false);
    assert.equal(workflowOpenStored(), '0', 'a throwing getter keeps the last choice');
    setWorkflowOpen(true);
    assert.equal(workflowOpenStored(), '1');
  } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
  }
});

test('storage: two working stores never share a choice (the memo is the blocked store\'s alone)', () => {
  setWorkflowOpen(true, throwing());
  const a = memStore();
  const b = memStore();
  setWorkflowOpen(false, a);
  assert.equal(workflowOpenStored(a), '0');
  assert.equal(workflowOpenStored(b), null, 'b has no choice');
});

test('the wells: the whole graph at the static host\'s 300px, the step at 260px', () => {
  assert.deepEqual(WELL_H, { whole: 300, step: 260 });
  assert.equal(WELL_H.whole, STATIC_HOST_H);
  const rules = cssRules(readStyleCss());
  const height = (sel) => rules.filter((r) => r.media === '' && r.sel === sel)
    .map((r) => /(?:^|;)\s*height:\s*(\d+)px\s*(?:;|$)/.exec(r.body)).filter(Boolean).map((m) => Number(m[1]));
  assert.deepEqual(height('.rwf[data-view="whole"] .rwf-well'), [WELL_H.whole]);
  assert.deepEqual(height('.rwf[data-view="step"] .rwf-well'), [WELL_H.step]);
});
