// test/ui-activity-app.test.mjs — the top bar's Activity as app.js wires it, through the REAL app.js
// against the REAL index.html: its badge is the Runs badge's amber number, else the neutral count of new
// activity; opening writes the seen marker; a row opens its run; See all activity goes to the Runs list.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..', 'ui', 'public');
const appPath = join(root, 'app.js');
const PROJECT = '/tmp/proj';
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await tick(); };

async function boot({ history = [], runGroups = null } = {}) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  const calls = [];
  let lastWs = null;
  window.WebSocket = class { constructor() { this.readyState = 1; this._l = {}; lastWs = this; }
    send() {} close() {} addEventListener(t, fn) { (this._l[t] ||= []).push(fn); } };
  window.fetch = (u) => {
    const url = String(u);
    calls.push(url);
    const json = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
    if (url.split('?')[0] === '/api/history') return json({ pipelines: history, ghAvailable: false });
    if (url.includes('/api/projects')) return json({ projects: [{ name: 'proj', path: PROJECT, exists: true }] });
    if (runGroups && url.endsWith('/api/run-groups')) return json({ groups: runGroups });
    return json({ config: { steps: {}, customModels: [] }, models: [], efforts: [], pipelines: 0, projects: 0, workspaces: 0 });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  window.localStorage.clear();
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await tick();
  lastWs._l.open?.forEach((fn) => fn());
  const recv = (obj) => lastWs._l.message.forEach((fn) => fn({ data: JSON.stringify(obj) }));
  const $ = (s) => window.document.querySelector(s);
  const click = (s) => (typeof s === 'string' ? $(s) : s)
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  return { window, $, click, recv, calls };
}

const live = (runId, extra = {}) => ({
  runId, title: runId, projectDir: PROJECT, status: 'running', kind: 'run',
  startedAt: '10:00:00', pendingQuestion: null, ...extra,
});
const QUESTION = { id: 'q1', kind: 'clarify', questions: [{ question: 'x?', options: ['a'] }] };
const SEEN = 'worca-cc.activity.seenAt';

test('the Activity badge: the Runs badge\'s amber Needs-you number, else the neutral count of new activity, hidden at zero', async () => {
  const { window, $, recv, click } = await boot();
  const badge = () => { const n = $('#topnav-activity-n'); return [n.textContent, n.dataset.tone, n.hidden]; };
  recv({ type: 'hello', runs: [live('q1', { pendingQuestion: QUESTION }), live('r1', { startedAt: new Date(Date.now() + 5).toISOString() })] });
  await settle();
  assert.equal($('#nav-needs-count').textContent, '1', 'precondition: the sidebar counts the question');
  assert.deepEqual(badge(), ['1', 'need', false]);
  assert.equal($('#topnav-activity').title, '1 needs you');
  recv({ type: 'done', runId: 'q1', status: 'done' });
  await settle();
  assert.equal($('#nav-needs-count').hidden, true, 'precondition: nothing needs you');
  assert.deepEqual(badge(), ['1', undefined, false], 'else the neutral new-activity count (r1 started)');
  await new Promise((r) => setTimeout(r, 30));
  click('#topnav-activity');
  await settle();
  assert.equal($('#topnav-activity-n').hidden, true, 'opening drops the neutral count to 0');
  assert.ok(Number(window.localStorage.getItem(SEEN)) > Date.now() - 5000, 'and writes the seen marker');
  recv({ type: 'done', runId: 'r1', status: 'done' });
  await settle();
  assert.equal($('#topnav-activity-n').hidden, true, 'nothing new and nothing needing you: the badge is hidden');
});

test('opened, it lists Needs you then Recent; a row opens its run and closes the panel; no schedules are fetched', async () => {
  const { window, $, click, recv, calls } = await boot();
  recv({ type: 'hello', runs: [live('q1', { pendingQuestion: QUESTION }), live('r1')] });
  await settle();
  click('#topnav-activity');
  await settle();
  assert.equal($('#topnav-activity').getAttribute('aria-expanded'), 'true');
  assert.equal($('#activity-pop').hidden, false);
  assert.deepEqual([...$('#activity-pop').querySelectorAll('h3')].map((h) => h.textContent), ['Needs you', 'Recent']);
  assert.deepEqual([...$('#activity-pop').querySelectorAll('.activity-row')].map((a) => a.getAttribute('href')), ['#running/q1']);
  assert.deepEqual([...$('#activity-pop').querySelectorAll('.activity-recent-row')].map((a) => a.getAttribute('href')), ['#running/r1']);
  assert.equal(calls.some((u) => u.endsWith('/api/schedules')), false, 'the Scheduled tab and its fetch are gone');
  click($('#activity-pop .activity-row'));
  await settle();
  assert.equal(window.location.hash, '#running/q1');
  assert.equal($('#activity-pop').hidden, true);
  assert.equal($('#topnav-activity').getAttribute('aria-expanded'), 'false');
});

