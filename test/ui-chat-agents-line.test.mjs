// test/ui-chat-agents-line.test.mjs — the agents that work now, as the last thing in the chat (chat/agents-line.mjs): one
// line on top of the message box for every run the chat follows (a count; gone while nobody works), which opens like a
// console: each run a heading, its agents, their helpers, and what each does now. An agent that waits for the person
// makes the line stand still. A press on a run's name takes the conversation to that run's anchor and lights it.
// jsdom: the data, the painter alone, then the widget column (chat/widgets-column.mjs) with a fake fetch, run store and
// panel ctx; and the look (chat-agents-line.css).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { agentsLineOf, createAgentsLine } from '../ui/public/chat/agents-line.mjs';
import { createChatWidgets } from '../ui/public/chat/widgets-column.mjs';
import { createRunLineRow } from '../ui/public/chat/run-line-row.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';

const A = 'ask_0000000a';
const NOW = Date.parse('2026-12-07T12:00:00.000Z');
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await tick(); };

const agent = (key, over = {}) => ({ key, name: 'Plan', item: '', doing: 'Reading a.mjs', line: 'Read a.mjs', idle: false, subs: [], ...over });
const helper = (key, over = {}) => ({ key, name: 'Explore', item: 'the tests', line: 'Grep "seats" test', ...over });
const lines = (g) => g.rows.map((r) => (r.kind === 'does' ? `${r.lead}${r.text}` : `${r.lead}${r.name}${r.item ? `  ${r.item}` : ''}`));

// ---- the data

test('agentsLineOf: nobody works: null', () => {
  assert.equal(agentsLineOf([]), null);
  assert.equal(agentsLineOf(null), null);
  assert.equal(agentsLineOf([{ key: 'run:a', title: 'A', agents: [] }, { key: 'run:b', title: 'B' }]), null);
  assert.equal(agentsLineOf([{ title: 'no key', agents: [agent('x:1')] }, null]), null);
});

test('agentsLineOf: the resting words count the agents, and the runs when there are several', () => {
  const one = agentsLineOf([{ key: 'run:a', title: 'A', agents: [agent('x:1')] }]);
  assert.deepEqual([one.main, one.more, one.still], ['1 agent working', '', false]);
  const two = agentsLineOf([{ key: 'run:a', title: 'A', agents: [agent('x:1'), agent('x:2')] }, { key: 'run:idle', title: 'Idle', agents: [] },
    { key: 'run:b', title: 'B', agents: [agent('x:3', { subs: [helper('h1')] })] }]);
  assert.deepEqual([two.main, two.more, two.still], ['3 agents working', '· 2 runs', false], 'a helper is no agent; a run with nobody is no run here');
  assert.deepEqual(two.groups.map((g) => [g.key, g.title]), [['run:a', 'A'], ['run:b', 'B']]);
  assert.equal(agentsLineOf([{ key: 'run:a', agents: [agent('x:1')] }]).groups[0].title, 'Run');
});

test('agentsLineOf: an agent that waits for you is said first, and the line stands still', () => {
  const l = agentsLineOf([{ key: 'run:a', title: 'A', agents: [agent('x:1', { idle: true, doing: 'Waits for your answer' })] },
    { key: 'run:b', title: 'B', agents: [agent('x:2')] }]);
  assert.deepEqual([l.main, l.more, l.still], ['1 agent waits for you', '· 1 working', true]);
  const row = l.groups[0].rows[1];
  assert.deepEqual([row.text, row.wait], ['Waits for your answer', true]);
  const both = agentsLineOf([{ key: 'run:a', title: 'A', agents: [agent('x:1', { idle: true }), agent('x:2', { idle: true })] }]);
  assert.deepEqual([both.main, both.more], ['2 agents wait for you', '']);
});

