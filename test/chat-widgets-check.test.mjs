// test/chat-widgets-check.test.mjs
// The widget record and its pure checker (plan 01 C1, C2; README S3, S5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_WIDGET_LIMITS, WIDGET_ID_RE, ROW_STATES, BUTTON_TOOLS, BIND_NAMES, checkWidgetInput, widgetError,
} from '../src/shared/chat-widgets/check.mjs';

// Every code of C2 with its exact text, lifted from the plan's table by a script.
const C2 = [
  ["bad_call", {}, "Send { \"widgets\": [ … ] }: a list of at most 6 widgets, each an object, and \"show\" only as a list of widget ids."],
  ["too_many_widgets", {"n":7}, "The column holds 6 widgets and you sent 7. Nothing was changed. Drop one or merge two, then send the list again."],
  ["duplicate_id", {"id":"plans"}, "Two widgets have the id \"plans\". Give each its own id."],
  ["bad_id", {"id":"plans"}, "\"plans\" is not a widget id. Use lower-case letters, digits and \"-\", start with a letter, at most 32 characters."],
  ["nothing_to_keep", {"id":"plans"}, "There is no widget \"plans\" to keep. Send it whole: a title and its rows."],
  ["bad_title", {"id":"plans"}, "The widget \"plans\" needs a title of 1 to 40 characters."],
  ["too_many_rows", {"id":"plans","n":13}, "The widget \"plans\" has 13 rows. A widget holds 12. Keep the rows that matter, or bind one row to the run so the app fills it."],
  ["too_many_buttons", {"id":"plans","n":13}, "The widget \"plans\" has 13 buttons. A widget holds 2."],
  ["empty", {"id":"plans"}, "The widget \"plans\" has no rows and no button. Add rows or leave it out."],
  ["decoration", {"id":"plans"}, "The widget \"plans\" is one plain row with no button. Say it in your message instead."],
  ["unknown_key", {"where":"The call","key":"extra"}, "The call has a key the widget does not know: \"extra\"."],
  ["bad_row", {"n":2,"id":"plans"}, "Row 2 of \"plans\" must be written (label) or bound (bind), not both and not neither."],
  ["bad_label", {"n":2,"id":"plans"}, "Row 2 of \"plans\" needs a label of 1 to 80 characters on one line."],
  ["bad_state", {"n":2,"id":"plans","state":"work"}, "Row 2 of \"plans\" has the state \"work\". A written row can be done, wait, ask or failed. For live progress, bind the row to the run."],
  ["bad_value", {"n":2,"id":"plans"}, "The value of row 2 of \"plans\" must be 1 to 24 characters, on a written row."],
  ["bad_open", {"n":2,"id":"plans"}, "Row 2 of \"plans\" can open a run's file (artifact) or a file of this chat (attachment)."],
  ["open_missing", {"n":2,"id":"plans","run":"3f9a1c2e","path":"p1t1-plan.md"}, "Row 2 of \"plans\" opens a file that is not there: run 3f9a1c2e has no file \"p1t1-plan.md\"."],
  ["open_missing", {"n":2,"id":"plans","attachment":"att_00000001"}, "Row 2 of \"plans\" opens a file that is not there: this chat has no attachment \"att_00000001\"."],
  ["bad_bind", {"n":2,"id":"plans"}, "Row 2 of \"plans\" must be bound to one of run, steps, files or group. \"each\" goes with group; a label goes with run or group."],
  ["bind_missing", {"n":2,"id":"plans","kind":"group","target":"seq_5b7c9d1e0a2b"}, "Row 2 of \"plans\" is bound to group seq_5b7c9d1e0a2b, which does not exist or is not in this chat's reach."],
  ["bad_button", {"bid":"build-all","id":"plans"}, "The button \"build-all\" of \"plans\" needs an id, a label of 1 to 28 characters, and a proposal by propose_run or propose_run_sequence."],
  ["proposal_too_long", {"bid":"build-all","n":4001}, "The proposal on the button \"build-all\" is too long (4,001 characters; the limit is 4,000). Point at a file with plan instead of pasting text."],
  ["proposal_refused", {"bid":"build-all","id":"plans","reason":["no such run: 3f9a1c2e"]}, "The button \"build-all\" of \"plans\" carries a proposal that does not hold: no such run: 3f9a1c2e."],
  ["show_not_asked", {}, "Only the person can bring back a widget they hid. Do it when they ask for it in a message."],
  ["bad_about", {"id":"plans"}, "The widget \"plans\" can be about one run ({ \"run\": id }) or one run sequence ({ \"group\": id })."],
  ["about_missing", {"id":"plans"}, "The widget \"plans\" is about a run or a run sequence this chat cannot reach."],
  // Chat flow C20: a written row's piece.
  ["bad_piece", {"n":2,"id":"plans"}, "Row 2 of \"plans\" has a piece that does not hold: cells is 1 to 24 of done, work, wait, failed; ring is { done, total }; changes is { added, removed, files }; clock is { since } or { until } with a time."],
];

