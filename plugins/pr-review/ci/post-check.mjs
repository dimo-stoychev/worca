// plugins/pr-review/ci/post-check.mjs — the Post job: post the review the Review job left (through
// `worca pr post`, which validates it) and publish the "PR review" check from the outcome. Nothing here
// reads the verdict's text. Runs with a write token and no model key; every call is an argv array, no shell.
// Usage: --result <dir> --pr <url> --head <sha> --repo <owner/name> --fork <true|false>.
// Exit: 0 once the check is published, 1 when the check-run call fails, 2 on a bad argument.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { parseOutcomeText, checkFor } from './outcome.mjs';

const MAX_OUTCOME_BYTES = 1024;
const MAX_VERDICT_BYTES = 1024 * 1024;

function arg(argv, name) {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function readOutcome(dir) {
  const file = join(dir, 'outcome.json');
  let text;
  try {
    if (statSync(file).size > MAX_OUTCOME_BYTES) return { invalid: 'the outcome file is larger than 1024 bytes' };
    text = readFileSync(file, 'utf8');
  } catch { return null; }
  const parsed = parseOutcomeText(text);
  return parsed.ok ? parsed.outcome : { invalid: parsed.error };
}

// Only the enum `verdict` field of the file `worca pr post` has already accepted; never its text.
function readVerdictField(dir) {
  const file = join(dir, 'verdict.json');
  try {
    if (statSync(file).size > MAX_VERDICT_BYTES) return undefined;
    const v = JSON.parse(readFileSync(file, 'utf8'))?.verdict;
    return typeof v === 'string' && /^[a-z_]{1,32}$/.test(v) ? v : undefined;
  } catch { return undefined; }
}

export async function main(argv, { spawn = spawnSync } = {}) {
  const result = arg(argv, '--result');
  const pr = arg(argv, '--pr');
  const head = arg(argv, '--head');
  const repo = arg(argv, '--repo');
  const fork = arg(argv, '--fork') === 'true';
  if (!result || !pr || !/^[0-9a-f]{40}$/i.test(head ?? '') || !/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) {
    process.stderr.write('post-check: --result, --pr, a 40-hex --head and an owner/name --repo are required\n');
    return 2;
  }

  let outcome = null;
  let post;
  let verdictField;
  if (!fork) {
    outcome = readOutcome(result);
    if (outcome?.outcome === 'verdict') {
      const r = spawn('worca', ['pr', 'post', '--pr', pr, '--verdict', join(result, 'verdict.json'), '--head', head, '--json'], { encoding: 'utf8' });
      let json = {};
      try { json = JSON.parse(String(r.stdout ?? '')) ?? {}; } catch { json = {}; }
      post = { exit: r.status ?? 1, json };
      verdictField = readVerdictField(result);
    }
  }

  const check = checkFor({ fork, outcome, post, verdictField });
  const gh = spawn('gh', [
    'api', `repos/${repo}/check-runs`, '-X', 'POST',
    '-f', 'name=PR review',
    '-f', `head_sha=${head}`,
    '-f', 'status=completed',
    '-f', `conclusion=${check.conclusion}`,
    '-f', `output[title]=${check.title}`,
    '-f', `output[summary]=${check.summary}`,
  ], { encoding: 'utf8' });
  if (gh.status !== 0) {
    process.stderr.write(`post-check: the check-run call failed (exit ${gh.status ?? 'none'})\n`);
    return 1;
  }
  process.stdout.write(`PR review: ${check.conclusion}: ${check.title}\n`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
