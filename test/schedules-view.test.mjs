// test/schedules-view.test.mjs — the Schedules page view (one page, rows opened in place): its ticket accessors (every
// model ticket; upcoming() drops the ones more than a window out; an optimistic upsert by id and a forget), and the
// facts, notices and buttons it draws from pageModel.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { assertRunIcon, assertNoRunIcon } from './helpers/run-icon.mjs';

const { window } = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost:4317/#schedules' });
for (const k of ['document', 'location', 'DOMParser']) Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
const realFetch = globalThis.fetch;
after(() => { globalThis.fetch = realFetch; });
const { createSchedulesView } = await import('../ui/public/schedules-view.mjs');

const summary = { target: 'project', workflowId: 'wf_default', prompt: 'p', source: null, sourceBranch: null, mock: false };
const ticketAt = (id, ms, extra = {}) => ({ id, kind: 'once', scheduleId: null, title: id, runAt: new Date(Date.now() + ms).toISOString(),
  scheduledFor: new Date(Date.now() + ms).toISOString(), status: 'scheduled', ifMissed: 'run', graceMin: 360, summary, ...extra });
const SOON = ticketAt('t_soon', 3600_000);
const WEEK = ticketAt('t_week', 3 * 86400_000, { resumePipelineId: 'p_1' });

/** The server, as the page reads it: the list, the past starts, every notice and the open problems among them. */
function serve({ list = {}, feed = [], unread = 0, starts = [] } = {}) {
  globalThis.fetch = async (url) => {
    const u = String(url);
    const key = u.split('?')[0];
    let body = {};
    if (key === '/api/schedules') body = { schedules: [], tickets: [SOON, WEEK], counts: {}, ...list };
    else if (key === '/api/schedules/history') body = { starts };
    else if (key === '/api/notifications') {
      body = { notifications: u.includes('problems=1') ? feed.filter((n) => n.severity === 'problem' && !n.resolvedAt) : feed, unread };
    }
    return { ok: true, status: 200, json: async () => body };
  };
}

function view(deps = {}) {
  const host = document.createElement('div');
  const headlineEl = document.createElement('h1');
  const msgEl = document.createElement('p');
  document.body.replaceChildren(headlineEl, host, msgEl);
  const v = createSchedulesView({ host, headlineEl, msgEl, deps: { confirmModal: async () => true, targetLabel: () => '', workflowLabel: () => '', ...deps } });
  return { v, host, msgEl };
}

async function mount(extra = {}) {
  serve({ list: extra });
  const { v } = view();
  await v.load();
  return v;
}

const rowOf = (host, key) => [...host.querySelectorAll('.sx-row[data-key]')].find((r) => r.dataset.key === key);
const cardOf = (host, key) => [...host.querySelectorAll('.sx-need[data-key]')].find((r) => r.dataset.key === key);
/** Open a row in place and return it (re-read: a repaint rebuilds it). */
function open(host, key) {
  rowOf(host, key).querySelector('.sx-row-btn').click();
  return rowOf(host, key);
}
const kvs = (row) => [...row.querySelectorAll('.sx-kv')].map((r) => r.textContent);

test('tickets() lists every model ticket, including ones upcoming() leaves out', async () => {
  const view = await mount();
  try {
    assert.deepEqual(view.tickets().map((t) => t.id), ['t_soon', 't_week']);
    assert.deepEqual(view.upcoming(86400_000).map((t) => t.id), ['t_soon'], 'upcoming() drops a ticket more than 24h out');
  } finally { view.destroy(); }
});

test('noteTicket() upserts by id; forgetTicket() removes one', async () => {
  const view = await mount();
  try {
    view.noteTicket({ ...WEEK, status: 'firing' });
    assert.equal(view.tickets().length, 2, 'same id: replaced, not appended');
    assert.equal(view.tickets().find((t) => t.id === 't_week').status, 'firing');
    view.noteTicket(ticketAt('t_new', 7200_000, { resumePipelineId: 'p_2' }));
    assert.deepEqual(view.tickets().map((t) => t.id), ['t_soon', 't_week', 't_new']);
    view.forgetTicket('t_week');
    assert.deepEqual(view.tickets().map((t) => t.id), ['t_soon', 't_new']);
    view.forgetTicket('nope');
    assert.equal(view.tickets().length, 2, 'an unknown id is a no-op');
  } finally { view.destroy(); }
});

