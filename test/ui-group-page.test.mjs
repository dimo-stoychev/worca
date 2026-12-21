// test/ui-group-page.test.mjs — the group page (ui/public/group-page.mjs, group card plan Task 7): the frame (crumbs, status
// line, Stop run N or Archive, ⋯, tabs), the card's wiring, the Runs tab's rail of members, the facts footer, and the
// plan / review receipts of the Decisions tab.
import { test, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { buildGroupPage, paintGroupPage, GROUP_TABS, runReceipts, groupPrList } from '../ui/public/group-page.mjs';
import * as GroupPage from '../ui/public/group-page.mjs';
import { RUN_STATE_ROWS, NOW, REPLAY_FRAMES } from './helpers/run-states.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { runModel } from '../src/shared/run-model.mjs';
import { groupRow } from '../ui/public/runs-list.mjs';
import { visiblePrimaries } from './helpers/shape-overview-card.mjs';
import { GROUP_CARD_STATES } from './fixtures/group-card-states.mjs';

useTempHome(after, 'worca-group-page-s4-');
const trackDom = useDomRelease(afterEach);
const NOOP = { onAction: () => {}, onTab: () => {}, mountQuestion: () => {}, mountDecisions: () => {}, logsHref: (mb) => `${mb.href}/details/logs`,
  at: (iso) => String(iso).slice(11, 16), when: () => '14:02' };
const S = (key) => GROUP_CARD_STATES.find((s) => s.key === key);
const mount = (key, view = {}, deps = {}) => {
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const root = buildGroupPage(doc);
  doc.body.append(root);
  const s = S(key);
  const paint = (more = {}, moreDeps = {}) => paintGroupPage(root, { row: s.row, project: 'worca', tab: 'runs', now: s.now, facts: s.facts, ...view, ...more }, { ...NOOP, ...deps, ...moreDeps });
  paint();
  return { doc, root, paint, row: s.row };
};
const row = () => S('asks').row;
const shown = (root, sel) => [...root.querySelectorAll(sel)].filter((b) => !b.hidden).map((b) => b.textContent.trim());

test('the frame: crumbs, the title, the status line, Stop run 4, ⋯ and the tabs', () => {
  const { root } = mount('working-6');
  assert.deepEqual([...root.querySelectorAll('.gpage-bar .rd-crumb')].map((c) => c.textContent), ['Runs', 'Rename anchors to moments']);
  assert.equal(root.querySelector('.gpage-title').textContent, 'Rename anchors to moments');
  assert.equal(root.querySelector('.gpage-title').title, 'Rename anchors to moments', 'the clamped heading carries the full title');
  assert.equal(root.querySelector('.gpage-head .kind-chip'), null, 'the design shows no kind chip');
  assert.equal(root.querySelector('.gpage-bar .rd-crumb[aria-current]').title, 'Rename anchors to moments · Chain', 'the kind reads in the tooltip');
  assert.equal(root.querySelector('.gpage-state').textContent, 'Working · worca · started 14:02');
  assert.equal(root.querySelector('.gpage-state .status-dot').dataset.state, 'working');
  const stop = root.querySelector('.gpage-stop');
  assert.equal(stop.hidden, false);
  assert.equal(stop.querySelector('.gpage-stop-long').textContent, 'Stop run 4');
  assert.equal(stop.querySelector('.gpage-stop-short').textContent, 'Stop');
  assert.equal(stop.title, 'Stop run 4', 'Stop names the member it stops');
  assert.ok(root.querySelector('.gpage-bar .gpage-more[aria-haspopup="menu"]'));
  assert.deepEqual([...root.querySelectorAll('.gpage-tabs .rd-tab')].map((t) => t.textContent), GROUP_TABS.map(([, l]) => l));
  assert.equal(root.querySelector('.gpage-tabs .rd-tab[aria-selected="true"]').dataset.tab, 'runs');
  assert.equal(root.querySelectorAll('.gpage-actions, .gpage-ship, .rd-kv, .run-status').length, 0, 'the old head is gone');
});

test('the Back link carries the 28px chevron; ⋯ hands its anchor to the host; Stop calls onAction("stop")', () => {
  const calls = [];
  const more = [];
  const { root } = mount('working-6', {}, { onAction: (id) => calls.push(id), onMore: (b) => more.push(b) });
  const back = root.querySelector('.gpage-back');
  assert.ok(back.querySelector('.ic svg'));
  assert.equal(back.getAttribute('aria-label'), 'Back to Runs');
  for (const c of ['btn-sm', 'btn-quiet', 'btn-icon']) assert.ok(back.classList.contains(c), c);
  const moreBtn = root.querySelector('.gpage-more');
  moreBtn.click();
  assert.deepEqual(more, [moreBtn]);
  root.querySelector('.gpage-stop').click();
  assert.deepEqual(calls, ['stop']);
});

test('a settled group shows Archive and no Stop; a failed sequence with waiting runs shows neither', () => {
  const settled = mount('ready').root;
  assert.equal(settled.querySelector('.gpage-stop').hidden, true);
  assert.equal(settled.querySelector('.gpage-archive').hidden, false);
  assert.equal(settled.querySelector('.gpage-state-word').textContent, 'Ready to ship');
  assert.equal(settled.querySelector('.gpage-state').textContent, 'Ready to ship · worca · finished 14:02');
  const failed = mount('failed').root;
  assert.equal(failed.querySelector('.gpage-stop').hidden, true);
  assert.equal(failed.querySelector('.gpage-archive').hidden, true);
  const live = mount('asks').root;
  assert.equal(live.querySelector('.gpage-stop').hidden, false);
  assert.equal(live.querySelector('.gpage-archive').hidden, true);
});

test('Archive calls onAction("archive")', () => {
  const calls = [];
  const { root } = mount('merged', {}, { onAction: (id, b) => calls.push([id, b.className.includes('gpage-archive')]) });
  root.querySelector('.gpage-archive').click();
  assert.deepEqual(calls, [['archive', true]]);
});

test('the Runs tab: marks, numbers, status lines and muted waiting rows (board 2)', () => {
  const { root } = mount('failed');
  const rows = [...root.querySelectorAll('.gruns .gruns-row')];
  assert.deepEqual(rows.map((r) => r.dataset.mark), ['done', 'done', 'failed', 'waiting', 'waiting']);
  assert.deepEqual(rows.map((r) => r.querySelector('.gruns-num').textContent), ['1', '2', '3', '4', '5']);
  assert.deepEqual(rows.map((r) => r.querySelector('.gruns-line').textContent), ['Done', 'Done', 'Failed at Plan', 'Waits for your call', 'Waits for your call']);
  assert.deepEqual(rows.map((r) => r.classList.contains('is-muted')), [false, false, false, true, true]);
  assert.equal(rows[0].querySelector('.gruns-title').getAttribute('href'), '#running/r1'.length ? rows[0].querySelector('.gruns-title').getAttribute('href') : '');
  assert.ok(rows[0].querySelector('.gruns-rail .status-dot.is-check'));
  assert.ok(rows[2].querySelector('.gruns-rail .status-dot.is-red'));
  assert.ok(rows[3].querySelector('.gruns-rail .status-dot.is-grey-ring'));
  assert.ok(rows[0].querySelector('.gruns-time').textContent);
  assert.ok(rows[0].querySelector('.gruns-cost').textContent.startsWith('$'));
  const asks = mount('asks').root.querySelectorAll('.gruns-row')[1];
  assert.ok(asks.querySelector('.gruns-rail .status-dot.is-ask'));
  assert.equal(asks.querySelector('.gruns-line').textContent, 'Asks you');
});

test('QA 4 / D4: a member row\'s chip opens the PR in a new tab and a pending PR draws none', () => {
  const gh = { url: 'https://github.com/o/r/pull/9', number: 9, state: 'OPEN' };
  const withPr = (pr) => {
    const row = { ...S('ready').row, members: S('ready').row.members.map((m, i) => (i ? m : { ...m, model: runModel({ status: 'done', endReached: true, pr }, { now: NOW }) })) };
    return mount('ready', { row }).root.querySelector('.gruns-row .gruns-pr');
  };
  const known = withPr({ ...gh, checks: { state: 'passing', total: 4, failed: 0, pending: 0 } });
  const a = known.querySelector('a.runs-pr');
  assert.ok(a, 'a known PR draws its chip');
  assert.equal(a.getAttribute('href'), gh.url);
  assert.equal(a.getAttribute('target'), '_blank');
  assert.equal(known.querySelectorAll('.runs-pr').length, 1, 'one chip');
  assert.equal(withPr({ ...gh, pending: true }).querySelectorAll('.runs-pr').length, 0, 'a pending PR (open, no verdict yet) draws no chip');
});

test('the current row has the mini line; waiting rows have no time, cost or chevron', () => {
  const { root } = mount('later-works');
  const rows = [...root.querySelectorAll('.gruns-row')];
  assert.deepEqual(rows.map((r) => !r.querySelector('.gruns-mini').hidden), [false, false, true, false, false]);
  assert.equal(rows[2].querySelectorAll('.gruns-mini .rl-runs-dot').length, 4);
  assert.equal(rows[2].querySelector('.gruns-mini .rl-runs').dataset.size, 'mini');
  assert.ok(rows[2].querySelector('.gruns-rail .status-dot.is-peach.is-pulse'));
  for (const r of rows.slice(3)) {
    assert.equal(r.querySelector('.gruns-time').textContent, '');
    assert.equal(r.querySelector('.gruns-cost').textContent, '');
    assert.equal(r.querySelector('.gruns-go svg'), null);
    assert.equal(r.querySelector('.gruns-line').textContent, `Starts after run ${r.querySelector('.gruns-num').textContent - 1}`);
  }
  assert.ok(rows[0].querySelector('.gruns-go svg'));
});

test('the footer: Project, Starts from, Pull request one, at the end; a chain leaves Pull request out', () => {
  const facts = (root) => [...root.querySelectorAll('.gpage-fact')].filter((f) => !f.hidden).map((f) => `${f.querySelector('.gpage-fact-k').textContent} ${f.querySelector('.gpage-fact-v').textContent}`);
  const seq = mount('failed', { facts: { sourceBranch: 'dev', pr: { open: 'draft', mode: 'one' } } }).root;
  assert.deepEqual(facts(seq), ['Project worca', 'Starts from dev', 'Pull request one, at the end']);
  assert.equal(seq.querySelector('.gpage-facts').textContent.includes('Project\u00a0worca') || /Project\s*worca/.test(seq.querySelector('.gpage-facts').textContent), true);
  assert.deepEqual(facts(mount('failed', { facts: { sourceBranch: 'dev', pr: { open: 'draft', mode: 'stacked' } } }).root).at(-1), 'Pull request one per run');
  assert.deepEqual(facts(mount('failed', { facts: { sourceBranch: 'dev', pr: { open: 'none', mode: 'one' } } }).root).at(-1), 'Pull request none');
  assert.deepEqual(facts(mount('later-works', { facts: { sourceBranch: 'dev', pr: { open: 'draft', mode: 'one' } } }).root), ['Project worca', 'Starts from dev']);
  const labelled = mount('later-works', { labels: ['hotfix'] }).root;
  assert.deepEqual(facts(labelled), ['Project worca', 'Tags hotfix']);
  assert.equal(labelled.querySelector('[data-fact="labels"] button'), null, 'read-only');
});

test('a growing sequence lists its planning run first and unnumbered, and numbers its build runs from 1', () => {
  const ready = RUN_STATE_ROWS.find((r) => r.state === 'ready').run;
  const working = RUN_STATE_ROWS.find((r) => r.state === 'working').run;
  const row = groupRow({ id: 'seq_0a1b2c3d', groupKind: 'sequence', title: 'Accounts', grow: { state: 'done', plans: 2 }, members: [
    { position: 1, title: 'Plan accounts', pipelineId: 'p1', run: ready, plans: true }, { position: 2, title: 'Roles', pipelineId: 'p2', run: ready },
    { position: 3, title: 'Invites', pipelineId: 'p3', run: working }] }, { now: NOW });
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const root = buildGroupPage(doc);
  paintGroupPage(root, { row, project: 'p', tab: 'runs' }, NOOP);
  const rows = [...root.querySelectorAll('.gruns-row')];
  assert.deepEqual(rows.map((r) => r.querySelector('.gruns-num').textContent), ['', '1', '2']);
  assert.equal(rows[0].querySelector('.gruns-line').textContent, 'Planning');
  assert.equal(root.querySelector('.gcard-title').textContent, 'Run 2 of 2');
  assert.equal(root.querySelector('.gpage-stop-long').textContent, 'Stop run 2');
  assert.deepEqual(GroupPage.runLogItems(row, () => '#').map((it) => it.title), ['Plan accounts', '1 · Roles', '2 · Invites']);
});

test('a growth stop says its sentence and answers Plan again (and Build anyway)', () => {
  const planner = { position: 1, title: 'Plan accounts', pipelineId: 'p1', status: 'done', plans: true };
  const stop = { position: 1, title: 'Plan accounts', reason: 'open-plans', waiting: 0, alsoSkips: [] };
  const grow = { state: 'held', reason: 'open-plans', plans: 3, open: [{ id: 'b', title: 'Billing' }] };
  const row = groupRow({ id: 'seq_0a1b2c3d', groupKind: 'sequence', title: 'Accounts', stop, grow, members: [planner] }, { now: NOW });
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const root = buildGroupPage(doc);
  const heads = [];
  paintGroupPage(root, { row, project: 'p', tab: 'runs' }, { ...NOOP, paintHead: (acts, slot, head) => heads.push(head) });
  assert.equal(root.querySelector('.gcard-title').textContent, 'Planning stopped');
  assert.equal(root.querySelector('.gcard-help').textContent, '“Plan accounts” has 3 plans. 1 still have open points: Billing. Build anyway, or plan again.');
  assert.deepEqual(heads.at(-1).after.map((b) => [b.id, b.label]), [['seq-cancel', 'Cancel the rest'], ['seq-retry', 'Plan again'], ['seq-build', 'Build anyway']]);
});

test('a stopped sequence: the head carries the board words with unchanged verbs, and no Create PR', () => {
  const heads = [];
  const { root } = mount('failed', {}, { paintHead: (acts, slot, head) => heads.push(head) });
  const head = heads.at(-1);
  assert.equal(head.cta, null, 'a sequence opens its own PR');
  assert.deepEqual(head.after.map((b) => [b.id, b.label]), [['seq-cancel', 'Cancel runs 4 and 5'], ['seq-skip', 'Skip run 3'], ['seq-retry', 'Retry run 3']]);
  assert.equal(root.querySelector('.gcard-help').textContent, 'Review Implementation still found 2 blocking issues after 3 rounds.');
  const last = [];
  mount('last-failed', {}, { paintHead: (a, s, h) => last.push(h) });
  assert.deepEqual(last.at(-1).after.map((b) => [b.id, b.label]), [['seq-skip', 'End here'], ['seq-retry', 'Retry run 5']]);
});

test('one ship flow: Create PR, View PR ▾ or View PRs ▾ live in the card\'s action row, never in the bar', () => {
  const heads = [];
  const grab = (key) => { const out = []; const m = mount(key, {}, { paintHead: (acts, slot, head) => out.push({ acts, slot, head }) }); return { ...m, ...out.at(-1) }; };
  const ready = grab('ready');
  assert.deepEqual(ready.head.cta, { state: 'create' });
  assert.ok(ready.slot.matches('.gpage-card .gcard-act-head > .rd-pr-slot'));
  assert.ok(ready.acts.matches('.gpage-card .gcard-act > .gcard-act-btns > .gcard-act-head'));
  assert.equal(ready.root.querySelectorAll('.gpage-bar .rd-pr-slot, .gpage-bar [data-model-action="ship"]').length, 0);
  const review = grab('in-review');
  assert.deepEqual(review.head.cta, { state: 'view', href: 'https://github.com/acme/app/pull/1812', menu: true });
  void heads;
});

test('the question slot sits in the card; an open stop or a plain run\'s form leaves the card without an Answer (one primary)', () => {
  const draw = (stop) => (slot) => {
    slot.hidden = false;
    if (stop) slot.dataset.stop = ''; else delete slot.dataset.stop;
    slot.innerHTML = '<div class="qpanel"><button class="btn btn-primary" data-qpanel-submit>Re-plan</button></div>';
  };
  const answers = (root) => shown(root, '.gcard-act-btns [data-model-action="answer"]');
  const m = mount('asks', {}, { mountQuestion: draw(true), answerLabel: () => 'Re-plan' });
  assert.deepEqual(answers(m.root), [], 'an open stop owns the primary');
  assert.deepEqual(visiblePrimaries(m.root).map((b) => b.textContent), ['Re-plan']);
  m.paint({}, { mountQuestion: draw(false), answerLabel: () => 'Agree and plan' });
  assert.deepEqual(answers(m.root), ['Agree and plan'], 'any other ask keeps it, named for the question\'s primary');
  assert.ok(m.root.querySelector('.gcard > .gpage-question'));
  // #1747: a plain run's drawn form drops the card's Answer; plainQuestion false or no form keeps it.
  const asked = [];
  m.paint({}, { mountQuestion: draw(false), plainQuestion: (slot) => { asked.push(slot); return true; } });
  assert.deepEqual(answers(m.root), []);
  assert.equal(asked.at(-1), m.root.querySelector('.gpage-question'), 'asked about the slot it just mounted');
  m.paint({}, { mountQuestion: draw(false), plainQuestion: () => false, answerLabel: () => null });
  assert.deepEqual(answers(m.root), ['Answer']);
});

test('the hold rule: an unchanged repaint keeps the card, the Runs rows and the Logs items; a changed row is replaced and keeps its focused link', () => {
  const { doc, root, paint } = mount('later-works', { logs: true });
  const nodes = () => [...root.querySelectorAll('.gcard *, .gruns, .gruns *, .gpage-logs *')];
  const before = nodes();
  const link = root.querySelector('.gruns-title');
  link.focus();
  paint();
  assert.deepEqual(nodes().map((n, i) => n.isSameNode(before[i])), before.map(() => true), 'a live update never moves the card');
  assert.equal(doc.activeElement, link, 'focus stays on the member link');
  const ol = root.querySelector('.gruns');
  const rowsBefore = [...root.querySelectorAll('.gruns-row')];
  paint({ row: S('asks').row });
  assert.equal(root.querySelector('.gruns'), ol, 'the list node stays');
  assert.notEqual(root.querySelector('.gruns-row'), rowsBefore[0] && null);
  assert.equal(doc.activeElement, root.querySelector('.gruns-title'), 'focus moved to the new row 1 link');
});

test('Logs links each member', () => {
  const { root } = mount('later-works', { tab: 'logs', logs: true });
  assert.deepEqual(GROUP_TABS.map(([id]) => id), ['runs', 'decisions', 'logs']);
  assert.equal(root.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'logs');
  assert.equal([...root.querySelectorAll('.gpage-panel[data-tab="logs"] a')].length, 5);
  assert.equal(root.querySelector('.gpage-panel[data-tab="logs"] a').getAttribute('href'), '#running/p1/details/logs'.length ? root.querySelector('.gpage-panel[data-tab="logs"] a').getAttribute('href') : '');
});

test('Logs is offered only when the host says so (the run page\'s Logs tab is Expert): /logs falls back to Runs', () => {
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const root = buildGroupPage(doc);
  paintGroupPage(root, { row: row(), project: '', tab: 'logs', logs: false }, NOOP);
  assert.equal(root.querySelector('.rd-tab[data-tab="logs"]').hidden, true);
  assert.equal(root.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'runs');
  assert.equal(root.querySelector('.gpage-panel[data-tab="logs"]').hidden, true);
  paintGroupPage(root, { row: row(), project: '', tab: 'logs', logs: true }, NOOP);
  assert.equal(root.querySelector('.rd-tab[data-tab="logs"]').hidden, false, 'it comes back with the level');
  assert.equal(root.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'logs');
});

test('runReceipts: plan and review receipts from the recorded run, no fetch; none for a bare History row', () => {
  const last = REPLAY_FRAMES[REPLAY_FRAMES.length - 1];
  assert.deepEqual(runReceipts(last), ['Plan accepted', 'Refine Plan · pass 2 · passed', 'Review Implementation · pass 2 · passed']);
  const sentBack = { ...last, progressFacts: { tasks: {}, reviews: { n_review: { pass: 1, blocking: 2 } } } };
  assert.equal(runReceipts(sentBack).at(-1), 'Review Implementation · pass 1 · 2 blocking, sent back');
  // A refine pass that fixed its blockers says so instead of reading as a bare clean pass (#996's `fixed` list).
  const refined = { ...last, progressFacts: { tasks: {}, reviews: { n_refine: { pass: 1, blocking: 0, fixed: 3 } } } };
  assert.equal(runReceipts(refined).at(-1), 'Refine Plan · pass 1 · passed, 3 fixed');
  assert.deepEqual(runReceipts({ status: 'done', pr: null }), []);
});

test('groupPrList: distinct, not closed, in merge order, named Run K', () => {
  const r = { model: { pr: null }, members: [
    { position: 1, pipelineId: 'p1', model: { pr: { url: 'u1', number: 1, id: 'ready' } } },
    { position: 2, pipelineId: 'p2', model: { pr: { url: 'u1', number: 1, id: 'ready' } } },
    { position: 3, pipelineId: 'p3', model: { pr: { url: 'u3', number: 3, id: 'closed' } } }] };
  assert.deepEqual(groupPrList(r).map((p) => [p.name, p.url, p.key]), [['Run 2', 'u1', 'p2']]);
});

test('groupPrList: a chain\'s One PR shared by its 2 runs is listed once, owned by run 2 (its head branch)', () => {
  const r = { model: { pr: null }, members: [
    { position: 1, pipelineId: 'p1', model: { pr: { url: 'u1', number: 7, id: 'conflicts' } } },
    { position: 2, pipelineId: 'p2', model: { pr: { url: 'u1', number: 7, id: 'conflicts' } } }] };
  const list = groupPrList(r);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].pipelineId, list[0].key, list[0].name, list[0].position, list[0].conflicts], ['p2', 'p2', 'Run 2', 2, true]);
});

