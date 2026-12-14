// plugins/pr-review/measure/run-case.mjs — run one case of a measurement set in silent mode and return its row.
// It prepares a scratch checkout at the head, writes the task text as the CI trigger does, runs the review workflow
// headless and settings-free, exports the verdict and renders it as a dry run. Nothing is posted: the only
// `pr post` call is a dry run with no pull request, and host tokens are removed from every process started here.
import { spawn as nodeSpawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as writeTask } from '../ci/review-task.mjs';
import { main as exportVerdict } from '../ci/export-verdict.mjs';
import { pipelineDirOf } from '../ci/outcome.mjs';
import { issuesOfVerdict, scoreRow } from './score.mjs';

const APP_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const HOST_TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'AZURE_DEVOPS_EXT_PAT'];
const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const HEAD_BRANCH = 'pr-review-measure';

/** The environment of every process a case starts: the prReview flag, no colour, no host token. */
export function silentEnv(env) {
  const out = { ...env, WORCA_FLAGS: 'prReview', NO_COLOR: '1', GIT_TERMINAL_PROMPT: '0' };
  delete out.FORCE_COLOR;
  for (const k of Object.keys(out)) {
    if (HOST_TOKENS.includes(k) || k.startsWith('WORCA_GITHUB_') || k.startsWith('WORCA_ADO_')) delete out[k];
  }
  return out;
}

/** Start a command with an argument array (no shell) and collect what it prints. Past `timeoutMs` its process group is killed. */
function exec(spawn, cmd, args, { env, timeoutMs } = {}) {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let timer = null;
    let settled = false;
    const finish = (code, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done({ code, stdout, stderr, timedOut });
    };
    let child;
    try { child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }); } catch (e) { stderr = String(e?.message ?? e); finish(127); return; }
    if (timeoutMs) {
      timer = setTimeout(() => {
        try { if (child.pid > 0) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* already gone */ } }
        finish(255, true);
      }, timeoutMs);
    }
    child.stdout?.on('data', (d) => { stdout += d; });
    child.stderr?.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { stderr += String(e?.message ?? e); finish(127); });
    child.on('close', (code) => finish(code ?? 255));
  });
}

/** The lens of each issue by its marker id, from the newest `pr-issues-cycle<n>.json` assemble wrote; {} when there is none. */
function lensesOf(pipelineDir) {
  try {
    const cycle = (n) => Number(/^pr-issues-cycle(\d+)\.json$/.exec(n)[1]);
    const name = readdirSync(pipelineDir).filter((n) => /^pr-issues-cycle\d+\.json$/.test(n)).sort((a, b) => cycle(a) - cycle(b)).at(-1);
    const list = JSON.parse(readFileSync(join(pipelineDir, name), 'utf8')).issues;
    return Object.fromEntries(list.filter((i) => i.id && i.lens).map((i) => [i.id, String(i.lens)]));
  } catch { return {}; }
}

/**
 * Run one case. `worcaBin` is the worca command, as a list or as words ("node src/cli/worca-cc.mjs"). `env` must
 * name the same Worca home as this process, because the verdict is read here, in this process. `judgements` are
 * this case's marks (issue id → valid | invalid).
 * Row: { id, kind, pr, outcome, reason, runId, pipelineDir, costUsd, wallMs, verdict, review, issues, warnings,
 * error, match | judge }. `error` means the case gave no result; `warnings` are lines that leave the result standing.
 */
