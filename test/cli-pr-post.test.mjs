// test/cli-pr-post.test.mjs — `worca pr post`: a run's verdict, or a verdict file, posted as a PR review through
// the existing builder and hosts. Spawns the real CLI; a fake `gh` script stands in for the GitHub host.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve, dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync } from 'node:fs';
import { useTempHome } from './helpers/temp-home.mjs';
import { getDb } from '../src/core/db.mjs';
import { writeReview } from '../src/core/artifacts.mjs';
import { normalizeReview } from '../src/core/protocol.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = resolve(__dirname, '..', 'src', 'cli', 'worca-cc.mjs');
const home = useTempHome(after);

function run(args, extraEnv = {}, { flag = true } = {}) {
  return new Promise((res) => {
    const env = { ...process.env, WORCA_HOME: home, HOME: home, USERPROFILE: home, WORCA_MOCK: '1', ...extraEnv };
    delete env.WORCA_FLAGS;
    if (flag) env.WORCA_FLAGS = 'prReview';
    Object.assign(env, extraEnv.WORCA_FLAGS === undefined ? {} : { WORCA_FLAGS: extraEnv.WORCA_FLAGS });
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CLI, ...args], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    child.stdout.on('data', (b) => (stdout += b.toString()));
    child.stderr.on('data', (b) => (stderr += b.toString()));
    child.on('exit', (code) => res({ code: code ?? 0, stdout, stderr }));
  });
}

const verdict = (name, obj) => { const p = join(home, name); writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj)); return p; };

/** A fake `gh` first on PATH: logs argv; GitHub's `--include` form on stdout. */
function fakeGh(tag, { reviewStatus = '200 OK' } = {}) {
  const dir = join(home, `bin-${tag}`);
  mkdirSync(dir, { recursive: true });
  const log = join(dir, 'gh.log');
  const script = `#!/bin/sh
echo "$@" >> "${log}"
case "$*" in
  *"/files"*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n[{"filename":"src/a.js"}]'; exit 0;;
  *"/reviews"*) case "${reviewStatus}" in 200*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n{"id":1}'; exit 0;; *) printf 'HTTP/2.0 ${reviewStatus}\\r\\n\\r\\n{"message":"refused"}'; echo "HTTP ${reviewStatus}" >&2; exit 1;; esac;;
esac
exit 0
`;
  const file = join(dir, 'gh');
  writeFileSync(file, script);
  chmodSync(file, 0o755);
  return { dir, log, path: `${dir}${delimiter}${process.env.PATH}`, calls: () => (existsSync(log) ? readFileSync(log, 'utf8').trim() : '') };
}

const GOOD = { verdict: 'pass', summary: 'Looks fine.', issues: [{ severity: 'major', title: 'Null deref in parser', detail: 'x', location: 'src/a.js:3' }] };

test('flag off: worca pr post refuses and posts nothing', async () => {
  const gh = fakeGh('off');
  const v = verdict('off.json', GOOD);
  const r = await run(['pr', 'post', '--pr', 'https://github.com/o/r/pull/7', '--verdict', v], { PATH: gh.path, GH_TOKEN: 'test-token' }, { flag: false });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /worca flags on prReview/);
  assert.equal(gh.calls(), '');
});

