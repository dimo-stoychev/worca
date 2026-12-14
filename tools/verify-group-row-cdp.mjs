#!/usr/bin/env node
// tools/verify-group-row-cdp.mjs — headless-Chrome proof of the Runs list's group row: its status ring, the chain mark,
// its line and its runs on one connector, as the app serves them (/style.css), on the mock engine. Every state of
// test/fixtures/group-row-states.mjs (built through the real groupRow) is handed to the page as JSON and drawn with
// renderRunsList in a list column at 1440, 1136 and 390px, light and dark, and shot. Asserts: title and second line are
// one line each; the row is set as any top-level row (title 13px / 500, second line 12px, its lead words the line's own
// weight and colour); the status mark is 16px (the ring, or the "?" / "!") on the title line's centre (±0.5px), a 13px
// chain mark right after it (6px) leads the title, the ⌄ and ⋯ sit on the centre (±1); no line of runs and no bar in any
// state; the opened working row has no second line, its five runs are 28px high, each a 14px mark 30px in and 8px
// before its name, on a 1px connector 13px in whose branch ends on the mark's centre; nothing sticks out of the column.
// NOT part of `npm test`: it needs Chrome. Run: npm run verify:group-row [-- --out DIR]
// The last stdout line is `ok` (exit 0) or `FAIL <n>: <first failing check>` (exit 1).
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const CAP_MS = 20 * 60 * 1000;
const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
const THEMES = ['light', 'dark'];
const WIDTHS = [1440, 1136, 390];
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);

let chrome = null; let srv = null; let home = null; let profile = null; let failed = 0; let firstFail = null; let closing = false;
const results = { verdict: null, shots: [], checks: [] };
async function shutdown(code) {
  if (closing) return;
  closing = true;
  try { if (chrome) chrome.kill('SIGKILL'); } catch {}
  try { if (srv) { srv.closeAllConnections?.(); await new Promise((r) => srv.close(r)); } } catch {}
  for (const d of [home, profile]) { try { if (d) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} }
  if (code === 0) console.log('ok'); else console.log(`FAIL ${failed || 1}: ${firstFail || 'the proof did not finish'}`);
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) {
  process.on(sig, (e) => { if (e && e.stack) console.error(e.stack); firstFail ||= `stopped: ${e && e.message ? e.message : sig}`; shutdown(1); });
}
setTimeout(() => { firstFail ||= 'the 20-minute cap was reached'; shutdown(2); }, CAP_MS);
if (!existsSync(CHROME)) { firstFail = `no Chrome at ${CHROME} - set CHROME_BIN`; await shutdown(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, what) => {
  results.checks.push({ ok: !!ok, what });
  if (ok) log(`ok   ${what}`); else { failed += 1; firstFail ||= what; log(`FAIL ${what}`); }
};

// ---- a sandboxed HOME and WORCA_HOME, the mock engine, the server in process (never the inherited PORT).
home = await mkdtemp(path.join(tmpdir(), 'worca-grow-home-'));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = path.join(home, '.worca-cc');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
const SHOTS = arg('--out') || await mkdtemp(path.join(tmpdir(), 'worca-grow-shots-'));
await mkdir(SHOTS, { recursive: true });
const imp = (rel) => import(new URL(rel, import.meta.url).href);
const { server } = await imp('../ui/server.mjs');
const { GROUP_ROW_STATES } = await imp('../test/fixtures/group-row-states.mjs');
srv = server;
await new Promise((r, rej) => { srv.once('error', rej); srv.listen(Number(process.env.VERIFY_PORT || 0), '127.0.0.1', r); });
const base = `http://127.0.0.1:${srv.address().port}`;
await fetch(`${base}/api/onboarding`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ welcomeSeen: true }) });
// The page finds the current member by identity (`mb.model === row.model.current`, as the app's rows have it), which JSON
// drops: `cur` is the member's index, and the page links it again.
const INPUTS = Object.fromEntries(GROUP_ROW_STATES.map((s) => [s.key, { row: s.row, now: s.now,
  cur: (s.row.members || []).findIndex((mb) => mb.model === s.row.model.current) }]));

// ---- chrome + cdp
profile = await mkdtemp(path.join(tmpdir(), 'worca-grow-profile-'));
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--window-size=1500,1000', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', 'about:blank'],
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
async function setTheme(theme) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)};0`);
  await sleep(150);
}
async function shoot(name, selector) {
  const box = await ev(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, width: r.width, height: r.height }; })()`);
  const { data } = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...box, scale: 1 } });
  const file = path.join(SHOTS, `${name}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  results.shots.push(file);
}

await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false });
await setTheme('light');
{
  const n = loaded.length;
  await cdp('Page.navigate', { url: `${base}/?proof=group-row#runs` });
  const end = Date.now() + 20000;
  while (loaded.length === n && Date.now() < end) await sleep(100);
  await sleep(600);
}

