// test/ui-group-page-route.test.mjs — runs redesign slice 4 (D16): #group/:id renders the group page
// (ui/public/group-page.mjs) into the Runs pane, for user groups, Run-after chains and run sequences; its Decisions
// tab (D15) and its Ship for a user group (D6). The old Shaper's #feature/:id address opens the Runs list.
import { test, before, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { runPageOn } from './helpers/run-page-boot.mjs';
import { REPLAY_FRAMES } from './helpers/run-states.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const member = (i) => ({ position: i, title: `Slice ${i}`, pipelineId: `p${i}`, ticketId: null, status: 'done', pr: null, ticket: null, adhoc: false, after: null });
const GROUPS = { groups: [
  { id: 'g_1', kind: 'user', title: 'Hotfixes', projectKey: null, members: [member(3), member(4)], cost: { usd: 0, byPipeline: {} } },
] };
const json = (b, s = 200) => Promise.resolve(new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } }));
const handler = (url) => (url.startsWith('/api/run-groups') ? json(GROUPS) : null);
// The app loads its run groups at boot and again on each reset: no groups then (a failed load keeps the groups it
// holds); each test's own come with boot()'s run-groups-changed.
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: (url) => (url.startsWith('/api/run-groups') ? json({ groups: [] }) : handler(url)) });
const bootApp = runPageOn(app);
// The shared app keeps the Ship dialog: a test that leaves it open closes here, so the next test opens its own.
afterEach(async () => {
  const modal = globalThis.document?.getElementById('shipit-modal');
  if (!modal || modal.classList.contains('hidden')) return;
  modal.querySelector('.shipit-cancel')?.click();
  await new Promise((r) => setTimeout(r, 0));
});

async function boot(fetchHandler = handler) {
  const ctx = await bootApp({ fetchHandler });
  ctx.wsBox.ws.dispatch('open', {});
  ctx.dispatch({ type: 'hello', runs: [] });
  ctx.dispatch({ type: 'run-groups-changed' });   // the shared app loaded its groups at boot: this test's answer now
  await ctx.settle();
  return ctx;
}
// Run 3 (D1): the group page renders inside the Runs pane.
const pageOf = (ctx) => ctx.window.document.querySelector('#runs-pane #group-detail');

test('#feature/<id> (an old chat or notice link) opens the Runs list, never a group page', async () => {
  const ctx = await boot();
  ctx.go('new');
  await ctx.settle(4);
  ctx.go('feature/f_1');
  await ctx.settle(6);
  assert.equal(ctx.window.location.hash, '#runs');
  assert.equal(ctx.window.document.querySelector('.view[data-view="runs"]').classList.contains('hidden'), false, 'the Runs list shows');
  assert.equal(pageOf(ctx)?.querySelector('.gpage, .feature-page-gone') ?? null, null, 'no group page and no gone line');
});

test('#group/:id for an unknown id says so; #group/:id renders a user group with no Overview tab', async () => {
  const ctx = await boot();
  ctx.go('group/g_gone');
  await ctx.settle(6);
  assert.equal(pageOf(ctx).querySelector('.feature-page-gone').textContent.trim(), 'This group no longer exists. Open the Runs list');
  assert.ok(pageOf(ctx).querySelector('.gpage-bar .gpage-back'), 'the gone state keeps the bar\'s Back');
  ctx.go('group/g_1');
  await ctx.settle(6);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.match(gp.querySelector('.gpage-bar .rd-crumb[aria-current]').title, / · Group$/);
  assert.equal(gp.querySelector('.rd-tab[data-tab="overview"]'), null);
  ctx.go('group/p:gone');
  await ctx.settle(6);
  assert.equal(pageOf(ctx).querySelector('.feature-page-gone').textContent.trim(), 'This chain has finished. Its runs are in the Runs list. Open the Runs list');
});

test('#1747: a plain group\'s asking member — the page bar draws no Answer', async () => {
  const ctx = await boot();
  const pendingQuestion = { id: 'clarify-p4', kind: 'questions', questions: [{ id: 'q1', question: 'Which database?', options: ['Postgres', 'SQLite'] }] };
  ctx.dispatch({ type: 'hello', runs: [{ runId: 'r4', pipelineId: 'p4', title: 'Slice 4', projectDir: '/tmp/p', status: 'running', kind: 'run', startedAt: '2026-01-01T00:00:00Z', pendingQuestion }] });
  ctx.dispatch({ type: 'state', runId: 'r4', id: 'p4', status: 'running', steps: [], active: [] });
  ctx.go('group/g_1');
  await ctx.settle(12);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.match(gp.querySelector('.gpage-bar .rd-crumb[aria-current]').title, / · Group$/);
  const slot = gp.querySelector('.gpage-question');
  assert.equal(slot.hidden, false);
  assert.ok(slot.querySelector('.qpanel:not(.hidden) [data-qpanel-submit]'), 'the member\'s form is drawn');
  assert.deepEqual(shownButtons(gp.querySelector('.gpage-bar')).map((b) => b.dataset.modelAction).filter(Boolean), ['stop']);
  assert.deepEqual(shownButtons(gp.querySelector('.gcard-act-btns')).map((b) => b.dataset.modelAction).filter(Boolean), [], 'the card draws no Answer beside the form');
  assert.deepEqual(shownButtons(gp).filter((b) => b.classList.contains('btn-primary')).map((b) => b.closest('.gpage-question') === slot), [true]);
});