test('every refusal text is the table\'s, filled in', () => {
  for (const [code, vars, message] of C2) {
    const e = widgetError(code, vars);
    assert.equal(e.code, code);
    assert.equal(e.message, message, code);
  }
  assert.equal(new Set(C2.map(([c]) => c)).size, 26, 'every code of C2 is in the table, C11\'s two and C20\'s one');
});

test('a refused proposal\'s reason: the errors joined with "; ", one full stop at the end', () => {
  const at = 'The button "go" of "x" carries a proposal that does not hold: ';
  assert.equal(widgetError('proposal_refused', { bid: 'go', id: 'x', reason: ['a', 'b'] }).message, `${at}a; b.`);
  assert.equal(widgetError('proposal_refused', { bid: 'go', id: 'x', reason: ['no project.'] }).message, `${at}no project.`);
  assert.equal(widgetError('proposal_refused', { bid: 'go', id: 'x', reason: 'one reason' }).message, `${at}one reason.`);
});

test('a refusal names where it is: widget, row from 1, button', () => {
  assert.deepEqual(widgetError('bad_label', { n: 3, id: 'x' }), { code: 'bad_label', message: widgetError('bad_label', { n: 3, id: 'x' }).message, widget: 'x', row: 3 });
  const b = widgetError('bad_button', { bid: 'go', id: 'x' });
  assert.equal(b.widget, 'x');
  assert.equal(b.button, 'go');
  assert.equal(b.row, undefined);
  assert.equal(widgetError('too_many_rows', { id: 'x', n: 13 }).row, undefined, 'a count is not a row');
  assert.equal(widgetError('bad_piece', { n: 2, id: 'x' }).row, 2, 'chat flow C20: bad_piece is a row code');
  assert.equal(widgetError('too_many_widgets', { n: 7 }).widget, undefined);
});

test('every limit is the design\'s', () => {
  assert.deepEqual({ ...CHAT_WIDGET_LIMITS }, { widgets: 6, rows: 12, buttons: 2, shownRows: 12,
    id: 32, title: 40, label: 80, value: 24, buttonLabel: 28, proposalChars: 4000 });
  assert.ok(Object.isFrozen(CHAT_WIDGET_LIMITS));
  assert.deepEqual([...ROW_STATES], ['done', 'wait', 'ask', 'failed']);
  assert.deepEqual([...BUTTON_TOOLS], ['propose_run', 'propose_run_sequence']);
  assert.deepEqual([...BIND_NAMES], ['run', 'steps', 'files', 'group']);
  assert.ok(Object.isFrozen(ROW_STATES) && Object.isFrozen(BUTTON_TOOLS) && Object.isFrozen(BIND_NAMES));
  assert.equal(String(WIDGET_ID_RE), String(/^[a-z][a-z0-9-]{0,31}$/));
});

// "Fixture P", the page's widget (W2).
const art = (path) => ({ artifact: { run: '3f9a1c2e', path } });
const P = () => ({ id: 'plans', title: 'Plans', rows: [
  { label: 'Roles and permissions', state: 'done', open: art('p1t1-plan.md') },
  { label: 'Invites', state: 'done', open: art('p2t1-plan.md') },
  { label: 'Billing data', state: 'done', open: art('p2t2-plan.md') },
  { label: 'Billing page', state: 'done', open: art('p3t1-plan.md') },
], buttons: [{ id: 'build-all', label: 'Build all in a row',
  propose: { tool: 'propose_run_sequence', input: { fromRun: '3f9a1c2e' } } }] });
const one = (w, opts) => checkWidgetInput({ widgets: [w] }, opts);
const codes = (r) => (r.ok ? [] : r.errors.map((e) => e.code));
const two = [{ label: 'a' }, { label: 'b' }];
const x = (more) => ({ id: 'x', title: 'X', ...more });