test('agentsLineOf: the console is a tree: an agent, what it does, its helpers and what each does', () => {
  const l = agentsLineOf([{ key: 'run:a', title: 'Combined Run Cards Redesign Plans', agents: [
    agent('x:n_plan:1', { item: 'Group page card', line: 'Read ui/public/runs/run-line.css',
      subs: [helper('toolu_1', { item: 'the design-language test' }), helper('toolu_2', { name: 'Helper', item: '', line: '' })] }),
    agent('x:n_impl:1', { name: 'Implementation', item: 'T2 Cache the git spawn', line: '', doing: 'Working' }),
  ] }]);
  assert.deepEqual(lines(l.groups[0]), [
    '├─ Plan  Group page card',
    '│  → Read ui/public/runs/run-line.css',
    '│  ├─ Explore  the design-language test',
    '│  │  → Grep "seats" test',
    '│  └─ Helper',
    '│     → Working',
    '└─ Implementation  T2 Cache the git spawn',
    '   → Working',
  ]);
  assert.deepEqual(l.groups[0].rows.map((r) => r.kind), ['agent', 'does', 'sub', 'does', 'sub', 'does', 'agent', 'does']);
  const keys = l.groups[0].rows.map((r) => r.key);
  assert.equal(new Set(keys).size, keys.length, 'every line has its own key');
  // With no tool line yet, the words its card row says; with neither, Working.
  const words = agentsLineOf([{ key: 'run:a', agents: [agent('x:1', { line: '', doing: 'Starting a helper: explore' }), agent('x:2', { line: '', doing: '' })] }]);
  assert.deepEqual(words.groups[0].rows.filter((r) => r.kind === 'does').map((r) => r.text), ['Starting a helper: explore', 'Working']);
});

// ---- the painter

function painter() {
  const { window } = new JSDOM('<!doctype html><html><body><div id="host"></div></body></html>');
  const doc = window.document;
  const jumps = [];
  const line = createAgentsLine(doc, { onJump: (key) => jumps.push(key) });
  doc.getElementById('host').append(line.el);
  const click = (el) => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const text = () => [...line.el.querySelectorAll('.chat-agents-run')].map((g) => [...g.querySelectorAll('.chat-agents-ln')].map((n) => n.textContent));
  return { doc, line, jumps, click, text };
}
const TWO = () => [{ key: 'run:a', title: 'Combined Run Cards Redesign Plans', agents: [agent('x:n_plan:1', { item: 'Group page card', subs: [helper('toolu_1')] })] },
  { key: 'run:b', title: 'Fix the flaky guardedGitEnv test', agents: [agent('x:n_impl:1', { name: 'Implementation', item: 'T2', line: 'Bash npm test' })] }];

test('the line is a named section, hidden while nobody works, and never read out as it moves', () => {
  const p = painter();
  const el = p.line.el;
  assert.equal(el.tagName, 'SECTION');
  assert.equal(el.className, 'chat-agents');
  assert.equal(el.getAttribute('aria-label'), 'Agents working now');
  assert.equal(el.hidden, true);
  assert.equal(p.line.shown(), false);
  assert.equal(el.querySelector('[aria-live]'), null);
  assert.equal(el.hasAttribute('aria-live'), false);
  p.line.paint(agentsLineOf(TWO()));
  assert.equal(el.hidden, false);
  assert.equal(p.line.shown(), true);
  p.line.paint(null);
  assert.equal(el.hidden, true, 'nobody works: the line is gone');
  assert.equal(el.querySelectorAll('.chat-agents-run').length, 0);
});

test('resting: a dot, the count, the runs and a small arrow in one button; the console is closed', () => {
  const p = painter();
  p.line.paint(agentsLineOf(TWO()));
  const head = p.line.el.querySelector('button.chat-agents-head');
  assert.equal(head.type, 'button');
  assert.deepEqual([...head.children].map((n) => n.className), ['chat-agents-dot', 'chat-agents-main', 'chat-agents-more', 'ic chat-agents-arrow']);
  assert.equal(head.querySelector('.chat-agents-main').textContent, '2 agents working');
  assert.equal(head.querySelector('.chat-agents-more').textContent, '· 2 runs');
  assert.equal(head.querySelector('.chat-agents-dot').getAttribute('aria-hidden'), 'true');
  assert.equal(head.getAttribute('aria-expanded'), 'false');
  const box = p.doc.getElementById(head.getAttribute('aria-controls'));
  assert.equal(box, p.line.el.querySelector('.chat-agents-console'));
  assert.equal(box.hidden, true);
  assert.equal(p.line.el.dataset.open, 'false');
  assert.equal(p.line.el.dataset.still, 'false');
  // One run: no runs word.
  p.line.paint(agentsLineOf(TWO().slice(0, 1)));
  assert.equal(head.querySelector('.chat-agents-more').hidden, true);
});

