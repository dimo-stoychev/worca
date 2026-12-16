// src/core/pr-status-cache.mjs
// The PR status per project dir + branch (+ recorded PR URL) that every Worca process on this machine shares:
// <worcaHome>/pr/status.json. Reads are lock-free (the file is replaced by an atomic rename); writes re-read and merge
// under a short lock, and the newer answer wins. How long an answer holds is entryFresh. Worca's own PR writes leave a
// dated "forgotten" mark per PR URL and branch, so a lookup that started before them never stores its stale answer
// (forgetPrStatus, writePrStatus's startedAt). An entry is "answered" once it has `checkedAt`; one with only
// `unreadSince` says a PR could exist and nothing is known yet. Nothing here throws. Without a Worca home or while
// suspended (a scripted test runner) it keeps nothing: in-process single-flight only.

import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeJsonAtomic } from './json-atomic.mjs';
import { withLock } from './metrics/lock.mjs';
import { worcaHome } from './projects.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const OPEN_TTL_MS = 10 * MIN;
const PRUNE_MS = 35 * DAY;
const MAX_ENTRIES = 5_000;
const LOCK_WAIT_MS = 2_000;
const FORGOTTEN_MS = DAY;           // a mark only has to outlive the slowest lookup in flight

let _dir = null;
let _suspended = false;
let _now = () => Date.now();
let _memo = null;                   // { path, ino, mtimeMs, size, entries }: a rename changes the inode
let _queue = Promise.resolve();     // this process's writes, one at a time: the lock is then only contended across processes
let _stamp = 0;
let _busyUntil = 0;                 // after a lock timeout the answers queued behind it are skipped, not waited for in turn
let _logged = false;
const _flights = new Map();

/** <worcaHome>/pr/status.json (or the test override's status.json), or null without a Worca home. */
export function prStatusPath() {
  try { return join(_dir || join(worcaHome(), 'pr'), 'status.json'); } catch { return null; }
}

const activePath = () => (_suspended ? null : prStatusPath());

/** Is anything kept at all (a Worca home, not suspended)? Lets a caller skip work that only feeds the store. */
export const storeTracking = () => activePath() !== null;

/** The store's clock: `checkedAt`, the holding times and pruning (faked by _testing.setNow). */
export const prStatusNow = () => _now();

/** Wall-clock ms, strictly increasing in this process: orders a lookup's start against a forget in the same ms. */
export function stamp() {
  _stamp = Math.max(Date.now(), _stamp + 0.001);
  return _stamp;
}

const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

/** `{ entries, forgotten }` of the file; `forgotten` maps `url:{url}` / `head:{dir}#{head}` to when Worca wrote. */
function readFile(path) {
  try {
    const v = JSON.parse(readFileSync(path, 'utf8'));
    if (v && v.v === 1 && isMap(v.entries)) return { entries: v.entries, forgotten: isMap(v.forgotten) ? v.forgotten : {} };
  } catch { /* missing or unreadable: empty */ }
  return { entries: {}, forgotten: {} };
}

/** Write the file, dropping marks older than a day. */
function saveFile(path, entries, forgotten) {
  const cutoff = Date.now() - FORGOTTEN_MS;
  const marks = Object.entries(forgotten).filter(([, at]) => Number.isFinite(at) && at >= cutoff);
  writeJsonAtomic(path, { v: 1, entries, ...(marks.length ? { forgotten: Object.fromEntries(marks) } : {}) });
}

/** The file's entries, re-parsed only when the file was replaced or changed. */
function loadEntries(path) {
  let st;
  try { st = statSync(path); } catch { return {}; }
  if (_memo && _memo.path === path && _memo.ino === st.ino && _memo.mtimeMs === st.mtimeMs && _memo.size === st.size) return _memo.entries;
  const { entries } = readFile(path);
  _memo = { path, ino: st.ino, mtimeMs: st.mtimeMs, size: st.size, entries };
  return entries;
}

