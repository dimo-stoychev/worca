// test/ui-schedules-after-card.test.mjs
// Schedules with an after-ticket (run chains): its row on the page says what it waits for and how it stands (no
// countdown), "Add a run after this one" deep-links, Details names the policy and the branch, a missed one is a Needs
// you card, and the Runs list's upcoming() carries waiting after-tickets although their runAt is the sentinel.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { checkRows } from './helpers/rows.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { buildRunsModel } from '../ui/public/runs-list.mjs';

// Release each booted window after its test (see test/helpers/jsdom-release.mjs).
const trackDom = useDomRelease(afterEach);
// Each booted view is destroyed after its test (its minute timer and the calendar's document listener).
const views = [];
afterEach(() => { while (views.length) views.pop().destroy(); });

const viewPath = fileURLToPath(new URL('../ui/public/schedules-view.mjs', import.meta.url));
const tick = (n = 1) => new Promise((r) => setTimeout(r, n));
const AFTER_T = { id: 'bbbbbbbb-0000-4000-8000-000000000002', kind: 'once', scheduleId: null, title: 'Tests', projectDir: '/a/svc-iam', workspaceId: null,
  runAt: '9999-12-31T00:00:00.000Z', scheduledFor: '9999-12-31T00:00:00.000Z', status: 'scheduled', ifMissed: 'run', graceMin: 360, attempts: 0, retryAt: null, queued: false, forced: false,
  ownerPid: null, ownerHost: null, pipelineId: null, failReason: null, askThreadId: null, askCardId: null, createdAt: '2026-09-21T10:00:00.000Z', updatedAt: '2026-09-21T10:00:00.000Z',
  after: { kind: 'pipeline', id: 'p1', policy: 'any', title: 'Refactor', status: 'running', pipelineId: 'p1' }, sourceFromPrevious: true,
  summary: { target: 'project', workflowId: 'wf_default', guardrailsId: null, prompt: 'Add tests', source: null, sourceBranch: null, featureBranch: null, memoryScope: null, mock: false, extras: 0 } };

const MISSED_T = { ...AFTER_T, id: 'cccccccc-0000-4000-8000-000000000003', title: 'Docs', status: 'missed', failReason: 'The run before it ended with an error.',
  after: { ...AFTER_T.after, status: 'error' } };
const PARKED_T = { ...AFTER_T, id: 'dddddddd-0000-4000-8000-000000000004', title: 'Slice 2', policy: 'done',
  after: { ...AFTER_T.after, policy: 'done', title: 'Slice 1', status: 'interrupted' } };
const MISSED_I_T = { ...MISSED_T, id: 'eeeeeeee-0000-4000-8000-000000000005', failReason: 'The run before it was interrupted.',
  after: { ...MISSED_T.after, status: 'interrupted' } };
/** The server's "did not start" notice of a missed ticket (scheduler recordOutcome): it makes the Needs you card. */
const missedNotice = (t, id) => ({ id, scope: 'schedule', kind: 'missed', severity: 'problem', scheduleId: null, ticketId: t.id, pipelineId: null,
  projectDir: t.projectDir, title: t.title, message: 'did not start.', createdAt: new Date(Date.now() - 60_000).toISOString(), readAt: null, resolvedAt: null, unread: true });

