// test/chat-widgets-server-facts.test.mjs — the server's side of a widget's facts (plan 01 C6, README S6): it reads
// the database and calls plan 02's builders, so `get_widgets`, the column's order and the screen agree. Seeded runs
// on a temp home; a neutral graph written here (O6, O7).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { getDb } from '../src/core/db.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { recordArtifact, listRunArtifacts, writeDecomposition, listTasks } from '../src/core/artifacts.mjs';
import { runFactsOf, stepFactsOf, fileFactsOf, taskEntryOf, groupFactsOf } from '../src/shared/chat-widgets/facts.mjs';
import { createRunSequence, newSequenceId, readRunSequence } from '../src/core/run-sequences.mjs';
import { rawRunOf, serverFacts, loadServerFacts, tierOfFor } from '../src/core/chat-widgets/server-facts.mjs';
import { EMPTY_WIDGET_DOC } from '../src/core/chat-widgets/store.mjs';

useTempHome(after);
const projectDir = mkdtempSync(join(tmpdir(), 'worca-cc-wfacts-proj-'));
after(() => rmSync(projectDir, { recursive: true, force: true }));   // only a key source: nothing is written in it

const OUT = { id: 'out', type: 'md', when: 'always' };
const node = (id, kind, label, inputs, outputs) => ({
  id, kind, key: kind === 'agent' ? `key_${id.slice(2)}` : null, x: 0, y: 0, label, color: '',
  ports: { inputs, outputs, await: kind === 'agent' },
});
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
/** task → a → b → c (runs once per item) → end */
const STEPPER = {
  version: 2, template: { id: 'wf_neutral', name: 'Neutral' },
  graph: {
    nodes: [
      node('n_task', 'task', 'Task', [], [{ id: 'task', type: 'md', when: 'always' }]),
      node('n_a', 'agent', 'A', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_b', 'agent', 'B', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_c', 'agent', 'C', [{ id: 'items', type: 'md', expands: true }], [OUT]),
      node('n_end', 'end', 'End', [{ id: 'result', type: 'any' }], []),
    ],
    wires: [
      wire('w1', 'n_task', 'task', 'n_a', 'in'), wire('w2', 'n_a', 'out', 'n_b', 'in'),
      wire('w3', 'n_b', 'out', 'n_c', 'items'), wire('w4', 'n_c', 'out', 'n_end', 'result'),
    ],
  },
};
const ledger = (nodeId, status) => ({ key: `x:${nodeId}:1`, executionId: `x:${nodeId}:1`, nodeId, status });
const seedRun = (state) => seedPipeline(projectDir, { stepper: STEPPER, ...state });
const bound = (kind, id) => ({ bind: { [kind]: id } });

test('the server\'s facts for a seeded run equal runFactsOf and stepFactsOf on the same state', async () => {
  const { id } = await seedRun({ title: 'Seeded run', status: 'running', steps: [ledger('n_a', 'done'), ledger('n_b', 'start')] });
  writeDecomposition(id, [{ ordinal: 1, tasks: [{ id: 'p1t1', title: 'Slice', file: 'tasks/p1-t1.md', nodeId: 'n_c' }] }]);
  const raw = rawRunOf(id);
  assert.ok(raw);
  assert.equal(raw.status, 'running');
  assert.ok('pr' in raw && 'prUnknown' in raw, 'the object runModelFor hands to runModel');
  assert.deepEqual(serverFacts('run', id), runFactsOf({ id, title: 'Seeded run', run: raw }));
  const steps = serverFacts('steps', id);
  assert.deepEqual(steps, stepFactsOf(raw, { tasks: listTasks(id).map(taskEntryOf) }));
  assert.deepEqual(steps.map((s) => s.state), ['done', 'working', 'waiting']);
  assert.deepEqual(steps.map((s) => s.name), ['A', 'B', 'C']);
  assert.deepEqual(steps[2].items, [{ title: 'Slice', state: 'waiting' }], "the run's task rows are read");
  assert.deepEqual(steps[2].count, { done: 0, total: 1 });
  assert.equal(serverFacts('run', id).state, 'working');
});

test('a run that is gone: deleted, a test try, an unknown id', async () => {
  const deleted = (await seedRun({ title: 'Deleted', status: 'done' })).id;
  getDb().prepare("UPDATE pipelines SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = ?").run(deleted);
  const tryRun = (await seedRun({ title: 'Try', status: 'done' })).id;
  getDb().prepare('UPDATE pipelines SET is_test = 1 WHERE id = ?').run(tryRun);
  for (const id of [deleted, tryRun, '0badc0de', 'not-a-run', null]) {
    assert.equal(rawRunOf(id), null, String(id));
    assert.equal(serverFacts('run', id), null, String(id));
    assert.equal(serverFacts('steps', id), null, String(id));
    assert.equal(serverFacts('files', id), null, `${id}: a gone run has no files (01-2 Δ7)`);
    const facts = await loadServerFacts([{ id: 'w', title: 'W', rows: [bound('files', id), bound('run', id)] }]);
    assert.equal(facts('files', id), null, String(id));
    assert.equal(facts('run', id), null, String(id));
  }
});

