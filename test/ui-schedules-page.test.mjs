// test/ui-schedules-page.test.mjs — the Schedules page (schedules page plan, 2026-12-12, Task 5): createSchedulesView in
// jsdom with injected deps. The headline, rows opened in place with the hash following, each row and Needs you action,
// Done and its Load more, the "Any day" calendar, the empty state, show(route), the repaint keepers and the minute timer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#schedules' });
for (const k of ['document', 'location', 'DOMParser']) Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
const { createSchedulesView } = await import('../ui/public/schedules-view.mjs');
const { SCHEDULE_EXAMPLES, dayTitle, dayKey } = await import('../ui/public/scheduled-runs/schedule-words.mjs');
const { prRowText } = await import('../ui/public/pr-auto-view.mjs');

const MIN = 60_000;
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const iso = (ms) => new Date(ms).toISOString();
const AFTER_RUN_AT = '9999-12-31T00:00:00.000Z';
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const summary = (o = {}) => ({ target: 'project', workflowId: 'wf_default', prompt: 'Do it.', source: null, sourceBranch: null, mock: false, ...o });
const ticket = (id, o = {}) => ({ id, kind: 'once', scheduleId: null, title: `Run ${id}`, projectDir: '/code/app', workspaceId: null, runAt: iso(Date.now() + 100 * MIN + 30_000),
  status: 'scheduled', ifMissed: 'run', graceMin: 360, after: null, resumePipelineId: null, summary: summary(), ...o });
const series = (id, o = {}) => ({ id, kind: 'recurring', title: `Series ${id}`, projectDir: '/code/app', workspaceId: null,
  rule: { freq: 'daily', interval: 1, time: '02:00', tz, anchor: '2026-01-01', end: { type: 'never' } }, overlap: 'skip', maxFailures: 3, failureStreak: 0,
  ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null, runsCount: 4, nextRunAt: iso(Date.now() + 5 * 3600_000), lastRun: null, summary: summary(), ...o });
const notice = (id, o = {}) => ({ id, scope: 'schedule', severity: 'problem', kind: 'missed', scheduleId: null, ticketId: null, pipelineId: null, projectDir: '/code/app',
  title: 'A run', message: 'was due.', createdAt: iso(Date.now() - 30 * MIN), readAt: null, resolvedAt: null, unread: true, ...o });

/**
 * A server the test steers: `state` is what the reads answer (mutable), `routes` answers other calls by `METHOD /path`
 * (a value, or a function of the body and the url), `hold` makes one key wait for `release(key)`. Every call is logged
 * in `calls`.
 */
