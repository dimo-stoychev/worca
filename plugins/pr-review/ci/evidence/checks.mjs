// The generic browser checks of the Evidence job, over a CDP Session (see cdp.mjs).
// Each returns check records in the evidence format (see format.mjs). Page data is untrusted:
// everything that reaches a record is cut to plain, short text first.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MAX_SHOT_BYTES = 2 * 1024 * 1024;
const NAV_TIMEOUT_MS = 30000;
// eslint-disable-next-line no-control-regex
const CONTROL_G = /[\u0000-\u001f\u007f]/g;

const clean = (s, n = 120) => String(s ?? '').replace(CONTROL_G, ' ').slice(0, n);
const cleanName = (s) => String(s).replace(/[^A-Za-z0-9 ._:/#()-]/g, '_').slice(0, 80) || 'Check';
const cleanRoute = (s) => String(s).replace(/[^A-Za-z0-9/#?=&._-]/g, '_').slice(0, 200);
const cap = (s) => (s.length > 500 ? `${s.slice(0, 497)}...` : s);
const routeOf = (r) => (typeof r === 'string' ? { path: r } : r);

export const PERF_LIMITS = {
  requests: { rel: 0.2, abs: 3 },
  transferKb: { rel: 0.2, abs: 50 },
  fcpMs: { rel: 0.25, abs: 150 },
  loadMs: { rel: 0.25, abs: 200 },
  longTaskMs: { rel: 0.5, abs: 100 },
  longTasks: { rel: 0.5, abs: 2 },
  heapMb: { rel: 0.25, abs: 5 },
  domNodes: { rel: 0.2, abs: 100 },
};

export function comparePerf(base, head) {
  const out = [];
  for (const [metric, { rel, abs }] of Object.entries(PERF_LIMITS)) {
    const b = base?.[metric];
    const h = head?.[metric];
    if (typeof b !== 'number' || typeof h !== 'number') continue;
    if (h - b > abs && h > b * (1 + rel)) out.push({ metric, base: b, head: h });
  }
  return out;
}

async function openPage(session) {
  const { targetId } = await session.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await session.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params = {}) => session.send(method, params, sessionId);
  const on = (event, fn) => session.on(event, (params, sid) => { if (sid === sessionId) fn(params); });
  for (const d of ['Page', 'Runtime', 'Network', 'Log']) await send(`${d}.enable`);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('page evaluation failed');
    return r.result?.value;
  };
  const close = () => session.send('Target.closeTarget', { targetId }).catch(() => {});
  return { send, on, evaluate, close };
}

// Collects what the page does on the network and in the console.
function watch(page) {
  const w = { requests: new Map(), responses: [], failures: [], exceptions: [], errors: 0, warnings: 0, lastNet: Date.now(), count: 0, bytes: 0, doc: null };
  page.on('Network.requestWillBeSent', (p) => {
    w.count++;
    w.lastNet = Date.now();
    w.requests.set(p.requestId, { method: p.request?.method ?? 'GET', url: p.request?.url ?? '' });
  });
  page.on('Network.responseReceived', (p) => {
    w.lastNet = Date.now();
    const req = w.requests.get(p.requestId) ?? {};
    const r = { method: req.method ?? 'GET', url: p.response?.url ?? req.url ?? '', status: p.response?.status ?? 0, headers: p.response?.headers ?? {}, type: p.type };
    w.responses.push(r);
    if (p.type === 'Document' && !w.doc) w.doc = r;
  });
  page.on('Network.loadingFinished', (p) => { w.lastNet = Date.now(); w.bytes += p.encodedDataLength ?? 0; });
  page.on('Network.loadingFailed', (p) => {
    w.lastNet = Date.now();
    if (p.canceled) return;
    w.failures.push({ ...(w.requests.get(p.requestId) ?? {}), errorText: p.errorText });
  });
  page.on('Runtime.exceptionThrown', (p) => w.exceptions.push(p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text ?? 'error'));
  page.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') w.errors++; else if (p.type === 'warning') w.warnings++; });
  page.on('Log.entryAdded', (p) => {
    if (p.entry?.level === 'error') w.errors++;
    else if (p.entry?.level === 'warning') w.warnings++;
  });
  return w;
}

async function navigate(page, w, url, { quietMs = 1000, timeoutMs = NAV_TIMEOUT_MS } = {}) {
  let off;
  const loaded = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the page did not finish loading')), timeoutMs);
    off = page.on('Page.loadEventFired', () => { clearTimeout(t); resolve(); });
  });
  loaded.catch(() => {});
  const nav = await page.send('Page.navigate', { url });
  if (nav?.errorText) throw new Error(`navigation failed: ${clean(nav.errorText, 60)}`);
  await loaded;
  off?.();
  const until = Date.now() + timeoutMs;
  w.lastNet = Date.now();
  while (Date.now() - w.lastNet < quietMs && Date.now() < until) await sleep(Math.min(50, quietMs));
}

