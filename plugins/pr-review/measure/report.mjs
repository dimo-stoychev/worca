// plugins/pr-review/measure/report.mjs — the measurement report as Markdown. Pure; no I/O.

const num = (n) => (n === null || n === undefined ? 'not measured' : n.toFixed(2));
const usd = (n) => (n === null || n === undefined ? 'not measured' : `$${n.toFixed(2)}`);
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ');

function time(ms) {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
}

function caseRow(r) {
  if (r.error) return [r.id, r.kind, `error: ${r.error}`, '-', '-', '-', '-'];
  let result = '-';
  if (r.match) result = `${r.match.caught.length}/${r.match.caught.length + r.match.missed.length} caught`;
  else if (r.judge) result = `${r.judge.valid}/${r.judge.valid + r.judge.invalid} valid${r.judge.unjudged ? `, ${r.judge.unjudged} not judged` : ''}`;
  else if (r.outcome === 'verdict') result = `${r.issues.length} issues, not judged`;
  const outcome = r.reason ? `${r.outcome} (${r.reason})` : r.outcome;
  return [r.id, r.kind, outcome, result, r.match ? r.match.unexpected.length : '-', r.costUsd === null ? '-' : usd(r.costUsd), time(r.wallMs ?? 0)];
}

const BAR_LINES = {
  minCatchRate: ['catch rate', num, 'at least'],
  maxUnexpectedPerReview: ['unexpected issues per review', num, 'at most'],
  minValidShare: ['valid share', num, 'at least'],
  maxCostPerReviewUsd: ['cost per review', (n) => (n === null ? 'not measured' : `${usd(n)} (mean)`), 'at most'],
  maxOutages: ['outages', (n) => String(n), 'at most'],
};

function barLine(c) {
  const [name, show, side] = BAR_LINES[c.key];
  if (c.pass === null) return `- not decided: ${name} ${show(c.value)}; no limit is agreed yet`;
  const limit = c.key === 'maxCostPerReviewUsd' ? `$${c.limit}` : c.limit;
  return `- ${c.pass ? 'pass' : 'fail'}: ${name} ${show(c.value)}, ${side} ${limit} asked`;
}

/** `report.json`'s content → `report.md`. */
export function renderReportMd(report) {
  const t = report.totals;
  const n = t.counts;
  const notes = report.rows.flatMap((r) => (r.warnings ?? []).map((w) => `- ${r.id}: ${w}`));
  return [
    '# PR review measurement',
    '',
    `Workflow \`${report.workflow}\`, CLI ${report.cli || 'unknown'}, started ${report.startedAt}. Line tolerance ±${report.tolerance}.`,
    'Silent mode: nothing was posted. The reviews ran without browser evidence.',
    '',
    '## Cases',
    '',
    '| Case | Kind | Outcome | Result | Unexpected | Cost | Time |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...report.rows.map((r) => `| ${caseRow(r).map(cell).join(' | ')} |`),
    '',
    ...(notes.length ? ['Notes:', '', ...notes, ''] : []),
    '## Totals',
    '',
    `- Catch rate: ${num(t.catchRate)} (${n.caught} of ${n.expected} planted defects)`,
    `- Unexpected issues per review: ${num(t.unexpectedPerReview)} (${n.unexpected} in ${n.plantedReviews} planted reviews)`,
    `- Valid share on real PRs: ${num(t.validShare)} (${n.valid} of ${n.judged} judged issues; ${n.unjudged} not judged)`,
    `- Cost per review: mean ${usd(t.cost.mean)}, median ${usd(t.cost.median)}, max ${usd(t.cost.max)}, total ${usd(t.cost.total)}`,
    `- Outages: ${t.outages} of ${n.cases} cases`,
    '',
    '## Bar',
    '',
    ...(report.bar ? t.checks.map(barLine) : ['No bar agreed yet: pass or fail is not decided.']),
    '',
  ].join('\n');
}
