// test/api-chat-follows.test.mjs — GET /api/ask/threads/:id/follows (chat flow plan C10): what a chat follows, as the
// column beside it paints it. Runs and sequences are seeded straight into a temp home's database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appServer } from './helpers/app-server.mjs';
import { _resetForTests, prepare } from '../src/core/db.mjs';

const KEYS = ['HOME', 'USERPROFILE', 'WORCA_HOME', 'WORCA_TEST_ALLOW_HOME_FALLBACK', 'WORCA_PROJECTS_ROOT', 'WORCA_IDENTITY_HEADER',
  'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_FLAGS', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME'];
let home, srv, base, prev, mod, store, artifacts, seq;

before(async () => {
  home = await mkdtemp(join(tmpdir(), 'worca-cc-followsapi-'));
  prev = {};
  for (const k of KEYS) prev[k] = process.env[k];
  process.env.HOME = home; process.env.USERPROFILE = home; delete process.env.WORCA_HOME;
  for (const k of ['WORCA_PROJECTS_ROOT', 'WORCA_IDENTITY_HEADER', 'WORCA_IDENTITY_TRUSTED_PROXIES', 'WORCA_AGENT_USER', 'WORCA_AGENT_HOME', 'WORCA_FLAGS']) delete process.env[k];
  process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
  _resetForTests();
  mod = await import('../ui/server.mjs');
  store = await import('../src/core/ask/store.mjs');
  artifacts = await import('../src/core/artifacts.mjs');
  seq = await import('../src/core/run-sequences.mjs');
  srv = appServer(mod.app);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => {
  if (srv) await new Promise((r) => srv.close(r));
  _resetForTests();
  for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  await rm(home, { recursive: true, force: true });
});

const get = async (path, headers = {}) => {
  const res = await fetch(`${base}${path}`, { headers: { connection: 'close', ...headers } });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const pipeline = (id, { title, status, projectKey = 'web-app-0a0b0c0d', workspaceKey = null, workspaceName = null, deleted = false,
  archived = false }) => {
  prepare(`INSERT INTO pipelines (id, project_key, workspace_key, target, title, status, started_at, workspace_meta, deleted_at, archived_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, projectKey, workspaceKey, workspaceKey ? 'workspace' : 'project', title, status,
    new Date().toISOString(), workspaceName ? JSON.stringify({ workspaceName }) : null, deleted ? new Date().toISOString() : null,
    archived ? new Date().toISOString() : null);
};
const FOLLOW_KEYS = ['at', 'cardId', 'ended', 'key', 'kind', 'liveId', 'origin', 'project', 'run', 'sequence', 'title'];

test('GET follows: C10\'s shape: card, tracked, workspace and no-project runs, a sequence\'s first run; a member\'s link is never listed', async () => {
  artifacts.writeStoreMeta('web-app-0a0b0c0d', 'project', { key: 'web-app-0a0b0c0d', name: 'web-app', path: home });
  const id = store.createThread({ title: 'chat' }).id;
  pipeline('1a2b3c4d', { title: 'Fix the login', status: 'done' });
  pipeline('2b3c4d5e', { title: 'Shop sync', status: 'stopped', workspaceKey: 'ws-shop', workspaceName: 'Shop' });
  pipeline('3c4d5e6f', { title: 'Scratch', status: 'error', projectKey: 'no-project-00000000' });
  pipeline('4d5e6f70', { title: 'Member', status: 'done' });
  store.linkRun(id, { runId: 'live-1', pipelineId: '1a2b3c4d', cardId: 'card_0a0b0c0d', status: 'done', origin: 'card' });
  store.linkRun(id, { runId: 'live-2', pipelineId: '2b3c4d5e', status: 'stopped', origin: 'track' });
  store.linkRun(id, { runId: 'live-3', pipelineId: '3c4d5e6f', status: 'error', origin: 'feature' });
  store.linkRun(id, { runId: 'live-4', pipelineId: '4d5e6f70', status: 'done', origin: 'sequence' });
  const s = seq.createRunSequence({ id: seq.newSequenceId(), title: 'Team accounts', projectKey: 'web-app-0a0b0c0d', projectDir: home,
    sourceBranch: 'main', pr: {}, askThreadId: id,
    members: ['Roles', 'Invites'].map((title) => ({ title, request: { projectDir: home, title, prompt: title }, dependsOn: [] })) });
  const r = await get(`/api/ask/threads/${id}/follows`);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body), ['follows']);
  const { follows } = r.body;
  for (const f of follows) assert.deepEqual(Object.keys(f).sort(), FOLLOW_KEYS, f.key);
  assert.equal(follows[0].key, `seq:${s.id}:1`, 'the sequence goes on: its first run is first');
  assert.deepEqual({ ...follows[0], at: '' }, { key: `seq:${s.id}:1`, kind: 'run', run: null, liveId: null, sequence: s.id,
    title: 'Roles', project: 'web-app', origin: 'sequence', cardId: null, ended: false, at: '' });
  assert.ok(follows.every((f) => f.kind === 'run'), 'every follow is one run: the sequence is no follow of its own');
  const ended = follows.slice(1);
  assert.deepEqual(ended.map((f) => f.key).sort(), ['card:card_0a0b0c0d', 'run:2b3c4d5e', 'run:3c4d5e6f'], 'no member link');
  const by = Object.fromEntries(ended.map((f) => [f.key, f]));
  assert.deepEqual({ ...by['card:card_0a0b0c0d'], at: '' }, { key: 'card:card_0a0b0c0d', kind: 'run', run: '1a2b3c4d', liveId: 'live-1',
    sequence: null, title: 'Fix the login', project: 'web-app', origin: 'card', cardId: 'card_0a0b0c0d', ended: true, at: '' });
  assert.equal(by['run:2b3c4d5e'].project, 'Shop', 'a workspace run names its workspace');
  assert.equal(by['run:2b3c4d5e'].origin, 'track');
  assert.equal(by['run:3c4d5e6f'].project, null, 'a run with no project names none');
  assert.equal(by['run:3c4d5e6f'].title, 'Scratch');
});

test('GET follows: a deleted or an archived row is not listed; a link with no row yet is; a live run is not ended', async () => {
  const id = store.createThread({ title: 'chat' }).id;
  pipeline('5e6f7081', { title: 'Gone', status: 'running', deleted: true });
  pipeline('6f708192', { title: 'Going', status: 'running' });
  pipeline('708192a3', { title: 'Archived', status: 'done', archived: true });
  store.linkRun(id, { runId: 'live-5', pipelineId: '5e6f7081', status: 'running', origin: 'track' });
  store.linkRun(id, { runId: 'live-6', pipelineId: '6f708192', status: 'running', origin: 'track' });
  store.linkRun(id, { runId: 'live-7', pipelineId: '708192a3', status: 'done', origin: 'track' });
  store.linkRun(id, { runId: 'live-9', pipelineId: '92a3b4c5', status: 'running', origin: 'track' });
  const entry = { id: 'live-6', pipelineId: '6f708192', kind: 'run', status: 'running', orch: {}, events: [] };
  mod.runs.set('live-6', entry);
  try {
    const { follows } = (await get(`/api/ask/threads/${id}/follows`)).body;
    assert.deepEqual(follows.map((f) => [f.key, f.ended, f.title]).sort(),
      [['run:6f708192', false, 'Going'], ['run:92a3b4c5', true, 'Run']]);
    assert.equal(follows[0].key, 'run:6f708192', 'the live run first');
  } finally { mod.runs.delete('live-6'); }
});

test('GET follows: a bad id is 400, an unknown thread 404, another person\'s chat 404', async () => {
  assert.deepEqual(await get('/api/ask/threads/nope/follows'), { status: 400, body: { error: 'invalid thread id' } });
  assert.deepEqual(await get('/api/ask/threads/ask_ffffffff/follows'), { status: 404, body: { error: 'thread not found' } });
  const saved = { h: process.env.WORCA_IDENTITY_HEADER, p: process.env.WORCA_IDENTITY_TRUSTED_PROXIES };
  process.env.WORCA_IDENTITY_HEADER = 'x-test-user';
  process.env.WORCA_IDENTITY_TRUSTED_PROXIES = '127.0.0.1,::1';
  try {
    const id = store.createThread({ title: 'chat', createdBy: 'ada@example.com' }).id;
    assert.deepEqual(await get(`/api/ask/threads/${id}/follows`, { 'x-test-user': 'bob@example.com' }), { status: 404, body: { error: 'thread not found' } });
    assert.deepEqual(await get(`/api/ask/threads/${id}/follows`, { 'x-test-user': 'ada@example.com' }), { status: 200, body: { follows: [] } });
  } finally {
    for (const [k, v] of [['WORCA_IDENTITY_HEADER', saved.h], ['WORCA_IDENTITY_TRUSTED_PROXIES', saved.p]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
  }
});
