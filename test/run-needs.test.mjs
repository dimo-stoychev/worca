// test/run-needs.test.mjs — the row that needs you (run page restyle plan 2, C3): the one arbiter, ui/public/run-needs.mjs,
// that lists every true case most urgent first; the Progress card paints the first. Pure: no DOM, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Loaded per test, so a missing export fails each test by name instead of the whole file at once.
const load = () => import('../ui/public/run-needs.mjs');

const ORDER = ['question', 'kept', 'cost', 'usage-limit', 'error-pause', 'paused', 'failed', 'stopped', 'watch-stopped', 'fixing',
  'conflicts', 'checks-failing', 'sandbox-review', 'network', 'away', 'warnings', 'scope'];
const ids = (needs) => needs.map((n) => n.id);
/** Each action as [id, kind, label, title, minLevel, disabled, menuLabel]: what it says, and who may see and press it (I12). */
const acts = (need) => need.actions.map((a) => [a.id, a.kind, a.label, a.title, a.minLevel, a.disabled, a.menuLabel]);
const find = (needs, id) => needs.find((n) => n.id === id) || null;

const OPEN = { ref: 'worca#1712', url: 'https://github.com/o/worca/pull/1712', base: 'dev', open: true, problem: '' };
const WATCH = (over = {}) => ({ watching: false, status: null, reason: null, activePipelineId: null, resolving: false, mergingBase: null,
  fixRuns: 0, ...over });
const SCOPE = { steps: 1, files: 2, cross: true, groups: [{ label: 'Implementation', count: 2, paths: [] }] };
const Q = 'Should notes held by a sandbox be written without asking too?';
const ASK = (over = {}) => ({ kind: 'questions', quote: Q, heading: 'A question from Implementation', who: 'Implementation',
  questions: 2, issues: 0, answerable: true, ...over });
const KEPT_TITLES = { discard: 'Save a patch of anything uncommitted, then remove the local copy. The branch is kept.',
  apply: 'Commit the kept work onto the branch, then remove the local copy' };
const PATCH = { href: '/api/pipelines/p1/kept.patch', download: 'p1.patch' };

test('nothing true: no row', async () => {
  const { runNeeds, runNeed } = await load();
  assert.deepEqual(runNeeds({ state: 'working', status: 'running' }), []);
  assert.equal(runNeed({ state: 'working', status: 'running' }), null);
  assert.deepEqual(runNeeds({}), []);
  assert.deepEqual(runNeeds(undefined), []);
});

test('NEED_ORDER is the table\'s order', async () => {
  const { NEED_ORDER } = await load();
  assert.deepEqual([...NEED_ORDER], ORDER);
  assert.ok(Object.isFrozen(NEED_ORDER));
});

test('the shapes: every need and every action carries every field', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'running', ask: ASK() });
  assert.deepEqual(Object.keys(n).sort(), ['actions', 'custom', 'details', 'icon', 'id', 'more', 'oneLine', 'text', 'title']);
  assert.deepEqual(Object.keys(n.actions[0]).sort(), ['arg', 'checked', 'disabled', 'download', 'href', 'id', 'kind', 'label', 'menu',
    'menuLabel', 'minLevel', 'title']);
});

// ── one test per case, with the canvas's samples ──────────────────────────────────────────────────────────────────
test('case 1 question: the quote on one line, +1 more, a plain Answer', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'running', state: 'needs-you', ask: ASK() });
  assert.equal(n.id, 'question');
  assert.equal(n.icon, 'ask');
  assert.equal(n.text, `Implementation asks: "${Q}"`);
  assert.equal(n.more, '+1 more');
  assert.equal(n.title, '');
  assert.equal(n.oneLine, true);
  assert.deepEqual(acts(n), [['answer', 'button', 'Answer', '', '', false, '']]);
  assert.equal(n.details, null);
  assert.equal(n.custom, '');
});

test('case 2 kept: the changes could not be committed, with the patch, Discard and Apply to branch', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', state: 'needs-you', kept: { provisional: false, patch: PATCH } });
  assert.equal(n.id, 'kept');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, 'The changes could not be committed.');
  assert.equal(n.more, '');
  assert.deepEqual(acts(n), [['patch', 'link', 'Download patch', '', '', false, ''],
    ['discard-kept', 'button', 'Discard', KEPT_TITLES.discard, '', false, ''],
    ['apply-kept', 'primary', 'Apply to branch', KEPT_TITLES.apply, '', false, '']]);
  assert.equal(n.actions[0].href, PATCH.href);
  assert.equal(n.actions[0].download, PATCH.download);
});

// 11b (M4 x run 07): kept work the run's steps never write says so, as the head does; Discard and Apply stay.
test('kept, not written: the row says the steps do not change the project, with Discard and Apply', async () => {
  const { runNeed } = await load();
  const NOT_WRITTEN = 'The changes were left uncommitted: this run\'s steps do not change the project.';
  const n = runNeed({ status: 'done', state: 'needs-you', kept: { provisional: false, notWritten: true } });
  assert.equal(n.id, 'kept');
  assert.equal(n.text, NOT_WRITTEN);
  assert.deepEqual(acts(n).map(([id, kind]) => [id, kind]), [['discard-kept', 'button'], ['apply-kept', 'primary']]);
  assert.equal(runNeed({ status: 'stopped', kept: { provisional: false, notWritten: true } }).text, `Stopped. ${NOT_WRITTEN}`);
  assert.equal(runNeed({ status: 'error', kept: { provisional: false, notWritten: true }, end: { step: 'Implementation' } }).text,
    `Implementation failed. ${NOT_WRITTEN}`);
});

