import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromeArgs, chromeCandidates, connect, findChrome } from '../plugins/pr-review/ci/evidence/cdp.mjs';
import { checkNonFunctional, checkPerformance, checkRoute, comparePerf } from '../plugins/pr-review/ci/evidence/checks.mjs';
import { parseEvidenceText } from '../plugins/pr-review/ci/evidence/format.mjs';

// A fake Session: `script` maps a CDP method to a function (params, emit) returning the result.
function fakeSession(script = {}) {
  const listeners = new Map();
  const calls = [];
  const emit = (event, params) => setTimeout(() => { for (const fn of listeners.get(event) ?? []) fn(params, 'S'); }, 0);
  return {
    calls,
    async send(method, params = {}) {
      calls.push({ method, params });
      if (method === 'Target.createTarget') return { targetId: 'T' };
      if (method === 'Target.attachToTarget') return { sessionId: 'S' };
      if (method === 'Page.captureScreenshot') return { data: Buffer.from('png').toString('base64') };
      const fn = script[method];
      return fn ? (await fn(params, emit)) ?? {} : {};
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    close() {},
  };
}

// Page.navigate answers with these responses, then the load event.
function navigateWith(responses, extra = () => {}) {
  return (params, emit) => {
    responses.forEach((r, i) => {
      emit('Network.requestWillBeSent', { requestId: `r${i}`, request: { method: r.method ?? 'GET', url: r.url ?? params.url } });
      emit('Network.responseReceived', { requestId: `r${i}`, type: r.type ?? 'Other', response: { url: r.url ?? params.url, status: r.status, headers: r.headers ?? {} } });
      emit('Network.loadingFinished', { requestId: `r${i}`, encodedDataLength: 1024 });
    });
    extra(emit);
    emit('Page.loadEventFired', {});
    return {};
  };
}

const visible = (v = 'ok') => ({ 'Runtime.evaluate': () => ({ result: { value: v } }) });
const withEvaluate = (map) => ({
  'Runtime.evaluate': ({ expression }) => {
    for (const [needle, value] of map) if (expression.includes(needle)) return { result: { value } };
    return { result: { value: 'ok' } };
  },
});

const validEvidence = (checks) => JSON.stringify({
  version: 1, status: checks.some((c) => c.status === 'fail') ? 'failed' : 'passed', reason: null,
  head: 'a'.repeat(40), base: 'main', checks, screenshots: [],
});

test('cdp: finds Chrome on Linux first and adds no-sandbox for root', () => {
  const list = chromeCandidates({ CHROME_BIN: '/opt/c' }, 'linux');
  assert.deepEqual(list, ['/opt/c', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium']);
  const mac = chromeCandidates({}, 'darwin');
  assert.equal(mac.at(-1), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.equal(mac[0], '/usr/bin/google-chrome');
  assert.equal(findChrome({}, (p) => p === '/usr/bin/chromium', 'linux'), '/usr/bin/chromium');
  assert.equal(findChrome({}, () => false, 'linux'), null);
  const root = chromeArgs({ userDataDir: '/d', uid: 0, env: {} });
  assert.ok(root.includes('--no-sandbox') && root.includes('--disable-dev-shm-usage'));
  assert.ok(root.includes('--headless=new') && root.includes('--remote-debugging-port=0') && root.includes('--user-data-dir=/d'));
  assert.ok(!chromeArgs({ userDataDir: '/d', uid: 1000, env: {} }).includes('--no-sandbox'));
  assert.ok(chromeArgs({ userDataDir: '/d', uid: 1000, env: { CHROME_NO_SANDBOX: '1' } }).includes('--no-sandbox'));
});

test('cdp: a send with no answer times out', async () => {
  class FakeWebSocket {
    constructor() { this.l = {}; setTimeout(() => this.l.open?.[0](), 0); }
    addEventListener(t, fn) { (this.l[t] ??= []).push(fn); }
    send() {}
    close() {}
  }
  const s = await connect('ws://x', { WebSocketImpl: FakeWebSocket, sendTimeoutMs: 20 });
  await assert.rejects(s.send('Page.navigate', {}), /CDP Page\.navigate timed out/);
});

test('checks: a route with a page error or a 500 fails; an allowed status only warns', async () => {
  const ok = fakeSession({ ...visible(), 'Page.navigate': navigateWith([{ status: 200, type: 'Document' }]) });
  const good = await checkRoute(ok, { baseUrl: 'http://127.0.0.1:1/', route: '/', quietMs: 10 });
  assert.equal(good.status, 'pass');
  assert.equal(good.id, 'route-1');
  assert.equal(good.screenshot, 'route-1.png');

  const err = fakeSession({
    ...visible(),
    'Page.navigate': navigateWith([{ status: 200 }], (emit) => emit('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: boom\n at x' } } })),
  });
  const bad = await checkRoute(err, { baseUrl: 'http://127.0.0.1:1/', route: '/', index: 2, quietMs: 10 });
  assert.equal(bad.status, 'fail');
  assert.match(bad.detail, /page error: Error: boom/);

  const five = fakeSession({ ...visible(), 'Page.navigate': navigateWith([{ status: 200 }, { status: 500, url: 'http://127.0.0.1:1/api/x' }]) });
  assert.equal((await checkRoute(five, { baseUrl: 'http://127.0.0.1:1/', route: '/', quietMs: 10 })).status, 'fail');

  const allow = [{ method: 'GET', pathPattern: '^/api/x$', status: 500 }];
  const warn = await checkRoute(five, { baseUrl: 'http://127.0.0.1:1/', route: '/', index: 3, allowStatus: allow, quietMs: 10 });
  assert.equal(warn.status, 'warn');
  assert.match(warn.detail, /allowed: 500 GET \/api\/x/);

  const hidden = fakeSession({ ...visible('hidden'), 'Page.navigate': navigateWith([{ status: 200 }]) });
  assert.equal((await checkRoute(hidden, { baseUrl: 'http://127.0.0.1:1/', route: '/', quietMs: 10 })).status, 'fail');

  const parsed = parseEvidenceText(validEvidence([good, bad, warn]));
  assert.equal(parsed.ok, true, parsed.error);
});

test('checks: overflow fails, a missing focus ring fails, missing headers warn, storage reports key names only', async () => {
  const s = fakeSession({
    ...withEvaluate([
      ['scrollWidth', { sw: 900, iw: 375, past: 2 }],
      ['activeElement', 'bare'],
      ['sessionStorage', ['auth_token']],
      ['aria-label', 3],
      ['getAnimations', 0],
    ]),
    'Page.navigate': navigateWith([{ status: 200, type: 'Document', headers: { 'X-Content-Type-Options': 'nosniff' } }]),
  });
  const checks = await checkNonFunctional(s, { baseUrl: 'http://127.0.0.1:1/', route: '/', widths: [1280, 375], quietMs: 10 });
  const by = Object.fromEntries(checks.map((c) => [c.id, c]));
  assert.equal(by['nf-overflow-375-light'].status, 'fail');
  assert.equal(by['nf-overflow-375-light'].screenshot, 'nf-overflow-375-light.png');
  assert.equal(by['nf-overflow-1280-dark'].screenshot, undefined);
  assert.ok(by['nf-overflow-375-dark'] && by['nf-overflow-1280-light']);
  assert.equal(by['nf-focus'].status, 'fail');
  assert.match(by['nf-focus'].detail, /^8 focused/);
  assert.equal(by['nf-headers'].status, 'warn');
  assert.match(by['nf-headers'].detail, /content-security-policy/);
  assert.doesNotMatch(by['nf-headers'].detail, /nosniff|x-content-type/);
  assert.equal(by['nf-labels'].status, 'warn');
  assert.equal(by['nf-motion'].status, 'pass');
  assert.equal(by['nf-storage'].status, 'fail');
  assert.match(by['nf-storage'].detail, /auth_token/);
  assert.equal(by['nf-console'].status, 'pass');
  assert.ok(s.calls.filter((c) => c.method === 'Input.dispatchKeyEvent').length >= 16);
  assert.equal(parseEvidenceText(validEvidence(checks)).ok, true);
});

test('checks: performance compare flags only past both limits, and never fails', async () => {
  const base = { requests: 10, transferKb: 100, fcpMs: 500, loadMs: 800, longTaskMs: 0, longTasks: 0, heapMb: 10, domNodes: 1000 };
  assert.deepEqual(comparePerf(base, { ...base, requests: 12 }), []); // past the percentage, not the floor
  assert.deepEqual(comparePerf(base, { ...base, domNodes: 1090 }), []); // under both
  assert.deepEqual(comparePerf(base, { ...base, domNodes: 1300 }), [{ metric: 'domNodes', base: 1000, head: 1300 }]);
  assert.deepEqual(comparePerf(base, { ...base, fcpMs: 520 }), []);
  assert.deepEqual(comparePerf(base, { ...base, fcpMs: 400 }), []); // better

  const s = fakeSession({
    ...withEvaluate([['__evidencePerf', { loadMs: 120, fcpMs: 80, longTaskMs: 0, longTasks: 0 }]]),
    'Performance.getMetrics': () => ({ metrics: [{ name: 'JSHeapUsedSize', value: 2 * 1048576 }, { name: 'Nodes', value: 50 }] }),
    'Page.navigate': navigateWith([{ status: 200 }]),
  });
  const [c] = await checkPerformance(s, { baseUrl: 'http://127.0.0.1:1/', routes: ['/'], reps: 3, quietMs: 10 });
  assert.equal(c.id, 'perf-1');
  assert.equal(c.status, 'pass');
  assert.equal(c.metrics.domNodes, 50);
  assert.equal(c.metrics.requests, 1);

  const broken = fakeSession({ 'Page.navigate': () => ({ errorText: 'net::ERR_FAILED' }) });
  const [w] = await checkPerformance(broken, { baseUrl: 'http://127.0.0.1:1/', routes: ['/'], reps: 1, quietMs: 10 });
  assert.equal(w.status, 'warn');
  assert.equal(parseEvidenceText(validEvidence([c, { ...w, id: 'perf-2' }])).ok, true);
});

test('checks: a metric the page makes non-finite marks only its own check, and the evidence still validates', async () => {
  for (const bad of [{ loadMs: 'soon', fcpMs: 80, longTaskMs: 0, longTasks: 0 }, 'ok', { loadMs: 1e999, fcpMs: 80, longTaskMs: 0, longTasks: 0 }]) {
    const s = fakeSession({
      ...withEvaluate([['__evidencePerf', bad]]),
      'Performance.getMetrics': () => ({ metrics: [{ name: 'JSHeapUsedSize', value: 2 * 1048576 }, { name: 'Nodes', value: 50 }] }),
      'Page.navigate': navigateWith([{ status: 200 }]),
    });
    const [c] = await checkPerformance(s, { baseUrl: 'http://127.0.0.1:1/', routes: ['/'], reps: 1, quietMs: 10 });
    assert.equal(c.status, 'warn');
    assert.match(c.detail, /^not measured: .*loadMs/);
    assert.equal('loadMs' in c.metrics, false);
    assert.equal(c.metrics.domNodes, 50, 'the metrics that were measured stay');
    const other = { id: 'route-1', kind: 'functional', name: 'Route /', status: 'pass' };
    const parsed = parseEvidenceText(validEvidence([other, c]));
    assert.equal(parsed.ok, true, parsed.error);
  }
});
