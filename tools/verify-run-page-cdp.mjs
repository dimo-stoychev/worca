#!/usr/bin/env node
// tools/verify-run-page-cdp.mjs — headless-Chrome proof of the whole restyled run page (run page restyle 12 of 13, C14):
// one mock run of wf_default, LIVE (held on its first question, Clarify) and FINISHED (answered, done: ready to ship with
// no remote), on the full page at six run-screen widths (320, 460, 700, 760, 960, 1280px). A run opened from a chat
// opens there too (C14 of the chat flow: the Chat run panel is gone). Each state and width loads once and is read in
// light and dark: 12 loads, 24 states. Per state:
//   1 the header's order (C1), the tool group on the full page at every width, the state line's parts per tab;
//   2 the buttons per state (C2): live, Stop and no Pause and no Answer in the bar, the one primary on the question card
//     (I15); finished, no Create PR and no Push, at most Try it, no primary in the bar, Link remote primary in the card;
//   3 the tabs on one line, More only when a tab is folded, no Memory tab, the live Q&A count in amber;
//   4 the Overview's order (plan 2's cards, then the Live workflow card last);
//   5 the Live workflow card (C10-C12): its drawn default per state, its well and its graph, the switch on the title's line;
//   6 no sideways scroll, no header control and no Overview card past the screen's right edge;
//   7 no page error and no console error.
// Then once: the switch at 1280 (stored '0', kept over a reload, stored '1') and a finished card switched on.
// NOT part of `npm test`: it needs Chrome. Exit 1 on any failed check, "ALL CHECKS PASSED" otherwise. Screenshots go to
// WORCA_SHOT_DIR when it is set. Run (a scratch user layer: a host whose Away mode is on answers the question at once):
//   env -u FORCE_COLOR HOME="$(mktemp -d "$TMPDIR/h.XXXXXX")" npm run verify:run-page
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const CAP_MS = 20 * 60 * 1000;
const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }
const THEMES = ['light', 'dark'];
const STATES = ['live', 'finished'];
const WIDTHS = [320, 460, 700, 760, 960, 1280];
const SIDEBAR_W = 224, LIST_W = 340;
/** The host: where the run screen sits and the run-screen widths it is read at (only the full page since the chat flow's C14). */
const HOSTS = [
  { name: 'page', widths: WIDTHS },
];
const SHOT_DIR = process.env.WORCA_SHOT_DIR || '';
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);

let chrome = null; let srv = null; let home = null; let proj = null; let profile = null; let failed = 0;
async function shutdown(code) {
  try { if (chrome) chrome.kill('SIGKILL'); } catch {}
  try { if (srv) await new Promise((r) => srv.close(r)); } catch {}
  for (const d of [home, proj, profile]) { try { if (d) await rm(d, { recursive: true, force: true }); } catch {} }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) {
  process.on(sig, (e) => { if (e && e.stack) console.error(e.stack); shutdown(1); });
}
setTimeout(() => { console.log('FAIL (fatal) the 20-minute cap was reached'); shutdown(2); }, CAP_MS).unref();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function check(id, what, ok, detail) {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} (${id}) ${what}${ok ? '' : `\n      ${JSON.stringify(detail)}`}`);
}

// ---- a sandboxed HOME and WORCA_HOME, the mock engine, the server in process on a free port.
home = await mkdtemp(path.join(tmpdir(), 'worca-runpage-home-'));
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = path.join(home, '.worca-cc');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
proj = realpathSync(await mkdtemp(path.join(tmpdir(), 'worca-runpage-proj-')));
for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 'proof@worca.local'], ['config', 'user.name', 'proof']]) execFileSync('git', a, { cwd: proj });
await writeFile(path.join(proj, 'README.md'), '# run page proof\n');
execFileSync('git', ['add', '-A'], { cwd: proj });
execFileSync('git', ['commit', '-qm', 'init'], { cwd: proj });
const imp = (rel) => import(new URL(rel, import.meta.url).href);
const { server, runs } = await imp('../ui/server.mjs');
const { projectKey } = await imp('../src/core/store.mjs');
srv = server;
await new Promise((r, rej) => { srv.once('error', rej); srv.listen(Number(process.env.VERIFY_PORT || 0), '127.0.0.1', r); });
const base = `http://127.0.0.1:${srv.address().port}`;
const api = async (p, body, method = body ? 'POST' : 'GET') => {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', origin: base }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  try { return { status: r.status, body: JSON.parse(t) }; } catch { return { status: r.status, body: t }; }
};
// Expert once, before any page loads (a later POST /api/settings resets data-theme through loadSettings); no Welcome.
for (const [p, b] of [['/api/settings', { uiLevel: 'expert' }], ['/api/onboarding', { welcomeSeen: true }]]) {
  const r = await api(p, b);
  if (r.status !== 200) throw new Error(`POST ${p} -> ${r.status} ${JSON.stringify(r.body)}`);
}
// The project is registered (POST /api/run registers nothing): the sync chips then know it has no remote, so the
// finished header reads Link remote, never Create PR.
{
  const r = await api('/api/projects', { name: 'proof', path: proj });
  if (r.status !== 200) throw new Error(`POST /api/projects -> ${r.status} ${JSON.stringify(r.body)}`);
}
const pkey = projectKey(proj);
log(`server ${base} · project ${proj} (${pkey})`);