test('chains() is empty without a server list, and reflects the loaded chains otherwise', async () => {
  const bare = await mount();
  try {
    assert.deepEqual(bare.chains(), []);
  } finally { bare.destroy(); }
  const member = (ticketId, state, after) => ({ ticketId, pipelineId: null, title: ticketId, state, projectKey: 'p', workspaceId: null, projectDir: '/p', after, waitsFor: null });
  const chains = [{ id: 't:t_soon', title: 't_soon', members: [member('t_soon', 'waiting', null), member('t_week', 'waiting', 1)] }];
  const view = await mount({ chains });
  try {
    assert.deepEqual(view.chains(), chains);
    assert.equal(view.chains(), view.chains(), 'the same array until the next load()');
  } finally { view.destroy(); }
});

test('a row that follows a preset names it; a deleted preset says the next run will fail', async () => {
  const live = ticketAt('t_preset', 3600_000, { presetId: 'rp_aaaaaaaaaaaa', presetName: 'Quick fix' });
  const gone = ticketAt('t_gone', 7200_000, { presetId: 'rp_bbbbbbbbbbbb', presetName: null, presetGoneName: 'Old fix' });
  serve({ list: { tickets: [live, gone] } });
  const { v, host } = view();
  try {
    await v.load();
    // The opened row's Details list names the preset (the closed row's meta is its rule and project only).
    assert.ok(kvs(open(host, 't:t_preset')).includes('PresetQuick fix (read when the run starts)'));
    assert.ok(kvs(open(host, 't:t_gone')).includes('PresetOld fix (deleted: the next run will fail)'));
  } finally { v.destroy(); }
});

test('a request that carries a pr shows a Pull request row in Details; one without shows none', async () => {
  const withPr = ticketAt('t_pr', 3600_000, { summary: { ...summary, pr: { open: 'draft', slices: 'one' } } });
  const without = ticketAt('t_nopr', 7200_000);
  serve({ list: { tickets: [withPr, without] } });
  const { v, host } = view();
  try {
    await v.load();
    // M5 (08-7b Δ30): a stored request's old slices mode is not shown; the row names the open choice only.
    const rows = kvs(open(host, 't:t_pr'));
    assert.ok(rows.includes('Pull requestCreate a draft PR'), rows.join('|'));
    assert.equal(kvs(open(host, 't:t_nopr')).some((t) => t.startsWith('Pull request')), false);
  } finally { v.destroy(); }
});

test('run 4 D22: feed messages read as plain words; the raw detail is kept for the tooltip', async () => {
  const { plainFeedMessage } = await import('../ui/public/schedules-view.mjs');
  assert.deepEqual(plainFeedMessage('paused (drain): Paused while worca was stopping'),
    { text: 'paused · worca was stopping', detail: 'Paused while worca was stopping' });
  assert.deepEqual(plainFeedMessage("paused (usage limit): You've hit your usage limit — resume on Claude, Copilot or Cursor to continue now."),
    { text: 'paused · usage limit reached. Resume on Claude, Copilot or Cursor to continue now.', detail: "You've hit your usage limit" });
  assert.deepEqual(plainFeedMessage('paused (usage limit). resume on Claude to continue now.'),
    { text: 'paused · usage limit reached. Resume on Claude to continue now.', detail: '' });
  assert.deepEqual(plainFeedMessage('ended with an error: spawn ENOENT'), { text: 'ended with an error', detail: 'spawn ENOENT' });
  assert.deepEqual(plainFeedMessage('could not start: project not found.'), { text: 'could not start', detail: 'project not found' });
  assert.deepEqual(plainFeedMessage('finished.'), { text: 'finished.', detail: '' });
  assert.deepEqual(plainFeedMessage('paused (something new): x'), { text: 'paused', detail: 'x' });
});

