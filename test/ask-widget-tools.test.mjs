// test/ask-widget-tools.test.mjs
// The chat's widget tools (plan 01 C8, README S7) through createAskToolServer, the relay's way (no child process):
// set_widgets and get_widgets on a temp home, the families joined after every spread, and deps.turnOrigin.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { createThread, deleteThread, updateThread } from '../src/core/ask/store.mjs';
import { addProject } from '../src/core/projects.mjs';
import { createAskToolServer, turnOriginOf } from '../src/core/ask/mcp-stdio.mjs';
import { securityToolFamily } from '../src/core/ask/security-tools.mjs';
import { chatWidgetsToolFamily } from '../src/core/ask/widget-tools.mjs';
import { RUN_EVENT_NOT_APPLIED } from '../src/core/ask/run-events.mjs';
import { readWidgetDoc, setWidgetFolded, setWidgetHidden } from '../src/core/chat-widgets/store.mjs';
import { getDb } from '../src/core/db.mjs';

useTempHome(after);
const projectDir = mkdtempSync(join(tmpdir(), 'worca-widget-tools-'));
after(() => rmSync(projectDir, { recursive: true, force: true }));

const ON = { WORCA_ASK_WIDGETS: '1', WORCA_ASK_TURN: 'person' };

/** One tool server of a chat, called over JSON-RPC lines as the relay does. */
function toolServer({ threadId, env = ON, extraDeps, turnOrigin } = {}) {
  const out = [];
  const srv = createAskToolServer({ threadId, env, write: (s) => out.push(s), log: () => {},
    ...(extraDeps ? { extraDeps } : {}), ...(turnOrigin !== undefined ? { turnOrigin } : {}) });
  let id = 0;
  const ask = async (method, params) => {
    out.length = 0;
    const my = ++id;
    await srv.feed(JSON.stringify({ jsonrpc: '2.0', id: my, method, ...(params ? { params } : {}) }));
    await srv.idle();
    return out.map((l) => JSON.parse(l)).find((m) => m.id === my);
  };
  return {
    names: async () => (await ask('tools/list')).result.tools.map((t) => t.name),
    raw: (name, args = {}) => ask('tools/call', { name, arguments: args }),
    call: async (name, args = {}) => {
      const m = await ask('tools/call', { name, arguments: args });
      assert.ok(!m.result.isError, `${name}: ${m.result.content[0].text}`);
      return JSON.parse(m.result.content[0].text);
    },
  };
}

/** A test family: its own tool, whose handler reads deps.turnOrigin. */
function originFamily({ deps, SCHEMA }) {
  return {
    defs: [{ name: 'read_turn_origin', description: 'test', inputSchema: SCHEMA.obj({}) }],
    handlers: { async read_turn_origin() { return { turnOrigin: deps.turnOrigin }; } },
  };
}

