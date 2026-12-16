#!/usr/bin/env node
// tools/verify-tool-panel-head-cdp.mjs — headless-Chrome proof that the right-hand tool panel's lines meet the page's.
// At 1440 px with the panel open beside a chat, in light and in dark: the tab strip (.tool-head) ends where the top bar
// (.topnav) ends; each tool kind's first bar (Terminal .term-context, Browser .tool-browser-bar, Files .tool-crumbs, and
// on a design chat the Design tab's .dz-stage-head) ends where the chat head ends; the +, maximize and hide buttons sit
// on the selected tab's vertical centre. Changes is turned off in app.js (no icon): it is reported, not measured. The
// 48px strip is also read beside the project page (a page with no chat head), beside a live run page (whose .rd-bar
// line the panel's first bars must not miss by a pixel: there they keep their content size) and in the narrow
// full-screen sheet (800 px, below the 880px slide breakpoint). Mock mode: `worca ui start --mock` as a child on a free port, with a
// scratch HOME and WORCA_HOME. NOT part of `npm test`.
// Run: npm run verify:tool-panel-head [-- --root DIR] [--label before|after] [--report-only]
//   --root DIR    the tree whose CLI is started and whose store seeds the chats (default: this repo)
//   --label NAME  the screenshot prefix (default after); shots go to $TOOL_PANEL_SHOTS or <tmp>/worca-tool-panel-shots
//   --report-only print the failed checks but exit 0 (the "before" pass on the checkpoint)
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('--root', fileURLToPath(new URL('..', import.meta.url))));
const LABEL = arg('--label', 'after');
const REPORT_ONLY = process.argv.includes('--report-only');
const SHOTS = process.env.TOOL_PANEL_SHOTS || path.join(tmpdir(), 'worca-tool-panel-shots');
const TOL = 0.5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= TOL;
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`); if (!ok) failures.push(name); };

// Chrome is overridable so this proof also runs on a Linux CI runner (verify-chat-layout-cdp.mjs).
const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0
  ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }

let cli = null, chrome = null, home = null, proj = null, profile = null;
async function shutdown(code) {
  if (chrome) { try { chrome.kill('SIGKILL'); } catch { /* gone */ } }
  if (cli) { try { cli.kill('SIGTERM'); } catch { /* gone */ } }   // the CLI forwards SIGTERM to its server
  await sleep(300);
  for (const d of [home, proj, profile]) if (d) await rm(d, { recursive: true, force: true }).catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => shutdown(130));

try {
  // ---- a scratch HOME (settings) + WORCA_HOME (the DB), BEFORE any store import (the house rule)
  home = await mkdtemp(path.join(tmpdir(), 'worca-toolhead-home-'));
  const WH = path.join(home, '.worca-cc');
  await mkdir(WH, { recursive: true });
  const REAL_ENV = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };   // Chrome keeps the real HOME
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORCA_HOME: WH, WORCA_TEST_ALLOW_HOME_FALLBACK: '1' });
  // A design for the Design tab, seeded before the server starts so only one process runs the first migration.
  const { createDesign } = await import(pathToFileURL(path.join(ROOT, 'src/core/design/store.mjs')).href);
  const design = createDesign({ kind: 'web', title: 'Tool strip proof' });
  const port = await freePort();   // never the inherited PORT (the host app's 4317)
  const childEnv = { ...process.env };
  delete childEnv.FORCE_COLOR; delete childEnv.PORT;
  cli = spawn(process.execPath, [path.join(ROOT, 'src/cli/worca-cc.mjs'), 'ui', 'start', '--mock', '--port', String(port)],
    { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let cliLog = '';
  cli.stdout.on('data', (d) => { cliLog += d; }); cli.stderr.on('data', (d) => { cliLog += d; });
  const base = `http://127.0.0.1:${port}`;
  let up = false;
  for (let i = 0; i < 200 && !up; i += 1) { try { up = (await fetch(`${base}/api/projects`)).ok; } catch { /* starting */ } if (!up) await sleep(150); }
  if (!up || /already in use/.test(cliLog)) { console.error(`server did not start on ${port}\n${cliLog}`); await shutdown(1); }
  const api = (p, body) => fetch(`${base}${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', origin: base }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());

  // ---- seed: settings, a git project, a chat pinned to it (its tools open in the project)
  await api('/api/settings', { uiLevel: 'expert' });
  await api('/api/onboarding', { welcomeSeen: true });
  proj = realpathSync(await mkdtemp(path.join(tmpdir(), 'worca-toolhead-proj-')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: proj });
  await writeFile(path.join(proj, 'README.md'), '# proof\n');
  execFileSync('git', ['-c', 'user.email=proof@worca.local', '-c', 'user.name=proof', 'add', '-A'], { cwd: proj });
  execFileSync('git', ['-c', 'user.email=proof@worca.local', '-c', 'user.name=proof', 'commit', '-q', '-m', 'init'], { cwd: proj });
  await api('/api/projects', { name: 'proj', path: proj });
  const store = await import(pathToFileURL(path.join(ROOT, 'src/core/ask/store.mjs')).href);
  const { projectKey } = await import(pathToFileURL(path.join(ROOT, 'src/core/store.mjs')).href);
  const key = projectKey(proj);
  const chat = store.createThread({ title: 'Tool strip' });
  store.updateThread(chat.id, { context: { projectKey: key } });
  store.appendMessage(chat.id, { role: 'user', text: 'Open the tools beside this chat.' });
  store.appendMessage(chat.id, { role: 'assistant', status: 'done', text: 'The terminal, the browser and the files are in the panel on the right.' });

  // ---- chrome + cdp
  profile = await mkdtemp(path.join(tmpdir(), 'worca-toolhead-profile-'));
  const CDP_PORT = await freePort();
  chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--force-color-profile=srgb',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'],
  { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...REAL_ENV } });
  let chromeExit = null;
  chrome.on('exit', (code, signal) => { chromeExit = { code, signal }; });
  let wsUrl = null;
  const targetDeadline = Date.now() + 60_000;
  while (!wsUrl && Date.now() < targetDeadline && !chromeExit) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) wsUrl = page.webSocketDebuggerUrl; else await sleep(200);
    } catch { await sleep(250); }
  }
  if (!wsUrl) { console.error(chromeExit ? `no devtools target: chrome exited (${JSON.stringify(chromeExit)})` : 'no devtools target after 60s'); await shutdown(1); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); }
  };
  const send = (method, params = {}, ms = 15000) => {
    const id = ++msgId;
    return new Promise((res, rej) => {
      const to = setTimeout(() => { pending.delete(id); rej(new Error(`CDP TIMEOUT ${method}`)); }, ms);
      pending.set(id, { res: (x) => { clearTimeout(to); res(x); }, rej: (er) => { clearTimeout(to); rej(er); } });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`EVAL: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  // Headless Chrome does not tick rAF on its own: arm a marker and force frames.
  const kick = () => send('Page.captureScreenshot', { format: 'jpeg', quality: 1, clip: { x: 0, y: 0, width: 16, height: 16, scale: 1 } }, 15000).catch(() => null);
  const settle = async () => {
    await ev('window.__rafHit=0;requestAnimationFrame(()=>{window.__rafHit=1;});0');
    for (let i = 0; i < 10; i += 1) { if (await ev('window.__rafHit')) return; await kick(); }
  };
  const until = async (expr, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await ev(expr)) return true; await kick(); await sleep(150); }
    return false;
  };
  await mkdir(SHOTS, { recursive: true });
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, 30000);
    await writeFile(path.join(SHOTS, name), Buffer.from(data, 'base64'));
  };
  await send('Page.enable'); await send('Runtime.enable');

  let n = 0;
  /** Load a route fresh (a cache-buster: the same URL with a new hash is a fragment navigation, no load), in a theme. */
  const load = async (hash, theme, w = 1440) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    // A clean panel each time: no tab, nothing open, the default width.
    await ev(`(() => { try { localStorage.removeItem('worca-cc.tools'); } catch {} return 1; })()`);
    n += 1;
    await send('Page.navigate', { url: `${base}/?r=${n}#${hash}` });
    const ok = await until(`document.readyState === 'complete' && !!document.querySelector('.topnav')`);
    await ev(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)}); 1`);
    await settle();
    return ok;
  };
  // The panel's strip and the top bar: bottoms, and the centres of the +, maximize and hide buttons against the tab's.
  const STRIP = `(() => {
    const box = (s, root = document) => { const e = root.querySelector(s); if (!e || !e.getClientRects().length) return null;
      const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, h: r.height, c: r.top + r.height / 2 }; };
    const pane = document.querySelector('.term-pane.tool-panel:not([hidden])');
    if (!pane) return null;
    return { top: box('.topnav'), head: box('.tool-head', pane), tab: box('.tool-tab[aria-selected="true"]', pane),
      plus: box('.tool-new', pane), max: box('.tool-max', pane), hide: box('.term-hide', pane),
      chatHead: box('.chat-page:not([data-host="dock"]) .chat-head'), paneW: pane.getBoundingClientRect().width, vw: innerWidth };
  })()`;
  const stripChecks = (tag, s, { maxShown = true } = {}) => {
    check(`${tag}: the panel is open`, !!s && !!s.head, JSON.stringify(s));
    if (!s || !s.head) return;
    check(`${tag}: the tab strip is 48px, border included`, near(s.head.h, 48), `strip ${s.head.h}px`);
    check(`${tag}: the strip's line meets the top bar's`, !!s.top && near(s.head.b, s.top.b), `strip ${s.head.b}, top bar ${s.top && s.top.b}`);
    check(`${tag}: the selected tab sits on the hairline`, !!s.tab && near(s.tab.b, s.head.b), `tab ${s.tab && s.tab.b}, strip ${s.head.b}`);
    const btns = maxShown ? ['plus', 'max', 'hide'] : ['plus', 'hide'];
    for (const b of btns) {
      check(`${tag}: the ${b} button is on the tab's centre`, !!s.tab && !!s[b] && near(s[b].c, s.tab.c),
        `${b} ${s[b] && s[b].c}, tab ${s.tab && s.tab.c}`);
    }
  };
  /** Open one kind from a page's icon strip (the chat head's by default); true once its bar shows. */
  const openKind = async (kind, barSel, ms = 15000, icons = '.chat-page:not([data-host="dock"]) .chat-tool-icons') => {
    const icon = `${icons} .tool-icon[data-tool-kind="${kind}"]`;
    const there = await until(`!!document.querySelector(${JSON.stringify(icon)}) && !document.querySelector(${JSON.stringify(icon)}).disabled`, 10000);
    if (!there) return { icon: false, bar: false };
    await ev(`document.querySelector(${JSON.stringify(icon)}).click(); 1`);
    const bar = await until(`(() => { const e = document.querySelector('.term-pane.tool-panel:not([hidden]) .tool-body[data-kind="${kind}"] ${barSel}');
      return !!e && e.getClientRects().length > 0; })()`, ms);
    await settle(); await sleep(250); await settle();
    return { icon: true, bar };
  };
  const barBottom = (kind, barSel) => ev(`(() => { const e = document.querySelector('.term-pane.tool-panel:not([hidden]) .tool-body[data-kind="${kind}"] ${barSel}');
    if (!e || !e.getClientRects().length) return null; const r = e.getBoundingClientRect(); return { b: r.bottom, h: r.height }; })()`);

  const KINDS = [
    { kind: 'terminal', name: 'Terminal', bar: '.term-context' },
    { kind: 'browser', name: 'Browser', bar: '.tool-browser-bar' },
    { kind: 'files', name: 'Files', bar: '.tool-crumbs' },
  ];
  for (const theme of ['light', 'dark']) {
    const loaded = await load(`chat/${chat.id}`, theme);
    check(`${theme}: the chat loads`, loaded && await until(`!!document.querySelector('.chat-page:not([data-host="dock"]) .chat-head')`));
    for (const k of KINDS) {
      const tag = `${theme} 1440, ${k.name}`;
      const opened = await openKind(k.kind, k.bar);
      check(`${tag}: its first bar shows`, opened.icon && opened.bar, JSON.stringify(opened));
      const s = await ev(STRIP);
      stripChecks(tag, s);
      const bar = await barBottom(k.kind, k.bar);
      check(`${tag}: its first bar's line meets the chat head's`, !!bar && !!s && !!s.chatHead && near(bar.b, s.chatHead.b),
        `bar ${JSON.stringify(bar)}, chat head ${s && s.chatHead && s.chatHead.b}`);
      await shot(`${LABEL}-${theme}-${k.kind}.png`);
    }
    const changes = await ev(`!!document.querySelector('.chat-tool-icons .tool-icon[data-tool-kind="changes"]')`);
    console.log(`note ${theme}: Changes ${changes ? 'has an icon but is not measured here' : 'is turned off (no icon): .tool-changes-bar is pinned in CSS only'}`);
  }

  // ---- the Design tab on a design chat (#design/<id> opens the design's own chat)
  for (const theme of ['light', 'dark']) {
    const tag = `${theme} 1440, Design`;
    await load(`design/${design.id}`, theme);
    const inChat = await until(`/^#chat\\//.test(location.hash) && !!document.querySelector('.chat-page:not([data-host="dock"]) .chat-head')`, 20000);
    const opened = inChat ? await openKind('design', '.dz-stage-head', 20000) : { icon: false, bar: false };
    check(`${tag}: the stage head shows in the panel`, opened.icon && opened.bar, JSON.stringify({ inChat, ...opened, hash: await ev('location.hash') }));
    const s = await ev(STRIP);
    stripChecks(tag, s);
    const bar = await barBottom('design', '.dz-stage-head');
    check(`${tag}: the stage head's line meets the chat head's`, !!bar && !!s && !!s.chatHead && near(bar.b, s.chatHead.b),
      `stage head ${JSON.stringify(bar)}, chat head ${s && s.chatHead && s.chatHead.b}`);
    await shot(`${LABEL}-${theme}-design.png`);
  }

  // ---- beside a page with no chat head (the project page's terminal opener): the strip still meets the top bar
  {
    const tag = 'light 1440, project page';
    await load(`projects/${encodeURIComponent(key)}`, 'light');
    const opener = await until(`!!document.querySelector('.term-opener') && document.querySelector('.term-opener').getClientRects().length > 0`, 15000);
    if (opener) await ev(`document.querySelector('.term-opener').click(); 1`);
    const open = opener && await until(`!!document.querySelector('.term-pane.tool-panel:not([hidden]) .tool-tab[aria-selected="true"]')`, 15000);
    await settle(); await sleep(250); await settle();
    check(`${tag}: the panel opens from the title row`, !!open, JSON.stringify({ opener, open }));
    stripChecks(tag, await ev(STRIP));
    await shot(`${LABEL}-light-project.png`);
  }

  // ---- beside a live run page: the strip meets the top bar; the first bars keep their content size, so their line
  // stays clear of the run bar's (.rd-bar is padding-sized; a 52px first bar would end one pixel above it)
  {
    const started = await api('/api/run', { projectDir: proj, prompt: 'Tidy the readme', workflowId: 'wf_default', mock: true });
    const runId = started && started.runId;
    check('the mock run starts', !!runId, JSON.stringify(started));
    // Its tools open once the run has a pipeline id (until then: "This run is starting"), as verify-chat-layout waits.
    let pipelineId = null;
    for (let i = 0; runId && i < 200 && !pipelineId; i += 1) {
      const r = await api(`/api/runs?projectDir=${encodeURIComponent(proj)}`).catch(() => null);
      const e = r && Array.isArray(r.live) ? r.live.find((x) => x.runId === runId) : null;
      if (e && e.id && e.id !== runId) pipelineId = e.id; else await sleep(150);
    }
    check('the mock run gets a pipeline id', !!pipelineId);
    if (pipelineId) {
      await load(`running/${runId}`, 'light');
      const RD_ICONS = '#run-detail .rd-bar-end > .tool-icons';   // the bar's end moves into the header beside the list
      const onPage = await until(`!!document.querySelector('#run-detail .rd .rd-bar')`, 20000);
      await until(`!!(window.__np && window.__np.getRun && window.__np.getRun(${JSON.stringify(runId)}) && window.__np.getRun(${JSON.stringify(runId)}).pipelineId)`, 20000);
      check('light 1440, run page: the run screen loads', onPage, await ev('location.hash'));
      for (const k of KINDS.filter((x) => x.kind !== 'terminal')) {
        const tag = `light 1440, run page, ${k.name}`;
        const opened = await openKind(k.kind, k.bar, 15000, RD_ICONS);
        check(`${tag}: its first bar shows`, opened.icon && opened.bar, JSON.stringify(opened));
        const s = await ev(STRIP);
        stripChecks(tag, s);
        const bar = await barBottom(k.kind, k.bar);
        const rd = await ev(`(() => { const r = document.querySelector('#run-detail .rd-bar').getBoundingClientRect(); return { b: r.bottom, h: r.height }; })()`);
        check(`${tag}: its first bar keeps its content size`, !!bar && bar.h < 52 - 2, `bar ${JSON.stringify(bar)}`);
        check(`${tag}: its line is not a near miss of the run bar's`, !!bar && !!rd && rd.h > 0 && (near(bar.b, rd.b) || Math.abs(bar.b - rd.b) > 2),
          `bar ${bar && bar.b}, run bar ${rd && rd.b}`);
        await shot(`${LABEL}-light-run-${k.kind}.png`);
      }
    }
  }

  // ---- the narrow full-screen sheet (below the 880px slide breakpoint: maximize is hidden there)
  {
    const tag = 'dark 800, sheet';
    await load(`chat/${chat.id}`, 'dark', 800);
    const opened = await openKind('terminal', '.term-context');
    const s = await ev(STRIP);
    check(`${tag}: the panel covers the window`, opened.icon && !!s && near(s.paneW, s.vw), JSON.stringify({ opened, w: s && s.paneW, vw: s && s.vw }));
    stripChecks(tag, s, { maxShown: false });
    await shot(`${LABEL}-dark-sheet-800.png`);
  }

  console.log(failures.length ? `${failures.length} failed` : 'all ok');
  console.log(`shots: ${SHOTS}`);
  await shutdown(failures.length && !REPORT_ONLY ? 1 : 0);
} catch (e) {
  console.error(e);
  await shutdown(1);
}