test('offline: a failed /api/run-groups shows the error with Try again, not "no longer exists" (§5a.2)', async () => {
  for (const [name, fail] of [['rejected', () => Promise.reject(new TypeError('Failed to fetch'))], ['503', () => json({ error: 'busy' }, 503)]]) {
    for (const route of ['group/g_1']) {
      let down = true;
      const h = (url, o) => (down && url.startsWith('/api/run-groups') ? fail() : handler(url, o));
      const ctx = await boot(h);
      ctx.go(route);
      await ctx.settle(6);
      const page = pageOf(ctx);
      const err = page.querySelector('.feature-page-error');
      assert.ok(err, `${name} ${route}: the error state`);
      assert.match(err.textContent, /^Could not load this group: Worca's server could not be reached\. It loads when the connection is back\./);
      assert.equal(page.querySelector('.feature-page-gone'), null, `${name} ${route}: never "no longer exists" while unreachable`);
      const retry = err.querySelector('button');
      assert.equal(retry.textContent, 'Try again');
      assert.match(retry.className, /\bbtn\b.*\bbtn-sm\b.*\bbtn-secondary\b/);
      down = false;
      retry.click();
      await ctx.settle(8);
      assert.ok(pageOf(ctx).querySelector('.gpage'), `${name} ${route}: Try again renders the page once the server answers`);
      assert.equal(pageOf(ctx).querySelector('.feature-page-error'), null);
    }
  }
});

test('gone offers a way back: an answered "no such group" links the Runs list', async () => {
  const ctx = await boot();
  ctx.go('group/g_gone');
  await ctx.settle(6);
  const a = pageOf(ctx).querySelector('.feature-page-gone a[href="#runs"]');
  assert.ok(a, 'a link to the Runs list');
  assert.equal(a.textContent, 'Open the Runs list');
});

test('Logs follows the run page\'s Expert Logs tab: hidden at Advanced (/logs shows Runs), back at Expert without a reload', async () => {
  const ctx = await boot();
  const doc = ctx.window.document;
  const setLevel = (lv) => { doc.documentElement.dataset.level = lv; doc.dispatchEvent(new ctx.window.Event('worca:level')); };
  setLevel('advanced');
  ctx.go('group/g_1/logs');
  await ctx.settle(6);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.equal(gp.querySelector('.rd-tab[data-tab="logs"]').hidden, true);
  assert.equal(gp.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'runs');
  setLevel('expert');
  await ctx.settle(4);
  assert.equal(gp.querySelector('.rd-tab[data-tab="logs"]').hidden, false);
  assert.equal(gp.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'logs');
});

test('#group/:chainId deep link loads the chains first; never "no longer exists" for a real chain', async () => {
  const CHAIN = { id: 'chain_1', title: 'Two in a row', members: [
    { position: 1, title: 'First', pipelineId: 'p7', ticketId: null, state: 'done' },
    { position: 2, title: 'Second', pipelineId: null, ticketId: 't8', state: 'waiting', after: 1 }] };
  const chainHandler = (url, o) => (url.startsWith('/api/schedules') ? json({ schedules: [], tickets: [], chains: [CHAIN], counts: {} }) : handler(url, o));
  const ctx = await bootApp({ fetchHandler: chainHandler });
  ctx.wsBox.ws.dispatch('open', {});
  ctx.dispatch({ type: 'hello', runs: [] });
  await ctx.settle();
  ctx.go('group/chain_1');                                       // straight from boot: schedulesView never loaded
  await ctx.settle(8);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.ok(gp, 'the chain page rendered');
  assert.match(gp.querySelector('.gpage-bar .rd-crumb[aria-current]').title, / · Chain$/);
});

test('a finished member\'s row goes to its History page, not back to the group page', async () => {
  const hist = [{ id: 'p3', projectKey: 'acme', title: 'Slice 3', status: 'done', mtime: Date.now() }];
  const h = (url, o) => (url.startsWith('/api/history') ? json({ pipelines: hist }) : handler(url, o));
  const ctx = await boot(h);
  await ctx.settle(4);
  ctx.go('group/g_1');
  await ctx.settle(6);
  const link = pageOf(ctx).querySelector('.gruns-row[data-key="p3"] .gruns-title');
  assert.equal(link.getAttribute('href'), '#history/acme/p3');
  link.click();
  await ctx.settle(6);
  assert.equal(ctx.window.location.hash, '#history/acme/p3', 'clicking the row\'s link opens the run');
});

test('slice 3: Create PR on a ready user group opens the group dialog; the combine check paints One off with its reason; separate posts once', async () => {
  const hist = [3, 4].map((i) => ({ id: `p${i}`, projectKey: 'acme', title: `Slice ${i}`, status: 'done', mtime: Date.now() }));
  const posts = [];
  const combines = [];
  const ctx = await boot((url, o = {}) => {
    if (url.startsWith('/api/history')) return json({ pipelines: hist });
    if (url.startsWith('/api/run-groups/g_1/combine')) { combines.push(url); return json({ n: 2, oneOff: 'The runs conflict in f.txt', line: '', base: 'dev', files: ['f.txt'] }); }
    if (url.startsWith('/api/run-groups/g_1/ship')) { posts.push({ url, body: JSON.parse(o.body) }); return json({ ok: true, mode: 'separate', prs: ['u3', 'u4'] }); }
    return handler(url, o);
  });
  await ctx.settle(4);
  ctx.go('group/g_1');
  await ctx.settle(6);
  const hash = ctx.window.location.hash;
  const page = pageOf(ctx);
  assert.equal(page.querySelector('.gpage-bar [data-model-action="ship"]:not([hidden])'), null, 'no Create PR in the bar (D10)');
  page.querySelector('.gpage-card .rd-pr-slot button').click();
  await ctx.settle(4);
  const modal = ctx.window.document.getElementById('shipit-modal');
  assert.equal(modal.classList.contains('hidden'), false);
  assert.equal(combines.length, 1);
  assert.equal(modal.querySelector('.shipit-title').textContent, 'Create 2 PRs');
  assert.equal(modal.querySelector('.shipit-prs-stacked-label').textContent, '2 separate');
  assert.equal(modal.querySelector('.shipit-base').textContent, "Each run's own base branch");
  assert.equal(modal.querySelector('.shipit-prs input[value="one"]').disabled, true);
  assert.equal(modal.querySelector('.shipit-prs-one-why').textContent, 'The runs conflict in f.txt');
  modal.querySelector('.shipit-ok').click();
  await ctx.settle(4);
  // No project settings answer in this stub, so Watch PR defaults off and the payload is the mode alone.
  assert.deepEqual(posts, [{ url: '/api/run-groups/g_1/ship', body: { mode: 'separate' } }]);
  assert.equal(ctx.window.location.hash, hash);
});

// A run sequence that opens no pull request itself: Create PR shows for the runs that kept a branch.
const seqGroup = (opensItself, mode = 'one') => ({ groups: [{ id: 'seq_0123456789ab', kind: 'sequence', title: 'Team accounts', projectKey: 'acme', sourceBranch: 'release', state: 'done',
  stop: null, grow: null, pr: { open: 'draft', mode, url: null, opensItself }, createdAt: null, cost: { usd: 0, byPipeline: {} },
  members: [1, 2, 3, 4].map((i) => ({ ...member(i), skipped: i === 3 ? true : undefined, canPr: i <= 2 })) }] });

test('a ready run sequence: Create PR opens the dialog for the runs that kept a branch, into the source branch, and posts to the chain route', async () => {
  const hist = [1, 2, 3, 4].map((i) => ({ id: `p${i}`, projectKey: 'acme', title: `Slice ${i}`, status: 'done', mtime: Date.now() }));
  const posts = [];
  const ctx = await boot((url, o = {}) => {
    if (url.startsWith('/api/history')) return json({ pipelines: hist });
    if (url.startsWith('/api/chains/seq_0123456789ab/ship')) { posts.push({ url, body: JSON.parse(o.body) }); return json({ ok: true, mode: 'stacked', prs: ['u1', 'u2'] }); }
    if (url.startsWith('/api/run-groups')) return json(seqGroup(false, 'stacked'));
    return handler(url, o);
  });
  await ctx.settle(4);
  ctx.go('group/seq_0123456789ab');
  await ctx.settle(6);
  const slot = pageOf(ctx).querySelectorAll('.gpage-card .rd-pr-slot button');
  assert.equal(slot.length, 1, 'Create PR shows once');
  slot[0].click();
  await ctx.settle(4);
  const modal = ctx.window.document.getElementById('shipit-modal');
  assert.equal(modal.querySelector('.shipit-title').textContent, 'Create 2 PRs');
  assert.equal(modal.querySelector('.shipit-prs-stacked-label').textContent, '2 stacked');
  assert.match(modal.querySelector('.shipit-base').textContent, /release/);
  modal.querySelector('.shipit-ok').click();
  await ctx.settle(4);
  assert.deepEqual(posts, [{ url: '/api/chains/seq_0123456789ab/ship', body: { mode: 'stacked' } }]);
});

test('a ready run sequence in mode one opens the dialog on One and posts { mode: one }', async () => {
  const hist = [1, 2, 3, 4].map((i) => ({ id: `p${i}`, projectKey: 'acme', title: `Slice ${i}`, status: 'done', mtime: Date.now() }));
  const posts = [];
  const ctx = await boot((url, o = {}) => {
    if (url.startsWith('/api/history')) return json({ pipelines: hist });
    if (url.startsWith('/api/chains/seq_0123456789ab/ship')) { posts.push({ url, body: JSON.parse(o.body) }); return json({ ok: true, mode: 'one', url: 'u1' }); }
    if (url.startsWith('/api/run-groups')) return json(seqGroup(false, 'one'));
    return handler(url, o);
  });
  await ctx.settle(4);
  ctx.go('group/seq_0123456789ab');
  await ctx.settle(6);
  pageOf(ctx).querySelectorAll('.gpage-card .rd-pr-slot button')[0].click();
  await ctx.settle(4);
  const modal = ctx.window.document.getElementById('shipit-modal');
  assert.equal(modal.querySelector('.shipit-title').textContent, 'Create PR');
  assert.equal(modal.querySelector('.shipit-prs input[value="one"]').checked, true);
  modal.querySelector('.shipit-ok').click();
  await ctx.settle(4);
  assert.deepEqual(posts, [{ url: '/api/chains/seq_0123456789ab/ship', body: { mode: 'one' } }]);
});

test('a run sequence that will still open its own PR draws no Create PR and reads Opening its pull request', async () => {
  const hist = [1, 2, 3, 4].map((i) => ({ id: `p${i}`, projectKey: 'acme', title: `Slice ${i}`, status: 'done', mtime: Date.now() }));
  const ctx = await boot((url, o = {}) => (url.startsWith('/api/history') ? json({ pipelines: hist }) : url.startsWith('/api/run-groups') ? json(seqGroup(true)) : handler(url, o)));
  await ctx.settle(4);
  ctx.go('group/seq_0123456789ab');
  await ctx.settle(6);
  const page = pageOf(ctx);
  assert.equal(page.querySelectorAll('.gpage-card .rd-pr-slot button').length, 0);
  assert.match(page.textContent, /Opening its pull request/);
});

test('slice 3: a combine check that fails (500) keeps One off with "Could not check…"; separate stays checked', async () => {
  const hist = [3, 4].map((i) => ({ id: `p${i}`, projectKey: 'acme', title: `Slice ${i}`, status: 'done', mtime: Date.now() }));
  const ctx = await boot((url, o = {}) => {
    if (url.startsWith('/api/history')) return json({ pipelines: hist });
    if (url.startsWith('/api/run-groups/g_1/combine')) return json({ error: 'git exploded' }, 500);
    return handler(url, o);
  });
  await ctx.settle(4);
  ctx.go('group/g_1');
  await ctx.settle(6);
  pageOf(ctx).querySelector('.gpage-card .rd-pr-slot button').click();
  await ctx.settle(4);
  const modal = ctx.window.document.getElementById('shipit-modal');
  const why = modal.querySelector('.shipit-prs-one-why');
  assert.equal(modal.querySelector('.shipit-prs input[value="one"]').disabled, true);
  assert.equal(why.hidden, false);
  assert.ok(why.textContent.startsWith('Could not check whether the runs combine'), why.textContent);
  assert.match(why.textContent, /git exploded/);
  assert.equal(modal.querySelector('.shipit-prs input[value="stacked"]').checked, true);
  assert.equal(modal.querySelector('.shipit-ok').textContent, 'Create 2 PRs');
});

test('Decisions: one section per member with a decision or a receipt; a live member\'s receipts come from its run', async () => {
  const DECISION = { id: 'd1', pipelineId: 'p3', kind: 'clarify', question: 'Which DB?', answer: 'Postgres', decidedBy: 'away', at: '2026-10-18T10:00:00Z' };
  const decisions = (url, o) => (url.startsWith('/api/night-decisions')
    ? json({ decisions: url.includes('pipelineId=p3') ? [DECISION] : [] }) : handler(url, o));
  const ctx = await boot(decisions);
  ctx.go('group/g_1/decisions');
  await ctx.settle(8);
  assert.equal(pageOf(ctx).querySelectorAll('.gpage-decision').length, 1, 'p3\'s away-mode decision');
  // p4 goes live with the recorded run's last frame: its plan and review receipts, with no decision fetched for it.
  const last = REPLAY_FRAMES[REPLAY_FRAMES.length - 1];
  ctx.dispatch({ type: 'hello', runs: [{ runId: 'r4', pipelineId: 'p4', title: 'Slice 4', projectDir: '/tmp/p', status: 'running', kind: 'run', startedAt: '2026-01-01T00:00:00Z' }] });
  ctx.dispatch({ type: 'state', runId: 'r4', id: 'p4', status: 'running', stepper: last.stepper, steps: last.steps, active: [], progressFacts: last.progressFacts });
  await ctx.settle(8);
  const secs = [...pageOf(ctx).querySelectorAll('.gpage-decision')];
  assert.equal(secs.length, 2);
  assert.ok([...secs[1].querySelectorAll('li.gpage-receipt')].some((li) => li.textContent === 'Plan accepted'));
});

test('slice 3: a failed /api/run-groups reload keeps the page (same .gpage node, no error, no rebuild)', async () => {
  for (const fail of [() => json({ error: 'busy' }, 500), () => Promise.reject(new TypeError('Failed to fetch'))]) {
    let down = false;
    const ctx = await boot((url) => (down && url.startsWith('/api/run-groups') ? fail() : handler(url)));
    ctx.go('group/g_1');
    await ctx.settle(6);
    const gp = pageOf(ctx).querySelector('.gpage');
    assert.ok(gp, 'the page rendered');
    const before = ctx.calls.filter((c) => c.url.startsWith('/api/run-groups')).length;
    down = true;
    ctx.dispatch({ type: 'run-groups-changed' });
    await ctx.settle(6);
    assert.ok(ctx.calls.filter((c) => c.url.startsWith('/api/run-groups')).length > before, 'the failed reload was really requested');
    assert.equal(pageOf(ctx).querySelector('.gpage'), gp, 'the same page node');
    assert.equal(pageOf(ctx).querySelector('.feature-page-error'), null, 'no "could not load" swap');
  }
});

/** The buttons a person can see: not hidden themselves and not under a hidden ancestor. */
const shownButtons = (root) => [...root.querySelectorAll('button')].filter((b) => !b.hidden && !b.closest('[hidden], .hidden'));

test('plan 04 C10: a run sequence lists as one group row; a waiting member opens #group/<id>, its ⋯ has no Start now, Cancel or group moves, and its page reads Run sequence', async () => {
  // The server's shape (src/core/run-groups.mjs sequenceGroup): run 1 saved, runs 2 and 3 waiting after the one before.
  const wait = (n) => ({ position: n, title: `Step ${n}`, pipelineId: null, ticketId: `t${n}`, status: null, pr: null,
    ticket: { status: 'scheduled', runAt: '9999-01-01T00:00:00.000Z', after: { kind: 'run', id: `p${n - 1}` } }, after: n - 1, adhoc: false });
  const SEQ = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Invites', projectKey: 'acme', planning: null, state: 'running', stop: null,
    members: [{ position: 1, title: 'Step 1', pipelineId: 'p1', ticketId: 't1', status: 'done', pr: null, ticket: null, after: null, adhoc: false }, wait(2), wait(3)],
    cost: { usd: 0, byPipeline: {} } };
  const saved = [{ id: 'p1', projectKey: 'acme', title: 'Step 1', status: 'done', mtime: Date.now() }];
  const ctx = await boot((url, o) => (url.startsWith('/api/run-groups') ? json({ groups: [SEQ] })
    : url.startsWith('/api/history') ? json({ pipelines: saved }) : handler(url, o)));
  const doc = ctx.window.document;
  doc.documentElement.dataset.level = 'expert';                  // "Add to group…" and "Remove from group" are Advanced
  doc.dispatchEvent(new ctx.window.Event('worca:level'));
  ctx.go('runs');
  await ctx.settle(8);
  const list = () => doc.getElementById('runs-list');
  const tops = [...list().querySelectorAll('.runs-item[data-level="top"]')].map((n) => n.dataset.rowKey);
  assert.deepEqual(tops.filter((k) => k.includes('seq_0a1b2c3d') || k.endsWith(':p1') || k.endsWith(':t2') || k.endsWith(':t3')), ['chain:seq_0a1b2c3d'],
    'one group row; run 1 folds into it');
  const top = list().querySelector('.runs-item[data-row-key="chain:seq_0a1b2c3d"]');
  assert.equal(top.querySelector('a.runs-row').getAttribute('href'), '#group/seq_0a1b2c3d');
  const toggle = top.querySelector('.runs-expand');
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') {
    toggle.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true }));
    await ctx.settle(6);
  }
  const members = () => [...list().querySelectorAll('.runs-item[data-row-key="chain:seq_0a1b2c3d"] > .runs-members > .runs-item')];
  const member = (n) => members().find((m) => m.querySelector('.runs-row-title').textContent === `${n} · Step ${n}`);
  assert.equal(members().length, 3, members().map((m) => m.textContent).join(' | '));
  assert.equal(member(1).querySelector('a.runs-row').getAttribute('href'), '#history/acme/p1');
  for (const n of [2, 3]) {
    assert.equal(member(n).querySelector('a.runs-row').getAttribute('href'), '#group/seq_0a1b2c3d', `run ${n} opens the sequence, not the Schedules page`);
    assert.equal(member(n).querySelector(':scope > .runs-pick > .status-ring').dataset.form, 'waiting', 'a waiting run wears the dashed ring');
  }
  const menuOf = async (item) => {
    for (const m of doc.querySelectorAll('body > .wfv-menu')) m.remove();
    item.querySelector('.runs-more').click();
    await ctx.settle(2);
    const labels = [...doc.querySelectorAll('.wfv-menu [role^="menuitem"]')].map((x) => (x.querySelector('.wfv-menu-l') || x).textContent);
    item.querySelector('.runs-more').click();                     // close it through its anchor (menu.mjs keeps `current`)
    await ctx.settle(2);
    return labels;
  };
  const waiting = await menuOf(member(2));
  for (const no of ['Start now', 'Cancel', 'Remove from group', 'Add to group…']) assert.ok(!waiting.includes(no), `waiting run: no ${no} (${waiting})`);
  const ran = await menuOf(member(1));
  assert.ok(ran.includes('Select'), `run 1's menu opened: ${ran}`);
  for (const no of ['Remove from group', 'Add to group…']) assert.ok(!ran.includes(no), `run 1: no ${no} (${ran})`);
  ctx.go('group/seq_0a1b2c3d');
  await ctx.settle(8);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.ok(gp, 'the sequence page rendered');
  assert.match(gp.querySelector('.gpage-bar .rd-crumb[aria-current]').title, / · Run sequence$/);
});

