// test/ui-schedule-dialog.test.mjs
// The New schedule dialog (boards 6-8): three numbered steps (What should run?, When?, Check), six When presets,
// the After a run list from the server, the Check sentence, and Schedule. Driven in jsdom with an injected clock
// (Fri Dec 11 2026 16:20, Europe/Sofia), loadOptions and submit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';
import { backdropClick, pressEscape, discardPrompt, keepEditing } from './helpers/popups.mjs';

const dialogPath = fileURLToPath(new URL('../ui/public/scheduled-runs/schedule-dialog.mjs', import.meta.url));
const tick = (n = 1) => new Promise((r) => setTimeout(r, n));
const NOW = Date.parse('2026-12-11T14:20:00Z');   // Fri Dec 11 2026 16:20 in Sofia
const TZ = 'Europe/Sofia';
const TARGETS = [
  { value: 'p:/code/acme', label: 'acme', kind: 'project', projectDir: '/code/acme' },
  { value: 'p:/code/beta', label: 'beta', kind: 'project', projectDir: '/code/beta' },
];
const WORKFLOWS = [{ id: 'wf_auto', label: 'Auto, Worca picks' }, { id: 'wf_default', label: 'Default' }];
const DEFRAG_WORKFLOWS = [{ id: 'wf_default', label: 'Default' }, { id: 'wf_memory_defrag', label: 'Memory defragment', memoryScope: true }];

async function open(opts = {}, { now = NOW } = {}) {
  const dom = new JSDOM('<!doctype html><body><button id="opener" type="button">New schedule</button></body>', { url: 'http://localhost/' });
  const { window } = dom;
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  window.document.getElementById('opener').focus();
  const mod = await import(pathToFileURL(dialogPath).href + `?b=${Date.now()}_${Math.random()}`);
  const done = mod.openScheduleDialog({ now: () => now, tz: TZ, ...opts });
  await tick(2);
  const doc = window.document;
  return { doc, window, done, mod, $: (s) => doc.querySelector(s), $$: (s) => [...doc.querySelectorAll(s)] };
}
/** A new-mode dialog with a task, two projects and the workflows. */
const openNew = (opts = {}, more) => open({ mode: 'new', task: 'Fix the flaky test', targets: TARGETS, target: TARGETS[0].value, workflows: WORKFLOWS, workflowId: 'wf_default', ...opts }, more);
const press = (win, el, detail = 1) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
const setVal = (win, el, v, ev = 'input') => { el.value = v; el.dispatchEvent(new win.Event(ev, { bubbles: true })); };
const check = (win, el, on) => { el.checked = on; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
const pressed = (els) => els.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.preset || b.dataset.quick || b.dataset.day);
const sentence = (doc) => doc.querySelector('.sx-ns-sentence').textContent;
const bold = (doc) => doc.querySelector('.sx-ns-sentence b').textContent;
const errText = (doc) => { const e = doc.querySelector('.sx-ns-err'); return e.hidden ? '' : e.textContent; };
const shown = (el) => !!el && !el.closest('[hidden]');
/** `done` within `ms`, else close the dialog and fail: a Schedule that never resolves fails fast instead of hanging. */
async function within(done, mod, ms = 2000) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`the dialog did not resolve within ${ms} ms`)), ms); });
  try { return await Promise.race([done, late]); } catch (err) { mod.closeScheduleDialog(); throw err; } finally { clearTimeout(timer); }
}
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

const OPT = (o) => ({ status: null, startsAt: null, waitsFor: null, row: null, finishedAt: null, branchGone: false, ...o });
const OPTIONS = [
  OPT({ kind: 'ticket', id: 't9', title: 'Migrate billing', status: 'scheduled', row: { size: 12, current: 3, currentStatus: 'running' } }),
  OPT({ kind: 'pipeline', id: 'p1', title: 'Refactor', status: 'running' }),
  OPT({ kind: 'ticket', id: 't1', title: 'Nightly lint', status: 'scheduled', startsAt: '2026-12-11T21:00:00.000Z' }),
  OPT({ kind: 'pipeline', id: 'p5', title: 'Docs pass', status: 'done', finishedAt: '2026-12-11T12:20:00.000Z' }),
];

test('new: three numbered steps with the boards\' words; Once pressed with Tonight at 02:00; Check reads once, on Sat, Dec 12 at 02:00 and the 6 h fine print', async () => {
  const { doc, $, $$, mod, done } = await openNew();
  const modal = $('#schedule-dialog');
  assert.ok(modal.classList.contains('viewer-modal') && modal.classList.contains('sx-ns-modal'));
  assert.equal(modal.getAttribute('role'), 'dialog');
  assert.equal(modal.getAttribute('aria-modal'), 'true');
  assert.equal(modal.getAttribute('aria-labelledby'), 'sx-ns-title');
  const card = modal.querySelector(':scope > .card.sx-ns.dlg');
  assert.ok(card.querySelector(':scope > .dlg-head h1#sx-ns-title') && card.querySelector(':scope > .dlg-foot .sx-ns-ok'), 'the shared dialog anatomy');
  assert.equal($('#sx-ns-title').textContent, 'New schedule');
  assert.equal($('.sx-ns-close').getAttribute('aria-label'), 'Close');
  assert.deepEqual($$('.sx-ns-step').map((h) => [h.querySelector('.sx-ns-num').textContent, h.textContent.slice(1)]),
    [['1', 'What should run?'], ['2', 'When?'], ['3', 'Check']]);
  assert.equal($('.sx-ns-num').getAttribute('aria-hidden'), 'true');
  assert.equal($('#sx-ns-task').value, 'Fix the flaky test');
  assert.equal($('#sx-ns-task').getAttribute('aria-labelledby'), 'sx-ns-q-what');
  assert.equal($('#sx-ns-task').hasAttribute('placeholder'), false);
  assert.deepEqual($$('.sx-ns-chip[data-preset]').map((b) => b.textContent), ['Once', 'After a run', 'Every day', 'Weekdays', 'Weekly', 'Monthly']);
  assert.deepEqual(pressed($$('.sx-ns-chip[data-preset]')), ['once']);
  assert.deepEqual(pressed($$('.sx-ns-chip[data-quick]')), ['tonight']);
  assert.equal($('#sx-ns-date').value, '2026-12-12');
  assert.equal($('#sx-ns-date-time').value, '02:00');
  assert.equal(sentence(doc), 'Worca will run this once, on Sat, Dec 12 at 02:00.');
  assert.equal(bold(doc), 'once, on Sat, Dec 12 at 02:00');
  assert.equal($('.sx-ns-fine-text').textContent, 'Late start if Worca was off: up to 6 h');
  assert.equal($('.sx-ns-change').textContent, 'Change');
  assert.equal($('.sx-ns-change').getAttribute('aria-expanded'), 'false');
  assert.equal($('#sx-ns-rules').hidden, true);
  assert.equal(shown($('.sx-ns-next')), false, 'First starts is for a repeat only');
  assert.equal($('.sx-ns-ok').textContent, 'Schedule');
  assert.equal($('.sx-ns-cancel').textContent, 'Cancel');
  assert.equal(doc.activeElement, $('#sx-ns-task'), 'new: the focus starts in the task field');
  mod.closeScheduleDialog(); await done;
});

test('the presets switch the When block, and only Weekly shows the day chips and only Monthly the month day', async () => {
  const { window, $, $$, mod, done } = await openNew({ loadOptions: async () => [] });
  const expect = { once: 'once', after: 'after', daily: 'repeat', weekdays: 'repeat', weekly: 'repeat', monthly: 'repeat' };
  for (const [key, block] of Object.entries(expect)) {
    press(window, $(`.sx-ns-chip[data-preset="${key}"]`));
    await tick();
    assert.deepEqual(pressed($$('.sx-ns-chip[data-preset]')), [key], `${key}: pressed alone`);
    assert.equal(shown($('.sx-ns-repeat')), block === 'repeat', `${key}: repeat block`);
    assert.equal(shown($('.sx-ns-once')), block === 'once', `${key}: once block`);
    assert.equal(shown($('.sx-ns-after')), block === 'after', `${key}: after block`);
    assert.equal(shown($('.sx-ns-days')), key === 'weekly', `${key}: day chips`);
    assert.equal(shown($('#sx-ns-mday')), key === 'monthly', `${key}: month day`);
  }
  mod.closeScheduleDialog(); await done;
});

