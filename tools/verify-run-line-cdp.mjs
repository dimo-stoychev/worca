#!/usr/bin/env node
// tools/verify-run-line-cdp.mjs — headless-Chrome proof of the run page's one-line status bar (run page restyle plan 1,
// slice 4, task 4.7): ui/public/run-line.mjs and runs/run-line.css as the app serves them, on the mock engine. jsdom
// has no layout, so this is where the names' measure, the check's fold, the glide against the halo, the bubbles'
// z-order, the hover slots and the observer's target are proved. The lines are built in node from the test helper's
// fixtures (test/helpers/run-line-fixtures.mjs: the Pipeline sheet's moments, the tones, the last round, a step the ink
// passed, a step running beside the bubble, the Nested sheet's 6 steps, Promo's 11, a 60-character name) and handed to
// the page as runs; the page calls runLine, then paintRunLine with no options, in one run screen (`.rd`) per width:
// 1150, 760, 350 and 270px (the last two narrow by the screen's own width). Each state is shot per width in light and
// dark, and checked: names on at 4 and 6 steps on 1150 and off at 11; shown names 12px apart inside the zone; a done
// name's check 12px wide, a to-go name's 0; every bubble inside the zone; a waiting bubble clear of the arrow's upright;
// the zone 52 or 84px tall. Then: a host made at display: none and shown; a run screen resized 1150 → 700 → 1150; the
// glide's distance (k × W / n); a glide that never replays when its run screen is shown again (nor one painted while it
// was hidden); the still paint released two frames later with the halo running; nothing running under
// reduced motion; every dot's hover slot and the bubble's own pill under the pointer; in dark, every colour under the
// bar a neutral grey, transparent or a status base (the family discs and the round chip aside); the group and its list
// in the accessibility tree; no page exceptions.
// NOT part of `npm test`: it needs Chrome. It writes the verdict "incomplete" first and stops after 30 minutes. The
// last stdout line is `ok` (exit 0) or `FAIL <n>: <first failing check>` (exit 1); the cap exits 2. PNGs and
// run-line-measure.json stay in SHOTS_DIR (a new temp folder when unset).
// Run: npm run verify:run-line (env: SHOTS_DIR, VERIFY_PORT, CHROME_BIN).
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CAP_MS = 30 * 60 * 1000;
const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
const THEMES = ['light', 'dark'];
const WIDTHS = [1150, 760, 350, 270];
const WIDE = 1150;
const RESIZED = 700;
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);

