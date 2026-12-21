import test from 'node:test';
import assert from 'node:assert/strict';
import { isNativeRunCard, runBodyFromCard, renderCardPost, renderMessageParts, cardTarget, scopeSelectOptions, SELECT_MAX_OPTIONS,
  NATIVE_RUN_EXCLUDES, NO_LINK_HINT, needsWorcaReason } from '../src/core/chat/card-render.mjs';
import { runSourceOf } from '../src/core/ask/source-spec.mjs';
import { isValidMessage } from '../src/core/chat/channel-protocol.mjs';

const issued = [];
const issue = (action, cardId, state) => { issued.push({ action, cardId, state }); return `ref_${action}_${issued.length}`.padEnd(24, 'x'); };
const links = { thread: 'https://w.example/#chat/ask_0123abcd', run: (id) => `https://w.example/#running/${id}` };
// Card literals with the key set validateProposal returns (src/core/ask/proposal.mjs:304-315 targets, :565-590 card).
const TARGET_NULLS = { projectKey: null, projectName: null, projectDir: null, workspaceId: null, workspaceName: null, members: null };
// Unset fields are null, as validateProposal returns them; a real sameAsSource card still carries its derived featureBranch.
const RUN = { target: 'project', ...TARGET_NULLS, projectKey: 'demo-12345678', projectName: 'Demo', projectDir: '/p/demo',
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', memoryScope: null, brief: 'Fix the login bug',
  title: 'Login fix', sourceBranch: 'dev', featureBranch: 'fix/login', sourceBranchByKey: null, note: null, attachments: [] };
const NONE = { target: 'none', ...TARGET_NULLS, workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal',
  memoryScope: null, brief: 'Try a scratch idea', title: 'Scratch', sourceBranch: null, featureBranch: null,
  sourceBranchByKey: null, note: null, attachments: [] };
const SAME = { ...RUN, sameAsSource: true };
const WS = { target: 'workspace', ...TARGET_NULLS, workspaceId: 'ws_00c0ffee', workspaceName: 'Shop', members: [{ projectKey: 'demo-12345678' }],
  workflowId: 'wf_default', workflowName: 'Default', guardrailsId: 'normal', memoryScope: null, brief: 'Bump deps', title: 'Deps',
  sourceBranch: 'main', featureBranch: 'chore/deps', sourceBranchByKey: null, note: null, attachments: [] };
const opts = { projectDirOf: (k) => (k === 'demo-12345678' ? '/p/demo' : null), threadId: 'ask_0123abcd', cardId: 'card_00000001' };

