// src/core/pr-status-read.mjs
// The one read-through behind every list and run PR read. A recorded merged PR is answered from the record; a stored
// answer still held is answered from the shared store (pr-status-cache.mjs); one lookup per key is in flight in this
// process; while the host's limit window is open nothing is asked (host-rate-limit.mjs); a host answer is stored. A
// failure writes no answer, except on a project no PR host here can read: that is "no PR". lookupPrForBranch stays the
// uncached read for callers that need fresh truth.

import { lookupPrForBranch, branchPushedTo, projectHasPrHost, projectHost } from './git-info.mjs';
import { limitTracking, limitBlocked, readLimitKey } from './host-rate-limit.mjs';
import {
  prStatusKey, prStatusNow, readPrStatus, writePrStatus, markUnread, forgetPrStatus, entryFresh,
  singleFlight, derivePr, stamp, storeTracking,
} from './pr-status-cache.mjs';

/** The host a lookup asks: the PR URL's, else the project's base remote's (memoised per project); null when unknown. */
export async function lookupHostOf({ projectDir, prUrl = null }) {
  if (prUrl) { try { return new URL(prUrl).hostname; } catch { /* not a URL: the remote decides */ } }
  return projectHost(projectDir);
}

/** A lookup's PR as a store entry: the open or merged PR, or the closed one behind "no PR". */
function entryOf(pr, { withVerdict, noRemote }) {
  const { verdict, ...rest } = pr || {};
  const live = pr && pr.state !== 'CLOSED' ? rest : null;
  return { checkedAt: prStatusNow(), live, closed: pr && !live ? rest : null,
    ...(withVerdict && live?.state === 'OPEN' ? { verdict: verdict ?? null } : {}),
    ...(noRemote ? { noRemote: true } : {}) };
}

/**
 * The PR of `head` in `projectDir` for a list or run read. `prUrl` and `known` are the recorded PR (the DB's);
 * `runEndedAt` (ms, null while the run is live) sets how long "no PR" holds. Never throws.
 *   { ok:true, pr, from:'recorded'|'store'|'host' }
 *   { ok:false, reason, retryAt?, last, unknown } — `last` is the recorded PR, else the store's; `unknown` says a PR
 *   could exist (a pushed branch, a host, nothing recorded) and nothing was ever read.
 */
export async function readPrStatusFor({ projectDir, head, prUrl = null, known = null, runEndedAt = null, withVerdict = false, includeClosed = false } = {}) {
  if (known?.state === 'MERGED') return { ok: true, pr: known, from: 'recorded' };
  const key = prStatusKey({ projectDir, head, prUrl });
  const view = { includeClosed, withVerdict };
  const recorded = !!(known || prUrl);
  // A stored open answer read without its verdict cannot serve a caller that wants one.
  const usable = (e) => !!e && entryFresh(e, { now: prStatusNow(), runEndedAt })
    && !(withVerdict && e.live?.state === 'OPEN' && !('verdict' in e));
  const first = readPrStatus(key);
  if (usable(first)) return { ok: true, pr: derivePr(first, view), from: 'store' };

  let pushedP = null;
  const pushed = () => (pushedP ||= branchPushedTo(projectDir, head).then(Boolean));
  const res = await singleFlight(key && `${key}\0${withVerdict ? 'v' : ''}`, async () => {
    const stored = readPrStatus(key);             // another process may have answered meanwhile
    if (usable(stored)) return { ok: true, entry: stored, from: 'store' };
    if (limitTracking()) {
      const blocked = limitBlocked(readLimitKey(await lookupHostOf({ projectDir, prUrl })));
      if (blocked) return { ok: false, reason: 'rate-limited', retryAt: blocked.until };
    }
    // A never-pushed branch holds its answer a day (only worth a git call when there is a store to hold it).
    const noRemote = !recorded && storeTracking() && !(await pushed());
    const startedAt = stamp();                    // a PR write by Worca after this makes the answer stale
    const got = await lookupPrForBranch({ projectDir, head, prUrl, withVerdict, includeClosed: true });
    // A failed lookup on a project no PR host here can read is "no PR", held like any answer.
    if (!got.ok && (recorded || ['rate-limited', 'gh-unavailable'].includes(got.reason) || (await projectHasPrHost(projectDir)))) return got;
    const entry = entryOf(got.ok ? got.pr : null, { withVerdict, noRemote });
    await writePrStatus(key, entry, { startedAt });
    return { ok: true, entry, from: 'host' };
  });
  if (res.ok) return { ok: true, pr: derivePr(res.entry, view), from: res.from };

  const stored = readPrStatus(key);
  const answered = Number.isFinite(stored?.checkedAt);
  const last = known || (answered ? derivePr(stored, view) : null);
  // 'gh-unavailable': no host can answer for this project, so there is nothing to be unsure about.
  const unknown = !recorded && !answered && res.reason !== 'gh-unavailable' && !!projectDir && !!head && (await pushed());
  if (unknown) await markUnread(key);
  return { ok: false, reason: res.reason, ...(res.retryAt ? { retryAt: res.retryAt } : {}), last, unknown };
}

/** For readers that never ask the host (CLI, Chat's run tools): was a PR possible here and never read? Sync. */
export function prUnknownFromStore({ projectDir, head }) {
  const e = readPrStatus(prStatusKey({ projectDir, head }));
  return !!e && !Number.isFinite(e.checkedAt) && Number.isFinite(e.unreadSince);
}

/**
 * A run on `head` just ended: its stored answers predate it, so the next read asks; until one answers, a pushed
 * branch with no recorded PR, on a project a PR host can read, reads "PR status unknown". Never throws.
 */
export async function onRunEnded({ projectDir, head, prUrl = null } = {}) {
  if (!projectDir || !head || !storeTracking()) return;
  try {
    await forgetPrStatus({ projectDir, head, url: prUrl });
    if (!prUrl && (await branchPushedTo(projectDir, head)) && (await projectHasPrHost(projectDir))) await markUnread(prStatusKey({ projectDir, head }));
  } catch (err) { console.error(`[worca] PR status after run end: ${err?.message || err}`); }
}