test('the page\'s widget passes and comes back canonical', () => {
  const r = one(P());
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.widgets[0]), ['id', 'title', 'rows', 'buttons']);
  assert.deepEqual(r.widgets[0], P());
  assert.deepEqual(r.show, []);
  assert.deepEqual(r.whole, ['plans']);
  const p = P();
  const shuffled = { buttons: [{ propose: { input: p.buttons[0].propose.input, tool: p.buttons[0].propose.tool },
    label: p.buttons[0].label, id: p.buttons[0].id }],
  rows: p.rows.map(({ label, state, open }) => ({ open: { artifact: { path: open.artifact.path, run: open.artifact.run } }, state, label })),
  title: p.title, id: p.id };
  assert.equal(JSON.stringify(one(shuffled).widgets), JSON.stringify(r.widgets));
  // rows and buttons are always arrays; a bound row is bind, then label
  const b = one({ title: 'B', id: 'b', rows: [{ label: 'Build', bind: { run: '3f9a1c2e' } }].map(({ bind, label }) => ({ label, bind })) });
  assert.deepEqual(b.widgets[0], { id: 'b', title: 'B', rows: [{ bind: { run: '3f9a1c2e' }, label: 'Build' }], buttons: [] });
  assert.deepEqual(Object.keys(b.widgets[0].rows[0]), ['bind', 'label']);
});

test('seven widgets: too_many_widgets, and the other faults are listed too', () => {
  const ws = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id, title: id.toUpperCase(), rows: two }));
  ws[3].title = 'T'.repeat(41);
  const r = checkWidgetInput({ widgets: ws });
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['too_many_widgets', 'bad_title']);
  assert.equal(r.errors[0].message, 'The column holds 6 widgets and you sent 7. Nothing was changed. Drop one or merge two, then send the list again.');
  assert.equal(r.errors[1].widget, 'd');
  assert.equal(checkWidgetInput({ widgets: ws.slice(0, 6).map((w) => ({ ...w, title: 'Ok' })) }).ok, true);
});

test('an id-only entry keeps the stored record; with no stored record it is nothing_to_keep', () => {
  const stored = [P()];
  const r = checkWidgetInput({ widgets: [{ id: 'plans' }] }, { stored });
  assert.equal(r.ok, true);
  assert.deepEqual(r.widgets, [P()]);
  assert.deepEqual(r.whole, [], 'an id-only entry is not sent whole');
  const n = checkWidgetInput({ widgets: [{ id: 'build' }] }, { stored });
  assert.deepEqual(codes(n), ['nothing_to_keep']);
  assert.equal(n.errors[0].message, 'There is no widget "build" to keep. Send it whole: a title and its rows.');
  assert.deepEqual(codes(checkWidgetInput({ widgets: [{ id: 'plans' }] })), ['nothing_to_keep'], 'stored defaults to none');
  const mixed = checkWidgetInput({ widgets: [x({ rows: two }), { id: 'plans' }] }, { stored });
  assert.deepEqual(mixed.widgets.map((w) => w.id), ['x', 'plans']);
  assert.deepEqual(mixed.whole, ['x']);
});

test('an id-only entry named in show is nothing_to_keep', () => {
  const stored = [{ id: 'planning', title: 'Planning' }];
  const r = checkWidgetInput({ widgets: [{ id: 'planning' }], show: ['planning'] }, { stored });
  assert.deepEqual(codes(r), ['nothing_to_keep']);
  const whole = checkWidgetInput({ widgets: [{ id: 'planning', title: 'Planning', rows: two }], show: [' planning '] }, { stored });
  assert.equal(whole.ok, true);
  assert.deepEqual(whole.show, ['planning'], 'show ids are trimmed');
});

test('a stored record of 13 rows is kept by id and refused whole', () => {
  const big = { id: 'plans', title: 'Plans', rows: Array.from({ length: 13 }, (_, i) => ({ label: `Row ${i + 1}` })), buttons: [] };
  const kept = checkWidgetInput({ widgets: [{ id: 'plans' }] }, { stored: [big] });
  assert.equal(kept.ok, true);
  assert.equal(kept.widgets[0].rows.length, 13);
  const sent = checkWidgetInput({ widgets: [big] }, { stored: [big] });
  assert.deepEqual(codes(sent), ['too_many_rows']);
  assert.equal(sent.errors[0].message, 'The widget "plans" has 13 rows. A widget holds 12. Keep the rows that matter, or bind one row to the run so the app fills it.');
  assert.equal(one({ ...big, rows: big.rows.slice(0, 12) }).ok, true);
});

