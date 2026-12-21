// test/ui-schedule-dialog-sync.test.mjs
// Sync before run (#527, plan D16) in the New schedule dialog's `when` mode (the New run form's Schedule… and
// Change…): the Sync block is opt-in, inside the rules panel. Only a caller that passes `sync` gets it, and the result
// carries only the controls the person actually set, so a scheduled workspace run never overrides a member's own
// onDiverged / beforeRun. (The dialog counterpart of the schedule sheet's sync rows.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';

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
  const done = mod.openScheduleDialog({ mode: 'when', now: () => NOW, tz: TZ, ...opts });
  await tick(2);
  return { doc: window.document, window, done, mod };
}
const later = '2026-12-11T17:20:00.000Z';
const SINGLE = { show: true, beforeRun: null, shownBeforeRun: true, onDiverged: 'origin' };
const options = (sel) => [...sel.options].map((o) => o.value);
const change = (win, el) => el.dispatchEvent(new win.Event('change', { bubbles: true }));

test('with sync: toggling both controls puts both in the result', async () => {
  const { doc, window, done } = await open({ initial: { scheduledFor: later }, sync: SINGLE });
  const sw = doc.getElementById('sx-ns-sync-auto');
  const sel = doc.getElementById('sx-ns-sync-diverged');
  assert.ok(sw && sel, 'the Sync block is rendered');
  assert.ok(sw.classList.contains('sw-input'), 'Auto-sync is a switch');
  assert.ok(sw.closest('#sx-ns-rules'), 'inside the rules panel');
  assert.match(doc.getElementById('sx-ns-rules').textContent, /Auto-sync before the run/);
  assert.match(doc.getElementById('sx-ns-rules').textContent, /If the base has diverged/);
  assert.equal(sw.checked, true, 'opens on what the form switch shows');
  assert.deepEqual(options(sel), ['origin', 'fail'], 'no "Project setting" when the project value is known');
  assert.deepEqual([...sel.options].map((o) => o.textContent), ['Start from origin', 'Don\'t run']);
  assert.equal(sel.value, 'origin');
  sw.checked = false; change(window, sw);
  sel.value = 'fail'; change(window, sel);
  doc.querySelector('.sx-ns-ok').click();
  const out = await done;
  assert.equal(out.scheduledFor, later);
  assert.deepEqual(out.sync, { beforeRun: false, onDiverged: 'fail' });
});

test('with sync and nothing touched (form switch untouched too): no sync key', async () => {
  const { doc, done } = await open({ initial: { scheduledFor: later }, sync: SINGLE });
  doc.querySelector('.sx-ns-ok').click();
  const out = await done;
  assert.equal(out.scheduledFor, later);
  assert.equal('sync' in out, false);
});

test('the form switch was touched (sync.beforeRun boolean): it is carried even if the dialog is not', async () => {
  const { doc, done } = await open({ initial: { scheduledFor: later },
    sync: { show: true, beforeRun: false, shownBeforeRun: false, onDiverged: 'origin' } });
  assert.equal(doc.getElementById('sx-ns-sync-auto').checked, false);
  doc.querySelector('.sx-ns-ok').click();
  assert.deepEqual((await done).sync, { beforeRun: false });
});

test('reopening: initial.sync wins over the form and is carried again', async () => {
  const { doc, done } = await open({ initial: { scheduledFor: later, sync: { beforeRun: true, onDiverged: 'fail' } },
    sync: { show: true, beforeRun: null, shownBeforeRun: false, onDiverged: 'origin' } });
  assert.equal(doc.getElementById('sx-ns-sync-auto').checked, true);
  assert.equal(doc.getElementById('sx-ns-sync-diverged').value, 'fail');
  doc.querySelector('.sx-ns-ok').click();
  assert.deepEqual((await done).sync, { beforeRun: true, onDiverged: 'fail' });
});

