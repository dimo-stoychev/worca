#!/usr/bin/env node
// tools/verify-sidebar-cdp.mjs — headless-Chrome proof of the sidebar that holds the chats (the sidebar merge): one
// scroll band between the fixed logo row and the fixed foot, the quick strip once the menu has scrolled out, the chats'
// sticky head with a reachable + New, project group heads on one line, ellipsized rows, the bottom fade, the icon rail
// with no chats and no strip, the phone drawer (it stays open on list controls and closes on a pick), the account popup
// that holds the moved pages (inside the window, scrolling, Settings reachable), no chats column on the Chat page, and
// the side column's dropdown list still working, and the menu's resize handle (drag, snap to the rail, a reload with no
// slide, keys, no handle where the rail is forced or on the phone). Dark and light, at 1440×900 and 1100×768.
// `worca ui start --mock` as a child on a free port, with a scratch HOME and WORCA_HOME. NOT part of `npm test`.
// Run: npm run verify:sidebar [-- --root DIR] [--label before|after] [--report-only]
//   --root DIR    the tree whose CLI is started and whose store seeds the chats (default: this repo)
//   --label NAME  the screenshot prefix (default after); shots go to $SIDEBAR_SHOTS or <tmp>/worca-sidebar-shots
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
// Two widths where the full sidebar shows: below 1081px the app forces the icon rail (the tablet tier), checked apart (6).
const SIZES = [[1440, 900], [1100, 768]];
const SCHEMES = ['dark', 'light'];
const SHOTS = process.env.SIDEBAR_SHOTS || path.join(tmpdir(), 'worca-sidebar-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const failures = [];
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  ${detail}`}`); if (!ok) failures.push(name); };

// Chrome is overridable so this proof also runs on a Linux CI runner (verify-run-monitor-cdp.mjs): CHROME_BIN picks
// the binary, and headless Chrome refuses to start as root without --no-sandbox, which CHROME_NO_SANDBOX=1 forces.
const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0
  ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }

let cli = null, chrome = null, home = null, profile = null;
const projects = [];
async function shutdown(code) {
  if (chrome) { try { chrome.kill('SIGKILL'); } catch { /* gone */ } }
  if (cli) { try { cli.kill('SIGTERM'); } catch { /* gone */ } }   // the CLI forwards SIGTERM to its server
  await sleep(300);
  for (const d of [home, profile, ...projects]) if (d) await rm(d, { recursive: true, force: true }).catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => shutdown(130));

