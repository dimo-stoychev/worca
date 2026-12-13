// test/chat-widgets-view.test.mjs — the view of a widget (plan 02 C1, README S6): a record and live facts in, what a
// card shows out. Pure: the facts are given directly. Row text is the design's (FL tables); no workflow is read. The
// card's figure (`hero`, the square cards of the redesign, 2026-12-09) is worked out here too, over the rows before the cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutOf, bindTargets, widgetView, widgetTier, widgetMark, stateMark, rowsHero } from '../src/shared/chat-widgets/view.mjs';
import { checkRows } from './helpers/rows.mjs';

const RUN = '3f9a1c2e';
const SEQ = 'seq_5b7c9d1e0f12';
const MEMBER = 'a1b2c3d4';
const BUILD = 'c3d4e5f6';

/** facts(kind, id) from a plain table: `{ 'run:3f9a1c2e': {...} }`; a missing key is "not loaded yet". */
const factsOf = (table) => (kind, id) => table[`${kind}:${id}`];
const row = (mark, text, end = '', extra = {}) => ({ mark, text, end, child: false, opens: null, piece: null, ...extra });
const kid = (mark, text, end) => ({ mark, text, end, child: true, opens: null, piece: null });
const step = (name, state, extra = {}) => ({ name, state, count: null, items: null, ...extra });
const PLANNING = { id: 'planning', title: 'Planning', rows: [{ bind: { steps: RUN } }], buttons: [] };
const planFile = (label, path) => ({ label, state: 'done', open: { artifact: { run: RUN, path } } });
// W2, the page's example.
const PLANS = {
  id: 'plans', title: 'Plans',
  rows: [planFile('Roles and permissions', 'p1t1-plan.md'), planFile('Invites', 'p2t1-plan.md'),
    planFile('Billing data', 'p2t2-plan.md'), planFile('Billing page', 'p3t1-plan.md')],
  buttons: [{ id: 'build-all', label: 'Build all in a row', propose: { tool: 'propose_run_sequence', input: { fromRun: RUN } } }],
};
const fileRow = (label, path) => row('done', label, '', { opens: { file: { run: RUN, path } } });

test('view: Planning at Split asks (FL step 2)', () => {
  const v = widgetView(PLANNING, factsOf({
    [`run:${RUN}`]: { id: RUN, title: 'Plan team accounts', state: 'needs-you', step: null },
    [`steps:${RUN}`]: [step('Split', 'needs-you'), step('Plan', 'waiting'), step('Sweep', 'waiting')],
  }));
  assert.equal(v.id, 'planning');
  assert.equal(v.title, 'Planning');
  assert.equal(v.sub, 'Step 1 of 3');
  assert.deepEqual(v.rows, [row('ask', 'Split', 'Needs you'), row('wait', 'Plan'), row('wait', 'Sweep')]);
  assert.equal(v.more, 0);
  assert.equal(v.moreOpens, null);
  assert.deepEqual(v.buttons, []);
  assert.equal(v.folded, false);
});

test('view: Planning while plans are written (FL step 3)', () => {
  const items = [{ title: 'Roles and permissions', state: 'done' }, { title: 'Invites', state: 'working' },
    { title: 'Billing data', state: 'working' }, { title: 'Billing page', state: 'waiting' }];
  const v = widgetView(PLANNING, factsOf({
    [`run:${RUN}`]: { id: RUN, title: 'Plan team accounts', state: 'working', step: 'Plan' },
    [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'working', { count: { done: 1, total: 4 }, items }), step('Sweep', 'waiting')],
  }));
  assert.equal(v.sub, 'Step 2 of 3');
  assert.deepEqual(v.rows, [
    row('done', 'Split'), row('work', 'Plan', '1 of 4'),
    kid('done', 'Roles and permissions', ''), kid('work', 'Invites', 'Working'), kid('work', 'Billing data', 'Working'),
    kid('wait', 'Billing page', 'Waiting'),
    row('wait', 'Sweep'),
  ]);
});

test('view: child rows show while the step works, needs you or is paused, and go once it ends (D10)', async () => {
  const items = [{ title: 'Invites', state: 'working' }];
  await checkRows(['working', 'needs-you', 'paused', 'done', 'failed', 'stopped', 'skipped', 'waiting'].map((state) => ({ name: state, run: () => {
    const v = widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [step('Plan', state, { count: { done: 0, total: 1 }, items })] }));
    const shown = ['working', 'needs-you', 'paused'].includes(state);
    assert.equal(v.rows.filter((r) => r.child).length, shown ? 1 : 0);
  } })));
});

test('view: Planning at Sweep asks (FL step 4)', () => {
  const items = ['Roles and permissions', 'Invites', 'Billing data', 'Billing page'].map((title) => ({ title, state: 'done' }));
  const v = widgetView(PLANNING, factsOf({
    [`run:${RUN}`]: { id: RUN, title: 'Plan team accounts', state: 'needs-you', step: null },
    [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'done', { count: { done: 4, total: 4 }, items }), step('Sweep', 'needs-you')],
  }));
  assert.equal(v.sub, 'Step 3 of 3');
  assert.deepEqual(v.rows, [row('done', 'Split'), row('done', 'Plan', '4 of 4'), row('ask', 'Sweep', 'Needs you')]);
});

