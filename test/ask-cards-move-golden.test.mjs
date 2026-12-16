// test/ask-cards-move-golden.test.mjs — plan 08 (C4, point 1): the move golden of slice 08-2. The plain question cards,
// the check fold, the role fold and the review checklists left ui/public/shape/ for neutral homes (ui/public/ask/,
// ui/public/requirements-attach/, ui/public/runs/) and draw exactly what they drew before the move. Nine cases, each
// the panel's `outerHTML` in jsdom with TZ=UTC; each renderer comes from its new path when that file exists, else from
// its old one, so this file runs unchanged on the tree before the move.
//
// The fixture was made ONCE, from a `git archive` of the commit before 08-2, never from this tree:
//   D=$(mktemp -d "$TMPDIR/golden.XXXXXX"); git archive b811a8f65 | tar -x -C "$D"
//   node -e "require('fs').symlinkSync('$PWD/node_modules', '$D/node_modules')"; cp test/ask-cards-move-golden.test.mjs "$D/test/"
//   (cd "$D" && UPDATE_ASK_CARDS_GOLDEN=1 node tools/test.mjs test/ask-cards-move-golden.test.mjs)
//   cp "$D/test/fixtures/ask-cards-move-golden.json" test/fixtures/
// Do NOT regenerate it on a later tree: it is the proof that the move changed nothing.
process.env.TZ = 'UTC';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

const FIXTURE = new URL('./fixtures/ask-cards-move-golden.json', import.meta.url);
const CAPTURED_AT = 'b811a8f65';
const UPDATE = process.env.UPDATE_ASK_CARDS_GOLDEN === '1';
const golden = UPDATE ? { capturedAt: CAPTURED_AT, cases: {} } : JSON.parse(readFileSync(FIXTURE, 'utf8'));
after(() => { if (UPDATE) writeFileSync(FIXTURE, `${JSON.stringify(golden, null, 2)}\n`); });
const check = (name, value) => {
  if (UPDATE) { golden.cases[name] = value; return; }
  assert.ok(name in golden.cases, `${name} is in the golden`);
  assert.equal(value, golden.cases[name], name);
};

/** The module at `now` (the new home) when it exists, else at `was` (the old one); `name` must be one of its exports. */
async function from(now, was, name) {
  const at = existsSync(new URL(`../${now}`, import.meta.url)) ? now : was;
  const mod = await import(`../${at}`);
  assert.equal(typeof mod[name], 'function', `${at} exports ${name}`);
  return mod[name];
}

const doc = new JSDOM('<!doctype html><body></body>').window.document;
const panelOf = () => doc.body.appendChild(doc.createElement('div'));
const tagLevel = (el, level) => { el.dataset.minLevel = level; };
const submit = async () => true;

const GATE = { kind: 'gate', id: 'q1', issues: [
  { severity: 'major', title: 'Null check missing', detail: 'user can be null', location: 'src/a.mjs:10' },
  { severity: 'minor', title: 'Rename the helper' }] };
const GATE_DEPS = { doc, title: 'Review needs a decision', chip: 'Gate', wireCopy: ' (3 of 3)', tagLevel, submit };
const ROLE_REVIEWS = { rounds: [{ node: 'n_review', pass: 1, roles: [
  { key: 'correctness', label: 'Correctness', findings: [{ id: 'correctness-1-1', status: 'open', severity: 'major' }] },
  { key: 'security', label: 'Security', findings: [] }] }] };

// The nine cases run in this one order: the checklist view numbers its ids by call (`shape-cl-${++seq}`).
test('gate-issues: the gate card with two open issues', async () => {
  const renderGateCard = await from('ui/public/ask/gate-card.mjs', 'ui/public/shape/step-card.mjs', 'renderGateCard');
  const panel = panelOf();
  renderGateCard(panel, GATE, GATE_DEPS);
  check('gate-issues', panel.outerHTML);
});

test('gate-clean: the gate card with no issue', async () => {
  const renderGateCard = await from('ui/public/ask/gate-card.mjs', 'ui/public/shape/step-card.mjs', 'renderGateCard');
  const panel = panelOf();
  renderGateCard(panel, { ...GATE, issues: [] }, GATE_DEPS);
  check('gate-clean', panel.outerHTML);
});