// A neutral run: task → a → b → end (as test/chat-widgets-server-facts.test.mjs seeds it).
const OUT = { id: 'out', type: 'md', when: 'always' };
const node = (id, kind, label, inputs, outputs) => ({
  id, kind, key: kind === 'agent' ? `key_${id.slice(2)}` : null, x: 0, y: 0, label, color: '',
  ports: { inputs, outputs, await: kind === 'agent' },
});
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
const STEPPER = {
  version: 2, template: { id: 'wf_neutral', name: 'Neutral' },
  graph: {
    nodes: [
      node('n_task', 'task', 'Task', [], [{ id: 'task', type: 'md', when: 'always' }]),
      node('n_a', 'agent', 'A', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_b', 'agent', 'B', [{ id: 'in', type: 'md' }], [OUT]),
      node('n_end', 'end', 'End', [{ id: 'result', type: 'any' }], []),
    ],
    wires: [wire('w1', 'n_task', 'task', 'n_a', 'in'), wire('w2', 'n_a', 'out', 'n_b', 'in'), wire('w3', 'n_b', 'out', 'n_end', 'result')],
  },
};
const ledger = (nodeId, status) => ({ key: `x:${nodeId}:1`, executionId: `x:${nodeId}:1`, nodeId, status });

const codes = (r) => r.errors.map((e) => e.code);
const checklist = (second = undefined) => ({ id: 'todo', title: 'Checklist', rows: [
  { label: 'One' }, { label: 'Two', ...(second ? { state: second } : {}) }, { label: 'Three' }, { label: 'Four' }, { label: 'Five' },
] });

test('families join after every spread: each once, security first, then extraDeps.toolFamilies', async () => {
  const t = createThread();
  const names = await toolServer({ threadId: t.id, extraDeps: { toolFamilies: [securityToolFamily, originFamily] } }).names();
  assert.equal(names.filter((n) => n === 'get_security_posture').length, 1, 'a family listed twice is joined once');
  const at = (n) => names.indexOf(n);
  assert.ok(at('get_security_posture') >= 0 && at('set_widgets') >= 0 && at('read_turn_origin') >= 0, names.join());
  assert.ok(at('get_security_posture') < at('set_widgets') && at('set_widgets') < at('read_turn_origin'));
});

test('families join: a test family in extraDeps with its own toolFamilies keeps the security tools listed', async () => {
  const names = await toolServer({ threadId: null, env: {}, extraDeps: { toolFamilies: [originFamily] } }).names();
  assert.ok(names.includes('read_turn_origin'));
  assert.ok(names.includes('get_security_posture'));
});

test('deps.turnOrigin: a test family in extraDeps.toolFamilies reads it in its handler', async () => {
  const t = createThread();
  const fam = { toolFamilies: [originFamily] };
  assert.deepEqual(await toolServer({ threadId: t.id, extraDeps: fam }).call('read_turn_origin'), { turnOrigin: 'person' }, 'from WORCA_ASK_TURN');
  // A run-event turn calls only the tools of RUN_EVENT_TOOLS_ALLOWED (plan 06-3, README S22): the test tool is refused,
  // and that refusal is what reading 'run-event' from WORCA_ASK_TURN gives.
  const refused = await toolServer({ threadId: t.id, env: { ...ON, WORCA_ASK_TURN: 'run-event' }, extraDeps: fam }).raw('read_turn_origin');
  assert.equal(refused.result.isError, true);
  assert.ok(refused.result.content[0].text.includes(RUN_EVENT_NOT_APPLIED), refused.result.content[0].text);
  assert.deepEqual(await toolServer({ threadId: t.id, env: {}, extraDeps: fam }).call('read_turn_origin'), { turnOrigin: 'event' }, 'nothing reads as event');
  assert.deepEqual(await toolServer({ threadId: t.id, extraDeps: fam, turnOrigin: 'event' }).call('read_turn_origin'), { turnOrigin: 'event' }, 'the parameter wins over the env');
  assert.deepEqual(await toolServer({ threadId: t.id, extraDeps: { ...fam, turnOrigin: 'person' }, turnOrigin: 'event' }).call('read_turn_origin'), { turnOrigin: 'event' }, 'extraDeps never sets the origin');
  assert.equal(turnOriginOf('x'), 'event');
  assert.equal(turnOriginOf(undefined), 'event');
  for (const v of ['person', 'event', 'run-event']) assert.equal(turnOriginOf(v), v);
});

test('the two tools are listed with the family, and the security family stays', async () => {
  const t = createThread();
  const names = await toolServer({ threadId: t.id }).names();
  for (const n of ['set_widgets', 'get_widgets', 'get_security_posture']) assert.ok(names.includes(n), n);
  assert.deepEqual(chatWidgetsToolFamily({ deps: {}, SCHEMA: {}, str: String, AskToolError: Error }), { defs: [], handlers: {} });
});

test('no widget switch in the env (the workflow editor\'s chat) or no thread: no tools', async () => {
  const t = createThread();
  for (const srv of [toolServer({ threadId: t.id, env: { WORCA_ASK_TURN: 'person' } }), toolServer({ threadId: null }),
    toolServer({ threadId: t.id, env: { ...ON, WORCA_ASK_WIDGETS: 'true' } }), toolServer({ threadId: 'ask_x' })]) {
    const names = await srv.names();
    assert.ok(!names.includes('set_widgets') && !names.includes('get_widgets'), names.join());
  }
});

test('set, then change one widget by id, then read back', async () => {
  const seeded = await seedPipeline(projectDir, { title: 'Seeded', status: 'running', stepper: STEPPER,
    steps: [ledger('n_a', 'done'), ledger('n_b', 'start')] });
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  const planning = { id: 'planning', title: 'Planning', rows: [{ bind: { steps: seeded.id } }] };
  const first = await srv.call('set_widgets', { widgets: [planning, checklist()] });
  assert.equal(first.ok, true, JSON.stringify(first));
  assert.equal(first.changed, true);
  assert.deepEqual([...first.shown].sort(), ['planning', 'todo']);
  assert.deepEqual(first.hidden, []);
  const second = await srv.call('set_widgets', { widgets: [{ id: 'planning' }, checklist('done')] });
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.changed, true);
  assert.equal(second.rev, first.rev + 1);
  const again = await srv.call('set_widgets', { widgets: [{ id: 'planning' }, { id: 'todo' }] });
  assert.deepEqual([again.ok, again.changed, again.rev], [true, false, second.rev], 'the same list again changes nothing');
  const got = await srv.call('get_widgets');
  assert.equal(got.rev, second.rev);
  assert.deepEqual(got.hidden, []);
  assert.deepEqual(got.widgets.map((w) => w.id).sort(), ['planning', 'todo']);
  const todo = got.widgets.find((w) => w.id === 'todo');
  assert.equal(todo.rows[1].state, 'done');
  assert.equal(todo.folded, false);
  assert.deepEqual(todo.buttons, []);
  assert.equal(todo.shown.rows.length, 5);
  assert.deepEqual(Object.keys(todo.shown), ['sub', 'rows', 'more']);
  const plan = got.widgets.find((w) => w.id === 'planning');
  assert.deepEqual(plan.rows, [{ bind: { steps: seeded.id } }]);
  assert.deepEqual(plan.shown.rows.map((r) => [r.text, r.mark]), [['A', 'done'], ['B', 'work']], 'the bound row is filled from the run');
  assert.deepEqual(Object.keys(got.widgets[0]), ['id', 'title', 'folded', 'rows', 'shown', 'buttons']);
});

