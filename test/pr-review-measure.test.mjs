// test/pr-review-measure.test.mjs — the pr-review measurement harness: the set format, the scoring, one case run
// in silent mode (a fake spawn stands in for worca; no model is called), the report and the command.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { useTempHome } from './helpers/temp-home.mjs';
import { seedPipeline } from './helpers/db-seed.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { writeReview } from '../src/core/artifacts.mjs';
import { buildTask } from '../src/core/automations.mjs';
import { prEventOf } from '../plugins/pr-review/ci/review-task.mjs';
import { makeRepo } from './fixtures/pr-review-measure/make-repo.mjs';
import { SET_VERSION, MAX_CASES, parseSetText, parseJudgementsText, parseBarText } from '../plugins/pr-review/measure/set.mjs';
import { issuesOfVerdict, matchPlanted, judgeReal, summarize } from '../plugins/pr-review/measure/score.mjs';
import { runCase } from '../plugins/pr-review/measure/run-case.mjs';
import { renderReportMd } from '../plugins/pr-review/measure/report.mjs';
import { main } from '../plugins/pr-review/measure/measure.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const FIX = join(ROOT, 'test/fixtures/pr-review-measure');

// ---- set ----
const planted = (over = {}) => ({
  id: 'sql-concat', kind: 'planted', repo: '/tmp/repo', base: 'main', head: 'abc1234', title: 'A change',
  expect: [{ id: 'd1', path: 'src/a.mjs', lines: [3, 5], minSeverity: 'major' }], ...over,
});
const real = (over = {}) => ({ id: 'real-1', kind: 'real', repo: 'https://example.com/o/r.git', base: 'dev', head: 'a'.repeat(40), title: 'Real', ...over });
const setOf = (...cases) => JSON.stringify({ version: 1, cases });
const setErr = (...cases) => { const r = parseSetText(setOf(...cases)); assert.equal(r.ok, false, JSON.stringify(cases)); return r.error; };

test('set: a valid set parses (planted and real)', () => {
  assert.equal(SET_VERSION, 1);
  assert.equal(MAX_CASES, 50);
  const r = parseSetText(JSON.stringify({ version: 1, workflow: 'wf_own', note: 'words', cases: [planted({ expect: [{ id: 'd1', path: 'src/a.mjs', lines: [3, 5], minSeverity: 'major', lens: 'security' }] }), real({ pr: 'https://example.com/o/r/pull/1' })] }));
  assert.equal(r.ok, true, r.error);
  assert.equal(r.set.workflow, 'wf_own');
  assert.deepEqual(r.set.cases.map((c) => [c.id, c.kind, c.body]), [['sql-concat', 'planted', ''], ['real-1', 'real', '']]);
  assert.equal(r.set.cases[0].expect[0].lens, 'security');
  assert.equal(r.set.cases[1].expect, undefined);
  const fixture = parseSetText(readFileSync(join(FIX, 'set.json'), 'utf8'));
  assert.equal(fixture.ok, true, fixture.error);
  assert.deepEqual(parseSetText(JSON.stringify({ version: 1, cases: [] })).set.cases, []);
});

