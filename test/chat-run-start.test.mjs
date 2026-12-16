// test/chat-run-start.test.mjs — chat flow C2: the verdict that decides whether Worca starts a proposal the chat made
// by itself or posts its card for the person (D3), the tools whose answer is text from outside, the chat's mark, and
// what a card needs from the person. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RUN_START_MODES, RUN_START_LIMITS, OUTSIDE_TOOLS, toolReadsOutside, threadReadOutside, cardAwaitsPerson, cardNeedsPerson,
  runStartVerdict, RUN_READER_TOOLS, runReaderId, RUN_COPY_TOOLS, runReaderIds, OUTSIDE_SOURCE_TYPES, OUTSIDE_STARTERS, RUN_LINK_HOPS, runRowFromOutside,
} from '../src/shared/chat-run-start.mjs';
import { RUN_EVENT_TOOLS_REFUSED, RUN_EVENT_TOOLS_ALLOWED } from '../src/core/ask/run-events.mjs';

const OUTSIDE_WHY = 'This chat read a web page or another outside source, so it asks first.';
const LIMIT_WHY = 'Several runs were started from this chat already, so this one asks first.';
/** A card that needs nothing from the person: one project with its folder. */
const OK_CARD = Object.freeze({ brief: 'Add roles', workflowId: 'wf_default', projectKey: 'shop-1a2b3c4d', projectDir: '/p/shop' });
/** Every later row of C2's table also true: the row under test must win (first match). */
const ALL_LATER = { channel: true, origin: 'event', confirm: 'Deletes data', readOutside: true,
  card: { ...OK_CARD, warnings: ['w'] }, tries: 9, triesThisHour: 99 };
const verdict = (over = {}) => runStartVerdict({ mode: 'auto', origin: 'person', card: OK_CARD, ...over });

test('the constants: the two modes, the limits, and the tools whose answer is text from outside', () => {
  assert.deepEqual(RUN_START_MODES, ['auto', 'ask']);
  assert.deepEqual(RUN_START_LIMITS, { perTurn: 3, perChatPerHour: 10, confirm: 120, startMs: 120_000 });
  assert.ok(Object.isFrozen(RUN_START_MODES) && Object.isFrozen(RUN_START_LIMITS) && Object.isFrozen(OUTSIDE_TOOLS));
  assert.deepEqual([...OUTSIDE_TOOLS].sort(), ['discover_mcp_servers', 'find_tasks', 'get_task', 'get_team_metrics', 'get_team_policy',
    'list_blocks', 'list_copilot_models', 'list_endpoint_models', 'list_team_metrics_runs', 'read_output', 'read_tab', 'run_command',
    'screenshot_tab', 'test_network_proxy', 'test_provider', 'test_script', 'wait_for', 'web_fetch', 'web_search']);
});

test('row 1: the setting ask (or anything but auto) gives a plain card, code setting', () => {
  assert.deepEqual(runStartVerdict({ mode: 'ask', ...ALL_LATER }), { start: 'card', code: 'setting', why: '' });
  for (const mode of [undefined, null, '', 'AUTO', 'on']) {
    assert.deepEqual(runStartVerdict({ ...ALL_LATER, mode }), { start: 'card', code: 'setting', why: '' }, String(mode));
  }
});

test('row 2: a chat bound to a chat channel gives a plain card, code channel', () => {
  assert.deepEqual(runStartVerdict({ ...ALL_LATER, mode: 'auto', channel: true }), { start: 'card', code: 'channel', why: '' });
});

test('row 3: a turn the person did not start gives a plain card, code event; a press counts as the person', () => {
  for (const origin of ['event', 'run-event', 'bogus', undefined]) {
    assert.deepEqual(runStartVerdict({ ...ALL_LATER, mode: 'auto', channel: false, origin }), { start: 'card', code: 'event', why: '' }, String(origin));
  }
  assert.deepEqual(verdict({ origin: 'press' }), { start: 'now' });
  assert.deepEqual(verdict({ origin: 'person' }), { start: 'now' });
});

test('an origin of null is an event', () => {
  assert.deepEqual(verdict({ origin: null }), { start: 'card', code: 'event', why: '' });
});