test('no Sync block and no sync key without the option or with show:false', async () => {
  // Each row opens its own dialog.
  await checkRows([
    { name: 'without the option: no Sync block and no sync key (every result shape unchanged)', run: async () => {
      const { doc, done } = await open({ initial: { scheduledFor: later } });
      assert.equal(doc.getElementById('sx-ns-sync-auto'), null);
      assert.equal(doc.getElementById('sx-ns-sync-diverged'), null);
      doc.querySelector('.sx-ns-ok').click();
      assert.equal('sync' in (await done), false);
    } },
    { name: 'show:false (Simple level / hidden row): no block, no key', run: async () => {
      const { doc, done } = await open({ initial: { scheduledFor: later }, sync: { ...SINGLE, show: false, beforeRun: false } });
      assert.equal(doc.getElementById('sx-ns-sync-auto'), null);
      doc.querySelector('.sx-ns-ok').click();
      assert.equal('sync' in (await done), false);
    } },
    { name: 'new and edit modes: no Sync block even with the option (it is the New run form\'s)', run: async () => {
      for (const mode of ['new', 'edit']) {
        const rule = { freq: 'daily', interval: 1, time: '03:00', tz: TZ, anchor: '2026-12-01', end: { type: 'never' } };
        const { doc, mod, done } = await open({ mode, task: 'Nightly lint', initial: { rule }, sync: SINGLE });
        assert.equal(doc.getElementById('sx-ns-sync-auto'), null, mode);
        assert.equal(doc.getElementById('sx-ns-sync-diverged'), null, mode);
        mod.closeScheduleDialog(); await done;
      }
    } },
  ]);
});

test('workspace sync (onDiverged null): untouched opens on Project setting with no key; picking a policy carries it; picking Project setting again carries nothing', async () => {
  // Each row opens its own dialog.
  await checkRows([
    { name: 'workspace (onDiverged null), dialog untouched: select opens on Project setting, result has no sync key', run: async () => {
      const { doc, done } = await open({ initial: { scheduledFor: later },
        sync: { show: true, beforeRun: null, shownBeforeRun: true, onDiverged: null } });
      const sel = doc.getElementById('sx-ns-sync-diverged');
      assert.deepEqual(options(sel), ['', 'origin', 'fail']);
      assert.equal(sel.value, '');
      assert.equal(sel.options[0].textContent, 'Project setting');
      doc.querySelector('.sx-ns-ok').click();
      assert.equal('sync' in (await done), false);
    } },
    { name: 'workspace: picking a policy carries it; picking Project setting again carries nothing', run: async () => {
      const a = await open({ initial: { scheduledFor: later }, sync: { show: true, beforeRun: null, shownBeforeRun: true, onDiverged: null } });
      const sel = a.doc.getElementById('sx-ns-sync-diverged');
      sel.value = 'origin'; change(a.window, sel);
      a.doc.querySelector('.sx-ns-ok').click();
      assert.deepEqual((await a.done).sync, { onDiverged: 'origin' });
      const b = await open({ initial: { scheduledFor: later }, sync: { show: true, beforeRun: null, shownBeforeRun: true, onDiverged: null } });
      const s2 = b.doc.getElementById('sx-ns-sync-diverged');
      s2.value = 'fail'; change(b.window, s2);
      s2.value = ''; change(b.window, s2);
      b.doc.querySelector('.sx-ns-ok').click();
      assert.equal('sync' in (await b.done), false);
    } },
  ]);
});

test('a recurring result carries sync too', async () => {
  const { doc, window, done } = await open({ sync: SINGLE });
  doc.querySelector('.sx-ns-chip[data-preset="daily"]').click();
  const sw = doc.getElementById('sx-ns-sync-auto');
  sw.checked = false; change(window, sw);
  doc.querySelector('.sx-ns-ok').click();
  const out = await done;
  assert.ok(out.repeat);
  assert.deepEqual(out.sync, { beforeRun: false });
});
