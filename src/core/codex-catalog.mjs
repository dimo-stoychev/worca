// src/core/codex-catalog.mjs — Codex built-in model discovery from Codex CLI's local models_cache.json,
// with CODEX_PRICES as the deterministic static fallback.
// Zero-core-cycle leaf: imports only node built-ins, list-prices.mjs, model-env.mjs and role-defaults.mjs (itself a
// leaf) so config.mjs, settings.mjs, engines/codex.mjs and UI routes can all share one live view without circular imports.
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { CODEX_PRICES, CODEX_DEFAULT_MODEL } from './list-prices.mjs';
import { CODEX_EFFORTS, CODEX_DEFAULT_EFFORTS } from './model-env.mjs';
import { deriveCodexRoleDefaults } from './role-defaults.mjs';

const CODEX_EFFORT_SET = new Set(CODEX_EFFORTS);

/** A models_cache.json fetched longer ago than this (its `fetched_at`, else the file's mtime) is stale: its rows still
 *  count, but a built-in it leaves out is no longer hidden for that. codex refetches the file each time it starts. */
export const CODEX_CACHE_STALE_MS = 7 * 24 * 60 * 60 * 1000;

let defaultIds = null;
/** The lower-cased ids Worca runs by default on Codex: CODEX_DEFAULT_MODEL and every Codex role default. The cache
 *  never hides one of them, so every picker and every "no model" spawn agree on one default. */
function codexDefaultIds() {
  return (defaultIds ??= new Set([CODEX_DEFAULT_MODEL, ...Object.values(deriveCodexRoleDefaults()).map((p) => p.model)]
    .map((id) => id.toLowerCase())));
}

/** Human-readable display label for a Codex model id when no display_name is cached. */
export function codexModelLabel(id) {
  const s = String(id || '');
  if (!/^gpt-/i.test(s)) return s;
  const [, version = '', ...rest] = s.split('-');
  const word = (w) => (w ? w[0].toUpperCase() + w.slice(1) : w);
  return `GPT-${version}${rest.length ? ` ${rest.map(word).join(' ')}` : ''}`;
}

// Each built-in's efforts as codex-cli 0.177.1's models_cache.json listed them (2026-12-12, levels outside CODEX_EFFORTS
// left out). A built-in not listed here takes CODEX_DEFAULT_EFFORTS: its support is unknown.
const CODEX_BUILTIN_EFFORTS = Object.freeze({
  'gpt-6.3-astra': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6.2-sol': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6.2-astra': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6.1-terra': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6.1-sol': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6-astra': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6-sol': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-6-luna': ['low', 'medium', 'high', 'xhigh', 'max'],
  'gpt-5.6-sol': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-5.6-terra': ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
  'gpt-5.6-luna': ['low', 'medium', 'high', 'xhigh', 'max'],
});

/** Deterministic static Codex built-ins derived from CODEX_PRICES (fallback when models_cache.json is absent). */
export const CODEX_BUILTIN_MODELS = Object.freeze(Object.keys(CODEX_PRICES).map((id) => Object.freeze({
  id, label: codexModelLabel(id), efforts: Object.freeze([...(CODEX_BUILTIN_EFFORTS[id] || CODEX_DEFAULT_EFFORTS)]),
})));

/**
 * Parse Codex CLI's `$CODEX_HOME/models_cache.json` document into model rows: the listed ones by priority, then
 * the hidden ones (`visibility: "hide"`, or any visibility other than `"list"` when present) by priority, marked
 * `cacheHidden: true` — kept, so a pick of one keeps resolving while pickers leave it out. One row per id (case
 * ignored; a listed row wins). Null when the document lists no model at all. Per-model `supported_reasoning_levels`
 * are narrowed to CODEX_EFFORTS: a list with none of them (`[]`, or only levels such as `none`) gives no efforts (the
 * spawn then sends none); no list at all (support unknown) gives CODEX_DEFAULT_EFFORTS. Pure; never throws.
 * @param {string|object} raw
 * @returns {Array<{id:string, label:string, efforts:readonly string[], contextWindow?:number, cacheHidden?:true}>|null}
 */
export function parseCodexModelsCache(raw) {
  let doc = raw;
  if (typeof raw === 'string') {
    try { doc = JSON.parse(raw); } catch { return null; }
  }
  if (!doc || typeof doc !== 'object' || !Array.isArray(doc.models)) return null;
  const ranked = [];
  for (let i = 0; i < doc.models.length; i += 1) {
    const m = doc.models[i];
    if (!m || typeof m !== 'object') continue;
    const id = typeof m.slug === 'string' ? m.slug.trim() : '';
    if (!id) continue;
    const hidden = typeof m.visibility === 'string' && m.visibility !== 'list';
    const priority = typeof m.priority === 'number' && Number.isFinite(m.priority) ? m.priority : Number.MAX_SAFE_INTEGER;
    const label = (typeof m.display_name === 'string' && m.display_name.trim()) || codexModelLabel(id);
    const listed = Array.isArray(m.supported_reasoning_levels);
    const rawEfforts = listed
      ? m.supported_reasoning_levels.map((r) => (typeof r === 'string' ? r : r?.effort)).filter((e) => typeof e === 'string' && CODEX_EFFORT_SET.has(e))
      : [];
    const seenEffort = new Set();
    const efforts = [];
    for (const e of rawEfforts) if (!seenEffort.has(e)) { seenEffort.add(e); efforts.push(e); }
    const contextWindow = Number.isInteger(m.context_window) && m.context_window > 0 ? m.context_window : null;
    ranked.push({
      hidden,
      priority,
      order: i,
      row: Object.freeze({
        id,
        label,
        efforts: Object.freeze(listed ? efforts : [...CODEX_DEFAULT_EFFORTS]),
        ...(contextWindow ? { contextWindow } : {}),
        ...(hidden ? { cacheHidden: true } : {}),
      }),
    });
  }
  ranked.sort((a, b) => (a.hidden - b.hidden) || (a.priority - b.priority) || (a.order - b.order));
  const out = [];
  const seen = new Set();
  for (const item of ranked) {
    const lc = item.row.id.toLowerCase();
    if (seen.has(lc)) continue;
    seen.add(lc);
    out.push(item.row);
  }
  return out.some((r) => !r.cacheHidden) ? Object.freeze(out) : null;
}

