// test/ui-new-schedule-first.test.mjs
// Schedules › "New schedule" (#new/schedule) opens the New schedule dialog over New run: the task, the time and the
// project in one place, posted at once. New run's own Schedule… / Change… open the same dialog in its `when` mode: the
// pick waits on the New pipeline form, Start run reads as Schedule, the submit carries it, and "Start now instead" /
// the menu's "Start run now" drop it (docs/scheduled-runs.md "UI").
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { fieldErrorText } from './helpers/feedback.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));
const PROJECTS = [{ name: 'svc-iam', path: '/a/svc-iam', exists: true }];
const tick = (n = 1) => new Promise((r) => setTimeout(r, n));

async function boot(hash = '#new/schedule', { scheduleDefaults = null } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: `http://localhost:4317/${hash}` }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} addEventListener() {} };
  const runBodies = [];
  const tickets = [];   // what the server has scheduled: the Schedules page lists it
  const ctl = { settingsHold: null };   // a promise: GET /api/settings answers once it settles
  window.fetch = (url, opts) => {
    const u = String(url);
    if (u.includes('/api/projects')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ projects: PROJECTS }) });
    if (u.endsWith('/api/run') && opts && opts.method === 'POST') {
      const body = JSON.parse(opts.body);
      runBodies.push(body);
      if (body.scheduledFor) {
        tickets.push({ id: 'r-1', kind: 'once', scheduleId: null, title: body.title || 'Scheduled run', projectDir: body.projectDir || null, workspaceId: null,
          runAt: body.scheduledFor, scheduledFor: body.scheduledFor, status: 'scheduled', ifMissed: 'run', graceMin: 360,
          summary: { target: 'project', workflowId: 'wf_default', prompt: body.prompt || '', source: null, mock: false } });
      }
      return Promise.resolve({ ok: true, status: body.scheduledFor || body.repeat ? 202 : 200,
        json: async () => (body.scheduledFor || body.repeat ? { runId: 'r-1', status: 'scheduled', scheduledFor: body.scheduledFor } : { runId: 'run-1' }) });
    }
    if (u.includes('/api/schedules')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ schedules: [], tickets, counts: { scheduled: tickets.length, missed: 0, recurring: 0, unread: 0 }, defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 }, starts: [] }) });
    if (ctl.settingsHold && u.endsWith('/api/settings')) { const held = ctl.settingsHold; return held.then(() => ({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [], schedule: scheduleDefaults || {} }) })); }
    if (scheduleDefaults && u.endsWith('/api/settings')) return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [], schedule: scheduleDefaults }) });
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ config: { steps: {}, customModels: [] }, models: [], efforts: [] }) });
  };
  // DOMParser too: the Schedules page's row icons parse SVG through it (schedules-view.mjs svgIcon).
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator', 'DOMParser']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await tick(5);
  // #new/schedule opens the dialog once the project and workflow lists have answered.
  if (hash === '#new/schedule') for (let i = 0; i < 100 && !window.document.getElementById('schedule-dialog'); i++) await tick(2);
  return { window, runBodies, ctl };
}

