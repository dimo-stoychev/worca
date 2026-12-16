// test/ui-chat-widgets-app.test.mjs — a chat's widgets in the real app (plan 02, 02-2a2 Δ6): app.js makes the column's
// host and passes it to the panel as `chatWidgets`. The jsdom column tests inject their deps, so only a boot sees the
// wiring line. ONE test() (one app.js boot per file, test/suite-guard.test.mjs); 02-2b and 02-3 add their real-app
// checks to it (02-3: Escape closes the widgets' sheet first, Δ2; 02-4 Δ3: a row bound to a run sequence opens its
// group page through openGroup). The column has no Labs flag (D18): it is always on. Chat flow C10-C12: the runs the
// chat follows are groups before the widgets; app.js hands its frames to the column's host and its run controls to it.
// A group has no head of its own (the square cards, 2026-12-09): its first child is the run's card, whose top row is the
// run's name and the group's fold, and whose actions are buttons at its foot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootChat, ok, fail, pageOf, hello, liveRun, esc, click } from './helpers/chat-panel-boot.mjs';
import { moment } from './helpers/run-line-fixtures.mjs';

const TID = 'ask_0000c0de';
const chatRow = { id: TID, title: 'Widgets', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} };
const said = { id: 'askm_u0000001', threadId: TID, seq: 1, role: 'user', text: 'show the plans', blocks: [], status: null, createdAt: 't' };
const ATT = 'att_0000a001';
const ATT_ROW = { id: ATT, name: 'notes.md', bytes: 12, kind: 'markdown', mime: 'text/markdown' };
const PLANS = { id: 'plans', title: 'Plans', rows: [{ label: 'p1t1-plan.md', state: 'done', open: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } }] };
const SEQ = 'seq_5b7c9d1e0f12';
const SEQ_VIEW = { id: SEQ, title: 'Build all in a row', state: 'working', pr: null, stop: null, canceledAt: null, endedAt: null,
  dependsOn: [], attempts: {}, members: [{ title: 'Roles and permissions', state: 'working', run: null }, { title: 'Invites', state: 'waiting', run: null }] };

