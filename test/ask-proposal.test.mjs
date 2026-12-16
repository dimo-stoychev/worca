// P1/T11: server-side validation of propose_run (ask-worca-design.md §9.2) —
// exactly one target, real ids, guardrails default normal / permissive refused,
// syntactic branch checks, error strings matching POST /api/run where one exists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { ASK_LIMITS } from '../src/core/ask/limits.mjs';
import { createProposalValidator, isSyntacticRef, PROPOSAL_ERRORS, pickCardAttachments, cardEngineRefusal, cardGuardrails } from '../src/core/ask/proposal.mjs';
import { readRunPlan, RunPlanError } from '../src/core/run-plan.mjs';
import { RUN_PLAN_ERRORS } from '../src/shared/plan-input.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const dirA = tmpDir('worca-ask-prop-a-');
const dirB = tmpDir('worca-ask-prop-b-');
const existing = new Set([dirA, dirB, '/p/demo', '/p/notes']);
const folders = new Set(['/p/notes']);
const gitRepos = new Set([dirA, dirB]);
const deps = {
  listProjects: async () => [
    { key: 'demo-00000001', name: 'Demo', path: '/p/demo', exists: true },
    { key: 'gone-00000002', name: 'Gone', path: '/p/gone', exists: false },
  ],
  readWorkspace: async (id) => (id === 'wks-team-0000abcd'
    ? { id, name: 'Team', description: '', projectPaths: [dirB, dirA], projectKeys: ['zeta-00000002', 'alpha-00000001'], exists: [true, true] }
    : id === 'wks-broken-0000abcd'
      ? { id, name: 'Broken', description: '', projectPaths: ['/p/missing'], projectKeys: ['missing-00000003'], exists: [false] }
      : id === 'wks-nogit-0000abcd'
        ? { id, name: 'NoGit', description: '', projectPaths: ['/p/demo'], projectKeys: ['demo-00000001'], exists: [true] }
        : id === 'wks-mixed-0000abcd'
          ? { id, name: 'Mixed', description: '', projectPaths: [dirA, '/p/notes'], projectKeys: ['alpha-00000001', 'notes-00000004'], exists: [true, true] }
          : null),
  readWorkflow: async (id) => (id === 'wf_default' ? { id, name: 'Default' } : id === 'wf_review' ? { id, name: 'Review only' }
    : id === 'wf_memory_defrag' ? { id: 'wf_memory_defrag', name: 'Memory defragment', version: 2, domain: 'shared', nodes: [], wires: [] } : null),
  // The runnable gate rides the same seam: derive it from the fake reader so the
  // two can never disagree about which ids exist.
  assertRunnableWorkflow: async (id) => {
    const wf = await deps.readWorkflow(id);
    if (!wf) throw Object.assign(new Error(`unknown workflowId "${id}"`), { code: 'NOT_FOUND' });
    return wf;
  },
  readGuardrailSet: async (id) => (['permissive', 'normal', 'secure', 'custom1'].includes(id) ? { id } : null),
  isGitRepo: (p) => gitRepos.has(p),
  pathExists: (p) => existing.has(p),
  memberWorkMode: (p) => (folders.has(p) ? 'folder' : 'git'),
};
const { validateProposal } = createProposalValidator(deps);
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r)); return r.card; };
const errs = (r) => { assert.equal(r.ok, false); return r.errors; };

test('target: exactly one of projectKey / workspaceId', async () => {
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', workspaceId: 'wks-team-0000abcd', brief: 'x' })), [PROPOSAL_ERRORS.bothTargets]);
  assert.deepEqual(errs(await validateProposal({ brief: 'x' })), [PROPOSAL_ERRORS.noTarget]);
  assert.deepEqual(errs(await validateProposal(null)), ['workspaceId or projectKey is required']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'nope-00000009', brief: 'x' })), ['unknown projectKey "nope-00000009"']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'gone-00000002', brief: 'x' })), ['project path is missing: /p/gone']);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'not-a-key', brief: 'x' })), ['workspace not found']);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-ghost-0000abcd', brief: 'x' })), ['workspace not found']);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-broken-0000abcd', brief: 'x' })), ['workspace member path is missing']);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-nogit-0000abcd', brief: 'x' })), ['workspace member is not a git repository: /p/demo']);
});

test('happy cards: project (every key, defaults, unique feature branch) and workspace (members sorted, overrides kept)', async () => {
  await checkRows([
    { name: 'happy project card: every key present, defaults applied, feature branch unique per card', run: async () => {
      const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: '  Add a README badge\nsecond line  ' }, { cardId: 'card_3f2a9c01' }));
      assert.deepEqual(Object.keys(card).sort(), ['attachments', 'brief', 'featureBranch', 'guardrailsId', 'members', 'memoryScope', 'note', 'projectDir', 'projectKey', 'projectName',
        'sourceBranch', 'sourceBranchByKey', 'target', 'title', 'workflowId', 'workflowName', 'workspaceId', 'workspaceName']);
      assert.equal(card.target, 'project');
      assert.equal(card.projectKey, 'demo-00000001');
      assert.equal(card.projectName, 'Demo');
      assert.equal(card.projectDir, '/p/demo');
      assert.equal(card.workspaceId, null);
      assert.equal(card.members, null);
      assert.equal(card.workflowId, 'wf_default');
      assert.equal(card.workflowName, 'Default');
      assert.equal(card.guardrailsId, 'normal', 'D3: default Normal');
      assert.equal(card.brief, 'Add a README badge\nsecond line', 'trimmed, inner newlines kept');
      assert.equal(card.title, 'Add a README badge', 'first line of the brief');
      assert.equal(card.sourceBranch, null);
      assert.equal(card.sourceBranchByKey, null);
      assert.match(card.featureBranch, /^worca-cc\/.+-3f2a9c01$/, 'suggestBranchName with the card hex as the id');
      const noId = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'Add a README badge' }));
      assert.match(noId.featureBranch, /^worca-cc\/.+-run$/, 'without a cardId: the -run form (the child copy)');
    } },
    { name: 'happy workspace card: members sorted by key (primary first), per-member overrides kept', run: async () => {
      const card = ok(await validateProposal({
        workspaceId: 'wks-team-0000abcd', workflowId: 'wf_review', guardrailsId: 'secure', brief: 'Cross-repo rename',
        title: '  "Rename: everything"  ', sourceBranch: 'main', featureBranch: 'Feature/Rename Stuff!!', sourceBranchByKey: { 'zeta-00000002': 'develop', 'alpha-00000001': '  ' },
      }, { cardId: 'card_00000001' }));
      assert.equal(card.target, 'workspace');
      assert.equal(card.workspaceId, 'wks-team-0000abcd');
      assert.equal(card.workspaceName, 'Team');
      assert.deepEqual(card.members, [
        { projectKey: 'alpha-00000001', projectName: basename(dirA), projectDir: dirA },
        { projectKey: 'zeta-00000002', projectName: basename(dirB), projectDir: dirB },
      ]);
      assert.equal(card.projectKey, null);
      assert.equal(card.workflowName, 'Review only');
      assert.equal(card.guardrailsId, 'secure');
      assert.equal(card.title, 'Rename: everything', 'sanitizeTitle strips quotes');
      assert.equal(card.sourceBranch, 'main');
      assert.equal(card.featureBranch, 'feature/rename-stuff', 'sanitizeBranchName');
      assert.deepEqual(card.sourceBranchByKey, { 'zeta-00000002': 'develop' }, 'blank overrides dropped');
    } },
  ]);
});

