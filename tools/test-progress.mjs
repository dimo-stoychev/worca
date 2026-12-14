// tools/test-progress.mjs — optional progress file and finish notification for a local suite run. Loaded only when
// WORCA_TEST_PROGRESS=1 or WORCA_TEST_NOTIFY=1 (tools/test.mjs), never in CI.
// The progress file is a contract any project's runner can write and any display can read (CONTRIBUTING.md, "Watch a
// suite's progress"): /tmp/test-progress-<uid>/<pid>.json. tools/statusline-test-progress.sh is a reader people copy
// into their own status line script, so a change that breaks that reader raises PROGRESS_VERSION.
// Nothing here may change a run's result: every error is swallowed.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const PROGRESS_VERSION = 1;
const WRITE_MS = 2000; // at most one write per interval, and only when something changed
const HEARTBEAT_MS = 30_000; // an unchanged file is still rewritten this often: readers drop one that went quiet
const ETA_MIN_SHARE = 0.03; // below this the pace says nothing yet

const isOn = (v) => /^(1|true|yes)$/i.test(v || '');

/** What this run shows. Off in CI, and for a file list (also --related's): those are short and not a suite. */
export function progressOptions(o, env = process.env) {
  const suite = !o.files.length && !env.CI;
  return { progress: suite && isOn(env.WORCA_TEST_PROGRESS), notify: suite && isOn(env.WORCA_TEST_NOTIFY) };
}

/** Not under tmpdir() on POSIX: a Worca run sets its own TMPDIR, and a reader must find every run in one place. */
export function progressDir(env = process.env, platform = process.platform, uid = process.getuid?.()) {
  if (env.WORCA_TEST_PROGRESS_DIR) return env.WORCA_TEST_PROGRESS_DIR;
  return platform === 'win32' ? join(tmpdir(), 'test-progress') : `/tmp/test-progress-${uid}`;
}

/** Each test file's test count from earlier runs, on this machine only (the total is not known before a file runs). */
export const countsFile = (env = process.env) => join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'worca-tests', 'counts.json');

const isCount = (n) => Number.isInteger(n) && n >= 0;
export function readCounts(file) {
  try { return Object.fromEntries(Object.entries(JSON.parse(readFileSync(file, 'utf8'))).filter(([, n]) => isCount(n))); } catch { return {}; }
}

function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try { writeFileSync(tmp, text, { mode: 0o600 }); renameSync(tmp, file); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

export function saveCounts(file, measured) {
  try {
    if (!Object.keys(measured).length) return;
    mkdirSync(dirname(file), { recursive: true });
    writeAtomic(file, JSON.stringify({ ...readCounts(file), ...measured }));
  } catch { /* the next run shows an older total */ }
}

const gone = (pid) => { try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; } };

/** Make the folder, drop the files of runs that died, and return this run's file; null when the folder is not ours. */
export function openProgressFile(dir, pid = process.pid) {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const st = lstatSync(dir); // /tmp is shared: never write through another account's folder or link
    if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) return null;
    for (const name of readdirSync(dir)) {
      const m = /^(\d+)\.json$/.exec(name);
      if (m && Number(m[1]) !== pid && gone(Number(m[1]))) rmSync(join(dir, name), { force: true });
    }
    return join(dir, `${pid}.json`);
  } catch { return null; }
}

export const removeProgressFile = (file) => { try { if (file) rmSync(file, { force: true }); } catch { /* readers drop it: its pid is gone */ } };

/**
 * One run's state. `weights` are the files' expected seconds and `counts` their last known test counts. A file's end
 * arrives at once, but its tests' results wait for every file listed ahead of it: until its own summary is in, a
 * finished file counts with its last known number, and a red one as one failure.
 */
export function createProgress({ files, weights = {}, counts = {} }) {
  const finished = new Map(); // file → passed
  const exact = new Map(); // file → { tests, failed, skipped }
  const known = files.some((f) => f in counts);
  const w = (f) => weights[f] ?? 1;
  const all = files.reduce((a, f) => a + w(f), 0);
  const testsOf = (f) => exact.get(f)?.tests ?? counts[f] ?? 0;
  const sum = (list, fn) => list.reduce((a, f) => a + fn(f), 0);
  return {
    fileDone(f, passed) { finished.set(f, passed); },
    fileCounts(f, { tests, failed = 0, skipped = 0 }) { exact.set(f, { tests, failed, skipped }); },
    snapshot(elapsedMs) {
      const done = [...finished.keys()];
      const share = all > 0 ? Math.min(1, sum(done, w) / all) : 0;
      return {
        percent: finished.size >= files.length ? 100 : Math.min(99, Math.floor(share * 100)),
        done: sum(done, testsOf),
        total: known ? sum(files, testsOf) : null,
        failed: sum(done, (f) => (finished.get(f) ? 0 : Math.max(1, exact.get(f)?.failed ?? 0))),
        etaSec: share >= ETA_MIN_SHARE ? Math.round((elapsedMs * (1 - share)) / share / 1000) : null,
      };
    },
    result() {
      return {
        counts: Object.fromEntries([...exact].map(([f, c]) => [f, c.tests])),
        failedFiles: [...finished].filter(([, passed]) => !passed).map(([f]) => f).sort(),
        skipped: [...exact.values()].reduce((a, c) => a + c.skipped, 0),
        ...this.snapshot(0),
      };
    },
  };
}

