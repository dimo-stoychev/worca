// test/ui-run-sequence-card.test.mjs — plan 05 (05-5, C15; README S19): the card for several runs in a row. Its four
// lines (the title; the plans with More, which opens the members; the project, the count and the workflow; the source
// and the branches), its chips, Decline and Start <n> runs to plan 04's door (ctx.startSequence), the door's answers,
// and the one line after an answer (the sequence's word, View runs). The last rows go through the real panel ctx.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

import { SEQUENCE_CARD_TYPE, buildRunSequenceCard, registerRunProposalCard } from '../ui/public/chat/run-proposal-card.mjs';
import { chatCardBuilder, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { SOURCE_BRANCH_TEXT } from '../src/shared/chat-source-branch.mjs';
import { makePanel } from './helpers/ask-panel-harness.mjs';
import { stampFrames } from './helpers/ask-frames.mjs';

const TID = 'ask_00000001';
const MID = 'askm_00000001';
const SEQ_ID = 'seq_0123456789ab';
const DEFAULTS = Object.freeze({ engine: 'claude', execEnv: 'local', prOpen: 'draft', guardrails: 'normal',
  chatSourceBranch: { mode: 'current', source: 'default', needs: [] } });
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));

const planOf = (n, files = []) => ({ from: 'run', run: 'a1b2c3d4', runTitle: 'Plan the team area', path: `plans/${n}.md`, name: `${n}.md`, files });
const SEQ = Object.freeze({
  type: 'run-sequence', title: 'Team invites and billing', projectKey: 'acme-web-00000001', projectName: 'acme-web',
  projectDir: '/repos/acme-web', workflowId: 'wf_build_plan', workflowName: 'Build a plan', steps: ['Implementer', 'Reviewer'],
  sourceBranch: 'dev', pr: { open: null, mode: 'stacked' }, named: ['pr'], fromRun: 'a1b2c3d4',
  members: [
    { position: 1, title: 'Roles and permissions', plan: planOf(1, ['roles.csv']), dependsOn: [] },
    { position: 2, title: 'Invites', plan: planOf(2), dependsOn: [1] },
    { position: 3, title: 'Billing data', plan: planOf(3), dependsOn: [1] },
    { position: 4, title: 'Billing page', plan: planOf(4, ['mock.png', 'copy.md']), dependsOn: [2, 3] },
  ],
});
const block = (card = SEQ, extra = {}) => ({ kind: 'card', id: 'card_00a0c501', state: 'proposed', card: structuredClone(card), ...extra });

