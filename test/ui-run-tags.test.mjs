// test/ui-run-tags.test.mjs — run tags in the web UI: the tag line under the state line on both run pages, its picker,
// and the Details strip without a Labels or Cost tags cell. The New run form's tests (project defaults, payload, reset after a start, an Ask handoff) are in
// test/ui-run-tags-new-run.test.mjs, booted with New run's target. The run pages use the shared helpers.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { runPageOn, helloRun } from './helpers/run-page-boot.mjs';
import { openDetail, deliverRows, settle, click, ok as okRes, fail, ROW, DETAIL, detailOn, historyFetch } from './helpers/history-detail-boot.mjs';
import { applyFlags } from '../ui/public/flags.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';

const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: historyFetch() });
const bootApp = runPageOn(app);
const bootDetail = detailOn(app).detail;
const flagsOn = (window) => applyFlags({ runLabels: true }, window.document);

const tick = (w, n = 4) => settle(w, n);
const dimsArm = (dims) => (url) => (url.startsWith('/api/tag-dimensions') ? okRes({ dims }) : null);
const DIMS = [{ key: 'team', label: 'Team', values: ['web', 'api'], required: true }, { key: 'client', label: 'Client', values: [], required: false }];

test('live run page: the tag line sits right under the state line, once, after repeated paints; the strip has no tag cells', async () => {
  const ctx = await bootApp();
  flagsOn(ctx.window);
  for (let i = 0; i < 3; i++) {
    helloRun(ctx, { runId: 'run-t1', pipelineId: 'aaaa0001', tags: ['client:acme'], labels: ['hotfix'] });
    if (i === 0) ctx.go('running/run-t1');
    await ctx.settle();
  }
  const doc = ctx.window.document;
  const line = doc.querySelector('#run-detail .rd-header > .run-state-line + .tag-line');
  assert.ok(line, 'tag line right after the state line');
  assert.equal(doc.querySelectorAll('#run-detail .tag-line-btn').length, 1);
  assert.deepEqual([...line.querySelectorAll('.tag-kv')].map((c) => c.title), ['client:acme']);
  assert.deepEqual([...line.querySelectorAll('.label-chip:not(.tag-kv) .label-chip-t')].map((c) => c.textContent), ['hotfix']);
  assert.equal(line.querySelectorAll('.label-x').length, 0);
  assert.equal(doc.querySelector('#run-detail [data-fact="labels"], #run-detail [data-fact="tags"]'), null);
});

test('flag off: keys only, "Add tags" for an empty run, no label request', async () => {
  const ctx = await bootApp();
  helloRun(ctx, { runId: 'run-t2', pipelineId: 'aaaa0002', tags: [], labels: ['hotfix'] });
  ctx.go('running/run-t2');
  await ctx.settle();
  const line = ctx.window.document.querySelector('#run-detail .tag-line');
  assert.equal(line.querySelector('.tag-line-btn').textContent, 'Add tags');
  assert.equal(line.querySelector('.tag-line-sep'), null);
  assert.equal(line.querySelectorAll('.label-chip').length, 0);
  line.querySelector('.tag-line-btn').click();
  await ctx.settle(6);
  assert.ok(ctx.window.document.querySelector('.tag-picker'));
  assert.equal(ctx.calls.filter((c) => c.url.startsWith('/api/labels')).length, 0);
  assert.equal(ctx.window.document.querySelector('.tag-picker .tg-sep'), null);
});

test('live run: a missing mandatory key slot opens the picker at that key; choosing sends {set}; a refusal toasts and puts it back', async () => {
  const puts = [];
  let refuse = false;
  const ctx = await bootApp({ fetchHandler: (url, opts) => {
    if (url.startsWith('/api/tag-dimensions')) return okRes({ dims: DIMS });
    if (url.endsWith('/api/runs/aaaa0003/tags') && opts.method === 'PUT') {
      puts.push(JSON.parse(opts.body));
      return refuse ? fail(400, { error: 'at most 20 tags per run' }) : okRes({ tags: ['team:web'], changed: true });
    }
    if (url.startsWith('/api/tags')) return okRes({ keys: [], values: {} });
    return null;
  } });
  helloRun(ctx, { runId: 'run-t3', pipelineId: 'aaaa0003', tags: [], projectDir: '/tmp/tag-dims-proj' });   // a fresh dir: the shared app caches dimensions per dir
  ctx.go('running/run-t3');
  await ctx.settle(6);
  const doc = ctx.window.document;
  const slot = doc.querySelector('#run-detail .tag-line .tag-missing');
  assert.equal(slot.textContent, 'team · missing');
  slot.click();
  await ctx.settle(6);
  assert.equal(doc.activeElement, doc.querySelector('.tag-picker .tg-head[data-key=team]'));
  doc.querySelector('.tag-picker .tg-val[data-value=web]').click();
  await ctx.settle(6);
  assert.deepEqual(puts, [{ set: 'team:web' }]);
  assert.deepEqual([...doc.querySelectorAll('#run-detail .tag-line .tag-kv')].map((c) => c.title), ['team:web']);
  refuse = true;
  doc.querySelector('.tag-picker .tg-val[data-value=api]').click();
  await ctx.settle(6);
  assert.equal(doc.querySelector('.tag-picker .tg-val[data-value=web]').getAttribute('aria-checked'), 'true', 'row put back');
  assert.deepEqual([...doc.querySelectorAll('#run-detail .tag-line .tag-kv')].map((c) => c.title), ['team:web']);
});