test('ids', () => {
  for (const id of ['Plans', '1plans', 'a'.repeat(33), 'pla ns', '']) {
    const r = one(x({ id, rows: two }));
    assert.deepEqual(codes(r), ['bad_id'], id);
  }
  assert.equal(one(x({ id: 'Plans', rows: two })).errors[0].message,
    '"Plans" is not a widget id. Use lower-case letters, digits and "-", start with a letter, at most 32 characters.');
  assert.equal(one(x({ id: 7, rows: two })).errors[0].message.startsWith('"" is not a widget id.'), true, 'a non-string shows as ""');
  assert.equal(one(x({ id: 'a'.repeat(32), rows: two })).ok, true);
  assert.equal(one(x({ id: 'a-1', rows: two })).ok, true);
  const dup = checkWidgetInput({ widgets: [x({ id: 'plans', rows: two }), x({ id: 'plans', rows: two }), x({ id: 'plans', rows: two })] });
  assert.deepEqual(codes(dup), ['duplicate_id']);
  assert.equal(dup.errors[0].message, 'Two widgets have the id "plans". Give each its own id.');
  assert.deepEqual(codes(checkWidgetInput({ widgets: [{ id: 'plans' }, x({ id: 'plans', rows: two })] }, { stored: [P()] })),
    ['duplicate_id'], 'an id-only entry counts too');
});

test('empty and decoration', () => {
  assert.deepEqual(codes(one({ id: 'x', title: 'X' })), ['empty']);
  assert.deepEqual(codes(one(x({ rows: [], buttons: [] }))), ['empty']);
  const d = one(x({ rows: [{ label: 'Only' }] }));
  assert.deepEqual(codes(d), ['decoration']);
  assert.equal(d.errors[0].message, 'The widget "x" is one plain row with no button. Say it in your message instead.');
  assert.equal(one(x({ rows: [{ bind: { steps: '3f9a1c2e' } }] })).ok, true, 'one bound row is no decoration (X16)');
  assert.equal(one(x({ rows: [{ label: 'Only' }], buttons: P().buttons })).ok, true, 'a button makes it more than a line');
  assert.equal(one(x({ buttons: P().buttons })).ok, true, 'a button alone is a widget');
});

test('rows', () => {
  const r = (row) => one(x({ rows: [row, { label: 'b' }] }));
  // A row with bind is bound; a label beside bind.run is the bound row's own label (S3, W7), so
  // "both" can only fail the bound rules (see the bind test), and bad_row is the row with neither.
  const neither = r({ state: 'done' });
  assert.deepEqual(codes(neither), ['bad_row']);
  assert.equal(neither.errors[0].message, 'Row 1 of "x" must be written (label) or bound (bind), not both and not neither.');
  assert.equal(neither.errors[0].row, 1);
  assert.equal(r({ label: 'a', bind: { run: '3f9a1c2e' } }).ok, true, 'label and bind: a bound row with its label');
  assert.deepEqual(codes(r({})), ['bad_row']);
  assert.deepEqual(codes(r('a row')), ['bad_row'], 'not an object');
  assert.deepEqual(codes(one(x({ rows: 'a row' }))), ['bad_row'], 'rows not a list');
  assert.deepEqual(codes(r({ label: 'L'.repeat(81) })), ['bad_label']);
  assert.equal(r({ label: 'L'.repeat(80) }).ok, true);
  assert.deepEqual(codes(r({ label: 'Pla\nns' })), ['bad_label']);
  assert.deepEqual(codes(r({ label: 'Pla\u007fns' })), ['bad_label'], 'U+007F inside');
  assert.deepEqual(codes(r({ label: 'Pla\u2029ns' })), ['bad_label'], 'U+2029 inside');
  assert.deepEqual(codes(r({ label: 7 })), ['bad_label']);
  const work = r({ label: 'a', state: 'work' });
  assert.deepEqual(codes(work), ['bad_state']);
  assert.equal(work.errors[0].message, 'Row 1 of "x" has the state "work". A written row can be done, wait, ask or failed. For live progress, bind the row to the run.');
  for (const state of ROW_STATES) assert.equal(r({ label: 'a', state }).ok, true, state);
  const hostile = r({ label: 'a', state: { toString: 0 } });
  assert.deepEqual(codes(hostile), ['bad_state'], 'a state that is no string is a fault, never a throw');
  assert.match(hostile.errors[0].message, /the state "object"/);
  assert.deepEqual(codes(r({ label: 'a', value: 'V'.repeat(25) })), ['bad_value']);
  assert.equal(r({ label: 'a', value: 'V'.repeat(24) }).ok, true);
  assert.deepEqual(codes(r({ label: 'a', value: '' })), ['bad_value']);
  const bv = r({ bind: { run: '3f9a1c2e' }, value: '3 of 4' });
  assert.deepEqual(codes(bv), ['bad_value'], 'value on a bound row');
  assert.equal(bv.errors[0].message, 'The value of row 1 of "x" must be 1 to 24 characters, on a written row.');
  const bs = r({ bind: { run: '3f9a1c2e' }, state: 'done' });
  assert.deepEqual(codes(bs), ['unknown_key']);
  assert.equal(bs.errors[0].message, 'Row 1 of "x" has a key the widget does not know: "state".');
  assert.equal(bs.errors[0].row, 1);
  assert.deepEqual(codes(r({ bind: { run: '3f9a1c2e' }, open: art('a.md') })), ['unknown_key']);
  assert.deepEqual(codes(r({ label: 'a', mark: 'done' })), ['unknown_key']);
  const second = one(x({ rows: [{ label: 'a' }, { label: 'b', state: 'work' }] }));
  assert.equal(second.errors[0].message.startsWith('Row 2 of "x"'), true, 'rows are numbered from 1');
});

