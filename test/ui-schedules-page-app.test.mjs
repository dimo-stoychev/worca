// test/ui-schedules-page-app.test.mjs — the Schedules page in the real app (schedules page plan, 2026-12-12, Task 6):
// app.js mounts createSchedulesView on #schedules-page, routes #schedules, the item links (#schedules/t:<id>,
// #schedules/s:<id>) and the old tab links, lands a scheduled New run on its row, repaints after a run-groups load,
// follows Mark all read in the sidebar badge, and hands an example card to New run (#new/schedule).
// One boot per file (useSharedApp). The view keeps its own state across tests (the open row, the last data), so the
// rows run in file order.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const PROJECTS = [{ key: 'svc-iam', name: 'svc-iam', path: '/a/svc-iam', exists: true }];
const summary = (o = {}) => ({ target: 'project', workflowId: 'wf_default', prompt: 'Do it.', source: null, sourceBranch: null, mock: false, ...o });
const ticket = (id, o = {}) => ({ id, kind: 'once', scheduleId: null, title: `Run ${id}`, projectDir: '/a/svc-iam', workspaceId: null, runAt: iso(Date.now() + 100 * MIN),
  status: 'scheduled', ifMissed: 'run', graceMin: 360, after: null, resumePipelineId: null, summary: summary(), ...o });
const series = (id, o = {}) => ({ id, kind: 'recurring', title: `Series ${id}`, projectDir: '/a/svc-iam', workspaceId: null,
  rule: { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end: { type: 'never' } }, overlap: 'skip', maxFailures: 3, failureStreak: 0,
  ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null, runsCount: 4, nextRunAt: iso(Date.now() + 5 * 3600_000), lastRun: null, summary: summary(), ...o });
const notice = (id, o = {}) => ({ id, scope: 'schedule', severity: 'info', kind: 'completed', scheduleId: null, ticketId: null, pipelineId: null, projectDir: '/a/svc-iam',
  title: 'A run', message: 'finished.', createdAt: iso(Date.now() - 30 * MIN), readAt: null, resolvedAt: null, unread: true, ...o });

// What the server answers; each test sets its own fields (reset in beforeEach below).
const box = {};
const resetBox = () => Object.assign(box, { schedules: [series('sch_a')], tickets: [ticket('tk_a')], chains: [], stoppedChains: [], starts: [], feed: [], groups: [], runAnswer: null, posts: [] });
resetBox();

const json = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
function handler(url, opts = {}) {
  const path = url.split('?')[0];
  const method = opts.method || 'GET';
  if (path === '/api/projects' && method === 'GET') return json({ projects: PROJECTS });
  if (path === '/api/run-groups') return json({ groups: box.groups });
  if (path === '/api/schedules' && method === 'GET') {
    return json({ schedules: box.schedules, tickets: box.tickets, chains: box.chains, stoppedChains: box.stoppedChains,
      counts: { scheduled: box.tickets.length, missed: 0, recurring: box.schedules.length }, defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 } });
  }
  if (path === '/api/schedules/history') return json({ starts: box.starts });
  if (path === '/api/notifications' && method === 'GET') {
    const open = (n) => !n.resolvedAt;
    return json({ notifications: url.includes('problems=1') ? box.feed.filter((n) => n.severity === 'problem' && open(n)) : box.feed,
      unread: box.feed.filter((n) => n.unread && open(n)).length });
  }
  if (path === '/api/notifications/read-all' && method === 'POST') {
    box.posts.push(path);
    for (const n of box.feed) { n.unread = false; n.readAt = iso(Date.now()); }
    return json({ ok: true });
  }
  if (path === '/api/run' && method === 'POST') {
    box.posts.push(path);
    return json(box.runAnswer, 202);
  }
  return null;
}

// The page's icons parse with the global DOMParser (a browser global; the shared boot copies only a few globals).
const realDOMParser = globalThis.DOMParser;
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: handler, setup: (window) => { globalThis.DOMParser = window.DOMParser; } });
after(() => { globalThis.DOMParser = realDOMParser; });
beforeEach(() => { resetBox(); });

