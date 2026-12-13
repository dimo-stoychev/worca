// plugins/pr-review/measure/score.mjs — a case's posted issues turned into match results, and the totals of a
// measurement with the bar applied. Pure; no I/O.

const SEVERITY_ORDER = ['suggestion', 'minor', 'major', 'critical'];
const MARKER = /<!-- pr-review:issue ([0-9a-f]{12}) -->\s*$/;
const LOCATION = /^(.*?):(\d+)(?:-\d+)?$/;

/** The issues of a verdict as { id|null, severity, title, path|null, line|null }; a range gives its first line. */
export function issuesOfVerdict(verdict) {
  const list = Array.isArray(verdict?.issues) ? verdict.issues : [];
  return list.map((i) => {
    const location = String(i?.location ?? '').trim();
    const m = LOCATION.exec(location);
    return {
      id: MARKER.exec(String(i?.detail ?? ''))?.[1] ?? null,
      severity: String(i?.severity ?? ''),
      title: String(i?.title ?? ''),
      path: (m ? m[1] : location) || null,
      line: m ? Number(m[2]) : null,
    };
  });
}

/** How far an issue's line is from a defect's lines: 0 inside, and for an issue with no line. */
function distance(e, issue) {
  if (issue.line === null || issue.line === undefined) return 0;
  const [from, to] = e.lines;
  return issue.line < from ? from - issue.line : issue.line > to ? issue.line - to : 0;
}

function matches(e, issue, tolerance) {
  if (issue.path !== e.path || distance(e, issue) > tolerance) return false;
  if (SEVERITY_ORDER.indexOf(issue.severity) < SEVERITY_ORDER.indexOf(e.minSeverity)) return false;
  return !e.lens || !issue.lens || String(issue.lens).split('+').includes(e.lens);
}

/**
 * Planted defects against the posted issues. Each issue catches at most one defect: the defects are taken in
 * their order, and each takes the free issue closest to its lines. What catches nothing is unexpected.
 */
export function matchPlanted(expect, issues, { tolerance = 3 } = {}) {
  const free = [...issues];
  const caught = [];
  const missed = [];
  for (const e of expect) {
    const hits = free.filter((i) => matches(e, i, tolerance)).sort((a, b) => distance(e, a) - distance(e, b));
    if (!hits.length) { missed.push(e.id); continue; }
    free.splice(free.indexOf(hits[0]), 1);
    caught.push({ expectId: e.id, issueId: hits[0].id });
  }
  return { caught, missed, unexpected: free };
}

/** The issues of a real PR counted by the owner's marks (issue id → 'valid' | 'invalid'). */
export function judgeReal(issues, judgements) {
  const marks = judgements ?? {};
  const count = (mark) => issues.filter((i) => i.id && marks[i.id] === mark).length;
  const valid = count('valid');
  const invalid = count('invalid');
  return { valid, invalid, unjudged: issues.length - valid - invalid };
}

/** Add `match` (planted) or `judge` (real, when marks are given) to a row that has a verdict. Returns the row. */
export function scoreRow(row, c, { tolerance = 3, judgements } = {}) {
  delete row.match;
  delete row.judge;
  if (row.outcome !== 'verdict' || row.error) return row;
  if (c.kind === 'planted') row.match = matchPlanted(c.expect, row.issues, { tolerance });
  else if (judgements) row.judge = judgeReal(row.issues, judgements);
  return row;
}

const ratio = (a, b) => (b > 0 ? a / b : null);
const sum = (list) => list.reduce((a, b) => a + b, 0);

const CHECKS = [
  ['minCatchRate', (t) => t.catchRate, (v, l) => v >= l],
  ['maxUnexpectedPerReview', (t) => t.unexpectedPerReview, (v, l) => v <= l],
  ['minValidShare', (t) => t.validShare, (v, l) => v >= l],
  ['maxCostPerReviewUsd', (t) => t.cost.mean, (v, l) => v <= l],
  ['maxOutages', (t) => t.outages, (v, l) => v <= l],
];

/**
 * The totals of the rows. With a bar, `checks` has one line per limit: `pass` is true or false, or null with the
 * note "not decided" for a limit the bar leaves out. A value that could not be measured fails its line.
 */
export function summarize(rows, bar) {
  const planted = rows.filter((r) => r.match);
  const judged = rows.filter((r) => r.judge);
  const caught = sum(planted.map((r) => r.match.caught.length));
  const expected = caught + sum(planted.map((r) => r.match.missed.length));
  const unexpected = sum(planted.map((r) => r.match.unexpected.length));
  const valid = sum(judged.map((r) => r.judge.valid));
  const invalid = sum(judged.map((r) => r.judge.invalid));
  const costs = rows.map((r) => r.costUsd).filter((n) => typeof n === 'number').sort((a, b) => a - b);
  const mid = costs.length >> 1;
  const totals = {
    catchRate: ratio(caught, expected),
    unexpectedPerReview: ratio(unexpected, planted.length),
    validShare: ratio(valid, valid + invalid),
    cost: {
      mean: ratio(sum(costs), costs.length),
      median: costs.length ? (costs.length % 2 ? costs[mid] : (costs[mid - 1] + costs[mid]) / 2) : null,
      max: costs.length ? costs.at(-1) : null,
      total: sum(costs),
    },
    outages: rows.filter((r) => r.error || r.outcome !== 'verdict').length,
    counts: { cases: rows.length, caught, expected, unexpected, plantedReviews: planted.length, valid, judged: valid + invalid, unjudged: sum(judged.map((r) => r.judge.unjudged)) },
    checks: [],
  };
  if (bar) {
    totals.checks = CHECKS.map(([key, valueOf, holds]) => {
      const value = valueOf(totals);
      if (bar[key] === undefined) return { key, limit: null, value, pass: null, note: 'not decided' };
      if (value === null) return { key, limit: bar[key], value, pass: false, note: 'not measured' };
      return { key, limit: bar[key], value, pass: holds(value, bar[key]) };
    });
  }
  return totals;
}