test('a press opens it like a console: each run a heading, its agents, their helpers, and what each does', () => {
  const p = painter();
  p.line.paint(agentsLineOf(TWO()));
  const head = p.line.el.querySelector('.chat-agents-head');
  p.click(head);
  assert.equal(p.line.open(), true);
  assert.equal(head.getAttribute('aria-expanded'), 'true');
  assert.equal(p.line.el.dataset.open, 'true');
  assert.equal(p.line.el.querySelector('.chat-agents-console').hidden, false);
  assert.deepEqual(p.text(), [
    ['Combined Run Cards Redesign Plans ↑', '└─ Plan  Group page card', '   → Read a.mjs', '   └─ Explore  the tests', '      → Grep "seats" test'],
    ['Fix the flaky guardedGitEnv test ↑', '└─ Implementation  T2', '   → Bash npm test'],
  ]);
  const agentName = p.line.el.querySelector('.chat-agents-ln[data-kind="agent"] > .chat-agents-name');
  assert.equal(agentName.tagName, 'B', 'an agent is bold');
  assert.equal(p.line.el.querySelector('.chat-agents-ln[data-kind="sub"] > .chat-agents-name').tagName, 'SPAN', 'a helper is not');
  p.click(head);
  assert.equal(p.line.el.querySelector('.chat-agents-console').hidden, true);
  // It stays as the person left it across paints.
  p.click(head);
  p.line.paint(agentsLineOf(TWO()));
  assert.equal(p.line.open(), true);
});

test("a run's name is a button that asks for its anchor", () => {
  const p = painter();
  p.line.paint(agentsLineOf(TWO()));
  const names = [...p.line.el.querySelectorAll('button.chat-agents-jump')];
  assert.deepEqual(names.map((b) => b.textContent), ['Combined Run Cards Redesign Plans', 'Fix the flaky guardedGitEnv test']);
  assert.equal(names[1].getAttribute('aria-label'), 'Go to where Fix the flaky guardedGitEnv test was asked for');
  assert.equal(names[1].type, 'button');
  p.click(names[1]);
  assert.deepEqual(p.jumps, ['run:b']);
});

test('a new tool line swaps the text and keeps the line; an agent that stops leaves, the others stay', () => {
  const p = painter();
  const runs = TWO();
  p.line.paint(agentsLineOf(runs));
  const does = () => [...p.line.el.querySelectorAll('.chat-agents-does')];
  const [first, sub, second] = does();
  runs[0].agents[0].line = 'Edit b.mjs';
  p.line.paint(agentsLineOf(runs));
  assert.equal(first.textContent, 'Edit b.mjs');
  assert.deepEqual(does(), [first, sub, second], 'the same nodes: their motion does not start again');
  runs[0].agents[0].subs = [];
  p.line.paint(agentsLineOf(runs));
  assert.deepEqual(does(), [first, second], 'the helper that stopped left');
  p.line.paint(agentsLineOf(runs.slice(1)));
  assert.deepEqual(does(), [second]);
  assert.equal(p.line.el.querySelectorAll('.chat-agents-run').length, 1);
  assert.equal(p.line.el.querySelector('.chat-agents-main').textContent, '1 agent working');
});

test('an agent that waits: the line stands still and says so, and its console line is marked', () => {
  const p = painter();
  const runs = TWO();
  runs[0].agents[0] = agent('x:n_plan:1', { idle: true, doing: 'Waits for your answer' });
  p.line.paint(agentsLineOf(runs));
  assert.equal(p.line.el.dataset.still, 'true');
  assert.equal(p.line.el.querySelector('.chat-agents-main').textContent, '1 agent waits for you');
  assert.equal(p.line.el.querySelector('.chat-agents-more').textContent, '· 1 working');
  const [waits, works] = [...p.line.el.querySelectorAll('.chat-agents-does')];
  assert.deepEqual([waits.textContent, waits.classList.contains('is-wait')], ['Waits for your answer', true]);
  assert.equal(works.classList.contains('is-wait'), false);
  runs[0].agents[0] = agent('x:n_plan:1');
  p.line.paint(agentsLineOf(runs));
  assert.equal(p.line.el.dataset.still, 'false');
  assert.equal(waits.classList.contains('is-wait'), false, 'answered: it works again');
});

// ---- in the widget column: the runs the chat follows

