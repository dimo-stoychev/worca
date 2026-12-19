// test/ui-activity-menu.test.mjs — the top bar's Activity button and its one panel (ui/public/activity-menu.mjs): the
// badge, Needs you then Recent then See all activity, rows that are links, the seen marker, and the keyboard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createActivityMenu } from '../ui/public/activity-menu.mjs';
import { activityModel, SEEN_KEY } from '../ui/public/activity-model.mjs';
import { createFlyout } from '../ui/public/side-flyout.mjs';
import { sequenceStopHead } from '../src/shared/run-sequence-words.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';

const NOW = Date.UTC(2026, 9, 8, 14, 15);            // Thu Oct 8 2026, 14:15 UTC
const iso = (min) => new Date(NOW - min * 60000).toISOString();
const liveIt = (runId, extra = {}) => ({
  runId, pipelineId: '', title: runId, status: 'running', ask: null, pauseReason: '', unread: false, step: '',
  failedStep: '', startedAt: iso(120), groupKey: 'emp', groupName: 'Employee project', by: '', pr: null,
  checks: null, files: null, ...extra,
});
const histIt = (id, status, min) => ({ id, projectKey: 'worca-2', title: id, status, startedAt: iso(min + 5), mtime: iso(min), groupName: 'worca-cc' });
const ask1 = liveIt('ask1', { ask: { kind: 'gate', step: 'Review' }, cost: 1.25 });
const RUNNING = [liveIt('run1'), liveIt('run2')];
const RUNS = {
  live: [ask1, liveIt('paused1', { status: 'paused' }), ...RUNNING],
  history: [histIt('h1', 'done', 30), histIt('h2', 'failed', 20), histIt('h3', 'stopped', 10), histIt('h4', 'done', 5), histIt('h5', 'done', 90)],
  active: [ask1, ...RUNNING],
};
const EMPTY = { live: [], history: [], active: [] };
const PAGE = `<!doctype html><body>
  <header><button type="button" id="topnav-activity" class="topnav-act" aria-haspopup="dialog" aria-expanded="false"><span class="topnav-act-label">Activity</span><span id="topnav-activity-n" class="topnav-badge" hidden></span></button></header>
  <div id="activity-pop" class="activity-pop" role="dialog" aria-label="Activity" hidden></div>
  <button type="button" id="out">Elsewhere</button></body>`;

function mapStorage(init = {}) {
  const m = new Map(Object.entries(init));
  const writes = [];
  return { m, writes, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { writes.push([k, v]); m.set(k, String(v)); } };
}
function setup({ runs = RUNS, storage = mapStorage({ [SEEN_KEY]: String(NOW - 60 * 60000) }) } = {}) {
  const { window } = new JSDOM(PAGE);
  const doc = window.document;
  const $ = (id) => doc.getElementById(id);
  const st = { runs, hashes: [], now: NOW };
  const menu = createActivityMenu({
    doc, win: window, button: $('topnav-activity'), badge: $('topnav-activity-n'), pop: $('activity-pop'),
    getCounts: () => activityModel({ ...st.runs, now: st.now, seenAt: menu.seenAt() }).counts, getRuns: () => st.runs,
    now: () => st.now, storage, navigate: (h) => st.hashes.push(h),
  });
  const click = (el, init = {}) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, ...init }));
  const key = (el, k) => el.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const btn = $('topnav-activity');
  const pop = $('activity-pop');
  const rows = () => [...pop.querySelectorAll('.activity-row')];
  const recents = () => [...pop.querySelectorAll('.activity-recent-row')];
  const row = (k) => [...pop.querySelectorAll('[data-key]')].find((r) => r.dataset.key === k);
  return { window, doc, $, st, menu, click, key, btn, pop, rows, recents, row, storage, badge: $('topnav-activity-n') };
}

test('one panel: Needs you, Recent, See all activity, in order; no tabs; the panel is a labelled dialog', () => {
  const t = setup();
  t.click(t.btn);
  const kids = [...t.pop.children].map((c) => c.className);
  assert.deepEqual(kids, ['activity-sec', 'activity-sec is-recent', 'activity-foot']);
  assert.equal(t.pop.querySelector('#activity-needs-h').textContent, 'Needs you');
  assert.equal(t.pop.querySelector('#activity-recent-h').textContent, 'Recent');
  assert.equal(t.pop.children[0].getAttribute('aria-labelledby'), 'activity-needs-h');
  assert.equal(t.pop.children[1].getAttribute('aria-labelledby'), 'activity-recent-h');
  assert.equal(t.pop.querySelector('.activity-foot-link').getAttribute('href'), '#runs');
  assert.equal(t.pop.querySelector('.activity-foot-link').textContent, 'See all activity');
  assert.equal(t.pop.querySelector('[role=tab], .activity-tabs'), null);
  assert.equal(t.pop.getAttribute('role'), 'dialog');
});