test('row 4: confirm gives a card with the chat\'s words, trimmed, at most 120 characters', () => {
  assert.deepEqual(runStartVerdict({ ...ALL_LATER, mode: 'auto', channel: false, origin: 'person', confirm: '  Deletes the old orders table.  ' }),
    { start: 'card', code: 'confirm', why: 'Deletes the old orders table.' });
  const long = `${'x'.repeat(119)}yz${'q'.repeat(20)}`;
  assert.deepEqual(verdict({ confirm: long }), { start: 'card', code: 'confirm', why: long.slice(0, 120) });
  assert.equal(verdict({ confirm: long }).why.length, 120);
  // A blank one is still a non-empty string: the card asks, with no extra line.
  assert.deepEqual(verdict({ confirm: '   ' }), { start: 'card', code: 'confirm', why: '' });
  // Not a string, or empty: no confirm.
  for (const confirm of ['', null, undefined, 5, { text: 'x' }]) assert.deepEqual(verdict({ confirm }), { start: 'now' }, String(confirm));
});

test('row 5: a chat that read outside content gives a card with its reason, code outside', () => {
  assert.deepEqual(runStartVerdict({ ...ALL_LATER, mode: 'auto', channel: false, origin: 'press', confirm: '', readOutside: true }),
    { start: 'card', code: 'outside', why: OUTSIDE_WHY });
});

test('row 6: a card that needs the person gives a plain card with its code', () => {
  const base = { ...ALL_LATER, mode: 'auto', channel: false, origin: 'person', confirm: '', readOutside: false };
  assert.deepEqual(runStartVerdict({ ...base, card: { ...OK_CARD, warnings: ['Premium model'] } }), { start: 'card', code: 'warning', why: '' });
  assert.deepEqual(runStartVerdict({ ...base, card: { ...OK_CARD, schedule: { kind: 'once', runAt: '2026-12-06T02:00:00.000Z' } } }),
    { start: 'card', code: 'schedule', why: '' });
  assert.deepEqual(runStartVerdict({ ...base, card: { brief: 'x', projectKey: 'shop-1a2b3c4d' } }), { start: 'card', code: 'folder', why: '' });
});

test('row 7: more than 3 tries in this reply or 10 in this chat in the last hour gives a card, code limit', () => {
  assert.deepEqual(verdict({ tries: 3 }), { start: 'card', code: 'limit', why: LIMIT_WHY });
  assert.deepEqual(verdict({ triesThisHour: 10 }), { start: 'card', code: 'limit', why: LIMIT_WHY });
  assert.deepEqual(verdict({ tries: 2, triesThisHour: 9 }), { start: 'now' });
});

test('else: it starts now', () => {
  assert.deepEqual(verdict(), { start: 'now' });
  assert.deepEqual(runStartVerdict({ mode: 'auto', origin: 'person', card: { target: 'workspace', workspaceId: 'ws_1' } }), { start: 'now' });
  assert.deepEqual(runStartVerdict({ mode: 'auto', origin: 'person', card: { target: 'none', brief: 'x' } }), { start: 'now' });
});

test('toolReadsOutside: Worca\'s outside tools, another server\'s tools and the engine\'s own tools', () => {
  for (const name of ['mcp__worca__web_fetch', 'mcp__worca__get_task', 'mcp__worca__run_command', 'mcp__github__get_issue', 'WebFetch',
    'WebSearch', 'Bash', 'mcp__codex__read_mcp_resource']) {
    assert.equal(toolReadsOutside(name, {}), true, name);
  }
  for (const name of ['mcp__worca__grep', 'Read', 'Grep', 'Glob', 'ToolSearch', 'Skill', 'Task', 'Agent', 'TodoWrite',
    'mcp__codex__list_mcp_resources', 'mcp__codex__list_mcp_resource_templates', 'mcp__worca__propose_run']) {
    assert.equal(toolReadsOutside(name, {}), false, name);
  }
  assert.equal(toolReadsOutside('mcp__worca__web_fetch'), true, 'no input');
});

test('toolReadsOutside: open_tab with a browser counts, with a file or a terminal not, with no readable kind it counts', () => {
  assert.equal(toolReadsOutside('mcp__worca__open_tab', { kind: 'browser', url: 'https://example.com' }), true);
  assert.equal(toolReadsOutside('mcp__worca__open_tab', { kind: 'files', path: 'README.md' }), false);
  assert.equal(toolReadsOutside('mcp__worca__open_tab', { kind: 'terminal' }), false);
  for (const input of [{}, undefined, null, { _truncated: true, preview: '{"kind":"files","path":"x' }, { kind: 'FILES' }]) {
    assert.equal(toolReadsOutside('mcp__worca__open_tab', input), true, JSON.stringify(input));
  }
});