test('workflow, guardrails, brief, branches: errors accumulate in order', async () => {
  const r = await validateProposal({
    projectKey: 'demo-00000001', workflowId: 'wf_nope', guardrailsId: 'permissive', brief: '', sourceBranch: '-evil', sourceBranchByKey: { x: 'y' },
  });
  assert.deepEqual(errs(r), [
    'unknown workflowId "wf_nope"',
    'guardrailsId "permissive" is not allowed for proposed runs — use "normal" or a stricter set',
    'brief is required',
    'unknown or invalid sourceBranch: -evil',
    'sourceBranchByKey is only valid for a workspace',
  ]);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', guardrailsId: 42 })), ['guardrailsId must be a string']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', guardrailsId: 'ghost' })), ['unknown guardrailsId "ghost"']);
  assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', guardrailsId: 'custom1' })).guardrailsId, 'custom1');
  assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', guardrailsId: '' })).guardrailsId, 'normal');
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x'.repeat(ASK_LIMITS.briefMaxChars + 1) })), [`brief exceeds ${ASK_LIMITS.briefMaxChars} characters`]);
  assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x'.repeat(ASK_LIMITS.briefMaxChars) })).brief.length, ASK_LIMITS.briefMaxChars);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-team-0000abcd', brief: 'x', sourceBranchByKey: { 'nope-00000009': 'main', 'alpha-00000001': 'bad..ref' } })),
    ['sourceBranchByKey has an unknown project key: nope-00000009', 'unknown or invalid sourceBranch: bad..ref']);
  assert.equal(ok(await validateProposal({ workspaceId: 'wks-team-0000abcd', brief: 'x', sourceBranchByKey: 'junk' })).sourceBranchByKey, null, 'non-object ignored like the route');
});

test('tags (#718): normalised onto the card when given, no key when absent, refused when invalid', async () => {
  assert.deepEqual(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: ['Client: Acme'] })).tags, ['client:acme']);
  assert.equal(Object.hasOwn(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' })), 'tags'), false);
  assert.equal(Object.hasOwn(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: [] })), 'tags'), false);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: ['client:'] })), ['tags: "client:" needs a value after the colon']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: 'client:acme' })), ['tags: tags must be a list of strings']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: ['hello world'] })),
    ['tags: "hello world": a tag is key:value, for example client:acme']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', tags: ['client'] })),
    ['tags: "client": a tag is key:value, for example client:acme']);
});

test('isSyntacticRef: git ref-format rules, no shell-outs', () => {
  for (const good of ['main', 'feature/x-1', 'release-2.0', 'v1.2.3', 'user/sub/branch', 'a'.repeat(255)]) assert.ok(isSyntacticRef(good), good);
  for (const bad of ['', '-x', 'a b', 'a..b', 'a/', '/a', 'a//b', '.hidden', 'a/.b', 'x.lock', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', 'a@{1}', 'a.', 'a'.repeat(256), 42, null]) {
    assert.ok(!isSyntacticRef(bad), JSON.stringify(bad));
  }
});

test('workflow-specific rules: a graph template is accepted, memoryScope only with wf_memory_defrag (never a workspace), Workspace scan refused', async () => {
  await checkRows([
    // After the v2 break the graph IS the engine: a v2 template is the normal case,
    // so proposing one must produce NO error (only an unknown/archived id refuses).
    { name: 'propose_run ACCEPTS a graph template', run: async () => {
      const { validateProposal: v } = createProposalValidator({
        ...deps,
        readWorkflow: async (id) => (id === 'wf_g' ? { id, name: 'G', version: 2, nodes: [], wires: [] } : null),
        assertRunnableWorkflow: async (id) => (id === 'wf_g'
          ? { id, name: 'G', version: 2, nodes: [], wires: [] }
          : (() => { throw Object.assign(new Error(`unknown workflowId "${id}"`), { code: 'NOT_FOUND' }); })()),
      });
      const r = await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_g' });
      assert.equal(r.ok, true, `a graph template is runnable now: ${JSON.stringify(r)}`);
      assert.equal(r.card.workflowId, 'wf_g');
    } },
    { name: 'memoryScope: only with wf_memory_defrag, never on a workspace; the card carries it (null otherwise)', run: async () => {
      const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' }));
      assert.equal(card.memoryScope, null);
      assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', memoryScope: 'global' })), ['memoryScope is only valid with the Memory defragment workflow (wf_memory_defrag)']);
      assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_memory_defrag' })), ['the Memory defragment workflow needs memoryScope ("global" or "project")']);
      assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 'both' })), ['memoryScope must be "global" or "project"']);
      assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 42 })), ['memoryScope must be "global" or "project"']);
      assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-team-0000abcd', brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 'global' })), ['a memory defragment run targets one project, not a workspace']);
      // I2-#8: an unknown workflow id is ONE error — the scope check is skipped while `wf` is null,
      // or a typo of the defragment id would also claim "only valid with the Memory defragment workflow".
      assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_nope', memoryScope: 'global' })), ['unknown workflowId "wf_nope"']);
      const good = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 'project' }));
      assert.equal(good.memoryScope, 'project'); assert.equal(good.workflowId, 'wf_memory_defrag');
    } },
    { name: 'the Workspace scan workflow is refused: it starts only from Workspaces (D2)', run: async () => {
      const { validateProposal: v } = createProposalValidator({
        ...deps,
        assertRunnableWorkflow: async (id) => (id === 'wf_workspace_scan'
          ? { id, name: 'Workspace scan', version: 2, domain: 'shared', nodes: [], wires: [] }
          : deps.assertRunnableWorkflow(id)),
      });
      assert.deepEqual(errs(await v({ workspaceId: 'wks-team-0000abcd', brief: 'x', workflowId: 'wf_workspace_scan' })), [PROPOSAL_ERRORS.scanWorkflow]);
      assert.deepEqual(errs(await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_workspace_scan' })), [PROPOSAL_ERRORS.scanWorkflow]);
    } },
  ]);
});

const ROWS = [
  { id: 'att_00000001', threadId: 'ask_00000001', messageId: null, name: 'notes.md', bytes: 12, kind: 'text', mime: null, createdAt: 't' },
  { id: 'att_00000002', threadId: 'ask_00000001', messageId: null, name: 'shot.png', bytes: 3000, kind: 'image', mime: 'image/png', createdAt: 't' },
];