test('a resolved problem in the feed reads as resolved, says what happened next, opens its run, and counts nowhere', async () => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  const row = (extra) => ({ scope: 'schedule', scheduleId: null, projectDir: '/p', createdAt: at, readAt: null, resolvedAt: null, ...extra });
  const feed = [
    row({ id: 3, kind: 'started', severity: 'info', ticketId: 't_res', pipelineId: 'p_run2', title: 'Run 2', message: 'started after all, when ‘Chat MCP’ finished.', unread: false }),
    row({ id: 2, kind: 'missed', severity: 'problem', ticketId: 't_open', pipelineId: null, title: 'Still missed', message: 'was waiting for ‘A’, which was stopped.', unread: true }),
    // `unread: true` on a resolved row: an older server, or a row marked unread again — the view still never counts it.
    row({ id: 1, kind: 'missed', severity: 'problem', ticketId: 't_res', pipelineId: 'p_run2', title: 'Run 2', message: 'was waiting for ‘Chat MCP’, which was interrupted.', unread: true, resolvedAt: at }),
  ];
  serve({ list: { tickets: [ticketAt('t_open', -3600_000, { status: 'missed' })] }, feed, unread: 1 });
  const opened = [];
  const { v, host } = view({ openRun: (x) => opened.push(x) });
  try {
    await v.load();
    const res = rowOf(host, 'n:1');
    assert.ok(res.querySelector('.sx-out-dot.is-muted'), 'neutral, not amber');
    assert.equal(res.querySelector('.sx-unread-dot'), null, 'never painted as unread');
    // What happened next: the started notice of the same run, its own Done row.
    assert.match(rowOf(host, 'n:3').querySelector('.sx-meta').textContent, /started after all, when ‘Chat MCP’ finished\./);
    assert.equal(res.querySelector('.sx-eta').textContent, 'Open run');
    res.querySelector('.sx-row-btn').click();
    assert.deepEqual(opened, [{ runId: 't_res', pipelineId: 'p_run2', projectDir: '/p' }]);
    // The open miss is still a problem: amber, unread, and its Needs you card (Run now, Cancel it, Reschedule).
    const openRow = rowOf(host, 'n:2');
    assert.ok(openRow.querySelector('.sx-unread-dot'));
    assert.ok(openRow.querySelector('.sx-out-dot.is-amber'));
    assert.deepEqual([...host.querySelectorAll('.sx-need')].map((c) => c.dataset.key), ['n:2'], 'the resolved one is not in Needs you');
    assert.deepEqual([...cardOf(host, 'n:2').querySelectorAll('button')].map((b) => b.textContent), ['Run now', 'Cancel it', 'Reschedule']);
    // Counts: only the open problem.
    assert.equal(host.querySelectorAll('.sx-unread-dot').length, 1);
    assert.equal(v.counts.unread, 1);
    assert.equal(host.querySelector('.sx-mark-read').textContent, 'Mark all read');
  } finally { v.destroy(); }
});

test('a resolved miss with no run says only Resolved; one whose run is known but has no started entry says it started', async () => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  const feed = [
    { id: 5, scope: 'schedule', kind: 'missed', severity: 'problem', ticketId: 't_a', scheduleId: null, pipelineId: null, projectDir: '/p', title: 'A', message: 'was due.', createdAt: at, unread: false, resolvedAt: at },
    { id: 4, scope: 'schedule', kind: 'failed', severity: 'problem', ticketId: 't_b', scheduleId: null, pipelineId: 'p_b', projectDir: '/p', title: 'B', message: 'could not start: x.', createdAt: at, unread: false, resolvedAt: at },
  ];
  serve({ list: { tickets: [SOON] }, feed });   // a waiting run beside them
  const { v, host } = view({ openRun: () => {} });
  try {
    await v.load();
    assert.equal(host.querySelector('.sx-need'), null, 'resolved: nothing needs you');
    // Both read muted; the one with no run has no Open run, the one whose run is known opens it.
    for (const k of ['n:5', 'n:4']) assert.ok(rowOf(host, k).querySelector('.sx-out-dot.is-muted'), k);
    assert.ok(rowOf(host, 'n:5').querySelector('.sx-row-static'), 'no run: no Open run');
    assert.equal(rowOf(host, 'n:5').querySelector('.sx-eta').textContent, '');
    assert.equal(rowOf(host, 'n:4').querySelector('.sx-row-btn .sx-eta').textContent, 'Open run');
  } finally { v.destroy(); }
});