const dialog = (window) => window.document.getElementById('schedule-dialog');
function type(window, node, value, ev = 'input') {
  node.value = value;
  node.dispatchEvent(new window.Event(ev, { bubbles: true }));
}
/** The open dialog's When on Once, tomorrow at 02:00, then its confirm button. */
function pickTomorrow(window) {
  const modal = dialog(window);
  assert.ok(modal, 'the schedule dialog is open');
  const d = new Date(Date.now() + 86_400_000);
  modal.querySelector('[data-preset="once"]').click();
  type(window, modal.querySelector('#sx-ns-date'), `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  type(window, modal.querySelector('#sx-ns-date-time'), '02:00');
  modal.querySelector('.sx-ns-ok').click();
}

test('#new/schedule opens the New schedule dialog first; the hash becomes plain #new and the empty form stays hidden behind it', async () => {
  const { window, runBodies } = await boot();
  const doc = window.document;
  const view = doc.querySelector('[data-view="new"]');
  assert.equal(view.classList.contains('hidden'), false, 'New pipeline is shown');
  assert.equal(window.location.hash, '#new', 'the intent is consumed — a reload is a plain form');
  assert.ok(view.classList.contains('sched-first'), 'the form is hidden while the dialog is up');
  const modal = dialog(window);
  assert.ok(modal, 'the dialog opened');
  assert.equal(modal.querySelector('#sx-ns-title').textContent, 'New schedule');
  assert.equal(modal.querySelector('.sx-ns-ok').textContent, 'Schedule');
  assert.equal(modal.querySelector('#sx-ns-task').value, '');
  assert.equal(modal.querySelector('#sx-ns-project').value, 'p:/a/svc-iam');
  assert.equal(doc.getElementById('schedule-modal'), null, 'never the sheet');
  assert.equal(runBodies.length, 0);
  // The dialog module outlives this boot: close it here, or the next boot's open closes it under that boot's hash.
  modal.querySelector('.sx-ns-cancel').click();
  await tick(5);
});

test('cancelling the dialog lands on #schedules and posts nothing', async () => {
  const { window, runBodies } = await boot();
  const doc = window.document;
  dialog(window).querySelector('.sx-ns-cancel').click();
  await tick(10);
  assert.equal(dialog(window), null);
  assert.equal(window.location.hash, '#schedules');
  assert.equal(doc.querySelector('[data-view="schedules"]').classList.contains('hidden'), false, 'the Schedules page shows');
  assert.equal(doc.querySelector('[data-view="new"]').classList.contains('sched-first'), false);
  assert.equal(doc.getElementById('new-sched').hidden, true, 'nothing waits on the form');
  assert.equal(runBodies.length, 0);
});

test('a plain #new never opens the dialog; the split menu\'s Schedule… opens it as Schedule this run before any prompt; Set time leaves the pick waiting on the form; Start now instead and Start run now drop it', async () => {
  const { window, runBodies } = await boot('#new');
  const doc = window.document;
  assert.equal(dialog(window), null);
  assert.equal(doc.getElementById('new-sched').hidden, true);
  assert.equal(doc.querySelector('#prompt').value, '', 'no prompt yet');
  doc.getElementById('start-menu-schedule').click();
  await tick();
  const modal = dialog(window);
  assert.ok(modal, 'the dialog opens without validating the form');
  assert.equal(modal.querySelector('#sx-ns-title').textContent, 'Schedule this run');
  assert.equal(modal.querySelector('.sx-ns-ok').textContent, 'Set time', 'the form\'s Schedule button schedules; this one only sets the time');
  assert.equal(modal.querySelector('#sx-ns-task'), null, 'no task step: the form holds the task');
  assert.match(modal.querySelector('.sx-ns-warn').textContent, /^A scheduled run is unattended\./);
  assert.equal(doc.getElementById('form-msg').textContent, '', 'no "provide a prompt" complaint');
  assert.equal(doc.getElementById('prompt').getAttribute('aria-invalid'), null, 'no field error either');
  pickTomorrow(window);
  await tick();
  assert.equal(dialog(window), null, 'the dialog closed');
  const line = doc.getElementById('new-sched');
  assert.equal(line.hidden, false);
  assert.equal(doc.getElementById('new-sched-badge').textContent, 'Scheduled');
  assert.match(doc.getElementById('new-sched-text').textContent, /^Starts ([A-Z][a-z]{2}|[A-Z][a-z]{2} \d{1,2}), 02:00$/);
  assert.equal(doc.getElementById('start-btn-label').textContent, 'Schedule');
  assert.equal(doc.getElementById('start-btn-clock').hasAttribute('hidden'), false);
  assert.equal(doc.getElementById('start-btn-play').hasAttribute('hidden'), true, 'the attribute, not the property — an <svg> has no .hidden');
  assert.equal(runBodies.length, 0, 'nothing posted yet — the task comes next');
  // Schedule with no prompt: the form's own validation still gates the POST.
  const psel = doc.querySelector('#projectSelect');
  psel.value = '/a/svc-iam';
  psel.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.querySelector('#run-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(5);
  assert.equal(runBodies.length, 0);
  assert.match(fieldErrorText(doc.querySelector('#prompt')), /prompt/i);
  assert.equal(line.hidden, false, 'the pick survives a validation error');
  // Change… opens the dialog on the pick waiting; Cancel keeps it.
  doc.getElementById('new-sched-change').click();
  await tick();
  assert.equal(dialog(window).querySelector('#sx-ns-date-time').value, '02:00', 'the waiting pick seeds it');
  dialog(window).querySelector('.sx-ns-cancel').click();
  await tick();
  assert.equal(window.location.hash, '#new', 'the when dialog never leaves New run');
  assert.equal(line.hidden, false, 'a cancelled Change… keeps the pick');
  doc.getElementById('new-sched-clear').click();
  assert.equal(line.hidden, true, 'Start now instead drops the pick');
  assert.equal(doc.getElementById('start-btn-label').textContent, 'Start run');
  doc.getElementById('new-sched-change').click();
  await tick();
  pickTomorrow(window);
  await tick();
  assert.equal(line.hidden, false);
  // The menu's "Start run now" starts NOW even with a pick waiting.
  doc.querySelector('#prompt').value = 'upgrade deps';
  doc.getElementById('start-menu-now').click();
  await tick(20);
  assert.equal(runBodies.length, 1);
  assert.equal('scheduledFor' in runBodies[0], false);
  assert.equal(line.hidden, true);
});

test('New run\'s Schedule… before the Schedules page ever loaded: the pick carries the person\'s own defaults, not the built-in ones', async () => {
  const { window, runBodies } = await boot('#new', { scheduleDefaults: { ifMissed: 'skip', graceMin: 30, maxFailures: 5 } });
  const doc = window.document;
  doc.getElementById('start-menu-schedule').click();
  await tick(5);
  pickTomorrow(window);
  await tick();
  const psel = doc.querySelector('#projectSelect');
  psel.value = '/a/svc-iam';
  psel.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.querySelector('#prompt').value = 'upgrade deps';
  doc.querySelector('#run-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  for (let i = 0; i < 50 && !runBodies.length; i++) await tick(2);
  assert.equal(runBodies.length, 1);
  assert.ok(runBodies[0].scheduledFor, 'a scheduled run');
  assert.equal(runBodies[0].ifMissed, 'skip');
  assert.equal(runBodies[0].graceMin, 30);
});

test('New run\'s Schedule…: leaving New run while the defaults are read opens no dialog over the next page', async () => {
  const { window, ctl } = await boot('#new');
  const doc = window.document;
  let release;
  ctl.settingsHold = new Promise((r) => { release = r; });
  doc.getElementById('start-menu-schedule').click();
  await tick(5);
  assert.equal(dialog(window), null, 'the defaults are still being read');
  window.location.hash = '#runs';
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await tick(5);
  ctl.settingsHold = null;
  release();
  await tick(10);
  assert.equal(window.location.hash, '#runs');
  assert.equal(dialog(window), null, 'no dialog over Runs');
  assert.equal(doc.querySelector('[data-view="new"]').classList.contains('sched-first'), false);
});

test('#new/schedule opened before the Schedules page ever loaded: Schedule posts the person\'s own defaults', async () => {
  const { window, runBodies } = await boot('#new/schedule', { scheduleDefaults: { ifMissed: 'skip', graceMin: 30, maxFailures: 5 } });
  type(window, dialog(window).querySelector('#sx-ns-task'), 'upgrade deps');
  pickTomorrow(window);
  await tick(30);
  assert.equal(runBodies.length, 1);
  assert.equal(runBodies[0].ifMissed, 'skip');
  assert.equal(runBodies[0].graceMin, 30);
});

test('Schedule a run from Schedules: the dialog posts the task once, toasts Scheduled and lands on the ticket\'s row (F-28)', async () => {
  const { window, runBodies } = await boot();
  const doc = window.document;
  const modal = dialog(window);
  type(window, modal.querySelector('#sx-ns-task'), 'upgrade deps');
  pickTomorrow(window);
  await tick(30);
  assert.equal(runBodies.length, 1);
  assert.equal(runBodies[0].prompt, 'upgrade deps');
  assert.equal(runBodies[0].projectDir, '/a/svc-iam');
  assert.match(runBodies[0].scheduledFor, /T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(runBodies[0].ifMissed, 'run');
  assert.equal('title' in runBodies[0], false, 'the run is titled by the server, as a Chat schedule is');
  const toast = [...doc.querySelectorAll('.toasts .toast')].at(-1);
  assert.match(toast.textContent, /Scheduled/);
  assert.equal(window.location.hash, '#schedules/t:r-1');
  assert.equal(doc.querySelector('[data-view="new"]').classList.contains('sched-first'), false);
  const row = doc.querySelector('#schedules-page .sx-row[data-key="t:r-1"]');
  assert.ok(row, doc.getElementById('schedules-page').textContent);
  assert.equal(row.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'its row is open');
});

test('scheduling a run toasts what was scheduled and lands on the new ticket\'s row, opened (F-25)', async () => {
  const { window, runBodies } = await boot('#new');
  const doc = window.document;
  doc.getElementById('start-menu-schedule').click();
  await tick();
  pickTomorrow(window);
  await tick();
  const psel = doc.querySelector('#projectSelect');
  psel.value = '/a/svc-iam';
  psel.dispatchEvent(new window.Event('change', { bubbles: true }));
  doc.querySelector('#title').value = 'Upgrade deps';
  doc.querySelector('#prompt').value = 'upgrade deps';
  doc.querySelector('#run-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);
  // The task, then the primary button: ONE click schedules, and the pick the dialog set rides the POST.
  assert.equal(runBodies.length, 1);
  assert.match(runBodies[0].scheduledFor, /T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'the pick rode the POST');
  assert.equal(runBodies[0].ifMissed, 'run');
  assert.equal(doc.getElementById('new-sched').hidden, true, 'the form is a plain Start run form again');
  // #555: Start reads a green "Scheduled" for BUTTON_DONE_MS; the label written meanwhile shows once idle.
  const btn = doc.getElementById('start-btn');
  assert.equal(btn.dataset.fbState, 'done');
  assert.equal(btn.textContent.trim(), 'Scheduled');
  const toast = [...doc.querySelectorAll('.toasts .toast')].at(-1);
  assert.match(toast.textContent, /Scheduled/);
  assert.match(toast.textContent, /Upgrade deps · Starts /);
  assert.equal(window.location.hash, '#schedules/t:r-1');
  const row = doc.querySelector('#schedules-page .sx-row[data-key="t:r-1"]');
  assert.ok(row, doc.getElementById('schedules-page').textContent);
  assert.equal(row.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'its row is open');
  assert.equal(row.querySelector('.sx-title-text').textContent, 'Upgrade deps');
  for (let i = 0; i < 300 && btn.dataset.fbState; i++) await tick(10);
  assert.equal(doc.getElementById('start-btn-label').parentElement, btn, 'the cached label node is back');
  assert.equal(doc.getElementById('start-btn-label').textContent, 'Start run');
});