test('card attachments (known ids in model order, unknown/duplicate dropped) and note (flattened, clipped to 200)', async () => {
  await checkRows([
    { name: 'pickCardAttachments keeps known ids in the model\'s order, drops unknown/duplicate/non-string', run: () => {
      assert.deepEqual(pickCardAttachments(['att_00000002', 'att_ffffffff', 'att_00000001', 'att_00000002', 7], ROWS), [
        { id: 'att_00000002', name: 'shot.png', bytes: 3000, kind: 'image' },
        { id: 'att_00000001', name: 'notes.md', bytes: 12, kind: 'text' },
      ]);
      assert.deepEqual(pickCardAttachments(undefined, ROWS), []);
      assert.deepEqual(pickCardAttachments(['att_00000001'], null), []);
    } },
    { name: 'card carries note (flattened, clipped to 200) and attachments; both default empty', run: async () => {
      const bare = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' }));
      assert.equal(bare.note, null);
      assert.deepEqual(bare.attachments, []);
      const note = 'why this\u0001shape\n  ' + 'z'.repeat(300);
      const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', note, attachmentIds: ['att_00000001', 'nope'] }, { attachments: ROWS }));
      assert.equal(card.note.length, 200);
      assert.ok(card.note.startsWith('why this shape z'), 'control chars and line breaks become one space');
      assert.deepEqual(card.attachments, [{ id: 'att_00000001', name: 'notes.md', bytes: 12, kind: 'text' }]);
      assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', note: 42 })).note, null, 'a non-string note is ignored');
      assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', note: '   ' })).note, null, 'whitespace-only → null');
    } },
  ]);
});

// ── #527: the source branch is resolved against the remote (injected resolveSourceRef) ──
test('#527 sourceBranch: remote-only/behind/stale annotate, missing names the remote; never resolved for a failing card, a workspace, or without the reader', async () => {
  await checkRows([
    { name: '#527 sourceBranch: remote-only / behind / stale annotate the card; missing is an error naming the remote', run: async () => {
      const calls = [];
      const answers = {
        'feat/remote': { ok: true, ref: 'origin/feat/remote', local: false, remoteOnly: true, fetchedAt: null, stale: false },
        behind: { ok: true, ref: 'behind', local: true, remoteOnly: false, behind: 3, ahead: 0 },
        offline: { ok: false, kind: 'stale', fetchError: { kind: 'network', message: 'x' } },
        uptodate: { ok: true, ref: 'uptodate', local: true, remoteOnly: false, behind: 0, ahead: 0 },
        nowhere: { ok: false, kind: 'missing' },
      };
      const v = createProposalValidator({ ...deps,
        resolveSourceRef: async (dir, name, o) => { calls.push({ dir, name, o }); return answers[name]; },
        remoteName: (key) => (key === 'demo-00000001' ? 'upstream' : 'origin') }).validateProposal;
      const remote = ok(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'feat/remote' }));
      assert.deepEqual(calls[0], { dir: '/p/demo', name: 'feat/remote', o: { projectKey: 'demo-00000001' } });
      assert.equal(remote.sourceBranch, 'feat/remote', 'the bare name stays the source (POST /api/run accepts it)');
      assert.deepEqual(remote.sourceRef, { ref: 'origin/feat/remote', remoteOnly: true, behind: 0 });
      assert.deepEqual(ok(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'behind' })).sourceRef, { ref: 'behind', remoteOnly: false, behind: 3 });
      assert.deepEqual(ok(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'offline' })).sourceRef,
        { ref: 'offline', remoteOnly: false, behind: 0, stale: true }, 'offline: never reject what may exist');
      assert.equal('sourceRef' in ok(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'uptodate' })), false);
      assert.deepEqual(errs(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'nowhere' })), [PROPOSAL_ERRORS.missingSource('nowhere', 'upstream')]);
      assert.equal(PROPOSAL_ERRORS.missingSource('nowhere', 'upstream'), 'sourceBranch "nowhere" exists neither locally nor on upstream');
    } },
    { name: '#527 sourceBranch: never resolved for a failing card, a workspace, or without the reader', run: async () => {
      let n = 0;
      const v = createProposalValidator({ ...deps, resolveSourceRef: async () => { n += 1; return { ok: false, kind: 'missing' }; } }).validateProposal;
      errs(await v({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'feat', guardrailsId: 'permissive' }));
      ok(await v({ workspaceId: 'wks-team-0000abcd', brief: 'x', sourceBranch: 'feat' }));
      assert.equal(n, 0);
      // The default is null: a fake-dir card is not resolved against git.
      assert.equal('sourceRef' in ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'main' })), false);
    } },
  ]);
});

