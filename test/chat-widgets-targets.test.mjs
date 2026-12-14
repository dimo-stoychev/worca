// test/chat-widgets-targets.test.mjs
// The server's check of a widget's targets, with injected readers (plan 01 C3; README S5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkWidgetInput } from '../src/shared/chat-widgets/check.mjs';
import { checkWidgetTargets } from '../src/core/chat-widgets/targets.mjs';

const TID = 'th_00000001';
const art = (path) => ({ artifact: { run: '3f9a1c2e', path } });
// "Fixture P", the page's widget (W2), as the pure checker gives it back.
const P = () => checkWidgetInput({ widgets: [{ id: 'plans', title: 'Plans', rows: [
  { label: 'Roles and permissions', state: 'done', open: art('p1t1-plan.md') },
  { label: 'Invites', state: 'done', open: art('p2t1-plan.md') },
  { label: 'Billing data', state: 'done', open: art('p2t2-plan.md') },
  { label: 'Billing page', state: 'done', open: art('p3t1-plan.md') },
], buttons: [{ id: 'build-all', label: 'Build all in a row',
  propose: { tool: 'propose_run_sequence', input: { fromRun: '3f9a1c2e' } } }] }] }).widgets[0];

/** Fake readers that record their calls; `answers` overrides what each one says (a value or a Promise). */
function fakes(answers = {}) {
  const calls = [];
  const reader = (name, dflt) => (...args) => {
    calls.push([name, ...args]);
    return name in answers ? (typeof answers[name] === 'function' ? answers[name](...args) : answers[name]) : dflt;
  };
  return { calls, readers: {
    run: reader('run', true), artifact: reader('artifact', true), attachment: reader('attachment', true),
    sequence: reader('sequence', true), proposal: reader('proposal', Promise.resolve({ ok: true })),
  } };
}
const x = (rows, buttons = []) => ({ id: 'x', title: 'X', rows, buttons });

test('a missing run and a missing file are named', async () => {
  const f = fakes({ run: false, artifact: false, attachment: false });
  const errors = await checkWidgetTargets(TID, [x([{ bind: { run: '3f9a1c2e' } }, { label: 'Plan', open: art('p1t1-plan.md') },
    { label: 'Notes', open: { attachment: 'att_00000001' } }])], f.readers);
  assert.deepEqual(errors.map((e) => e.code), ['bind_missing', 'open_missing', 'open_missing']);
  assert.deepEqual(errors.map((e) => e.message), [
    'Row 1 of "x" is bound to run 3f9a1c2e, which does not exist or is not in this chat\'s reach.',
    'Row 2 of "x" opens a file that is not there: run 3f9a1c2e has no file "p1t1-plan.md".',
    'Row 3 of "x" opens a file that is not there: this chat has no attachment "att_00000001".',
  ]);
  assert.deepEqual(errors.map((e) => [e.widget, e.row]), [['x', 1], ['x', 2], ['x', 3]]);
  assert.deepEqual(f.calls, [['run', '3f9a1c2e'], ['artifact', '3f9a1c2e', 'p1t1-plan.md'], ['attachment', TID, 'att_00000001']]);
  const ok = fakes();
  assert.deepEqual(await checkWidgetTargets(TID, [x([{ bind: { run: '3f9a1c2e' } }, { label: 'Plan', open: art('p1t1-plan.md') }])], ok.readers), []);
});

test('steps and files are read through run', async () => {
  const f = fakes({ run: false });
  const errors = await checkWidgetTargets(TID, [x([{ bind: { steps: '3f9a1c2e' } }, { bind: { files: '0b0b0b0b' } }])], f.readers);
  assert.deepEqual(errors.map((e) => e.message), [
    'Row 1 of "x" is bound to steps 3f9a1c2e, which does not exist or is not in this chat\'s reach.',
    'Row 2 of "x" is bound to files 0b0b0b0b, which does not exist or is not in this chat\'s reach.',
  ]);
  assert.deepEqual(f.calls, [['run', '3f9a1c2e'], ['run', '0b0b0b0b']]);
});

test('a group is read through sequence', async () => {
  const f = fakes({ sequence: false });
  const errors = await checkWidgetTargets(TID, [x([{ bind: { group: 'grp_5b7c9d1e' } }, { bind: { group: 'seq_000000000000', each: true } }])], f.readers);
  assert.deepEqual(errors.map((e) => e.code), ['bind_missing', 'bind_missing']);
  assert.equal(errors[0].message, 'Row 1 of "x" is bound to group grp_5b7c9d1e, which does not exist or is not in this chat\'s reach.');
  assert.deepEqual(f.calls, [['sequence', 'grp_5b7c9d1e'], ['sequence', 'seq_000000000000']]);
});

test('about (chat flow C11): read through run or sequence, after the rows; a target out of reach is about_missing', async () => {
  const f = fakes({ run: (id) => id !== 'x', sequence: async () => false });
  const errors = await checkWidgetTargets(TID, [
    { ...x([{ bind: { run: 'aaaaaaaa' } }]), about: { run: 'x' } },
    { id: 'y', title: 'Y', rows: [{ label: 'a' }, { label: 'b' }], buttons: [], about: { group: 'seq_0123456789ab' } },
    { id: 'z', title: 'Z', rows: [{ label: 'a' }, { label: 'b' }], buttons: [], about: { run: '3f9a1c2e' } },
  ], f.readers);
  assert.deepEqual(errors.map((e) => e.code), ['about_missing', 'about_missing']);
  assert.deepEqual(errors.map((e) => e.message), [
    'The widget "x" is about a run or a run sequence this chat cannot reach.',
    'The widget "y" is about a run or a run sequence this chat cannot reach.',
  ]);
  assert.deepEqual(errors.map((e) => e.widget), ['x', 'y']);
  assert.deepEqual(f.calls, [['run', 'aaaaaaaa'], ['run', 'x'], ['sequence', 'seq_0123456789ab'], ['run', '3f9a1c2e']]);
  const stored = [{ ...x([{ label: 'a' }, { label: 'b' }]), about: { run: 'x' } }];
  const same = fakes({ run: false });
  assert.deepEqual(await checkWidgetTargets(TID, stored, same.readers, { stored }), [], 'an unchanged widget is not read again');
  assert.deepEqual(same.calls, []);
});