test('toolReadsOutside: the seven tools that answer with another server\'s text count; the branch list and a run do not', () => {
  for (const t of ['test_provider', 'test_network_proxy', 'list_copilot_models', 'list_endpoint_models', 'get_team_metrics',
    'list_team_metrics_runs', 'get_team_policy']) {
    assert.equal(toolReadsOutside(`mcp__worca__${t}`, {}), true, t);
  }
  for (const t of ['list_branches', 'get_run', 'get_run_progress', 'read_run_artifact', 'get_run_diff']) {
    assert.equal(toolReadsOutside(`mcp__worca__${t}`, {}), false, t);
  }
});

/** The refused tools a woken turn cannot call that this plan judges inside (they act, write, or read the person's own
 *  project, memory, comments, branch list or git history), and open_tab, judged by its input. */
const REFUSED_JUDGED_INSIDE = ['change_setting', 'pause_run', 'resume_run', 'send_direction', 'pause_schedule', 'resume_schedule',
  'skip_next_run', 'mark_schedule_activity_read', 'set_away_now', 'set_run_away_mode', 'push_team_metrics', 'remember', 'forget',
  'save_script', 'add_diff_comment', 'reply_to_diff_comment', 'resolve_diff_comment', 'delete_diff_comment', 'track_run', 'git',
  'open_worktree', 'remove_worktree', 'stop_command', 'start_design', 'start_design_build', 'change_design', 'design_questions',
  'edit_canvas', 'build_workflow', 'draft_agent', 'draft_script', 'ask_question', 'list_branches'];
const REFUSED_BY_INPUT = ['open_tab'];

test('every tool a woken turn refuses is judged: in OUTSIDE_TOOLS, in the judged-inside list, or judged by its input', () => {
  const outside = new Set(OUTSIDE_TOOLS);
  const inside = new Set(REFUSED_JUDGED_INSIDE);
  for (const name of RUN_EVENT_TOOLS_REFUSED) {
    const where = [outside.has(name), inside.has(name), REFUSED_BY_INPUT.includes(name)].filter(Boolean).length;
    assert.equal(where, 1, `${name} is judged exactly once`);
    if (outside.has(name)) assert.equal(toolReadsOutside(`mcp__worca__${name}`, {}), true, name);
    if (inside.has(name)) assert.equal(toolReadsOutside(`mcp__worca__${name}`, {}), false, name);
  }
  // The judged lists name real refused tools only, and every outside tool is a real tool.
  for (const name of [...inside, ...REFUSED_BY_INPUT]) assert.ok(RUN_EVENT_TOOLS_REFUSED.includes(name), name);
  for (const name of OUTSIDE_TOOLS) assert.ok(RUN_EVENT_TOOLS_REFUSED.includes(name) || RUN_EVENT_TOOLS_ALLOWED.includes(name), name);
});

const toolBlock = (name, input) => ({ kind: 'tool', id: 'toolu_1', name, input, status: 'done' });

test('threadReadOutside: a marked chat, an old reply\'s web_fetch, an old open_tab whose input was cut; and neither', () => {
  assert.equal(threadReadOutside({ id: 'ask_00000001', readOutside: '2026-12-05T10:00:00.000Z' }, []), true, 'the mark');
  const fetched = [
    { role: 'user', text: 'look', blocks: null },
    { role: 'assistant', text: '', blocks: [{ kind: 'text', text: 'a' }, toolBlock('mcp__worca__web_fetch', { url: 'https://example.com' })] },
  ];
  assert.equal(threadReadOutside({ readOutside: null }, fetched), true, 'an old reply fetched a page');
  const cut = [{ role: 'assistant', blocks: [toolBlock('mcp__worca__open_tab', { _truncated: true, preview: '{"kind":"files","path":"' })] }];
  assert.equal(threadReadOutside({ readOutside: null }, cut), true, 'a cut input has no readable kind');
  const inside = [
    { role: 'assistant', blocks: [toolBlock('mcp__worca__grep', { pattern: 'x' }), toolBlock('Read', { file_path: '/p/a' }),
      toolBlock('mcp__worca__open_tab', { kind: 'files', path: 'a.md' }), { kind: 'card', id: 'card_1', state: 'proposed', card: {} }] },
    { role: 'assistant', blocks: { kind: 'tool', name: 'mcp__worca__web_fetch' } },   // not an array: skipped, never thrown on
    { role: 'user', blocks: null },
  ];
  assert.equal(threadReadOutside({ readOutside: null }, inside), false);
  assert.equal(threadReadOutside(null, null), false);
  assert.equal(threadReadOutside(undefined, undefined), false);
});

