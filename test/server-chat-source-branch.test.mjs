// test/server-chat-source-branch.test.mjs — "Chat runs: source branch" end to end in ui/server.mjs: POST /api/run
// re-checks every chat-card Start or Schedule with no branch under the mode at that moment (400
// `source-branch-required`, before anything is written), and POST /api/settings refuses `chat.sourceBranch`.
// Each case writes the mode it needs on the project (the cascade's project layer; a value stored in settings.json is
// ignored), which is why these cases are not in test/ask-api-cards.test.mjs (that file keeps `current` seeded).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { useTempHome } from './helpers/temp-home.mjs';
import { gitDir } from './helpers/git-dir.mjs';
import { stopAndSettle } from './helpers/stop-and-settle.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';

after(() => runs && stopAndSettle(runs));
useTempHome(after);
let sandboxHome, srv, base, runs, writeProjectSettings, createThread, appendMessage, findCard, getDb;
let dirA, dirB, keyA, keyB, workspaceId, branchA;
const prevEnv = {};
const JSONH = { 'Content-Type': 'application/json' };
const post = (p, b) => fetch(`${base}${p}`, { method: 'POST', headers: JSONH, body: JSON.stringify(b ?? {}) });

before(async () => {
  sandboxHome = tmpDir('worca-cc-srcbranch-home-');
  for (const k of ['HOME', 'USERPROFILE', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_MOCK']) prevEnv[k] = process.env[k];
  process.env.HOME = sandboxHome; process.env.USERPROFILE = sandboxHome;
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  process.env.WORCA_MOCK = '1';
  const mod = await import('../ui/server.mjs');
  await (await import('../src/core/settings.mjs')).setChatPrefs({ replyToRuns: false });   // no flag gates the chat's reply to a card's run: off in this HOME
  ({ runs } = mod);
  srv = mod.server;
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
  ({ writeProjectSettings } = await import('../src/core/settings-cascade.mjs'));
  ({ createThread, appendMessage, findCard } = await import('../src/core/ask/store.mjs'));
  ({ getDb } = await import('../src/core/db.mjs'));
  const { addProject, getProjectByPath } = await import('../src/core/projects.mjs');
  const { createWorkspace } = await import('../src/core/workspaces.mjs');
  dirA = gitDir('srcbranch-api'); dirB = gitDir('srcbranch-web');
  branchA = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dirA, encoding: 'utf8' }).trim(); // the host's init.defaultBranch
  await addProject({ name: 'api', path: dirA }); await addProject({ name: 'web', path: dirB });
  keyA = getProjectByPath(dirA).key; keyB = getProjectByPath(dirB).key;
  workspaceId = (await createWorkspace({ name: 'srcbranch ws', projectPaths: [dirA, dirB] })).id;
});
after(async () => {
  if (srv) await Promise.race([
    new Promise((r) => { srv.close(r); srv.closeAllConnections?.(); }),
    new Promise((r) => { const t = setTimeout(r, 500); t.unref?.(); }),
  ]);
  for (const k of Object.keys(prevEnv)) { if (prevEnv[k] === undefined) delete process.env[k]; else process.env[k] = prevEnv[k]; }
  for (const d of [sandboxHome, dirA, dirB]) if (d) await rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** What an older Worca left in settings.json (sandbox HOME; no value = nothing stored): never read. */
function staleUserValue(mode) {
  mkdirSync(join(sandboxHome, '.worca-cc'), { recursive: true });
  writeFileSync(join(sandboxHome, '.worca-cc', 'settings.json'), JSON.stringify({ chat: { replyToRuns: false, ...(mode ? { sourceBranch: mode } : {}) } }));   // the reply stays off
}
const projectMode = (dir, mode, fixed) => writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': mode, ...(fixed === undefined ? {} : { 'chat.sourceBranchFixed': fixed }) });
const fixedMode = (dir, name) => writeProjectSettings({ projectDir: dir }, { 'chat.sourceBranch': 'fixed', 'chat.sourceBranchFixed': name });
const storedRequest = (id) => JSON.parse(getDb().prepare('SELECT request FROM scheduled_runs WHERE id = ?').get(id).request);
const ensureBranch = (dir, name) => { try { gitIn(dir, 'rev-parse', '--verify', name); } catch { gitIn(dir, 'branch', name); } };
const gitIn = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
function setModes({ stale = null, a = null, b = null } = {}) { staleUserValue(stale); projectMode(dirA, a, null); projectMode(dirB, b, null); }

let cardN = 0;
/** A proposed chat card in a fresh thread, as the chat's turn leaves it. */
function proposed(card) {
  const thread = createThread();
  const id = `card_5b${String(++cardN).padStart(6, '0')}`;
  appendMessage(thread.id, { role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id, state: 'proposed', card: { brief: 'x', workflowId: 'wf_default', guardrailsId: 'normal', ...card } }] });
  return { askThreadId: thread.id, askCardId: id };
}
const counts = () => ({ pipelines: getDb().prepare('SELECT COUNT(*) n FROM pipelines').get().n, tickets: getDb().prepare('SELECT COUNT(*) n FROM scheduled_runs').get().n });
const later = () => new Date(Date.now() + 86_400_000).toISOString();
async function start(body) { const r = await post('/api/run', body); return { status: r.status, body: await r.json().catch(() => null) }; }
/** An accepted start: a scheduled one (no live run to settle) is enough — the guard sits before the arms split. */
async function accepted(body) {
  const r = await start({ scheduledFor: later(), ...body });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.status, 'scheduled');
  return r;
}