test('view: a failed step says Failed; Needs you wins over the count', () => {
  const v = widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [
    step('Split', 'failed'), step('Plan', 'needs-you', { count: { done: 1, total: 4 } }), step('Sweep', 'failed', { count: { done: 0, total: 2 } }),
  ] }));
  assert.deepEqual(v.rows.map((r) => r.end), ['Failed', 'Needs you', 'Failed']);
});

test('view: Plans ready (FL step 5, W2)', () => {
  const v = widgetView(PLANS, factsOf({}));
  assert.equal(v.sub, '4 files');
  assert.deepEqual(v.rows, [fileRow('Roles and permissions', 'p1t1-plan.md'), fileRow('Invites', 'p2t1-plan.md'),
    fileRow('Billing data', 'p2t2-plan.md'), fileRow('Billing page', 'p3t1-plan.md')]);
  assert.deepEqual(v.buttons, [{ id: 'build-all', label: 'Build all in a row', state: 'ready' }]);
});

test('view: a written row: no state, no mark; value is the end; an attachment opens as itself', () => {
  const w = { id: 'notes', title: 'Notes', rows: [{ label: 'Brief', value: 'v2', open: { attachment: 'att_1' } }, { label: 'Plain' }] };
  const v = widgetView(w, factsOf({}));
  assert.deepEqual(v.rows, [row(null, 'Brief', 'v2', { opens: { attachment: 'att_1' } }), row(null, 'Plain')]);
  assert.equal(v.sub, '');
});

test('view: a written row passes its piece on (chat flow C20)', () => {
  const at = '2026-12-05T10:00:00.000Z';
  const w = { id: 'pics', title: 'Pictures', rows: [
    { label: 'Tasks', value: '3 of 8', cells: ['done', 'done', 'done', 'work', 'work', 'failed', 'wait', 'wait'] },
    { label: 'Tasks built', state: 'done', ring: { done: 6, total: 8 } },
    { label: 'Changes', changes: { added: 822, removed: 120, files: 14 }, open: { attachment: 'att_1' } },
    { label: 'No files', changes: { added: 1, removed: 0 } },
    { label: 'Running', clock: { since: at } },
    { label: 'Until it starts', clock: { until: at } },
    { label: 'Plain' },
  ] };
  const v = widgetView(w, factsOf({}));
  assert.deepEqual(v.rows, [
    row(null, 'Tasks', '3 of 8', { piece: { kind: 'cells', cells: ['done', 'done', 'done', 'work', 'work', 'failed', 'wait', 'wait'] } }),
    row('done', 'Tasks built', '', { piece: { kind: 'ring', done: 6, total: 8 } }),
    row(null, 'Changes', '', { opens: { attachment: 'att_1' }, piece: { kind: 'changes', added: 822, removed: 120, files: 14 } }),
    row(null, 'No files', '', { piece: { kind: 'changes', added: 1, removed: 0, files: null } }),
    row(null, 'Running', '', { piece: { kind: 'clock', since: at } }),
    row(null, 'Until it starts', '', { piece: { kind: 'clock', until: at } }),
    row(null, 'Plain'),
  ]);
  assert.notEqual(v.rows[0].piece.cells, w.rows[0].cells, 'a copy: the painter never holds the record');
  // A stored record the checker would refuse draws no piece (the view never throws on one).
  const odd = widgetView({ id: 'o', title: 'O', rows: [{ label: 'a', ring: 'x' }, { label: 'b', cells: 'done' }, { label: 'c', clock: {} }] },
    factsOf({}));
  assert.deepEqual(odd.rows.map((r) => r.piece), [null, null, null]);
});

test('view: a held button (FL step 6)', async () => {
  await checkRows([['waiting', 'waiting'], ['starting', 'starting'], ['scheduled', 'scheduled'], ['started', 'ready'], ['bogus', 'ready']]
    .map(([held, want]) => ({ name: held, run: () => {
      const v = widgetView(PLANS, factsOf({}), { holds: { 'plans/build-all': { card: 'card_1a2b3c4d', state: held } } });
      assert.equal(v.buttons[0].state, want);
    } })));
  assert.equal(widgetView(PLANS, factsOf({}), { holds: { 'other/build-all': { state: 'waiting' } } }).buttons[0].state, 'ready');
});

test('view: folded passes through; rows are the same folded or not', () => {
  const open = widgetView(PLANS, factsOf({}));
  const folded = widgetView(PLANS, factsOf({}), { folded: true });
  assert.equal(folded.folded, true);
  assert.deepEqual(folded.rows, open.rows);
  assert.equal(folded.sub, open.sub);
});