// Engines: a card names one only when the proposal did; omitted, /api/run starts the user's default.
test('engine: omitted keeps the card shape, a known engine rides the card, an unknown one is refused', async () => {
  assert.equal('engine' in ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' })), false);
  assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', engine: 'Codex ' })).engine, 'codex');
  assert.equal(ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', engine: 'claude' })).engine, 'claude');
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', engine: 'gpt' })), [PROPOSAL_ERRORS.unknownEngine('gpt')]);
  assert.match(PROPOSAL_ERRORS.unknownEngine('gpt'), /one of claude, codex, copilot, cursor, gemini, goose, opencode, qwen/);
});

test('the same featureBranch and sourceBranch without sameAsSource is an error that names the flag', async () => {
  const r = await validateProposal({ projectKey: 'demo-00000001', brief: 'x', sourceBranch: 'main', featureBranch: 'main' }, { cardId: 'card_3f2a9c01' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /sameAsSource/.test(e)), JSON.stringify(r.errors));
});

test('sameAsSource: a card carries it only when true; a non-boolean is an error', async () => {
  const on = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', sameAsSource: true }, { cardId: 'card_3f2a9c01' }));
  assert.equal(on.sameAsSource, true);
  const off = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' }, { cardId: 'card_3f2a9c01' }));
  assert.equal('sameAsSource' in off, false, 'the pinned key set is unchanged');
  const bad = await validateProposal({ projectKey: 'demo-00000001', brief: 'x', sameAsSource: 'yes' }, { cardId: 'card_3f2a9c01' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /sameAsSource/.test(e)));
});

// Plan 08, 08-4: the old Shaper left the chat. A model that still sends `shape` or `assess` gets a plain card.
test('a propose_run input carrying shape and assess gives a card with no shape and no nudge key', async () => {
  let asked = 0;
  const v = createProposalValidator({ ...deps, estimate: async () => { asked += 1; return null; }, hasHouseBrief: async () => { asked += 1; return true; } }).validateProposal;
  const base = { projectKey: 'demo-00000001', brief: 'x' };
  const large = { size: 'large', openDecisions: ['a', 'b', 'c'], perspectives: ['product', 'ux'] };
  await checkRows([
    { name: 'shape and assess: a plain run card on wf_default', run: async () => {
      const card = ok(await v({ ...base, shape: { perspectives: ['product', 'ux'], slices: 'auto' }, assess: large }));
      assert.equal(card.workflowId, 'wf_default');
      assert.equal('shape' in card, false);
      assert.equal('nudge' in card, false);
    } },
    { name: 'what the Shaper refused is a plain card now: a schedule, a bad slices, no project', run: async () => {
      assert.equal('shape' in ok(await v({ ...base, shape: {}, when: '+90m' })), false);
      assert.equal('shape' in ok(await v({ ...base, shape: { slices: 'yes' } })), false);
      const none = ok(await v({ noProject: true, brief: 'x', shape: { slices: 'auto' }, assess: large }));
      assert.deepEqual([none.target, none.workflowId, 'shape' in none, 'nudge' in none], ['none', 'wf_default', false, false]);
    } },
    { name: 'no estimate and no house brief is asked', run: async () => {
      ok(await v({ ...base, assess: large }));
      assert.equal(asked, 0);
    } },
    { name: 'the pinned key set is the same with shape / assess', run: async () => {
      const card = ok(await v({ ...base, shape: {}, assess: large }));
      assert.deepEqual(Object.keys(card).sort(), ['attachments', 'brief', 'featureBranch', 'guardrailsId', 'members', 'memoryScope', 'note', 'projectDir', 'projectKey', 'projectName',
        'sourceBranch', 'sourceBranchByKey', 'target', 'title', 'workflowId', 'workflowName', 'workspaceId', 'workspaceName']);
    } },
  ]);
});

test('P3 noProject: a card with no project keeps the pinned key set; its refusals', async () => {
  const card = ok(await validateProposal({ noProject: true, brief: 'A deck on Q3 hiring' }, { cardId: 'card_3f2a9c01' }));
  assert.deepEqual(Object.keys(card).sort(), ['attachments', 'brief', 'featureBranch', 'guardrailsId', 'members', 'memoryScope', 'note', 'projectDir', 'projectKey', 'projectName',
    'sourceBranch', 'sourceBranchByKey', 'target', 'title', 'workflowId', 'workflowName', 'workspaceId', 'workspaceName']);
  assert.equal(card.target, 'none');
  assert.deepEqual([card.projectKey, card.projectDir, card.featureBranch, card.sourceBranch], [null, null, null, null]);
  assert.deepEqual([card.projectName, card.workspaceId, card.workspaceName, card.members, card.sourceBranchByKey], [null, null, null, null, null]);
  assert.equal(card.workflowId, 'wf_default');
  const ignored = ok(await validateProposal({ noProject: true, brief: 'x', sourceBranch: 'main', featureBranch: 'feat/x', sameAsSource: true }));
  assert.deepEqual([ignored.sourceBranch, ignored.featureBranch, 'sameAsSource' in ignored], [null, null, false], 'branch fields are ignored, as POST /api/run does');
  assert.deepEqual(errs(await validateProposal({ noProject: true, projectKey: 'demo-00000001', brief: 'x' })), ['provide one of projectKey, workspaceId or noProject']);
  assert.deepEqual(errs(await validateProposal({ noProject: true, workspaceId: 'wks-team-0000abcd', brief: 'x' })), ['provide one of projectKey, workspaceId or noProject']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', workspaceId: 'wks-team-0000abcd', brief: 'x' })), [PROPOSAL_ERRORS.bothTargets], 'key + workspace keeps its text');
  assert.deepEqual(errs(await validateProposal({ noProject: 'yes', brief: 'x' })), ['noProject must be true']);
  assert.deepEqual(errs(await validateProposal({ noProject: false, brief: 'x' })), [PROPOSAL_ERRORS.noTarget], 'false is "not given"');
  for (const extra of [{ when: 'tomorrow 02:00' }, { every: 'day 03:30' }, { after: 'abcd1234' }, { after: 'abcd1234', sourceFromPrevious: true }]) {
    assert.ok(errs(await validateProposal({ noProject: true, brief: 'x', ...extra })).includes('a run without a project cannot be scheduled yet'), JSON.stringify(extra));
  }
  assert.ok(errs(await validateProposal({ noProject: true, brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 'project' })).includes('memoryScope needs a project'));
  assert.equal(ok(await validateProposal({ noProject: true, brief: 'x', workflowId: 'wf_memory_defrag', memoryScope: 'global' })).memoryScope, 'global', 'U13: Memory defragment runs on global memory with no project');
});

test('workspace target: a Folder member is accepted (not a git repo), named folder on the card; a source branch for it is refused', async () => {
  const card = ok(await validateProposal({ workspaceId: 'wks-mixed-0000abcd', brief: 'x' }));
  assert.deepEqual(card.members.map((m) => [m.projectKey, m.workMode ?? null]), [['alpha-00000001', null], ['notes-00000004', 'folder']]);
  assert.deepEqual(errs(await validateProposal({ workspaceId: 'wks-mixed-0000abcd', brief: 'x', sourceBranchByKey: { 'notes-00000004': 'main' } })),
    ['sourceBranchByKey: notes-00000004 is a Folder project and has no branches']);
});

test('workspace target with git missing: a Git member runs on a copy — its sourceBranchByKey entry is ignored, never called "a Folder project"', async (t) => {
  const { withNoGit } = await import('./helpers/git-off.mjs');
  withNoGit(t);
  const { validateProposal: v } = createProposalValidator({ ...deps, memberWorkMode: () => 'folder' });   // git missing: every member is a copy (U3)
  const card = ok(await v({ workspaceId: 'wks-mixed-0000abcd', brief: 'x', sourceBranchByKey: { 'alpha-00000001': 'main' } }));
  assert.equal(card.sourceBranchByKey, null);
});

test('smart naming on: a derived branch uses the pattern and the card hex, and is marked; a given branch is not', async () => {
  const prev = process.env.WORCA_FLAGS;
  process.env.WORCA_FLAGS = 'smartRunNaming';
  try {
    const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'Add a README badge' }, { cardId: 'card_3f2a9c01' }));
    assert.equal(card.featureBranch, 'feat/add-a-readme-badge');
    assert.equal(card.featureBranchDerived, true);
    const given = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'Add a README badge', featureBranch: 'fix/typed' }, { cardId: 'card_3f2a9c01' }));
    assert.equal(given.featureBranch, 'fix/typed');
    assert.equal('featureBranchDerived' in given, false);
  } finally { if (prev === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prev; }
});

test('smart naming off: the card carries no marker and keeps today\'s name', async () => {
  const prev = process.env.WORCA_FLAGS;
  process.env.WORCA_FLAGS = '-smartRunNaming';
  try {
    const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'Add a README badge' }, { cardId: 'card_3f2a9c01' }));
    assert.match(card.featureBranch, /^worca-cc\/.+-3f2a9c01$/);
    assert.equal('featureBranchDerived' in card, false);
  } finally { if (prev === undefined) delete process.env.WORCA_FLAGS; else process.env.WORCA_FLAGS = prev; }
});

test('propose_run pr: validated into errors, carried on the card; an old slices key is dropped (08-8b), and no-project runs carry none', async () => {
  const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', pr: { open: 'draft', slices: 'one' } }));
  assert.deepEqual(card.pr, { open: 'draft' });
  assert.equal('pr' in ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x' })), false, 'a card without it keeps its shape');
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', pr: { open: 'always' } })), ['pr.open must be one of none | draft | ready']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', pr: 'draft' })), ['pr must be an object like { "open": "draft" }']);
  assert.deepEqual(errs(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', pr: { nope: 1 } })), ['pr: unknown key "nope"']);
  assert.deepEqual(ok(await validateProposal({ workspaceId: 'wks-team-0000abcd', brief: 'x', pr: { open: 'ready', slices: 'one' } })).pr, { open: 'ready' });
  assert.equal('pr' in ok(await validateProposal({ workspaceId: 'wks-team-0000abcd', brief: 'x', pr: { slices: 'one' } })), false);
  assert.equal('pr' in ok(await validateProposal({ noProject: true, brief: 'x', pr: { open: 'draft' } })), false);
});