test('matrix: plain run proposals of every target get Start; excluded fields fall back to Open in worca', () => {
  assert.equal(cardTarget(RUN), 'project');
  assert.equal(cardTarget(NONE), 'none', 'read from card.target, never a noProject key (review M1)');
  assert.equal(cardTarget({ projectKey: 'k' }), 'project', 'legacy card without target');
  assert.equal(cardTarget({ target: 'bogus', projectKey: 'k' }), null);
  for (const c of [RUN, NONE, SAME, WS]) assert.equal(isNativeRunCard(c), true, c.target);
  assert.equal(isNativeRunCard({ ...RUN, projectKey: null }), false, 'project target without its key');
  for (const k of ['preset', 'schedule']) assert.equal(isNativeRunCard({ ...RUN, [k]: {} }), false, k);
  // Plan 08 (D14): an old Shaper proposal (`shape` or `nudge`) is one closed line in chat too, nothing to press.
  for (const old of [{ shape: { perspectives: ['product'] } }, { nudge: { size: 'large' } }]) {
    for (const state of ['proposed', 'failed', 'dismissed']) {
      const post = renderCardPost({ id: 'card_00000001', kind: 'card', state, card: { ...RUN, ...old } }, { issue, links });
      assert.equal(post.text, '**Login fix** · _This card is from an earlier version of Worca._', `${Object.keys(old)[0]} ${state}`);
      assert.deepEqual(post.controls.map((c) => c.label), ['Open in worca'], `${Object.keys(old)[0]} ${state}`);
    }
  }
  const changes = renderCardPost({ id: 'card_00000001', kind: 'card', state: 'proposed', card: { type: 'changes', featureId: 3 } }, { issue, links });
  assert.equal(changes.text, '_This card is from an earlier version of Worca._');
  assert.deepEqual(changes.controls.map((c) => c.label), ['Open in worca']);
  const started = renderCardPost({ id: 'card_00000001', kind: 'card', state: 'started', runId: 'abcdef0123', card: { ...RUN, shape: {} } }, { issue, links });
  assert.match(started.text, /Run started · abcdef01/, 'a started old proposal is still its run');
  // A nudge card scheduled before the upgrade holds a plain pending run (review cycle 2, M1): its state, not closed.
  const scheduled = renderCardPost({ id: 'card_00000001', kind: 'card', state: 'scheduled', runId: 'sch_0e0e0e0e', card: { ...RUN, nudge: { size: 'large' } } }, { issue, links });
  assert.doesNotMatch(scheduled.text, /earlier version/);
  assert.match(scheduled.text, /_scheduled_/);
  assert.equal(isNativeRunCard({ ...RUN, source: {} }), false, 'a source without its ids');
  assert.equal(isNativeRunCard({ ...RUN, attachments: [{ id: 'a' }] }), false);
  assert.equal(isNativeRunCard({ type: 'metrics' }), false);
  for (const card of [RUN, NONE]) {
    const post = renderCardPost({ id: 'card_00000001', kind: 'card', state: 'proposed', card }, { issue, links });
    assert.deepEqual(post.controls.map((c) => c.label), ['Start run', 'Not now', 'Request changes', 'Open in worca'], card.target);
  }
  assert.match(renderCardPost({ id: 'card_00000001', kind: 'card', state: 'proposed', card: NONE }, { issue, links }).text, /No project/);
  assert.match(renderCardPost({ id: 'card_00000001', kind: 'card', state: 'proposed', card: SAME }, { issue, links }).text, /on dev/);
  const fallback = renderCardPost({ id: 'card_00000002', kind: 'card', state: 'proposed', card: { ...RUN, schedule: { when: '+2m' } } }, { issue, links });
  assert.deepEqual(fallback.controls.map((c) => c.kind), ['link']);
  assert.match(fallback.text, /needs worca/);
  for (const type of ['metrics', 'policy', 'script-approval', 'actions', 'workflow', 'clone', 'run-stop']) {
    const p = renderCardPost({ id: 'card_00000003', kind: 'card', state: 'proposed', card: { type } }, { issue, links });
    assert.equal(p.controls.every((c) => c.kind === 'link'), true, type);
    assert.match(p.text, /needs worca/, type);
  }
});

test('runBodyFromCard mirrors collectCardBody for an untouched card: project, No project, sameAsSource, workspace', () => {
  assert.deepEqual(runBodyFromCard({ ...RUN, engine: 'codex', featureBranchDerived: true,
    nodes: { n_plan: { model: 'opus', effort: 'high' }, n_bad: { effort: 'x' } } }, opts),
  { prompt: 'Fix the login bug', workflowId: 'wf_default', title: 'Login fix', mock: false,
    askThreadId: 'ask_0123abcd', askCardId: 'card_00000001', engine: 'codex', overlay: { nodes: { n_plan: { model: 'opus', effort: 'high' } } },
    featureBranch: 'fix/login', featureBranchSuggested: true, projectDir: '/p/demo', sourceBranch: 'dev' });
  // review M1: a No-project card (target 'none', ids null) sends noProject and nothing about branches or targets.
  assert.deepEqual(runBodyFromCard(NONE, { ...opts, projectDirOf: () => null }),
    { prompt: 'Try a scratch idea', workflowId: 'wf_default', title: 'Scratch', mock: false,
      askThreadId: 'ask_0123abcd', askCardId: 'card_00000001', noProject: true });
  // review M1: the source-branch card keeps sameAsSource and sends no featureBranch.
  const same = runBodyFromCard({ ...SAME, featureBranch: 'ignored/when-same' }, opts);
  assert.equal(same.sameAsSource, true);
  assert.equal('featureBranch' in same, false);
  assert.equal('featureBranchSuggested' in same, false);
  assert.equal(same.sourceBranch, 'dev');
  assert.equal(same.projectDir, '/p/demo');
  assert.deepEqual(runBodyFromCard(WS, opts), { prompt: 'Bump deps', workflowId: 'wf_default', title: 'Deps', mock: false,
    askThreadId: 'ask_0123abcd', askCardId: 'card_00000001', featureBranch: 'chore/deps', workspaceId: 'ws_00c0ffee', sourceBranch: 'main' });
  const wsSame = runBodyFromCard({ ...WS, featureBranch: undefined, sameAsSource: true }, opts);
  assert.equal(wsSame.sameAsSource, true);
  assert.equal(wsSame.workspaceId, 'ws_00c0ffee');
  const noWf = runBodyFromCard({ ...RUN, workflowId: undefined, nodes: { n_plan: { model: 'opus', effort: 'high' } } }, opts);
  assert.equal(noWf.workflowId, 'wf_default');
  assert.equal('overlay' in noWf, false, 'picks proposed for no workflow are not applied to the default (ask-panel parity)');
  assert.equal(runBodyFromCard(RUN, { ...opts, projectDirOf: () => null }), null);
});