function makeCtx(over = {}) {
  const dom = new JSDOM('<!doctype html><html><body><main id="m"></main></body></html>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  const rec = { starts: [], posts: [], announced: [], reads: [], intervals: [], cleared: [], subs: 0, unsubs: 0, branchReads: 0, branchOpts: [] };
  const listeners = new Set();
  dom.window.setInterval = (fn, ms) => { rec.intervals.push({ fn, ms }); return rec.intervals.length; };
  dom.window.clearInterval = (n) => { rec.cleared.push(n); };
  const ctx = {
    doc, win: dom.window,
    threadId: () => TID,
    announce: (t) => rec.announced.push(t),
    postCard: async (b, body) => { rec.posts.push({ id: b.id, body }); return over.postCard ? over.postCard(body) : { ok: true }; },
    startSequence: async (b, opts) => { rec.starts.push({ id: b.id, opts }); return over.startSequence ? over.startSequence(opts, rec.starts.length) : { ok: true, id: SEQ_ID }; },
    readSequence: async (id) => { rec.reads.push(id); return over.readSequence ? over.readSequence(id) : null; },
    runDefaults: async () => (over.runDefaults ? over.runDefaults() : DEFAULTS),
    branchesOf: async (_dir, opts) => { rec.branchReads += 1; if (opts) rec.branchOpts.push(opts); return over.branchesOf ? over.branchesOf() : { status: 'ok', branches: ['main', 'dev'], current: 'main', remote: REMOTE }; },
    ...(over.cardPicks ? { cardPicks: over.cardPicks } : {}),
    revealCard: () => true,
    runStore: { get: () => null, subscribe: (fn) => { rec.subs += 1; listeners.add(fn); return () => { rec.unsubs += 1; listeners.delete(fn); }; } },
  };
  return { ctx, rec, doc, poke: (id, type) => { for (const fn of [...listeners]) fn(id, type); } };
}
async function paint(card = SEQ, over = {}, extra = {}) {
  const t = makeCtx(over);
  const b = block(card, extra);
  const made = buildRunSequenceCard(b, t.ctx);
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  return { ...t, block: b, made, el: made.el, q: (s) => made.el.querySelector(s), qa: (s) => [...made.el.querySelectorAll(s)] };
}
const metaText = (c) => c.qa('.rpc-meta > span').map((s) => s.textContent).join(' ');
const startLabel = (c) => c.q('.rpc-start-label').textContent;

beforeEach(() => _resetChatExtensions());

test('the type, registered beside the run proposal card', () => {
  assert.equal(SEQUENCE_CARD_TYPE, 'run-sequence');
  registerRunProposalCard();
  assert.equal(chatCardBuilder(SEQUENCE_CARD_TYPE), buildRunSequenceCard);
});

test("line 1 and line 2: the title, then 'Roles and permissions, then Invites, Billing data, Billing page.'", async () => {
  const c = await paint();
  assert.equal(c.el.tagName, 'ARTICLE');
  assert.ok(c.el.classList.contains('rpc-card') && c.el.classList.contains('rpc-seq'));
  assert.equal(c.el.getAttribute('aria-label'), 'Proposal for 4 runs: Team invites and billing');
  assert.equal(c.el.dataset.state, 'proposed');
  assert.equal(c.q('.rpc-title').textContent, 'Team invites and billing');
  assert.equal(c.q('.rpc-seq-plans').textContent, 'Roles and permissions, then Invites, Billing data, Billing page.');
});

test("More: four rows, 'builds on 1', '1 file'; Less closes them", async () => {
  const c = await paint();
  const list = c.q('.rpc-members');
  assert.ok(list.hidden, 'closed at first');
  const more = c.q('.rpc-more');
  assert.equal(more.getAttribute('aria-controls'), list.id);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  click(more);
  assert.equal(list.hidden, false);
  assert.equal(more.textContent, 'Less');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  const rows = c.qa('.rpc-member');
  assert.equal(rows.length, 4);
  const cells = rows.map((r) => [...r.children].map((x) => x.textContent));
  assert.deepEqual(cells, [
    ['1', 'Roles and permissions', '1 file'],
    ['2', 'Invites', 'builds on 1'],
    ['3', 'Billing data', 'builds on 1'],
    ['4', 'Billing page', 'builds on 2 and 3 · 2 files'],
  ]);
  click(more);
  assert.ok(list.hidden);
  assert.equal(more.textContent, 'More');
});

test("line 3: 'acme-web · 4 runs · Build a plan', two step dots", async () => {
  const c = await paint();
  assert.equal(metaText(c), 'acme-web · 4 runs · Build a plan');
  assert.equal(c.qa('.rpc-steps i').length, 2);
  assert.equal(c.q('.rpc-steps').title, 'Implementer, Reviewer');
});

test("line 4: 'dev → 4 branches, each on the one before'", async () => {
  const c = await paint();
  const br = c.q('.rpc-branch');
  assert.equal(br.title, 'dev → 4 branches, each on the one before');
  assert.equal(c.q('.rpc-branch-from').textContent, 'dev');
  assert.equal(c.q('.rpc-seq-branches').textContent, '4 branches, each on the one before');
  assert.equal(c.q('.rpc-branch-arrow'), null, 'two rows: no arrow');
  const rows = c.qa('.rpc-branch > .rpc-branch-row');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].classList.contains('is-from') && rows[1].classList.contains('is-to'));
  const svg = c.q('.rpc-branch > .rpc-branch-graph svg');
  assert.equal(c.q('.rpc-branch-graph').dataset.shape, 'fork', 'the runs get branches of their own: nothing merges back here');
  assert.ok(svg.querySelector('.rpc-graph-spine') && svg.querySelector('.rpc-graph-branch'), 'one drawing: the spine, and the branch that leaves it');
  assert.deepEqual([...svg.querySelectorAll('circle')].map((d) => [d.getAttribute('cx'), d.getAttribute('cy')]), [['3.5', '10'], ['10.5', '34']], 'one dot per row');
  for (const r of rows) assert.equal(r.querySelector(':scope > .ic'), null, 'the rows have no icon of their own');
  assert.ok(rows[0].contains(c.q('.rpc-branch-from')) && rows[1].contains(c.q('.rpc-seq-branches')));
  assert.equal(rows[1].querySelector('.sr-only').textContent, ' to ');
});

// ---- a source the person can change: one popover, two trees ----

const REMOTE = { name: 'origin', branches: ['main', 'dev', 'release/2'] };
const leaf = (c, from, name) => c.doc.querySelector(`.rpc-tree-leaf[data-from="${from}"][data-name="${name}"]`);

