// test/ui-chat-open-run.test.mjs — C14: a run opens on the Runs page. The real app.js under jsdom (chat-panel-boot):
// chatDeps.openRun with its three rules (the run choice, a ref with no project key, the side column uncovered), the
// redirect of the old #chat/<thread>/run/<id>[/<tab>] address, the tool panel's kinds (no Run kind) and the Overview's
// Runs row. The cases that pinned kept code in the removed run panel tests live here too, on the Runs page (resume
// landings, the Pause toggle's busy guard, History reloads behind Chat, a cold Archived feed).
// ONE booting test (the suite guard): every case is a row with its own boot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootChat, ok, fail, click, hello, liveRun, pageOf, KEY, ROW, DETAIL, PAUSED_DETAIL } from './helpers/chat-panel-boot.mjs';
import { PK, until, boot as overviewBoot } from './helpers/tool-overview-boot.mjs';
import { checkRows } from './helpers/rows.mjs';

const TID = 'ask_1a2b3c4d';
const THREAD = { thread: { id: TID, title: 'A chat', createdAt: 't', updatedAt: 't', context: null },
  attachments: [], runLinks: [], worktrees: [], inFlight: null, messages: [] };
const threadArm = (href, opts) => {
  const path = href.split('?')[0];
  return path.endsWith(`/api/ask/threads/${TID}`) && (opts.method || 'GET').toUpperCase() === 'GET' ? ok(THREAD) : null;
};
const hashOf = (ctx) => ctx.window.location.hash;
const runReads = (ctx, id) => ctx.calls.filter((c) => c.url.split('?')[0].endsWith(`/api/ask/runs/${id}`)).length;
const noPanel = (ctx) => assert.equal(ctx.window.document.querySelector('[data-chat-panel], aside.chat-panel'), null, 'no run panel beside the chat');
// A followed run's card beside the chat (chat/run-card-view.mjs, the square card): its actions stand at its foot, Open and
// the main action as buttons of one row. `shownActs` is the words of those that show, in order; null with no card.
const runCard = (page, pid) => page.querySelector(`aside.chat-widgets > .chat-run-group[data-key="run:${pid}"] > .chat-run-card`);
const shownActs = (page, pid) => {
  const card = runCard(page, pid);
  if (!card) return null;
  return [...card.querySelectorAll('.chat-run-foot:not([hidden]) > .chat-run-acts:not([hidden]) > .chat-run-act:not([hidden])')].map((b) => b.textContent);
};

// The old address's read: GET /api/ask/runs/<id> answers what `answers[id]` holds (a body, a status, a hold, a throw).
function redirectArms(answers) {
  return (href, opts) => {
    const own = threadArm(href, opts);
    if (own) return own;
    const m = /\/api\/ask\/runs\/([^/?]+)$/.exec(href.split('?')[0]);
    if (!m) return null;
    const a = answers[decodeURIComponent(m[1])];
    if (!a) return fail(404, { error: 'run not found' });
    if (a.throw) return Promise.reject(new TypeError('Failed to fetch'));
    if (a.hold) return a.hold.then(() => ok(a.body));
    if (a.status) return fail(a.status, { error: 'boom' });
    return ok(a.body);
  };
}
const held = () => { let release; const hold = new Promise((r) => { release = r; }); return { hold, release }; };

