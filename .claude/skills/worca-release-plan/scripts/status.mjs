#!/usr/bin/env node
// Fetch the status of the PRs and issues linked from a release thread.
//
//   node status.mjs [--repo owner/name] 1947 1950 1567 ...
//
// Numbers may be PRs or issues: GitHub resolves which. For every issue, the
// PRs that close or reference it are found and fetched as well, so an issue
// listed without a PR still gets one if it exists.
// Prints one JSON document on stdout: { repo, items: [...] }.

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
let repo = 'worca-org/worca';
const nums = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--repo') repo = args[++i];
  else for (const n of args[i].split(/[\s,]+/)) if (/^\d+$/.test(n)) nums.push(Number(n));
}
if (!nums.length) {
  console.error('usage: node status.mjs [--repo owner/name] <number>...');
  process.exit(2);
}
const [owner, name] = repo.split('/');

const PR_FIELDS = `
  number title url state isDraft mergedAt createdAt
  author { login }
  reviewDecision mergeStateStatus mergeable
  milestone { title }
  body
  closingIssuesReferences(first: 20) { nodes { number } }
  latestReviews(first: 20) { nodes { state author { login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes {
    __typename
    ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { workflow { name } } } }
    ... on StatusContext { context state }
  } } } } } }`;

const ISSUE_FIELDS = `
  number title url state
  assignees(first: 10) { nodes { login } }
  milestone { title }
  closedByPullRequestsReferences(first: 20, includeClosedPrs: true) { nodes { number } }
  timelineItems(itemTypes: [CROSS_REFERENCED_EVENT], first: 50) { nodes {
    ... on CrossReferencedEvent { source { ... on PullRequest { number body repository { nameWithOwner } } } }
  } }`;

function query(numbers) {
  const parts = numbers.map(
    (n) => `n${n}: issueOrPullRequest(number: ${n}) { __typename
      ... on PullRequest { ${PR_FIELDS} }
      ... on Issue { ${ISSUE_FIELDS} } }`,
  );
  const q = `query { repository(owner: "${owner}", name: "${name}") { ${parts.join('\n')} } }`;
  const out = execFileSync('gh', ['api', 'graphql', '-f', `query=${q}`], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return JSON.parse(out).data.repository;
}

function fetchAll(numbers) {
  const res = {};
  for (let i = 0; i < numbers.length; i += 20) Object.assign(res, query(numbers.slice(i, i + 20)));
  return res;
}

const FAIL = new Set(['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'ERROR']);
function checks(pr) {
  const nodes = pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts?.nodes ?? [];
  // The rollup keeps superseded runs next to their reruns: count only the
  // latest run of each check.
  const latest = new Map();
  for (const c of nodes) {
    const key = c.__typename === 'CheckRun' ? `${c.checkSuite?.workflowRun?.workflow?.name ?? ''}/${c.name}` : c.context;
    const prev = latest.get(key);
    if (!prev || (c.startedAt ?? '') >= (prev.startedAt ?? '')) latest.set(key, c);
  }
  const sum = { pass: 0, fail: 0, pending: 0, skipped: 0, failing: [] };
  for (const c of latest.values()) {
    const label = c.name ?? c.context;
    const v = c.__typename === 'CheckRun' ? (c.status === 'COMPLETED' ? c.conclusion : 'PENDING') : c.state;
    if (v === 'SUCCESS') sum.pass++;
    else if (FAIL.has(v)) { sum.fail++; sum.failing.push(label); }
    else if (v === 'SKIPPED' || v === 'NEUTRAL') sum.skipped++;
    else sum.pending++;
  }
  return sum;
}

const refRe = (n) => new RegExp(`\\b(close[sd]?|fix(e[sd])?|resolve[sd]?|refs?)\\s+#${n}\\b`, 'i');
const bodyRefs = (body) =>
  [...(body ?? '').matchAll(/\b(close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\s+#(\d+)\b/gi)].map((m) => Number(m[2]));

function shapePr(p) {
  return {
    kind: 'pr',
    number: p.number,
    title: p.title,
    url: p.url,
    state: p.isDraft && p.state === 'OPEN' ? 'DRAFT' : p.state, // OPEN | DRAFT | MERGED | CLOSED
    mergedAt: p.mergedAt,
    author: p.author?.login,
    milestone: p.milestone?.title ?? null,
    conflicts: p.mergeable === 'CONFLICTING',
    mergeStateStatus: p.mergeStateStatus,
    reviewDecision: p.reviewDecision, // APPROVED | CHANGES_REQUESTED | REVIEW_REQUIRED | null
    reviews: p.latestReviews.nodes.map((r) => `${r.author?.login}:${r.state}`),
    checks: checks(p),
    closesIssues: [...new Set([...p.closingIssuesReferences.nodes.map((x) => x.number), ...bodyRefs(p.body)])],
  };
}

function shapeIssue(it) {
  const linked = new Set(it.closedByPullRequestsReferences.nodes.map((x) => x.number));
  for (const ev of it.timelineItems.nodes) {
    const s = ev.source;
    if (s?.number && s.repository?.nameWithOwner === repo && refRe(it.number).test(s.body ?? '')) linked.add(s.number);
  }
  return {
    kind: 'issue',
    number: it.number,
    title: it.title,
    url: it.url,
    state: it.state,
    assignees: it.assignees.nodes.map((a) => a.login),
    milestone: it.milestone?.title ?? null,
    prs: [...linked].sort((a, b) => a - b),
  };
}

const items = new Map();
const missing = [];
function absorb(raw) {
  for (const [key, v] of Object.entries(raw)) {
    if (!v) { missing.push(Number(key.slice(1))); continue; }
    items.set(v.number, v.__typename === 'PullRequest' ? shapePr(v) : shapeIssue(v));
  }
}

absorb(fetchAll([...new Set(nums)]));
const extra = [...items.values()]
  .filter((x) => x.kind === 'issue')
  .flatMap((x) => x.prs)
  .filter((n) => !items.has(n));
if (extra.length) absorb(fetchAll([...new Set(extra)]));

const requested = new Set(nums);
const out = [...items.values()].map((x) => ({ ...x, inThread: requested.has(x.number) }));
console.log(JSON.stringify({ repo, missing, items: out }, null, 2));