test('guardrails in the channel text only when named (05-2a, C16)', () => {
  const text = (card) => renderCardPost({ id: 'card_0000000a', kind: 'card', state: 'proposed', card }, { issue, links }).text.split('\n')[1];
  assert.equal(text(RUN), 'Demo · workflow Default · branch fix/login', 'normal, not named: the install default, unsaid');
  assert.equal(text({ ...RUN, named: ['guardrails'] }), 'Demo · workflow Default · guardrails normal · branch fix/login');
  assert.equal(text({ ...RUN, guardrailsId: 'secure' }), 'Demo · workflow Default · guardrails secure · branch fix/login', 'an old card naming a set');
  assert.equal(text({ ...RUN, guardrailsId: 'secure', named: ['engine'] }), 'Demo · workflow Default · branch fix/login');
});

test('scopeSelectOptions: No project first, projects then workspaces by name, capped at 25 with a hidden count', () => {
  const small = scopeSelectOptions({ projects: [{ key: 'b-1', name: 'Beta' }, { key: 'a-1', name: 'Alpha' }], workspaces: [{ id: 'ws_1', name: 'Shop' }] });
  assert.deepEqual(small.options.map((o) => o.value), ['none', 'p:a-1', 'p:b-1', 'w:ws_1']);
  assert.equal(small.hidden, 0);
  const projects = Array.from({ length: 30 }, (_, i) => ({ key: `p${String(i).padStart(2, '0')}`, name: `P${String(i).padStart(2, '0')}` }));
  const big = scopeSelectOptions({ projects, workspaces: [{ id: 'ws_1', name: 'Shop' }] });
  assert.equal(big.options.length, SELECT_MAX_OPTIONS);
  assert.equal(SELECT_MAX_OPTIONS, 25);
  assert.equal(big.options[0].value, 'none');
  assert.equal(big.hidden, 31 - 24);
  const long = scopeSelectOptions({ projects: [{ key: 'k'.repeat(120), name: 'Long' }, { key: 'a-1', name: 'Alpha' }] });
  assert.deepEqual(long.options.map((o) => o.value), ['none', 'p:a-1']);
  assert.equal(long.hidden, 1, 'a key too long for a select value is counted, never sent');
});

test('question + scope cards become selects / modal buttons; answered cards carry no controls', () => {
  const q = renderCardPost({ id: 'card_00000004', kind: 'card', state: 'proposed', card: { type: 'question', answer: 'choice', question: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] } }, { issue, links });
  assert.equal(q.controls[0].kind, 'select');
  assert.deepEqual(q.controls[0].options.map((o) => o.value), ['a', 'b']);
  const t = renderCardPost({ id: 'card_00000005', kind: 'card', state: 'proposed', card: { type: 'question', answer: 'text', question: 'Why?' } }, { issue, links });
  assert.equal(t.controls[0].modal.fields[0].id, 'text');
  const s = renderCardPost({ id: 'card_00000006', kind: 'card', state: 'proposed', card: { type: 'scope-switch', candidates: [{ projectKey: 'demo-12345678', name: 'Demo' }], reason: 'login screen' } }, { issue, links });
  assert.deepEqual(s.controls[0].options.map((o) => o.value), ['demo-12345678', 'none']);
  // A candidate whose key is over the 100-character option-value limit would make the whole message invalid: it is left out.
  const long = renderCardPost({ id: 'card_00000008', kind: 'card', state: 'proposed', card: { type: 'scope-switch', candidates: [{ projectKey: 'k'.repeat(101), name: 'Long' }, 'demo-12345678'] } }, { issue, links });
  assert.deepEqual(long.controls[0].options.map((o) => o.value), ['demo-12345678', 'none']);
  const done = renderCardPost({ id: 'card_00000004', kind: 'card', state: 'answered', card: { type: 'question', answer: 'choice', question: 'Which?', options: [{ id: 'a', label: 'A' }], choice: 'a' } }, { issue, links });
  assert.deepEqual(done.controls, []);
  assert.match(done.text, /Answered: A/);
});