function server(state) {
  const calls = [];
  const routes = {};
  const holds = new Map();
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const path = u.split('?')[0];
    const key = `${init.method || 'GET'} ${path}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ key, url: u, body });
    const json = (status, b) => ({ ok: status < 400, status, json: async () => b });
    if (holds.has(key)) await holds.get(key).promise;
    if (Object.hasOwn(routes, key)) {
      const r = typeof routes[key] === 'function' ? routes[key](body, u) : routes[key];
      return Array.isArray(r) ? json(...r) : json(200, r);
    }
    if (key === 'GET /api/schedules') return json(200, { schedules: state.schedules || [], tickets: state.tickets || [], chains: state.chains || [], stoppedChains: state.stoppedChains || [], counts: {} });
    if (key === 'GET /api/schedules/history') return json(200, { starts: state.starts || [] });
    if (key === 'GET /api/notifications') {
      const feed = state.feed || [];
      return json(200, { notifications: u.includes('problems=1') ? feed.filter((n) => n.severity === 'problem' && !n.resolvedAt) : feed, unread: feed.filter((n) => n.unread && !n.resolvedAt).length });
    }
    if (key === 'GET /api/schedules/dependents') return json(200, { dependents: [] });
    return json(200, {});
  };
  return {
    calls, routes,
    keys: () => calls.map((c) => c.key),
    count: (key) => calls.filter((c) => c.key === key).length,
    hold(key) { let release; const promise = new Promise((r) => { release = r; }); holds.set(key, { promise, release }); },
    release(key) { holds.get(key).release(); holds.delete(key); },
  };
}

function mount(state, deps = {}, { section = false } = {}) {
  const srv = server(state);
  const toasts = [];
  const confirms = [];
  const calls = { openRun: [], editSeries: [], changeTicket: [], openExample: [] };
  const headlineEl = document.createElement('h1');
  const dayBtn = document.createElement('button');
  dayBtn.innerHTML = '<span class="sx-day-label">Any day</span>';
  const msgEl = document.createElement('p');
  const host = document.createElement('div');
  host.id = 'schedules-page';
  const root = section ? document.createElement('section') : document.createElement('div');
  if (section) root.className = 'view';
  root.append(headlineEl, dayBtn, msgEl, host);
  document.body.replaceChildren(root);
  const view = createSchedulesView({ host, headlineEl, dayBtn, msgEl, deps: {
    confirmModal: async (o) => { confirms.push(o); return deps.confirmAnswer ?? true; },
    notify: (o) => toasts.push(o), targetLabel: () => '', workflowLabel: (id) => id, projectLabel: () => 'app',
    openRun: (x) => calls.openRun.push(x), editSeries: (s) => calls.editSeries.push(s.id), changeTicket: (t) => calls.changeTicket.push(t.id),
    openExample: (ex) => calls.openExample.push(ex.id), ...deps,
  } });
  return { view, srv, toasts, confirms, calls, host, headlineEl, dayBtn, msgEl, root };
}
/** One past start, `ago` ms back, as GET /api/schedules/history answers it. */
const past = (id, ago = 2 * 3600_000) => ({ ticketId: id, scheduleId: null, title: `Past ${id}`, projectDir: '/code/app', workspaceId: null, pipelineId: `p_${id}`, extraRun: false,
  at: iso(Date.now() - ago), startedAt: iso(Date.now() - ago), outcome: 'finished', durationMs: 14 * MIN, late: null, resolved: true });
/** A history route over `all` (newest first) that pages as the server does: limit (500 at most) and offset. */
const historyOf = (all) => (_body, u) => {
  const q = new URL(u, 'http://localhost').searchParams;
  const offset = Number(q.get('offset') || 0);
  return { starts: all.slice(offset, offset + Math.min(500, Number(q.get('limit') || 200))) };
};
const rowOf = (host, key) => [...host.querySelectorAll('.sx-row[data-key]')].find((r) => r.dataset.key === key);
const cardOf = (host, key) => [...host.querySelectorAll('.sx-need[data-key]')].find((r) => r.dataset.key === key);
const toggle = (host, key) => rowOf(host, key).querySelector('.sx-row-btn').click();
const actOf = (host, key, act) => rowOf(host, key).querySelector(`.sx-acts [data-act="${act}"]`);
const press = (el, detail = 0) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
const key = (el, k) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

test('the headline and the day button paint from the model', async () => {
  const m = mount({ tickets: [ticket('t_a')] });
  try {
    await m.view.load();
    assert.equal(m.headlineEl.textContent, 'Next run starts in 1 h 40 min');
    assert.equal(m.dayBtn.querySelector('.sx-day-label').textContent, 'Any day');
    assert.equal(m.dayBtn.hasAttribute('data-picked'), false);
    assert.equal(m.dayBtn.classList.contains('is-picked'), false);
    assert.equal(m.dayBtn.getAttribute('aria-expanded'), 'false');
    // The sentence follows the data.
    m.srv.routes['GET /api/schedules'] = { schedules: [], tickets: [ticket('t_m', { status: 'missed', runAt: iso(Date.now() - 3600_000) })], counts: {} };
    m.srv.routes['GET /api/notifications'] = (b) => ({ notifications: [notice(1, { ticketId: 't_m' })], unread: 1 });
    await m.view.load();
    assert.equal(m.headlineEl.textContent, '1 thing needs you');
    delete m.srv.routes['GET /api/notifications'];
    m.srv.routes['GET /api/schedules'] = { schedules: [], tickets: [], counts: {} };
    await m.view.load();
    assert.equal(m.headlineEl.textContent, 'Nothing is scheduled yet');
  } finally { m.view.destroy(); }
});

test('a click opens a row in place and closes the one that was open; the hash follows with replaceState', async () => {
  const m = mount({ tickets: [ticket('t_a'), ticket('t_b', { runAt: iso(Date.now() + 3 * 3600_000) })] });
  const seen = [];
  const real = window.history.replaceState.bind(window.history);
  window.history.replaceState = (s, t, url) => { seen.push(url); real(s, t, url); };
  let hashchanges = 0;
  const onHash = () => { hashchanges++; };
  window.addEventListener('hashchange', onHash);
  try {
    await m.view.load();
    toggle(m.host, 't:t_a');
    const a = rowOf(m.host, 't:t_a');
    assert.equal(a.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
    assert.equal(a.querySelector('.sx-row-btn').getAttribute('aria-controls'), 'sx-open-t:t_a');
    assert.ok(document.getElementById('sx-open-t:t_a'));
    assert.equal(location.hash, '#schedules/t:t_a');
    toggle(m.host, 't:t_b');
    assert.equal(rowOf(m.host, 't:t_a').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'false');
    assert.equal(document.getElementById('sx-open-t:t_a'), null, 'one row open at a time');
    assert.ok(document.getElementById('sx-open-t:t_b'));
    assert.equal(location.hash, '#schedules/t:t_b');
    toggle(m.host, 't:t_b');
    assert.equal(document.getElementById('sx-open-t:t_b'), null);
    assert.equal(location.hash, '#schedules');
    assert.deepEqual(seen, ['#schedules/t:t_a', '#schedules/t:t_b', '#schedules']);
    await tick();
    assert.equal(hashchanges, 0, 'no route runs');
  } finally { window.history.replaceState = real; window.removeEventListener('hashchange', onHash); m.view.destroy(); }
});

test('an opened series row: When, three chips, Last run, Rules, Details closed, its actions', async () => {
  const s = series('sch_1', { lastRun: { at: iso(Date.now() - 3600_000), outcome: 'finished', durationMs: 14 * MIN, pipelineId: 'p_1' } });
  const m = mount({ schedules: [s] });
  try {
    await m.view.load();
    const closed = rowOf(m.host, 's:sch_1');
    assert.ok(closed.querySelector('.sx-meta svg'), 'the repeat icon');
    assert.equal(closed.querySelector('.sx-meta .sx-project').textContent, 'app');
    toggle(m.host, 's:sch_1');
    const r = rowOf(m.host, 's:sch_1');
    const body = r.querySelector('.sx-open');
    assert.equal(body.querySelector('.sx-col-when .sx-label').textContent, 'When');
    assert.equal(body.querySelector('.sx-sentence').textContent, 'Every day at 02:00');
    assert.equal(body.querySelectorAll('.sx-chips > span.sx-chip').length, 3);
    // 4.4: the library's Time pill; the first start is the ink one, the rest are plain.
    assert.deepEqual([...body.querySelectorAll('.sx-chips > .time-pill')].map((c) => c.classList.contains('is-next')), [true, false, false]);
    assert.ok(r.querySelector('button.sx-row-btn').matches('.row-btn.row-btn-card'), 'the row is the library\'s card Row button');
    assert.deepEqual([...body.querySelectorAll('.sx-col-facts .sx-label')].map((x) => x.textContent), ['Last run', 'Rules']);
    assert.match(body.querySelector('.sx-last-line').textContent, /, finished in 14 min$/);
    assert.equal(body.querySelectorAll('ul.sx-rules > li').length, 3);
    const det = body.querySelector('button.btn.btn-sm.btn-quiet.sx-details-btn');
    assert.equal(det.getAttribute('aria-expanded'), 'false');
    assert.equal(body.querySelector('.sx-kvs').hidden, true);
    assert.equal(body.querySelector('.sx-note'), null);
    const acts = body.querySelector('.sx-acts');
    assert.deepEqual([...acts.querySelectorAll('[data-act]')].map((b) => b.dataset.act), ['run', 'skip', 'edit', 'switch', 'delete']);
    assert.equal(acts.querySelector('[data-act="run"]').className, 'btn btn-primary btn-pill');
    assert.equal(acts.querySelector('[data-act="skip"]').className, 'btn btn-pill');
    assert.equal(acts.querySelector('[data-act="delete"]').className, 'btn btn-lg btn-quiet is-danger');
    const onoff = acts.querySelector('label.sx-onoff');
    assert.equal(onoff.querySelector('.switch[role="switch"]').getAttribute('aria-checked'), 'true');
    assert.equal(onoff.textContent, 'On');
    assert.ok(onoff.previousElementSibling.classList.contains('sx-gap'), 'a gap before the switch and Delete');
  } finally { m.view.destroy(); }
});

test('Details opens the kept facts list; Pull request reads prRowText', async () => {
  const pr = { open: 'ready', slices: 'one' };
  const m = mount({ tickets: [ticket('t_a', { summary: summary({ pr }) })] });
  try {
    await m.view.load();
    toggle(m.host, 't:t_a');
    const det = rowOf(m.host, 't:t_a').querySelector('.sx-details-btn');
    det.click();
    assert.equal(det.getAttribute('aria-expanded'), 'true');
    const kvs = rowOf(m.host, 't:t_a').querySelector('.sx-kvs');
    assert.equal(kvs.hidden, false);
    const rows = [...kvs.querySelectorAll('.sx-kv')].map((r) => [r.querySelector('.sx-k').textContent, r.querySelector('.sx-v').textContent]);
    assert.ok(rows.some(([k, v]) => k === 'Pull request' && v === prRowText(pr)), JSON.stringify(rows));
    assert.ok(rows.some(([k, v]) => k === 'Task' && v === 'Do it.'));
    // A repaint keeps the list open.
    m.view.repaint();
    assert.equal(rowOf(m.host, 't:t_a').querySelector('.sx-kvs').hidden, false);
  } finally { m.view.destroy(); }
});

test('series Run now: the row says Extra run started.; one request per click burst', async () => {
  const m = mount({ schedules: [series('sch_1')] });
  m.srv.routes['POST /api/schedules/sch_1/run-now'] = { status: 'fired', runId: 'r_1' };
  try {
    await m.view.load();
    toggle(m.host, 's:sch_1');
    m.srv.hold('POST /api/schedules/sch_1/run-now');
    const b = actOf(m.host, 's:sch_1', 'run');
    press(b, 1);
    press(b, 1);
    press(actOf(m.host, 's:sch_1', 'run'), 1);
    await settle();
    m.srv.release('POST /api/schedules/sch_1/run-now');
    await settle();
    assert.equal(m.srv.count('POST /api/schedules/sch_1/run-now'), 1);
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note').textContent, 'Extra run started.');
    assert.deepEqual(m.toasts, [], 'no toast');
    assert.deepEqual(m.calls.openRun, [], 'the series keeps the page');
    // Opening another row clears the note.
    m.srv.routes['GET /api/schedules'] = { schedules: [series('sch_1')], tickets: [ticket('t_a')], counts: {} };
    await m.view.load();
    toggle(m.host, 't:t_a');
    toggle(m.host, 's:sch_1');
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note'), null);
  } finally { m.view.destroy(); }
});

test('Skip next: the row says Skipped. Next: … from the reloaded series', async () => {
  const state = { schedules: [series('sch_1')] };
  const m = mount(state);
  const next = Date.now() + 2 * 86400_000;
  m.srv.routes['POST /api/schedules/sch_1/skip-next'] = () => { state.schedules = [series('sch_1', { nextRunAt: iso(next) })]; return {}; };
  try {
    await m.view.load();
    toggle(m.host, 's:sch_1');
    actOf(m.host, 's:sch_1', 'skip').click();
    await settle();
    const p = (n) => String(n).padStart(2, '0');
    const d = new Date(next);
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note').textContent, `Skipped. Next: ${dayTitle(next, tz)} at ${p(d.getHours())}:${p(d.getMinutes())}.`);
    // No next start (the series ended on the skip): just "Skipped.".
    m.srv.routes['POST /api/schedules/sch_1/skip-next'] = () => { state.schedules = [series('sch_1', { nextRunAt: null })]; return {}; };
    actOf(m.host, 's:sch_1', 'skip').click();
    await settle();
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note').textContent, 'Skipped.');
    assert.deepEqual(m.toasts, []);
  } finally { m.view.destroy(); }
});

test('one-off Run now opens the run; a failed start is an err toast with its reason', async () => {
  const m = mount({ tickets: [ticket('t_a'), ticket('t_r', { resumePipelineId: 'p_old' })] });
  try {
    await m.view.load();
    m.srv.routes['POST /api/schedules/t_a/run-now'] = { status: 'fired', runId: 'r_a' };
    toggle(m.host, 't:t_a');
    actOf(m.host, 't:t_a', 'run').click();
    await settle();
    assert.deepEqual(m.calls.openRun, [{ runId: 'r_a' }]);
    const ks = m.srv.keys();
    assert.ok(ks.lastIndexOf('GET /api/schedules') > ks.indexOf('POST /api/schedules/t_a/run-now'), 'then the list reloads');
    // A resume ticket's Resume now (no run icon) opens the resumed run.
    m.srv.routes['POST /api/schedules/t_r/run-now'] = { status: 'fired', resume: true, runId: 'r_r', pipelineId: 'p_old' };
    toggle(m.host, 't:t_r');
    const resume = actOf(m.host, 't:t_r', 'resume');
    assert.equal(resume.textContent, 'Resume now');
    assert.equal(resume.querySelector('[data-run-icon]'), null);
    resume.click();
    await settle();
    assert.deepEqual(m.calls.openRun.at(-1), { runId: 'r_r', pipelineId: 'p_old' });
    m.srv.routes['POST /api/schedules/t_a/run-now'] = { status: 'failed', failReason: 'The project folder is gone.' };
    toggle(m.host, 't:t_a');
    actOf(m.host, 't:t_a', 'run').click();
    await settle();
    assert.equal(m.toasts.length, 1);
    assert.equal(m.toasts[0].tone, 'err');
    assert.equal(m.toasts[0].title, 'Could not start the run now');
    assert.match(m.toasts[0].detail, /^The project folder is gone\./);
    assert.equal(m.calls.openRun.length, 2);
    // A skipped answer did not start the run either (a resume whose run is no longer paused): an err toast.
    m.srv.routes['POST /api/schedules/t_r/run-now'] = { status: 'skipped', runId: 't_r', failReason: 'The run is now "done".' };
    toggle(m.host, 't:t_r');
    actOf(m.host, 't:t_r', 'resume').click();
    await settle();
    assert.equal(m.toasts.length, 2);
    assert.equal(m.toasts[1].tone, 'err');
    assert.match(m.toasts[1].detail, /^The run is now "done"\./);
    assert.equal(m.calls.openRun.length, 2);
  } finally { m.view.destroy(); }
});

test('the switch pauses and resumes and toasts', async () => {
  const state = { schedules: [series('sch_1')] };
  const m = mount(state);
  m.srv.routes['POST /api/schedules/sch_1/pause'] = () => { state.schedules = [series('sch_1', { status: 'paused', pauseReason: 'user', nextRunAt: null })]; return {}; };
  m.srv.routes['POST /api/schedules/sch_1/resume'] = () => { state.schedules = [series('sch_1')]; return {}; };
  try {
    await m.view.load();
    toggle(m.host, 's:sch_1');
    rowOf(m.host, 's:sch_1').querySelector('.sx-onoff .switch').click();
    await settle();
    const sw = rowOf(m.host, 's:sch_1').querySelector('.sx-onoff .switch');
    assert.equal(sw.getAttribute('aria-checked'), 'false');
    assert.equal(sw.getAttribute('aria-label'), 'Resume this schedule');
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-onoff').textContent, 'Off');
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('[data-act="skip"]'), null, 'a paused series has no Skip next');
    key(sw, ' ');   // the keyboard toggles it too
    await settle();
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-onoff .switch').getAttribute('aria-checked'), 'true');
    assert.deepEqual(m.toasts.map((t) => [t.tone, t.title]), [['ok', 'Paused'], ['ok', 'Resumed']]);
    assert.deepEqual(m.srv.keys().filter((k) => k.startsWith('POST')), ['POST /api/schedules/sch_1/pause', 'POST /api/schedules/sch_1/resume']);
  } finally { m.view.destroy(); }
});

test('Change time and Edit call changeTicket and editSeries', async () => {
  const m = mount({ schedules: [series('sch_1')], tickets: [ticket('t_a')] });
  try {
    await m.view.load();
    toggle(m.host, 't:t_a');
    const change = actOf(m.host, 't:t_a', 'change');
    assert.equal(change.tagName, 'BUTTON');
    assert.equal(change.textContent, 'Change time');
    change.click();
    await settle();
    toggle(m.host, 's:sch_1');
    actOf(m.host, 's:sch_1', 'edit').click();
    await settle();
    assert.deepEqual(m.calls.changeTicket, ['t_a']);
    assert.deepEqual(m.calls.editSeries, ['sch_1']);
  } finally { m.view.destroy(); }
});

test('Add a run after goes to #new/after/t:<id>', async () => {
  const m = mount({ tickets: [ticket('t_a')] });
  const prev = location.hash;
  try {
    await m.view.load();
    toggle(m.host, 't:t_a');
    const b = actOf(m.host, 't:t_a', 'after');
    assert.equal(b.tagName, 'BUTTON');
    assert.equal(b.textContent, 'Add a run after');
    b.click();
    await settle();
    assert.equal(location.hash, '#new/after/t:t_a');
  } finally { m.view.destroy(); location.hash = prev; }
});

test('Needs you: Run now, Cancel it, Reschedule; Dismiss resolves; every action resolves the card\'s notices then reloads', async () => {
  const missed = ticket('t_m', { status: 'missed', runAt: iso(Date.now() - 3600_000), failReason: 'Worca was not running.' });
  const state = { tickets: [missed], feed: [notice(7, { ticketId: 't_m', title: 'Run t_m' }), notice(8, { kind: 'failed', ticketId: 't_x', title: 'Other', message: 'could not start: x.' })] };
  const m = mount(state);
  m.srv.routes['POST /api/schedules/t_m/run-now'] = { status: 'queued' };
  try {
    await m.view.load();
    const card = cardOf(m.host, 'n:7');
    assert.equal(m.host.querySelector('h2.sx-needs').textContent, 'Needs you');
    assert.equal(card.querySelector('.sx-need-title').textContent, '‘Run t_m’ did not start');
    const btns = [...card.querySelectorAll('.sx-need-acts button')];
    assert.deepEqual(btns.map((b) => b.textContent), ['Run now', 'Cancel it', 'Reschedule']);
    assert.equal(btns[0].className, 'btn btn-pill btn-primary');
    assert.equal(btns[1].className, 'btn btn-pill');
    // Run now: the run-now verb, then the card's notice resolved, then the reload.
    let from = m.srv.calls.length;
    card.querySelector('[data-act="run"]').click();
    await settle();
    assert.deepEqual(m.srv.keys().slice(from, from + 3), ['POST /api/schedules/t_m/run-now', 'POST /api/notifications/7/resolve', 'GET /api/schedules']);
    // Cancel it: the dependents read holds the button, then the confirm, the DELETE and the resolve; one DELETE however many clicks.
    m.srv.hold('GET /api/schedules/dependents');
    from = m.srv.calls.length;
    press(cardOf(m.host, 'n:7').querySelector('[data-act="cancel"]'));
    await settle();
    const held = cardOf(m.host, 'n:7').querySelector('[data-act="cancel"]');
    assert.equal(held.disabled, true, 'held during the dependents read');
    assert.equal(held.getAttribute('aria-busy'), 'true');
    press(held);
    await settle();
    m.srv.release('GET /api/schedules/dependents');
    await settle();
    assert.equal(m.confirms.length, 1);
    assert.deepEqual([m.confirms[0].title, m.confirms[0].confirmLabel], ['Cancel scheduled run', 'Cancel run']);
    assert.match(m.confirms[0].message, /^Cancel “Run t_m”\?\nIt will not start\./);
    assert.deepEqual(m.srv.keys().slice(from).filter((k) => k !== 'GET /api/notifications' && k !== 'GET /api/schedules/history'),
      ['GET /api/schedules/dependents', 'DELETE /api/schedules/t_m', 'POST /api/notifications/7/resolve', 'GET /api/schedules']);
    // Declined: nothing is sent.
    from = m.srv.calls.length;
    m.confirms.length = 0;
    const mDecline = m;
    mDecline.view.destroy();
    const m2 = mount(state, { confirmAnswer: false });
    await m2.view.load();
    cardOf(m2.host, 'n:7').querySelector('[data-act="cancel"]').click();
    await settle();
    assert.equal(m2.srv.keys().filter((k) => k.startsWith('DELETE') || k.endsWith('/resolve')).length, 0);
    // Reschedule hands the ticket to the sheet (its PATCH resolves the miss on the server); nothing is resolved here.
    cardOf(m2.host, 'n:7').querySelector('[data-act="reschedule"]').click();
    await settle();
    assert.deepEqual(m2.calls.changeTicket, ['t_m']);
    assert.equal(m2.srv.keys().filter((k) => k.endsWith('/resolve')).length, 0);
    // Dismiss is only the resolve, then the reload.
    from = m2.srv.calls.length;
    cardOf(m2.host, 'n:8').querySelector('[data-act="dismiss"]').click();
    await settle();
    assert.deepEqual(m2.srv.keys().slice(from, from + 2), ['POST /api/notifications/8/resolve', 'GET /api/schedules']);
    m2.view.destroy();
  } finally { m.view.destroy(); }
});

test('Needs you: a stopped sequence calls skip on its run sequence, a stopped plain chain the chain route, Open run opens the run that ended; the line foot cancels (asks first)', async () => {
  const mem = (k, o) => ({ ticketId: `t_c${k}`, pipelineId: null, title: `C ${k}`, projectKey: 'app', workspaceId: null, projectDir: '/code/app', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const stoppedChains = [{ id: 'p:p_c1', title: 'C 1', members: [
    mem(1, { pipelineId: 'p_c1', state: 'done', ticketStatus: 'fired' }), mem(2, { pipelineId: 'p_c2', state: 'failed', ticketStatus: 'fired' }),
    mem(3, { state: 'failed', ticketStatus: 'missed' }), mem(4, { state: 'failed', ticketStatus: 'missed' })] }];
  const chainTickets = [3, 4].map((k) => ticket(`t_c${k}`, { status: 'missed', runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: `t_c${k - 1}`, policy: 'done', title: `C ${k - 1}`, status: 'missed' } }));
  const seq = { id: 'g_seq', kind: 'sequence', title: 'Rework', projectKey: 'app', state: 'stopped', stop: { position: 2, title: 'S two', reason: 'failed', waiting: 2, alsoSkips: ['S three'] },
    members: [
      { position: 1, title: 'S one', pipelineId: 'p_s1', ticketId: 't_s1', status: 'done', ticket: null, after: null },
      { position: 2, title: 'S two', pipelineId: 'p_s2', ticketId: 't_s2', status: 'error', ticket: null, after: 1 },
      { position: 3, title: 'S three', pipelineId: null, ticketId: 't_s3', status: null, ticket: { id: 't_s3', status: 'scheduled', runAt: null, after: true }, after: 2 },
      { position: 4, title: 'S four', pipelineId: null, ticketId: 't_s4', status: null, ticket: { id: 't_s4', status: 'scheduled', runAt: null, after: true }, after: 3 },
    ] };
  const state = { tickets: chainTickets, stoppedChains, feed: [notice(21, { ticketId: 't_c3' }), notice(22, { kind: 'sequence_stopped', pipelineId: 'p_s2', ticketId: 't_s2', message: 'S two failed.' })] };
  const m = mount(state, { runGroups: () => [seq], confirmAnswer: false });
  m.srv.routes['POST /api/schedules/chains/start-anyway'] = { status: 'fired', runId: 't_c3' };
  try {
    await m.view.load();
    const chainCard = () => cardOf(m.host, 'stop:p:p_c1');
    const seqCard = () => cardOf(m.host, 'stop:seq:g_seq');
    const footCancel = (host, key) => host.querySelector(`.sx-chain[data-chain="${key}"] .sx-chain-foot .sx-cancel-waiting`);
    assert.deepEqual([chainCard().querySelector('.sx-need-title').textContent, chainCard().querySelector('.sx-need-why').textContent], ['‘C 2’ ended with an error', '2 runs wait behind it']);
    assert.deepEqual([...chainCard().querySelectorAll('button')].map((b) => b.textContent), ['Start the next anyway', 'Open run']);
    assert.deepEqual([...seqCard().querySelectorAll('button')].map((b) => b.textContent), ['Start the next anyway', 'Open run']);
    // The card's cancel moved to the line's foot (the same request): no card holds one.
    assert.equal(m.host.querySelector('.sx-need [data-act="cancel-waiting"]'), null);
    assert.deepEqual([footCancel(m.host, 'p:p_c1').textContent, footCancel(m.host, 'seq:g_seq').textContent], ['Cancel the 2 that wait', 'Cancel the 2 that wait']);
    // Cancel the N that wait asks first; declined, nothing is sent.
    footCancel(m.host, 'p:p_c1').click();
    await settle();
    assert.deepEqual(m.confirms.at(-1), { title: 'Cancel the runs that wait', message: 'Cancel the 2 runs that wait in this row? They will not start.', confirmLabel: 'Cancel 2 runs' });
    assert.equal(m.srv.count('POST /api/schedules/chains/cancel-waiting'), 0);
    m.view.destroy();

    const ok = mount(state, { runGroups: () => [seq] });
    ok.srv.routes['POST /api/schedules/chains/start-anyway'] = { status: 'fired', runId: 't_c3' };
    await ok.view.load();
    const post = (k) => ok.srv.calls.filter((c) => c.key === k);
    cardOf(ok.host, 'stop:p:p_c1').querySelector('[data-act="start-anyway"]').click();
    await settle();
    assert.deepEqual(post('POST /api/schedules/chains/start-anyway').map((c) => c.body), [{ chainId: 'p:p_c1' }]);
    assert.equal(ok.srv.count('POST /api/notifications/21/resolve'), 1, 'the folded notice is resolved');
    // Open run opens the run that ended, by its folder and its project key.
    cardOf(ok.host, 'stop:p:p_c1').querySelector('[data-act="open-run"]').click();
    await settle();
    assert.deepEqual(ok.calls.openRun, [{ runId: 't_c2', pipelineId: 'p_c2', projectDir: '/code/app', projectKey: 'app' }]);
    footCancel(ok.host, 'p:p_c1').click();
    await settle();
    assert.deepEqual(post('POST /api/schedules/chains/cancel-waiting').map((c) => c.body), [{ chainId: 'p:p_c1', expect: 2 }], 'the count the confirm named rides along');
    cardOf(ok.host, 'stop:seq:g_seq').querySelector('[data-act="start-anyway"]').click();
    await settle();
    assert.equal(ok.srv.count('POST /api/run-sequences/g_seq/skip'), 1);
    assert.equal(ok.srv.count('POST /api/notifications/22/resolve'), 1);
    // A sequence names no folder: its run opens by the sequence's project key.
    cardOf(ok.host, 'stop:seq:g_seq').querySelector('[data-act="open-run"]').click();
    await settle();
    assert.deepEqual(ok.calls.openRun.at(-1), { runId: 't_s2', pipelineId: 'p_s2', projectDir: null, projectKey: 'app' });
    footCancel(ok.host, 'seq:g_seq').click();
    await settle();
    assert.equal(ok.srv.count('POST /api/run-sequences/g_seq/cancel'), 1);
    assert.equal(ok.confirms.length, 2, 'each Cancel the N that wait asked first');
    // A failed start-anyway is an err toast and resolves nothing more.
    const before = ok.srv.count('POST /api/notifications/21/resolve');
    ok.srv.routes['POST /api/schedules/chains/start-anyway'] = [409, { error: 'Nothing in this row is waiting to start.' }];
    cardOf(ok.host, 'stop:p:p_c1').querySelector('[data-act="start-anyway"]').click();
    await settle();
    assert.equal(ok.toasts.at(-1).tone, 'err');
    assert.equal(ok.srv.count('POST /api/notifications/21/resolve'), before);
    // So is a 200 for a run N that did not start (skipped, or failed at its fire): the server's reason, nothing resolved.
    for (const status of ['skipped', 'failed']) {
      ok.srv.routes['POST /api/schedules/chains/start-anyway'] = { status, runId: 't_c3', failReason: 'The run is now "done".' };
      cardOf(ok.host, 'stop:p:p_c1').querySelector('[data-act="start-anyway"]').click();
      await settle();
      assert.equal(ok.toasts.at(-1).tone, 'err', status);
      assert.match(ok.toasts.at(-1).detail, /^The run is now "done"\./, status);
      assert.equal(ok.srv.count('POST /api/notifications/21/resolve'), before, status);
    }
    ok.view.destroy();
  } finally { m.view.destroy(); }
});

test('Done: what ran, the last part of the page; Mark all read posts read-all and reloads; opening a past run marks its notices read', async () => {
  const at = Date.now() - 2 * 3600_000;
  const starts = [{ ticketId: 't_p', scheduleId: null, title: 'Past one', projectDir: '/code/app', workspaceId: null, pipelineId: 'p_p', extraRun: false,
    at: iso(at), startedAt: iso(at), outcome: 'finished', durationMs: 14 * MIN, late: null, resolved: true }];
  const state = { tickets: [ticket('t_a')], starts, feed: [notice(9, { kind: 'completed', severity: 'info', ticketId: 't_p', pipelineId: 'p_p' })] };
  const m = mount(state);
  try {
    await m.view.load();
    const hist = m.srv.calls.find((c) => c.key === 'GET /api/schedules/history');
    assert.match(hist.url, /^\/api\/schedules\/history\?limit=200&to=[^&]+$/);
    const list = document.getElementById('sx-done');
    assert.ok(list, 'Done is listed without a press');
    assert.equal(list.querySelector('.sx-part h2').textContent, 'Done');
    assert.equal(m.host.querySelector('.sx-table').lastElementChild, list, 'Done is the last part, under the runs that wait');
    assert.deepEqual([...m.host.querySelectorAll('.sx-part h2')].map((x) => x.textContent), ['At a time', 'Done']);
    assert.equal(list.querySelector('[data-act="more"]'), null, 'one row: nothing more to load');
    const past = rowOf(m.host, 'h:t_p');
    assert.ok(past.classList.contains('is-past'));
    assert.ok(past.querySelector('.sx-unread-dot'));
    assert.equal(past.querySelector('.sr-only').textContent, 'Unread');
    assert.ok(past.querySelector('.sx-out-dot.is-green'));
    assert.equal(past.querySelector('.sx-chev'), null, 'no chevron: the click opens the run');
    // Mark all read: read-all, then the reload.
    let from = m.srv.calls.length;
    list.querySelector('.sx-mark-read').click();
    await settle();
    assert.deepEqual(m.srv.keys().slice(from, from + 2), ['POST /api/notifications/read-all', 'GET /api/schedules']);
    // Opening a past run marks its unread notices read.
    from = m.srv.calls.length;
    rowOf(m.host, 'h:t_p').querySelector('.sx-row-btn').click();
    await settle();
    assert.deepEqual(m.calls.openRun, [{ runId: 't_p', pipelineId: 'p_p', projectDir: '/code/app' }]);
    assert.ok(m.srv.keys().slice(from).includes('POST /api/notifications/9/read'));
    m.view.destroy();
    // A hidden page reads no history (the Runs list and group page pay nothing new).
    const hidden = mount(state, {}, { section: true });
    hidden.root.classList.add('hidden');
    await hidden.view.load();
    assert.equal(hidden.srv.count('GET /api/schedules/history'), 0);
    hidden.view.destroy();
  } finally { m.view.destroy(); }
});

test('Done shows 40 rows and Load more adds 40: loaded rows at once, the rest read from the server; a failed read keeps the list', async () => {
  const all = Array.from({ length: 230 }, (_, i) => past(`t_h${String(i).padStart(3, '0')}`, (i + 1) * MIN));
  const m = mount({ tickets: [ticket('t_a')] });
  m.srv.routes['GET /api/schedules/history'] = historyOf(all);
  const rows = () => [...m.host.querySelectorAll('#sx-done .sx-row')].map((r) => r.dataset.key);
  const more = () => m.host.querySelector('#sx-done [data-act="more"]');
  // Done's reads (the month's range read, which carries `from=`, is the calendar's).
  const reads = (from) => m.srv.calls.slice(from).filter((c) => c.key === 'GET /api/schedules/history' && !/[?&]from=/.test(c.url)).map((c) => c.url.replace(/&to=[^&]+/, ''));
  try {
    await m.view.load();
    assert.deepEqual([rows().length, rows()[0], rows().at(-1)], [40, 'h:t_h000', 'h:t_h039']);
    assert.deepEqual([more().textContent, more().disabled, more().classList.contains('btn-pill')], ['Load more', false, true]);
    assert.equal(m.host.querySelector('#sx-done').lastElementChild, more(), 'Load more ends the list');
    // The page read the newest 200: the next pages show with no request, and the focus stays on Load more.
    const from = m.srv.calls.length;
    more().focus();
    press(more());
    await settle();
    assert.deepEqual([rows().length, rows().at(-1)], [80, 'h:t_h079']);
    assert.equal(document.activeElement, more());
    for (let i = 0; i < 2; i++) { press(more()); await settle(); }
    assert.equal(rows().length, 160);
    assert.deepEqual(reads(from), []);
    // Rows 161 to 200 are loaded too; one more is read, to know that rows wait past them.
    press(more());
    await settle();
    assert.equal(rows().length, 200);
    assert.deepEqual(reads(from), ['/api/schedules/history?limit=201']);
    assert.ok(more());
    // The next 40 are not loaded. A read that fails says so and keeps the list and the button.
    m.srv.routes['GET /api/schedules/history'] = [500, { error: 'history is down' }];
    press(more());
    await settle();
    assert.deepEqual([rows().length, more().disabled, m.msgEl.textContent], [200, false, 'history is down']);
    // The read is held: the button is busy and a second press is ignored.
    m.srv.routes['GET /api/schedules/history'] = historyOf(all);
    m.srv.hold('GET /api/schedules/history');
    const before = m.srv.calls.length;
    more().focus();
    press(more());
    await settle();
    assert.deepEqual([more().disabled, more().getAttribute('aria-busy')], [true, 'true']);
    press(more());
    m.srv.release('GET /api/schedules/history');
    await settle();
    assert.deepEqual(reads(before), ['/api/schedules/history?limit=241']);
    assert.deepEqual([rows().length, rows().at(-1)], [230, 'h:t_h229']);
    assert.equal(more(), null, 'the last page: no Load more');
    assert.equal(document.activeElement, rowOf(m.host, 'h:t_h200').querySelector('.sx-row-btn'), 'the focus goes to the first row it added');
    assert.equal(m.msgEl.textContent, '');
    // A reload (the server's schedules-changed) reads as many again and keeps what is shown.
    const again = m.srv.calls.length;
    await m.view.load();
    assert.deepEqual(reads(again), ['/api/schedules/history?limit=241']);
    assert.equal(rows().length, 230);
  } finally { m.view.destroy(); }
});

test('Done past 500 rows: the history is read in pages of 500, the second with an offset and the same end', async () => {
  const all = Array.from({ length: 560 }, (_, i) => past(`t_k${String(i).padStart(3, '0')}`, (i + 1) * MIN));
  const m = mount({ tickets: [ticket('t_a')] });
  m.srv.routes['GET /api/schedules/history'] = historyOf(all);
  const more = () => m.host.querySelector('#sx-done [data-act="more"]');
  try {
    await m.view.load();
    for (let i = 0; i < 12; i++) { press(more()); await settle(); }   // 40 + 12 x 40 = 520 rows asked for
    assert.equal(m.host.querySelectorAll('#sx-done .sx-row').length, 520);
    const urls = m.srv.calls.filter((c) => c.key === 'GET /api/schedules/history').map((c) => c.url).slice(-2);
    const to = /&to=([^&]+)/.exec(urls[0])[1];
    assert.deepEqual(urls, [`/api/schedules/history?limit=500&to=${to}`, `/api/schedules/history?limit=21&to=${to}&offset=500`]);
    press(more());
    await settle();
    assert.equal(m.host.querySelectorAll('#sx-done .sx-row').length, 560);
    assert.equal(more(), null);
  } finally { m.view.destroy(); }
});

test('nothing waits and runs are done: the examples, then Done; the headline drops its "yet"', async () => {
  const m = mount({ starts: [past('t_p')] });
  try {
    await m.view.load();
    assert.equal(m.headlineEl.textContent, 'Nothing is scheduled');
    assert.ok(m.host.querySelector('.sx-empty'));
    assert.deepEqual([...m.host.querySelectorAll('.sx-table > *')].map((x) => x.className), ['sx-empty', 'sx-done']);
    assert.ok(rowOf(m.host, 'h:t_p'));
  } finally { m.view.destroy(); }
});

test('the calendar: open, arrow keys move the focus, Enter picks, Escape closes and focuses the day button, picking the picked day clears it, Back to all days', async () => {
  // Noon: the ticket starts 100 minutes from now, and late in the evening that is tomorrow, not the day picked here.
  const realNow = Date.now;
  const noon = new Date().setHours(12, 0, 0, 0);
  Date.now = () => noon;
  const m = mount({ tickets: [ticket('t_a')] });
  try {
    await m.view.load();
    const aside = m.host.querySelector('aside#schedules-cal.sx-cal');
    assert.ok(aside && aside.hidden);
    m.dayBtn.click();
    assert.equal(m.dayBtn.getAttribute('aria-expanded'), 'true');
    assert.equal(aside.hidden, false);
    const cells = () => [...aside.querySelectorAll('button.sx-cal-day')];
    assert.ok([35, 42].includes(cells().length));
    assert.ok(cells().every((c) => c.classList.contains('day-cell')), 'every day is the library\'s Calendar day');
    assert.deepEqual([...aside.querySelectorAll('.sx-cal-wd')].map((x) => x.textContent), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
    assert.match(aside.querySelector('.sx-cal-legend').textContent, /Will start.*Finished.*Problem/);
    const today = dayKey(Date.now(), tz);
    assert.equal(document.activeElement.dataset.day, today, 'opening focuses today');
    assert.equal(cells().filter((c) => c.tabIndex === 0).length, 1);
    const at = () => cells().indexOf(document.activeElement);
    const start = at();
    key(document.activeElement, start % 7 === 6 ? 'ArrowLeft' : 'ArrowRight');
    const moved = at();
    assert.equal(Math.abs(moved - start), 1);
    assert.equal(document.activeElement.tabIndex, 0, 'the tab stop roves');
    key(document.activeElement, moved < 7 ? 'ArrowDown' : 'ArrowUp');
    assert.equal(Math.abs(at() - moved), 7);
    key(document.activeElement, 'Home');
    assert.equal(at() % 7, 0);
    key(document.activeElement, 'End');
    assert.equal(at() % 7, 6);
    // Escape closes it and gives the focus back to the day button.
    key(document.activeElement, 'Escape');
    assert.equal(aside.hidden, true);
    assert.equal(m.dayBtn.getAttribute('aria-expanded'), 'false');
    assert.equal(document.activeElement, m.dayBtn);
    // Enter on a day (the button's own click) picks it: the day view, the day button, the focus on the head.
    m.dayBtn.click();
    document.activeElement.click();
    const title = dayTitle(Date.now(), tz);
    assert.equal(m.dayBtn.querySelector('.sx-day-label').textContent, title);
    assert.equal(m.dayBtn.hasAttribute('data-picked'), true);
    assert.equal(m.dayBtn.classList.contains('is-picked'), true, 'a picked day is the library\'s .btn.is-picked');
    assert.equal(aside.hidden, true);
    const head = m.host.querySelector('.sx-dayhead');
    assert.equal(head.querySelector('h2').textContent, title);
    assert.equal(head.querySelector('.sx-dayhead-sub').textContent, '1 start');
    assert.equal(document.activeElement, head.querySelector('h2'));
    assert.equal(m.host.querySelector('#sx-done'), null, 'no Done in the day view');
    // Picking the picked day again clears it.
    m.dayBtn.click();
    assert.equal(aside.querySelector('[aria-pressed="true"]').dataset.day, today);
    aside.querySelector(`[data-day="${today}"]`).click();
    assert.equal(m.dayBtn.querySelector('.sx-day-label').textContent, 'Any day');
    assert.equal(m.dayBtn.hasAttribute('data-picked'), false);
    assert.equal(m.host.querySelector('.sx-dayhead'), null);
    // Back to all days clears it and focuses the day button.
    m.dayBtn.click();
    aside.querySelector(`[data-day="${today}"]`).click();
    const back = m.host.querySelector('.sx-dayhead button.sx-back-days');
    assert.equal(back.textContent, 'Back to all days');
    back.click();
    assert.equal(m.host.querySelector('.sx-dayhead'), null);
    assert.equal(m.dayBtn.querySelector('.sx-day-label').textContent, 'Any day');
    assert.equal(document.activeElement, m.dayBtn);
  } finally { m.view.destroy(); Date.now = realNow; }
});

test('the empty state: an example click calls openExample; a modified click keeps the link', async () => {
  const m = mount({});
  try {
    await m.view.load();
    const box = m.host.querySelector('.sx-empty');
    assert.equal(box.querySelector('h2').textContent, 'Start from an example');
    const ex = [...box.querySelectorAll('a.sx-example')];
    assert.deepEqual(ex.map((a) => [a.getAttribute('href'), a.dataset.example]), SCHEDULE_EXAMPLES.map((e) => ['#new/schedule', e.id]));
    assert.equal(ex[0].querySelector('.sx-ex-time').textContent, SCHEDULE_EXAMPLES[0].time);
    assert.equal(ex[0].querySelector('.sx-ex-title').textContent, SCHEDULE_EXAMPLES[0].title);
    assert.equal(ex[0].querySelector('.sx-ex-sub').textContent, SCHEDULE_EXAMPLES[0].sub);
    assert.deepEqual(ex.map((a) => [...a.children].map((c) => c.className)), ex.map(() => ['sx-ex-time', 'sx-ex-text']), 'time, then one text span');
    assert.deepEqual([...ex[0].querySelector('.sx-ex-text').children].map((c) => c.className), ['sx-ex-title', 'sx-ex-sub']);
    assert.equal(m.host.querySelector('#sx-done'), null, 'nothing ran: no Done');
    assert.equal(m.headlineEl.textContent, 'Nothing is scheduled yet');
    const click = (a, o = {}) => { const e = new window.MouseEvent('click', { bubbles: true, cancelable: true, ...o }); a.dispatchEvent(e); return e; };
    for (const o of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      assert.equal(click(ex[1], o).defaultPrevented, false, JSON.stringify(o));
    }
    assert.deepEqual(m.calls.openExample, []);
    const e = click(ex[1]);
    assert.equal(e.defaultPrevented, true);
    assert.deepEqual(m.calls.openExample, [SCHEDULE_EXAMPLES[1].id]);
  } finally { m.view.destroy(); }
});

test('show({ open }) opens the named row after load; an unknown one replaces the hash with #schedules', async () => {
  const proto = window.HTMLElement.prototype;
  const had = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  const scrolled = [];
  proto.scrollIntoView = function (o) { scrolled.push([this, o]); };
  const prev = location.hash;
  const m = mount({ schedules: [series('sch_1')], tickets: [ticket('t_a'), ticket('t_b', { runAt: iso(Date.now() + 3 * 3600_000) })] });
  try {
    m.view.show({ open: { kind: 'ticket', id: 't_b' }, done: false });
    assert.equal(m.host.querySelector('.sx-open'), null, 'nothing before the load');
    await m.view.load();
    const btn = rowOf(m.host, 't:t_b').querySelector('.sx-row-btn');
    assert.equal(btn.getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, btn);
    assert.deepEqual(scrolled.map(([el, o]) => [el, o]), [[btn, { block: 'nearest' }]]);
    m.view.show({ open: { kind: 'series', id: 'sch_1' } });
    await m.view.load();
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
    assert.equal(rowOf(m.host, 't:t_b').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'false');
    // Unknown: the hash goes back to the page, nothing else changes.
    location.hash = '#schedules/s:sch_gone';
    m.view.show({ open: { kind: 'series', id: 'sch_gone' } });
    await m.view.load();
    assert.equal(location.hash, '#schedules');
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true', 'the open row stays');
    // `done` (the old Activity link) goes to Done after the load: its head is scrolled to and focused, once.
    m.srv.routes['GET /api/schedules/history'] = { starts: [past('t_p')] };
    scrolled.length = 0;
    m.view.show({ open: null, done: true });
    await m.view.load();
    const head = m.host.querySelector('#sx-done .sx-part h2');
    assert.equal(document.activeElement, head);
    assert.deepEqual(scrolled.map(([el, o]) => [el, o]), [[head, { block: 'start' }]]);
    await m.view.load();
    assert.equal(scrolled.length, 1, 'a later load does not scroll again');
    assert.equal(document.activeElement, m.host.querySelector('#sx-done .sx-part h2'), 'the rebuilt head keeps the focus');
  } finally {
    m.view.destroy();
    location.hash = prev;
    if (had) Object.defineProperty(proto, 'scrollIntoView', had); else delete proto.scrollIntoView;
  }
});

test('a hold member\'s row has no actions; a firing ticket\'s row has none', async () => {
  const held = ticket('t_h', { runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 't_x', policy: 'hold', title: 'X', status: 'running' } });
  const firing = ticket('t_f', { status: 'firing' });
  const m = mount({ tickets: [held, firing] });
  try {
    await m.view.load();
    toggle(m.host, 't:t_h');
    assert.ok(rowOf(m.host, 't:t_h').querySelector('.sx-open'));
    assert.equal(rowOf(m.host, 't:t_h').querySelector('.sx-acts'), null);
    assert.equal(rowOf(m.host, 't:t_h').closest('.sx-chain').querySelector('.sx-chain-foot'), null);
    toggle(m.host, 't:t_f');
    assert.equal(rowOf(m.host, 't:t_f').querySelector('.sx-eta').textContent, 'starting now');
    assert.ok(rowOf(m.host, 't:t_f').querySelector('.sx-open'));
    assert.equal(rowOf(m.host, 't:t_f').querySelector('.sx-acts'), null);
  } finally { m.view.destroy(); }
});

test('repaint keeps the open row, the note and the focused control', async () => {
  const m = mount({ schedules: [series('sch_1')], tickets: [ticket('t_a')] });
  m.srv.routes['POST /api/schedules/sch_1/run-now'] = { status: 'queued' };
  try {
    await m.view.load();
    toggle(m.host, 's:sch_1');
    actOf(m.host, 's:sch_1', 'run').click();
    await settle();
    const edit = actOf(m.host, 's:sch_1', 'edit');
    edit.focus();
    m.view.repaint();
    assert.notEqual(actOf(m.host, 's:sch_1', 'edit'), edit, 'rebuilt');
    assert.equal(document.activeElement, actOf(m.host, 's:sch_1', 'edit'), 'the focus follows to the new control');
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note').textContent, 'Extra run started.');
    // A load (the server's schedules-changed) keeps them too.
    rowOf(m.host, 's:sch_1').querySelector('.sx-row-btn').focus();
    await m.view.load();
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
    assert.equal(document.activeElement, rowOf(m.host, 's:sch_1').querySelector('.sx-row-btn'));
    assert.equal(rowOf(m.host, 's:sch_1').querySelector('.sx-note').textContent, 'Extra run started.');
  } finally { m.view.destroy(); }
});

test('destroy clears the minute timer', async () => {
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  const timers = [];
  const cleared = [];
  globalThis.setInterval = (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; };
  globalThis.clearInterval = (t) => { cleared.push(t); };
  const realNow = Date.now;
  try {
    const m = mount({ tickets: [ticket('t_a')] });
    await m.view.load();
    await m.view.load();
    assert.equal(timers.length, 1, 'one timer, however many paints');
    assert.equal(timers[0].ms, 30_000);
    // A tick repaints the headline and every eta, in place.
    const eta = rowOf(m.host, 't:t_a').querySelector('.sx-eta[data-at]');
    assert.equal(eta.textContent, 'in 1 h 40 min');
    const t0 = realNow();
    Date.now = () => t0 + 10 * MIN;
    timers[0].fn();
    assert.equal(rowOf(m.host, 't:t_a').querySelector('.sx-eta'), eta, 'no rebuild');
    assert.equal(eta.textContent, 'in 1 h 30 min');
    assert.equal(m.headlineEl.textContent, 'Next run starts in 1 h 30 min');
    m.view.destroy();
    assert.deepEqual(cleared, [timers[0]]);
    // A hidden page stops it on the next tick.
    const h = mount({ tickets: [ticket('t_a')] }, {}, { section: true });
    await h.view.load();
    const t = timers.at(-1);
    h.root.classList.add('hidden');
    t.fn();
    assert.equal(cleared.at(-1), t);
    h.view.destroy();
  } finally { globalThis.setInterval = realSet; globalThis.clearInterval = realClear; Date.now = realNow; }
});

// ── review cycle 1 ──────────────────────────────────────────────────────────────────────────────────────────────

/** A live plain chain: run 1 is going, runs 2 and 3 wait after it. */
function liveChain() {
  const mem = (k, o) => ({ ticketId: `t_l${k}`, pipelineId: null, title: `L ${k}`, projectKey: 'app', workspaceId: null, projectDir: '/code/app', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const chains = [{ id: 'p:p_l1', title: 'L 1', members: [mem(1, { ticketId: null, pipelineId: 'p_l1', state: 'current' }), mem(2, { state: 'waiting' }), mem(3, { state: 'waiting' })] }];
  const tickets = [2, 3].map((k) => ticket(`t_l${k}`, { runAt: AFTER_RUN_AT, after: { kind: k === 2 ? 'pipeline' : 'ticket', id: k === 2 ? 'p_l1' : 't_l2', policy: 'done', title: `L ${k - 1}`, status: k === 2 ? 'running' : 'scheduled' } }));
  return { chains, tickets };
}

/** A working run sequence: S two runs (since `since`), S three and S four wait in line behind it. */
const workingSeq = (since = null) => ({ id: 'g_work', kind: 'sequence', title: 'Rework', projectKey: 'app', state: 'working', stop: null, members: [
  { position: 1, title: 'S one', pipelineId: 'p_s1', ticketId: 't_s1', status: 'done', ticket: null, after: null },
  { position: 2, title: 'S two', pipelineId: 'p_s2', ticketId: 't_s2', status: 'running', ...(since != null ? { runningSince: since } : {}), ticket: null, after: 1 },
  { position: 3, title: 'S three', pipelineId: null, ticketId: 't_s3', status: null, ticket: { id: 't_s3', status: 'scheduled', runAt: null, after: true }, after: 2 },
  { position: 4, title: 'S four', pipelineId: null, ticketId: 't_s4', status: null, ticket: { id: 't_s4', status: 'scheduled', runAt: null, after: true }, after: 3 },
] });
const lineOf = (host, key) => host.querySelector(`.sx-chain[data-chain="${key}"]`);

test('a line head\'s Open run opens the run the others wait for: a chain, a sequence and a lone wait; a start-time head has none', async () => {
  const { chains, tickets } = liveChain();
  const wait = ticket('t_w', { runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 't_y', policy: 'done', title: 'Y', status: 'running', pipelineId: 'p_y' } });
  const at = ticket('t_at');
  const next = ticket('t_nx', { runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 't_at', policy: 'done', title: 'Run t_at', status: 'scheduled' } });
  const mem = (id, after) => ({ ticketId: id, pipelineId: null, title: `Run ${id}`, state: 'waiting', projectKey: 'app', workspaceId: null, projectDir: '/code/app', after, waitsFor: null });
  const timed = { id: 't:t_at', title: 'Run t_at', members: [mem('t_at', null), mem('t_nx', 1)] };
  const m = mount({ tickets: [...tickets, wait, at, next], chains: [...chains, timed] }, { runGroups: () => [workingSeq()] });
  try {
    await m.view.load();
    const openOf = (key) => lineOf(m.host, key).querySelector(':scope > .sx-line-head .sx-line-open');
    openOf('p:p_l1').click();
    openOf('seq:g_work').click();
    openOf('wait:t_w').click();
    await settle();
    assert.deepEqual(m.calls.openRun, [
      { runId: null, pipelineId: 'p_l1', projectDir: '/code/app', projectKey: 'app' },
      { runId: 't_s2', pipelineId: 'p_s2', projectDir: null, projectKey: 'app' },
      { runId: 't_y', pipelineId: 'p_y', projectDir: '/code/app', projectKey: null },
    ]);
    assert.equal(m.srv.calls.filter((c) => c.key.startsWith('POST')).length, 0, 'navigation only: nothing is posted');
    assert.equal(lineOf(m.host, 't:t_at').querySelector('.sx-line-head .sx-line-mark.sx-time-mark') != null, true);
    assert.equal(openOf('t:t_at'), null, 'nothing ran yet: no Open run');
  } finally { m.view.destroy(); }
});

test('the minute tick: a running head\'s time grows in place, and the headline still counts the runs that wait', async () => {
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  const timers = [];
  globalThis.setInterval = (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; };
  globalThis.clearInterval = () => {};
  const realNow = Date.now;
  const t0 = realNow();
  const m = mount({}, { runGroups: () => [workingSeq(t0 - 12 * MIN)] });
  try {
    await m.view.load();
    const state = lineOf(m.host, 'seq:g_work').querySelector('.sx-line-state');
    assert.deepEqual([state.textContent, m.headlineEl.textContent], ['running now · 12 min', '2 runs wait their turn']);
    Date.now = () => t0 + 10 * MIN;
    timers[0].fn();
    assert.equal(lineOf(m.host, 'seq:g_work').querySelector('.sx-line-state'), state, 'no rebuild');
    assert.deepEqual([state.textContent, m.headlineEl.textContent], ['running now · 22 min', '2 runs wait their turn']);
  } finally { m.view.destroy(); globalThis.setInterval = realSet; globalThis.clearInterval = realClear; Date.now = realNow; }
});

test('a focused head Open run keeps the focus across a load; a link to a line\'s started first run lands on its line', async () => {
  const proto = window.HTMLElement.prototype;
  const had = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  proto.scrollIntoView = function () {};
  const prev = location.hash;
  const mem = (k, o) => ({ ticketId: `t_h${k}`, pipelineId: null, title: `H ${k}`, projectKey: 'app', workspaceId: null, projectDir: '/code/app', after: k > 1 ? k - 1 : null, waitsFor: null, ...o });
  const chains = [{ id: 't:t_h1', title: 'H 1', members: [mem(1, { pipelineId: 'p_h1', state: 'current' }), mem(2, { state: 'waiting' })] }];
  const tickets = [ticket('t_h2', { runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 't_h1', policy: 'done', title: 'H 1', status: 'running', pipelineId: 'p_h1' } })];
  const m = mount({ tickets, chains });
  try {
    await m.view.load();
    const first = lineOf(m.host, 't:t_h1').querySelector('.sx-line-open');
    assert.ok(first.matches('.link-btn.link-btn-ink.link-btn-line'), 'Open run is the library\'s ink Link button, 24px');
    first.focus();
    await m.view.load();
    const again = lineOf(m.host, 't:t_h1').querySelector('.sx-line-open');
    assert.notEqual(again, first, 'rebuilt');
    assert.equal(document.activeElement, again, 'the focus follows to the new Open run of the same line');
    // #schedules/t:t_h1: the run started (no row of its own), so the link lands on its line.
    first.blur();
    document.body.focus();
    location.hash = '#schedules/t:t_h1';
    m.view.show({ open: { kind: 'ticket', id: 't_h1' } });
    await m.view.load();
    assert.equal(location.hash, '#schedules/t:t_h1', 'the line answers the link');
    assert.equal(document.activeElement.closest('.sx-chain[data-chain]'), lineOf(m.host, 't:t_h1'));
  } finally {
    m.view.destroy();
    location.hash = prev;
    if (had) Object.defineProperty(proto, 'scrollIntoView', had); else delete proto.scrollIntoView;
  }
});

test('the chain foot: Cancel the N that wait asks first, names N to the server and holds its button while it runs', async () => {
  const no = mount(liveChain(), { confirmAnswer: false });
  try {
    await no.view.load();
    const foot = () => no.host.querySelector('.sx-chain[data-chain="p:p_l1"] .sx-cancel-waiting');
    assert.equal(foot().textContent, 'Cancel the 2 that wait');
    foot().click();
    await settle();
    assert.deepEqual(no.confirms, [{ title: 'Cancel the runs that wait', message: 'Cancel the 2 runs that wait in this row? They will not start.', confirmLabel: 'Cancel 2 runs' }]);
    assert.equal(no.srv.count('POST /api/schedules/chains/cancel-waiting'), 0, 'declined: nothing is sent');
  } finally { no.view.destroy(); }
  const m = mount(liveChain());
  m.srv.routes['POST /api/schedules/chains/cancel-waiting'] = { canceled: 2 };
  try {
    await m.view.load();
    const foot = () => m.host.querySelector('.sx-chain[data-chain="p:p_l1"] .sx-cancel-waiting');
    m.srv.hold('POST /api/schedules/chains/cancel-waiting');
    press(foot());
    await settle();
    assert.equal(foot().disabled, true, 'held while the request is out');
    assert.equal(foot().getAttribute('aria-busy'), 'true');
    press(foot());
    await settle();
    m.srv.release('POST /api/schedules/chains/cancel-waiting');
    await settle();
    assert.deepEqual(m.srv.calls.filter((c) => c.key === 'POST /api/schedules/chains/cancel-waiting').map((c) => c.body), [{ chainId: 'p:p_l1', expect: 2 }]);
    assert.equal(m.confirms.length, 1);
    assert.equal(foot().disabled, false, 'enabled again once it answered');
  } finally { m.view.destroy(); }
});

test('a keyboard press on a held action: the focus comes back to that control once it is enabled again', async () => {
  const missed = ticket('t_m', { status: 'missed', runAt: iso(Date.now() - 3600_000) });
  const m = mount({ schedules: [series('sch_1')], tickets: [missed], feed: [notice(7, { ticketId: 't_m', title: 'Run t_m' })] });
  m.srv.routes['POST /api/schedules/sch_1/run-now'] = { status: 'queued' };
  m.srv.routes['POST /api/schedules/sch_1/skip-next'] = { kind: 'recurring' };
  m.srv.routes['POST /api/schedules/t_m/run-now'] = { status: 'queued' };
  try {
    await m.view.load();
    toggle(m.host, 's:sch_1');
    for (const act of ['run', 'skip']) {
      const k = `POST /api/schedules/sch_1/${act === 'run' ? 'run-now' : 'skip-next'}`;
      m.srv.hold(k);
      actOf(m.host, 's:sch_1', act).focus();
      press(actOf(m.host, 's:sch_1', act));
      await settle();
      assert.equal(actOf(m.host, 's:sch_1', act).disabled, true, act);
      m.srv.release(k);
      await settle();
      assert.equal(document.activeElement, actOf(m.host, 's:sch_1', act), `${act}: the focus is back on it`);
    }
    // A Needs you button too (its card stays: the notice is still open in this rig).
    m.srv.hold('POST /api/schedules/t_m/run-now');
    cardOf(m.host, 'n:7').querySelector('[data-act="run"]').focus();
    press(cardOf(m.host, 'n:7').querySelector('[data-act="run"]'));
    await settle();
    m.srv.release('POST /api/schedules/t_m/run-now');
    await settle();
    assert.equal(document.activeElement, cardOf(m.host, 'n:7').querySelector('[data-act="run"]'));
    // A person who moved the focus on keeps it there.
    const out = document.createElement('button');
    document.body.append(out);
    m.srv.hold('POST /api/schedules/sch_1/run-now');
    actOf(m.host, 's:sch_1', 'run').focus();
    press(actOf(m.host, 's:sch_1', 'run'));
    await settle();
    out.focus();
    m.srv.release('POST /api/schedules/sch_1/run-now');
    await settle();
    assert.equal(document.activeElement, out);
    out.remove();
  } finally { m.view.destroy(); }
});

test('Needs you: a resolve that fails after the action succeeded reads as done, and the other notices are still resolved', async () => {
  const missed = ticket('t_m', { status: 'missed', runAt: iso(Date.now() - 3600_000) });
  const stoppedChains = [{ id: 'p:p_c1', title: 'C 1', members: [
    { ticketId: null, pipelineId: 'p_c1', title: 'C 1', state: 'failed', ticketStatus: null, after: null, projectDir: '/code/app' },
    { ticketId: 't_c2', pipelineId: null, title: 'C 2', state: 'failed', ticketStatus: 'missed', after: 1, projectDir: '/code/app' },
    { ticketId: 't_c3', pipelineId: null, title: 'C 3', state: 'failed', ticketStatus: 'missed', after: 2, projectDir: '/code/app' }] }];
  const tickets = [missed, ...[2, 3].map((k) => ticket(`t_c${k}`, { status: 'missed', runAt: AFTER_RUN_AT, after: { kind: k === 2 ? 'pipeline' : 'ticket', id: k === 2 ? 'p_c1' : 't_c2', policy: 'done', title: 'C', status: 'error' } }))];
  const feed = [notice(7, { ticketId: 't_m', title: 'Run t_m' }), notice(31, { ticketId: 't_c2' }), notice(32, { ticketId: 't_c3' })];
  const m = mount({ tickets, stoppedChains, feed });
  m.srv.routes['POST /api/schedules/t_m/run-now'] = { status: 'fired', runId: 't_m' };
  m.srv.routes['POST /api/notifications/7/resolve'] = [500, { error: 'boom' }];
  m.srv.routes['POST /api/schedules/chains/start-anyway'] = { status: 'fired', runId: 't_c2' };
  m.srv.routes['POST /api/notifications/31/resolve'] = [404, { error: 'gone' }];
  try {
    await m.view.load();
    cardOf(m.host, 'n:7').querySelector('[data-act="run"]').click();
    await settle();
    assert.deepEqual(m.toasts, [], 'no "Could not start the run now" after the run started');
    assert.equal(m.calls.openRun.length, 1);
    cardOf(m.host, 'stop:p:p_c1').querySelector('[data-act="start-anyway"]').click();
    await settle();
    assert.deepEqual(m.toasts, []);
    assert.equal(m.srv.count('POST /api/notifications/32/resolve'), 1, 'one failed resolve does not stop the next');
    // Dismiss is the resolve itself: its failure is the action's.
    m.srv.routes['GET /api/schedules'] = { schedules: [], tickets: [], counts: {} };
    m.srv.routes['GET /api/notifications'] = (b) => ({ notifications: [notice(9, { kind: 'failed', ticketId: 't_x', message: 'could not start: x.' })], unread: 1 });
    m.srv.routes['POST /api/notifications/9/resolve'] = [500, { error: 'boom' }];
    await m.view.load();
    cardOf(m.host, 'n:9').querySelector('[data-act="dismiss"]').click();
    await settle();
    assert.equal(m.toasts.length, 1);
    assert.equal(m.toasts[0].tone, 'err');
  } finally { m.view.destroy(); }
});

test('a hidden page never opens a pending row nor rewrites another page\'s hash; the next visit asks again', async () => {
  const prev = location.hash;
  const m = mount({ tickets: [ticket('t_a')] }, {}, { section: true });
  try {
    location.hash = '#schedules/t:t_gone';
    m.view.show({ open: { kind: 'ticket', id: 't_gone' } });
    // The person clicks Runs before the loads land: the page is hidden, the Runs list's loads still call load().
    m.root.classList.add('hidden');
    location.hash = '#runs';
    await m.view.load();
    await m.view.load();
    assert.equal(location.hash, '#runs');
    // Back on the page with a named row: it opens then.
    m.root.classList.remove('hidden');
    location.hash = '#schedules/t:t_a';
    m.view.show({ open: { kind: 'ticket', id: 't_a' } });
    await m.view.load();
    assert.equal(rowOf(m.host, 't:t_a').querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
  } finally { m.view.destroy(); location.hash = prev; }
});

test('a defragment row\'s meta ends with its scope words; a plain row has no such piece', async () => {
  const m = mount({ schedules: [series('sch_def', { title: 'Memory defragment (global)', summary: summary({ workflowId: 'wf_memory_defrag', memoryScope: 'global' }) })],
    tickets: [ticket('t_plain')] });
  try {
    await m.view.load();
    const def = rowOf(m.host, 's:sch_def').querySelector('.sx-meta');
    assert.equal(def.querySelector('.sx-defrag').textContent, 'Defragments global memory');
    assert.equal(def.lastElementChild, def.querySelector('.sx-defrag'), 'last in the meta line');
    assert.equal(def.querySelector('.sx-defrag').previousElementSibling.textContent, '·', 'after a separator');
    assert.equal(rowOf(m.host, 't:t_plain').querySelector('.sx-meta .sx-defrag'), null);
  } finally { m.view.destroy(); }
});

// ── PR 1923 review fixes, Task 1 (findings 4, 5) ─────────────────────────────────────────────────────────────────
test('Cancel the N that wait on a stop card asks, then posts the chain\'s cancel with the count', async () => {
  // A ran, B was canceled before it made a run, C was missed after B: nothing to start or open, one run waits.
  const mem = (id, o) => ({ ticketId: `t_${id}`, pipelineId: null, title: id, state: 'failed', ticketStatus: 'missed', projectKey: 'app', workspaceId: null,
    projectDir: '/code/app', after: null, waitsFor: null, ...o });
  const stoppedChains = [{ id: 'p:p_A', title: 'A', members: [mem('A', { ticketId: null, pipelineId: 'p_A', state: 'done', ticketStatus: null }),
    mem('B', { ticketStatus: 'canceled', after: 1 }), mem('C', { after: 2 })] }];
  const tickets = [ticket('t_C', { status: 'missed', runAt: AFTER_RUN_AT, after: { kind: 'ticket', id: 't_B', policy: 'done', title: 'B', status: 'canceled' } })];
  const no = mount({ tickets, stoppedChains, feed: [notice(41, { ticketId: 't_C', title: 'C' })] }, { confirmAnswer: false });
  try {
    await no.view.load();
    const card = cardOf(no.host, 'stop:p:p_A');
    assert.equal(card.querySelector('.sx-need-title').textContent, '‘B’ was canceled');
    assert.deepEqual([...card.querySelectorAll('button')].map((b) => [b.dataset.act, b.textContent]), [['cancel-waiting', 'Cancel the 1 that waits']]);
    card.querySelector('[data-act="cancel-waiting"]').click();
    await settle();
    assert.deepEqual(no.confirms, [{ title: 'Cancel the runs that wait', message: 'Cancel the 1 run that waits in this row? It will not start.', confirmLabel: 'Cancel 1 run' }]);
    assert.equal(no.srv.count('POST /api/schedules/chains/cancel-waiting'), 0, 'declined: nothing is sent');
  } finally { no.view.destroy(); }
  const m = mount({ tickets, stoppedChains, feed: [notice(41, { ticketId: 't_C', title: 'C' })] });
  m.srv.routes['POST /api/schedules/chains/cancel-waiting'] = { canceled: 1 };
  try {
    await m.view.load();
    const btn = () => cardOf(m.host, 'stop:p:p_A').querySelector('[data-act="cancel-waiting"]');
    m.srv.hold('POST /api/schedules/chains/cancel-waiting');
    press(btn(), 1);
    await settle();
    assert.equal(btn().disabled, true, 'held while the request is out');
    press(btn(), 1);
    await settle();
    m.srv.release('POST /api/schedules/chains/cancel-waiting');
    await settle();
    assert.deepEqual(m.srv.calls.filter((c) => c.key === 'POST /api/schedules/chains/cancel-waiting').map((c) => c.body), [{ chainId: 'p:p_A', expect: 1 }]);
    assert.equal(m.confirms.length, 1);
    // The card's folded notice is resolved after the cancel, then the page reloads.
    const keys = m.srv.keys();
    const at = keys.indexOf('POST /api/schedules/chains/cancel-waiting');
    assert.ok(keys.indexOf('POST /api/notifications/41/resolve') > at, keys.join(','));
    assert.ok(keys.lastIndexOf('GET /api/schedules') > keys.indexOf('POST /api/notifications/41/resolve'));
  } finally { m.view.destroy(); }
});

test('Dismiss all resolves every dismissable card in one request', async () => {
  const feed = [notice(31, { kind: 'failed', ticketId: 't_x', title: 'X', message: 'could not start: x.' }),
    notice(32, { kind: 'run_error', ticketId: 't_y', pipelineId: 'p_y', title: 'Y', message: 'ended with an error.' })];
  const m = mount({ tickets: [ticket('t_a')], feed });
  m.srv.routes['POST /api/notifications/resolve'] = { ok: true, resolved: 2 };
  try {
    await m.view.load();
    const head = m.host.querySelector('.sx-needs-head');
    assert.ok(head, 'the heading sits in its own row');
    assert.equal(head.querySelector('h2.sx-needs').textContent, 'Needs you');
    const btn = () => m.host.querySelector('.sx-needs-head [data-act="dismiss-all"]');
    assert.equal(btn().textContent, 'Dismiss all');
    assert.equal(btn().className, 'btn btn-quiet btn-sm sx-dismiss-all');
    assert.equal(m.host.querySelector('.sx-needs-head .sx-mark-read'), null);
    m.srv.hold('POST /api/notifications/resolve');
    const node = btn();
    node.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    assert.equal(btn().disabled, true, 'held while the request is out');
    assert.equal(btn().getAttribute('aria-busy'), 'true');
    node.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    await settle();
    m.srv.release('POST /api/notifications/resolve');
    await settle();
    const posts = m.srv.calls.filter((c) => c.key === 'POST /api/notifications/resolve');
    assert.deepEqual(posts.map((c) => c.body), [{ ids: [32, 31] }], 'one request, numbers, newest card first');
    assert.equal(m.confirms.length, 0, 'no confirm');
    assert.equal(m.srv.keys().filter((k) => /\/api\/notifications\/\d+\/resolve$/.test(k)).length, 0);
    assert.ok(m.srv.keys().lastIndexOf('GET /api/schedules') > m.srv.keys().indexOf('POST /api/notifications/resolve'), 'the page reloads');
  } finally { m.view.destroy(); }
  // One dismissable card: no Dismiss all.
  const one = mount({ tickets: [ticket('t_a')], feed: [feed[0]] });
  try {
    await one.view.load();
    assert.ok(one.host.querySelector('h2.sx-needs'));
    assert.equal(one.host.querySelector('[data-act="dismiss-all"]'), null);
  } finally { one.view.destroy(); }
});

// ── PR 1923 review fixes, Task 3 (findings 3, 8) ─────────────────────────────────────────────────────────────────
test('a failed notices request still paints the schedules', async () => {
  const note = notice(51, { kind: 'completed', severity: 'info', unread: false, readAt: iso(Date.now() - 20 * MIN), ticketId: 't_note', title: 'Noted', message: 'finished.' });
  const m = mount({ tickets: [ticket('t_a')], feed: [note] });
  m.srv.routes['GET /api/notifications'] = (_b, u) => (u.includes('problems=1') ? [500, { error: 'The notices could not be read.' }] : { notifications: [note], unread: 0 });
  try {
    await m.view.load();   // resolves: neither load() nor loadFeed() rejects
    assert.ok(rowOf(m.host, 't:t_a'), 'the schedules are painted');
    assert.equal(m.headlineEl.textContent, 'Next run starts in 1 h 40 min');
    assert.ok(rowOf(m.host, 'n:51'), 'the feed that came is painted in Done');
    assert.equal(m.msgEl.textContent, 'The notices could not be read.');
    assert.match(m.msgEl.className, /\berr\b/);
  } finally { m.view.destroy(); }
});

test('a load reads the month\'s starts by range, in pages', async () => {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const at = midnight.getTime();
  const all = Array.from({ length: 600 }, (_, i) => ({ ...past(`t_r${String(i).padStart(3, '0')}`), at: iso(at), startedAt: iso(at) }));
  const m = mount({ tickets: [ticket('t_a', { runAt: iso(Date.now() + 2 * 86_400_000) })] });
  m.srv.routes['GET /api/schedules/history'] = historyOf(all);
  try {
    await m.view.load();
    const ranged = m.srv.calls.filter((c) => c.key === 'GET /api/schedules/history' && /[?&]from=/.test(c.url)).map((c) => new URL(c.url, 'http://x').searchParams);
    assert.equal(ranged.length, 2, 'two pages of 500');
    assert.deepEqual(ranged.map((q) => [q.get('limit'), q.get('offset')]), [['500', null], ['500', '500']]);
    assert.equal(ranged[0].get('to'), ranged[1].get('to'), 'one end time for every page');
    assert.ok(Date.parse(ranged[0].get('from')) <= at, 'from the grid\'s first day');
    const today = dayKey(Date.now(), tz);
    m.dayBtn.click();
    m.host.querySelector(`aside [data-day="${today}"]`).click();
    assert.equal(m.host.querySelector('.sx-dayhead .sx-dayhead-sub').textContent, '600 starts');
    assert.equal(m.host.querySelectorAll('.sx-row').length, 600);
  } finally { m.view.destroy(); }
});