/** In tools/test-run.mjs: follow the event stream, keep the progress file current and leave the result for the parent. */
export function trackProgress(stream, { file, resultFile, head, ...state }, { rel, isFileLevel }) {
  const progress = createProgress(state);
  let last = '';
  let lastAt = 0;
  const write = () => {
    if (!file) return;
    const now = Date.now();
    const snap = progress.snapshot(now - head.startedAt);
    const key = JSON.stringify(snap);
    if (key === last && now - lastAt < HEARTBEAT_MS) return;
    try { writeAtomic(file, JSON.stringify({ v: PROGRESS_VERSION, ...head, ...snap, updatedAt: now })); last = key; lastAt = now; } catch { /* the next tick tries again */ }
  };
  // Rewritten as the run goes, so a suite killed at its time limit still leaves what it had.
  const saveResult = () => { try { writeAtomic(resultFile, JSON.stringify(progress.result())); } catch { /* no details in the notification */ } };
  stream.on('test:complete', (ev) => {
    if (ev.nesting === 0 && ev.file && isFileLevel(ev)) progress.fileDone(rel(ev.file), ev.details?.passed !== false);
  });
  stream.on('test:summary', (ev) => {
    if (ev.file === undefined || !ev.counts) return;
    const { tests, failed, cancelled, skipped } = ev.counts;
    progress.fileCounts(rel(ev.file), { tests, failed: failed + cancelled, skipped });
  });
  write();
  const timer = setInterval(() => { write(); saveResult(); }, WRITE_MS);
  timer.unref();
  stream.on('close', () => { clearInterval(timer); saveResult(); });
}

const commas = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
const shortName = (f) => basename(f).replace(/\.test\.mjs$|\.mjs$/, '');

/** The finish notification's words. A failure has a sound; a pass is silent. */
export function notification({ code, timedOut = false, elapsedMs, branch, result }) {
  const sec = Math.round(elapsedMs / 1000);
  const took = sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${sec}s`;
  const subtitle = [branch, took].filter(Boolean).join(' · ');
  if (code === 0) return { title: 'Worca tests passed', subtitle, body: result ? `${commas(result.done - result.skipped)} passed${result.skipped ? `, ${commas(result.skipped)} skipped` : ''}` : 'All tests passed', sound: null };
  const names = (result?.failedFiles || []).map(shortName);
  const more = names.length > 3 ? `, +${names.length - 3} more` : '';
  return {
    title: timedOut ? 'Worca tests stopped at the time limit' : result?.failed ? `Worca tests failed: ${commas(result.failed)}` : 'Worca tests failed',
    subtitle,
    body: names.length ? names.slice(0, 3).join(', ') + more : 'See the test output',
    sound: 'Basso',
  };
}

/** macOS only. The words travel as arguments, never inside the script's text. */
export function sendNotification({ title, subtitle, body, sound }, { platform = process.platform, run = spawnSync } = {}) {
  if (platform !== 'darwin') return false;
  const show = `display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv)${sound ? ' sound name (item 4 of argv)' : ''}`;
  try {
    return run('/usr/bin/osascript', ['-e', 'on run argv', '-e', show, '-e', 'end run', body, title, subtitle, ...(sound ? [sound] : [])],
      { stdio: 'ignore', timeout: 5000 }).status === 0;
  } catch { return false; }
}

export function currentBranch(cwd) {
  try { return spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8', timeout: 5000 }).stdout.trim() || null; } catch { return null; }
}

/** In tools/test.mjs, around the suite: `child` goes into files.json, `finish` runs once the suite has ended. */
export function startProgress({ show, root, files, weightOf, workDir, env = process.env }) {
  const startedAt = Date.now();
  const cache = countsFile(env);
  const counts = readCounts(cache);
  const file = show.progress ? openProgressFile(progressDir(env)) : null;
  const resultFile = join(workDir, 'progress-result.json');
  // The branch is read now: the checkout may have moved on by the time the suite ends.
  const branch = currentBranch(root);
  if (file) process.on('exit', () => removeProgressFile(file));
  return {
    child: {
      file, resultFile, head: { label: 'worca', cwd: root, branch, pid: process.pid, startedAt }, files,
      weights: Object.fromEntries(files.map((f) => [f, weightOf(f)])),
      counts: Object.fromEntries(files.filter((f) => f in counts).map((f) => [f, counts[f]])),
    },
    finish({ code, timedOut, interrupted }) {
      removeProgressFile(file);
      let result = null;
      try { result = JSON.parse(readFileSync(resultFile, 'utf8')); } catch { /* ended before its first write */ }
      if (result) saveCounts(cache, result.counts);
      if (show.notify && !interrupted) sendNotification(notification({ code, timedOut, elapsedMs: Date.now() - startedAt, branch, result }));
    },
  };
}
