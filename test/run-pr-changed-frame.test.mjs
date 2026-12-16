// test/run-pr-changed-frame.test.mjs — every time a run's PR (or a workspace member's) is recorded or changes state,
// the server sends one `run-pr-changed` frame naming the pipeline and member, so an open chat Overview can refetch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { _testing as server } from '../ui/server.mjs';
import { _resetForTests } from '../src/core/db.mjs';
import { persistPrState, persistMemberPrState } from '../src/core/artifacts.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';

let home, prevHome, repo, id;
const got = [];
const sock = { readyState: 1, OPEN: 1, send: (t) => got.push(JSON.parse(t)) };
const frames = () => got.filter((m) => m.type === 'run-pr-changed');

before(async () => {
  home = tmpDir('worca-cc-prframe-');
  prevHome = process.env.WORCA_HOME; process.env.WORCA_HOME = home;
  _resetForTests();
  repo = tmpDir('worca-cc-prframe-repo-');
  ({ id } = await seedPipeline(repo, { title: 'T', status: 'done', startedAt: '2026-06-01T00:00:00Z' }));
  server.sockets.add(sock);
});
after(async () => {
  server.sockets.delete(sock);
  _resetForTests();
  if (prevHome === undefined) delete process.env.WORCA_HOME; else process.env.WORCA_HOME = prevHome;
  await rm(home, { recursive: true, force: true });
  await rm(repo, { recursive: true, force: true });
});

test('a recorded PR, then its state change, each send one frame; a repeat sends none', () => {
  const url = 'https://github.com/o/r/pull/9';
  persistPrState(id, { url, number: 9, state: 'OPEN' });
  assert.deepEqual(frames(), [{ type: 'run-pr-changed', pipelineId: id, memberKey: null }]);
  persistPrState(id, { url, number: 9, state: 'OPEN', verdict: { draft: false } });
  assert.equal(frames().length, 1, 'same PR, same state: nothing');
  persistPrState(id, { url, number: 9, state: 'MERGED' });
  assert.equal(frames().length, 2, 'Open to Merged: a frame');
});

test('a workspace member PR names the member; a state change sends another', () => {
  got.length = 0;
  const pr = { url: 'https://github.com/o/w/pull/3', number: 3, state: 'OPEN' };
  persistMemberPrState(id, 'web-00000002', pr);
  assert.deepEqual(frames(), [{ type: 'run-pr-changed', pipelineId: id, memberKey: 'web-00000002' }]);
  persistMemberPrState(id, 'web-00000002', pr);
  assert.equal(frames().length, 1);
  persistMemberPrState(id, 'web-00000002', { ...pr, state: 'CLOSED' });
  assert.equal(frames().length, 2);
});

test('Draft to Ready changes only the verdict, and still sends a frame', () => {
  got.length = 0;
  const url = 'https://github.com/o/r/pull/21';
  persistPrState(id, { url, number: 21, state: 'OPEN', verdict: { draft: true } });
  assert.equal(frames().length, 1);
  persistPrState(id, { url, number: 21, state: 'OPEN', verdict: { draft: true } });
  assert.equal(frames().length, 1, 'still a draft: nothing');
  persistPrState(id, { url, number: 21, state: 'OPEN', verdict: { draft: false } });
  assert.equal(frames().length, 2, 'ready now: a frame');
});