test('set: refuses bad sets', () => {
  assert.equal(parseSetText('[').error, 'the set is not valid JSON');
  assert.equal(parseSetText(JSON.stringify({ version: 2, cases: [] })).error, 'the set version is not 1');
  assert.equal(parseSetText(JSON.stringify({ version: 1, cases: [], extra: 1 })).error, 'the set has an unknown key: extra');
  assert.equal(setErr(planted({ colour: 'x' })), 'case "sql-concat": unknown key: colour');
  assert.equal(setErr(planted(), planted()), 'case "sql-concat": the id is used twice');
  assert.equal(setErr(planted({ expect: undefined })), 'case "sql-concat": a planted case needs a non-empty expect list');
  assert.equal(setErr(planted({ expect: [] })), 'case "sql-concat": a planted case needs a non-empty expect list');
  assert.equal(setErr(real({ expect: planted().expect })), 'case "real-1": a real case has no expect');
  assert.equal(setErr(planted({ head: 'not-hex' })), 'case "sql-concat": head must be a commit SHA of 7 to 40 hex characters');
  assert.equal(setErr(planted({ base: '-x' })), 'case "sql-concat": base is not a safe branch name');
  assert.equal(setErr(planted({ base: 'a;b' })), 'case "sql-concat": base is not a safe branch name');
  assert.equal(setErr(planted({ expect: [{ id: 'd1', path: 'a', lines: [5, 3], minSeverity: 'major' }] })), 'case "sql-concat": expect[0].lines must be [from, to] with from ≤ to');
  assert.equal(setErr(planted({ expect: [{ id: 'd1', path: 'a', lines: [1, 2], minSeverity: 'suggestion' }] })), 'case "sql-concat": expect[0].minSeverity must be minor, major or critical');
  assert.equal(setErr(planted({ title: 'x'.repeat(301) })), 'case "sql-concat": title must be text of at most 300 characters');
  assert.equal(setErr(planted({ repo: 'git@example.com:o/r.git' })), 'case "sql-concat": repo must be a local path or an https:// git URL');
  assert.equal(setErr(planted({ id: 'Bad Id' })), 'case 1: id must match /^[a-z0-9][a-z0-9-]{0,63}$/');
  const many = Array.from({ length: 51 }, (_, i) => real({ id: `r-${i}` }));
  assert.equal(setErr(...many), 'the set has more than 50 cases');
});

test('set: judgements and bar parse; an empty bar and an unknown bar key are refused', () => {
  const j = parseJudgementsText(readFileSync(join(FIX, 'judgements.json'), 'utf8'));
  assert.equal(j.ok, true, j.error);
  assert.equal(j.judgements.cases['real-style'].aaaaaaaaaaaa, 'valid');
  assert.equal(parseJudgementsText(JSON.stringify({ version: 1, cases: { a: { aaaaaaaaaaaa: 'maybe' } } })).error, 'case "a": issue aaaaaaaaaaaa must be valid or invalid');
  assert.equal(parseJudgementsText(JSON.stringify({ version: 1, cases: { a: { nothex: 'valid' } } })).error, 'case "a": nothex is not an issue id');
  const b = parseBarText(readFileSync(join(FIX, 'bar.json'), 'utf8'));
  assert.equal(b.ok, true, b.error);
  assert.deepEqual(b.bar, { version: 1, minCatchRate: 0.8, maxUnexpectedPerReview: 1, minValidShare: 0.8, maxOutages: 0 });
  assert.equal(parseBarText(JSON.stringify({ version: 1 })).error, 'the bar needs at least one limit');
  assert.equal(parseBarText(JSON.stringify({ version: 1, note: 'only words' })).error, 'the bar needs at least one limit');
  assert.equal(parseBarText(JSON.stringify({ version: 1, minSpeed: 1 })).error, 'the bar has an unknown key: minSpeed');
  assert.equal(parseBarText(JSON.stringify({ version: 1, minCatchRate: 1.2 })).error, 'minCatchRate must be a number from 0 to 1');
  assert.equal(parseBarText(JSON.stringify({ version: 1, maxCostPerReviewUsd: 0 })).error, 'maxCostPerReviewUsd must be a number above 0');
});

test('set: the shipped bar holds the agreed limits and no cost limit, and the shipped list of real PRs is empty', () => {
  const b = parseBarText(readFileSync(join(ROOT, 'plugins/pr-review/measure/bar.json'), 'utf8'));
  assert.equal(b.ok, true, b.error);
  const { note, ...limits } = b.bar;
  assert.deepEqual(limits, { version: 1, minCatchRate: 0.8, maxUnexpectedPerReview: 1, minValidShare: 0.8, maxOutages: 0 });
  assert.match(note, /maxCostPerReviewUsd/);
  const s = parseSetText(readFileSync(join(ROOT, 'plugins/pr-review/measure/real-prs.json'), 'utf8'));
  assert.equal(s.ok, true, s.error);
  assert.deepEqual(s.set.cases, []);
  assert.ok(s.set.note);
});

