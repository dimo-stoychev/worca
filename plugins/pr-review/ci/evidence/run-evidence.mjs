// The Evidence job's one step: build and run the pull request's code with no secrets, run the browser
// checks, and write evidence.json (see format.mjs) plus screenshots. A problem with the evidence is
// reported in the file; the script itself always exits 0 once the arguments are good.
import { spawn as nodeSpawn, execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { findChrome as realFindChrome, launchChrome as realLaunchChrome, connect as realConnect } from './cdp.mjs';
import { checkNonFunctional, checkPerformance, checkRoute } from './checks.mjs';
import { loadEvidenceConfig } from './config.mjs';
import { MAX_CHECKS, MAX_SCREENSHOTS, parseEvidenceText, statusOfChecks, checkError, EVIDENCE_VERSION } from './format.mjs';
import { liveCheckOf } from '../../gate/scan-checkout.mjs';

// The gate's rule for a base ref (scripts/pr-review-gate.mjs).
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}(?:[~^]\d{0,3})*$/;
const HEAD = /^[0-9a-f]{40}$/;
const LOG_KEEP = 200 * 1024;
const FLAGS = ['checkout', 'base-ref', 'head', 'criteria-dir', 'out'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = String(argv[i] ?? '').replace(/^--/, '');
    if (!FLAGS.includes(k) || argv[i + 1] === undefined) return { problem: `unknown or incomplete argument "${String(argv[i]).slice(0, 40)}"` };
    a[k] = argv[i + 1];
  }
  for (const k of FLAGS) if (!a[k]) return { problem: `--${k} is required` };
  if (!HEAD.test(a.head)) return { problem: '--head must be a 40-character commit id' };
  if (!REF.test(a['base-ref'])) return { problem: '--base-ref is not a valid branch name' };
  const c = a['criteria-dir'];
  if (c.includes('..') || c.startsWith('/') || c.startsWith('-')) return { problem: '--criteria-dir must be a relative folder inside the repository' };
  return { args: a };
}

const gitExec = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });

function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

function tailLog(file) {
  try {
    if (statSync(file).size <= LOG_KEEP) return;
    const buf = readFileSync(file);
    writeFileSync(file, buf.subarray(buf.length - LOG_KEEP));
  } catch { /* no log */ }
}

