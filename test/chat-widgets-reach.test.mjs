// test/chat-widgets-reach.test.mjs
// O4 (plan 01 D1, 01-3): every agent that speaks in a chat gets set_widgets and get_widgets — each chat engine's turn
// hands the worca server the switch and the turn's origin, the real tool child lists the tools with the switch and not
// without, the relay builds them in the server, and a sub-agent's write pokes the browser like the assistant's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { useTempHome } from './helpers/temp-home.mjs';
import { createThread } from '../src/core/ask/store.mjs';
import { createAskToolServer } from '../src/core/ask/mcp-stdio.mjs';
import { buildMcpConfig, buildAskSpawnOptions } from '../src/core/ask/spawn.mjs';
import { createTurnReducer } from '../src/core/ask/events.mjs';
import { CHAT_ENGINES } from '../src/core/engines/chat.mjs';

const home = useTempHome(after);
const SCRIPT = fileURLToPath(new URL('../src/core/ask/mcp-stdio.mjs', import.meta.url));

test('every chat engine\'s turn hands the worca server the widget switch and the turn\'s origin', () => {
  assert.deepEqual([...CHAT_ENGINES].sort(), ['claude', 'codex', 'copilot', 'goose', 'opencode', 'qwen']);
  for (const e of CHAT_ENGINES) {
    const env = buildMcpConfig({ homeBase: '/h', threadId: 'ask_0000aaaa', serverPath: '/s.mjs', env: {}, engine: e, widgets: true, turnOrigin: 'person' }).mcpServers.worca.env;
    assert.equal(env.WORCA_ASK_WIDGETS, '1', e);
    assert.equal(env.WORCA_ASK_TURN, 'person', e);
    assert.equal(env.WORCA_ASK_THREAD_ID, 'ask_0000aaaa', e);
    assert.ok(env.WORCA_HOME, e);
    const opts = buildAskSpawnOptions({ engine: e, mcpConfigPath: '/m.json', scratchDir: '/s',
      thread: { id: 'ask_0000aaaa', sessionId: null }, turn: { prompt: 'hi', systemPrompt: 'SYS', model: null, effort: null }, limits: { maxTurns: 4, maxBudgetUsd: 1 } });
    assert.equal(opts.mcpConfigPath, '/m.json', `${e} reads the one per-turn file`);
  }
});

// The real child (as test/ask-mcp-stdio.test.mjs runs it; its runChild is not exported).
function rpc(child, msg) { child.stdin.write(`${JSON.stringify(msg)}\n`); }
function runChild(args, lines, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, ...args], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out, err }));
    for (const l of lines) rpc(child, l);
    child.stdin.end();
  });
}

test('the real tool child lists them with the switch and not without', async () => {
  const thread = createThread();
  const names = async (widgets) => {
    const r = await runChild(['--home', home, '--thread', thread.id], [
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    ], { env: { WORCA_ASK_WIDGETS: widgets, WORCA_ASK_TURN: 'person' } });
    assert.equal(r.code, 0, r.err);
    return r.out.split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((m) => m.id === 1).result.tools.map((t) => t.name);
  };
  const on = await names('1');
  assert.ok(on.includes('set_widgets') && on.includes('get_widgets'));
  const off = await names('');
  assert.ok(!off.includes('set_widgets') && !off.includes('get_widgets'));
});

test('agent isolation: the relay builds them in the server', async () => {
  const thread = createThread();
  // The relay's private env copy (ui/server.mjs askAgentRelay): the server's env, the switch, and never an origin.
  const env = { ...process.env, WORCA_ASK_WIDGETS: '1', WORCA_ASK_TURN: '' };
  const out = [];
  const srv = createAskToolServer({ threadId: thread.id, env, turnOrigin: 'person', write: (s) => out.push(s), log: () => {} });
  const ask = async (id, method, params) => {
    out.length = 0;
    await srv.feed(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }));
    await srv.idle();
    return out.map((l) => JSON.parse(l)).find((m) => m.id === id);
  };
  const names = (await ask(1, 'tools/list')).result.tools.map((t) => t.name);
  assert.ok(names.includes('set_widgets') && names.includes('get_widgets'));
  const list = { id: 'todo', title: 'To do', rows: [{ label: 'One' }, { label: 'Two' }] };
  const r = JSON.parse((await ask(2, 'tools/call', { name: 'set_widgets', arguments: { widgets: [list], show: ['todo'] } })).result.content[0].text);
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('a sub-agent\'s write pokes the browser', () => {
  const seen = [];
  const r = createTurnReducer({ onFrame: () => {}, onWidgetMutation: (e) => seen.push(e), setTimeout: () => 0, clearTimeout: () => {} });
  const ev = (raw) => ({ type: raw.type, raw: { ...raw, session_id: 's' } });   // the runner's envelope
  const tool = (msg, id, name, ptu) => ev({ type: 'assistant', parent_tool_use_id: ptu, message: { id: msg, role: 'assistant', model: 'm', content: [{ type: 'tool_use', id, name, input: {}, caller: { type: 'direct' } }] } });
  const res = (id, text, ptu) => ev({ type: 'user', parent_tool_use_id: ptu, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } });
  r.push(tool('msg_1', 'toolu_agent', 'Task', null));
  r.push(tool('msg_c1', 'toolu_c1', 'mcp__worca__set_widgets', 'toolu_agent'));
  r.push(res('toolu_c1', JSON.stringify({ ok: true, changed: true, rev: 3 }), 'toolu_agent'));
  r.push(tool('msg_c1', 'toolu_c2', 'mcp__worca__set_widgets', 'toolu_agent'));
  r.push(res('toolu_c2', JSON.stringify({ ok: true, changed: false, rev: 3 }), 'toolu_agent'));
  assert.deepEqual(seen, [{ rev: 3 }]);
});
