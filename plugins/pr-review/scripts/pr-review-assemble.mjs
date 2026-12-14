// plugins/pr-review/scripts/pr-review-assemble.mjs — the `prReviewAssemble` script: merge what survived the
// challenge, score it, render the comment from the template and write the review verdict. score.json and the
// template come from the BASE branch (never the pull request's own copies), with the plugin's defaults behind them.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBaseFile, DEFAULTS_DIR } from '../gate/criteria.mjs';
import { linkIssues } from '../gate/scan-checkout.mjs';
import { mergeIssues, cleanText } from '../assemble/merge.mjs';
import { scoreReview, validateScoreConfig, SEVERITIES } from '../assemble/score.mjs';
import { validateTemplate, renderComment, renderAreas, countPhrase } from '../assemble/template.mjs';

const MAX_BYTES = 256 * 1024;
const safeDir = (d) => { const s = String(d || ''); return s && !s.startsWith('/') && !s.startsWith('-') && !s.split('/').includes('..') && !s.includes('\\'); };
const safeFile = (f) => { const s = String(f || ''); return s && !s.includes('/') && !s.includes('\\') && !s.includes('..') && !s.startsWith('-'); };

function challengeVerdict(dir) {
  const hits = readdirSync(dir).map((f) => ({ f, m: /^pr-challenge-cycle(\d+)\.json$/.exec(f) })).filter((x) => x.m)
    .sort((a, b) => Number(b.m[1]) - Number(a.m[1]));
  if (!hits.length) throw new Error('prReviewAssemble: no challenge verdict in the run folder: the workflow must run prReviewChallenge before assemble');
  let v;
  try { v = JSON.parse(readFileSync(join(dir, hits[0].f), 'utf8')); } catch (err) {
    throw new Error(`prReviewAssemble: ${hits[0].f} is not valid JSON (${err.message})`);
  }
  // Anything but a list of issues with known severities stops the run: a result with no list must never read as "no issues".
  const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
  const bad = !isObj(v) ? 'it is not a JSON object'
    : !Array.isArray(v.issues) ? '"issues" is not a list'
      : v.issues.some((i) => !isObj(i) || !SEVERITIES.includes(String(i.severity ?? '').toLowerCase())) ? 'an issue has no known severity' : null;
  if (bad) throw new Error(`prReviewAssemble: ${hits[0].f} is not a challenge result (${bad}), so no review is written`);
  return v;
}

// Whether the head or the base has a file at `path`: a location must name a file (not a folder) of the repository or of the change.
function inRepoOf(cwd, base) {
  const has = (rev, path) => spawnSync('git', ['cat-file', '-t', `${rev}:${path}`], { cwd, encoding: 'utf8' }).stdout?.trim() === 'blob';
  return (path) => has('HEAD', path) || (Boolean(base) && has(base, path));
}

function readScan(inputs) {
  let scan = null;
  try { scan = JSON.parse(readFileSync(inputs.scan.path, 'utf8')); } catch { /* reported below */ }
  if (!scan || scan.version !== 1) throw new Error("prReviewAssemble: the gate's scan is missing or not version 1");
  return scan;
}

// One file of the criteria folder on the base branch; the plugin's default (`fallback`) when it is absent or unusable.
// `check(text)` returns { ok, value } or { ok: false, errors }.
function baseFile({ cwd, base, dir, file, fallback, check, warn }) {
  const builtIn = () => check(readFileSync(join(DEFAULTS_DIR, fallback), 'utf8')).value;
  const path = `${String(dir).replace(/\/+$/, '')}/${file}`;
  let text = null;
  let problem = null;
  try { text = readBaseFile({ cwd, base, path }); } catch (err) { problem = `could not be read (${err.message})`; }
  if (text === null && !problem) {
    if (file !== fallback) warn(`${path} is not on ${base}; the plugin's default was used`);
    return { value: builtIn(), source: 'default' };
  }
  if (!problem) {
    const r = Buffer.byteLength(text) > MAX_BYTES ? { ok: false, errors: [`${file}: larger than 256 KiB`] } : check(text);
    if (r.ok) return { value: r.value, source: 'project' };
    problem = `is not valid (${r.errors[0]})`;
  }
  warn(`${path} on ${base} ${problem}; the plugin's default was used`);
  return { value: builtIn(), source: 'default' };
}

