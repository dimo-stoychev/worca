// test/run-event-tools.test.mjs — plan 06 C11 (README S22): what a woken turn may call. The two lists name exactly the
// chat's tools, checked both ways: every tool in the source and in list() (every bundle on) is in exactly one list, and
// every name in a list is a tool. Then the check itself: in a `run-event` turn call() refuses every name that is not
// allowed, a name in neither list too, before any handler runs; any other origin calls as today.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { createAskTools } from '../src/core/ask/tools.mjs';
import { createAskToolServer } from '../src/core/ask/mcp-stdio.mjs';
import { ASK_LIMITS } from '../src/core/ask/limits.mjs';
import { securityToolFamily } from '../src/core/ask/security-tools.mjs';
import { chatWidgetsToolFamily } from '../src/core/ask/widget-tools.mjs';
import { sequenceToolFamily } from '../src/core/ask/sequence-tools.mjs';
import {
  RUN_EVENT_TOOLS_ALLOWED, RUN_EVENT_TOOLS_REFUSED, RUN_EVENT_NOT_APPLIED, RUN_EVENT_PARENT_REFUSED,
  runEventToolAllowed, runEventToolDeps,
} from '../src/core/ask/run-events.mjs';

useTempHome(after);

const ASK_DIR = new URL('../src/core/ask/', import.meta.url).pathname;
const ALLOWED = new Set(RUN_EVENT_TOOLS_ALLOWED);
const REFUSED = new Set(RUN_EVENT_TOOLS_REFUSED);

/** Every `{ name: '<x>'` of tools.mjs and of each *-tools.mjs family. */
function sourceToolNames() {
  const files = ['tools.mjs', ...readdirSync(ASK_DIR).filter((f) => /-tools\.mjs$/.test(f)).sort()];
  const names = [];
  for (const f of files) for (const m of readFileSync(join(ASK_DIR, f), 'utf8').matchAll(/\{ name: '([a-z_]+)'/g)) names.push(m[1]);
  return names;
}

const noop = () => {};
const BASE = { limits: ASK_LIMITS, redact: (s) => s, gitAvailable: () => true };
/** An Ask chat with every optional bundle on, plus the security, widget and sequence families. */
const FULL_ASK = () => ({ ...BASE, scopeSwitch: {}, listPresets: () => [], scripts: { enabled: true }, composer: {}, design: {},
  models: {}, proxy: {}, profile: { read: () => null }, clones: {}, projectChanges: {}, workspaceChanges: {}, actions: {}, mcpServers: {},
  web: { search: true, allowedDomains: ['example.com'] }, files: {}, commands: {}, showFiles: {}, chatActions: {},
  runChanges: { check: noop, follows: () => true }, chatQuestions: {},
  tabs: { open: noop, startDesign: noop }, security: { secrets: noop, secretsEnabled: () => true }, envProposals: {},
  chatWidgets: {}, sequences: { validate: noop },
  toolFamilies: [securityToolFamily, chatWidgetsToolFamily, sequenceToolFamily] });
/** The composer list unions with the full Ask list: get_canvas and edit_canvas are the Workflows chat's alone. */
function listedNames() {
  const ask = createAskTools(FULL_ASK()).list().map((d) => d.name);
  const composer = createAskTools({ ...BASE, askMode: 'composer', composer: {} }).list().map((d) => d.name);
  return { ask, composer, all: [...new Set([...ask, ...composer])] };
}

/** Deps whose every bundle records each call: a handler that ran leaves a hit. */
function recordingDeps(over = {}) {
  const hits = [];
  const rec = (bundle, extra = {}) => new Proxy(extra, {
    get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : (...a) => { hits.push(`${bundle}.${String(k)}`); return { ok: true, a }; }),
  });
  const deps = { ...BASE, design: rec('design'), tabs: rec('tabs'), scripts: rec('scripts', { enabled: true }), composer: rec('composer'),
    listPresets: (...a) => { hits.push('listPresets'); return []; }, ...over };
  return { deps, hits };
}