test('a refusal is an ordinary result listing every fault', async () => {
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  await srv.call('set_widgets', { widgets: [checklist()] });
  const before = readWidgetDoc(t.id).rev;
  const seven = Array.from({ length: 7 }, (_, i) => ({ ...checklist(), id: `w${i}`, title: i === 6 ? '' : `W${i}` }));
  const m = await srv.raw('set_widgets', { widgets: seven });
  assert.ok(!m.result.isError);
  const r = JSON.parse(m.result.content[0].text);
  assert.equal(r.ok, false);
  assert.deepEqual(codes(r), ['too_many_widgets', 'bad_title']);
  assert.equal(readWidgetDoc(t.id).rev, before, 'nothing stored');
  const gone = await srv.call('set_widgets', { widgets: [{ id: 'notes', title: 'Notes', rows: [{ bind: { run: '0badc0de' } }, { label: 'x', open: { attachment: 'att_00000000' } }] }] });
  assert.deepEqual(codes(gone), ['bind_missing', 'open_missing'], 'the server check runs on whole entries');
});

test('show is refused outside a person\'s turn', async () => {
  const t = createThread();
  await toolServer({ threadId: t.id }).call('set_widgets', { widgets: [checklist()] });
  const input = { widgets: [checklist()], show: ['todo'] };
  for (const srv of [
    toolServer({ threadId: t.id, env: { ...ON, WORCA_ASK_TURN: 'event' } }),
    toolServer({ threadId: t.id, env: { ...ON, WORCA_ASK_TURN: 'run-event' } }),
    toolServer({ threadId: t.id, env: { WORCA_ASK_WIDGETS: '1' } }),
    toolServer({ threadId: t.id, turnOrigin: 'event' }),
  ]) {
    const r = await srv.call('set_widgets', input);
    assert.equal(r.ok, false);
    assert.ok(codes(r).includes('show_not_asked'), JSON.stringify(r));
  }
  const ok = await toolServer({ threadId: t.id }).call('set_widgets', input);
  assert.equal(ok.ok, true, 'a person\'s turn may name show');
});