test('case 3 cost: Pipeline cost limit reached, Open Settings and Continue without cap', async () => {
  const { runNeed } = await load();
  const words = { title: 'Pipeline cost limit reached', text: "This pipeline's estimated cost hit $25.13 of its $25.00 limit." };
  const n = runNeed({ status: 'paused', state: 'paused', pause: { reason: 'cost_pipeline', line: 'Paused · cost limit', words } });
  assert.equal(n.id, 'cost');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, 'Pipeline cost limit reached');
  assert.equal(n.title, words.text);
  assert.deepEqual(acts(n), [['open-settings', 'link', 'Open Settings', '', '', false, ''],
    ['cost-override', 'button', 'Continue without cap', 'Continue without cap (this pipeline)', '', false, '']]);
});

test('case 4 usage-limit: the state line, the limit notice fills the rest; only while parked', async () => {
  const { runNeed, runNeeds } = await load();
  const n = runNeed({ status: 'paused', pause: { reason: 'usage_limit', line: 'Paused · usage limit until 14:00' } });
  assert.deepEqual([n.id, n.icon, n.text, n.custom, n.actions], ['usage-limit', 'warn', 'Paused · usage limit until 14:00', 'limit', []]);
  for (const status of ['running', 'done']) {
    assert.deepEqual(runNeeds({ status, pause: { reason: 'usage_limit', line: 'Paused · usage limit until 14:00' } }), [], status);
  }
});

test('case 5 error-pause and case 6 paused: the state line, no actions; only while parked', async () => {
  const { runNeeds } = await load();
  for (const reason of ['error', 'recoverable']) {
    const needs = runNeeds({ status: 'paused', pause: { reason, line: 'Paused · the step failed' } });
    assert.deepEqual(ids(needs), ['error-pause', 'paused'], reason);
    assert.deepEqual([needs[0].icon, needs[0].text, needs[0].actions], ['alert', 'Paused · the step failed', []]);
    assert.deepEqual([needs[1].icon, needs[1].text, needs[1].actions], ['pause', 'Paused · the step failed', []]);
    for (const status of ['running', 'done']) {
      assert.deepEqual(runNeeds({ status, pause: { reason, line: 'Paused · the step failed' } }), [], `${reason} at ${status}`);
    }
  }
  const n = runNeeds({ status: 'pausing', pause: { reason: 'drain', line: 'Pausing after the step' } });
  assert.deepEqual(ids(n), ['paused']);
  assert.deepEqual(runNeeds({ status: 'paused', pause: { reason: 'drain', line: '' } }), [], 'no words: no paused case');
});

test('case 7 failed: Implementation failed. Finished at 14:19. with Open logs', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'error', state: 'failed', end: { step: 'Implementation', by: null, at: '14:19' }, logsLevel: 'advanced' });
  assert.equal(n.id, 'failed');
  assert.equal(n.icon, 'alert');
  assert.equal(n.text, 'Implementation failed. Finished at 14:19.');
  assert.deepEqual(acts(n), [['open-logs', 'chev', 'Open logs', '', 'advanced', false, '']]);
});

test('case 8b stopped by the reviewer: the reason, one full stop, then the time', async () => {
  const { runNeed } = await load();
  const at = (reviewStop) => runNeed({ status: 'stopped', end: { step: '', by: '', at: '14:03', reviewStop } }).text;
  assert.equal(at('the base check failed'), 'Stopped by the reviewer: the base check failed. Finished at 14:03.');
  assert.equal(at('the base check failed.'), 'Stopped by the reviewer: the base check failed. Finished at 14:03.');
  assert.equal(at(''), 'Stopped. Finished at 14:03.');
});

test('case 8c a long reviewer reason: 500 characters in the text, the whole sentence in the title, no "…."', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'stopped', end: { step: '', by: '', at: '14:03', reviewStop: 'y'.repeat(1200) } });
  assert.equal(n.text, `Stopped by the reviewer: ${'y'.repeat(499)}… Finished at 14:03.`);
  assert.equal(n.title, `Stopped by the reviewer: ${'y'.repeat(1200)}. Finished at 14:03.`);
  assert.equal(runNeed({ status: 'stopped', end: { step: '', by: 'ana', at: '14:03' } }).title, '');
});

test('case 8 stopped: Stopped by ana. Finished at 14:19.', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'stopped', end: { step: 'Plan', by: 'ana', at: '14:19' } });
  assert.deepEqual([n.id, n.icon, n.text, n.actions], ['stopped', 'stop', 'Stopped by ana. Finished at 14:19.', []]);
});

test('case 9 watch-stopped: Watch stopped after 3 fix runs. Checks still failing. with Ask for changes', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', state: 'needs-you', pr: { ...OPEN, problem: 'failing' },
    watch: WATCH({ watching: true, status: 'needs-person', reason: 'cap', fixRuns: 3 }), chat: 'th_1' });
  assert.equal(n.id, 'watch-stopped');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, 'Watch stopped after 3 fix runs. Checks still failing.');
  assert.deepEqual(acts(n), [['ask-changes', 'primary', 'Ask for changes', "Opens the run's chat", '', false, '']]);
});

test('case 10 fixing: Fixing the failing checks on worca#1712 with View fix run and the switch on', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', pr: { ...OPEN, problem: 'failing' },
    watch: WATCH({ watching: true, status: 'fixing', activePipelineId: 'pl_fix' }) });
  assert.equal(n.id, 'fixing');
  assert.equal(n.icon, 'live');
  assert.equal(n.text, 'Fixing the failing checks on worca#1712');
  assert.deepEqual(acts(n), [['fix-run', 'chev', 'View fix run', '', '', false, ''], ['watch', 'switch', 'Watch', '', '', false, '']]);
  assert.equal(n.actions[0].arg, 'pl_fix');
  assert.equal(n.actions[1].checked, true);
});