test('every tool name in the source is in exactly one list: a tool nobody classified fails', () => {
  const names = sourceToolNames();
  assert.equal(names.length, 122, 'tools.mjs 113, security 6, sequence 1, widgets 2');
  assert.equal(new Set(names).size, 122, 'no name twice');
  for (const n of names) {
    assert.equal(Number(ALLOWED.has(n)) + Number(REFUSED.has(n)), 1, `${n} is in exactly one list`);
  }
});

test('every tool of list(), with every bundle on, is in exactly one list', () => {
  const { ask, composer, all } = listedNames();
  assert.ok(!ask.includes('get_canvas') && composer.includes('get_canvas'), 'no single list() shows all: the canvas tools are composer-only');
  assert.equal(all.length, 122, 'the composer list and the full Ask list together hold every tool');
  for (const n of all) assert.equal(Number(ALLOWED.has(n)) + Number(REFUSED.has(n)), 1, `${n} is in exactly one list`);
});

test('the lists are disjoint; every propose_ name is allowed; allowed has 71 names and refused 51', () => {
  assert.equal(RUN_EVENT_TOOLS_ALLOWED.length, 71);
  assert.equal(RUN_EVENT_TOOLS_REFUSED.length, 51);
  assert.equal(ALLOWED.size, 71, 'no name twice in allowed');
  assert.equal(REFUSED.size, 51, 'no name twice in refused');
  assert.deepEqual(RUN_EVENT_TOOLS_ALLOWED.filter((n) => REFUSED.has(n)), []);
  const proposes = [...sourceToolNames(), ...listedNames().all].filter((n) => n.startsWith('propose_'));
  assert.ok(proposes.length >= 22);
  for (const n of proposes) assert.ok(ALLOWED.has(n), `${n} is allowed`);
  assert.ok(Object.isFrozen(RUN_EVENT_TOOLS_ALLOWED) && Object.isFrozen(RUN_EVENT_TOOLS_REFUSED));
  for (const n of RUN_EVENT_PARENT_REFUSED) assert.ok(REFUSED.has(n), `the parent's ${n} is refused in the child too`);
  for (const n of ['route_message', 'change_requirement']) assert.ok(!ALLOWED.has(n) && !REFUSED.has(n), `${n} is on neither list (plan 08, 08-4)`);
  assert.ok(ALLOWED.has('propose_changes'), 'propose_changes stays allowed');
  for (const n of ['find_tasks', 'get_task', 'list_branches', 'get_team_metrics', 'list_team_metrics_runs', 'get_team_policy',
    'list_copilot_models', 'list_endpoint_models', 'read_tab', 'discover_mcp_servers']) assert.ok(REFUSED.has(n), `${n} calls out: refused`);
});

test('every name in either list is a tool a chat can list: a name that is no tool fails', () => {
  const known = new Set([...sourceToolNames(), ...listedNames().all]);
  for (const n of [...RUN_EVENT_TOOLS_ALLOWED, ...RUN_EVENT_TOOLS_REFUSED]) assert.ok(known.has(n), `${n} is a tool`);
});

test('runEventToolAllowed and runEventToolDeps', () => {
  assert.equal(runEventToolAllowed('get_run'), true);
  assert.equal(runEventToolAllowed('pause_run'), false);
  assert.equal(runEventToolAllowed('made_up_tool'), false);
  assert.equal(runEventToolAllowed(undefined), false);
  assert.equal(runEventToolAllowed('toString'), false);
  assert.deepEqual(runEventToolDeps(), { runEventToolAllowed, runEventNotApplied: RUN_EVENT_NOT_APPLIED });
});

test('start_design, start_design_build, change_design and test_script are refused', async () => {
  for (const name of ['start_design', 'start_design_build', 'change_design', 'test_script']) {
    const { deps, hits } = recordingDeps({ turnOrigin: 'run-event', ...runEventToolDeps() });
    const tools = createAskTools(deps);
    await assert.rejects(tools.call(name, { brief: 'b', kind: 'web', key: 'k', request: 'r' }), (err) => err.message === RUN_EVENT_NOT_APPLIED, name);
    assert.deepEqual(hits, [], `${name}: the handler never ran`);
  }
});