let chrome = null; let srv = null; let home = null; let profile = null; let failed = 0; let firstFail = null; let closing = false;
const results = { startedAt: new Date(T0).toISOString(), verdict: null, shots: [], measures: [], checks: [] };
let logFile = null;
const writeLog = (verdict) => { if (logFile) writeFileSync(logFile, JSON.stringify({ ...results, verdict }, null, 2) + '\n'); };
/** Stops Chrome and the server, removes what it made (never SHOTS_DIR), then prints the verdict as the last line. */
async function shutdown(code) {
  if (closing) return;
  closing = true;
  try { if (chrome) chrome.kill('SIGKILL'); } catch {}
  try { if (srv) { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)); } } catch {}
  // Chrome's helper processes can still be writing into the profile just after the kill: retry the removal.
  for (const d of [home, profile]) { try { if (d) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} }
  if (code === 0) console.log('ok');
  else console.log(`FAIL ${failed || 1}: ${firstFail || 'the proof did not finish'}`);
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) {
  process.on(sig, (e) => { if (e && e.stack) console.error(e.stack); firstFail ||= `stopped: ${e && e.message ? e.message : sig}`; shutdown(1); });
}
setTimeout(() => { firstFail ||= 'the 30-minute cap was reached'; log(`FAIL ${firstFail}`); writeLog('timeout'); shutdown(2); }, CAP_MS);
if (!existsSync(CHROME)) { firstFail = `no Chrome at ${CHROME} - set CHROME_BIN`; await shutdown(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => {
  results.checks.push({ ok: !!ok, what });
  if (ok) log(`ok   ${what}`);
  else { failed += 1; firstFail ||= what; log(`FAIL ${what}`); }
};

// ---- a sandboxed HOME and WORCA_HOME, the mock engine, the server in process on VERIFY_PORT (else a free port: never
// the inherited one, which is the host app's).
home = await mkdtemp(path.join(tmpdir(), 'worca-runline-home-'));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = path.join(home, '.worca-cc');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
const SHOTS = process.env.SHOTS_DIR || await mkdtemp(path.join(tmpdir(), 'worca-runline-shots-'));
await mkdir(SHOTS, { recursive: true });
logFile = path.join(SHOTS, 'run-line-measure.json');
writeLog('incomplete');
const imp = (rel) => import(new URL(rel, import.meta.url).href);
const { server } = await imp('../ui/server.mjs');
// The fixtures are node-only (/test is not served): the runs are built here and handed to the page as JSON.
const { pipeline, at, moment, chain, ledger, shipped, fixerFirst } = await imp('../test/helpers/run-line-fixtures.mjs');
srv = server;
await new Promise((r, rej) => { srv.once('error', (err) => rej(new Error(`cannot listen on VERIFY_PORT ${process.env.VERIFY_PORT}: ${err.message}`))); srv.listen(Number(process.env.VERIFY_PORT || 0), '127.0.0.1', r); });
const base = `http://127.0.0.1:${srv.address().port}`;
const post = async (url, body) => {
  const r = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`POST ${url}: HTTP ${r.status} ${await r.text()}`);
};
// The Welcome dialog is aria-modal: up, it would hide the bar from the accessibility tree.
await post('/api/onboarding', { welcomeSeen: true });

// ---- the states: [name, the canvas sheet its shots answer, runLine's input]
const act = (...ids) => ids.map((executionId) => ({ nodeId: executionId.split(':')[1], executionId }));
const NESTED = ['Plan', 'Plan Review', 'Decompose', 'Implementation', 'Review Implementation', 'Verifier'];
// Promo's labels: the default "Step N" labels would fit at 1150px.
const PROMO = ['Promo: setup', 'Promo: explore', 'Promo: voices', 'Promo: script', 'Promo: voice', 'Promo: narrate', 'Promo: capture',
  'Promo: mascot', 'Promo: scenes', 'Promo: review', 'Promo: render'];
const LONG = 'Implement the bubble longest step name, cut with an ellipsis';   // 60 characters (I8, review focus 2)
if (LONG.length !== 60) throw new Error(`the long name is ${LONG.length} characters`);
const promo = { stepper: shipped('wf_promo_video'), status: 'running', steps: ledger([{ node: 'n_setup' },
  { node: 'n_explore', status: 'start' }, { node: 'n_voices' }, { node: 'n_voice', status: 'start' }]), active: act('x:n_voice:1', 'x:n_explore:1') };
const STATES = [
  ...['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7'].map((name, i) => [name, 'pipeline', { run: moment(i + 1) }]),
  ['asking', 'variants', { run: moment(3), model: { state: 'needs-you' } }],
  ['paused', 'variants', { run: moment(3), model: { state: 'paused' } }],
  ['failed', 'variants', { run: moment(3), model: { state: 'failed' } }],
  ['stopped', 'variants', { run: moment(3), model: { state: 'stopped' } }],
  ['review', 'variants', { run: moment(7), model: { state: 'in-review' } }],
  ['merged', 'variants', { run: moment(7), model: { state: 'merged' } }],
  ['last', 'variants', { run: at(pipeline(), 'x:n_implementer:3') }],
  ['skip', 'variants', { run: at({ stepper: fixerFirst(), steps: ledger([{ node: 'n_task' }, { node: 'n_impl' }, { node: 'n_review' }]) }, 'x:n_review:1') }],
  ['also', 'variants', { run: promo }],
  ['chain6', 'sizes', { run: at({ stepper: chain(6, NESTED), steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' }, { node: 'n_s3' }]) }, 'x:n_s3:1') }],
  ['chain11', 'sizes', { run: at({ stepper: chain(11, PROMO), steps: ledger([1, 2, 3, 4, 5].map((i) => ({ node: `n_s${i}` }))) }, 'x:n_s5:1') }],
  ['long', 'sizes', { run: at({ stepper: chain(4, ['Plan', 'Plan Review', LONG, 'Review']), steps: ledger([{ node: 'n_s1' }, { node: 'n_s2' },
    { node: 'n_s3' }]) }, 'x:n_s3:1') }],
];
const INPUTS = Object.fromEntries(STATES.map(([name, , input]) => [name, input]));

// ---- chrome + cdp
profile = await mkdtemp(path.join(tmpdir(), 'worca-runline-profile-'));
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--window-size=1250,900', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', 'about:blank'],
{ stdio: ['ignore', 'pipe', 'pipe'] });
let wsUrl = null; let cdpPort = null;
const deadline = Date.now() + 60_000;
while (!wsUrl && Date.now() < deadline) {
  try {
    cdpPort ||= Number(readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]) || null;
    if (!cdpPort) { await sleep(200); continue; }
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) wsUrl = page.webSocketDebuggerUrl; else await sleep(200);
  } catch { await sleep(250); }
}
if (!wsUrl) { firstFail = 'no devtools target after 60s'; await shutdown(1); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0; const pending = new Map(); const errors = []; const loaded = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
  if (m.method === 'Page.loadEventFired') loaded.push(Date.now());
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
};
function cdp(method, params = {}, ms = 30000) {
  const id = ++msgId;
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error(`CDP TIMEOUT ${method}`)); }, ms);
    pending.set(id, { res: (v) => { clearTimeout(to); res(v); }, rej: (er) => { clearTimeout(to); rej(er); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`EVAL: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n${expr.slice(0, 400)}`);
  return r.result.value;
}
async function waitFor(expr, what, ms = 10000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return true; await sleep(100); }
  check(false, `waiting for ${what}`);
  return false;
}
/** One media call names the scheme and the motion together: each call replaces the whole feature list. */
async function setMedia(theme, motion = 'no-preference') {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme },
    { name: 'prefers-reduced-motion', value: motion }] });
  await ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)};0`);
  await sleep(150);
}
async function axNodes(selector, fetchRelatives = false) {
  const { result } = await cdp('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
  if (!result.objectId) return [];
  const { nodes } = await cdp('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives });
  return nodes;
}

await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('DOM.enable'); await cdp('Accessibility.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1250, height: 900, deviceScaleFactor: 1, mobile: false });
await setMedia('light');
{
  const n = loaded.length;
  await cdp('Page.navigate', { url: `${base}/?proof=run-line#runs` });
  const end = Date.now() + 20000;
  while (loaded.length === n && Date.now() < end) await sleep(100);
  await sleep(600);
}
await waitFor('!!document.body && !!document.querySelector("main, .app")', 'the app shell', 20000);