// ---- the overlay: a host per width over the app, with /style.css applied, the modules as the server serves them. The
// head buttons (app.js paintPrCta / renderHeadButtons) are stood in by one plain button per groupHead item.

const SETUP = `(async () => {
  document.getElementById('welcome-modal')?.remove();
  const { renderRunsList } = await import('/runs-list.mjs');
  window.__gr = { renderRunsList, inputs: ${JSON.stringify(INPUTS)} };
  document.getElementById('gr-proof')?.remove();
  const o = document.createElement('div');
  o.id = 'gr-proof';
  o.style.cssText = 'position:absolute;left:0;top:0;z-index:2147483647;background:var(--panel);color:var(--ink);width:1500px;min-height:1000px';
  document.body.append(o);
  document.documentElement.style.overflow = 'hidden';
  return document.fonts ? document.fonts.ready.then(() => true) : true;
})()`;
check(await ev(SETUP), 'the overlay is mounted with the list module');

// The list column: ~440px at the wide widths, the full width at 390.
const COL = { 1440: 440, 1136: 400, 390: 390 };
const mountExpr = (key, w, open) => `(() => {
  const { renderRunsList, inputs } = window.__gr;
  const o = document.getElementById('gr-proof');
  o.replaceChildren();
  const host = document.createElement('div');
  host.id = 'gr-host';
  host.className = 'runs-list';
  host.style.width = '${w}px';
  const input = inputs[${JSON.stringify(key)}];
  if (input.cur >= 0) input.row.model.current = input.row.members[input.cur].model;
  const row = { ...input.row, memberKeys: new Set(), open: ${open} };   // JSON drops the Set
  const model = { sections: [{ id: 'recent', title: 'Recent', rows: [row], count: 1 }], counts: {}, view: { show: 'all', groupBy: 'none' },
    total: 1, shown: 1, spansProjects: false, now: input.now, orphans: 0 };
  host.append(...renderRunsList(document, model));
  o.append(host);
  return true;
})()`;

const MEASURE = `(() => {
  const host = document.getElementById('gr-host');
  const hb = host.getBoundingClientRect();
  const q = (s, r = host) => r.querySelector(s);
  const box = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height, cx: (b.left + b.right) / 2, cy: (b.top + b.bottom) / 2 }; };
  const cs = (e, p) => (e ? getComputedStyle(e)[p] : null);
  const item = q('.runs-item.is-group');
  const a = q(':scope > a.runs-row', item);
  const over = [];
  for (const e of host.querySelectorAll('*')) { const b = e.getBoundingClientRect(); if (b.width > 0 && !e.closest('[hidden]') && (b.right > hb.right + 1 || b.left < hb.left - 1)) over.push(e.className || e.tagName); }
  const sub = q('.runs-row-sub', a); const title = q('.runs-row-title', a); const lead = q('.runs-row-lead', a);
  const oneLine = (e) => !e || e.getBoundingClientRect().height <= parseFloat(getComputedStyle(e).lineHeight) + 1;
  const markOf = (it) => it.querySelector(':scope > .runs-pick > .status-ring, :scope > .runs-pick > .status-dot');
  const mem = [...host.querySelectorAll('.runs-members-tree > .runs-item')];
  const members = mem.map((m, i) => { const before = getComputedStyle(m, '::before'); const after = getComputedStyle(m, '::after');
    return { h: m.querySelector(':scope > a.runs-row').getBoundingClientRect().height, item: box(m), mark: box(markOf(m)), title: box(m.querySelector('.runs-row-title')),
      branch: [before.left, before.width, before.height, before.borderLeftWidth, before.borderBottomWidth], trunk: after.content !== 'none', last: i === mem.length - 1 }; });
  return { host: hb, over, title: box(title), sub: box(sub), ring: box(markOf(item)), isRing: !!q(':scope > .runs-pick > .status-ring', item), expand: box(q('.runs-expand', item)), more: box(q(':scope > .runs-row-tail .runs-more', item)),
    mark: box(q('.runs-chain-mark', title)), markFirst: !!title && title.firstElementChild === q('.runs-chain-mark', title), markColor: cs(q('.runs-chain-mark', title), 'color'), rowPad: [cs(a, 'paddingTop'), cs(a, 'paddingBottom')],
    ink2: (() => { const d = document.createElement('div'); d.style.color = 'var(--ink-2)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })(),
    titleFont: [cs(title, 'fontSize'), cs(title, 'fontWeight')], subFont: cs(sub, 'fontSize'), subInk: [cs(sub, 'fontWeight'), cs(sub, 'color')], leadFont: [cs(lead, 'fontWeight'), cs(lead, 'color')], inkColor: (() => { const d = document.createElement('div'); d.style.color = 'var(--ink)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })(),
    titleOne: oneLine(title), subOne: oneLine(sub), hasSub: !!sub, bars: host.querySelectorAll('.runs-row-runs, .rl-runs, .runs-row-prog, .runs-stage, .run-prog').length,
    members, memCount: mem.length };
})()`;

