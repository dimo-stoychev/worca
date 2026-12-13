// test/ui-run-proposal-card.test.mjs — plan 05 (05-2b, C9, C11, C14): the four-line run proposal card over the
// fixture's stored blocks and a stub card ctx. The lines, More, the branch line and its "Pick a branch", the extra
// line, the chips, Start (busy, a second press, a refusal), Decline and Advanced's prefill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { runBodyFromCard, scheduleFieldsOf } from '../src/shared/run-card-body.mjs';
import { SOURCE_BRANCH_TEXT } from '../src/shared/chat-source-branch.mjs';
import { NEEDS_REPO_NOTE } from '../src/shared/no-project.mjs';
import { RUN_PROPOSAL_BUILDER, buildRunProposalCard, buildRunSequenceCard, prefillFromProposal, registerRunProposalCard } from '../ui/public/chat/run-proposal-card.mjs';
import { chatCardBuilder, _resetChatExtensions } from '../ui/public/chat/extensions.mjs';
import { iconSvg } from '../ui/public/icons.mjs';
import {
  IMPLEMENT_REVIEW, PROJECT_CARD, SCHEDULED_CARD, ISSUE_CARD, MODELS_CARD, WARNING_CARD, LARGE_CARD, WORKSPACE_CARD,
  proposalBlock,
} from './fixtures/run-proposal-card.mjs';

const TID = 'ask_00000001';
const DEFAULTS = Object.freeze({ engine: 'claude', execEnv: 'local', prOpen: 'draft', guardrails: 'normal',
  chatSourceBranch: { mode: 'current', source: 'default', needs: [] } });
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setTimeout(r, 0)); };

/** A stub card ctx: every call is recorded; each member's answer can be replaced. */
function makeCtx(over = {}) {
  const dom = new JSDOM('<!doctype html><html><body><main id="m"></main></body></html>', { url: 'http://localhost/' });
  const doc = dom.window.document;
  if (over.git === false) doc.documentElement.dataset.git = 'off';
  const rec = { starts: [], posts: [], announced: [], opened: [], confirms: [], focused: 0, branchReads: [], branchOpts: [], defaultsReads: [] };
  const ctx = {
    doc, win: dom.window,
    threadId: () => TID,
    announce: (t) => rec.announced.push(t),
    focusComposer: () => { rec.focused += 1; },
    postCard: async (block, body) => { rec.posts.push({ id: block.id, body }); return over.postCard ? over.postCard(body) : {}; },
    startRun: async (body) => { rec.starts.push(body); return over.startRun ? over.startRun(body, rec.starts.length) : { ok: true, data: { runId: 'run-1' } }; },
    runDefaults: async (target) => { rec.defaultsReads.push(target); return over.runDefaults ? over.runDefaults(target) : DEFAULTS; },
    tagRules: async () => (over.tagRules ? over.tagRules() : { dims: [], enforce: false }),
    branchesOf: async (dir, opts) => { rec.branchReads.push(dir); if (opts) rec.branchOpts.push(opts); return over.branchesOf ? over.branchesOf(dir) : { status: 'ok', branches: ['main', 'dev'], current: 'main' }; },
    ...(over.cardPicks ? { cardPicks: over.cardPicks } : {}),
    cardOptions: async () => ({ projects: [{ path: '/repos/shareloom-app', name: 'shareloom-app', vcs: over.vcs || 'git' }],
      workflows: [{ ...IMPLEMENT_REVIEW, needsRepo: true }, { id: 'wf_auto', name: 'Auto', auto: true }],
      guardrails: [{ id: 'normal', name: 'Normal' }, { id: 'secure', name: 'Strict' }], workspaces: [], guardrailsDefault: 'normal' }),
    cardExtras: async (attachments) => (over.cardExtras ? over.cardExtras(attachments) : { extras: (attachments || []).map((a) => ({ name: a.name, dataBase64: 'eA==' })) }),
    requirementsFor: () => (over.requirements || []),
    openNewRun: (p) => rec.opened.push(p),
    confirm: async (o) => { rec.confirms.push(o); return over.confirm === undefined ? true : over.confirm; },
  };
  return { ctx, rec, doc, dom };
}

async function paint(card, over = {}, blockOpts = {}) {
  const t = makeCtx(over);
  const block = proposalBlock(card, blockOpts);
  const made = buildRunProposalCard(block, t.ctx);
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  return { ...t, block, made, el: made.el, q: (s) => made.el.querySelector(s), qa: (s) => [...made.el.querySelectorAll(s)] };
}
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.Event('click', { bubbles: true }));
const label = (c) => c.q('.rpc-start-label').textContent;

test('the registry key is not a card type; register puts the builder under it', () => {
  assert.equal(RUN_PROPOSAL_BUILDER, 'run-proposal');
  _resetChatExtensions();
  registerRunProposalCard();
  assert.equal(chatCardBuilder(RUN_PROPOSAL_BUILDER), buildRunProposalCard);
  _resetChatExtensions();
});

test('the four lines: title, brief, project · workflow with its step dots, main → fix/duplicate-invites', async () => {
  const c = await paint(PROJECT_CARD);
  assert.equal(c.el.tagName, 'ARTICLE');
  assert.ok(c.el.classList.contains('rpc-card'));
  assert.equal(c.el.dataset.state, 'proposed');
  assert.equal(c.el.dataset.cardId, 'card_00a0c001');
  assert.equal(c.el.getAttribute('aria-label'), 'Run proposal: Fix duplicate invites on the share sheet');
  assert.equal(c.q('.rpc-title').textContent, 'Fix duplicate invites on the share sheet');
  assert.equal(c.q('.rpc-title').title, 'Fix duplicate invites on the share sheet');
  assert.equal(c.q('.rpc-brief').textContent, PROJECT_CARD.brief);
  assert.equal(c.q('.rpc-target').textContent, 'shareloom-app');
  assert.equal(c.q('.rpc-sep').getAttribute('aria-hidden'), 'true');
  assert.equal(c.q('.rpc-wf').textContent, 'Implement ⇄ review');
  assert.equal(c.qa('.rpc-steps i').length, 2);
  assert.ok(c.qa('.rpc-steps i').every((i) => i.classList.contains('rpc-dot')));
  assert.equal(c.q('.rpc-steps').getAttribute('aria-hidden'), 'true');
  assert.equal(c.q('.rpc-steps').title, 'Implementer, Reviewer');
  const br = c.q('.rpc-branch');
  assert.equal(br.title, 'main → fix/duplicate-invites');
  assert.equal(c.q('.rpc-branch-from').textContent, 'main');
  assert.equal(c.q('.rpc-branch-head').textContent, 'fix/duplicate');
  assert.equal(c.q('.rpc-branch-tail').textContent, '-invites');
  assert.equal(c.q('.rpc-branch-arrow'), null, 'two rows: no arrow');
  assert.equal(c.q('.rpc-branch .sr-only').textContent, ' to ');
  assert.equal(c.q('.rpc-extra'), null, 'no extra line: nothing applies');
  assert.equal(c.q('.rpc-chips'), null, 'no chips at the defaults');
  assert.deepEqual(c.qa('.rpc-actions button').map((b) => b.textContent), ['Advanced', 'Decline', 'Start']);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
});

test('Auto has one step dot; a workflow the list lacks still has one', async () => {
  const c = await paint(LARGE_CARD);
  assert.equal(c.qa('.rpc-steps i').length, 1);
  assert.equal(c.q('.rpc-wf').textContent, 'Auto');
  const note = c.q('.rpc-extra');
  assert.ok(note.classList.contains('is-note'));
  assert.equal(note.textContent, LARGE_CARD.note);
});