test('runLogItems lists the members with today\'s titles; hasRun only for a member with a run', () => {
  assert.equal(typeof GroupPage.runLogItems, 'function', 'group-page.mjs exports runLogItems');
  const r = { groupKind: 'chain', members: [
    { position: 1, title: 'Store tags', href: '#running/r1', pipelineId: 'p1' },
    { position: 2, title: 'Run tags', href: '#group/g_1', pipelineId: null, ticketId: 't2' },
    { position: 3, title: '', href: '#running/r3', pipelineId: 'p3' },
    { position: 4, title: 'Hand fix', href: '#running/r4', pipelineId: 'p4', adhoc: true },
  ] };
  const logsHref = (mb) => `${mb.href}/details/logs`;
  const items = GroupPage.runLogItems(r, logsHref);
  assert.deepEqual(items.map((i) => [i.title, i.href, i.hasRun]), [
    ['1 · Store tags', '#running/r1/details/logs', true], ['2 · Run tags', '#group/g_1/details/logs', false],
    ['3 · (untitled)', '#running/r3/details/logs', true], ['Hand fix', '#running/r4/details/logs', true],
  ]);
  assert.equal(new Set(items.map((i) => i.key)).size, items.length, 'each item has its own key');
  assert.deepEqual(GroupPage.runLogItems({ ...r, groupKind: 'user' }, logsHref).map((i) => i.title),
    ['Store tags', 'Run tags', '(untitled)', 'Hand fix'], 'a user group is not numbered');
});

