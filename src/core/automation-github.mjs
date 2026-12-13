// src/core/automation-github.mjs — GitHub calls of Git event automations that are more than one request: the labels a
// triage round changes, and the pictures of an issue (docs/git-automations.md "Comment and labels", "Pictures in issues").
// `ghApi` is injected (src/core/git-info.mjs), so tests run without GitHub.
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { downloadIssueImages } from './automation-images.mjs';
import { isBotComment, isOwnComment, isTrustedCommenter, postedCommentIds } from './automations.mjs';

/** How many of an issue's newest comments its pictures are read from. */
const PICTURE_COMMENTS = 50;
import { readEgressPolicy, decide as egressDecide } from './egress-proxy.mjs';

const FULL = 'application/vnd.github.full+json';
const LAST_PAGE_RE = /[?&]page=(\d+)[^>]*>;\s*rel="last"/;

/**
 * The newest `want` items of a paged, oldest-first list (an issue's comments): the first page, and when there are more,
 * the last page plus the one before it while the last holds fewer than `want`. → { ok, items } (oldest first) | the
 * failed ghApi answer.
 */
export async function newestItems(ghApi, { repo, path, accept, want = 30, perPage = 100 }) {
  const base = `${path}${path.includes('?') ? '&' : '?'}per_page=${perPage}`;
  const ask = (p) => ghApi({ repo, path: p, ...(accept ? { accept } : {}) });
  const first = await ask(base);
  if (!first.ok) return first;
  const last = Number(LAST_PAGE_RE.exec(String(first.link || ''))?.[1] || 1);
  if (last <= 1) return { ok: true, items: Array.isArray(first.json) ? first.json : [] };
  const tail = await ask(`${base}&page=${last}`);
  if (!tail.ok) return tail;
  let items = Array.isArray(tail.json) ? tail.json : [];
  if (items.length < want) {
    const prev = last - 1 === 1 ? first : await ask(`${base}&page=${last - 1}`);
    if (!prev.ok) return prev;
    items = [...(Array.isArray(prev.json) ? prev.json : []), ...items];
  }
  return { ok: true, items: items.slice(-want) };
}

/** The POST body of one GitHub review: a request for changes only when the review says so, otherwise a comment (never an approval). */
export function githubReviewRequest({ commitId, review }) {
  return {
    ...(commitId ? { commit_id: commitId } : {}),
    event: review.event === 'REQUEST_CHANGES' ? 'REQUEST_CHANGES' : 'COMMENT',
    body: review.body,
    comments: review.comments,
  };
}

/** review and prFiles for the automation host. */
export function githubReviewOps(ghApi) {
  return {
    // One review: Worca never approves; it requests changes only when the review asks (prReview).
    review: ({ repo, number, commitId, review }) => ghApi({ role: 'write', repo, method: 'POST', path: `repos/${repo}/pulls/${Number(number)}/reviews`,
      body: githubReviewRequest({ commitId, review }) }),
    prFiles: async ({ repo, number }) => {
      const r = await ghApi({ repo, path: `repos/${repo}/pulls/${Number(number)}/files?per_page=100` });
      return r.ok ? { ok: true, files: (Array.isArray(r.json) ? r.json : []).map((f) => f.filename) } : r;
    },
  };
}

/** removeLabel, labelExists and createLabel for the automation host. */
export function githubLabelOps(ghApi) {
  return {
    // A triage round's exclusive label groups; a label the issue no longer has is fine.
    removeLabel: async ({ repo, number, label }) => {
      const r = await ghApi({ role: 'write', repo, method: 'DELETE', path: `repos/${repo}/issues/${Number(number)}/labels/${encodeURIComponent(label)}` });
      return r.ok || r.status === 404 ? { ok: true } : r;
    },
    // Does the repository have this label? One request per label, so any number of labels is checked exactly.
    labelExists: async ({ repo, name }) => {
      const r = await ghApi({ repo, path: `repos/${repo}/labels/${encodeURIComponent(name)}` });
      return r.ok ? { ok: true, exists: true } : r.status === 404 ? { ok: true, exists: false } : r;
    },
    // A mapped label the repository lacks (needs a credential that may manage labels); one that exists already is fine.
    createLabel: async ({ repo, name }) => {
      const r = await ghApi({ role: 'write', repo, method: 'POST', path: `repos/${repo}/labels`, body: { name, color: 'ededed' } });
      return r.ok || r.status === 422 ? { ok: true } : r;
    },
  };
}