test('plan 04 Δ7: a stopped sequence\'s group page head posts seq-retry to /api/run-sequences/<id>/retry; a refusal is a toast', async () => {
  const STOP = { position: 2, title: 'Invites', reason: 'failed', waiting: 1, alsoSkips: [] };
  const SEQ = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'acme', planning: null, state: 'stopped', stop: STOP,
    members: [
      { position: 1, title: 'Roles', pipelineId: 'p1', ticketId: 't1', status: 'done', pr: null, ticket: null, after: null, adhoc: false },
      { position: 2, title: 'Invites', pipelineId: 'p2', ticketId: 't2', status: 'error', pr: null, ticket: null, after: null, adhoc: false },
      { position: 3, title: 'Billing page', pipelineId: null, ticketId: 't3', status: null, pr: null,
        ticket: { status: 'scheduled', runAt: '9999-01-01T00:00:00.000Z', after: { kind: 'ticket', id: 't2', policy: 'hold' }, held: true }, after: 2, adhoc: false }],
    cost: { usd: 0, byPipeline: {} } };
  const posts = [];
  let refuse = '';
  const saved = [{ id: 'p1', projectKey: 'acme', title: 'Roles', status: 'done', mtime: Date.now() }, { id: 'p2', projectKey: 'acme', title: 'Invites', status: 'error', mtime: Date.now() }];
  const ctx = await boot((url, o) => {
    if (url.startsWith('/api/run-sequences/') && o && o.method === 'POST') {
      posts.push({ url, body: o.body });
      return refuse ? json({ error: refuse }, 409) : json({ ok: true });
    }
    return url.startsWith('/api/run-groups') ? json({ groups: [SEQ] }) : url.startsWith('/api/history') ? json({ pipelines: saved }) : handler(url, o);
  });
  const doc = ctx.window.document;
  ctx.go('group/seq_0a1b2c3d');
  await ctx.settle(8);
  const gp = pageOf(ctx).querySelector('.gpage');
  assert.ok(gp, 'the sequence page rendered');
  const acts = gp.querySelector('.gcard .gcard-act-head');
  assert.deepEqual([...acts.querySelectorAll('[data-head]')].map((b) => b.dataset.head), ['seq-cancel', 'seq-skip', 'seq-retry']);
  assert.equal(acts.querySelector('[data-head="seq-retry"]').textContent, 'Retry run 2');
  assert.ok(gp.querySelector('.gcard-title').textContent, 'the card says what stopped');
  assert.equal(gp.querySelector('.gcard .rd-pr-slot [data-rd-cta="create"]'), null, 'a sequence draws no Create PR');
  acts.querySelector('[data-head="seq-retry"]').click();
  await ctx.settle(4);
  assert.deepEqual(posts.map((p) => [p.url, JSON.parse(p.body)]), [['/api/run-sequences/seq_0a1b2c3d/retry', {}]]);
  doc.getElementById('toasts')?.replaceChildren();
  refuse = 'This run sequence is busy. Try again in a moment.';
  gp.querySelector('.gcard .gcard-act-head [data-head="seq-skip"]').click();
  await ctx.settle(4);
  assert.equal(posts.at(-1).url, '/api/run-sequences/seq_0a1b2c3d/skip');
  const toast = doc.getElementById('toasts').textContent;
  assert.match(toast, /Could not skip/);
  assert.match(toast, /This run sequence is busy\. Try again in a moment\./);
  assert.equal(gp.querySelector('.gcard .gcard-act-head [data-head="seq-skip"]').disabled, false, 'the refusal frees the button');
});