test('files are loaded, never read synchronously', async () => {
  const { id, dir } = await seedRun({ title: 'Files', status: 'done' });
  writeFileSync(join(dir, 'a.md'), 'a');
  mkdirSync(join(dir, 'notes'), { recursive: true });
  writeFileSync(join(dir, 'notes', 'b.md'), 'b');
  recordArtifact(id, 'extra', 'a.md');
  recordArtifact(id, 'extra', 'notes/b.md');
  assert.equal(serverFacts('files', id), undefined);
  const facts = await loadServerFacts([{ id: 'w', title: 'W', rows: [bound('files', id), { label: 'written' }] }]);
  const rows = await listRunArtifacts(id, { browsableOnly: true, limit: 200 });
  const files = facts('files', id);
  assert.deepEqual(files, fileFactsOf(rows), 'the index, in index order');
  for (const path of ['a.md', 'notes/b.md']) assert.ok(files.some((f) => f.path === path), path);
  assert.deepEqual(files.find((f) => f.path === 'notes/b.md'), { path: 'notes/b.md', name: 'b.md' });
  // Every other kind answers as serverFacts does.
  assert.deepEqual(facts('run', id), serverFacts('run', id));
});

test('loadServerFacts loads every target of every widget', async () => {
  const one = (await seedRun({ title: 'One', status: 'running', steps: [ledger('n_a', 'start')] })).id;
  const two = (await seedRun({ title: 'Two', status: 'done' })).id;
  const facts = await loadServerFacts([
    { id: 'a', title: 'A', rows: [bound('steps', one)] },
    { id: 'b', title: 'B', rows: [bound('run', two), bound('files', two)] },
  ]);
  assert.deepEqual(facts('steps', one), serverFacts('steps', one));
  assert.deepEqual(facts('run', one), serverFacts('run', one), 'a steps row loads its run too');
  assert.deepEqual(facts('run', two), serverFacts('run', two));
  assert.ok(Array.isArray(facts('files', two)));
  assert.equal(facts('files', one), undefined, 'a target no widget binds is not loaded');
  assert.equal(typeof (await loadServerFacts(null)), 'function');
});

test('a group reads its sequence', () => {
  const id = newSequenceId();
  createRunSequence({ id, title: 'Two in a row', projectKey: 'k', projectDir, sourceBranch: 'main',
    members: ['One', 'Two'].map((title) => ({ title, request: { projectDir, title, prompt: title }, dependsOn: [] })) });
  const facts = serverFacts('group', id);
  assert.deepEqual(facts, groupFactsOf(readRunSequence(id)));
  assert.deepEqual({ ...facts, members: facts.members.map((m) => m.title) },
    { id, title: 'Two in a row', state: facts.state, done: 0, total: 2, members: ['One', 'Two'] });
  assert.equal(typeof facts.state, 'string');
  assert.equal(serverFacts('group', 'seq_0123456789ab'), null, 'no such sequence');
  assert.equal(serverFacts('group', 'grp_5b7c9d1e'), null, 'not a sequence id');
});

test('tierOfFor: a widget bound to a working run is 2, a finished one 3, one with a button 1', async () => {
  const working = (await seedRun({ title: 'Working', status: 'running', steps: [ledger('n_a', 'start')] })).id;
  const finished = (await seedRun({ title: 'Finished', status: 'done', steps: [ledger('n_a', 'done'), ledger('n_b', 'done'), ledger('n_c', 'done')] })).id;
  const tierOf = tierOfFor(EMPTY_WIDGET_DOC);
  assert.equal(tierOf({ id: 'w', title: 'W', rows: [bound('run', working)], buttons: [] }), 2);
  assert.equal(tierOf({ id: 'w', title: 'W', rows: [bound('steps', working)], buttons: [] }), 2);
  assert.equal(tierOf({ id: 'w', title: 'W', rows: [bound('run', finished)], buttons: [] }), 3);
  const button = { id: 'go', label: 'Go', propose: { tool: 'propose_run', input: {} } };
  assert.equal(tierOf({ id: 'w', title: 'W', rows: [bound('run', finished)], buttons: [button] }), 1);
  const held = tierOfFor({ ...EMPTY_WIDGET_DOC, holds: { 'w/go': { card: 'card_1a2b3c4d', state: 'waiting' } } });
  assert.equal(held({ id: 'w', title: 'W', rows: [{ label: 'x' }, { label: 'y' }], buttons: [button] }), 1);
  assert.equal(tierOf({ id: 'w', title: 'W', rows: [{ label: 'x', state: 'failed' }, { label: 'y' }], buttons: [] }), 2);
});

test('no import from ui/public', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const f of ['server-facts.mjs', 'store.mjs']) {
    const src = readFileSync(join(here, '..', 'src', 'core', 'chat-widgets', f), 'utf8');
    assert.ok(!/ui\/public/.test(src), `${f} imports nothing from ui/public`);
  }
});
