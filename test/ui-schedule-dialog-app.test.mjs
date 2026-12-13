// test/ui-schedule-dialog-app.test.mjs — the New schedule dialog in the real app (new schedule dialog plan, Task 6):
// #new/schedule, the Schedules page's example cards and a repeating row's Edit open the dialog; Schedule posts
// POST /api/run with the task, the workflow, the target and the pick, toasts Scheduled and lands on the new item; a
// one-off's Change time keeps the sheet; leaving the view closes the dialog. One boot per file (useSharedApp).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const PROJECTS = [{ name: 'svc-iam', path: '/a/svc-iam', exists: true }, { name: 'web', path: '/a/web', exists: true }];
const summary = (o = {}) => ({ target: 'project', workflowId: 'wf_default', prompt: 'Do it.', source: null, sourceBranch: null, mock: false, ...o });
const ticket = (id, o = {}) => ({ id, kind: 'once', scheduleId: null, title: `Run ${id}`, projectDir: '/a/svc-iam', workspaceId: null, runAt: iso(Date.now() + 100 * MIN),
  status: 'scheduled', ifMissed: 'run', graceMin: 360, after: null, resumePipelineId: null, summary: summary(), ...o });
const series = (id, o = {}) => ({ id, kind: 'recurring', title: `Series ${id}`, projectDir: '/a/svc-iam', workspaceId: null,
  rule: { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end: { type: 'never' } }, overlap: 'skip', maxFailures: 3, failureStreak: 0,
  ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null, runsCount: 4, nextRunAt: iso(Date.now() + 5 * 3600_000), lastRun: null, summary: summary(), ...o });
const WORKFLOWS = [{ id: 'wf_default', name: 'Default' }, { id: 'wf_memory_defrag', name: 'Memory defragment' }, { id: 'wf_saved', name: 'Saved by Chat', origin: 'auto' },
  { id: 'wf_plain', name: 'Plain saved' }];

// What the server answers; each test sets its own fields (reset in beforeEach below).
const box = {};
const resetBox = () => Object.assign(box, {
  schedules: [series('sch_a')], tickets: [ticket('tk_a')], options: [], runAnswers: [], runBodies: [], patches: [], asked: [],
  workflowsHeld: null, settingsHeld: null, workspaces: [], projects: null,
});
resetBox();

const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
function handler(url, opts = {}) {
  const path = url.split('?')[0];
  const method = opts.method || 'GET';
  if (path === '/api/projects' && method === 'GET') return json({ projects: box.projects || PROJECTS });
  if (path === '/api/workflows' && method === 'GET') return box.workflowsHeld ? box.workflowsHeld.then(() => json({ workflows: WORKFLOWS })) : json({ workflows: WORKFLOWS });
  if (path === '/api/settings' && method === 'GET' && box.settingsHeld) return box.settingsHeld.then(() => json({}));
  if (path === '/api/workspaces' && method === 'GET') return json({ workspaces: box.workspaces });
  if (path === '/api/schedules' && method === 'GET') {
    return json({ schedules: box.schedules, tickets: box.tickets, chains: [], stoppedChains: [],
      counts: { scheduled: box.tickets.length, missed: 0, recurring: box.schedules.length }, defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 } });
  }
  if (path === '/api/schedules/history') return json({ starts: [] });
  if (path === '/api/schedules/after-candidates') { box.asked.push(url); return json({ runs: [], tickets: [], options: box.options }); }
  if (method === 'PATCH' && path.startsWith('/api/schedules/')) { box.patches.push([path, JSON.parse(opts.body)]); return json({ ok: true }); }
  if (path === '/api/run' && method === 'POST') {
    box.runBodies.push(JSON.parse(opts.body));
    const [body, status] = box.runAnswers.shift() || [{ runId: 'tk_new', status: 'scheduled' }, 202];
    return body === 'unreachable' ? Promise.reject(new TypeError('Failed to fetch')) : json(body, status);
  }
  return null;
}