// ---- the overlay: one run screen per width, over the app, with /style.css applied; the modules as the server serves them.
const SETUP = `(async () => {
  document.getElementById('welcome-modal')?.remove();
  const { runLine } = await import('/src/shared/run-line.mjs');
  const { paintRunLine } = await import('/run-line.mjs');
  window.__rl = { runLine, paintRunLine, inputs: ${JSON.stringify(INPUTS)} };
  document.getElementById('rl-proof')?.remove();
  const o = document.createElement('div');
  o.id = 'rl-proof';
  o.style.cssText = 'position:absolute;left:0;top:0;z-index:2147483647;padding:16px 24px;background:var(--panel);color:var(--ink)';
  for (const w of ${JSON.stringify(WIDTHS)}) {
    const rd = document.createElement('div');
    rd.className = 'rd';
    rd.dataset.w = String(w);
    rd.style.cssText = 'width:' + w + 'px;margin:0 0 28px;padding:0';
    o.append(rd);
  }
  document.body.append(o);
  document.documentElement.style.overflow = 'hidden';
  document.body.style.overflow = 'hidden';
  return document.fonts ? document.fonts.ready.then(() => true) : true;
})()`;
check(await ev(SETUP), 'the overlay is mounted with the two modules');

/** A fresh host in each run screen (or the one of width \`only\`), painted with state \`name\`: each first paint is still. */
const PAINT = (name, only = 0, hostStyle = '') => `(() => {
  const { runLine, paintRunLine, inputs } = window.__rl;
  const line = runLine(inputs[${JSON.stringify(name)}]);
  for (const rd of document.querySelectorAll('#rl-proof > .rd')) {
    if (${only} && Number(rd.dataset.w) !== ${only}) continue;
    rd.style.width = rd.dataset.w + 'px';
    const host = document.createElement('div');
    host.className = 'rl-host';
    host.style.cssText = ${JSON.stringify(hostStyle)};
    rd.replaceChildren(host);
    paintRunLine(host, line);
  }
  return { n: line.steps.length, parked: line.parked.length, cur: line.cur, full: line.full,
    text: line.steps.map((s) => s.text) };
})()`;
/** Repaints the existing host of width \`w\` with state \`name\` (a change, not a still paint). */
const REPAINT = (name, w) => `(() => {
  const { runLine, paintRunLine, inputs } = window.__rl;
  paintRunLine(document.querySelector('#rl-proof > .rd[data-w="${w}"] > .rl-host'), runLine(inputs[${JSON.stringify(name)}]));
  return true;
})()`;
const SETTLED = `[...document.querySelectorAll('#rl-proof .rl')].every((rl) => !rl.classList.contains('is-still'))`;
/** Every host's geometry as Chrome lays it out. */
const MEASURE = `(() => [...document.querySelectorAll('#rl-proof > .rd')].map((rd) => {
  const rl = rd.querySelector('.rl');
  const box = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
  const zone = rl.querySelector('.rl-zone');
  return { w: Number(rd.dataset.w), names: rl.dataset.names, dense: rl.dataset.dense, still: rl.classList.contains('is-still'),
    zone: box(zone), zoneH: Math.round(zone.getBoundingClientRect().height),
    labels: [...rl.querySelectorAll('.rl-name')].map((nm) => ({ lb: box(nm.querySelector('.rl-lb')),
      ck: nm.querySelector('.rl-ck').getBoundingClientRect().width, cls: nm.className })),
    pills: [...rl.querySelectorAll('.rl-pill.is-cur, .rl-pill.is-park')].map((p) => ({ cls: p.className, box: box(p) })),
    arrow: { on: rl.querySelector('.rl-arrow').classList.contains('is-on'), box: box(rl.querySelector('.rl-arrow')) },
    foot: !rl.querySelector('.rl-foot').hidden };
}))()`;
/** Under the dark theme, every colour under each bar: a neutral grey, transparent, or a status base (alpha aside). Chrome
 *  reads a token as rgb()/rgba() and every color-mix() as color(srgb r g b / a), with 0-1 floats: both are parsed. */
