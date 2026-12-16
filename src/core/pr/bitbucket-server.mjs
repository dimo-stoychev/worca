// src/core/pr/bitbucket-server.mjs
// Pull requests on a SELF-HOSTED Bitbucket Server / Data Center (REST 1.0; fetch, no CLI), the PR half of Ship-it
// and Watch PR for a Bitbucket Server base remote, beside pr/bitbucket.mjs (Cloud) and pr/azure.mjs. git-info.mjs
// dispatches here by forge ('bitbucket-server', hosts from WORCA_BB_SERVER_HOSTS), and every answer keeps that
// module's shapes and export names.
//
// Auth (bitbucket-server-credentials.mjs): the Bearer HTTP access token from WORCA_BB_SERVER_TOKEN (or split
// _READ_TOKEN/_WRITE_TOKEN); the header only ever goes to an allow-listed Bitbucket Server host. Scope: no fork
// PRs, and no comment/thread WRITE side (replyToThread, prComment answer "not supported"), but PR Watch and the
// checks read ARE implemented (#1792) from the PR detail, the per-commit build status, the activities feed,
// /compare/commits and the PR's merge check (mergeability).
//
// /** @typedef {import('./azure.mjs').PrCreateResult} PrCreateResult */
import { readBitbucketServerCredentials, bitbucketServerHosts, isBitbucketServerHost } from '../bitbucket-server-credentials.mjs';
import { parseBitbucketServerPrUrl, bitbucketServerPrUrl } from '../../shared/bitbucket-server-remote.mjs';
import { limitBlocked, noteLimited, readLimitKey, RateLimitedError, _testing as limitsTesting } from '../host-rate-limit.mjs';

export { parseBitbucketServerPrUrl };

export const BITBUCKET_SERVER_TIMEOUT_MS = 20_000;
const STATE = { OPEN: 'OPEN', MERGED: 'MERGED', DECLINED: 'CLOSED' };   // SUPERSEDED is a Cloud state, not Server's
const enc = encodeURIComponent;
// A branch lookup reads at most this many pages: `at` + `direction=OUTGOING` already narrow the listing to one
// branch's PRs, so the ceiling only bounds a server that ignores the filter.
const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/** The refusal when a branch would be pushed to another repository than a Bitbucket Server base. */
export function forkRefusal(baseRepo) {
  return `Bitbucket Server pull requests between repositories (forks) are not supported yet; push to ${baseRepo?.name || 'the base remote'}.`;
}

/** A base remote (listRemotes: { host, owner, repo, … }) or a parsed PR URL ({ host, key, slug }) → REST coords.
 *  Prefer `repo` over `slug`: a listRemotes entry's `slug` is the QUALIFIED remote-repo-slug ("host/owner/repo",
 *  remoteRepoSlug) and using it corrupts the REST path; `slug` appears alone only on a parsed PR URL. */
const coordsOf = (p) => ({ host: p?.host, key: p?.key || p?.owner, slug: p?.repo || p?.slug });
const apiRepo = (c, tail = '') => `https://${c.host}/rest/api/1.0/projects/${enc(c.key)}/repos/${enc(c.slug)}${tail}`;

function fail(kind, message, extra = {}) { const e = new Error(message); Object.assign(e, { kind }, extra); return e; }

// Merge-check verdicts per commit pair: a bounded memo, like pr/bitbucket.mjs, so a watch poll does not ask again
// for an unchanged PR.
const MEMO_MAX = 500;
const mergeMemo = new Map();
const remember = (map, key, value) => { if (map.size >= MEMO_MAX) map.clear(); map.set(key, value); return value; };
const SHA_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;

let _fetch = (...a) => globalThis.fetch(...a);
export const _testing = {
  // A scripted fetch sees today's calls: no limit window, unless a test names a dir (host-rate-limit useDir).
  setFetch(fn) { _fetch = fn; mergeMemo.clear(); limitsTesting.suspendUnlessDir(); },
  reset() { _fetch = (...a) => globalThis.fetch(...a); mergeMemo.clear(); limitsTesting.resume(); },
};