const doc = () => app.document;
const view = () => doc().querySelector('section.view[data-view="schedules"]');
const done = () => view().querySelector('#sx-done');
const pastStart = (id, ago = 60 * MIN) => ({ ticketId: id, scheduleId: null, title: `Past ${id}`, projectDir: '/a/svc-iam', workspaceId: null, pipelineId: `p_${id}`, extraRun: false,
  at: iso(Date.now() - ago), startedAt: iso(Date.now() - ago), outcome: 'finished', durationMs: 9 * MIN, late: null, resolved: true });
const rowOf = (key) => [...doc().querySelectorAll('#schedules-page .sx-row[data-key]')].find((n) => n.dataset.key === key) || null;

async function openSchedules(hash = 'schedules') {
  app.go(hash);
  await app.settle(12);
}

const dialog = () => doc().getElementById('schedule-dialog');
const dq = (sel) => dialog()?.querySelector(sel) || null;
const pressedIn = (sel) => [...dialog().querySelectorAll(`${sel} [aria-pressed="true"]`)].map((b) => b.dataset.preset || b.dataset.day);
/** Set the open dialog to a one-off run tomorrow at 02:00 and confirm it (test/ui-new-schedule-first.test.mjs). */
function pickTomorrow(window) {
  const modal = dialog();
  assert.ok(modal, 'the schedule dialog is open');
  const t = new Date(Date.now() + 86_400_000);
  const set = (node, v) => { node.value = v; node.dispatchEvent(new window.Event('input', { bubbles: true })); };
  modal.querySelector('[data-preset="once"]').click();
  set(modal.querySelector('#sx-ns-date'), `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`);
  set(modal.querySelector('#sx-ns-date-time'), '02:00');
  modal.querySelector('.sx-ns-ok').click();
}