// Chat flow C20: a written row may carry one picture beside its label.
const PIECE_TEXT = 'Row 1 of "x" has a piece that does not hold: cells is 1 to 24 of done, work, wait, failed; ring is { done, total }; changes is { added, removed, files }; clock is { since } or { until } with a time.';

test('pieces (chat flow C20): each is accepted and comes back canonical, after label, state, value and open', () => {
  const r = (row) => one(x({ rows: [row, { label: 'b' }] }));
  const back = (row) => { const res = r(row); assert.equal(res.ok, true, JSON.stringify(res.errors)); return res.widgets[0].rows[0]; };
  const cells = back({ cells: ['done', ' work ', 'wait', 'failed'], value: '1 of 4', label: 'Tasks' });
  assert.deepEqual(cells, { label: 'Tasks', value: '1 of 4', cells: ['done', 'work', 'wait', 'failed'] });
  assert.deepEqual(Object.keys(cells), ['label', 'value', 'cells'], 'the piece comes last; a cell is trimmed');
  assert.deepEqual(back({ label: 'One', cells: ['done'] }).cells, ['done'], 'one cell is enough');
  assert.equal(back({ label: 'Many', cells: Array(24).fill('wait') }).cells.length, 24, '24 cells');
  const ring = back({ ring: { total: 8, done: 6 }, label: 'Tasks built', state: 'done', open: art('a.md') });
  assert.deepEqual(ring, { label: 'Tasks built', state: 'done', open: art('a.md'), ring: { done: 6, total: 8 } });
  assert.deepEqual(Object.keys(ring), ['label', 'state', 'open', 'ring']);
  assert.deepEqual(Object.keys(ring.ring), ['done', 'total']);
  assert.deepEqual(back({ label: 'None yet', ring: { done: 0, total: 1 } }).ring, { done: 0, total: 1 });
  assert.deepEqual(back({ label: 'All', ring: { done: 9999, total: 9999 } }).ring, { done: 9999, total: 9999 });
  assert.deepEqual(back({ label: 'Changes', changes: { files: 14, removed: 120, added: 822 } }).changes, { added: 822, removed: 120, files: 14 });
  assert.deepEqual(back({ label: 'Changes', changes: { added: 0, removed: 0 } }).changes, { added: 0, removed: 0 }, 'files is optional');
  assert.deepEqual(back({ label: 'Running', clock: { since: '2026-12-05T10:00:00Z' } }).clock, { since: '2026-12-05T10:00:00.000Z' });
  assert.deepEqual(back({ label: 'Starts', clock: { until: ' 2026-12-05T12:30:00+02:00 ' } }).clock, { until: '2026-12-05T10:30:00.000Z' },
    'a time is kept as one ISO form');
  assert.deepEqual(back({ label: 'Running', clock: { since: '2026-12-05T10:00Z' } }).clock, { since: '2026-12-05T10:00:00.000Z' });
});