test('gate-roles: the gate card of a role-review loop draws the role fold', async () => {
  const renderGateCard = await from('ui/public/ask/gate-card.mjs', 'ui/public/shape/step-card.mjs', 'renderGateCard');
  const panel = panelOf();
  renderGateCard(panel, { ...GATE, issues: [], roleReviews: ROLE_REVIEWS, nodeId: 'n_review' }, GATE_DEPS);
  check('gate-roles', panel.outerHTML);
});

test('recovery-auth: the recovery card of a sign-in failure', async () => {
  const renderRecoveryCard = await from('ui/public/ask/recovery-card.mjs', 'ui/public/shape/step-card.mjs', 'renderRecoveryCard');
  const panel = panelOf();
  renderRecoveryCard(panel, { kind: 'recovery', id: 'q2', recovery: { cls: 'auth', message: 'Not signed in' } },
    { doc, title: 'Build failed', chip: 'Recovery', submit });
  check('recovery-auth', panel.outerHTML);
});

test('recovery-network-abort: the network note and Abort', async () => {
  const renderRecoveryCard = await from('ui/public/ask/recovery-card.mjs', 'ui/public/shape/step-card.mjs', 'renderRecoveryCard');
  const panel = panelOf();
  renderRecoveryCard(panel, { kind: 'recovery', id: 'q3', recovery: { cls: 'network', network: { host: 'api.example.com', until: 1764676800000 },
    options: [{ id: 'retry' }, { id: 'abort' }] } }, { doc, title: 'A step failed', chip: 'Recovery', submit });
  check('recovery-network-abort', panel.outerHTML);
});

test('agreement-two: the agreement on two attached features, the whole card', async () => {
  const render = existsSync(new URL('../ui/public/requirements-attach/agreement-card.mjs', import.meta.url))
    ? await from('ui/public/requirements-attach/agreement-card.mjs', '', 'renderAgreementAsk')
    : await from('ui/public/shape/plan-body.mjs', '', 'renderPlanBody');
  const panel = panelOf();
  render(panel, { kind: 'plan', id: 'plan-attached-agreement', plan: { attached: { features: [
    { seq: 1, title: 'Invites', criteriaCount: 3, agreed: true }, { seq: 2, title: 'Billing', criteriaCount: 1, agreed: false }] }, revisable: false } },
  { doc, title: 'Your turn: agree the requirements', chip: 'Requirements', submit });
  check('agreement-two', panel.outerHTML);
});

test('check-fold: the folded check line and its rows', async () => {
  const buildCheckFold = await from('ui/public/ask/check-row.mjs', 'ui/public/shape/check-row.mjs', 'buildCheckFold');
  const panel = panelOf();
  const f = buildCheckFold(doc, { items: [{ id: 'a', label: 'Paths exist', pass: true },
    { id: 'b', label: 'No placeholders', pass: false, detail: 'TODO left' }], passed: 1, total: 2 });
  panel.append(f.line, f.rows);
  check('check-fold', panel.outerHTML);
});

test('role-fold: the role fold over the gate-roles reviews', async () => {
  const buildRoleFold = await from('ui/public/ask/role-fold.mjs', 'ui/public/shape/role-rows.mjs', 'buildRoleFold');
  const panel = panelOf();
  const fold = buildRoleFold(doc, ROLE_REVIEWS, { sectionFallback: 'Diff', node: 'n_review' });
  panel.append(fold.line, fold.rows);
  check('role-fold', panel.outerHTML);
});

test('checklist-groups: two review cycles, the latest open and the earlier one folded', async () => {
  const renderChecklistGroups = await from('ui/public/runs/review-checklists.mjs', 'ui/public/shape/checklist-view.mjs', 'renderChecklistGroups');
  const panel = panelOf();
  panel.appendChild(renderChecklistGroups(doc, [
    { kind: 'impl', cycle: 1, issues: [], summary: '', checklist: [{ id: 'R-qa-1', status: 'unmet' }] },
    { kind: 'impl', cycle: 2, issues: [], summary: '', checklist: [{ id: 'R-qa-1', status: 'met', evidence: 'test/a.test.mjs' }, { id: 'R-qa-2', status: 'unmet' }] }]));
  check('checklist-groups', panel.outerHTML);
});