test('cardEngineRefusal: a card start moved to Normal on a non-Claude engine is refused unless unguarded is allowed', () => {
  const note = 'Guardrails: Normal, not Permissive';
  assert.deepEqual(cardEngineRefusal(note, { engine: 'codex' }), { code: 'GUARDRAILS_CARD_ENGINE',
    error: 'this run would start on the Normal guardrail set, which codex cannot enforce — start it from New run and pick a guardrail set' });
  assert.equal(cardEngineRefusal(null, { engine: 'codex' }), null);
  assert.equal(cardEngineRefusal(note, {}), null);
  assert.equal(cardEngineRefusal(note, { engine: 'codex', allowUnguardedEngine: true }), null);
});

test('cardGuardrails: a pick is trimmed, blank falls back; an unpicked Permissive on a card start moves to Normal with a note', () => {
  const perm = () => 'permissive';
  assert.deepEqual(cardGuardrails({ guardrailsId: ' strict ', fallback: perm }), { guardrailsId: 'strict', guardrailsNote: null });
  assert.deepEqual(cardGuardrails({ guardrailsId: '  ', fallback: perm }), { guardrailsId: 'permissive', guardrailsNote: null });
  const moved = cardGuardrails({ cardStart: true, guardrailsId: 'permissive', fallback: perm });
  assert.equal(moved.guardrailsId, 'normal');
  assert.match(moved.guardrailsNote, /the run it changes is on Permissive/);
  assert.equal(cardGuardrails({ askLink: {}, guardrailsId: 'permissive', fallback: perm }).guardrailsNote, null);
});

// Chat runs: source branch — `require` refuses a proposal with no branch, through the injected sourceBranchNeeds dep.
test('require: a proposal with no source branch is refused and tells the assistant to ask; named branches, Folder and sourceFromPrevious pass', async () => {
  const calls = [];
  /** members/keys in `require`, the rest `current`; Folder members are never git targets (the real gate's rule). */
  const needsFor = (requireKeys) => async (target, branches) => {
    calls.push({ target: target.target, branches });
    if (branches.sourceBranch) return [];
    const list = target.target === 'project' ? [{ key: target.projectKey, name: target.projectName }]
      : target.members.filter((m) => m.workMode !== 'folder').map((m) => ({ key: m.projectKey, name: m.projectName }));
    return list.filter((t) => requireKeys.includes(t.key) && !(branches.sourceBranchByKey || {})[t.key]).map((t) => ({ ...t, mode: 'require', source: 'user' }));
  };
  const v = (requireKeys, extra = {}) => createProposalValidator({ ...deps, sourceBranchNeeds: needsFor(requireKeys), ...extra }).validateProposal;
  const P = { projectKey: 'demo-00000001', brief: 'x' };
  await checkRows([
    { name: 'project under require, no branch → refused with the ask sentence', run: async () => {
      const e = errs(await v(['demo-00000001'])(P));
      assert.deepEqual(e, [PROPOSAL_ERRORS.sourceRequired('Demo')]);
      assert.match(e[0], /Ask the user in the chat which branch/);
    } },
    { name: 'the dep receives the proposal\'s own branches', run: async () => {
      calls.length = 0;
      ok(await v(['demo-00000001'])({ ...P, sourceBranch: 'dev' }));
      assert.deepEqual(calls, [{ target: 'project', branches: { sourceBranch: 'dev', sourceBranchByKey: null } }]);
    } },
    { name: 'ask / current (no require entry) → ok', run: async () => { ok(await v([])(P)); } },
    { name: 'workspace: only the require member is named; card-wide or byKey covers it', run: async () => {
      const W = { workspaceId: 'wks-team-0000abcd', brief: 'x' };
      const name = basename(dirA);
      assert.deepEqual(errs(await v(['alpha-00000001'])(W)), [PROPOSAL_ERRORS.sourceRequiredMembers([name])]);
      ok(await v(['alpha-00000001'])({ ...W, sourceBranch: 'main' }));
      ok(await v(['alpha-00000001'])({ ...W, sourceBranchByKey: { 'alpha-00000001': 'main' } }));
    } },
    { name: 'a Folder member under require → ok', run: async () => {
      ok(await v(['notes-00000004'])({ workspaceId: 'wks-mixed-0000abcd', brief: 'x' }));
    } },
    { name: 'after + sourceFromPrevious → ok', run: async () => {
      const afterRef = (id) => (id === 'abcd1234' ? { kind: 'pipeline', id, title: 'Prev', status: 'running', pipelineId: id, projectKey: 'demo-00000001', workspaceId: null, scheduleId: null } : null);
      ok(await v(['demo-00000001'], { afterRef })({ ...P, after: 'abcd1234', sourceFromPrevious: true }));
    } },
    { name: 'a tracker task proposal is refused too', run: async () => {
      const SRC = [{ type: 'plugin', plugin: 'gh', sourceId: 'gh', displayName: 'GitHub', inputs: [], multiProfile: false, profiles: [] }];
      const tracker = v(['demo-00000001'], { listTaskSources: () => SRC });
      const r = await tracker({ projectKey: 'demo-00000001', source: { plugin: 'gh', sourceId: 'gh', taskId: '1' } }, { lookupTask: async () => ({ title: 'T', url: 'https://x/1' }) });
      assert.ok(errs(r).includes(PROPOSAL_ERRORS.sourceRequired('Demo')), JSON.stringify(r));
    } },
    { name: 'no dep → ok (R-arch-8)', run: async () => { ok(await validateProposal(P)); } },
  ]);
});

// 05-1 (C2): what the proposal itself set, and the person's one warning sentence about its model picks.
const NAMED_WF = { id: 'wf_review', name: 'Review only', version: 2, nodes: [
  { id: 'n_task', kind: 'task', config: {} }, { id: 'n_impl', kind: 'agent', key: 'implementer', config: {} },
  { id: 'n_rev', kind: 'agent', key: 'codeReviewer', config: {} }, { id: 'n_end', kind: 'end', config: {} }], wires: [] };
const NAMED_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', efforts: ['medium', 'high'], engine: 'claude', harnesses: ['claude'] },
  { id: 'claude-fable-5-1', label: 'Fable 5.1', efforts: ['medium', 'high'], engine: 'claude', harnesses: ['claude'] },
];
const SECURE_PRESET = { id: 'rp_cccccccccccc', name: 'Careful', scope: { kind: 'global', ref: null },
  setup: { workflowId: 'wf_review', guardrailsId: 'secure', engine: 'claude', tags: ['team:web'] } };
function namedValidator(over = {}) {
  return createProposalValidator({ ...deps,
    assertRunnableWorkflow: async (id) => (id === 'wf_review' ? NAMED_WF : deps.assertRunnableWorkflow(id)),
    listModels: async () => NAMED_MODELS, resolveEngine: () => 'claude', claudeAuth: async () => 'signed-in',
    routed: () => false, policyFields: () => ({}), costOf: () => null,
    readPreset: async (id) => (id === SECURE_PRESET.id ? SECURE_PRESET : null), ...over }).validateProposal;
}

