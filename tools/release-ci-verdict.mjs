// tools/release-ci-verdict.mjs — may a release tag reuse dev CI instead of running the suite again?
//
// A release commit (worca-release Step 4) changes only the version: package.json's "version" and
// npm-shrinkwrap.json's "version" and packages[""].version. Its parent is a dev commit that ci.yml
// already tested in full (the fast tier on three Node versions, the slow tier, the UI proofs). When
// that holds, the release workflow skips its own test shards and publishes on the parent's verdict.
//
// The answer, written to $GITHUB_OUTPUT as reuse=true|false and reason=<words>:
//   reuse=true   the tagged commit changes only the version, and ci.yml's push run on its parent passed
//   reuse=false  anything else that is not a failure: the release runs its own test shards, as before
//                (more files changed, a version-only check that does not hold, no push run on the parent)
// Exit 1 when ci.yml's push run on the parent FAILED: never ship the code dev CI rejected, and never
// let a re-test on the tag paper over it. Exit 2 on a usage error (no GITHUB_REPOSITORY / GH_TOKEN).
//
// A parent whose CI is still running is waited for (WAIT_MINUTES, default 45): a release is usually
// tagged minutes after its parent landed. Only `node:` builtins: the job runs no `npm ci`.
//
//   GITHUB_REPOSITORY  owner/repo          GH_TOKEN  a token with actions: read
//   GITHUB_OUTPUT      the step's output file (optional outside Actions)
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const VERSION_FILES = ['package.json', 'npm-shrinkwrap.json'];
export const CI_WORKFLOW = '.github/workflows/ci.yml';

const withoutVersion = (file, text) => {
  const doc = JSON.parse(text);
  delete doc.version;
  if (file === 'npm-shrinkwrap.json' && doc.packages?.['']) delete doc.packages[''].version;
  return JSON.stringify(doc);
};

/**
 * Whether the commit changes only the version. `changed` is the list of changed paths; `before` and
 * `after` map each changed file to its text at the parent and at the commit.
 * @returns {{ ok: boolean, reason: string }}
 */
export function versionOnlyChange(changed, before, after) {
  if (!changed.length) return { ok: false, reason: 'the tagged commit changes nothing (expected a version bump)' };
  const other = changed.filter((f) => !VERSION_FILES.includes(f));
  if (other.length) {
    const named = other.slice(0, 5).join(', ') + (other.length > 5 ? ` and ${other.length - 5} more` : '');
    return { ok: false, reason: `the tagged commit changes more than the version: ${named}` };
  }
  for (const f of changed) {
    let same;
    try { same = withoutVersion(f, before[f]) === withoutVersion(f, after[f]); } catch { return { ok: false, reason: `${f} is not readable JSON on both sides` }; }
    if (!same) return { ok: false, reason: `${f} changes more than its version` };
  }
  return { ok: true, reason: 'the tagged commit changes only the version' };
}

/**
 * The verdict of ci.yml's newest push run on a commit, from GET /actions/runs?head_sha=…&event=push.
 * @returns {'success'|'failure'|'pending'|'missing'}
 */
export function ciRunVerdict(runs) {
  const mine = (runs || []).filter((r) => r.path === CI_WORKFLOW && r.event === 'push');
  if (!mine.length) return 'missing';
  const newest = mine.reduce((a, b) => ((b.run_number ?? 0) * 1000 + (b.run_attempt ?? 1) > (a.run_number ?? 0) * 1000 + (a.run_attempt ?? 1) ? b : a));
  if (newest.status !== 'completed') return 'pending';
  return newest.conclusion === 'success' ? 'success' : 'failure';
}

/**
 * Polls the parent's ci.yml push run until it settles. A run that has not appeared within
 * `missingMs` is "missing" (the parent never ran dev CI); a pending one is waited for up to `waitMs`.
 */
export async function awaitCiVerdict({ listRuns, waitMs, missingMs = 3 * 60_000, everyMs = 30_000, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  const start = now();
  for (;;) {
    const v = ciRunVerdict(await listRuns());
    const waited = now() - start;
    if (v === 'success' || v === 'failure') return v;
    if (v === 'missing' && waited >= missingMs) return 'missing';
    if (v === 'pending' && waited >= waitMs) return 'timeout';
    log(`dev CI on the parent: ${v}, waited ${Math.round(waited / 1000)} s`);
    await sleep(everyMs);
  }
}

const git = (args) => execFileSync('git', args, { encoding: 'utf8' });

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !token) { console.error('release-ci-verdict: GITHUB_REPOSITORY and GH_TOKEN are required'); return 2; }
  const out = (reuse, reason) => {
    console.log(`reuse=${reuse}: ${reason}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `reuse=${reuse}\nreason=${reason}\n`);
  };

  const parent = git(['rev-parse', 'HEAD^']).trim();
  const changed = git(['diff', '--name-only', 'HEAD^', 'HEAD']).split('\n').filter(Boolean);
  const read = (rev) => Object.fromEntries(changed.filter((f) => VERSION_FILES.includes(f)).map((f) => {
    try { return [f, git(['show', `${rev}:${f}`])]; } catch { return [f, '']; }
  }));
  const change = versionOnlyChange(changed, read('HEAD^'), read('HEAD'));
  if (!change.ok) { out(false, `${change.reason}; running the release's own tests`); return 0; }

  const listRuns = async () => {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/runs?head_sha=${parent}&event=push&per_page=50`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
    });
    if (!r.ok) { console.log(`::warning::listing runs for ${parent} answered ${r.status}`); return null; }
    return (await r.json()).workflow_runs;
  };
  const waitMs = Number(process.env.WAIT_MINUTES || 45) * 60_000;
  const v = await awaitCiVerdict({ listRuns, waitMs, log: (l) => console.log(l) });
  if (v === 'success') { out(true, `${change.reason}, and dev CI passed on its parent ${parent.slice(0, 9)}`); return 0; }
  if (v === 'failure') { console.log(`::error::dev CI (ci.yml) FAILED on ${parent} — the code this tag ships. Fix dev and tag a new version.`); return 1; }
  out(false, v === 'missing' ? `dev CI never ran on the parent ${parent.slice(0, 9)}; running the release's own tests` : `dev CI on the parent ${parent.slice(0, 9)} did not finish in time; running the release's own tests`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) process.exitCode = await main();