test('open while a run finishes and the route changes: the row leaves, a focused row keeps focus', async () => {
  const { window, $, click, recv } = await boot();
  recv({ type: 'hello', runs: [live('q1', { pendingQuestion: QUESTION }), live('q2', { pendingQuestion: QUESTION })] });
  await settle();
  click('#topnav-activity');
  await settle();
  const keys = () => [...$('#activity-pop').querySelectorAll('.activity-row')].map((a) => a.dataset.key).sort();
  assert.deepEqual(keys(), ['live:q1', 'live:q2']);
  $('#activity-pop .activity-row[data-key="live:q2"]').focus();
  recv({ type: 'done', runId: 'q1', status: 'done' });
  await settle();
  assert.deepEqual(keys(), ['live:q2'], 'the answered run leaves Needs you');
  window.location.hash = '#schedules';
  await settle();
  assert.equal($('[data-view="schedules"]').classList.contains('hidden'), false, 'precondition: the route changed');
  assert.equal($('#activity-pop').hidden, false);
  assert.equal(window.document.activeElement.dataset.key, 'live:q2');
});

test('a row routed from the Chat page opens the run page in its place', async () => {
  const { window, $, recv } = await boot();
  const key = (s) => (typeof s === 'string' ? $(s) : s)
    .dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));   // Enter: a keyboard click, no press
  recv({ type: 'hello', runs: [live('q1', { pendingQuestion: QUESTION })] });
  await settle();
  assert.equal(window.location.hash, '#chat', 'precondition: the boot page is Chat');
  key('#topnav-activity');
  await settle();
  assert.equal($('#activity-pop').hidden, false);
  key($('#activity-pop .activity-row[data-key="live:q1"]'));
  await settle();
  assert.equal(window.location.hash, '#running/q1');
  assert.equal($('#activity-pop').hidden, true);
  assert.equal($('[data-view="chat"]').classList.contains('hidden'), true, 'the Chat page gave way');
  assert.equal($('[data-view="runs"]').classList.contains('hidden'), false);
});

test('See all activity routes to the Runs list, never to the run the Runs page remembers', async () => {
  const { window, $, click, recv } = await boot();
  window.localStorage.setItem('worca-cc.runs.last', JSON.stringify({ runId: 'q1' }));   // a run this tab knows: a bare #runs would reopen it
  recv({ type: 'hello', runs: [live('q1', { pendingQuestion: QUESTION })] });
  await settle();
  window.location.hash = '#schedules';
  await settle();
  click('#topnav-activity');
  await settle();
  click($('#activity-pop .activity-foot-link'));
  await settle();
  assert.equal(window.location.hash, '#runs', 'the list, not #running/q1');
  assert.equal($('[data-view="runs"]').classList.contains('hidden'), false);
  assert.equal($('#activity-pop').hidden, true);
});

// Design builds (behind the design flag): hello lists them whether or not the flag is on, so the app passes them
// to Activity only while it is on. Activity's amber number then counts them; the Runs badge never does.
const DID = 'd_000000000001';
const H = { type: 'hello', runs: [], flags: { design: true }, design: [{ designId: DID, buildId: 'b', title: 'A', status: 'building', waiting: 1 }] };

test('a Design build with a question waiting is Activity\'s amber number (not the Runs badge\'s) and a row that opens it; the flag turning off hides it', async () => {
  const { $, click, recv } = await boot();
  const badge = () => { const n = $('#topnav-activity-n'); return [n.textContent, n.dataset.tone, n.hidden]; };
  recv(H);
  await settle();
  assert.deepEqual(badge(), ['1', 'need', false], 'a question waits: Needs you');
  assert.equal($('#nav-needs-count').hidden, true, 'the Runs badge stays runs only');
  click('#topnav-activity');
  await settle();
  const row = $(`#activity-pop .activity-row[data-key="design:${DID}"]`);
  assert.ok(row, 'the design row is listed (getRuns passes the builds)');
  assert.equal(row.getAttribute('href'), `#design/${DID}`);
  recv({ type: 'design-build', designId: DID, buildId: 'b', seq: 1, ts: 1, status: 'building', waiting: 0, stats: {} });
  await settle();
  assert.equal($(`#activity-pop .activity-row[data-key="design:${DID}"]`), null, 'the question answered: it leaves Needs you');
  assert.ok($(`#activity-pop .activity-recent-row[data-key="design:${DID}"]`), 'and shows under Recent as building');
  recv({ type: 'flags', flags: { design: false } });
  await settle();
  assert.equal($('#activity-pop').querySelector('[data-key^="design:"]'), null, 'the flag turned off: no Design rows');
});