test('case 11 conflicts: This branch conflicts with dev, the split Fix conflicts with its menu', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', pr: { ...OPEN, problem: 'conflicts' }, watch: WATCH(),
    base: { name: 'dev', canResolve: true, prOpen: true }, level: 'advanced' });
  assert.equal(n.id, 'conflicts');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, 'This branch conflicts with dev. The pull request cannot merge until that is fixed.');
  assert.deepEqual(acts(n), [['fix-conflicts', 'split', 'Fix conflicts', 'Merge the base branch into this pull request in a fix run, then push',
    '', false, 'More ways to fix conflicts']]);
  assert.deepEqual(n.actions[0].menu, [{ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal', minLevel: 'advanced' }]);
});

test('case 12 checks-failing: Checks are failing on worca#1712, With Watch on…, the switch off', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', pr: { ...OPEN, problem: 'failing' }, watch: WATCH() });
  assert.equal(n.id, 'checks-failing');
  assert.equal(n.icon, 'alert');
  assert.equal(n.text, 'Checks are failing on worca#1712. With Watch on, Worca fixes them in a fix run.');
  assert.deepEqual(acts(n), [['watch', 'switch', 'Watch', '', '', false, '']]);
  assert.equal(n.actions[0].checked, false);
});

test('case 13 sandbox-review: the files to review, with Details and their list', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', review: { sandbox: 'Docker', files: [{ path: '.husky/pre-commit', why: 'a git hook' },
    { path: 'package.json', why: 'npm scripts' }] } });
  assert.equal(n.id, 'sandbox-review');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, 'The Docker sandbox changed 2 files that run on this machine when someone uses them. Review them before running them here.');
  assert.deepEqual(acts(n), [['details', 'chev', 'Details', '', '', false, '']]);
  assert.deepEqual(n.details, { kind: 'list', items: ['.husky/pre-commit: a git hook', 'package.json: npm scripts'] });
});

test('case 14 network: Waiting for the network, until the time the page formatted', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'running', network: { host: 'api.anthropic.com', until: '14:40' } });
  assert.deepEqual([n.id, n.icon, n.text, n.actions], ['network', 'live',
    'Waiting for the network. api.anthropic.com is unreachable; Worca retries the step by itself until 14:40.', []]);
});

test('case 15 away: Away mode\'s answers, with See the answers', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'done', away: { answers: 5, checks: 0 } });
  assert.deepEqual([n.id, n.icon, n.text], ['away', 'info', 'Away mode: 5 answers while you were away, nothing to check.']);
  assert.deepEqual(acts(n), [['away-answers', 'chev', 'See the answers', '', '', false, '']]);
});

test('case 16 warnings: the first warning, +2 more and the list', async () => {
  const { runNeed } = await load();
  const warnings = ['The plan names a file that does not exist', 'b', 'c'];
  const n = runNeed({ status: 'running', warnings });
  assert.deepEqual([n.id, n.icon, n.text, n.more], ['warnings', 'warn', warnings[0], '+2 more']);
  assert.deepEqual(acts(n), [['details', 'chev', 'Details', '', '', false, '']]);
  assert.deepEqual(n.details, { kind: 'list', items: warnings });
});

test('case 17 scope: 1 step touched 2 files outside the checkout, some in another run or session, with Details', async () => {
  const { runNeed } = await load();
  const n = runNeed({ status: 'running', scope: SCOPE });
  assert.equal(n.id, 'scope');
  assert.equal(n.icon, 'warn');
  assert.equal(n.text, '1 step touched 2 files outside the checkout, some in another run or session');
  assert.deepEqual(acts(n), [['details', 'chev', 'Details', '', '', false, '']]);
  assert.deepEqual(n.details, { kind: 'scope', scope: SCOPE });
});

// ── priority ────────────────────────────────────────────────────────────────────────────────────────────────────
/** One input per case, true on its own. Each input names the fields that make it true; `status` is chosen per pair. */
const PARTS = {
  question: { ask: ASK() },
  kept: { kept: { provisional: false, patch: PATCH } },
  cost: { pause: { reason: 'cost_pipeline', line: 'Paused · cost limit' } },
  'usage-limit': { pause: { reason: 'usage_limit', line: 'Paused · usage limit' } },
  'error-pause': { pause: { reason: 'error', line: 'Paused · error' } },
  paused: { pause: { reason: 'drain', line: 'Paused' } },
  failed: {},
  stopped: {},
  'watch-stopped': { pr: { ...OPEN }, watch: WATCH({ status: 'needs-person', reason: 'cap', fixRuns: 3 }) },
  fixing: { pr: { ...OPEN }, watch: WATCH({ watching: true, status: 'fixing' }) },
  conflicts: { pr: { ...OPEN, problem: 'conflicts' } },
  'checks-failing': { pr: { ...OPEN, problem: 'failing' } },
  'sandbox-review': { review: { sandbox: 'Docker', files: [{ path: 'a', why: 'b' }] } },
  network: { network: { host: 'h', until: '14:40' } },
  away: { away: { answers: 2, checks: 1 } },
  warnings: { warnings: ['w1'] },
  scope: { scope: SCOPE },
};
/** The statuses a case can be true at. */
const ANY = ['done', 'running', 'paused', 'interrupted', 'error', 'stopped'];
const STATUSES = {
  question: ['running', 'paused'], kept: ANY, cost: ['paused', 'interrupted'], 'usage-limit': ['paused'],
  'error-pause': ['paused'], paused: ['paused'], failed: ['error'], stopped: ['stopped'], 'watch-stopped': ['done'],
  fixing: ['done'], conflicts: ['done'], 'checks-failing': ['done'], 'sandbox-review': ANY, network: ['running'], away: ANY,
  warnings: ANY, scope: ANY,
};
/** Two inputs that cannot be merged into one (one pause reason, one watch, one PR problem). */
const clash = (a, b) => ['pause', 'watch', 'pr'].some((k) => k in PARTS[a] && k in PARTS[b]);