test("set_widgets' description names buttons (01-4), before the text rule", () => {
  const defs = chatWidgetsToolFamily({ deps: { chatWidgets: { set() {}, get() {} } }, SCHEMA: { obj: (p, r) => ({ type: 'object', properties: p, required: r }) }, AskToolError: Error }).defs;
  const d = defs.find((x) => x.name === 'set_widgets').description;
  const BUTTONS = "Up to 2 buttons: { id, label (at most 28), propose: { tool: propose_run | propose_run_sequence, input } }, input exactly what that tool takes. The proposal is checked now; a press starts it when you wrote the button in a reply to the person's own message, and posts its card otherwise, or when it carries confirm.";
  assert.ok(d.includes(`current. ${BUTTONS} Text is plain, on one line.`), d);
});

test('a set_widgets with a button checks it as the tool would', async () => {
  const P = (input) => ({ id: 'plans', title: 'Plans', rows: [{ label: 'Draft', state: 'done' }, { label: 'Review' }],
    buttons: [{ id: 'build', label: 'Build all in a row', propose: { tool: 'propose_run', input } }] });
  const pinned = (projectKey) => { const t = createThread(); updateThread(t.id, { context: { pinned: true, projectKey } }); return t.id; };
  // propose_run on a missing project: refused with the tool's own words.
  const missing = pinned('gone-00000009');
  const r = await toolServer({ threadId: missing }).call('set_widgets', { widgets: [P({ title: 'Build all', brief: 'Build the plans' })] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.code), ['proposal_refused']);
  assert.match(r.errors[0].message, /^The button "build" of "plans" carries a proposal that does not hold: .*gone-00000009.*\.$/);
  assert.equal(readWidgetDoc(missing).rev, 0);
  // replaces is only for a turn's own proposals.
  const repo = mkdtempSync(join(tmpdir(), 'worca-widget-tools-repo-'));
  after(() => rmSync(repo, { recursive: true, force: true }));
  const g = (a) => spawnSync('git', a, { cwd: repo });
  g(['init', '-q', '-b', 'main']); g(['config', 'user.email', 't@t']); g(['config', 'user.name', 't']);
  writeFileSync(join(repo, 'README.md'), '# x\n');
  g(['add', '-A']); g(['commit', '-qm', 'init']);
  const key = (await addProject({ name: 'widget-repo', path: repo })).find((p) => p.name === 'widget-repo').key;
  const t = pinned(key);
  const srv = toolServer({ threadId: t });
  const replaces = await srv.call('set_widgets', { widgets: [P({ title: 'Build all', brief: 'Build the plans', replaces: 'card_00000001' })] });
  assert.deepEqual(replaces.errors.map((e) => [e.code, e.message]), [['proposal_refused',
    'The button "build" of "plans" carries a proposal that does not hold: replaces is only for the chat\'s own proposals.']]);
  assert.equal(readWidgetDoc(t).rev, 0);
  // A valid one is stored, its proposal kept as written.
  const ok = await srv.call('set_widgets', { widgets: [P({ title: 'Build all', brief: 'Build the plans' })] });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.shown, ['plans']);
  const stored = readWidgetDoc(t).widgets[0];
  assert.deepEqual(stored.buttons, [{ id: 'build', label: 'Build all in a row', propose: { tool: 'propose_run', input: { title: 'Build all', brief: 'Build the plans' } } }]);
});

