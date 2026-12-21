// test/ui-schedule-dialog-subdaily.test.mjs
// The New schedule dialog's "More than once a day": a list of times, or every N minutes/hours in an optional time
// range. The Check sentence proves the rule, the rule's own words refuse a too-close or too-often rule, and Edit
// reopens a stored step. (The dialog counterpart of the schedule sheet's sub-daily rows.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { normalizeRule } from '../src/shared/schedule/recurrence.mjs';

const dialogPath = fileURLToPath(new URL('../ui/public/scheduled-runs/schedule-dialog.mjs', import.meta.url));
const tick = (n = 1) => new Promise((r) => setTimeout(r, n));
const NOW = Date.parse('2026-12-11T14:20:00Z');
const TZ = 'Europe/Sofia';

async function open(opts) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
  const { window } = dom;
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'KeyboardEvent']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  const mod = await import(pathToFileURL(dialogPath).href + `?b=${Date.now()}_${Math.random()}`);
  const done = mod.openScheduleDialog({ now: () => NOW, tz: TZ, ...opts });
  await tick(2);
  return { doc: window.document, window, done, mod, $: (s) => window.document.querySelector(s) };
}
const setVal = (win, el, v, ev = 'input') => { el.value = v; el.dispatchEvent(new win.Event(ev, { bubbles: true })); };
const press = (win, el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
const shown = (el) => !!el && !el.closest('[hidden]');
const errText = (doc) => { const e = doc.querySelector('.sx-ns-err'); return e.hidden ? '' : e.textContent; };

test('every 15 minutes between 09:00 and 18:00 on weekdays reads its sentence and sends the step rule', async () => {
  const { doc, window, $, done } = await open({ mode: 'when' });
  press(window, $('.sx-ns-chip[data-preset="weekdays"]'));
  assert.equal(shown($('.sx-ns-sub')), false, 'hidden until asked for');
  const more = $('.sx-ns-more');
  assert.equal(more.textContent, 'More than once a day');
  press(window, more);
  assert.equal(more.textContent, 'Once a day');
  assert.equal(shown($('.sx-ns-sub')), true);
  assert.equal(shown($('.sx-ns-at-row')), false, 'the single time row leaves');
  assert.deepEqual([...$('#sx-ns-plan').options].map((o) => [o.value, o.textContent]), [['times', 'At set times'], ['step', 'Every few minutes or hours']]);
  assert.equal($('#sx-ns-plan').value, 'times', 'set times first');
  assert.equal($('#sx-ns-times').value, '02:00', 'filled with the At time');
  setVal(window, $('#sx-ns-plan'), 'step', 'change');
  assert.equal(shown($('#sx-ns-times')), false);
  assert.equal(shown($('#sx-ns-step')), true);
  assert.equal($('#sx-ns-step').value, '15');
  assert.equal($('#sx-ns-step-unit').value, 'minutes');
  assert.equal(shown($('#sx-ns-from')), false, 'the range shows once Only between is ticked');
  const between = $('.sx-ns-between input[type="checkbox"]');
  between.checked = true; between.dispatchEvent(new window.Event('change', { bubbles: true }));
  assert.equal(shown($('#sx-ns-from')), true);
  assert.equal($('.sx-ns-range-dash').textContent, '–');
  assert.equal(doc.querySelector('.sx-ns-sentence b').textContent, 'every 15 minutes, 09:00–18:00, weekdays');
  assert.deepEqual([...doc.querySelectorAll('.sx-ns-pill')].map((p) => p.textContent), ['Today 16:30', 'Today 16:45', 'Today 17:00']);
  $('.sx-ns-ok').click();
  const out = await done;
  assert.deepEqual(out.repeat.rule.step, { minutes: 15, from: '09:00', to: '18:00' });
  assert.deepEqual(out.repeat.rule.weekdays, ['mo', 'tu', 'we', 'th', 'fr']);
  assert.equal('time' in out.repeat.rule, false);
});

test('set times read every day at 09:00, 13:00 and 17:00; too close and too often show the rule\'s words', async () => {
  const { doc, window, $, mod, done } = await open({ mode: 'when' });
  press(window, $('.sx-ns-chip[data-preset="daily"]'));
  press(window, $('.sx-ns-more'));
  setVal(window, $('#sx-ns-times'), '17:00, 09:00,13:00');
  assert.equal(doc.querySelector('.sx-ns-sentence b').textContent, 'every day at 09:00, 13:00 and 17:00');
  assert.deepEqual([...doc.querySelectorAll('.sx-ns-pill')].map((p) => p.textContent), ['Today 17:00', 'Sat 09:00', 'Sat 13:00']);
  setVal(window, $('#sx-ns-times'), '09:00, 09:10');
  assert.match(errText(doc), /at least 15 minutes apart: 09:00 and 09:10 are 10 minutes apart/);
  assert.equal(doc.querySelector('.sx-ns-sentence b').textContent, 'every day at 09:00, 13:00 and 17:00', 'the last good rule stays');
  // The sheet disabled its OK here; the dialog's Set time refuses the press instead: nothing resolves, the words stay.
  press(window, $('.sx-ns-ok'));
  await tick(2);
  assert.ok(doc.getElementById('schedule-dialog'), 'a too-close rule is never set');
  assert.match(errText(doc), /at least 15 minutes apart/);
  setVal(window, $('#sx-ns-plan'), 'step', 'change');
  setVal(window, $('#sx-ns-step'), '5');
  assert.match(errText(doc), /every 5 minutes is too often/);
  // Once a day goes back to the At row, keeping the first time.
  setVal(window, $('#sx-ns-plan'), 'times', 'change');
  setVal(window, $('#sx-ns-times'), '17:00, 08:30');
  press(window, $('.sx-ns-more'));
  assert.equal(shown($('.sx-ns-sub')), false);
  assert.equal(shown($('.sx-ns-at-row')), true);
  assert.equal($('#sx-ns-at').value, '08:30', 'the first time of the day');
  assert.equal(doc.querySelector('.sx-ns-sentence b').textContent, 'every day at 08:30');
  assert.equal(errText(doc), '');
  mod.closeScheduleDialog();
  assert.equal(await done, null);
});

test('edit reopens a 120-minute step as 2 hours', async () => {
  const rule = { freq: 'daily', interval: 1, step: { minutes: 120, from: '08:00', to: '20:00' }, anchor: '2026-09-18', end: { type: 'never' }, tz: 'Europe/Berlin' };
  const { window, $, done } = await open({ mode: 'edit', task: 'Poll the queue', initial: { rule } });
  assert.equal(shown($('.sx-ns-sub')), true, 'an edited sub-daily rule opens with the controls shown');
  assert.equal($('.sx-ns-more').textContent, 'Once a day');
  assert.equal($('#sx-ns-plan').value, 'step');
  assert.equal($('#sx-ns-step').value, '2');
  assert.equal($('#sx-ns-step-unit').value, 'hours');
  assert.equal($('.sx-ns-between input').checked, true);
  assert.equal($('#sx-ns-from').value, '08:00');
  assert.equal($('#sx-ns-to').value, '20:00');
  assert.equal(window.document.querySelector('.sx-ns-sentence b').textContent, 'every 2 hours, 08:00–20:00');
  $('.sx-ns-ok').click();
  const out = await done;
  assert.deepEqual(out.repeat.rule.step, rule.step);
  assert.equal(out.repeat.rule.tz, 'Europe/Berlin', 'a stored zone stays');
  // A 60-minute step stays in minutes (hours start at 120).
  const b = await open({ mode: 'edit', task: 'x', initial: { rule: { ...rule, step: { minutes: 60, from: '00:00', to: '23:59' } } } });
  assert.equal(b.$('#sx-ns-step').value, '60');
  assert.equal(b.$('#sx-ns-step-unit').value, 'minutes');
  assert.equal(b.$('.sx-ns-between input').checked, false);
  b.mod.closeScheduleDialog(); await b.done;
});

test('edit: a stored range that starts at 00:00 or ends at 23:59 comes back as it is, and Save with nothing changed sends the stored rule', async () => {
  const base = { freq: 'daily', interval: 1, anchor: '2026-09-18', end: { type: 'never' }, tz: 'Europe/Berlin' };
  for (const [from, to] of [['00:00', '18:00'], ['08:00', '23:59']]) {
    const stored = { ...base, step: { minutes: 60, from, to } };
    const { $, done } = await open({ mode: 'edit', task: 'Poll the queue', initial: { rule: stored } });
    assert.equal($('.sx-ns-between input').checked, true, `${from}-${to}: Only between is ticked`);
    assert.equal($('#sx-ns-from').value, from);
    assert.equal($('#sx-ns-to').value, to);
    $('.sx-ns-ok').click();
    const out = await done;
    assert.deepEqual(out.repeat.rule, normalizeRule(stored).rule, `${from}-${to}: the stored rule goes back unchanged`);
  }
});