test('quick picks run in time order and drop a duplicate instant; editing the date or time clears the pressed chip', async () => {
  await checkRows([
    { name: 'Friday 16:20: the four picks, soonest first; a press sets the fields; an edit clears the chip', run: async () => {
      const { window, $, $$, mod, done } = await openNew();
      assert.deepEqual($$('.sx-ns-chip[data-quick]').map((b) => b.textContent), ['In 1 hour', 'Tonight at 02:00', 'Tomorrow at 09:00', 'Monday at 09:00']);
      press(window, $('.sx-ns-chip[data-quick="monday"]'));
      assert.deepEqual(pressed($$('.sx-ns-chip[data-quick]')), ['monday']);
      assert.equal($('#sx-ns-date').value, '2026-12-14');
      assert.equal($('#sx-ns-date-time').value, '09:00');
      press(window, $('.sx-ns-chip[data-quick="hour"]'));
      assert.equal($('#sx-ns-date').value, '2026-12-11');
      assert.equal($('#sx-ns-date-time').value, '17:20');
      setVal(window, $('#sx-ns-date-time'), '18:00');
      assert.deepEqual(pressed($$('.sx-ns-chip[data-quick]')), [], 'a time edit un-presses every chip');
      press(window, $('.sx-ns-chip[data-quick="tomorrow"]'));
      setVal(window, $('#sx-ns-date'), '2026-12-20');
      assert.deepEqual(pressed($$('.sx-ns-chip[data-quick]')), [], 'a date edit too');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'Friday 01:30: In 1 hour (02:30) sorts after Tonight at 02:00', run: async () => {
      const { $$, mod, done } = await openNew({}, { now: Date.parse('2026-12-10T23:30:00Z') });
      assert.deepEqual($$('.sx-ns-chip[data-quick]').map((b) => b.dataset.quick), ['tonight', 'hour', 'tomorrow', 'monday']);
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'Sunday: Tomorrow at 09:00 is Monday at 09:00, so Monday is dropped', run: async () => {
      const { $$, mod, done } = await openNew({}, { now: Date.parse('2026-12-13T10:00:00Z') });
      assert.deepEqual($$('.sx-ns-chip[data-quick]').map((b) => b.textContent), ['In 1 hour', 'Tonight at 02:00', 'Tomorrow at 09:00']);
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'a stored time equal to a pick presses that pick; another presses none', run: async () => {
      const a = await openNew({ initial: { scheduledFor: '2026-12-14T07:00:00.000Z', ifMissed: 'run', graceMin: 360 } });
      assert.deepEqual(pressed(a.$$('.sx-ns-chip[data-quick]')), ['monday']);
      a.mod.closeScheduleDialog(); await a.done;
      const b = await openNew({ initial: { scheduledFor: '2026-12-15T08:10:00.000Z', ifMissed: 'run', graceMin: 360 } });
      assert.deepEqual(pressed(b.$$('.sx-ns-chip[data-quick]')), []);
      assert.equal(b.$('#sx-ns-date').value, '2026-12-15');
      assert.equal(b.$('#sx-ns-date-time').value, '10:10');
      b.mod.closeScheduleDialog(); await b.done;
    } },
  ]);
});

test('Weekly: chips toggle, the last pressed day stays; one day reads in full, several by short names; First starts shows three', async () => {
  const { doc, window, $, $$, mod, done } = await openNew();
  press(window, $('.sx-ns-chip[data-preset="weekly"]'));
  const days = $$('.sx-ns-day');
  assert.deepEqual(days.map((b) => b.textContent), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  assert.deepEqual(days.map((b) => b.getAttribute('aria-label')), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
  assert.deepEqual(pressed(days), ['mo']);
  assert.equal(bold(doc), 'every Monday at 02:00');
  press(window, $('.sx-ns-day[data-day="we"]'));
  press(window, $('.sx-ns-day[data-day="fr"]'));
  assert.equal(bold(doc), 'every Mon, Wed and Fri at 02:00');
  press(window, $('.sx-ns-day[data-day="mo"]'));
  press(window, $('.sx-ns-day[data-day="we"]'));
  assert.deepEqual(pressed($$('.sx-ns-day')), ['fr']);
  assert.equal(bold(doc), 'every Friday at 02:00');
  press(window, $('.sx-ns-day[data-day="fr"]'));
  assert.deepEqual(pressed($$('.sx-ns-day')), ['fr'], 'the last pressed day stays');
  assert.equal(shown($('.sx-ns-next')), true);
  assert.equal($('.sx-ns-next-lab').textContent, 'First starts');
  const pills = $$('.sx-ns-pill');
  assert.deepEqual(pills.map((p) => p.textContent), ['Fri, Dec 18', 'Fri, Dec 25', 'Fri, Jan 1']);
  assert.deepEqual(pills.map((p) => p.classList.contains('is-first')), [true, false, false]);
  assert.equal($('.sx-ns-fine-text').textContent, 'Late start if Worca was off: up to 6 h');
  mod.closeScheduleDialog(); await done;
});

test('Monthly: the 1st, the 15th, the last day; an edited 7th is kept as the 7th', async () => {
  const a = await openNew();
  press(a.window, a.$('.sx-ns-chip[data-preset="monthly"]'));
  const sel = a.$('#sx-ns-mday');
  assert.deepEqual([...sel.options].map((o) => [o.value, o.textContent]), [['1', 'the 1st'], ['15', 'the 15th'], ['last', 'the last day']]);
  assert.equal(sel.value, '1');
  assert.equal(bold(a.doc), 'every month on the 1st at 02:00');
  setVal(a.window, sel, 'last', 'change');
  assert.equal(bold(a.doc), 'every month on the last day at 02:00');
  a.mod.closeScheduleDialog(); await a.done;
  const rule = { freq: 'monthly', interval: 1, monthDay: 7, time: '06:30', tz: TZ, anchor: '2026-11-01', end: { type: 'never' } };
  const b = await open({ mode: 'edit', task: 'Report', initial: { rule } });
  assert.deepEqual([...b.$('#sx-ns-mday').options].map((o) => o.textContent), ['the 1st', 'the 15th', 'the last day', 'the 7th']);
  assert.equal(b.$('#sx-ns-mday').value, '7');
  assert.equal(bold(b.doc), 'every month on the 7th at 06:30');
  b.$('.sx-ns-ok').click();
  assert.equal((await b.done).repeat.rule.monthDay, 7);
});

test('After a run: the server\'s options and words, the first picked, the wire shape; the branch box sends sourceFromPrevious and joins the row in the sentence; unchecked it sends none', async () => {
  const calls = [];
  const { doc, window, $, $$, done } = await openNew({ gitOn: true, loadOptions: async (t) => { calls.push(t); return OPTIONS; } });
  assert.equal(calls.length, 0, 'nothing is loaded before After a run shows');
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].projectDir, '/code/acme', 'the options of the picked project');
  assert.equal($('.sx-ns-opts').getAttribute('role'), 'radiogroup');
  const opts = $$('.sx-ns-opt');
  assert.deepEqual(opts.map((o) => o.dataset.key), ['ticket:t9', 'pipeline:p1', 'ticket:t1', 'pipeline:p5']);
  assert.deepEqual(opts.map((o) => [o.querySelector('.sx-ns-opt-title').textContent, o.querySelector('.sx-ns-opt-state').textContent]), [
    ['Migrate billing', 'End of a row of 12 · run 3 going'],
    ['Refactor', 'Running now'],
    ['Nightly lint', 'Scheduled · starts 23:00'],
    ['Docs pass', 'Finished 2 hours ago'],
  ]);
  assert.deepEqual(opts.map((o) => o.classList.contains('is-on')), [true, false, false, false], 'the first is picked');
  assert.equal(opts[0].querySelector('input[type="radio"][name="sx-ns-after"]').checked, true);
  assert.equal($('#sx-ns-branch').checked, true, 'the branch box starts checked');
  assert.equal($('.sx-ns-branch').textContent, 'Start on the branch that run leaves');
  assert.equal(bold(doc), 'when ‘Migrate billing’ finishes, as run 13 of that row');
  assert.equal($('.sx-ns-fine-text').textContent, 'Stops if a run before it fails');
  check(window, $('#sx-ns-branch'), false);
  assert.equal(bold(doc), 'when ‘Migrate billing’ finishes', 'unchecked, it does not join the row');
  check(window, $('#sx-ns-branch'), true);
  const radio = opts[1].querySelector('input');
  radio.checked = true; radio.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.deepEqual($$('.sx-ns-opt').map((o) => o.classList.contains('is-on')), [false, true, false, false]);
  assert.equal(bold(doc), 'when ‘Refactor’ finishes');
  $('.sx-ns-ok').click();
  const out = await done;
  assert.deepEqual(out, { after: { kind: 'pipeline', id: 'p1', title: 'Refactor' }, afterPolicy: 'done', sourceFromPrevious: true,
    task: 'Fix the flaky test', target: { kind: 'project', projectDir: '/code/acme' }, workflowId: 'wf_default' });
  // Unchecked: no sourceFromPrevious at all.
  const b = await openNew({ gitOn: true, loadOptions: async () => OPTIONS });
  press(b.window, b.$('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  check(b.window, b.$('#sx-ns-branch'), false);
  b.$('.sx-ns-ok').click();
  assert.equal('sourceFromPrevious' in (await b.done), false);
  // No box (git off): none either, even when the example asked for it.
  const c = await openNew({ gitOn: false, loadOptions: async () => OPTIONS, initial: { after: null, afterPolicy: 'done', sourceFromPrevious: true } });
  assert.equal(c.$('#sx-ns-branch'), null, 'the box shows only with git on');
  assert.deepEqual(pressed(c.$$('.sx-ns-chip[data-preset]')), ['after'], 'after: null opens on After a run');
  assert.equal(c.$('.sx-ns-opt.is-on').dataset.key, 'ticket:t9', 'with the first option picked');
  assert.equal(bold(c.doc), 'when ‘Migrate billing’ finishes', 'no box: the run does not join the row');
  c.$('.sx-ns-ok').click();
  assert.equal('sourceFromPrevious' in (await c.done), false);
  // when: a picked ticket with If it fails on Start anyway is sent as the sheet's wire shape, kind and policy kept.
  const d = await open({ mode: 'when', loadOptions: async () => OPTIONS });
  press(d.window, d.$('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  const t1 = d.$('.sx-ns-opt[data-key="ticket:t1"] input');
  t1.checked = true; t1.dispatchEvent(new d.window.Event('change', { bubbles: true }));
  setVal(d.window, d.$('#sx-ns-policy'), 'any', 'change');
  d.$('.sx-ns-ok').click();
  assert.deepEqual(await d.done, { after: { kind: 'ticket', id: 't1', title: 'Nightly lint' }, afterPolicy: 'any' });
});

test('a finished run reads now, because … has already finished; branchGone disables the box and shows its hint', async () => {
  const gone = [OPT({ kind: 'pipeline', id: 'p5', title: 'Docs pass', status: 'done', finishedAt: '2026-12-10T10:00:00.000Z', branchGone: true }), OPTIONS[1]];
  const { doc, window, $, done } = await openNew({ gitOn: true, initial: { after: { kind: 'pipeline', id: 'p5', title: 'Docs pass' }, afterPolicy: 'done', sourceFromPrevious: true }, loadOptions: async () => gone });
  await tick(2);
  assert.equal($('.sx-ns-opt.is-on').dataset.key, 'pipeline:p5', 'the stored pick');
  assert.equal($('.sx-ns-opt.is-on .sx-ns-opt-state').textContent, 'Finished yesterday');
  assert.equal(bold(doc), 'now, because ‘Docs pass’ has already finished');
  assert.equal($('#sx-ns-branch').checked, true);
  assert.equal($('#sx-ns-branch').disabled, true, 'a gone branch cannot be started on');
  assert.equal(shown($('#sx-ns-branch-hint')), true);
  assert.equal($('#sx-ns-branch-hint').textContent, 'That run’s branch is gone, so this run starts from the project’s usual branch.');
  const radio = $('.sx-ns-opt[data-key="pipeline:p1"] input');
  radio.checked = true; radio.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal($('#sx-ns-branch').disabled, false);
  assert.equal(shown($('#sx-ns-branch-hint')), false);
  const back = $('.sx-ns-opt[data-key="pipeline:p5"] input');
  back.checked = true; back.dispatchEvent(new window.Event('change', { bubbles: true }));
  $('.sx-ns-ok').click();
  const out = await done;
  assert.deepEqual(out.after, { kind: 'pipeline', id: 'p5', title: 'Docs pass' });
  assert.equal('sourceFromPrevious' in out, false, 'checked but disabled sends none');
});

test('an interrupted run reads Interrupted, waits for a Resume', async () => {
  const { doc, window, $, $$, mod, done } = await open({ mode: 'when', loadOptions: async () => [OPT({ kind: 'pipeline', id: 'p7', title: 'Slice 1', status: 'interrupted' })] });
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.deepEqual($$('.sx-ns-opt-state').map((s) => s.textContent), ['Interrupted, waits for a Resume']);
  assert.equal(bold(doc), 'when ‘Slice 1’ finishes');
  assert.equal($('.sx-ns-ok').disabled, false, 'it can be picked');
  mod.closeScheduleDialog(); await done;
});

test('options load once per target; a newer target\'s answer wins over an older held one; a failure offers Try again', async () => {
  const asked = [];
  const loadOptions = (t) => { const d = deferred(); asked.push({ t, d }); return d.promise; };
  const { window, $, $$, mod, done } = await openNew({ loadOptions });
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick();
  assert.equal(asked.length, 1);
  assert.equal($('.sx-ns-opts-msg').textContent, 'Loading the runs…');
  assert.equal(errText(globalThis.document), '', 'loading is not an error');
  assert.equal($('.sx-ns-ok').disabled, true, 'nothing to confirm while loading');
  press(window, $('.sx-ns-chip[data-preset="daily"]'));
  assert.equal($('.sx-ns-ok').disabled, false, 'a repeat does not wait for the list');
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick();
  assert.equal(asked.length, 1, 'the same target is asked once, even while its request is out');
  setVal(window, $('#sx-ns-project'), 'p:/code/beta', 'change');
  await tick();
  assert.equal(asked.length, 2);
  assert.equal(asked[1].t.projectDir, '/code/beta');
  asked[1].d.resolve([OPT({ kind: 'pipeline', id: 'pb', title: 'Beta run', status: 'running' })]);
  await tick(2);
  assert.deepEqual($$('.sx-ns-opt').map((o) => o.dataset.key), ['pipeline:pb']);
  asked[0].d.resolve([OPT({ kind: 'pipeline', id: 'pa', title: 'Acme run', status: 'running' })]);
  await tick(2);
  assert.deepEqual($$('.sx-ns-opt').map((o) => o.dataset.key), ['pipeline:pb'], 'the older answer paints nothing');
  setVal(window, $('#sx-ns-project'), 'p:/code/acme', 'change');
  await tick();
  assert.equal(asked.length, 3);
  asked[2].d.reject(new Error('HTTP 500'));
  await tick(2);
  assert.equal($('.sx-ns-opts-msg').firstChild.textContent, 'The list of runs could not be loaded.');
  assert.equal($$('.sx-ns-opt').length, 0);
  const retry = $('.sx-ns-retry');
  assert.equal(retry.textContent, 'Try again');
  press(window, retry);
  await tick();
  assert.equal(asked.length, 4);
  assert.equal(asked[3].t.projectDir, '/code/acme');
  asked[3].d.resolve([OPT({ kind: 'pipeline', id: 'pa', title: 'Acme run', status: 'running' })]);
  await tick(2);
  assert.equal(shown($('.sx-ns-opts-msg')) && $('.sx-ns-opts-msg').textContent !== '', false, 'a later good answer clears the error');
  assert.equal($('.sx-ns-retry'), null);
  assert.deepEqual($$('.sx-ns-opt').map((o) => o.dataset.key), ['pipeline:pa']);
  mod.closeScheduleDialog(); await done;
});

test('the empty list disables Schedule', async () => {
  const { window, $, mod, done } = await openNew({ loadOptions: async () => [] });
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal($('.sx-ns-opts-msg').textContent, 'Nothing is running or scheduled for this project.');
  assert.equal($('.sx-ns-ok').disabled, true);
  assert.equal(bold(globalThis.document), 'when the run you pick finishes');
  press(window, $('.sx-ns-chip[data-preset="daily"]'));
  assert.equal($('.sx-ns-ok').disabled, false, 'only while After a run is picked');
  mod.closeScheduleDialog(); await done;
});

test('a stored predecessor that is not an option stays first as Your current choice', async () => {
  const { doc, $, $$, done } = await open({ mode: 'when', loadOptions: async () => OPTIONS,
    initial: { after: { kind: 'pipeline', id: 'p9', title: 'Old' }, afterPolicy: 'done' } });
  await tick(2);
  assert.deepEqual(pressed($$('.sx-ns-chip[data-preset]')), ['after']);
  const first = $('.sx-ns-opt');
  assert.equal(first.dataset.key, 'pipeline:p9');
  assert.equal(first.querySelector('.sx-ns-opt-title').textContent, 'Old');
  assert.equal(first.querySelector('.sx-ns-opt-state').textContent, 'Your current choice');
  assert.equal(first.classList.contains('is-on'), true, 'the stored pick is never silently replaced');
  assert.equal($$('.sx-ns-opt').length, 5);
  assert.equal(bold(doc), 'when ‘Old’ finishes');
  $('.sx-ns-ok').click();
  assert.deepEqual(await done, { after: { kind: 'pipeline', id: 'p9', title: 'Old' }, afterPolicy: 'done' });
  // A stored pick the answer holds stays picked, wherever it is in the list.
  const b = await open({ mode: 'when', loadOptions: async () => OPTIONS, initial: { after: { kind: 'ticket', id: 't1', title: 'Nightly lint' }, afterPolicy: 'done' } });
  await tick(2);
  assert.equal(b.$$('.sx-ns-opt').length, 4, 'nothing kept: it is in the answer');
  assert.equal(b.$('.sx-ns-opt.is-on').dataset.key, 'ticket:t1');
  b.mod.closeScheduleDialog(); await b.done;
  // new: the kept pick belongs to the project the dialog opened on.
  const c = await openNew({ loadOptions: async () => OPTIONS, initial: { after: { kind: 'pipeline', id: 'p9', title: 'Old' }, afterPolicy: 'done' } });
  await tick(2);
  assert.equal(c.$('.sx-ns-opt').dataset.key, 'pipeline:p9');
  setVal(c.window, c.$('#sx-ns-project'), 'p:/code/beta', 'change');
  await tick(2);
  assert.deepEqual(c.$$('.sx-ns-opt').map((o) => o.dataset.key), ['ticket:t9', 'pipeline:p1', 'ticket:t1', 'pipeline:p5'], 'another project: not kept');
  assert.equal(c.$('.sx-ns-opt.is-on').dataset.key, 'ticket:t9');
  c.mod.closeScheduleDialog(); await c.done;
});

test('Change opens the rules; Skip it, the grace and If it fails change the fine print and the result', async () => {
  const { doc, window, $, done } = await openNew({ loadOptions: async () => OPTIONS });
  const change = $('.sx-ns-change');
  assert.equal(change.getAttribute('aria-controls'), 'sx-ns-rules');
  press(window, change);
  assert.equal($('#sx-ns-rules').hidden, false);
  assert.equal(change.getAttribute('aria-expanded'), 'true');
  assert.deepEqual([...$('#sx-ns-missed').options].map((o) => [o.value, o.textContent]), [['run', 'Start it late'], ['skip', 'Skip it']]);
  assert.match($('#sx-ns-rules').textContent, /If Worca is not running then/);
  assert.match($('#sx-ns-rules').textContent, /A scheduled run starts only while Worca is running and this computer is awake\./);
  assert.match($('#sx-ns-rules').textContent, /Europe\/Sofia time/);
  setVal(window, $('#sx-ns-missed'), 'skip', 'change');
  assert.equal($('.sx-ns-fine-text').textContent, 'Skipped if Worca was off');
  assert.equal(shown($('#sx-ns-grace')), false, 'no grace while Skip it is picked');
  setVal(window, $('#sx-ns-missed'), 'run', 'change');
  setVal(window, $('#sx-ns-grace'), '120', 'change');
  assert.equal($('.sx-ns-fine-text').textContent, 'Late start if Worca was off: up to 2 h');
  press(window, $('.sx-ns-chip[data-preset="daily"]'));
  assert.equal(shown($('#sx-ns-overlap')), true, 'a repeat has its own rules');
  assert.deepEqual([...$('#sx-ns-overlap').options].map((o) => o.textContent), ['Skip this one', 'Wait, then start', 'Start anyway']);
  setVal(window, $('#sx-ns-overlap'), 'queue', 'change');
  setVal(window, $('#sx-ns-maxfail'), '5');
  setVal(window, $('#sx-ns-end'), 'count', 'change');
  setVal(window, $('#sx-ns-count'), '4');
  assert.equal(bold(doc), 'every day at 02:00, 4 times');
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(shown($('#sx-ns-overlap')), false);
  assert.equal(shown($('#sx-ns-missed')), false, 'After a run has no missed policy');
  assert.deepEqual([...$('#sx-ns-policy').options].map((o) => [o.value, o.textContent]), [['done', 'Do not start'], ['any', 'Start anyway']]);
  setVal(window, $('#sx-ns-policy'), 'any', 'change');
  assert.equal($('.sx-ns-fine-text').textContent, 'Starts even if a run before it fails');
  assert.equal(bold(doc), 'when ‘Migrate billing’ ends');
  press(window, change);
  assert.equal($('#sx-ns-rules').hidden, true);
  assert.equal(change.getAttribute('aria-expanded'), 'false');
  press(window, $('.sx-ns-chip[data-preset="daily"]'));
  $('.sx-ns-ok').click();
  const out = await done;
  assert.deepEqual({ ...out.repeat, rule: undefined }, { rule: undefined, overlap: 'queue', maxFailures: 5 });
  assert.deepEqual(out.repeat.rule.end, { type: 'count', count: 4 });
  assert.equal(out.ifMissed, 'run');
  assert.equal(out.graceMin, 120);
});

test('Schedule refuses an empty task, a missing target, a missing date, a past time, a bad rule and no picked run, each with its words, and submits nothing', async () => {
  let sent = 0;
  const submit = async () => { sent++; return { ok: true }; };
  await checkRows([
    { name: 'an empty task', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit, task: '' });
      setVal(window, $('#sx-ns-task'), '   ');
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'Describe what should run.');
      assert.equal($('.sx-ns-err').getAttribute('role'), 'alert');
      setVal(window, $('#sx-ns-task'), 'Now something');
      assert.equal(errText(doc), '', 'a change clears the refusal');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'no target', run: async () => {
      const { $, doc, mod, done } = await openNew({ submit, targets: [], target: null });
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'Schedules run in a project. Add one on the Projects page first.');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'a missing date', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit });
      setVal(window, $('#sx-ns-date'), '');
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'Pick a date and a time.');
      assert.equal(bold(doc), 'once');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'a past time', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit });
      setVal(window, $('#sx-ns-date'), '2026-12-11');
      setVal(window, $('#sx-ns-date-time'), '16:20');
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'That time is already in the past.');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'a bad rule: the rule\'s words, and the sentence keeps the last good rule', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit });
      press(window, $('.sx-ns-chip[data-preset="daily"]'));
      setVal(window, $('#sx-ns-at'), '');
      assert.equal(errText(doc), 'Pick a time.', 'shown as soon as the rule breaks');
      assert.equal(bold(doc), 'every day at 02:00');
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'Pick a time.');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'edit: an end date already past means no future run (saved, it would end the series for good)', run: async () => {
      const rule = { freq: 'daily', interval: 1, time: '03:00', tz: TZ, anchor: '2026-12-01', end: { type: 'never' } };
      const { window, $, doc, mod, done } = await open({ mode: 'edit', task: 'Nightly lint', initial: { rule }, submit });
      press(window, $('.sx-ns-change'));
      setVal(window, $('#sx-ns-end'), 'until', 'change');
      setVal(window, $('#sx-ns-until'), '2026-12-10');
      assert.equal(errText(doc), 'This schedule has no future run.', 'shown as soon as the rule has no future run');
      assert.equal(doc.querySelectorAll('.sx-ns-pill').length, 0, 'no First starts');
      press(window, $('.sx-ns-ok')); await tick();
      assert.ok(doc.getElementById('schedule-dialog'), 'Save does nothing');
      assert.equal(errText(doc), 'This schedule has no future run.');
      setVal(window, $('#sx-ns-until'), '2026-12-31');
      assert.equal(errText(doc), '', 'a later end clears it');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'edit: a run count the series has already made means no future run (the server counts runsCount)', run: async () => {
      const rule = { freq: 'daily', interval: 1, time: '03:00', tz: TZ, anchor: '2026-12-01', end: { type: 'never' } };
      const { window, $, doc, mod, done } = await open({ mode: 'edit', task: 'Nightly lint', initial: { rule, runsCount: 12 }, submit });
      press(window, $('.sx-ns-change'));
      setVal(window, $('#sx-ns-end'), 'count', 'change');
      assert.equal($('#sx-ns-count').value, '10');
      assert.equal(errText(doc), 'This schedule has no future run.', '10 runs, 12 already made');
      assert.equal(doc.querySelectorAll('.sx-ns-pill').length, 0, 'no First starts');
      press(window, $('.sx-ns-ok')); await tick();
      assert.ok(doc.getElementById('schedule-dialog'), 'Save does nothing');
      setVal(window, $('#sx-ns-count'), '13');
      assert.equal(errText(doc), '', 'one run left: no refusal');
      assert.equal(doc.querySelectorAll('.sx-ns-pill').length, 0, 'one run left: the First starts row needs three');
      setVal(window, $('#sx-ns-count'), '15');
      assert.equal(doc.querySelectorAll('.sx-ns-pill').length, 3, 'three runs left: three starts');
      setVal(window, $('#sx-ns-count'), '20');
      assert.equal(errText(doc), '');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'new: a runsCount in the seed counts for nothing (a new series has made no runs)', run: async () => {
      const rule = { freq: 'daily', interval: 1, time: '03:00', tz: TZ, anchor: '2026-12-01', end: { type: 'count', count: 10 } };
      const { $, doc, mod, done } = await openNew({ submit, initial: { rule, runsCount: 12 } });
      assert.equal(errText(doc), '');
      assert.equal(doc.querySelectorAll('.sx-ns-pill').length, 3);
      assert.ok($('.sx-ns-ok'));
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'new: an end date already past refuses in the person\'s words, not the server\'s', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit });
      press(window, $('.sx-ns-chip[data-preset="daily"]'));
      press(window, $('.sx-ns-change'));
      setVal(window, $('#sx-ns-end'), 'until', 'change');
      setVal(window, $('#sx-ns-until'), '2026-12-10');
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'This schedule has no future run.');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'no picked run (the list failed)', run: async () => {
      const { window, $, doc, mod, done } = await openNew({ submit, loadOptions: async () => { throw new Error('down'); } });
      press(window, $('.sx-ns-chip[data-preset="after"]'));
      await tick(2);
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'Pick the run to wait for.');
      mod.closeScheduleDialog(); await done;
    } },
    { name: 'a memory defragment with a workspace target: it runs in one project', run: async () => {
      const targets = [...TARGETS, { value: 'w:ws1', label: 'Shop', kind: 'workspace', workspaceId: 'ws1' }];
      const { $, doc, mod, done } = await openNew({ submit, task: '', targets, target: 'w:ws1', workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag' });
      $('.sx-ns-ok').click(); await tick();
      assert.equal(errText(doc), 'A memory defragment runs in one project. Pick a project.');
      mod.closeScheduleDialog(); await done;
    } },
  ]);
  assert.equal(sent, 0);
  // A memory defragment needs no task: Schedule with the box empty submits.
  const { $, done } = await openNew({ submit, task: '', workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag' });
  $('.sx-ns-ok').click(); await tick();
  assert.equal(sent, 1);
  await done;
});