test('repaint keeps one button and its focus; no pipeline id: the button is disabled', async () => {
  const ctx = await bootApp();
  helloRun(ctx, { runId: 'run-t4', tags: [] });
  ctx.go('running/run-t4');
  await ctx.settle();
  const doc = ctx.window.document;
  const btn = doc.querySelector('#run-detail .tag-line-btn');
  assert.equal(btn.disabled, true);
  assert.match(btn.title, /once the run has started/);
  helloRun(ctx, { runId: 'run-t5', pipelineId: 'aaaa0005', tags: ['a:b'] });
  ctx.go('running/run-t5');
  await ctx.settle();
  const b2 = doc.querySelector('#run-detail .tag-line-btn');
  b2.focus();
  helloRun(ctx, { runId: 'run-t5', pipelineId: 'aaaa0005', tags: ['a:b'] });
  await ctx.settle();
  assert.equal(doc.querySelectorAll('#run-detail .tag-line-btn').length, 1);
  assert.equal(doc.activeElement, doc.querySelector('#run-detail .tag-line-btn'));
});

test('finished run page: the line shows keys and free tags under the state line; set and remove send PUT bodies; free tags post the bulk delta', async () => {
  const puts = [];
  const posts = [];
  const detail = { ...DETAIL, state: { ...DETAIL.state, tags: ['client:acme'], labels: ['hotfix'] } };
  const ctx = await bootDetail({ detail, arms: (url, opts) => {
    if (url.startsWith('/api/tag-dimensions')) return okRes({ dims: DIMS });
    if (url.endsWith(`/api/runs/${ROW.id}/tags`) && opts.method === 'PUT') {
      const b = JSON.parse(opts.body); puts.push(b);
      return okRes({ tags: b.remove ? [] : ['client:acme', b.set], changed: true });
    }
    if (url.endsWith('/api/runs/bulk/labels')) { const b = JSON.parse(opts.body); posts.push(b); return okRes({ runs: [{ id: ROW.id, labels: b.add ? ['hotfix', ...b.add] : [] }] }); }
    if (url.startsWith('/api/labels')) return okRes({ labels: [{ label: 'hotfix', count: 1 }, { label: 'cold', count: 0 }] });
    if (url.startsWith('/api/tags')) return okRes({ keys: [], values: {} });
    return null;
  } });
  flagsOn(ctx.window);
  await openDetail(ctx, null);
  await deliverRows(ctx, [ROW]);
  const doc = ctx.window.document;
  assert.ok(doc.querySelector('#hist-detail .hd-header > .run-state-line + .tag-line'));
  assert.deepEqual([...doc.querySelectorAll('#hist-detail .tag-line .tag-kv')].map((c) => c.title), ['client:acme']);
  assert.equal(doc.querySelector('#hist-detail [data-fact="labels"], #hist-detail [data-fact="tags"]'), null);
  doc.querySelector('#hist-detail .tag-line-btn').click();
  await settle(ctx.window, 6);
  doc.querySelector('.tag-picker .tg-val[data-key=team][data-value=web]').click();
  await settle(ctx.window, 4);
  doc.querySelector('.tag-picker .tg-val[data-key=client][data-value=acme]').click();
  await settle(ctx.window, 4);
  assert.deepEqual(puts, [{ set: 'team:web' }, { remove: 'client' }]);
  doc.querySelector('.tag-picker .lp-row[data-label=cold] .lp-check').click();
  await settle(ctx.window, 4);
  assert.deepEqual(posts, [{ pipelineIds: [ROW.id], add: ['cold'] }]);
});

test('finished run page: a mandatory key the run lacks shows its dashed slot and opens the picker at that key', async () => {
  const ctx = await bootDetail({ detail: { ...DETAIL, state: { ...DETAIL.state, tags: [], labels: [] } }, arms: dimsArm(DIMS) });
  flagsOn(ctx.window);
  await openDetail(ctx, null);
  await deliverRows(ctx, [ROW]);
  await settle(ctx.window, 6);
  const doc = ctx.window.document;
  const slot = doc.querySelector('#hist-detail .tag-line .tag-missing');
  assert.equal(slot.textContent, 'team · missing');
  assert.equal(doc.querySelectorAll('#hist-detail .tag-line .tag-kv').length, 0);
  slot.click();
  await settle(ctx.window, 6);
  assert.equal(doc.activeElement, doc.querySelector('.tag-picker .tg-head[data-key=team]'));
});

