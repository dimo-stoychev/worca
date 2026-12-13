// The helper spawns' runners forward the settings-free fields (classifier, Away decider, run title).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTask } from '../src/core/auto/classify.mjs';
import { runNightAnalysis } from '../src/core/night/analysis.mjs';
import { generateTitle } from '../src/core/title.mjs';

test('classifyTask forwards the settings-free fields to the spawn', async () => {
  let seen;
  await classifyTask({ taskText: 'x', noSettingSources: true, strictMcpConfig: true, disableSlashCommands: true, maxAttempts: 1 },
    { run: async (o) => { seen = o; return { text: '' }; } }).catch(() => {});
  assert.equal(seen.noSettingSources, true);
  assert.equal(seen.strictMcpConfig, true);
  assert.equal(seen.disableSlashCommands, true);
});

test('runNightAnalysis: noSettingSources replaces the default project source; default unchanged', async () => {
  const q = [{ id: 'q1', question: 'a?', options: ['a', 'b'] }];
  const seen = [];
  const run = async (o) => { seen.push(o); return { text: '{}' }; };
  await runNightAnalysis({ questions: q, cwd: '.', task: 't', planPaths: [], run, noSettingSources: true, settingSources: undefined }).catch(() => {});
  await runNightAnalysis({ questions: q, cwd: '.', task: 't', planPaths: [], run }).catch(() => {});
  assert.equal(seen[0].noSettingSources, true);
  assert.equal(seen[0].settingSources, undefined);
  assert.deepEqual(seen[1].settingSources, ['project']);
});

test('generateTitle forwards noSettingSources', async () => {
  let seen;
  await generateTitle('hello', { noSettingSources: true, strictMcpConfig: true, pick: { model: null, source: 'explicit', stale: null, refusal: null },
    run: async (o) => { seen = o; return { text: 'T' }; } });
  assert.equal(seen.noSettingSources, true);
});