test('Schedule submits once: a click burst and a click while busy send one submit; Scheduling… and aria-busy while out; an error keeps the dialog open with the server\'s words and re-enables the button', async () => {
  const answers = [];
  const submit = (r) => { const d = deferred(); answers.push({ r, d }); return d.promise; };
  const { doc, window, $, done } = await openNew({ submit });
  const ok = $('.sx-ns-ok');
  press(window, ok, 2);
  await tick();
  assert.equal(answers.length, 0, 'a double click\'s second click does nothing');
  press(window, ok);
  press(window, ok);
  await tick();
  assert.equal(answers.length, 1, 'one submit for the burst');
  assert.equal(ok.disabled, true);
  assert.equal(ok.getAttribute('aria-busy'), 'true');
  assert.equal(ok.textContent, 'Scheduling…');
  pressEscape(window);
  await tick();
  assert.ok($('#schedule-dialog'), 'Escape waits for the answer');
  answers[0].d.resolve({ error: 'The project is gone.' });
  await tick(2);
  assert.ok($('#schedule-dialog'), 'an error keeps the dialog open');
  assert.equal(errText(doc), 'The project is gone.');
  assert.equal(ok.disabled, false);
  assert.equal(ok.hasAttribute('aria-busy'), false);
  assert.equal(ok.textContent, 'Schedule');
  press(window, ok);
  await tick();
  assert.equal(answers.length, 2);
  answers[1].d.resolve({ ok: true });
  const out = await done;
  assert.equal(out.scheduledFor, '2026-12-12T00:00:00.000Z');
  assert.deepEqual(out, answers[1].r, 'it resolves what it submitted');
  assert.equal($('#schedule-dialog'), null);
});