// ---- score ----
const marker = (id) => `Words.\n\nConsequence: bad.\n\n<!-- pr-review:issue ${id} -->`;
const issue = (over = {}) => ({ id: 'a'.repeat(12), severity: 'major', title: 'T', path: 'src/a.mjs', line: 4, ...over });

test('score: issuesOfVerdict reads the marker id and path:line / path:from-to', () => {
  const issues = issuesOfVerdict({ summary: 's', issues: [
    { severity: 'major', title: 'One', detail: marker('0123456789ab'), location: 'src/a.mjs:12' },
    { severity: 'minor', title: 'Two', detail: 'no marker', location: 'src/b c.mjs:3-9' },
    { severity: 'critical', title: 'Three', detail: marker('ffffffffffff'), location: 'docs/x.md' },
  ] });
  assert.deepEqual(issues, [
    { id: '0123456789ab', severity: 'major', title: 'One', path: 'src/a.mjs', line: 12 },
    { id: null, severity: 'minor', title: 'Two', path: 'src/b c.mjs', line: 3 },
    { id: 'ffffffffffff', severity: 'critical', title: 'Three', path: 'docs/x.md', line: null },
  ]);
  assert.deepEqual(issuesOfVerdict(null), []);
  assert.deepEqual(issuesOfVerdict({ summary: 's' }), []);
});

test('score: a planted defect is caught on its path within tolerance at or above its severity', () => {
  const expect = [{ id: 'd1', path: 'src/a.mjs', lines: [10, 12], minSeverity: 'major' }];
  for (const i of [issue({ line: 10 }), issue({ line: 7 }), issue({ line: 15 }), issue({ line: null }), issue({ severity: 'critical', line: 11 })]) {
    const m = matchPlanted(expect, [i]);
    assert.deepEqual(m, { caught: [{ expectId: 'd1', issueId: i.id }], missed: [], unexpected: [] }, JSON.stringify(i));
  }
  assert.equal(matchPlanted(expect, [issue({ line: 20 })], { tolerance: 8 }).caught.length, 1);
  const lens = [{ ...expect[0], lens: 'security' }];
  assert.equal(matchPlanted(lens, [issue({ line: 10, lens: 'security+core' })]).caught.length, 1);
  assert.equal(matchPlanted(lens, [issue({ line: 10 })]).caught.length, 1, 'no lens on the issue: the lens is not checked');
  assert.equal(matchPlanted(lens, [issue({ line: 10, lens: 'tests' })]).caught.length, 0);
});

test('score: a lower severity, another path or a line past tolerance is missed; the issue counts as unexpected', () => {
  const expect = [{ id: 'd1', path: 'src/a.mjs', lines: [10, 12], minSeverity: 'major' }];
  for (const i of [issue({ severity: 'minor', line: 10 }), issue({ path: 'src/b.mjs', line: 10 }), issue({ line: 16 }), issue({ line: 6 })]) {
    assert.deepEqual(matchPlanted(expect, [i]), { caught: [], missed: ['d1'], unexpected: [i] }, JSON.stringify(i));
  }
  assert.deepEqual(matchPlanted(expect, []), { caught: [], missed: ['d1'], unexpected: [] });
});

test('score: one issue never catches two defects', () => {
  const expect = [
    { id: 'd1', path: 'src/a.mjs', lines: [10, 12], minSeverity: 'minor' },
    { id: 'd2', path: 'src/a.mjs', lines: [11, 14], minSeverity: 'minor' },
  ];
  const one = issue({ line: 11 });
  assert.deepEqual(matchPlanted(expect, [one]), { caught: [{ expectId: 'd1', issueId: one.id }], missed: ['d2'], unexpected: [] });
  // The closest line wins: d1 takes the issue inside its range, and the other one is left for d2.
  const far = issue({ id: 'b'.repeat(12), line: 14 });
  const near = issue({ id: 'c'.repeat(12), line: 10 });
  assert.deepEqual(matchPlanted(expect, [far, near]).caught, [{ expectId: 'd1', issueId: near.id }, { expectId: 'd2', issueId: far.id }]);
});