// The page's icons parse with the global DOMParser (a browser global; the shared boot copies only a few globals).
const realDOMParser = globalThis.DOMParser;
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: handler, setup: (window) => { globalThis.DOMParser = window.DOMParser; } });
after(() => { globalThis.DOMParser = realDOMParser; });
beforeEach(() => { resetBox(); });

const doc = () => app.document;
const dialog = () => doc().getElementById('schedule-dialog');
const q = (sel) => dialog()?.querySelector(sel) || null;
const rowOf = (key) => [...doc().querySelectorAll('#schedules-page .sx-row[data-key]')].find((n) => n.dataset.key === key) || null;
const act = (key, a) => rowOf(key)?.querySelector(`.sx-acts [data-act="${a}"]`);
const pressed = (box) => [...dialog().querySelectorAll(`${box} [aria-pressed="true"]`)].map((b) => b.dataset.preset || b.dataset.day || b.dataset.quick);
const lastToast = () => [...doc().querySelectorAll('#toasts .toast')].at(-1)?.textContent || '';

async function openSchedules(hash = 'schedules') {
  app.go(hash);
  await app.settle(12);
}
function type(node, value, ev = 'input') {
  node.value = value;
  node.dispatchEvent(new app.window.Event(ev, { bubbles: true }));
}
/** The When step on Once, tomorrow at 02:00. */
function onceTomorrow() {
  const t = new Date(Date.now() + 86_400_000);
  q('[data-preset="once"]').click();
  type(q('#sx-ns-date'), `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
  type(q('#sx-ns-date-time'), '02:00');
}
async function openNew() {
  app.go('new/schedule');
  await app.settle(12);
  assert.ok(dialog(), 'the dialog opened');
}
async function cancelDialog() {
  if (!dialog()) return;
  q('.sx-ns-cancel').click();
  await app.settle(6);
}

test('an example card opens the dialog with its task and time; the after example opens After a run with the box checked', async () => {
  box.schedules = [];
  box.tickets = [];
  await openSchedules();
  doc().querySelector('#schedules-page .sx-example[data-example="links"]').click();
  await app.settle(12);
  assert.equal(app.window.location.hash, '#new');
  assert.equal(q('#sx-ns-title').textContent, 'New schedule');
  assert.equal(q('#sx-ns-task').value, 'Find broken links in the docs and fix the ones with an obvious new address.');
  assert.deepEqual(pressed('.sx-ns-presets'), ['weekly']);
  assert.deepEqual(pressed('.sx-ns-days'), ['mo']);
  assert.equal(q('#sx-ns-at').value, '07:30');
  assert.equal(doc().getElementById('prompt').value, '', 'the New run form is left alone');
  await cancelDialog();

  box.schedules = [];
  box.tickets = [];
  box.options = [{ kind: 'pipeline', id: 'p_1', title: 'Fix login', status: 'running', startsAt: null, waitsFor: null, row: null, finishedAt: null, branchGone: false }];
  await openSchedules();
  doc().querySelector('#schedules-page .sx-example[data-example="tests"]').click();
  await app.settle(12);
  assert.equal(q('#sx-ns-task').value, 'Add tests for the code the run before this one changed.');
  assert.deepEqual(pressed('.sx-ns-presets'), ['after']);
  assert.equal(q('#sx-ns-branch').checked, true, 'Start on the branch that run leaves is on');
  assert.ok(box.asked.some((u) => u.includes(`projectDir=${encodeURIComponent('/a/svc-iam')}`)), 'the options are the picked project\'s');
  assert.ok(q('.sx-ns-opt[data-key="pipeline:p_1"]'), 'the options are listed');
  await cancelDialog();
});

test('Schedule posts /api/run once with prompt, workflowId, projectDir and the pick, toasts Scheduled and lands on #schedules/t:<runId>; a series lands on #schedules/s:<id>', async () => {
  box.tickets = [ticket('tk_a'), ticket('tk_new', { title: 'Nightly deps' })];
  await openNew();
  assert.equal(doc().querySelector('section.view[data-view="new"]').classList.contains('sched-first'), true, 'no empty form behind it');
  type(q('#sx-ns-task'), 'Upgrade deps');
  type(q('#sx-ns-project'), 'p:/a/web', 'change');
  type(q('#sx-ns-workflow'), 'wf_default', 'change');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 1);
  const body = box.runBodies[0];
  assert.deepEqual(Object.keys(body).sort(), ['graceMin', 'ifMissed', 'projectDir', 'prompt', 'scheduledFor', 'workflowId']);
  assert.equal(body.prompt, 'Upgrade deps');
  assert.equal(body.workflowId, 'wf_default');
  assert.equal(body.projectDir, '/a/web');
  assert.equal(new Date(body.scheduledFor).getHours(), 2);
  assert.equal(body.ifMissed, 'run');
  assert.equal(body.graceMin, 360);
  assert.equal(dialog(), null, 'the dialog closed');
  assert.match(lastToast(), /Scheduled/);
  assert.match(lastToast(), /Starts /);
  assert.equal(app.window.location.hash, '#schedules/t:tk_new');
  assert.equal(doc().querySelector('section.view[data-view="new"]').classList.contains('sched-first'), false);
  assert.equal(rowOf('t:tk_new')?.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'its row is open');

  // A series: the 202 names its schedule.
  box.runAnswers.push([{ runId: 'tk_occ', status: 'scheduled', scheduleId: 'sch_new' }, 202]);
  box.schedules = [series('sch_a'), series('sch_new', { title: 'Nightly deps' })];
  await openNew();
  type(q('#sx-ns-task'), 'Nightly deps');
  q('[data-preset="daily"]').click();
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 2);
  assert.equal(box.runBodies[1].repeat.rule.freq, 'daily');
  assert.equal(box.runBodies[1].projectDir, '/a/svc-iam', 'the first project when New run has none picked');
  assert.equal('sourceFromPrevious' in box.runBodies[1], false);
  assert.equal(app.window.location.hash, '#schedules/s:sch_new');
});

test('the dialog starts on the New run form\'s project and leaves the form\'s pick alone', async () => {
  app.go('new');
  await app.settle(8);
  type(doc().getElementById('projectSelect'), '/a/web', 'change');
  await app.settle(4);
  app.window.localStorage.setItem('worca-cc.lastProject', 'svc-iam');   // the form's pick wins over the last project stored
  await openNew();
  assert.equal(q('#sx-ns-project').value, 'p:/a/web');
  type(q('#sx-ns-project'), 'p:/a/svc-iam', 'change');
  await cancelDialog();
  assert.equal(doc().getElementById('projectSelect').value, '/a/web', 'the form keeps its project');
});

test('After a run posts after, afterPolicy and sourceFromPrevious, and no branchGone, ifMissed or graceMin; it lands on the new ticket', async () => {
  box.options = [{ kind: 'pipeline', id: 'p_1', title: 'Fix login', status: 'running', startsAt: null, waitsFor: null, row: null, finishedAt: null, branchGone: false }];
  box.tickets = [ticket('tk_a'), ticket('tk_new', { title: 'Add tests', after: { kind: 'pipeline', id: 'p_1', policy: 'done', title: 'Fix login', status: 'running', pipelineId: 'p_1' } })];
  await openNew();
  type(q('#sx-ns-task'), 'Add tests');
  q('[data-preset="after"]').click();
  await app.settle(8);
  assert.ok(q('.sx-ns-opt[data-key="pipeline:p_1"] input').checked, 'the only run is picked');
  assert.equal(q('#sx-ns-branch').checked, true);
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 1);
  const body = box.runBodies[0];
  assert.deepEqual(Object.keys(body).sort(), ['after', 'afterPolicy', 'projectDir', 'prompt', 'sourceFromPrevious', 'workflowId']);
  assert.deepEqual(body.after, { kind: 'pipeline', id: 'p_1', title: 'Fix login' });
  assert.equal(body.afterPolicy, 'done');
  assert.equal(body.sourceFromPrevious, true);
  assert.equal(body.prompt, 'Add tests');
  assert.equal(app.window.location.hash, '#schedules/t:tk_new');
});

test('a needsPolicyAck answer asks and posts again', async () => {
  box.runAnswers.push([{ error: 'Over the team cap', needsPolicyAck: true, policy: {} }, 403]);
  box.tickets = [ticket('tk_a'), ticket('tk_new')];   // the landing needs the list to hold the new ticket
  await openNew();
  type(q('#sx-ns-task'), 'Upgrade deps');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(6);
  assert.equal(doc().getElementById('confirm-modal').classList.contains('hidden'), false, 'the prompt asks first');
  assert.equal(doc().getElementById('confirm-title').textContent, 'Continue past the team cap?');
  type(doc().querySelector('#confirm-fields input'), 'release hotfix');
  doc().getElementById('confirm-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 2);
  assert.equal(box.runBodies[1].pastTeamCap, true);
  assert.equal(box.runBodies[1].policyReason, 'release hotfix');
  assert.equal(box.runBodies[1].prompt, 'Upgrade deps');
  assert.equal(app.window.location.hash, '#schedules/t:tk_new');
});

test('a refusal shows the server\'s words in the dialog', async () => {
  box.runAnswers.push([{ error: 'That workflow is not allowed here.' }, 400]);
  await openNew();
  type(q('#sx-ns-task'), 'Upgrade deps');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.runBodies.length, 1);
  assert.ok(dialog(), 'the dialog stays open');
  assert.equal(q('.sx-ns-err').hidden, false);
  assert.equal(q('.sx-ns-err').textContent, 'That workflow is not allowed here.');
  assert.equal(q('.sx-ns-ok').disabled, false, 'Schedule can be pressed again');
  assert.equal(app.window.location.hash, '#new');
  // Worca out of reach: the dialog says so, and stays.
  box.runAnswers.push(['unreachable', 0]);
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.runBodies.length, 2);
  assert.equal(q('.sx-ns-err').textContent, 'Worca could not be reached. Try again.');
  await cancelDialog();
  assert.equal(app.window.location.hash, '#schedules');
});

test('a series row\'s Edit opens Edit schedule; Save PATCHes rule, overlap, maxFailures, ifMissed and graceMin and reloads the page', async () => {
  const RULE = { freq: 'weekly', interval: 1, weekdays: ['tu', 'th'], time: '07:45', tz, anchor: '2026-01-01', end: { type: 'never' } };
  box.schedules = [series('sch_a', { title: 'Weekly sweep', rule: RULE, overlap: 'queue', maxFailures: 5, ifMissed: 'skip', graceMin: 30 })];
  await openSchedules('schedules/s:sch_a');
  const loads = () => app.calls.filter((c) => c.url.split('?')[0] === '/api/schedules').length;
  const before = loads();
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  assert.equal(q('#sx-ns-title').textContent, 'Edit schedule');
  assert.equal(q('.sx-ns-task-text').textContent, 'Weekly sweep');
  assert.equal(q('.sx-ns-hint').textContent, 'svc-iam');
  assert.equal(q('[data-preset="once"]'), null, 'no Once in edit mode');
  assert.deepEqual(pressed('.sx-ns-days'), ['tu', 'th']);
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.patches.length, 1);
  assert.equal(box.patches[0][0], '/api/schedules/sch_a');
  const sent = box.patches[0][1];
  assert.deepEqual(Object.keys(sent).sort(), ['graceMin', 'ifMissed', 'maxFailures', 'overlap', 'rule']);
  assert.deepEqual({ freq: sent.rule.freq, weekdays: sent.rule.weekdays, time: sent.rule.time }, { freq: 'weekly', weekdays: ['tu', 'th'], time: '07:45' });
  assert.deepEqual({ overlap: sent.overlap, maxFailures: sent.maxFailures, ifMissed: sent.ifMissed, graceMin: sent.graceMin },
    { overlap: 'queue', maxFailures: 5, ifMissed: 'skip', graceMin: 30 }, 'Save with nothing changed keeps every stored value');
  assert.equal(dialog(), null);
  assert.match(lastToast(), /Schedule changed/);
  assert.ok(loads() > before, 'the page reloads after the PATCH');
  assert.equal(app.window.location.hash, '#schedules/s:sch_a', 'the page stays where it is');
});

test('a series Edit counts the runs the series has made: Ends after 10 runs on a series that ran 12 times refuses and PATCHes nothing', async () => {
  const RULE = { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end: { type: 'never' } };
  box.schedules = [series('sch_a', { title: 'Nightly', rule: RULE, runsCount: 12 })];
  await openSchedules('schedules/s:sch_a');
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  q('.sx-ns-change').click();
  const end = q('#sx-ns-end');
  end.value = 'count'; end.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  assert.equal(q('#sx-ns-count').value, '10');
  assert.equal(q('.sx-ns-err').textContent, 'This schedule has no future run.');
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.patches.length, 0, 'saved, it would end the series for good');
  assert.ok(dialog(), 'the dialog stays open');
  const count = q('#sx-ns-count');
  count.value = '20'; count.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  assert.equal(q('.sx-ns-err').hidden, true);
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.patches.length, 1);
  assert.deepEqual(box.patches[0][1].rule.end, { type: 'count', count: 20 });
  assert.equal(dialog(), null);
});

test('a series Edit that the server refuses keeps the dialog open with its words', async () => {
  const page = (url, opts = {}) => {
    if (opts.method === 'PATCH') { box.patches.push(url); return json({ error: 'That rule never runs.' }, 400); }
    return handler(url, opts);
  };
  await app.fresh({ fetchHandler: page });
  await openSchedules('schedules/s:sch_a');
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  q('.sx-ns-ok').click();
  await app.settle(12);
  assert.equal(box.patches.length, 1);
  assert.ok(dialog(), 'the dialog stays open');
  assert.equal(q('.sx-ns-err').textContent, 'That rule never runs.');
  await cancelDialog();
  assert.equal(box.patches.length, 1);
});

test('a one-off\'s Change time still opens the sheet', async () => {
  await openSchedules('schedules/t:tk_a');
  act('t:tk_a', 'change').click();
  await app.settle(4);
  assert.ok(doc().getElementById('schedule-modal'), 'the sheet');
  assert.equal(dialog(), null, 'not the dialog');
  doc().querySelector('#schedule-modal .sched-cancel').click();
  await app.settle(4);
  assert.equal(box.patches.length, 0);
});

test('leaving the view closes the dialog', async () => {
  await openNew();
  app.go('runs');
  await app.settle(8);
  assert.equal(dialog(), null, 'the dialog went with its view');
  assert.equal(app.window.location.hash, '#runs', 'and the page the person went to stays');
  assert.equal(doc().querySelector('section.view[data-view="new"]').classList.contains('sched-first'), false);
  assert.equal(box.runBodies.length, 0);

  await openSchedules('schedules/s:sch_a');
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  assert.ok(dialog());
  app.go('runs');
  await app.settle(8);
  assert.equal(dialog(), null);
  assert.equal(box.patches.length, 0);
});

test('Escape inside the dialog leaves the page where it is', async () => {
  await openSchedules('schedules/s:sch_a');
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  q('.sx-ns-ok').focus();
  q('.sx-ns-ok').dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await app.settle(6);
  assert.equal(dialog(), null, 'Escape closes an untouched dialog');
  assert.equal(app.window.location.hash, '#schedules/s:sch_a');
  assert.equal(doc().querySelector('section.view[data-view="schedules"]').classList.contains('hidden'), false);
  assert.equal(box.patches.length, 0);

  // New: Escape on the untouched dialog is a Cancel, which lands on the Schedules page.
  await openNew();
  dialog().dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await app.settle(6);
  assert.equal(dialog(), null);
  assert.equal(app.window.location.hash, '#schedules');
  assert.equal(box.runBodies.length, 0);
});

test('the dialog\'s workflows list Memory defragment at Advanced, as the New run picker does; Simple leaves it out (unless it is the form\'s workflow)', async () => {
  await app.fresh({ level: 'advanced' });
  await openNew();
  const opts = [...q('#sx-ns-workflow').options].map((o) => [o.value, o.textContent]);
  assert.deepEqual(opts.map(([v]) => v), ['wf_auto', 'wf_default', 'wf_memory_defrag', 'wf_saved', 'wf_plain']);
  assert.equal(opts[0][1], 'Auto, Worca picks');
  const picker = [...doc().getElementById('workflowSelect').options].map((o) => [o.value, o.textContent]);
  assert.deepEqual(picker.map(([v]) => v), ['wf_auto', 'wf_default', 'wf_memory_defrag', 'wf_saved', 'wf_plain']);
  assert.equal(opts[2][1], picker[2][1], 'the defragment label is the New run picker\'s');
  assert.equal([...q('#sx-ns-workflow').options].find((o) => o.value === 'wf_memory_defrag').disabled, false);
  assert.equal(picker[0][1], 'Auto', 'the New run picker keeps its own label');
  assert.equal(q('#sx-ns-workflow').value, doc().getElementById('workflowSelect').value, 'it starts on the New run form\'s workflow');
  await cancelDialog();

  // Simple: the New run picker's filter applies to the dialog too (a plain saved workflow is left out of both).
  await app.fresh({ level: 'simple' });
  await openNew();
  assert.deepEqual([...q('#sx-ns-workflow').options].map((o) => o.value), ['wf_auto', 'wf_default', 'wf_saved']);
  assert.deepEqual([...doc().getElementById('workflowSelect').options].map((o) => o.value), ['wf_auto', 'wf_default', 'wf_saved']);
  await cancelDialog();
});

test('a dialog whose lists are still loading never opens over the page the person went to', async () => {
  let release;
  box.workflowsHeld = new Promise((r) => { release = r; });
  app.go('new/schedule');
  await app.settle(6);
  assert.equal(dialog(), null, 'not yet: the workflow list is out');
  app.go('runs');
  await app.settle(4);
  release();
  await app.settle(10);
  assert.equal(dialog(), null, 'it never opens over Runs');
  assert.equal(app.window.location.hash, '#runs');
});

test('a second #new/schedule while the first is still loading opens one dialog and stays on New run', async () => {
  let release;
  box.workflowsHeld = new Promise((r) => { release = r; });
  app.go('new/schedule');
  await app.settle(4);
  app.go('new/schedule');
  await app.settle(4);
  release();
  await app.settle(12);
  assert.equal(doc().querySelectorAll('#schedule-dialog').length, 1, 'one dialog');
  assert.equal(app.window.location.hash, '#new', 'the replaced one lands nowhere');
  assert.equal(doc().querySelector('section.view[data-view="new"]').classList.contains('sched-first'), true, 'the form stays hidden behind it');
  await cancelDialog();
  assert.equal(app.window.location.hash, '#schedules');
});

test('a double press of Schedule… or Change… while the settings read is out opens one dialog and leaves the focus inside it', async () => {
  const d = doc();
  app.go('new');
  await app.settle(8);
  for (const id of ['start-menu-schedule', 'new-sched-change']) {
    let release;
    box.settingsHeld = new Promise((r) => { release = r; });
    d.getElementById(id).click();
    await app.settle(2);
    d.getElementById(id).click();
    await app.settle(2);
    assert.equal(dialog(), null, `${id}: not yet, the settings read is out`);
    release();
    box.settingsHeld = null;
    await app.settle(10);
    assert.equal(d.querySelectorAll('#schedule-dialog').length, 1, `${id}: one dialog`);
    assert.ok(dialog().contains(d.activeElement), `${id}: the focus is inside the dialog, not behind it`);
    if (id === 'start-menu-schedule') { onceTomorrow(); q('.sx-ns-ok').click(); }   // a pick waits on the form: Change… shows
    else q('.sx-ns-cancel').click();
    await app.settle(4);
    assert.equal(dialog(), null);
  }
  d.getElementById('new-sched-clear').click();
});

test('Schedule this run keeps whether the picked run\'s branch is gone, for the form\'s source branch line', async () => {
  const d = doc();
  app.go('new');
  await app.settle(8);
  type(d.getElementById('projectSelect'), '/a/svc-iam', 'change');   // the when dialog reads the form's project's runs
  await app.settle(4);
  box.options = [{ kind: 'pipeline', id: 'p_old', title: 'Old run', status: 'done', startsAt: null, waitsFor: null, row: null,
    finishedAt: iso(Date.now() - 60 * MIN), branchGone: true }];
  d.getElementById('start-menu-schedule').click();
  await app.settle(4);
  q('[data-preset="after"]').click();
  await app.settle(8);
  assert.ok(q('.sx-ns-opt[data-key="pipeline:p_old"] input').checked, 'the only run is picked');
  q('.sx-ns-ok').click();
  await app.settle(4);
  assert.equal(dialog(), null);
  assert.match(d.getElementById('new-sched-text').textContent, /its branch is gone/);
  // Change…: the list no longer holds it (kept as stored); Set time keeps the hint.
  box.options = [];
  d.getElementById('new-sched-change').click();
  await app.settle(8);
  q('.sx-ns-ok').click();
  await app.settle(4);
  assert.match(d.getElementById('new-sched-text').textContent, /its branch is gone/);
  d.getElementById('new-sched-clear').click();
});

test('at Advanced a workspace is a target too: Schedule posts its workspaceId and no projectDir', async () => {
  box.workspaces = [{ id: 'wks-alpha-00000001', name: 'Alpha WS', projectPaths: ['/a/svc-iam', '/a/web'], exists: [true, true] }];
  box.tickets = [ticket('tk_a'), ticket('tk_new', { workspaceId: 'wks-alpha-00000001', projectDir: null })];
  await app.fresh({ level: 'advanced' });
  await openNew();
  const groups = [...q('#sx-ns-project').querySelectorAll('optgroup')].map((g) => [g.label, [...g.children].map((o) => o.value)]);
  assert.deepEqual(groups, [['Projects', ['p:/a/svc-iam', 'p:/a/web']], ['Workspaces', ['w:wks-alpha-00000001']]]);
  type(q('#sx-ns-task'), 'Upgrade deps');
  type(q('#sx-ns-project'), 'w:wks-alpha-00000001', 'change');
  q('[data-preset="after"]').click();
  await app.settle(8);
  assert.ok(box.asked.some((u) => u.includes('workspaceId=wks-alpha-00000001')), 'the options are the workspace\'s');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 1);
  assert.equal(box.runBodies[0].workspaceId, 'wks-alpha-00000001');
  assert.equal('projectDir' in box.runBodies[0], false);

  // Below Advanced the workspaces this tab already loaded are not offered.
  await app.fresh({ level: 'simple' });
  await openNew();
  assert.deepEqual([...q('#sx-ns-project').querySelectorAll('optgroup')].map((g) => g.label), ['Projects']);
  await cancelDialog();
});

test('Memory defragment: Schedule posts prompt, title, workflowId, projectDir, memoryScope and guardrailsId normal with the pick, and no typed task', async () => {
  await app.fresh({ level: 'advanced' });
  await openNew();
  type(q('#sx-ns-task'), 'typed before the switch');
  type(q('#sx-ns-project'), 'p:/a/web', 'change');
  type(q('#sx-ns-workflow'), 'wf_memory_defrag', 'change');
  assert.equal(q('#sx-ns-task').hidden, true);
  q('.sx-ns-chip[data-scope="project"]').click();
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 1);
  const body = box.runBodies[0];
  assert.deepEqual(Object.keys(body).sort(), ['graceMin', 'guardrailsId', 'ifMissed', 'memoryScope', 'projectDir', 'prompt', 'scheduledFor', 'title', 'workflowId']);
  assert.equal(body.prompt, 'Defragment the memory of project web.');
  assert.equal(body.title, 'Memory defragment: web');
  assert.equal(body.memoryScope, 'project');
  assert.equal(body.workflowId, 'wf_memory_defrag');
  assert.equal(body.projectDir, '/a/web');
  assert.equal(body.guardrailsId, 'normal');
  assert.equal(dialog(), null, 'the dialog closed');

  // Global: the same host project, the global brief and title.
  await openNew();
  type(q('#sx-ns-project'), 'p:/a/web', 'change');
  type(q('#sx-ns-workflow'), 'wf_memory_defrag', 'change');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(20);
  assert.equal(box.runBodies.length, 2);
  const g = box.runBodies[1];
  assert.equal(g.prompt, 'Defragment global memory.');
  assert.equal(g.title, 'Memory defragment (global)');
  assert.equal(g.memoryScope, 'global');
  assert.equal(g.projectDir, '/a/web');
});

test('a workspace target with Memory defragment is refused in the dialog and posts nothing', async () => {
  box.workspaces = [{ id: 'wks-alpha-00000001', name: 'Alpha WS', projectPaths: ['/a/svc-iam', '/a/web'], exists: [true, true] }];
  await app.fresh({ level: 'advanced' });
  await openNew();
  type(q('#sx-ns-project'), 'w:wks-alpha-00000001', 'change');
  const opt = [...q('#sx-ns-workflow').options].find((o) => o.value === 'wf_memory_defrag');
  assert.equal(opt.disabled, false, 'listed: the target select never re-reads the list, so the dialog refuses');
  type(q('#sx-ns-workflow'), 'wf_memory_defrag', 'change');
  onceTomorrow();
  q('.sx-ns-ok').click();
  await app.settle(10);
  assert.equal(box.runBodies.length, 0);
  assert.ok(dialog(), 'the dialog stays open');
  assert.equal(q('.sx-ns-err').textContent, 'A memory defragment runs in one project. Pick a project.');
  await cancelDialog();
});

test('a Folder project and a workspace of only Folder projects are marked for the dialog: no branch box, no sourceFromPrevious', async () => {
  box.projects = [...PROJECTS, { name: 'plain', path: '/a/plain', exists: true, vcs: 'none' }];
  box.workspaces = [
    { id: 'wks-folders-00000001', name: 'Folders WS', projectPaths: ['/a/plain', '/a/plain2'], exists: [true, true], vcs: ['none', 'none'] },
    { id: 'wks-mixed-000000001', name: 'Mixed WS', projectPaths: ['/a/plain', '/a/web'], exists: [true, true], vcs: ['none', 'git'] },
  ];
  box.options = [{ kind: 'pipeline', id: 'p_1', title: 'Fix login', status: 'running', startsAt: null, waitsFor: null, row: null, finishedAt: null, branchGone: false }];
  await app.fresh({ level: 'advanced' });
  app.recv({ type: 'projects-changed' });   // the shared boot read both lists once
  app.recv({ type: 'workspaces-changed' });
  await app.settle(8);
  const pickAfter = async (target) => {
    await openNew();
    type(q('#sx-ns-task'), 'Add tests');
    type(q('#sx-ns-project'), target, 'change');
    q('[data-preset="after"]').click();
    await app.settle(8);
    assert.ok(q('.sx-ns-opt[data-key="pipeline:p_1"] input').checked, `${target}: the only run is picked`);
  };
  for (const target of ['p:/a/plain', 'w:wks-folders-00000001']) {
    box.runBodies = [];
    await pickAfter(target);
    assert.equal(q('#sx-ns-branch').closest('label').hidden, true, `${target}: no branch box`);
    q('.sx-ns-ok').click();
    await app.settle(20);
    assert.equal(box.runBodies.length, 1, `${target}: posted`);
    assert.equal('sourceFromPrevious' in box.runBodies[0], false, `${target}: no sourceFromPrevious`);
    await cancelDialog();
  }
  for (const target of ['p:/a/web', 'w:wks-mixed-000000001']) {
    await pickAfter(target);
    assert.equal(q('#sx-ns-branch').closest('label').hidden, false, `${target}: the branch box shows`);
    await cancelDialog();
  }
  box.projects = null;   // later rows keep the rig's two projects and no workspace
  box.workspaces = [];
  app.recv({ type: 'projects-changed' });
  app.recv({ type: 'workspaces-changed' });
  await app.settle(8);
});