/** New run: Schedule… first, then the task, then Schedule — the 202 answer comes from box.runAnswer. */
async function scheduleFromNewRun(title) {
  const { window } = app;
  const d = window.document;
  app.go('new');
  await app.settle(8);
  d.getElementById('start-menu-schedule').click();
  await app.settle(3);
  pickTomorrow(window);
  await app.settle(3);
  const psel = d.querySelector('#projectSelect');
  psel.value = '/a/svc-iam';
  psel.dispatchEvent(new window.Event('change', { bubbles: true }));
  await app.settle(4);
  d.querySelector('#title').value = title;
  d.querySelector('#prompt').value = 'upgrade deps';
  d.querySelector('#run-form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await app.settle(20);
}

test('#schedules lands on the page; Done lists what ran under the waiting runs, with no press', async () => {
  box.starts = [pastStart('tk_p1'), pastStart('tk_p2', 90 * MIN)];
  await openSchedules();
  assert.equal(view().classList.contains('hidden'), false, 'the Schedules page shows');
  assert.equal(app.window.location.hash, '#schedules');
  assert.ok(doc().querySelector('#schedules-page > section.sx-table'), 'the view drew its timetable into #schedules-page');
  assert.deepEqual([...doc().querySelectorAll('#schedules-page .sx-part h2')].map((x) => x.textContent), ['At a time', 'Done']);
  assert.deepEqual([...done().querySelectorAll('.sx-row')].map((n) => n.dataset.key), ['h:tk_p1', 'h:tk_p2'], 'newest first');
  assert.equal(done().querySelector('[data-act="more"]'), null, 'two rows: nothing more to load');
  assert.equal(view().querySelector('.sx-earlier'), null, 'the Earlier strip is gone');
  assert.ok(rowOf('s:sch_a') && rowOf('t:tk_a'), 'the series and the one-off are rows');
  assert.equal(rowOf('t:tk_a').querySelector('.sx-project').textContent, 'svc-iam', 'projectLabel: the name alone, no kind');
  assert.match(doc().getElementById('schedules-headline').textContent, /^Next run starts in /);
  assert.equal(doc().getElementById('schedules-tabs'), null, 'the tab strip is gone');
});

test('old tab links redirect: once and repeating to #schedules, activity to #schedules with the focus on Done', async () => {
  box.starts = [pastStart('tk_p1')];
  for (const old of ['schedules/once', 'schedules/repeating']) {
    await openSchedules(old);
    assert.equal(app.window.location.hash, '#schedules', `${old} lands on the page`);
    assert.equal(view().classList.contains('hidden'), false);
    assert.ok(rowOf('s:sch_a'), `${old} never shows a blank view`);
    assert.notEqual(doc().activeElement, done().querySelector('.sx-part h2'), `${old} leaves the focus alone`);
  }
  await openSchedules('schedules/activity');
  assert.equal(app.window.location.hash, '#schedules');
  assert.equal(doc().activeElement, done().querySelector('.sx-part h2'), 'the old Activity tab goes to Done');
});

test('#schedules/s:<id> opens that series\' row', async () => {
  box.schedules = [series('sch_a'), series('sch_b', { title: 'Nightly sweep' })];
  await openSchedules('schedules/s:sch_b');
  assert.equal(app.window.location.hash, '#schedules/s:sch_b', 'a known row keeps its link');
  const row = rowOf('s:sch_b');
  assert.ok(row, 'the series is a row');
  assert.equal(row.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'that row is open');
  assert.ok(row.querySelector('.sx-open'), 'its body is drawn');
  assert.equal(rowOf('s:sch_a').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'false', 'no other row opened');
  // A ticket link opens a ticket row the same way.
  await openSchedules('schedules/t:tk_a');
  assert.equal(rowOf('t:tk_a').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
  assert.equal(rowOf('s:sch_b').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'false', 'the one open before closed');
});

test('a scheduled New run submit lands on its row, opened: a one-off by ticket, a series by schedule', async () => {
  box.runAnswer = { runId: 'tk_new', status: 'scheduled', scheduledFor: iso(Date.now() + 86_400_000) };
  box.tickets = [ticket('tk_a'), ticket('tk_new', { title: 'Upgrade deps' })];
  await scheduleFromNewRun('Upgrade deps');
  assert.deepEqual(box.posts, ['/api/run']);
  assert.equal(app.window.location.hash, '#schedules/t:tk_new', 'a one-off lands on its ticket');
  assert.equal(view().classList.contains('hidden'), false);
  assert.equal(rowOf('t:tk_new').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'its row is open');

  // A series: the 202 names the schedule; the landing hash is the series', never the first occurrence's ticket.
  box.posts.length = 0;
  box.runAnswer = { runId: 'tk_occ', status: 'scheduled', scheduledFor: iso(Date.now() + 86_400_000), scheduleId: 'sch_new', sentence: 'Every day at 02:00' };
  box.schedules = [series('sch_a'), series('sch_new', { title: 'Nightly deps' })];
  await scheduleFromNewRun('Nightly deps');
  assert.deepEqual(box.posts, ['/api/run']);
  assert.equal(app.window.location.hash, '#schedules/s:sch_new', 'a series lands on its schedule');
  assert.equal(rowOf('s:sch_new').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
});

test('the sidebar\'s unread badge drops after Mark all read', async () => {
  box.feed = [notice(7)];
  await openSchedules();
  const badge = doc().getElementById('nav-schedules-unread');
  assert.equal(badge.hidden, false, 'one unread notice shows in the sidebar');
  assert.equal(badge.textContent, '1');
  const mark = done().querySelector('.sx-mark-read');
  assert.ok(mark, 'Done offers Mark all read');
  mark.click();
  await app.settle(12);
  assert.deepEqual(box.posts, ['/api/notifications/read-all']);
  assert.equal(badge.hidden, true, 'the badge dropped');
  assert.equal(doc().querySelector('#schedules-page .sx-mark-read'), null);
});

test('a pipelines-changed frame reloads the open page once, a second later (Done follows a finished run)', async () => {
  await openSchedules();
  const loads = () => app.calls.filter((c) => c.url.split('?')[0] === '/api/schedules').length;
  const before = loads();
  app.recv({ type: 'pipelines-changed' });
  await app.settle(2);
  app.recv({ type: 'pipelines-changed' });
  await app.settle(2);
  assert.equal(loads(), before, 'not at once');
  await new Promise((r) => setTimeout(r, 1100));
  await app.settle(6);
  assert.equal(loads(), before + 1, 'two frames, one reload');
  assert.ok(app.calls.some((c) => c.url.startsWith('/api/schedules/history')), 'with the past starts');
  // Off the page, a frame reloads nothing.
  app.go('new');
  await app.settle(6);
  const off = loads();
  app.recv({ type: 'pipelines-changed' });
  await new Promise((r) => setTimeout(r, 1100));
  await app.settle(4);
  assert.equal(loads(), off);
});

test('a run-groups load repaints the page\'s sequences', async () => {
  // The sequence's waiting members are tickets the server lists; the group itself comes later, with run-groups.
  const AFTER = '9999-12-31T00:00:00.000Z';
  box.tickets = [3, 4].map((k) => ticket(`tk_s${k}`, { title: `S ${k}`, runAt: AFTER, sourceFromPrevious: true,
    after: { kind: 'ticket', id: `tk_s${k - 1}`, policy: 'hold', title: 'prev', status: 'running', pipelineId: null } }));
  box.schedules = [];
  await openSchedules();
  const seqNode = () => [...doc().querySelectorAll('#schedules-page .sx-chain')].find((n) => n.dataset.chain === 'seq:g_seq') || null;
  assert.equal(seqNode(), null, 'no sequence before its group loads');
  box.groups = [{ id: 'g_seq', kind: 'sequence', title: 'Billing rework', projectKey: 'svc-iam', planning: null, state: 'working', stop: null, members: [
    { position: 1, title: 'S one', pipelineId: 'p_s1', ticketId: 'tk_s1', status: 'done', pr: null, ticket: null, after: null, adhoc: false },
    { position: 2, title: 'S two', pipelineId: 'p_s2', ticketId: 'tk_s2', status: 'running', pr: null, ticket: null, after: null, adhoc: false },
    { position: 3, title: 'S 3', pipelineId: null, ticketId: 'tk_s3', status: null, pr: null, ticket: { id: 'tk_s3', status: 'scheduled', runAt: null, after: true, held: false }, after: 1, adhoc: false },
    { position: 4, title: 'S 4', pipelineId: null, ticketId: 'tk_s4', status: null, pr: null, ticket: { id: 'tk_s4', status: 'scheduled', runAt: null, after: true, held: false }, after: 2, adhoc: false },
  ] }];
  const before = app.calls.filter((c) => c.url.split('?')[0] === '/api/schedules').length;
  app.recv({ type: 'run-groups-changed' });
  await app.settle(10);
  assert.equal(app.calls.filter((c) => c.url.split('?')[0] === '/api/schedules').length, before, 'the page repaints from what it holds: no reload');
  assert.ok(seqNode(), 'the sequence is drawn once the groups land');
});

test('a line head\'s Open run in the real app: a sequence\'s run by its project key, a chain\'s by its folder', async () => {
  const AFTER = '9999-12-31T00:00:00.000Z';
  box.schedules = [];
  // A sequence names no folder, only its project's key (no project of that key is registered here).
  box.tickets = [3, 4].map((k) => ticket(`tk_q${k}`, { title: `Q ${k}`, runAt: AFTER, sourceFromPrevious: true,
    after: { kind: 'ticket', id: `tk_q${k - 1}`, policy: 'hold', title: 'prev', status: 'running', pipelineId: null } }));
  box.groups = [{ id: 'g_q', kind: 'sequence', title: 'Rework', projectKey: 'billing-svc', planning: null, state: 'working', stop: null, members: [
    { position: 1, title: 'Q one', pipelineId: 'p_q1', ticketId: 'tk_q1', status: 'done', pr: null, ticket: null, after: null, adhoc: false },
    { position: 2, title: 'Q two', pipelineId: 'p_q2', ticketId: 'tk_q2', status: 'running', pr: null, ticket: null, after: 1, adhoc: false },
    { position: 3, title: 'Q 3', pipelineId: null, ticketId: 'tk_q3', status: null, pr: null, ticket: { id: 'tk_q3', status: 'scheduled', runAt: null, after: true, held: false }, after: 2, adhoc: false },
    { position: 4, title: 'Q 4', pipelineId: null, ticketId: 'tk_q4', status: null, pr: null, ticket: { id: 'tk_q4', status: 'scheduled', runAt: null, after: true, held: false }, after: 3, adhoc: false },
  ] }];
  await openSchedules();
  app.recv({ type: 'run-groups-changed' });
  await app.settle(10);
  const headOpen = (key) => [...doc().querySelectorAll('#schedules-page .sx-chain')].find((n) => n.dataset.chain === key)?.querySelector('.sx-line-head .sx-line-open') || null;
  assert.ok(headOpen('seq:g_q'), 'the sequence line has its head');
  headOpen('seq:g_q').click();
  await app.settle(4);
  assert.equal(app.window.location.hash, '#history/billing-svc/p_q2');
  // A plain chain's head opens by the folder of its run's project (its own key names another project here).
  box.groups = [];
  box.tickets = [ticket('tk_k2', { title: 'K two', runAt: AFTER, after: { kind: 'ticket', id: 'tk_k1', policy: 'done', title: 'K one', status: 'running', pipelineId: 'p_k1' } })];
  box.chains = [{ id: 't:tk_k1', title: 'K one', members: [
    { ticketId: 'tk_k1', pipelineId: 'p_k1', title: 'K one', state: 'current', projectKey: 'elsewhere', historyKey: null, workspaceId: null, projectDir: '/a/svc-iam', after: null, waitsFor: null },
    { ticketId: 'tk_k2', pipelineId: null, title: 'K two', state: 'waiting', projectKey: 'elsewhere', historyKey: null, workspaceId: null, projectDir: '/a/svc-iam', after: 1, waitsFor: null }] }];
  await openSchedules();
  headOpen('t:tk_k1').click();
  await app.settle(4);
  assert.equal(app.window.location.hash, '#history/svc-iam/p_k1');
});

test('a series\' Edit opens the dialog and a ticket\'s Change the sheet from app.js and PATCH its answer; a chained ticket keeps its After side', async () => {
  const AFTER = '9999-12-31T00:00:00.000Z';
  // Stored run rules that differ from every default the sheet falls back to (02:00, skip, 3, run, 360): a sheet seeded
  // with less than what is stored would PATCH the defaults over them (review cycle 1, M15).
  const RULE = { freq: 'weekly', interval: 1, weekdays: ['tu', 'th'], time: '07:45', tz, anchor: '2026-01-01', end: { type: 'never' } };
  box.schedules = [series('sch_a', { rule: RULE, overlap: 'queue', maxFailures: 0, ifMissed: 'skip', graceMin: 30 })];
  const AT = iso(Math.ceil((Date.now() + 100 * MIN) / MIN) * MIN);
  box.tickets = [ticket('tk_a', { runAt: AT, ifMissed: 'skip', graceMin: 120 }), ticket('tk_c2', { title: 'C two', runAt: AFTER, sourceFromPrevious: true,
    after: { kind: 'ticket', id: 'tk_c1', policy: 'done', title: 'C one', status: 'running', pipelineId: 'p_c1' } })];
  box.chains = [{ id: 'p:p_c1', title: 'C one', members: [
    { ticketId: 'tk_c1', pipelineId: 'p_c1', title: 'C one', state: 'current', projectKey: 'svc-iam', workspaceId: null, projectDir: '/a/svc-iam', after: null, waitsFor: null },
    { ticketId: 'tk_c2', pipelineId: null, title: 'C two', state: 'waiting', projectKey: 'svc-iam', workspaceId: null, projectDir: '/a/svc-iam', after: 1, waitsFor: null },
  ] }];
  const patches = [];
  const asked = [];
  const page = (url, opts = {}) => {
    const path = url.split('?')[0];
    if (path === '/api/schedules/after-candidates') { asked.push(url); return json({ runs: [], tickets: [] }); }
    if (opts.method === 'PATCH' && path.startsWith('/api/schedules/')) { patches.push([path, JSON.parse(opts.body)]); return json({ ok: true }); }
    return handler(url, opts);
  };
  await app.fresh({ fetchHandler: page });
  const act = (key, a) => rowOf(key)?.querySelector(`.sx-acts [data-act="${a}"]`);
  const title = () => doc().getElementById('sched-title')?.textContent;
  const dialogTitle = () => doc().getElementById('sx-ns-title')?.textContent;

  const loads = () => app.calls.filter((c) => c.url.split('?')[0] === '/api/schedules').length;
  await openSchedules('schedules/s:sch_a');
  const beforeEdit = loads();
  act('s:sch_a', 'edit').click();
  await app.settle(4);
  assert.equal(dialogTitle(), 'Edit schedule', 'the series opens the New schedule dialog in edit mode');
  assert.equal(doc().getElementById('schedule-modal'), null, 'not the sheet');
  dq('.sx-ns-ok').click();
  await app.settle(10);
  assert.equal(patches.length, 1);
  assert.equal(patches[0][0], '/api/schedules/sch_a');
  assert.deepEqual(Object.keys(patches[0][1]).sort(), ['graceMin', 'ifMissed', 'maxFailures', 'overlap', 'rule']);
  assert.deepEqual({ ...patches[0][1], rule: { freq: patches[0][1].rule.freq, weekdays: patches[0][1].rule.weekdays, time: patches[0][1].rule.time } },
    { rule: { freq: 'weekly', weekdays: ['tu', 'th'], time: '07:45' }, overlap: 'queue', maxFailures: 0, ifMissed: 'skip', graceMin: 30 },
    'Save with nothing changed keeps every stored value');
  assert.match([...doc().querySelectorAll('#toasts .toast')].at(-1)?.textContent || '', /Schedule changed/);
  assert.ok(loads() > beforeEdit, 'the page reloads after the PATCH');

  await openSchedules('schedules/t:tk_a');
  act('t:tk_a', 'change').click();
  await app.settle(4);
  assert.equal(title(), 'Change when it starts', 'a one-off opens the ticket sheet with its After side on offer');
  doc().querySelector('#schedule-modal .sched-ok').click();
  await app.settle(10);
  assert.equal(patches.length, 2);
  assert.equal(patches[1][0], '/api/schedules/tk_a');
  assert.deepEqual(patches[1][1], { scheduledFor: AT, ifMissed: 'skip', graceMin: 120 }, 'the stored time and run rules ride the PATCH unchanged');

  // A chained ticket: the sheet opens on its After side, read from the ticket's own project.
  await openSchedules('schedules/t:tk_c2');
  act('t:tk_c2', 'change').click();
  await app.settle(6);
  assert.equal(doc().querySelector('#schedule-modal .sched-kind button[data-kind="after"]')?.classList.contains('on'), true, 'the chain is kept');
  assert.ok(asked.some((u) => u.includes(`projectDir=${encodeURIComponent('/a/svc-iam')}`)), 'the candidates are the ticket\'s project\'s');
  doc().querySelector('#schedule-modal .sched-cancel').click();
  await app.settle(4);
  assert.equal(patches.length, 2, 'a cancelled sheet changes nothing');
});

test('an example card opens the New schedule dialog with the task and the example\'s time', async () => {
  box.schedules = [];
  box.tickets = [];
  await openSchedules();
  const card = doc().querySelector('#schedules-page .sx-example[data-example="links"]');
  assert.ok(card, 'the empty page offers examples');
  assert.equal(card.getAttribute('href'), '#new/schedule');
  card.click();
  await app.settle(12);
  assert.equal(app.window.location.hash, '#new', 'the intent is consumed');
  assert.equal(doc().querySelector('section.view[data-view="new"]').classList.contains('hidden'), false, 'New run shows behind it');
  assert.ok(dialog(), 'the dialog opened');
  assert.equal(dq('#sx-ns-task').value, 'Find broken links in the docs and fix the ones with an obvious new address.', 'the example\'s task is in the dialog');
  assert.deepEqual(pressedIn('.sx-ns-presets'), ['weekly'], 'Every Monday is Weekly');
  assert.deepEqual(pressedIn('.sx-ns-days'), ['mo'], 'Monday pressed');
  assert.equal(dq('#sx-ns-at').value, '07:30', 'At 07:30 (the default is 02:00)');
  dq('.sx-ns-cancel').click();
  await app.settle(6);
  assert.equal(app.window.location.hash, '#schedules', 'Cancel lands on the Schedules page');
  assert.equal(doc().getElementById('new-sched').hidden, true, 'a cancelled dialog leaves nothing pending on the form');
  assert.equal(box.posts.filter((p) => p === '/api/run').length, 0);
  // The example is taken once: a later plain #new/schedule opens the dialog with no example.
  app.go('new/schedule');
  await app.settle(12);
  assert.equal(dq('#sx-ns-task').value, '', 'no example the second time');
  dq('.sx-ns-cancel')?.click();
  await app.settle(3);
});

/** Open New run, then an example card from the empty Schedules page. */
async function openExample(id) {
  box.schedules = [];
  box.tickets = [];
  await openSchedules();
  doc().querySelector(`#schedules-page .sx-example[data-example="${id}"]`).click();
  await app.settle(12);
}
const confirmShown = () => { const m = doc().getElementById('confirm-modal'); return !!m && !m.classList.contains('hidden') && !m.hidden; };

test('an example over a task already on the form leaves that task alone: the dialog holds the example\'s task and asks nothing', async () => {
  const d = doc();
  app.go('new');
  await app.settle(8);
  d.querySelector('#source-seg button[data-src="markdown"]').click();
  d.getElementById('promptMarkdown').value = '# Release notes\n\nWrite them.';
  d.querySelector('#source-seg button[data-src="prompt"]').click();
  d.getElementById('prompt').value = 'My own task.';
  try {
    await openExample('deps');
    assert.equal(confirmShown(), false, 'nothing to replace: the dialog never writes the New run task');
    assert.ok(dialog(), 'the dialog opens at once');
    assert.equal(dq('#sx-ns-task').value, 'Upgrade dependencies and create a PR.', 'the example\'s task is the dialog\'s');
    assert.deepEqual(pressedIn('.sx-ns-presets'), ['once']);
    assert.equal(dq('#sx-ns-date-time').value, '02:00');
    dq('.sx-ns-cancel').click();
    await app.settle(6);
    assert.equal(d.getElementById('prompt').value, 'My own task.', 'the typed task is left alone');
    assert.equal(d.querySelector('input[name="source"][value="prompt"]').checked, true, 'and its source');
    assert.equal(d.getElementById('promptMarkdown').value, '# Release notes\n\nWrite them.');
  } finally {
    d.getElementById('prompt').value = '';
    d.getElementById('promptMarkdown').value = '';
  }
});

test('the after-run example opens the dialog on After a run with the box checked; with no run to pick nothing is posted and nothing waits on the form', async () => {
  const d = doc();
  await openExample('tests');
  assert.ok(dialog(), 'the dialog opened');
  assert.deepEqual(pressedIn('.sx-ns-presets'), ['after'], 'After a run is on');
  assert.equal(dq('#sx-ns-branch').checked, true, 'Start on the branch that run leaves is checked');
  assert.equal(dq('.sx-ns-ok').disabled, true, 'no run to wait for: Schedule waits');
  dq('.sx-ns-ok').dispatchEvent(new app.window.MouseEvent('click', { bubbles: true }));
  await app.settle(4);
  assert.ok(dialog(), 'the dialog stays open');
  dq('.sx-ns-cancel').click();
  await app.settle(3);
  assert.equal(d.getElementById('new-sched').hidden, true, 'nothing waits on the form');
  assert.equal(box.posts.filter((p) => p === '/api/run').length, 0, 'nothing started');
});

test('the Runs list\'s scheduled row and the search rows link to the item', async () => {
  box.tickets = [ticket('tk_a'), ticket('tk_s', { kind: 'recurring', scheduleId: 'sch_a', title: 'Series sch_a', runAt: iso(Date.now() + 200 * MIN) })];
  await openSchedules();   // the view's load feeds the Runs list's Scheduled rows
  app.go('runs');
  await app.settle(12);
  const runsRow = (key) => doc().querySelector(`a.runs-row[data-row-key="${key}"]`);
  assert.ok(runsRow('sched:tk_a'), 'the one-off is a Runs list row');
  assert.equal(runsRow('sched:tk_a').getAttribute('href'), '#schedules/t:tk_a', 'a one-off opens its own row');
  assert.ok(runsRow('sched:tk_s'), 'the series occurrence is a Runs list row');
  assert.equal(runsRow('sched:tk_s').getAttribute('href'), '#schedules/s:sch_a', 'a series occurrence opens its series');

  const { window } = app;
  const input = doc().getElementById('tsearch-input');
  const pick = async (query, title) => {
    doc().body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }));
    await app.settle(8);   // the lazy /api/schedules read lands before the query
    input.value = query;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    const o = [...doc().querySelectorAll('#tsearch-pop [role="option"]')].find((x) => x.querySelector('.tsearch-title')?.textContent === title);
    assert.ok(o, `search lists "${title}"`);
    o.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await app.settle(12);
    return window.location.hash;
  };
  assert.equal(await pick('Series sch_a', 'Series sch_a'), '#schedules/s:sch_a', 'a series row opens that series\' row');
  assert.equal(rowOf('s:sch_a')?.querySelector('.sx-row-btn')?.getAttribute('aria-expanded'), 'true', 'and the page opens it in place');
  app.go('runs');
  await app.settle(6);
  assert.equal(await pick('Run tk_a', 'Run tk_a'), '#schedules/t:tk_a', 'a one-off row opens that one-off\'s row');
  assert.equal(rowOf('t:tk_a')?.querySelector('.sx-row-btn')?.getAttribute('aria-expanded'), 'true');
});