test('the result shapes: once, repeat, after; task, target and workflowId in new mode only', async () => {
  await checkRows([
    { name: 'new, once', run: async () => {
      const { window, $, done } = await openNew({ targets: [...TARGETS, { value: 'w:ws1', label: 'Shop', kind: 'workspace', workspaceId: 'ws1' }] });
      setVal(window, $('#sx-ns-task'), '  Bump the deps  ');
      setVal(window, $('#sx-ns-workflow'), 'wf_auto', 'change');
      setVal(window, $('#sx-ns-project'), 'w:ws1', 'change');
      $('.sx-ns-ok').click();
      assert.deepEqual(await done, { scheduledFor: '2026-12-12T00:00:00.000Z', ifMissed: 'run', graceMin: 360,
        task: 'Bump the deps', target: { kind: 'workspace', workspaceId: 'ws1' }, workflowId: 'wf_auto' });
    } },
    { name: 'new, repeat: the defaults\' policies', run: async () => {
      const { window, $, done } = await openNew({ defaults: { graceMin: 60, ifMissed: 'skip', maxFailures: 2 } });
      press(window, $('.sx-ns-chip[data-preset="weekdays"]'));
      setVal(window, $('#sx-ns-at'), '07:15');
      $('.sx-ns-ok').click();
      const out = await done;
      assert.deepEqual(Object.keys(out).sort(), ['graceMin', 'ifMissed', 'repeat', 'target', 'task', 'workflowId']);
      assert.equal(out.ifMissed, 'skip');
      assert.equal(out.graceMin, 60);
      assert.equal(out.repeat.overlap, 'skip');
      assert.equal(out.repeat.maxFailures, 2);
      assert.deepEqual(out.repeat.rule.weekdays, ['mo', 'tu', 'we', 'th', 'fr']);
      assert.equal(out.repeat.rule.time, '07:15');
      assert.equal(out.repeat.rule.tz, TZ);
      assert.equal(out.repeat.rule.freq, 'weekly');
    } },
    { name: 'when: no task, target or workflowId', run: async () => {
      const { window, $, done } = await open({ mode: 'when', loadOptions: async () => OPTIONS, task: 'ignored', targets: TARGETS, workflows: WORKFLOWS });
      press(window, $('.sx-ns-chip[data-preset="after"]'));
      await tick(2);
      $('.sx-ns-ok').click();
      assert.deepEqual(await done, { after: { kind: 'ticket', id: 't9', title: 'Migrate billing' }, afterPolicy: 'done' });
    } },
  ]);
});