// A key is `{dir}#{head}#{prUrl}`; a PR URL holds no '#', so the last one splits it off.
const urlOf = (key) => key.slice(key.lastIndexOf('#') + 1);
const branchPartOf = (key) => key.slice(0, key.lastIndexOf('#'));
const branchPart = (projectDir, head) => `${resolve(projectDir)}#${head}`;
const dated = (e) => e.checkedAt ?? e.unreadSince;

/** `{resolved project dir}#{head}#{prUrl or ''}`; null without a project dir or a head. No git call. */
export function prStatusKey({ projectDir, head, prUrl = null } = {}) {
  if (!projectDir || !head) return null;
  return `${branchPart(projectDir, head)}#${prUrl || ''}`;
}

/** The stored entry for `key` (answered or only marked unread), or null. Sync. */
export function readPrStatus(key) {
  const path = key ? activePath() : null;
  if (!path) return null;
  const e = loadEntries(path)[key];
  return isMap(e) && Number.isFinite(dated(e)) ? e : null;
}

/** Run `fn(file, path)` under the lock, after this process's earlier writes. A busy lock or an I/O error skips it;
 *  `skippable` (an answer, a mark: the next refresh asks again) is also skipped right after a lock timeout. */
function locked(path, fn, { skippable = true } = {}) {
  const run = async () => {
    if (skippable && Date.now() < _busyUntil) return;
    try {
      await withLock(`${path}.lock`, async () => fn(readFile(path), path), { timeoutMs: LOCK_WAIT_MS });
    } catch (err) {
      // The next refresh asks again; that is the whole cost.
      if (err?.code === 'LOCK_TIMEOUT') _busyUntil = Date.now() + LOCK_WAIT_MS;
      if (!_logged) { _logged = true; console.debug(`[worca] PR status not stored: ${err?.message || err}`); }
    }
  };
  _queue = _queue.then(run);
  return _queue;
}

/** Save `entries`, pruned: older than 35 days go, then the oldest past 5 000. */
function savePruned(path, entries, forgotten) {
  const cutoff = _now() - PRUNE_MS;
  let kept = Object.entries(entries).filter(([, e]) => isMap(e) && dated(e) >= cutoff);
  if (kept.length > MAX_ENTRIES) kept = kept.sort((a, b) => dated(b[1]) - dated(a[1])).slice(0, MAX_ENTRIES);
  saveFile(path, Object.fromEntries(kept), forgotten);
}

/** Did Worca write this PR or branch at or after `startedAt`, so `entry` (asked before) may be stale? */
function forgottenSince(forgotten, key, entry, startedAt) {
  const after = (mark) => Number.isFinite(forgotten[mark]) && startedAt <= forgotten[mark];
  return after(`head:${branchPartOf(key)}`)
    || [entry.live?.url, entry.closed?.url, urlOf(key)].some((u) => u && after(`url:${u}`));
}

/**
 * Store the answer `entry` under `key`: under the lock, re-read what other processes wrote and keep the newer answer
 * (checkedAt). `startedAt` (stamp()) is when the lookup behind it began: when Worca wrote its PR or branch at or after
 * that, the answer may predate the write and is not stored.
 */
export async function writePrStatus(key, entry, { startedAt = null } = {}) {
  const path = key ? activePath() : null;
  if (!path || !entry || !Number.isFinite(entry.checkedAt)) return;
  await locked(path, ({ entries, forgotten }) => {
    if (Number.isFinite(startedAt) && forgottenSince(forgotten, key, entry, startedAt)) return;
    const prev = entries[key];
    if (Number.isFinite(prev?.checkedAt) && prev.checkedAt > entry.checkedAt) return;
    savePruned(path, { ...entries, [key]: entry }, forgotten);
  });
}