const COLOURS = `(() => {
  const BASES = [[239, 166, 60], [230, 150, 42], [138, 150, 163], [231, 106, 90], [91, 174, 91], [140, 127, 214]];
  const parse = (v) => {
    const out = [];
    for (const m of v.matchAll(/rgba?\\(([^)]*)\\)/g)) out.push(m[1].split(/[\\s,\\/]+/).filter(Boolean).map(Number));
    for (const m of v.matchAll(/color\\(srgb ([^)]*)\\)/g)) {
      const p = m[1].split(/[\\s\\/]+/).filter(Boolean).map(Number);
      out.push([p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1]);
    }
    return out;
  };
  const bad = [];
  let read = 0;
  for (const rl of document.querySelectorAll('#rl-proof .rl')) {
    for (const el of [rl, ...rl.querySelectorAll('*')]) {
      if (el.closest('.rl-ava, .rl-rc')) continue;
      const cs = getComputedStyle(el);
      for (const prop of cs) {
        if (prop.startsWith('--')) continue;
        const v = cs.getPropertyValue(prop);
        if (!/rgb|color\\(/.test(v)) continue;
        for (const [r, g, b, a = 1] of parse(v)) {
          read += 1;
          if (a === 0) continue;
          const grey = Math.max(r, g, b) - Math.min(r, g, b) <= 2;
          const status = BASES.some(([R, G, B]) => Math.abs(R - r) <= 2 && Math.abs(G - g) <= 2 && Math.abs(B - b) <= 2);
          if (!grey && !status) bad.push((el.getAttribute('class') || el.tagName) + ' ' + prop + ': ' + v);
        }
      }
    }
  }
  return { read, bad: bad.slice(0, 12) };
})()`;
async function shot(sheet, name, w, theme) {
  const r = await ev(`(() => { const b = document.querySelector('#rl-proof > .rd[data-w="${w}"]').getBoundingClientRect();
    return [b.left, b.top, b.width, b.height]; })()`);
  const pad = 12;
  const clip = { x: Math.max(0, r[0] - pad), y: Math.max(0, r[1] - pad), width: r[2] + 2 * pad, height: r[3] + 2 * pad, scale: 1 };
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', clip });
  const file = `${sheet}-${name}-${w}-${theme}.png`;   // pipeline-m3-1150-light.png, variants-paused-…, sizes-long-…
  await writeFile(path.join(SHOTS, file), Buffer.from(data, 'base64'));
  results.shots.push(file);
}
/** C13.4 and the rest of what a host must show, as Chrome lays it out. */
function checkHost(state, theme, info, m) {
  const where = `${state} ${theme} ${m.w}px`;
  const inZone = (b, z) => b[0] >= z[0] - 0.5 && b[2] <= z[2] + 0.5;
  const zoneH = m.names === '1' || info.parked ? 84 : 52;
  check(m.zoneH === zoneH, `${where}: the zone is ${zoneH}px tall (${m.zoneH})`);
  check(!m.still, `${where}: the still paint was released`);
  check(m.foot === (m.names === '0'), `${where}: the footer shows only while the names are off (names ${m.names})`);
  if (m.names === '1') {
    const lbs = m.labels.map((l) => l.lb);
    const gaps = lbs.slice(1).map((b, i) => b[0] - lbs[i][2]);
    check(gaps.every((g) => g >= 12), `${where}: no two names within 12px (${gaps.map((g) => g.toFixed(1)).join(', ')})`);
    check(lbs.every((b) => inZone(b, m.zone)), `${where}: every name inside the zone`);
  }
  const cks = m.labels.map((l) => [/\bis-done\b/.test(l.cls), l.ck]);
  check(cks.every(([done, w]) => (done ? Math.abs(w - 12) <= 0.5 : w <= 0.5)),
    `${where}: a done name's check is 12px, a to-go name's 0 (${cks.map(([d, w]) => `${d ? 'done' : 'to go'} ${w}`).join(', ')})`);
  check(m.pills.every((p) => inZone(p.box, m.zone) && p.box[1] >= m.zone[1] - 0.5 && p.box[3] <= m.zone[3] + 0.5),
    `${where}: every bubble inside the zone (${m.pills.map((p) => `${p.cls} ${p.box.map(Math.round).join(',')}`).join(' | ')} in ${m.zone.map(Math.round).join(',')})`);
  if (state === 'm5') {
    const up = [m.arrow.box[0], m.arrow.box[0] + 1.5];
    const parked = m.pills.filter((p) => /is-park/.test(p.cls));
    check(m.arrow.on && parked.length === 1 && parked.every((p) => p.box[0] >= up[1] - 0.05 || p.box[2] <= up[0] + 0.05),
      `${where}: the waiting bubble leaves the arrow's upright clear (upright ${up.map((x) => x.toFixed(1)).join('-')}, bubble ${parked.map((p) => p.box.map(Math.round).join(',')).join(' ')})`);
  }
}