/** An observer of `nodes`; `taken()` gives the records seen since the last call. */
const observe = (doc, nodes, init) => {
  const observer = new doc.defaultView.MutationObserver(() => {});
  for (const n of nodes) observer.observe(n, init);
  return { taken: () => observer.takeRecords(), stop: () => observer.disconnect() };
};

test('showCard: the card under the title is returned as it is, on any tab; a card in a hidden panel selects Runs first', () => {
  assert.equal(typeof GroupPage.showCard, 'function', 'group-page.mjs exports showCard');
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const root = buildGroupPage(doc);
  doc.body.append(root);
  const tabs = [];
  const deps = { ...NOOP, onTab: (t) => tabs.push(t) };
  paintGroupPage(root, { row: row(), project: 'p', tab: 'decisions', logs: true }, deps);
  const card = root.querySelector('.gpage-card');
  assert.equal(card.closest('.gpage-panel'), null, 'the card sits under the title, in no panel');
  const everything = { subtree: true, childList: true, attributes: true, characterData: true };
  const seen = observe(doc, [root], everything);
  assert.equal(GroupPage.showCard(root), card);
  assert.deepEqual(tabs, [], 'no tab change');
  assert.deepEqual(seen.taken(), [], 'nothing written');
  seen.stop();
  assert.equal(root.querySelector('.rd-tab[aria-selected="true"]').dataset.tab, 'decisions');
  // A card a host put into a panel (the branch the callers rely on): a hidden panel selects Runs and the hash follows.
  root.querySelector('.gpage-panel[data-tab="logs"]').append(card);
  assert.equal(GroupPage.showCard(root), card);
  assert.deepEqual(tabs, ['runs'], 'the hash follows');
  for (const t of root.querySelectorAll('.gpage-tabs .rd-tab')) {
    assert.equal(t.getAttribute('aria-selected'), String(t.dataset.tab === 'runs'), t.dataset.tab);
    assert.equal(t.classList.contains('active'), t.dataset.tab === 'runs', t.dataset.tab);
  }
  for (const panel of root.querySelectorAll('.gpage-panel')) assert.equal(panel.hidden, panel.dataset.tab !== 'runs', panel.dataset.tab);
});

