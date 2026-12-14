// Base conflicts (#620) on the saved run page: one line per branch with the stored check against its
// base ("Conflicts in N files" + the files), and Re-check / Update branch / Resolve in a pipeline / Resolve in
// a terminal. The status line shows at every UI level; the buttons are advanced-level, like Publish branch.
// Results and refusals land in the member's own `.hd-base-msg` line (D19).
// Issue 1692: a single run's facts and buttons are the card's ("Where the work is": the route's lines, the head's
// button group); the list here (`.hd-base-check`, in the card) is what a workspace run and a card with no route show.
// The tests at the end of the file cover the card.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { settle, go, click, ok, fail, deliverRows, ROW, DETAIL, KEY, detailOn, historyFetch } from './helpers/history-detail-boot.mjs';
import { minLevelFor } from '../ui/public/ui-level.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { assertRunIcon, assertNoRunIcon } from './helpers/run-icon.mjs';

const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: historyFetch() });
const openDetailPage = detailOn(app).detail;

// Each boot opens a run of its own: app.js keeps a run's base-check result lines (hdBaseMsgs) until another run opens,
// and the one shared app outlives the tests. The row and the detail of ROW are that run's.
let runs = 0;
const bootDetail = async ({ rows = [ROW], detail = DETAIL, arms = null } = {}) => {
  const id = `fcec${String(++runs).padStart(4, '0')}`;
  const own = (r) => (r.id === ROW.id ? { ...r, id } : r);
  const ctx = await openDetailPage({ rows: rows.map(own), detail: { ...detail, state: { ...detail.state, id } },
    arms: (url, opts, box) => (arms && arms(url, opts, box)) || (url.endsWith(`/api/history/${KEY}/${id}`) ? ok(box.detail) : null) });
  return Object.assign(ctx, { id, own });
};
// openDetail and deliverRows of history-detail-boot, for the boot's own run
const openDetail = async (ctx) => { go(ctx.window, `history/${KEY}/${ctx.id}`); await settle(ctx.window); };
const deliver = (ctx, rows) => deliverRows(ctx, rows.map(ctx.own));

const AT = new Date(Date.now() - 3 * 60_000).toISOString();
const CONFLICTS = { status: 'conflicts', base: 'feat/log-ux', fileCount: 2, files: ['a.js', 'b.js'], at: AT };
const CLEAN = { status: 'clean', base: 'feat/log-ux', behind: 2, fileCount: 0, files: [], at: AT };
const UP = { status: 'up-to-date', base: 'feat/log-ux', behind: 0, at: AT };
const withCheck = (rec, over = {}) => ({ ...DETAIL, state: { ...DETAIL.state, ...over, branch: { ...DETAIL.state.branch, baseCheck: rec } } });

/** Boot the detail with `rec` stored; `answer(action, body)` fakes the POST routes. Records each POST. */
async function bootBase(rec, { answer = () => ok({ ok: true }), detail = withCheck(rec), rows = [ROW], more = () => null, prep = null } = {}) {
  const posts = [];
  const ctx = await bootDetail({ rows, detail, arms: (url, opts, box) => {
    const extra = more(url, opts, box); if (extra) return extra;
    const m = /\/api\/runs\/[^/]+\/(base-check|update-branch|resolve-pipeline|resolve-terminal)\?/.exec(url);
    if (m && opts.method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      posts.push({ action: m[1], url, body });
      return answer(m[1], body);
    }
    if (url.endsWith('/api/terminal')) return ok({ enabled: false, sessions: [] });
    return null;
  } });
  ctx.posts = posts;
  if (prep) await prep(ctx);
  await openDetail(ctx);
  await settle(ctx.window, 6);
  return ctx;
}
const doc = (ctx) => ctx.window.document;
const box = (ctx) => doc(ctx).querySelector('.hd-base-check');
const items = (ctx) => [...doc(ctx).querySelectorAll('li.hd-base-member')];
const btn = (li, cls) => li.querySelector(`.${cls}`);
const shown = (el) => !!el && !el.hidden;

test('conflicts: the pill, the files and both Resolve buttons; no Update branch', async () => {
  const ctx = await bootBase({ ...CONFLICTS, at: now(-3 * 60_000) });   // stamped now: AT ages while a loaded suite runs
  assert.equal(box(ctx).hidden, false);
  const [li] = items(ctx);
  assert.equal(items(ctx).length, 1);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
  assert.match(li.querySelector('.hd-base-pill').title, /checked 3 min ago/);
  assert.deepEqual([...li.querySelectorAll('.hd-base-files li')].map((x) => x.textContent), ['a.js', 'b.js']);
  assert.equal(shown(btn(li, 'hd-base-update')), false);
  assert.equal(shown(btn(li, 'hd-base-pipeline')), true);
  assert.equal(shown(btn(li, 'hd-base-terminal')), true);
  assert.equal(shown(btn(li, 'hd-base-recheck')), false, 'the check runs on open: no Re-check here');
  assert.ok(['btn', 'btn-sm'].every((c) => btn(li, 'hd-base-pipeline').classList.contains(c)), 'the house small button');
  assertRunIcon(btn(li, 'hd-base-pipeline'), 'Resolve in a pipeline');
  for (const other of ['hd-base-terminal', 'hd-base-update', 'hd-base-recheck']) assertNoRunIcon(btn(li, other));
});