test('#1706: the three Run now buttons (waiting row, series row, missed notice) show the run icon; Resume now does not', async () => {
  const SERIES = { id: 'sch_1', kind: 'recurring', title: 'Nightly', rule: { freq: 'daily', interval: 1, time: '02:00', tz: 'UTC', anchor: '2026-01-01', end: { type: 'never' } }, sentence: 'Every day at 02:00',
    tz: 'UTC', overlap: 'skip', maxFailures: 3, failureStreak: 0, ifMissed: 'run', graceMin: 360, status: 'active', pauseReason: null,
    nextRunAt: new Date(Date.now() + 3600_000).toISOString(), lastResult: null, summary };
  const missed = ticketAt('t_missed', -3600_000, { status: 'missed' });
  const feed = [{ id: 1, kind: 'missed', severity: 'problem', scope: 'schedule', scheduleId: null, ticketId: 't_missed', pipelineId: null, projectDir: '/p',
    title: 'Missed', message: 'was due while worca was off.', unread: true, readAt: null, resolvedAt: null, createdAt: new Date().toISOString() }];
  serve({ list: { schedules: [SERIES], tickets: [SOON, WEEK, missed] }, feed, unread: 1 });
  const { v, host } = view({ labelResumeTarget: () => 'x' });
  try {
    await v.load();
    const named = (root, text) => [...root.querySelectorAll('button')].filter((b) => b.textContent === text);
    const others = [];
    const take = (root) => others.push(...[...root.querySelectorAll('button')].filter((b) => b.textContent !== 'Run now'));
    let row = open(host, 't:t_soon');
    assertRunIcon(named(row.querySelector('.sx-acts'), 'Run now')[0], 'Run now');
    take(row.querySelector('.sx-acts'));
    row = open(host, 't:t_week');
    assertNoRunIcon(named(row.querySelector('.sx-acts'), 'Resume now')[0]);
    take(row.querySelector('.sx-acts'));
    row = open(host, 's:sch_1');
    assertRunIcon(named(row.querySelector('.sx-acts'), 'Run now')[0], 'Run now');
    take(row.querySelector('.sx-acts'));
    const card = cardOf(host, 'n:1');
    assertRunIcon(named(card, 'Run now')[0], 'Run now');
    take(card);
    assert.ok(others.length > 3);
    for (const b of others) assertNoRunIcon(b);
  } finally { v.destroy(); }
});

