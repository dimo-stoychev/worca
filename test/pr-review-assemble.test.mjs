// test/pr-review-assemble.test.mjs — the pr-review plugin's assemble step: the base-branch file reader, the score,
// the merge rules, the comment template and the prReviewAssemble script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitDir } from './helpers/git-dir.mjs';
import { tmpDir } from './helpers/tmp.mjs';
import { readBaseFile, DEFAULTS_DIR } from '../plugins/pr-review/gate/criteria.mjs';
import { scoreReview, validateScoreConfig } from '../plugins/pr-review/assemble/score.mjs';
import { mergeIssues } from '../plugins/pr-review/assemble/merge.mjs';
import { TEMPLATE_PLACEHOLDERS, validateTemplate, renderComment, renderAreas } from '../plugins/pr-review/assemble/template.mjs';
import assemble from '../plugins/pr-review/scripts/pr-review-assemble.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'pr-review');
const DIR = '.worca/pr-review';
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
function commit(dir, files, msg) {
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, ...rel.split('/'));
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', msg);
}
const defaultScore = () => JSON.parse(readFileSync(join(DEFAULTS_DIR, 'score.json'), 'utf8'));
const defaultTemplate = () => readFileSync(join(DEFAULTS_DIR, 'comment.md'), 'utf8');
const ALL = { security: { needed: true }, core: { needed: true }, tests: { needed: true }, design: { needed: true } };
const issue = (o = {}) => ({ severity: 'major', title: 'Token compared with ==', detail: 'The check can be skipped.\n\nConsequence: any caller gets in.', location: 'src/auth.mjs:12', lens: 'security', consequence: '', evidence: 'read src/auth.mjs', ...o });
const score = (issues, reviewers = ALL, config = defaultScore()) => scoreReview({ issues, scan: { reviewers }, config });

// ── files ───────────────────────────────────────────────────────────────────────────────────
test('files: readBaseFile reads the base branch, not the head or the working tree', () => {
  const dir = gitDir('prasm');
  commit(dir, { [`${DIR}/score.json`]: 'base text\n' }, 'base');
  git(dir, 'branch', 'pr-base');
  commit(dir, { [`${DIR}/score.json`]: 'head text\n', [`${DIR}/only-head.md`]: 'x\n' }, 'head');
  writeFileSync(join(dir, DIR, 'score.json'), 'working tree text\n');
  assert.equal(readBaseFile({ cwd: dir, base: 'pr-base', path: `${DIR}/score.json` }), 'base text\n');
  assert.equal(readBaseFile({ cwd: dir, base: 'pr-base', path: `${DIR}/only-head.md` }), null);
  assert.equal(readBaseFile({ cwd: dir, base: 'pr-base', path: `${DIR}/nope.json` }), null);
});

// ── score ───────────────────────────────────────────────────────────────────────────────────
test('score: no issues and all four lenses give 100, Looks good', () => {
  const s = score([]);
  assert.deepEqual([s.score, s.band, s.closing, s.blocking, s.critical], [100, 'Looks good', 'Thanks for this!', false, 0]);
  assert.deepEqual(Object.keys(s.lenses), ['security', 'core', 'tests', 'design']);
  assert.deepEqual(s.lenses.core, { applies: true, weight: 20, percent: 100, counts: { critical: 0, major: 0, minor: 0, suggestion: 0 } });
});

test('score: one minor in core gives 98', () => {
  const s = score([issue({ severity: 'minor', lens: 'core' })]);
  assert.equal(s.score, 98);   // (30 + 20·0.92 + 30 + 10) / 90
  assert.equal(s.lenses.core.percent, 92);
  assert.equal(s.band, 'Looks good');
});

test('score: one major in security caps that lens at 35% and reads Needs a change before merge', () => {
  const s = score([issue()], { ...ALL, design: { needed: false } });
  assert.equal(s.score, 76);   // (30·0.35 + 20 + 30) / 80 = 75.6
  assert.equal(s.lenses.security.percent, 35);
  assert.equal(s.lenses.design.applies, false);
  assert.deepEqual([s.band, s.blocking], ['Needs a change before merge', true]);
});

test('score: one critical in security caps at 40 and reads Hold: critical finding', () => {
  const s = score([issue({ severity: 'critical' })]);
  assert.equal(s.lenses.security.percent, 15);   // raw (30·0.15 + 20 + 30 + 10) / 90 = 72
  assert.deepEqual([s.score, s.band, s.critical], [40, 'Hold: critical finding', 1]);
});