test('More shows for the long brief, toggles Less and aria-expanded; a 60-character brief has none', async () => {
  const c = await paint(PROJECT_CARD);
  const more = c.q('.rpc-more');
  assert.ok(more, 'More for a brief over 140 characters');
  assert.equal(more.getAttribute('aria-controls'), c.q('.rpc-brief').id);
  assert.equal(c.q('.rpc-brief').id, 'card_00a0c001-brief');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  click(more);
  assert.equal(more.textContent, 'Less');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.ok(c.el.hasAttribute('data-expanded'));
  click(more);
  assert.equal(more.textContent, 'More');
  assert.equal(c.el.hasAttribute('data-expanded'), false);
  const short = await paint({ ...PROJECT_CARD, brief: 'Stop the share sheet from sending a second invite on a tap.' });
  assert.equal(short.q('.rpc-more'), null);
  const lines = await paint({ ...PROJECT_CARD, brief: 'One line.\nTwo lines.' });
  assert.ok(lines.q('.rpc-more'), 'a line break: More');
});

test('Start posts runBodyFromCard + extras + requirements and no guardrailsId; the card reads starting', async () => {
  const card = { ...PROJECT_CARD, attachments: [{ id: 'att_00000001', name: 'notes.md', bytes: 5, kind: 'text' }] };
  let release;
  const c = await paint(card, { requirements: [{ seq: 1 }], startRun: () => new Promise((r) => { release = r; }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  const want = { ...runBodyFromCard(card, { threadId: TID, cardId: 'card_00a0c001' }), extras: [{ name: 'notes.md', dataBase64: 'eA==' }], requirements: [{ seq: 1 }] };
  assert.deepEqual(c.rec.starts[0], want);
  assert.equal('guardrailsId' in c.rec.starts[0], false);
  assert.equal(c.el.dataset.state, 'starting');
  const start = c.q('.rpc-start');
  assert.equal(label(c), 'Starting…');
  assert.ok(start.hasAttribute('data-busy'));
  assert.equal(start.getAttribute('aria-disabled'), 'true');
  assert.deepEqual(c.rec.announced, ['Starting the run']);
  // The others are inert while it starts: Decline and Advanced do nothing.
  click(c.q('.rpc-decline'));
  click(c.q('.rpc-adv'));
  await settle();
  assert.equal(c.rec.posts.length, 0);
  assert.equal(c.rec.opened.length, 0);
  release({ ok: true, data: { runId: 'run-1' } });
  await settle();
  assert.equal(c.el.dataset.state, 'starting', 'success changes nothing: the flip frame does');
});

test('a second press while starting posts nothing and keeps the busy look', async () => {
  let release;
  const c = await paint(PROJECT_CARD, { startRun: () => new Promise((r) => { release = r; }) });
  click(c.q('.rpc-start'));
  await settle();
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  assert.equal(label(c), 'Starting…');
  assert.ok(c.q('.rpc-start').hasAttribute('data-busy'));
  assert.equal(c.el.dataset.state, 'starting');
  release({ ok: true, data: {} });
  await settle();
});

test('a refusal restores the card and shows its text on a role=status line; Start is on again', async () => {
  const c = await paint(WARNING_CARD, { startRun: () => ({ ok: false, error: 'total cost limit reached' }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.el.dataset.state, 'proposed');
  assert.equal(label(c), 'Start');
  assert.equal(c.q('.rpc-start').hasAttribute('data-busy'), false);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  const line = c.q('.rpc-extra');
  assert.equal(line.getAttribute('role'), 'status');
  assert.ok(line.classList.contains('is-warn'));
  assert.equal(line.textContent, 'total cost limit reached', 'the refusal comes before the card warning');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 2, 'Start presses again');
});

test('a network failure reads the house words (actionError), never a new sentence', async () => {
  const c = await paint(PROJECT_CARD, { startRun: () => ({ ok: false, error: 'network error', cause: new TypeError('Failed to fetch') }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.match(c.q('.rpc-extra').textContent, /^Could not start the run: Worca's server could not be reached\. /);
});

test('Decline posts dismissed and announces; the focus is the dismissed line\'s (Undo), never the composer (C9g, 05-3)', async () => {
  const c = await paint(PROJECT_CARD);
  click(c.q('.rpc-decline'));
  await settle();
  assert.deepEqual(c.rec.posts, [{ id: 'card_00a0c001', body: { state: 'dismissed' } }]);
  assert.deepEqual(c.rec.announced, ['Proposal declined']);
  assert.equal(c.rec.focused, 0, 'review cycle 1, issue 7: the line takes the focus when it paints');
  assert.equal(c.rec.starts.length, 0);
});

test('Start while Decline\'s POST is out posts nothing (review cycle 1, issue 8c)', async () => {
  let release;
  const c = await paint(PROJECT_CARD, { postCard: () => new Promise((r) => { release = r; }) });
  click(c.q('.rpc-decline'));
  await settle();
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 0);
  release({});
  await settle();
});

test('a new press clears the last refusal (review cycle 1, issue 8f)', async () => {
  let release = null;
  const c = await paint(PROJECT_CARD, { startRun: (b, n) => (n === 1 ? { ok: false, error: 'the workflow is gone' } : new Promise((r) => { release = r; })) });
  click(c.q('.rpc-start'));
  await settle();
  assert.match(c.q('.rpc-extra').textContent, /the workflow is gone/);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 2);
  assert.equal(c.q('.rpc-extra'), null, 'the old refusal is gone while the new start is out');
  release({ ok: true });
  await settle();
});

test('scheduled: Schedule · Weekdays 02:00, busy Scheduling…', async () => {
  let release;
  const c = await paint(SCHEDULED_CARD, { startRun: () => new Promise((r) => { release = r; }) });
  assert.equal(label(c), 'Schedule · Weekdays 02:00');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(label(c), 'Scheduling…');
  assert.deepEqual(c.rec.announced, ['Scheduling the run']);
  assert.deepEqual(c.rec.starts[0].repeat.rule.weekdays, ['mo', 'tu', 'we', 'th', 'fr']);
  release({ ok: true, data: {} });
  await settle();
});

test('after the run before it, on its branch: no picker, no branch row, no branch in the body', async () => {
  const card = { ...PROJECT_CARD, sourceBranch: null,
    schedule: { kind: 'after', after: { kind: 'run', id: 'p_1', title: 'Bump deps' }, policy: 'done', sourceFromPrevious: true } };
  const c = await paint(card, { runDefaults: () => ({ ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'k', name: 'shareloom-app' }] } }) });
  assert.equal(c.q('.rpc-pick-branch'), null);
  assert.equal(c.q('.rpc-extra'), null);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  assert.equal('sourceBranch' in c.rec.starts[0], false);
  assert.equal(c.rec.starts[0].sourceFromPrevious, true);
});

test('issue: the #517 chip and the task title, no More', async () => {
  const c = await paint(ISSUE_CARD);
  assert.equal(c.q('.rpc-issue .rpc-chip').textContent, '#517');
  const a = c.q('.rpc-issue a');
  assert.equal(a.textContent, 'App crashes when sharing an album offline');
  assert.equal(a.href, 'https://github.com/shareloom/shareloom-app/issues/517');
  assert.equal(a.target, '_blank');
  assert.equal(c.q('.rpc-more'), null);
  assert.equal(c.q('.rpc-brief'), null);
  const plainId = await paint({ ...ISSUE_CARD, source: { ...ISSUE_CARD.source, taskId: 'PROJ-9', url: 'javascript:alert(1)' } });
  assert.equal(plainId.q('.rpc-issue .rpc-chip').textContent, 'PROJ-9');
  assert.equal(plainId.q('.rpc-issue a'), null, 'no link to a non-http url');
});

// 05-4 (plan 05 C12, PC12): a plan stands in for the brief on line 2, the way an issue does.
const RUN_PLAN = Object.freeze({ from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', runTitle: 'Plan the Copy link button',
  path: 'p1t1-plan.md', files: [] });
const FILE_PLAN = Object.freeze({ from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] });
const PLAN_TEXT = '# Billing page\n\nAdd the billing page to the account settings. It lists the invoices.\n\n## Steps\n\n1. The route.';
const TEXT_PLAN = Object.freeze({ from: 'text', name: 'plan.md', files: [], first: 'Add the billing page to the account settings.', text: PLAN_TEXT });
const planCard = (plan, over = {}) => ({ ...PROJECT_CARD, brief: '', title: 'Billing page', plan, ...over });

test('a run\'s plan: chip p1t1-plan.md, "from Plan the Copy link button", the chip opens the file', async () => {
  const opened = [];
  const c = await paint(planCard(RUN_PLAN, { brief: 'Build it as written.' }));
  c.ctx.openArtifact = (ref, artifact) => opened.push([ref, artifact]);
  assert.equal(c.q('.rpc-brief'), null, 'the plan is line 2, in place of the brief');
  assert.equal(c.q('.rpc-more'), null);
  const open = c.q('.rpc-plan .rpc-plan-open');
  assert.equal(open.tagName, 'BUTTON', 'a run\'s file opens: the chip is pressable');
  assert.equal(open.type, 'button');
  assert.equal(open.classList.contains('badge'), false, 'a pressable chip is a link, never a button.badge (Δ3)');
  assert.ok(open.classList.contains('link-btn'));
  assert.ok(open.querySelector('.ic'), 'the file icon');
  assert.equal(open.textContent, 'p1t1-plan.md');
  assert.equal(c.q('.rpc-plan-from').textContent, 'from Plan the Copy link button');
  click(open);
  assert.deepEqual(opened, [[{ pipelineId: '3f9a1c2e' }, { relPath: 'p1t1-plan.md', kind: 'plan' }]]);
  const untitled = await paint(planCard({ ...RUN_PLAN, runTitle: undefined }));
  assert.equal(untitled.q('.rpc-plan-from').textContent, 'from run 3f9a1c2e');
});

test('a file plan: in the checkout', async () => {
  const c = await paint(planCard(FILE_PLAN));
  assert.equal(c.q('.rpc-plan-open'), null, 'no run yet: the name is plain text');
  const chip = c.q('.rpc-plan .rpc-chip');
  assert.ok(chip.classList.contains('badge'));
  assert.ok(chip.querySelector('.ic'));
  assert.equal(chip.textContent, 'billing-page.md');
  assert.equal(c.q('.rpc-plan-from').textContent, 'in the checkout');
  assert.equal(c.q('.rpc-more'), null);
  assert.equal(c.q('.rpc-brief'), null);
});

test('a text plan: chip Plan, its first sentence, More shows the text', async () => {
  const c = await paint(planCard(TEXT_PLAN));
  assert.equal(c.q('.rpc-plan .rpc-chip').textContent, 'Plan');
  assert.equal(c.q('.rpc-plan-open'), null);
  const text = c.q('.rpc-plan-text');
  assert.equal(text.textContent, TEXT_PLAN.first);
  const more = c.q('.rpc-plan .rpc-more');
  assert.equal(more.getAttribute('aria-controls'), text.id);
  assert.equal(text.id, 'card_00a0c001-plan');
  click(more);
  assert.equal(text.textContent, PLAN_TEXT);
  assert.equal(more.textContent, 'Less');
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  assert.ok(c.el.hasAttribute('data-expanded'));
  click(more);
  assert.equal(text.textContent, TEXT_PLAN.first);
  assert.equal(more.textContent, 'More');
  assert.equal(more.getAttribute('aria-expanded'), 'false');
  // A plan that is its first sentence has nothing more to show.
  const short = await paint(planCard({ ...TEXT_PLAN, first: 'Do it.', text: 'Do it.' }));
  assert.equal(short.q('.rpc-more'), null);
  assert.equal(short.q('.rpc-plan-text').textContent, 'Do it.');
});

test('1 file chip from plan.files', async () => {
  const c = await paint(planCard({ ...RUN_PLAN, files: ['team-accounts.fig'] }));
  const chips = c.qa('.rpc-chips .rpc-chip');
  assert.deepEqual(chips.map((x) => x.textContent), ['1 file']);
  assert.equal(chips[0].title, 'team-accounts.fig');
});

test('05-6: Advanced shows on a plan card and hands the plan over, its brief as the pane\'s Request', async () => {
  const sends = { run: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] }, file: { file: 'plans/billing-page.md' }, text: { text: PLAN_TEXT } };
  const shows = { run: { name: 'p1t1-plan.md', runTitle: 'Plan the Copy link button' }, file: { name: 'billing-page.md' }, text: { name: 'plan.md' } };
  for (const plan of [{ ...RUN_PLAN, files: ['team-accounts.fig'] }, FILE_PLAN, TEXT_PLAN]) {
    const c = await paint(planCard(plan, { brief: 'Leave out the invoices.' }));
    assert.deepEqual(c.qa('.rpc-actions button').map((b) => b.textContent), ['Advanced', 'Decline', 'Start'], plan.from);
    click(c.q('.rpc-adv'));
    await settle();
    assert.equal(c.rec.opened.length, 1, plan.from);
    const p = c.rec.opened[0];
    assert.deepEqual(p.plan, sends[plan.from], plan.from);
    assert.deepEqual(p.planShow, shows[plan.from], plan.from);
    assert.equal(p.prompt, 'Leave out the invoices.', 'the brief rides as the request beside the plan');
  }
  // A plan card with no brief hands over no request.
  const bare = await paint(planCard(FILE_PLAN));
  click(bare.q('.rpc-adv'));
  await settle();
  assert.equal(bare.rec.opened[0].prompt, '');
});