async function screenshot(page, name, saveShot) {
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(data ?? '', 'base64');
  if (buf.length > MAX_SHOT_BYTES) return { dropped: true };
  await saveShot?.(`${name}.png`, buf);
  return { name: `${name}.png` };
}

const urlOf = (baseUrl, path) => new URL(path, baseUrl).toString();
const pathOf = (u) => { try { return new URL(u).pathname; } catch { return clean(u, 60); } };

function allowed(allowStatus, r) {
  return (allowStatus ?? []).some((a) => {
    if (a.status !== r.status) return false;
    if (a.method && a.method.toUpperCase() !== r.method.toUpperCase()) return false;
    try { return new RegExp(a.pathPattern).test(pathOf(r.url)); } catch { return false; }
  });
}

export async function checkRoute(session, { baseUrl, route, allowStatus = [], shotName = 'route-1', index = 1, saveShot, quietMs, selector } = {}) {
  const rt = routeOf(route);
  const sel = selector ?? rt.selector ?? 'body';
  const check = { id: `route-${index}`, kind: 'functional', name: cleanName(rt.name ?? `Route ${rt.path}`), status: 'pass', route: cleanRoute(rt.path) };
  const page = await openPage(session);
  try {
    const w = watch(page);
    const problems = [];
    const warns = [];
    try {
      await navigate(page, w, urlOf(baseUrl, rt.path), { quietMs });
    } catch (e) {
      problems.push(clean(e.message));
    }
    if (!problems.length) {
      const vis = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 'missing'; const r = el.getBoundingClientRect(); const v = getComputedStyle(el).visibility; return r.width > 0 && r.height > 0 && v !== 'hidden' ? 'ok' : 'hidden'; })()`);
      if (vis !== 'ok') problems.push(`the selector is ${vis}`);
    }
    for (const e of w.exceptions) problems.push(`page error: ${clean(String(e).split('\n')[0], 80)}`);
    for (const r of w.responses) {
      if (r.status < 400 || pathOf(r.url) === '/favicon.ico') continue; // Chrome asks for it by itself
      (allowed(allowStatus, r) ? warns : problems).push(`${r.status} ${r.method} ${clean(pathOf(r.url), 60)}`);
    }
    for (const f of w.failures.filter((x) => pathOf(x.url ?? '') !== '/favicon.ico')) problems.push(`request failed: ${clean(pathOf(f.url ?? ''), 60)}`);
    let note = '';
    if (!problems.length || w.responses.length) {
      try {
        const s = await screenshot(page, shotName, saveShot);
        if (s.dropped) note = 'screenshot dropped: over 2 MB';
        else check.screenshot = s.name;
      } catch { note = 'screenshot failed'; }
    }
    if (problems.length) check.status = 'fail';
    else if (warns.length) check.status = 'warn';
    const lines = [...problems, ...warns.map((x) => `allowed: ${x}`), ...(note ? [note] : [])];
    if (lines.length) check.detail = cap(lines.join('; '));
  } finally {
    await page.close();
  }
  return check;
}

const OVERFLOW_JS = `(() => { const iw = innerWidth; let past = 0; for (const el of document.querySelectorAll('body *')) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.right > iw + 1) past++; } return { sw: document.documentElement.scrollWidth, iw, past }; })()`;
const FOCUS_JS = `(() => { const el = document.activeElement; if (!el || el === document.body) return 'none'; const cs = getComputedStyle(el); const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0; return outline || cs.boxShadow !== 'none' ? 'ring' : 'bare'; })()`;
const LABELS_JS = `(() => { let n = 0; for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')) { const t = (el.getAttribute('aria-label') || el.getAttribute('title') || (el.labels && el.labels[0] && el.labels[0].textContent) || el.textContent || (/^(button|submit|reset)$/.test(el.type) ? el.value : '') || ''); const img = el.querySelector && el.querySelector('img[alt]'); const lb = el.getAttribute('aria-labelledby'); if (!t.trim() && !(img && img.alt.trim()) && !(lb && document.getElementById(lb))) n++; } return n; })()`;
const MOTION_JS = `document.getAnimations().filter((a) => a instanceof CSSAnimation && a.playState === 'running' && a.effect && a.effect.getComputedTiming().duration > 100).length`;
const STORAGE_RE = '/token|secret|bearer|sk-ant|ghp_|github_pat_/i';
const STORAGE_JS = `(() => { const re = ${STORAGE_RE}; const keys = []; for (const s of [localStorage, sessionStorage]) for (let i = 0; i < s.length; i++) { const k = s.key(i); if (re.test(k) || re.test(String(s.getItem(k)))) keys.push(k); } for (const c of document.cookie.split(';')) { const [k, ...v] = c.split('='); if (k.trim() && (re.test(k) || re.test(v.join('=')))) keys.push(k.trim()); } return keys; })()`;

const media = (page, features) => page.send('Emulation.setEmulatedMedia', { features });

async function pressTab(page) {
  for (const type of ['keyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  }
}

export async function checkNonFunctional(session, { baseUrl, route, widths = [1280, 375], saveShot, quietMs } = {}) {
  const rt = routeOf(route);
  const r = cleanRoute(rt.path);
  const mk = (id, name, status, detail, extra = {}) => ({ id, kind: 'nonfunctional', name, status, route: r, ...(detail ? { detail: cap(detail) } : {}), ...extra });
  const out = [];
  const page = await openPage(session);
  try {
    const w = watch(page);
    await navigate(page, w, urlOf(baseUrl, rt.path), { quietMs });

    const errs = w.errors + w.exceptions.length;
    out.push(errs ? mk('nf-console', 'Console errors', 'fail', `${errs} console errors`)
      : w.warnings ? mk('nf-console', 'Console errors', 'warn', `${w.warnings} console warnings`)
        : mk('nf-console', 'Console errors', 'pass'));

    const h = Object.fromEntries(Object.entries(w.doc?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
    const missing = [];
    if (!h['content-security-policy']) missing.push('content-security-policy');
    if (!/nosniff/i.test(h['x-content-type-options'] ?? '')) missing.push('x-content-type-options');
    if (!h['x-frame-options'] && !/frame-ancestors/i.test(h['content-security-policy'] ?? '')) missing.push('x-frame-options or frame-ancestors');
    out.push(missing.length ? mk('nf-headers', 'Security headers', 'warn', `missing: ${missing.join(', ')}`) : mk('nf-headers', 'Security headers', 'pass'));

    const sorted = [...widths].sort((a, b) => a - b);
    for (const scheme of ['light', 'dark']) {
      await media(page, [{ name: 'prefers-color-scheme', value: scheme }]);
      for (const width of sorted) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
        await sleep(100);
        const o = await page.evaluate(OVERFLOW_JS);
        const id = `nf-overflow-${width}-${scheme}`;
        const name = `Overflow at ${width}px ${scheme}`;
        const extra = {};
        if (width === sorted[0]) {
          try {
            const s = await screenshot(page, id, saveShot);
            if (s.name) extra.screenshot = s.name;
          } catch { /* a missing shot is not a failed check */ }
        }
        if (o.sw > o.iw) out.push(mk(id, name, 'fail', `the page is ${o.sw}px wide in a ${o.iw}px window`, extra));
        else if (o.past) out.push(mk(id, name, 'warn', `${o.past} elements reach past the right edge`, extra));
        else out.push(mk(id, name, 'pass', '', extra));
      }
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await media(page, [{ name: 'prefers-color-scheme', value: 'light' }]);

    let bare = 0;
    for (let i = 0; i < 8; i++) {
      await pressTab(page);
      if ((await page.evaluate(FOCUS_JS)) === 'bare') bare++;
    }
    out.push(bare ? mk('nf-focus', 'Focus ring', 'fail', `${bare} focused elements show no outline or shadow`) : mk('nf-focus', 'Focus ring', 'pass'));

    const unlabeled = await page.evaluate(LABELS_JS);
    out.push(unlabeled ? mk('nf-labels', 'Accessible names', 'warn', `${unlabeled} controls have no accessible name`) : mk('nf-labels', 'Accessible names', 'pass'));

    await media(page, [{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    const moving = await page.evaluate(MOTION_JS);
    out.push(moving ? mk('nf-motion', 'Reduced motion', 'warn', `${moving} animations over 0.1 s still run`) : mk('nf-motion', 'Reduced motion', 'pass'));

    const keys = await page.evaluate(STORAGE_JS);
    out.push(keys.length ? mk('nf-storage', 'Stored secrets', 'fail', `keys that look like secrets: ${keys.map((k) => clean(k, 40)).slice(0, 10).join(', ')}`) : mk('nf-storage', 'Stored secrets', 'pass'));
  } finally {
    await page.close();
  }
  return out;
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (n) => Math.round(n * 100) / 100;

const PERF_INIT = `(() => { const e = { long: 0, count: 0, fcp: 0 }; window.__evidencePerf = e; try { new PerformanceObserver((l) => { for (const x of l.getEntries()) { e.long += x.duration; e.count++; } }).observe({ type: 'longtask', buffered: true }); new PerformanceObserver((l) => { for (const x of l.getEntries()) if (x.name === 'first-contentful-paint') e.fcp = x.startTime; }).observe({ type: 'paint', buffered: true }); } catch (_) {} })()`;
const PERF_READ = `(() => { const n = performance.getEntriesByType('navigation')[0]; const p = performance.getEntriesByType('paint').find((x) => x.name === 'first-contentful-paint'); const e = window.__evidencePerf || {}; return { loadMs: n ? n.loadEventEnd : 0, fcpMs: p ? p.startTime : e.fcp || 0, longTaskMs: e.long || 0, longTasks: e.count || 0 }; })()`;

export async function measureRoute(session, { baseUrl, route, reps = 3, quietMs } = {}) {
  const rt = routeOf(route);
  const runs = [];
  for (let i = 0; i < reps; i++) {
    const page = await openPage(session);
    try {
      const w = watch(page);
      await page.send('Performance.enable');
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PERF_INIT });
      await navigate(page, w, urlOf(baseUrl, rt.path), { quietMs });
      const t = await page.evaluate(PERF_READ);
      const { metrics = [] } = await page.send('Performance.getMetrics');
      const m = Object.fromEntries(metrics.map((x) => [x.name, x.value]));
      runs.push({
        requests: w.count,
        transferKb: round(w.bytes / 1024),
        fcpMs: round(t.fcpMs),
        loadMs: round(t.loadMs),
        longTaskMs: round(t.longTaskMs),
        longTasks: t.longTasks,
        heapMb: round((m.JSHeapUsedSize ?? 0) / 1048576),
        domNodes: m.Nodes ?? 0,
      });
    } finally {
      await page.close();
    }
  }
  return Object.fromEntries(Object.keys(PERF_LIMITS).map((k) => [k, round(median(runs.map((r) => r[k])))]));
}

// One check per route; performance warns but never fails. With `compareBaseUrl`, the base build is measured too.
export async function checkPerformance(session, { baseUrl, routes, reps = 3, compareBaseUrl, quietMs } = {}) {
  const out = [];
  for (let i = 0; i < routes.length; i++) {
    const rt = routeOf(routes[i]);
    const check = { id: `perf-${i + 1}`, kind: 'performance', name: cleanName(`Performance ${rt.path}`), status: 'pass', route: cleanRoute(rt.path) };
    try {
      const head = await measureRoute(session, { baseUrl, route: rt, reps, quietMs });
      // The page can break its own timings: a metric that is no finite number is left out, and only this check says so.
      const lost = Object.keys(head).filter((k) => !Number.isFinite(head[k]));
      check.metrics = Object.fromEntries(Object.entries(head).filter(([k]) => !lost.includes(k)));
      if (lost.length) {
        check.status = 'warn';
        check.detail = cap(`not measured: ${lost.join(', ')}`);
      } else if (compareBaseUrl) {
        const flagged = comparePerf(await measureRoute(session, { baseUrl: compareBaseUrl, route: rt, reps, quietMs }), head);
        if (flagged.length) {
          check.status = 'warn';
          check.detail = cap(`worse than base: ${flagged.map((f) => `${f.metric} ${f.base} to ${f.head}`).join(', ')}`);
        }
      }
    } catch (e) {
      check.status = 'warn';
      check.detail = cap(`not measured: ${clean(e.message, 80)}`);
    }
    out.push(check);
  }
  return out;
}