test('an open PR: no Resolve in a pipeline here (its Overview row has Resolve); the terminal stays', async () => {
  const pr = { url: 'https://github.com/o/r/pull/1', number: 1, state: 'OPEN' };
  const ctx = await bootBase(CONFLICTS, { rows: [{ ...ROW, pr }] });
  const [li] = items(ctx);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
  assert.equal(shown(btn(li, 'hd-base-pipeline')), false);
  assert.equal(shown(btn(li, 'hd-base-terminal')), true);
});

test('a PR the live lookup finds after the line is painted hides Resolve in a pipeline then', async () => {
  const { pr: _none, ...row } = ROW;
  const ctx = await bootBase(CONFLICTS, { rows: [row] });
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-pipeline')), true);
  const token = ctx.calls.filter((c) => c.url.endsWith('/api/history/pr') && c.opts.body).map((c) => JSON.parse(c.opts.body).token).at(-1);
  const pr = { url: 'https://github.com/o/r/pull/1', number: 1, state: 'OPEN' };
  ctx.wsBox.ws.dispatch('message', { data: JSON.stringify({ type: 'history-pr', token, done: true, items: [{ projectKey: KEY, id: ctx.id, pr }] }) });
  await settle(ctx.window, 4);
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-pipeline')), false);
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-terminal')), true);
});

test('quiet when nothing needs doing: up to date shows no line', async () => {
  const ctx = await bootBase(UP);
  assert.equal(box(ctx).hidden, true);
  assert.equal(items(ctx).length, 0);
});

test('Re-check is offered after a failed check and while a resolution waits to be settled', async () => {
  const ERR = { status: 'error', base: 'feat/log-ux', error: 'fetch failed', at: AT };
  let ctx = await bootBase(ERR);
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-recheck')), true);
  const detail = { ...DETAIL, state: { ...DETAIL.state, branch: { ...DETAIL.state.branch, baseCheck: UP, baseResolve: { via: 'terminal', at: 'x' } } } };
  ctx = await bootBase(UP, { detail });
  assert.equal(items(ctx).length, 1, 'a pending resolution keeps the line');
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-recheck')), true);
});

test('the status line is ungated; only the buttons are advanced-level', async () => {
  const ctx = await bootBase(CONFLICTS);
  const [li] = items(ctx);
  assert.equal(minLevelFor(li.querySelector('.hd-base-pill')), 'simple');
  assert.equal(minLevelFor(li.querySelector('.hd-base-files')), 'simple');
  for (const c of ['hd-base-recheck', 'hd-base-update', 'hd-base-pipeline', 'hd-base-terminal']) {
    assert.equal(btn(li, c).dataset.minLevel, 'advanced', c);
  }
});

test('clean: only Update branch + Re-check; Update branch posts once and repaints with its result', async () => {
  const ctx = await bootBase(CLEAN, { answer: (action) => (action === 'update-branch'
    ? ok({ ok: true, baseCheck: UP, push: { pushed: true, remote: 'origin' } }) : null) });
  let [li] = items(ctx);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'feat/log-ux is 2 commits ahead, merges cleanly');
  assert.equal(shown(btn(li, 'hd-base-update')), true);
  assert.equal(shown(btn(li, 'hd-base-pipeline')), false);
  assert.equal(shown(btn(li, 'hd-base-terminal')), false);
  click(ctx.window, btn(li, 'hd-base-update'));
  await settle(ctx.window, 6);
  assert.equal(ctx.posts.length, 1);
  assert.match(ctx.posts[0].url, new RegExp(`/api/runs/${ctx.id}/update-branch\\?projectKey=${KEY}$`));
  assert.deepEqual(ctx.posts[0].body, {});
  [li] = items(ctx);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'Up to date with feat/log-ux');
  assert.equal(li.querySelector('.hd-base-msg').textContent, 'Merged and pushed to origin.');
});

