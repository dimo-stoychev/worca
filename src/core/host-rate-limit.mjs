// src/core/host-rate-limit.mjs
// The limit windows every Worca process on this machine honours. When a host says its limit is used up, the reset
// time is written to <worcaHome>/pr/host-limits.json, one window per `${host}:${resource}` (GitHub and GitHub
// Enterprise: 'graphql' and 'core'; Bitbucket and Azure DevOps: 'api'). Read-only calls check it first and make no
// request until then; writes are never held. Nothing here throws. Without a Worca home (no WORCA_HOME under node
// --test) or while suspended (a scripted test runner) every call is a no-op: limitBlocked is null and a noted window
// is returned, never stored.

import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-atomic.mjs';
import { worcaHome } from './projects.mjs';
import { isAzureHost, AZURE_HOST } from '../shared/azure-remote.mjs';
import { BITBUCKET_HOST } from '../shared/bitbucket-remote.mjs';

const MIN_WINDOW_MS = 5_000;
const MAX_WINDOW_MS = 3_600_000;
const FALLBACK_MS = 15 * 60_000;
const SECONDARY_MS = 60_000;
const BITBUCKET_API_HOST = 'api.bitbucket.org';

let _dir = null;
let _suspended = false;
let _now = () => Date.now();
const _probes = new Map();

/** <worcaHome>/pr/host-limits.json (or the test override's host-limits.json), or null without a Worca home. */
export function limitsPath() {
  try { return join(_dir || join(worcaHome(), 'pr'), 'host-limits.json'); } catch { return null; }
}

const activePath = () => (_suspended ? null : limitsPath());
const keyOf = (host, resource) => (host && resource ? `${String(host).toLowerCase()}:${resource}` : null);

/** Are windows kept at all (a Worca home, not suspended)? Lets a caller skip work that only feeds the file. */
export const limitTracking = () => activePath() !== null;

/**
 * The window a READ of `host` counts against: Bitbucket's API host, the one Azure DevOps host, else GitHub (or GitHub
 * Enterprise) GraphQL. `host` may be a remote's, a PR URL's or an API URL's.
 */
export function readLimitKey(host) {
  const h = String(host || '').toLowerCase();
  if (h === BITBUCKET_HOST || h === BITBUCKET_API_HOST) return { host: BITBUCKET_API_HOST, resource: 'api' };
  if (isAzureHost(h)) return { host: AZURE_HOST, resource: 'api' };
  return { host: h || null, resource: 'graphql' };
}

/** readLimitKey of a PR URL's host; null for a URL that does not parse. */
export function readLimitKeyOfPrUrl(prUrl) {
  try { return readLimitKey(new URL(String(prUrl)).hostname); } catch { return null; }
}

function readState(path) {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'));
    return v && typeof v === 'object' && v.v === 1 ? v : { v: 1 };
  } catch { return { v: 1 }; }
}

/** { until } while the host's resource is used up, else null. */
export function limitBlocked({ host, resource } = {}, { now = _now() } = {}) {
  const key = keyOf(host, resource);
  const path = key ? activePath() : null;
  if (!path) return null;
  const w = readState(path)[key];
  return w && Number.isFinite(w.until) && now < w.until ? { until: w.until } : null;
}

/** A Retry-After value (delta seconds or an HTTP date) as ms since the epoch; null when it is neither. */
export function parseRetryAfter(value, { now = _now() } = {}) {
  const s = String(value ?? '').trim();
  if (/^\d+$/.test(s)) return now + Number(s) * 1000;
  if (!/^[A-Za-z]{3,},? /.test(s)) return null;   // an HTTP date opens with its weekday
  const at = Date.parse(s);
  return Number.isFinite(at) ? at : null;
}

/**
 * Record that the host's resource is used up: until Retry-After, else `resetAt` (ms), else for `fallbackMs`. Clamped
 * to 5 s … 60 min from now; a longer window already on file is never shortened. No lock: two writers race to
 * near-equal values. → { until }.
 */
export function noteLimited({ host, resource } = {}, { retryAfter = null, resetAt = null, fallbackMs = FALLBACK_MS, now = _now(), source = null } = {}) {
  const after = parseRetryAfter(retryAfter, { now });
  const raw = after ?? (Number.isFinite(resetAt) ? resetAt : now + fallbackMs);
  const until = Math.min(Math.max(raw, now + MIN_WINDOW_MS), now + MAX_WINDOW_MS);
  const key = keyOf(host, resource);
  const path = key ? activePath() : null;
  if (!path) return { until };
  try {
    const state = readState(path);
    const prev = state[key];
    if (prev && Number.isFinite(prev.until) && prev.until >= until) return { until: prev.until };
    for (const [k, w] of Object.entries(state)) if (k !== 'v' && !(w?.until > now)) delete state[k];
    state[key] = { until, at: now, source: source || (after != null ? 'retry-after' : Number.isFinite(resetAt) ? 'reset' : 'fallback') };
    writeJsonAtomic(path, state);
  } catch { /* a window that cannot be written only costs one more call */ }
  return { until };
}

/** Does gh's stderr (or an API message) say a rate limit was hit? One definition for every caller. */
export function isRateLimitText(text) {
  return /rate.?limit|secondary rate|abuse detection/i.test(String(text || ''));
}

/**
 * When the host's resource resets (ms): gh gives no reset for a GraphQL limit, so ask `GET rate_limit` (it does not
 * count against the limit, and is never held). Remaining > 0 there means a secondary limit: one minute. null when it
 * cannot be read. `run(args)` runs gh; calls that hit the limit together share one probe per host and resource.
 */
export function probeGhReset({ host, resource }, run) {
  const key = keyOf(host, resource);
  const running = _probes.get(key);
  if (running) return running;
  const probe = (async () => {
    try {
      const p = await run(['api', 'rate_limit', '--hostname', host]);
      const r = p.ok ? JSON.parse(p.stdout).resources?.[resource] : null;
      if (r && r.remaining > 0) return _now() + SECONDARY_MS;
      return r && Number.isFinite(r.reset) ? r.reset * 1000 : null;
    } catch { return null; }
  })().finally(() => _probes.delete(key));
  _probes.set(key, probe);
  return probe;
}

/** A read refused without (or answered by) the host's limit. `status` 429, so every forge classifier reads rate-limit. */
export class RateLimitedError extends Error {
  constructor({ host, resource, retryAt, message = null }) {
    super(message || `${host} rate limit reached: Worca waits until ${new Date(retryAt).toISOString()}`);
    this.name = 'RateLimitedError';
    this.kind = 'rate-limited';
    this.status = 429;
    this.host = host;
    this.resource = resource;
    this.retryAt = retryAt;
  }
}

export const _testing = {
  useDir(dir) { _dir = dir || null; if (dir) _suspended = false; },
  suspend() { _suspended = true; },
  /** What git-info's scripted runner calls: a test that named a dir (useDir) keeps its windows. */
  suspendUnlessDir() { if (!_dir) _suspended = true; },
  resume() { _suspended = false; },
  /** Drop every recorded window of the active file. */
  clear() { const path = activePath(); if (path) rmSync(path, { force: true }); },
  reset() { _dir = null; _suspended = false; _now = () => Date.now(); _probes.clear(); },
  setNow(fn) { _now = typeof fn === 'function' ? fn : () => Date.now(); },
};