// PR 1923 review fixes, Task 4 (finding 9): Open run finds a live run by its pipeline first.
test('a line head\'s Open run opens the live page of a run started by hand', async () => {
  const AFTER = '9999-12-31T00:00:00.000Z';
  box.schedules = [];
  box.tickets = [ticket('tk_m2', { title: 'M two', runAt: AFTER, after: { kind: 'ticket', id: 'tk_m1', policy: 'done', title: 'M one', status: 'running', pipelineId: 'p_m1' } })];
  box.chains = [{ id: 't:tk_m1', title: 'M one', members: [
    { ticketId: 'tk_m1', pipelineId: 'p_m1', title: 'M one', state: 'current', projectKey: 'svc-iam', historyKey: null, workspaceId: null, projectDir: '/a/svc-iam', after: null, waitsFor: null },
    { ticketId: 'tk_m2', pipelineId: null, title: 'M two', state: 'waiting', projectKey: 'svc-iam', historyKey: null, workspaceId: null, projectDir: '/a/svc-iam', after: 1, waitsFor: null }] }];
  // The run of that pipeline was started by hand: its run id is not the head's ticket id.
  const live = (status) => ({ runId: 'r_m1hand', pipelineId: 'p_m1', title: 'M one', projectDir: '/a/svc-iam', status, kind: 'run', startedAt: iso(Date.now() - 5 * MIN) });
  app.recv({ type: 'hello', runs: [live('running')] });
  await openSchedules();
  const headOpen = () => [...doc().querySelectorAll('#schedules-page .sx-chain')].find((n) => n.dataset.chain === 't:tk_m1')?.querySelector('.sx-line-head .sx-line-open') || null;
  assert.ok(headOpen(), 'the chain line has its head and Open run');
  headOpen().click();
  await app.settle(4);
  assert.equal(app.window.location.hash, '#running/r_m1hand');
  // The run has ended: the saved page.
  app.recv({ type: 'hello', runs: [live('done')] });
  await openSchedules();
  headOpen().click();
  await app.settle(4);
  assert.equal(app.window.location.hash, '#history/svc-iam/p_m1');
});