const port = (id, extra = {}) => ({ id, type: 'md', required: false, loop: false, expands: false, ...extra });
const node = (id, label, x) => ({ id, kind: 'agent', key: id.slice(2), label, x, y: 0, ports: { inputs: [port('in')], outputs: [], await: false } });
const wire = (id, from, fromPort, to, toPort) => ({ id, from: { node: from, port: fromPort }, to: { node: to, port: toPort }, loop: false });
const FLOW = { version: 2, graph: {
  nodes: [{ id: 'n_task', kind: 'task', label: 'Task', x: 0, y: 0 }, node('n_plan', 'Plan', 200), node('n_impl', 'Implementation', 400),
    { id: 'n_end', kind: 'end', label: 'End', x: 600, y: 0 }],
  wires: [wire('w1', 'n_task', 'task', 'n_plan', 'in'), wire('w2', 'n_plan', 'out', 'n_impl', 'in'), wire('w3', 'n_impl', 'out', 'n_end', 'result')],
} };
/** A run this tab has live, its step `nodeId` at work. */
function liveSnap(runId, pid, title, nodeId, { activity = {}, subAgents = [], status = 'running', pendingQuestion = null } = {}) {
  const run = { stepper: FLOW, status, pendingQuestion, elapsedMs: 60_000, elapsedSince: null, activity, subAgents,
    steps: [{ executionId: `x:${nodeId}:1`, nodeId, kind: 'cycle', ordinal: 1, cycle: 1, status: status === 'running' ? 'start' : 'done', activeMs: 1000, runningSince: null }],
    active: status === 'running' ? [{ nodeId, executionId: `x:${nodeId}:1` }] : [] };
  return { source: 'live', runId, pipelineId: pid, title, status, pendingQuestion, projectKey: 'acme-0001', workspaceId: null, projectDir: '/repos/acme',
    branch: '', terminal: ['done', 'stopped', 'error'].includes(status), run };
}
const follow = (pid, liveId, title, over = {}) => ({ key: `run:${pid}`, kind: 'run', run: pid, liveId, sequence: null, title, project: 'acme',
  origin: 'track', cardId: null, ended: false, at: '2026-12-07T11:00:00.000Z', ...over });