async function boot(tickets = [AFTER_T], feed = []) {
  const dom = trackDom(new JSDOM('<!doctype html><body><h1 id="headline"></h1><div id="page"></div><p id="msg"></p></body>', { url: 'http://localhost/#schedules' }));
  const { window } = dom;
  for (const k of ['window', 'document', 'Node', 'HTMLElement', 'Event', 'DOMParser', 'location']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  const calls = [];
  window.fetch = (url, opts) => {
    const u = String(url);
    calls.push({ url: u, method: (opts && opts.method) || 'GET' });
    const key = u.split('?')[0];
    const body = key === '/api/schedules' ? { schedules: [], tickets, counts: { scheduled: 1, missed: 0, recurring: 0 }, defaults: { graceMin: 360, ifMissed: 'run', maxFailures: 3 } }
      : key === '/api/schedules/history' ? { starts: [] }
        : key === '/api/schedules/dependents' ? { dependents: [] }
          : key === '/api/notifications' ? { notifications: u.includes('problems=1') ? feed.filter((n) => !n.resolvedAt) : feed, unread: feed.filter((n) => n.unread).length }
            : {};
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  };
  globalThis.fetch = window.fetch;
  const mod = await import(pathToFileURL(viewPath).href + `?b=${Date.now()}_${Math.random()}`);
  const doc = window.document;
  const host = doc.getElementById('page');
  const view = mod.createSchedulesView({ host, headlineEl: doc.getElementById('headline'), msgEl: doc.getElementById('msg'),
    deps: { confirmModal: async () => true, targetLabel: () => 'Project · svc-iam', projectLabel: () => 'svc-iam', workflowLabel: () => 'Default', onCounts() {}, openRun() {} } });
  views.push(view);
  await view.load(); await tick();
  return { doc, host, view, window, calls };
}

const rowOf = (host, key) => [...host.querySelectorAll('.sx-row[data-key]')].find((r) => r.dataset.key === key);
const cardOf = (host, key) => [...host.querySelectorAll('.sx-need[data-key]')].find((r) => r.dataset.key === key);
/** Open a row in place and return it (re-read: the click repaints). */
function open(host, key) {
  rowOf(host, key).querySelector('.sx-row-btn').click();
  return rowOf(host, key);
}
const detailsOf = (row) => Object.fromEntries([...row.querySelectorAll('.sx-kvs .sx-kv')].map((r) => [r.querySelector('.sx-k').textContent, r.querySelector('.sx-v').textContent]));

test('an after-ticket row names the run it waits for (no countdown) and offers Add a run after; a MISSED one is a Needs you card with its fail_reason and no Add a run after', async () => {
  // Each row boots the pure view on its own ticket.
  await checkRows([
    { name: 'an after-ticket row names the run it waits for and offers Add a run after', run: async () => {
      const { host, view, window } = await boot();
      const key = `t:${AFTER_T.id}`;
      const closed = rowOf(host, key);
      assert.ok(closed, host.textContent);
      assert.deepEqual([closed.querySelector('.sx-t1').textContent, closed.querySelector('.sx-t2').textContent], ['Next', 'in line']);
      assert.equal(closed.querySelector('.sx-meta .sx-rule').textContent, 'After ‘Refactor’');
      // How the run before it stands is its line's head.
      const head = closed.closest('.sx-chain').querySelector('.sx-line-head');
      assert.deepEqual([head.querySelector('.sx-line-title').textContent, head.querySelector('.sx-line-state').textContent], ['Refactor', 'running now']);
      assert.equal(closed.querySelector('.sx-eta').hasAttribute('data-at'), false, 'no countdown for a predecessor');
      assert.doesNotMatch(host.textContent, /9999/);
      const row = open(host, key);
      assert.equal(row.querySelector('.sx-row-btn').getAttribute('aria-expanded'), 'true');
      const kv = detailsOf(row);
      assert.equal(kv.After, 'Refactor · running');
      assert.equal(kv['If it fails'], 'Start anyway');
      assert.equal(kv['Source branch'], 'the run before it');
      assert.equal(kv['If Worca is not running'], undefined);
      const next = row.querySelector('.sx-acts [data-act="after"]');
      assert.equal(next.textContent, 'Add a run after this one');
      next.click();
      await tick();
      assert.equal(window.location.hash, `#new/after/t:${AFTER_T.id}`);
      assert.deepEqual(view.upcoming(60_000).map((t) => t.id), [AFTER_T.id], 'Running › Scheduled shows it');
    } },
    { name: 'a MISSED after-ticket is a Needs you card with its fail_reason, and offers no Add a run after', run: async () => {
      const { host } = await boot([MISSED_T], [missedNotice(MISSED_T, 9)]);
      assert.equal(rowOf(host, `t:${MISSED_T.id}`), undefined, 'not a waiting row');
      const card = cardOf(host, 'n:9');
      assert.ok(card, host.textContent);
      assert.equal(card.querySelector('.sx-need-title').textContent, '‘Docs’ did not start');
      assert.equal(card.querySelector('.sx-need-why').textContent, 'The run before it ended with an error.');
      assert.deepEqual([...card.querySelectorAll('button')].map((b) => b.dataset.act), ['run', 'cancel', 'reschedule']);
      assert.equal(host.querySelector('[data-act="after"]'), null, 'a dead link: resolveAfterRef refuses a missed ticket');
    } },
  ]);
});

test('an after-ticket waiting on an interrupted run says it waits for a Resume; a missed one keeps the plain word', async () => {
  await checkRows([
    { name: 'waiting: interrupted, waits for a Resume (line head and Details)', run: async () => {
      const { host } = await boot([PARKED_T]);
      const key = `t:${PARKED_T.id}`;
      assert.equal(rowOf(host, key).querySelector('.sx-meta .sx-rule').textContent, 'After ‘Slice 1’');
      const state = rowOf(host, key).closest('.sx-chain').querySelector('.sx-line-head .sx-line-state');
      assert.deepEqual([state.textContent, state.classList.contains('is-warn')], ['interrupted, waits for a Resume', true]);
      assert.equal(detailsOf(open(host, key)).After, 'Slice 1 · interrupted, waits for a Resume');
    } },
    { name: 'missed (its predecessor could not resume): the plain word and the fail_reason', run: async () => {
      const { host } = await boot([MISSED_I_T], [missedNotice(MISSED_I_T, 8)]);
      assert.equal(cardOf(host, 'n:8').querySelector('.sx-need-why').textContent, 'The run before it was interrupted.');
      assert.doesNotMatch(host.textContent, /waits for a Resume/, 'nothing waits on a missed ticket');
    } },
  ]);
});

test('the Running group row reads starts after ‘X’, never a countdown to the year 9999', async () => {
  const { view } = await boot();
  // app.js runsSchedItem's shape: the Runs list's Scheduled row is drawn from the page view's upcoming().
  const scheduled = view.upcoming(24 * 3600 * 1000).map((t) => ({ id: t.id, scheduleId: t.scheduleId || '', title: t.title, status: t.status,
    after: t.after ? { ...t.after } : null, queued: !!t.queued, retryAt: t.retryAt || null, runAt: t.runAt, createdAt: t.createdAt || null, groupKey: '', groupName: '', by: '' }));
  const rows = buildRunsModel({ scheduled }).sections.flatMap((s) => s.rows);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].model.line, 'Waiting · starts after Refactor');
  assert.equal(rows[0].time, '', 'no start time');
  assert.doesNotMatch(JSON.stringify(rows[0]), /9999/);
  assert.equal(rows[0].word, 'Waiting');
});

