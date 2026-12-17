// test/computer-use-cost.test.mjs — realtime prices, catalog parity and the cost meter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REALTIME_PRICES, realtimePriceFor } from '../src/core/list-prices.mjs';
import { CU_MODELS, DEFAULT_CU_MODEL, DEFAULT_CU_JUDGE, cuModelsFor } from '../src/shared/computer-use/catalog.mjs';
import { priceCuUsage, createCostMeter } from '../src/core/computer-use/cost.mjs';
import { roundUsd } from '../src/core/cost-budget.mjs';

const cum = (o = {}) => ({ inputTextTokens: 0, inputAudioTokens: 0, inputImageTokens: 0, outputTextTokens: 0, outputAudioTokens: 0, framesSent: 0, audioSeconds: 0, sessionSeconds: 0, ...o });
const usage = (c, judge) => ({ provider: 'openai-realtime', model: 'gpt-realtime', cumulative: cum(c), ...(judge ? { judge } : {}) });

test('catalog ids equal the price keys; rows carry snapshot and source', () => {
  assert.deepEqual(CU_MODELS.map((x) => x.id).sort(), Object.keys(REALTIME_PRICES).sort());
  for (const row of Object.values(REALTIME_PRICES)) { assert.match(row.snapshot, /^\d{4}-\d\d-\d\d$/); assert.match(row.source, /^https:/); }
  for (const p of ['gemini-live', 'openai-realtime']) {
    assert.ok(cuModelsFor(p, 'realtime').length && cuModelsFor(p, 'judge').length);
    assert.equal(cuModelsFor(p, 'realtime').some((x) => x.id === DEFAULT_CU_MODEL[p]), true);
    assert.equal(cuModelsFor(p, 'judge').some((x) => x.id === DEFAULT_CU_JUDGE[p]), true);
  }
  assert.deepEqual(cuModelsFor('gemini-live', 'realtime').map((x) => x.id).sort(), ['gemini-3.1-flash-live-preview', 'gemini-4-live']);
  assert.equal(CU_MODELS.some((x) => x.id === 'gemini-live-2.5-flash-native-audio'), false);
  assert.equal(realtimePriceFor('gemini-live-2.5-flash-native-audio'), null);
  assert.equal(DEFAULT_CU_MODEL['gemini-live'], 'gemini-3.1-flash-live-preview');
  assert.deepEqual(cuModelsFor('nope', 'realtime'), []);
  assert.equal(realtimePriceFor('nope'), null);
  assert.equal(realtimePriceFor('toString'), null);
});

test('priceCuUsage prices text, audio and image at their own rates, plus the judge', () => {
  const r = priceCuUsage(usage({ inputTextTokens: 1e6, inputAudioTokens: 1e6, inputImageTokens: 1e6, outputTextTokens: 1e6, outputAudioTokens: 1e6 }));
  assert.equal(r.usd, 4 + 32 + 5 + 16 + 64);
  assert.equal(r.priced, true);
  const j = priceCuUsage(usage({}, { model: 'gpt-4.1-mini', inputTokens: 1e6, outputTokens: 1e6, calls: 3 }));
  assert.equal(j.parts.judge, 0.4 + 1.6);
  assert.equal(j.parts.realtime, 0);
});

test('an unknown model is unpriced', () => {
  assert.equal(priceCuUsage({ ...usage({ inputTextTokens: 5 }), model: 'mystery' }).priced, false);
  assert.equal(priceCuUsage(usage({}, { model: 'mystery', inputTokens: 1, outputTokens: 1, calls: 1 })).priced, false);
});

const meter = (opts = {}) => {
  const booked = []; let t = 0;
  const m = createCostMeter({ book: (d) => booked.push(d), now: () => t, ...opts });
  return { m, booked, tick: (ms) => { t += ms; } };
};
const at = (audioIn) => usage({ inputAudioTokens: audioIn }); // 1e5 audio tokens = $3.2

test('meter books only at the minimum delta or after the interval', () => {
  const { m, booked, tick } = meter();
  m.onUsage(usage({ inputTextTokens: 1000 })); // $0.004
  assert.deepEqual(booked, []);
  tick(10_000);
  m.onUsage(usage({ inputTextTokens: 1000 })); // same total, delta 0.004 > 0 after 10 s
  assert.deepEqual(booked, [0.004]);
  m.onUsage(at(1e5));
  assert.equal(booked.length, 2);
});