test('named: in C2\'s order, after the preset\'s fill; absent when nothing is named', async () => {
  const v = namedValidator();
  const plain = ok(await v({ projectKey: 'demo-00000001', brief: 'x' }));
  assert.equal('named' in plain, false, 'a card that names nothing keeps its pinned key set');
  const all = ok(await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review', engine: 'claude', execEnv: 'local', guardrailsId: 'secure',
    nodes: { n_impl: { model: 'claude-opus-5-5' } }, pr: { open: 'draft' }, attachmentIds: ['att_1'], tags: ['kind:spike'] },
  { attachments: [{ id: 'att_1', name: 'a.txt', bytes: 3, kind: 'text' }] }));
  assert.deepEqual(all.named, ['engine', 'execEnv', 'guardrails', 'models', 'pr', 'attachments', 'tags']);
  // The preset's fill counts: its engine, guardrails and tags are named, then the preset itself.
  const viaPreset = ok(await v({ projectKey: 'demo-00000001', brief: 'x', presetId: SECURE_PRESET.id }));
  assert.deepEqual(viaPreset.named, ['engine', 'guardrails', 'tags', 'preset']);
  // A key that is given but drops off the card is not named: an unknown attachment, a pr with no open.
  const dropped = ok(await v({ projectKey: 'demo-00000001', brief: 'x', attachmentIds: ['att_gone'], pr: { slices: 'one' } }));
  assert.equal('named' in dropped, false, JSON.stringify(dropped.named));
});

test('guardrailsId given as normal is named; left out it is not, and the card still reads normal', async () => {
  const given = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', guardrailsId: 'normal' }));
  assert.deepEqual(given.named, ['guardrails']);
  assert.equal(given.guardrailsId, 'normal');
  for (const input of [{}, { guardrailsId: '' }, { guardrailsId: null }]) {
    const card = ok(await validateProposal({ projectKey: 'demo-00000001', brief: 'x', ...input }));
    assert.equal('named' in card, false, JSON.stringify(input));
    assert.equal(card.guardrailsId, 'normal');
  }
});