test('chat flow C15: a growing sequence held at open plans: its sentence, Plan again and Build anyway posting /build; Runs counts build runs', async () => {
  const STOP = { position: 1, title: 'Plan accounts', reason: 'open-plans', waiting: 0, alsoSkips: [], ticketId: 't1' };
  const planner = { position: 1, title: 'Plan accounts', pipelineId: 'p1', ticketId: 't1', status: 'done', pr: null, ticket: null, after: null, adhoc: false, plans: true };
  const HELD = { id: 'seq_0c0c0c0c', kind: 'sequence', title: 'Accounts', projectKey: 'acme', planning: null, state: 'stopped', stop: STOP,
    grow: { state: 'held', workflowId: 'wf_build_plan', reason: 'open-plans', plans: 3, open: [{ id: 'billing', title: 'Billing' }] },
    members: [planner], cost: { usd: 0, byPipeline: {} } };
  const GROWN = { ...HELD, id: 'seq_0d0d0d0d', title: 'Grown', state: 'done', stop: null, grow: { state: 'done', workflowId: 'wf_build_plan', plans: 2 },
    members: [planner, { ...planner, position: 2, title: 'Roles', pipelineId: 'p2', ticketId: 't2', plans: undefined },
      { ...planner, position: 3, title: 'Invites', pipelineId: 'p3', ticketId: 't3', plans: undefined }] };
  const posts = [];
  const saved = ['p1', 'p2', 'p3'].map((id) => ({ id, projectKey: 'acme', title: id, status: 'done', mtime: Date.now() }));
  const ctx = await boot((url, o) => {
    if (url.startsWith('/api/run-sequences/') && o && o.method === 'POST') { posts.push(url); return json({ ok: true }); }
    return url.startsWith('/api/run-groups') ? json({ groups: [HELD, GROWN] }) : url.startsWith('/api/history') ? json({ pipelines: saved }) : handler(url, o);
  });
  ctx.go('group/seq_0c0c0c0c');
  await ctx.settle(8);
  const gp = pageOf(ctx).querySelector('.gpage');
  const acts = gp.querySelector('.gcard .gcard-act-head');
  assert.deepEqual([...acts.querySelectorAll('[data-head]')].map((b) => [b.dataset.head, b.textContent]),
    [['seq-cancel', 'Cancel the rest'], ['seq-retry', 'Plan again'], ['seq-build', 'Build anyway']]);
  assert.equal(gp.querySelector('.gcard-help').textContent,
    '“Plan accounts” has 3 plans. 1 still have open points: Billing. Build anyway, or plan again.', 'the growth sentence, from the group\'s grow');
  assert.equal(gp.querySelector('.gruns-row .gruns-line').textContent, 'Planning');
  acts.querySelector('[data-head="seq-build"]').click();
  await ctx.settle(4);
  assert.deepEqual(posts, ['/api/run-sequences/seq_0c0c0c0c/build']);
  // Grown: the planning member is listed but the Runs fact counts the two build runs.
  ctx.go('group/seq_0d0d0d0d');
  await ctx.settle(8);
  assert.deepEqual([...pageOf(ctx).querySelectorAll('.gpage .gruns-num')].map((n) => n.textContent), ['', '1', '2'], 'the build runs count from 1');
});