export async function runCase(c, { worcaBin = 'worca', workflow, scratch, env = process.env, spawn = nodeSpawn, timeoutMs = DEFAULT_TIMEOUT_MS, worcaApp = APP_ROOT, tolerance, judgements } = {}) {
  const row = {
    id: c.id, kind: c.kind, pr: c.pr ?? null, outcome: null, reason: null, runId: null, pipelineDir: null,
    costUsd: null, wallMs: 0, verdict: null, review: null, issues: [], warnings: [], error: null,
  };
  const end = (error) => { if (error) row.error = error; return scoreRow(row, c, { tolerance, judgements }); };
  const silent = silentEnv(env);
  const [bin, ...lead] = Array.isArray(worcaBin) ? worcaBin : String(worcaBin).trim().split(/\s+/);
  const worca = (args, opts = {}) => exec(spawn, bin, [...lead, ...args], { env: silent, ...opts });
  const dir = join(scratch, c.id);
  const repo = join(dir, 'repo');
  // No background maintenance: it would outlive the call and write into a scratch folder that is removed later.
  const git = (...args) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { env: silent, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const tried = (...args) => { try { git(...args); return true; } catch { return false; } };

  // 1. A scratch checkout of the head, with origin/<base> to diff against.
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const local = !c.repo.startsWith('https://');
  if (!tried('clone', '--quiet', '--no-checkout', ...(local ? ['--no-hardlinks'] : []), '--', c.repo, repo)) return end(`${c.repo} could not be cloned`);
  const commit = `${c.head}^{commit}`;
  if (!tried('-C', repo, 'cat-file', '-e', commit) && !(tried('-C', repo, 'fetch', '--quiet', 'origin', c.head) && tried('-C', repo, 'cat-file', '-e', commit))) {
    return end(`head ${c.head} not found in ${c.repo}`);
  }
  // On a branch, not detached: a run forks its worktree from the checkout's current branch, and with none it would
  // start from the default branch and review nothing.
  if (!tried('-C', repo, 'checkout', '--quiet', '-B', HEAD_BRANCH, c.head)) return end(`head ${c.head} could not be checked out`);
  if (!tried('-C', repo, 'fetch', '--quiet', 'origin', `+refs/heads/${c.base}:refs/remotes/origin/${c.base}`)) return end(`base ${c.base} not found in ${c.repo}`);

  // 2. The task text, from the CI trigger's own module.
  const event = { pull_request: { number: 0, title: c.title, body: c.body ?? '', draft: false, base: { ref: c.base }, head: { sha: git('-C', repo, 'rev-parse', 'HEAD') } } };
  const task = join(dir, 'task.md');
  writeFileSync(join(dir, 'event.json'), JSON.stringify(event));
  if (await writeTask(['--worca-app', worcaApp, '--event', join(dir, 'event.json'), '--out', task]) !== 0) return end('the task text could not be written');

  // 3. The review run, with the CI trigger's flags.
  const started = Date.now();
  const ran = await worca(['--project', repo, '--file', task, '--workflow', workflow, '--no-human', '--yes', '--no-checkout-settings', '--guardrails', 'confined'], { timeoutMs });
  row.wallMs = Date.now() - started;
  const log = join(dir, 'run.log');
  writeFileSync(log, `${ran.stdout}\n${ran.stderr}`);
  if (ran.timedOut) return end('timed out');

  // 4. The outcome and the verdict, as the CI Review job exports them.
  await exportVerdict(['--worca-app', worcaApp, '--log', log, '--exit', String(ran.code), '--out', dir]);
  const outcome = JSON.parse(readFileSync(join(dir, 'outcome.json'), 'utf8'));
  row.outcome = outcome.outcome;
  row.reason = outcome.reason;
  row.pipelineDir = pipelineDirOf(ran.stdout);

  // 5. The run's own cost.
  if (row.pipelineDir) {
    row.runId = /-([0-9a-f]{8})$/i.exec(basename(row.pipelineDir))?.[1]?.toLowerCase() ?? null;
    const shown = row.runId ? await worca(['runs', row.runId, '--json']) : { code: 1, stderr: 'the pipeline directory names no run id' };
    let cost;
    try { cost = shown.code === 0 ? JSON.parse(shown.stdout).costUsd : undefined; } catch { /* not JSON */ }
    if (typeof cost === 'number' && Number.isFinite(cost)) row.costUsd = cost;
    else row.warnings.push(`the cost could not be read: ${String(shown.stderr || 'worca runs gave no costUsd').trim().split('\n')[0]}`);
  }

  // 6. The review that would be posted: a dry run with no pull request.
  const verdictFile = join(dir, 'verdict.json');
  if (row.outcome !== 'verdict' || !existsSync(verdictFile)) return end();
  const rendered = await worca(['pr', 'post', '--verdict', verdictFile, '--dry-run', '--json']);
  let review;
  try { review = rendered.code === 0 ? JSON.parse(rendered.stdout).review : undefined; } catch { /* not JSON */ }
  if (!review) return end(rendered.code === 2 ? 'the verdict did not validate' : 'the review could not be rendered');
  const verdict = JSON.parse(readFileSync(verdictFile, 'utf8'));
  const lenses = lensesOf(row.pipelineDir);
  row.verdict = { verdict: verdict.verdict ?? null, score: verdict.score ?? null, summary: verdict.summary ?? '' };
  row.review = review;
  row.issues = issuesOfVerdict(verdict).map((i) => (lenses[i.id] ? { ...i, lens: lenses[i.id] } : i));
  return end();
}