test('warning on a premium pick; none without picks', async () => {
  const v = namedValidator();
  assert.equal('warning' in ok(await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review' })), false);
  assert.equal('warning' in ok(await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review', nodes: { n_impl: { model: 'claude-opus-5-5' } } })), false,
    'a top-tier pick inside the policy says nothing');
  const premium = ok(await v({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review', nodes: { n_rev: { model: 'claude-fable-5-1' } } }));
  assert.equal(premium.warning, 'Code reviewer uses Fable 5.1: premium.');
  assert.equal(premium.warnings.length, 1, 'card.warnings stay as they are, for the model');
  const policy = namedValidator({ policyFields: () => ({ 'models.allowed': { value: ['claude-fable-5-1'], kind: 'soft' } }) });
  const off = ok(await policy({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review', nodes: { n_impl: { model: 'claude-opus-5-5' } } }));
  assert.equal(off.warning, "Implementer uses Claude Opus 5.5: outside your team's model policy.");
  const two = ok(await policy({ projectKey: 'demo-00000001', brief: 'x', workflowId: 'wf_review', nodes: { n_impl: { model: 'claude-opus-5-5' }, n_rev: { model: 'claude-fable-5-1' } } }));
  assert.equal(two.warning, "2 agents use models that are premium or outside your team's model policy.");
});

// 03-4 (plan 03 C9): `plan` on a proposal. The card carries `plan` only when given; a plan needs a workflow that takes
// one (Auto, or a Task step that seeds the plan store), and is read once to check it resolves and fits.
const PLAN_DIR = mkdtempSync(join(tmpdir(), 'worca-ask-prop-plan-'));
mkdirSync(join(PLAN_DIR, 'plans'));
writeFileSync(join(PLAN_DIR, 'plans', 'billing-page.md'), '# Billing page\n\nBuild the billing page. Then the invoices.\n');
existing.add(PLAN_DIR);
const BUILD_WF = { id: 'wf_build_plan', name: 'Build a plan', version: 2, domain: 'coding',
  nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }, { id: 'n_impl', kind: 'agent', key: 'implementer', config: {} }], wires: [] };
const AUTO_WF = { id: 'wf_auto', name: 'Auto', auto: true };
const RUN_READ = { text: '# Copy link button\n\nAdd the button.\n', name: 'p1t1-plan.md', bytes: 36, sha256: 'a'.repeat(64),
  from: 'run', run: '3f9a1c2e', path: 'p1t1-plan.md', files: [] };
function planValidator(over = {}) {
  const calls = [];
  const v = createProposalValidator({ ...deps,
    listProjects: async () => [...await deps.listProjects(), { key: 'plan-00000005', name: 'Planned', path: PLAN_DIR, exists: true }],
    assertRunnableWorkflow: async (id) => (id === BUILD_WF.id ? BUILD_WF : id === AUTO_WF.id ? AUTO_WF : deps.assertRunnableWorkflow(id)),
    readPlan: async (plan, target) => {
      calls.push({ plan, target });
      if (plan && plan.artifact) return { ...RUN_READ, files: (plan.files || []).map((name) => ({ name, path: `/runs/x/extras/${name}` })) };
      return readRunPlan(plan, target);
    },
    runTitleOf: (id) => (id === '3f9a1c2e' ? 'Plan the Copy link button' : null),
    ...over }).validateProposal;
  return { v, calls };
}

test('a card title the chat wrote, or cut from the brief, keeps at most five words; the branch name does not change', async () => {
  const P = { projectKey: 'demo-00000001' };
  const id = { cardId: 'card_3f2a9c01' };
  const written = ok(await validateProposal({ ...P, brief: 'b', title: 'Show a Conflict Banner When Offline Sync Fails' }, id));
  assert.equal(written.title, 'Show a Conflict Banner', 'a cut never ends on "When"');
  assert.equal(written.featureBranch, 'worca-cc/show-a-conflict-banner-when-offline-3f2a9c01', 'the branch still reads the whole title (six words, as before)');
  const fromBrief = ok(await validateProposal({ ...P, brief: 'Add a README badge for the test status\nsecond line' }, id));
  assert.equal(fromBrief.title, 'Add a README badge', 'a cut never ends on "for"');
  assert.equal(fromBrief.featureBranch, 'worca-cc/add-a-readme-badge-for-the-3f2a9c01');
  assert.equal(ok(await validateProposal({ ...P, brief: 'b', title: 'Rename everything' }, id)).title, 'Rename everything', 'a short title passes whole');
});

test('a plan\'s own title on a card is kept whole, however long', async () => {
  const { v } = planValidator();
  const text = ok(await v({ projectKey: 'demo-00000001', workflowId: 'wf_build_plan', plan: { text: '# Invites by email with a weekly reminder\n\nSend invites by email.\n' } }));
  assert.equal(text.title, 'Invites by email with a weekly reminder');
});

test('plan on a proposal: card.plan for each form, the brief may be empty, the title falls back to the plan\'s', async () => {
  const { v, calls } = planValidator();
  const run = ok(await v({ projectKey: 'demo-00000001', workflowId: 'wf_build_plan', brief: '', plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } }));
  assert.deepEqual(run.plan, { from: 'run', name: 'p1t1-plan.md', run: '3f9a1c2e', runTitle: 'Plan the Copy link button', path: 'p1t1-plan.md', files: [] });
  assert.equal(run.brief, '');
  assert.equal(run.title, 'Copy link button', 'D9: with no request the title is the plan\'s');
  assert.equal('named' in run, false, 'a plan is not one of the named settings');
  assert.deepEqual(calls[0].target, { projectDir: '/p/demo', projectKey: 'demo-00000001', workspaceId: null });
  const withFiles = ok(await v({ projectKey: 'demo-00000001', workflowId: 'wf_auto', brief: 'Keep the old icon',
    plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' }, files: ['team-accounts.fig'] } }));
  assert.deepEqual(withFiles.plan.files, ['team-accounts.fig']);
  assert.equal(withFiles.brief, 'Keep the old icon');
  assert.equal(withFiles.title, 'Keep the old icon', 'a request beside the plan names the run, as today');
  const noTitle = ok(await planValidator({ runTitleOf: () => null }).v({ projectKey: 'demo-00000001', workflowId: 'wf_build_plan', title: 'Mine',
    plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } }));
  assert.equal('runTitle' in noTitle.plan, false, 'no source title, no key');
  assert.equal(noTitle.title, 'Mine');
  const file = ok(await v({ projectKey: 'plan-00000005', workflowId: 'wf_build_plan', plan: { file: 'plans/billing-page.md' } }));
  assert.deepEqual(file.plan, { from: 'file', name: 'billing-page.md', path: 'plans/billing-page.md', files: [] });
  assert.equal(file.title, 'Billing page');
  assert.equal(file.brief, '');
  const text = ok(await v({ projectKey: 'demo-00000001', workflowId: 'wf_build_plan', plan: { text: '  # Invites\n\nSend invites by email. Then remind.\n' } }));
  assert.deepEqual(text.plan, { from: 'text', name: 'plan.md', files: [], first: 'Send invites by email.',
    text: '# Invites\n\nSend invites by email. Then remind.' });
  assert.equal(text.title, 'Invites');
  const plain = ok(await v({ projectKey: 'demo-00000001', brief: 'x' }));
  assert.equal('plan' in plain, false, 'a card with no plan keeps its pinned key set');
  assert.deepEqual(errs(await v({ projectKey: 'demo-00000001', brief: '' })), [PROPOSAL_ERRORS.briefRequired], 'no plan: the brief is still required');
});

test('plan refusals on a proposal', async () => {
  const E = RUN_PLAN_ERRORS;
  const { v, calls } = planValidator();
  const P = { projectKey: 'demo-00000001', workflowId: 'wf_build_plan', brief: '' };
  assert.deepEqual(errs(await v({ ...P, workflowId: 'wf_default', plan: { text: 'x' } })), [E.workflowPlans('Default')]);
  assert.deepEqual(errs(await v({ ...P, plan: { text: 'x'.repeat(32001) } })), [E.cardText]);
  ok(await v({ ...P, plan: { text: 'x'.repeat(32000) } }));
  assert.deepEqual(errs(await v({ ...P, plan: { text: 'x' }, every: 'day 03:30' })), [E.repeat]);
  assert.deepEqual(errs(await v({ ...P, plan: { nope: 1 } })), [E.shape]);
  assert.deepEqual(errs(await v({ ...P, plan: '' })), [E.shape], 'only null or a missing key is no plan');
  assert.deepEqual(errs(await v({ ...P, plan: { text: 'x', files: ['a.fig'] } })), [E.filesShape]);
  assert.deepEqual(errs(await v({ projectKey: 'plan-00000005', workflowId: 'wf_build_plan', plan: { file: 'plans/missing.md' } })),
    [E.fileNotThere('plans/missing.md')], 'the reader\'s own text');
  assert.deepEqual(errs(await v({ ...P, plan: { text: '   ' } })), [E.empty]);
  assert.deepEqual(errs(await planValidator({ readPlan: async () => { throw new RunPlanError('archived', E.archived('3f9a1c2e')); } })
    .v({ ...P, plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } })), [E.archived('3f9a1c2e')]);
  // Δ2: a tracker task is its own task, so nothing is read for a proposal that will be refused.
  const SRC = [{ type: 'plugin', plugin: 'gh', sourceId: 'gh', displayName: 'GitHub', inputs: [], multiProfile: false, profiles: [] }];
  const tracker = planValidator({ listTaskSources: () => SRC });
  assert.deepEqual(errs(await tracker.v({ ...P, source: { plugin: 'gh', sourceId: 'gh', taskId: '1' }, plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } },
    { lookupTask: async () => ({ title: 'T', url: 'https://x/1' }) })), [E.tracker]);
  assert.equal(tracker.calls.length, 0, 'no file is read for a proposal with a tracker task');
  calls.length = 0;
  await v({ ...P, workflowId: 'wf_default', plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } } });
  assert.equal(calls.length, 0, 'nor for one whose workflow writes its own plan');
});

// Chat runs: source branch — `fixed` refuses a branchless proposal when the stored branch is gone, through fixedSourceProblems.
test('fixed: a missing stored branch refuses the proposal; named branches, sourceFromPrevious, a clean dep and a throwing dep pass', async () => {
  const calls = [];
  const problem = (key) => async (target, branches) => {
    calls.push({ target: target.target, branches });
    if (branches.sourceBranch || key === null) return [];
    return [PROPOSAL_ERRORS.fixedMissing(target.projectName, 'release/x')];
  };
  const v = (fixedSourceProblems, extra = {}) => createProposalValidator({ ...deps, fixedSourceProblems, ...extra }).validateProposal;
  const P = { projectKey: 'demo-00000001', brief: 'x' };
  await checkRows([
    { name: 'refused with the assistant text naming the branch and the setting', run: async () => {
      const e = errs(await v(problem('demo'))(P));
      assert.deepEqual(e, [PROPOSAL_ERRORS.fixedMissing('Demo', 'release/x')]);
      assert.match(e[0], /"release\/x" of "Demo" no longer exists/);
      assert.match(e[0], /propose again with sourceBranch/);
    } },
    { name: 'the dep receives the proposal\'s own branches; a named branch passes', run: async () => {
      calls.length = 0;
      ok(await v(problem('demo'))({ ...P, sourceBranch: 'dev' }));
      assert.deepEqual(calls, [{ target: 'project', branches: { sourceBranch: 'dev', sourceBranchByKey: null } }]);
    } },
    { name: 'sourceFromPrevious skips require and fixed', run: async () => {
      const afterRef = (id) => (id === 'abcd1234' ? { kind: 'pipeline', id, title: 'Prev', status: 'running', pipelineId: id, projectKey: 'demo-00000001', workspaceId: null, scheduleId: null } : null);
      ok(await v(problem('demo'), { afterRef, sourceBranchNeeds: async () => [{ key: 'demo-00000001', name: 'Demo' }] })({ ...P, after: 'abcd1234', sourceFromPrevious: true }));
    } },
    { name: 'no problem, a throwing dep and no dep → ok', run: async () => {
      ok(await v(problem(null))(P));
      ok(await v(async () => { throw new Error('boom'); })(P));
      ok(await validateProposal(P));
    } },
    { name: 'decide: a branchless proposal is accepted (no dep refuses it)', run: async () => { ok(await v(async () => [])(P)); } },
  ]);
});

test('chat flow C3: confirm is one line of at most 120 characters, read and refused here; it never reaches the card', async () => {
  const BAD = 'confirm is one line of at most 120 characters.';
  assert.equal(PROPOSAL_ERRORS.confirm, BAD);
  const base = { projectKey: 'demo-00000001', brief: 'Drop the old tables' };
  const good = ok(await validateProposal({ ...base, confirm: 'x'.repeat(120) }, { cardId: 'card_3f2a9c01' }));
  const plain = ok(await validateProposal(base, { cardId: 'card_3f2a9c01' }));
  assert.deepEqual(good, plain, 'confirm is input only: the card is the same');
  assert.ok(!Object.hasOwn(good, 'confirm'));
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: 'x'.repeat(121) })), [BAD]);
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: 'two\nlines' })), [BAD]);
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: 'cr\rhere' })), [BAD]);
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: 42 })), [BAD]);
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: '   ' })), [BAD], 'blank is no reason');
  for (const absent of [undefined, null, '']) ok(await validateProposal({ ...base, confirm: absent }));
  // It accumulates with the other refusals, as every check here does.
  assert.deepEqual(errs(await validateProposal({ ...base, confirm: 'x'.repeat(121), guardrailsId: 'ghost' })), [BAD, 'unknown guardrailsId "ghost"']);
});