test('Start on a plan card posts runBodyFromCard: the plan, no prompt', async () => {
  const card = planCard(RUN_PLAN);
  const c = await paint(card);
  click(c.q('.rpc-start'));
  await settle();
  assert.deepEqual(c.rec.starts, [runBodyFromCard(card, { threadId: TID, cardId: 'card_00a0c001' })]);
  assert.deepEqual(c.rec.starts[0].plan, { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } });
  assert.equal('prompt' in c.rec.starts[0], false);
});

test('workspace: shareloom · 3 repos with the members in title; its source "current branches"', async () => {
  const c = await paint({ ...WORKSPACE_CARD, sourceBranch: null });
  assert.equal(c.q('.rpc-target').textContent, 'shareloom · 3 repos');
  assert.equal(c.q('.rpc-target').title, 'shareloom-ios, shareloom-api, shareloom-app');
  assert.equal(c.q('.rpc-branch-from').textContent, 'current branches');
  const named = await paint({ ...WORKSPACE_CARD, sourceBranchByKey: { 'shareloom-api-0a1b2c3f': 'release' } });
  assert.equal(named.q('.rpc-branch-from').textContent, 'main');
  assert.match(named.q('.rpc-branch').title, /shareloom-api: release/);
  assert.deepEqual(named.q('.rpc-branch-head').textContent + named.q('.rpc-branch-tail').textContent, WORKSPACE_CARD.featureBranch);
});

test('custom models: the chip 2 custom models, named by the agents', async () => {
  const c = await paint(MODELS_CARD);
  const chips = c.qa('.rpc-chips .rpc-chip');
  assert.equal(c.q('.rpc-chips').getAttribute('role'), 'list');
  assert.equal(c.q('.rpc-chips').getAttribute('aria-label'), 'Changed from the defaults');
  assert.deepEqual(chips.map((x) => x.textContent), ['2 custom models']);
  assert.equal(chips[0].getAttribute('role'), 'listitem');
  assert.equal(chips[0].title, 'Implementer: claude-opus-5-5 · Reviewer: claude-opus-5-5');
  assert.ok(chips[0].querySelector('.ic'), 'the chip leads with its icon');
});

test('five chips show three and +2', async () => {
  const card = { ...PROJECT_CARD, engine: 'codex', execEnv: 'e2b', guardrailsId: 'secure', tags: ['kind:spike'],
    pr: { open: 'none' }, named: ['engine', 'execEnv', 'guardrails', 'pr', 'tags'] };
  const c = await paint(card);
  const chips = c.qa('.rpc-chips .rpc-chip').map((x) => x.textContent);
  assert.equal(chips.length, 4);
  assert.equal(chips[2], 'Strict guardrails');
  assert.equal(chips[3], '+2');
  assert.equal(c.qa('.rpc-chips .rpc-chip')[3].title, 'No PR, 1 tag');
});