test('view: Build bound to the sequence (FL step 7)', () => {
  const w = { id: 'build', title: 'Build', rows: [{ bind: { group: SEQ, each: true } }] };
  const v = widgetView(w, factsOf({ [`group:${SEQ}`]: {
    id: SEQ, title: 'Build team accounts', state: 'working', done: 0, total: 4,
    members: [{ title: 'Roles and permissions', state: 'working', run: MEMBER }, { title: 'Invites', state: 'waiting', run: null },
      { title: 'Billing data', state: 'waiting', run: null }, { title: 'Billing page', state: 'waiting', run: null }],
  } }));
  assert.equal(v.sub, '4 runs, one after another');
  assert.deepEqual(v.rows, [
    row('work', 'Roles and permissions', 'Working', { opens: { run: MEMBER } }), row('wait', 'Invites', 'Waiting'),
    row('wait', 'Billing data', 'Waiting'), row('wait', 'Billing page', 'Waiting'),
  ]);
  const one = widgetView(w, factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'B', state: 'waiting', done: 0, total: 1,
    members: [{ title: 'Only', state: 'waiting', run: null }] } }));
  assert.equal(one.sub, '1 run');
  assert.equal(widgetView(w, factsOf({})).sub, '');
});

test('view: the app\'s row in the button\'s place (FL10)', () => {
  const w = { ...PLANS, rows: [...PLANS.rows, { label: 'Build all in a row', bind: { group: SEQ } }], buttons: [] };
  const v = widgetView(w, factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'Build team accounts', state: 'working', done: 0, total: 4, members: [] } }));
  assert.deepEqual(v.rows.at(-1), row('work', 'Build all in a row', '0 of 4', { opens: { group: SEQ } }));
  assert.equal(v.sub, '4 files');
});

test('view: a growing sequence says Planning until its plans became runs, then counts its build runs (chat flow C15)', () => {
  const w = { ...PLANS, rows: [...PLANS.rows, { label: 'Build all in a row', bind: { group: SEQ } }], buttons: [] };
  const planner = { title: 'Plan team accounts', state: 'working', run: MEMBER, plans: true };
  const before = { id: SEQ, title: 'Build team accounts', state: 'working', done: 0, total: 0, planning: true, members: [planner] };
  assert.deepEqual(widgetView(w, factsOf({ [`group:${SEQ}`]: before })).rows.at(-1),
    row('work', 'Build all in a row', 'Planning', { opens: { group: SEQ } }));
  const each = { id: 'build', title: 'Build', rows: [{ bind: { group: SEQ, each: true } }] };
  assert.equal(widgetView(each, factsOf({ [`group:${SEQ}`]: before })).sub, 'Planning');
  const { planning: _, ...after } = before;
  const grown = { ...after, total: 2, members: [{ ...planner, state: 'done' },
    { title: 'Roles', state: 'working', run: null }, { title: 'Invites', state: 'waiting', run: null }] };
  assert.equal(widgetView(w, factsOf({ [`group:${SEQ}`]: grown })).rows.at(-1).end, '0 of 2');
  assert.equal(widgetView(each, factsOf({ [`group:${SEQ}`]: grown })).sub, '2 runs, one after another');
});

test('view: one plan built (FL step 5 of the small task, FL14)', () => {
  const w = { id: 'plan', title: 'Plan', rows: [planFile('Copy link button', 'p1t1-plan.md'), { label: 'Build it', bind: { run: BUILD } }] };
  const v = widgetView(w, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'Build the Copy link button', state: 'working', step: 'Implement' } }));
  assert.deepEqual(v.rows[1], row('work', 'Build it', 'Working · Implement', { opens: { run: BUILD } }));
  assert.equal(v.sub, '1 file');
  const bare = { id: 'run', title: 'Run', rows: [{ bind: { run: BUILD } }] };
  const titled = widgetView(bare, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'Build the Copy link button', state: 'working', step: null } }));
  assert.deepEqual(titled.rows, [row('work', 'Build the Copy link button', 'Working', { opens: { run: BUILD } })]);
  const done = widgetView(bare, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'B', state: 'ready', step: 'Implement' } }));
  assert.deepEqual(done.rows, [row('done', 'B', '', { opens: { run: BUILD } })]);
  const asks = widgetView(bare, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'B', state: 'needs-you', step: 'Implement' } }));
  assert.equal(asks.rows[0].end, 'Needs you');
});

test('view: the word table (W24)', async () => {
  const want = {
    starting: ['work', 'Working'], working: ['work', 'Working'], 'needs-you': ['ask', 'Needs you'], waiting: ['wait', 'Waiting'],
    paused: ['wait', 'Paused'], stopped: ['wait', 'Stopped'], skipped: ['wait', 'Skipped'], canceled: ['wait', 'Canceled'],
    failed: ['failed', 'Failed'], ready: ['done', ''], 'in-review': ['done', ''], merged: ['done', ''], done: ['done', ''],
    todo: ['todo', ''],
    pending: [null, ''], error: [null, ''], '': [null, ''], undefined: [null, ''], toString: [null, ''],
  };
  await checkRows(Object.entries(want).map(([state, [mark, word]]) => ({ name: state, run: () => {
    assert.deepEqual(stateMark(state === 'undefined' ? undefined : state), { mark, word });
  } })));
});