test('C14: a run from a chat opens on the Runs page; the old run panel address is replaced; the tool panel has no Run kind', async () => {
  await checkRows([
    { name: 'View run on a started line opens the run\'s own page: #running/<runId> live, #history/<key>/<id> saved; no run panel', run: async () => {
      const ctx = await bootChat({ rows: [ROW] });
      hello(ctx, [liveRun()]);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle(6);
      const deps = ctx.window.__np.chat.deps;
      assert.equal(deps.openRunPanel, undefined, 'the old name is gone');
      noPanel(ctx);
      deps.openRun({ runId: 'r1', pipelineId: 'p1', projectKey: KEY, workspaceId: null }, {});   // the line's View run ref
      assert.equal(hashOf(ctx), '#running/r1');
      await ctx.settle(8);
      assert.ok(ctx.window.document.querySelector('#run-detail .rd'), 'the live run page shows');
      noPanel(ctx);
      ctx.go('chat');
      await ctx.settle(6);
      deps.openRun({ runId: null, pipelineId: ROW.id, projectKey: KEY, workspaceId: null }, { tab: 'qa' });
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}/details/clarify`, 'the saved page, Q&A by its saved key');
      await ctx.settle(8);
      assert.ok(ctx.window.document.querySelector('#hist-detail .hd'), 'the saved run page shows');
      noPanel(ctx);
    } },
    { name: 'the tool panel registers no run kind: its kinds are terminal, design, files, browser', run: async () => {
      const ctx = await bootChat();
      assert.deepEqual([...ctx.window.__np.toolKinds()].sort(), ['browser', 'design', 'files', 'terminal']);
    } },
    { name: 'a ref with a pipeline id and no project key still opens (the widget row\'s ref): the History row\'s key, else GET /api/ask/runs/:id', run: async () => {
      const answers = { ab12cd34: { body: { state: { id: 'ab12cd34', projectKey: KEY, status: 'done' }, live: null, extras: {} } } };
      const ctx = await bootChat({ rows: [ROW], arms: redirectArms(answers) });
      hello(ctx, []);
      await ctx.settle(8);
      ctx.go('chat');
      await ctx.settle(6);
      const deps = ctx.window.__np.chat.deps;
      deps.openRun({ pipelineId: ROW.id });
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}`, 'History lists it: its key, no read');
      assert.equal(runReads(ctx, ROW.id), 0);
      ctx.go('chat');
      await ctx.settle(6);
      deps.openRun({ pipelineId: 'ab12cd34' }, { tab: 'artifacts' });
      await ctx.settle(6);
      assert.equal(runReads(ctx, 'ab12cd34'), 1, 'not listed: the run is read once');
      assert.equal(hashOf(ctx), `#history/${KEY}/ab12cd34/details/artifacts`);
      ctx.go('chat');
      await ctx.settle(6);
      deps.openRun({ pipelineId: 'beef0001' });                     // nothing knows it: the read answers 404
      await ctx.settle(6);
      assert.equal(hashOf(ctx), '#chat', 'a run nobody knows opens nothing');
    } },
    { name: 'a workspace\'s run opens #history/workspaces/<key>/<id>', run: async () => {
      const answers = { ef56ab12: { body: { state: { id: 'ef56ab12', target: 'workspace', workspaceKey: 'wks-team-0000abcd', projectKey: null }, live: null, extras: {} } } };
      const ctx = await bootChat({ arms: redirectArms(answers) });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle(6);
      ctx.window.__np.chat.deps.openRun({ pipelineId: 'bbbb2222', workspaceId: 'wks-team-0000abcd' }, {});
      assert.equal(hashOf(ctx), '#history/workspaces/wks-team-0000abcd/bbbb2222');
      ctx.go('chat');
      await ctx.settle(6);
      ctx.window.__np.chat.deps.openRun({ pipelineId: 'ef56ab12' });   // a widget row's ref: the read names the workspace
      await ctx.settle(6);
      assert.equal(hashOf(ctx), '#history/workspaces/wks-team-0000abcd/ef56ab12');
    } },
    { name: 'the choice of the run (D23): the going run of this boot, never a superseded paused copy; a finished pipeline\'s going run', run: async () => {
      const ctx = await bootChat();
      hello(ctx, [liveRun({ status: 'paused' }), liveRun({ runId: 'r2', status: 'running' }),
        liveRun({ runId: 'r3', pipelineId: 'p3', status: 'done' }), liveRun({ runId: 'r4', pipelineId: 'p3', status: 'running' })]);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle();
      const deps = ctx.window.__np.chat.deps;
      deps.openRun({ pipelineId: 'p1' }, { tab: 'artifacts' });
      assert.equal(hashOf(ctx), '#running/r2/details/artifacts', 'the going one');
      deps.openRun({ pipelineId: 'p3' });
      assert.equal(hashOf(ctx), '#running/r4', 'a finished and a going run: the going one');
      ctx.go('chat');
      await ctx.settle();
      deps.openRun({ runId: 'r1', pipelineId: 'p1' });          // a card ref naming a superseded paused copy
      assert.equal(hashOf(ctx), '#running/r2');
      await ctx.settle(8);
      assert.equal(ctx.window.__np.rdOpenRun().runId, 'r2');
    } },
    { name: 'the choice of the run (D23): a pipeline whose only going run died with a restarted server opens the saved run; so does a run id this tab never saw', run: async () => {
      const ctx = await bootChat({ rows: [{ ...ROW, status: 'paused' }], detail: PAUSED_DETAIL });
      ctx.dispatch({ type: 'hello', bootId: 'b1', runs: [liveRun({ pipelineId: ROW.id, status: 'paused' })] });
      await ctx.settle(6);
      ctx.dispatch({ type: 'hello', bootId: 'b2', runs: [] });
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle();
      const deps = ctx.window.__np.chat.deps;
      deps.openRun({ pipelineId: ROW.id, projectKey: KEY });
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}`);
      await ctx.settle(8);
      assert.ok(ctx.window.document.querySelector('#hist-detail .hd'), 'the saved screen');
      ctx.go('chat');
      await ctx.settle();
      deps.openRun({ runId: 'old00001', pipelineId: ROW.id, projectKey: KEY });
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}`, 'never a wait for a run this tab does not know');
    } },
    { name: 'the choice of the run (D23): a chat card ref (run id + pipeline id, no key) after a server restart opens the saved run, never the dead live run', run: async () => {
      const ctx = await bootChat({ rows: [{ ...ROW, status: 'interrupted' }] });
      ctx.dispatch({ type: 'hello', bootId: 'b1', runs: [liveRun({ pipelineId: ROW.id, status: 'running' })] });
      await ctx.settle(6);
      ctx.dispatch({ type: 'hello', bootId: 'b2', runs: [] });
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle();
      const snap = ctx.window.__np.askRunStore.byPipeline(ROW.id);   // what the card paints and hands over
      assert.equal(snap.runId, 'r1', 'precondition: the card still names the run the old server ran');
      ctx.window.__np.chat.deps.openRun({ runId: snap.runId, pipelineId: ROW.id });
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}`, 'the key from the History row');
      await ctx.settle(8);
      assert.ok(ctx.window.document.querySelector('#hist-detail .hd'));
    } },
    { name: 'View run right after a start: a run id this tab does not hold yet (no pipeline id) opens #running/<runId> before the hello lands', run: async () => {
      const ctx = await bootChat();
      ctx.go('chat');
      await ctx.settle(6);
      const deps = ctx.window.__np.chat.deps;
      deps.openRun({ runId: 'r5' });
      assert.equal(hashOf(ctx), '#running/r5');
      await ctx.settle(6);
      assert.equal(hashOf(ctx), '#running/r5', 'no bounce before the hello');
      assert.equal(ctx.window.__np.rdOpenRun(), null, 'the tab holds no r5 yet');
      ctx.go('chat');
      await ctx.settle(6);
      deps.openRun({ runId: 'r5' }, { tab: 'clarify' });
      assert.equal(hashOf(ctx), '#running/r5/details/qa', 'a question opens its Q&A tab');
      await ctx.settle(6);
      hello(ctx, [liveRun({ runId: 'r5', pipelineId: 'p5' })]);
      await ctx.settle(8);
      assert.equal(ctx.window.__np.rdOpenRun()?.runId, 'r5', 'the hello brings the run: its page shows it');
    } },
    { name: 'the side column is uncovered after it: where the column covers the page, the run page shows', run: async () => {
      const arms = (href) => (href.split('?')[0].endsWith('/api/workflows') ? ok({ workflows: [] }) : null);
      const ctx = await bootChat({ arms, innerWidth: 1000 });
      const chat = ctx.window.__np.chat;
      hello(ctx, [liveRun()]);
      await ctx.settle();
      ctx.go('runs');
      await ctx.settle(6);
      click(ctx, ctx.window.document.getElementById('topnav-ask'));
      await ctx.settle(4);
      assert.equal(chat.askSide.shown(), true, 'precondition: the column covers the page');
      chat.deps.openRun({ runId: 'r1', pipelineId: 'p1' });
      assert.match(hashOf(ctx), /^#running\/r1/);
      assert.equal(chat.askSide.shown(), false, 'the column stepped aside');
    } },
    { name: 'an old address is replaced by the run\'s page with its tab, after the run read answers (no new history entry)', run: async () => {
      const answers = { [ROW.id]: { body: { state: { id: ROW.id, projectKey: KEY, status: 'done' }, live: null, extras: {} } } };
      const ctx = await bootChat({ rows: [ROW], arms: redirectArms(answers) });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`chat/${TID}`);
      await ctx.settle(6);
      const seen = [];
      ctx.window.addEventListener('hashchange', (e) => seen.push(new URL(e.newURL).hash));
      ctx.window.location.hash = `#chat/${TID}/run/${ROW.id}/diff`;
      const entries = ctx.window.history.length;
      await ctx.settle(10);
      assert.equal(runReads(ctx, ROW.id), 1);
      assert.ok(seen.includes(`#history/${KEY}/${ROW.id}/details/diff`), seen.join(' '));
      assert.equal(ctx.window.history.length, entries, 'replaced, not pushed: Back skips the old address');
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}/details/diff`);
      noPanel(ctx);
    } },
    { name: 'an old address of a live run lands on its running page (Q&A by its live key); #chat/new/run/<id> is replaced too', run: async () => {
      const answers = { aa77bb88: { body: { state: { id: 'aa77bb88', projectKey: KEY, status: 'running' }, live: { runId: 'r7', status: 'running' }, extras: {} } } };
      const ctx = await bootChat({ arms: redirectArms(answers) });
      hello(ctx, [liveRun({ runId: 'r7', pipelineId: 'aa77bb88' })]);
      await ctx.settle(6);
      ctx.go('chat/new/run/aa77bb88/clarify');
      await ctx.settle(10);
      assert.equal(hashOf(ctx), '#running/r7/details/qa');
    } },
    { name: 'an old address whose run is gone lands on the chat; so does one whose read fails; #chat/new/run/<id> lands on #chat', run: async () => {
      const ctx = await bootChat({ arms: redirectArms({ face0001: { status: 500 }, face0002: { throw: true } }) });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`chat/${TID}/run/dead0001/logs`);
      await ctx.settle(10);
      assert.equal(hashOf(ctx), `#chat/${TID}`, 'a 404: the chat');
      ctx.go(`chat/${TID}/run/face0001`);
      await ctx.settle(10);
      assert.equal(hashOf(ctx), `#chat/${TID}`, 'a 500: the chat');
      ctx.go('runs');
      await ctx.settle(4);
      ctx.go(`chat/${TID}/run/face0002`);
      await ctx.settle(10);
      assert.equal(hashOf(ctx), `#chat/${TID}`, 'a read that never reached the server: the chat');
      ctx.go('chat/new/run/dead0001');
      await ctx.settle(10);
      assert.equal(hashOf(ctx), '#chat', 'no chat yet: the Chat home');
    } },
    { name: 'an address that changed while the run was read is not replaced', run: async () => {
      const h = held();
      const ctx = await bootChat({ rows: [ROW], arms: redirectArms({ [ROW.id]: { hold: h.hold, body: { state: { id: ROW.id, projectKey: KEY }, live: null } } }) });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`chat/${TID}/run/${ROW.id}`);
      await ctx.settle(6);
      assert.equal(runReads(ctx, ROW.id), 1, 'the read is out');
      ctx.go('new');
      await ctx.settle(6);
      h.release();
      await ctx.settle(10);
      assert.equal(hashOf(ctx), '#new');
    } },
    { name: 'an old address whose chat is gone: the chat part is swapped and the run tail stays while the run is read, then the run\'s page', run: async () => {
      const h = held();
      const runArm = redirectArms({ [ROW.id]: { hold: h.hold, body: { state: { id: ROW.id, projectKey: KEY, status: 'done' }, live: null, extras: {} } } });
      const arms = (href, opts) => (href.split('?')[0].endsWith(`/api/ask/threads/${TID}`) ? fail(404, { error: 'thread not found' }) : runArm(href, opts));
      const ctx = await bootChat({ rows: [ROW], arms });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`chat/${TID}/run/${ROW.id}`);
      await ctx.settle(10);
      assert.ok(runReads(ctx, ROW.id) >= 1, 'the read is out');
      assert.equal(hashOf(ctx), `#chat/new/run/${ROW.id}`, 'the gone chat is swapped; the run tail stays');
      h.release();
      await ctx.settle(10);
      assert.equal(hashOf(ctx), `#history/${KEY}/${ROW.id}`);
    } },
    { name: 'the Overview\'s Runs row opens the run\'s page', run: async () => {
      const a = await overviewBoot();
      await a.openOverview();
      assert.ok(await until(() => a.rowsOf('runs').length === 1));
      a.sec('runs').querySelector('.tov-row').click();
      await a.settle(12);
      assert.equal(a.window.location.hash, `#history/${PK}/aaaa0001`);
      assert.ok(await until(() => a.calls.some((c) => c.url.split('?')[0].endsWith(`/api/history/${PK}/aaaa0001`))), 'the saved run page loads');
    } },
    // Moved from the run panel tests: kept code they pinned, now on the Runs page.
    { name: 'Chat: a pipelines-changed frame reloads no History behind the Chat page; the Runs page does', run: async () => {
      const ctx = await bootChat({ rows: [ROW] });
      hello(ctx, [liveRun()]);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle(6);
      const lists = () => ctx.calls.filter((c) => c.url.split('?')[0].endsWith('/api/history')).length;
      const before = lists();
      ctx.dispatch({ type: 'pipelines-changed' });
      await ctx.settle(6);
      assert.equal(lists(), before, 'no History reload behind the Chat page');
      ctx.go('runs');
      await ctx.settle(6);
      const onRuns = lists();
      ctx.dispatch({ type: 'pipelines-changed' });
      await ctx.settle(6);
      assert.ok(lists() > onRuns, 'on the Runs page it reloads');
    } },
    { name: 'a Resume still in flight when the person moves to Chat never pulls them off Chat', run: async () => {
      const h = held();
      const ctx = await bootChat({ arms: (href) => (href.split('?')[0].endsWith('/api/resume') ? h.hold.then(() => ok({ runId: 'r2' })) : null) });
      hello(ctx, [liveRun({ status: 'paused' })]);
      await ctx.settle(6);
      ctx.go('running/r1');
      await ctx.settle(8);
      click(ctx, ctx.window.document.querySelector('#run-detail .rd-pause'));
      await ctx.settle();
      ctx.go('chat');
      await ctx.settle();
      h.release();
      await ctx.settle(10);
      assert.equal(hashOf(ctx), '#chat');
    } },
    { name: 'a chat card resume that lands after the person left Chat never hops to the run page', run: async () => {
      const h = held();
      const ctx = await bootChat({ arms: (url) => (url.split('?')[0].endsWith('/api/resume') ? h.hold.then(() => ok({ runId: 'r9' })) : null) });
      hello(ctx, [liveRun({ status: 'paused' })]);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle();
      const btn = ctx.window.document.createElement('button');
      ctx.window.document.body.appendChild(btn);
      const done = ctx.window.__np.chatRunControls.resume({ runId: 'r1', pipelineId: 'p1' }, btn);
      ctx.go('runs');
      await ctx.settle(4);
      h.release();
      await done;
      await ctx.settle(6);
      assert.equal(hashOf(ctx), '#runs');
    } },
    { name: 'a resume from the chat run card (navigate:false) never hops: Chat stays, and no run page opens', run: async () => {
      const ctx = await bootChat();
      hello(ctx, [liveRun({ status: 'paused' })]);
      await ctx.settle(6);
      ctx.go('chat');
      await ctx.settle();
      const btn = ctx.window.document.createElement('button');
      ctx.window.document.body.appendChild(btn);
      await ctx.window.__np.chatRunControls.resume({ runId: 'r1', pipelineId: 'p1' }, btn);
      await ctx.settle(8);
      assert.equal(hashOf(ctx), '#chat');
      assert.equal(ctx.window.document.querySelector('#run-detail .rd'), null);
    } },
    { name: 'Runs page: Resume on the live screen lands on running/<new>', run: async () => {
      const ctx = await bootChat();
      hello(ctx, [liveRun({ status: 'paused' })]);
      await ctx.settle(6);
      ctx.go('running/r1');
      await ctx.settle(8);
      const toggle = ctx.window.document.querySelector('#run-detail .rd .rd-pause');
      assert.equal(toggle.dataset.action, 'resume');
      click(ctx, toggle);
      await ctx.settle(8);
      ctx.window.dispatchEvent(new ctx.window.Event('hashchange'));
      await ctx.settle(6);
      assert.equal(hashOf(ctx), '#running/r2');
    } },
    { name: '"Resume with another model…" on the Overview reads the page\'s Resume toggle: while it is busy, nothing starts', run: async () => {
      const ctx = await bootChat();
      hello(ctx, [liveRun({ status: 'paused', pauseReason: 'usage_limit' })]);
      await ctx.settle();
      ctx.go('running/r1/details/overview');
      await ctx.settle(8);
      const screen = ctx.window.document.querySelector('#run-detail .rd');
      const offer = screen.querySelector('.rd-ov-model');
      assert.ok(offer, 'a usage-limit pause offers another model');
      screen.querySelector('.rd-pause').disabled = true;   // a resume already in flight (C16)
      const configCalls = () => ctx.calls.filter((c) => c.url.split('?')[0].endsWith('/api/config')).length;
      const before = configCalls();
      click(ctx, offer);
      await ctx.settle();
      assert.equal(configCalls(), before, 'no model picker: the in-flight resume owns the run');
    } },
    { name: 'an archived run\'s saved page keeps its Archived feed across a pipelines-changed (refetched, not dropped)', run: async () => {
      const ARCH = { ...DETAIL, state: { ...DETAIL.state, archivedAt: '2026-08-18T00:00:00Z' } };
      let archivedFetches = 0;
      const arms = (url) => {
        if (url.startsWith('/api/history?archived=1')) { archivedFetches += 1; return ok({ pipelines: [{ ...ROW, archivedAt: '2026-08-18T00:00:00Z' }] }); }
        return null;
      };
      const ctx = await bootChat({ rows: [], detail: ARCH, arms });
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`history/${KEY}/${ROW.id}`);
      await ctx.settle(8);
      assert.ok(ctx.window.document.querySelector('#hist-detail .hd'));
      assert.equal(archivedFetches, 1, 'the archived detail pulled its feed (loadHistDetailScreen)');
      ctx.dispatch({ type: 'pipelines-changed' });
      await ctx.settle(8);
      assert.equal(archivedFetches, 2, 'the open page refetches the Archived feed instead of dropping it');
    } },
    { name: 'a finished run\'s card beside the chat is folded to its top row; opened by its name, it offers Create PR once the first History load names a PR host (no frame comes for it)', run: async () => {
      // Kept code of the removed panel tests (ui-chat-run-controls-history-load): app.js pokes the run store with no run
      // when History loads, and the column repaints its cards then.
      // A finished run's group is folded until the person opens it (C11), and a folded card is now its top row alone (it
      // kept its result's action before the square card): the card offers its action once the run's name is pressed.
      const h = held();
      const PID = 'beef00aa';
      const FOLLOW = { key: `run:${PID}`, kind: 'run', run: PID, liveId: null, sequence: null, title: 'Done run', project: 'p',
        origin: 'track', cardId: null, ended: true, at: '2026-12-05T11:00:00.000Z' };
      const FOLD_URL = `/api/ask/threads/${TID}/widgets/groups/run:${PID}`;   // the group's key keeps its colon
      const arms = (href, opts) => {
        const path = href.split('?')[0];
        if (path === '/api/history') return h.hold.then(() => ok({ pipelines: [], live: [], ghAvailable: true }));
        if (path === `/api/ask/threads/${TID}/widgets`) return ok({ rev: 1, widgets: [], folded: [], hidden: [], holds: {} });
        if (path === FOLD_URL && (opts.method || 'GET').toUpperCase() === 'POST') return ok({ ok: true });
        if (path === `/api/ask/threads/${TID}/follows`) return ok({ follows: [FOLLOW] });
        if (path === `/api/ask/runs/${PID}`) {
          return ok({ state: { id: PID, title: 'Done run', projectDir: '/tmp/p', projectKey: 'proj-00000001', status: 'done' }, live: null,
            extras: { results: { filesChanged: 1, additions: 2, deletions: 0, checks: 0, topFiles: [] }, artifacts: [], moreArtifacts: false, pr: null } });
        }
        if (path.endsWith(`/api/ask/threads/${TID}`) && (opts.method || 'GET').toUpperCase() === 'GET') {
          // A chat with a message: the panel shows the thread (an empty one is the home, with no widgets column).
          return ok({ ...THREAD, messages: [{ id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'run it', blocks: [], status: null, createdAt: 't' }] });
        }
        return null;
      };
      const ctx = await bootChat({ arms });
      const page = pageOf(ctx);
      Object.defineProperty(page, 'clientWidth', { get: () => 1216, configurable: true });   // jsdom lays nothing out
      hello(ctx, []);   // the first connect loads History in the background (held here)
      await ctx.settle(6);
      ctx.go(`chat/${TID}`);
      await ctx.settle(10);
      const card = runCard(page, PID);
      assert.ok(card, 'the finished run\'s card');
      assert.equal(card.dataset.folded, 'true', 'a finished run is folded until the person opens it');
      assert.deepEqual(shownActs(page, PID), [], 'folded: the top row alone, no action');
      assert.equal(card.querySelector('.chat-run-short').textContent, 'Ready', 'the row says how it ended');
      // The run's name is the fold: a press opens the card and stores the choice.
      const fold = card.querySelector('.chat-run-top .chat-run-fold');
      assert.equal(fold.getAttribute('aria-label'), 'Unfold Done run');
      click(ctx, fold);
      await ctx.settle(6);
      const posts = ctx.calls.filter((c) => c.url.split('?')[0] === FOLD_URL);
      assert.deepEqual(posts.map((c) => [c.opts.method, JSON.parse(c.opts.body)]), [['POST', { folded: false }]]);
      assert.equal(runCard(page, PID), card, 'the same card');
      assert.equal(card.hasAttribute('data-folded'), false);
      assert.equal(fold.getAttribute('aria-expanded'), 'true');
      assert.deepEqual(shownActs(page, PID), ['Open'], 'no PR host known yet: Open alone');
      h.release();
      await ctx.settle(10);
      // Create PR is Advanced, so Open stays beside it (the row ends in an action at every level).
      assert.deepEqual(shownActs(page, PID), ['Open', 'Create PR'], 'the History load named a PR host: no frame needed');
      assert.equal(card.querySelector('.chat-run-act-main').dataset.minLevel, 'advanced');
      assert.equal(card.querySelector('.chat-run-acts').dataset.act, 'create-pr');
      // The result's own row left with the square card.
      assert.equal(page.querySelector('.chat-run-result, .chat-run-result-act'), null);
    } },
    { name: 'Create PR on a finished run\'s card beside the chat opens Ship it over the chat (chatRunControls.openShipIt)', run: async () => {
      // A History row with `pr: null` (openShipItFor waits while it is undefined) and a PR host (histCanShip); ROW.id with
      // KEY, so the detail read is the boot's own. The person opened this finished run's group before (the stored choice,
      // `groupFold`): a folded card is its top row alone and shows no action.
      const PID = ROW.id;
      const FOLLOW = { key: `run:${PID}`, kind: 'run', run: PID, liveId: null, sequence: null, title: 'Done run', project: 'p',
        origin: 'track', cardId: null, ended: true, at: '2026-12-05T11:00:00.000Z' };
      const arms = (href, opts) => {
        const path = href.split('?')[0];
        if (path === '/api/history') return ok({ pipelines: [{ ...ROW, pr: null }], live: [], ghAvailable: true });
        if (path === `/api/ask/threads/${TID}/widgets`) {
          return ok({ rev: 1, widgets: [], folded: [], hidden: [], holds: {}, groupFold: { [`run:${PID}`]: 'open' } });
        }
        if (path === `/api/ask/threads/${TID}/follows`) return ok({ follows: [FOLLOW] });
        if (path === `/api/ask/runs/${PID}`) {
          return ok({ state: { id: PID, title: 'Done run', projectDir: ROW.projectDir, projectKey: KEY, status: 'done' }, live: null,
            extras: { results: { filesChanged: 1, additions: 2, deletions: 0, checks: 0, topFiles: [] }, artifacts: [], moreArtifacts: false, pr: null } });
        }
        if (path.endsWith(`/api/ask/threads/${TID}`) && (opts.method || 'GET').toUpperCase() === 'GET') {
          return ok({ ...THREAD, messages: [{ id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'run it', blocks: [], status: null, createdAt: 't' }] });
        }
        return null;
      };
      const ctx = await bootChat({ arms });
      const page = pageOf(ctx);
      Object.defineProperty(page, 'clientWidth', { get: () => 1216, configurable: true });   // jsdom lays nothing out
      hello(ctx, []);
      await ctx.settle(6);
      ctx.go(`chat/${TID}`);
      await ctx.settle(10);
      assert.equal(runCard(page, PID).hasAttribute('data-folded'), false, 'the stored choice keeps the finished run open');
      assert.deepEqual(shownActs(page, PID), ['Open', 'Create PR']);
      const act = () => runCard(page, PID).querySelector('button.chat-run-act-main');
      assert.equal(act().textContent, 'Create PR', 'the card\'s main action, at its foot');
      const modal = ctx.window.document.querySelector('#shipit-modal');
      assert.equal(modal.classList.contains('hidden'), true, 'precondition: Ship it is closed');
      click(ctx, act());
      await ctx.settle(12);
      assert.equal(modal.classList.contains('hidden'), false, 'Ship it opened over the chat');
      assert.equal(modal.dataset.pipelineId, PID);
    } },
  ]);
});