test('score: real PR issues are counted valid, invalid and unjudged', () => {
  const issues = [issue({ id: 'a'.repeat(12) }), issue({ id: 'b'.repeat(12) }), issue({ id: 'c'.repeat(12) }), issue({ id: null })];
  assert.deepEqual(judgeReal(issues, { ['a'.repeat(12)]: 'valid', ['b'.repeat(12)]: 'invalid' }), { valid: 1, invalid: 1, unjudged: 2 });
  assert.deepEqual(judgeReal(issues, undefined), { valid: 0, invalid: 0, unjudged: 4 });
});

const rowOf = (over = {}) => ({ id: 'x', kind: 'planted', outcome: 'verdict', costUsd: 1, error: null, issues: [], ...over });
const ROWS = [
  rowOf({ id: 'p1', costUsd: 1, match: { caught: [{}, {}], missed: ['m'], unexpected: [{}] } }),
  rowOf({ id: 'p2', costUsd: 3, match: { caught: [{}, {}], missed: [], unexpected: [{}, {}] } }),
  rowOf({ id: 'r1', kind: 'real', costUsd: 8, judge: { valid: 3, invalid: 1, unjudged: 2 } }),
  rowOf({ id: 'r2', kind: 'real', outcome: 'stopped', costUsd: null }),
  rowOf({ id: 'r3', kind: 'real', outcome: 'none', costUsd: 0 }),
  rowOf({ id: 'p3', outcome: null, costUsd: null, error: 'head abc not found' }),
];

test('score: totals: catch rate, unexpected per review, valid share, cost mean/median/max, outages; a zero denominator is null and fails as not measured', () => {
  const t = summarize(ROWS, null);
  assert.equal(t.catchRate, 0.8);
  assert.equal(t.unexpectedPerReview, 1.5);
  assert.equal(t.validShare, 0.75);
  assert.deepEqual(t.cost, { mean: 3, median: 2, max: 8, total: 12 });
  assert.equal(t.outages, 3);
  assert.deepEqual(t.checks, []);
  const bar = { version: 1, minCatchRate: 0.8, maxUnexpectedPerReview: 1, minValidShare: 0.8, maxOutages: 3 };
  assert.deepEqual(summarize(ROWS, bar).checks, [
    { key: 'minCatchRate', limit: 0.8, value: 0.8, pass: true },
    { key: 'maxUnexpectedPerReview', limit: 1, value: 1.5, pass: false },
    { key: 'minValidShare', limit: 0.8, value: 0.75, pass: false },
    { key: 'maxCostPerReviewUsd', limit: null, value: 3, pass: null, note: 'not decided' },
    { key: 'maxOutages', limit: 3, value: 3, pass: true },
  ]);
  assert.equal(summarize(ROWS, { version: 1, maxCostPerReviewUsd: 3 }).checks.find((c) => c.key === 'maxCostPerReviewUsd').pass, true);
  const empty = summarize([], { version: 1, minCatchRate: 0.8, maxCostPerReviewUsd: 2, maxOutages: 0 });
  assert.deepEqual([empty.catchRate, empty.unexpectedPerReview, empty.validShare, empty.cost.mean], [null, null, null, null]);
  assert.deepEqual(empty.checks.filter((c) => c.limit !== null), [
    { key: 'minCatchRate', limit: 0.8, value: null, pass: false, note: 'not measured' },
    { key: 'maxCostPerReviewUsd', limit: 2, value: null, pass: false, note: 'not measured' },
    { key: 'maxOutages', limit: 0, value: 0, pass: true },
  ]);
});

// ---- runner ----
useTempHome(after);

const fixture = makeRepo(tmpDir('worca-cc-measure-repo-'));
const ISSUE_ID = '0123456789ab';
const VERDICT = {
  summary: 'One issue.', verdict: 'request_changes', score: 60,
  issues: [{ severity: 'major', title: 'Security · Shell command from a parameter', detail: marker(ISSUE_ID), location: 'src/math.mjs:12' }],
};
const REVIEW = { event: 'REQUEST_CHANGES', body: '### Worca review\n\nOne issue.', comments: [{ path: 'src/math.mjs', line: 12, body: 'Shell.' }] };

