// test/real-run.test.mjs — the one real-run rule (src/core/real-run.mjs): a run that finished AND cost
// something, and was not a demo (mock) run. Onboarding and Statistics share it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { getDb } from '../src/core/db.mjs';
import { REAL_RUN_SQL, DEMO_RUN_SQL } from '../src/core/real-run.mjs';

useTempHome(after);

const mockIt = (id) => getDb().prepare('UPDATE pipelines SET run_setup = ? WHERE id = ?').run(JSON.stringify({ mock: true }), id);
const count = () => Number(getDb().prepare(`SELECT COUNT(*) AS n FROM pipelines p WHERE ${REAL_RUN_SQL()}`).get().n);

const isReal = (id) => Number(getDb().prepare(`SELECT COUNT(*) AS n FROM pipelines p WHERE p.id = ? AND ${REAL_RUN_SQL()}`).get(id).n) === 1;

test('REAL_RUN_SQL: done+mock is not real; done+$0 is not real; error with cost is not real', async () => {
  const mock = await seedPipeline('/tmp/rr', { status: 'done', totalCostUsd: 1.5 });
  mockIt(mock.id);
  const free = await seedPipeline('/tmp/rr', { status: 'done', totalCostUsd: 0 });
  const failed = await seedPipeline('/tmp/rr', { status: 'error', totalCostUsd: 0.42 });
  assert.equal(isReal(mock.id), false, 'a demo run never counts');
  assert.equal(isReal(free.id), false, 'a $0 run never counts');
  assert.equal(isReal(failed.id), false, 'only a finished run counts');
});

test('REAL_RUN_SQL: done with a run total is real; done with only a step cost is real; deleted still real', async () => {
  const total = await seedPipeline('/tmp/rr', { status: 'done', totalCostUsd: 0.5 });
  const stepOnly = await seedPipeline('/tmp/rr', {
    status: 'done', totalCostUsd: 0,
    steps: [{ key: 'plan', status: 'done', costUsd: 0.2 }],
  });
  assert.equal(isReal(total.id), true);
  assert.equal(isReal(stepOnly.id), true, 'a step cost stands in for a missing run total');
  getDb().prepare('UPDATE pipelines SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), total.id);
  assert.equal(isReal(total.id), true, 'deleting a run does not take its first-real-run credit away');
});

test('REAL_RUN_SQL: a workflow test try (pipelines.is_test) is never real, even done and paid', async () => {
  const tried = await seedPipeline('/tmp/rr', { status: 'done', totalCostUsd: 0.9 });
  assert.equal(isReal(tried.id), true);
  getDb().prepare('UPDATE pipelines SET is_test = 1 WHERE id = ?').run(tried.id);
  assert.equal(isReal(tried.id), false, 'tries stay out of Getting started and Statistics');
});

test('REAL_RUN_SQL honours the alias and DEMO_RUN_SQL is its demo half', async () => {
  const before = count();
  const r = await seedPipeline('/tmp/rr', { status: 'done', totalCostUsd: 3 });
  assert.equal(count(), before + 1);
  const n = Number(getDb().prepare(`SELECT COUNT(*) AS n FROM pipelines q WHERE ${REAL_RUN_SQL('q')} AND q.id = ?`).get(r.id).n);
  assert.equal(n, 1);
  mockIt(r.id);
  assert.equal(count(), before);
  assert.equal(Number(getDb().prepare(`SELECT COUNT(*) AS n FROM pipelines p WHERE ${DEMO_RUN_SQL()} AND p.id = ?`).get(r.id).n), 1);
});

// I-5: the consumers take the rule from real-run.mjs and keep no private copy of it.
test('onboarding.mjs and cost-budget.mjs import real-run.mjs and carry no private real-run predicate', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const onboarding = read('src/core/onboarding.mjs');
  const budget = read('src/core/cost-budget.mjs');
  assert.match(onboarding, /from '\.\/real-run\.mjs'/);
  assert.match(budget, /from '\.\/real-run\.mjs'/);
  assert.doesNotMatch(onboarding, /total_cost_usd/, 'onboarding asks real-run.mjs, never the cost column');
  assert.doesNotMatch(budget, /\$\.mock/, 'the demo predicate lives in real-run.mjs only');
});