const cleanText = (s, n = 200) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
const cleanName = (s) => String(s).replace(/[^A-Za-z0-9 ._:/#()-]/g, '_').slice(0, 80) || 'Check';
const cleanRoute = (s) => String(s).replace(/[^A-Za-z0-9/#?=&._-]/g, '_').slice(0, 200);

/**
 * The checks as they are written: one per id (of two with one id, a failing one wins, in the first one's place); a
 * check that does not validate becomes a failed check of its own, so it
 * never takes the others with it. `status` counts every check. Past MAX_CHECKS the list is cut for display: failing
 * checks are kept first, and a last check says how many were cut and how many of those failed.
 */
export function settleChecks(all) {
  const settle = (c, i) => {
    const err = checkError(c, i);
    if (!err) return c;
    const invalid = { id: c?.id, kind: c?.kind, name: 'Invalid check result', status: 'fail', detail: cleanText(`invalid check result: ${err}`, 400) };
    return checkError(invalid, i) ? { ...invalid, id: `invalid-${i + 1}`, kind: 'functional' } : invalid;
  };
  const byId = new Map();
  for (const c of all) {
    const first = byId.get(c?.id);
    const check = settle(c, first ? first.i : byId.size);
    if (!first) byId.set(c?.id, { i: byId.size, check });
    else if (check.status === 'fail' && first.check.status !== 'fail') first.check = check;
  }
  const checks = [...byId.values()].map((x) => x.check);
  const status = statusOfChecks(checks);
  if (checks.length <= MAX_CHECKS) return { checks, status, cut: 0 };
  const room = MAX_CHECKS - 1;
  const failing = checks.filter((c) => c.status === 'fail').slice(0, room);
  const keep = new Set([...failing, ...checks.filter((c) => c.status !== 'fail').slice(0, room - failing.length)]);
  const dropped = checks.filter((c) => !keep.has(c));
  const failed = dropped.filter((c) => c.status === 'fail').length;
  const note = { id: 'checks-cut', kind: 'functional', name: 'Checks not shown', status: failed ? 'fail' : 'warn',
    detail: `${dropped.length} more checks ran and are not shown; ${failed || 'none'} of them failed` };
  return { checks: [...checks.filter((c) => keep.has(c)), note], status, cut: dropped.length };
}

export async function main(argv, deps = {}) {
  const d = {
    spawn: nodeSpawn,
    exec: gitExec,
    findChrome: realFindChrome,
    launchChrome: realLaunchChrome,
    connect: realConnect,
    now: Date.now,
    fetch: globalThis.fetch,
    kill: process.kill.bind(process),
    ...deps,
  };
  const parsed = parseArgs(argv);
  if (parsed.problem) {
    console.error(`pr-review evidence: ${parsed.problem}`);
    return 2;
  }
  const { checkout, 'base-ref': baseRef, head, 'criteria-dir': criteriaDir, out } = parsed.args;
  mkdirSync(out, { recursive: true });
  const tmp = mkdtempSync(join(tmpdir(), 'pr-review-evidence-'));
  const home = join(out, '..', 'evidence-home');
  mkdirSync(home, { recursive: true });

  const groups = [];
  let chrome = null;
  let session = null;
  const shots = [];
  let checks = [];
  let verdict = { status: null, reason: null };

  const write = (status, reason = null) => {
    const body = { version: EVIDENCE_VERSION, status, ...(reason ? { reason } : {}), head, base: baseRef, checks: [], screenshots: [] };
    body.screenshots = shots.slice(0, MAX_SCREENSHOTS);
    for (const c of checks) if (c?.screenshot && !body.screenshots.includes(c.screenshot)) delete c.screenshot;
    const settled = settleChecks(checks);
    body.checks = settled.checks;
    if (settled.cut) console.log(`pr-review evidence: ${settled.cut} checks are not shown (the list holds ${MAX_CHECKS})`);
    if (status === null) body.status = settled.status;
    let text = JSON.stringify(body, null, 2);
    let again = parseEvidenceText(text, { head });
    if (!again.ok) {
      console.log(`pr-review evidence: the result did not validate: ${again.error}`);
      body.status = 'error';
      body.reason = 'command-failed';
      body.checks = [];
      body.screenshots = [];
      text = JSON.stringify(body, null, 2);
      again = parseEvidenceText(text, { head });
    }
    writeFileSync(join(out, 'evidence.json'), text);
    const ev = again.evidence ?? { status: 'error', checks: [] };
    const failed = ev.checks.filter((c) => c.status === 'fail').length;
    console.log(`pr-review evidence: ${ev.status}: ${ev.checks.length} checks, ${failed} failed`);
  };

  const env = (extra = {}) => ({ PATH: process.env.PATH ?? '', LANG: process.env.LANG ?? 'C.UTF-8', CI: 'true', HOME: home, TMPDIR: tmp, ...extra });

  // Runs `sh -c cmd`; resolves { code, timedOut } (the group is killed on a timeout).
  const runCommand = (cmd, cwd, childEnv, logFile, timeoutMs) => new Promise((resolve) => {
    const fd = openSync(logFile, 'a');
    const child = d.spawn('sh', ['-c', cmd], { cwd, env: childEnv, detached: true, stdio: ['ignore', fd, fd] });
    groups.push(child);
    let timer;
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { closeSync(fd); } catch { /* closed */ }
      tailLog(logFile);
      resolve(r);
    };
    child.on('exit', (code) => finish({ code: code ?? 1, timedOut: false }));
    child.on('error', () => finish({ code: 1, timedOut: false }));
    timer = setTimeout(() => { stopGroup(child); finish({ code: 1, timedOut: true }); }, timeoutMs);
  });

  function stopGroup(child) {
    try { d.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  }

  // Starts the app in its own process group and waits until it answers.
  async function startApp(config, cwd, logName) {
    const port = await freePort();
    const base = config.url.replace('{port}', String(port));
    const fd = openSync(join(out, logName), 'a');
    const child = d.spawn('sh', ['-c', config.start], { cwd, env: env({ PORT: String(port) }), detached: true, stdio: ['ignore', fd, fd] });
    try { closeSync(fd); } catch { /* closed */ }
    groups.push(child);
    let exited = false;
    child.on('exit', () => { exited = true; });
    child.on('error', () => { exited = true; });
    const readyUrl = new URL(config.readyPath, base).toString();
    await new Promise((r) => setImmediate(r));
    const until = Date.now() + config.timeouts.readyMs;
    while (Date.now() < until) {
      if (exited) return { reason: 'start-failed' };
      try {
        const res = await d.fetch(readyUrl, { signal: AbortSignal.timeout(2000) });
        if (res.status >= 200 && res.status < 400) return { base };
      } catch { /* not up yet */ }
      await sleep(Math.min(500, Math.max(0, until - Date.now())));
    }
    return { reason: exited ? 'start-failed' : 'not-ready' };
  }

  try {
    const live = liveCheckOf({ cwd: checkout, base: `origin/${baseRef}`, criteriaDir, exec: (a) => d.exec(a, checkout) });
    if (!live.required) { write('not-needed'); return 0; }

    const loaded = loadEvidenceConfig({ cwd: checkout, base: `origin/${baseRef}`, criteriaDir });
    if (loaded.missing) { write('not-configured'); return 0; }
    if (loaded.invalid) {
      console.log(`pr-review evidence: ${cleanText(loaded.invalid, 500)}`);
      write('error', 'invalid-config');
      return 0;
    }
    const config = loaded.config;

    if (config.setup.trim()) {
      const s = await runCommand(config.setup, checkout, env({ PORT: '0' }), join(out, 'setup.log'), config.timeouts.setupMs);
      if (s.code !== 0) { write('error', 'setup-failed'); return 0; }
    }

    const app = await startApp(config, checkout, 'app.log');
    if (!app.base) { write('error', app.reason); return 0; }

    const chromePath = d.findChrome();
    if (!chromePath) { write('error', 'browser-missing'); return 0; }
    chrome = await d.launchChrome({ chrome: chromePath, userDataDir: join(tmp, 'chrome') });
    session = await d.connect(chrome.wsUrl);

    const saveShot = (prefix = '') => async (name, buf) => {
      const file = `${prefix}${name}`;
      if (shots.length >= MAX_SCREENSHOTS) return;
      writeFileSync(join(out, file), buf);
      shots.push(file);
    };

    const deadline = d.now() + config.timeouts.checksMs;
    const realDeadline = Date.now() + config.timeouts.checksMs;
    let timedOut = false;
    const overTime = () => timedOut || (timedOut = d.now() > deadline);
    const withinTime = async (fn) => {
      const left = Math.max(1, realDeadline - Date.now());
      let timer;
      const limit = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), left); });
      try {
        const r = await Promise.race([fn(), limit]);
        if (r === 'timeout') { timedOut = true; return null; }
        return r;
      } finally { clearTimeout(timer); }
    };

    // Each unit is { id, kind, name, route, run }; a unit that did not run becomes a not-run check.
    const units = [];
    config.routes.forEach((r, i) => units.push({
      id: `route-${i + 1}`, kind: 'functional', name: `Route ${r.path}`, route: r.path,
      run: async () => [await checkRoute(session, { baseUrl: app.base, route: r, allowStatus: config.allowStatus, shotName: `route-${i + 1}`, index: i + 1, saveShot: saveShot() })],
    }));
    if (config.functional.command) {
      units.push({
        id: 'cmd-not-run', kind: 'functional', name: 'Project checks',
        run: async () => {
          const file = join(tmp, 'checks.json');
          const cmdEnv = env({ PORT: '0', PR_REVIEW_BASE_URL: app.base, PR_REVIEW_CHECKS_OUT: file, CHROME_BIN: chromePath });
          const r = await runCommand(config.functional.command, checkout, cmdEnv, join(out, 'functional.log'), Math.max(1, realDeadline - Date.now()));
          if (r.timedOut) { timedOut = true; return []; }
          return commandChecks(file, r.code);
        },
      });
    }
    if (config.nonfunctional.enabled) {
      config.nonfunctional.routes.forEach((p, i) => units.push({
        id: `nf-${i + 1}`, kind: 'nonfunctional', name: `Quality ${p}`, route: p,
        run: async () => {
          const prefix = i === 0 ? '' : `r${i + 1}-`;
          const list = await checkNonFunctional(session, { baseUrl: app.base, route: p, widths: config.nonfunctional.widths, saveShot: saveShot(prefix) });
          return list.map((c) => ({ ...c, id: `${prefix}${c.id}`.slice(0, 60), ...(c.screenshot ? { screenshot: `${prefix}${c.screenshot}` } : {}) }));
        },
      }));
    }
    if (config.performance.enabled) {
      units.push({
        id: 'perf-1', kind: 'performance', name: 'Performance', route: config.performance.routes[0],
        run: async () => {
          let compareBaseUrl;
          let baseDir = null;
          let baseApp = null;
          if (config.performance.compareBase) {
            try {
              baseDir = join(tmp, 'base');
              d.exec(['worktree', 'add', '--detach', baseDir, `origin/${baseRef}`], checkout);
              if (config.setup.trim()) {
                const s = await runCommand(config.setup, baseDir, env({ PORT: '0' }), join(out, 'base-setup.log'), config.timeouts.setupMs);
                if (s.code !== 0) throw new Error('base setup failed');
              }
              baseApp = await startApp(config, baseDir, 'base-app.log');
              compareBaseUrl = baseApp.base;
            } catch { compareBaseUrl = undefined; }
          }
          try {
            return await checkPerformance(session, { baseUrl: app.base, routes: config.performance.routes, reps: config.performance.reps, compareBaseUrl });
          } finally {
            if (baseDir) { try { d.exec(['worktree', 'remove', '--force', baseDir], checkout); } catch { /* already gone */ } }
          }
        },
      });
    }

    function commandChecks(file, code) {
      let text = null;
      try { text = readFileSync(file, 'utf8'); } catch { /* no file */ }
      if (text === null) {
        return code === 0 ? [] : [{ id: 'cmd-exit', kind: 'functional', name: 'Project checks', status: 'fail', detail: `the command exited with code ${code} and wrote no checks` }];
      }
      const kept = [];
      let problem = null;
      let list;
      try { list = JSON.parse(text); } catch { list = null; }
      if (!Array.isArray(list)) problem = 'the checks file is not a list';
      else {
        const seen = new Set();
        for (const entry of list) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry) || typeof entry.id !== 'string' || entry.id === 'exit' || entry.id === 'invalid') { problem ??= 'a check has no usable id'; continue; }
          const c = { ...entry, id: `cmd-${entry.id}` };
          delete c.screenshot;
          const one = parseEvidenceText(JSON.stringify({ version: 1, status: c.status === 'fail' ? 'failed' : 'passed', head, base: baseRef, checks: [c], screenshots: [] }));
          if (!one.ok) { problem ??= one.error; continue; }
          if (seen.has(c.id)) { problem ??= 'a check id repeats'; continue; }
          seen.add(c.id);
          kept.push(c);
        }
      }
      // The project's share is fixed so its output cannot push the runner's own checks past MAX_CHECKS.
      const share = MAX_CHECKS - 40;
      if (kept.length > share) {
        kept.length = share - 1;
        problem ??= `more than ${share - 1} checks`;
      }
      if (problem) kept.push({ id: 'cmd-invalid', kind: 'functional', name: 'Project checks', status: 'fail', detail: cleanText(`invalid check output: ${problem}`, 400) });
      if (code !== 0 && !kept.some((c) => c.status === 'fail')) kept.push({ id: 'cmd-exit', kind: 'functional', name: 'Project checks', status: 'fail', detail: `the command exited with code ${code}` });
      return kept;
    }

    for (const u of units) {
      if (overTime()) {
        checks.push({ id: u.id.startsWith('cmd-') ? 'cmd-not-run' : u.id, kind: u.kind, name: cleanName(u.name), status: 'not-run', ...(u.route ? { route: cleanRoute(u.route) } : {}) });
        continue;
      }
      let result = null;
      try {
        result = await withinTime(u.run);
      } catch (e) {
        result = [{ id: u.id, kind: u.kind, name: cleanName(u.name), status: 'fail', detail: cleanText(`the check could not run: ${e.message}`, 300) }];
      }
      if (result === null) {
        checks.push({ id: u.id, kind: u.kind, name: cleanName(u.name), status: 'not-run', ...(u.route ? { route: cleanRoute(u.route) } : {}) });
      } else {
        checks.push(...result);
      }
    }
    verdict = timedOut ? { status: 'error', reason: 'timeout' } : { status: null, reason: null };
    write(verdict.status, verdict.reason);
    return 0;
  } catch (e) {
    console.log(`pr-review evidence: ${cleanText(e.message, 300)}`);
    try { write('error', 'command-failed'); } catch { /* nothing more to do */ }
    return 0;
  } finally {
    try { session?.close?.(); } catch { /* closed */ }
    try { chrome?.close?.(); } catch { /* closed */ }
    for (const g of groups) stopGroup(g);
    try { rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