test('the source is a button, also on a card that names its branch; a branch under Local goes to the door', async () => {
  const c = await paint();
  const pick = c.q('.rpc-branch-row.is-from .rpc-pick-branch');
  assert.equal(pick.tagName, 'BUTTON');
  assert.equal(pick.textContent, 'dev');
  assert.equal(pick.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(pick.getAttribute('aria-label'), 'Source branch: dev. Change');
  assert.equal(c.rec.branchReads, 0, 'no branch list is read before the button is pressed');
  click(pick);
  await settle();
  assert.deepEqual(c.rec.branchOpts, [{ fresh: true }], 'the list is read with the remote');
  const pop = c.doc.querySelector('.rpc-tree-pop');
  assert.deepEqual([...pop.querySelectorAll('.rpc-tree-root')].map((r) => r.dataset.root), ['local', 'remote']);
  assert.equal(leaf(c, 'local', 'dev').getAttribute('aria-selected'), 'true');
  click(leaf(c, 'local', 'main'));
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'main');
  assert.equal(c.q('.rpc-branch').title, 'main → 4 branches, each on the one before');
  click(c.q('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts, [{ id: 'card_00a0c501', opts: { sourceBranch: 'main' } }], 'the pick wins over the card\'s branch');
});

test('a branch under Remote reads origin/<branch>, and the door gets it with syncBeforeStart', async () => {
  const c = await paint();
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(c.doc.querySelector('.rpc-tree-root[data-root="remote"] > .rpc-tree-row'));
  click(leaf(c, 'remote', 'release/2'));
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'origin/release/2');
  assert.equal(c.q('.rpc-branch').title, 'origin/release/2 → 4 branches, each on the one before');
  click(c.q('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts, [{ id: 'card_00a0c501', opts: { sourceBranch: 'release/2', syncBeforeStart: true } }]);
});

test('a pick takes a held line that names the old source away; a line about something else stays', async () => {
  const why = 'Starts from dev, a local-only branch. Choose origin/main if this should ship on its own.';
  const c = await paint(SEQ, {}, { held: { code: 'confirm', why } });
  assert.equal(c.q('.rpc-extra').textContent, why);
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(leaf(c, 'local', 'main'));
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  const other = await paint(SEQ, {}, { held: { code: 'confirm', why: 'This deletes the old export. Check first.' } });
  click(other.q('.rpc-pick-branch'));
  await settle();
  click(leaf(other, 'local', 'main'));
  await settle();
  assert.equal(other.q('.rpc-extra').textContent, 'This deletes the old export. Check first.');
});

test('the pick is the host\'s (ctx.cardPicks): a card built again for the same block shows it and sends it', async () => {
  const cardPicks = new Map();
  const c = await paint(SEQ, { cardPicks });
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(leaf(c, 'local', 'main'));
  await settle();
  assert.deepEqual(cardPicks.get(c.block.id), { from: 'local', name: 'main' });
  c.made.dispose();
  const again = buildRunSequenceCard(c.block, c.ctx);
  c.doc.getElementById('m').replaceChildren(again.el);
  await settle();
  assert.equal(again.el.querySelector('.rpc-pick-branch').textContent, 'main');
  click(again.el.querySelector('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts[0].opts, { sourceBranch: 'main' });
  again.handle.blockChanged({ ...c.block, state: 'started', sequenceId: SEQ_ID });
  assert.equal(cardPicks.has(c.block.id), false, 'an answered card keeps no pick');
  again.dispose();
});

test('dispose closes an open branch picker', async () => {
  const c = await paint();
  click(c.q('.rpc-pick-branch'));
  await settle();
  assert.ok(c.doc.querySelector('.rpc-tree-pop'));
  c.made.dispose();
  assert.equal(c.doc.querySelector('.rpc-tree-pop'), null);
});

test('chip A PR per run; No PR only while the default opens one; then the named settings', async () => {
  const c = await paint();
  assert.deepEqual(c.qa('.rpc-chip').map((x) => x.textContent), ['A PR per run']);
  const none = await paint({ ...SEQ, pr: { open: 'none', mode: 'one' } });
  assert.deepEqual(none.qa('.rpc-chip').map((x) => x.textContent), ['No PR']);
  const same = await paint({ ...SEQ, pr: { open: 'none', mode: 'one' } }, { runDefaults: () => ({ ...DEFAULTS, prOpen: 'none' }) });
  assert.equal(same.q('.rpc-chips'), null, 'no PR is the default: no chip');
  const named = await paint({ ...SEQ, named: ['engine', 'tags'], engine: 'codex', tags: ['kind:spike'] });
  assert.deepEqual(named.qa('.rpc-chip').map((x) => x.textContent), ['A PR per run', 'OpenAI Codex', '1 tag']);
});

test('Start posts the two ids, and the picked branch when the card named none', async () => {
  const c = await paint();
  assert.deepEqual(c.qa('.rpc-actions button').map((b) => b.textContent), ['Decline', 'Start 4 runs']);
  click(c.q('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts, [{ id: 'card_00a0c501', opts: {} }], 'a card that names dev sends no branch');
  const gate = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: ['acme-web'] } };
  const p = await paint({ ...SEQ, sourceBranch: null }, { runDefaults: () => gate });
  assert.equal(p.q('.rpc-pick-branch').textContent, 'Pick a branch');
  assert.equal(p.q('.rpc-start').getAttribute('aria-disabled'), 'true', 'blocked until a branch is picked');
  click(p.q('.rpc-start'));
  await settle();
  assert.equal(p.rec.starts.length, 0);
  click(p.q('.rpc-pick-branch'));
  await settle();
  click(p.doc.querySelector('.rpc-tree-leaf[data-from="local"][data-name="dev"]'));
  await settle();
  assert.equal(p.q('.rpc-pick-branch').textContent, 'dev');
  assert.equal(p.q('.rpc-branch').title, 'dev → 4 branches, each on the one before');
  click(p.q('.rpc-start'));
  await settle();
  assert.deepEqual(p.rec.starts, [{ id: 'card_00a0c501', opts: { sourceBranch: 'dev' } }]);
});

// #1854, as on a run's card: a choice of one is no choice.
test('a branch needed in a project with one branch: it is picked, Start is on and sends it', async () => {
  const gate = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: ['acme-web'] } };
  const p = await paint({ ...SEQ, sourceBranch: null }, { runDefaults: () => gate, branchesOf: () => ({ status: 'ok', branches: ['main'], current: 'main' }) });
  await settle();
  assert.equal(p.q('.rpc-pick-branch').textContent, 'main');
  assert.equal(p.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(p.q('.rpc-start'));
  await settle();
  assert.deepEqual(p.rec.starts, [{ id: 'card_00a0c501', opts: { sourceBranch: 'main' } }]);
});

test('fixed mode: the card names the Fixed branch, asks nothing, and Start sends no branch (#1820)', async () => {
  const fixed = { ...DEFAULTS, chatSourceBranch: { mode: 'fixed', source: 'project', branch: 'release/x', needs: [] } };
  const p = await paint({ ...SEQ, sourceBranch: null }, { runDefaults: () => fixed });
  assert.equal(p.q('.rpc-branch-from').textContent, 'Fixed branch: release/x');
  assert.equal(p.q('.rpc-pick-branch').textContent, 'Fixed branch: release/x', 'the source can still be changed');
  assert.equal(p.rec.branchReads, 0, 'the checked-out branch is never read');
  assert.equal(p.q('.rpc-branch').title, 'Fixed branch: release/x → 4 branches, each on the one before');
  assert.equal(p.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(p.q('.rpc-start'));
  await settle();
  assert.deepEqual(p.rec.starts, [{ id: 'card_00a0c501', opts: {} }]);
  const failed = await paint({ ...SEQ, sourceBranch: null }, { runDefaults: () => null });
  assert.equal(failed.q('.rpc-pick-branch').textContent, 'main', 'a failed defaults read asks for nothing: the checked-out branch');
  assert.equal(failed.q('.rpc-start').getAttribute('aria-disabled'), null);
});

test('Start 4 runs reads Starting… and a second press posts nothing', async () => {
  let release;
  const c = await paint(SEQ, { startSequence: () => new Promise((r) => { release = r; }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(startLabel(c), 'Starting…');
  assert.equal(c.el.dataset.state, 'starting');
  assert.ok(c.q('.rpc-start').hasAttribute('data-busy'));
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
  click(c.q('.rpc-start'));
  click(c.q('.rpc-decline'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  assert.equal(c.rec.posts.length, 0, 'Decline waits too');
  assert.equal(startLabel(c), 'Starting…', 'the second press leaves the busy label');
  release({ ok: true, id: SEQ_ID });
  await settle();
  assert.equal(startLabel(c), 'Starting…', 'an accepted start waits for the flip frame');
});

test('a refusal with code source-branch-required shows Pick a branch and the amber line', async () => {
  const c = await paint({ ...SEQ, sourceBranch: null }, {
    startSequence: () => ({ ok: false, status: 400, error: 'Pick a source branch.', code: 'source-branch-required', members: [] }),
  });
  assert.equal(c.q('.rpc-pick-branch').textContent, 'main', 'the gate answered current: the checked-out branch');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'Pick a branch');
  const extra = c.q('.rpc-extra');
  assert.ok(extra.classList.contains('is-warn'));
  assert.equal(extra.textContent, SOURCE_BRANCH_TEXT.pick);
  assert.equal(startLabel(c), 'Start 4 runs');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
});

test("400 'The branch dev does not exist in acme-web.' shows on the extra line; the card is proposed again", async () => {
  const c = await paint(SEQ, { startSequence: (_o, n) => (n === 1 ? { ok: false, status: 400, error: 'The branch dev does not exist in acme-web.' } : { ok: true, id: SEQ_ID }) });
  click(c.q('.rpc-start'));
  await settle();
  const extra = c.q('.rpc-extra');
  assert.equal(extra.textContent, 'The branch dev does not exist in acme-web.');
  assert.equal(extra.getAttribute('role'), 'status');
  assert.equal(c.el.dataset.state, 'proposed');
  assert.equal(startLabel(c), 'Start 4 runs');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 2, 'a refused press leaves the card live');
  assert.equal(c.q('.rpc-extra'), null, 'the old refusal goes with the new press');
  const net = await paint(SEQ, { startSequence: () => { throw new TypeError('Failed to fetch'); } });
  click(net.q('.rpc-start'));
  await settle();
  assert.match(net.q('.rpc-extra').textContent, /^Could not start the runs/);
});

test('the open-plans warning is the amber line and Start stays on', async () => {
  const c = await paint({ ...SEQ, warning: '2 plans still have open points: Invites, Billing page.' });
  const extra = c.q('.rpc-extra');
  assert.ok(extra.classList.contains('is-warn'));
  assert.equal(extra.textContent, '2 plans still have open points: Invites, Billing page.');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  const note = await paint({ ...SEQ, note: 'Billing waits on the data run.' });
  assert.ok(note.q('.rpc-extra').classList.contains('is-note'));
});

test('no Advanced', async () => {
  const c = await paint();
  assert.equal(c.q('.rpc-adv'), null);
  assert.ok(!c.qa('button').some((b) => /Advanced/.test(b.textContent)));
});

test('Decline posts dismissed; the line reads Declined with Undo', async () => {
  const c = await paint();
  click(c.q('.rpc-decline'));
  await settle();
  assert.deepEqual(c.rec.posts, [{ id: 'card_00a0c501', body: { state: 'dismissed' } }]);
  c.made.handle.blockChanged(block(SEQ, { state: 'dismissed' }));
  assert.equal(c.q('.rpc-line').dataset.line, 'dismissed');
  assert.equal(c.q('.rpc-line-word').textContent, 'Declined');
  assert.equal(c.q('.rpc-line-title').textContent, 'Team invites and billing');
  click(c.q('.rpc-line-act'));
  await settle();
  assert.deepEqual(c.rec.posts.at(-1), { id: 'card_00a0c501', body: { state: 'proposed' } });
  c.made.handle.blockChanged(block(SEQ));
  assert.equal(c.q('.rpc-line'), null);
  assert.equal(c.q('.rpc-full').hidden, false);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1, 'Undo brings back a live card');
});

/** How a started line's sequence ended or what it waits for ('' while it works): the anchor's end word. */
const endWord = (c) => { const e = c.q('.rpc-line-end'); return e && !e.hidden ? e.textContent : ''; };

test('answered: Started runs · title · View runs opens #group/seq_…; pokes of a member run read it again', async () => {
  const view = { id: SEQ_ID, title: 'Team invites and billing', state: 'working', members: [{ position: 1, run: 'p_m1' }, { position: 2, run: null }] };
  const c = await paint(SEQ, { readSequence: () => view }, { state: 'started', sequenceId: SEQ_ID });
  assert.deepEqual(c.rec.reads, [SEQ_ID]);
  const line = c.q('.rpc-line');
  assert.equal(line.dataset.line, 'started');
  assert.ok(line.classList.contains('rpc-anchor'));
  assert.equal(c.q('.rpc-line-word').textContent, 'Started runs');
  assert.equal(endWord(c), '', 'nothing while it works');
  assert.equal(line.dataset.sequence, SEQ_ID);
  assert.equal(c.q('.rpc-line-title').textContent, 'Team invites and billing');
  const dot = c.q('.rpc-line .status-dot');
  assert.ok(dot.classList.contains('is-peach'));
  const act = c.q('.rpc-line-act');
  assert.equal(act.textContent, 'View runs');
  assert.equal(act.getAttribute('href'), `#group/${SEQ_ID}`);
  assert.equal(c.rec.intervals.length, 1);
  assert.equal(c.rec.intervals[0].ms, 30_000);
  c.poke('p_other', 'state');
  await settle();
  assert.equal(c.rec.reads.length, 1, "another run's poke reads nothing");
  view.state = 'needs-you';
  c.poke('p_m1', 'state');
  await settle();
  assert.equal(c.rec.reads.length, 2);
  assert.equal(c.q('.rpc-line-word').textContent, 'Started runs', 'the word never changes');
  assert.equal(endWord(c), 'Needs you');
  view.state = 'done';
  c.rec.intervals[0].fn();
  await settle();
  assert.equal(c.rec.reads.length, 3);
  assert.deepEqual(c.rec.cleared, [1], 'done: no more reads');
});

test('answered: the line is the anchor alone: who works now is the chat\'s agents line, never the card', async () => {
  const view = { id: SEQ_ID, title: 'Team invites and billing', state: 'working', members: [{ position: 1, run: 'p_m1' }, { position: 2, run: null }] };
  const c = await paint(SEQ, { readSequence: () => view }, { state: 'started', sequenceId: SEQ_ID });
  assert.equal(c.q('.rpc-agents, .rpc-agent'), null);
  assert.equal(c.q('.rpc-line').nextElementSibling, null, 'nothing under the line');
  c.made.dispose();
});

test('answered done: the green check and Finished, the title; canceled: the dark grey dot and Stopped', async () => {
  const c = await paint(SEQ, { readSequence: () => ({ id: SEQ_ID, state: 'done', members: [] }) }, { state: 'started', sequenceId: SEQ_ID });
  const dot = c.q('.rpc-line .status-dot');
  assert.ok(dot.classList.contains('is-check') && dot.querySelector('svg'), dot.className);
  assert.equal(c.q('.rpc-line-word').textContent, 'Started runs');
  assert.equal(endWord(c), 'Finished');
  assert.equal(c.q('.rpc-line-title').textContent, 'Team invites and billing');
  assert.equal(c.rec.intervals.length, 0, 'a finished sequence is never read again');
  const x = await paint(SEQ, { readSequence: () => ({ id: SEQ_ID, state: 'canceled', members: [] }) }, { state: 'started', sequenceId: SEQ_ID });
  assert.ok(x.q('.rpc-line .status-dot').classList.contains('is-dark-grey'));
  assert.equal(endWord(x), 'Stopped');
  const unread = await paint(SEQ, {}, { state: 'started', sequenceId: SEQ_ID });
  assert.equal(unread.q('.rpc-line').dataset.state, 'starting', 'before the first read');
  assert.equal(endWord(unread), '');
  // An answer naming another sequence is not this card's: the line keeps what it had.
  const other = await paint(SEQ, { readSequence: () => ({ id: 'seq_0000beef', state: 'canceled', members: [] }) }, { state: 'started', sequenceId: SEQ_ID });
  assert.equal(other.q('.rpc-line').dataset.state, 'starting', 'another sequence\'s view is dropped');
});

// ---- the real panel ctx: startSequence and readSequence ----
const THREAD = { id: TID, title: 'T', createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} };
function api(rec) {
  return (url, opts) => {
    const method = (opts.method || 'GET').toUpperCase();
    const path = url.split('?')[0];
    const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (path === '/api/run-defaults') return json({ engine: { value: 'claude' }, execEnv: { value: 'local' }, pr: { open: { value: 'draft' } }, chatSourceBranch: { mode: 'current', needs: [] } });
    if (path === '/api/run-sequences' && method === 'POST') {
      rec.posts.push(JSON.parse(opts.body));
      return rec.answer ? json(rec.answer.body, rec.answer.status) : json({ id: SEQ_ID }, 201);
    }
    if (path.startsWith('/api/run-sequences/')) { rec.gets.push(path); return json({ id: SEQ_ID, state: 'waiting', members: [] }); }
    if (path === '/api/branches') {
      if (rec.branches) rec.branches.push(url);
      const fresh = url.includes('fresh=1');
      return json({ branches: ['main', 'dev'], current: 'main', runs: [], ...(fresh ? { remote: { name: 'origin', branches: ['dev', 'release/2', 7] }, stale: false } : {}) });
    }
    if (url.startsWith(`/api/ask/threads/${TID}`) && method === 'GET') return json({ thread: THREAD, messages: [], attachments: [], runLinks: [], inFlight: null });
    return json({});
  };
}
async function openWith(card, extra = {}, rec = { posts: [], gets: [] }, { register = true } = {}) {
  if (register) registerRunProposalCard();
  const ctx = makePanel({ fetchHandler: api(rec) });
  ctx.storage.setItem('worca-cc.ask.thread', TID);
  ctx.panel.open();
  await ctx.tick(); await ctx.tick(); await ctx.tick();
  ctx.flush();
  const frames = stampFrames([
    { type: 'ask-start', userMessageId: 'askm_u0000001', model: 'm', effort: 'high', startedAt: 't' },
    { type: 'ask-card', block: { kind: 'card', id: 'card_00000001', state: 'proposed', card, ...extra } },
  ], { threadId: TID, messageId: MID });
  for (const f of frames) ctx.panel.pushServerFrame(f);
  ctx.flush();
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  ctx.flush();
  return { ctx, rec };
}

test('the panel: Start posts { askThreadId, askCardId } to /api/run-sequences; a refusal comes back with its code', async () => {
  const { ctx, rec } = await openWith(SEQ);
  const start = ctx.doc.querySelector('.rpc-seq .rpc-start');
  assert.ok(start, 'the registered builder draws the sequence card');
  click(start);
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  assert.deepEqual(rec.posts, [{ askThreadId: TID, askCardId: 'card_00000001' }]);
  const r2 = { posts: [], gets: [], answer: { status: 400, body: { error: 'Pick a source branch.', code: 'source-branch-required', members: [] } } };
  const two = await openWith({ ...SEQ, sourceBranch: null }, {}, r2);
  click(two.ctx.doc.querySelector('.rpc-seq .rpc-start'));
  for (let i = 0; i < 6; i += 1) await two.ctx.tick();
  assert.equal(two.ctx.doc.querySelector('.rpc-seq .rpc-extra').textContent, SOURCE_BRANCH_TEXT.pick);
  assert.equal(two.ctx.doc.querySelector('.rpc-seq .rpc-pick-branch').textContent, 'Pick a branch');
});

test('the panel: the picker reads the branches twice (the remote with fresh=1), and a branch under Remote reaches the door', async () => {
  const rec = { posts: [], gets: [], branches: [] };
  const { ctx } = await openWith(SEQ, {}, rec);
  click(ctx.doc.querySelector('.rpc-seq .rpc-pick-branch'));
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  assert.deepEqual(rec.branches, ['/api/branches?projectDir=%2Frepos%2Facme-web&fresh=1', '/api/branches?projectDir=%2Frepos%2Facme-web']);
  const pop = ctx.doc.querySelector('.rpc-tree-pop');
  assert.equal(pop.querySelector('.rpc-tree-root[data-root="remote"] .rpc-tree-label').textContent, 'Remote · origin');
  assert.deepEqual([...pop.querySelectorAll('.rpc-tree-leaf[data-from="remote"]')].map((n) => n.dataset.name), ['dev', 'release/2']);
  click(pop.querySelector('.rpc-tree-leaf[data-from="remote"][data-name="release/2"]'));
  for (let i = 0; i < 3; i += 1) await ctx.tick();
  assert.equal(ctx.doc.querySelector('.rpc-seq .rpc-pick-branch').textContent, 'origin/release/2');
  click(ctx.doc.querySelector('.rpc-seq .rpc-start'));
  for (let i = 0; i < 6; i += 1) await ctx.tick();
  assert.deepEqual(rec.posts, [{ askThreadId: TID, askCardId: 'card_00000001', sourceBranch: 'release/2', syncBeforeStart: true }]);
  ctx.panel.destroy();
});

test('the panel: a started card reads GET /api/run-sequences/<id>', async () => {
  const { ctx, rec } = await openWith(SEQ, { state: 'started', sequenceId: SEQ_ID });
  assert.deepEqual(rec.gets, [`/api/run-sequences/${SEQ_ID}`]);
  assert.equal(ctx.doc.querySelector('.rpc-seq .rpc-line-word').textContent, 'Started runs');
  ctx.panel.destroy();   // the card's 30s re-read goes with it
});

test('the panel: a started run-sequence card is never a run progress card, registered or not (isProgressBlock)', async () => {
  const { ctx } = await openWith(SEQ, { state: 'started', sequenceId: SEQ_ID }, { posts: [], gets: [] }, { register: false });
  assert.equal(ctx.doc.querySelector('.ask-rc'), null, 'no progress card for a sequence block');
  ctx.panel.destroy();
});

// Chat flow C4 (p5-t2): a sequence card Worca is starting by itself (`starting`) and one it held (`held`): the same two
// looks as the run proposal card. A cleared key stays stored as null, so the card reads both keys for truth.
const HELD = Object.freeze({ code: 'outside', why: 'This chat read a web page or another outside source, so it asks first.' });

test('starting draws the line with the word Starting and no button; the door\'s flip with its id becomes the row', async () => {
  const view = { id: SEQ_ID, title: 'Team invites and billing', state: 'working', members: [{ position: 1, run: 'p_m1' }] };
  const c = await paint(SEQ, { readSequence: () => view }, { starting: true });
  const line = c.q('.rpc-line[data-line="started"]');
  assert.ok(line, 'the one line, as a started card draws it');
  assert.equal(line.querySelector('.rpc-line-word').textContent, 'Starting');
  assert.equal(line.querySelector('.rpc-line-title').textContent, 'Team invites and billing');
  assert.equal(line.dataset.text, 'Starting');
  assert.equal(line.dataset.state, 'starting');
  const dot = line.querySelector('.status-dot');
  assert.ok(dot && dot.classList.contains('is-peach') && dot.classList.contains('is-pulse'), 'the starting dot');
  assert.equal(line.querySelector('button, a'), null, 'no View runs while Worca starts it');
  assert.equal(c.q('.rpc-full').hidden, true, 'no Start, Decline or More');
  assert.equal(c.el.dataset.state, 'starting');
  assert.deepEqual(c.rec.reads, [], 'nothing to read yet');
  c.made.handle.blockChanged(block(SEQ, { state: 'started', sequenceId: SEQ_ID, starting: null, held: null }));
  await settle();
  const row = c.q('.rpc-line[data-line="started"]');
  assert.notEqual(row, line, 'the line is built again once starting clears');
  assert.deepEqual(c.rec.reads, [SEQ_ID]);
  assert.equal(c.q('.rpc-line-word').textContent, 'Started runs');
  const act = c.q('.rpc-line-act');
  assert.equal(act.textContent, 'View runs');
  assert.equal(act.getAttribute('href'), `#group/${SEQ_ID}`);
  c.made.dispose();
});

test('held.why is on the extra line: amber, with its icon, after a refusal and before Pick a branch', async () => {
  const c = await paint(SEQ, { startSequence: () => ({ ok: false, status: 400, error: 'The branch dev does not exist in acme-web.' }) }, { held: { ...HELD } });
  const x = c.q('.rpc-extra');
  assert.equal(x.textContent, HELD.why);
  assert.ok(x.classList.contains('is-warn'));
  assert.ok(x.querySelector('svg'), 'the amber line keeps its icon');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null, 'a held card can be started');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-extra').textContent, 'The branch dev does not exist in acme-web.', 'a refusal comes first');
  const gate = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: ['acme-web'] } };
  const p = await paint({ ...SEQ, sourceBranch: null }, { runDefaults: () => gate }, { held: { ...HELD } });
  assert.equal(p.q('.rpc-extra').textContent, HELD.why);
  assert.equal(p.q('.rpc-start').getAttribute('aria-disabled'), 'true', 'the pick still holds Start');
  // Starting that clears into held: the four lines again, with the reason.
  const s = await paint(SEQ, {}, { starting: true });
  s.made.handle.blockChanged(block(SEQ, { starting: null, held: { code: 'refused', why: 'Not started by itself: This card is being started.' } }));
  await settle();
  assert.equal(s.q('.rpc-line'), null);
  assert.equal(s.q('.rpc-full').hidden, false);
  assert.equal(s.q('.rpc-extra').textContent, 'Not started by itself: This card is being started.');
  assert.equal((await paint(SEQ, {}, { held: null })).q('.rpc-extra'), null);
  assert.equal((await paint(SEQ, {}, { held: { code: 'setting', why: '' } })).q('.rpc-extra'), null);
});

test('a click that starts a held card clears its line', async () => {
  let release;
  const c = await paint(SEQ, { startSequence: () => new Promise((r) => { release = r; }) }, { held: { ...HELD } });
  assert.equal(c.q('.rpc-extra').textContent, HELD.why);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-extra'), null, 'the press clears the held line');
  assert.equal(startLabel(c), 'Starting…');
  release({ ok: true, id: SEQ_ID });
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  c.made.handle.blockChanged(block(SEQ, { state: 'started', sequenceId: SEQ_ID, starting: null, held: null }));
  await settle();
  assert.ok(c.q('.rpc-line[data-line="started"] .rpc-line-act'));
  c.made.handle.blockChanged(block(SEQ, { starting: null, held: null }));
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  c.made.dispose();
});

// Chat flow C16 (p6-t2): a plans-first card. Its one member is the planning run and its top-level workflow is the build
// workflow's. Every reader of the member count says "plans first", never "1 run".
const PF_BRIEF = 'Add team invites: invite by email, an accept page, roles and seat limits. An invite expires after seven days, '
  + 'a resend makes a new link, and pending invites count as seats.';
const PF = Object.freeze({
  type: 'run-sequence', title: 'Team invites', projectKey: 'worca-00000001', projectName: 'worca', projectDir: '/repos/worca',
  workflowId: 'wf_build_it', workflowName: 'Build a plan', steps: ['Implementer', 'Reviewer'], sourceBranch: 'dev',
  pr: { open: null, mode: 'one' }, named: [],
  plansFirst: { workflowId: 'wf_plan_it', workflowName: 'Plan it', steps: ['Split', 'Plan', 'Sweep'] },
  members: [{ position: 1, title: 'Plan: Team invites', brief: PF_BRIEF, workflowId: 'wf_plan_it', dependsOn: [] }],
});
const RUN_COUNT = /\b\d+ runs?\b/;
/** Everything a person reads or hears on the card: its text, every label and every title. */
const spoken = (el) => [el.textContent, ...[el, ...el.querySelectorAll('*')]
  .flatMap((n) => ['aria-label', 'title'].map((a) => n.getAttribute(a) || ''))].join('\n');

test('plans first: the title, the brief with More, "worca · plans first, then Build a plan", the branch line, Start; no "1 run"', async () => {
  const c = await paint(PF);
  assert.equal(c.el.getAttribute('aria-label'), 'Proposal, plans first: Team invites');
  assert.equal(c.q('.rpc-title').textContent, 'Team invites');
  const brief = c.q('.rpc-brief');
  assert.equal(brief.textContent, PF_BRIEF, "the planning run's brief");
  assert.equal(c.q('.rpc-seq-plans'), null, 'no list of plans: none is written yet');
  assert.equal(c.q('.rpc-members'), null);
  const more = c.q('.rpc-more');
  assert.equal(more.getAttribute('aria-controls'), brief.id);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  click(more);
  assert.ok(c.el.hasAttribute('data-expanded'), 'More opens the whole brief');
  assert.equal(more.textContent, 'Less');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  click(more);
  assert.equal(c.el.hasAttribute('data-expanded'), false);
  assert.equal(more.textContent, 'More');
  assert.equal(metaText(c), 'worca · plans first, then Build a plan');
  assert.equal(c.qa('.rpc-steps i').length, 2, "the build workflow's step dots");
  assert.equal(c.q('.rpc-branch-from').textContent, 'dev');
  assert.equal(c.q('.rpc-seq-branches').textContent, 'a branch per plan, each on the one before');
  assert.equal(c.q('.rpc-branch').title, 'dev → a branch per plan, each on the one before');
  assert.deepEqual(c.qa('.rpc-actions button').map((b) => b.textContent), ['Decline', 'Start']);
  assert.doesNotMatch(spoken(c.el), RUN_COUNT);
  click(c.q('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts, [{ id: 'card_00a0c501', opts: {} }]);
  assert.deepEqual(c.rec.announced, ['Starting: plans first']);
  assert.equal(startLabel(c), 'Starting…');
  // A short brief has no More; a card with no title is the planning run's.
  const short = await paint({ ...PF, title: '', members: [{ ...PF.members[0], brief: 'Add team invites.' }] });
  assert.equal(short.q('.rpc-more'), null);
  const box = short.q('.rpc-brief');
  const size = { client: 32, scroll: 48 };
  Object.defineProperty(box, 'clientHeight', { get: () => size.client });
  Object.defineProperty(box, 'scrollHeight', { get: () => size.scroll });
  short.made.handle.relayout();
  assert.equal(short.q('.rpc-more').getAttribute('aria-controls'), box.id, 'a narrow card: the clamped brief overflows, More shows');
  size.scroll = 32;
  short.made.handle.relayout();
  assert.equal(short.q('.rpc-more'), null, 'wide again: it fits, More goes');
  assert.equal(short.q('.rpc-title').textContent, 'Plan: Team invites');
  assert.equal(short.el.getAttribute('aria-label'), 'Proposal, plans first: Plan: Team invites');
});

test('plans first answered: the sequence line (Started runs, the title, View runs); Declined and Undo; no "1 run"', async () => {
  const view = { id: SEQ_ID, title: 'Team invites', state: 'working', pr: null, grow: { state: 'planning', workflowId: 'wf_plan_it' },
    members: [{ position: 1, title: 'Plan: Team invites', state: 'working', run: 'p_m1', plans: true }] };
  const c = await paint(PF, { readSequence: () => view }, { state: 'started', sequenceId: SEQ_ID });
  assert.equal(c.q('.rpc-line-word').textContent, 'Started runs');
  assert.equal(c.q('.rpc-line-title').textContent, 'Team invites');
  assert.equal(c.q('.rpc-line-act').textContent, 'View runs');
  assert.doesNotMatch(spoken(c.el), RUN_COUNT);
  c.made.dispose();
  // Declined with the brief open: the line, then Undo brings back the card with the brief closed.
  const d = await paint(PF);
  click(d.q('.rpc-more'));
  click(d.q('.rpc-decline'));
  await settle();
  d.made.handle.blockChanged(block(PF, { state: 'dismissed' }));
  assert.equal(d.q('.rpc-line-word').textContent, 'Declined');
  assert.equal(d.q('.rpc-line-title').textContent, 'Team invites');
  assert.equal(d.el.hasAttribute('data-expanded'), false);
  assert.equal(d.q('.rpc-more').textContent, 'More');
  assert.doesNotMatch(spoken(d.el), RUN_COUNT);
  d.made.handle.blockChanged(block(PF));
  assert.equal(d.q('.rpc-line'), null);
  assert.equal(d.q('.rpc-full').hidden, false);
  assert.equal(startLabel(d), 'Start');
  // A card with no title: its line names the planning run.
  const untitled = await paint({ ...PF, title: '' }, {}, { state: 'dismissed' });
  assert.equal(untitled.q('.rpc-line-title').textContent, 'Plan: Team invites');
});
