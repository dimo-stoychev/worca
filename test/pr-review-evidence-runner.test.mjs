import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gitDir } from './helpers/git-dir.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { main, settleChecks } from '../plugins/pr-review/ci/evidence/run-evidence.mjs';
import { parseEvidenceText } from '../plugins/pr-review/ci/evidence/format.mjs';

const CRITERIA = '.pr-review';
const CONFIG = {
  version: 1,
  setup: 'npm ci',
  start: 'npm start',
  routes: [{ path: '/', name: 'Home' }],
  nonfunctional: { enabled: false },
  performance: { enabled: false },
  timeouts: { setupMs: 5000, readyMs: 700, checksMs: 5000 },
};

const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();

// base commit (carries the config, when given) as origin/main, then a head commit that changes `headFile`.
function repo({ config = CONFIG, headFile = 'site/index.html' } = {}) {
  const dir = gitDir('evidence-runner');
  if (config) {
    mkdirSync(join(dir, CRITERIA), { recursive: true });
    writeFileSync(join(dir, CRITERIA, 'evidence.json'), JSON.stringify(config));
  }
  writeFileSync(join(dir, 'README.md'), 'hi\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  mkdirSync(join(dir, 'site'), { recursive: true });
  writeFileSync(join(dir, headFile), '<p>x</p>\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'head');
  return { dir, head: git(dir, 'rev-parse', 'HEAD') };
}

// A fake spawn: `exits` maps a command to an exit code; a command not in it keeps running (an app).
function harness({ exits = {}, onSpawn } = {}) {
  const spawned = [];
  const killed = [];
  let pid = 5000;
  const spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.pid = ++pid;
    child.kill = () => {};
    const command = args[1];
    spawned.push({ cmd, args, command, opts, pid: child.pid });
    onSpawn?.({ command, opts, child });
    if (command in exits) setImmediate(() => child.emit('exit', exits[command], null));
    return child;
  };
  const chromeCalls = { launched: 0, closed: 0 };
  const deps = {
    spawn,
    kill: (p, sig) => killed.push([p, sig]),
    findChrome: () => '/fake/chrome',
    launchChrome: async () => { chromeCalls.launched++; return { wsUrl: 'ws://x', close: () => { chromeCalls.closed++; } }; },
    connect: async () => fakeSession(),
    fetch: async () => ({ status: 200 }),
  };
  return { deps, spawned, killed, chromeCalls };
}

function fakeSession() {
  const listeners = new Map();
  const emit = (event, params) => setTimeout(() => { for (const fn of listeners.get(event) ?? []) fn(params, 'S'); }, 0);
  return {
    async send(method, params = {}) {
      if (method === 'Target.createTarget') return { targetId: 'T' };
      if (method === 'Target.attachToTarget') return { sessionId: 'S' };
      if (method === 'Page.captureScreenshot') return { data: Buffer.from('png').toString('base64') };
      if (method === 'Page.navigate') {
        emit('Network.requestWillBeSent', { requestId: 'r', request: { method: 'GET', url: params.url } });
        emit('Network.responseReceived', { requestId: 'r', type: 'Document', response: { url: params.url, status: 200, headers: {} } });
        emit('Network.loadingFinished', { requestId: 'r', encodedDataLength: 10 });
        emit('Page.loadEventFired', {});
        return {};
      }
      if (method === 'Runtime.evaluate') return { result: { value: 'ok' } };
      return {};
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    close() {},
  };
}

function run(r, h, extra = {}, argsOver = {}) {
  const out = join(tmpDir('evidence-out-'), 'evidence');
  const a = { checkout: r.dir, 'base-ref': 'main', head: r.head, 'criteria-dir': CRITERIA, out, ...argsOver };
  const argv = Object.entries(a).flatMap(([k, v]) => [`--${k}`, v]);
  return main(argv, { ...h.deps, ...extra }).then((code) => ({ code, out }));
}

const readEvidence = (out) => JSON.parse(readFileSync(join(out, 'evidence.json'), 'utf8'));

test('runner: not needed: no PR code runs', async () => {
  const r = repo({ headFile: 'notes.txt' });
  const h = harness();
  const { code, out } = await run(r, h);
  assert.equal(code, 0);
  assert.equal(readEvidence(out).status, 'not-needed');
  assert.equal(h.spawned.length, 0);
  assert.equal(h.chromeCalls.launched, 0);
});

test('runner: no config gives not-configured', async () => {
  const r = repo({ config: null });
  const h = harness();
  const { code, out } = await run(r, h);
  assert.equal(code, 0);
  assert.equal(readEvidence(out).status, 'not-configured');
  assert.equal(h.spawned.length, 0);
});

test('runner: an invalid config gives error invalid-config', async () => {
  const r = repo({ config: { version: 2 } });
  const h = harness();
  const { code, out } = await run(r, h);
  assert.equal(code, 0);
  const e = readEvidence(out);
  assert.equal(e.status, 'error');
  assert.equal(e.reason, 'invalid-config');
  assert.equal(h.spawned.length, 0);
});

test('runner: setup failure, start failure and not-ready give their reasons, and every started process group is killed', async () => {
  // setup fails
  let r = repo();
  let h = harness({ exits: { 'npm ci': 1 } });
  let res = await run(r, h);
  assert.equal(res.code, 0);
  assert.equal(readEvidence(res.out).reason, 'setup-failed');
  assert.equal(h.spawned.length, 1);

  // start exits before it is ready
  r = repo();
  h = harness({ exits: { 'npm ci': 0, 'npm start': 1 } });
  res = await run(r, h);
  assert.equal(readEvidence(res.out).reason, 'start-failed');
  assert.equal(h.chromeCalls.launched, 0);

  // start runs but never answers
  r = repo();
  h = harness({ exits: { 'npm ci': 0 } });
  h.deps.fetch = async () => { throw new Error('refused'); };
  res = await run(r, h);
  assert.equal(readEvidence(res.out).reason, 'not-ready');
  const start = h.spawned.find((s) => s.command === 'npm start');
  assert.equal(start.opts.detached, true);
  assert.ok(h.killed.some(([p]) => p === -start.pid), 'the app process group is killed');

  // no browser
  r = repo();
  h = harness({ exits: { 'npm ci': 0 } });
  h.deps.findChrome = () => null;
  res = await run(r, h);
  assert.equal(readEvidence(res.out).reason, 'browser-missing');
  assert.ok(h.killed.length >= 1);
});

test('runner: PR commands get the scrubbed environment only', async () => {
  const saved = {};
  for (const k of ['GITHUB_TOKEN', 'ACTIONS_RUNTIME_TOKEN', 'GITHUB_ENV']) { saved[k] = process.env[k]; process.env[k] = 'secret'; }
  try {
    const r = repo();
    const h = harness({ exits: { 'npm ci': 0 } });
    const { out } = await run(r, h);
    assert.ok(readEvidence(out));
    assert.ok(h.spawned.length >= 2);
    for (const s of h.spawned) {
      assert.deepEqual(Object.keys(s.opts.env).sort(), ['CI', 'HOME', 'LANG', 'PATH', 'PORT', 'TMPDIR']);
      assert.equal(s.opts.env.CI, 'true');
      assert.equal(s.opts.cwd, r.dir);
      assert.ok(s.opts.env.HOME.endsWith('evidence-home'));
    }
  } finally {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("runner: the project's command checks are validated and prefixed; an invalid entry becomes one failed check", async () => {
  const config = { ...CONFIG, functional: { command: 'node checks.js' } };
  const good = { id: 'login', kind: 'functional', name: 'Login works', status: 'pass' };
  const bad = { id: 'x', kind: 'weird', name: 'Bad', status: 'pass' };
  let r = repo({ config });
  let h = harness({
    exits: { 'npm ci': 0, 'node checks.js': 0 },
    onSpawn: ({ command, opts }) => {
      if (command === 'node checks.js') {
        assert.ok(opts.env.PR_REVIEW_BASE_URL.startsWith('http://127.0.0.1:'));
        assert.equal(opts.env.CHROME_BIN, '/fake/chrome');
        writeFileSync(opts.env.PR_REVIEW_CHECKS_OUT, JSON.stringify([good, bad]));
      }
    },
  });
  let res = await run(r, h);
  let e = readEvidence(res.out);
  const ids = e.checks.map((c) => c.id);
  assert.ok(ids.includes('cmd-login'));
  assert.equal(ids.filter((i) => i === 'cmd-invalid').length, 1);
  assert.equal(e.checks.find((c) => c.id === 'cmd-invalid').status, 'fail');
  assert.equal(e.status, 'failed');

  // non-zero exit with no file
  r = repo({ config });
  h = harness({ exits: { 'npm ci': 0, 'node checks.js': 3 } });
  res = await run(r, h);
  e = readEvidence(res.out);
  assert.equal(e.checks.find((c) => c.id === 'cmd-exit').status, 'fail');
});

test('runner: a timeout keeps finished checks and marks the rest not-run', async () => {
  const config = { ...CONFIG, routes: [{ path: '/', name: 'Home' }, { path: '/two', name: 'Two' }], timeouts: { ...CONFIG.timeouts, checksMs: 5000 } };
  const r = repo({ config });
  const h = harness({ exits: { 'npm ci': 0 } });
  let calls = 0;
  // the deadline is read once, then every later read is past it
  const now = () => (++calls <= 2 ? 0 : 100000);
  const { out } = await run(r, h, { now });
  const e = readEvidence(out);
  assert.equal(e.status, 'error');
  assert.equal(e.reason, 'timeout');
  assert.ok(e.checks.length >= 2);
  assert.ok(e.checks.every((c) => c.status === 'not-run' || c.status === 'pass'));
  assert.ok(e.checks.some((c) => c.status === 'not-run'));
});

test('runner: the written file always re-validates, and the script exits 0', async () => {
  const r = repo();
  const h = harness({ exits: { 'npm ci': 0 } });
  const { code, out } = await run(r, h);
  assert.equal(code, 0);
  const text = readFileSync(join(out, 'evidence.json'), 'utf8');
  const parsed = parseEvidenceText(text, { head: r.head });
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.evidence.status, 'passed');
  for (const s of parsed.evidence.screenshots) assert.ok(existsSync(join(out, s)));

  // an unexpected failure still leaves a valid file and exit 0
  const r2 = repo();
  const h2 = harness({ exits: { 'npm ci': 0 } });
  h2.deps.connect = async () => { throw new Error('boom'); };
  const res = await run(r2, h2);
  assert.equal(res.code, 0);
  assert.equal(parseEvidenceText(readFileSync(join(res.out, 'evidence.json'), 'utf8'), { head: r2.head }).ok, true);
});

test('runner: bad arguments exit 2 and run nothing', async () => {
  const r = repo();
  const cases = [
    { head: 'abc' },
    { 'base-ref': '--evil' },
    { 'base-ref': 'a b' },
    { 'criteria-dir': '../x' },
    { 'criteria-dir': '/etc' },
    { 'criteria-dir': '-x' },
  ];
  for (const over of cases) {
    const h = harness();
    const { code, out } = await run(r, h, {}, over);
    assert.equal(code, 2, JSON.stringify(over));
    assert.equal(h.spawned.length, 0);
    assert.equal(existsSync(join(out, 'evidence.json')), false);
  }
});

test('runner: a project check id that clashes with the runner\'s own ids does not wipe the other checks', async () => {
  const config = { ...CONFIG, functional: { command: 'node checks.js' } };
  const r = repo({ config });
  const h = harness({
    exits: { 'npm ci': 0, 'node checks.js': 3 },
    onSpawn: ({ command, opts }) => {
      if (command === 'node checks.js') {
        writeFileSync(opts.env.PR_REVIEW_CHECKS_OUT, JSON.stringify([{ id: 'exit', kind: 'functional', name: 'X', status: 'pass' }, { id: 'ok', kind: 'functional', name: 'Fine', status: 'pass' }]));
      }
    },
  });
  const res = await run(r, h);
  const e = readEvidence(res.out);
  assert.notEqual(e.reason, 'command-failed');
  assert.ok(e.checks.some((c) => c.id === 'cmd-ok'));
  assert.ok(e.checks.some((c) => c.id.startsWith('route-')));
});

test("runner: a project command's 120 passing checks are capped and cannot push the runner's own checks out", async () => {
  const config = { ...CONFIG, functional: { command: 'node checks.js' } };
  const r = repo({ config });
  const many = Array.from({ length: 120 }, (_, i) => ({ id: `c${i}`, kind: 'functional', name: `Check ${i}`, status: 'pass' }));
  const h = harness({
    exits: { 'npm ci': 0, 'node checks.js': 0 },
    onSpawn: ({ command, opts }) => {
      if (command === 'node checks.js') writeFileSync(opts.env.PR_REVIEW_CHECKS_OUT, JSON.stringify(many));
    },
  });
  const res = await run(r, h);
  const e = readEvidence(res.out);
  assert.ok(e.checks.length <= 100);
  assert.ok(e.checks.some((c) => c.id.startsWith('route-')));
  assert.equal(e.checks.find((c) => c.id === 'cmd-invalid').status, 'fail');
  assert.equal(e.status, 'failed');
});

test('runner: a performance metric the page breaks does not discard the other checks', async () => {
  // the fake page answers every evaluate with 'ok', so no timing metric is a number
  const r = repo({ config: { ...CONFIG, performance: { enabled: true, reps: 1 } } });
  const h = harness({ exits: { 'npm ci': 0 } });
  const { out } = await run(r, h);
  const e = readEvidence(out);
  assert.notEqual(e.status, 'error');
  assert.equal(e.checks.find((c) => c.id === 'route-1').status, 'pass');
  assert.equal(e.checks.find((c) => c.id === 'perf-1').status, 'warn');
  assert.equal(parseEvidenceText(JSON.stringify(e), { head: r.head }).ok, true);
});

const passCheck = (i) => ({ id: `c${i}`, kind: 'functional', name: `Check ${i}`, status: 'pass' });

test('settle: a check that does not validate becomes its own failed check; the others stay', () => {
  const bad = { id: 'perf-1', kind: 'performance', name: 'Performance /', status: 'pass', metrics: { loadMs: NaN } };
  const noId = { id: 'Not An Id', kind: 'nope', name: 'x', status: 'pass' };
  const s = settleChecks([passCheck(1), bad, passCheck(1), noId]);
  assert.deepEqual(s.checks.map((c) => [c.id, c.kind, c.status]), [['c1', 'functional', 'pass'], ['perf-1', 'performance', 'fail'], ['invalid-3', 'functional', 'fail']]);
  assert.match(s.checks[1].detail, /^invalid check result: .*metric that is not a finite number/);
  assert.equal(s.status, 'failed');
  assert.equal(s.cut, 0);
});

test('settle: the status counts every check, and a cut list keeps the failing ones and says how many were cut', () => {
  const all = Array.from({ length: 130 }, (_, i) => passCheck(i));
  all[120] = { ...passCheck(120), status: 'fail' };
  const s = settleChecks(all);
  assert.equal(s.status, 'failed', 'the failing check is past the cap and still counts');
  assert.equal(s.checks.length, 100);
  assert.equal(s.cut, 31);
  assert.ok(s.checks.some((c) => c.id === 'c120' && c.status === 'fail'), 'the failing check is shown');
  const note = s.checks.at(-1);
  assert.deepEqual([note.id, note.status, note.detail], ['checks-cut', 'warn', '31 more checks ran and are not shown; none of them failed']);

  const many = settleChecks(Array.from({ length: 130 }, (_, i) => ({ ...passCheck(i), status: 'fail' })));
  assert.equal(many.status, 'failed');
  assert.equal(many.checks.length, 100);
  assert.deepEqual([many.checks.at(-1).status, many.checks.at(-1).detail], ['fail', '31 more checks ran and are not shown; 31 of them failed']);

  const fine = settleChecks(Array.from({ length: 100 }, (_, i) => passCheck(i)));
  assert.deepEqual([fine.status, fine.checks.length, fine.cut], ['passed', 100, 0]);
});

test('settle: of two checks with one id, a failing one wins over a passing one, in the first one\'s place', () => {
  const fail = { ...passCheck(1), status: 'fail', detail: 'broke' };
  for (const pair of [[passCheck(1), fail], [fail, passCheck(1)]]) {
    const s = settleChecks([passCheck(0), ...pair, passCheck(2)]);
    assert.deepEqual(s.checks.map((c) => [c.id, c.status]), [['c0', 'pass'], ['c1', 'fail'], ['c2', 'pass']]);
    assert.equal(s.status, 'failed');
  }
  const invalid = { ...passCheck(1), metrics: { loadMs: NaN } };
  assert.deepEqual(settleChecks([passCheck(1), invalid]).checks.map((c) => [c.id, c.status]), [['c1', 'fail']]);
});