test('view: a sequence row without each (W25)', async () => {
  const want = { working: 'work', 'needs-you': 'ask', stopped: 'failed', done: 'done', waiting: 'wait', canceled: 'wait' };
  await checkRows(Object.entries(want).map(([state, mark]) => ({ name: state, run: () => {
    const w = { id: 'build', title: 'Build', rows: [{ bind: { group: SEQ } }] };
    const v = widgetView(w, factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'Build team accounts', state, done: 2, total: 4, members: [] } }));
    assert.deepEqual(v.rows, [row(mark, 'Build team accounts', '2 of 4', { opens: { group: SEQ } })]);
  } })));
});

test('view: twelve rows, then +N more (W26)', () => {
  const items = Array.from({ length: 13 }, (_, i) => ({ title: `Item ${i + 1}`, state: 'working' }));
  const many = widgetView(PLANNING, factsOf({
    [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'working', { count: { done: 0, total: 13 }, items }), step('Sweep', 'waiting')],
  }));
  assert.equal(many.rows.length, 11);
  assert.equal(many.more, 5);
  assert.deepEqual(many.moreOpens, { run: RUN });
  assert.equal(many.sub, 'Step 2 of 3', 'the sub-line reads the uncut rows');

  const written = Array.from({ length: 12 }, (_, i) => planFile(`Plan ${i + 1}`, `p${i + 1}-plan.md`));
  const swap = { id: 'plans', title: 'Plans', rows: [...written, { label: 'Build it', bind: { run: BUILD } }] };
  const v = widgetView(swap, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'B', state: 'working', step: null } }));
  assert.equal(v.rows.length, 11);
  assert.equal(v.more, 2);
  assert.deepEqual(v.moreOpens, { run: BUILD }, 'a written row\'s file never counts');
  assert.equal(v.sub, '12 files', 'counted on the uncut rows');

  const exactly = widgetView({ id: 'plans', title: 'Plans', rows: written }, factsOf({}));
  assert.equal(exactly.rows.length, 12);
  assert.equal(exactly.more, 0);
  assert.equal(exactly.moreOpens, null);

  const writtenOnly = widgetView({ id: 'plans', title: 'Plans', rows: [...written, planFile('Plan 13', 'p13.md')] }, factsOf({}));
  assert.equal(writtenOnly.more, 2);
  assert.equal(writtenOnly.moreOpens, null);

  const seq = { id: 'build', title: 'Build', rows: [...written.slice(0, 10), { bind: { group: SEQ, each: true } }] };
  const members = Array.from({ length: 3 }, (_, i) => ({ title: `M${i}`, state: 'waiting', run: null }));
  const s = widgetView(seq, factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'S', state: 'waiting', done: 0, total: 3, members } }));
  assert.equal(s.more, 2);
  assert.deepEqual(s.moreOpens, { group: SEQ });

  const files = { id: 'files', title: 'Files', rows: [{ bind: { files: RUN } }] };
  const f = widgetView(files, factsOf({ [`files:${RUN}`]: Array.from({ length: 14 }, (_, i) => ({ path: `f${i}.md`, name: `f${i}.md` })) }));
  assert.equal(f.more, 3);
  assert.deepEqual(f.moreOpens, { run: RUN });
  assert.equal(f.sub, '14 files');
});

// ---- the card's figure (redesign 2026-12-09): `rowsHero` over view rows, and `widgetView(...).hero` ----

const count = (done, total, segs) => ({ kind: 'count', done, total, segs });
const opensFile = (text) => row(null, text, '', { opens: { file: { run: RUN, path: `${text}.md` } } });

test('rowsHero: two or more marked rows give a count: how many are done of how many, and one segment per marked row', () => {
  assert.deepEqual(rowsHero([row('done', 'a'), row('done', 'b'), row('work', 'c'), row('wait', 'd'), row('wait', 'e')]),
    count(2, 5, ['done', 'done', 'work', 'todo', 'todo']));
  // The segment of each mark: done; at work now (it works, or it asks); failed; every other mark is still to do.
  assert.deepEqual(rowsHero(['done', 'work', 'ask', 'failed', 'wait', 'todo'].map((m) => row(m, m))),
    count(1, 6, ['done', 'work', 'work', 'failed', 'todo', 'todo']));
  assert.deepEqual(rowsHero([row('wait', 'a'), row('wait', 'b')]), count(0, 2, ['todo', 'todo']), 'nothing done yet reads 0 of 2');
  assert.deepEqual(rowsHero([row('done', 'a'), row('done', 'b')]), count(2, 2, ['done', 'done']));
  // The total is the marked rows: a row with no mark among them is not counted, and draws no segment.
  assert.deepEqual(rowsHero([row('done', 'a'), row(null, 'Note'), row('work', 'b'), opensFile('Brief')]), count(1, 2, ['done', 'work']));
  // A row that opens something counts as any other: the mark decides.
  assert.deepEqual(rowsHero([fileRow('Roles', 'p1.md'), fileRow('Invites', 'p2.md'), row('work', 'Build it', 'Working', { opens: { run: BUILD } })]),
    count(2, 3, ['done', 'done', 'work']));
});

