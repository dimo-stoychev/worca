// test/schedules-view-hold.test.mjs — #1482: a series' Run now and Skip next act once per click.
// While one of their requests is in flight, both buttons of that schedule's opened row stay disabled —
// also across a repaint mid-request (the server's schedules-changed event reloads the list) — and a
// second click is ignored, until the request and the reload after it finish.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { checkRows } from './helpers/rows.mjs';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#schedules' });
for (const k of ['document', 'location', 'DOMParser']) Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
const { createSchedulesView } = await import('../ui/public/schedules-view.mjs');

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const SOON = new Date(Date.now() + 3600_000).toISOString();
const summary = { target: 'project', workflowId: 'wf_default', prompt: 'p', source: null, sourceBranch: null, mock: false };
const SERIES = { id: 'sch_1', kind: 'recurring', title: 'Nightly', rule: { freq: 'daily', interval: 1, time: '02:00', tz: 'UTC', anchor: '2026-01-01', end: { type: 'never' } },
  sentence: 'Every day at 02:00', tz: 'UTC', overlap: 'skip', maxFailures: 3, failureStreak: 0, ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null,
  nextRunAt: SOON, lastResult: null, summary };

/** The view over one series; `held` is the one request that waits until `release()`. */
function mount(held) {
  const calls = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  globalThis.fetch = async (url, init = {}) => {
    const key = `${init.method || 'GET'} ${String(url).split('?')[0]}`;
    calls.push(key);
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    if (key === held) { await gate; return json({ status: 'queued' }); }
    if (key === 'GET /api/schedules') return json({ schedules: [SERIES], tickets: [], counts: {} });
    if (key === 'GET /api/notifications') return json({ notifications: [], unread: 0 });
    return json({});
  };
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const view = createSchedulesView({ host, msgEl: document.createElement('p'), deps: { confirmModal: async () => true, targetLabel: () => '', workflowLabel: () => '', notify: () => {} } });
  return { view, calls, release, host };
}
const ACT = { 'Run now': 'run', 'Skip next': 'skip' };
/** The opened series row's action button (re-read: a repaint rebuilds it). */
const btn = (host, text) => host.querySelector(`.sx-row[data-key="s:sch_1"] .sx-acts [data-act="${ACT[text]}"]`);
const openSeries = (host) => host.querySelector('.sx-row[data-key="s:sch_1"] .sx-row-btn').click();

test('Run now and Skip next send one request per schedule until it and the reload finish (#1482)', async () => {
  await checkRows(['Run now', 'Skip next'].map((label) => ({ name: `${label}: a double click acts once`, run: async () => {
    const verb = label === 'Run now' ? 'run-now' : 'skip-next';
    const key = `POST /api/schedules/sch_1/${verb}`;
    const m = mount(key);
    try {
      await m.view.load();
      openSeries(m.host);
      const first = btn(m.host, label);
      first.click();
      first.click();   // the second click of a double click, on the same button
      await settle();
      assert.equal(btn(m.host, 'Run now').disabled, true, 'Run now is held while the request runs');
      assert.equal(btn(m.host, 'Skip next').disabled, true, 'Skip next is held while the request runs');
      assert.equal(btn(m.host, label).getAttribute('aria-busy'), 'true', 'the pressed one reads busy');

      // A repaint mid-request keeps the hold; a click on the new button is ignored too, even one the browser lets through.
      await m.view.load();
      assert.equal(btn(m.host, label).disabled, true, 'a repaint keeps the hold');
      btn(m.host, label).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      await settle();
      assert.equal(m.calls.filter((c) => c === key).length, 1, 'one request, however many clicks');

      m.release();
      await settle();
      assert.equal(btn(m.host, 'Run now').disabled, false, 'free again once the request and reload finish');
      assert.equal(btn(m.host, 'Skip next').disabled, false);
      assert.equal(btn(m.host, label).hasAttribute('aria-busy'), false);
    } finally { m.view.destroy(); }
  } })));
});

// On a local server the request and the reload finish before a double click's second click lands
// (about 150 ms later), so the in-flight hold alone lets it through. The browser counts the clicks
// of a double click in `detail` (1, 2, ...): only its first click acts. A later single click acts again.
test('a double click acts once when the request finishes before its second click (#1482)', async () => {
  await checkRows(['Run now', 'Skip next'].map((label) => ({ name: `${label}: fast server`, run: async () => {
    const key = `POST /api/schedules/sch_1/${label === 'Run now' ? 'run-now' : 'skip-next'}`;
    const m = mount(null);
    const click = (detail) => btn(m.host, label).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
    try {
      await m.view.load();
      openSeries(m.host);
      click(1);
      await settle();
      assert.equal(btn(m.host, label).disabled, false, 'the first click finished before the second one');
      click(2);
      await settle();
      assert.equal(m.calls.filter((c) => c === key).length, 1, 'the second click of a double click is ignored');
      click(1);
      await settle();
      assert.equal(m.calls.filter((c) => c === key).length, 2, 'a later single click acts again');
    } finally { m.view.destroy(); }
  } })));
});