test('priority: for every pair that can both be true, the more urgent case comes first', async () => {
  const { runNeeds } = await load();
  let pairs = 0;
  for (let i = 0; i < ORDER.length; i++) {
    for (let j = i + 1; j < ORDER.length; j++) {
      const a = ORDER[i]; const b = ORDER[j];
      const status = STATUSES[a].find((s) => STATUSES[b].includes(s));
      if (!status || clash(a, b)) continue;
      const got = ids(runNeeds({ status, ...PARTS[a], ...PARTS[b] }));
      assert.ok(got.includes(a) && got.includes(b), `${a} + ${b} at ${status}: ${got}`);
      assert.ok(got.indexOf(a) < got.indexOf(b), `${a} before ${b}: ${got}`);
      pairs += 1;
    }
  }
  assert.ok(pairs >= 60, `${pairs} pairs`);
});

test('priority: the pairs the table names, including the ones a merged input cannot build', async () => {
  const { runNeeds } = await load();
  const kept = { kept: { provisional: false, patch: PATCH } };
  assert.deepEqual(ids(runNeeds({ status: 'error', ...kept })), ['kept', 'failed']);
  assert.deepEqual(ids(runNeeds({ status: 'stopped', ...kept })), ['kept', 'stopped']);
  assert.deepEqual(ids(runNeeds({ status: 'paused', pause: { reason: 'cost_total', line: 'Paused' } })), ['cost', 'paused']);
  // 9 and 11: a stopped watch on a PR that conflicts; 10 and 12: a fixing watch on a PR whose checks fail.
  assert.deepEqual(ids(runNeeds({ status: 'done', pr: { ...OPEN, problem: 'conflicts' }, watch: WATCH({ status: 'needs-person', reason: 'base-not-merged' }) })),
    ['watch-stopped', 'conflicts']);
  assert.deepEqual(ids(runNeeds({ status: 'done', pr: { ...OPEN, problem: 'failing' }, watch: WATCH({ watching: true, status: 'fixing' }) })),
    ['fixing', 'checks-failing']);
  assert.deepEqual(ids(runNeeds({ status: 'done', review: { sandbox: 'Docker', files: [{ path: 'a', why: 'b' }] }, scope: SCOPE })),
    ['sandbox-review', 'scope']);
});

test('priority: two whole inputs', async () => {
  const { runNeeds } = await load();
  const review = { sandbox: 'Docker', files: [{ path: 'a', why: 'b' }] };
  assert.deepEqual(ids(runNeeds({ status: 'running', state: 'needs-you', ask: ASK(), kept: { provisional: false, patch: PATCH }, review,
    scope: SCOPE })), ['question', 'kept', 'sandbox-review', 'scope']);
  assert.deepEqual(ids(runNeeds({ status: 'error', state: 'failed', kept: { provisional: false, patch: PATCH }, warnings: ['w'],
    scope: SCOPE, end: { step: 'Implementation', at: '14:19' } })), ['kept', 'failed', 'warnings', 'scope']);
});

// ── per case ────────────────────────────────────────────────────────────────────────────────────────────────────
test('question: Answer is a plain button; the gate, one question, a quote with no words or no count, a Prototype ask and an ended run', async () => {
  const { runNeed, runNeeds } = await load();
  const gate = runNeed({ status: 'running', ask: ASK({ kind: 'gate', who: 'Review Implementation', questions: 0, issues: 5, quote: '' }) });
  assert.equal(gate.text, 'Review Implementation asks for a decision: 5 issues are still open.');
  assert.equal(gate.more, '');
  assert.equal(gate.oneLine, false);
  assert.deepEqual(acts(gate), [['answer', 'button', 'Answer', '', '', false, '']]);
  assert.equal(runNeed({ status: 'running', ask: ASK({ kind: 'gate', questions: 0, issues: 1, quote: '' }) }).text,
    'Implementation asks for a decision: 1 issue is still open.');
  assert.equal(runNeed({ status: 'running', ask: ASK({ kind: 'gate', questions: 0, issues: 0, quote: '' }) }).text,
    'Implementation asks for a decision.');
  assert.equal(runNeed({ status: 'running', ask: ASK({ kind: 'gate', who: '', questions: 0, issues: 3, quote: '' }) }).text,
    'A decision is needed.');
  const one = runNeed({ status: 'running', ask: ASK({ questions: 1 }) });
  assert.equal(one.more, '');
  assert.equal(runNeed({ status: 'running', ask: ASK({ who: '' }) }).text, `A question: "${Q}"`);
  const form = runNeed({ status: 'running', ask: ASK({ kind: 'form', questions: 0, quote: '', heading: 'Plan needs your input' }) });
  assert.deepEqual([form.text, form.more, form.oneLine], ['Plan needs your input', '', false]);
  // A quote needs both a question and its words: either alone reads the heading.
  const noWords = runNeed({ status: 'running', ask: ASK({ quote: ' \n ' }) });
  assert.deepEqual([noWords.text, noWords.more, noWords.oneLine], ['A question from Implementation', '', false]);
  const noCount = runNeed({ status: 'running', ask: ASK({ kind: 'form', questions: 0, heading: 'Plan needs your input' }) });
  assert.deepEqual([noCount.text, noCount.more, noCount.oneLine], ['Plan needs your input', '', false]);
  const proto = runNeed({ status: 'running', ask: ASK({ kind: 'prototype', questions: 0, quote: '', heading: 'Review the prototype', answerable: false }) });
  assert.deepEqual(proto.actions, [], 'a Prototype ask has no Answer');
  for (const status of ['done', 'stopped', 'error']) assert.equal(runNeeds({ status, ask: ASK() }).some((n) => n.id === 'question'), false, status);
  for (const n of [gate, one, form]) assert.ok(n.actions.every((a) => a.kind !== 'primary' && a.kind !== 'split'), 'never a primary (S12)');
});