test('Needs you rows are dense: title, pill, project and a mono meta; Recent rows have icon, text and time (at most 4)', () => {
  const t = setup();
  t.click(t.btn);
  const r = t.row('live:ask1');
  assert.equal(r.getAttribute('href'), '#running/ask1');
  assert.equal(r.querySelector('.activity-row-title').textContent, 'ask1');
  assert.equal(r.querySelector('.activity-pill').dataset.tone, 'need');
  assert.equal(r.querySelector('.activity-pill').textContent, 'Review review');
  assert.equal(r.querySelector('.activity-row-project').textContent, 'Employee project');
  assert.ok(r.querySelector('.activity-row-meta').textContent.endsWith('$1.25'));
  assert.equal(t.recents().length, 4);
  const first = t.recents()[0];
  assert.equal(first.querySelector('.activity-recent-t').textContent, 'h4 finished');
  assert.equal(first.querySelector('.activity-recent-time').textContent, '5m');
  assert.ok(first.querySelector('svg'));
  assert.ok(t.rows().every((x) => x.tagName === 'A') && t.recents().every((x) => x.tagName === 'A'));
});

test('a click on a row routes and closes; a modified click is the browser\'s; the link goes to #runs', () => {
  const t = setup();
  t.click(t.btn);
  t.click(t.row('live:ask1'), { metaKey: true });
  assert.deepEqual(t.st.hashes, []);
  assert.equal(t.pop.hidden, false);
  t.click(t.row('live:ask1'));
  assert.deepEqual(t.st.hashes, ['#running/ask1']);
  assert.equal(t.pop.hidden, true);
  t.click(t.btn);
  t.click(t.pop.querySelector('.activity-foot-link'));
  assert.deepEqual(t.st.hashes, ['#running/ask1', '#runs']);
  t.click(t.btn, { detail: 0 });
  t.click(t.recents()[0], { detail: 0 });
  assert.equal(t.st.hashes.at(-1), '#history/worca-2/h4');
  assert.equal(t.doc.activeElement, t.btn, 'a keyboard activation hands focus back');
});

test('badge: amber needs count; else the neutral fresh count; open writes seenAt and drops it to 0', () => {
  const t = setup();
  t.menu.refresh();
  assert.deepEqual([t.badge.textContent, t.badge.dataset.tone, t.badge.hidden, t.btn.title], ['2', 'need', false, '2 need you']);
  const fresh = setup({ runs: { ...RUNS, live: RUNNING } });
  fresh.menu.refresh();
  assert.deepEqual([fresh.badge.textContent, fresh.badge.dataset.tone, fresh.badge.hidden], ['4', undefined, false], 'the 4 finished rows newer than the marker');
  fresh.st.now += 1000;
  fresh.click(fresh.btn);
  assert.equal(fresh.storage.m.get(SEEN_KEY), String(NOW + 1000));
  assert.equal(fresh.badge.hidden, true);
  assert.equal(fresh.badge.dataset.tone, undefined);
  assert.equal(fresh.btn.hasAttribute('title'), false);
});

test('refresh does not write seenAt once a marker exists; a fresh install starts it once at now and shows 0', () => {
  const t = setup();
  t.menu.refresh(); t.menu.refresh();
  assert.deepEqual(t.storage.writes, []);
  const fresh = setup({ runs: { ...RUNS, live: RUNNING }, storage: mapStorage() });
  fresh.menu.refresh();
  assert.deepEqual(fresh.storage.writes, [[SEEN_KEY, String(NOW)]]);
  fresh.menu.refresh();
  assert.equal(fresh.storage.writes.length, 1);
  assert.equal(fresh.badge.hidden, true);
  const dead = setup({ storage: { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } } });
  dead.menu.refresh();
  assert.equal(dead.menu.seenAt(), NOW, 'storage that throws keeps the marker in memory');
});

test('a keyboard open focuses the first row; ArrowDown and ArrowUp move between rows and the link, without wrapping', () => {
  const t = setup();
  t.click(t.btn, { detail: 0 });
  const rows = t.rows();
  assert.equal(t.doc.activeElement, rows[0]);
  t.key(rows[0], 'ArrowUp');
  assert.equal(t.doc.activeElement, rows[0], 'no wrap at the top');
  t.key(rows[0], 'ArrowDown');
  assert.equal(t.doc.activeElement, rows[1]);
  const all = [...t.pop.querySelectorAll('.activity-row, .activity-recent-row, .activity-foot-link')];
  const link = all.at(-1);
  link.focus();
  t.key(link, 'ArrowDown');
  assert.equal(t.doc.activeElement, link, 'no wrap at the bottom');
  t.key(link, 'ArrowUp');
  assert.equal(t.doc.activeElement, all.at(-2));
  const empty = setup({ runs: EMPTY });
  empty.click(empty.btn, { detail: 0 });
  assert.equal(empty.doc.activeElement, empty.pop.querySelector('.activity-foot-link'));
});

