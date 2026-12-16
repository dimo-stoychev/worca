// test/ui-schedule-sheet-after.test.mjs
// The schedule sheet's kind switch (run chains), in ticket mode (the only mode it has: a one-off's
// Change time / Change… / Reschedule and Resume at). At a time shows the date, the time and the
// missed policy; After a run shows only the candidates select, the policy switch and the sentence.
// Candidates come from the host; the result is the wire shape; the empty and loading states disable
// OK; a stored pick that is no longer a candidate is kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';

const sheetPath = fileURLToPath(new URL('../ui/public/schedule-sheet.mjs', import.meta.url));
const tick = (n = 1) => new Promise((r) => setTimeout(r, n));

async function open(opts) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  const { window } = dom;
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  const mod = await import(pathToFileURL(sheetPath).href + `?b=${Date.now()}_${Math.random()}`);
  const done = mod.openScheduleSheet(opts);
  await tick(2);
  return { doc: window.document, window, done, mod };
}
const CANDS = async () => ({
  runs: [{ pipelineId: 'p1', runId: 'r1', title: 'Refactor', status: 'running' }],
  tickets: [{ id: 't1', title: 'Nightly lint', status: 'scheduled', after: null }],
});
const kinds = (doc) => [...doc.querySelectorAll('.sched-kind button')].map((b) => b.dataset.kind);
const kindOn = (doc) => doc.querySelector('.sched-kind button.on')?.dataset.kind;

test('After a run: the kind switch hides the time controls, candidates fill the select, the result is the wire shape', async () => {
  const { doc, window, done } = await open({ mode: 'ticket', candidates: CANDS });
  assert.deepEqual(kinds(doc), ['time', 'after']);
  assert.equal(kindOn(doc), 'time', 'a fresh sheet opens on At a time');
  assert.equal(doc.querySelector('.sched-presets'), null, 'the sheet has no repeat presets');
  assert.equal(doc.querySelector('.sched-once').hidden, false, 'the date and time show under At a time');
  doc.querySelector('button[data-kind="after"]').click();
  await tick(2);
  assert.equal(kindOn(doc), 'after');
  assert.equal(doc.querySelector('.sched-quick').hidden, true, 'no quick chips under After a run');
  const sel = doc.getElementById('sched-after');
  assert.ok(sel, 'the predecessor select is there');
  assert.deepEqual([...sel.querySelectorAll('optgroup')].map((g) => g.label), ['Running', 'Scheduled']);
  assert.deepEqual([...sel.options].map((o) => o.value), ['pipeline:p1', 'ticket:t1']);
  assert.equal(doc.getElementById('sched-date').closest('.field').closest('.sched-once').hidden, true, 'no date for an after-run');
  assert.equal(doc.getElementById('sched-missed').closest('.field-grid-2').hidden, true, 'no missed policy either');
  assert.equal(doc.querySelector('.sched-sentence b').textContent, 'After ‘Refactor’ finishes');
  sel.value = 'ticket:t1';
  sel.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(doc.querySelector('.sched-sentence b').textContent, 'After ‘Nightly lint’ finishes');
  doc.getElementById('sched-after-any').click();
  doc.querySelector('.sched-ok').click();
  assert.deepEqual(await done, { after: { kind: 'ticket', id: 't1', title: 'Nightly lint' }, afterPolicy: 'any' });
});

test('After a run: an interrupted candidate reads "interrupted, waits for a Resume" in the select and the sentence', async () => {
  const { doc, done, mod } = await open({ mode: 'ticket', candidates: async () => ({
    runs: [{ pipelineId: 'p7', runId: null, title: 'Slice 1', status: 'interrupted' }], tickets: [] }) });
  doc.querySelector('button[data-kind="after"]').click();
  await tick(2);
  const sel = doc.getElementById('sched-after');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['Slice 1 · interrupted, waits for a Resume']);
  assert.equal(doc.querySelector('.sched-sentence b').textContent, 'After ‘Slice 1’ finishes');
  assert.equal(doc.querySelector('.sched-sentence .sched-next').textContent, 'Slice 1 is interrupted, waits for a Resume');
  assert.equal(doc.querySelector('.sched-ok').disabled, false, 'it can be picked');
  mod.closeScheduleSheet(); await done;
});

test('back to At a time: the time controls return and the result is a time', async () => {
  const { doc, done } = await open({ mode: 'ticket', candidates: CANDS });
  doc.querySelector('button[data-kind="after"]').click();
  await tick(2);
  doc.querySelector('button[data-kind="time"]').click();
  await tick();
  assert.equal(doc.querySelector('.sched-quick').hidden, false);
  assert.equal(doc.querySelector('.sched-once').hidden, false);
  assert.equal(doc.querySelector('.sched-after').hidden, true);
  doc.querySelector('.sched-ok').click();
  const out = await done;
  assert.ok(out.scheduledFor && !out.after, 'a time, no predecessor');
});