/** A spawn that replays canned results and records every call. `replies(args)` may return { code, stdout, stderr }. */
function fakeSpawn(replies) {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, env: opts.env });
    const r = replies(args) ?? {};
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setImmediate(() => {
      if (r.stdout) child.stdout.emit('data', r.stdout);
      if (r.stderr) child.stderr.emit('data', r.stderr);
      child.emit('close', r.code ?? 0);
    });
    return child;
  };
  return { spawn, calls };
}

/** A seeded run with one impl verdict, and the spawn that answers for it. */
async function seededWorca({ verdict = VERDICT, exit = 0, runs = { code: 0, stdout: JSON.stringify({ costUsd: 0.42 }) } } = {}) {
  const { id, dir } = await seedPipeline(tmpDir('worca-cc-measure-proj-'));
  if (verdict) await writeReview(id, 'impl', 1, verdict);
  const fake = fakeSpawn((args) => {
    if (args.includes('--version')) return { stdout: '9.9.9\n' };
    if (args[0] === 'runs') return runs;
    if (args[0] === 'pr') return { stdout: JSON.stringify({ ok: true, posted: false, dryRun: true, review: REVIEW }) };
    return { code: exit, stdout: `working\nPipeline directory: ${dir}\n` };
  });
  return { ...fake, id, dir };
}

const caseOf = (over = {}) => ({
  id: 'shell-concat', kind: 'planted', repo: fixture.repo, base: fixture.base, head: fixture.head, title: 'List a folder', body: 'Adds listFolder.',
  expect: [{ id: 'shell', path: 'src/math.mjs', lines: [11, 13], minSeverity: 'major' }, { id: 'deleted-test', path: 'test/math.test.mjs', lines: [1, 6], minSeverity: 'minor' }], ...over,
});
const PARENT_ENV = () => ({
  ...process.env, GH_TOKEN: 't1', GITHUB_TOKEN: 't2', GH_ENTERPRISE_TOKEN: 't3', WORCA_ADO_PAT: 't4', AZURE_DEVOPS_EXT_PAT: 't5',
  WORCA_GITHUB_APP_KEY: 't6', FORCE_COLOR: '1', WORCA_FLAGS: 'other',
});
const run = (c, w, over = {}) => runCase(c, { worcaBin: 'worca', workflow: 'wfp_pr-review_default', scratch: tmpDir('worca-cc-measure-scratch-'), env: PARENT_ENV(), spawn: w.spawn, ...over });