try {
  // ---- a scratch HOME (settings) + WORCA_HOME (the DB), BEFORE any store import (the house rule)
  home = await mkdtemp(path.join(tmpdir(), 'worca-sidebar-home-'));
  const WH = path.join(home, '.worca-cc');
  await mkdir(WH, { recursive: true });
  const REAL_ENV = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };   // Chrome keeps the real HOME
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORCA_HOME: WH, WORCA_TEST_ALLOW_HOME_FALLBACK: '1' });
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
  const api = (p, body, method) => fetch(`${base}${p}`, { method: method || (body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', origin: base },
    body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
  // Before the first write: the answering server must be ours (a busy port would make another server take the writes).
  const s0 = await api('/api/settings');
  if (!String(s0 && s0.projectsRootDefault || '').startsWith(home) && !String(JSON.stringify(s0)).includes(home)) {
    console.error(`the server on ${port} is not this proof's (projectsRootDefault ${s0 && s0.projectsRootDefault})`); await shutdown(1);
  }

  // ---- seed: settings, two git projects, a run that needs you, the chats
  await api('/api/settings', { uiLevel: 'expert' });
  await api('/api/onboarding', { welcomeSeen: true });
  await api('/api/worca-level/ack', { what: 'welcome' });   // the level welcome is a second boot-time modal
  const mkProject = async (name) => {
    const dir = realpathSync(await mkdtemp(path.join(tmpdir(), `worca-sidebar-${name}-`)));
    projects.push(dir);
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
    execFileSync('git', ['-c', 'user.email=proof@worca.local', '-c', 'user.name=proof', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: dir });
    await api('/api/projects', { name, path: dir });
    return dir;
  };
  const alpha = await mkProject('alpha');
  const beta = await mkProject('beta');
  const started = await api('/api/run', { projectDir: alpha, prompt: 'Fix the login bug', workflowId: 'wf_default', mock: true, humanInLoop: true });
  if (!started || !started.runId) { console.error(`the mock run did not start: ${JSON.stringify(started)}\n${cliLog}`); await shutdown(1); }

  const store = await import(pathToFileURL(path.join(ROOT, 'src/core/ask/store.mjs')).href);
  const { projectKey } = await import(pathToFileURL(path.join(ROOT, 'src/core/store.mjs')).href);
  const LONG = 'Paginate the contacts search endpoint with a cursor and keep every filter working across pages';
  const chat = (title, context) => {
    const t = store.createThread({ title });
    store.appendMessage(t.id, { role: 'user', text: `About: ${title}` });
    store.appendMessage(t.id, { role: 'assistant', status: 'done', text: 'Done.' });
    if (context) store.updateThread(t.id, { context });
    return t.id;
  };
  const ids = [];
  for (const [dir, n] of [[alpha, 'Alpha'], [beta, 'Beta']]) {
    for (let i = 0; i < 8; i += 1) ids.push(chat(i === 0 && n === 'Alpha' ? LONG : `${n} chat ${i + 1}`, { pinned: true, projectKey: projectKey(dir) }));
  }
  for (let i = 0; i < 3; i += 1) ids.push(chat(`Loose chat ${i + 1}`, null));
  ids.push(chat('Team workspace chat', { pinned: true, workspaceId: 'wks-team-0000abcd' }));

  // ---- chrome + cdp (verify-run-monitor-cdp.mjs)
  profile = await mkdtemp(path.join(tmpdir(), 'worca-sidebar-profile-'));
  const CDP_PORT = await freePort();
  chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`,
    '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--force-color-profile=srgb',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', 'about:blank'],
  { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...REAL_ENV } });
  const chromeErr = [];
  chrome.stderr.on('data', (d) => { chromeErr.push(String(d)); if (chromeErr.length > 40) chromeErr.shift(); });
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
  if (!wsUrl) {
    console.error(chromeExit ? `no devtools target: chrome exited (code ${chromeExit.code}, signal ${chromeExit.signal})` : 'no devtools target after 60s');
    if (chromeErr.length) console.error(chromeErr.join('').trim().split('\n').slice(-15).join('\n'));
    await shutdown(1);
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  const pageErrors = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
    if (m.method === 'Runtime.exceptionThrown') pageErrors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text || 'exception');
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
  // Headless Chrome does not tick rAF on its own: force frames with a tiny capture.
  const kick = () => send('Page.captureScreenshot', { format: 'jpeg', quality: 1, clip: { x: 0, y: 0, width: 16, height: 16, scale: 1 } }, 15000).catch(() => null);
  const until = async (expr, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await ev(expr)) return true; await kick(); await sleep(150); }
    return false;
  };
  const settle = async () => { for (let i = 0; i < 3; i += 1) await kick(); await sleep(250); };
  await mkdir(SHOTS, { recursive: true });
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' }, 30000);
    await writeFile(path.join(SHOTS, `${LABEL}-${name}.png`), Buffer.from(data, 'base64'));
  };
  await send('Page.enable'); await send('Runtime.enable');
  const size = (w, h, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile });
  // One call for both features: a second call would clear the first (setEmulatedMedia replaces the whole list).
  const media = (scheme) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  let navN = 0;
  const open = async (hash, { collapsed = '0' } = {}) => {
    navN += 1;
    await send('Page.navigate', { url: `${base}/?p=${navN}#${hash}` });
    await until('document.readyState === "complete" && !!window.__np');
    await ev(`(() => { localStorage.setItem('worca-cc.sidebar.collapsed', ${JSON.stringify(collapsed)}); document.getElementById('welcome-modal')?.remove(); return 1; })()`);
    if (collapsed === '1') {
      navN += 1;
      await send('Page.navigate', { url: `${base}/?p=${navN}#${hash}` });
      await until('document.readyState === "complete" && !!window.__np');
      await ev(`document.getElementById('welcome-modal')?.remove(), 1`);
    }
    await until(`document.querySelectorAll('#side-chats a.runs-row').length >= 8`, 20000);
    await settle();
  };
  const R = `const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };`;

  for (const [W, H] of SIZES) {
    for (const scheme of SCHEMES) {
      const tag = `${W}x${H} ${scheme}`;
      await size(W, H);
      await media(scheme);
      await open('runs');
      // 1. Only #side-scroll scrolls: the logo row and the foot stay where they are.
      const before = await ev(`(() => { ${R} return { brand: R(document.querySelector('.sidebar .brand')), foot: R(document.querySelector('.side-foot')), quickShown: !document.getElementById('side-quick').hidden,
        sideScroll: getComputedStyle(document.querySelector('.sidebar')).overflowY }; })()`);
      check(`${tag}: at the top the quick strip is hidden`, before.quickShown === false);
      await ev(`(() => { const s = document.getElementById('side-scroll'); s.scrollTop = s.scrollHeight; s.dispatchEvent(new Event('scroll')); return 1; })()`);
      await settle();
      const after = await ev(`(() => { ${R} const s = document.getElementById('side-scroll'); const nav = s.querySelector(':scope > .nav'); const head = document.querySelector('#side-chats .side-chats-head');
        const quick = document.getElementById('side-quick'); const aside = document.querySelector('.sidebar');
        const btns = [...quick.querySelectorAll('button.side-quick-btn')].map(R);
        const newBtn = head && head.querySelector('.side-chats-new'); const nb = R(newBtn);
        const hit = nb ? document.elementFromPoint(nb.l + nb.w / 2, nb.t + nb.h / 2) : null;
        const kids = [...head.children].map(R); const overlap = kids.some((k, i) => i > 0 && k.l < kids[i - 1].r - 0.5);
        const title = head.querySelector('.runs-head-title');
        return { brand: R(document.querySelector('.sidebar .brand')), foot: R(document.querySelector('.side-foot')), band: R(s), headTop: R(head).t, overlap,
          titleWhole: !!title && title.scrollWidth <= title.clientWidth, headInside: kids.every((k) => k.r <= R(head).r + 0.5),
          scrolled: s.scrollTop, menuOut: ((s, nav) => nav.getBoundingClientRect().bottom - s.getBoundingClientRect().top - s.clientTop + s.scrollTop)(s, nav) <= s.scrollTop + 1, quickShown: !quick.hidden, quick: R(quick), aside: R(aside), btns,
          newHit: !!hit && (hit === newBtn || newBtn.contains(hit)), mask: getComputedStyle(s).maskImage || getComputedStyle(s).webkitMaskImage,
          underBottom: aside.classList.contains('under-bottom'), atEnd: s.scrollTop + s.clientHeight >= s.scrollHeight - 1 }; })()`);
      const same = (a, b) => Math.abs(a.t - b.t) <= 0.5 && Math.abs(a.h - b.h) <= 0.5;
      check(`${tag}: the band scrolled`, after.scrolled > 0, JSON.stringify(after.scrolled));
      check(`${tag}: 1. the logo row stays put`, same(before.brand, after.brand), JSON.stringify([before.brand, after.brand]));
      check(`${tag}: 1. the foot stays put`, same(before.foot, after.foot), JSON.stringify([before.foot, after.foot]));
      check(`${tag}: 1. the sidebar itself never scrolls`, before.sideScroll === 'hidden', before.sideScroll);
      // 2. The quick strip, once the menu is out of the band.
      check(`${tag}: 2. the menu scrolled out and the quick strip shows`, after.menuOut && after.quickShown, JSON.stringify([after.menuOut, after.quickShown]));
      check(`${tag}: 2. the strip sits under the logo row, above the band`, Math.abs(after.quick.t - after.brand.b) <= 1 && after.quick.b <= after.band.t + 1, JSON.stringify([after.brand, after.quick, after.band]));
      check(`${tag}: 2. its 4 buttons are 28px and inside the sidebar`, after.btns.length === 4 && after.btns.every((b) => b.h >= 28 && b.w >= 28 && b.l >= after.aside.l && b.r <= after.aside.r),
        JSON.stringify(after.btns));
      // 2. The boundary: 10px past the menu's bottom (in the band's own coordinates, never offsetTop, which counts from
      // <body>) the strip shows and stays shown over 8 frames (its own 36px must not hide it again); 10px before, hidden.
      for (const [d, want] of [[10, false], [-10, true]]) {
        // Headless Chrome ticks no frame on its own: each sample is one forced frame (kick), read from here.
        const MB = 'const s = document.getElementById("side-scroll"); const nav = s.querySelector(":scope > .nav"); const mb = nav.getBoundingClientRect().bottom - s.getBoundingClientRect().top - s.clientTop + s.scrollTop;';
        await ev(`(() => { const s = document.getElementById('side-scroll'); s.scrollTop = 0; s.dispatchEvent(new Event('scroll')); return 1; })()`);
        await settle();
        await ev(`(() => { ${MB} s.scrollTop = Math.round(mb) + (${d}); s.dispatchEvent(new Event('scroll')); return 1; })()`);
        const hidden = [];
        for (let i = 0; i < 8; i += 1) { await kick(); await sleep(40); hidden.push(await ev(`document.getElementById('side-quick').hidden`)); }
        const seen = { hidden, at: await ev(`(() => { ${MB} return [s.scrollTop, Math.round(mb)]; })()`) };
        check(`${tag}: 2. at the menu's bottom ${d > 0 ? '+' : ''}${d}px the strip is ${want ? 'hidden' : 'shown'} in all 8 frames`, seen.hidden.every((h) => h === want), JSON.stringify(seen));
      }
      await ev(`(() => { const s = document.getElementById('side-scroll'); s.scrollTop = s.scrollHeight; s.dispatchEvent(new Event('scroll')); return 1; })()`);
      await settle();
      // 3. The chats' head sticks to the band's top; + New is hit-testable there.
      check(`${tag}: 3. the chats head sticks to the scroll top`, Math.abs(after.headTop - after.band.t) <= 1, JSON.stringify([after.headTop, after.band.t]));
      check(`${tag}: 3. + New is on top at its centre`, after.newHit);
      check(`${tag}: 3. the head's title, search, View and + New sit side by side, none over another`, !after.overlap && after.headInside);
      check(`${tag}: 3. the title "Chats" shows whole`, after.titleWhole);
      // 5. The fade while more sits below (back to the middle first).
      await ev(`(() => { const s = document.getElementById('side-scroll'); s.scrollTop = Math.floor((s.scrollHeight - s.clientHeight) / 2); s.dispatchEvent(new Event('scroll')); return 1; })()`);
      await settle();
      const mid = await ev(`(() => { const s = document.getElementById('side-scroll'); const cs = getComputedStyle(s); return { under: document.querySelector('.sidebar').classList.contains('under-bottom'), mask: cs.maskImage || cs.webkitMaskImage }; })()`);
      check(`${tag}: 5. under-bottom draws a mask while more is below`, mid.under && mid.mask && mid.mask !== 'none', JSON.stringify(mid));
      await shot(`band-${W}-${scheme}`);
      // 4. Group heads on one line; a long title ellipsizes without growing its row.
      const g = await ev(`(() => { ${R} const heads = [...document.querySelectorAll('#side-chats .runs-sec-project > .runs-sec-head')];
        const one = heads.map((h) => { const parts = ['.runs-sec-ic', '.runs-sec-title', '.runs-count', '.runs-sec-chev'].map((s) => R(h.querySelector(s)));
          return { ok: parts.every(Boolean) && Math.max(...parts.map((p) => p.t + p.h / 2)) - Math.min(...parts.map((p) => p.t + p.h / 2)) <= 3, parts: parts.map((p) => p && Math.round(p.t)) }; });
        const rows = [...document.querySelectorAll('#side-chats a.runs-row')];
        const long = rows.find((a) => a.querySelector('.runs-row-title')?.textContent.startsWith('Paginate the contacts'));
        const short = rows.find((a) => a !== long && a.closest('.runs-sec-project'));
        const lt = long && long.querySelector('.runs-row-title');
        return { n: heads.length, one, ellipsis: !!lt && lt.scrollWidth > lt.clientWidth && getComputedStyle(lt).textOverflow === 'ellipsis',
          rowH: [long && R(long).h, short && R(short).h] }; })()`);
      check(`${tag}: 4. project group heads (2 projects, the workspace, No project)`, g.n >= 4, String(g.n));
      check(`${tag}: 4. each head's icon, name, count and chevron on one line`, g.one.every((x) => x.ok), JSON.stringify(g.one));
      check(`${tag}: 4. a long chat title ellipsizes`, g.ellipsis);
      check(`${tag}: 4. and its row keeps the short row's height`, g.rowH[0] && Math.abs(g.rowH[0] - g.rowH[1]) <= 0.5, JSON.stringify(g.rowH));
      // 9. The Chat page has no chats column.
      await open('chat');
      const nocol = await ev(`(() => { const a = document.querySelector('[data-chat-page] .chat-history'); const r = a && a.getBoundingClientRect();
        const t = document.querySelector('[data-chat-page] .chat-history-toggle'); return { aside: !a || r.width === 0 || getComputedStyle(a).display === 'none', toggle: !t || getComputedStyle(t).display === 'none' }; })()`);
      check(`${tag}: 9. no .chat-history box on the Chat page`, nocol.aside);
      check(`${tag}: 9. no History toggle in its head`, nocol.toggle);
      await shot(`chat-${W}-${scheme}`);
    }
  }

  // 6. The rail: no chats, no strip; the 6 icons and the avatar.
  await size(1440, 900); await media('dark');
  await open('runs', { collapsed: '1' });
  const rail = await ev(`(() => { const vis = (e) => !!e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none';
    return { collapsed: document.querySelector('.sidebar').classList.contains('collapsed'), chats: vis(document.getElementById('side-chats')), quick: vis(document.getElementById('side-quick')),
      icons: [...document.querySelectorAll('.nav > button[data-nav]')].filter(vis).map((b) => b.dataset.nav), avatar: vis(document.getElementById('side-acct')) }; })()`);
  check('6. the rail is on', rail.collapsed);
  check('6. the rail shows no chats and no quick strip', !rail.chats && !rail.quick, JSON.stringify(rail));
  check('6. the rail keeps its 6 icons and the avatar', rail.icons.join(',') === 'projects,workspaces,chat,runs,schedules,workflows' && rail.avatar, JSON.stringify(rail));
  await shot('rail');
  await ev(`localStorage.setItem('worca-cc.sidebar.collapsed', '0'), 1`);

  // 7. The phone drawer.
  await size(390, 844, true);
  await open('runs');
  await ev(`document.getElementById('mbar-menu').click(), 1`);
  await settle(); await sleep(400);
  const drawer = await ev(`(() => { const a = document.querySelector('.sidebar'); const r = a.getBoundingClientRect(); const row = document.querySelector('#side-chats a.runs-row'); const rr = row && row.getBoundingClientRect();
    return { open: document.body.classList.contains('nav-open'), inView: r.left >= -1 && r.right <= innerWidth + 1 && getComputedStyle(a).visibility === 'visible', row: !!rr && rr.width > 0 }; })()`);
  check('7. the drawer opens over the page', drawer.open && drawer.inView, JSON.stringify(drawer));
  check('7. the chats list shows in the drawer', drawer.row);
  await ev(`document.querySelector('#side-chats .runs-sec-project > .runs-sec-head').click(), 1`);
  await settle();
  check('7. folding a project group keeps the drawer open', await ev(`document.body.classList.contains('nav-open')`));
  await shot('drawer');
  const pick = await ev(`(() => { const a = [...document.querySelectorAll('#side-chats a.runs-row')].find((x) => x.dataset.rowKey.startsWith('chat:')); a.click(); return a.dataset.rowKey.slice(5); })()`);
  await until(`!document.body.classList.contains('nav-open')`, 5000);
  check('7. a chat pick closes the drawer', await ev(`!document.body.classList.contains('nav-open')`));
  check('7. and lands on the chat', await until(`location.hash === ${JSON.stringify(`#chat/${pick}`)}`, 5000), await ev('location.hash'));

  // 8. The account popup at 1280×620, Expert: inside the window, scrolling, Settings reachable.
  await size(1280, 620);
  await open('runs');
  await ev(`document.getElementById('side-acct').click(), 1`);
  await settle();
  const pop = await ev(`(() => { const m = document.getElementById('acct-menu'); const r = m.getBoundingClientRect(); const s = document.getElementById('acct-settings');
    s.scrollIntoView({ block: 'nearest' }); const sr = s.getBoundingClientRect(); const hit = document.elementFromPoint(sr.left + sr.width / 2, sr.top + sr.height / 2);
    return { shown: !m.hidden, inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5, scrolls: m.scrollHeight > m.clientHeight,
      pages: [...m.querySelectorAll('.mi-page')].filter((b) => getComputedStyle(b).display !== 'none').length, settings: !!hit && (hit === s || s.contains(hit)) }; })()`);
  check('8. the popup opens inside the window', pop.shown && pop.inside, JSON.stringify(pop));
  check('8. it scrolls on a short window', pop.scrolls);
  check('8. it lists the moved pages at Expert (Requirements is a Labs page: off here)', pop.pages === 6, String(pop.pages));
  check('8. Settings scrolls into view and is clickable', pop.settings);
  await shot('popup');
  await ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })), 1`);

  // 10. The side column's dropdown list still works.
  await size(1440, 900);
  await open('runs');
  await ev(`document.getElementById('topnav-ask').click(), 1`);
  await until(`!!document.querySelector('#ask-side [data-ask-side-thread]') && document.querySelector('#ask-side [data-chat-page]')?.dataset.host === 'dock'`, 10000);
  await settle(); await sleep(400);
  await ev(`document.querySelector('#ask-side [data-ask-side-thread]').click(), 1`);
  check('10. the side column opens its dropdown with rows', await until(`document.querySelectorAll('#ask-side [data-chat-history] a.runs-row').length > 0`, 10000));
  check('10. its list keeps the chats-* ids, the sidebar\'s side-chats-*', await ev(`!!document.querySelector('#ask-side #chats-list') && !!document.querySelector('#side-chats #side-chats-list')`));
  await shot('dock');

  // 11. The menu's width: the drag handle on its right edge, the live snap to the rail, the remembered width, the keys,
  // and no handle where the rail is forced (tablets, the Ask column folding the menu) or on the phone drawer. Motion
  // stays on here (no reduced-motion emulation): a reload must not slide the menu from 224px.
  const motion = (scheme) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const sideRect = () => ev(`(() => { const a = document.querySelector('.sidebar'); const r = a.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, h: r.height, w: r.width, collapsed: a.classList.contains('collapsed') }; })()`);
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
  // Press 2px inside the right edge, then move so the menu's edge (not the pointer) lands on each target width.
  const dragEdge = async (targets, { release = true } = {}) => {
    const r = await sideRect();
    const x0 = r.r - 2, y = r.t + r.h / 2;
    await mouse('mousePressed', x0, y, 1);
    for (const w of targets) { await mouse('mouseMoved', x0 + (w - r.w), y, 1); await kick(); }
    if (release) await mouse('mouseReleased', x0 + (targets[targets.length - 1] - r.w), y, 0);
    await settle();
  };
  await size(1440, 900); await motion('dark');
  await open('runs');
  await ev(`(() => { localStorage.setItem('worca-cc.askSide.open', '0'); localStorage.removeItem('worca-cc.sidebar.width'); return 1; })()`);
  await open('runs');
  const edge = await ev(`(() => { const r = document.querySelector('.sidebar').getBoundingClientRect(); const h = document.elementFromPoint(r.right - 2, r.top + r.height / 2);
    return { hit: !!h && h.classList.contains('side-resize'), w: r.width }; })()`);
  check('11a. the menu\'s right edge is the resize handle', edge.hit && Math.abs(edge.w - 224) <= 1, JSON.stringify(edge));
  await dragEdge([260, 300]);
  const a = await sideRect();
  check('11a. a mouse drag from the edge sets the width to 300', Math.abs(a.w - 300) <= 1 && !a.collapsed, JSON.stringify(a));
  check('11a. and stores it on release', await ev(`localStorage.getItem('worca-cc.sidebar.width')`) === '300');
  await shot('side-resize-300');

  const boot = await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__sideTransitions = 0; addEventListener('transitionrun', (e) => { if (e.target && e.target.classList && e.target.classList.contains('sidebar')) window.__sideTransitions += 1; }, true);` });
  navN += 1;
  await send('Page.navigate', { url: `${base}/?p=${navN}#runs` });
  await until('document.readyState === "complete" && !!window.__np');
  const firstW = await ev(`document.querySelector('.sidebar').getBoundingClientRect().width`);
  await settle(); await sleep(400);
  const runs = await ev('window.__sideTransitions');
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: boot.identifier });
  await ev(`document.getElementById('welcome-modal')?.remove(), 1`);
  check('11b. a reload shows the remembered 300px at once', Math.abs(firstW - 300) <= 1, String(firstW));
  check('11b. and the menu does not slide in from 224px', runs === 0, String(runs));

  await dragEdge([200, 120], { release: false });
  const c1 = await ev(`(() => { const a = document.querySelector('.sidebar'); const t = document.getElementById('side-toggle');
    return { collapsed: a.classList.contains('collapsed'), w: a.getBoundingClientRect().width, key: localStorage.getItem('worca-cc.sidebar.collapsed'), label: t.getAttribute('aria-label') }; })()`);
  check('11c. a drag under 140px folds the menu to the 60px rail as the compact button does', c1.collapsed && Math.abs(c1.w - 60) <= 1 && c1.key === '1' && c1.label === 'Expand menu', JSON.stringify(c1));
  {
    const r = await ev(`(() => { const r = document.querySelector('.sidebar').getBoundingClientRect(); return { l: r.left, y: r.top + r.height / 2 }; })()`);
    // The drag started 2px inside a 300px edge; the same offset carries over the snap.
    await mouse('mouseMoved', r.l + 250 - 2, r.y, 1); await settle();
    await mouse('mouseReleased', r.l + 250 - 2, r.y, 0); await settle();
  }
  const c2 = await sideRect();
  check('11c. back out to 250 in the same drag unfolds it at 250', !c2.collapsed && Math.abs(c2.w - 250) <= 1, JSON.stringify(c2));
  await shot('side-resize-250');

  await dragEdge([120]);
  const railW = await sideRect();
  check('11d. a drag released on the rail leaves the rail', railW.collapsed && Math.abs(railW.w - 60) <= 1, JSON.stringify(railW));
  check('11d. and keeps the stored width', await ev(`localStorage.getItem('worca-cc.sidebar.width')`) === '250');
  await dragEdge([100, 150, 260]);
  const d = await sideRect();
  check('11d. from the rail a drag to 260 unfolds the menu at 260', !d.collapsed && Math.abs(d.w - 260) <= 1, JSON.stringify(d));
  check('11d. and stores 260', await ev(`localStorage.getItem('worca-cc.sidebar.width')`) === '260');

  await ev(`document.querySelector('.side-resize').focus(), 1`);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
  await settle(); await sleep(300);
  const e1 = await sideRect();
  check('11e. the focused handle: ArrowRight widens the menu by 16px', Math.abs(e1.w - 276) <= 1, JSON.stringify(e1));

  const handleGone = () => ev(`(() => { const h = document.querySelector('.side-resize'); return !!h && h.offsetParent === null; })()`);
  // The tablet tier is 761-1080px (1100 still shows the full menu, as SIZES above says).
  await size(1000, 768); await settle(); await sleep(300);
  check('11f. on a tablet (1000px) the rail is forced and the handle is not rendered', await ev(`document.querySelector('.sidebar').classList.contains('collapsed')`) && await handleGone());

  await size(1280, 900); await settle();
  await ev(`document.getElementById('topnav-ask').click(), 1`);
  await until(`document.body.classList.contains('ask-side-rail')`, 10000);
  await settle();
  check('11g. at 1280 with the Ask column folding the menu the handle is not rendered', await ev(`document.body.classList.contains('ask-side-rail')`) && await handleGone());
  await ev(`document.getElementById('topnav-ask').click(), 1`);
  await settle();

  await ev(`localStorage.setItem('worca-cc.sidebar.width', '400'), 1`);
  await size(390, 844, true);
  await open('runs');
  await ev(`document.getElementById('mbar-menu').click(), 1`);
  await settle(); await sleep(400);
  const h = await sideRect();
  check('11h. the phone drawer keeps min(224px, 86vw) with 400 stored', Math.abs(h.w - Math.min(224, 0.86 * 390)) <= 1, JSON.stringify(h));
  check('11h. and has no handle', await handleGone());
  await ev(`document.getElementById('mbar-menu').click(), 1`);
  await ev(`(() => { localStorage.setItem('worca-cc.sidebar.collapsed', '0'); localStorage.removeItem('worca-cc.sidebar.width'); return 1; })()`);
  await size(1440, 900); await media('dark');

  check('no page errors or exceptions', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
} catch (e) {
  console.error(e);
  failures.push(`threw: ${e.message}`);
}
console.log(`\n${failures.length ? `${failures.length} FAILED` : 'all passed'}; screenshots in ${SHOTS}`);
await shutdown(failures.length && !REPORT_ONLY ? 1 : 0);