test('score: suggestions are not scored; a lens marked not needed with no issues gives its weight away', () => {
  const s = score([issue({ severity: 'suggestion', lens: 'core' }), issue({ severity: 'minor', lens: 'tests' })], { ...ALL, security: { needed: false }, design: { needed: false } });
  assert.equal(s.lenses.core.percent, 100);
  assert.equal(s.lenses.core.counts.suggestion, 1);
  assert.equal(s.lenses.security.applies, false);
  assert.equal(s.score, 95);   // (20 + 30·0.92) / 50
  // A lens that is not needed still applies once it has an issue.
  assert.equal(score([issue({ severity: 'minor' })], { ...ALL, security: { needed: false } }).lenses.security.applies, true);
  assert.equal(scoreReview({ issues: [], scan: { reviewers: Object.fromEntries(Object.keys(ALL).map((k) => [k, { needed: false }])) }, config: defaultScore() }).score, null);
});

test("score: a project's own lens takes otherWeight; a missing lens counts as core; security+core counts as security", () => {
  const s = score([issue({ severity: 'minor', lens: 'legal' }), issue({ severity: 'minor', lens: '' }), issue({ severity: 'minor', lens: undefined }), issue({ severity: 'minor', lens: 'security+core' })]);
  assert.deepEqual([s.lenses.legal.applies, s.lenses.legal.weight, s.lenses.legal.percent], [true, 10, 92]);
  assert.equal(s.lenses.core.counts.minor, 2);
  assert.equal(s.lenses.security.counts.minor, 1);
  assert.equal(score([]).lenses.legal, undefined);
});

