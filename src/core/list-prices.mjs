// src/core/list-prices.mjs
// Anthropic list prices for the built-in model ids, in USD per MILLION tokens.
// A zero-import leaf so both config.mjs (the chat footer's live estimate) and the
// credential broker (src/broker/usage.mjs: per-person budgets) price from one table.
//
// From Anthropic's published pricing (platform.claude.com/docs/en/pricing — snapshot
// 2026-06-24; Opus 5.5 added 2026-09-22, Sonnet 5.5 2026-09-28, Haiku 5.5 2026-10-07, Fable 5.2 2026-11-21,
// Mythos 5.2 and 5.1 2026-11-28 at their Fable twins' prices).
// `[1m]` twins and dated ids resolve to their base row (the long-context premium is
// not modelled). Haiku 5.5 is priced by prompt length; its row is the prompts-up-to-
// 100k tier, and prompts over 100k (5× every rate: $0.50 / $2.50) are under-priced
// here. cacheWrite = 1.25× input (5-minute TTL), cacheWrite1h = 2× input, cacheRead =
// 0.1× input except Fable/Mythos 5.1 and 5.2 (0.025×) and Opus 5.5 (0.05×). Refresh by hand when
// Anthropic moves a price.
export const PREDEFINED_LIST_PRICES = Object.freeze({
  'claude-fable-5-2':  { input: 8,  output: 40, cacheRead: 0.2,  cacheWrite: 10,   cacheWrite1h: 16 },
  'claude-fable-5-1':  { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5, cacheWrite1h: 20 },
  'claude-mythos-5-2': { input: 8,  output: 40, cacheRead: 0.2,  cacheWrite: 10,   cacheWrite1h: 16 },
  'claude-mythos-5-1': { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5, cacheWrite1h: 20 },
  'claude-opus-5-5':   { input: 4,  output: 20, cacheRead: 0.2,  cacheWrite: 5,    cacheWrite1h: 8 },
  'claude-opus-5':     { input: 5,  output: 25, cacheRead: 0.5,  cacheWrite: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-8':   { input: 5,  output: 25, cacheRead: 0.5,  cacheWrite: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-7':   { input: 5,  output: 25, cacheRead: 0.5,  cacheWrite: 6.25, cacheWrite1h: 10 },
  'claude-opus-4-6':   { input: 5,  output: 25, cacheRead: 0.5,  cacheWrite: 6.25, cacheWrite1h: 10 },
  'claude-sonnet-5-5': { input: 2,  output: 10, cacheRead: 0.2,  cacheWrite: 2.5,  cacheWrite1h: 4 },
  'claude-sonnet-5':   { input: 2,  output: 10, cacheRead: 0.2,  cacheWrite: 2.5,  cacheWrite1h: 4 },
  'claude-sonnet-4-6': { input: 3,  output: 15, cacheRead: 0.3,  cacheWrite: 3.75, cacheWrite1h: 6 },
  'claude-haiku-5-5':  { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125, cacheWrite1h: 0.2 },
  'claude-haiku-4-5':  { input: 1,  output: 5,  cacheRead: 0.1,  cacheWrite: 1.25, cacheWrite1h: 2 },
});

// OpenAI's API list prices (developers.openai.com/api/docs/pricing, standard tier, short context — snapshot
// 2026-12-12) as [input, output] or [input, output, cachedInput], USD per million tokens. Cached input is 0.1×
// input unless a third value says otherwise. gpt-5.3-codex-spark is not on that page; its row is the earlier estimate.
export const CODEX_PRICES = Object.freeze({
  'gpt-6.3-astra': [8, 40, 0.4],
  'gpt-6.2-sol': [2, 10, 0.1],
  'gpt-6.2-astra': [8, 40, 0.4],
  'gpt-6.1-terra': [1, 5, 0.05],
  'gpt-6.1-sol': [2, 10, 0.1],
  'gpt-6-astra': [10, 50],
  'gpt-6-sol': [2, 10],
  'gpt-6-luna': [0.1, 0.5],
  'gpt-5.6-sol': [4, 20],
  'gpt-5.6-terra': [2, 12],
  'gpt-5.6-luna': [0.2, 1.2],
  'gpt-5.5': [5, 30],
  'gpt-5.3-codex-spark': [0.5, 3],
});

/** The model a codex spawn runs when worca names none: codex's own bundled default (GPT-6.2 Sol since
 *  codex-cli ~0.174, priority-1 in its bundled catalog; 0.153.4's was GPT-6.1 Sol). It lives in this
 *  zero-import leaf so pure modules (role-defaults.mjs) can read it; engines/codex.mjs re-exports it. */
export const CODEX_DEFAULT_MODEL = 'gpt-6.2-sol';

/** The cached-input rate of a CODEX_PRICES row. */
export function codexCachedRate(row) {
  return Number.isFinite(row?.[2]) ? row[2] : row[0] / 10;
}

/** Ids whose list price depends on the prompt's length: past `aboveTokens` every rate is `multiplier`× the row above
 *  (the row is the short-prompt tier). Display facts only (model-tiers.mjs) — the cost estimates keep the row. */
export const LONG_PROMPT_PRICING = Object.freeze({
  'claude-haiku-5-5': Object.freeze({ aboveTokens: 100_000, multiplier: 5 }),
});

/** The list-price row for a model id (`[1m]` twins and dated ids map to their base), or null. */
export function listPriceFor(modelId) {
  const id = typeof modelId === 'string' ? modelId.trim().toLowerCase() : '';
  if (!id) return null;
  const base = id.replace(/\[1m\]$/, '').replace(/-\d{8}$/, '');
  return PREDEFINED_LIST_PRICES[base] ?? null;
}

// Realtime and judge models for Computer use (docs/computer-use.md), USD per MILLION tokens. These are NOT agent models
// and are kept out of PREDEFINED_MODELS. Rows follow the vendors' published pricing pages (ai.google.dev/gemini-api/docs/pricing,
// openai.com/api/pricing) as of `snapshot`. The Gemini rows were read from ai.google.dev/gemini-api/docs/pricing (the .md.txt twin of
// that page carries the tables) on 2026-12-17; the OpenAI rows are older, JS-rendered figures. Re-verify each
// figure against `source` and refresh by hand when a vendor moves a price. Output prices include thinking tokens. A judge row prices
// audio and image input at its text rate (the judge takes text only). `cachedIn` is the cached text-input rate.
export const REALTIME_PRICES = Object.freeze({
  'gemini-3.1-flash-live-preview': Object.freeze({
    provider: 'gemini-live', textIn: 0.75, audioIn: 3, imageIn: 1, textOut: 4.5, audioOut: 12,
    snapshot: '2026-12-17', source: 'https://ai.google.dev/gemini-api/docs/pricing',
  }),
  'gemini-4-live': Object.freeze({
    provider: 'gemini-live', textIn: 0.75, audioIn: 3, imageIn: 1, textOut: 4.5, audioOut: 12,
    snapshot: '2026-12-17', source: 'https://ai.google.dev/gemini-api/docs/pricing',
  }),
  'gemini-2.5-flash-lite': Object.freeze({
    provider: 'gemini-live', textIn: 0.1, audioIn: 0.1, imageIn: 0.1, textOut: 0.4, audioOut: 0.4,
    snapshot: '2026-12-16', source: 'https://ai.google.dev/gemini-api/docs/pricing',
  }),
  'gpt-realtime': Object.freeze({
    provider: 'openai-realtime', textIn: 4, audioIn: 32, imageIn: 5, textOut: 16, audioOut: 64, cachedIn: 0.4,
    snapshot: '2026-12-16', source: 'https://openai.com/api/pricing/',
  }),
  'gpt-realtime-mini': Object.freeze({
    provider: 'openai-realtime', textIn: 0.6, audioIn: 10, imageIn: 0.8, textOut: 2.4, audioOut: 20, cachedIn: 0.06,
    snapshot: '2026-12-16', source: 'https://openai.com/api/pricing/',
  }),
  'gpt-4.1-mini': Object.freeze({
    provider: 'openai-realtime', textIn: 0.4, audioIn: 0.4, imageIn: 0.4, textOut: 1.6, audioOut: 1.6, cachedIn: 0.1,
    snapshot: '2026-12-16', source: 'https://openai.com/api/pricing/',
  }),
});

/** The REALTIME_PRICES row for a model id, or null. */
export function realtimePriceFor(modelId) {
  const id = typeof modelId === 'string' ? modelId.trim().toLowerCase() : '';
  return Object.hasOwn(REALTIME_PRICES, id) ? REALTIME_PRICES[id] : null;
}
