// test/schedules-view-notify.test.mjs — #555 §7.1: the Schedules page reports a series action's result through
// `deps.notify` (an ok toast titled by the action, an err toast on failure), or in the opened row's note for the two
// actions the row itself answers (Run now, Skip next).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#schedules' });
for (const k of ['document', 'location', 'DOMParser']) Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
const { createSchedulesView } = await import('../ui/public/schedules-view.mjs');
const { UNREACHABLE_DETAIL } = await import('../ui/public/action-errors.mjs');

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const SOON = new Date(Date.now() + 3600_000).toISOString();
const summary = { target: 'project', workflowId: 'wf_default', prompt: 'p', source: null, sourceBranch: null, mock: false };
const SERIES = { id: 'sch_1', kind: 'recurring', title: 'Nightly', rule: { freq: 'daily', interval: 1, time: '02:00', tz: 'UTC', anchor: '2026-01-01', end: { type: 'never' } },
  sentence: 'Every day at 02:00', tz: 'UTC', overlap: 'skip', maxFailures: 3, failureStreak: 0, ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null,
  nextRunAt: SOON, lastResult: null, summary };
const TICKET = { id: 't_1', kind: 'once', scheduleId: null, title: 'Upgrade', runAt: SOON, scheduledFor: SOON, status: 'scheduled', ifMissed: 'run', graceMin: 360, summary };

function mount({ routes = {} } = {}) {
  const calls = [];
  const toasts = [];
  globalThis.fetch = async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${String(url).split('?')[0]}`;
    calls.push(key);
    const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
    if (routes[key] === 'offline') throw new TypeError('Failed to fetch');
    if (Object.hasOwn(routes, key)) return json(...(typeof routes[key] === 'function' ? routes[key]() : routes[key]));
    if (key === 'GET /api/schedules') return json(200, { schedules: [SERIES], tickets: [TICKET], counts: {} });
    if (key === 'GET /api/notifications') return json(200, { notifications: [], unread: 0 });
    if (key === 'GET /api/schedules/dependents') return json(200, { dependents: [] });
    if (key.endsWith('/run-now')) return json(200, { status: 'queued' });
    return json(200, {});
  };
  const host = document.createElement('div');
  const msgEl = document.createElement('p');
  document.body.replaceChildren(host, msgEl);
  const deps = { confirmModal: async () => true, targetLabel: () => '', workflowLabel: () => '', notify: (o) => toasts.push(o) };
  const view = createSchedulesView({ host, msgEl, deps });
  return { view, toasts, msgEl, calls, host };
}
const row = (host, key) => [...host.querySelectorAll('.sx-row[data-key]')].find((r) => r.dataset.key === key);
/** Open a row once; later lookups re-read it (each repaint rebuilds it, open). */
const open = (host, key) => row(host, key).querySelector('.sx-row-btn').click();
const act = (host, key, name) => row(host, key).querySelector(`.sx-acts [data-act="${name}"]`);
const note = (host, key) => row(host, key).querySelector('.sx-note')?.textContent ?? '';

test('Pause, Resume and Delete toast their okText; Run now and Skip next say it in the row\'s note; a failed action is an err toast', async () => {
  await checkRows([
    { name: 'Pause, Resume and Delete toast their okText; Run now and Skip next a row note, no toast', run: async () => {
      const later = new Date(Date.parse(SOON) + 86400_000).toISOString();
      let series = SERIES;
      const m = mount({ routes: {
        'GET /api/schedules': () => [200, { schedules: [series], tickets: [TICKET], counts: {} }],
        'POST /api/schedules/sch_1/pause': () => { series = { ...SERIES, status: 'paused', pauseReason: 'user', nextRunAt: null }; return [200, {}]; },
        'POST /api/schedules/sch_1/resume': () => { series = SERIES; return [200, {}]; },
        'POST /api/schedules/sch_1/skip-next': () => { series = { ...SERIES, nextRunAt: later }; return [200, {}]; },
      } });
      await m.view.load();
      open(m.host, 's:sch_1');
      row(m.host, 's:sch_1').querySelector('.sx-onoff .switch').click();
      await settle();
      assert.equal(row(m.host, 's:sch_1').querySelector('.sx-onoff').textContent, 'Off');
      row(m.host, 's:sch_1').querySelector('.sx-onoff .switch').click();
      await settle();
      act(m.host, 's:sch_1', 'run').click();
      await settle();
      assert.equal(note(m.host, 's:sch_1'), 'Extra run started.');
      assert.equal(row(m.host, 's:sch_1').querySelector('.sx-note').getAttribute('role'), 'status');
      act(m.host, 's:sch_1', 'skip').click();
      await settle();
      const at = Date.parse(later);
      const p = (n) => String(n).padStart(2, '0');
      const d = new Date(at);
      const words = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]}, ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]} ${d.getDate()}`;
      assert.equal(note(m.host, 's:sch_1'), `Skipped. Next: ${words} at ${p(d.getHours())}:${p(d.getMinutes())}.`, 'read from the reloaded series');
      act(m.host, 's:sch_1', 'delete').click();
      await settle();
      assert.deepEqual(m.toasts, ['Paused', 'Resumed', 'Schedule deleted'].map((title) => ({ tone: 'ok', title, detail: '' })));
      assert.equal(m.msgEl.textContent, '');
      m.view.destroy();
    } },
    { name: 'a failed action is an err toast', run: async () => {
      const m = mount({ routes: { 'POST /api/schedules/sch_1/skip-next': [409, { error: 'nothing to skip' }] } });
      await m.view.load();
      open(m.host, 's:sch_1');
      act(m.host, 's:sch_1', 'skip').click();
      await settle();
      assert.deepEqual(m.toasts, [{ tone: 'err', title: 'nothing to skip', detail: '' }]);
      assert.equal(note(m.host, 's:sch_1'), '', 'no note on a failure');
      assert.equal(m.msgEl.textContent, '');
      m.view.destroy();
    } },
  ]);
});