const near = (x, y, tol) => x != null && y != null && Math.abs(x - y) <= tol;
const m = {};
for (const theme of THEMES) {
  await setTheme(theme);
  for (const w of WIDTHS) {
    for (const key of Object.keys(INPUTS)) {
      const open = key === 'open';
      await ev(mountExpr(key, COL[w], open));
      await sleep(40);
      const r = await ev(MEASURE);
      m[`${theme}/${w}/${key}`] = r;
      const tag = `${theme} ${w} ${key}`;
      check(r.over.length === 0, `${tag}: nothing sticks out of the column${r.over.length ? ` (${r.over[0]})` : ''}`);
      check(r.titleOne && r.subOne, `${tag}: the title and the second line are one line each`);
      check(r.titleFont[0] === '13px' && r.titleFont[1] === '500', `${tag}: title 13px / 500, as a single row (${r.titleFont})`);
      check(r.rowPad[0] === '8px' && r.rowPad[1] === '8px', `${tag}: the row's own 8px padding (${r.rowPad})`);
      check(!!r.mark && r.markFirst && r.mark.w === 13 && r.mark.h === 13 && r.markColor === r.ink2, `${tag}: a 13px chain mark in --ink-2 leads the title (${r.mark && r.mark.w})`);
      check(!!r.mark && near(r.mark.cy, r.title.cy, 1.5), `${tag}: the chain mark sits on the title line (${r.mark && r.mark.cy} vs ${r.title && r.title.cy})`);
      check(!!r.ring && r.ring.w === 16 && r.ring.h === 16, `${tag}: the status mark is 16px (${r.ring && r.ring.w})`);
      check(near(r.ring && r.ring.cy, r.title && r.title.cy, 0.5), `${tag}: the status mark sits on the title line's centre (${r.ring && r.ring.cy} vs ${r.title && r.title.cy})`);
      check(!!r.mark && !!r.ring && near(r.mark.l - r.ring.r, 6, 0.5), `${tag}: the chain mark comes right after the status mark (${r.mark && r.ring && r.mark.l - r.ring.r})`);
      check(near(r.expand && r.expand.cy, r.title && r.title.cy, 1) && near(r.more && r.more.cy, r.title && r.title.cy, 1), `${tag}: ⌄ and ⋯ sit on the title centre`);
      check(r.bars === 0, `${tag}: no line of runs and no bar`);
      if (open) {
        check(!r.hasSub && r.isRing, `${tag}: open and working, the row is its ring and its title alone`);
        check(r.memCount === 5 && r.members.every((x) => x.h === 28), `${tag}: five runs, 28px each (${r.members.map((x) => x.h)})`);
        check(r.members.every((x) => x.mark && x.mark.w === 14 && x.mark.h === 14 && near(x.mark.l - x.item.l, 30, 0.5)), `${tag}: a 14px mark 30px in (${r.members[0].mark && r.members[0].mark.l - r.members[0].item.l})`);
        check(r.members.every((x) => near(x.title.l - x.mark.r, 8, 0.5)), `${tag}: 8px between the mark and the name (${r.members[0].title.l - r.members[0].mark.r})`);
        check(r.members.every((x) => near(x.mark.cy, x.title.cy, 0.5)), `${tag}: each mark on its name's centre`);
        check(r.members.every((x) => x.branch.join(' ') === '13px 10px 13px 1px 1px'), `${tag}: a 1px branch 13px in, 10px wide, to each run (${r.members[0].branch})`);
        check(r.members.every((x) => near(x.mark.cy - (x.item.t + 13.5), 0, 1)), `${tag}: the branch ends on the mark's centre (${r.members[0].mark.cy - r.members[0].item.t})`);
        check(r.members.every((x) => x.trunk === !x.last), `${tag}: the trunk goes on past every run but the last`);
      } else {
        check(r.hasSub && r.subFont === '12px', `${tag}: second line 12px (${r.subFont})`);
        check(r.leadFont[0] === r.subInk[0] && r.leadFont[1] === r.subInk[1] && r.leadFont[1] !== r.inkColor, `${tag}: lead words are plain second line text (${r.leadFont})`);
      }
    }
    if (theme === 'light' || w === 1440) { for (const key of ['later-works', 'asks', 'failed', 'ready', 'in-review', 'merged', 'open']) { await ev(mountExpr(key, COL[w], key === 'open')); await shoot(`group-row-${theme}-${w}-${key}`, '#gr-host'); } }
  }
}
check(errors.length === 0, `no page exceptions${errors.length ? `: ${errors[0]}` : ''}`);

await writeFile(path.join(SHOTS, 'group-row-measure.json'), JSON.stringify({ ...results, measures: m }, null, 2));
console.log(`shots: ${SHOTS} (${results.shots.length} PNGs)`);
await shutdown(failed ? 1 : 0);
