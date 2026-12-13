// plugins/pr-review/ci/outcome.mjs — what a headless review run left behind, as a small file the
// Post job treats as untrusted, and the check the Post job reports from it. Pure; no I/O.

export const OUTCOME_VERSION = 1;
const MAX_OUTCOME_BYTES = 1024;
const OUTCOMES = ['verdict', 'none', 'stopped'];
const REASONS = [null, 'paused', 'failed'];
const KEYS = ['version', 'outcome', 'reason', 'runExit'];

/** The run's outcome from its exit code, its pipeline directory (null when the log named none) and its verdicts. */
export function outcomeOfRun({ exitCode, pipelineDir, verdicts }) {
  const valid = Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255;
  const runExit = valid ? exitCode : 255;
  const make = (outcome, reason) => ({ version: OUTCOME_VERSION, outcome, reason, runExit });
  if (!valid || !pipelineDir) return make('stopped', 'failed');
  if (runExit === 3) return make('stopped', 'paused');
  if (runExit !== 0) return make('stopped', 'failed');
  return (verdicts?.length ?? 0) > 0 ? make('verdict', null) : make('none', null);
}

/** The last `Pipeline directory: <path>` line of the run's log, or null. */
export function pipelineDirOf(logText) {
  const lines = String(logText ?? '').split(/\r?\n/);
  let found = null;
  for (const line of lines) {
    const m = /^Pipeline directory: (.+)$/.exec(line);
    if (m) found = m[1];
  }
  return found;
}

/** Outcome file text (untrusted) → { ok: true, outcome } | { ok: false, error }. */
export function parseOutcomeText(text) {
  const raw = String(text ?? '');
  if (Buffer.byteLength(raw, 'utf8') > MAX_OUTCOME_BYTES) return { ok: false, error: 'the outcome file is larger than 1024 bytes' };
  let obj;
  try { obj = JSON.parse(raw); } catch { return { ok: false, error: 'the outcome file is not valid JSON' }; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'the outcome must be a JSON object' };
  if (obj.version !== OUTCOME_VERSION) return { ok: false, error: 'the outcome version is not 1' };
  if (!OUTCOMES.includes(obj.outcome)) return { ok: false, error: 'the outcome is not verdict, none or stopped' };
  if (!REASONS.includes(obj.reason)) return { ok: false, error: 'the reason is not paused or failed' };
  if (!Number.isInteger(obj.runExit) || obj.runExit < 0 || obj.runExit > 255) return { ok: false, error: 'the run exit is not a number from 0 to 255' };
  const extra = Object.keys(obj).find((k) => !KEYS.includes(k));
  if (extra !== undefined) return { ok: false, error: `the outcome has an unknown key: ${extra.slice(0, 40)}` };
  return { ok: true, outcome: { version: obj.version, outcome: obj.outcome, reason: obj.reason, runExit: obj.runExit } };
}

const POSTED = 'The review is posted on the pull request.';

/**
 * The check the Post job reports. `outcome` is the parsed outcome, `{ invalid: error }`, or null/undefined
 * (no file); `post` is `{ exit, json }` of `worca pr post --json`. No verdict text goes into the check.
 */
export function checkFor({ fork, outcome, post, verdictField }) {
  const res = (conclusion, title, summary) => ({ conclusion, title, summary });
  if (fork) return res('neutral', 'Not reviewed: pull requests from forks are not reviewed', 'Pull requests from forks are not reviewed.');
  if (!outcome) return res('neutral', 'Review not available', 'The review run left no result.');
  if (outcome.invalid !== undefined) return res('failure', 'The review result did not validate', 'The review run left a result that did not validate, so nothing was posted.');
  if (outcome.outcome === 'stopped') {
    if (outcome.reason === 'paused') return res('neutral', 'Review stopped: the cost limit or an error paused it', 'The review run was paused before it finished.');
    return res('neutral', 'Review not available', 'The review run did not finish.');
  }
  if (outcome.outcome === 'none') return res('neutral', 'No review: the gate skipped this pull request or the run wrote none', 'The run wrote no review for this pull request.');
  if (post?.exit === 2) return res('failure', 'The review result did not validate', 'The review did not validate, so nothing was posted.');
  if (post?.exit !== 0) return res('neutral', 'Review not posted', 'The review could not be posted.');
  const json = post.json;
  if (json?.event === 'REQUEST_CHANGES' || verdictField === 'request_changes') return res('failure', 'Changes requested', `The review asks for changes. ${POSTED}`);
  return res('success', 'Reviewed', `The pull request was reviewed. ${POSTED}`);
}