// ---- every state, every width, both themes
for (const theme of THEMES) {
  await setMedia(theme);
  for (const [state, sheet] of STATES) {
    const info = await ev(PAINT(state));
    await sleep(250);
    await waitFor(SETTLED, `${state} ${theme}: the still paints released`, 5000);
    await sleep(100);
    const ms = await ev(MEASURE);
    for (const m of ms) {
      results.measures.push({ state, theme, ...m });
      checkHost(state, theme, info, m);
      await shot(sheet, state, m.w, theme);
    }
    const wide = ms.find((m) => m.w === WIDE);
    if (state === 'm3' || state === 'chain6') check(wide.names === '1', `${state} ${theme}: names on at ${info.n} steps on ${WIDE}px`);
    if (state === 'chain11') check(wide.names === '0', `chain11 ${theme}: names off at 11 steps on ${WIDE}px`);
    for (const m of ms.filter((x) => x.w < 760)) check(m.names === '0', `${state} ${theme} ${m.w}px: a narrow run screen shows no names`);
    if (theme === 'dark') {
      const c = await ev(COLOURS);
      check(c.read > 0 && c.bad.length === 0, `${state} dark: every colour under the bar is a neutral grey, transparent or a status base (${c.read} read; ${c.bad.join(' | ')})`);
    }
  }
}
await setMedia('light');

// ---- a host made at display: none, then shown at 1150: names, not overlapping.
await ev(PAINT('m3', WIDE, 'display:none'));
await sleep(300);
await ev(`(() => { document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] > .rl-host').style.display = ''; return true; })()`);
await sleep(400);
{
  const m = (await ev(MEASURE)).find((x) => x.w === WIDE);
  const lbs = m.labels.map((l) => l.lb);
  results.measures.push({ state: 'shown-after-display-none', theme: 'light', ...m });
  check(m.names === '1' && lbs.slice(1).every((b, i) => b[0] - lbs[i][2] >= 12),
    `a host made at display: none, shown at ${WIDE}px: names on, none overlapping (${m.names})`);
}

