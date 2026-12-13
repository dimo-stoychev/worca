// test/run-sequences-of-thread.test.mjs — the sequences a chat started (chat flow plan C10): the views of the run
// sequences whose ask_thread_id is this chat, read with the caller's live probes.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { projectKey } from '../src/core/store.mjs';
import {
  createRunSequence, newSequenceId, noteMemberPipeline, readRunSequence, sequencesOfThread,
} from '../src/core/run-sequences.mjs';

useTempHome(after, 'worca-seq-of-thread-');

beforeEach(() => {
  getDb().exec('DELETE FROM run_sequence_members; DELETE FROM run_sequences; DELETE FROM scheduled_runs; DELETE FROM notifications;');
});

const T0 = Date.parse('2026-12-05T10:00:00Z');
const DIR = '/tmp/worca-seq-of-thread-proj';
const KEY = projectKey(DIR);
const req = (title) => ({ projectDir: DIR, title, workflowId: 'wf_default', prompt: `Build ${title}`, internal: { startedBy: 'ana' } });
const make = (over = {}) => createRunSequence({
  id: newSequenceId(), title: 'Team accounts', projectKey: KEY, projectDir: DIR, sourceBranch: 'main', pr: { open: 'none', mode: 'one' },
  members: ['One', 'Two'].map((t) => ({ title: t, request: req(t), dependsOn: [] })), actor: 'ana', now: T0, ...over,
});

test("sequencesOfThread: this chat's sequences, newest first, as their views", () => {
  const older = make({ askThreadId: 'ath_00000000000a', title: 'Older', now: T0 - 60000 });
  const newer = make({ askThreadId: 'ath_00000000000a', askCardId: 'card_00000001', title: 'Newer' });
  make({ askThreadId: 'ath_00000000000b', title: 'Another chat' });
  make({ title: 'No chat' });
  const views = sequencesOfThread('ath_00000000000a');
  assert.deepEqual(views.map((v) => v.id), [newer.id, older.id]);
  assert.deepEqual(views[0], readRunSequence(newer.id), 'the SequenceView itself');
  assert.equal(views[0].askThreadId, 'ath_00000000000a');
  assert.deepEqual(sequencesOfThread('ath_00000000000c'), []);
  assert.deepEqual(sequencesOfThread(''), []);
  assert.deepEqual(sequencesOfThread(null), []);
});

test('sequencesOfThread: the live probes reach the view', () => {
  const made = make({ askThreadId: 'ath_00000000000a' });
  seedPipelineRow({ id: 'e0000001', projectKey: KEY, title: 'One', status: 'done', startedAt: new Date(T0).toISOString() });
  noteMemberPipeline(made.members[0].ticketId, 'e0000001');
  assert.equal(sequencesOfThread('ath_00000000000a')[0].members[0].state, 'done');
  const [v] = sequencesOfThread('ath_00000000000a', { isLive: (id) => id === 'e0000001' });
  assert.equal(v.members[0].state, 'working', 'a done member still committing its work reads working');
  seedPipelineRow({ id: 'e0000002', projectKey: KEY, title: 'Two', status: 'running', startedAt: new Date(T0).toISOString() });
  noteMemberPipeline(made.members[1].ticketId, 'e0000002');
  const [asks] = sequencesOfThread('ath_00000000000a', { live: (id) => (id === 'e0000002' ? { asking: true } : null) });
  assert.equal(asks.members[1].state, 'needs-you');
});