test('rowsHero: a step\'s items are not counted; one marked row is no count; a picture row is the card\'s figure', () => {
  // Its own rows only: the child rows under a step at work say nothing in the figure.
  assert.deepEqual(rowsHero([row('done', 'Split'), row('work', 'Plan', '1 of 4'), kid('done', 'Roles', ''), kid('work', 'Invites', 'Working'),
    kid('wait', 'Billing', 'Waiting'), row('wait', 'Sweep')]), count(1, 3, ['done', 'work', 'todo']));
  assert.equal(rowsHero([row('work', 'Plan'), kid('done', 'Roles', ''), kid('done', 'Invites', '')]), null, 'two marked items under one marked step: no count');
  assert.equal(rowsHero([row('work', 'Build it')]), null, 'one marked row');
  assert.equal(rowsHero([row('done', 'a'), row(null, 'b')]), null, 'one marked row beside a plain one');
  assert.equal(rowsHero([row(null, 'a'), row(null, 'b')]), null, 'no mark and no file: nothing to count');
  // A card with a picture has no count of its own, however many of its rows are marked.
  const ring = row('done', 'Tasks built', '', { piece: { kind: 'ring', done: 6, total: 8 } });
  assert.equal(rowsHero([ring, row('done', 'a'), row('work', 'b')]), null);
  assert.equal(rowsHero([opensFile('a'), { ...opensFile('b'), piece: { kind: 'clock', since: '2026-12-05T10:00:00.000Z' } }]), null,
    'nor a count of files');
  assert.equal(rowsHero([]), null);
  assert.equal(rowsHero(null), null);
  assert.equal(rowsHero(undefined), null);
  assert.deepEqual(rowsHero([null, row('done', 'a'), undefined, row('done', 'b')]), count(2, 2, ['done', 'done']), 'a hole in the list is passed over');
});

test('rowsHero: no row marked and every row opens a file gives the files, a file attached to the chat among them too; a run or a plain row among them gives none', () => {
  assert.deepEqual(rowsHero(['a', 'b', 'c', 'd', 'e', 'f'].map(opensFile)), { kind: 'files', n: 6 });
  assert.deepEqual(rowsHero([opensFile('a')]), { kind: 'files', n: 1 }, 'one file is a figure too');
  assert.equal(rowsHero([opensFile('a'), row(null, 'Note')]), null, 'a row that opens nothing');
  assert.equal(rowsHero([opensFile('a'), row(null, 'Run', '', { opens: { run: BUILD } })]), null, 'a row that opens a run');
  // An attachment is a file too: its row draws the file's glyph (widget-card.mjs), so the figure counts it.
  assert.deepEqual(rowsHero([opensFile('a'), row(null, 'Photo', '', { opens: { attachment: 'att_1' } })]), { kind: 'files', n: 2 });
  assert.deepEqual(rowsHero([row(null, 'Photo', '', { opens: { attachment: 'att_1' } })]), { kind: 'files', n: 1 });
  // One marked file among them: not a count (one mark), and not the files (a row is marked).
  assert.equal(rowsHero([opensFile('a'), fileRow('b', 'b.md'), opensFile('c')]), null);
  // Two marked: the count, over the marked ones.
  assert.deepEqual(rowsHero([opensFile('a'), fileRow('b', 'b.md'), fileRow('c', 'c.md')]), count(2, 2, ['done', 'done']));
});

test('rowsHero: one segment per row up to 24 rows; past that the count stands alone', () => {
  const marked = (n) => Array.from({ length: n }, (_, i) => row(i < 3 ? 'done' : 'wait', `Row ${i + 1}`));
  const at = rowsHero(marked(24));
  assert.equal(at.segs.length, 24);
  assert.deepEqual([at.done, at.total], [3, 24]);
  assert.deepEqual(rowsHero(marked(25)), count(3, 25, null), 'no line of segments, the count is still whole');
  assert.deepEqual(rowsHero(marked(60)), count(3, 60, null));
});

