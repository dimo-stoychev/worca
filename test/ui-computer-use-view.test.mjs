// test/ui-computer-use-view.test.mjs — the run page's Computer use panel, tab, Stop-all chip and Settings section.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';

const trackDom = useDomRelease(afterEach);
const load = () => import('../ui/public/computer-use-view.mjs');

const NOW = 1_000_000;
const snap = (over = {}) => ({
  sid: 's1', nodeId: 'n1', executionId: 'e1', mode: 'attended', provider: 'openai-realtime', model: 'gpt-realtime',
  state: 'running', endStatus: null, startedAt: new Date(NOW - 65_000).toISOString(), review: null, takenOver: null,
  counts: { proposed: 5, done: 4, denied: 0, cancelled: 0, failed: 0 }, usage: {}, usd: 0.5, budgetUsd: 2, lastSay: 'Opening Safari', ...over,
});
const reviewSnap = (onTimeout = 'cancel', over = {}) => snap({ state: 'review', review: { reviewId: 'rv1', actionId: 'a1', reason: 'Sends a message', onTimeout, deadline: NOW + 23_000 }, ...over });
const REC = { v: 1, sid: 's1', actionId: 'a1', n: 3, kind: 'click', app: { id: 'com.apple.mail', name: 'Mail' }, element: { role: 'button', name: 'Send' },
  rule: 'review-send', reason: 'Sends a message', verdict: 'confirm', decidedBy: 'person', outcome: 'done' };

function mk() {
  const dom = trackDom(new JSDOM('<div class="rd"><div class="rd-header"></div><div class="rd-questions" hidden></div></div>'));
  const doc = dom.window.document;
  return { doc, root: doc.querySelector('.rd-questions'), window: dom.window };
}
const run = (over = {}) => ({ runId: 'r1', computerUse: snap(), cuRecords: [], ...over });
const rec = (calls, res = { ok: true, status: 200, data: {} }) => (url, body) => { calls.push([url, body]); return Promise.resolve(res); };

test('running: chip, provider/model, elapsed, actions, cost, say, buttons, attended line', async () => {
  const { cuPanelHtml } = await load();
  const t = (() => { const { doc } = mk(); const d = doc.createElement('div'); d.innerHTML = cuPanelHtml(snap(), { now: () => NOW }); return d.textContent; })();
  for (const s of ['Running', 'openai-realtime', 'gpt-realtime', '1m 5s', '4 actions', '$0.50 / cap $2.00', 'Opening Safari', 'Take over', 'Stop session', 'This session controls your real desktop.']) {
    assert.ok(t.includes(s), `missing ${s} in ${t}`);
  }
  const { doc } = mk(); const d = doc.createElement('div'); d.innerHTML = cuPanelHtml(snap({ mode: 'unattended' }), { now: () => NOW });
  assert.ok(!d.textContent.includes('controls your real desktop'));
  assert.ok(d.querySelector('input[data-cu="steer"]'));
});

test('private mode line', async () => {
  const { cuPanelHtml } = await load();
  const { doc } = mk(); const d = doc.createElement('div');
  d.innerHTML = cuPanelHtml(snap({ privateApp: { id: 'com.apple.Notes', name: 'Notes' } }), { now: () => NOW });
  assert.ok(d.textContent.includes('Private mode: only Notes is visible to the model.'));
});

test('review: action details, countdown wording per onTimeout, Approve / Cancel', async () => {
  const { cuPanelHtml } = await load();
  const rc = [REC];
  for (const [onTimeout, want] of [['cancel', 'Cancels in 23 s'], ['proceed', 'Goes ahead in 23 s']]) {
    const { doc } = mk(); const d = doc.createElement('div');
    d.innerHTML = cuPanelHtml(reviewSnap(onTimeout), { now: () => NOW, records: rc });
    const t = d.textContent;
    for (const s of [want, 'click', 'Mail', 'Send', 'Sends a message', 'review-send', 'Approve', 'Cancel']) assert.ok(t.includes(s), `missing ${s} in ${t}`);
  }
});