test('question: a quote is cut to 140 code points (an emoji stays whole), one of exactly 140 is not, a line break reads as one space', async () => {
  const { runNeed } = await load();
  const quoteOf = (n) => n.text.slice('Implementation asks: "'.length, -1);
  const long = runNeed({ status: 'running', ask: ASK({ quote: 'x'.repeat(200) }) });
  assert.equal(quoteOf(long).length, 140);
  assert.ok(quoteOf(long).endsWith('…'));
  assert.equal(quoteOf(long), `${'x'.repeat(139)}…`);
  const exact = runNeed({ status: 'running', ask: ASK({ quote: 'y'.repeat(140) }) });
  assert.equal(quoteOf(exact), 'y'.repeat(140));
  // Characters are code points: an emoji is one, and the cut never splits it into a lone surrogate.
  const emoji = String.fromCodePoint(0x1F600);
  const split = runNeed({ status: 'running', ask: ASK({ quote: `${'x'.repeat(138)}${emoji}${'y'.repeat(10)}` }) });
  assert.equal(quoteOf(split), `${'x'.repeat(138)}${emoji}…`, 'the emoji at 139 is kept whole');
  assert.equal(quoteOf(split).isWellFormed(), true);
  const exactEmoji = runNeed({ status: 'running', ask: ASK({ quote: `${'y'.repeat(139)}${emoji}` }) });
  assert.equal(quoteOf(exactEmoji), `${'y'.repeat(139)}${emoji}`, '140 code points (141 UTF-16 units) are not cut');
  const broken = runNeed({ status: 'running', ask: ASK({ quote: '  Keep the\n\n  old   name?\t' }) });
  assert.equal(quoteOf(broken), 'Keep the old name?');
});

test('kept: provisional work offers only the patch; a failed run leads with the failure and Open logs; a stopped one with Stopped.', async () => {
  const { runNeed } = await load();
  const prov = runNeed({ status: 'done', kept: { provisional: true, patch: PATCH } });
  assert.deepEqual(acts(prov), [['patch', 'link', 'Download patch', '', '', false, '']]);
  const failed = runNeed({ status: 'error', kept: { provisional: false, patch: PATCH }, end: { step: 'Implementation' }, logsLevel: 'expert' });
  assert.equal(failed.text, 'Implementation failed. The changes could not be committed.');
  assert.deepEqual(acts(failed).map(([id, kind]) => [id, kind]), [['open-logs', 'chev'], ['patch', 'link'], ['discard-kept', 'button'],
    ['apply-kept', 'primary']]);
  assert.equal(failed.actions[0].minLevel, 'expert');
  assert.equal(runNeed({ status: 'error', kept: { provisional: false } }).text, 'The run failed. The changes could not be committed.');
  const stopped = runNeed({ status: 'stopped', kept: { provisional: false, patch: PATCH } });
  assert.equal(stopped.text, 'Stopped. The changes could not be committed.');
  assert.deepEqual(acts(runNeed({ status: 'done', kept: { provisional: false } })).map(([id]) => id), ['discard-kept', 'apply-kept'],
    'no patch: no Download patch');
});

test('cost: the four reasons, their words, actions and titles; the figures are the title; no words reads the line', async () => {
  const { runNeed } = await load();
  const at = (reason, over = {}) => runNeed({ status: 'paused', pause: { reason, line: 'Paused · limit', words: { title: `T ${reason}`, text: `X ${reason}` } }, ...over });
  assert.deepEqual(acts(at('cost_pipeline')), [['open-settings', 'link', 'Open Settings', '', '', false, ''],
    ['cost-override', 'button', 'Continue without cap', 'Continue without cap (this pipeline)', '', false, '']]);
  assert.deepEqual(acts(at('cost_total')), [['open-settings', 'link', 'Open Settings', '', '', false, '']]);
  assert.deepEqual(acts(at('cost_pipeline_policy')), [['open-policy', 'link', 'Open Team policy', '', '', false, ''],
    ['past-team-cap', 'button', 'Continue past team cap', 'Continue past team cap (this pipeline)', '', false, '']]);
  assert.deepEqual(acts(at('cost_total_policy')), [['open-policy', 'link', 'Open Team policy', '', '', false, ''],
    ['past-team-cap', 'button', 'Continue past team cap', 'Continue past team cap (this period)', '', false, '']]);
  for (const reason of ['cost_pipeline', 'cost_total', 'cost_pipeline_policy', 'cost_total_policy']) {
    const n = at(reason);
    assert.deepEqual([n.id, n.icon, n.text, n.title, n.more], ['cost', 'warn', `T ${reason}`, `X ${reason}`, ''], reason);
    assert.ok(n.actions.every((a) => a.kind !== 'primary'), 'the Continue buttons are secondary');
  }
  const bare = runNeed({ status: 'paused', pause: { reason: 'cost_total', line: 'Paused · total budget' } });
  assert.deepEqual([bare.text, bare.title], ['Paused · total budget', '']);
  assert.equal(at('cost_pipeline', { status: 'interrupted' }).id, 'cost', 'an interrupted run with a cost reason is case 3');
  assert.equal(at('cost_pipeline', { status: 'running' }), null, 'only while parked');
});