test("warning: the card's sentence in amber above the buttons, Start on", async () => {
  const c = await paint(WARNING_CARD);
  const line = c.q('.rpc-extra');
  assert.ok(line.classList.contains('is-warn'));
  assert.equal(line.textContent, "Implementer uses Claude Opus 5.5: premium, and outside your team's model policy.");
  assert.equal(line.nextElementSibling, c.q('.rpc-actions'));
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  const src = await paint({ ...PROJECT_CARD, sourceWarning: 'main is 3 commits behind origin' });
  assert.equal(src.q('.rpc-extra').textContent, 'Main is 3 commits behind origin');
});

test('a branch needed: Pick a branch, the warning line, Start aria-disabled; a pick sends sourceBranch', async () => {
  const ask = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'shareloom-app-0a1b2c3d', name: 'shareloom-app' }] } };
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask });
  const pick = c.q('.rpc-pick-branch');
  assert.ok(pick);
  assert.equal(pick.textContent, 'Pick a branch');
  assert.equal(pick.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(c.q('.rpc-extra').textContent, SOURCE_BRANCH_TEXT.pick);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 0, 'Start waits for the pick');
  click(pick);
  await settle();
  const pop = c.doc.querySelector('.rpc-tree-pop');
  assert.equal(pop.getAttribute('aria-label'), 'Source branch');
  const items = [...pop.querySelectorAll('.rpc-tree-leaf[data-from="local"]')];
  assert.deepEqual(items.map((b) => b.dataset.name), ['main', 'dev']);
  click(items[1]);
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'dev');
  assert.equal(c.q('.rpc-extra'), null);
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts[0].sourceBranch, 'dev');
  assert.equal('syncBeforeStart' in c.rec.starts[0], false, 'a local pick leaves the sync to the project');
});

// #1854 (dev's fix on the card this one replaced): a choice of one is no choice.
test('a branch needed in a project with one branch: it is picked and Start is on; two branches wait; Auto picks nothing', async () => {
  const ask = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'shareloom-app-0a1b2c3d', name: 'shareloom-app' }] } };
  const one = () => ({ status: 'ok', branches: ['main'], current: 'main' });
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask, branchesOf: one });
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'main');
  assert.equal(c.q('.rpc-extra'), null, 'no "Pick a branch" line');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts[0].sourceBranch, 'main');
  const two = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask });
  await settle();
  assert.equal(two.q('.rpc-pick-branch').textContent, 'Pick a branch', 'two branches: the person picks');
  assert.equal(two.q('.rpc-start').getAttribute('aria-disabled'), 'true');
  const auto = await paint({ ...PROJECT_CARD, sourceBranch: null }, { branchesOf: one });
  await settle();
  click(auto.q('.rpc-start'));
  await settle();
  assert.equal(auto.rec.starts[0].sourceBranch, undefined, 'Auto follows the checked-out branch: no named pick');
});

// #1820: a failed defaults read holds nothing back; the server checks the source branch again at Start.
test('the branch gate: Start waits while it loads; a failed defaults read asks for nothing, and Start still sends no branch', async () => {
  let answer;
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => new Promise((r) => { answer = r; }) });
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true', 'loading: Start waits');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 0);
  answer(null);
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'main', 'a failed read asks for nothing: the checked-out branch');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  assert.equal(c.rec.starts[0].sourceBranch, undefined, 'no branch: the server decides');
  const named = await paint(PROJECT_CARD, { runDefaults: () => new Promise(() => {}) });
  assert.equal(named.q('.rpc-start').getAttribute('aria-disabled'), null, 'a named branch never waits for the gate');
});

test('fixed mode names the fixed branch and asks nothing; Start sends no branch (the server fills it)', async () => {
  const fixed = { ...DEFAULTS, chatSourceBranch: { mode: 'fixed', source: 'project', branch: 'release/x', needs: [] } };
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => fixed });
  assert.equal(c.q('.rpc-branch-from').textContent, 'Fixed branch: release/x');
  assert.equal(c.q('.rpc-pick-branch').textContent, 'Fixed branch: release/x', 'the source can still be changed');
  assert.deepEqual(c.rec.branchReads, [], 'the checked-out branch is never read');
  assert.match(c.q('.rpc-branch').title, /^Fixed branch: release\/x → /);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 1);
  assert.equal(c.rec.starts[0].sourceBranch, undefined);
  const named = await paint(PROJECT_CARD, { runDefaults: () => fixed });
  assert.equal(named.q('.rpc-branch-from').textContent, 'main', 'a card that names its branch keeps it');
});

test('no need: the source is the checked-out branch, "current branch" until it lands', async () => {
  let answer;
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { branchesOf: () => new Promise((r) => { answer = r; }) });
  assert.equal(c.q('.rpc-branch-from').textContent, 'current branch');
  answer({ status: 'ok', branches: ['main', 'trunk'], current: 'trunk' });
  await settle();
  assert.equal(c.q('.rpc-branch-from').textContent, 'trunk');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null);
});

test('a source-branch-required refusal shows the pick state instead of the error', async () => {
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { startRun: () => ({ ok: false, error: 'pick', code: 'source-branch-required', members: [] }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-extra').textContent, SOURCE_BRANCH_TEXT.pick);
  assert.ok(c.q('.rpc-pick-branch'));
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
});

test('a workspace needing member branches sends the person to Advanced', async () => {
  const needs = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [
    { key: 'shareloom-ios-0a1b2c3e', name: 'shareloom-ios' }, { key: 'shareloom-api-0a1b2c3f', name: 'shareloom-api' }] } };
  const c = await paint({ ...WORKSPACE_CARD, sourceBranch: null, sourceBranchByKey: { 'shareloom-api-0a1b2c3f': 'release' } }, { runDefaults: () => needs });
  assert.equal(c.q('.rpc-extra').textContent, 'Pick a source branch for: shareloom-ios. Advanced has the branches.');
  assert.equal(c.q('.rpc-pick-branch'), null, 'no picker on a workspace');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
  const ok = await paint(WORKSPACE_CARD, { runDefaults: () => needs });
  assert.equal(ok.q('.rpc-extra'), null, 'the card names a branch for all');

  // #1820: a failed defaults read asks no member for a branch; the server checks again at Start.
  const failed = await paint({ ...WORKSPACE_CARD, sourceBranch: null }, { runDefaults: () => null });
  assert.equal(failed.q('.rpc-extra'), null, 'a failed read names no member');
  assert.equal(failed.q('.rpc-start').getAttribute('aria-disabled'), null);
});

test('enforced tags missing: the line and Start off', async () => {
  const dims = [{ key: 'team', label: 'Team', values: ['web'], required: true }];
  const c = await paint(PROJECT_CARD, { tagRules: () => ({ dims, enforce: true }) });
  assert.equal(c.q('.rpc-extra').textContent, 'Add Team to start. Advanced has the tags.');
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), 'true');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 0);
  const lax = await paint(PROJECT_CARD, { tagRules: () => ({ dims, enforce: false }) });
  assert.equal(lax.q('.rpc-extra'), null);
});

test('No project: meta No project, no branch line, the repo warning when the workflow needs one', async () => {
  const none = { ...PROJECT_CARD, target: 'none', projectKey: null, projectName: null, projectDir: null, sourceBranch: null, featureBranch: null };
  const c = await paint(none);
  assert.equal(c.q('.rpc-target').textContent, 'No project');
  assert.equal(c.q('.rpc-branch'), null);
  assert.equal(c.q('.rpc-extra').textContent, NEEDS_REPO_NOTE);
  assert.deepEqual(c.rec.defaultsReads, [{}]);
});

test('git off, or a Folder project: no branch line', async () => {
  assert.equal((await paint(PROJECT_CARD, { git: false })).q('.rpc-branch'), null);
  assert.equal((await paint(PROJECT_CARD, { vcs: 'none' })).q('.rpc-branch'), null);
});