test('taken over and ended wording', async () => {
  const { cuPanelHtml } = await load();
  const text = (s) => { const { doc } = mk(); const d = doc.createElement('div'); d.innerHTML = cuPanelHtml(s, { now: () => NOW }); return d.textContent; };
  const causes = { mouse: 'mouse moved', 'escape-twice': 'Esc pressed twice', worca: 'you asked' };
  for (const [cause, w] of Object.entries(causes)) {
    const t = text(snap({ state: 'taken-over', takenOver: { cause, at: NOW } }));
    assert.ok(t.includes(`You have control (${w}). The agent waits.`), t);
    assert.ok(t.includes('Hand back'));
  }
  const ended = { done: 'Done', stopped: 'Stopped by', budget: 'Stopped: budget reached', 'lost-control-plane': 'Lost contact with the runtime' };
  for (const [endStatus, w] of Object.entries(ended)) {
    const t = text(snap({ state: 'ended', endStatus }));
    assert.ok(t.includes(w), `${endStatus}: ${t}`);
    assert.ok(t.includes('Computer use tab'));
  }
});

test('paintCuPanel: countdown ticks in place, rebuilds only when reviewId changes', async () => {
  const { paintCuPanel, tickCuCountdown } = await load();
  const { root } = mk();
  const r = run({ computerUse: reviewSnap('cancel'), cuRecords: [REC] });
  const opts = { post: rec([]), now: () => NOW };
  paintCuPanel(root, r, opts);
  const panel = root.querySelector('.cu-panel');
  const inner = panel.querySelector('.cu-review');
  assert.ok(panel && inner);
  assert.equal(root.hidden, false);
  assert.match(panel.textContent, /Cancels in 23 s/);
  tickCuCountdown(root, NOW + 23_000, NOW + 20_000);
  assert.match(panel.textContent, /Cancels in 3 s/);
  assert.equal(root.querySelector('.cu-panel'), panel);
  assert.equal(panel.querySelector('.cu-review'), inner, 'review node kept by a tick');
  paintCuPanel(root, r, opts);   // same reviewId: no rebuild
  assert.equal(panel.querySelector('.cu-review'), inner);
  r.computerUse = reviewSnap('cancel', { review: { reviewId: 'rv2', actionId: 'a2', reason: 'x', onTimeout: 'cancel', deadline: NOW + 9000 } });
  paintCuPanel(root, r, opts);
  assert.notEqual(panel.querySelector('.cu-review'), inner);
  assert.equal(root.querySelector('.cu-panel'), panel);
  tickCuCountdown(root, NOW + 1000, NOW + 5000);
  assert.match(panel.textContent, /in 0 s/);
});