/** The panel's page with the agents slot on top of the message box; the column mounted with a fake ctx. */
function rig({ follows = [], snaps = [], view = 'thread' } = {}) {
  const dom = new JSDOM('<!doctype html><html><body><div class="chat-page" data-chat-page data-widgets="none">'
    + '<div class="chat-convo"><div class="ask-transcript"></div>'
    + '<div class="ask-composer"><div class="chat-agents-host" data-chat-agents></div>'
    + '<div class="chat-live-strip" hidden></div><div class="chat-widgets-chip" hidden></div>'
    + '<div class="ask-composer-box"><textarea class="ask-input"></textarea></div></div></div>'
    + '<aside class="chat-widgets" id="chat-widgets"></aside></div></body></html>', { url: 'http://localhost:4317/' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1440, configurable: true });
  const scrolled = [];
  win.HTMLElement.prototype.scrollIntoView = function scrollIntoView() { scrolled.push(this); };
  const page = doc.querySelector('.chat-page');
  Object.defineProperty(page, 'clientWidth', { get: () => 1056, configurable: true });
  const state = { follows, view };
  const fetch = async (url) => {
    const u = String(url);
    if (/\/widgets$/.test(u)) return json(200, { rev: 1, widgets: [], folded: [], hidden: [], holds: {}, groupFold: {}, writers: {} });
    if (/\/follows$/.test(u)) return json(200, { follows: state.follows });
    return json(404, { error: 'not found' });
  };
  const byRun = new Map(snaps.map((s) => [s.runId, s]));
  const listeners = new Set();
  const runStore = {
    get: (id) => byRun.get(id) || null,
    byPipeline: (pid) => [...byRun.values()].find((s) => s.pipelineId === pid) || null,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const ctx = {
    doc, win, threadId: () => A, view: () => state.view, host: () => 'page', chatsPushWidth: () => 0,
    watch: () => () => {}, announce: () => {}, attachment: () => null, revealCard: () => false, closeChats: () => {},
  };
  const host = createChatWidgets({ fetch, storage: null, now: () => NOW, runStore,
    openFile() {}, openRun() {}, openGroup() {}, openAttachment() {}, notify() {} });
  const slot = doc.querySelector('.chat-agents-host');
  const handle = host.mount({ page, column: doc.querySelector('.chat-widgets'), scrim: null, chip: doc.querySelector('.chat-widgets-chip'),
    head: null, strip: doc.querySelector('.chat-live-strip'), live: null, agents: slot }, ctx);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const lineEl = () => slot.querySelector('section.chat-agents');
  const console_ = () => [...slot.querySelectorAll('.chat-agents-run')].map((g) => [...g.querySelectorAll('.chat-agents-ln')].map((n) => n.textContent));
  return { dom, win, doc, page, slot, state, byRun, handle, click, lineEl, console: console_, scrolled, runStore, ctx,
    poke: (id, type = 'state') => { for (const fn of [...listeners]) fn(id, type); } };
}

test('column: the agents of every followed run are one line in the slot on top of the message box', async (t) => {
  const r = rig({
    follows: [follow('aaaa1111', 'r-a', 'Combined Run Cards Redesign Plans'), follow('bbbb2222', 'r-b', 'Fix the flaky guardedGitEnv test'),
      follow('cccc3333', 'r-c', 'An old run', { ended: true })],
    snaps: [
      liveSnap('r-a', 'aaaa1111', 'Combined Run Cards Redesign Plans', 'n_plan', {
        activity: { 'x:n_plan:1': { text: 'Read ui/public/runs/run-line.css', desc: '', at: 1,
          subs: { 'the design-language test': { text: 'Grep "--r-lg" test/ui-design-language.test.mjs', desc: '', at: 2 } } } },
        subAgents: [{ id: 'toolu_1', label: 'the design-language test', nodeId: 'n_plan', stepKey: 'x:n_plan:1', status: 'running', subagentType: 'Explore' },
          { id: 'toolu_0', label: 'done already', nodeId: 'n_plan', stepKey: 'x:n_plan:1', status: 'finished', subagentType: 'Explore' }] }),
      liveSnap('r-b', 'bbbb2222', 'Fix the flaky guardedGitEnv test', 'n_impl', {
        activity: { 'x:n_impl:1': { text: 'Bash npm test -- --related src/core/git-env.mjs', desc: 'Run the related tests', at: 3 } } }),
      liveSnap('r-c', 'cccc3333', 'An old run', 'n_plan', { status: 'done' }),
    ],
  });
  t.after(() => r.handle.destroy());
  r.handle.relayout();
  await settle();
  const el = r.lineEl();
  assert.ok(el, 'the line is in the slot');
  assert.equal(el.parentElement, r.slot);
  assert.equal(r.slot.nextElementSibling.className, 'chat-live-strip', 'above the strip, the chip and the message box');
  assert.equal(el.hidden, false);
  assert.equal(el.querySelector('.chat-agents-main').textContent, '2 agents working');
  assert.equal(el.querySelector('.chat-agents-more').textContent, '· 2 runs');
  assert.deepEqual(r.console(), [
    ['Combined Run Cards Redesign Plans ↑', '└─ Plan', '   → Read ui/public/runs/run-line.css', '   └─ Explore  the design-language test',
      '      → Grep "--r-lg" test/ui-design-language.test.mjs'],
    ['Fix the flaky guardedGitEnv test ↑', '└─ Implementation', '   → Bash npm test -- --related src/core/git-env.mjs'],
  ]);
});

test('column: an agent that stops leaves the line; when nobody works the line is gone; another chat view shows none', async (t) => {
  const r = rig({ follows: [follow('aaaa1111', 'r-a', 'Plans')], snaps: [liveSnap('r-a', 'aaaa1111', 'Plans', 'n_plan')] });
  t.after(() => r.handle.destroy());
  r.handle.relayout();
  await settle();
  assert.equal(r.lineEl().hidden, false);
  assert.equal(r.lineEl().querySelector('.chat-agents-main').textContent, '1 agent working');
  assert.equal(r.lineEl().querySelector('.chat-agents-more').hidden, true, 'one run: no runs word');
  r.byRun.set('r-a', liveSnap('r-a', 'aaaa1111', 'Plans', 'n_plan', { status: 'done' }));
  r.poke('r-a');
  await settle();
  assert.equal(r.lineEl().hidden, true);
  r.byRun.set('r-a', liveSnap('r-a', 'aaaa1111', 'Plans', 'n_impl'));
  r.poke('r-a');
  await settle();
  assert.equal(r.lineEl().hidden, false);
  r.state.view = 'home';
  r.handle.relayout();
  await settle();
  assert.equal(r.lineEl().hidden, true, 'no chat on screen: no line');
});

test('column: the line stands still while an agent waits for you', async (t) => {
  const pq = { id: 'q1', kind: 'clarify', nodeId: 'n_plan', executionId: 'x:n_plan:1', questions: [{ id: 'a', question: 'Which plan?' }] };
  const r = rig({ follows: [follow('aaaa1111', 'r-a', 'Plans')], snaps: [liveSnap('r-a', 'aaaa1111', 'Plans', 'n_plan', { pendingQuestion: pq })] });
  t.after(() => r.handle.destroy());
  r.handle.relayout();
  await settle();
  assert.equal(r.lineEl().dataset.still, 'true');
  assert.equal(r.lineEl().querySelector('.chat-agents-main').textContent, '1 agent waits for you');
  assert.deepEqual(r.console()[0].slice(1), ['└─ Plan', '   → Waits for your answer']);
});

test("column: a press on a run's name takes the conversation to that run's anchor and lights it for a moment", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig({ follows: [follow('aaaa1111', 'r-a', 'Plans'), follow('bbbb2222', 'r-b', 'Fix')],
    snaps: [liveSnap('r-a', 'aaaa1111', 'Plans', 'n_plan'), liveSnap('r-b', 'bbbb2222', 'Fix', 'n_impl')] });
  t.after(() => r.handle.destroy());
  // The two anchors in the conversation, each in its card.
  const cards = ['aaaa1111', 'bbbb2222'].map((pid, i) => {
    const card = r.doc.createElement('div');
    card.className = 'rpc-card rpc-run-line';
    const row = createRunLineRow({ doc: r.doc, win: r.win, ctx: { runStore: r.runStore, fetch: async () => json(404, {}) }, ident: { runId: null, pipelineId: pid }, title: i ? 'Fix' : 'Plans', asked: 'tracking' });
    card.append(row.el);
    r.doc.querySelector('.ask-transcript').append(card);
    return { card, row };
  });
  t.after(() => cards.forEach((c) => c.row.destroy()));
  r.handle.relayout();
  for (let i = 0; i < 8; i++) { t.mock.timers.tick(0); await Promise.resolve(); await Promise.resolve(); }
  const names = [...r.slot.querySelectorAll('.chat-agents-jump')];
  assert.deepEqual(names.map((b) => b.textContent), ['Plans', 'Fix']);
  r.click(names[1]);
  assert.deepEqual(r.scrolled, [cards[1].row.el], 'the conversation goes to its anchor');
  assert.equal(cards[1].card.dataset.lit, 'true');
  assert.equal(cards[0].card.hasAttribute('data-lit'), false);
  // Another press moves the light; it goes out by itself.
  r.click(names[0]);
  assert.equal(cards[1].card.hasAttribute('data-lit'), false);
  assert.equal(cards[0].card.dataset.lit, 'true');
  t.mock.timers.tick(1600);
  assert.equal(cards[0].card.hasAttribute('data-lit'), false);
  // An anchor that is not on screen: nothing moves.
  cards[1].card.remove();
  r.click(names[1]);
  assert.equal(r.scrolled.length, 2);
  // The panel scrolls there itself when it can (its pin to the end would undo a plain scroll): the column hands it the anchor.
  const asked = [];
  r.ctx.revealNode = (node) => { asked.push(node); return true; };
  r.click(names[0]);
  assert.deepEqual(asked, [cards[0].row.el]);
  assert.equal(r.scrolled.length, 2, 'no scroll of its own');
  assert.equal(cards[0].card.dataset.lit, 'true');
});