test('message parts: text then one part per card; every message is protocol-valid', () => {
  const parts = renderMessageParts({ role: 'assistant', status: 'done', text: 'Here is a plan.', blocks: [
    { kind: 'tool', name: 'x' }, { kind: 'card', id: 'card_00000007', state: 'proposed', card: RUN }] }, { issue, links });
  assert.deepEqual(parts.map((p) => p.part), ['text:0', 'card:card_00000007']);
  for (const p of parts) assert.equal(isValidMessage(p.message), true);
  assert.deepEqual(renderMessageParts({ role: 'user', text: 'from discord', blocks: [] }, { issue, links }), []);
  assert.match(renderMessageParts({ role: 'user', text: 'typed in worca', blocks: [] }, { issue, links, fromWorca: true })[0].message.body[0].value, /^\*\(from worca\)\*/);
  assert.equal(renderMessageParts({ role: 'assistant', status: 'stopped', text: '', blocks: [] }, { issue, links })[0].message.body[0].value, '_Stopped before any reply._');
  assert.match(renderMessageParts({ role: 'assistant', status: 'stopped', text: 'Half an answer', blocks: [] }, { issue, links })[0].message.body[0].value, /^Half an answer\n\n_Stopped\._$/);
});

// An issue-backed card exactly as validateRunSource + checkTask build it (src/core/ask/source-spec.mjs, proposal.mjs:441-449):
// no brief, the task's title as the card title, display fields on the source.
const SRC = { ...RUN, brief: '', title: 'Fix the login redirect', featureBranchDerived: true,
  source: { type: 'plugin', plugin: 'jira', sourceId: 'issues', taskId: 'PROJ-7', displayName: 'Jira issues', profile: 'cloud', profileVia: 'named',
    inputs: { board: 'WEB' }, title: 'Fix the login redirect', url: 'https://jira.example/browse/PROJ-7' } };

test('task-source cards start from chat with the browser\'s source body (ask-panel.mjs collectCardBody)', () => {
  assert.deepEqual(NATIVE_RUN_EXCLUDES, ['preset', 'schedule'], 'ask/prompt.mjs renderChatChannelSection names these: change both');
  assert.equal(isNativeRunCard(SRC), true);
  for (const bad of [{ ...SRC.source, type: 'url' }, { ...SRC.source, taskId: '' }, { ...SRC.source, plugin: 7 }, { ...SRC.source, inputs: [] }, { ...SRC.source, profile: 3 }, 'PROJ-7']) {
    assert.equal(isNativeRunCard({ ...SRC, source: bad }), false, JSON.stringify(bad));
  }
  const body = runBodyFromCard(SRC, opts);
  assert.equal('prompt' in body, false, 'source OR prompt, never both (POST /api/run)');
  assert.deepEqual(body.source, runSourceOf(SRC.source));
  assert.deepEqual(body, { workflowId: 'wf_default', title: 'Fix the login redirect', mock: false,
    askThreadId: 'ask_0123abcd', askCardId: 'card_00000001',
    source: { type: 'plugin', plugin: 'jira', sourceId: 'issues', taskId: 'PROJ-7', profile: 'cloud', inputs: { board: 'WEB' } },
    featureBranch: 'fix/login', featureBranchSuggested: true, projectDir: '/p/demo', sourceBranch: 'dev' });
  const bare = runBodyFromCard({ ...SRC, source: { type: 'plugin', plugin: 'mock-source', sourceId: 'mock', taskId: 'MOCK-1', displayName: 'Mock Tasks' } }, opts);
  assert.deepEqual(bare.source, { type: 'plugin', plugin: 'mock-source', sourceId: 'mock', taskId: 'MOCK-1' }, 'no profile, no inputs: no keys');
  const post = renderCardPost({ id: 'card_00000009', kind: 'card', state: 'proposed', card: { ...SRC, sourceWarning: 'could not reach Jira issues just now (network)' } }, { issue, links });
  assert.deepEqual(post.controls.map((c) => c.label), ['Start run', 'Not now', 'Request changes', 'Open in worca']);
  assert.match(post.text, /^\*\*Proposed run\*\*: Fix the login redirect\n/);
  assert.match(post.text, /\nTask: Jira issues PROJ-7 · profile cloud · <https:\/\/jira\.example\/browse\/PROJ-7>/);
  // The model may title the card itself (proposal.mjs prefers inp.title): the person still sees the task's own title.
  const retitled = renderCardPost({ id: 'card_00000009', kind: 'card', state: 'proposed', card: { ...SRC, title: 'Login fix' } }, { issue, links });
  assert.match(retitled.text, /^\*\*Proposed run\*\*: Login fix\n/);
  assert.match(retitled.text, /\nTask: Jira issues PROJ-7: Fix the login redirect · profile cloud · <https:/);
  assert.match(post.text, /_could not reach Jira issues just now \(network\)_/);
  assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: post.text }], controls: post.controls }), true);
  const odd = renderCardPost({ id: 'card_00000009', kind: 'card', state: 'proposed', card: { ...SRC, source: { ...SRC.source, url: 'javascript:alert(1)' } } }, { issue, links });
  assert.doesNotMatch(odd.text, /javascript:/, 'only an http(s) task link is shown');
});