/** Resolve the Codex home to read models_cache.json from. Under `node:test`, skips the real `~/.codex`
 *  unless `CODEX_HOME` (or an explicit `codexHome`) is set, so unit tests never depend on host machine state. */
function resolveCodexHome({ codexHome, env = process.env } = {}) {
  if (typeof codexHome === 'string' && codexHome.trim()) return codexHome.trim();
  if (typeof env?.CODEX_HOME === 'string' && env.CODEX_HOME.trim()) return env.CODEX_HOME.trim();
  if (env?.NODE_TEST_CONTEXT) return null;
  const home = (typeof env?.HOME === 'string' && env.HOME.trim()) || homedir();
  return home ? join(home, '.codex') : null;
}

let cacheEntry = null; // { key, rows, fetchedAt }

/** `$CODEX_HOME/models_cache.json` as `{ rows, fetchedAt }` (codex's `fetched_at`, else the file's mtime, in ms),
 *  cached by path + mtime + size; null when absent or unusable. Never throws. */
function readCacheEntry(opts = {}) {
  const dir = resolveCodexHome(opts);
  if (!dir) return null;
  const file = join(dir, 'models_cache.json');
  let st;
  try { st = statSync(file); } catch { return null; }
  if (!st.isFile()) return null;
  const key = `${file}\0${st.mtimeMs}\0${st.size}`;
  if (!cacheEntry || cacheEntry.key !== key) {
    let doc = null;
    try { doc = JSON.parse(readFileSync(file, 'utf8')); } catch { doc = null; }
    const fetched = typeof doc?.fetched_at === 'string' ? Date.parse(doc.fetched_at) : NaN;
    cacheEntry = { key, rows: parseCodexModelsCache(doc), fetchedAt: Number.isFinite(fetched) ? fetched : st.mtimeMs };
  }
  return cacheEntry.rows ? cacheEntry : null;
}

/** Read `$CODEX_HOME/models_cache.json` into parseCodexModelsCache's rows (hidden ones included). Never throws; null
 *  when unavailable. */
export function readCodexModelsCache(opts = {}) {
  return readCacheEntry(opts)?.rows ?? null;
}

/**
 * Live Codex built-in models: when `$CODEX_HOME/models_cache.json` is present, Codex's listed models in priority
 * order with their live labels and per-model efforts, then the ones it hides, then the CODEX_PRICES models it does
 * not name. Hidden rows carry `cacheHidden: true`: kept in the catalog so existing pins and runs keep resolving,
 * left out of pickers. A CODEX_PRICES model the cache does not name is hidden only while the cache is fresh
 * (CODEX_CACHE_STALE_MS). A model Worca runs by default (codexDefaultIds) is never hidden.
 * Falls back to `CODEX_BUILTIN_MODELS` when no cache file is available. `opts.now` is for tests.
 */
export function codexBuiltinModels(opts = {}) {
  const entry = readCacheEntry(opts);
  if (!entry) return CODEX_BUILTIN_MODELS;
  const fresh = (opts.now ?? Date.now()) - entry.fetchedAt <= CODEX_CACHE_STALE_MS;
  const defaults = codexDefaultIds();
  const shown = (m) => {
    if (!m.cacheHidden || !defaults.has(m.id.toLowerCase())) return m;
    const { cacheHidden: _hidden, ...row } = m;
    return Object.freeze(row);
  };
  const rows = entry.rows.map(shown);
  const seen = new Set(rows.map((m) => m.id.toLowerCase()));
  for (const m of CODEX_BUILTIN_MODELS) {
    if (!seen.has(m.id.toLowerCase())) rows.push(fresh ? shown(Object.freeze({ ...m, cacheHidden: true })) : m);
  }
  return Object.freeze(rows);
}

/** True when `id` is any known Codex built-in (live models_cache.json or static CODEX_PRICES), case-insensitive. */
export function isCodexBuiltinId(id, opts = {}) {
  const lc = typeof id === 'string' ? id.trim().toLowerCase() : '';
  if (!lc) return false;
  if (Object.hasOwn(CODEX_PRICES, lc)) return true;
  return codexBuiltinModels(opts).some((m) => m.id.toLowerCase() === lc);
}

export function _resetCodexCatalogCacheForTests() { cacheEntry = null; }