// ---- the look (chat-agents-line.css)

const CSS = readFileSync(new URL('../ui/public/chat/chat-agents-line.css', import.meta.url), 'utf8');
const RULES = cssRules(CSS);
const body = (sel, media = '') => {
  const r = RULES.find((x) => x.sel === sel && x.media === media);
  assert.ok(r, `${sel} ${media}`);
  return r.body;
};
const has = (b, decl) => assert.match(b, new RegExp(`(?:^|;)${decl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')};`), decl);
const REDUCED = '@media (prefers-reduced-motion: reduce)';

test('css: its own part, right after the run cards (card-nesting.css stays last), a plain first comment, a final newline', () => {
  const list = JSON.parse(readFileSync(new URL('../ui/public/parts.json', import.meta.url), 'utf8')).css;
  assert.equal(list.indexOf('chat/chat-agents-line.css'), list.indexOf('chat/chat-run-cards.css') + 1);
  assert.equal(list.at(-1), 'chat/card-nesting.css');
  assert.ok(CSS.startsWith('/* ') && !CSS.startsWith('/* ---'), 'a plain comment: no section heading of its own');
  assert.ok(CSS.endsWith('}\n'));
  assert.ok(readStyleCss().includes(CSS.trim()), 'assembled into style.css');
});

test('css: one small line under a hairline, as wide as the conversation; tokens only', () => {
  for (const d of ['width:100%', 'max-width:var(--ask-col-max)', 'margin:0 auto']) has(body('.chat-agents-host'), d);
  for (const d of ['margin:0 0 8px', 'padding-top:4px', 'border-top:1px solid var(--line)']) has(body('.chat-agents'), d);
  has(body('.chat-agents[hidden],.chat-agents-console[hidden]'), 'display:none');
  const head = body('.chat-agents-head');
  for (const d of ['height:28px', 'font-size:var(--fs-meta)', 'line-height:16px', 'color:var(--ink-2)', 'border:0', 'background:none', 'border-radius:var(--r-sm)']) has(head, d);
  has(body('.chat-agents-head:focus-visible'), 'outline:2px solid var(--ink)');
  for (const r of RULES.filter((x) => x.sel.includes('.chat-agents'))) {
    assert.doesNotMatch(r.body, /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|!important|box-shadow/i, r.sel);
  }
  assert.ok(readStyleCss().includes('.chat-agents{'), 'assembled into style.css');
});