test('edit: Edit schedule, read-only task, no Once or After a run, Save submits the rule with the stored interval and end', async () => {
  const rule = { freq: 'daily', interval: 2, time: '03:00', tz: TZ, anchor: '2026-12-01', end: { type: 'count', count: 5 } };
  let sent = null;
  const hold = deferred();
  const { doc, window, $, $$, done } = await open({ mode: 'edit', task: 'Nightly lint', targetLabel: 'acme',
    initial: { rule, overlap: 'queue', maxFailures: 5, ifMissed: 'skip', graceMin: 30 }, submit: (r) => { sent = r; return hold.promise; } });
  assert.equal($('#sx-ns-title').textContent, 'Edit schedule');
  assert.equal($('#sx-ns-task'), null, 'no task field');
  assert.equal($('.sx-ns-task-text').textContent, 'Nightly lint');
  assert.equal($('.sx-ns-hint').textContent, 'acme');
  assert.deepEqual($$('.sx-ns-chip[data-preset]').map((b) => b.dataset.preset), ['daily', 'weekdays', 'weekly', 'monthly']);
  assert.deepEqual(pressed($$('.sx-ns-chip[data-preset]')), ['daily']);
  assert.equal(doc.activeElement, $('.sx-ns-chip[data-preset="daily"]'), 'edit: the focus starts on the pressed preset');
  assert.equal($('.sx-ns-ok').textContent, 'Save');
  assert.equal(bold(doc), 'every 2 days at 03:00, 5 times');
  assert.equal($('.sx-ns-fine-text').textContent, 'Skipped if Worca was off');
  setVal(window, $('#sx-ns-at'), '04:00');
  press(window, $('.sx-ns-ok'));
  await tick();
  assert.equal($('.sx-ns-ok').textContent, 'Saving…');
  hold.resolve({ ok: true });
  const out = await done;
  assert.equal(out, sent);
  assert.deepEqual(out.repeat.rule, { ...rule, time: '04:00' });
  assert.equal(out.repeat.overlap, 'queue');
  assert.equal(out.repeat.maxFailures, 5);
  assert.equal(out.ifMissed, 'skip');
  assert.equal(out.graceMin, 30);
  assert.equal('task' in out || 'target' in out || 'workflowId' in out, false);
});