test('Advanced opens New run with the C14 keys and the card link; a card with nodes no longer asks', async () => {
  const card = { ...PROJECT_CARD, tags: ['kind:spike'], attachments: [{ id: 'att_00000001', name: 'notes.md', bytes: 5 }] };
  const c = await paint(card);
  click(c.q('.rpc-adv'));
  await settle();
  assert.deepEqual(c.rec.opened, [{
    target: 'project', workflowId: IMPLEMENT_REVIEW.id, guardrailsId: 'normal', prompt: PROJECT_CARD.brief, title: PROJECT_CARD.title,
    featureBranch: 'fix/duplicate-invites', memoryScope: null, engine: null, execEnv: null, tags: ['kind:spike'],
    sourceBranch: 'main', projectDir: '/repos/shareloom-app', extras: [{ name: 'notes.md', dataBase64: 'eA==' }],
    askLink: { threadId: TID, cardId: 'card_00a0c001' },
  }]);
  assert.equal(c.rec.confirms.length, 0);
  // 05-6: the model picks come along as a rerun hold with no run id, so the question that said they would not goes.
  const m = await paint(MODELS_CARD, { confirm: false });
  click(m.q('.rpc-adv'));
  await settle();
  assert.equal(m.rec.confirms.length, 0);
  assert.equal(m.rec.opened.length, 1);
  assert.deepEqual(m.rec.opened[0].rerun, {
    runId: null, label: null, setup: { workflowId: IMPLEMENT_REVIEW.id, overlay: { nodes: MODELS_CARD.nodes } },
    broken: [], missing: [], extrasLost: false, restored: [], lost: [],
  });
});

test('05-6 keys: the PR choice (a stored slices mode is dropped, M5), the schedule through scheduleFieldsOf, the requirements', async () => {
  const { ctx } = makeCtx({ requirements: [{ seq: 7 }, { seq: 9 }] });
  const p = await prefillFromProposal(proposalBlock({ ...SCHEDULED_CARD, pr: { open: 'draft', slices: 'one' }, named: ['pr'] }), ctx);
  assert.deepEqual(p.pr, { open: 'draft' });
  assert.deepEqual(p.schedule, scheduleFieldsOf(SCHEDULED_CARD.schedule));
  assert.deepEqual(p.requirements, [{ seq: 7 }, { seq: 9 }]);
  assert.equal('rerun' in p, false, 'no picks: no hold');
  assert.equal('presetId' in p, false);
  // A workspace keeps the open choice too; No project has no PR at all.
  const ws = await prefillFromProposal(proposalBlock({ ...WORKSPACE_CARD, pr: { open: 'ready', slices: 'one' } }), ctx);
  assert.deepEqual(ws.pr, { open: 'ready' });
  const none = await prefillFromProposal(proposalBlock({ ...PROJECT_CARD, target: 'none', projectKey: null, projectDir: null, pr: { open: 'draft' } }), ctx);
  assert.equal('pr' in none, false);
  // A card with neither: no keys.
  const plain = await prefillFromProposal(proposalBlock(PROJECT_CARD), makeCtx().ctx);
  for (const k of ['pr', 'schedule', 'requirements', 'rerun', 'presetId', 'plan']) assert.equal(k in plain, false, k);
});

test('05-6 keys: a card with a preset hands over the preset alone, no models hold', async () => {
  const { ctx } = makeCtx();
  const card = { ...MODELS_CARD, preset: { id: 'rp_0a1b2c3d', workflowId: IMPLEMENT_REVIEW.id, setup: { overlay: { nodes: { n_impl: { model: 'claude-opus-5-5', effort: 'high' } } } } }, named: ['models', 'preset'] };
  const p = await prefillFromProposal(proposalBlock(card), ctx);
  assert.equal(p.presetId, 'rp_0a1b2c3d');
  assert.equal('rerun' in p, false);
});

test('05-6 keys: the card link names the chat read before the first await; the requirements too', async () => {
  let thread = TID;
  let reqThread = null;
  const { ctx } = makeCtx();
  ctx.threadId = () => thread;
  ctx.requirementsFor = () => { reqThread = thread; return [{ seq: 3 }]; };
  let release;
  ctx.runDefaults = () => new Promise((r) => { release = () => r(DEFAULTS); });
  const pending = prefillFromProposal(proposalBlock(PROJECT_CARD), ctx);
  thread = 'ask_00000002';   // a chat switch while the defaults read is out
  release();
  const p = await pending;
  assert.deepEqual(p.askLink, { threadId: TID, cardId: 'card_00a0c001' });
  assert.equal(reqThread, TID, 'the requirements are read in the card\'s chat');
  assert.deepEqual(p.requirements, [{ seq: 3 }]);
});

test('prefillFromProposal: a named guardrail set rides as named; a workspace; No project has no feature branch', async () => {
  const { ctx } = makeCtx();
  const secure = await prefillFromProposal(proposalBlock({ ...PROJECT_CARD, guardrailsId: 'secure', named: ['guardrails'], sameAsSource: true }), ctx);
  assert.equal(secure.guardrailsId, 'secure');
  assert.equal(secure.sameAsSource, true);
  const ws = await prefillFromProposal(proposalBlock({ ...WORKSPACE_CARD, sourceBranchByKey: { 'shareloom-api-0a1b2c3f': 'release' } }), ctx);
  assert.equal(ws.target, 'workspace');
  assert.equal(ws.workspaceId, 'ws_5a1e0c0d');
  assert.deepEqual(ws.sourceBranchByKey, { 'shareloom-api-0a1b2c3f': 'release' });
  assert.equal('projectDir' in ws, false);
  const none = await prefillFromProposal(proposalBlock({ ...PROJECT_CARD, target: 'none', projectKey: null, projectDir: null }), ctx);
  assert.equal(none.target, 'none');
  assert.equal('featureBranch' in none, false);
  const picked = await prefillFromProposal(proposalBlock({ ...PROJECT_CARD, sourceBranch: null }), ctx, { sourceBranch: 'dev' });
  assert.equal(picked.sourceBranch, 'dev');
});

test('no Advanced on a tracker card', async () => {
  const c = await paint(ISSUE_CARD);
  assert.equal(c.q('.rpc-adv'), null);
  assert.deepEqual(c.qa('.rpc-actions button').map((b) => b.textContent), ['Decline', 'Start']);
});

test('no Shaper control anywhere: no button whose text names Shape or Shaper', async () => {
  for (const card of [PROJECT_CARD, SCHEDULED_CARD, ISSUE_CARD, MODELS_CARD, WARNING_CARD, LARGE_CARD, WORKSPACE_CARD]) {
    const c = await paint(card);
    assert.deepEqual(c.qa('button').filter((b) => /shap/i.test(b.textContent)).map((b) => b.textContent), [], card.title);
  }
});

// ---- the branch block: two rows, and a source the person can change ----

const REMOTE = { name: 'origin', branches: ['main', 'dev', 'release/2'] };
const withRemote = () => ({ status: 'ok', branches: ['main', 'dev'], current: 'main', remote: REMOTE });
const leaf = (c, from, name) => c.doc.querySelector(`.rpc-tree-leaf[data-from="${from}"][data-name="${name}"]`);

const dots = (svg) => [...svg.querySelectorAll('circle')].map((d) => [d.getAttribute('cx'), d.getAttribute('cy')]);

