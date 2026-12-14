// test/sonar-quality-gate-script.test.mjs — the sonarQualityGate card for real: the runner spawns the
// program, which calls a local stand-in for the SonarQube Web API (no MCP server, no model call).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runScriptExecution } from '../src/core/graph/script-runner.mjs';
import { loadScriptRegistry } from '../src/core/script-registry.mjs';
import { baseUrl, scope, searchIssues } from '../scripts/sonar-quality-gate.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const META = loadScriptRegistry({ userScriptsDir: null }).sonarQualityGate;
const TOKEN = 'squ_test_token';
const calls = [];
let gate = 'ERROR';
let server;
let url;

const ISSUES = Array.from({ length: 130 }, (_, i) => ({
  key: `i${i}`, rule: 'js:S1481', severity: i % 2 ? 'MAJOR' : 'CRITICAL', message: `Unused variable ${i}`,
  component: 'acme:src/app.js', line: i + 1,
}));

before(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    calls.push({ path: u.pathname, q: Object.fromEntries(u.searchParams), auth: req.headers.authorization });
    const send = (code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { errors: [{ msg: 'Not authorized' }] });
    if (u.pathname === '/api/qualitygates/project_status') {
      if (u.searchParams.get('projectKey') !== 'acme') return send(404, { errors: [{ msg: 'Project not found' }] });
      const conditions = gate === 'ERROR'
        ? [{ status: 'ERROR', metricKey: 'new_coverage', comparator: 'LT', errorThreshold: '80', actualValue: '41.2' },
           { status: 'OK', metricKey: 'new_duplicated_lines_density', comparator: 'GT', errorThreshold: '3', actualValue: '0.0' }]
        : [{ status: 'OK', metricKey: 'new_coverage', comparator: 'LT', errorThreshold: '80', actualValue: '91.0' }];
      return send(200, { projectStatus: { status: gate, conditions } });
    }
    if (u.pathname === '/api/issues/search') {
      const p = Number(u.searchParams.get('p')); const ps = Number(u.searchParams.get('ps'));
      return send(200, { total: ISSUES.length, paging: { pageIndex: p, pageSize: ps, total: ISSUES.length }, issues: ISSUES.slice((p - 1) * ps, p * ps) });
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

function ctxFor(pdir, params) {
  return {
    node: { id: 'n_sonar', kind: 'script', key: 'sonarQualityGate' }, ordinal: 1,
    ports: { inputs: META.inputs, outputs: META.outputs }, bindings: {},
    outputs: { report: { path: join(pdir, 'sonar-quality-gate-cycle1.md') } },
    verdict: { path: join(pdir, 'sonar-quality-gate-cycle1.json') },
    pipelineDir: pdir, projectDir: pdir,
    script: { meta: META, runtime: META.runtime, file: META.scriptPath, params: { url, ...params }, timeoutMs: 60000 },
    claudeOpts: {}, onEvent: () => {},
  };
}

async function run(params) {
  const pdir = tmpDir('worca-sonar-');
  const prev = process.env.SONARQUBE_TOKEN;
  process.env.SONARQUBE_TOKEN = TOKEN;
  try {
    const res = await runScriptExecution(ctxFor(pdir, params));
    return { res, report: await readFile(join(pdir, 'sonar-quality-gate-cycle1.md'), 'utf8') };
  } finally {
    if (prev === undefined) delete process.env.SONARQUBE_TOKEN; else process.env.SONARQUBE_TOKEN = prev;
    await rm(pdir, { recursive: true, force: true });
  }
}

test('the card is registered with its ports and a mock', () => {
  assert.ok(META, 'sonarQualityGate is in the built-in registry');
  assert.deepEqual(META.outputs.map((o) => o.id), ['report', 'pass']);
  assert.ok(META.mock, 'mock mode never calls a server');
});

test('a failing gate blocks, lists the failed condition and pages the open issues', async () => {
  gate = 'ERROR'; calls.length = 0;
  const { res, report } = await run({ projectKey: 'acme', pullRequest: '42', maxIssues: 120 });
  assert.equal(res.verdict.issues.filter((i) => i.severity === 'major').length, 1, JSON.stringify(res.verdict));
  assert.match(report, /quality gate: ERROR/);
  assert.match(report, /new_coverage LT 80 \(actual 41\.2\)/);
  assert.match(report, /Open issues \(120 of 130\)/);
  assert.deepEqual(calls.map((c) => c.path), ['/api/qualitygates/project_status', '/api/issues/search', '/api/issues/search']);
  assert.ok(calls.every((c) => c.auth === `Bearer ${TOKEN}`));
  assert.equal(calls[0].q.pullRequest, '42');
  assert.equal(calls[1].q.inNewCodePeriod, undefined, 'a PR is new code already');
});

test('a passing gate is clean and makes one call', async () => {
  gate = 'OK'; calls.length = 0;
  const { res, report } = await run({ projectKey: 'acme', branch: 'main' });
  assert.deepEqual(res.verdict.issues, []);
  assert.match(report, /quality gate: OK/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].q.branch, 'main');
});

test('an unknown project fails the card with the API\'s own message', async () => {
  await assert.rejects(run({ projectKey: 'nope' }), /HTTP 404 — Project not found/);
});

test('helpers: URL, scope, and the 10 000 search window', async () => {
  assert.equal(baseUrl({}, {}), 'https://sonarcloud.io');
  assert.equal(baseUrl({}, { SONARQUBE_URL: 'https://sonar.acme.dev/' }), 'https://sonar.acme.dev');
  assert.throws(() => baseUrl({ url: 'file:///etc' }, {}), /http\(s\)/);
  assert.deepEqual(scope({ branch: 'b', pullRequest: '7' }), { pullRequest: '7' });
  let pages = 0;
  const fetchImpl = async () => { pages++; return new Response(JSON.stringify({ total: 50000, issues: Array(100).fill({}) })); };
  const { issues } = await searchIssues({ base: 'https://x', token: 't', projectKey: 'k', sel: {}, newCodeOnly: true, max: 1e9, fetchImpl });
  assert.equal(issues.length, 10000);
  assert.equal(pages, 100);
});