test('css: the 6px amber dot breathes and the count is swept; waiting, and reduced motion, stand still', () => {
  const dot = body('.chat-agents-dot');
  for (const d of ['width:6px', 'height:6px', 'border-radius:50%', 'background:var(--amber)']) has(dot, d);
  assert.match(dot, /animation:chat-agents-breathe 1\.8s ease-in-out infinite/);
  assert.match(CSS, /@keyframes chat-agents-breathe\{0%,100%\{opacity:1;\}50%\{opacity:\.4;\}\}/, 'its opacity only');
  for (const sel of ['.chat-agents-main', '.chat-agents-does']) {
    for (const d of ['background-clip:text', 'color:transparent']) has(body(sel), d);
    assert.match(body(sel), /animation:chat-agents-sweep 2\.4s linear infinite/);
  }
  has(body('.chat-agents[data-still="true"] .chat-agents-dot'), 'animation:none');
  // Standing still, the words get a real colour back: the sweep painted them through a transparent fill.
  for (const sel of ['.chat-agents[data-still="true"] .chat-agents-main', '.chat-agents-does.is-wait']) {
    for (const d of ['animation:none', 'background:none', 'color:var(--amber-ink-strong)', 'font-weight:600']) has(body(sel), d);
  }
  has(body('.chat-agents-dot', REDUCED), 'animation:none');
  for (const d of ['animation:none', 'background:none', 'color:var(--ink-2)']) has(body('.chat-agents-main,.chat-agents-does', REDUCED), d);
  has(body('.chat-agents[data-still="true"] .chat-agents-main,.chat-agents-does.is-wait', REDUCED), 'color:var(--amber-ink-strong)');
});

test('css: opened, a console: mono 12/16, the tree in the mid grey, long lists scroll inside 260px', () => {
  const box = body('.chat-agents-console');
  for (const d of ['font-family:var(--mono)', 'font-size:var(--fs-meta)', 'line-height:16px', 'max-height:260px', 'overflow-y:auto', 'gap:10px']) has(box, d);
  for (const d of ['white-space:pre', 'overflow:hidden', 'text-overflow:ellipsis']) has(body('.chat-agents-ln'), d);
  has(body('.chat-agents-tr'), 'color:var(--group-line)');
  has(body('.chat-agents-ln[data-kind="agent"] > .chat-agents-name'), 'font-weight:600');
  has(body('.chat-agents-item'), 'color:var(--ink-2)');
  for (const d of ['border:0', 'background:none', 'font:inherit', 'font-weight:600', 'cursor:pointer']) has(body('.chat-agents-jump'), d);
  has(body('.chat-agents-jump:hover'), 'text-decoration:underline');
  has(body('.chat-agents[data-open="true"] .chat-agents-arrow'), 'transform:rotate(90deg)');
});
