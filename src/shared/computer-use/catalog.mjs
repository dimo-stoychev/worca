// src/shared/computer-use/catalog.mjs
// The realtime and judge models Computer use can run. Not agent models: PREDEFINED_MODELS never lists these.
// Ids are exactly the keys of REALTIME_PRICES (src/core/list-prices.mjs), so every listed model has a price.
import { REALTIME_PROVIDERS } from './protocol.mjs';

const m = (id, provider, role, label) => Object.freeze({ id, provider, role, label });

export const CU_MODELS = Object.freeze([
  m('gemini-3.1-flash-live-preview', 'gemini-live', 'realtime', 'Gemini 3.1 Flash Live (preview)'),
  m('gemini-4-live', 'gemini-live', 'realtime', 'Gemini 4 Live'),
  m('gemini-2.5-flash-lite', 'gemini-live', 'judge', 'Gemini 2.5 Flash-Lite'),
  m('gpt-realtime', 'openai-realtime', 'realtime', 'GPT Realtime'),
  m('gpt-realtime-mini', 'openai-realtime', 'realtime', 'GPT Realtime Mini'),
  m('gpt-4.1-mini', 'openai-realtime', 'judge', 'GPT-4.1 mini'),
]);

export const DEFAULT_CU_MODEL = Object.freeze({ 'gemini-live': 'gemini-3.1-flash-live-preview', 'openai-realtime': 'gpt-realtime-mini' });
export const DEFAULT_CU_JUDGE = Object.freeze({ 'gemini-live': 'gemini-2.5-flash-lite', 'openai-realtime': 'gpt-4.1-mini' });

/** The catalog models of one provider and role ([] for an unknown provider). */
export function cuModelsFor(provider, role) {
  if (!REALTIME_PROVIDERS.includes(provider)) return [];
  return CU_MODELS.filter((x) => x.provider === provider && x.role === role);
}