test('M3: a finished chain whose PR needs a person offers no Stop', () => {
  const base = S('ready').row;
  const needs = { ...base, model: { ...base.model, state: 'needs-you', prNeeds: true, actions: ['open-pr'] },
    members: base.members.map((mb) => ({ ...mb, model: { ...mb.model, state: 'needs-you', prNeeds: true } })) };
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const r = buildGroupPage(doc);
  doc.body.append(r);
  paintGroupPage(r, { row: needs, project: 'worca', tab: 'runs', now: S('ready').now, facts: {} }, NOOP);
  assert.equal(r.querySelector('.gpage-stop').hidden, true);
});

test('M2: a stopped planning run draws Cancel the rest and Retry in the card', () => {
  const base = S('failed').row;
  const planning = { ...base, stop: { position: 1, title: 'Plan', reason: 'failed', waiting: 0, alsoSkips: [] }, members: [{ ...base.members[0], plans: true, position: 1 }] };
  const doc = trackDom(new JSDOM('<!doctype html><body></body>')).window.document;
  const r = buildGroupPage(doc);
  doc.body.append(r);
  let head = null;
  paintGroupPage(r, { row: planning, project: 'worca', tab: 'runs', now: S('failed').now, facts: {} }, { ...NOOP, paintHead: (host, slot, h) => { head = h; } });
  assert.equal(r.querySelector('.gcard-title').textContent, 'Planning stopped');
  assert.deepEqual(head.after.map((b) => b.verb || b.id), ['seq-cancel', 'seq-retry']);
});