test('Cancel: the dependents read holds the button, so a double-click sends ONE delete', async () => {
  const { host, calls } = await boot();
  const row = open(host, `t:${AFTER_T.id}`);
  const cancel = row.querySelector('.sx-acts [data-act="cancel"]');
  assert.ok(cancel);
  assert.equal(cancel.textContent, 'Cancel this run');
  // The second click lands while the dependents read is in flight (the first click's repaint left this node behind,
  // still enabled): only the hold stops it.
  cancel.dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true, detail: 1 }));
  cancel.dispatchEvent(new globalThis.window.MouseEvent('click', { bubbles: true, detail: 1 }));
  await tick(5);
  assert.equal(calls.filter((c) => c.url.includes('/api/schedules/dependents')).length, 1);
  assert.equal(calls.filter((c) => c.method === 'DELETE').length, 1);
});

// The run page's button, the History-detail button and the Archive note, driven through window.__np —
// the app's own jsdom hooks (the test/ui-running-resume.test.mjs harness). Task 7's
// dependents route is stubbed; nothing else in this file boots app.js.
const appPath = fileURLToPath(new URL('../ui/public/app.js', import.meta.url));
async function bootLive(dependents = []) {
  const dom = trackDom(new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} addEventListener() {} };
  const calls = [];
  window.fetch = (url) => {
    const u = String(url); calls.push(u);
    const body = u.includes('/api/schedules/dependents') ? { dependents }
      : u.includes('/api/projects') ? { projects: [] }
        : { config: { steps: {}, customModels: [] }, models: [], efforts: [] };
    return Promise.resolve({ ok: true, status: 200, json: async () => body });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  await import(pathToFileURL(appPath).href + `?b=${Date.now()}_${Math.random()}`);
  await tick();
  return { window, calls };
}

test('Run page: the after button appears once the pipeline id is known, deep-links to it, and turns into the follow-up once the run ends', async () => {
  const { window } = await bootLive();
  const { upsertRun, onState, repaintRunDetail } = window.__np;
  const r = upsertRun({ runId: 'ra1', title: 't', projectDir: '/tmp/proj', status: 'running' });
  const open = async () => {
    window.location.hash = 'running/ra1';
    window.dispatchEvent(new window.Event('hashchange'));
    await tick(); await tick();
  };
  await open();
  // A WS frame runs onState, then the frame hook repaints the open run page; drive both.
  const state = (msg) => { onState(r, msg); repaintRunDetail(r); };
  const btn = () => window.document.querySelector('#run-detail .rd-row1 > .rd-bar-end .rd-after');
  assert.ok(btn(), 'the button is in the run page bar controls, which end the header title row (#run-detail-tpl)');
  state({ status: 'running' });
  assert.equal(btn().hidden, true, 'no pipeline id yet: nothing to wait for');
  state({ id: 'p1a2b3c4', status: 'running' });
  assert.equal(btn().hidden, false);
  assert.equal(btn().title, 'Schedule a run after this');
  btn().click();
  assert.equal(window.location.hash, '#new/after/p1a2b3c4');
  // Once the run is over, the same button follows it up (the card carries no follow-up CTA).
  await open();
  assert.equal(btn().hidden, false, 'reopened while it still runs');
  state({ status: 'done' });
  assert.equal(btn().hidden, false, 'a finished run keeps Run after in the bar');
  assert.equal(btn().title, 'Start a follow-up run');
  assert.equal(btn().getAttribute('aria-label'), 'Start a follow-up run');
  btn().click();
  assert.equal(window.location.hash, '#new/after/p1a2b3c4');
});