test('a card chat cannot start says why; with no worca link it says how to reach worca', () => {
  const noLink = { thread: null, run: null };
  assert.equal(needsWorcaReason({ ...RUN, preset: { id: 'rp_1' } }), 'a run preset');
  assert.equal(needsWorcaReason({ ...RUN, schedule: { when: '+2m' }, attachments: [{ id: 'a' }] }), 'a schedule, attachments');
  assert.equal(needsWorcaReason({ ...SRC, source: { type: 'url' } }), 'a task source chat cannot read');
  const linked = renderCardPost({ id: 'card_00000010', kind: 'card', state: 'proposed', card: { ...RUN, preset: { id: 'rp_1' } } }, { issue, links });
  assert.deepEqual(linked.controls.map((c) => c.label), ['Open in worca']);
  assert.match(linked.text, /needs worca to start: it uses a run preset, set there\. Nothing was started\._$/);
  assert.doesNotMatch(linked.text, /Open worca in a browser/, 'a link is there: no navigation hint');
  const bare = renderCardPost({ id: 'card_00000010', kind: 'card', state: 'proposed', card: { ...RUN, schedule: { when: '+2m' } } }, { issue, links: noLink });
  assert.deepEqual(bare.controls, []);
  assert.ok(bare.text.endsWith(`\n${NO_LINK_HINT}`), bare.text);
  assert.match(NO_LINK_HINT, /Open worca in a browser and pick this conversation under Chat/);
  assert.match(NO_LINK_HINT, /"Worca address for links"/, 'the discord-chat setting label');
  const other = renderCardPost({ id: 'card_00000011', kind: 'card', state: 'proposed', card: { type: 'metrics' } }, { issue, links: noLink });
  assert.match(other.text, /needs worca/);
  assert.ok(other.text.endsWith(NO_LINK_HINT));
  const otherLinked = renderCardPost({ id: 'card_00000011', kind: 'card', state: 'proposed', card: { type: 'metrics' } }, { issue, links });
  assert.doesNotMatch(otherLinked.text, /Open worca in a browser/);
});

test('a progress card reads **Run** <title>, <status>, with a space after the label', () => {
  const p = renderCardPost({ id: 'card_0000000b', kind: 'card', state: 'proposed', card: { type: 'progress', title: 'Login fix', status: 'running', runId: 'r1' } }, { issue, links });
  assert.equal(p.text, '**Run** Login fix, running');
});

test('05-1 (C16): superseded reads Replaced by a newer proposal; dismissed reads Declined', () => {
  const sup = renderCardPost({ id: 'card_00000009', kind: 'card', state: 'superseded', supersededBy: 'card_0000000a', card: RUN }, { issue, links });
  assert.ok(sup.text.endsWith('\n_Replaced by a newer proposal._'), sup.text);
  assert.deepEqual(sup.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }], 'no controls but Open in worca');
  assert.equal(sup.state, 'superseded');
  const dis = renderCardPost({ id: 'card_00000009', kind: 'card', state: 'dismissed', card: RUN }, { issue, links });
  assert.ok(dis.text.endsWith('\n_Declined._'), dis.text);
  assert.deepEqual(dis.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
  assert.equal(isValidMessage(renderMessageParts({ role: 'assistant', status: 'done', text: '', blocks: [{ kind: 'card', id: 'card_00000009', state: 'superseded', card: RUN }] }, { issue, links })[0].message), true);
});

test('05-1 (C16): a notice with a lead reads lead · text', () => {
  const parts = renderMessageParts({ role: 'system', text: 'fallback', blocks: [
    { kind: 'notice', lead: 'You answered', text: 'Write the tests first? Yes' }, { kind: 'notice', text: 'Run started' }] }, { issue, links });
  assert.equal(parts[0].message.body[0].value, '_You answered · Write the tests first? Yes\nRun started_');
});