test('when: Schedule this run, steps numbered 1 and 2, no task step, no branch box, Set time resolves the sheet\'s old shape with sync', async () => {
  const { doc, window, $, $$, done } = await open({ mode: 'when', gitOn: true, warning: 'This workflow can ask questions.', loadOptions: async () => OPTIONS,
    sync: { show: true, beforeRun: null, shownBeforeRun: true, onDiverged: 'origin' } });
  assert.equal($('#sx-ns-title').textContent, 'Schedule this run');
  assert.deepEqual($$('.sx-ns-step').map((h) => h.textContent), ['1When?', '2Check']);
  assert.equal($('#sx-ns-q-what'), null);
  assert.equal($('#sx-ns-task'), null);
  assert.equal($('.sx-ns-warn').textContent, 'This workflow can ask questions.');
  assert.equal(doc.activeElement, $('.sx-ns-chip[data-preset="once"]'), 'when: the focus starts on the pressed preset');
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal($('#sx-ns-branch'), null, 'the New run form has its own branch picker');
  press(window, $('.sx-ns-chip[data-preset="once"]'));
  assert.equal($('.sx-ns-ok').textContent, 'Set time');
  check(window, $('#sx-ns-sync-auto'), false);
  $('.sx-ns-ok').click();
  assert.deepEqual(await done, { scheduledFor: '2026-12-12T00:00:00.000Z', ifMissed: 'run', graceMin: 360, sync: { beforeRun: false } });
});

test('the modal guard: the backdrop never closes; Escape closes while untouched; after a change Escape asks Discard changes?; Cancel and Close close; focus returns to the opener', async () => {
  await checkRows([
    { name: 'untouched: Escape resolves null at once, the focus goes back', run: async () => {
      const { doc, window, done } = await openNew();
      pressEscape(window);
      assert.equal(discardPrompt(doc), null);
      assert.equal(await done, null);
      assert.equal(doc.activeElement, doc.getElementById('opener'));
    } },
    { name: 'a picked preset is a change: no backdrop close, Escape asks, Cancel closes at once', run: async () => {
      const { doc, window, $, done } = await openNew();
      const modal = $('#schedule-dialog');
      backdropClick(window, modal);
      assert.ok(modal.isConnected, 'never on a backdrop click');
      press(window, $('.sx-ns-chip[data-preset="daily"]'));
      pressEscape(window);
      assert.ok(discardPrompt(doc), 'a changed schedule asks');
      keepEditing(doc);
      await tick();
      assert.ok(modal.isConnected);
      $('.sx-ns-cancel').click();
      assert.equal(await done, null, 'Cancel resolves null at once');
      assert.equal(discardPrompt(doc), null);
      assert.equal($('#schedule-dialog'), null);
      assert.equal(doc.activeElement, doc.getElementById('opener'));
    } },
    { name: 'Close closes at once after a change', run: async () => {
      const { doc, window, $, done } = await openNew();
      setVal(window, $('#sx-ns-task'), 'Something else');
      $('.sx-ns-close').click();
      assert.equal(await done, null);
      assert.equal(discardPrompt(doc), null);
    } },
    { name: 'the page\'s Escape arms stand down: the root is a shown .viewer-modal', run: async () => {
      const { doc, mod, done } = await openNew();
      const { dialogOpen } = await import('../ui/public/modal-guard.mjs');
      assert.equal(dialogOpen(doc), true);
      mod.closeScheduleDialog(); await done;
      assert.equal(dialogOpen(doc), false);
    } },
    { name: 'an opener that is hidden now does not get the focus', run: async () => {
      const { doc, done, mod } = await openNew();
      const page = doc.createElement('div');
      doc.body.prepend(page);
      page.append(doc.getElementById('opener'));
      page.classList.add('hidden');   // its page left the screen while the dialog was open
      mod.closeScheduleDialog();
      assert.equal(await done, null);
      assert.notEqual(doc.activeElement, doc.getElementById('opener'));
    } },
    { name: 'an opener that is gone keeps the focus where it is', run: async () => {
      const { doc, done, mod } = await openNew();
      doc.getElementById('opener').remove();
      mod.closeScheduleDialog();
      assert.equal(await done, null);
      assert.equal(doc.activeElement, doc.body);
    } },
  ]);
});