test('runner: the review run gets the CI flags, WORCA_FLAGS=prReview, no FORCE_COLOR and no host token', async () => {
  const w = await seededWorca();
  const scratch = tmpDir('worca-cc-measure-scratch-');
  const row = await run(caseOf(), w, { scratch });
  assert.equal(row.error, null);
  const review = w.calls[0];
  assert.equal(review.cmd, 'worca');
  assert.deepEqual(review.args, ['--project', join(scratch, 'shell-concat', 'repo'), '--file', join(scratch, 'shell-concat', 'task.md'),
    '--workflow', 'wfp_pr-review_default', '--no-human', '--yes', '--no-checkout-settings', '--guardrails', 'confined']);
  for (const call of w.calls) {
    assert.equal(call.env.WORCA_FLAGS, 'prReview');
    assert.equal(call.env.NO_COLOR, '1');
    for (const k of ['FORCE_COLOR', 'GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'WORCA_ADO_PAT', 'AZURE_DEVOPS_EXT_PAT', 'WORCA_GITHUB_APP_KEY']) {
      assert.equal(k in call.env, false, k);
    }
  }
  assert.deepEqual([row.outcome, row.reason, row.runId, row.pipelineDir, row.costUsd], ['verdict', null, w.id, w.dir, 0.42]);
  assert.deepEqual(row.verdict, { verdict: 'request_changes', score: 60, summary: 'One issue.' });
  assert.deepEqual(row.review, REVIEW);
  assert.deepEqual(row.issues, [{ id: ISSUE_ID, severity: 'major', title: VERDICT.issues[0].title, path: 'src/math.mjs', line: 12 }]);
  assert.deepEqual(row.match, { caught: [{ expectId: 'shell', issueId: ISSUE_ID }], missed: ['deleted-test'], unexpected: [] });
  assert.ok(row.wallMs >= 0);
  // The head is checked out on a branch: a run forks its worktree from the current branch, and a detached head has none.
  const at = (...args) => execFileSync('git', ['-C', join(scratch, 'shell-concat', 'repo'), ...args], { encoding: 'utf8' }).trim();
  assert.deepEqual([at('rev-parse', '--abbrev-ref', 'HEAD'), at('rev-parse', 'HEAD')], ['pr-review-measure', fixture.head]);
  assert.ok(at('rev-parse', 'origin/main'));
  // A worca given as a command with arguments is started as that command.
  const w2 = await seededWorca();
  await run(caseOf(), w2, { worcaBin: 'node src/cli/worca-cc.mjs' });
  assert.deepEqual([w2.calls[0].cmd, w2.calls[0].args[0], w2.calls[0].args[1]], ['node', 'src/cli/worca-cc.mjs', '--project']);
});

test('runner: every pr post call carries --dry-run and no --pr', async () => {
  const w = await seededWorca();
  await run(caseOf({ pr: 'https://example.com/o/r/pull/1' }), w);
  const posts = w.calls.filter((c) => c.args.includes('pr'));
  assert.equal(posts.length, 1);
  for (const p of posts) {
    assert.deepEqual(p.args.slice(0, 2), ['pr', 'post']);
    assert.ok(p.args.includes('--dry-run') && p.args.includes('--json') && p.args.includes('--verdict'));
    assert.equal(p.args.includes('--pr'), false);
    assert.equal(p.args.some((a) => String(a).includes('example.com')), false);
  }
  const src = readFileSync(join(ROOT, 'plugins/pr-review/measure/run-case.mjs'), 'utf8') + readFileSync(join(ROOT, 'plugins/pr-review/measure/measure.mjs'), 'utf8');
  assert.doesNotMatch(src, /'--pr'|postReview/);
});

test("runner: the task text is review-task's text for the case", async () => {
  const w = await seededWorca();
  const scratch = tmpDir('worca-cc-measure-scratch-');
  await run(caseOf(), w, { scratch });
  const text = readFileSync(join(scratch, 'shell-concat', 'task.md'), 'utf8');
  const event = { pull_request: { number: 0, title: 'List a folder', body: 'Adds listFolder.', draft: false, base: { ref: fixture.base }, head: { sha: fixture.head } } };
  assert.deepEqual(JSON.parse(readFileSync(join(scratch, 'shell-concat', 'event.json'), 'utf8')), event);
  assert.equal(text, buildTask(prEventOf(event).ev, { action: 'review' }));
  assert.ok(text.includes('git diff origin/main...HEAD'));
});

test('runner: a missing head gives an error row and runs no worca', async () => {
  const w = await seededWorca();
  const head = 'deadbeef'.repeat(5);
  const row = await run(caseOf({ head }), w);
  assert.equal(row.error, `head ${head} not found in ${fixture.repo}`);
  assert.deepEqual([row.outcome, row.costUsd, row.verdict, row.review], [null, null, null, null]);
  assert.deepEqual(w.calls, []);
  assert.equal(summarize([row], null).outages, 1);
});

test('runner: exit 3 gives outcome stopped and counts as an outage; cost is still read', async () => {
  const w = await seededWorca({ exit: 3 });
  const row = await run(caseOf(), w);
  assert.deepEqual([row.outcome, row.reason, row.costUsd, row.error], ['stopped', 'paused', 0.42, null]);
  assert.equal(row.review, null);
  assert.equal(w.calls.some((c) => c.args[0] === 'pr'), false);
  assert.deepEqual(w.calls.find((c) => c.args[0] === 'runs').args, ['runs', w.id, '--json']);
  assert.equal(summarize([row], null).outages, 1);
});

test('runner: cost comes from worca runs --json; a failed read leaves null and an error line', async () => {
  const w = await seededWorca({ runs: { code: 1, stderr: 'worca: no run matches\n' } });
  const row = await run(caseOf(), w);
  assert.equal(row.costUsd, null);
  assert.deepEqual(row.warnings, ['the cost could not be read: worca: no run matches']);
  assert.deepEqual([row.outcome, row.error, row.match.caught.length], ['verdict', null, 1]);
  assert.equal(summarize([row], null).outages, 0);
  // A real case with judgements is judged.
  const w2 = await seededWorca();
  const judged = await run({ ...caseOf({ id: 'real-1', kind: 'real' }), expect: undefined }, w2, { judgements: { [ISSUE_ID]: 'valid' } });
  assert.deepEqual(judged.judge, { valid: 1, invalid: 0, unjudged: 0 });
  assert.equal(judged.match, undefined);
});

test('runner: a run with no verdict is outcome none, and a run past its time limit is an error row', async () => {
  const w = await seededWorca({ verdict: null });
  const row = await run(caseOf(), w);
  assert.deepEqual([row.outcome, row.error, row.review], ['none', null, null]);
  const calls = [];
  const never = (cmd, args) => {
    calls.push(args);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; };
    return child;
  };
  const late = await run(caseOf(), { spawn: never }, { timeoutMs: 20 });
  assert.equal(late.error, 'timed out');
  assert.equal(calls.length, 1);
});