test('view: the hero is the figure of the card\'s rows (FL tables)', () => {
  const steps = (...list) => widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: list })).hero;
  assert.deepEqual(steps(step('Split', 'needs-you'), step('Plan', 'waiting'), step('Sweep', 'waiting')), count(0, 3, ['work', 'todo', 'todo']),
    'Planning at Split asks: the step that asks is the one at work');
  const items = [{ title: 'Roles and permissions', state: 'done' }, { title: 'Invites', state: 'working' }, { title: 'Billing data', state: 'working' }];
  assert.deepEqual(steps(step('Split', 'done'), step('Plan', 'working', { count: { done: 1, total: 3 }, items }), step('Sweep', 'waiting')),
    count(1, 3, ['done', 'work', 'todo']), 'the steps, never the items of the step at work');
  assert.deepEqual(steps(step('Split', 'done'), step('Plan', 'failed'), step('Sweep', 'skipped')), count(1, 3, ['done', 'failed', 'todo']));
  // Plans ready (W2): four written rows, each done and each a file. The count wins; the view still gives the sub-line,
  // and the card shows the one the figure does not say (test/ui-chat-widgets-card.test.mjs).
  const plans = widgetView(PLANS, factsOf({}));
  assert.deepEqual(plans.hero, count(4, 4, ['done', 'done', 'done', 'done']));
  assert.equal(plans.sub, '4 files');
  // The app's row in the button's place (FL10) is one more marked row.
  const building = widgetView({ ...PLANS, rows: [...PLANS.rows, { label: 'Build all in a row', bind: { group: SEQ } }], buttons: [] },
    factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'Build team accounts', state: 'working', done: 0, total: 4, members: [] } }));
  assert.deepEqual(building.hero, count(4, 5, ['done', 'done', 'done', 'done', 'work']));
  // A sequence's runs, one row each.
  const each = widgetView({ id: 'build', title: 'Build', rows: [{ bind: { group: SEQ, each: true } }] }, factsOf({ [`group:${SEQ}`]: {
    id: SEQ, title: 'Build team accounts', state: 'working', done: 1, total: 3,
    members: [{ title: 'Roles', state: 'merged', run: MEMBER }, { title: 'Invites', state: 'working', run: BUILD }, { title: 'Billing', state: 'waiting', run: null }],
  } }));
  assert.deepEqual(each.hero, count(1, 3, ['done', 'work', 'todo']));
  // The files a run wrote: no row is marked and each opens a file.
  const files = (n) => widgetView({ id: 'files', title: 'Files', rows: [{ bind: { files: RUN } }] },
    factsOf({ [`files:${RUN}`]: Array.from({ length: n }, (_, i) => ({ path: `f${i}.md`, name: `f${i}.md` })) }));
  assert.deepEqual(files(6).hero, { kind: 'files', n: 6 });
  assert.deepEqual(files(1).hero, { kind: 'files', n: 1 });
  assert.equal(files(0).hero, null, 'no rows: no figure (the sub-line says No files)');
});

test('view: no hero for one marked row, plain rows, a row not loaded or gone, an empty card, and a card with a picture', () => {
  const bare = { id: 'run', title: 'Run', rows: [{ bind: { run: BUILD } }] };
  assert.equal(widgetView(bare, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'B', state: 'working', step: null } })).hero, null, 'one run: one mark');
  assert.equal(widgetView({ id: 'notes', title: 'Notes', rows: [{ label: 'Brief', value: 'v2', open: { attachment: 'att_1' } }, { label: 'Plain' }] },
    factsOf({})).hero, null);
  assert.equal(widgetView(PLANNING, () => undefined).hero, null, 'not loaded yet: the one "…" row');
  assert.equal(widgetView(PLANNING, () => null).hero, null, 'gone: the one "Removed" row');
  assert.equal(widgetView({ ...PLANS, rows: [] }, factsOf({})).hero, null);
  assert.equal(widgetView(null, factsOf({})).hero, null);
  const pics = { id: 'pics', title: 'Pictures', rows: [
    { label: 'Tasks built', state: 'done', ring: { done: 6, total: 8 } }, { label: 'Roles', state: 'done' }, { label: 'Invites', state: 'wait' }] };
  assert.equal(widgetView(pics, factsOf({})).hero, null, 'the picture is the card\'s figure');
  // A picture the view does not take (a stored record the checker would refuse) is no picture: the rows count again.
  const odd = { ...pics, rows: [{ label: 'Tasks built', state: 'done', ring: 'x' }, ...pics.rows.slice(1)] };
  assert.deepEqual(widgetView(odd, factsOf({})).hero, count(2, 3, ['done', 'done', 'todo']));
});

test('view: the hero counts every row, the ones behind "+N more" too; folded or not it is the same', () => {
  // Thirteen marked rows: eleven are shown, the figure says all thirteen.
  const written = Array.from({ length: 12 }, (_, i) => planFile(`Plan ${i + 1}`, `p${i + 1}-plan.md`));
  const swap = { id: 'plans', title: 'Plans', rows: [...written, { label: 'Build it', bind: { run: BUILD } }] };
  const v = widgetView(swap, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'B', state: 'working', step: null } }));
  assert.equal(v.rows.length, 11);
  assert.equal(v.more, 2);
  assert.deepEqual(v.hero, count(12, 13, [...Array.from({ length: 12 }, () => 'done'), 'work']), 'the run at work is behind the cut, and counted');
  assert.deepEqual(rowsHero(v.rows), count(11, 11, Array.from({ length: 11 }, () => 'done')), 'the shown rows alone would say 11 of 11');
  // Fourteen files: eleven rows and "+3 more"; the figure says 14 files, as the sub-line does.
  const f = widgetView({ id: 'files', title: 'Files', rows: [{ bind: { files: RUN } }] },
    factsOf({ [`files:${RUN}`]: Array.from({ length: 14 }, (_, i) => ({ path: `f${i}.md`, name: `f${i}.md` })) }));
  assert.equal(f.rows.length, 11);
  assert.equal(f.more, 3);
  assert.deepEqual(f.hero, { kind: 'files', n: 14 });
  assert.equal(f.sub, '14 files');
  // A step's items fill the card past the cut: the count is still the steps'.
  const items = Array.from({ length: 13 }, (_, i) => ({ title: `Item ${i + 1}`, state: 'working' }));
  const many = widgetView(PLANNING, factsOf({
    [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'working', { count: { done: 0, total: 13 }, items }), step('Sweep', 'waiting')],
  }));
  assert.equal(many.more, 5);
  assert.deepEqual(many.hero, count(1, 3, ['done', 'work', 'todo']), 'Sweep is behind the cut, and counted');
  // A long sequence: past 24 rows the count stands alone.
  const members = Array.from({ length: 25 }, (_, i) => ({ title: `M${i}`, state: i < 2 ? 'merged' : 'waiting', run: null }));
  const long = widgetView({ id: 'build', title: 'Build', rows: [{ bind: { group: SEQ, each: true } }] },
    factsOf({ [`group:${SEQ}`]: { id: SEQ, title: 'S', state: 'working', done: 2, total: 25, members } }));
  assert.equal(long.rows.length, 11);
  assert.deepEqual(long.hero, count(2, 25, null));
  assert.deepEqual(widgetView(swap, factsOf({}), { folded: true }).hero, widgetView(swap, factsOf({})).hero, 'folded passes through; the figure is the rows\'');
});