test('closeScheduleDialog resolves null; a second open closes the first', async () => {
  const { mod, doc, done } = await openNew();
  const second = mod.openScheduleDialog({ mode: 'when', now: () => NOW, tz: TZ });
  assert.equal(await done, null, 'the first resolves null');
  assert.equal(doc.querySelectorAll('#schedule-dialog').length, 1);
  assert.equal(doc.getElementById('sx-ns-title').textContent, 'Schedule this run');
  mod.closeScheduleDialog();
  assert.equal(await second, null);
  assert.equal(doc.getElementById('schedule-dialog'), null);
  mod.closeScheduleDialog();   // nothing open: a no-op
});

test('Project lists projects, then workspaces; a change reloads the options', async () => {
  const asked = [];
  const targets = [...TARGETS, { value: 'w:ws1', label: 'Shop', kind: 'workspace', workspaceId: 'ws1' }];
  const { window, $, $$, mod, done } = await openNew({ targets, target: 'p:/code/beta', loadOptions: async (t) => { asked.push(t); return []; } });
  const sel = $('#sx-ns-project');
  assert.ok(sel.classList.contains('select'));
  assert.deepEqual([...sel.querySelectorAll('optgroup')].map((g) => [g.label, [...g.children].map((o) => [o.value, o.textContent])]), [
    ['Projects', [['p:/code/acme', 'acme'], ['p:/code/beta', 'beta']]],
    ['Workspaces', [['w:ws1', 'Shop']]],
  ]);
  assert.equal(sel.value, 'p:/code/beta');
  assert.deepEqual($$('.sx-ns-lab').map((l) => l.firstChild.textContent), ['Project', 'Workflow']);
  setVal(window, sel, 'p:/code/acme', 'change');
  await tick();
  assert.equal(asked.length, 0, 'no list while After a run is not picked');
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].projectDir, '/code/acme');
  setVal(window, sel, 'w:ws1', 'change');
  await tick(2);
  assert.equal(asked.length, 2);
  assert.equal(asked[1].workspaceId, 'ws1');
  mod.closeScheduleDialog(); await done;
  // Only projects: no Workspaces group.
  const b = await openNew();
  assert.deepEqual([...b.$('#sx-ns-project').querySelectorAll('optgroup')].map((g) => g.label), ['Projects']);
  b.mod.closeScheduleDialog(); await b.done;
});