test('plan 04 C10: the Schedules page\'s sequence_stopped row in Earlier opens its group page, found from the run groups by its member\'s run', async () => {
  const STOP = { position: 1, title: 'Invites', reason: 'failed', waiting: 1, alsoSkips: [] };
  const SEQ = { id: 'seq_0a1b2c3d', kind: 'sequence', title: 'Onboarding', projectKey: 'acme', planning: null, state: 'stopped', stop: STOP,
    members: [{ position: 1, title: 'Invites', pipelineId: 'p_inv', ticketId: 't_inv', status: 'error', pr: null, ticket: null, after: null, adhoc: false },
      { position: 2, title: 'Billing', pipelineId: null, ticketId: 't_bil', status: null, pr: null, ticket: null, after: 1, adhoc: false }],
    cost: { usd: 0, byPipeline: {} } };
  const at = new Date(Date.now() - 60_000).toISOString();
  const note = (id, extra) => ({ id, scope: 'schedule', kind: 'sequence_stopped', severity: 'problem', scheduleId: null, projectDir: '/p', title: 'Onboarding',
    message: '“Invites” failed. 1 run after it is waiting.', createdAt: at, readAt: null, resolvedAt: null, unread: false, ...extra });
  // One by its run, one by its ticket (no run), one whose group is gone.
  const feed = [note(3, { pipelineId: 'p_inv', ticketId: 't_old' }), note(2, { pipelineId: null, ticketId: 't_bil' }), note(1, { pipelineId: 'p_gone', ticketId: 't_gone' })];
  const ctx = await boot((url, o) => (url.startsWith('/api/run-groups') ? json({ groups: [SEQ] })
    : url.startsWith('/api/notifications') ? json({ notifications: feed, unread: 0 })
      : url.startsWith('/api/schedules') ? json({ schedules: [], tickets: [], counts: {}, defaults: {} }) : handler(url, o)));
  // The old Activity tab's link lands on the page, where Done lists the notices.
  ctx.go('schedules/activity');
  await ctx.settle(10);
  const doc = ctx.window.document;
  assert.equal(ctx.window.location.hash, '#schedules');
  assert.equal(doc.querySelector('#sx-done .sx-part h2').textContent, 'Done');
  const item = (id) => doc.querySelector(`#sx-done .sx-row[data-key="n:${id}"]`);
  assert.ok(item(3), 'Done painted the notices');
  const opens = (id) => (item(id).querySelector('.sx-row-btn') ? item(id).querySelector('.sx-eta').textContent : '');
  assert.deepEqual([opens(3), opens(2), opens(1)], ['Open', 'Open', ''], 'found by its run, by its ticket; a gone group has no Open');
  item(2).querySelector('.sx-row-btn').click();
  await ctx.settle(4);
  assert.equal(ctx.window.location.hash, '#group/seq_0a1b2c3d');
});