test('dry run from a verdict file prints the review and calls no host', async () => {
  const gh = fakeGh('dry');
  const v = verdict('dry.json', GOOD);
  const r = await run(['pr', 'post', '--verdict', v, '--dry-run', '--json'], { PATH: gh.path });
  assert.equal(r.code, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.equal(o.posted, false);
  assert.equal(o.dryRun, true);
  assert.equal(o.pr, null);
  assert.match(o.review.body, /### Worca review/);
  assert.match(JSON.stringify(o.review), /Null deref in parser/);
  assert.equal(gh.calls(), '');
});

test('dry run with request_changes says so', async () => {
  const v = verdict('rc.json', { ...GOOD, verdict: 'request_changes', score: 42 });
  const j = await run(['pr', 'post', '--verdict', v, '--dry-run', '--json']);
  const o = JSON.parse(j.stdout);
  assert.equal(o.event, 'REQUEST_CHANGES');
  assert.equal(o.changesRequested, true);
  assert.equal(o.score, 42);
  const h = await run(['pr', 'post', '--verdict', v, '--dry-run']);
  assert.equal(h.code, 0, h.stderr);
  assert.match(h.stdout, /Request changes/);
  assert.match(h.stdout, /Score: 42/);
  assert.match(h.stdout, /no PR given/);
});

test('dry run from a run id reads the run\'s verdicts', async () => {
  const id = 'prpost0001abcdef';
  const iso = new Date().toISOString();
  getDb().prepare(`INSERT INTO pipelines (id, project_key, target, title, status, phase, cycle, started_at, updated_at)
    VALUES (?, 'proj-a', 'project', 'demo', 'done', 'plan', 1, ?, ?)`).run(id, iso, iso);
  await writeReview(id, 'impl', 1, normalizeReview({ verdict: 'pass', summary: 'Run review.', issues: [{ severity: 'minor', title: 'Run issue title' }] }));
  const r = await run(['pr', 'post', '--run', 'prpost0001', '--dry-run', '--json']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(JSON.parse(r.stdout).review.body, /Run issue title/);
  const none = 'prpost0002abcdef';
  getDb().prepare(`INSERT INTO pipelines (id, project_key, target, title, status, phase, cycle, started_at, updated_at)
    VALUES (?, 'proj-a', 'project', 'demo', 'done', 'plan', 1, ?, ?)`).run(none, iso, iso);
  const e = await run(['pr', 'post', '--run', 'prpost0002', '--dry-run']);
  assert.equal(e.code, 1);
  assert.match(e.stderr, /wrote no review/);
});

test('an invalid verdict file is refused with its reason', async () => {
  const bad = await run(['pr', 'post', '--verdict', verdict('arr.json', '[]'), '--dry-run']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /the verdict file is not valid: the verdict must be a JSON object/);
  const missing = await run(['pr', 'post', '--verdict', join(home, 'nope.json'), '--dry-run']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /cannot read the verdict file/);
});

test('a directory as the verdict file is refused and calls no host', async () => {
  const gh = fakeGh('dir');
  const r = await run(['pr', 'post', '--verdict', home, '--dry-run'], { PATH: gh.path });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /the verdict file is not a regular file/);
  assert.equal(existsSync(gh.log), false);
});

test('usage: --run and --verdict together, no --pr without --dry-run, a bad --head', async () => {
  const v = verdict('u.json', GOOD);
  const both = await run(['pr', 'post', '--run', 'abc', '--verdict', v, '--dry-run']);
  assert.equal(both.code, 2);
  assert.match(both.stderr, /give exactly one of --run <id> or --verdict <file>/);
  const nopr = await run(['pr', 'post', '--verdict', v]);
  assert.equal(nopr.code, 2);
  assert.match(nopr.stderr, /--pr <url> is required \(or use --dry-run\)/);
  const head = await run(['pr', 'post', '--verdict', v, '--dry-run', '--head', 'zzz']);
  assert.equal(head.code, 2);
  assert.match(head.stderr, /--head must be a commit SHA/);
  const verb = await run(['pr', 'bogus']);
  assert.equal(verb.code, 2);
  assert.match(verb.stderr, /unknown pr command "bogus"/);
});

test('posts on GitHub through the existing host', async () => {
  const gh = fakeGh('ok');
  const v = verdict('ok.json', GOOD);
  const r = await run(['pr', 'post', '--pr', 'https://github.com/o/r/pull/7', '--verdict', v, '--head', 'abc1234'], { PATH: gh.path, GH_TOKEN: 'test-token' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Review posted on https:\/\/github\.com\/o\/r\/pull\/7\./);
  const calls = gh.calls().split('\n');
  assert.equal(calls.filter((l) => /\/files/.test(l)).length, 1);
  assert.equal(calls.filter((l) => /-X POST .*repos\/o\/r\/pulls\/7\/reviews/.test(l)).length, 1);
});

test('a refused post exits 1', async () => {
  const gh = fakeGh('refused', { reviewStatus: '403 Forbidden' });
  const v = verdict('ref.json', GOOD);
  const r = await run(['pr', 'post', '--pr', 'https://github.com/o/r/pull/7', '--verdict', v], { PATH: gh.path, GH_TOKEN: 'test-token' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /the review was not posted/);
});

test('worca --help lists pr post', async () => {
  const h = await run(['--help']);
  assert.match(h.stdout, /^ {2}pr post --pr <url>/m);
  const p = await run(['pr', 'help']);
  assert.equal(p.code, 0);
  assert.match(p.stdout, /--dry-run/);
});