test('plan 06 (C4): a run-question card is one plain line with the Open run link; answered and closed read their state', () => {
  const card = { type: 'run-question', run: '3f9a1c2e', runId: 'uuid-1', questionId: 'q1', step: 'Split', questionKind: 'clarify', summary: 'A question from Split' };
  const p = renderCardPost({ id: 'card_0000000e', kind: 'card', state: 'proposed', card }, { issue, links });
  assert.deepEqual(p, { state: 'proposed', text: '**A question from Split**\nAnswer it in worca.',
    controls: [{ kind: 'link', label: 'Open run', url: 'https://w.example/#running/uuid-1' }] });
  const done = renderCardPost({ id: 'card_0000000e', kind: 'card', state: 'answered', card: { ...card, by: 'you' } }, { issue, links });
  assert.deepEqual(done, { state: 'answered', text: '**A question from Split**\n_answered_', controls: [] });
  const closed = renderCardPost({ id: 'card_0000000e', kind: 'card', state: 'closed', card: { ...card, reason: 'paused' } }, { issue, links });
  assert.equal(closed.text, '**A question from Split**\n_closed_');
  assert.equal(renderCardPost({ id: 'card_0000000e', kind: 'card', state: 'proposed', card }, { issue, links: { thread: null } }).controls.length, 0);
});

// 03-4 (plan 03 C9): a plan needs no browser, so a plan card stays native (NATIVE_RUN_EXCLUDES unchanged, Δ3).
test('a plan card starts from a chat platform with its plan, and its text names the plan', () => {
  const PLANNED = { ...RUN, workflowId: 'wf_build_plan', workflowName: 'Build a plan', brief: '', title: 'Copy link button',
    plan: { from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', runTitle: 'Plan the Copy link button', path: 'p1t1-plan.md', files: [] } };
  assert.equal(isNativeRunCard(PLANNED), true);
  const post = renderCardPost({ id: 'card_00000011', kind: 'card', state: 'proposed', card: PLANNED }, { issue, links });
  assert.deepEqual(post.controls.map((c) => c.label), ['Start run', 'Not now', 'Request changes', 'Open in worca']);
  assert.equal(post.text.split('\n')[2], 'Plan: p1t1-plan.md, from "Plan the Copy link button"', 'after the second line');
  const body = runBodyFromCard(PLANNED, opts);
  assert.deepEqual(body.plan, { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } });
  assert.equal('prompt' in body, false);
  const file = renderCardPost({ id: 'card_00000012', kind: 'card', state: 'proposed',
    card: { ...PLANNED, brief: 'Keep the old icon', plan: { from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] } } }, { issue, links });
  assert.deepEqual(file.text.split('\n').slice(2, 4), ['Plan: billing-page.md, in the project', '> Keep the old icon']);
  const text = renderCardPost({ id: 'card_00000013', kind: 'card', state: 'proposed',
    card: { ...PLANNED, plan: { from: 'text', name: 'plan.md', files: [], first: 'Send invites by email.', text: '# Invites\n\nSend invites by email.' } } }, { issue, links });
  assert.equal(text.text.split('\n')[2], 'Plan: Send invites by email.');
  const untitled = renderCardPost({ id: 'card_00000014', kind: 'card', state: 'proposed',
    card: { ...PLANNED, plan: { ...PLANNED.plan, runTitle: undefined } } }, { issue, links });
  assert.equal(untitled.text.split('\n')[2], 'Plan: p1t1-plan.md, from run 3f9a1c2e');
  for (const p of [post, file, text, untitled]) {
    assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: p.text }], controls: p.controls }), true);
  }
});