test('view: not loaded and gone (D11, W27a)', () => {
  const build = { id: 'b', title: 'B', rows: [{ label: 'Build it', bind: { run: BUILD } }] };
  const bare = { id: 'b', title: 'B', rows: [{ bind: { run: BUILD } }] };
  const blank = (text) => [row(null, text)];
  assert.deepEqual(widgetView(build, () => undefined).rows, blank('Build it'));
  assert.deepEqual(widgetView(bare, () => undefined).rows, blank('…'));
  assert.deepEqual(widgetView(build, () => null).rows, blank('Build it'));
  assert.deepEqual(widgetView(bare, () => null).rows, blank('Removed'));
  for (const bind of [{ steps: RUN }, { files: RUN }, { group: SEQ }, { group: SEQ, each: true }]) {
    const w = { id: 'x', title: 'X', rows: [{ bind }] };
    assert.deepEqual(widgetView(w, () => undefined).rows, blank('…'), JSON.stringify(bind));
    assert.deepEqual(widgetView(w, () => null).rows, blank('Removed'), JSON.stringify(bind));
  }
});

test('view: sub-line of an ended run', async () => {
  const steps = [step('Split', 'done'), step('Plan', 'done'), step('Sweep', 'done')];
  await checkRows([['ready', 'Done'], ['in-review', 'Done'], ['merged', 'Done'], ['failed', 'Failed'], ['stopped', 'Stopped']]
    .map(([state, sub]) => ({ name: state, run: () => {
      const v = widgetView(PLANNING, factsOf({ [`run:${RUN}`]: { id: RUN, title: 'T', state, step: null }, [`steps:${RUN}`]: steps }));
      assert.equal(v.sub, sub);
    } })));
  const all = (s) => [step('Split', s), step('Plan', s)];
  assert.equal(widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: all('done') })).sub, 'Step 2 of 2', 'every step done: k = n');
  assert.equal(widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [step('Split', 'skipped'), step('Plan', 'waiting')] })).sub, 'Step 2 of 2');
  assert.equal(widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'waiting'), step('Sweep', 'waiting')] })).sub,
    'Step 2 of 3', 'nothing works or asks: the first step not done');
  assert.equal(widgetView({ ...PLANS, rows: [] }, factsOf({})).sub, '', 'no rows: no sub-line');
  assert.equal(widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [] })).sub, '');
  assert.equal(widgetView(PLANNING, factsOf({})).sub, '');
  const filesOnly = (n) => widgetView({ id: 'f', title: 'Files', rows: [{ bind: { files: RUN } }] },
    factsOf({ [`files:${RUN}`]: Array.from({ length: n }, (_, i) => ({ path: `f${i}`, name: `f${i}` })) })).sub;
  assert.deepEqual([filesOnly(0), filesOnly(1), filesOnly(3)], ['No files', '1 file', '3 files']);
  const two = widgetView({ id: 'f', title: 'Files', rows: [{ bind: { files: RUN } }, { bind: { files: BUILD } }] },
    factsOf({ [`files:${RUN}`]: [{ path: 'a', name: 'a' }], [`files:${BUILD}`]: [{ path: 'b', name: 'b' }] }));
  assert.equal(two.sub, '2 files');
  // m7: a files fact not loaded yet, or gone, says nothing rather than "No files".
  const filesOf = (fact) => widgetView({ id: 'f', title: 'Files', rows: [{ bind: { files: RUN } }] }, factsOf({ [`files:${RUN}`]: fact })).sub;
  assert.deepEqual([filesOf(undefined), filesOf(null)], ['', '']);
  // Not every row is files-bound: the files rule does not fit, and a written row with no file counts nothing.
  const mixed = { id: 'm', title: 'Mixed', rows: [{ bind: { files: RUN } }, { label: 'Note' }] };
  assert.equal(widgetView(mixed, factsOf({ [`files:${RUN}`]: [] })).sub, '');
  // The current step is the first that works OR asks.
  assert.equal(widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'failed'), step('Sweep', 'needs-you')] })).sub,
    'Step 3 of 3');
  assert.deepEqual(two.rows[1], row(null, 'b', '', { opens: { file: { run: BUILD, path: 'b' } } }));
  const twoRows = { id: 'p', title: 'P', rows: [{ bind: { steps: RUN } }, { bind: { run: BUILD } }] };
  assert.equal(widgetView(twoRows, factsOf({ [`steps:${RUN}`]: [step('Split', 'working')] })).sub, '', 'two record rows: no step line');
});