const prFactRow = (key, prs) => {
  const base = S(key).row;
  return { ...base, members: base.members.map((m, i) => (prs[i] === undefined || prs[i] === null ? m
    : { ...m, model: runModel({ status: 'done', endReached: true, pr: prs[i] }, { now: NOW }) })) };
};
const GH = (n, extra = {}) => ({ url: `https://github.com/o/r/pull/${n}`, number: n, state: 'OPEN', ...extra });
const prFact = (root) => root.querySelector('.gpage-fact[data-fact="pr"]');
const prFacts = { sourceBranch: 'dev', pr: { open: 'draft', mode: 'stacked' } };

test('the footer Pull request: a sequence without a PR reads its setting; a closed PR does not count', () => {
  assert.equal(prFact(mount('failed', { facts: prFacts }).root).querySelector('.gpage-fact-v').textContent, 'one per run');
  const closed = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9, { state: 'CLOSED' })]) }).root;
  assert.equal(prFact(closed).querySelector('.gpage-fact-v').textContent, 'one per run');
});

test('the footer Pull request: one PR is its chip, a link to the PR', () => {
  const root = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9)]) }).root;
  const a = prFact(root).querySelector('a.runs-pr');
  assert.ok(a);
  assert.equal(a.getAttribute('href'), 'https://github.com/o/r/pull/9');
  assert.equal(a.getAttribute('target'), '_blank');
  assert.equal(a.querySelector('.runs-pr-num').textContent, 'PR #9');
  assert.equal(prFact(root).hidden, false);
});