/** Mark `key` as unread (a PR could exist, nothing is known) unless it already has an answer or a mark. */
export async function markUnread(key, { at = _now() } = {}) {
  const path = key ? activePath() : null;
  if (!path) return;
  const known = (e) => !!e && Number.isFinite(dated(e));
  if (known(loadEntries(path)[key])) return;   // the common repeat: no lock, no write
  await locked(path, ({ entries, forgotten }) => {
    if (!known(entries[key])) savePruned(path, { ...entries, [key]: { unreadSince: at } }, forgotten);
  });
}

/**
 * Drop what Worca's own write just made wrong: every entry about the PR at `url`, and every entry for branch `head` of
 * `projectDir`, and mark both forgotten now, so a lookup already in flight does not store its older answer. The next
 * lookup asks the host again.
 */
export async function forgetPrStatus({ projectDir = null, head = null, url = null } = {}) {
  const branch = projectDir && head ? branchPart(projectDir, head) : null;
  const path = (url || branch) ? activePath() : null;
  if (!path) return;
  const stale = (key, e) => (url && (e?.live?.url === url || e?.closed?.url === url || urlOf(key) === url))
    || (branch && branchPartOf(key) === branch);
  const at = stamp();
  await locked(path, ({ entries, forgotten }) => {
    const marks = { ...forgotten, ...(url ? { [`url:${url}`]: at } : {}), ...(branch ? { [`head:${branch}`]: at } : {}) };
    saveFile(path, Object.fromEntries(Object.entries(entries).filter(([k, e]) => !stale(k, e))), marks);
  }, { skippable: false });
}

/**
 * Is a stored answer still good? Merged is final. An open PR: 10 min. Closed only, or a never-pushed branch: a day. No
 * PR: by how long ago the run ended (under a day, or still live: 10 min; under a week: 1 h; older: a day).
 */
export function entryFresh(entry, { now = _now(), runEndedAt = null, noRemote = entry?.noRemote } = {}) {
  if (!entry || !Number.isFinite(entry.checkedAt)) return false;
  const { live, closed } = entry;
  if (live?.state === 'MERGED') return true;
  const age = Number.isFinite(runEndedAt) ? now - runEndedAt : 0;
  const ttl = live?.state === 'OPEN' ? OPEN_TTL_MS
    : (closed && !live) || noRemote ? DAY
      : age < DAY ? OPEN_TTL_MS : age < 7 * DAY ? HOUR : DAY;
  return now - entry.checkedAt < ttl;
}

/** One lookup per key at a time in this process: a second caller awaits the first call's promise. */
export function singleFlight(key, fn) {
  if (key == null) return fn();
  const running = _flights.get(key);
  if (running) return running;
  const p = Promise.resolve().then(fn).finally(() => { if (_flights.get(key) === p) _flights.delete(key); });
  _flights.set(key, p);
  return p;
}

/** A caller's PR from an entry, in lookupPrForBranch's shape (an OPEN PR carries `verdict` when asked, null when unread). */
export function derivePr(entry, { includeClosed = false, withVerdict = false } = {}) {
  if (!entry) return null;
  const { live } = entry;
  if (live) return { ...live, ...(withVerdict && live.state === 'OPEN' ? { verdict: entry.verdict ?? null } : {}) };
  return includeClosed ? (entry.closed || null) : null;
}

export const _testing = {
  useDir(dir) { _dir = dir || null; _memo = null; _busyUntil = 0; if (dir) _suspended = false; },
  suspend() { _suspended = true; },
  /** What git-info's scripted runner calls: a test that named a dir (useDir) keeps its store. */
  suspendUnlessDir() { if (!_dir) _suspended = true; },
  resume() { _suspended = false; },
  reset() { _dir = null; _suspended = false; _now = () => Date.now(); _memo = null; _logged = false; _busyUntil = 0; _flights.clear(); },
  setNow(fn) { _now = typeof fn === 'function' ? fn : () => Date.now(); },
};