test('after Update branch the publish button repaints: a refused push offers Push changes', async () => {
  let publishState = 'published';
  const publishGets = [];
  const ctx = await bootDetail({ rows: [ROW], detail: withCheck(CLEAN), arms: (url, opts) => {
    if (/\/api\/runs\/[^/]+\/publish\?/.test(url) && (!opts || !opts.method || opts.method === 'GET')) {
      publishGets.push(url);
      return ok({ ok: true, members: [{ memberKey: null, branch: 'worca-cc/log-ux-fcec04e8', remote: 'origin', state: publishState }] });
    }
    if (/\/update-branch\?/.test(url)) {
      publishState = 'moved';                                // merged locally; the push was refused
      return ok({ ok: true, baseCheck: UP, push: { pushed: false, remote: 'origin', error: 'rejected (fetch first)' } });
    }
    if (url.endsWith('/api/terminal')) return ok({ enabled: false, sessions: [] });
    return null;
  } });
  await openDetail(ctx);
  await settle(ctx.window, 6);
  const pub = doc(ctx).querySelector('#hist-detail .hd-publish');
  assert.equal(pub.hidden, true, 'published and current: no button');
  const before = publishGets.length;
  click(ctx.window, btn(items(ctx)[0], 'hd-base-update'));
  await settle(ctx.window, 8);
  assert.ok(publishGets.length > before, 'the publish state was asked again');
  assert.equal(pub.hidden, false);
  assert.equal(pub.textContent, 'Push changes');
  assert.match(items(ctx)[0].querySelector('.hd-base-msg').textContent, /the push failed: rejected/);
});

test('a refusal shows its error in the member line', async () => {
  const ctx = await bootBase(CLEAN, { answer: () => fail(409, { code: 'RESOLVING', error: 'A run is resolving the conflicts.' }) });
  click(ctx.window, btn(items(ctx)[0], 'hd-base-update'));
  await settle(ctx.window, 6);
  const msg = items(ctx)[0].querySelector('.hd-base-msg');
  assert.match(msg.textContent, /A run is resolving the conflicts\./);
  assert.ok(msg.classList.contains('hd-base-msg-err'));
});