test('renderCardPost (05-5, C16): a run-sequence card lists its runs and needs worca to start; started, declined and replaced in one line', () => {
  const card = { type: 'run-sequence', title: 'Team invites and billing', projectName: 'acme-web',
    members: [{ position: 1, title: 'Roles and permissions' }, { position: 2, title: 'Invites' }, { position: 3, title: 'Billing data' }] };
  const block = { id: 'card_0000005f', kind: 'card', state: 'proposed', card };
  const before = issued.length;
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, '**Proposed: 3 runs in a row**: Team invites and billing\n1. Roles and permissions\n2. Invites\n3. Billing data\n_This needs worca to start._');
  assert.deepEqual(p.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
  assert.equal(issued.length, before, 'no Start, no action issued');
  assert.equal(isNativeRunCard(card), false);
  const noLink = renderCardPost(block, { issue, links: { thread: null } });
  assert.equal(noLink.text, `${p.text}\n${NO_LINK_HINT}`);
  assert.deepEqual(noLink.controls, []);
  const started = renderCardPost({ ...block, state: 'started', sequenceId: 'seq_0123456789ab' }, { issue, links });
  assert.equal(started.text, '**3 runs in a row**: Team invites and billing\nStarted.');
  assert.deepEqual(started.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
  assert.equal(renderCardPost({ ...block, state: 'dismissed' }, { issue, links }).text, '**3 runs in a row**: Team invites and billing\n_Declined._');
  assert.equal(renderCardPost({ ...block, state: 'superseded' }, { issue, links }).text, '**3 runs in a row**: Team invites and billing\n_Replaced by a newer proposal._');
  for (const x of [p, noLink, started]) assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: x.text }], controls: x.controls }), true);
});

test('renderCardPost (chat flow C16): a plans-first card reads "Proposed: plans first, then build", never "1 runs"', () => {
  const card = { type: 'run-sequence', title: 'Team accounts', projectName: 'acme-web', workflowId: 'wf_build', workflowName: 'Build',
    plansFirst: { workflowId: 'wf_planning', workflowName: 'Plan the work', steps: ['Plan writer'] },
    members: [{ position: 1, title: 'Plan: Team accounts', brief: 'Team accounts.', dependsOn: [], workflowId: 'wf_planning' }] };
  const block = { id: 'card_0000005c', kind: 'card', state: 'proposed', card };
  const before = issued.length;
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, '**Proposed: plans first, then build**: Team accounts\n_This needs worca to start._');
  assert.deepEqual(p.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
  assert.equal(issued.length, before, 'no Start, no action issued');
  assert.equal(renderCardPost(block, { issue, links: { thread: null } }).text, `${p.text}\n${NO_LINK_HINT}`);
  const started = renderCardPost({ ...block, state: 'started', sequenceId: 'seq_0123456789ab' }, { issue, links });
  assert.equal(started.text, '**Plans first, then build**: Team accounts\nStarted.');
  assert.equal(renderCardPost({ ...block, state: 'dismissed' }, { issue, links }).text, '**Plans first, then build**: Team accounts\n_Declined._');
  for (const x of [p, started]) {
    assert.doesNotMatch(x.text, /\b1 runs?\b|runs in a row/);
    assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: x.text }], controls: x.controls }), true);
  }
});

test('renderCardPost: a sequence-stop card the reviewer stopped names the reviewer and its reason on the head line; markup and line breaks in the reason stay text; a long reason is clipped', () => {
  const block = { id: 'card_0000005e', kind: 'card', state: 'proposed', card: { type: 'sequence-stop', sequenceId: 'seq_0123456789ab', position: 3,
    title: 'Billing data', reason: 'stopped', waiting: 0, alsoSkips: [], reviewReason: 'the plan said stop.' } };
  const tail = '\nIt was the last run.\nChoose in worca: Retry, Skip or Cancel the rest.';
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, `**“Billing data” was stopped by the reviewer: the plan said stop**${tail}`);
  assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: p.text }], controls: p.controls }), true);
  const odd = renderCardPost({ ...block, card: { ...block.card, reviewReason: 'see **this**\n[link](http://x) <b>y</b>' } }, { issue, links });
  assert.equal(odd.text.split('\n')[0], '**“Billing data” was stopped by the reviewer: see \\*\\*this\\*\\* \\[link\\](http://x) \\<b\\>y\\</b\\>**');
  assert.equal(odd.text.split('\n').length, 3);
  const long = renderCardPost({ ...block, card: { ...block.card, reviewReason: 'x'.repeat(1000) } }, { issue, links });
  assert.equal(long.text.split('\n')[0], `**“Billing data” was stopped by the reviewer: ${'x'.repeat(299)}…**`);
  const planning = renderCardPost({ ...block, card: { ...block.card, planning: true } }, { issue, links });
  assert.match(planning.text, /^\*\*“Billing data” was stopped by the reviewer: the plan said stop\*\*\n/);
  const old = renderCardPost({ ...block, card: { ...block.card, reviewReason: undefined } }, { issue, links });
  assert.equal(old.text, `**“Billing data” was stopped**${tail}`);
});