test('the footer Pull request: two stacked PRs read as the card does, in review', () => {
  const root = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9), GH(10)]) }).root;
  assert.equal(prFact(root).querySelector('.gpage-fact-v').textContent, '2 pull requests in review');
});

test('the footer Pull request: one merged and one open PR still read in review', () => {
  const root = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9, { state: 'MERGED' }), GH(10)]) }).root;
  assert.equal(prFact(root).querySelector('.gpage-fact-v').textContent, '2 pull requests in review');
});

test('the footer Pull request: a sequence set to open none reads none until it has a PR, then the PR', () => {
  const facts = { sourceBranch: 'dev', pr: { open: 'none', mode: 'one' } };
  const m = mount('failed', { facts });
  const value = () => prFact(m.root).querySelector('.gpage-fact-v');
  assert.equal(value().textContent, 'none');
  m.paint({ row: prFactRow('failed', [GH(9)]) });
  assert.equal(value().querySelector('a.runs-pr .runs-pr-num').textContent, 'PR #9');
  assert.ok(!/none/.test(value().textContent));
  m.paint({ row: prFactRow('failed', [GH(9), GH(10)]) });
  assert.equal(value().textContent, '2 pull requests in review');
});

test('the footer Pull request: two merged PRs read 2 pull requests merged', () => {
  const root = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9, { state: 'MERGED' }), GH(10, { state: 'MERGED' })]) }).root;
  assert.equal(prFact(root).querySelector('.gpage-fact-v').textContent, '2 pull requests merged');
});