test('runReaderId: the six run readers by their id, runId first where the tool takes it', () => {
  assert.deepEqual(Object.keys(RUN_READER_TOOLS).sort(),
    ['get_run', 'get_run_diff', 'get_run_progress', 'list_diff_comments', 'read_run_artifact', 'track_run']);
  assert.ok(Object.isFrozen(RUN_READER_TOOLS));
  assert.equal(runReaderId('mcp__worca__get_run', { id: ' r1 ' }), 'r1');
  for (const t of ['track_run', 'get_run_diff', 'list_diff_comments']) {
    assert.equal(runReaderId(`mcp__worca__${t}`, { id: 'r2' }), 'r2', t);
    assert.equal(runReaderId(`mcp__worca__${t}`, { runId: 'r2' }), null, `${t} takes id only`);
  }
  for (const t of ['get_run_progress', 'read_run_artifact']) {
    assert.equal(runReaderId(`mcp__worca__${t}`, { runId: 'a', id: 'b' }), 'a', t);
    assert.equal(runReaderId(`mcp__worca__${t}`, { id: 'b' }), 'b', t);
    assert.equal(runReaderId(`mcp__worca__${t}`, { runId: '  ', id: 'b' }), 'b', `${t}: a blank runId gives way`);
  }
  for (const [name, input] of [
    ['mcp__worca__list_runs', { id: 'r' }], ['mcp__worca__list_run_artifacts', { runId: 'r' }],
    ['mcp__worca__get_run_checkout', { id: 'r' }], ['mcp__worca__get_task', { id: 'r' }], ['get_run', { id: 'r' }],
    ['mcp__other__get_run', { id: 'r' }], ['mcp__worca__get_run', { id: '' }], ['mcp__worca__get_run', { id: 42 }],
    ['mcp__worca__get_run', 'r'], ['mcp__worca__get_run', null], ['mcp__worca__get_run', ['r']], [null, { id: 'r' }],
  ]) {
    assert.equal(runReaderId(name, input), null, `${name} ${JSON.stringify(input)}`);
  }
  assert.equal(runReaderId('mcp__worca__get_run'), null, 'no input');
});

test('runReaderIds: a run reader\'s one id; show_files\' runs, from files and runArtifacts, once each', () => {
  assert.deepEqual(Object.keys(RUN_COPY_TOOLS), ['show_files']);
  assert.ok(Object.isFrozen(RUN_COPY_TOOLS));
  assert.deepEqual(runReaderIds('mcp__worca__get_run', { id: ' r1 ' }), ['r1']);
  assert.deepEqual(runReaderIds('mcp__worca__read_run_artifact', { runId: 'a', id: 'b' }), ['a']);
  assert.deepEqual(runReaderIds('mcp__worca__show_files', {
    files: [{ path: 'plan.md', runId: ' f1 ' }, { path: '$WORCA_ASK_OUT/x.png' }, { path: 'y', projectKey: 'k' }, null, 'z'],
    runArtifacts: [{ runId: 'a1', relPath: 'plan.md' }, { runId: 'f1', relPath: 'x' }, { runId: 7, relPath: 'n' }, { runId: '', relPath: 'e' }],
    attachmentIds: ['att_1'],
  }), ['f1', 'a1', '7']);
  assert.deepEqual(runReaderIds('mcp__worca__show_files', { runArtifacts: [{ runId: 'a1', relPath: 'p' }] }), ['a1']);
  // show_files takes any truthy id through String() then trims it: an array id ['x'] or [['x']] reads the run 'x'.
  assert.deepEqual(runReaderIds('mcp__worca__show_files', { files: [{ path: 'plan.md', runId: ['abcd1234'] }] }), ['abcd1234']);
  assert.deepEqual(runReaderIds('mcp__worca__show_files', { runArtifacts: [{ runId: [[' abcd1234 ']], relPath: 'p' }] }), ['abcd1234']);
  assert.deepEqual(runReaderIds('mcp__worca__show_files', { runArtifacts: [{ runId: 0, relPath: 'p' }, { runId: false }, { runId: null }] }), [], 'a falsy id names no run');
  for (const [name, input] of [
    ['mcp__worca__show_files', { attachmentIds: ['att_1'], files: [{ path: 'p' }] }], ['mcp__worca__show_files', { files: 'x' }],
    ['mcp__worca__show_files', null], ['show_files', { runArtifacts: [{ runId: 'a1' }] }],
    ['mcp__other__show_files', { runArtifacts: [{ runId: 'a1' }] }], ['mcp__worca__list_runs', { id: 'r' }],
    ['mcp__worca__get_run', { id: '' }],
  ]) {
    assert.deepEqual(runReaderIds(name, input), [], `${name} ${JSON.stringify(input)}`);
  }
});

