// test/review-verdict-fields.test.mjs — a review's optional verdict word and score reach readPipelineExtras.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { writeReview, readPipelineExtras } from '../src/core/artifacts.mjs';
import { normalizeReview } from '../src/core/protocol.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after);
const dirs = [];
after(async () => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true }))));
async function seed() { const d = tmpDir('worca-cc-rvf-'); dirs.push(d); return (await seedPipeline(d)).id; }

test('readPipelineExtras hands verdict and score to the review finish', async () => {
  const id = await seed();
  await writeReview(id, 'impl', 1, normalizeReview({ issues: [], summary: 's', verdict: 'request_changes', score: 55 }));
  const [r] = readPipelineExtras(id).reviews;
  assert.equal(r.verdict, 'request_changes');
  assert.equal(r.score, 55);
});

test('a verdict without them reads exactly as before', async () => {
  const id = await seed();
  await writeReview(id, 'impl', 1, normalizeReview({ issues: [], summary: 's' }));
  const [r] = readPipelineExtras(id).reviews;
  assert.deepEqual(Object.keys(r), ['kind', 'cycle', 'issues', 'summary']);
});