test('a name in neither list is refused', async () => {
  const tools = createAskTools({ ...BASE, turnOrigin: 'run-event', ...runEventToolDeps() });
  await assert.rejects(tools.call('made_up_tool', {}), (err) => err.message === RUN_EVENT_NOT_APPLIED, 'not "unknown tool"');
});

test('with no runEventToolAllowed in the deps a run-event turn refuses everything', async () => {
  const { deps, hits } = recordingDeps({ turnOrigin: 'run-event', runEventNotApplied: RUN_EVENT_NOT_APPLIED });
  const tools = createAskTools(deps);
  await assert.rejects(tools.call('list_presets', {}), (err) => err.message === RUN_EVENT_NOT_APPLIED);
  await assert.rejects(createAskTools({ ...BASE, turnOrigin: 'run-event' }).call('list_presets', {}), (err) => err.message === 'Not applied.',
    'no words either: still refused');
  await assert.rejects(createAskTools({ ...BASE, turnOrigin: 'run-event', runEventToolAllowed: true }).call('list_presets', {}),
    (err) => err.message === 'Not applied.', 'a check that is no function refuses');
  assert.deepEqual(hits, []);
});

test('a person\'s turn and an event turn call as today', async () => {
  for (const turnOrigin of ['person', 'event', null]) {
    const { deps, hits } = recordingDeps({ ...(turnOrigin ? { turnOrigin } : {}), ...runEventToolDeps() });
    const tools = createAskTools(deps);
    await tools.call('start_design', { brief: 'a landing page', kind: 'web' }).catch(() => {});
    assert.ok(hits.includes('tabs.startDesign'), `${turnOrigin}: a refused-for-wakes tool still reaches its handler`);
    await assert.rejects(tools.call('made_up_tool', {}), /unknown tool: made_up_tool/);
  }
  const { deps, hits } = recordingDeps({ turnOrigin: 'run-event', ...runEventToolDeps() });
  await createAskTools(deps).call('list_presets', {});
  assert.deepEqual(hits, ['listPresets'], 'an allowed tool runs in a woken turn');
});

test('createAskToolServer merges runEventToolDeps beside turnOrigin: a woken tool server answers an allowed tool and refuses the rest with the words; extraDeps cannot replace the check', async () => {
  const callOnce = async (opts, name, args) => {
    const out = [];
    const rpc = createAskToolServer({ threadId: null, env: { ...process.env, WORCA_ASK_TURN: '' }, write: (s) => out.push(s), log: () => {}, ...opts });
    await rpc.feed(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
    await rpc.idle();
    return JSON.parse(out.at(-1)).result;
  };
  const UUID = '0b3c1a2e-4f5d-4e6a-8b7c-9d0e1f2a3b4c';
  const allowed = await callOnce({ turnOrigin: 'run-event' }, 'list_projects', {});
  assert.notEqual(allowed.isError, true, JSON.stringify(allowed));
  const refused = await callOnce({ turnOrigin: 'run-event' }, 'track_run', { id: UUID });
  assert.equal(refused.isError, true);
  assert.equal(refused.content[0].text, `error: ${RUN_EVENT_NOT_APPLIED}`);
  const fromEnv = await callOnce({ env: { ...process.env, WORCA_ASK_TURN: 'run-event' } }, 'track_run', { id: UUID });
  assert.equal(fromEnv.content[0].text, `error: ${RUN_EVENT_NOT_APPLIED}`, 'the tool child reads the origin from WORCA_ASK_TURN');
  const replaced = await callOnce({ turnOrigin: 'run-event', extraDeps: { runEventToolAllowed: () => true } }, 'track_run', { id: UUID });
  assert.equal(replaced.content[0].text, `error: ${RUN_EVENT_NOT_APPLIED}`, 'merged after the bundles: extraDeps cannot widen it');
  const person = await callOnce({ turnOrigin: 'person' }, 'track_run', { id: UUID });
  assert.notEqual(person.isError, true, 'a person\'s turn tracks as today');
});