test('Approve and Cancel post the decision; a 409 stale-review closes the review quietly', async () => {
  const { paintCuPanel } = await load();
  const { root } = mk();
  const calls = [];
  const r = run({ computerUse: reviewSnap() });
  paintCuPanel(root, r, { post: rec(calls), now: () => NOW });
  root.querySelector('[data-cu-act="approve"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.deepEqual(calls[0], ['/api/runs/r1/computer-use/review', { reviewId: 'rv1', decision: 'proceed' }]);
  root.querySelector('[data-cu-act="cancel"]').click();
  assert.deepEqual(calls[1][1], { reviewId: 'rv1', decision: 'cancel' });
  const stale = [];
  const { root: root2 } = mk();
  const r2 = run({ computerUse: reviewSnap() });
  paintCuPanel(root2, r2, { post: rec(stale, { ok: false, status: 409, data: { error: 'stale-review', message: 'That review has already closed.' } }), now: () => NOW });
  root2.querySelector('[data-cu-act="approve"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(root2.querySelector('.cu-review'), null);
  assert.ok(!root2.textContent.includes('already closed'));
});

test('other errors show the route message', async () => {
  const { paintCuPanel } = await load();
  const { root } = mk();
  const r = run();
  paintCuPanel(root, r, { post: rec([], { ok: false, status: 409, data: { error: 'not-live', message: 'No computer-use session is running in this run.' } }), now: () => NOW });
  root.querySelector('[data-cu-act="take-over"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.match(root.querySelector('.cu-msg').textContent, /No computer-use session is running/);
});

test('Hand back posts the note; Stop and Steer post their bodies', async () => {
  const { paintCuPanel } = await load();
  const { root } = mk();
  const calls = [];
  const r = run({ computerUse: snap({ state: 'taken-over', takenOver: { cause: 'worca', at: NOW } }) });
  paintCuPanel(root, r, { post: rec(calls), now: () => NOW });
  root.querySelector('input[data-cu="note"]').value = 'I logged in';
  root.querySelector('[data-cu-act="handback"]').click();
  assert.deepEqual(calls[0], ['/api/runs/r1/computer-use/handback', { note: 'I logged in' }]);
  const { root: r2 } = mk();
  const c2 = [];
  paintCuPanel(r2, run(), { post: rec(c2), now: () => NOW });
  r2.querySelector('input[data-cu="steer"]').value = 'use the other tab';
  r2.querySelector('[data-cu-act="steer"]').click();
  r2.querySelector('[data-cu-act="stop"]').click();
  assert.deepEqual(c2[0], ['/api/runs/r1/computer-use/steer', { text: 'use the other tab' }]);
  assert.equal(c2[1][0], '/api/runs/r1/computer-use/stop');
});

test('no snapshot: the panel is removed and the host stays as the caller left it', async () => {
  const { paintCuPanel } = await load();
  const { root } = mk();
  const r = run();
  paintCuPanel(root, r, { post: rec([]), now: () => NOW });
  assert.ok(root.querySelector('.cu-panel'));
  r.computerUse = null;
  paintCuPanel(root, r, { post: rec([]), now: () => NOW });
  assert.equal(root.querySelector('.cu-panel'), null);
});

test('records line and the Computer use tab', async () => {
  const { cuRecordLine, cuActionsTabBuild } = await load();
  const line = cuRecordLine(REC);
  for (const s of ['click', 'Mail', 'Send', 'done', 'review-send']) assert.ok(line.includes(s), line);
  const { doc } = mk();
  const sec = doc.createElement('div');
  cuActionsTabBuild(sec, { run: run({ cuRecords: [REC, { ...REC, n: 4, kind: 'type', outcome: 'denied', verdict: 'deny', element: null }] }) });
  const rows = sec.querySelectorAll('.cu-records li');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].textContent, cuRecordLine(REC));
  const empty = doc.createElement('div');
  cuActionsTabBuild(empty, { run: run() });
  assert.match(empty.textContent, /No actions yet/);
});

test('Stop all chip: only while a session is live; one-click confirm then posts kill', async () => {
  const { paintCuChip } = await load();
  const { doc } = mk();
  const screen = doc.querySelector('.rd');
  const calls = []; const asked = [];
  const opts = { post: rec(calls), confirm: (m) => { asked.push(m); return Promise.resolve(true); } };
  paintCuChip(screen, false, opts);
  assert.equal(screen.querySelector('.cu-live-chip'), null);
  paintCuChip(screen, true, opts);
  const chip = screen.querySelector('.cu-live-chip');
  assert.match(chip.textContent, /Computer use · live/);
  paintCuChip(screen, true, opts);
  assert.equal(screen.querySelectorAll('.cu-live-chip').length, 1);
  chip.querySelector('button').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(asked[0], 'Stop every computer-use session now and block new ones?');
  assert.deepEqual(calls[0], ['/api/computer-use/kill', {}]);
  paintCuChip(screen, false, opts);
  assert.equal(screen.querySelector('.cu-live-chip'), null);
});

test('settings section: texts, acknowledgement, halted latch', async () => {
  const { paintCuSettings, CU_REAL_DESKTOP_CONFIRM } = await load();
  assert.equal(CU_REAL_DESKTOP_CONFIRM, 'The computer-use runtime runs natively on this Mac and is not sandboxed. An agent will see your screen and move your mouse and keyboard. Video, images and audio are never stored.');
  const { doc } = mk();
  const host = doc.createElement('section');
  const calls = []; const asked = [];
  const data = { computerUse: { realDesktop: false, realDesktopAckAt: null, halted: true, keys: { 'openai-realtime': '••••1234', 'gemini-live': null }, defaultProvider: 'openai-realtime', defaultModel: 'gpt-realtime' },
    status: { realDesktop: false, halted: true, runtime: { installed: true, version: '1.0.0', permissions: {} } } };
  paintCuSettings(host, data, { post: rec(calls), confirm: (m) => { asked.push(m); return Promise.resolve(true); }, now: () => new Date('2026-12-16T10:00:00Z') });
  const t = host.textContent;
  for (const s of ["Allow control of this computer's real desktop", 'Allow sessions again', '••••1234', '1.0.0']) assert.ok(t.includes(s), `${s}: ${t}`);
  assert.equal(host.querySelector('input[data-cu-set="defaultModel"]').value, 'gpt-realtime');
  host.querySelector('input[data-cu-set="realDesktop"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(asked[0], CU_REAL_DESKTOP_CONFIRM);
  assert.equal(calls[0][0], '/api/settings');
  assert.equal(calls[0][1].computerUse.realDesktop, true);
  assert.equal(calls[0][1].computerUse.realDesktopAckAt, '2026-12-16T10:00:00.000Z');
  host.querySelector('[data-cu-set="clear-halt"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(calls.at(-1)[0], '/api/computer-use/clear-halt');
});

test('settings section: the runtime path is shown, saved, and an empty one clears it', async () => {
  const { paintCuSettings } = await load();
  const { doc } = mk();
  const host = doc.createElement('section');
  const calls = [];
  const data = { computerUse: { realDesktop: false, runtimeBin: '/opt/cu/worca-cu', keys: {}, defaultProvider: 'gemini-live', defaultModel: 'm' },
    status: { runtime: { installed: true, version: '0.9.1' } } };
  paintCuSettings(host, data, { post: rec(calls) });
  const input = host.querySelector('input[data-cu-set="runtimeBin"]');
  assert.equal(input.value, '/opt/cu/worca-cu');
  assert.ok(host.querySelector('.cu-runtime').textContent.includes('0.9.1'));
  input.value = ' /Users/me/build/worca-cu ';
  host.querySelector('[data-cu-set="save"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(calls[0][1].computerUse.runtimeBin, '/Users/me/build/worca-cu');
  input.value = '';
  host.querySelector('[data-cu-set="save"]').click();
  await new Promise((x) => setTimeout(x, 0));
  assert.equal(calls[1][1].computerUse.runtimeBin, null);
});

test('unattended: no Take over or Hand back; the panel line names the sandbox', async () => {
  const { cuPanelHtml } = await load();
  const text = (o) => { const { doc } = mk(); const d = doc.createElement('div'); d.innerHTML = cuPanelHtml(snap({ mode: 'unattended', sandbox: { backend: 'docker' }, pauseBeforeMs: 15000, ...o }), { now: () => NOW }); return d; };
  const run1 = text({});
  assert.ok(!run1.textContent.includes('Take over'));
  assert.ok(run1.textContent.includes('Stop session'));
  assert.ok(run1.textContent.includes('Runs in a Docker sandbox · nobody can take over · reviews cancel if not answered in 15 s'));
  const taken = text({ state: 'taken-over', takenOver: { cause: 'worca', at: 1 } });
  assert.equal(taken.querySelector('[data-cu-act="handback"]'), null);
});