/** One inline review comment as the automations read it (threadId is the root comment's id, as a string). */
export function reviewCommentOf(raw) {
  const c = raw || {};
  return {
    id: c.id,
    number: Number(/\/pulls\/(\d+)/.exec(String(c.pull_request_url || ''))?.[1]) || null,
    threadId: String(c.in_reply_to_id ?? c.id),
    inReplyTo: c.in_reply_to_id ?? null,
    path: c.path ?? null,
    line: c.line ?? c.original_line ?? null,
    body: c.body ?? '',
    user: { login: c.user?.login ?? '', type: c.user?.type ?? '' },
    author_association: c.author_association ?? 'NONE',
    performed_via_github_app: c.performed_via_github_app ?? null,
    reviewId: c.pull_request_review_id ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

const THREADS_QUERY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewThreads(first:100){nodes{id isResolved comments(first:1){nodes{databaseId}}}}}}}';
const RESOLVE_MUTATION = 'mutation($threadId:ID!){resolveReviewThread(input:{threadId:$threadId}){thread{id isResolved}}}';

/** reviewComments, reviewThread, replyInThread and setThreadState for the automation host (inline review threads). */
export function githubThreadOps(ghApi) {
  const graphql = (repo, role, query, variables) => ghApi({ role, repo, method: 'POST', path: 'graphql', body: { query, variables } });
  const gqlFailure = (r) => (!r.ok ? r : Array.isArray(r.json?.errors) && r.json.errors.length
    ? { ok: false, error: String(r.json.errors[0]?.message || 'GitHub GraphQL returned errors') } : null);
  return {
    reviewComments: async ({ repo, since }) => {
      const q = new URLSearchParams({ sort: 'updated', direction: 'asc', since, per_page: '100' });
      const r = await ghApi({ repo, path: `repos/${repo}/pulls/comments?${q}` });
      return r.ok ? { ok: true, items: (Array.isArray(r.json) ? r.json : []).map(reviewCommentOf) } : r;
    },
    reviewThread: async ({ repo, number, threadId }) => {
      const root = await ghApi({ repo, path: `repos/${repo}/pulls/comments/${encodeURIComponent(threadId)}` });
      if (!root.ok) return root;
      const all = await newestItems(ghApi, { repo, path: `repos/${repo}/pulls/${Number(number)}/comments`, want: 100 });
      if (!all.ok) return all;
      const rootId = String(root.json?.id);
      const replies = all.items.filter((c) => String(c.in_reply_to_id) === rootId && String(c.id) !== rootId);
      const comments = [root.json, ...replies].map(reviewCommentOf)
        .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);
      return { ok: true, thread: { id: rootId, number: Number(number), path: comments[0].path, line: comments[0].line, comments } };
    },
    replyInThread: ({ repo, number, threadId, body }) => ghApi({ role: 'write', repo, method: 'POST',
      path: `repos/${repo}/pulls/${Number(number)}/comments/${encodeURIComponent(threadId)}/replies`, body: { body } }),
    // 'fixed' and 'withdrawn' both resolve the thread.
    setThreadState: async ({ repo, number, threadId }) => {
      const [owner, name] = String(repo).split('/');
      const read = await graphql(repo, 'read', THREADS_QUERY, { owner, name, number: Number(number) });
      const bad = gqlFailure(read);
      if (bad) return bad;
      const nodes = read.json?.data?.repository?.pullRequest?.reviewThreads?.nodes || [];
      const node = nodes.find((n) => String(n?.comments?.nodes?.[0]?.databaseId) === String(threadId));
      if (!node) return { ok: false, error: 'thread not found' };
      if (node.isResolved) return { ok: true, already: true };
      const write = await graphql(repo, 'write', RESOLVE_MUTATION, { threadId: node.id });
      return gqlFailure(write) || { ok: true };
    },
  };
}