test('runRowFromOutside: a tracker task, a Git event and Watch PR count; the person\'s prompt and file do not', () => {
  assert.deepEqual([...OUTSIDE_SOURCE_TYPES], ['plugin', 'github', 'azure']);
  assert.deepEqual([...OUTSIDE_STARTERS], ['pr-watch']);
  assert.equal(RUN_LINK_HOPS, 4);
  for (const t of ['plugin', 'github', 'azure']) assert.equal(runRowFromOutside({ id: 'p', source_type: t }), true, t);
  assert.equal(runRowFromOutside({ id: 'p', source_type: 'prompt', started_by: 'pr-watch' }), true, 'a Watch PR fix run');
  for (const row of [{ id: 'p', source_type: 'prompt' }, { id: 'p', source_type: 'markdown' }, { id: 'p', source_type: null },
    { id: 'p' }, { id: 'p', started_by: 'alice' }, null, undefined, 'plugin', []]) {
    assert.equal(runRowFromOutside(row), false, JSON.stringify(row));
  }
});

test('runRowFromOutside: a rerun or a round of an outside run counts, through its links, at most RUN_LINK_HOPS', () => {
  const rows = (list) => { const m = new Map(list.map((r) => [r.id, r])); return (id) => m.get(id) || null; };
  const plugin = { id: 'o', source_type: 'plugin' };
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'o' }, rows([plugin])), true, 'a rerun');
  const github = { id: 'g', source_type: 'github' };
  const round = { id: 'r', source_type: 'prompt', branch: JSON.stringify({ name: 'worca-cc/x', roundOf: { pipelineId: 'g', round: 2 } }) };
  assert.equal(runRowFromOutside(round, rows([github])), true, 'a round (stored JSON)');
  assert.equal(runRowFromOutside({ ...round, branch: { roundOf: { pipelineId: 'g', round: 2 } } }, rows([github])), true, 'a round (object)');
  assert.equal(runRowFromOutside({ ...round, branch: 'feat/x' }, rows([github])), false, 'a branch that is not JSON');
  // A conflict fix of a Watch PR round: its roundOf names round 1 (the person's run), its resolves names the round.
  const watchRound = { id: 'w', source_type: 'prompt', started_by: 'pr-watch', branch: JSON.stringify({ roundOf: { pipelineId: 'o' } }) };
  const origin = { id: 'o', source_type: 'prompt' };
  const resolve = { id: 'x', source_type: 'prompt', branch: JSON.stringify({ roundOf: { pipelineId: 'o' }, resolves: { runId: 'w', member: null } }) };
  assert.equal(runRowFromOutside(resolve, rows([watchRound, origin])), true, 'a conflict fix of a Watch PR round');
  assert.equal(runRowFromOutside({ ...resolve, branch: { resolves: { runId: 'w' } } }, rows([watchRound])), true, 'resolves alone');
  assert.equal(runRowFromOutside(resolve, rows([{ ...watchRound, started_by: null }, origin])), false, 'a conflict fix of the person\'s round');
  assert.equal(runRowFromOutside({ ...resolve, branch: { resolves: { runId: '' } } }, rows([watchRound])), false, 'an empty resolves');
  assert.equal(runRowFromOutside({ ...round, branch: '[1,2]' }, rows([github])), false, 'JSON that is not an object');
  // A chain: r -> c1 -> c2 -> c3 -> c4 (plugin) is 4 lookups; one more link is past the bound.
  const chain = (n) => {
    const list = [];
    for (let i = 1; i < n; i += 1) list.push({ id: `c${i}`, source_type: 'prompt', rerun_of: `c${i + 1}` });
    list.push({ id: `c${n}`, source_type: 'plugin' });
    return rows(list);
  };
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'c1' }, chain(4)), true, '4 links');
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'c1' }, chain(5)), false, '5 links');
  // A mixed chain: a rerun of a round of a tracker run.
  const mixed = rows([{ id: 'm1', source_type: 'prompt', branch: JSON.stringify({ roundOf: { pipelineId: 'm2' } }) }, { id: 'm2', source_type: 'azure' }]);
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'm1' }, mixed), true, 'a rerun of a round');
  // A cycle stops on the visited set.
  const a = { id: 'a', source_type: 'prompt', rerun_of: 'b' };
  const b = { id: 'b', source_type: 'prompt', rerun_of: 'a' };
  let calls = 0;
  const counted = (id) => { calls += 1; return id === 'a' ? a : id === 'b' ? b : null; };
  assert.equal(runRowFromOutside(a, counted), false);
  assert.ok(calls <= 2, `rowOf called ${calls} times`);
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'p' }, rows([{ id: 'p', source_type: 'prompt' }])), false, 'a rerun of a prompt run');
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'zz' }, rows([])), false, 'a link to no row');
  assert.equal(runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'o' }), false, 'no rowOf: no links');
  assert.throws(() => runRowFromOutside({ id: 'r', source_type: 'prompt', rerun_of: 'o' }, () => { throw new Error('locked'); }), /locked/);
});