test('with the design flag off, hello\'s builds are neither counted nor listed', async () => {
  const { $, click, recv } = await boot();
  recv({ ...H, flags: { design: false } });
  await settle();
  assert.equal($('#topnav-activity-n').hidden, true);
  click('#topnav-activity');
  await settle();
  assert.equal($('#activity-pop .activity-row[data-key^="design:"]'), null, 'a #design/<id> row would lead nowhere');
});

test('a Design build started in another tab reads "Design" until its title loads, then its name', async () => {
  const { window, $, click, recv } = await boot();
  const stub = window.fetch;
  const asked = [];
  globalThis.fetch = window.fetch = (u, init) => {
    const url = String(u);
    if (!url.startsWith('/api/design/')) return stub(u, init);
    asked.push(url);
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ design: { title: 'Landing page' } }) });
  };
  recv({ type: 'hello', runs: [], flags: { design: true }, design: [] });
  await settle();
  click('#topnav-activity');
  await settle();
  recv({ type: 'design-build', designId: 'd_000000000002', buildId: 'b2', seq: 1, ts: 1, status: 'planning', waiting: 0, stats: {} });
  const text = () => $('#activity-pop .activity-recent-row[data-key="design:d_000000000002"] .activity-recent-t')?.textContent;
  assert.equal(text(), 'Design building');
  await settle();
  assert.deepEqual([text(), asked], ['Landing page building', ['/api/design/d_000000000002']], 'the open list repaints with the loaded title');
});

test('a finished run that needs you through its stopped PR watch: Activity\'s amber number is the Runs badge\'s, and the run is listed', async () => {
  const row = { id: 'p1', projectKey: 'proj', title: 'Ship it', status: 'done', startedAt: new Date(Date.now() - 60000).toISOString(),
    mtime: new Date(Date.now() - 30000).toISOString(), watch: { status: 'needs-person', fixRuns: 1, reason: 'cap' }, pr: { url: 'https://github.com/o/r/pull/1', state: 'OPEN' } };
  const { $, recv, click } = await boot({ history: [row] });
  recv({ type: 'hello', runs: [] });
  await settle(12);
  assert.equal($('#nav-needs-count').textContent, '1', 'precondition: the Runs badge counts the stopped watch');
  assert.equal($('#topnav-activity-n').textContent, '1');
  assert.equal($('#topnav-activity-n').dataset.tone, 'need');
  click('#topnav-activity');
  await settle();
  assert.ok($('#activity-pop .activity-row[data-key="hist:proj/p1"]'), 'and the row is in Needs you');
});

test('flag off: a stopped run sequence counts once in the Activity badge and the Runs badge, and its row opens the group page', async () => {
  // Plan 04 Δ1: app.js hands the run sequences to Needs you whatever the small-runs flag (off here: no flags set).
  const stop = { position: 1, title: 'Invites', reason: 'failed', waiting: 2, alsoSkips: [], ticketId: 't1' };
  const seq = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'proj', planning: null, state: 'stopped', stop,
    members: [{ position: 1, title: 'Invites', pipelineId: 'p1', ticketId: 't1', status: 'error' },
      { position: 2, title: 'Billing', pipelineId: null, ticketId: 't2', status: null, after: 1 }] };
  const { window, $, click, recv } = await boot({ runGroups: [seq] });
  recv({ type: 'hello', runs: [live('r1')] });
  recv({ type: 'run-groups-changed' });
  await settle();
  assert.equal($('#nav-needs-count').textContent, '1', 'the Runs badge counts the stop');
  assert.deepEqual([$('#topnav-activity-n').textContent, $('#topnav-activity-n').dataset.tone], ['1', 'need']);
  click('#topnav-activity');
  await settle();
  assert.equal($('#activity-tab-needs'), null, 'no tabs: one panel');
  const rows = [...$('#activity-pop').querySelectorAll('.activity-row')];
  assert.deepEqual(rows.map((a) => [a.getAttribute('href'), a.querySelector('.activity-row-title').textContent,
    a.querySelector('.activity-row-project').textContent, a.querySelector('.activity-row-meta').textContent]),
    [['#group/seq_0a1b2c3d', 'Onboarding', 'proj', '“Invites” failed']]);
  click(rows[0]);
  await settle();
  assert.equal(window.location.hash, '#group/seq_0a1b2c3d');
});