test('pieces (chat flow C20): a piece that does not hold, or two on one row, is bad_piece with its text', () => {
  const r = (row) => one(x({ rows: [row, { label: 'b' }] }));
  const bad = (piece) => {
    const res = r({ label: 'a', ...piece });
    assert.deepEqual(codes(res), ['bad_piece'], JSON.stringify(piece));
    assert.equal(res.errors[0].message, PIECE_TEXT);
    assert.equal(res.errors[0].row, 1);
    assert.equal(res.errors[0].widget, 'x');
  };
  bad({ cells: Array(25).fill('done') });
  bad({ cells: [] });
  bad({ cells: 'done' });
  bad({ cells: ['done', 'ask'] });
  bad({ cells: ['done', 7] });
  bad({ ring: { done: 9, total: 8 } });
  bad({ ring: { done: 0, total: 0 } });
  bad({ ring: { done: 1, total: 10000 } });
  bad({ ring: { done: -1, total: 8 } });
  bad({ ring: { done: 1.5, total: 8 } });
  bad({ ring: { done: '6', total: 8 } });
  bad({ ring: { done: 6 } });
  bad({ ring: { done: 6, total: 8, of: 'tasks' } });
  bad({ ring: [6, 8] });
  bad({ changes: { added: -1, removed: 0 } });
  bad({ changes: { added: 1 } });
  bad({ changes: { added: 1, removed: 2, files: 1.5 } });
  bad({ changes: { added: 1, removed: 2, lines: 3 } });
  bad({ changes: '+1 -2' });
  bad({ clock: {} });
  bad({ clock: { since: '' } });
  bad({ clock: { since: 'yesterday' } });
  bad({ clock: { since: '2026-12-05' } });
  bad({ clock: { until: 1764928800000 } });
  bad({ clock: { since: '2026-12-05T10:00:00Z', until: '2026-12-05T11:00:00Z' } });
  bad({ clock: { at: '2026-12-05T10:00:00Z' } });
  bad({ cells: ['done'], ring: { done: 1, total: 2 } });
  bad({ ring: { done: 1, total: 2 }, clock: { since: '2026-12-05T10:00:00Z' } });
});

test('pieces (chat flow C20): a value goes only with cells; a bound row has none', () => {
  const r = (row) => one(x({ rows: [row, { label: 'b' }] }));
  for (const piece of [{ ring: { done: 6, total: 8 } }, { changes: { added: 1, removed: 2 } }, { clock: { since: '2026-12-05T10:00:00Z' } }]) {
    const res = r({ label: 'a', value: '6 of 8', ...piece });
    assert.deepEqual(codes(res), ['bad_value'], JSON.stringify(piece));
    assert.equal(res.errors[0].message, 'The value of row 1 of "x" must be 1 to 24 characters, on a written row.');
  }
  assert.equal(r({ label: 'a', value: '3 of 8', cells: ['done'] }).ok, true);
  const bound = r({ bind: { run: '3f9a1c2e' }, ring: { done: 1, total: 2 } });
  assert.deepEqual(codes(bound), ['unknown_key']);
  assert.equal(bound.errors[0].message, 'Row 1 of "x" has a key the widget does not know: "ring".');
});

test('pieces (chat flow C20): one written row with a picture is no decoration', () => {
  assert.equal(one(x({ rows: [{ label: 'Tasks built', ring: { done: 6, total: 8 } }] })).ok, true);
  assert.equal(one(x({ rows: [{ label: 'Running', clock: { since: '2026-12-05T10:00:00Z' } }] })).ok, true);
  assert.deepEqual(codes(one(x({ rows: [{ label: 'Only', value: '3' }] }))), ['decoration'], 'a plain line still is');
});

test('open', () => {
  const r = (open) => one(x({ rows: [{ label: 'a', open }, { label: 'b' }] }));
  for (const open of [art('../x.md'), art('a/../../x.md'), art('/etc/passwd'), art(''), art('p'.repeat(513)),
    { artifact: { run: '', path: 'a.md' } }, { artifact: { run: '3f9a1c2e', path: 'a.md', more: 1 } },
    { artifact: { run: '3f9a1c2e' } }, { url: 'https://example.com' }, { ...art('a.md'), attachment: 'att_00000001' },
    { attachment: '' }, { attachment: 5 }, 'a.md', null]) {
    const res = r(open);
    assert.deepEqual(codes(res), ['bad_open'], JSON.stringify(open));
  }
  assert.equal(r(art('a.md')).errors, undefined);
  assert.equal(r({ attachment: 'att_00000001' }).ok, true);
  assert.equal(r(art('docs/..plans/a.md')).ok, true, 'only a whole ".." segment is refused');
  assert.equal(r(art('p'.repeat(512))).ok, true);
  assert.equal(r(art('../x.md')).errors[0].message, 'Row 1 of "x" can open a run\'s file (artifact) or a file of this chat (attachment).');
});