test('nothing to wait for: the error line says so and OK is disabled; no candidates or allowAfter:false means no switch', async () => {
  const a = await open({ mode: 'ticket', candidates: async () => ({ runs: [], tickets: [] }) });
  a.doc.querySelector('button[data-kind="after"]').click();
  await tick(2);
  assert.equal(a.doc.querySelector('.sched-err').textContent, 'Nothing is running or scheduled for this project.');
  assert.equal(a.doc.querySelector('.sched-ok').disabled, true);
  a.mod.closeScheduleSheet(); await a.done;
  const b = await open({ mode: 'ticket', allowAfter: false, candidates: CANDS });
  assert.equal(b.doc.querySelector('.sched-kind'), null, 'allowAfter:false hides the switch');
  b.mod.closeScheduleSheet(); await b.done;
  const c = await open({ mode: 'ticket' });
  assert.equal(c.doc.querySelector('.sched-kind'), null, 'no candidates: a time only');
  assert.equal(c.doc.querySelector('.sched-once').hidden, false);
  c.mod.closeScheduleSheet(); await c.done;
});

test('while the candidates are still loading OK is disabled, no error line is shown, and the list is requested once', async () => {
  // A never-settling loader: state.cands stays null, so the OK gate's second term holds.
  let calls = 0;
  const { doc, done, mod } = await open({ mode: 'ticket', candidates: () => { calls++; return new Promise(() => {}); } });
  doc.querySelector('button[data-kind="after"]').click();
  await tick(2);
  assert.equal(doc.querySelector('.sched-ok').disabled, true, 'nothing can be confirmed before the list lands');
  assert.equal(doc.querySelector('.sched-err').textContent, '', 'loading is not an error');
  doc.getElementById('sched-after-any').click();   // repaints while the request is in flight
  doc.getElementById('sched-after-any').click();
  await tick(2);
  assert.equal(calls, 1, 'repaints never fire a second request');
  mod.closeScheduleSheet(); await done;
});

test('Change… on an after-ticket opens on the After side and can switch to a time; without candidates it is today\'s Change time sheet', async () => {
  // Each row opens its own sheet.
  await checkRows([
    { name: 'Change… on an after-ticket opens on the After side and can switch to a time', run: async () => {
      const { doc, done } = await open({ mode: 'ticket', candidates: CANDS, initial: { after: { kind: 'pipeline', id: 'p1', title: 'Refactor' }, afterPolicy: 'done' } });
      assert.equal(doc.getElementById('sched-title').textContent, 'Change when it starts');
      assert.deepEqual(kinds(doc), ['time', 'after']);
      assert.equal(kindOn(doc), 'after');
      assert.equal(doc.querySelector('.sched-presets'), null, 'the sheet never shows presets');
      assert.equal(doc.getElementById('sched-after').value, 'pipeline:p1');
      doc.querySelector('button[data-kind="time"]').click();
      await tick();
      assert.equal(doc.querySelector('.sched-once').hidden, false);
      doc.querySelector('.sched-ok').click();
      const out = await done;
      assert.ok(out.scheduledFor && !out.after, 'a time, no predecessor');
    } },
    { name: 'Change time without candidates is today\'s sheet: no switch, the old heading', run: async () => {
      const { doc, mod, done } = await open({ mode: 'ticket', initial: { scheduledFor: new Date(Date.now() + 3600_000).toISOString(), ifMissed: 'run', graceMin: 360 } });
      assert.equal(doc.getElementById('sched-title').textContent, 'Change time');
      assert.equal(doc.querySelector('.sched-kind'), null);
      mod.closeScheduleSheet(); await done;
    } },
  ]);
});

test('Change… on a ticket waiting for a FINISHED pipeline keeps that predecessor', async () => {
  const { doc, done } = await open({
    mode: 'ticket',
    candidates: CANDS,
    initial: { after: { kind: 'pipeline', id: 'p9', title: 'Old', status: 'done' }, afterPolicy: 'done' },
  });
  const sel = doc.getElementById('sched-after');
  assert.equal(sel.value, 'pipeline:p9', 'the stored pick is never silently replaced');
  assert.deepEqual([...sel.querySelectorAll('optgroup')].map((g) => g.label), ['Current', 'Running', 'Scheduled']);
  assert.equal(doc.querySelector('.sched-sentence b').textContent, 'After ‘Old’ finishes');
  doc.querySelector('.sched-ok').click();
  assert.deepEqual(await done, { after: { kind: 'pipeline', id: 'p9', title: 'Old' }, afterPolicy: 'done' });
});

test('a caller that still passes a mode gets the ticket sheet: no presets, no repeat, the result is a time', async () => {
  await checkRows(['create', 'series', 'ticket'].map((mode) => ({ name: `mode: '${mode}' is ignored`, run: async () => {
    const { doc, done } = await open({ mode, allowRepeat: true, initial: { rule: { freq: 'daily', interval: 1, time: '02:00' } } });
    assert.equal(doc.getElementById('sched-title').textContent, 'Change time');
    assert.equal(doc.querySelector('.sched-ok').textContent, 'Save');
    assert.equal(doc.querySelector('.sched-presets'), null);
    assert.equal(doc.getElementById('sched-plan'), null, 'no times-a-day controls');
    assert.equal(doc.querySelector('.sched-once').hidden, false);
    doc.querySelector('.sched-ok').click();
    const out = await done;
    assert.ok(out.scheduledFor && !out.repeat, 'a time, never a repeat');
  } })));
});