test('renderCardPost: a sequence-stop card is its text with Open in worca and no button', () => {
  const block = { id: 'card_0000005e', kind: 'card', state: 'proposed', card: { type: 'sequence-stop', sequenceId: 'seq_0123456789ab', position: 3,
    title: 'Billing data', reason: 'failed', waiting: 1, alsoSkips: ['Billing page'] } };
  const before = issued.length;
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, '**“Billing data” failed**\n1 run after it is waiting.\nSkip also leaves out: Billing page.\nChoose in worca: Retry, Skip or Cancel the rest.');
  assert.deepEqual(p.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
  assert.equal(p.state, 'proposed');
  assert.equal(issued.length, before, 'no action is issued: nothing is answered from the channel');
  const last = renderCardPost({ ...block, card: { ...block.card, reason: 'stopped', waiting: 0, alsoSkips: [] } }, { issue, links });
  assert.equal(last.text, '**“Billing data” was stopped**\nIt was the last run.\nChoose in worca: Retry, Skip or Cancel the rest.');
  const noLink = renderCardPost(block, { issue, links: { thread: null } });
  assert.deepEqual(noLink.controls, []);
  const applied = renderCardPost({ ...block, state: 'applied', card: { ...block.card, result: { verb: 'skip', at: 'x' } } }, { issue, links });
  assert.equal(applied.text, 'Skipped: Billing data');
  assert.deepEqual(applied.controls, [{ kind: 'link', label: 'Open in worca', url: links.thread }]);
});

test('renderCardPost: a growth stop (C15) says its sentence and Plan again, Build anyway only for open plans; a planning run\'s stop offers no Skip', () => {
  const sentence = '“Plan: Team accounts” has 4 plans. 1 still have open points: Invites. Build anyway, or plan again.';
  const block = { id: 'card_0000005f', kind: 'card', state: 'proposed', card: { type: 'sequence-stop', sequenceId: 'seq_0123456789ab', position: 1,
    title: 'Plan: Team accounts', reason: 'open-plans', waiting: 0, alsoSkips: [], text: sentence, grow: true } };
  const p = renderCardPost(block, { issue, links });
  assert.equal(p.text, `**${sentence}**\nChoose in worca: Build anyway, Plan again or Cancel the rest.`);
  assert.ok(!p.text.includes('It was the last run.'));
  const none = renderCardPost({ ...block, card: { ...block.card, reason: 'no-plans', text: '“Plan: Team accounts” wrote no plans: Run c0000001 left no plan index (plans.json).' } }, { issue, links });
  assert.equal(none.text, '**“Plan: Team accounts” wrote no plans: Run c0000001 left no plan index (plans.json).**\nChoose in worca: Plan again or Cancel the rest.');
  assert.equal(renderCardPost({ ...block, state: 'applied', card: { ...block.card, result: { verb: 'retry', at: 'x' } } }, { issue, links }).text,
    'Planning again: Plan: Team accounts');
  assert.equal(renderCardPost({ ...block, state: 'applied', card: { ...block.card, result: { verb: 'build', at: 'x' } } }, { issue, links }).text,
    'Building anyway: Plan: Team accounts');
  const planning = renderCardPost({ ...block, card: { type: 'sequence-stop', sequenceId: 'seq_0123456789ab', position: 1, title: 'Plan: Team accounts',
    reason: 'failed', waiting: 0, alsoSkips: [], planning: true } }, { issue, links });
  assert.equal(planning.text, '**“Plan: Team accounts” failed**\nChoose in worca: Retry or Cancel the rest.');
  // Told while the build workflow could not take the plans (noRetry): Cancel the rest only.
  const refused = renderCardPost({ ...block, card: { ...block.card, reason: 'refused', text: 'The workflow "wf_build" no longer exists. Pick another one.', noRetry: true } }, { issue, links });
  assert.equal(refused.text, '**The workflow "wf_build" no longer exists. Pick another one.**\nChoose in worca: Cancel the rest.');
  const plannedNo = renderCardPost({ ...block, card: { type: 'sequence-stop', sequenceId: 'seq_0123456789ab', position: 1, title: 'Plan: Team accounts',
    reason: 'failed', waiting: 0, alsoSkips: [], planning: true, noRetry: true } }, { issue, links });
  assert.equal(plannedNo.text, '**“Plan: Team accounts” failed**\nChoose in worca: Cancel the rest.');
  for (const x of [p, none, planning]) assert.equal(isValidMessage({ title: null, severity: 'info', body: [{ kind: 'markdown', value: x.text }], controls: x.controls }), true);
});