let failedEarly = null;
try {
  const sync = await api('/api/sync/projects');
  const block = sync.body && sync.body.projects ? sync.body.projects[pkey] : null;
  check('setup', 'GET /api/sync/projects lists the project, with no remote', !!block && !block.remote, { status: sync.status, block });

  // ---- one mock run of wf_default, held on its first question.
  const started = await api('/api/run', { projectDir: proj, prompt: 'add a flag', workflowId: 'wf_default', mock: true });
  if (started.status !== 200) throw new Error(`POST /api/run -> ${started.status} ${JSON.stringify(started.body)}`);
  const runId = started.body.runId;
  const entry = runs.get(runId);
  for (let i = 0; i < 400 && !(entry.pendingQuestion && entry.pipelineId); i += 1) await sleep(100);
  if (!entry.pendingQuestion) throw new Error('the mock run never reached its first question');
  const pid = entry.pipelineId;
  log(`run ${runId} · pipeline ${pid} · holding at ${entry.pendingQuestion.id}`);

  // ---- Chrome on a debugging port of its own (no fixed port to clash in the CI group).
  profile = await mkdtemp(path.join(tmpdir(), 'worca-runpage-profile-'));
  chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--window-size=1280,1000', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'], { stdio: 'ignore' });   // never read: a full pipe would block Chrome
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
  if (!wsUrl) throw new Error('no devtools target after 60s');
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map(); const errors = []; let loads = 0;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
    if (m.method === 'Page.loadEventFired') loads += 1;
    // As run-monitor listens: Log.entryAdded would count the 404s of an unknown id.
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push((m.params.args || []).map((a) => a.value || a.description).join(' '));
  };
  const cdp = (method, params = {}, ms = 15000) => {
    const n = ++msgId;
    return new Promise((res, rej) => {
      const to = setTimeout(() => { pending.delete(n); rej(new Error(`CDP TIMEOUT ${method}`)); }, ms);
      pending.set(n, { res: (v) => { clearTimeout(to); res(v); }, rej: (er) => { clearTimeout(to); rej(er); } });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  };
  const ev = async (expr) => {
    const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`EVAL: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n${expr.slice(0, 300)}`);
    return r.result.value;
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  // Headless Chrome does not tick rAF on its own: arm a marker and force frames (verify-run-monitor-cdp.mjs).
  const kick = () => cdp('Page.captureScreenshot', { format: 'jpeg', quality: 1, clip: { x: 0, y: 0, width: 16, height: 16, scale: 1 } }).catch(() => null);
  const settle = async () => {
    await ev('window.__rafHit=0;requestAnimationFrame(()=>requestAnimationFrame(()=>{window.__rafHit=1;}));0');
    for (let i = 0; i < 12; i += 1) { if (await ev('window.__rafHit')) break; await kick(); }
    await sleep(120);
  };
  const until = async (expr, what, tries = 120) => {
    for (let i = 0; i < tries; i += 1) {
      if (await ev(`(()=>{try{return !!(${expr});}catch(e){return false;}})()`)) return;
      await kick(); await sleep(120);
    }
    throw new Error(`timeout waiting for ${what} (hash ${await ev('location.hash').catch(() => '?')})`);
  };
  const win = (w, h = 1000) => cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  // One media call for the theme and the motion (it replaces the whole list), then data-theme: set again after every
  // load, as the boot's paintTheme resets it (verify-theme-cdp.mjs).
  const setTheme = async (theme) => {
    await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await ev(`document.documentElement.dataset.theme=${JSON.stringify(theme)};0`);
    await settle();
  };
  const shot = async (name) => {
    if (!SHOT_DIR) return;
    await mkdir(SHOT_DIR, { recursive: true });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, 30000);
    await writeFile(path.join(SHOT_DIR, name), Buffer.from(data, 'base64'));
  };

  // ---- the page side: one probe, installed after every load (window.__rp).
  function probe() {
    const shown = (n) => !!n && n.isConnected && n.getClientRects().length > 0 && getComputedStyle(n).display !== 'none' && getComputedStyle(n).visibility !== 'hidden';
    const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    // C1's order of the bar's children (live / saved twins share a place).
    const BAR = [['rd-night-wrap'], ['tool-icons'], ['hd-save-preset'], ['rd-after', 'hd-after'], ['rd-actions'],
      ['rd-resume-split', 'hd-resume-split'], ['hd-pause'], ['rd-stop', 'hd-stop'], ['rd-bar-result'], ['rd-bar-more', 'hd-bar-more'],
      ['run-menu-carriers']];
    const place = (el) => BAR.findIndex((cls) => cls.some((c) => el.classList.contains(c)));
    const words = (n) => (n.textContent || '').replace(/\s+/g, ' ').trim();
    window.__rp = {
      root(sel) { return [...document.querySelectorAll(sel)].find((n) => n.isConnected && n.getClientRects().length > 0) || null; },
      width(sel) { const r = this.root(sel); return r ? r.getBoundingClientRect().width : 0; },
      stateLine(sel) {
        const root = this.root(sel);
        const line = root.querySelector(':is(.rd-header,.hd-header) > .run-state-line');
        const [mark, word, step, facts] = [...line.children];
        const d = (n) => !!n && !n.hidden && getComputedStyle(n).display !== 'none';
        return { mark: d(mark), word: d(word) && !!words(word), step: d(step), stepText: step ? words(step) : '', facts: d(facts), factsText: facts ? words(facts) : '' };
      },
      measure(sel) {
        const root = this.root(sel);
        const rr = box(root);
        const end = root.querySelector('.rd-bar-end');
        const bar = [...end.children].filter(shown).map((c) => ({ cls: c.className, at: place(c) }));
        const tools = end.querySelector(':scope > .tool-icons');
        const icons = tools ? [...tools.querySelectorAll('.tool-icon')].filter(shown).length : 0;
        const result = root.querySelector('.rd-bar-result');
        const btns = (host) => (host ? [...host.querySelectorAll('button, a.btn, [data-rd-cta]')].filter(shown) : []);
        const inBar = [...btns(end), ...(result && !end.contains(result) ? btns(result) : [])];
        const questions = [...root.querySelectorAll('.rd-questions')].filter(shown);
        const acts = [...root.querySelectorAll('.rd-head-acts')].filter(shown);
        const tabs = root.querySelector('.rd-tabs, .hd-tabs');
        const tabBtns = [...tabs.querySelectorAll('.tab:not(.tab-more)')];
        const more = tabs.querySelector('.tab-more');
        const sheet = root.querySelector('.rd-glance > .rd-sheet.rov');
        const glance = root.querySelector('.rd-glance');
        const card = glance.querySelector(':scope > .rwf');
        const well = card.querySelector('.rwf-well');
        const wb = box(well);
        const sw = card.querySelector('.rwf-acts .switch');
        const title = card.querySelector('.rwf-head .rov-title');
        const nodes = [...well.querySelectorAll('.gv-world .node')];
        const scroll = { l: wb.l - well.scrollLeft, r: wb.l - well.scrollLeft + well.scrollWidth, t: wb.t, b: wb.b };
        const active = well.querySelector('.gv-world .node.is-active');
        const label = active && active.querySelector(':scope > .nlabel');
        const scroller = document.scrollingElement;
        const host = root.parentElement;
        // The header's controls (the bar is its row on the full page) and the Overview's cards.
        const crossing = [...root.querySelectorAll(':is(.rd-header,.hd-header,.rd-bar,.hd-bar) :is(button,a,select,.btn)'), ...glance.querySelectorAll('.rov-card, .rov-strip')]
          .filter(shown).map((n) => ({ cls: String(n.className).slice(0, 60), r: box(n).r })).filter((x) => x.r > rr.r + 0.5);
        // What draws past the edge with no clipping box between it and the screen (named in a failure).
        const clips = (n) => { for (let p = n.parentElement; p && p !== root && p !== scroller; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") return true; return false; };
        const past = [...root.querySelectorAll("*")].filter((n) => shown(n) && box(n).r > rr.r + 0.5 && !clips(n))
          .map((n) => `${n.tagName.toLowerCase()}.${String(n.className).trim().split(/\s+/).join(".")} ${Math.round(box(n).r - rr.r)}px`).slice(0, 8);
        return {
          rd: rr.w,
          bar, tools: { shown: shown(tools), icons },
          stop: !!root.querySelector('.rd-stop, .hd-stop') && shown(root.querySelector('.rd-stop, .hd-stop')),
          pause: [...root.querySelectorAll('.rd-pause, .hd-pause')].some(shown),
          answer: inBar.filter((b) => /^Answer\b/i.test(words(b)) || /^Answer\b/i.test(b.getAttribute('aria-label') || '')).length,
          barPrimaries: inBar.filter((b) => b.classList.contains('btn-primary')).map(words),
          barWords: inBar.map(words),
          askPrimaries: questions.flatMap((q) => [...q.querySelectorAll('.btn-primary')].filter(shown).map(words)),
          result: result ? btns(result).map(words) : [],
          headActs: acts.flatMap((a) => btns(a).map((b) => ({ text: words(b), primary: b.classList.contains('btn-primary') }))),
          tabs: { scroll: tabs.scrollWidth, client: tabs.clientWidth, more: shown(more), folded: tabBtns.filter((b) => b.hasAttribute('data-overflow')).length,
            memory: !!tabs.querySelector('[data-sec="memory"]'), qaAttn: !!tabs.querySelector('[data-sec="qa"] .rd-tab-badge.is-attn') },
          sheet: sheet ? [...sheet.children].map((c) => ['rov-lead', 'rov-pair', 'rov-strip', 'rd-sheet-nav'].find((k) => c.classList.contains(k)) || c.className) : null,
          line: !!(sheet && sheet.querySelector(':scope > .rov-lead > .rov-line > .rl')),
          glance: [...glance.children].filter(shown).map((c) => ['rd-sheet', 'hd-ov-below', 'rwf'].find((k) => c.classList.contains(k)) || c.className),
          card: {
            open: card.dataset.open, view: card.dataset.view, title: words(title), status: words(card.querySelector('.rwf-status')),
            bodyHidden: card.querySelector('.rwf-body').hidden, wellH: wb.h, stages: card.querySelectorAll('.gv-stage').length,
            nodes: nodes.length, inside: nodes.every((n) => { const b = box(n); return b.l >= scroll.l - 0.5 && b.r <= scroll.r + 0.5 && b.t >= scroll.t - 0.5 && b.b <= scroll.b + 0.5; }),
            framed: active && label ? (() => {
              const a = box(active); const l = box(label);
              const t = Math.min(a.t, l.t), b = Math.max(a.b, l.b), lft = Math.min(a.l, l.l), rgt = Math.max(a.r, l.r);
              return { left: lft - wb.l, right: wb.r - rgt, top: t - wb.t, bottom: wb.b - b };
            })() : null,
            switchMid: sw ? (box(sw).t + box(sw).b) / 2 : null, titleBox: title ? { t: box(title).t, b: box(title).b } : null,
          },
          overflow: { scroller: !!scroller, scroll: scroller ? scroller.scrollWidth : 0, client: scroller ? scroller.clientWidth : 0,
            host: host ? { scroll: host.scrollWidth, client: host.clientWidth } : null, crossing, past },
        };
      },
    };
  }
  const PROBE = `(${probe.toString()})();0`;

  /** The screen root each state shows (C1 reads it the same way). */
  const rootOf = (host, state) => (state === 'live' ? '#run-detail .rd' : '#hist-detail .hd');
  const hashOf = (host, state) => (state === 'live' ? `running/${runId}` : `history/${pkey}/${pid}`);
  /** The first window for run-screen width w, and how fast the screen grows with the window. */
  const firstWindow = (host, w) => (w >= 960 ? [w + SIDEBAR_W + LIST_W, 1] : [w, 1]);
  const fits = (w, target) => (target === 760 ? w >= 760 && w <= 761 : Math.abs(w - target) <= 1);

  let n = 0;
  /** Load the host's route with the stored choice as given ('1', '0' or null: removed, so the state shows its default). */
  async function load(host, state, target, stored = null) {
    if (!(await ev('location.origin').catch(() => '')).startsWith(base)) {
      await cdp('Page.navigate', { url: `${base}/?boot=1#runs` });
      await until('document.readyState === "complete"', 'the first page');
    }
    const [w0, slope] = firstWindow(host, target);
    await win(w0);
    await ev(`(()=>{const s=localStorage;s.removeItem('worca-cc.runs.last');s.setItem('worca-cc.runs.listWidth','${LIST_W}');
      ${stored == null ? "s.removeItem('worca-cc.run.showWorkflow');" : `s.setItem('worca-cc.run.showWorkflow',${JSON.stringify(stored)});`}
      s.removeItem('worca-cc.tools');return 0;})()`);
    const before = loads;
    n += 1;
    await cdp('Page.navigate', { url: `${base}/?p=${n}#${hashOf(host, state)}` });
    for (let i = 0; i < 150 && loads === before; i += 1) await sleep(100);
    await until('!!(window.__np && window.__np.getRun)', 'the app');
    await ev(PROBE);
    const sel = rootOf(host, state);
    await until(`window.__rp.root(${JSON.stringify(sel)}) && window.__rp.root(${JSON.stringify(sel)}).querySelector('.rd-glance > .rwf:not([hidden])')`, `${host} ${state}: the screen and its card`);
    if (state === 'live') await until(`window.__rp.root(${JSON.stringify(sel)}).querySelector('.rwf .rwf-well .gv-world .node')`, `${host} live: the card's graph`);
    // A finished header is read once Link remote is drawn (the sync chips said there is no remote).
    else await until(`[...window.__rp.root(${JSON.stringify(sel)}).querySelectorAll('.rd-head-acts .btn')].some((b)=>/Link remote/.test(b.textContent))`, `${host} finished: Link remote`);
    // Correct the window until the run screen is the width asked for (3 times at most).
    let curWin = w0; let k = slope;
    let w = await ev(`window.__rp.width(${JSON.stringify(sel)})`);
    for (let i = 0; i < 3 && !fits(w, target); i += 1) {
      const next = Math.max(300, Math.round(curWin + (target + (target === 760 ? 0.5 : 0) - w) / k));
      await win(next); await settle();
      const w2 = await ev(`window.__rp.width(${JSON.stringify(sel)})`);
      if (next !== curWin && w2 !== w) k = Math.max(0.2, Math.min(1.5, (w2 - w) / (next - curWin)));
      curWin = next; w = w2;
    }
    await settle();
    return { sel, w, win: curWin };
  }

  let states = 0;
  /** The seven checks of one state. */
  async function read(host, state, target, theme, at) {
    const tag = `${host} ${state} ${target} ${theme}`;
    const errs = errors.length;
    await setTheme(theme);
    await ev(`(()=>{const r=window.__rp.root(${JSON.stringify(at.sel)});for(const n of [document.scrollingElement,r.parentElement,r.querySelector('.rd-details, .hd-details')])if(n)n.scrollTop=0;return 0;})()`);
    const m = await ev(`window.__rp.measure(${JSON.stringify(at.sel)})`);
    states += 1;
    // 1 the header's order, the tool group, the state line's parts on the Overview, then on the Task tab.
    const ordered = m.bar.every((b, i) => b.at >= 0 && (i === 0 || b.at > m.bar[i - 1].at));
    const ov = await ev(`window.__rp.stateLine(${JSON.stringify(at.sel)})`);
    const tabSel = state === 'live' ? '.rd-tab' : '.hd-tab';
    await ev(`window.__rp.root(${JSON.stringify(at.sel)}).querySelector('${tabSel}[data-sec="task"]').click();0`);
    await settle();
    const task = await ev(`window.__rp.stateLine(${JSON.stringify(at.sel)})`);
    await ev(`window.__rp.root(${JSON.stringify(at.sel)}).querySelector('${tabSel}[data-sec="overview"]').click();0`);
    await settle();
    check(1, `${tag}: the header in C1's order, the tools on the full page at every width, the state line's parts per tab`,
      ordered && m.tools.shown && m.tools.icons === 3
        && ov.mark && ov.word && ov.facts && !ov.step && (state !== 'live' || (task.step && !!task.stepText)),
      { bar: m.bar, tools: m.tools, overview: ov, task });
    // 2 the buttons per state (C2), one primary per view (I15).
    if (state === 'live') {
      check(2, `${tag}: Stop, no Pause, no Answer in the bar; the question card holds the primary`,
        m.stop && !m.pause && m.answer === 0 && m.barPrimaries.length === 0 && m.askPrimaries.length === 1,
        { stop: m.stop, pause: m.pause, answer: m.answer, barPrimaries: m.barPrimaries, askPrimaries: m.askPrimaries });
    } else {
      const link = m.headActs.find((b) => /Link remote/.test(b.text));
      check(2, `${tag}: ready with no remote, no Create PR and no Push, at most Try it, Link remote primary in the card`,
        m.result.length <= 1 && m.result.every((t) => /^Try it/.test(t)) && !m.barWords.some((t) => /Create PR|Push/.test(t))
          && m.barPrimaries.length === 0 && !!link && link.primary,
        { result: m.result, barWords: m.barWords, barPrimaries: m.barPrimaries, headActs: m.headActs });
    }
    // 3 the tabs.
    check(3, `${tag}: the tabs on one line, More only with a folded tab, no Memory tab${state === 'live' ? ', the Q&A count in amber' : ''}`,
      m.tabs.scroll <= m.tabs.client && m.tabs.more === (m.tabs.folded > 0) && !m.tabs.memory && (state !== 'live' || m.tabs.qaAttn), m.tabs);
    // 4 the Overview's order.
    const glanceOk = m.glance.length >= 2 && m.glance[0] === 'rd-sheet' && m.glance[m.glance.length - 1] === 'rwf'
      && m.glance.slice(1, -1).every((c) => c === 'hd-ov-below');
    check(4, `${tag}: Progress (with the line), the pair, the strip, the nav; then the Live workflow card last`,
      JSON.stringify(m.sheet) === JSON.stringify(['rov-lead', 'rov-pair', 'rov-strip', 'rd-sheet-nav']) && m.line && glanceOk,
      { sheet: m.sheet, line: m.line, glance: m.glance });
    // 5 the Live workflow card.
    const c = m.card;
    const onTitle = c.switchMid != null && c.titleBox && c.switchMid >= c.titleBox.t - 2 && c.switchMid <= c.titleBox.b + 2;
    if (state === 'live') {
      const step = target < 760;
      const graphOk = step
        ? !!c.framed && c.framed.left >= 19.5 && c.framed.right >= 19.5 && c.framed.top >= 19.5 && c.framed.bottom >= 19.5
        : c.inside && c.nodes > 0;
      check(5, `${tag}: the card open by default, ${step ? 'the running step framed in its 260px well' : 'the whole graph in its 300px well'}, the switch on the title's line`,
        c.open === '1' && c.view === (step ? 'step' : 'whole') && Math.abs(c.wellH - (step ? 260 : 300)) <= 1 && c.stages === 1 && graphOk
          && / · step \d+ of \d+$/.test(c.status) && onTitle, c);
    } else {
      check(5, `${tag}: the card closed by default, titled Workflow, Finished, the switch on the title's line`,
        c.open === '0' && c.bodyHidden && c.stages === 0 && c.title === 'Workflow' && /^Finished/.test(c.status) && onTitle, c);
    }
    // 6 no overflow.
    check(6, `${tag}: no sideways scroll, nothing past the screen's right edge`,
      m.overflow.scroller && m.overflow.scroll <= m.overflow.client && (!m.overflow.host || m.overflow.host.scroll <= m.overflow.host.client) && m.overflow.crossing.length === 0, m.overflow);
    // 7 no errors.
    check(7, `${tag}: no page error and no console error`, errors.length === errs, errors.slice(errs, errs + 5));
    if (SHOT_DIR) {
      await shot(`run-page-${host}-${state}-${target}-${theme}-top.png`);
      await ev(`window.__rp.root(${JSON.stringify(at.sel)}).querySelector('.rwf').scrollIntoView({block:'center'});0`);
      await settle();
      await shot(`run-page-${host}-${state}-${target}-${theme}-card.png`);
    }
  }

  async function sweep(state) {
    for (const host of HOSTS) {
      for (const target of host.widths) {
        const errs = errors.length;
        const at = await load(host.name, state, target);
        if (!fits(at.w, target)) {
          check('width', `${host.name} ${state}: a ${target}px run screen`, false, { got: at.w, window: at.win });
          continue;
        }
        log(`${host.name} ${state} ${target}: run screen ${at.w.toFixed(1)}px in a ${at.win}px window`);
        if (errors.length > errs) check(7, `${host.name} ${state} ${target}: no page error while it loaded`, false, errors.slice(errs, errs + 5));
        for (const theme of THEMES) await read(host.name, state, target, theme, at);
      }
    }
  }

  /** A real click in the middle of an element (the switch's track: its checkbox is visually hidden). */
  async function press(sel) {
    await ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'});0`);
    await settle();
    const r = await ev(`(()=>{const b=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2};})()`);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
    await settle();
  }
  const stored = () => ev("localStorage.getItem('worca-cc.run.showWorkflow')");

  // ---- live: every host and width, both themes; then the switch, once.
  await sweep('live');
  {
    const at = await load('page', 'live', 1280);
    const SW = `${at.sel} .rwf .rwf-acts .switch`;
    await press(SW);
    const off = await ev(`(()=>{const c=document.querySelector(${JSON.stringify(`${at.sel} .rwf`)});return {open:c.dataset.open,body:c.querySelector('.rwf-body').hidden,stages:c.querySelectorAll('.gv-stage').length};})()`);
    check('once', 'live, 1280: switching off hides the body and stores "0"', off.open === '0' && off.body && off.stages === 0 && (await stored()) === '0', { off, stored: await stored() });
    const before = loads;
    await cdp('Page.reload', {});
    for (let i = 0; i < 150 && loads === before; i += 1) await sleep(100);
    await until('!!(window.__np && window.__np.getRun)', 'the app after a reload');
    await until(`document.querySelector(${JSON.stringify(`${at.sel} .rd-glance > .rwf:not([hidden])`)})`, 'the card after a reload');
    await settle();
    const kept = await ev(`document.querySelector(${JSON.stringify(`${at.sel} .rwf`)}).dataset.open`);
    check('once', 'live, 1280: a reload keeps it off', kept === '0', { kept });
    await press(SW);
    const on = await ev(`(()=>{const c=document.querySelector(${JSON.stringify(`${at.sel} .rwf`)});return {open:c.dataset.open,body:c.querySelector('.rwf-body').hidden};})()`);
    check('once', 'live, 1280: switching on stores "1"', on.open === '1' && !on.body && (await stored()) === '1', { on, stored: await stored() });
  }

  // ---- finished: answer the question, wait for done and the History row.
  const q = entry.pendingQuestion;
  await api('/api/answer', { runId, id: q.id, payload: { answers: (q.questions || []).map((x) => ({ id: x.id, text: 'yes' })) } });
  for (let i = 0; i < 900 && !['done', 'error', 'stopped', 'aborted', 'failed', 'paused'].includes(entry.status); i += 1) await sleep(200);
  if (entry.status !== 'done') throw new Error(`the mock run ended ${entry.status}, not done`);
  let rec = null;
  for (let i = 0; i < 100 && !rec; i += 1) {
    const h = await api('/api/history');
    rec = (h.body.pipelines || []).find((p) => p.id === pid) || null;
    if (!rec) await sleep(200);
  }
  if (!rec) throw new Error(`pipeline ${pid} is not in /api/history`);
  log(`run done · ${rec.title}`);
  await sweep('finished');
  {
    const at = await load('page', 'finished', 1280, '1');
    await until(`document.querySelector(${JSON.stringify(`${at.sel} .rwf .rwf-well .gv-world .node`)})`, 'the finished card\'s graph');
    await settle();
    const m = await ev(`window.__rp.measure(${JSON.stringify(at.sel)})`);
    check('once', 'finished, 1280, stored "1": open, the whole graph in its 300px well, every card inside it',
      m.card.open === '1' && m.card.view === 'whole' && Math.abs(m.card.wellH - 300) <= 1 && m.card.stages === 1 && m.card.nodes > 0 && m.card.inside, m.card);
  }
  check(7, 'no page error and no console error over the whole proof (the switch, the answer and the wait too)', errors.length === 0, errors.slice(0, 5));
  check('states', `${states} states read (12 loads, light and dark)`, states === 24, { states });
} catch (e) {
  failed += 1;
  failedEarly = e;
  console.log(`FAIL (fatal) ${e && e.stack ? e.stack : e}`);
}
console.log(`\n${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`} — ${((Date.now() - T0) / 1000).toFixed(1)}s`);
await shutdown(failed === 0 && !failedEarly ? 0 : 1);