test('threadReadOutside: a stored run read counts through the injected lookup', () => {
  const read = [{ role: 'assistant', blocks: [toolBlock('mcp__worca__get_run', { id: 't1' })] }];
  assert.equal(threadReadOutside({ readOutside: null }, read, { runFromOutside: (id) => id === 't1' }), true);
  assert.equal(threadReadOutside({ readOutside: null }, read, { runFromOutside: () => false }), false);
  assert.equal(threadReadOutside({ readOutside: null }, read), false, 'without the option: the old two-argument answer');
  assert.equal(threadReadOutside({ readOutside: null }, read, { runFromOutside: () => 'yes' }), false, 'only true counts');
  assert.equal(threadReadOutside({ readOutside: null }, read, { runFromOutside: () => { throw new Error('x'); } }), true, 'a throw counts');
  const twice = [{ role: 'assistant', blocks: [toolBlock('mcp__worca__get_run', { id: 't2' }), toolBlock('mcp__worca__track_run', { id: 't2' })] },
    { role: 'assistant', blocks: [toolBlock('mcp__worca__get_run_progress', { runId: 't2' }), toolBlock('mcp__worca__list_runs', {})] }];
  const asked = [];
  assert.equal(threadReadOutside({ readOutside: null }, twice, { runFromOutside: (id) => { asked.push(id); return false; } }), false);
  assert.deepEqual(asked, ['t2'], 'one lookup per id');
  // show_files copies a run's files for read_attachment: each run it names is judged.
  const shown = [{ role: 'assistant', blocks: [toolBlock('mcp__worca__show_files', { files: [{ path: 'a', runId: 's1' }], runArtifacts: [{ runId: 's2', relPath: 'p' }] })] }];
  const shownAsked = [];
  assert.equal(threadReadOutside({ readOutside: null }, shown, { runFromOutside: (id) => { shownAsked.push(id); return id === 's2'; } }), true);
  assert.deepEqual(shownAsked, ['s1', 's2']);
  assert.equal(threadReadOutside({ readOutside: null }, shown, { runFromOutside: () => false }), false);
  const arrayId = [{ role: 'assistant', blocks: [toolBlock('mcp__worca__show_files', { files: [{ path: 'plan.md', runId: ['abcd1234'] }] })] }];
  assert.equal(threadReadOutside({ readOutside: null }, arrayId, { runFromOutside: (id) => id === 'abcd1234' }), true, 'an array runId');
  // A run read or copy whose stored input was cut names no run: it counts; any other cut input stays as it was.
  const cut = { _truncated: true, preview: '{"files":[' };
  for (const tool of ['get_run', 'read_run_artifact', 'show_files']) {
    const msgs = [{ role: 'assistant', blocks: [toolBlock(`mcp__worca__${tool}`, cut)] }];
    assert.equal(threadReadOutside({ readOutside: null }, msgs, { runFromOutside: () => false }), true, tool);
    assert.equal(threadReadOutside({ readOutside: null }, msgs), false, `${tool}: without the option`);
  }
  assert.equal(threadReadOutside({ readOutside: null }, [{ role: 'assistant', blocks: [toolBlock('mcp__worca__list_runs', cut)] }],
    { runFromOutside: () => true }), false, 'a cut list_runs');
});