// memberRun (app.js) is the only place a finished member's History clock reaches the card: the words rows build the runs by hand.
const clockSeq = (stop, mb2) => ({ id: 'seq_0c10c10c', kind: 'sequence', title: 'Clock', projectKey: 'acme', planning: null, state: 'stopped', stop,
  members: [
    { position: 1, title: 'One', pipelineId: 'p1', ticketId: 't1', status: 'done', pr: null, ticket: null, after: null, adhoc: false },
    { position: 2, title: 'Two', pipelineId: 'p2', ticketId: 't2', status: mb2, pr: null, ticket: null, after: null, adhoc: false }],
  cost: { usd: 0, byPipeline: {} } });
const hhmmOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
async function openClock(seq, hist) {
  const ctx = await boot((url, o) => (url.startsWith('/api/run-groups') ? json({ groups: [seq] }) : url.startsWith('/api/history') ? json({ pipelines: hist }) : handler(url, o)));
  await ctx.settle(4);
  ctx.go('group/seq_0c10c10c');
  await ctx.settle(8);
  return pageOf(ctx).querySelector('.gpage');
}

test('memberRun: History elapsedMs sums into the card Time, and a stopped member reads "Stopped at" its mtime', async () => {
  const mtime = Date.UTC(2026, 11, 5, 9, 7);
  const gp = await openClock(clockSeq({ position: 2, title: 'Two', reason: 'stopped', waiting: 0, alsoSkips: [] }, 'stopped'), [
    { id: 'p1', projectKey: 'acme', title: 'One', status: 'done', mtime: 1, elapsedMs: 10 * 60000 },
    { id: 'p2', projectKey: 'acme', title: 'Two', status: 'stopped', mtime, elapsedMs: 35 * 60000 }]);
  assert.equal(gp.querySelector('.gcard-stat[data-stat="time"] .gcard-stat-v').textContent, '45m');
  assert.equal(gp.querySelector('.gruns-row[data-key="p2"] .gruns-line').textContent, `Stopped at ${hhmmOf(mtime)}`);
});