test('bind', () => {
  const r = (row) => one(x({ rows: [row, { label: 'b' }] }));
  for (const row of [{ bind: { run: 'a', steps: 'b' } }, { bind: { files: 'x', each: true } },
    { bind: { group: 'seq_000000000000', each: true }, label: 'L' }, { bind: { group: 'x', each: false } },
    { bind: {} }, { bind: 'x' }, { bind: { run: '' } }, { bind: { run: 'r'.repeat(65) } }, { bind: { run: 3 } },
    { bind: { steps: '3f9a1c2e' }, label: 'L' }, { bind: { files: '3f9a1c2e' }, label: 'L' }, { bind: { pipe: 'x' } }]) {
    assert.deepEqual(codes(r(row)), ['bad_bind'], JSON.stringify(row));
  }
  assert.equal(r({ bind: { run: 'a', steps: 'b' } }).errors[0].message,
    'Row 1 of "x" must be bound to one of run, steps, files or group. "each" goes with group; a label goes with run or group.');
  assert.equal(r({ bind: { group: 'grp_5b7c9d1e', each: true } }).ok, true, 'a group id is not checked for form here (D5)');
  assert.equal(r({ bind: { group: 'seq_000000000000' }, label: 'L' }).ok, true);
  assert.equal(r({ bind: { run: '3f9a1c2e' }, label: 'L' }).ok, true);
  assert.equal(r({ bind: { run: 'r'.repeat(64) } }).ok, true);
  assert.deepEqual(codes(r({ bind: { run: '3f9a1c2e' }, label: 'L'.repeat(81) })), ['bad_label']);
  assert.deepEqual(one(x({ rows: [{ bind: { each: true, group: ' seq_1 ' } }, { label: 'b' }] })).widgets[0].rows[0],
    { bind: { group: 'seq_1', each: true } });
});

test('about (chat flow C11): one run or one run sequence, kept by checkWhole after the buttons', () => {
  const r = (about) => one(x({ rows: two, about }));
  const run = r({ run: ' 3f9a1c2e ' });
  assert.equal(run.ok, true);
  assert.deepEqual(run.widgets[0], { id: 'x', title: 'X', rows: two, buttons: [], about: { run: '3f9a1c2e' } });
  assert.deepEqual(Object.keys(run.widgets[0]), ['id', 'title', 'rows', 'buttons', 'about']);
  assert.deepEqual(r({ group: 'seq_0123456789ab' }).widgets[0].about, { group: 'seq_0123456789ab' });
  assert.deepEqual(Object.keys(one(x({ rows: two })).widgets[0]), ['id', 'title', 'rows', 'buttons'], 'no about: no key');
  for (const about of [{}, { run: 5 }, { run: 'a', group: 'b' }, { run: '' }, { run: '   ' }, { group: null }, { sequence: 'seq_1' },
    'x', null, [], { run: 'r'.repeat(65) }]) {
    const out = r(about);
    assert.deepEqual(codes(out), ['bad_about'], JSON.stringify(about));
    assert.equal(out.errors[0].message, 'The widget "x" can be about one run ({ "run": id }) or one run sequence ({ "group": id }).');
    assert.equal(out.errors[0].widget, 'x');
  }
  assert.equal(r({ run: 'r'.repeat(64) }).ok, true);
  assert.deepEqual(codes(one(x({ about: { run: '3f9a1c2e' } }))), ['empty'], 'about alone is no content');
});

test('buttons', () => {
  const btn = (more) => ({ id: 'go', label: 'Go', propose: { tool: 'propose_run', input: { task: 'x' } }, ...more });
  const r = (buttons) => one(x({ rows: two, buttons }));
  assert.equal(r([btn()]).ok, true);
  const three = r([btn({ id: 'a' }), btn({ id: 'b' }), btn({ id: 'c' })]);
  assert.deepEqual(codes(three), ['too_many_buttons']);
  assert.equal(three.errors[0].message, 'The widget "x" has 3 buttons. A widget holds 2.');
  const long = r([btn({ label: 'L'.repeat(29) })]);
  assert.deepEqual(codes(long), ['bad_button']);
  assert.equal(long.errors[0].message, 'The button "go" of "x" needs an id, a label of 1 to 28 characters, and a proposal by propose_run or propose_run_sequence.');
  assert.equal(r([btn({ label: 'L'.repeat(28) })]).ok, true);
  assert.deepEqual(codes(r([btn({ propose: { tool: 'start_run', input: {} } })])), ['bad_button']);
  assert.deepEqual(codes(r([btn({ propose: { tool: 'propose_run', input: [] } })])), ['bad_button']);
  assert.deepEqual(codes(r([btn({ propose: 'propose_run' })])), ['bad_button']);
  assert.deepEqual(codes(r([btn({ label: 'Go\nnow' })])), ['bad_button']);
  assert.deepEqual(codes(r([btn(), btn()])), ['bad_button'], 'ids are unique in the widget');
  const noId = r([btn({ id: 'Go!' })]);
  assert.equal(noId.errors[0].message.startsWith('The button "#1" of "x"'), true, 'no usable id: its position');
  assert.deepEqual(codes(r(['go'])), ['bad_button']);
  assert.deepEqual(codes(one(x({ rows: two, buttons: 'go' }))), ['bad_button']);
  const input = { task: 'x'.repeat(4001 - JSON.stringify({ task: '' }).length) };
  assert.equal(JSON.stringify(input).length, 4001);
  const tooLong = r([btn({ propose: { tool: 'propose_run', input } })]);
  assert.deepEqual(codes(tooLong), ['proposal_too_long']);
  assert.equal(tooLong.errors[0].message, 'The proposal on the button "go" is too long (4,001 characters; the limit is 4,000). Point at a file with plan instead of pasting text.');
  assert.equal(r([btn({ propose: { tool: 'propose_run', input: { task: input.task.slice(1) } } })]).ok, true);
  const unk = r([btn({ style: 'red' }), btn({ id: 'b', propose: { tool: 'propose_run', input: {}, auto: true } })]);
  assert.deepEqual(unk.errors.map((e) => e.message), [
    'The button "go" of "x" has a key the widget does not know: "style".',
    'The button "b" of "x" has a key the widget does not know: "auto".']);
});

