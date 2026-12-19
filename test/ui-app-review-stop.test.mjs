// The app boots once, in before(), through test/helpers/shared-app-boot.mjs; every case resets it and uses its own ids.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { checkRows } from './helpers/rows.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
const fail = (status, body) => Promise.resolve({ ok: false, status, json: async () => body });

// /api/whoami is fetched once, at import, so it is answered here and not per test.
const fileHandler = (u) => {
  if (u.endsWith('/api/whoami')) return ok({ name: 'me@example.com', source: 'access', shared: true });
  if (u.endsWith('/api/history')) return ok({ pipelines: [], ghAvailable: false });
  return null;
};
const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: fileHandler });

const KEY = 'proj-alpha-abcd1234';
const DETAIL_ROW = { id: 'fcec04e8', projectKey: KEY, projectName: 'Alpha', projectDir: '/tmp/proj', title: 'Fix it', status: 'done', startedAt: '2026-08-17T20:54:42Z', mtime: 1 };
const detailOf = (state) => ({
  state: { id: DETAIL_ROW.id, title: 'Fix it', status: 'done', startedAt: DETAIL_ROW.startedAt, stepper: null, steps: [], subAgents: [], totalCostUsd: 1, totalActiveMs: 60000, branch: null, prompt: 'x', ...state },
  results: null, overview: null, clarify: { questions: [], answers: [] }, reviews: [], stepQuestions: [], artifacts: [], auditMarkdown: '# saved',
});


const stopRow = (doc, screen) => doc.querySelector(`${screen} .rd-sheet .rov-lead > .rov-need`);
const hello = (ctx, runId, id) => ctx.dispatch({ type: 'hello', runs: [{ runId, pipelineId: id, title: 'Fix it', projectDir: '/tmp/proj',
  status: 'running', kind: 'run', startedAt: DETAIL_ROW.startedAt }] });

const LIVE_ID = 'a1b2c3d4';
const PERSON_ID = 'b2c3d4e5';
const LIST_ID = 'c3d4e5f6';

test('the run page says who ended a stopped run: the reviewer with its reason, a person as before', async () => {
  await checkRows([
    { name: 'live: a state frame with reviewStop reads "Stopped by the reviewer: …"', run: async () => {
      await app.fresh();
      hello(app, 'r-rs1', LIVE_ID);
      app.go('running/r-rs1');
      await app.settle(6);
      app.dispatch({ type: 'state', runId: 'r-rs1', id: LIVE_ID, status: 'stopped', reviewStop: { reason: 'The base check failed.', nodeId: 'n_review' } });
      app.dispatch({ type: 'done', runId: 'r-rs1', status: 'stopped' });
      await app.settle(6);
      const row = stopRow(app.document, '#run-detail');
      assert.equal(row.dataset.need, 'stopped');
      assert.match(row.querySelector('.rov-need-text').textContent, /^Stopped by the reviewer: The base check failed\. Finished at \d\d:\d\d\.$/);
    } },
    { name: 'saved: the detail state\'s reviewStop gives the same text', run: async () => {
      const detail = detailOf({ status: 'stopped', reviewStop: { reason: 'The base check failed.', nodeId: 'n_review' } });
      await app.fresh({ fetchHandler: (u) => {
        if (u.endsWith('/api/history/pr')) return ok({ ok: true });
        if (u.endsWith('/diff')) return fail(404, { error: 'no diff' });
        if (u.endsWith('/log')) return fail(404, { error: 'no log' });
        if (u.endsWith('/api/history')) return ok({ pipelines: [{ ...DETAIL_ROW, status: 'stopped' }], ghAvailable: false });
        if (u.endsWith(`/api/history/${KEY}/${DETAIL_ROW.id}`)) return ok(detail);
        return null;
      } });
      app.go(`history/${KEY}/${DETAIL_ROW.id}`);
      await app.settle(8);
      const row = stopRow(app.document, '#hist-detail');
      assert.match(row.querySelector('.rov-need-text').textContent, /^Stopped by the reviewer: The base check failed\./);
    } },
    { name: 'a user stop without reviewStop still reads "Stopped by you."', run: async () => {
      await app.fresh();
      hello(app, 'r-rs3', PERSON_ID);
      app.go('running/r-rs3');
      await app.settle(6);
      app.dispatch({ type: 'state', runId: 'r-rs3', id: PERSON_ID, status: 'stopped', lastAction: { kind: 'stop', by: 'me@example.com' } });
      app.dispatch({ type: 'done', runId: 'r-rs3', status: 'stopped' });
      await app.settle(6);
      assert.match(stopRow(app.document, '#run-detail').querySelector('.rov-need-text').textContent, /^Stopped by you\. Finished at \d\d:\d\d\.$/);
    } },
  ]);
});

test('the Runs list: a saved run the reviewer stopped reads "Stopped by the reviewer", its reason is the line\'s tooltip', async () => {
  await app.fresh({ fetchHandler: (u) => (u.endsWith('/api/history')
    ? ok({ pipelines: [{ ...DETAIL_ROW, id: LIST_ID, status: 'stopped', reviewStop: { reason: 'The base check failed.' } }], ghAvailable: false }) : null) });
  app.go('runs');
  await app.settle(8);
  const sub = app.document.querySelector(`.runs-item[data-row-key*="${LIST_ID}"] .runs-row-sub`);
  assert.ok(sub, 'the saved row is listed');
  assert.match(sub.textContent, /^Stopped by the reviewer/);
  assert.equal(sub.title, `${sub.textContent}\nThe base check failed.`);
});