test('the branch block is two rows beside one drawing, one dot per row; another branch: its dot is on a line of its own', async () => {
  const c = await paint(PROJECT_CARD);
  const rows = c.qa('.rpc-branch > .rpc-branch-row');
  assert.equal(rows.length, 2);
  assert.ok(rows[0].classList.contains('is-from') && rows[1].classList.contains('is-to'));
  assert.equal(rows[0].querySelector('.rpc-branch-from').textContent, 'main');
  assert.equal(rows[1].querySelector('.rpc-branch-to').textContent, 'fix/duplicate-invites');
  assert.equal(rows[0].querySelector('.rpc-branch-to'), null);
  const graph = c.q('.rpc-branch > .rpc-branch-graph');
  assert.equal(graph.getAttribute('aria-hidden'), 'true');
  const svg = graph.querySelector('svg');
  assert.deepEqual([svg.getAttribute('width'), svg.getAttribute('height')], ['14', '44'], 'as tall as the two rows and the gap between them');
  assert.equal(graph.dataset.shape, 'fork');
  assert.ok(svg.querySelector('.rpc-graph-spine'), 'the line the source branch is');
  assert.ok(svg.querySelector('.rpc-graph-branch'), 'the line that leaves it');
  // One dot per row, at the row's middle (10 and 34 of 44), and no other dot: the source's on the spine (3.5), the new
  // branch's on its own line (10.5).
  assert.deepEqual(dots(svg), [['3.5', '10'], ['10.5', '34']]);
  assert.equal(c.qa('.rpc-branch-graph').length, 1, 'one drawing, not one per paint');
  for (const r of rows) assert.equal(r.querySelector(':scope > .ic'), null, 'the rows have no icon of their own');
});

test('a run that makes no branch has one row, with the branch icon and no drawing', async () => {
  const c = await paint({ ...PROJECT_CARD, featureBranch: null, memoryScope: 'project' });
  const rows = c.qa('.rpc-branch > .rpc-branch-row');
  assert.equal(rows.length, 1);
  assert.equal(c.q('.rpc-branch-graph'), null);
  assert.equal(rows[0].querySelector(':scope > .ic').innerHTML, iconSvg('git', 14));
  assert.equal(c.q('.rpc-branch').title, 'main');
});

test('the second row when no new branch is named: the same branch, or a new branch', async () => {
  const same = await paint({ ...PROJECT_CARD, sameAsSource: true, featureBranch: null });
  assert.equal(same.q('.rpc-branch-row.is-to .rpc-branch-same').textContent, 'the same branch');
  assert.equal(same.q('.rpc-branch').title, 'Commits onto main');
  const none = await paint({ ...PROJECT_CARD, featureBranch: null });
  assert.equal(none.q('.rpc-branch-row.is-to .rpc-branch-same').textContent, 'a new branch');
  assert.equal(none.q('.rpc-branch').title, 'main → a new branch');
  assert.equal(none.q('.rpc-branch-graph').dataset.shape, 'fork', 'a new branch is another branch');
});

test('a run on its source branch has another drawing: both dots on the spine, the work leaving it and merging back', async () => {
  const same = await paint({ ...PROJECT_CARD, sameAsSource: true, featureBranch: null });
  const graph = same.q('.rpc-branch > .rpc-branch-graph');
  assert.equal(graph.dataset.shape, 'merge');
  const svg = graph.querySelector('svg');
  assert.ok(svg.querySelector('.rpc-graph-spine') && svg.querySelector('.rpc-graph-branch'));
  assert.deepEqual(dots(svg), [['3.5', '10'], ['3.5', '34']], 'one dot per row, both on the one branch');
  const other = await paint(PROJECT_CARD);
  assert.notEqual(other.q('.rpc-branch-graph').innerHTML, graph.innerHTML, 'two drawings, told apart at a glance');
});

test('the source is a button, also on a card that names its branch; a branch under Local replaces it', async () => {
  const c = await paint(PROJECT_CARD, { branchesOf: withRemote });
  const pick = c.q('.rpc-branch-row.is-from .rpc-pick-branch');
  assert.equal(pick.tagName, 'BUTTON');
  assert.equal(pick.textContent, 'main');
  assert.equal(pick.getAttribute('aria-label'), 'Source branch: main. Change');
  assert.deepEqual(c.rec.branchReads, [], 'no branch list is read before the button is pressed');
  click(pick);
  await settle();
  assert.deepEqual(c.rec.branchReads, ['/repos/shareloom-app', '/repos/shareloom-app'], 'the local list at once, the remote with its fetch');
  assert.deepEqual(c.rec.branchOpts, [{ fresh: true }], 'only the remote read asks for a fetch');
  const pop = c.doc.querySelector('.rpc-tree-pop');
  assert.deepEqual([...pop.querySelectorAll('.rpc-tree-root')].map((r) => r.dataset.root), ['local', 'remote']);
  assert.equal(leaf(c, 'local', 'main').getAttribute('aria-selected'), 'true', 'the card\'s branch is the one in use');
  assert.equal(leaf(c, 'local', 'main').querySelector('.rpc-tree-hint').textContent, 'current');
  click(leaf(c, 'local', 'dev'));
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'dev');
  assert.equal(c.q('.rpc-branch').title, 'dev → fix/duplicate-invites');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts[0].sourceBranch, 'dev', 'the pick wins over the card\'s branch');
  assert.equal('syncBeforeStart' in c.rec.starts[0], false);
});

test('a branch under Remote reads origin/<branch>, and Start sends it with syncBeforeStart', async () => {
  const c = await paint(PROJECT_CARD, { branchesOf: withRemote });
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(c.doc.querySelector('.rpc-tree-root[data-root="remote"] > .rpc-tree-row'));
  click(leaf(c, 'remote', 'release/2'));
  await settle();
  assert.equal(c.q('.rpc-pick-branch').textContent, 'origin/release/2');
  assert.equal(c.q('.rpc-branch').title, 'origin/release/2 → fix/duplicate-invites');
  click(c.q('.rpc-pick-branch'));
  await settle();
  assert.equal(leaf(c, 'remote', 'release/2').getAttribute('aria-selected'), 'true');
  assert.equal(c.doc.querySelector('.rpc-tree-root[data-root="remote"]').getAttribute('aria-expanded'), 'true');
  click(c.q('.rpc-pick-branch'));
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts[0].sourceBranch, 'release/2');
  assert.equal(c.rec.starts[0].syncBeforeStart, true);
});

test('a pick takes the lines about the old source away: the source warning, and a held line that names it', async () => {
  const warned = await paint({ ...PROJECT_CARD, sourceWarning: 'main is 3 commits behind origin' }, { branchesOf: withRemote });
  assert.equal(warned.q('.rpc-extra').textContent, 'Main is 3 commits behind origin');
  click(warned.q('.rpc-pick-branch'));
  await settle();
  click(leaf(warned, 'local', 'dev'));
  await settle();
  assert.equal(warned.q('.rpc-extra'), null);

  const why = 'Starts from main, a local-only branch. Choose origin/dev if this should ship on its own.';
  const held = await paint(PROJECT_CARD, { branchesOf: withRemote }, { held: { code: 'confirm', why } });
  assert.equal(held.q('.rpc-extra').textContent, why);
  click(held.q('.rpc-pick-branch'));
  await settle();
  click(leaf(held, 'local', 'dev'));
  await settle();
  assert.equal(held.q('.rpc-extra'), null, 'the line named the branch that was replaced');

  const other = await paint(PROJECT_CARD, { branchesOf: withRemote }, { held: { code: 'confirm', why: 'This deletes the old export. Check first.' } });
  click(other.q('.rpc-pick-branch'));
  await settle();
  click(leaf(other, 'local', 'dev'));
  await settle();
  assert.equal(other.q('.rpc-extra').textContent, 'This deletes the old export. Check first.', 'a line about something else stays');
});