/**
 * One REST call. Throws Error{kind:'auth'|'network'|'timeout'|'failed'|'rate-limited', status?, body?}. A GET makes no
 * request while the host's limit window is open (`gate: false` for a read inside a write: writes are never held); a
 * 429 records the window (Retry-After honoured) and throws RateLimitedError. The window is keyed by readLimitKey, the
 * key the PR status store checks before a lookup.
 */
async function request(url, { method = 'GET', body, token, ok = [200, 201, 204], env = process.env, gate = true } = {}) {
  if (!token) throw fail('auth', 'no Bitbucket Server token: set WORCA_BB_SERVER_TOKEN where worca runs');
  let hostname = '';
  try { hostname = new URL(url).hostname; } catch { throw fail('network', 'Bitbucket Server: invalid API URL'); }
  if (!isBitbucketServerHost(hostname, env)) {
    throw fail('auth', `Bitbucket Server: ${hostname} is not in WORCA_BB_SERVER_HOSTS (every caller is allow-list gated)`);
  }
  const limitKey = readLimitKey(hostname);
  if (gate && method === 'GET') {
    const blocked = limitBlocked(limitKey);
    if (blocked) throw new RateLimitedError({ ...limitKey, retryAt: blocked.until });
  }
  let res;
  try {
    res = await _fetch(url, {
      method,
      signal: AbortSignal.timeout(BITBUCKET_SERVER_TIMEOUT_MS),
      headers: {
        accept: 'application/json',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        authorization: `Bearer ${token}`,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    throw fail(e?.name === 'TimeoutError' ? 'timeout' : 'network', `Bitbucket Server unreachable: ${e?.message || e}`);
  }
  if (res.status === 401 || res.status === 403) throw fail('auth', `Bitbucket Server refused the token (${res.status})`, { status: res.status });
  if (res.status === 429) {
    const { until } = noteLimited(limitKey, { retryAfter: res.headers?.get?.('retry-after') });
    throw new RateLimitedError({ ...limitKey, retryAt: until, message: 'Bitbucket Server 429: rate limit reached' });
  }
  let json = null;
  if (res.status !== 204) { try { json = await res.json(); } catch { json = null; } }
  if (!ok.includes(res.status)) {
    const msg = Array.isArray(json?.errors) ? json.errors.map((e) => e.message).filter(Boolean).join('; ') : '';
    throw fail('failed', `Bitbucket Server ${res.status}${msg ? `: ${msg}` : ''}`, { status: res.status, body: json });
  }
  return { status: res.status, json };
}

const toPr = (coords, pr) => ({
  state: STATE[pr?.state] || null,
  url: bitbucketServerPrUrl(coords, pr?.id),
  number: Number.isInteger(pr?.id) ? pr.id : null,
  isDraft: pr?.draft === true,
  mergeable: 'UNKNOWN',   // the bare PR object carries none: `withMergeable` asks the merge check (mergeableOf)
});

const headRef = (head) => `refs/heads/${head}`;

/** True when the PR's source repository is `c`'s own (a PR row may carry a source ref in another repository — a
 *  fork's PR; forks are refused, so such a row is never ours). Key and slug compare case-insensitively, like the
 *  pushRepo check in createPr. */
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const ownSource = (p, c) => {
  const r = p?.fromRef?.repository;
  return !r || (same(r.slug, c.slug) && (!r.project || same(r.project.key, c.key)));
};

/** A personal repository is named by its owner (~jdoe): SEG in bitbucket-server-remote.mjs and planClone do not take
 *  a leading `~`, so worca could not read the stored PR URL back. Refuse it up front with a clear message. */
const personalRepo = (c) => typeof c?.key === 'string' && c.key.startsWith('~');

/** The PRs whose source is `head` in this repository, newest first. `at` + `direction=OUTGOING` filter server-side
 *  (OUTGOING: the branch is the source, in this repository), so a lookup reads one branch's PRs, not the repository's
 *  history; callers still match fromRef and ownSource client-side. `state` is ONE value (OPEN | DECLINED | MERGED |
 *  ALL — repeated `state=` parameters are not a union). The server may apply a smaller limit than asked, so pages
 *  follow its `nextPageStart` until `isLastPage`, at most MAX_PAGES. Throws request() errors; a listing without
 *  `values` throws 'failed' (a strict lookup must not read it as "no PR"). `req` is request()'s { token, env, gate }. */
async function branchPrs(coords, head, state, req) {
  const out = [];
  let start = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = `state=${state}&at=${enc(headRef(head))}&direction=OUTGOING&order=NEWEST&limit=${PAGE_SIZE}&start=${start}`;
    const { json } = await request(apiRepo(coords, `/pull-requests?${q}`), req);
    if (!Array.isArray(json?.values)) throw fail('failed', 'malformed Bitbucket Server pull request listing');
    out.push(...json.values);
    if (json.isLastPage === true) break;
    const next = Number.isSafeInteger(json.nextPageStart) ? json.nextPageStart : start + json.values.length;
    if (next <= start) break;
    start = next;
  }
  return out;
}

/** An existing OPEN PR for the same source+destination branch pair, else null. Part of a create (a write): never held. */
async function findOpenFor(head, base, coords, token, env) {
  const list = await branchPrs(coords, head, 'OPEN', { token, env, gate: false });
  const hit = list.find((p) => p?.fromRef?.id === headRef(head) && ownSource(p, coords) && (!base || p?.toRef?.id === headRef(base)));
  return hit ? toPr(coords, hit) : null;
}

/** { ok:true } when a bitbucket-server host is allow-listed with a token, else a reason. */
export async function available({ env = process.env } = {}) {
  const c = readBitbucketServerCredentials(env);
  return c.mode !== 'none' && bitbucketServerHosts(env).size > 0
    ? { ok: true }
    : { ok: false, reason: 'Bitbucket Server is not configured: set WORCA_BB_SERVER_HOSTS (the server host) and WORCA_BB_SERVER_TOKEN where worca runs' };
}

/** @returns {Promise<PrCreateResult>} */
export async function createPr({ base, head, title, body = '', baseRepo, pushRepo = null, draft = false, env = process.env }) {
  const coords = coordsOf(baseRepo);
  if (!coords.host || !coords.key || !coords.slug || !isBitbucketServerHost(coords.host, env)) {
    return { ok: false, kind: 'failed', error: 'the base remote is not a Bitbucket Server repository' };
  }
  if (personalRepo(coords)) {
    return { ok: false, kind: 'unsupported', error: 'Bitbucket Server personal repositories (~<name>) are not supported for pull requests: use a project repository' };
  }
  if (pushRepo) {
    const pc = coordsOf(pushRepo);
    if (pc.host !== coords.host
      || String(pc.key).toLowerCase() !== String(coords.key).toLowerCase()
      || String(pc.slug).toLowerCase() !== String(coords.slug).toLowerCase()) {
      return { ok: false, kind: 'unsupported', error: forkRefusal(baseRepo) };
    }
  }
  const token = readBitbucketServerCredentials(env).write;
  try {
    // An open PR for this branch pair is reused as-is (Server answers a duplicate create with an error).
    const found = await findOpenFor(head, base, coords, token, env);
    if (found) return { ok: true, url: found.url, number: found.number, existed: true };
    const payload = {
      title: title || head, description: body || title || head,
      fromRef: { id: headRef(head), repository: { slug: coords.slug, project: { key: coords.key } } },
      toRef: { id: headRef(base), repository: { slug: coords.slug, project: { key: coords.key } } },
      ...(draft === true ? { draft: true } : {}),
    };
    const { json } = await request(apiRepo(coords, '/pull-requests'), { method: 'POST', body: payload, token, env });
    if (!Number.isInteger(json?.id)) return { ok: false, kind: 'failed', error: 'Bitbucket Server answered without a pull request id' };
    return { ok: true, url: bitbucketServerPrUrl(coords, json.id), number: json.id, existed: false };
  } catch (e) {
    if (e?.status === 400 || e?.status === 409) {
      const dup = await findOpenFor(head, base, coords, token, env).catch(() => null);
      if (dup) return { ok: true, url: dup.url, number: dup.number, existed: true };
    }
    return { ok: false, kind: e?.kind === 'auth' ? 'auth' : 'failed', error: e?.message || String(e) };
  }
}

/** A failed lookup: null (a failure reads as "no PR"), or with `strict` the classified error. A 404 is always null.
 *  Same contract as pr/bitbucket.mjs and pr/azure.mjs: lookupPrForBranch asks with `strict` so the PR status store
 *  never records a failed read as "no PR". */
function lookupFailure(e, strict) {
  if (!strict || e?.status === 404) return null;
  throw e?.kind ? e : fail('failed', e?.message || String(e));
}

/**
 * MERGEABLE | CONFLICTING | UNKNOWN for an OPEN PR: Server's merge check (GET …/pull-requests/{id}/merge, REPO_READ)
 * at the PR's current head and base commits. `outcome` CONFLICTED (or `conflicted`) is a conflict and CLEAN is
 * mergeable; `canMerge` is not read, because a veto (missing approvals, a failing build) is not a conflict. A verdict
 * is kept per commit pair. Throws only a 429 (the watcher backs off on it); any other failure, including the 409 for a
 * PR that is no longer open, is UNKNOWN.
 */
async function mergeableOf(c, number, headSha, baseSha, token, env) {
  if (!Number.isSafeInteger(number) || number <= 0) return 'UNKNOWN';
  if (!SHA_RE.test(String(headSha || '')) || !SHA_RE.test(String(baseSha || ''))) return 'UNKNOWN';
  const key = `${c.host}/${c.key}/${c.slug}#${number}@${headSha}..${baseSha}`.toLowerCase();
  if (mergeMemo.has(key)) return mergeMemo.get(key);
  try {
    const { json } = await request(apiRepo(c, `/pull-requests/${number}/merge`), { token, env });
    if (json?.conflicted === true || json?.outcome === 'CONFLICTED') return remember(mergeMemo, key, 'CONFLICTING');
    return json?.outcome === 'CLEAN' ? remember(mergeMemo, key, 'MERGEABLE') : 'UNKNOWN';
  } catch (e) {
    if (e?.status === 429) throw e;
    return 'UNKNOWN';
  }
}

/** { state: OPEN|MERGED|CLOSED, url, number, isDraft, mergeable } | null — never throws, unless `strict` (then only a
 *  404 is null and every other failure throws its request() error). `withMergeable` asks an OPEN PR's merge check
 *  (one more call); otherwise mergeable is UNKNOWN. */
export async function viewPr({ prUrl, withMergeable = false, env = process.env, strict = false } = {}) {
  const p = parseBitbucketServerPrUrl(prUrl);
  if (!p) return null;
  try {
    const token = readBitbucketServerCredentials(env).read;
    const { json } = await request(`${apiRepo(p, `/pull-requests/${p.number}`)}`, { token, env });
    const pr = toPr(p, json);
    if (!pr.state || pr.number == null) throw fail('failed', 'malformed Bitbucket Server pull request');
    return withMergeable && pr.state === 'OPEN'
      ? { ...pr, mergeable: await mergeableOf(p, pr.number, json.fromRef?.latestCommit, json.toRef?.latestCommit, token, env) } : pr;
  } catch (e) { return lookupFailure(e, strict); }
}

/** { state: OPEN|MERGED, url, number, isDraft, mergeable } | null — OPEN first, then MERGED, `includeClosed` adds
 *  DECLINED (CLOSED). Server's `state` query takes ONE value, so this asks `state=ALL` for the branch and matches
 *  client-side (Superseded does not exist on Server). `withMergeable` as in viewPr. Never throws, unless `strict`. */
export async function findPrForBranch({ head, baseRepo, includeClosed = false, withMergeable = false, env = process.env, strict = false } = {}) {
  const coords = coordsOf(baseRepo);
  if (!head || !coords.host || !coords.key || !coords.slug) return null;
  if (personalRepo(coords)) return null;
  try {
    const token = readBitbucketServerCredentials(env).read;
    const want = includeClosed ? ['OPEN', 'MERGED', 'DECLINED'] : ['OPEN', 'MERGED'];
    const list = (await branchPrs(coords, head, 'ALL', { token, env }))
      .filter((p) => p?.fromRef?.id === headRef(head) && ownSource(p, coords) && want.includes(p?.state));
    const pick = (st) => list.find((p) => p?.state === st);
    const hit = pick('OPEN') || pick('MERGED') || (includeClosed && pick('DECLINED')) || null;
    if (!hit) return null;
    const pr = toPr(coords, hit);
    return withMergeable && pr.state === 'OPEN'
      ? { ...pr, mergeable: await mergeableOf(coords, pr.number, hit.fromRef?.latestCommit, hit.toRef?.latestCommit, token, env) } : pr;
  } catch (e) { return lookupFailure(e, strict); }
}

/** D24: mark a draft PR ready. PUT re-sends title/description/refs/version so the update cannot clear them. */
export async function markReady({ prUrl, env = process.env } = {}) {
  const p = parseBitbucketServerPrUrl(prUrl);
  if (!p) return { ok: false, error: 'invalid Bitbucket Server pull request URL' };
  const token = readBitbucketServerCredentials(env).write;
  try {
    const { json } = await request(`${apiRepo(p, `/pull-requests/${p.number}`)}`, { token, env, gate: false });   // part of a write: never held
    if (json?.draft !== true) return { ok: true };
    const body = {
      title: json.title, description: json.description || '', version: json.version || 0,
      fromRef: json.fromRef, toRef: json.toRef,
      reviewers: Array.isArray(json.reviewers) ? json.reviewers.map((r) => r.user?.name).filter(Boolean).map((name) => ({ user: { name } })) : [],
      draft: false,
    };
    await request(`${apiRepo(p, `/pull-requests/${p.number}`)}`, { method: 'PUT', body, token, env });
    return { ok: true };
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
}

/** D24: decline a PR. REST 1.0 takes the version both as a query parameter (default −1, so a body-only decline can be
 *  refused as out of date) and in the body; a `comment` is POSTed as a PR comment first, like the Cloud decline. */
export async function closePr({ prUrl, comment = '', env = process.env } = {}) {
  const p = parseBitbucketServerPrUrl(prUrl);
  if (!p) return { ok: false, error: 'invalid Bitbucket Server pull request URL' };
  const token = readBitbucketServerCredentials(env).write;
  try {
    const { json } = await request(`${apiRepo(p, `/pull-requests/${p.number}`)}`, { token, env, gate: false });   // part of a write: never held
    const version = json?.version || 0;
    if (comment) {
      const c = await request(`${apiRepo(p, `/pull-requests/${p.number}/comments`)}`,
        { method: 'POST', body: { text: comment }, token, env }).catch(() => null);
      if (!c) return { ok: false, error: 'Bitbucket Server refused to post the close comment; the pull request was not closed' };
    }
    await request(`${apiRepo(p, `/pull-requests/${p.number}/decline?version=${version}`)}`,
      { method: 'POST', body: { version }, token, env });
    return { ok: true };
  } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
}

// ── PR Watch + checks (#1792) ────────────────────────────────────────────────
// The snapshot shape pr-watch.mjs's collectTriggers reads, in the gh field names, so the watcher stays forge-blind.
// REST 1.0 sources: the PR detail (state, fromRef/toRef with their latestCommit, author, reviewers), the per-commit
// build status (GET /rest/build-status/latest/commits/{sha} — host-wide, no project/repo path; anything that posts
// there, typically Jenkins, becomes a check), the PR activities feed (PR-level and inline comments plus approvals —
// /comments needs a `path`, so activities doubles for both), /compare/commits for how far behind the head is, and the
// PR's merge check for conflicts (mergeableOf). Server has no "changes requested", so the review list stays empty
// (the card's reviewDecision is null, like Cloud without changes_requested). Writing comments/threads
// (replyToThread, prComment, failedBuildLog) stays unsupported — the watcher aborts a fix run
// gracefully when those cannot help.
const STATUS_STATE = { SUCCESSFUL: 'SUCCESS', FAILED: 'FAILURE', INPROGRESS: 'PENDING' };
/** A best-effort read (a missing base or compare answer never fails the snapshot); a 429 is never swallowed. */
const opt = (promise, fallback) => promise.catch((e) => { if (e?.status === 429) throw e; return fallback; });
const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
/** Every PAGE of /rest/build-status/latest/commits/{sha}, then one status per build `key` — the newest update (build
 *  tools re-report a commit; only its latest state matters). `key` is the build's identity on Server; `name` is an
 *  optional display label, so a status without one still counts. Throws on a failed read: the caller decides whether
 *  that read is best-effort (the base tip) or not (the PR head, where "no statuses" would hide a failure). */
async function buildStatusesAt(host, sha, token, env) {
  const all = [];
  let start = 0; const seen = new Set();
  for (let guard = 0; guard < 100 && all.length < 10_000; guard++) {
    if (seen.has(start)) break; seen.add(start);
    const { json } = await request(`https://${host}/rest/build-status/latest/commits/${sha}?start=${start}`, { token, env });
    const values = Array.isArray(json?.values) ? json.values : [];
    all.push(...values);
    if (json?.isLastPage !== false) break;
    const next = Number.isSafeInteger(json?.nextPageStart) && json.nextPageStart >= 0 ? json.nextPageStart : start + values.length;
    if (next === start) break;
    start = next;
  }
  const newest = new Map();
  for (const s of all) {
    const id = s?.key || s?.name;
    if (!id) continue;
    const prev = newest.get(id);
    if (!prev || (s.dateAdded || 0) >= (prev.dateAdded || 0)) newest.set(id, s);
  }
  return [...newest.values()];
}
/** Build statuses as GitHub StatusContexts (one per build key, shown by name, else key; no Job log or re-run — those
 *  need comments/jobs APIs). */
function statusContexts(statuses, headSha) {
  return (statuses || []).map((s) => ({ __typename: 'StatusContext', type: 'status', context: s.name || s.key || 'build',
    state: STATUS_STATE[s.state] || 'PENDING', description: s.description || null, targetUrl: s.url || null,
    isRequired: false, headSha }));
}
const failedContext = (c) => c.state === 'FAILURE' || c.state === 'ERROR';
const NO_BASE = Object.freeze({ baseFailing: [], basePassing: [], basePending: [], baseSettled: true });
/** The base branch head's build statuses, by the same names; `settled` once none still runs. */
function baseResultsOf(statuses) {
  const sets = { failing: new Set(), passing: new Set(), pending: new Set() };
  for (const s of statuses || []) {
    const st = STATUS_STATE[s.state] || 'PENDING';
    sets[st === 'PENDING' ? 'pending' : st === 'SUCCESS' ? 'passing' : 'failing'].add(s.name || s.key || 'build');
  }
  return { baseFailing: [...sets.failing], basePassing: [...sets.passing], basePending: [...sets.pending], baseSettled: sets.pending.size === 0 };
}
/** How many base commits the PR head lacks. /compare/commits lists the commits reachable from `from` but not from
 *  `to`, so it is from=base&to=head (from=head&to=base would count the head's own commits, which every PR has). One
 *  page, so at most 100; 0 when unknown, like Cloud's include/exclude read. Only read to sort a finished failure. */
async function behindOf(coords, baseSha, headSha, token, env) {
  const { json } = await request(`${apiRepo(coords, `/compare/commits?from=${enc(baseSha)}&to=${enc(headSha)}&limit=100`)}`, { token, env });
  return Array.isArray(json?.values) ? json.values.length : 0;
}
/** The PR's activities feed, newest first, paged like listPrs (nextPageStart; start+size on older servers), at most
 *  ACTIVITY_PAGES pages. Watch only counts a comment posted (or edited, which adds a new row on top) after it was
 *  turned on, so the newest rows are the ones it needs; a long-lived PR no longer costs its whole history per poll. */
const ACTIVITY_PAGES = 5;
async function activitiesOf(coords, number, token, env) {
  const out = [];
  let start = 0; const seen = new Set();
  for (let guard = 0; guard < ACTIVITY_PAGES; guard++) {
    if (seen.has(start)) break; seen.add(start);
    const { json } = await request(`${apiRepo(coords, `/pull-requests/${number}/activities?limit=100&start=${start}`)}`, { token, env });
    const values = Array.isArray(json?.values) ? json.values : [];
    out.push(...values);
    if (json?.isLastPage === true) break;
    const next = Number.isSafeInteger(json?.nextPageStart) && json.nextPageStart >= 0 ? json.nextPageStart : start + values.length;
    if (next === start) break;
    start = next;
  }
  return out;
}
// A comment's activity row only ever adds text (Server overwrites on edit, bumping `version` and `updatedDate`);
// GitHub keeps ONE object per PR comment, its version in lastEditedAt — dedupe to the newest per id to match. A
// comment with a DELETED row (`commentAction`) is gone: a withdrawn request never starts a fix run.
const NO_USER = '(unknown user)';
function commentsOf(acts) {
  const best = new Map();
  const deleted = new Set();
  for (const a of acts || []) {
    const c = a?.comment;
    if (!c || !Number.isSafeInteger(c.id) || a?.action !== 'COMMENTED') continue;   // not a comment, or an approval/other
    if (a.commentAction === 'DELETED') { deleted.add(c.id); continue; }
    const user = c.author?.name || a.user?.name || (c.author?.user && c.author.user.name) || null;
    const item = { databaseId: c.id, body: c.text || '', author: { login: user || NO_USER },
      authorAssociation: 'MEMBER',   // an internal Server repo: anyone who can read it is a member (D3)
      createdAt: iso(c.createdDate), updatedAt: iso(c.updatedDate), lastEditedAt: iso(c.updatedDate), isMinimized: false };
    const prev = best.get(c.id);
    if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) best.set(c.id, item);
  }
  return [...best.values()].filter((c) => !deleted.has(c.databaseId));
}

/** The PR and everything watch/checks read. null on a malformed PR (no state, refs or commit id) or a fork row, so a
 *  fix run never pushes to a repository the PR does not come from. Both commit ids are checked once here before any
 *  URL is built from them. `comments: false` (the checks card) skips the activities feed. */
async function snapshotFacts(coords, number, env, { comments: withComments = true } = {}) {
  const token = readBitbucketServerCredentials(env).read;
  const { json } = await request(`${apiRepo(coords, `/pull-requests/${number}`)}`, { token, env });
  const state = STATE[json?.state];
  const branch = json?.fromRef?.id ? json.fromRef.id.replace(/^refs\/heads\//, '') : null;
  const base = json?.toRef?.id ? json.toRef.id.replace(/^refs\/heads\//, '') : null;
  const headSha = SHA_RE.test(String(json?.fromRef?.latestCommit || '')) ? json.fromRef.latestCommit : null;
  if (!state || !branch || !base || !headSha || !ownSource(json, coords)) return null;
  const baseSha = SHA_RE.test(String(json?.toRef?.latestCommit || '')) ? json.toRef.latestCommit : null;
  const facts = { url: bitbucketServerPrUrl(coords, json.id), state, branch, headSha, base, baseSha,
    author: { login: json?.author?.user?.name || (json?.author && json.author.id) || null },
    draft: json?.draft === true, mergeable: 'UNKNOWN', behindBy: 0,
    baseFailing: [], basePassing: [], basePending: [], baseSettled: true };
  if (state !== 'OPEN') return { facts, contexts: [], comments: [], closed: true };
  const [statuses, mergeable] = await Promise.all([
    buildStatusesAt(coords.host, headSha, token, env),   // not best-effort: a failed read fails the snapshot
    mergeableOf(coords, number, headSha, baseSha, token, env),
  ]);
  const contexts = statusContexts(statuses, headSha);
  // The base tip's results and how far behind the PR is only sort a finished failure (collectTriggers, the checks
  // line's "also failing on main"): without one, both reads are skipped to keep the poll small.
  const sortFailure = contexts.some(failedContext) && baseSha;
  const [acts, baseRes, behind] = await Promise.all([
    withComments ? activitiesOf(coords, number, token, env) : [],
    sortFailure ? opt(buildStatusesAt(coords.host, baseSha, token, env).then((s) => baseResultsOf(s)), NO_BASE) : NO_BASE,
    sortFailure ? opt(behindOf(coords, baseSha, headSha, token, env), 0) : 0,
  ]);
  return { facts: { ...facts, ...baseRes, behindBy: behind, mergeable }, contexts, comments: commentsOf(acts), closed: false };
}

/** { ok, pr } for a watched Bitbucket Server PR, in the gh snapshot shape collectTriggers reads. Failures are
 *  { ok:false, class:'rate-limit'|'auth'|'failed', error }, like the gh and Azure adapters'. */
export async function prWatchSnapshot({ prUrl, env = process.env } = {}) {
  const p = parseBitbucketServerPrUrl(prUrl);
  if (!p) return { ok: false, class: 'failed', error: 'invalid Bitbucket Server pull request URL' };
  try {
    const r = await snapshotFacts(p, p.number, env);
    if (!r) return { ok: false, class: 'failed', error: 'malformed Bitbucket Server pull request (or a pull request from a fork)' };
    return { ok: true, pr: { ...r.facts, contexts: r.contexts, threads: [], comments: r.comments, reviews: [] } };
  } catch (e) {
    return { ok: false, class: e?.status === 429 ? 'rate-limit' : e?.kind === 'auth' ? 'auth' : 'failed', error: e?.message || String(e) };
  }
}
/** The PR card's raw facts, in GitHub's terms. null on any failure (prChecks turns null into an unavailable card). */
export async function prCheckFacts({ prUrl, env = process.env } = {}) {
  const p = parseBitbucketServerPrUrl(prUrl);
  if (!p) return null;
  try {
    const r = await snapshotFacts(p, p.number, env, { comments: false });
    if (!r || r.closed) return null;
    return { items: r.contexts, mergeable: r.facts.mergeable, mergeState: null, reviewDecision: null,
      draft: r.facts.draft === true, base: r.facts.base, baseFailing: r.facts.baseFailing };
  } catch { return null; }
}
/** @returns {Promise<{ok:false, error}>} — reading a build's log needs the jobs API, which Worca does not use. */
export function failedBuildLog() { return { ok: false, error: 'PR job logs are not supported on Bitbucket Server' }; }
/** @returns {Promise<{ok:false, error}>} — inline threads are write-side; read-side they arrive via activities. */
export function replyToThread() { return { ok: false, error: 'PR threads are not supported on Bitbucket Server' }; }
/** @returns {Promise<{ok:false, error}>} — posting comments stays deliberately unsupported. */
export function prComment() { return { ok: false, error: 'PR comments are not supported on Bitbucket Server' }; }