test('a line of runs: the head names the run the others wait for (mark, title, state, Open run), then Next, 2nd … in line; no heading, rule or bar', async () => {
  const since = Date.now() - 12 * 60_000;
  const after = (id, title, extra = {}) => ({ kind: 'ticket', id, title, policy: 'done', status: 'scheduled', pipelineId: null, ...extra });
  const t2 = ticketAt('t_two', 0, { runAt: '9999-12-31T00:00:00.000Z', title: 'Two', after: after('t_one', 'One', { status: 'running', pipelineId: 'p_one', runningSince: since }) });
  const t3 = ticketAt('t_three', 0, { runAt: '9999-12-31T00:00:00.000Z', title: 'Three', after: after('t_two', 'Two') });
  const member = (ticketId, title, state, pos, o = {}) => ({ ticketId, pipelineId: null, title, state, projectKey: 'app', historyKey: null, workspaceId: null, projectDir: '/p', after: pos, waitsFor: null, ...o });
  const chains = [{ id: 'p:p_one', title: 'One', members: [member('t_one', 'One', 'current', null, { pipelineId: 'p_one', historyKey: 'app' }), member('t_two', 'Two', 'waiting', 1), member('t_three', 'Three', 'waiting', 2)] }];
  serve({ list: { tickets: [SOON, t2, t3], chains } });
  const { v, host } = view();
  try {
    await v.load();
    const line = host.querySelector('.sx-chain[data-chain="p:p_one"]');
    assert.equal(line.dataset.key, 'p:p_one');
    assert.equal(host.querySelector('.sx-bar, .sx-chain-rule, .sx-chain-head'), null, 'no Row of N heading, rule or segment bar');
    const head = line.querySelector(':scope > .sx-line-head');
    assert.ok(head.classList.contains('has-rail'), 'cards follow: the head draws the rail into them');
    const mark = head.querySelector('.sx-line-mark');
    assert.deepEqual([[...mark.classList].join(' '), mark.getAttribute('aria-hidden')], ['sx-line-mark sx-live-dot', 'true']);
    assert.ok(mark.querySelector('svg circle.sx-live-track'), 'the ring: a grey track');
    assert.equal(mark.querySelector('svg circle[stroke-dasharray]').getAttribute('stroke-dasharray'), '14 37.7');
    assert.deepEqual([head.querySelector('h3.sx-line-title').textContent, head.querySelector('.sx-line-state').textContent], ['One', 'running now · 12 min']);
    const state = head.querySelector('.sx-line-state');
    assert.deepEqual([state.dataset.since, state.classList.contains('is-warn')], [String(since), false]);
    const open = head.querySelector('button.sx-line-open');
    assert.deepEqual([open.type, open.dataset.act, open.getAttribute('aria-label'), open.textContent], ['button', 'open-run', 'Open run ‘One’', 'Open run']);
    assert.ok(head.querySelector('.sx-gap'));
    // The cards: their place in line, and the run before each (no state words, no eta).
    const rows = [...line.querySelectorAll('.sx-row')];
    assert.deepEqual(rows.map((r) => [r.querySelector('.sx-t1').textContent, r.querySelector('.sx-t2').textContent, r.querySelector('.sx-rule').textContent]),
      [['Next', 'in line', 'After ‘One’'], ['2nd', 'in line', 'After ‘Two’']]);
    assert.equal(rows[0].classList.contains('is-first'), false, 'the first card\'s rail joins the head\'s');
    assert.ok(line.querySelector('.sx-chain-foot .sx-cancel-waiting'));
    // A line whose first run has a start time: the clock, and no Open run.
    const timed = ticketAt('t_at', 3600_000, { title: 'At' });
    const t4 = ticketAt('t_four', 0, { runAt: '9999-12-31T00:00:00.000Z', title: 'Four', after: after('t_at', 'At') });
    const clock = [{ id: 't:t_at', title: 'At', members: [member('t_at', 'At', 'waiting', null), member('t_four', 'Four', 'waiting', 1)] }];
    serve({ list: { tickets: [timed, t4], chains: clock } });
    await v.load();
    const th = host.querySelector('.sx-chain[data-chain="t:t_at"] .sx-line-head');
    assert.ok(th.querySelector('.sx-line-mark.sx-time-mark svg path[d="M12 7v5l3 2"]'));
    assert.deepEqual([th.querySelector('.sx-line-open'), th.querySelector('.sx-line-state').hasAttribute('data-since')], [null, false]);
    // A head in a warn tone (a paused run the others wait for): its state is amber, with no minutes.
    const t5 = ticketAt('t_five', 0, { runAt: '9999-12-31T00:00:00.000Z', title: 'Five', after: after('t_held', 'Held', { status: 'paused', pipelineId: 'p_held' }) });
    const paused = [{ id: 'p:p_held', title: 'Held', members: [member('t_held', 'Held', 'current', null, { pipelineId: 'p_held', runStatus: 'paused' }), member('t_five', 'Five', 'waiting', 1)] }];
    serve({ list: { tickets: [SOON, t5], chains: paused } });
    await v.load();
    const ph = host.querySelector('.sx-chain[data-chain="p:p_held"] .sx-line-head');
    const ps = ph.querySelector('.sx-line-state');
    assert.deepEqual([ph.querySelector('.sx-line-mark').classList.contains('sx-wait-dot'), ps.textContent, ps.classList.contains('is-warn'), ps.hasAttribute('data-since')],
      [true, 'paused', true, false]);
  } finally { v.destroy(); document.body.replaceChildren(); }
});

test('a run sequence member: If it fails says it waits for its sequence, and it has no Run now, Change… or Cancel (Δ6)', async () => {
  const held = ticketAt('t_held', 0, { runAt: '9999-12-31T00:00:00.000Z', after: { kind: 'ticket', id: 't_soon', title: 'Roles', policy: 'hold', status: 'scheduled' } });
  const plain = ticketAt('t_chain', 0, { runAt: '9999-12-31T00:00:00.000Z', after: { kind: 'ticket', id: 't_soon', title: 'Roles', policy: 'done', status: 'scheduled' } });
  serve({ list: { tickets: [SOON, held, plain, { ...held, id: 't_mheld', status: 'missed' }] } });
  const { v, host } = view();
  try {
    await v.load();
    const heldRow = open(host, 't:t_held');
    assert.ok(kvs(heldRow).includes('If it failsWait for its run sequence'), kvs(heldRow).join('|'));
    // Plan 04 Δ6: the server refuses a member's Run now, change and cancel (SEQUENCE_TICKET_REFUSAL): the page offers none;
    // the sequence is answered from its group page (Retry, Skip, Cancel the rest). A plain after-ticket keeps all three.
    assert.equal(heldRow.querySelector('.sx-acts'), null);
    const heldChain = heldRow.closest('.sx-chain');
    assert.equal(heldChain.querySelector('.sx-chain-foot'), null, 'no bulk cancel and no Add a run at the end for a member');
    const chainRow = open(host, 't:t_chain');
    assert.ok(kvs(chainRow).includes('If it failsDo not start'));
    assert.deepEqual([...chainRow.querySelectorAll('.sx-acts button')].map((b) => b.textContent), ['Run now', 'Change', 'Add a run after this one', 'Cancel this run']);
    assert.equal(rowOf(host, 't:t_mheld'), undefined, 'a missed member: no row with actions either (it lives in Needs you and Done)');
  } finally { v.destroy(); document.body.replaceChildren(); }
});