test('app: a chat\'s stored widget shows in the column beside the conversation', async () => {
  let stored = { rev: 1, widgets: [PLANS], folded: [], hidden: [], holds: {} };
  let hideFails = false;
  let followed = [];
  // Chat widgets fixes: a run the tab does not hold, read over REST, and the files it wrote.
  const PID2 = 'd4e5f6a7';
  const PID2_FILES = [
    { kind: 'plan', stepKey: 'x:n_plan:1:p1t1', nodeId: 'n_plan', cycle: 1, relPath: 'p1t1-plan.md', bytes: 10, createdAt: 1 },
    { kind: 'plan', stepKey: 'x:n_plan:1:p1t2', nodeId: 'n_plan', cycle: 1, relPath: 'p1t2-plan.md', bytes: 10, createdAt: 2 },
  ];
  const arms = (href, opts = {}) => {
    const path = href.split('?')[0];
    if (path === `/api/ask/runs/${PID2}`) {
      return ok({ state: { id: PID2, title: 'Fix the login', projectKey: 'app-0001', target: 'project', ...moment(7) }, live: null, extras: null });
    }
    if (path === `/api/runs/${PID2}/artifacts`) return ok({ artifacts: PID2_FILES, truncated: false });
    if (path === `/api/ask/threads/${TID}/follows`) return ok({ follows: followed });
    if (opts.method === 'POST' && path.startsWith(`/api/ask/threads/${TID}/widgets/`)) return hideFails ? fail(500, { error: 'disk full' }) : ok({ ok: true });
    if (path === `/api/ask/threads/${TID}/widgets`) return ok(stored);
    if (path === `/api/ask/threads/${TID}`) return ok({ thread: chatRow, messages: [said], attachments: [ATT_ROW], runLinks: [], inFlight: null });
    if (path === `/api/run-sequences/${SEQ}`) return ok(SEQ_VIEW);
    return null;
  };
  const ctx = await bootChat({ arms });
  const page = pageOf(ctx);
  assert.ok(page, 'the Chat page is built at boot');
  Object.defineProperty(page, 'clientWidth', { get: () => 1216, configurable: true });   // jsdom lays nothing out
  ctx.go(`chat/${TID}`);
  await ctx.settle(10);
  assert.ok(ctx.calls.some((c) => c.url.split('?')[0] === `/api/ask/threads/${TID}/widgets`), 'the column asks for the chat\'s widgets');
  const aside = page.querySelector(':scope > aside.chat-widgets');
  const card = aside.querySelector(':scope > section.chat-widget[data-widget="plans"]');
  assert.ok(card, 'the card is in aside.chat-widgets');
  assert.equal(card.getAttribute('aria-label'), 'Plans');
  assert.equal(page.dataset.widgets, 'column');

  // The signal reaches the column through app.js's ask-* fan-out: it reads the column again.
  stored = { ...stored, rev: 2, widgets: [PLANS, { id: 'notes', title: 'Notes', rows: [{ label: 'One' }] }] };
  ctx.dispatch({ type: 'ask-widgets', threadId: TID, rev: 2 });
  await ctx.settle(6);
  assert.deepEqual([...aside.querySelectorAll(':scope > section.chat-widget')].map((s) => s.dataset.widget), ['plans', 'notes']);

  // 02-2b Δ1: a bound run row reads app.js's run store (`runStore: askRunStore`) and moves on its poke, with no
  // widget request and no run request.
  const PID = 'c3d4e5f6';
  hello(ctx, [liveRun({ runId: 'r7', pipelineId: PID, title: 'Build it' })]);
  stored = { ...stored, rev: 3, widgets: [PLANS, { id: 'build', title: 'Build', rows: [{ label: 'Build', bind: { run: PID } }] }] };
  ctx.dispatch({ type: 'ask-widgets', threadId: TID, rev: 3 });
  await ctx.settle(6);
  const word = () => aside.querySelector(':scope > section.chat-widget[data-widget="build"] .chat-widget-word')?.textContent;
  assert.equal(word(), 'Working', 'the held run\'s word');
  const asked = ctx.calls.length;
  ctx.dispatch({ type: 'done', runId: 'r7', status: 'stopped' });
  await ctx.settle(6);
  assert.equal(word(), 'Stopped', 'moved on the store\'s poke');
  const after = ctx.calls.slice(asked).map((c) => c.url.split('?')[0]);
  assert.deepEqual(after.filter((u) => u.startsWith(`/api/ask/threads/${TID}/widgets`) || u.startsWith('/api/ask/runs/')), [],
    'no widget request, no run request');

  // 02-3 Δ2: no room, the chip; its sheet open, Escape (pressed with the focus nowhere) closes the sheet, and stays on
  // the chat.
  hello(ctx, [liveRun({ runId: 'r7', pipelineId: PID, title: 'Build it' }), liveRun({ runId: 'r9', pipelineId: 'c3d4e5f9', title: 'Other' })]);
  Object.defineProperty(page, 'clientWidth', { get: () => 700, configurable: true });   // no room: the chip
  ctx.window.dispatchEvent(new ctx.window.Event('resize'));
  ctx.dispatch({ type: 'ask-widgets', threadId: TID, rev: 3 });
  await ctx.settle(8);
  assert.equal(page.dataset.widgets, 'chip', '700px: the chip');
  const chipOpen = page.querySelector('.ask-composer > .chat-widgets-chip > button.chat-widgets-chip-open');
  assert.ok(chipOpen, 'the chip above the message box');
  click(ctx, chipOpen);
  assert.equal(page.dataset.widgetsSheet, 'open', 'the sheet opens');
  ctx.window.document.activeElement?.blur?.();
  const first = esc(ctx, ctx.window.document.body);
  assert.equal(first.defaultPrevented, true);
  assert.equal(page.dataset.widgetsSheet, undefined, 'Escape closes the sheet');
  assert.equal(ctx.window.location.hash, `#chat/${TID}`, 'and stays on the chat');
  // One real-app row per wiring line of app.js's createChatWidgets({ … }).
  const doc = ctx.window.document;
  const urls = (from) => ctx.calls.slice(from).map((c) => c.url);
  const widgetGets = () => ctx.calls.filter((c) => c.url.split('?')[0] === `/api/ask/threads/${TID}/widgets` && !(c.opts && c.opts.method)).length;
  const cardOf = (id) => aside.querySelector(`:scope > section.chat-widget[data-widget="${id}"]`);
  const closeViewer = async () => { const x = doc.querySelector('.viewer-modal.apv .apv-close'); if (x) click(ctx, x); await ctx.settle(2); };
  Object.defineProperty(page, 'clientWidth', { get: () => 1216, configurable: true });
  const FILES = { id: 'att', title: 'Files', rows: [{ label: 'notes.md', open: { attachment: ATT } }] };
  stored = { ...stored, rev: 4, widgets: [PLANS, stored.widgets[1], FILES] };
  ctx.dispatch({ type: 'ask-widgets', threadId: TID, rev: 4 });
  await ctx.settle(6);
  assert.equal(page.dataset.widgets, 'column', 'room again: the column');

  // openFile → chatDeps.openArtifact → the artifact popup reads the file over the run's artifact route.
  let from = ctx.calls.length;
  click(ctx, cardOf('plans').querySelector('button.chat-widget-row'));
  await ctx.settle(6);
  assert.ok(urls(from).includes('/api/runs/3f9a1c2e/artifact?rel=p1t1-plan.md'), 'openFile: ' + JSON.stringify(urls(from)));
  assert.ok(doc.querySelector('.viewer-modal.apv'), 'the artifact popup opened');
  await closeViewer();
  assert.equal(doc.querySelector('.viewer-modal.apv'), null, 'popup closed');

  // openAttachment → chatDeps.openFiles: kind markdown → previewKind markdown → the ?as=text read.
  from = ctx.calls.length;
  click(ctx, cardOf('att').querySelector('button.chat-widget-row'));
  await ctx.settle(6);
  assert.ok(urls(from).includes(`/api/ask/threads/${TID}/attachments/${ATT}?as=text`), 'openAttachment: ' + JSON.stringify(urls(from)));
  const v = doc.querySelector('.viewer-modal.apv');
  assert.ok(v && !v.classList.contains('is-info'), 'a preview, not the no-preview info');
  await closeViewer();

  // openRun → chatDeps.openRun: the run's own page on the Runs page (C14), then back to the chat.
  click(ctx, cardOf('build').querySelector('button.chat-widget-row'));
  assert.equal(ctx.window.location.hash, '#running/r7', 'openRun');
  await ctx.settle(8);
  assert.ok(doc.querySelector('#run-detail > .rd'), 'the run page shows the run');
  ctx.go(`chat/${TID}`);
  await ctx.settle(10);

  // storage → localStorage['worca-cc.chat.widgets']
  const toggle = page.querySelector('button.chat-widgets-toggle');
  assert.ok(toggle && !toggle.hidden, 'the head toggle shows: ' + page.dataset.widgets);
  click(ctx, toggle);
  assert.deepEqual(JSON.parse(ctx.window.localStorage.getItem('worca-cc.chat.widgets')), { v: 1, closed: [TID] }, 'storage');
  assert.equal(page.dataset.widgets, 'chip');
  click(ctx, toggle);
  assert.deepEqual(JSON.parse(ctx.window.localStorage.getItem('worca-cc.chat.widgets')), { v: 1, closed: [] });
  assert.equal(page.dataset.widgets, 'column');

  // notify → feedback.mjs's toast
  hideFails = true;
  doc.getElementById('toasts').replaceChildren();
  click(ctx, cardOf('att').querySelector('button.chat-widget-hide'));
  await ctx.settle(6);
  const toasts = [...doc.querySelectorAll('#toasts > .toast')];
  assert.equal(toasts.length, 1, 'one toast');
  assert.ok(toasts[0].classList.contains('err'));
  assert.equal(toasts[0].querySelector('.tt').textContent, 'Could not hide the widget.');
  assert.equal(toasts[0].querySelector('.td').textContent, 'disk full');
  assert.equal(toasts[0].dataset.subject, `chat:${TID}`);
  assert.ok(cardOf('att'), 'the card came back');
  hideFails = false;

  // A reconnect re-syncs the chat (onHello → loadThread → widgets.reload()): the column reads its widgets again, with no
  // flag to ask (D18), and the cards stay.
  const gets = widgetGets();
  ctx.dispatch({ type: 'hello', runs: [liveRun({ runId: 'r7', pipelineId: PID, title: 'Build it' })], ask: [] });
  await ctx.settle(10);
  assert.ok(widgetGets() > gets, 'a reconnect reads the column again');
  assert.ok(cardOf('plans'), 'the cards stay');

  // 02-4 Δ3: openGroup → the run sequence's group page. The row is bound to the sequence, read over its own route.
  stored = { ...stored, rev: 5, widgets: [...stored.widgets, { id: 'build-all', title: 'Build', rows: [{ label: 'Build all in a row', bind: { group: SEQ } }] }] };
  ctx.dispatch({ type: 'ask-widgets', threadId: TID, rev: 5 });
  await ctx.settle(8);
  assert.ok(ctx.calls.some((c) => c.url.split('?')[0] === `/api/run-sequences/${SEQ}`), 'the sequence is read');
  // A groups load pokes the run store (app.js loadRunGroups → pokeAskRuns(null, 'run-groups')): with no follow yet, that
  // poke alone makes the sequence-bound row read its sequence again.
  const seqGets = () => ctx.calls.filter((c) => c.url.split('?')[0] === `/api/run-sequences/${SEQ}`).length;
  const seqReads = seqGets();
  ctx.dispatch({ type: 'run-groups-changed' });
  await new Promise((r) => setTimeout(r, 450));
  await ctx.settle(8);
  assert.equal(seqGets(), seqReads + 1, 'the groups load: the sequence-bound row reads its sequence again');
  const seqRow = cardOf('build-all').querySelector('button.chat-widget-row');
  assert.ok(seqRow, 'the sequence row opens something');
  assert.equal(seqRow.getAttribute('aria-label'), 'Open Build all in a row');
  assert.equal(seqRow.querySelector('.chat-widget-word').textContent, '0 of 2');
  click(ctx, seqRow);
  assert.equal(ctx.window.location.hash, `#group/${SEQ}`, 'openGroup');

  // Chat flow C10-C12. A run of this chat moves (app.js's ask-* fan-out → chatWidgetsHost.onFrame): 400 ms later the
  // follows are read again, and the followed run is a group before the widgets, its card from the run store.
  ctx.go(`chat/${TID}`);
  await ctx.settle(10);
  const FOLLOW = { key: `run:${PID}`, kind: 'run', run: PID, liveId: 'r7', sequence: null, title: 'Build it', project: 'worca',
    origin: 'track', cardId: null, ended: false, at: '2026-12-05T11:00:00.000Z' };
  const followGets = () => ctx.calls.filter((c) => c.url.split('?')[0] === `/api/ask/threads/${TID}/follows`).length;
  const wait400 = async () => { await new Promise((r) => setTimeout(r, 450)); await ctx.settle(8); };
  hello(ctx, [liveRun({ runId: 'r7', pipelineId: PID, title: 'Build it', status: 'paused' })]);
  followed = [FOLLOW];
  let reads = followGets();
  ctx.dispatch({ type: 'ask-run-status', threadId: TID, runId: 'r7', pipelineId: PID, status: 'paused' });
  await wait400();
  assert.equal(followGets(), reads + 1, 'ask-run-status: the follows are read again');
  const group = aside.querySelector(`:scope > .chat-run-group[data-key="run:${PID}"]`);
  assert.ok(group, 'the followed run is a group in the column');
  assert.equal(aside.firstElementChild, group, 'before the widgets');
  assert.equal(group.getAttribute('aria-label'), 'Build it', 'named by its title alone, though the follow names its project');
  // The group has no head of its own: its first child is the run's card, which carries the run's name.
  const runCard = group.firstElementChild;
  assert.ok(runCard.matches('section.chat-run-card'), 'the run\'s card first: ' + runCard.className);
  assert.equal(group.querySelector('.chat-run-group-head, .chat-run-group-fold'), null, 'no head, no fold button of the group\'s own');
  assert.equal(runCard.querySelector('h3.chat-run-title .chat-run-name').textContent, 'Build it');
  assert.equal(runCard.hasAttribute('data-empty'), false, 'its facts are the run store\'s');
  // controls → chatRunControls: Resume resumes in place (POST /api/resume), it opens nothing. The action is a button at
  // the card's foot.
  const resume = runCard.querySelector('.chat-run-foot > .chat-run-acts > button.chat-run-act-main');
  assert.equal(resume && !resume.hidden && resume.textContent, 'Resume');
  from = ctx.calls.length;
  click(ctx, resume);
  await ctx.settle(6);
  assert.ok(urls(from).includes('/api/resume'), 'controls: ' + JSON.stringify(urls(from)));
  assert.equal(ctx.window.location.hash, `#chat/${TID}`, 'resumed in place');
  // The group folds by its card's top row, the run's name: the choice is posted, and the card is one row.
  const runFold = runCard.querySelector('h3.chat-run-title > button.chat-run-fold');
  assert.equal(runFold.getAttribute('aria-expanded'), 'true');
  from = ctx.calls.length;
  click(ctx, runFold);
  await ctx.settle(6);
  assert.ok(ctx.calls.slice(from).some((c) => c.opts.method === 'POST' && c.url.split('?')[0] === `/api/ask/threads/${TID}/widgets/groups/run:${PID}`),
    'the fold is posted: ' + JSON.stringify(urls(from)));
  assert.equal(group.dataset.folded, 'true');
  assert.equal(runFold.getAttribute('aria-expanded'), 'false');
  assert.equal(runCard.querySelector('.chat-run-foot').hidden, true, 'folded: one row');
  click(ctx, runFold);
  await ctx.settle(6);
  assert.equal(group.dataset.folded, 'false', 'and opens again');
  assert.equal(group.firstElementChild, runCard, 'the same card');
  // run-groups-changed (handled before the ask-* fan-out) reads the follows again while the chat follows a run of a
  // sequence (its next run is a new follow). A sequence's run is a group of its own, as any run.
  followed = [FOLLOW, { ...FOLLOW, key: `seq:${SEQ}:1`, run: null, liveId: null, sequence: SEQ, origin: 'sequence', cardId: null,
    title: 'Roles and permissions' }];
  ctx.dispatch({ type: 'ask-run-status', threadId: TID, runId: 'r7', pipelineId: PID, status: 'running' });
  await wait400();
  assert.ok(aside.querySelector(`:scope > .chat-run-group[data-key="seq:${SEQ}:1"]`), "the sequence's run is followed, as its own group");
  reads = followGets();
  ctx.dispatch({ type: 'run-groups-changed' });
  await wait400();
  assert.equal(followGets(), reads + 1, 'run-groups-changed: the follows are read again');

  // Chat widgets fixes C2: app.js hands `run-pr-changed`, `pr-watch-changed` and `pipelines-changed` to the column, and a
  // followed run's card reads its run again on each (C3). The run is one the tab does not hold: its card is the REST read.
  const FOLLOW2 = { key: `run:${PID2}`, kind: 'run', run: PID2, liveId: null, sequence: null, title: 'Fix the login', project: 'worca',
    origin: 'track', cardId: null, ended: true, at: '2026-12-05T11:00:00.000Z' };
  followed = [FOLLOW, FOLLOW2];
  ctx.dispatch({ type: 'ask-run-status', threadId: TID, runId: 'r7', pipelineId: PID, status: 'running' });
  await wait400();
  const group2 = aside.querySelector(`:scope > .chat-run-group[data-key="run:${PID2}"]`);
  assert.ok(group2, 'the ended run is a group');
  const runReads = () => ctx.calls.filter((c) => c.url.split('?')[0] === `/api/ask/runs/${PID2}`).length;
  assert.ok(runReads() >= 1, 'its card is read over REST');
  for (const frame of [{ type: 'run-pr-changed', pipelineId: PID2 }, { type: 'pr-watch-changed', pipelineId: PID2, fixing: false },
    { type: 'pipelines-changed', settledRunId: PID2 }]) {
    const n = runReads();
    ctx.dispatch(frame);
    await ctx.settle(8);
    assert.equal(runReads(), n + 1, `${frame.type}: the run's card reads its run again`);
  }

  // Chat widgets fixes C8: a press on the card's file hands the viewer the files the card counted (app.js's `openFile`
  // and `chatDeps.openArtifact` pass the list on): the popup steps to the run's other file.
  const card2 = group2.firstElementChild;
  if (group2.dataset.folded === 'true') { click(ctx, card2.querySelector('h3.chat-run-title > button.chat-run-fold')); await ctx.settle(6); }
  const fileBtn = card2.querySelector('.chat-run-foot > button.chat-run-file');
  assert.ok(fileBtn && !fileBtn.hidden, 'the card shows its file');
  assert.equal(fileBtn.querySelector('.chat-run-file-name').textContent, 'p1t2-plan.md', 'the newest file worth reading');
  from = ctx.calls.length;
  click(ctx, fileBtn);
  await ctx.settle(6);
  assert.ok(urls(from).includes(`/api/runs/${PID2}/artifact?rel=p1t2-plan.md`), 'openFile: ' + JSON.stringify(urls(from)));
  const apv = doc.querySelector('.viewer-modal.apv');
  const prev = apv.querySelector('.apv-prev');
  assert.equal(prev.hidden, false, 'the popup has the card\'s list: it can step');
  from = ctx.calls.length;
  click(ctx, prev);
  await ctx.settle(6);
  assert.ok(urls(from).includes(`/api/runs/${PID2}/artifact?rel=p1t1-plan.md`), 'the other file: ' + JSON.stringify(urls(from)));
  await closeViewer();
});