test('a repaint in place keeps the focused row and does not rebuild an unchanged list', () => {
  const t = setup();
  t.click(t.btn);
  const r = t.row('live:ask1');
  r.focus();
  t.menu.refresh();
  assert.equal(t.row('live:ask1'), r, 'the same node');
  t.st.runs = { ...RUNS, live: [...RUNS.live, liveIt('ask2', { ask: { kind: 'gate', step: 'Review' } })] };
  t.menu.refresh();
  assert.ok(t.row('live:ask2'));
  assert.equal(t.doc.activeElement, t.row('live:ask1'), 'the focused row keeps focus across a rebuild');
});

test('empty sections show their empty text', () => {
  const t = setup({ runs: EMPTY });
  t.click(t.btn);
  assert.deepEqual([...t.pop.querySelectorAll('.activity-empty')].map((p) => p.textContent), ['Nothing needs you', 'Nothing yet']);
});

test('one popup at a time: Activity and a sidebar popup on the same page close each other; Escape closes the open one only', () => {
  const t = setup();
  const acct = t.doc.createElement('button');
  acct.type = 'button';
  const acctMenu = t.doc.createElement('div');
  acctMenu.hidden = true;
  const item = t.doc.createElement('button');
  item.type = 'button';
  item.setAttribute('role', 'menuitem');
  acctMenu.append(item);
  t.doc.body.append(acct, acctMenu);
  const acctFly = createFlyout({ doc: t.doc, win: t.window, trigger: acct, menu: acctMenu, mode: 'up' });
  acctFly.open();
  t.menu.open();
  assert.deepEqual([acctMenu.hidden, acct.getAttribute('aria-expanded'), t.pop.hidden], [true, 'false', false], 'opening Activity closes the account menu');
  acctFly.open();
  assert.deepEqual([t.pop.hidden, t.btn.getAttribute('aria-expanded'), acctMenu.hidden], [true, 'false', false], 'and the other way round');
  t.menu.open();
  t.row('live:ask1').focus();
  t.key(t.row('live:ask1'), 'Escape');
  assert.deepEqual([t.pop.hidden, acctMenu.hidden, t.doc.activeElement], [true, true, t.btn]);
  const again = new t.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  t.btn.dispatchEvent(again);
  assert.equal(again.defaultPrevented, false, 'nothing open: the next Escape is the page\'s');
});

test('a design row is a link that navigates', () => {
  const t = setup({ runs: { ...RUNS, designs: [{ designId: 'd1', title: 'T', status: 'building', waiting: 1 }] } });
  t.click(t.btn); t.click(t.row('design:d1'));
  assert.deepEqual(t.st.hashes, ['#design/d1']);
});

test('a stopped sequence with a 500 character reviewer reason: the meta\'s tooltip is the full text and its rule cuts it; a short meta keeps its text', () => {
  const stop = { position: 1, title: 'Invites', reason: 'stopped', by: 'reviewer', reviewReason: 'x'.repeat(500), waiting: 2, alsoSkips: [], ticketId: 't1' };
  const seq = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'worca-2', planning: null, state: 'stopped', stop,
    members: [{ position: 1, title: 'Invites', pipelineId: 'p8', ticketId: 't1', status: 'stopped' }] };
  const t = setup({ runs: { ...RUNS, groups: [seq] } });
  t.click(t.btn);
  const r = t.row('group:seq_0a1b2c3d');
  const meta = r.querySelector('.activity-row-meta');
  const full = sequenceStopHead(stop);
  assert.ok(full.length > 500);
  assert.equal(meta.textContent, full);
  assert.equal(meta.title, full);
  assert.ok(r.querySelector('.activity-row-project'));
  const short = t.row('live:ask1').querySelector('.activity-row-meta');
  assert.ok(short.textContent.endsWith('$1.25'));
  assert.equal(short.title, short.textContent);
  const m = readStyleCss().match(/\.activity-row-meta\s*\{([^}]*)\}/);
  const body = m[1].replace(/\s+/g, '');
  for (const d of ['flex:none', 'min-width:0', 'max-width:60%', 'overflow:hidden', 'text-overflow:ellipsis', 'margin-left:auto', 'font-family:var(--mono)']) {
    assert.ok(body.includes(d), d);
  }
});