test('the feed words a sequence_stopped item Stopped in red, with Open when its group is known', async () => {
  // Plan 04 C10 / Δ5: one Open, the group page (deps.groupHrefOf from app.js's run groups); never Open run; no group, no button.
  const at = new Date(Date.now() - 3600_000).toISOString();
  const row = (extra) => ({ scope: 'schedule', scheduleId: null, projectDir: '/p', createdAt: at, readAt: null, resolvedAt: null, severity: 'problem',
    kind: 'sequence_stopped', title: 'Onboarding', message: '“Invites” failed. 2 runs after it are waiting.', ...extra });
  const feed = [
    row({ id: 3, ticketId: 't_known', pipelineId: 'p_known', unread: true }),
    row({ id: 2, ticketId: 't_gone', pipelineId: 'p_gone', unread: false }),
    row({ id: 1, ticketId: 't_known', pipelineId: 'p_known', unread: false, resolvedAt: at }),
    // Another kind on the same ticket keeps Open run: only a sequence_stopped item asks for its group.
    row({ id: 4, kind: 'failed', ticketId: 't_known', pipelineId: 'p_known', unread: false, message: 'could not start: x.' }),
  ];
  serve({ list: { tickets: [] }, feed, unread: 1 });
  // The known group: a run sequence retried since its stop (no longer stopped), holding t_known's run.
  const groups = [{ id: 'seq_0a1b2c3d', kind: 'sequence', state: 'working', stop: null, members: [{ position: 1, title: 'Invites', ticketId: 't_known', pipelineId: 'p_known', status: 'running' }] }];
  const asked = [];
  const opened = [];
  const groupHrefOf = (n) => { asked.push([n.pipelineId, n.ticketId]); return n.ticketId === 't_known' ? '#group/seq_0a1b2c3d' : null; };
  const prev = location.hash;
  const { v, host } = view({ openRun: (x) => opened.push(x), groupHrefOf, runGroups: () => groups });
  try {
    await v.load();
    const buttons = (key) => [...cardOf(host, key).querySelectorAll('button')].map((b) => b.textContent);
    assert.equal(cardOf(host, 'n:3').querySelector('.sx-need-why').textContent, '“Invites” failed. 2 runs after it are waiting.');
    assert.deepEqual(buttons('n:3'), ['Open', 'Dismiss']);
    assert.deepEqual(buttons('n:2'), ['Dismiss'], 'its group is not known: no Open, never Open run');
    assert.ok(asked.some(([p, t]) => p === 'p_known' && t === 't_known'), 'the group is found through a run or ticket of it');
    cardOf(host, 'n:3').querySelector('[data-act="open"]').click();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(location.hash, '#group/seq_0a1b2c3d');
    assert.deepEqual(opened, [], 'not the run page');
    // In Done: Stopped in red while open, muted once resolved, and still one Open (never Open run).
    assert.ok(rowOf(host, 'n:3').querySelector('.sx-out-dot.is-red'));
    assert.ok(rowOf(host, 'n:1').querySelector('.sx-out-dot.is-muted'));
    assert.equal(rowOf(host, 'n:1').querySelector('.sx-eta').textContent, 'Open');
    assert.ok(rowOf(host, 'n:2').querySelector('.sx-row-static'), 'no group: no button');
    assert.deepEqual(buttons('n:4'), ['Dismiss', 'Open run']);
    cardOf(host, 'n:4').querySelector('[data-act="open-run"]').click();
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(opened, [{ runId: 't_known', pipelineId: 'p_known', projectDir: '/p', projectKey: null }]);
  } finally { v.destroy(); location.hash = prev; document.body.replaceChildren(); }
});