test('picker: Settings keys first, then keys in use; a group is open with a value or a missing mandatory key, closed otherwise', async () => {
  const ctx = await bootApp({ fetchHandler: (url) => {
    if (url.startsWith('/api/tag-dimensions')) return okRes({ dims: DIMS });
    if (url.startsWith('/api/tags')) return okRes({ keys: [{ key: 'zeta', count: 1, plain: false, valued: true }], values: { zeta: [{ value: 'one', count: 1, lastAt: null }] } });
    if (url.startsWith('/api/labels')) return okRes({ labels: [] });
    return null;
  } });
  flagsOn(ctx.window);
  helloRun(ctx, { runId: 'run-t6', pipelineId: 'aaaa0006', tags: ['zeta:one'], labels: [], projectDir: '/tmp/tag-dims-proj-6' });
  ctx.go('running/run-t6');
  await ctx.settle(6);
  ctx.window.document.querySelector('#run-detail .tag-line-btn').click();
  await ctx.settle(6);
  const heads = [...ctx.window.document.querySelectorAll('.tag-picker .tg-head[data-key]')];
  assert.deepEqual(heads.map((h) => h.dataset.key), ['team', 'client', 'zeta']);
  assert.deepEqual(heads.map((h) => h.getAttribute('aria-expanded')), ['true', 'false', 'true']);
});

test('picker typing: an unknown key creates nothing and offers the near match', async () => {
  const ctx = await bootApp({ fetchHandler: (url) => (url.startsWith('/api/tag-dimensions') ? okRes({ dims: DIMS }) : url.startsWith('/api/tags') ? okRes({ keys: [], values: {} }) : url.startsWith('/api/labels') ? okRes({ labels: [] }) : null) });
  flagsOn(ctx.window);
  helloRun(ctx, { runId: 'run-t7', pipelineId: 'aaaa0007', tags: [], labels: [], projectDir: '/tmp/tag-dims-proj-7' });
  ctx.go('running/run-t7');
  await ctx.settle(6);
  ctx.window.document.querySelector('#run-detail .tag-line-btn').click();
  await ctx.settle(6);
  const input = ctx.window.document.querySelector('.tag-picker input');
  input.value = 'clent:acme';
  input.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
  await ctx.settle(4);
  const pop = ctx.window.document.querySelector('.tag-picker');
  assert.match(pop.textContent, /No key "clent"/);
  assert.match(pop.textContent, /Did you mean client\?/);
  assert.equal(ctx.calls.filter((c) => /\/api\/runs\/aaaa0007\/tags/.test(c.url)).length, 0);
});

test('picker typing: a plain word offers to create a free tag; with the flag off it offers nothing', async () => {
  const arms = (url) => (url.startsWith('/api/tag-dimensions') ? okRes({ dims: DIMS }) : url.startsWith('/api/tags') ? okRes({ keys: [], values: {} }) : url.startsWith('/api/labels') ? okRes({ labels: [] }) : null);
  const type = async (ctx, word) => {
    ctx.window.document.querySelector('#run-detail .tag-line-btn').click();
    await ctx.settle(6);
    const input = ctx.window.document.querySelector('.tag-picker input');
    input.value = word;
    input.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
    await ctx.settle(4);
    return ctx.window.document.querySelector('.tag-picker').textContent;
  };
  const on = await bootApp({ fetchHandler: arms });
  flagsOn(on.window);
  helloRun(on, { runId: 'run-t8', pipelineId: 'aaaa0008', tags: [], labels: [] });
  on.go('running/run-t8');
  await on.settle();
  assert.match(await type(on, 'demo'), /Create "demo"/);
  const off = await bootApp({ fetchHandler: arms });
  helloRun(off, { runId: 'run-t9', pipelineId: 'aaaa0009', tags: [], labels: [] });
  off.go('running/run-t9');
  await off.settle();
  assert.doesNotMatch(await type(off, 'demo'), /Create "demo"/);
});

test('style: the tag line wraps; the old strip rules are gone', () => {
  const css = readStyleCss();
  assert.doesNotMatch(css, /\.rd-cost-row|\.hd-tags|\.rd-labels\b/);
});

test('suggestionsFor: required policy key first, then policy keys, then project keys; values from the policy list', async () => {
  const { suggestionsFor } = await import('../ui/public/tag-input.mjs');
  const dims = [{ key: 'team', values: [], required: false }, { key: 'client', values: [], required: true }, { key: 'cc', values: ['4410', '4420'], required: false }];
  const vocab = { keys: [{ key: 'epic', count: 9, valued: true }, { key: 'cache', count: 3, valued: true }], values: { epic: [] } };
  assert.deepEqual(suggestionsFor('c', vocab, 8, dims), ['client:', 'cc:', 'cache:']);
  assert.deepEqual(suggestionsFor('cc:44', vocab, 8, dims), ['cc:4410', 'cc:4420']);
});

