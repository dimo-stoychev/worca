#!/usr/bin/env node
// Put PRs and issues into a release milestone.
//
//   node milestone.mjs --title 1.23.1 [--repo owner/name] [--create] [--apply] <number>...
//
// Without --apply it only prints the plan: whether the milestone exists and,
// for each number, "assign", "already" or "other:<milestone>". It never
// overwrites another milestone. --create makes the milestone when it is
// missing; --apply assigns every "assign" item. Prints JSON on stdout.

import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
let repo = 'worca-org/worca';
let title = null;
let create = false;
let apply = false;
const nums = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--repo') repo = args[++i];
  else if (a === '--title') title = args[++i];
  else if (a === '--create') create = true;
  else if (a === '--apply') apply = true;
  else for (const n of a.split(/[\s,]+/)) if (/^\d+$/.test(n)) nums.push(Number(n));
}
if (!title || !nums.length) {
  console.error('usage: node milestone.mjs --title <X.Y.Z> [--repo owner/name] [--create] [--apply] <number>...');
  process.exit(2);
}

const gh = (...a) => JSON.parse(execFileSync('gh', ['api', ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) || 'null');

const all = gh('--paginate', '--slurp', `repos/${repo}/milestones?state=all&per_page=100`).flat();
let milestone = all.find((m) => m.title === title) ?? null;
let created = false;
if (!milestone && create) {
  milestone = gh('-X', 'POST', `repos/${repo}/milestones`, '-f', `title=${title}`);
  created = true;
}

const items = [];
for (const n of [...new Set(nums)]) {
  const it = gh(`repos/${repo}/issues/${n}`);
  const kind = it.pull_request ? 'pr' : 'issue';
  const current = it.milestone?.title ?? null;
  let action = current === title ? 'already' : current ? `other:${current}` : 'assign';
  if (action === 'assign' && apply && milestone) {
    gh('-X', 'PATCH', `repos/${repo}/issues/${n}`, '-F', `milestone=${milestone.number}`);
    action = 'assigned';
  }
  items.push({ number: n, kind, title: it.title, action });
}

console.log(
  JSON.stringify(
    {
      repo,
      milestone: milestone ? { title: milestone.title, number: milestone.number, state: milestone.state, url: milestone.html_url } : null,
      exists: Boolean(milestone),
      created,
      applied: apply && Boolean(milestone),
      items,
    },
    null,
    2,
  ),
);