function checkScore(text) {
  let parsed;
  try { parsed = JSON.parse(text); } catch (err) { return { ok: false, errors: [`score.json: not valid JSON: ${err.message}`] }; }
  return validateScoreConfig(parsed);
}
const checkTemplate = (text) => { const v = validateTemplate(text); return v.ok ? { ok: true, value: text } : v; };

function verdictWord(policy, issues) {
  if (policy === 'never') return 'comment';
  const asks = policy === 'critical' ? ['critical'] : ['critical', 'major'];
  return issues.some((i) => asks.includes(i.severity)) ? 'request_changes' : 'comment';
}

export default async function ({ inputs, outputs, params, ctx, log }) {
  // A link out of the checkout that the pull request adds is the whole review: no reviewer ran (scripts/pr-review-hold.mjs),
  // so there is no challenge result, and one left in the run folder is not read. The gate's scan is the plugin's own file.
  let scan = null;
  let scanError = null;
  try { scan = readScan(inputs); } catch (err) { scanError = err; }
  const held = linkIssues(scan?.linksOut);
  const challenge = held.length ? { issues: held, dropped: [] } : challengeVerdict(ctx.pipelineDir);
  if (scanError) throw scanError;
  if (!safeDir(params.criteriaDir)) throw new Error('prReviewAssemble: "criteriaDir" must be a folder inside the repository');
  if (!safeFile(params.template)) throw new Error('prReviewAssemble: "template" must be a file name, with no "/" or ".."');

  const warnings = [];
  const from = { cwd: ctx.cwd, base: scan.base, dir: params.criteriaDir, warn: (w) => { warnings.push(w); log('warn', w); } };
  const config = baseFile({ ...from, file: 'score.json', fallback: 'score.json', check: checkScore });
  const template = baseFile({ ...from, file: params.template, fallback: 'comment.md', check: checkTemplate });

  const { issues, dropped } = mergeIssues(challenge, { minSeverity: held.length ? undefined : params.minSeverity, inRepo: inRepoOf(ctx.cwd, scan.base) });
  const s = scoreReview({ issues, scan, config: config.value });
  const counts = { critical: 0, major: 0, minor: 0, suggestion: 0 };
  for (const i of issues) counts[i.severity] += 1;
  const rendered = renderComment(template.value, {
    score: s.score, band: s.band, areas: renderAreas(s.lenses), counts: countPhrase(counts) || 'No points', closing: s.closing,
    dropped: dropped.length, liveCheck: scan.liveCheck?.why ?? '', base: scan.base ?? '', head: String(scan.head ?? '').slice(0, 7),
  }).trim();
  const verdict = verdictWord(params.requestChanges, issues);
  const criteria = { sources: { score: config.source, template: template.source }, warnings };

  const percents = Object.entries(s.lenses).filter(([, l]) => l.applies).map(([k, l]) => `${k} ${l.percent}%`).join(', ');
  writeFileSync(outputs.review.path, [
    rendered, '', '## Points', '',
    ...(issues.length ? issues.flatMap((i) => [`### ${i.title}`, '', `Severity: ${i.severity}`, `Location: ${i.location ? `\`${i.location}\`` : '(none)'}`,
      `Consequence: ${i.consequence}`, `Evidence: ${i.evidence || '(none given)'}`, '']) : ['No points.', '']),
    '## Audit', '',
    `Verdict: ${verdict}`,
    `Lenses: ${percents || '(none applies)'}`,
    `Criteria: score.json (${config.source}), ${cleanText(params.template)} (${template.source})`,
    ...warnings.map((w) => `Warning: ${cleanText(w)}`),
    '', `Dropped: ${dropped.length}`,
    ...dropped.map((d) => `- ${d.title || '(no title)'} (${d.lens || 'no lens'}, ${d.location || 'no location'}): ${d.reason}`), '',
  ].join('\n'), 'utf8');
  writeFileSync(outputs.issues.path, `${JSON.stringify({ version: 1, score: s.score, band: s.band, verdict, lenses: s.lenses, issues, dropped, criteria }, null, 2)}\n`, 'utf8');

  return {
    summary: `${issues.length} points; score ${s.score ?? '–'} (${s.band}); ${verdict}`,
    verdict: {
      summary: rendered,
      issues: issues.map(({ severity, title, detail, location }) => ({ severity, title, detail, location })),
      verdict,
      ...(s.score === null ? {} : { score: s.score }),
    },
  };
}