test('the pick is the host\'s (ctx.cardPicks): a card built again for the same block shows it and sends it', async () => {
  const cardPicks = new Map();
  const c = await paint(PROJECT_CARD, { branchesOf: withRemote, cardPicks });
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(leaf(c, 'local', 'dev'));
  await settle();
  assert.deepEqual(cardPicks.get(c.block.id), { from: 'local', name: 'dev' });
  c.made.dispose();
  const again = buildRunProposalCard(c.block, c.ctx);
  c.doc.getElementById('m').replaceChildren(again.el);
  await settle();
  assert.equal(again.el.querySelector('.rpc-pick-branch').textContent, 'dev');
  click(again.el.querySelector('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts[0].sourceBranch, 'dev');
  again.handle.blockChanged({ ...c.block, state: 'started', runId: 'run-1' });
  assert.equal(cardPicks.has(c.block.id), false, 'an answered card keeps no pick');
  again.dispose();
});

test('a workspace card has no source button, and its two rows all the same', async () => {
  const ws = await paint(WORKSPACE_CARD);
  assert.equal(ws.q('.rpc-pick-branch'), null);
  assert.equal(ws.qa('.rpc-branch-row').length, 2, 'the two rows all the same');
});

test('Advanced opens New run with the picked branch', async () => {
  const c = await paint(PROJECT_CARD, { branchesOf: withRemote });
  click(c.q('.rpc-pick-branch'));
  await settle();
  click(leaf(c, 'local', 'dev'));
  await settle();
  click(c.q('.rpc-adv'));
  await settle();
  assert.equal(c.rec.opened[0].sourceBranch, 'dev');
});

test('Tab order: More, the branch button, Advanced, Decline, Start', async () => {
  const ask = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'k', name: 'shareloom-app' }] } };
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask });
  assert.deepEqual(c.qa('button').map((b) => b.className.split(' ').find((x) => x.startsWith('rpc-'))),
    ['rpc-more', 'rpc-pick-branch', 'rpc-adv', 'rpc-decline', 'rpc-start']);
});

test('dispose closes an open branch picker', async () => {
  const ask = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'k', name: 'shareloom-app' }] } };
  const c = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask });
  click(c.q('.rpc-pick-branch'));
  await settle();
  assert.ok(c.doc.querySelector('.rpc-tree-pop'));
  c.made.dispose();
  assert.equal(c.doc.querySelector('.rpc-tree-pop'), null);
});

// Review cycle 1, issue 6 and minor 5: a late answer meets a card that moved on in another tab.
test('a late refusal of an older press never idles a newer one (Declined and Undone in another tab meanwhile)', async () => {
  const answers = [];
  const c = await paint(PROJECT_CARD, { startRun: () => new Promise((r) => answers.push(r)) });
  click(c.q('.rpc-start'));
  await settle();
  c.made.handle.blockChanged({ ...c.block, state: 'dismissed' });
  c.made.handle.blockChanged({ ...c.block, state: 'proposed' });
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.rec.starts.length, 2);
  answers[0]({ ok: false, error: 'card is dismissed' });
  await settle();
  assert.equal(label(c), 'Starting…', 'the newer press still holds the card');
  assert.equal(c.q('.rpc-extra'), null, 'the older refusal is not shown');
  answers[1]({ ok: true });
  await settle();
});

test('a refusal that lands while the card shows its line is dropped: back to proposed, no stale words', async () => {
  let answer;
  const c = await paint(PROJECT_CARD, { startRun: () => new Promise((r) => { answer = r; }) });
  click(c.q('.rpc-start'));
  await settle();
  c.made.handle.blockChanged({ ...c.block, state: 'dismissed' });
  answer({ ok: false, error: 'card is dismissed' });
  await settle();
  c.made.handle.blockChanged({ ...c.block, state: 'proposed' });
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  assert.equal(label(c), 'Start');
});

test('a refusal shown before the card was Declined and Undone is gone after', async () => {
  const c = await paint(PROJECT_CARD, { startRun: () => ({ ok: false, error: 'the workflow is gone' }) });
  click(c.q('.rpc-start'));
  await settle();
  assert.match(c.q('.rpc-extra').textContent, /the workflow is gone/);
  c.made.handle.blockChanged({ ...c.block, state: 'dismissed' });
  c.made.handle.blockChanged({ ...c.block, state: 'proposed' });
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
});

// Chat flow plan C18 (p4-t2): the started card is the run's one line, the row of chat/run-line-row.mjs.
function liveStore(snap) {
  const subs = new Set();
  let cur = snap;
  return {
    get: (id) => (cur && cur.runId === id ? cur : null),
    byPipeline: (pid) => (cur && cur.pipelineId === pid ? cur : null),
    subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); },
    set(next) { cur = next; for (const fn of subs) fn(next.runId, 'state'); },
    subs,
  };
}
const LIVE = Object.freeze({ source: 'live', runId: 'run-1', pipelineId: 'a1b2c3d4', status: 'running', title: 'Fix duplicate invites',
  projectKey: 'shareloom-app-0001', projectDir: '/repos/shareloom-app', branch: 'worca-cc/fix-dup', terminal: false,
  run: { status: 'running', elapsedMs: 65_000, elapsedSince: null } });

test('the started state is the row: dot, word, title, step, time, Stop and View run', async () => {
  const store = liveStore({ ...LIVE });
  const stops = [];
  const opened = [];
  const t = makeCtx();
  Object.assign(t.ctx, { runStore: store, runLinkFor: () => ({ runId: 'run-1', pipelineId: 'a1b2c3d4', status: 'running' }),
    openRun: (ref) => opened.push(ref) });
  const block = proposalBlock(PROJECT_CARD, { state: 'started', runId: 'run-1' });
  const made = buildRunProposalCard(block, t.ctx, { stop: (ref) => stops.push(ref) });
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  const line = made.el.querySelector('.rpc-line[data-line="started"]');
  assert.ok(line, 'one started line');
  assert.deepEqual([...line.children].map((c) => c.classList[0] === 'status-dot' ? 'status-dot' : c.className),
    ['status-dot', 'rpc-line-word', 'rpc-line-title', 'rpc-line-end', 'link-btn rpc-line-stop', 'link-btn rpc-line-act']);
  assert.equal(line.querySelector('.rpc-line-title').textContent, PROJECT_CARD.title);
  assert.equal(line.querySelector('.rpc-line-stop').hidden, false, 'a live run this tab holds shows its Stop');
  click(line.querySelector('.rpc-line-stop'));
  assert.equal(stops.length, 1);
  assert.equal(stops[0].pipelineId, 'a1b2c3d4');
  click(line.querySelector('.rpc-line-act'));
  assert.equal(opened[0].runId, 'run-1');
  made.dispose();
  assert.equal(store.subs.size, 0, 'dispose ends the row');
});

test('registerRunProposalCard({ controls }) hands the controls to every card it builds', async () => {
  const stops = [];
  _resetChatExtensions();
  registerRunProposalCard({ controls: { stop: (ref) => stops.push(ref) } });
  try {
    const t = makeCtx();
    Object.assign(t.ctx, { runStore: liveStore({ ...LIVE }), runLinkFor: () => null });
    const made = chatCardBuilder(RUN_PROPOSAL_BUILDER)(proposalBlock(PROJECT_CARD, { state: 'started', runId: 'run-1' }), t.ctx);
    t.doc.getElementById('m').appendChild(made.el);
    await settle();
    const stop = made.el.querySelector('.rpc-line-stop');
    assert.equal(stop.hidden, false);
    click(stop);
    assert.equal(stops.length, 1);
    made.dispose();
  } finally {
    _resetChatExtensions();
    registerRunProposalCard();
    _resetChatExtensions();
  }
});

test('the focus stays on the row\'s button when the line repaints', async () => {
  const store = liveStore({ ...LIVE });
  const t = makeCtx();
  Object.assign(t.ctx, { runStore: store, runLinkFor: () => ({ runId: 'run-1', pipelineId: 'a1b2c3d4', status: 'running' }),
    openRun: () => {} });
  const block = proposalBlock(PROJECT_CARD, { state: 'started', runId: 'run-1' });
  const made = buildRunProposalCard(block, t.ctx, { stop: () => {} });
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  const act = made.el.querySelector('.rpc-line-act');
  act.focus();
  assert.equal(t.doc.activeElement, act);
  store.set({ ...LIVE, status: 'paused', run: { ...LIVE.run, status: 'paused' } });
  made.handle.tick();
  made.handle.blockChanged({ ...block });
  await settle();
  assert.equal(made.el.querySelector('.rpc-line-act'), act, 'the same button');
  assert.equal(t.doc.activeElement, act, 'the focus stays on it');
  assert.equal(made.el.querySelector('.rpc-line-end').textContent, 'Paused', 'the line repainted');
  made.dispose();
});