test('view: tier and mark', () => {
  const working = widgetView(PLANNING, factsOf({ [`steps:${RUN}`]: [step('Split', 'done'), step('Plan', 'working')] }));
  assert.equal(widgetTier(widgetView(PLANS, factsOf({}))), 1);
  assert.equal(widgetTier(working), 2);
  assert.equal(widgetTier(widgetView({ ...PLANS, buttons: [] }, factsOf({}))), 3);
  assert.equal(widgetTier(widgetView({ id: 'x', title: 'X', rows: [{ label: 'a', state: 'failed' }, { label: 'b' }] }, factsOf({}))), 2);
  assert.equal(widgetTier(widgetView({ id: 'x', title: 'X', rows: [{ label: 'a', state: 'ask' }] }, factsOf({}))), 2);
  assert.equal(widgetTier(widgetView({ id: 'x', title: 'X', rows: [{ label: 'a', state: 'wait' }] }, factsOf({}))), 3);
  const v = (...marks) => ({ rows: marks.map((mark) => ({ mark })) });
  assert.equal(widgetMark(v('done', 'wait', 'work', 'failed', 'ask')), 'ask');
  assert.equal(widgetMark(v('done', 'wait', 'work', 'failed')), 'failed');
  assert.equal(widgetMark(v('done', 'wait', 'work')), 'work');
  assert.equal(widgetMark(v('done', 'wait')), 'wait');
  assert.equal(widgetMark(v('done', 'todo', 'wait')), 'wait', 'chat flow C9: todo comes after wait');
  assert.equal(widgetMark(v('done', 'todo')), 'todo', 'and before done');
  assert.equal(widgetMark(v('done', null)), 'done');
  assert.equal(widgetMark(v(null)), null);
  assert.equal(widgetMark(v()), null);
});

test('view: bindTargets', () => {
  assert.deepEqual(bindTargets(PLANNING), [{ kind: 'steps', id: RUN }, { kind: 'run', id: RUN }]);
  assert.deepEqual(bindTargets({ rows: [{ bind: { files: RUN } }, { bind: { files: RUN } }] }), [{ kind: 'files', id: RUN }]);
  assert.deepEqual(bindTargets(PLANS), []);
  assert.deepEqual(bindTargets({ rows: [{ label: 'x', bind: { run: BUILD } }, { bind: { steps: BUILD } }, { bind: { group: SEQ, each: true } },
    { bind: { group: SEQ } }, { label: 'w' }] }), [{ kind: 'run', id: BUILD }, { kind: 'steps', id: BUILD }, { kind: 'group', id: SEQ }]);
  assert.deepEqual(bindTargets({}), []);
});

test('aboutOf (chat flow C11): about, else the one run or sequence its bound rows share', () => {
  assert.deepEqual(aboutOf({ ...PLANS, about: { run: BUILD } }), { run: BUILD }, 'about wins over the rows');
  assert.deepEqual(aboutOf({ id: 'x', rows: [{ label: 'a' }], about: { group: SEQ } }), { group: SEQ });
  assert.deepEqual(aboutOf(PLANNING), { run: RUN }, 'steps of one run: that run');
  assert.deepEqual(aboutOf({ rows: [{ bind: { run: BUILD } }, { bind: { steps: BUILD } }, { bind: { files: BUILD } }, { label: 'w' }] }),
    { run: BUILD }, 'run, steps and files of one run are that run; a written row does not count');
  assert.deepEqual(aboutOf({ rows: [{ bind: { group: SEQ, each: true } }, { bind: { group: SEQ } }] }), { group: SEQ });
  assert.equal(aboutOf({ rows: [{ bind: { run: BUILD } }, { bind: { run: RUN } }] }), null, 'two runs');
  assert.equal(aboutOf({ rows: [{ bind: { run: MEMBER } }, { bind: { group: SEQ } }] }), null, 'a run and a sequence');
  assert.equal(aboutOf(PLANS), null, 'written rows only');
  assert.equal(aboutOf({ ...PLANS, about: {} }), null, 'a bad about reads as none');
  assert.equal(aboutOf(null), null);
  assert.equal(aboutOf({}), null);
});

test('view: text stays text', () => {
  const w = { id: 'x', title: 'X', rows: [{ label: '<b>x</b>', value: '<i>1</i>' }, { label: '<img src=x>', bind: { run: BUILD } }] };
  const v = widgetView(w, factsOf({ [`run:${BUILD}`]: { id: BUILD, title: 'T', state: 'waiting', step: null } }));
  assert.equal(v.rows[0].text, '<b>x</b>');
  assert.equal(v.rows[0].end, '<i>1</i>');
  assert.equal(v.rows[1].text, '<img src=x>');
});
