// src/core/computer-use/cost.mjs
// Prices a computer-use `usage` frame and meters it into the run's cost. Usage is CUMULATIVE, so a lost frame loses
// nothing: the next one carries the whole total and the meter books the difference.
import { realtimePriceFor } from '../list-prices.mjs';
import { roundUsd } from '../cost-budget.mjs';

const M = 1e6;
const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** @returns {{usd:number, parts:{realtime:number, judge:number}, priced:boolean}} `priced` is false when a model has no row. */
export function priceCuUsage(data) {
  const c = data?.cumulative ?? {};
  const rt = realtimePriceFor(data?.model);
  const realtime = rt
    ? (n(c.inputTextTokens) * rt.textIn + n(c.inputAudioTokens) * rt.audioIn + n(c.inputImageTokens) * rt.imageIn
      + n(c.outputTextTokens) * rt.textOut + n(c.outputAudioTokens) * rt.audioOut) / M
    : 0;
  let judge = 0;
  let judgePriced = true;
  if (data?.judge) {
    const jr = realtimePriceFor(data.judge.model);
    if (jr) judge = (n(data.judge.inputTokens) * jr.textIn + n(data.judge.outputTokens) * jr.textOut) / M;
    else judgePriced = false;
  }
  return { usd: realtime + judge, parts: { realtime, judge }, priced: Boolean(rt) && judgePriced };
}

/**
 * Books the growth of a session's priced total through `book(deltaUsd)`: when it reached `minDeltaUsd`, or when
 * `maxIntervalMs` passed since the last booking and there is any delta. `flush()` books the rest. Never books a
 * negative delta; the sum of booked deltas equals roundUsd(final total).
 */
export function createCostMeter({ price = priceCuUsage, book, minDeltaUsd = 0.01, maxIntervalMs = 10000, now = Date.now } = {}) {
  let total = 0;
  let booked = 0;
  let last = null;
  let lastBookAt = now();
  const bookDelta = () => {
    const delta = roundUsd(roundUsd(total) - booked);
    if (!(delta > 0)) return;
    booked = roundUsd(booked + delta);
    lastBookAt = now();
    book(delta);
  };
  return {
    onUsage(data) {
      last = data;
      const usd = price(data)?.usd;
      if (Number.isFinite(usd) && usd > total) total = usd;
      const delta = roundUsd(roundUsd(total) - booked);
      if (delta >= minDeltaUsd || (delta > 0 && now() - lastBookAt >= maxIntervalMs)) bookDelta();
    },
    flush: bookDelta,
    totalUsd: () => roundUsd(total),
    lastUsage: () => last,
  };
}