// Chat flow C13: the size the chat counts, and the gate that sends a large task to plans first. The `planning` dep says
// which workflows write plans and whether plans first is possible here; without it (a validator built by a test) the
// gate is off.
test('chat flow C13: a proposal\'s size, checked; the large-task gate and every way past it', async () => {
  const LARGE = { parts: 4, areas: 5, unknowns: 'some', risk: 'high' };
  const SENTENCE = 'This counts as a large task (4 parts, 5 areas, some open decisions, high risk). Plan it first: call propose_run_sequence with plansFirst. Pass size.person "run" only if the person said to just run it.';
  const PLANNING_WF = { id: 'wf_planning', name: 'Plans only', nodes: [] };
  const asked = [];
  const planning = (possible = true) => ({
    leaves: (tpl) => { asked.push(tpl && tpl.id); return !!tpl && tpl.id === PLANNING_WF.id; },
    possible: async () => possible,
  });
  const gated = (possible = true, over = {}) => planValidator({
    planning: planning(possible),
    listProjects: async () => [...await deps.listProjects(), { key: 'notes-00000004', name: 'Notes', path: '/p/notes', exists: true, vcs: 'none' }],
    assertRunnableWorkflow: async (id) => (id === PLANNING_WF.id ? PLANNING_WF : id === 'wf_build_plan' ? { id, name: 'Build a plan', nodes: [{ id: 'n_task', kind: 'task', config: { planStoreSeed: true } }] } : deps.assertRunnableWorkflow(id)),
    ...over }).v;
  const P = { projectKey: 'demo-00000001', brief: 'Team accounts: roles, invites, billing' };
  await checkRows([
    { name: 'a large count is refused with its sentence', run: async () => {
      assert.deepEqual(errs(await gated()({ ...P, size: LARGE })), [SENTENCE]);
      assert.deepEqual(errs(await gated()({ ...P, size: { parts: 3, areas: 1, unknowns: 'none', risk: 'low' } })),
        ['This counts as a large task (3 parts, 1 area, no open decisions, low risk). Plan it first: call propose_run_sequence with plansFirst. Pass size.person "run" only if the person said to just run it.']);
    } },
    { name: 'size.person run passes, and so does size.person plan on a small count', run: async () => {
      ok(await gated()({ ...P, size: { ...LARGE, person: 'run' } }));
      ok(await gated()({ ...P, size: { parts: 1, areas: 1, unknowns: 'none', risk: 'low', person: 'plan' } }));
    } },
    { name: 'a small or medium count, and no size, pass', run: async () => {
      ok(await gated()({ ...P, size: { parts: 1, areas: 1, unknowns: 'none', risk: 'low' } }));
      ok(await gated()({ ...P, size: { parts: 2, areas: 2, unknowns: 'some', risk: 'low' } }));
      ok(await gated()(P));
    } },
    { name: 'a workflow that leaves plans passes', run: async () => {
      asked.length = 0;
      ok(await gated()({ ...P, workflowId: PLANNING_WF.id, size: LARGE }));
      assert.deepEqual(asked, [PLANNING_WF.id], 'the dep is asked about the proposal\'s own workflow');
    } },
    { name: 'a proposal with a plan passes', run: async () => {
      ok(await gated()({ ...P, brief: '', workflowId: 'wf_build_plan', plan: { artifact: { run: '3f9a1c2e', path: 'p1t1-plan.md' } }, size: LARGE }));
    } },
    { name: 'a scheduled proposal passes', run: async () => {
      ok(await gated()({ ...P, when: '+90m', size: LARGE }, { timeZone: 'UTC' }));
    } },
    { name: 'a workspace and a Folder project pass', run: async () => {
      ok(await gated()({ brief: 'x', workspaceId: 'wks-team-0000abcd', size: LARGE }));
      ok(await gated()({ brief: 'x', projectKey: 'notes-00000004', size: LARGE }));
    } },
    { name: 'with no workflow that writes plans in the catalog it passes', run: async () => {
      ok(await gated(false)({ ...P, size: LARGE }));
    } },
    { name: 'without the planning dep the gate is off', run: async () => {
      ok(await planValidator().v({ ...P, size: LARGE }));
    } },
    { name: 'a size that cannot be read is refused with its words, whatever the dep', run: async () => {
      const SHAPE = 'size needs parts (1 to 20), areas (1 to 12), unknowns (none, some, many) and risk (low, high).';
      assert.deepEqual(errs(await planValidator().v({ ...P, size: { parts: 0, areas: 1, unknowns: 'none', risk: 'low' } })), [SHAPE]);
      assert.deepEqual(errs(await planValidator().v({ ...P, size: 'large' })), [SHAPE]);
      assert.deepEqual(errs(await gated()({ ...P, size: { ...LARGE, person: 'later' } })), ['size.person is "plan" or "run", and only when the person said so.']);
      ok(await planValidator().v({ ...P, size: null }));
    } },
    { name: 'the card\'s key set is unchanged: size is input only', run: async () => {
      const plain = ok(await gated()(P, { cardId: 'card_3f2a9c01' }));
      const sized = ok(await gated()({ ...P, size: { ...LARGE, person: 'run' } }, { cardId: 'card_3f2a9c01' }));
      assert.deepEqual(sized, plain);
      assert.ok(!Object.hasOwn(sized, 'size'));
    } },
  ]);
});