test('a waiting run\'s Cancel and Run now failures say what failed and the next step (D8)', async () => {
  await checkRows([
    { name: 'Cancel with the server unreachable', run: async () => {
      const m = mount({ routes: { 'DELETE /api/schedules/t_1': 'offline' } });
      await m.view.load();
      open(m.host, 't:t_1');
      act(m.host, 't:t_1', 'cancel').click();
      await settle();
      assert.deepEqual(m.toasts, [{ tone: 'err', title: 'Could not cancel the waiting run', detail: UNREACHABLE_DETAIL }]);
      assert.equal(m.msgEl.textContent, '');
      m.view.destroy();
    } },
    { name: 'Run now answered 404', run: async () => {
      const m = mount({ routes: { 'POST /api/schedules/t_1/run-now': [404, { error: 'no such ticket' }] } });
      await m.view.load();
      open(m.host, 't:t_1');
      act(m.host, 't:t_1', 'run').click();
      await settle();
      assert.deepEqual(m.toasts, [{ tone: 'err', title: 'Could not start the run now', detail: 'no such ticket. Reload the list to see what is there now.' }]);
      m.view.destroy();
    } },
    { name: 'a repeating schedule\'s Run now with the server unreachable', run: async () => {
      const m = mount({ routes: { 'POST /api/schedules/sch_1/run-now': 'offline' } });
      await m.view.load();
      open(m.host, 's:sch_1');
      act(m.host, 's:sch_1', 'run').click();
      await settle();
      assert.deepEqual(m.toasts, [{ tone: 'err', title: 'Could not start the run now', detail: UNREACHABLE_DETAIL }]);
      assert.equal(m.msgEl.textContent, '');
      m.view.destroy();
    } },
    { name: 'a missed run\'s Run now in Needs you with the server unreachable', run: async () => {
      const missed = { ...TICKET, id: 't_m', status: 'missed' };
      const n = { id: 'n_1', kind: 'missed', severity: 'problem', ticketId: 't_m', scheduleId: null, createdAt: SOON, title: 'Upgrade', resolvedAt: null };
      const m = mount({ routes: {
        'GET /api/schedules': [200, { schedules: [], tickets: [missed], counts: {} }],
        'GET /api/notifications': [200, { notifications: [n], unread: 1 }],
        'POST /api/schedules/t_m/run-now': 'offline',
      } });
      await m.view.load();
      m.host.querySelector('.sx-need [data-act="run"]').click();
      await settle();
      assert.deepEqual(m.toasts, [{ tone: 'err', title: 'Could not start the run now', detail: UNREACHABLE_DETAIL }]);
      assert.equal(m.calls.filter((c) => c.endsWith('/resolve')).length, 0, 'a failed action resolves nothing');
      m.view.destroy();
    } },
  ]);
});
