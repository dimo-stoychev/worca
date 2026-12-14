// plugins/pr-review/ci/review-task.mjs — write the review automation's task text for a pull
// request event, so CI and the automation rule give the reviewers the same words. Reads Worca's
// code (buildTask), changes none. Usage: --worca-app <dir> --event <file> --out <file> [--evidence-dir <dir>].
// --evidence-dir adds one last line naming the folder the gate reads the browser evidence from
// (scripts/pr-review-gate.mjs resolveEvidenceDir): the gate's `evidenceDir` param, given by the job that starts the run.
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

const SHA = /^[0-9a-f]{40}$/i;
const SAFE_REF = /^[A-Za-z0-9._/-]{1,200}$/;

/** The event fields the task text needs, or why the payload is refused. Pure. */
export function prEventOf(payload) {
  const pr = payload?.pull_request;
  if (!pr || !Number.isInteger(pr.number) || !SHA.test(String(pr.head?.sha || ''))) {
    return { ok: false, error: 'the event is not a pull request event' };
  }
  const baseRef = String(pr.base?.ref ?? '');
  if (!SAFE_REF.test(baseRef) || baseRef.startsWith('-')) {
    return { ok: false, error: 'the base branch name is not safe to diff against' };
  }
  return {
    ok: true,
    ev: {
      kind: 'pr', number: pr.number, title: pr.title, body: pr.body, url: pr.html_url,
      repo: pr.base?.repo?.full_name, author: pr.user?.login, headSha: pr.head.sha, baseRef, baseRemote: 'origin',
    },
  };
}

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

/** Returns the exit code: 0, or 2 with `pr-review: <error>` on stderr and no file written. */
export async function main(argv) {
  const app = arg(argv, '--worca-app');
  const eventFile = arg(argv, '--event');
  const out = arg(argv, '--out');
  const fail = (m) => { process.stderr.write(`pr-review: ${m}\n`); return 2; };
  if (!app || !eventFile || !out) return fail('usage: --worca-app <dir> --event <file> --out <file>');
  let payload;
  try { payload = JSON.parse(readFileSync(eventFile, 'utf8')); } catch { return fail('the event is not a pull request event'); }
  const res = prEventOf(payload);
  if (!res.ok) return fail(res.error);
  const evidenceDir = arg(argv, '--evidence-dir');
  if (evidenceDir !== undefined && (!isAbsolute(evidenceDir) || evidenceDir.split(/[\\/]/).includes('..') || /[`\0\r\n]/.test(evidenceDir))) {
    return fail('--evidence-dir must be an absolute path with no ".." step');
  }
  const { buildTask } = await import(pathToFileURL(join(resolve(app), 'src/core/automations.mjs')).href);
  const evidence = evidenceDir ? `\n\nBrowser evidence folder: \`${evidenceDir}\`\n` : '';
  writeFileSync(out, buildTask(res.ev, { action: 'review' }) + evidence, 'utf8');
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