test('score: validateScoreConfig refuses an unknown key, a negative weight, unsorted bands and bands not ending at 0', () => {
  assert.equal(validateScoreConfig(defaultScore()).ok, true);
  const bad = (change) => { const c = defaultScore(); change(c); return validateScoreConfig(c); };
  assert.deepEqual(bad((c) => { c.wieghts = {}; }), { ok: false, errors: ['score.json: unknown key "wieghts"'] });
  assert.match(bad((c) => { c.weights.core = -1; }).errors[0], /^score\.json: weights: "core" must be a number, 0 or more/);
  assert.match(bad((c) => { c.bands.reverse(); }).errors[0], /^score\.json: bands must be in descending "min" order/);
  assert.match(bad((c) => { c.bands.at(-1).min = 10; }).errors[0], /^score\.json: the last band's "min" must be 0/);
  assert.match(bad((c) => { c.version = 2; }).errors[0], /^score\.json: "version" must be 1/);
  assert.equal(validateScoreConfig([]).ok, false);
});

// ── merge ───────────────────────────────────────────────────────────────────────────────────
test("merge: only the challenge's issues are merged; its dropped entries are carried over", () => {
  const m = mergeIssues({ summary: 's', issues: [issue()], dropped: [{ title: 'Gone', lens: 'core', location: 'a.mjs:1', reason: 'refuted: the guard is there' }] }, {});
  assert.equal(m.issues.length, 1);
  assert.deepEqual(m.dropped, [{ title: 'Gone', lens: 'core', location: 'a.mjs:1', reason: 'refuted: the guard is there' }]);
  assert.deepEqual(mergeIssues(null, {}), { issues: [], dropped: [] });
  assert.deepEqual(mergeIssues({ issues: 'x', dropped: 3 }, {}), { issues: [], dropped: [] });
});

test('merge: drops no title, unknown severity, no location, no consequence and duplicates, with reasons; it keeps the higher severity of a duplicate pair', () => {
  const m = mergeIssues({ issues: [
    issue({ title: ' ' }),
    issue({ title: 'Odd', severity: 'blocker' }),
    issue({ title: 'Nowhere', location: '' }),
    issue({ title: 'So what', detail: 'Something is off.' }),
    issue({ title: 'Field only', detail: 'Something is off.', consequence: 'the page stays blank' }),
    issue({ severity: 'minor', title: 'token  compared with ==', location: ' SRC/auth.mjs:12 ' }),
    issue(),
  ] }, {});
  assert.deepEqual(m.dropped.map((d) => [d.title, d.reason]), [
    ['', 'no title'], ['Odd', 'unknown severity'], ['Nowhere', 'no location'], ['So what', 'no consequence'],
    ['token  compared with ==', 'duplicate of Token compared with =='],
  ]);
  assert.deepEqual(m.issues.map((i) => [i.severity, i.title]), [['major', 'Security · Field only'], ['major', 'Security · Token compared with ==']]);
  assert.match(m.issues[0].detail, /^Something is off\.\n\nConsequence: the page stays blank\n\n<!-- pr-review:issue [0-9a-f]{12} -->$/);
  assert.equal(m.issues[0].consequence, 'the page stays blank');
  assert.equal(m.issues[1].consequence, 'any caller gets in.');
});

test('merge: mock-shaped issues (the four standard fields only) drop as no consequence; lens and evidence are optional', () => {
  const m = mergeIssues({ issues: [{ severity: 'major', title: 'Unhandled empty-string input', detail: 'Empty input throws.', location: 'src/feature.mjs' }] }, {});
  assert.deepEqual(m.dropped, [{ title: 'Unhandled empty-string input', lens: 'core', location: 'src/feature.mjs', reason: 'no consequence' }]);
  const real = mergeIssues({ issues: [{ severity: 'minor', title: 'T', detail: 'D.\nConsequence: it breaks.', location: 'a.mjs:1' }] }, {}).issues[0];
  assert.deepEqual([real.lens, real.title, real.evidence, real.consequence], ['core', 'Core · T', '', 'it breaks.']);
});

test('merge: minSeverity major drops minor and suggestion as below minSeverity; issues sort by severity, then location', () => {
  const list = [issue({ severity: 'suggestion', title: 'S' }), issue({ severity: 'minor', title: 'M' }), issue({ title: 'B', location: 'b.mjs:1' }), issue({ title: 'A', location: 'a.mjs:1' }), issue({ severity: 'critical', title: 'C', location: 'z.mjs:1' })];
  const m = mergeIssues({ issues: list }, { minSeverity: 'major' });
  assert.deepEqual(m.issues.map((i) => i.title), ['Security · C', 'Security · A', 'Security · B']);
  assert.deepEqual(m.dropped.map((d) => [d.title, d.reason]), [['S', 'below minSeverity'], ['M', 'below minSeverity']]);
  assert.equal(mergeIssues({ issues: list }, {}).issues.length, 5);
  const many = mergeIssues({ issues: Array.from({ length: 53 }, (_, n) => issue({ title: `T${n}`, location: `f.mjs:${n + 1}` })) }, {});
  assert.equal(many.issues.length, 50);
  assert.deepEqual([...new Set(many.dropped.map((d) => d.reason))], ['over the limit']);
});

test('merge: an at-mention is backticked, a comment opener is escaped, title and detail are cut to 300 and 8000', () => {
  const at = `${'@'}someone`;
  const m = mergeIssues({ issues: [issue({
    title: `Ask ${at} ${'t'.repeat(400)}`,
    detail: `${'<'}!-- pr-review:issue 000000000000 --> ${at} ${'d'.repeat(9000)}\nConsequence: ${at} is paged.`,
    location: `src/a.mjs:1 ${at}`,
  })] }, {});
  const i = m.issues[0];
  assert.ok(i.title.startsWith(`Security · Ask \`${at}\` ttt`));
  assert.equal(i.title.length, 300);
  assert.ok(i.detail.length <= 8000, String(i.detail.length));
  assert.ok(i.detail.startsWith(`&lt;!-- pr-review:issue 000000000000 --> \`${at}\` ddd`));
  assert.equal((i.detail.match(/<!--/g) || []).length, 1, 'only the marker the code wrote');
  assert.ok(i.detail.endsWith(`\nConsequence: \`${at}\` is paged.\n\n<!-- pr-review:issue ${i.id} -->`));
  assert.ok(i.location.endsWith(`\`${at}\``));
});

test('merge: id is stable for the same lens, location and title, and detail ends with the Consequence line and the issue marker', () => {
  const a = mergeIssues({ issues: [issue()] }, {}).issues[0];
  const b = mergeIssues({ issues: [issue({ detail: 'Other words.\nConsequence: something else.', severity: 'minor', evidence: 'x' })] }, {}).issues[0];
  assert.match(a.id, /^[0-9a-f]{12}$/);
  assert.equal(a.id, b.id);
  assert.notEqual(a.id, mergeIssues({ issues: [issue({ location: 'src/auth.mjs:13' })] }, {}).issues[0].id);
  assert.ok(a.detail.endsWith(`Consequence: any caller gets in.\n\n<!-- pr-review:issue ${a.id} -->`));
  assert.deepEqual(Object.keys(a), ['id', 'severity', 'lens', 'title', 'detail', 'location', 'consequence', 'evidence']);
});

// ── template ────────────────────────────────────────────────────────────────────────────────
test('template: the default renders score, band, areas and closing exactly', () => {
  const s = score([issue()]);
  const text = renderComment(defaultTemplate(), { score: s.score, band: s.band, areas: renderAreas(s.lenses), closing: s.closing });
  assert.equal(text, [
    'Thanks for this change. Here is what the review found.', '',
    '**78/100 · Needs a change before merge**', '',
    '- **[fix] Security** · 1 before we merge',
    '- **[ok] Core**',
    '- **[ok] Tests and gates**',
    '- **[ok] Design**', '',
    'Thanks for this. A couple of points before we merge.', '',
  ].join('\n'));
  assert.equal(validateTemplate(defaultTemplate()).ok, true);
  assert.deepEqual(TEMPLATE_PLACEHOLDERS, ['score', 'band', 'areas', 'counts', 'closing', 'dropped', 'liveCheck', 'base', 'head']);
});

test('template: an unknown placeholder, a template without areas and a 17 KiB template are refused', () => {
  assert.deepEqual(validateTemplate('{{areas}} {{scroe}}'), { ok: false, errors: ['comment.md: unknown placeholder "{{scroe}}"'] });
  assert.deepEqual(validateTemplate('{{score}}'), { ok: false, errors: ['comment.md: no {{areas}} placeholder'] });
  assert.deepEqual(validateTemplate(`{{areas}}${'x'.repeat(17 * 1024)}`), { ok: false, errors: ['comment.md: larger than 16 KiB'] });
  assert.equal(renderComment('{{areas}}', { areas: 'x'.repeat(30000) }).length, 20000);
  assert.equal(renderComment('{{ areas }}|{{score}}|{{liveCheck}}', { areas: 'a', score: null, liveCheck: `${'<'}!-- x` }), 'a|–|&lt;!-- x');
});

test('template: renderAreas marks fix, ! and ok and counts in the given order', () => {
  const s = score([
    issue({ severity: 'critical' }), issue({ title: 'b' }), issue({ title: 'c' }),
    issue({ severity: 'minor', lens: 'tests' }), issue({ severity: 'suggestion', lens: 'tests' }),
    issue({ severity: 'suggestion', lens: 'zeta' }), issue({ severity: 'minor', lens: 'alpha' }),
  ], { ...ALL, design: { needed: false } });
  assert.deepEqual(renderAreas(s.lenses).split('\n'), [
    '- **[fix] Security** · 1 to pause on, 2 before we merge',
    '- **[ok] Core**',
    '- **[!] Tests and gates** · 2 ideas',
    '- **[!] Alpha** · 1 idea',
    '- **[!] Zeta** · 1 idea',
  ]);
});

// ── assemble: the script ────────────────────────────────────────────────────────────────────
function setup({ challenge = { summary: 'one', issues: [issue({ location: 'src/feature.mjs:1' })], dropped: [{ title: 'Gone', lens: 'core', location: 'a.mjs:1', reason: 'refuted' }] }, baseFiles = {}, headFiles = {}, params = {} } = {}) {
  const cwd = gitDir('prasm');
  commit(cwd, { 'README.md': '# hi\n', ...baseFiles }, 'base');
  git(cwd, 'branch', 'pr-base');
  commit(cwd, { 'src/feature.mjs': 'export const a = 1;\n', ...headFiles }, 'head');
  const pipelineDir = tmpDir('prasm-run-');
  const put = (name, text) => { writeFileSync(join(pipelineDir, name), text); return { path: join(pipelineDir, name) }; };
  if (challenge) put('pr-challenge-cycle1.json', JSON.stringify(challenge));
  // A reviewer's own verdict in the run folder: assemble must never read it.
  put('pr-security-review-cycle1.json', JSON.stringify({ summary: 'r', issues: [issue({ title: 'Reviewer only', location: 'src/feature.mjs:1' })] }));
  const scan = { version: 1, base: 'pr-base', head: git(cwd, 'rev-parse', 'HEAD'), reviewers: ALL, liveCheck: { required: false, why: 'only code changed', paths: [] } };
  const logs = [];
  const env = {
    inputs: { challenged: put('pr-challenged-cycle1.md', '# Kept\n'), diff: put('pr-diff-cycle1.md', 'x'), scan: put('pr-scan-cycle1.json', JSON.stringify(scan)) },
    outputs: { review: { path: join(pipelineDir, 'pr-review-cycle1.md') }, issues: { path: join(pipelineDir, 'pr-issues-cycle1.json') } },
    params: { criteriaDir: DIR, template: 'comment.md', requestChanges: 'blocking', minSeverity: 'suggestion', ...params },
    ctx: { cwd, pipelineDir },
    log: (...a) => logs.push(a),
  };
  const read = () => ({ review: readFileSync(env.outputs.review.path, 'utf8'), issues: JSON.parse(readFileSync(env.outputs.issues.path, 'utf8')) });
  return { env, logs, read, scan };
}

test('assemble: a kept major gives request_changes, the impl-review verdict, and the review and issues outputs', async () => {
  const { env, read, logs } = setup();
  const r = await assemble(env);
  assert.equal(r.summary, '1 points; score 78 (Needs a change before merge); request_changes');
  assert.deepEqual(Object.keys(r.verdict), ['summary', 'issues', 'verdict', 'score']);
  assert.deepEqual([r.verdict.verdict, r.verdict.score], ['request_changes', 78]);
  assert.match(r.verdict.summary, /\*\*78\/100 · Needs a change before merge\*\*\n\n- \*\*\[fix\] Security\*\* · 1 before we merge/);
  assert.equal(r.verdict.issues.length, 1);
  assert.deepEqual(Object.keys(r.verdict.issues[0]), ['severity', 'title', 'detail', 'location']);
  assert.equal(r.verdict.issues[0].title, 'Security · Token compared with ==');
  assert.ok(!JSON.stringify(r.verdict).includes('Reviewer only'), 'a reviewer-only issue never reaches the output');
  const out = read();
  assert.ok(out.review.startsWith(r.verdict.summary));
  for (const s of ['## Points', '### Security · Token compared with ==', 'Severity: major', 'Location: src/feature.mjs:1', 'Consequence: any caller gets in.', 'Evidence: read src/auth.mjs', '## Audit', 'Gone', 'refuted', 'security 35%']) {
    assert.ok(out.review.includes(s), s);
  }
  assert.ok(!out.review.includes('Reviewer only'));
  assert.deepEqual(Object.keys(out.issues), ['version', 'score', 'band', 'verdict', 'lenses', 'issues', 'dropped', 'criteria']);
  assert.deepEqual([out.issues.version, out.issues.score, out.issues.band, out.issues.verdict], [1, 78, 'Needs a change before merge', 'request_changes']);
  assert.equal(out.issues.issues[0].id.length, 12);
  assert.deepEqual(out.issues.dropped, [{ title: 'Gone', lens: 'core', location: 'a.mjs:1', reason: 'refuted' }]);
  assert.deepEqual(out.issues.criteria, { sources: { score: 'default', template: 'default' }, warnings: [] });
  assert.deepEqual(logs, []);
});

test('assemble: requestChanges never gives comment with the same issues; critical gives comment for a major-only review', async () => {
  for (const [requestChanges, want] of [['never', 'comment'], ['critical', 'comment'], ['blocking', 'request_changes'], ['nonsense', 'request_changes']]) {
    const { env } = setup({ params: { requestChanges } });
    assert.equal((await assemble(env)).verdict.verdict, want, requestChanges);
  }
  const crit = { issues: [issue({ severity: 'critical', location: 'src/feature.mjs:1' })] };
  assert.equal((await assemble(setup({ challenge: crit, params: { requestChanges: 'critical' } }).env)).verdict.verdict, 'request_changes');
  assert.equal((await assemble(setup({ challenge: crit, params: { requestChanges: 'never' } }).env)).verdict.verdict, 'comment');
  // minSeverity is applied before the verdict word: nothing posted, nothing requested.
  const quiet = await assemble(setup({ challenge: { issues: [issue({ severity: 'minor' })] }, params: { minSeverity: 'major' } }).env);
  assert.deepEqual([quiet.verdict.verdict, quiet.verdict.issues.length, quiet.verdict.score], ['comment', 0, 100]);
});

test("assemble: a base-branch score.json and comment.md replace the defaults; the PR head's copies are ignored", async () => {
  const mine = defaultScore();
  mine.caps.blockingLens = 0;
  mine.blockingBand.name = 'Our band';
  const { env, read } = setup({
    baseFiles: { [`${DIR}/score.json`]: JSON.stringify(mine), [`${DIR}/comment.md`]: 'OURS {{score}} {{band}}\n{{areas}}\n{{counts}} / dropped {{dropped}} / {{liveCheck}} / {{base}} {{head}}\n' },
    headFiles: { [`${DIR}/score.json`]: JSON.stringify({ ...defaultScore(), caps: { blockingLens: 1, criticalLens: 1, criticalScore: 100 } }), [`${DIR}/comment.md`]: 'HEAD {{areas}}\n' },
  });
  const r = await assemble(env);
  const head = read().issues;
  assert.equal(r.verdict.score, 67);   // (30·0 + 20 + 30 + 10) / 90
  assert.match(r.verdict.summary, /^OURS 67 Our band\n- \*\*\[fix\] Security\*\* · 1 before we merge\n[^]*\n1 before we merge \/ dropped 1 \/ only code changed \/ pr-base [0-9a-f]{7}$/);
  assert.deepEqual(head.criteria.sources, { score: 'project', template: 'project' });
});

test('assemble: an invalid base-branch comment.md falls back to the default with the warning in the audit', async () => {
  const { env, read, logs } = setup({ baseFiles: { [`${DIR}/comment.md`]: 'Hello {{scroe}} {{areas}}\n', [`${DIR}/score.json`]: '{ not json' } });
  const r = await assemble(env);
  const w = `${DIR}/comment.md on pr-base is not valid (comment.md: unknown placeholder "{{scroe}}"); the plugin's default was used`;
  assert.ok(r.verdict.summary.startsWith('Thanks for this change.'));
  assert.ok(logs.some((l) => l[0] === 'warn' && l[1] === w), JSON.stringify(logs));
  const out = read();
  assert.ok(out.review.includes(w));
  assert.equal(out.issues.criteria.warnings.length, 2);
  assert.match(out.issues.criteria.warnings[0], /score\.json on pr-base is not valid \(score\.json: not valid JSON/);
  assert.deepEqual(out.issues.criteria.sources, { score: 'default', template: 'default' });
  await assert.rejects(assemble(setup({ params: { template: '../x.md' } }).env), /prReviewAssemble: "template" must be a file name/);
  await assert.rejects(assemble(setup({ params: { criteriaDir: '../x' } }).env), /prReviewAssemble: "criteriaDir" must be a folder inside the repository/);
});

test('assemble: no challenge verdict throws the plain message; a scan that is not version 1 too', async () => {
  await assert.rejects(assemble(setup({ challenge: null }).env),
    { message: 'prReviewAssemble: no challenge verdict in the run folder: the workflow must run prReviewChallenge before assemble' });
  const { env } = setup();
  writeFileSync(env.inputs.scan.path, '{"version":2}');
  await assert.rejects(assemble(env), { message: "prReviewAssemble: the gate's scan is missing or not version 1" });
});

test('assemble: the highest-numbered challenge verdict is the one read', async () => {
  const { env } = setup();
  writeFileSync(join(env.ctx.pipelineDir, 'pr-challenge-cycle10.json'), JSON.stringify({ issues: [] }));
  const r = await assemble(env);
  assert.deepEqual([r.verdict.issues.length, r.verdict.verdict, r.verdict.score], [0, 'comment', 100]);
});

test("assemble: no person's name, approval wording or home path in plugins/pr-review/assemble, the two default files or the script", () => {
  const banned = [/@[A-Za-z0-9-]{2,}/, /\/Users\/|\/home\/|C:\\\\Users/, /\bcontributors?\b/i, /\bapprov/i];
  const files = [...readdirSync(join(PLUGIN, 'assemble')).map((f) => join(PLUGIN, 'assemble', f)),
    join(DEFAULTS_DIR, 'score.json'), join(DEFAULTS_DIR, 'comment.md'), join(PLUGIN, 'scripts', 'pr-review-assemble.mjs')];
  assert.equal(files.length, 6);
  for (const f of files) for (const re of banned) assert.doesNotMatch(readFileSync(f, 'utf8'), re, f);
});