test('every reader is awaited: a reader may answer a Promise (Δ1)', async () => {
  const f = fakes({ run: () => Promise.resolve(false), artifact: () => Promise.resolve(false), sequence: async () => false,
    attachment: async () => false });
  const errors = await checkWidgetTargets(TID, [x([{ bind: { run: '3f9a1c2e' } }, { label: 'Plan', open: art('p1t1-plan.md') },
    { bind: { group: 'seq_000000000000' } }, { label: 'Notes', open: { attachment: 'att_00000001' } }])], f.readers);
  assert.deepEqual(errors.map((e) => e.code), ['bind_missing', 'open_missing', 'bind_missing', 'open_missing']);
  const yes = fakes({ run: async () => true, artifact: async () => true });
  assert.deepEqual(await checkWidgetTargets(TID, [x([{ bind: { run: '3f9a1c2e' } }, { label: 'Plan', open: art('p1t1-plan.md') }])], yes.readers), []);
});

test('a refused proposal carries the tool\'s words', async () => {
  const f = fakes({ proposal: async () => ({ ok: false, errors: ['no such run: 3f9a1c2e'] }) });
  const errors = await checkWidgetTargets(TID, [P()], f.readers);
  assert.deepEqual(errors.map((e) => e.code), ['proposal_refused']);
  assert.equal(errors[0].message, 'The button "build-all" of "plans" carries a proposal that does not hold: no such run: 3f9a1c2e.');
  assert.equal(errors[0].button, 'build-all');
  assert.deepEqual(f.calls.at(-1), ['proposal', TID, 'propose_run_sequence', { fromRun: '3f9a1c2e' }]);
  const two = fakes({ proposal: { ok: false, errors: ['no project', 'no task.'] } });
  assert.equal((await checkWidgetTargets(TID, [P()], two.readers))[0].message.endsWith('does not hold: no project; no task.'), true);
  assert.deepEqual(await checkWidgetTargets(TID, [P()], fakes().readers), [], 'a proposal that holds');
});

test('an unchanged widget and an unchanged button are not read again', async () => {
  const stored = [P()];
  const same = fakes();
  assert.deepEqual(await checkWidgetTargets(TID, [P()], same.readers, { stored }), []);
  assert.deepEqual(same.calls, [], 'P again: no reader called');
  const label = P();
  label.rows[1].label = 'Invites and roles';
  const relabel = fakes();
  await checkWidgetTargets(TID, [label], relabel.readers, { stored });
  assert.deepEqual(relabel.calls.map(([n]) => n), ['artifact', 'artifact', 'artifact', 'artifact'], 'every row read, the button not');
  const input = P();
  input.buttons[0].propose.input = { fromRun: '0b0b0b0b' };
  const reinput = fakes();
  await checkWidgetTargets(TID, [input], reinput.readers, { stored });
  assert.deepEqual(reinput.calls.at(-1), ['proposal', TID, 'propose_run_sequence', { fromRun: '0b0b0b0b' }]);
  const renamed = P();
  renamed.buttons[0].id = 'build';
  const rename = fakes();
  await checkWidgetTargets(TID, [renamed], rename.readers, { stored });
  assert.equal(rename.calls.at(-1)[0], 'proposal', 'a button with a new id is read');
  const relabelButton = P();
  relabelButton.buttons[0].label = 'Build them all';
  const rb = fakes();
  await checkWidgetTargets(TID, [relabelButton], rb.readers, { stored });
  assert.equal(rb.calls.some(([n]) => n === 'proposal'), false, 'a new label alone is not a new proposal');
  const other = fakes();
  await checkWidgetTargets(TID, [P()], other.readers, { stored: [{ ...P(), id: 'other' }] });
  assert.equal(other.calls.length, 5, 'a stored record of another id does not count');
});

test('every fault, in order: rows first, then the proposals one after another', async () => {
  const order = [];
  let open = 0;
  const f = fakes({
    run: (id) => { order.push(`run ${id}`); return false; },
    proposal: async (tid, tool, input) => {
      open += 1;
      assert.equal(open, 1, 'one proposal at a time');
      order.push(`proposal ${input.n}`);
      await new Promise((r) => setImmediate(r));
      open -= 1;
      return { ok: false, errors: [`refused ${input.n}`] };
    },
  });
  const btn = (id, n) => ({ id, label: 'Go', propose: { tool: 'propose_run', input: { n } } });
  const errors = await checkWidgetTargets(TID, [
    x([{ bind: { run: 'aaaaaaaa' } }, { bind: { run: 'bbbbbbbb' } }], [btn('go', 1)]),
    { id: 'y', title: 'Y', rows: [{ bind: { run: 'cccccccc' } }], buttons: [btn('go', 2)] },
  ], f.readers);
  assert.deepEqual(errors.map((e) => `${e.code} ${e.widget} ${e.row ?? e.button}`), [
    'bind_missing x 1', 'bind_missing x 2', 'bind_missing y 1', 'proposal_refused x go', 'proposal_refused y go']);
  assert.deepEqual(order, ['run aaaaaaaa', 'run bbbbbbbb', 'run cccccccc', 'proposal 1', 'proposal 2']);
});