test('no project: Schedule says to add one', async () => {
  let sent = 0;
  const { doc, $, mod, done } = await openNew({ targets: [], target: null, submit: async () => { sent++; return { ok: true }; } });
  assert.equal($('#sx-ns-project').options.length, 0);
  $('.sx-ns-ok').click();
  await tick();
  assert.equal(errText(doc), 'Schedules run in a project. Add one on the Projects page first.');
  assert.equal(sent, 0);
  mod.closeScheduleDialog(); await done;
  let asked = 0;
  const b = await openNew({ targets: [], target: null, loadOptions: async () => { asked++; return OPTIONS; } });
  press(b.window, b.$('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(asked, 0, 'no project: nothing to ask for');
  assert.equal(b.$('.sx-ns-opts-msg').textContent, 'Nothing is running or scheduled for this project.');
  b.mod.closeScheduleDialog(); await b.done;
});

test('Workflow lists the given choices, Auto first as Auto, Worca picks, with the given default', async () => {
  const workflows = [{ id: 'wf_auto', label: 'Auto, Worca picks' }, { id: 'wf_default', label: 'Default' }, { id: 'wf_big', label: 'Big change', disabled: true }];
  const { $, mod, done } = await openNew({ workflows, workflowId: 'wf_default' });
  const sel = $('#sx-ns-workflow');
  assert.deepEqual([...sel.options].map((o) => [o.value, o.textContent, o.disabled]), [
    ['wf_auto', 'Auto, Worca picks', false], ['wf_default', 'Default', false], ['wf_big', 'Big change', true]]);
  assert.equal(sel.value, 'wf_default');
  mod.closeScheduleDialog(); await done;
  const b = await openNew({ workflows, workflowId: 'wf_gone' });
  assert.equal(b.$('#sx-ns-workflow').value, 'wf_auto', 'an unknown default falls back to the first');
  b.mod.closeScheduleDialog(); await b.done;
});

test('a workflow marked memoryScope shows the Memory row in place of the task; a plain one shows the task', async () => {
  const { window, $, $$, mod, done } = await openNew({ workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_default' });
  const row = $('.sx-ns-scope');
  assert.equal($('#sx-ns-task').hidden, false);
  assert.equal(row.hidden, true);
  assert.equal($('#sx-ns-scope-lab').textContent, 'Memory');
  const group = $('.sx-ns-scopes');
  assert.equal(group.getAttribute('role'), 'group');
  assert.equal(group.getAttribute('aria-labelledby'), 'sx-ns-scope-lab');
  assert.deepEqual($$('.sx-ns-chip[data-scope]').map((b) => [b.dataset.scope, b.textContent, b.getAttribute('type')]), [['global', 'Global', 'button'], ['project', 'This project', 'button']]);
  setVal(window, $('#sx-ns-workflow'), 'wf_memory_defrag', 'change');
  assert.equal($('#sx-ns-task').hidden, true);
  assert.equal(row.hidden, false);
  setVal(window, $('#sx-ns-workflow'), 'wf_default', 'change');
  assert.equal($('#sx-ns-task').hidden, false);
  assert.equal(row.hidden, true);
  mod.closeScheduleDialog(); await done;
});

test('Memory defragment: Schedule needs no task and resolves memoryScope with the pick', async () => {
  const { window, $, mod, done } = await openNew({ task: '', target: 'p:/code/beta', workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag' });
  press(window, $('.sx-ns-chip[data-quick="tomorrow"]') || $('.sx-ns-chip[data-quick]'));
  $('.sx-ns-ok').click();
  const out = await within(done, mod);
  assert.equal(out.memoryScope, 'global');
  assert.equal(out.task, '');
  assert.equal(out.workflowId, 'wf_memory_defrag');
  assert.deepEqual(out.target, { kind: 'project', projectDir: '/code/beta' });
  assert.ok(out.scheduledFor);
  const b = await openNew({ task: 'typed earlier', workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag' });
  press(b.window, b.$('.sx-ns-chip[data-scope="project"]'));
  assert.deepEqual(b.$$('.sx-ns-chip[data-scope]').map((x) => x.getAttribute('aria-pressed')), ['false', 'true']);
  b.$('.sx-ns-ok').click();
  const out2 = await within(b.done, b.mod);
  assert.equal(out2.memoryScope, 'project');
  assert.equal(out2.task, '', 'a typed task is not sent for a defragment');
});

test('the scope starts on the memoryScope option and the hint names the picked project', async () => {
  const { window, $, $$, mod, done } = await openNew({ targets: [...TARGETS, { value: 'w:ws1', label: 'Shop', kind: 'workspace', workspaceId: 'ws1' }], workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag', memoryScope: 'project' });
  assert.deepEqual($$('.sx-ns-chip[data-scope]').map((x) => x.getAttribute('aria-pressed')), ['false', 'true']);
  const hint = $('.sx-ns-scope-hint');
  assert.ok(hint.classList.contains('sx-ns-hint'));
  assert.equal(hint.textContent, 'Defragments the memory of acme.');
  setVal(window, $('#sx-ns-project'), 'p:/code/beta', 'change');
  assert.equal(hint.textContent, 'Defragments the memory of beta.');
  press(window, $('.sx-ns-chip[data-scope="global"]'));
  assert.equal(hint.textContent, 'Defragments global memory; it runs on beta.');
  setVal(window, $('#sx-ns-project'), 'w:ws1', 'change');
  assert.equal(hint.textContent, '', 'a workspace target is refused: no hint names it');
  press(window, $('.sx-ns-chip[data-scope="project"]'));
  assert.equal(hint.textContent, '');
  mod.closeScheduleDialog(); await done;
  const b = await openNew({ workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag' });
  assert.deepEqual(b.$$('.sx-ns-chip[data-scope]').map((x) => x.getAttribute('aria-pressed')), ['true', 'false'], 'Global by default');
  b.mod.closeScheduleDialog(); await b.done;
});

test('a plain workflow\'s result carries no memoryScope key', async () => {
  const { $, done } = await openNew({ workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_default', memoryScope: 'project' });
  $('.sx-ns-ok').click();
  const out = await done;
  assert.equal('memoryScope' in out, false);
  assert.equal(out.task, 'Fix the flaky test');
});

test('After a run with Memory defragment hides the branch box and sends no sourceFromPrevious', async () => {
  const { window, $, done } = await openNew({ gitOn: true, loadOptions: async () => OPTIONS, workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_default' });
  press(window, $('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(shown($('#sx-ns-branch')), true, 'a plain workflow shows the box');
  setVal(window, $('#sx-ns-workflow'), 'wf_memory_defrag', 'change');
  assert.equal($('#sx-ns-branch').checked, true, 'the box is still checked');
  assert.equal(shown($('#sx-ns-branch')), false);
  assert.ok($('#sx-ns-branch').closest('label').hidden);
  assert.equal(bold(window.document), 'when ‘Migrate billing’ finishes', 'the sentence does not join the row');
  $('.sx-ns-ok').click();
  const out = await done;
  assert.equal(out.memoryScope, 'global');
  assert.equal('sourceFromPrevious' in out, false);
  assert.equal(out.after.id, 't9');
});

test('opened on a scoped workflow, the first focus is the pressed scope chip', async () => {
  const { doc, mod, done } = await openNew({ workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_memory_defrag', memoryScope: 'project' });
  assert.equal(doc.activeElement, doc.querySelector('.sx-ns-chip[data-scope="project"]'));
  mod.closeScheduleDialog(); await done;
  const b = await openNew({ workflows: DEFRAG_WORKFLOWS, workflowId: 'wf_default' });
  assert.equal(b.doc.activeElement, b.doc.querySelector('#sx-ns-task'), 'a plain workflow focuses the task');
  b.mod.closeScheduleDialog(); await b.done;
});

// ── PR 1923 review fixes, Task 5 (findings 10, 11) ───────────────────────────────────────────────────────────────
const FOLDER = { value: 'p:/code/plain', label: 'plain', kind: 'project', projectDir: '/code/plain', folder: true };

test('a Folder target has no branch box and sends no sourceFromPrevious', async () => {
  const a = await openNew({ gitOn: true, targets: [FOLDER, ...TARGETS], target: FOLDER.value, loadOptions: async () => OPTIONS,
    initial: { after: null, afterPolicy: 'done', sourceFromPrevious: true } });
  await tick(2);
  assert.equal(shown(a.$('#sx-ns-branch')), false, 'no branch box on a Folder target');
  assert.equal(bold(a.doc), 'when ‘Migrate billing’ finishes', 'it does not join the row');
  a.$('.sx-ns-ok').click();
  const out = await within(a.done, a.mod);
  assert.equal('sourceFromPrevious' in out, false);
  assert.deepEqual(out.target, { kind: 'project', projectDir: '/code/plain' });
  // Moving to a git target shows the box again, checked as it was.
  const b = await openNew({ gitOn: true, targets: [FOLDER, ...TARGETS], target: FOLDER.value, loadOptions: async () => OPTIONS });
  press(b.window, b.$('.sx-ns-chip[data-preset="after"]'));
  await tick(2);
  assert.equal(shown(b.$('#sx-ns-branch')), false);
  setVal(b.window, b.$('#sx-ns-project'), TARGETS[0].value, 'change');
  await tick(2);
  assert.equal(shown(b.$('#sx-ns-branch')), true);
  assert.equal(b.$('#sx-ns-branch').checked, true);
  assert.equal(bold(b.doc), 'when ‘Migrate billing’ finishes, as run 13 of that row');
  b.$('.sx-ns-ok').click();
  assert.equal((await within(b.done, b.mod)).sourceFromPrevious, true);
});

/** Open the zone field and set it to `zone`. */
const setZone = (d, zone) => {
  press(d.window, d.$('.sx-ns-change'));
  press(d.window, d.$('.sx-ns-tz-change'));
  setVal(d.window, d.$('#sx-ns-tz'), zone, 'change');
};

test('a quick pick follows a changed time zone', async () => {
  const d = await openNew();
  setZone(d, 'America/New_York');
  assert.match(d.$('.sx-ns-tz-line').textContent, /America\/New_York time/);
  press(d.window, d.$('.sx-ns-chip[data-quick="tomorrow"]'));
  assert.deepEqual([d.$('#sx-ns-date').value, d.$('#sx-ns-date-time').value], ['2026-12-12', '09:00']);
  d.$('.sx-ns-ok').click();
  assert.equal((await within(d.done, d.mod)).scheduledFor, '2026-12-12T14:00:00.000Z');
});

test('a selected quick pick moves with the zone', async () => {
  const d = await openNew();
  press(d.window, d.$('.sx-ns-chip[data-quick="hour"]'));
  assert.deepEqual([d.$('#sx-ns-date').value, d.$('#sx-ns-date-time').value], ['2026-12-11', '17:20']);
  setZone(d, 'America/New_York');
  assert.deepEqual(pressed(d.$$('.sx-ns-chip[data-quick]')), ['hour'], 'the pick stays pressed');
  assert.deepEqual([d.$('#sx-ns-date').value, d.$('#sx-ns-date-time').value], ['2026-12-11', '10:20']);
  d.$('.sx-ns-ok').click();
  assert.equal((await within(d.done, d.mod)).scheduledFor, '2026-12-11T15:20:00.000Z');
  // A date and time the person typed stay as typed, with no pick pressed.
  const t = await openNew();
  setVal(t.window, t.$('#sx-ns-date'), '2026-12-20');
  setVal(t.window, t.$('#sx-ns-date-time'), '10:00');
  setZone(t, 'America/New_York');
  assert.deepEqual(pressed(t.$$('.sx-ns-chip[data-quick]')), []);
  assert.deepEqual([t.$('#sx-ns-date').value, t.$('#sx-ns-date-time').value], ['2026-12-20', '10:00']);
  t.$('.sx-ns-ok').click();
  assert.equal((await within(t.done, t.mod)).scheduledFor, '2026-12-20T15:00:00.000Z');
});

test('a zone change redraws the quick picks: a pick that is gone in the new zone is deselected and the fields stay', async () => {
  // 00:30 UTC on Sunday Dec 13: Sunday 02:30 in Sofia, where Tomorrow and Monday are one instant (Monday drops);
  // Saturday 19:30 in New York, where all four picks exist.
  const now = Date.parse('2026-12-13T00:30:00Z');
  const ids = (d) => d.$$('.sx-ns-chip[data-quick]').map((b) => b.dataset.quick);
  const d = await openNew({}, { now });
  assert.deepEqual(ids(d), ['hour', 'tonight', 'tomorrow']);
  setZone(d, 'America/New_York');
  assert.deepEqual(ids(d), ['hour', 'tonight', 'tomorrow', 'monday'], 'the picks of the new zone');
  press(d.window, d.$('.sx-ns-chip[data-quick="monday"]'));
  assert.deepEqual([d.$('#sx-ns-date').value, d.$('#sx-ns-date-time').value], ['2026-12-14', '09:00']);
  setZone(d, TZ);
  assert.deepEqual(ids(d), ['hour', 'tonight', 'tomorrow']);
  assert.deepEqual(pressed(d.$$('.sx-ns-chip[data-quick]')), [], 'Monday is gone, so nothing is pressed');
  assert.deepEqual([d.$('#sx-ns-date').value, d.$('#sx-ns-date-time').value], ['2026-12-14', '09:00'], 'the fields stay');
  d.$('.sx-ns-ok').click();
  assert.equal((await within(d.done, d.mod)).scheduledFor, '2026-12-14T07:00:00.000Z');
});