// ---- report ----
const reportOf = (bar) => {
  const rows = [
    rowOf({ id: 'p1', kind: 'planted', costUsd: 1.5, wallMs: 61000, match: { caught: [{}], missed: ['m'], unexpected: [{}] }, pr: null, warnings: [] }),
    rowOf({ id: 'r1', kind: 'real', costUsd: 2, wallMs: 5000, judge: { valid: 2, invalid: 1, unjudged: 1 }, pr: 'https://example.com/o/r/pull/1', warnings: ['the cost could not be read: x'] }),
    rowOf({ id: 'r2', kind: 'real', outcome: null, costUsd: null, wallMs: 0, error: 'head abc not found in /r', pr: null, warnings: [] }),
  ];
  return { version: 1, workflow: 'wfp_pr-review_default', startedAt: '2026-01-01T00:00:00.000Z', cli: '9.9.9', tolerance: 3, bar, rows, totals: summarize(rows, bar) };
};

test('report: the md has a row per case and says no bar agreed when there is none', () => {
  const md = renderReportMd(reportOf(null));
  assert.ok(md.includes('| p1 | planted | verdict | 1/2 caught | 1 | $1.50 | 1m 01s |'), md);
  assert.ok(md.includes('| r1 | real | verdict | 2/3 valid, 1 not judged | - | $2.00 | 5s |'), md);
  assert.ok(md.includes('| r2 | real | error: head abc not found in /r | - | - | - | - |'), md);
  assert.ok(md.includes('No bar agreed yet: pass or fail is not decided.'));
  assert.ok(md.includes('- Catch rate: 0.50 (1 of 2 planted defects)'), md);
  assert.ok(md.includes('r1: the cost could not be read: x'));
  assert.doesNotMatch(md.replace('No bar agreed yet: pass or fail is not decided.', ''), /\b(pass|fail)\b/);
});