test('memberRun: an old run with elapsedMs null falls back to totalActiveMs', async () => {
  const gp = await openClock(clockSeq({ position: 2, title: 'Two', reason: 'failed', waiting: 0, alsoSkips: [] }, 'error'), [
    { id: 'p1', projectKey: 'acme', title: 'One', status: 'done', mtime: 1, elapsedMs: null, totalActiveMs: 20 * 60000 },
    { id: 'p2', projectKey: 'acme', title: 'Two', status: 'error', mtime: 1, elapsedMs: null, totalActiveMs: 5 * 60000 }]);
  assert.equal(gp.querySelector('.gcard-stat[data-stat="time"] .gcard-stat-v').textContent, '25m');
});

test('memberRun: a paused member carries limitResetAt to the card sentence', async () => {
  const reset = Date.UTC(2026, 11, 5, 14, 30);
  const seq = { ...clockSeq(null, 'paused'), state: 'running' };
  const gp = await openClock(seq, [
    { id: 'p1', projectKey: 'acme', title: 'One', status: 'done', mtime: 1, elapsedMs: 60000 },
    { id: 'p2', projectKey: 'acme', title: 'Two', status: 'paused', pauseReason: 'usage_limit', limitResetAt: reset, mtime: 1, elapsedMs: 60000 }]);
  assert.match(gp.textContent, new RegExp(`goes on by itself at ${hhmmOf(reset)}`));
});
