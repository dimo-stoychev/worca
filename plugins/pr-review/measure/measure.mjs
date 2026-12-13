#!/usr/bin/env node
// plugins/pr-review/measure/measure.mjs — measure the review on a set of planted defects and real pull requests,
// in silent mode, and write a report. Usage:
//   node plugins/pr-review/measure/measure.mjs --set <file> [--set <file> …] --out <dir> [--worca <bin>]
//     [--workflow <id>] [--bar <file>] [--judgements <file>] [--only <caseId>] [--tolerance <n>] [--keep]
//     [--from <report.json>]
// Exit: 0 the report is written, 1 it is written and a limit of the bar failed, 2 usage or an invalid file (nothing runs).
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseSetText, parseJudgementsText, parseBarText } from './set.mjs';
import { scoreRow, summarize } from './score.mjs';
import { runCase } from './run-case.mjs';
import { renderReportMd } from './report.mjs';

const OPTIONS = {
  set: { type: 'string', multiple: true },
  out: { type: 'string' },
  worca: { type: 'string' },
  workflow: { type: 'string' },
  bar: { type: 'string' },
  judgements: { type: 'string' },
  only: { type: 'string' },
  tolerance: { type: 'string' },
  keep: { type: 'boolean' },
  from: { type: 'string' },
};
const USAGE = 'usage: measure.mjs --set <file> [--set <file> …] --out <dir> [--worca <bin>] [--workflow <id>] [--bar <file>] [--judgements <file>] [--only <caseId>] [--tolerance <n>] [--keep] [--from <report.json>]';
const DEFAULT_WORKFLOW = 'wfp_pr-review_default';

/** The review a dry run rendered, as the file a person reads: the body, then each inline comment. */
function reviewMd(review) {
  const comments = (review.comments ?? []).flatMap((c) => ['', `#### ${c.path}${c.line ? `:${c.line}` : ''}`, '', c.body]);
  return [`Event: ${review.event}`, '', review.body, ...(comments.length ? ['', '---', '', '### Inline comments', ...comments] : []), ''].join('\n');
}

export async function main(argv, { spawn = nodeSpawn, env = process.env, log = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`) } = {}) {
  const fail = (m) => { err(`measure: ${m}`); return 2; };
  let values;
  try { ({ values } = parseArgs({ args: argv, options: OPTIONS, strict: true, allowPositionals: false })); } catch (e) { return fail(`${e.message}\n${USAGE}`); }
  if (!values.set?.length || !values.out) return fail(USAGE);
  const tolerance = values.tolerance === undefined ? 3 : Number(values.tolerance);
  if (!Number.isInteger(tolerance) || tolerance < 0 || tolerance > 1000) return fail('--tolerance must be a whole number of lines, 0 or more');

  const read = (file, parse) => {
    let text;
    try { text = readFileSync(file, 'utf8'); } catch (e) { return { ok: false, error: `cannot read ${file}: ${e.code ?? e.message}` }; }
    const r = parse(text);
    return r.ok ? r : { ok: false, error: `${file}: ${r.error}` };
  };
  let cases = [];
  let workflow = values.workflow;
  for (const file of values.set) {
    const r = read(file, parseSetText);
    if (!r.ok) return fail(r.error);
    workflow ??= r.set.workflow;
    cases.push(...r.set.cases);
  }
  const twice = cases.find((c, i) => cases.findIndex((o) => o.id === c.id) !== i);
  if (twice) return fail(`case "${twice.id}": the id is used in two sets`);
  if (values.only !== undefined) cases = cases.filter((c) => c.id === values.only);
  if (!cases.length) return fail(values.only !== undefined ? `no case has the id ${values.only}` : 'the set has no cases');
  let bar = null;
  if (values.bar !== undefined) {
    const r = read(values.bar, parseBarText);
    if (!r.ok) return fail(r.error);
    bar = r.bar;
  }
  let judgements = null;
  if (values.judgements !== undefined) {
    const r = read(values.judgements, parseJudgementsText);
    if (!r.ok) return fail(r.error);
    judgements = r.judgements;
  }
  let prior = null;
  if (values.from !== undefined) {
    try { prior = JSON.parse(readFileSync(values.from, 'utf8')); } catch { return fail(`cannot read the report ${values.from}`); }
    if (prior?.version !== 1 || !Array.isArray(prior.rows)) return fail(`${values.from} is not a measurement report`);
  }
  workflow ??= DEFAULT_WORKFLOW;
  const marks = (c) => (judgements ? judgements.cases[c.id] ?? {} : undefined);
  const out = resolve(values.out);
  const scratch = join(out, 'work');
  const worcaBin = (values.worca ?? 'worca').trim().split(/\s+/);

  let report;
  if (prior) {
    // Score a finished measurement again (new judgements, bar or tolerance): no review runs.
    const rows = cases.flatMap((c) => prior.rows.filter((r) => r.id === c.id).map((r) => scoreRow({ ...r }, c, { tolerance, judgements: marks(c) })));
    if (!rows.length) return fail(`${values.from} has no row for these cases`);
    report = { version: 1, workflow: prior.workflow, startedAt: prior.startedAt, cli: prior.cli, tolerance, bar, rows };
  } else {
    log('Silent mode: nothing is posted; host tokens are removed from the review runs.');
    const startedAt = new Date().toISOString();
    const cli = await new Promise((done) => {
      let text = '';
      try {
        const child = spawn(worcaBin[0], [...worcaBin.slice(1), '--version'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
        child.stdout?.on('data', (d) => { text += d; });
        child.on('error', () => done(null));
        child.on('close', () => done(text.trim().split('\n')[0] || null));
      } catch { done(null); }
    });
    const rows = [];
    for (const c of cases) {   // one at a time: parallel runs would distort the cost and time figures
      log(`${c.id}: running`);
      const row = await runCase(c, { worcaBin, workflow, scratch, env, spawn, tolerance, judgements: marks(c) });
      log(`${c.id}: ${row.error ? `error: ${row.error}` : row.outcome}`);
      rows.push(row);
    }
    report = { version: 1, workflow, startedAt, cli, tolerance, bar, rows };
  }
  report.totals = summarize(report.rows, bar);

  mkdirSync(out, { recursive: true });
  for (const r of report.rows) {
    if (!r.review) continue;
    mkdirSync(join(out, 'cases', r.id), { recursive: true });
    writeFileSync(join(out, 'cases', r.id, 'review.md'), reviewMd(r.review));
    writeFileSync(join(out, 'cases', r.id, 'issues.json'), `${JSON.stringify(r.issues, null, 2)}\n`);
  }
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(out, 'report.md'), renderReportMd(report));
  if (!values.keep) rmSync(scratch, { recursive: true, force: true });
  log(`Report: ${join(out, 'report.md')}`);
  return report.totals.checks.some((c) => c.pass === false) ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
}