// ---- the run screen resized 1150 → 700 → 1150: the zone ends at the height it started with.
await ev(PAINT('m3', WIDE));
await sleep(500);
{
  const height = async () => (await ev(MEASURE)).find((x) => x.w === WIDE).zoneH;
  const start = await height();
  await ev(`(() => { document.querySelector('#rl-proof > .rd[data-w="${WIDE}"]').style.width = '${RESIZED}px'; return true; })()`);
  await sleep(700);
  const mid = await height();
  await ev(`(() => { document.querySelector('#rl-proof > .rd[data-w="${WIDE}"]').style.width = '${WIDE}px'; return true; })()`);
  await sleep(700);
  const end = await height();
  results.measures.push({ state: 'resize', heights: [start, mid, end] });
  check(start === 84 && mid === 52 && end === start, `the run screen ${WIDE} → ${RESIZED} → ${WIDE}px: zone ${start} → ${mid} → ${end}px`);
}

// ---- the glide (running): paused at its start, the new bubble stands k × W / n left of its resting place.
for (const [from, to, k] of [['m1', 'm2', 1], ['m1', 'm3', 2]]) {
  await ev(PAINT(from, WIDE));
  await sleep(300);
  await waitFor(SETTLED, `${from}: the still paint released`, 5000);
  const g = await ev(`(() => {
    const { runLine, paintRunLine, inputs } = window.__rl;
    const host = document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] > .rl-host');
    paintRunLine(host, runLine(inputs[${JSON.stringify(to)}]));
    const pill = host.querySelector('.rl-pill.is-cur');
    getComputedStyle(pill).transform;
    const glide = pill.getAnimations().find((a) => a.animationName === 'rl-in-l');
    if (!glide) return { found: false, names: pill.getAnimations().map((a) => a.animationName), cls: pill.className };
    glide.pause();
    glide.currentTime = 0;
    const start = pill.getBoundingClientRect().left;
    glide.cancel();
    const rest = pill.getBoundingClientRect().left;
    const W = host.querySelector('.rl-zone').getBoundingClientRect().width;
    const n = host.querySelectorAll('.rl-pill').length;
    const halo = pill.getAnimations().some((a) => a.animationName === 'rl-halo');
    return { found: true, start, rest, W, n, halo, cls: pill.className };
  })()`);
  results.measures.push({ state: `glide-${from}-${to}`, ...g });
  check(g.found && Math.abs(g.rest - g.start - (k * g.W) / g.n) <= 1,
    `the glide ${from} → ${to}: rl-in-l starts ${k} × W / n left of the resting place (${JSON.stringify(g)})`);
}

// ---- a glide never replays: a CSS animation starts over when its run screen is shown again, so the glide's classes go
// once it has run, and a glide painted while the screen was hidden lands still when it shows.
const GLIDING = `(() => { const rl = document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] .rl');
  return { cls: [...rl.querySelectorAll('.rl-pill')].map((p) => p.className).filter((c) => /\\b(in|out)-[lr]\\b/.test(c)),
    anims: rl.getAnimations({ subtree: true }).map((a) => a.animationName).filter((a) => /^rl-(in|out|fade)-/.test(a)) }; })()`;
const SHOW = (on) => `(() => { document.querySelector('#rl-proof > .rd[data-w="${WIDE}"]').style.display = ${on ? "''" : "'none'"}; return true; })()`;
await ev(PAINT('m1', WIDE));
await sleep(300);
await waitFor(SETTLED, 'm1: the still paint released', 5000);
{
  await ev(REPAINT('m2', WIDE));
  await sleep(1200);
  const ran = await ev(GLIDING);
  await ev(SHOW(false));
  await sleep(300);
  await ev(SHOW(true));
  await sleep(60);
  const shown = await ev(GLIDING);
  results.measures.push({ state: 'glide-then-shown', ran, shown });
  check(!ran.cls.length && !ran.anims.length && !shown.cls.length && !shown.anims.length,
    `a glide never replays: its classes gone once it ran, nothing glides when its run screen shows again (${JSON.stringify({ ran, shown })})`);
  await ev(SHOW(false));
  await sleep(300);
  await ev(REPAINT('m3', WIDE));
  await sleep(300);
  await ev(SHOW(true));
  await sleep(60);
  const hidden = await ev(GLIDING);
  results.measures.push({ state: 'glide-while-hidden', hidden });
  check(!hidden.cls.length && !hidden.anims.length, `a glide painted while its run screen was hidden never plays on show (${JSON.stringify(hidden)})`);
}