test('a deleted chat', async () => {
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  deleteThread(t.id);
  const m = await srv.raw('set_widgets', { widgets: [checklist()] });
  assert.deepEqual(m.result, { content: [{ type: 'text', text: 'error: set_widgets: this chat is gone' }], isError: true });
});

test('show brings a hidden widget back in a person\'s turn (W41)', async () => {
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  const other = { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] };
  await srv.call('set_widgets', { widgets: [checklist(), other] });
  setWidgetHidden(t.id, 'todo', true);
  const r = await srv.call('set_widgets', { widgets: [checklist(), { id: 'notes' }], show: ['todo'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.shown.includes('todo'), JSON.stringify(r));
  assert.deepEqual(r.hidden, []);
  assert.deepEqual(readWidgetDoc(t.id).hidden, []);
});

test('a stored widget is not checked again: its run was deleted since, and it is sent again whole, by id, or hidden', async () => {
  const run = await seedPipeline(projectDir, { title: 'Gone later', status: 'done' });
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  const bound = { id: 'run', title: 'The run', rows: [{ bind: { run: run.id } }, { label: 'Note' }] };
  const other = { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] };
  assert.equal((await srv.call('set_widgets', { widgets: [bound, other] })).ok, true);
  getDb().prepare("UPDATE pipelines SET deleted_at = '2026-12-01T00:00:00Z' WHERE id = ?").run(run.id);
  const whole = await srv.call('set_widgets', { widgets: [bound, other] });
  assert.deepEqual([whole.ok, whole.changed], [true, false], JSON.stringify(whole));
  assert.equal((await srv.call('set_widgets', { widgets: [{ id: 'run' }, other] })).ok, true);
  // Hidden (its record kept for Undo, not among the shown): an id-only entry is still not checked again.
  setWidgetHidden(t.id, 'run', true);
  const hid = await srv.call('set_widgets', { widgets: [{ id: 'run' }, other] });
  assert.equal(hid.ok, true, JSON.stringify(hid));
  assert.deepEqual(hid.hidden, ['run']);
  // A new widget bound to it is checked.
  const fresh = await srv.call('set_widgets', { widgets: [other, { ...bound, id: 'run-2', title: 'Again' }] });
  assert.deepEqual(codes(fresh), ['bind_missing']);
});

test('an id-only entry for a hidden widget whose Undo ended keeps it hidden in an event turn', async () => {
  const t = createThread();
  const other = { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] };
  await toolServer({ threadId: t.id }).call('set_widgets', { widgets: [checklist(), other] });
  setWidgetHidden(t.id, 'todo', true);
  const ev = toolServer({ threadId: t.id, env: { ...ON, WORCA_ASK_TURN: 'event' } });
  const changed = await ev.call('set_widgets', { widgets: [{ ...other, title: 'Notes 2' }] });
  assert.equal(changed.changed, true);
  assert.equal(readWidgetDoc(t.id).hidden[0].was, null, 'Undo ended');
  const r = await ev.call('set_widgets', { widgets: [{ id: 'todo' }, { id: 'notes' }] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.hidden, ['todo']);
  assert.deepEqual(readWidgetDoc(t.id).hidden.map((h) => h.id), ['todo']);
  assert.deepEqual(readWidgetDoc(t.id).widgets.map((w) => w.id), ['notes']);
});

test('get_widgets reads the fold and the hidden ids', async () => {
  const t = createThread();
  const srv = toolServer({ threadId: t.id });
  const other = { id: 'notes', title: 'Notes', rows: [{ label: 'One' }, { label: 'Two' }] };
  const third = { id: 'more', title: 'More', rows: [{ label: 'One' }, { label: 'Two' }] };
  await srv.call('set_widgets', { widgets: [checklist(), other, third] });
  setWidgetFolded(t.id, 'notes', true);
  setWidgetHidden(t.id, 'more', true);
  const got = await srv.call('get_widgets');
  assert.deepEqual(got.hidden, ['more']);
  assert.deepEqual(got.widgets.map((w) => [w.id, w.folded]), [['todo', false], ['notes', true]]);
});