test('Re-check posts base-check and repaints from members[0].baseCheck', async () => {
  const ctx = await bootBase({ status: 'error', base: 'feat/log-ux', error: 'fetch failed', at: AT }, { answer: () => ok({ ok: true, members: [{ projectKey: KEY, baseCheck: CONFLICTS }], settled: {} }) });
  click(ctx.window, btn(items(ctx)[0], 'hd-base-recheck'));
  await settle(ctx.window, 6);
  assert.equal(ctx.posts[0].action, 'base-check');
  assert.equal(items(ctx)[0].querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
});

test('a newer row summary refresh keeps the loaded conflicting-file list', async () => {
  const newer = { ...CONFLICTS, files: undefined, at: new Date(Date.parse(AT) + 60_000).toISOString() };
  const ctx = await bootBase(CONFLICTS);
  ctx.box.detail = withCheck({ ...newer, files: ['c.js', 'd.js'] });

  await deliver(ctx, [{ ...ROW, baseCheck: newer }]);

  assert.equal(items(ctx)[0].querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
  assert.deepEqual([...items(ctx)[0].querySelectorAll('.hd-base-files li')].map((x) => x.textContent), ['c.js', 'd.js']);
});

test('Resolve in a pipeline goes to the new run', async () => {
  // the server announces the new run (run-created), as it does before it answers: every app here has had its hello
  const ctx = await bootBase(CONFLICTS, { answer: () => {
    app.recv({ type: 'run-created', runId: 'run-uuid-1', title: 'Resolve conflicts', projectDir: '/tmp/proj', kind: 'run', status: 'starting', startedAt: new Date().toISOString() });
    return ok({ ok: true, runId: 'run-uuid-1' });
  } });
  click(ctx.window, btn(items(ctx)[0], 'hd-base-pipeline'));
  await settle(ctx.window, 6);
  assert.equal(ctx.posts[0].action, 'resolve-pipeline');
  assert.equal(ctx.window.location.hash, '#running/run-uuid-1');
});

test('Resolve in a terminal posts the size, says what to do next and shows the session in the pane', async () => {
  const ctx = await bootBase(CONFLICTS, { answer: () => ok({ session: { id: 'S1' }, conflicts: ['a.js', 'b.js'], worktreeDir: '/tmp/wt', started: true }) });
  click(ctx.window, btn(items(ctx)[0], 'hd-base-terminal'));
  await settle(ctx.window, 8);
  assert.equal(ctx.posts[0].action, 'resolve-terminal');
  assert.deepEqual(ctx.posts[0].body, { cols: 100, rows: 30 });
  assert.match(items(ctx)[0].querySelector('.hd-base-msg').textContent, /Merge started: 2 conflicting file\(s\)/);
  assert.equal(shown(btn(items(ctx)[0], 'hd-base-recheck')), true, 'Re-check is offered to finish the resolution');
  const i = ctx.calls.findIndex((c) => /resolve-terminal/.test(c.url));
  assert.ok(ctx.calls.slice(i + 1).some((c) => c.url.endsWith('/api/terminal')), 'the pane looked the session up (showSession)');
});

test('workspace: one line per member with its name; buttons post { member }', async () => {
  const branches = {
    'api-00000001': { source: 'dev', feature: 'worca/x', baseCheck: { ...CONFLICTS, base: 'dev' } },
    'web-00000002': { source: 'dev', feature: 'worca/x', baseCheck: { ...CLEAN, base: 'dev' } },
  };
  const detail = { ...DETAIL, state: { ...DETAIL.state, target: 'workspace', branches,
    projects: [{ projectKey: 'api-00000001', projectName: 'api' }, { projectKey: 'web-00000002', projectName: 'web' }] } };
  const ctx = await bootBase(null, { detail, answer: () => ok({ ok: true, baseCheck: { ...UP, base: 'dev' }, push: {} }) });
  const lis = items(ctx);
  assert.deepEqual(lis.map((li) => li.querySelector('.hd-base-name').textContent), ['api', 'web']);
  assert.equal(lis[0].querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
  click(ctx.window, btn(lis[1], 'hd-base-update'));
  await settle(ctx.window, 6);
  assert.deepEqual(ctx.posts[0].body, { member: 'web-00000002' });
  assert.equal(items(ctx)[1].querySelector('.hd-base-pill').textContent, 'Up to date with dev');
  assert.match(items(ctx)[1].querySelector('.hd-base-msg').textContent, /Merged locally/);
});

test('auto check on open: a branch never checked is checked once, quietly, and repaints', async () => {
  const ctx = await bootBase(null, { answer: (action) => (action === 'base-check'
    ? ok({ ok: true, members: [{ projectKey: KEY, baseCheck: CONFLICTS }], settled: {} }) : null) });
  assert.equal(ctx.posts.length, 1);
  assert.equal(ctx.posts[0].action, 'base-check');
  assert.deepEqual(ctx.posts[0].body, { auto: true });
  const [li] = items(ctx);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'Conflicts in 2 files');
  assert.equal(li.querySelector('.hd-base-msg'), null, 'no result line for an automatic check');
  await deliver(ctx, [ROW]);                          // a repaint of the same open does not check again
  assert.equal(ctx.posts.length, 1);
});

// 07-3 C14 reach: a single run that changed nothing keeps its feature name, but its branch was dropped at teardown
// (as a workspace member's is): there is no branch to check.
test('a run whose branch was dropped as unchanged: no line and no automatic check', async () => {
  const detail = { ...DETAIL, state: { ...DETAIL.state, branch: { ...DETAIL.state.branch, baseCheck: null, branchKept: false,
    branchDeleted: { reason: 'unchanged', at: AT } } } };
  const ctx = await bootBase(null, { detail, answer: (action) => (action === 'base-check'
    ? ok({ ok: true, members: [{ projectKey: KEY, baseCheck: CONFLICTS }], settled: {} }) : null) });
  assert.deepEqual(ctx.posts, []);
  assert.equal(items(ctx).length, 0);
});

// The run of the open pipeline is known to this tab: a live or still-finishing run is never asked about its base.
const runFrames = (status, extra = {}) => (ctx) => {
  app.recv({ type: 'run-created', runId: `run-${ctx.id}`, title: 'r', projectDir: '/tmp/proj', kind: 'run', status: 'starting', startedAt: new Date().toISOString() });
  app.recv({ type: 'state', runId: `run-${ctx.id}`, id: ctx.id, status, ...extra });
};
const AUTO_OK = () => ok({ ok: true, members: [{ projectKey: KEY, baseCheck: CONFLICTS }], settled: {} });

test('no auto check while the run is live or finishing; it runs after the settle frame, once', async () => {
  const live = await bootBase(null, { answer: AUTO_OK, prep: runFrames('running') });
  assert.deepEqual(live.posts, [], 'a live run is not asked');
  const ctx = await bootBase(null, { answer: AUTO_OK, prep: runFrames('done') });
  assert.deepEqual(ctx.posts, [], 'created by run-created, not settled yet: the finishing window');
  app.recv({ type: 'pipelines-changed', action: 'updated', settledRunId: `run-${ctx.id}` });
  await deliver(ctx, [ROW]);
  assert.deepEqual(ctx.posts.map((x) => x.body), [{ auto: true }]);
});

test('a refused auto check (409) stays armed: the next repaint asks again; a stored answer does not', async () => {
  let n = 0;
  const ctx = await bootBase(null, { answer: () => { n += 1; return n === 1 ? fail(409, { code: 'NOT_FINISHED' }) : AUTO_OK(); } });
  assert.equal(ctx.posts.length, 1);
  await deliver(ctx, [ROW]);
  assert.equal(ctx.posts.length, 2, 're-armed by the 409');
  await deliver(ctx, [ROW]);
  assert.equal(ctx.posts.length, 2, 'a 200 does not re-arm');
});

test('a merged or closed PR is final: no line and no automatic check, even for a stale "behind" check', async () => {
  const old = { ...CLEAN, at: new Date(Date.now() - 10 * 60_000).toISOString() };
  for (const state of ['MERGED', 'CLOSED']) {
    const pr = { url: 'https://github.com/o/r/pull/1546', number: 1546, state };
    const ctx = await bootBase(old, { rows: [{ ...ROW, pr }] });
    assert.equal(box(ctx).hidden, true, state);
    assert.equal(items(ctx).length, 0, state);
    assert.deepEqual(ctx.posts, [], `${state}: no base-check POST`);
  }
  const ctx = await bootBase(old, { rows: [{ ...ROW, pr: { url: 'https://github.com/o/r/pull/1', number: 1, state: 'OPEN' } }],
    answer: () => ok({ ok: true, members: [{ projectKey: KEY, baseCheck: { ...CLEAN, at: now(0) } }], settled: {} }) });
  assert.deepEqual(ctx.posts.map((x) => x.action), ['base-check'], 'an open PR is still checked');
  assert.equal(items(ctx).length, 1);
});

test('workspace: a merged member has no line and is no reason to check; an open member keeps its line', async () => {
  const old = new Date(Date.now() - 10 * 60_000).toISOString();
  const branches = {
    'api-00000001': { source: 'dev', feature: 'worca/x', baseCheck: { ...CONFLICTS, base: 'dev', at: now(-60_000) } },
    'web-00000002': { source: 'dev', feature: 'worca/x', baseCheck: { ...CLEAN, base: 'dev', at: old } },
  };
  const detail = { ...DETAIL, state: { ...DETAIL.state, target: 'workspace', branches,
    projects: [{ projectKey: 'api-00000001', projectName: 'api' }, { projectKey: 'web-00000002', projectName: 'web' }] } };
  const members = [
    { memberKey: 'api-00000001', pr: { url: 'https://x/api/pull/1', number: 1, state: 'OPEN' } },
    { memberKey: 'web-00000002', pr: { url: 'https://x/web/pull/2', number: 2, state: 'MERGED' } },
  ];
  const ctx = await bootBase(null, { detail, rows: [{ ...ROW, members }] });
  assert.deepEqual(items(ctx).map((li) => li.dataset.memberKey), ['api-00000001']);
  assert.deepEqual(ctx.posts, [], 'the only stale check is the merged member\'s');
});

test('auto check on open: a check older than 5 minutes is redone; a recent one is not', async () => {
  const old = { ...CLEAN, at: new Date(Date.now() - 10 * 60_000).toISOString() };
  let ctx = await bootBase(old, { answer: () => ok({ ok: true, members: [{ projectKey: KEY, baseCheck: UP }], settled: {} }) });
  assert.deepEqual(ctx.posts.map((x) => x.action), ['base-check']);
  assert.equal(box(ctx).hidden, true, 'now up to date: the line goes away');
  ctx = await bootBase(CLEAN);
  assert.equal(ctx.posts.length, 0);
});

test('auto check on open: a failed request leaves the stored line alone', async () => {
  const old = { ...CLEAN, at: new Date(Date.now() - 10 * 60_000).toISOString() };
  const ctx = await bootBase(old, { answer: () => fail(500, { error: 'boom' }) });
  assert.equal(ctx.posts.length, 1);
  const [li] = items(ctx);
  assert.equal(li.querySelector('.hd-base-pill').textContent, 'feat/log-ux is 2 commits ahead, merges cleanly');
  assert.equal(li.querySelector('.hd-base-msg'), null);
});

test('a running run shows no block', async () => {
  const ctx = await bootBase(CONFLICTS, { detail: withCheck(CONFLICTS, { status: 'running' }), rows: [{ ...ROW, status: 'running' }] });
  assert.equal(box(ctx).hidden, true);
});

// ---- Ship it's base line (the dialog that opens the PR) agrees with the detail and with the branch now ----
const REMOTES = { ok: true, remotes: [{ name: 'origin', fetchUrl: 'u', pushUrl: 'u', host: 'github.com', owner: 'me', repo: 'repo', slug: 'me/repo' }],
  defaults: { pushRemote: 'origin', baseRemote: 'origin' }, remembered: null,
  chain: ['feat/log-ux'], defaultBase: 'feat/log-ux', branches: { origin: ['feat/log-ux', 'main'] } };
/** bootBase with Create PR reachable: gh available, no PR yet, the remotes the dialog loads. */
function bootShipBase(rec, { rowCheck = null, branch = {}, answer } = {}) {
  const detail = { ...DETAIL, state: { ...DETAIL.state, branch: { ...DETAIL.state.branch, baseCheck: rec, ...branch } } };
  const rows = [{ ...ROW, pr: null, ...(rowCheck ? { baseCheck: rowCheck } : {}) }];
  return bootBase(rec, { rows, detail, answer, more: (url, opts, box) => {
    if (url.endsWith('/api/history')) return ok({ pipelines: box.rows, ghAvailable: true });
    if (/\/api\/pr\/remotes\?/.test(url)) return ok(REMOTES);
    return null;
  } });
}
async function openShip(ctx) {
  const pr = doc(ctx).querySelector('#hist-detail .hd-pr');
  assert.equal(pr.hidden, false, 'Create PR is offered');
  click(ctx.window, pr);
  await settle(ctx.window, 8);
  assert.equal(doc(ctx).querySelector('#shipit-modal').classList.contains('hidden'), false);
  return doc(ctx).querySelector('#shipit-modal .shipit-basecheck');
}
const now = (ms = 0) => new Date(Date.now() + ms).toISOString();
const checked = (rec) => ok({ ok: true, members: [{ projectKey: KEY, baseCheck: rec }], settled: {} });

test('an automatic check that answers after Update branch never brings the old "behind" line back', async () => {
  let release = null;
  const ctx = await bootShipBase({ ...CLEAN, at: now(-10 * 60_000) }, { answer: (action) => {
    if (action === 'update-branch') return ok({ ok: true, baseCheck: { ...UP, at: now() }, push: { pushed: true, remote: 'origin' } });
    const started = now(-1000);                            // it started before the merge, so it reads "clean"
    return new Promise((r) => { release = () => r({ ok: true, status: 200, json: async () => ({ ok: true,
      members: [{ projectKey: KEY, baseCheck: { ...CLEAN, at: started } }], settled: {} }) }); });
  } });
  assert.deepEqual(ctx.posts.map((x) => x.action), ['base-check'], 'the automatic check is still out');
  click(ctx.window, btn(items(ctx)[0], 'hd-base-update'));
  await settle(ctx.window, 6);
  release();
  await settle(ctx.window, 6);
  assert.equal(items(ctx)[0].querySelector('.hd-base-pill').textContent, 'Up to date with feat/log-ux');
  const line = await openShip(ctx);
  assert.equal(line.hidden, true, 'no "Update branch first" line after the update');
});

test('Ship it reads the newer of the detail and the History row: a row up to date since hides the old line', async () => {
  const ctx = await bootShipBase(CLEAN, { rowCheck: { ...UP, at: now(-60_000) } });
  assert.equal(box(ctx).hidden, true, 'the detail block already reads the newer row');
  const line = await openShip(ctx);
  assert.equal(line.hidden, true);
  assert.equal(ctx.posts.length, 0, 'a recent check is not redone');
});

test('Ship it re-checks quietly when the stored check predates the branch\'s last push', async () => {
  const published = { remote: 'origin', sha: 'c2', at: now(-60_000), by: null };
  const answers = [fail(500, { error: 'boom' }), checked({ ...UP, at: now() })];   // the detail's own try fails
  const ctx = await bootShipBase({ ...CLEAN, headSha: 'c1' }, { branch: { published }, answer: () => answers.shift() });
  assert.deepEqual(ctx.posts.map((x) => [x.action, x.body]), [['base-check', { auto: true }]], 'the detail checks it on open');
  const line = await openShip(ctx);
  assert.deepEqual(ctx.posts.map((x) => [x.action, x.body]), [['base-check', { auto: true }], ['base-check', { auto: true }]]);
  assert.equal(line.hidden, true, 'repainted from the fresh check');
  assert.equal(box(ctx).hidden, true, 'the detail block reads the same fresh check');
});

test('Ship it keeps a check made after the last push, even of a head with local commits not pushed yet', async () => {
  const published = { remote: 'origin', sha: 'c2', at: new Date(Date.parse(AT) - 60_000).toISOString(), by: null };
  const ctx = await bootShipBase({ ...CLEAN, headSha: 'c3' }, { branch: { published } });
  const line = await openShip(ctx);
  assert.equal(ctx.posts.length, 0, 'no quiet re-check on every open');
  assert.equal(line.hidden, false);
});

test('Ship it keeps a current check: the line shows for a recent "clean" check of the branch as pushed', async () => {
  const published = { remote: 'origin', sha: 'c1', at: now(-60_000), by: null };
  const ctx = await bootShipBase({ ...CLEAN, headSha: 'c1', at: now(-3 * 60_000) }, { branch: { published } });   // stamped now: AT ages while a loaded suite runs
  const line = await openShip(ctx);
  assert.equal(ctx.posts.length, 0);
  assert.equal(line.hidden, false);
  assert.match(line.textContent, /^feat\/log-ux is 2 commits ahead, merges cleanly \(checked 3 min ago\)\. Update branch first/);
});

// --- issue 1692: a single run's branch facts and buttons live in "Where the work is" -----------------------------

const glance = (ctx) => doc(ctx).querySelector('#hist-detail .hd-glance');
const route = (ctx) => glance(ctx).querySelector('.rd-route');
const current = (ctx) => route(ctx).querySelector('.rd-route-row[aria-current="step"]');
const headIds = (ctx) => [...glance(ctx).querySelectorAll('.rd-head-acts [data-head]')].map((b) => b.dataset.head);
const lines = (rowEl) => [...rowEl.querySelectorAll('.rd-route-second > .is-line')].map((x) => x.textContent);
const publishArm = (state, remote = 'origin') => (url, opts) => (/\/api\/runs\/[^/]+\/publish\?/.test(url) && (!opts || !opts.method || opts.method === 'GET')
  ? ok({ ok: true, members: [{ memberKey: null, branch: 'worca-cc/log-ux-fcec04e8', remote, state }] }) : null);

test('1692: the two facts sit in the card, marked as a single run\'s, and nothing of the branch is under the title', async () => {
  const ctx = await bootBase(CONFLICTS, { more: publishArm('published') });
  const header = doc(ctx).querySelector('#hist-detail .hd-header');
  assert.equal(header.querySelector('.hd-published, .hd-base-check, .hd-publish'), null);
  const main = glance(ctx).querySelector('.rd-sheet-main');
  assert.deepEqual([...main.children].map((n) => n.className.split(' ')[0]).filter((c) => ['rd-route', 'hd-published', 'hd-base-check'].includes(c)),
    ['rd-route', 'hd-published', 'hd-base-check'], 'below the route');
  for (const sel of ['.hd-published', '.hd-base-check', '.hd-publish']) assert.equal(doc(ctx).querySelector(`#hist-detail ${sel}`).dataset.scope, 'run', sel);
});

test('1692 conflicts, no pull request: the lines on the branch row; the row that needs you offers Fix conflicts with Fix in terminal in its menu', async () => {
  const ctx = await bootBase({ ...CONFLICTS, at: now(-3 * 60_000) }, { more: publishArm('published'),
    answer: (action) => (action === 'resolve-terminal' ? ok({ ok: true, session: { id: 's1' }, conflicts: ['a.js', 'b.js'] }) : ok({ ok: true })) });
  const row = current(ctx);
  // Run page restyle run 07 (S16): Create PR steps aside and Fix conflicts is the row's; Try it stays in the header's
  // group, so the route row holds no button.
  assert.equal(row.className, 'rd-route-row is-problem');
  // Run page restyle run 08 (C8): the branch line's parts, the first capitalised.
  assert.equal(row.querySelector('.rd-route-second').firstChild.textContent, 'Changes done');
  assert.match(row.querySelector('.rd-route-second').textContent, /^Changes done · published to origin/);
  assert.deepEqual(lines(row), ['Conflicts in 2 files', 'a.js', 'b.js']);
  assert.match(row.querySelector('.rd-route-check').title, /checked 3 min ago/);
  assert.deepEqual(headIds(ctx), [], 'Create PR steps aside; Fix conflicts is the row\'s');
  // Run page restyle 10 (C6): Try it is the header group's, and it stays beside the conflicts: the branch holds the work.
  const group = doc(ctx).querySelector('#hist-detail .hd-header .rd-bar-end > .rd-bar-result');
  assert.equal(group.hidden, false, 'the header group keeps Try it');
  assert.deepEqual([...group.querySelectorAll('[data-head]')].map((b) => b.dataset.head), ['try']);
  const acts = glance(ctx).querySelector('.rd-head-acts');
  assert.equal(acts.hidden, true);
  assert.equal(acts.parentNode, glance(ctx).querySelector('.rd-sheet-head'));
  const need = glance(ctx).querySelector('.rov-lead > .rov-need');
  assert.equal(need.dataset.need, 'conflicts');
  const rowActs = [...need.querySelectorAll('[data-act]')].map((b) => b.dataset.act);
  assert.deepEqual(rowActs, ['base-pipeline', 'base-pipeline-more']);
  // The state line says the run's state; the conflicts are the row that needs you's (run 07). Run page restyle 10: the
  // head's own buttons are none, so the head row is bare.
  const line = doc(ctx).querySelector('#hist-detail .hd-header > .run-state-line');
  assert.equal(line.dataset.text, 'Ready to ship · not in feat/log-ux yet');
  assert.equal(glance(ctx).querySelector('.rd-sheet-head').classList.contains('is-bare'), true, 'its hidden group is home: no button in the head row');

  click(ctx.window, need.querySelector('[data-act="base-pipeline-more"]'));
  const menu = [...doc(ctx).querySelectorAll('body > .wfv-menu .menu-item')];
  assert.deepEqual(menu.map((n) => n.textContent.trim()), ['Fix in terminal']);
  click(ctx.window, menu[0]);
  await settle(ctx.window, 6);
  assert.deepEqual(ctx.posts.map((p) => [p.action, p.body]), [['resolve-terminal', { cols: 100, rows: 30 }]]);
  // The terminal's answer is a line of the same row, and Re-check joins the group.
  assert.ok(lines(current(ctx)).includes('Merge started: 2 conflicting file(s). Commit it in the terminal, then Re-check.'));
  assert.ok(headIds(ctx).includes('base-recheck'));
});

test('1692 conflicts: Fix conflicts starts the fix run', async () => {
  const ctx = await bootBase(CONFLICTS, { answer: (action) => (action === 'resolve-pipeline' ? ok({ ok: true }) : ok({ ok: true })) });
  click(ctx.window, glance(ctx).querySelector('.rov-lead > .rov-need [data-act="base-pipeline"]'));
  await settle(ctx.window, 6);
  assert.deepEqual(ctx.posts.map((p) => p.action), ['resolve-pipeline']);
});

test('1692 the base moved on: Update in the group posts once and the row repaints with its answer', async () => {
  const ctx = await bootBase(CLEAN, { more: publishArm('published'), answer: (action) => (action === 'update-branch'
    ? ok({ ok: true, baseCheck: UP, push: { pushed: true, remote: 'origin' } }) : null) });
  assert.equal(current(ctx).className, 'rd-route-row is-done has-acts');
  assert.deepEqual(lines(current(ctx)), ['feat/log-ux is 2 commits ahead, merges cleanly']);
  assert.ok(headIds(ctx).includes('base-update'));
  assert.equal(glance(ctx).querySelector('[data-head="base-update"]').textContent, 'Update');
  assert.equal(glance(ctx).querySelector('[data-head="base-update"]').dataset.minLevel, 'advanced');
  click(ctx.window, glance(ctx).querySelector('[data-head="base-update"]'));
  await settle(ctx.window, 6);
  assert.deepEqual(ctx.posts.map((p) => [p.action, p.body]), [['update-branch', {}]]);
  assert.deepEqual(lines(current(ctx)), ['Merged and pushed to origin.'], 'the check line is gone, the answer stays');
  assert.equal(headIds(ctx).includes('base-update'), false);
});

test('1692 a failed check: Re-check in the group', async () => {
  const ctx = await bootBase({ status: 'error', base: 'feat/log-ux', error: 'fetch failed', at: AT });
  assert.deepEqual(lines(current(ctx)), ['Could not check against feat/log-ux: fetch failed']);
  click(ctx.window, glance(ctx).querySelector('[data-head="base-recheck"]'));
  await settle(ctx.window, 6);
  assert.ok(ctx.posts.some((p) => p.action === 'base-check' && !p.body.auto), 'a manual check');
});

test('1692 publishing: the branch row says where; Publish and Push changes open the publish dialog', async () => {
  for (const [state, words, label] of [['unpublished', 'not published', 'Publish'], ['moved', 'published to origin', 'Push changes'], ['published', 'published to origin', null]]) {
    const ctx = await bootBase(UP, { more: publishArm(state) });
    assert.match(current(ctx).querySelector('.rd-route-second').textContent, new RegExp(`^Changes done · ${words}$`), state);
    const b = glance(ctx).querySelector('[data-head="publish"]');
    assert.equal(b ? b.textContent : null, label, state);
    if (!b) continue;
    assert.equal(b.dataset.minLevel, 'advanced');
    click(ctx.window, b);
    await settle(ctx.window, 4);
    assert.equal(doc(ctx).getElementById('publish-modal').classList.contains('hidden'), false, `${state}: the dialog opens`);
    click(ctx.window, doc(ctx).querySelector('#publish-modal .publish-cancel, #publish-modal [data-close], #publish-modal .modal-close'));
  }
});

test('1692 an open pull request: the check is the pull request row\'s, and Fix in terminal is offered', async () => {
  const pr = { url: 'https://github.com/o/r/pull/1', number: 1, state: 'OPEN' };
  const ctx = await bootBase(CONFLICTS, { rows: [{ ...ROW, pr }] });
  const rows = [...route(ctx).querySelectorAll('.rd-route-row')];
  assert.deepEqual(rows.map((r) => r.querySelectorAll('.rd-route-check').length), [0, 1, 0]);
  assert.deepEqual(lines(rows[1]).slice(-3), ['Conflicts in 2 files', 'a.js', 'b.js']);
  assert.ok(headIds(ctx).some((id) => id === 'base-terminal' || id === 'fix-conflicts-more'), 'the terminal way is in the group');
});