test('report: with a bar, each line says pass or fail and the exit is 1 on a fail', async () => {
  const bar = { version: 1, minCatchRate: 0.8, maxUnexpectedPerReview: 1, minValidShare: 0.6, maxOutages: 0 };
  const md = renderReportMd(reportOf(bar));
  assert.ok(md.includes('- fail: catch rate 0.50, at least 0.8 asked'), md);
  assert.ok(md.includes('- pass: unexpected issues per review 1.00, at most 1 asked'), md);
  assert.ok(md.includes('- pass: valid share 0.67, at least 0.6 asked'), md);
  assert.ok(md.includes('- not decided: cost per review $1.75 (mean); no limit is agreed yet'), md);
  assert.ok(md.includes('- fail: outages 1, at most 0 asked'), md);
  assert.doesNotMatch(md, /No bar agreed yet/);
  // The command: the planted case misses one of its two defects, so the agreed catch rate fails.
  const w = await seededWorca();
  const dir = tmpDir('worca-cc-measure-out-');
  const set = join(dir, 'set.json');
  writeFileSync(set, setOf(caseOf()));
  const lines = [];
  const args = ['--set', set, '--out', join(dir, 'out'), '--bar', join(FIX, 'bar.json')];
  const code = await main(args, { spawn: w.spawn, env: PARENT_ENV(), log: (l) => lines.push(l) });
  assert.equal(code, 1, lines.join('\n'));
  assert.equal(lines[0], 'Silent mode: nothing is posted; host tokens are removed from the review runs.');
  const report = JSON.parse(readFileSync(join(dir, 'out', 'report.json'), 'utf8'));
  assert.deepEqual([report.version, report.workflow, report.cli, report.tolerance, report.rows.length], [1, 'wfp_pr-review_default', '9.9.9', 3, 1]);
  assert.equal(report.totals.catchRate, 0.5);
  assert.equal(report.totals.checks.find((c) => c.key === 'minCatchRate').pass, false);
  assert.ok(readFileSync(join(dir, 'out', 'report.md'), 'utf8').includes('- fail: catch rate 0.50'));
  assert.ok(readFileSync(join(dir, 'out', 'cases', 'shell-concat', 'review.md'), 'utf8').includes('### Worca review'));
  assert.equal(JSON.parse(readFileSync(join(dir, 'out', 'cases', 'shell-concat', 'issues.json'), 'utf8'))[0].id, ISSUE_ID);
  assert.equal(existsSync(join(dir, 'out', 'work')), false, 'the scratch folder is removed');
  // Scoring again from the written report runs nothing, and a wider bar passes.
  const before = w.calls.length;
  const easy = join(dir, 'easy.json');
  writeFileSync(easy, JSON.stringify({ version: 1, minCatchRate: 0.5 }));
  const again = await main(['--set', set, '--out', join(dir, 'out2'), '--bar', easy, '--from', join(dir, 'out', 'report.json')], { spawn: w.spawn, env: PARENT_ENV(), log: () => {} });
  assert.equal(again, 0);
  assert.equal(w.calls.length, before);
  assert.equal(JSON.parse(readFileSync(join(dir, 'out2', 'report.json'), 'utf8')).totals.catchRate, 0.5);
});

test('measure: bad arguments or an invalid set exit 2 and run nothing', async () => {
  const w = fakeSpawn(() => ({}));
  const dir = tmpDir('worca-cc-measure-bad-');
  const errs = [];
  const go = (args) => main(args, { spawn: w.spawn, env: PARENT_ENV(), log: () => {}, err: (l) => errs.push(l) });
  const good = join(dir, 'set.json');
  writeFileSync(good, setOf(caseOf()));
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, setOf(caseOf({ head: 'zz' })));
  const emptyBar = join(dir, 'bar.json');
  writeFileSync(emptyBar, '{"version":1}');
  const out = join(dir, 'out');
  assert.equal(await go([]), 2);
  assert.equal(await go(['--set', good]), 2);
  assert.equal(await go(['--set', good, '--out', out, '--colour']), 2);
  assert.equal(await go(['--set', bad, '--out', out]), 2);
  assert.equal(await go(['--set', join(dir, 'missing.json'), '--out', out]), 2);
  assert.equal(await go(['--set', good, '--out', out, '--bar', emptyBar]), 2);
  assert.equal(await go(['--set', good, '--out', out, '--judgements', bad]), 2);
  assert.equal(await go(['--set', good, '--out', out, '--only', 'nope']), 2);
  assert.equal(await go(['--set', good, '--out', out, '--tolerance', '-1']), 2);
  assert.equal(await go(['--set', join(ROOT, 'plugins/pr-review/measure/real-prs.json'), '--out', out]), 2);
  assert.equal(await go(['--set', good, '--set', good, '--out', out]), 2);
  assert.ok(errs.some((e) => e.includes('case "shell-concat": head must be a commit SHA')), errs.join('\n'));
  assert.ok(errs.some((e) => e.includes('the set has no cases')), errs.join('\n'));
  assert.deepEqual(w.calls, []);
  assert.equal(existsSync(out), false);
});