test('cardNeedsPerson: warning, schedule (once, repeating, after a run), folder, and null', () => {
  for (const extra of [{ warning: 'w' }, { sourceWarning: 'gone' }, { warnings: ['Premium model'] }]) {
    assert.deepEqual(cardNeedsPerson({ ...OK_CARD, ...extra }), { code: 'warning' }, JSON.stringify(extra));
  }
  assert.equal(cardNeedsPerson({ ...OK_CARD, warnings: [] }), null, 'an empty warnings list');
  for (const schedule of [
    { kind: 'once', runAt: '2026-12-06T02:00:00.000Z' },
    { kind: 'repeat', rule: { freq: 'daily', time: '02:00', tz: 'UTC' }, overlap: 'skip', maxFailures: 3 },
    { kind: 'after', after: { kind: 'pipeline', id: 'ab12cd34', title: 'T' }, policy: 'done' },
  ]) assert.deepEqual(cardNeedsPerson({ ...OK_CARD, schedule }), { code: 'schedule' }, schedule.kind);
  assert.deepEqual(cardNeedsPerson({ brief: 'x', projectKey: 'shop-1a2b3c4d' }), { code: 'folder' }, 'one project, no folder');
  assert.deepEqual(cardNeedsPerson({ target: 'project', projectKey: 'shop-1a2b3c4d', projectDir: '' }), { code: 'folder' });
  assert.deepEqual(cardNeedsPerson({ type: 'run-sequence', projectKey: 'shop-1a2b3c4d', members: [] }), { code: 'folder' }, 'a sequence card');
  assert.deepEqual(cardNeedsPerson({}), { code: 'folder' });
  assert.deepEqual(cardNeedsPerson(null), { code: 'folder' });
  assert.equal(cardNeedsPerson(OK_CARD), null);
  assert.equal(cardNeedsPerson({ type: 'run-sequence', projectKey: 'shop-1a2b3c4d', projectDir: '/p/shop', members: [] }), null);
  assert.equal(cardNeedsPerson({ target: 'workspace', workspaceId: 'ws_1' }), null);
  assert.equal(cardNeedsPerson({ target: 'none', brief: 'x' }), null);
  // First match: a warning wins over a schedule, a schedule over a folder.
  assert.deepEqual(cardNeedsPerson({ warnings: ['w'], schedule: { kind: 'once', runAt: 'x' } }), { code: 'warning' });
  assert.deepEqual(cardNeedsPerson({ projectKey: 'k', schedule: { kind: 'once', runAt: 'x' } }), { code: 'schedule' });
});

test('cardAwaitsPerson: a proposed card that Worca is not starting', () => {
  assert.equal(cardAwaitsPerson({ kind: 'card', state: 'proposed' }), true);
  assert.equal(cardAwaitsPerson({ kind: 'card', state: 'proposed', starting: null }), true, 'a cleared key stays in the block as null');
  assert.equal(cardAwaitsPerson({ kind: 'card', state: 'proposed', starting: true }), false);
  assert.equal(cardAwaitsPerson({ kind: 'card', state: 'proposed', held: { code: 'outside', why: OUTSIDE_WHY } }), true, 'a held card waits');
  for (const state of ['started', 'dismissed', 'scheduled', 'failed']) assert.equal(cardAwaitsPerson({ kind: 'card', state }), false, state);
  assert.equal(cardAwaitsPerson(null), false);
});