// Chat flow C4 (p5-t2): a card Worca is starting by itself (`starting`) and one it held for the person (`held`). A cleared
// key stays stored as null, so the card reads both keys for truth.
const HELD = Object.freeze({ code: 'outside', why: 'This chat read a web page or another outside source, so it asks first.' });

test('starting draws the line with the word Starting and no button; the door\'s flip adds View run to the same card', async () => {
  const store = liveStore({ ...LIVE });
  const opened = [];
  const t = makeCtx();
  Object.assign(t.ctx, { runStore: store, runLinkFor: () => null, openRun: (ref) => opened.push(ref) });
  const block = proposalBlock(PROJECT_CARD, { state: 'proposed', starting: true });
  const made = buildRunProposalCard(block, t.ctx, { stop: () => {} });
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  const line = made.el.querySelector('.rpc-line[data-line="started"]');
  assert.ok(line, 'the one line, as a started card draws it');
  assert.equal(line.querySelector('.rpc-line-word').textContent, 'Starting');
  assert.equal(line.querySelector('.rpc-line-title').textContent, PROJECT_CARD.title);
  assert.equal(line.dataset.text, 'Starting');
  assert.equal(line.dataset.state, 'starting', 'the moments track reads the line\'s state');
  const dot = line.querySelector('.status-dot');
  assert.ok(dot && dot.classList.contains('is-peach') && dot.classList.contains('is-pulse'), 'the starting dot');
  assert.equal(line.querySelector('button, a'), null, 'no View run and no Stop while Worca starts it');
  assert.equal(made.el.querySelector('.rpc-full').hidden, true, 'no Start, Decline or Advanced');
  assert.equal(made.el.dataset.state, 'starting');
  assert.equal(made.el.querySelector('.rpc-extra'), null);
  // The door answered: its flip clears `starting`, and the line becomes the run's row with View run.
  made.handle.blockChanged({ ...block, state: 'started', runId: 'run-1', starting: null, held: null });
  await settle();
  const row = made.el.querySelector('.rpc-line[data-line="started"]');
  assert.notEqual(row, line, 'the line is built again once starting clears');
  const act = row.querySelector('.rpc-line-act');
  assert.ok(act && !act.hidden);
  assert.equal(act.textContent, 'View run');
  click(act);
  assert.equal(opened[0].runId, 'run-1');
  assert.equal(made.el.dataset.state, 'started');
  made.dispose();
});

test('starting that clears into held draws the four lines again, with held.why on the extra line', async () => {
  const t = makeCtx();
  const block = proposalBlock(PROJECT_CARD, { state: 'proposed', starting: true });
  const made = buildRunProposalCard(block, t.ctx);
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  assert.ok(made.el.querySelector('.rpc-line'));
  made.handle.blockChanged({ ...block, starting: null, held: { code: 'refused', why: 'Not started by itself: total cost limit reached' } });
  await settle();
  assert.equal(made.el.querySelector('.rpc-line'), null);
  assert.equal(made.el.querySelector('.rpc-full').hidden, false);
  assert.equal(made.el.dataset.state, 'proposed');
  assert.equal(made.el.querySelector('.rpc-extra').textContent, 'Not started by itself: total cost limit reached');
  assert.equal(made.el.querySelector('.rpc-start').getAttribute('aria-disabled'), null, 'Start works as today');
  made.dispose();
});

test('held.why is on the extra line: amber, with its icon, after a refusal and before the blockers', async () => {
  const c = await paint(PROJECT_CARD, { startRun: () => ({ ok: false, error: 'total cost limit reached' }) }, { held: { ...HELD } });
  const x = c.q('.rpc-extra');
  assert.equal(x.textContent, HELD.why);
  assert.ok(x.classList.contains('is-warn'));
  assert.ok(x.querySelector('svg'), 'the amber line keeps its icon');
  assert.equal(x.getAttribute('role'), null);
  assert.equal(x.nextElementSibling, c.q('.rpc-actions'));
  assert.equal(c.q('.rpc-start').getAttribute('aria-disabled'), null, 'a held card can be started');
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-extra').textContent, 'total cost limit reached', 'a refusal comes first');
  // Before the blockers: a branch to pick says it only after the held line.
  const ask = { ...DEFAULTS, chatSourceBranch: { mode: 'require', source: 'project', needs: [{ key: 'shareloom-app-0a1b2c3d', name: 'shareloom-app' }] } };
  const b = await paint({ ...PROJECT_CARD, sourceBranch: null }, { runDefaults: () => ask }, { held: { ...HELD } });
  assert.equal(b.q('.rpc-extra').textContent, HELD.why);
  assert.equal(b.q('.rpc-start').getAttribute('aria-disabled'), 'true', 'the blocker still holds Start');
  // A cleared or empty held draws nothing of its own.
  assert.equal((await paint(PROJECT_CARD, {}, { held: null })).q('.rpc-extra'), null);
  assert.equal((await paint(PROJECT_CARD, {}, { held: { code: 'setting', why: '' } })).q('.rpc-extra'), null);
  assert.equal((await paint(WARNING_CARD, {}, { held: { code: 'warning', why: '' } })).q('.rpc-extra').textContent,
    "Implementer uses Claude Opus 5.5: premium, and outside your team's model policy.");
});

test('a click that starts a held card clears its line', async () => {
  let answer;
  const store = liveStore({ ...LIVE });
  const c = await paint(PROJECT_CARD, { startRun: () => new Promise((r) => { answer = r; }) }, { held: { ...HELD } });
  Object.assign(c.ctx, { runStore: store, runLinkFor: () => null, openRun: () => {} });
  assert.equal(c.q('.rpc-extra').textContent, HELD.why);
  click(c.q('.rpc-start'));
  await settle();
  assert.equal(c.q('.rpc-extra'), null, 'the press clears the held line');
  assert.equal(label(c), 'Starting…');
  answer({ ok: true, data: { runId: 'run-1' } });
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  // The door's flip clears `held` too; a card handed back to proposed later shows no old reason.
  c.made.handle.blockChanged({ ...c.block, state: 'started', runId: 'run-1', starting: null, held: null });
  await settle();
  assert.ok(c.q('.rpc-line[data-line="started"] .rpc-line-act'));
  c.made.handle.blockChanged({ ...c.block, state: 'proposed', runId: null, starting: null, held: null });
  await settle();
  assert.equal(c.q('.rpc-extra'), null);
  c.made.dispose();
});

// Chat flow C16 (p6-t2): a plans-first card is a run-sequence card whose one member is the planning run; its top-level
// workflow is the build workflow's, and that is the name its meta line shows.
test("plans first: the meta line reads 'worca · plans first, then Build a plan'", async () => {
  const t = makeCtx();
  const card = { type: 'run-sequence', title: 'Team invites', projectKey: 'worca-00000001', projectName: 'worca', projectDir: '/repos/worca',
    workflowId: 'wf_build_it', workflowName: 'Build a plan', steps: ['Implementer', 'Reviewer'], sourceBranch: 'dev',
    pr: { open: null, mode: 'one' }, named: [],
    plansFirst: { workflowId: 'wf_plan_it', workflowName: 'Plan it', steps: ['Split', 'Plan', 'Sweep'] },
    members: [{ position: 1, title: 'Plan: Team invites', brief: 'Add team invites.', workflowId: 'wf_plan_it', dependsOn: [] }] };
  const made = buildRunSequenceCard(proposalBlock(card), t.ctx);
  t.doc.getElementById('m').appendChild(made.el);
  await settle();
  const meta = made.el.querySelector('.rpc-meta');
  assert.equal([...meta.children].map((s) => s.textContent).join(' '), 'worca · plans first, then Build a plan');
  assert.equal(meta.querySelector('.rpc-target').textContent, 'worca');
  assert.equal(meta.querySelector('.rpc-wf').textContent, 'Build a plan');
  assert.doesNotMatch(made.el.textContent, /\b1 run\b/);
  made.dispose();
});