test('require mode refuses a branchless project card: 400 source-branch-required, the card stays proposed, no ticket, no row', async () => {
  setModes({ a: 'require' });
  const link = proposed({ projectDir: dirA });
  const before = counts();
  const r = await start({ projectDir: dirA, prompt: 'x', ...link });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, 'source-branch-required');
  assert.deepEqual(r.body.members, [keyA]);
  assert.equal(findCard(link.askThreadId, link.askCardId).block.state, 'proposed');
  assert.deepEqual(counts(), before);
  const sched = await start({ projectDir: dirA, prompt: 'x', scheduledFor: later(), ...link });
  assert.equal(sched.status, 400, 'a Schedule is refused too');
  assert.equal(sched.body.code, 'source-branch-required');
  assert.deepEqual(counts(), before);
});

test('require mode with extras posted leaves no orchestrator-extras dir behind (R-arch-9)', async () => {
  setModes({ a: 'require' });
  const marker = `srcbranch-${process.pid}-${Date.now()}.txt`;
  const extrasDirs = () => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('orchestrator-extras-')));
  const before = extrasDirs();
  const r = await start({ projectDir: dirA, prompt: 'x', extras: [{ name: marker, dataBase64: Buffer.from('hi').toString('base64') }], ...proposed({ projectDir: dirA }) });
  assert.equal(r.status, 400);
  const fresh = [...extrasDirs()].filter((n) => !before.has(n));
  assert.ok(!fresh.some((n) => existsSync(join(tmpdir(), n, marker))), 'no extras dir holds the posted file');
});