/**
 * Where an issue's pictures may come from, under the same trust gate as starting a run: the issue body when its author
 * is trusted (or a maintainer's trigger label let it in: `issueTrusted`) and comments by trusted commenters. Never
 * Worca's own comments: Worca uploads no pictures, so one there was echoed from someone else's text. Pictures anywhere
 * else are never downloaded; each such comment is listed as skipped.
 * → { sources: [{ from, html }], skipped: [{ from, why }] }
 */
export function pictureSources({ issue = null, comments = [], filter = {}, ownLogins = [], issueTrusted = false } = {}) {
  const sources = []; const skipped = [];
  const hasPicture = (html) => /<img\b/i.test(String(html || ''));
  if (issue?.body_html) {
    if (issueTrusted) sources.push({ from: 'the issue', html: issue.body_html });
    else if (hasPicture(issue.body_html)) skipped.push({ from: 'the issue', why: 'its author is not trusted, not loaded' });
  }
  for (const c of Array.isArray(comments) ? comments : []) {
    if (!c?.body_html) continue;
    const from = `a comment by @${c.user?.login || 'unknown'}`;
    // Never a bot's, an App's or one of Worca's logins (when in doubt, a picture is left out, never let in).
    if (isBotComment(c) || isOwnComment(c, { ownLogins })) continue;
    if (isTrustedCommenter(c, filter)) sources.push({ from, html: c.body_html });
    else if (hasPicture(c.body_html)) skipped.push({ from, why: 'untrusted commenter, not loaded' });
  }
  return { sources, skipped };
}

/**
 * The pictures of an issue and its trusted comments, downloaded for a run: read with GitHub's `full` media type (a
 * private repository's attachment links are signed for minutes only), fetched at once (automation-images.mjs limits,
 * `allowHost`: by default the instance's outbound policy, WORCA_EGRESS_*) and written to a temp folder the run's start copies them from.
 * → ({ repo, number, filter, ownLogins, issueTrusted }) → { files: [{ name, path, sha256, from }], skipped, cleanup }
 */
export function createGithubIssuePictures({ ghApi, fetch: doFetch = globalThis.fetch, tmp = tmpdir,
  allowHost = (host) => egressDecide(host, readEgressPolicy(process.env)).ok } = {}) {
  const none = (skipped = []) => ({ files: [], skipped, cleanup: () => {} });
  return async ({ repo, number, filter = {}, ownLogins = [], issueTrusted = false }) => {
    const issue = await ghApi({ repo, path: `repos/${repo}/issues/${Number(number)}`, accept: FULL });
    if (!issue.ok) return none();
    const c = await newestItems(ghApi, { repo, path: `repos/${repo}/issues/${Number(number)}/comments`, accept: FULL, want: PICTURE_COMMENTS });
    const posted = postedCommentIds(repo, (c.ok ? c.items : []).map((x) => x?.id));
    const comments = (c.ok ? c.items : []).filter((x) => !(x?.id != null && posted.has(String(x.id))));   // Worca's own: no pictures
    const picked = pictureSources({ issue: issue.json, comments, filter, ownLogins, issueTrusted });
    const got = await downloadIssueImages(picked.sources, { fetch: doFetch, allowHost });
    const skipped = [...picked.skipped, ...got.skipped];
    if (!got.images.length) return none(skipped);
    const dir = await mkdtemp(join(tmp(), 'worca-issue-pictures-'));
    const files = [];
    for (const img of got.images) {
      const p = join(dir, img.name);
      await writeFile(p, img.bytes, { mode: 0o600 });
      files.push({ name: img.name, path: p, sha256: img.sha256, from: img.from });
    }
    return { files, skipped, cleanup: () => rm(dir, { recursive: true, force: true }).catch(() => {}) };
  };
}