test('a lost frame changes nothing after the next; never negative; flush books the rest', () => {
  const a = meter(); const b = meter();
  a.m.onUsage(at(1000)); a.m.onUsage(at(2000)); a.m.onUsage(at(3000));
  b.m.onUsage(at(1000)); b.m.onUsage(at(3000));
  a.m.flush(); b.m.flush();
  const sum = (x) => roundUsd(x.reduce((s, v) => s + v, 0));
  assert.equal(sum(a.booked), sum(b.booked));
  assert.equal(sum(a.booked), roundUsd(3000 * 32 / 1e6));
  assert.equal(a.m.totalUsd(), sum(a.booked));
  const c = meter();
  c.m.onUsage(at(1e5)); c.m.onUsage(at(10)); c.m.flush();
  assert.ok(c.booked.every((d) => d > 0));
  assert.equal(c.m.lastUsage().cumulative.inputAudioTokens, 10);
  assert.equal(sum(c.booked), 3.2);
});

// ── per-session cost display (p6t1) ──
import { cuCostLine } from '../ui/public/computer-use-cost-line.mjs';
import { computerUseFacts } from '../src/core/run-report.mjs';

test('cuCostLine formats the step line and splits realtime and judge in the tooltip', () => {
  const u = cum({ outputAudioTokens: 1e6, framesSent: 12, audioSeconds: 65, sessionSeconds: 125 });
  const l = cuCostLine({ provider: 'openai-realtime', model: 'gpt-realtime', usd: 1.5, budgetUsd: 3, usage: u, priced: true, parts: { realtime: 64, judge: 0.4 } });
  assert.equal(l.text, 'Computer use · openai-realtime · gpt-realtime · 12 frames · 1:05 audio · 2:05 session · $1.50 / cap $3.00');
  assert.equal(l.title, 'Realtime $64.0000 · Judge $0.4000');
  assert.equal(cuCostLine(null), null);
  assert.match(cuCostLine({ provider: 'x', model: 'nope', usd: 0, budgetUsd: null, usage: u }).title, /Not priced/);
});

test('no ui/public module imports outside ui/public and src/shared (the server serves only those to the browser)', async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const root = new URL('../ui/public', import.meta.url).pathname;
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(m?js)$/.test(f)) files.push(p); } };
  walk(root);
  const bad = [];
  for (const f of files) {
    const rel = f.slice(root.length + 1);
    const depth = rel.split('/').length - 1;
    for (const m of readFileSync(f, 'utf8').matchAll(/^\s*(?:import|export)\b[^'"\n]*?from\s*['"](\.[^'"]+)['"]/gm)) {
      const up = m[1].split('/').filter((x) => x === '..').length;
      if (up > depth && !m[1].includes('/src/shared/')) bad.push(`${rel}: ${m[1]}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('computerUseFacts sums sessions, usd, frames and audio; null when none ran', () => {
  assert.equal(computerUseFacts([{ cu: null }, {}]), null);
  assert.deepEqual(computerUseFacts([{ cu: { usd: 0.25, usage: { framesSent: 3, audioSeconds: 4 } } }, { cu: { usd: 0.5, usage: { framesSent: 1, audioSeconds: 2 } } }, {}]),
    { sessions: 2, usd: 0.75, framesSent: 4, audioSeconds: 6 });
});

test('the sum of booked deltas equals roundUsd(price of the final usage)', () => {
  const booked = [];
  const meter = createCostMeter({ book: (d) => booked.push(d), minDeltaUsd: 0.01 });
  let final;
  for (const out of [1000, 5000, 9000, 40000, 123456]) { final = usage({ outputAudioTokens: out }); meter.onUsage(final); }
  meter.flush();
  assert.equal(roundUsd(booked.reduce((a, b) => a + b, 0)), roundUsd(priceCuUsage(final).usd));
  assert.ok(booked.every((d) => d > 0));
});

test('a model with no price is unpriced', () => {
  assert.equal(priceCuUsage({ model: 'nope', cumulative: cum({ outputAudioTokens: 5 }) }).priced, false);
});