test('unknown keys name where they are', () => {
  const w = one({ id: 'x', title: 'X', rows: two, buttons: [], author: 'x' });
  assert.deepEqual(codes(w), ['unknown_key']);
  assert.equal(w.errors[0].message, 'The widget "x" has a key the widget does not know: "author".');
  assert.equal(w.errors[0].widget, 'x');
  const c = checkWidgetInput({ widgets: [x({ rows: two })], extra: 1 });
  assert.deepEqual(codes(c), ['unknown_key']);
  assert.equal(c.errors[0].message, 'The call has a key the widget does not know: "extra".');
});

test('the call\'s shape', () => {
  for (const input of [{}, { widgets: 'x' }, { widgets: [1] }, { widgets: [null] }, { widgets: [[]] }, { widgets: [], show: 'x' },
    { widgets: [], show: [1] }, { widgets: [1], show: 'x' }, { show: 'x' }, null, undefined, [], 'widgets', 5]) {
    const r = checkWidgetInput(input);
    assert.equal(r.ok, false, JSON.stringify(input));
    assert.equal(r.errors.filter((e) => e.code === 'bad_call').length, 1, JSON.stringify(input));
    assert.equal(r.errors.find((e) => e.code === 'bad_call').message,
      'Send { "widgets": [ … ] }: a list of at most 6 widgets, each an object, and "show" only as a list of widget ids.');
  }
  assert.equal(checkWidgetInput().ok, false);
  const mixed = checkWidgetInput({ widgets: [1, x({ title: '' , rows: two })] });
  assert.deepEqual(codes(mixed), ['bad_call', 'bad_title'], 'the object entries are still checked');
  assert.deepEqual(checkWidgetInput({ widgets: [] }), { ok: true, widgets: [], show: [], whole: [] });
});

test('strings are trimmed', () => {
  const r = one({ id: ' x ', title: '  Plans ', rows: [{ label: ' a ', value: ' 3 of 4 ', open: { attachment: ' att_1 ' } }, { label: 'b' }],
    buttons: [{ id: ' go ', label: ' Go ', propose: { tool: ' propose_run ', input: { task: ' kept ' } } }] });
  assert.equal(r.ok, true);
  assert.deepEqual(r.widgets[0], { id: 'x', title: 'Plans', rows: [{ label: 'a', value: '3 of 4', open: { attachment: 'att_1' } }, { label: 'b' }],
    buttons: [{ id: 'go', label: 'Go', propose: { tool: 'propose_run', input: { task: ' kept ' } } }] });
  assert.deepEqual(r.whole, ['x']);
  assert.deepEqual(codes(one(x({ title: '   ', rows: two }))), ['bad_title']);
  assert.deepEqual(codes(one(x({ title: 'Pla\u2028ns', rows: two }))), ['bad_title'], 'U+2028 inside the title');
  assert.deepEqual(codes(one(x({ title: 'Pla\u0000ns', rows: two }))), ['bad_title']);
  assert.deepEqual(codes(one(x({ title: undefined, rows: two }))), ['bad_title']);
  assert.deepEqual(codes(one(x({ rows: [{ label: '  ' }, { label: 'b' }] }))), ['bad_label']);
});

test('the checker never throws', () => {
  const cyc = {}; cyc.self = cyc;
  for (const input of [{ widgets: [x({ rows: two, buttons: [{ id: 'go', label: 'Go', propose: { tool: 'propose_run', input: cyc } }] })] },
    { widgets: [x({ rows: [{ label: 'a', open: { artifact: null } }, null] })] }, { widgets: [Object.create(null)] }]) {
    assert.doesNotThrow(() => checkWidgetInput(input));
  }
  assert.doesNotThrow(() => checkWidgetInput({ widgets: [{ id: 'a' }] }, { stored: 'x' }));
});