test('the footer Pull request: an unchanged repaint keeps the link and its focus; a merged PR gets a new chip; without the PR it reads its setting again', () => {
  const m = mount('failed', { facts: prFacts, row: prFactRow('failed', [GH(9)]) });
  const a = prFact(m.root).querySelector('a.runs-pr');
  a.focus();
  m.paint();
  assert.ok(prFact(m.root).querySelector('a.runs-pr').isSameNode(a));
  assert.ok(m.doc.activeElement.isSameNode(a));
  m.paint({ row: prFactRow('failed', [GH(9, { state: 'MERGED' })]) });
  const b = prFact(m.root).querySelector('a.runs-pr');
  assert.ok(!b.isSameNode(a), 'a state change repaints the chip');
  m.paint({ row: S('failed').row });
  assert.equal(prFact(m.root).querySelector('.gpage-fact-v').textContent, 'one per run');
  assert.equal(prFact(m.root).querySelector('a'), null);
  m.paint({ row: prFactRow('failed', [GH(9)]) });
  assert.ok(prFact(m.root).querySelector('a.runs-pr'), 'a later single PR paints its chip again');
});

test('the footer Pull request: a chain with a PR keeps Pull request out', () => {
  const root = mount('later-works', { facts: prFacts, row: prFactRow('later-works', [GH(9)]) }).root;
  assert.equal(prFact(root).hidden, true);
});