test('conflicts: the watch, canResolvePr, a fixing watch, the base branch and its level, an open or a closed PR, and {base}', async () => {
  const { runNeed, runNeeds } = await load();
  const pr = { ...OPEN, problem: 'conflicts' };
  assert.deepEqual(runNeed({ status: 'done', pr, watch: null }).actions, [], 'no button until the watch is read');
  assert.deepEqual(runNeed({ status: 'done', pr, watch: WATCH({ watching: true, status: 'watching' }) }).actions, [],
    'none when canResolvePr is false');
  const plain = runNeed({ status: 'done', pr, watch: WATCH(), level: 'simple' });
  assert.deepEqual(acts(plain), [['fix-conflicts', 'primary', 'Fix conflicts', 'Merge the base branch into this pull request in a fix run, then push',
    '', false, '']], 'with no menu item the action is primary, not split, and names no caret');
  assert.deepEqual(plain.actions[0].menu, []);
  assert.equal(runNeed({ status: 'done', pr, watch: WATCH({ watching: true, status: 'fixing' }) }).id, 'fixing', 'a fixing watch gives case 10');
  const base = { name: 'main', canResolve: true, prOpen: false };
  assert.equal(runNeed({ status: 'done', pr: null, base, level: 'simple' }), null, 'the base branch needs Advanced');
  const adv = runNeed({ status: 'done', pr: null, base });
  assert.equal(adv.text, 'This branch conflicts with main.', 'a missing level reads Expert');
  assert.deepEqual(acts(adv), [['base-pipeline', 'split', 'Fix conflicts', 'Merge the base branch into this branch in a fix run', 'advanced', false,
    'More ways to fix conflicts']]);
  assert.deepEqual(adv.actions[0].menu, [{ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal', minLevel: 'advanced' }]);
  assert.equal(runNeed({ status: 'done', pr: null, base, level: 'nonsense' }).id, 'conflicts', 'an unknown level reads Expert');
  assert.equal(runNeed({ status: 'done', pr: null, base: { ...base, prOpen: true } }), null, 'base.prOpen gives no base branch');
  assert.equal(runNeed({ status: 'done', pr: null, base: { ...base, canResolve: false } }), null);
  // Issue 1741: a fix run holding the branch keeps the row and drops Fix conflicts.
  const held = runNeed({ status: 'done', pr: null, base: { ...base, fixing: true } });
  assert.deepEqual([held.id, held.text, held.actions], ['conflicts', 'This branch conflicts with main. A fix run is merging it in.', []]);
  // A Resolve with Watch off: case 10 names the fix run, and case 11 offers no second one.
  const offFixing = runNeeds({ status: 'done', pr, watch: WATCH({ watching: false, status: 'fixing', resolving: true }) });
  assert.deepEqual(offFixing.map((n) => [n.id, n.actions.map((a) => a.id)]), [['fixing', ['watch']], ['conflicts', []]]);
  // The PR branch needs an open PR; the base branch needs none open.
  assert.deepEqual(ids(runNeeds({ status: 'done', pr: { ...OPEN, open: false, problem: 'conflicts' }, watch: WATCH() })), [],
    'a closed PR raises no PR branch');
  const closed = runNeed({ status: 'done', pr: { ...OPEN, open: false, problem: 'conflicts' }, watch: WATCH(), base });
  assert.deepEqual([closed.text, acts(closed).map(([id]) => id)], ['This branch conflicts with dev.', ['base-pipeline']],
    'a closed PR that still conflicts raises only the base branch');
  for (const problem of ['', 'failing']) {
    assert.equal(runNeeds({ status: 'done', pr: { ...OPEN, problem }, watch: WATCH(), base }).some((n) => n.id === 'conflicts'), false,
      `an open PR (problem "${problem}") raises no base branch`);
  }
  // {base} is pr.base, else base.name, else the base branch.
  assert.equal(runNeed({ status: 'done', pr, watch: WATCH(), base: { name: 'main', canResolve: false } }).text,
    'This branch conflicts with dev. The pull request cannot merge until that is fixed.', 'pr.base wins over base.name');
  assert.equal(runNeed({ status: 'done', pr: { ...pr, base: '' }, watch: WATCH(), base: { name: 'main', canResolve: false } }).text,
    'This branch conflicts with main. The pull request cannot merge until that is fixed.', '{base} falls back to base.name');
  assert.equal(runNeed({ status: 'done', pr: { ...pr, base: '' }, watch: WATCH() }).text,
    'This branch conflicts with the base branch. The pull request cannot merge until that is fixed.');
});

test('conflicts: Fix in terminal only with base.canResolve at Advanced or Expert', async () => {
  const { runNeed } = await load();
  const pr = { ...OPEN, problem: 'conflicts' };
  const TERMINAL = [{ id: 'base-terminal', label: 'Fix in terminal', icon: 'terminal', minLevel: 'advanced' }];
  const split = ['split', 'More ways to fix conflicts', TERMINAL];
  const plain = ['primary', '', []];
  const shape = (n) => [n.actions[0].kind, n.actions[0].menuLabel, n.actions[0].menu];
  const onPr = (base, level) => shape(runNeed({ status: 'done', pr, watch: WATCH(), base, level }));
  for (const level of ['advanced', 'expert', undefined]) {
    assert.deepEqual(onPr({ name: 'dev', canResolve: true, prOpen: true }, level), split, `canResolve at ${level}`);
    assert.deepEqual(onPr({ name: 'dev', canResolve: false, prOpen: true }, level), plain, `no canResolve at ${level}`);
    assert.deepEqual(onPr(null, level), plain, `no base at ${level}`);
  }
  assert.deepEqual(onPr({ name: 'dev', canResolve: true, prOpen: true }, 'simple'), plain, 'not at Simple, even with canResolve');
  // The base branch is true only with canResolve at Advanced or Expert, so it always carries the item.
  for (const level of ['advanced', 'expert']) {
    assert.deepEqual(shape(runNeed({ status: 'done', pr: null, base: { name: 'main', canResolve: true, prOpen: false }, level })), split, level);
  }
});

test('checks failing: watch on, off, not read; fixing: resolving, mergingBase, no View fix run without a pipeline', async () => {
  const { runNeed } = await load();
  const pr = { ...OPEN, problem: 'failing' };
  const on = runNeed({ status: 'done', pr, watch: WATCH({ watching: true, status: 'watching' }) });
  assert.equal(on.text, 'Checks are failing on worca#1712. Watch is on.');
  assert.equal(on.actions[0].checked, true);
  const waiting = runNeed({ status: 'done', pr, watch: WATCH({ watching: true, status: 'watching', reason: 'waiting-checkout' }) });
  assert.equal(waiting.text, "Checks are failing on worca#1712. Watch is waiting: the run's local copy is in use (an open terminal or a running action).");
  const unread = runNeed({ status: 'done', pr, watch: null });
  assert.equal(unread.text, 'Checks are failing on worca#1712.');
  assert.deepEqual(unread.actions, []);
  const fix = (over) => runNeed({ status: 'done', pr: OPEN, watch: WATCH({ watching: true, status: 'fixing', ...over }) });
  assert.equal(fix({ resolving: true }).text, 'Resolving conflicts on worca#1712');
  assert.equal(fix({ mergingBase: 'main' }).text, 'Merging main into worca#1712');
  assert.deepEqual(acts(fix({})).map(([id]) => id), ['watch'], 'no View fix run without an active pipeline');
  for (const status of ['starting', 'publishing']) assert.equal(fix({ status }).id, 'fixing', status);
  assert.equal(runNeed({ status: 'done', pr: OPEN, watch: WATCH({ watching: false, status: 'fixing', activePipelineId: 'p' }) }).actions[1].checked,
    false, 'a draining fix with Watch off');
});

test('watch stopped: 1 fix run, 0, a count below 0 or not finite; an unknown or inherited reason; the chat; a round, a run not done', async () => {
  const { runNeed, runNeeds } = await load();
  const at = (watch, over = {}) => runNeed({ status: 'done', pr: OPEN, watch: WATCH({ status: 'needs-person', ...watch }), ...over });
  assert.equal(at({ reason: 'fix-failed', fixRuns: 1 }).text, 'Watch stopped after 1 fix run. The last fix run failed.');
  assert.equal(at({ reason: 'cap', fixRuns: 0 }).text, 'Watch stopped. Checks still failing.');
  assert.equal(at({ reason: 'nope', fixRuns: 2 }).text, 'Watch stopped after 2 fix runs. It needs a person.');
  assert.equal(at({ reason: null, fixRuns: 2.7 }).text, 'Watch stopped after 2 fix runs. It needs a person.', 'a whole count');
  for (const fixRuns of [-2, Infinity, -Infinity, NaN, 'many']) {
    assert.equal(at({ reason: 'cap', fixRuns }).text, 'Watch stopped. Checks still failing.', `${String(fixRuns)} reads 0`);
  }
  for (const reason of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
    assert.equal(at({ reason, fixRuns: 2 }).text, 'Watch stopped after 2 fix runs. It needs a person.', `an inherited key is no reason: ${reason}`);
  }
  const enabled = at({}, { chat: 'th_9' }).actions[0];
  assert.deepEqual([enabled.disabled, enabled.title], [false, "Opens the run's chat"]);
  const none = at({}, { chat: null }).actions[0];
  assert.deepEqual([none.disabled, none.title], [true, 'No chat follows this run']);
  const unasked = at({}).actions[0];
  assert.deepEqual([unasked.disabled, unasked.title], [true, '']);
  assert.equal(runNeeds({ status: 'done', round: true, pr: OPEN, watch: WATCH({ status: 'needs-person' }) }).some((n) => n.id === 'watch-stopped'), false,
    'a round never raises it');
  for (const status of ['running', 'paused', 'error', 'stopped']) {
    assert.equal(runNeeds({ status, pr: OPEN, watch: WATCH({ status: 'needs-person' }) }).some((n) => n.id === 'watch-stopped'), false, status);
  }
});

test('failed, stopped: Open logs carries logsLevel; no step reads The run failed.; Stopped. with neither', async () => {
  const { runNeed } = await load();
  const f = runNeed({ status: 'error', logsLevel: 'expert' });
  assert.equal(f.text, 'The run failed.');
  assert.equal(f.actions[0].minLevel, 'expert');
  assert.equal(runNeed({ status: 'error', end: { step: 'Plan' } }).text, 'Plan failed.');
  assert.equal(runNeed({ status: 'stopped' }).text, 'Stopped.');
  assert.equal(runNeed({ status: 'stopped', end: { at: '09:05' } }).text, 'Stopped. Finished at 09:05.');
});

test('a merged or closed pull request, and a workspace run, raise no PR case', async () => {
  const { runNeeds } = await load();
  const closed = { ...OPEN, open: false };
  for (const pr of [{ ...closed, problem: 'conflicts' }, { ...closed, problem: 'failing' }, closed, null]) {
    const watches = [WATCH({ status: 'needs-person', reason: 'cap', fixRuns: 2 }), WATCH({ watching: true, status: 'fixing', activePipelineId: 'p' }), null];
    for (const watch of watches) {
      assert.deepEqual(ids(runNeeds({ status: 'done', pr, watch, base: null })), [], JSON.stringify({ pr, watch }));
    }
  }
});

test('every action a person needs at Simple carries no minLevel (I12); only Open logs carries logsLevel, and no menu shows', async () => {
  const { runNeeds } = await load();
  const inputs = [
    { status: 'running', ask: ASK() },
    { status: 'error', kept: { provisional: false, patch: PATCH }, end: { step: 'Plan' } },
    ...['cost_pipeline', 'cost_total_policy'].map((reason) => ({ status: 'paused', pause: { reason, line: 'Paused' } })),
    { status: 'done', pr: OPEN, watch: WATCH({ status: 'needs-person', reason: 'cap' }), chat: 'th_1' },
    { status: 'done', pr: { ...OPEN, problem: 'failing' }, watch: WATCH({ watching: true, status: 'fixing', activePipelineId: 'p' }) },
    { status: 'done', pr: { ...OPEN, problem: 'conflicts' }, watch: WATCH(), base: { name: 'dev', canResolve: true, prOpen: true } },
    { status: 'done', review: { sandbox: 'Docker', files: [{ path: 'a', why: 'b' }] }, away: { answers: 2, checks: 1 }, warnings: ['a', 'b'],
      scope: SCOPE },
  ];
  const seen = new Set();
  for (const x of inputs) {
    for (const n of runNeeds({ ...x, level: 'simple', logsLevel: 'expert' })) {
      for (const a of n.actions) {
        seen.add(a.id);
        assert.equal(a.minLevel, a.id === 'open-logs' ? 'expert' : '', `${n.id}: ${a.id}`);
        assert.deepEqual(a.menu, [], `${n.id}: ${a.id}`);
      }
    }
  }
  assert.deepEqual([...seen].sort(), ['answer', 'apply-kept', 'ask-changes', 'away-answers', 'cost-override', 'details', 'discard-kept',
    'fix-conflicts', 'fix-run', 'open-logs', 'open-policy', 'open-settings', 'past-team-cap', 'patch', 'watch'], 'every action id is covered');
});

test('notices: sandbox review, network, warnings, scope and away', async () => {
  const { runNeed, runNeeds } = await load();
  const one = runNeed({ status: 'done', review: { sandbox: 'E2B', files: [{ path: 'Makefile', why: 'a build file' }] } });
  assert.equal(one.text, 'The E2B sandbox changed 1 file that run on this machine when someone uses them. Review them before running them here.');
  const three = runNeed({ status: 'done', review: { sandbox: 'E2B', files: ['a', 'b', 'c'].map((p) => ({ path: p, why: 'w' })) } });
  assert.match(three.text, /changed 3 files that run/);
  assert.deepEqual(three.details.items, ['a: w', 'b: w', 'c: w']);
  assert.deepEqual(runNeeds({ status: 'done', review: { sandbox: 'E2B', files: [] } }), [], 'no files: no review');
  assert.equal(runNeed({ status: 'running', network: { host: 'h', until: '1' } }).id, 'network', 'shown running');
  for (const status of ['paused', 'pausing', 'interrupted']) {
    assert.equal(runNeeds({ status, network: { host: 'h', until: '1' } }).some((n) => n.id === 'network'), false, `not while ${status}`);
  }
  const w1 = runNeed({ status: 'running', warnings: ['only one'] });
  assert.deepEqual([w1.text, w1.more, w1.actions, w1.details], ['only one', '', [], null]);
  const plainScope = runNeed({ status: 'running', scope: { ...SCOPE, cross: false, steps: 3, files: 4 } });
  assert.deepEqual([plainScope.icon, plainScope.text], ['info', '3 steps touched 4 files outside the checkout']);
  const loose = runNeed({ status: 'running', scope: { groups: SCOPE.groups, steps: 2.9, cross: 'yes' } });
  assert.deepEqual([loose.icon, loose.text], ['info', '2 steps touched 0 files outside the checkout'],
    'whole counts, 0 when missing; only cross === true is cross, as the scope line reads it (run-scope-line.mjs)');
  assert.equal(runNeeds({ status: 'running', scope: { ...SCOPE, groups: [] } }).length, 0, 'no groups: no scope');
  assert.equal(runNeed({ status: 'done', away: { answers: 3, checks: 0 } }).icon, 'info');
  const checks = runNeed({ status: 'done', away: { answers: 3, checks: 2 } });
  assert.deepEqual([checks.icon, checks.text], ['warn', 'Away mode: 3 answers while you were away, 2 to check.']);
  assert.equal(runNeeds({ status: 'done', away: { answers: 0, checks: 0 } }).length, 0);
});

/** Deep-freeze a plain object. */
function freeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) freeze(v); }
  return o;
}
/** Every object reachable from `o`. */
function objectsOf(o, into = new Set()) {
  if (o && typeof o === 'object' && !into.has(o)) { into.add(o); for (const v of Object.values(o)) objectsOf(v, into); }
  return into;
}
test('the function is pure (I15): the same input twice gives deep-equal, fresh output; a deep-frozen input does not throw', async () => {
  const { runNeeds } = await load();
  const input = () => ({ status: 'error', state: 'failed', level: 'advanced', logsLevel: 'advanced', ask: ASK(),
    kept: { provisional: false, patch: PATCH }, end: { step: 'Implementation', by: 'ana', at: '14:19' },
    pr: { ...OPEN, problem: 'conflicts' }, watch: WATCH(), base: { name: 'dev', canResolve: true, prOpen: true },
    review: { sandbox: 'Docker', files: [{ path: 'a', why: 'b' }] }, warnings: ['w1', 'w2'], scope: SCOPE, away: { answers: 1, checks: 1 } });
  const frozen = freeze(input());
  const a = runNeeds(frozen);
  const b = runNeeds(frozen);
  assert.deepEqual(a, b);
  assert.deepEqual(frozen, freeze(input()), 'the input is unchanged');
  assert.notEqual(a[0], b[0], 'a fresh output each call');
  // No object is shared with another call or taken from the input, except the scope that the scope need hands on (C3).
  const own = (needs) => objectsOf(needs.map((n) => (n.id === 'scope' ? { ...n, details: null } : n)));
  const inA = own(a);
  const inInput = objectsOf(frozen);
  for (const o of own(b)) assert.ok(!inA.has(o), `shared by two calls: ${JSON.stringify(o)}`);
  for (const o of inA) assert.ok(!inInput.has(o), `taken from the input: ${JSON.stringify(o)}`);
  assert.equal(find(a, 'scope').details.scope, frozen.scope);
  assert.ok(find(a, 'conflicts').actions[0].menu.length && find(a, 'warnings').details.items.length, 'the input reaches the menu and the list');
});

test('a watch stopped on an unfetched base says which ref is missing', async () => {
  const { runNeeds } = await load();
  const [n] = runNeeds({ status: 'done', pr: OPEN, watch: WATCH({ status: 'needs-person', reason: 'base-not-fetched:upstream/dev', fixRuns: 0 }) });
  assert.match(JSON.stringify(n), /Watch stopped\. The pull request's base commit is not in upstream\/dev: fetch dev from its repository\./);
});
