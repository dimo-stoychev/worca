// test/ask-outside-runs.test.mjs — chat flow C2: a run whose task came from outside (a tracker task, a Git event,
// Watch PR, or a rerun or round of one), judged on the real pipelines rows (src/core/ask/outside-runs.mjs): the lookup,
// the stored-reply fallback and the chat's mark.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipelineRow } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { createThread, appendMessage, getThread, listMessages } from '../src/core/ask/store.mjs';
import { runFromOutside, chatReadOutside, markIfRunFromOutside } from '../src/core/ask/outside-runs.mjs';

useTempHome(after, 'worca-cc-outside-runs-');

let n = 0;
/** A pipelines row of this source, started by, rerun link and branch; → its id. */
function seed({ source = 'prompt', startedBy = null, rerunOf = null, branch = null } = {}) {
  n += 1;
  const id = `0000000${n}`.slice(-8) + '-0000-4000-8000-000000000000';
  seedPipelineRow({ id, title: `run ${n}`, prompt: 'the task', startedAt: '2026-12-10T10:00:00.000Z' });
  getDb().prepare('UPDATE pipelines SET source_type = ?, started_by = ?, rerun_of = ?, branch = ? WHERE id = ?')
    .run(source, startedBy, rerunOf, branch == null ? null : JSON.stringify(branch), id);
  return id;
}
const roundOf = (pipelineId) => ({ name: 'worca-cc/x', roundOf: { pipelineId, round: 2 } });
/** A conflict fix of a Watch PR round of the person's own run: roundOf names round 1, resolves the round. → its id */
function resolveOfWatchRound() {
  const own = seed({ source: 'prompt' });
  const watch = seed({ startedBy: 'pr-watch', branch: roundOf(own) });
  return seed({ branch: { ...roundOf(own), resolves: { runId: watch, member: null } } });
}

test('runFromOutside: the real rows', () => {
  const plugin = seed({ source: 'plugin' });
  const github = seed({ source: 'github' });
  for (const id of [plugin, github, seed({ source: 'azure' }), seed({ startedBy: 'pr-watch' }),
    seed({ rerunOf: plugin }), seed({ branch: roundOf(github) }), resolveOfWatchRound()]) {
    assert.equal(runFromOutside(id), true, id);
  }
  assert.equal(runFromOutside(plugin.toUpperCase()), true, 'the lookup finds a wrong-case id: it errs toward marking');
  const ownRound = seed({ branch: roundOf(seed({ source: 'prompt' })) });
  for (const id of [seed({ source: 'prompt' }), seed({ source: 'markdown' }), seed({ startedBy: 'alice' }), 'no-such-run', '', '  ',
    seed({ branch: { ...roundOf(seed({ source: 'prompt' })), resolves: { runId: ownRound, member: null } } }),
    undefined, null, 42, '11111111-2222-4333-8444-555555555555']) {
    assert.equal(runFromOutside(id), false, String(id));
  }
});

test('runFromOutside: a lookup that throws counts as outside', () => {
  assert.equal(runFromOutside('r1', { find: () => { throw new Error('locked'); } }), true);
  // A throw in the walk (a link lookup) counts too.
  let calls = 0;
  const find = () => { calls += 1; if (calls > 1) throw new Error('locked'); return { id: 'r1', source_type: 'prompt', rerun_of: 'r0' }; };
  assert.equal(runFromOutside('r1', { find }), true);
});

test('chatReadOutside: the stored reply\'s run read, judged on the real row', () => {
  const read = (id) => {
    const t = createThread({ title: 'c' });
    appendMessage(t.id, { role: 'user', text: 'what did that run do?' });
    appendMessage(t.id, { role: 'assistant', text: 'it…', status: 'done',
      blocks: [{ kind: 'tool', id: 'toolu_1', name: 'mcp__worca__get_run', input: { id }, status: 'done' }] });
    return t.id;
  };
  const a = read(seed({ source: 'plugin' }));
  assert.equal(getThread(a).readOutside, null);
  assert.equal(chatReadOutside(getThread(a), listMessages(a)), true);
  const b = read(seed({ source: 'prompt' }));
  assert.equal(chatReadOutside(getThread(b), listMessages(b)), false);
  assert.equal(chatReadOutside({ readOutside: '2026-12-10T10:00:00.000Z' }, [{ role: 'assistant', blocks: [] }]), true, 'a marked chat');
});

test('markIfRunFromOutside: marks the chat for a run from outside only, and never throws', () => {
  const t1 = createThread({ title: 'a' });
  assert.equal(markIfRunFromOutside(t1.id, seed({ source: 'plugin' })), true);
  assert.ok(getThread(t1.id).readOutside, 'marked');
  const t2 = createThread({ title: 'b' });
  assert.equal(markIfRunFromOutside(t2.id, seed({ source: 'prompt' })), false);
  assert.equal(getThread(t2.id).readOutside, null);
  assert.equal(markIfRunFromOutside(t2.id, seed({ source: 'plugin' }), { mark: () => { throw new Error('busy'); } }), true, 'a store error');
  assert.equal(getThread(t2.id).readOutside, null);
  const t3 = createThread({ title: 'c' });
  assert.equal(markIfRunFromOutside(t3.id, 'x', { find: () => { throw new Error('locked'); } }), true, 'a lookup that throws marks');
  assert.ok(getThread(t3.id).readOutside);
});