// Run after is a quick button on both run pages' bars, beside the Resume split and Stop: no rule folds it into ⋯ (run
// page restyle 09, D4), and ⋯ does not repeat it.
test('Run after sits on the bar, not in ⋯: no rule hides it on any bar, and the run page\'s ⋯ leaves it out', async () => {
  const css = readStyleCss();
  const { document: cssDoc } = new JSDOM(`<style>${css}</style>`).window;
  const folds = [];
  (function walk(list) {
    for (const rule of list) {
      if (typeof rule.selectorText === 'string' && rule.style.display === 'none' && /\.(rd|hd)-after\b/.test(rule.selectorText)
        && !/\[hidden\]/.test(rule.selectorText)) folds.push(rule.selectorText);
      if (rule.cssRules?.length) walk(rule.cssRules);
    }
  })(cssDoc.styleSheets[0].cssRules);
  assert.deepEqual(folds, [], 'Run after is never folded off a bar');

  const { window } = await bootLive();
  window.document.documentElement.dataset.level = 'advanced';
  const { upsertRun, onState, repaintRunDetail } = window.__np;
  const r = upsertRun({ runId: 'ra2', title: 't', projectDir: '/tmp/proj', status: 'running' });
  window.location.hash = 'running/ra2';
  window.dispatchEvent(new window.Event('hashchange'));
  await tick(); await tick();
  onState(r, { id: 'p2a2b3c4', status: 'running' });
  repaintRunDetail(r);
  const bar = window.document.querySelector('#run-detail .rd-row1 > .rd-bar-end');   // the bar controls, in the header title row
  assert.equal(bar.querySelector('.rd-after').hidden, false);
  bar.querySelector('.rd-bar-more').click();
  const labels = [...window.document.querySelectorAll('.wfv-menu .wfv-menu-item .wfv-menu-l')].map((n) => n.textContent);
  assert.ok(labels.length, `⋯ opened: ${labels}`);
  assert.ok(!labels.includes('Terminal'), 'a wide page lists no tool (run page restyle 09, C5)');
  assert.ok(!labels.includes('Run after'), 'Run after is the bar\'s own button, not a ⋯ item');
});

test('History detail: paintHdAfter shows the button for a record and deep-links; afterDependentsNote builds the pinned sentence', async () => {
  const { window, calls } = await bootLive([{ id: 'x', kind: 'once', title: 'Tests' }, { id: 'y', kind: 'once', title: 'Docs' }]);
  const { paintHdAfter, afterDependentsNote } = window.__np;
  const screen = window.document.createElement('div');
  screen.innerHTML = '<button type="button" class="hd-after" hidden data-min-level="advanced"><span class="hd-btn-label">Run after</span></button>';
  paintHdAfter(screen, null);
  assert.equal(screen.querySelector('.hd-after').hidden, true, 'no record, no button');
  paintHdAfter(screen, { id: 'h0000001', status: 'paused' });
  assert.equal(screen.querySelector('.hd-after').hidden, false);
  assert.equal(screen.querySelector('.hd-after').title, 'Schedule a run after this', 'a parked run is waited for');
  // The detail payload's status counts when the record carries none (a deep link's stub).
  paintHdAfter(screen, { id: 'h0000001' }, { state: { status: 'done' } });
  assert.equal(screen.querySelector('.hd-after').title, 'Start a follow-up run', 'a finished run is followed up');
  assert.equal(screen.querySelector('.hd-after').getAttribute('aria-label'), 'Start a follow-up run');
  screen.querySelector('.hd-after').click();
  assert.equal(window.location.hash, '#new/after/h0000001');
  assert.equal(await afterDependentsNote('pipelineId=h0000001'), '\n\n“Tests”, “Docs” wait for this run and will be marked missed.');
  assert.ok(calls.some((u) => u.includes('/api/schedules/dependents?pipelineId=h0000001')));
  // The Archive confirmation appends that note to its pinned copy, and every History paint site paints the button.
  const app = readFileSync(appPath, 'utf8');
  assert.match(app, /stay untouched\.\$\{chainNote\}`/, 'the note rides at the end of the pinned Archive message');
  assert.equal((app.match(/^\s*paintHdAfter\(/gm) || []).length, 5, 'one paintHdAfter per paintHdPr call site');
});
