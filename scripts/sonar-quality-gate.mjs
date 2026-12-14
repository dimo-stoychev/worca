// scripts/sonar-quality-gate.mjs — the `sonarQualityGate` card: a SonarQube / SonarCloud quality
// gate check that calls the Web API directly, with no MCP server and no model call. Two GETs:
//   1. api/qualitygates/project_status  → the gate status and each condition
//   2. api/issues/search (paged)        → only when the gate is not OK: the open issues behind it
// It blocks (routes `report` on fail) when the gate is ERROR, and passes on OK or WARN.
//
// Credentials come from worca's environment under the names SonarSource's own MCP server reads,
// so a machine already set up for that server needs nothing new:
//   SONARQUBE_TOKEN  a user token (required)
//   SONARQUBE_URL    the server, e.g. https://sonar.example.com (blank = https://sonarcloud.io)
//   SONARQUBE_ORG    the SonarCloud organization (SonarCloud only; optional for issues search)
// The token is sent as a Bearer header and never leaves the server's origin: redirects are refused.

const DEFAULT_URL = 'https://sonarcloud.io';
const PAGE_SIZE = 100;
const SEARCH_CAP = 10000; // api/issues/search answers at most p*ps <= 10 000
const TIMEOUT_MS = 30000;

/** The base URL: params.url, else SONARQUBE_URL, else SonarCloud. http(s) only, no trailing slash. */
export function baseUrl(params, env) {
  const raw = (typeof params.url === 'string' && params.url.trim()) || (env.SONARQUBE_URL || '').trim() || DEFAULT_URL;
  const u = new URL(raw);
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`the SonarQube URL must be http(s): ${raw}`);
  return u.href.replace(/\/+$/, '');
}

/** The branch / pull request selector both endpoints take; a PR wins over a branch. */
export function scope(params) {
  const pr = typeof params.pullRequest === 'string' ? params.pullRequest.trim() : String(params.pullRequest ?? '').trim();
  const branch = typeof params.branch === 'string' ? params.branch.trim() : '';
  if (pr) return { pullRequest: pr };
  if (branch) return { branch };
  return {};
}

async function getJson(base, path, query, token, fetchImpl) {
  const u = new URL(`${base}/${path}`);
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== '') u.searchParams.set(k, String(v));
  const res = await fetchImpl(u, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = (j.errors || []).map((e) => e.msg).filter(Boolean).join('; '); } catch { /* not JSON */ }
    const hint = res.status === 401 ? ' (check SONARQUBE_TOKEN)' : res.status === 404 ? ' (check the project key, branch or pull request)' : '';
    throw new Error(`${path}: HTTP ${res.status}${detail ? ` — ${detail}` : ''}${hint}`);
  }
  return res.json();
}

/** Open issues for the scope, paged, up to `max` (and never past the API's 10 000 window). */
export async function searchIssues({ base, token, projectKey, sel, org, newCodeOnly, max, fetchImpl }) {
  const issues = [];
  let total = 0;
  const limit = Math.min(max, SEARCH_CAP);
  for (let p = 1; issues.length < limit && (p - 1) * PAGE_SIZE < SEARCH_CAP; p++) {
    const j = await getJson(base, 'api/issues/search', {
      componentKeys: projectKey, ...sel, organization: org, resolved: 'false',
      // A pull request's issues are its new code already; the flag applies to branches.
      inNewCodePeriod: newCodeOnly && !sel.pullRequest ? 'true' : undefined,
      s: 'SEVERITY', asc: 'false', ps: PAGE_SIZE, p,
    }, token, fetchImpl);
    total = j.total ?? j.paging?.total ?? 0;
    const page = Array.isArray(j.issues) ? j.issues : [];
    issues.push(...page);
    if (page.length < PAGE_SIZE || issues.length >= total) break;
  }
  return { issues: issues.slice(0, limit), total };
}

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const condText = (c) => `${cell(c.metricKey)} ${cell(c.comparator)} ${cell(c.errorThreshold)} (actual ${cell(c.actualValue)})`;

/** The markdown report: the gate, its conditions, and the issues behind a failing gate. */
export function renderReport({ projectKey, sel, gate, issues, total, base }) {
  const where = sel.pullRequest ? `pull request ${sel.pullRequest}` : sel.branch ? `branch ${sel.branch}` : 'the main branch';
  const lines = [`# SonarQube quality gate: ${gate.status}`, '', `Project \`${projectKey}\`, ${where}, on ${base}.`, ''];
  const conds = gate.conditions || [];
  if (conds.length) {
    lines.push('| Condition | Status |', '|---|---|');
    for (const c of conds) lines.push(`| ${condText(c)} | ${cell(c.status)} |`);
    lines.push('');
  }
  if (issues) {
    lines.push(`## Open issues (${issues.length}${total > issues.length ? ` of ${total}` : ''})`, '');
    if (!issues.length) lines.push('None found.');
    for (const i of issues) {
      const file = String(i.component || '').split(':').slice(1).join(':') || i.component || '';
      lines.push(`- **${cell(i.severity || i.impacts?.[0]?.severity || '?')}** ${cell(i.message)} — \`${cell(file)}${i.line ? `:${i.line}` : ''}\` (${cell(i.rule)})`);
    }
  }
  return `${lines.join('\n')}\n`;
}

export default async function ({ params, log, fetchImpl = globalThis.fetch, env = process.env }) {
  const token = (env.SONARQUBE_TOKEN || '').trim();
  if (!token) throw new Error('SONARQUBE_TOKEN is not set in worca\'s environment');
  const projectKey = typeof params.projectKey === 'string' ? params.projectKey.trim() : '';
  if (!projectKey) throw new Error('the projectKey param is required');
  const base = baseUrl(params, env);
  const sel = scope(params);
  const org = (env.SONARQUBE_ORG || '').trim() || undefined;
  const max = Number.isFinite(params.maxIssues) && params.maxIssues >= 0 ? Math.floor(params.maxIssues) : 50;

  const { projectStatus: gate } = await getJson(base, 'api/qualitygates/project_status', { projectKey, ...sel }, token, fetchImpl);
  if (!gate?.status) throw new Error('api/qualitygates/project_status: no status in the answer');
  log?.('info', `quality gate ${gate.status} for ${projectKey}`);

  let found = null;
  if (gate.status !== 'OK' && max > 0) {
    found = await searchIssues({ base, token, projectKey, sel, org, newCodeOnly: params.newCodeOnly !== false, max, fetchImpl });
  }
  const report = renderReport({ projectKey, sel, gate, issues: found?.issues ?? null, total: found?.total ?? 0, base });

  // A failing condition is a major finding (blocks); a warning is minor (passes). NONE means the
  // project has no gate or no analysis yet: pass, and say so.
  const failed = (gate.conditions || []).filter((c) => c.status === 'ERROR');
  const warned = (gate.conditions || []).filter((c) => c.status === 'WARN');
  const issues = [
    ...failed.map((c) => ({ severity: 'major', title: `Quality gate condition failed: ${c.metricKey}`, detail: condText(c) })),
    ...warned.map((c) => ({ severity: 'minor', title: `Quality gate warning: ${c.metricKey}`, detail: condText(c) })),
  ];
  if (gate.status === 'ERROR' && !failed.length) issues.push({ severity: 'major', title: 'Quality gate failed', detail: 'The gate is ERROR.' });
  const summary = gate.status === 'ERROR'
    ? `gate failed: ${failed.length || 1} condition(s)${found ? `, ${found.total} open issue(s)` : ''}`
    : `gate ${gate.status}`;
  return { outputs: { report: { value: report } }, verdict: { issues, summary }, summary };
}