// ---- the still paint, released two frames later: the running bubble's halo runs.
await ev(PAINT('m1', WIDE));
{
  const still = await ev(`document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] .rl').classList.contains('is-still')`);
  await waitFor(SETTLED, 'm1: the still paint released', 5000);
  const halo = await ev(`(() => { const p = document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] .rl-pill.is-cur');
    return p.getAnimations().filter((a) => a.animationName === 'rl-halo').map((a) => a.playState); })()`);
  check(still && halo.includes('running'), `a still paint: is-still first, then gone and the halo running (${still}, ${JSON.stringify(halo)})`);
}

// ---- the hover slots: every dot's centre is its step's slot, with its title; the bubbles' centres their own pills.
for (const state of ['m3', 'm5', 'also']) {
  const info = await ev(PAINT(state));
  await sleep(300);
  await waitFor(SETTLED, `${state}: the still paints released`, 5000);
  const hits = await ev(`(() => [...document.querySelectorAll('#rl-proof > .rd')].map((rd) => {
    const rl = rd.querySelector('.rl');
    const centre = (e) => { const b = e.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
    const slots = [...rl.querySelectorAll('.rl-hit')];
    const dots = [...rl.querySelectorAll('.rl-dot')].map((d, i) => {
      const at = document.elementFromPoint(...centre(d));
      const slot = at && at.closest('.rl-hit');
      return slot === slots[i] ? slot.title : 'missed: ' + (at ? at.className || at.tagName : 'nothing');
    });
    const bubbles = [...rl.querySelectorAll('.rl-pill.is-cur, .rl-pill.is-park')].map((p) => {
      const at = document.elementFromPoint(...centre(p));
      return !!at && at.closest('.rl-pill') === p;
    });
    return { w: Number(rd.dataset.w), dots, bubbles };
  }))()`);
  for (const h of hits) {
    check(JSON.stringify(h.dots) === JSON.stringify(info.text), `${state} ${h.w}px: every dot's centre is its step's hover slot (${h.dots.join(' | ')})`);
    check(h.bubbles.length > 0 && h.bubbles.every(Boolean), `${state} ${h.w}px: each bubble's centre is its own pill (${h.bubbles.join(', ')})`);
  }
}

// ---- the accessibility tree: the group by its name, the list with one item per step.
{
  await ev(PAINT('m3', WIDE));
  await sleep(300);
  const group = (await axNodes(`#rl-proof > .rd[data-w="${WIDE}"] .rl`))[0];
  const list = await axNodes(`#rl-proof > .rd[data-w="${WIDE}"] ol.rl-steps`, true);
  const items = list.filter((x) => x.role?.value === 'listitem').length;
  results.measures.push({ state: 'ax', group: { role: group?.role?.value, name: group?.name?.value }, items });
  check(group?.role?.value === 'group' && group?.name?.value === 'Run progress' && items === 4,
    `the accessibility tree: a group "Run progress" and a list of 4 items (${group?.role?.value} "${group?.name?.value}", ${items})`);
}

// ---- reduced motion: nothing under the bar runs, a glide included.
await setMedia('light', 'reduce');
await ev(PAINT('m1', WIDE));
await sleep(300);
await waitFor(SETTLED, 'm1 reduced: the still paint released', 5000);
await ev(REPAINT('m2', WIDE));
await sleep(100);
{
  const running = await ev(`[...document.querySelector('#rl-proof > .rd[data-w="${WIDE}"] .rl').getAnimations({ subtree: true })]
    .filter((a) => a.playState === 'running').map((a) => a.animationName || a.transitionProperty)`);
  check(running.length === 0, `prefers-reduced-motion: nothing under the bar runs (${JSON.stringify(running)})`);
}
await setMedia('light');

check(errors.length === 0, `no page exceptions (${errors.slice(0, 3).join(' | ')})`);
writeLog(failed ? 'fail' : 'pass');
log(`${failed ? `FAIL ${failed}` : 'PASS'} · ${results.shots.length} shots in ${SHOTS}`);
await shutdown(failed ? 1 : 0);