test('a fresh project (Auto (HEAD)), Chat decides and an unreadable stored value accept a branchless card', async () => {
  setModes();
  await accepted({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  setModes({ a: 'decide' });
  await accepted({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  setModes({ a: 'current' });
  await accepted({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  setModes();
});

test('a stored user value is ignored: require in settings.json does not hold a branchless card', async () => {
  setModes({ stale: 'require' });
  await accepted({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  setModes({ stale: 'current', a: 'require' });
  assert.equal((await start({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) })).body.code, 'source-branch-required');
  setModes();
});

test('a named branch wins in all four modes (the fixed name is not used); New run form bodies are untouched', async () => {
  ensureBranch(dirA, 'release/x');
  for (const mode of ['current', 'require', 'decide', 'fixed']) {
    if (mode === 'fixed') fixedMode(dirA, 'release/x'); else setModes({ a: mode });
    const r = await accepted({ projectDir: dirA, prompt: 'x', sourceBranch: branchA, ...proposed({ projectDir: dirA }) });
    assert.equal(storedRequest(r.body.runId).sourceBranch, branchA, mode);
    await accepted({ projectDir: dirA, prompt: 'x' });   // no askThreadId: the New run form
  }
  fixedMode(dirA, 'gone/branch');   // a missing fixed branch does not hold a New run form body
  await accepted({ projectDir: dirA, prompt: 'x' });
  setModes();
});

test('a after + sourceFromPrevious chain is accepted under every mode, filled with nothing', async () => {
  seedPipelineRow({ id: 'sb000001', projectKey: keyA, title: 'Prev', status: 'running', startedAt: new Date().toISOString() });
  for (const mode of ['current', 'require', 'decide', 'fixed']) {
    if (mode === 'fixed') fixedMode(dirA, 'gone/branch'); else setModes({ a: mode });
    const r = await start({ projectDir: dirA, prompt: 'x', after: { kind: 'pipeline', id: 'sb000001' }, sourceFromPrevious: true, ...proposed({ projectDir: dirA }) });
    assert.equal(r.status, 202, `${mode}: ${JSON.stringify(r.body)}`);
    assert.equal(storedRequest(r.body.runId).sourceBranch, undefined, mode);
  }
  setModes();
});

test('fixed: a branchless card starts from the stored branch (project), and a workspace fills only the fixed member', async () => {
  ensureBranch(dirA, 'release/x');
  fixedMode(dirA, 'release/x');
  const r = await accepted({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  assert.equal(storedRequest(r.body.runId).sourceBranch, 'release/x');
  projectMode(dirB, 'decide');
  const w = await accepted({ workspaceId, prompt: 'x', ...proposed({ workspaceId }) });
  assert.deepEqual(storedRequest(w.body.runId).sourceBranchByKey, { [keyA]: 'release/x' });
  const own = await accepted({ workspaceId, prompt: 'x', sourceBranchByKey: { [keyA]: branchA }, ...proposed({ workspaceId }) });
  assert.deepEqual(storedRequest(own.body.runId).sourceBranchByKey, { [keyA]: branchA }, 'a member own branch is kept');
  setModes();
});

test('fixed: a missing branch is 400 source-branch-fixed-missing naming it, and nothing is left behind', async () => {
  fixedMode(dirA, 'gone/branch');
  const link = proposed({ projectDir: dirA });
  const marker = `fixedmiss-${process.pid}-${Date.now()}.txt`;
  const extrasDirs = () => new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('orchestrator-extras-')));
  const seen = extrasDirs();
  const before = counts();
  const r = await start({ projectDir: dirA, prompt: 'x', extras: [{ name: marker, dataBase64: Buffer.from('hi').toString('base64') }], ...link });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'source-branch-fixed-missing');
  assert.equal(r.body.branch, 'gone/branch');
  assert.deepEqual(r.body.members, [keyA]);
  assert.match(r.body.error, /"gone\/branch" no longer exists/);
  assert.match(r.body.error, /Settings › Chat › Chat runs: source branch/);
  assert.equal(findCard(link.askThreadId, link.askCardId).block.state, 'proposed');
  assert.deepEqual(counts(), before);
  assert.ok(![...extrasDirs()].filter((n) => !seen.has(n)).some((n) => existsSync(join(tmpdir(), n, marker))));
  setModes();
});

test('fixed: the stored branch as the new branch name is refused like a named one', async () => {
  ensureBranch(dirA, 'release/x');
  fixedMode(dirA, 'release/x');
  const r = await start({ projectDir: dirA, prompt: 'x', featureBranch: 'release/x', ...proposed({ projectDir: dirA }) });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.match(r.body.error, /the new branch and the source branch are both "release\/x"/);
  const w = await start({ workspaceId, prompt: 'x', featureBranch: 'release/x', ...proposed({ workspaceId }) });
  assert.equal(w.status, 400, JSON.stringify(w.body));
  assert.match(w.body.error, /both "release\/x"/);
  setModes();
});

test('proposal check (the real binding): a gone fixed branch is refused, an existing one and a named branch pass', async () => {
  const { validateProposal } = await import('../src/core/ask/proposal.mjs');
  const { proposalFixedMissing, proposalSourceRequired } = await import('../src/shared/chat-source-branch.mjs');
  fixedMode(dirA, 'gone/branch');
  const gone = await validateProposal({ projectKey: keyA, brief: 'x' });
  assert.equal(gone.ok, false);
  assert.ok(gone.errors.includes(proposalFixedMissing('api', 'gone/branch')), JSON.stringify(gone.errors));
  const named = await validateProposal({ projectKey: keyA, brief: 'x', sourceBranch: branchA });
  assert.ok(!(named.errors || []).some((e) => /fixed source branch/.test(e)), JSON.stringify(named.errors));
  ensureBranch(dirA, 'release/x');
  fixedMode(dirA, 'release/x');
  const there = await validateProposal({ projectKey: keyA, brief: 'x' });
  assert.ok(!(there.errors || []).some((e) => /fixed source branch/.test(e)), JSON.stringify(there.errors));
  projectMode(dirA, 'require');
  const ask = await validateProposal({ projectKey: keyA, brief: 'x' });
  assert.ok(ask.errors.includes(proposalSourceRequired('api')), JSON.stringify(ask.errors));
  setModes();
});

test('fixed: a tag of that name is not a branch, and a workspace refusal names the member as data', async () => {
  gitIn(dirA, 'tag', 'v-only-tag');
  fixedMode(dirA, 'v-only-tag');
  const r = await start({ projectDir: dirA, prompt: 'x', ...proposed({ projectDir: dirA }) });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'source-branch-fixed-missing');
  const w = await start({ workspaceId, prompt: 'x', ...proposed({ workspaceId }) });
  assert.equal(w.body.code, 'source-branch-fixed-missing');
  assert.match(w.body.error, /^"api": /);
  setModes();
});

test('fixed: the branch deleted after the proposal is refused at Start', async () => {
  gitIn(dirA, 'branch', 'short-lived');
  fixedMode(dirA, 'short-lived');
  const link = proposed({ projectDir: dirA });
  gitIn(dirA, 'branch', '-D', 'short-lived');
  assert.equal((await start({ projectDir: dirA, prompt: 'x', ...link })).body.code, 'source-branch-fixed-missing');
  setModes();
});

test('workspace: api (require) and web (current) with no branches → 400 naming only api; its own branch is accepted', async () => {
  setModes({ a: 'require', b: 'current' });
  const r = await start({ workspaceId, prompt: 'x', ...proposed({ workspaceId }) });
  assert.equal(r.status, 400, JSON.stringify(r.body));
  assert.equal(r.body.code, 'source-branch-required');
  assert.deepEqual(r.body.members, [keyA]);
  await accepted({ workspaceId, prompt: 'x', sourceBranchByKey: { [keyA]: branchA }, ...proposed({ workspaceId }) });
  setModes();
});

test('POST /api/settings refuses chat.sourceBranch, and GET has no chat.sourceBranch', async () => {
  setModes();
  const r = await post('/api/settings', { chat: { sourceBranch: 'require' } });
  assert.equal(r.status, 400, await r.clone().text());
  assert.equal((await r.json()).field, 'chat.sourceBranch');
  const fixedRefusal = await post('/api/settings', { chat: { sourceBranchFixed: 'main' } });
  assert.equal(fixedRefusal.status, 400);
  assert.equal('sourceBranch' in (await (await fetch(`${base}/api/settings`)).json()).chat, false);
});
