#!/usr/bin/env node
// tools/verify-setup-guide-cdp.mjs — headless-Chrome proof of the setup guide (ui/public/setup-assistant/*.mjs; the new
// setup guide plan, Task 13). A fresh scratch home (no project, no run, welcomeSeen unset), the server in this process
// with the detect probes fixed and the role test held, and raw CDP drives Chrome through the first-start walk once:
// every step is checked at 1440x900, then resized in place to 390x844 and checked again. Each check prints ok/FAIL;
// the tool exits 1 on any failure. It writes the shots (light at both widths, one dark set) a person compares with the
// design boards to SETUP_GUIDE_SHOTS (default a mkdtemp folder, printed). The proof checks layout and behaviour, not pixels.
// NOT part of `npm test`: it needs Chrome. CI's cdp job runs it.
// Run: npm run verify:setup-guide [-- --root DIR] [--report-only]
//   --root DIR     the tree whose server is used and whose ui/public is served (default: this repo)
//   --report-only  print the failed checks but exit 0
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { auditButtons, auditType, BUTTON_SPEC, TYPE_SPEC } from './button-audit.mjs';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('--root', fileURLToPath(new URL('..', import.meta.url))));
const REPORT_ONLY = process.argv.includes('--report-only');
const fromRoot = (rel) => pathToFileURL(path.join(ROOT, rel)).href;

const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);

const made = [];   // every temp folder this run created (removed by exact path at the end; the shots stay)
let chrome = null; let srv = null; const failures = []; let finishing = false;
let release = null;   // lets the held role tests answer
async function shutdown(code) {
  try { release?.(); } catch { /* released */ }
  try { if (chrome) process.kill(-chrome.pid, 'SIGKILL'); } catch { /* gone */ }
  try { if (srv) await new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }); } catch { /* closed */ }
  for (const d of made) { try { await rm(d, { recursive: true, force: true }); } catch { /* kept */ } }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) {
  process.on(sig, (e) => { if (e && e.stack) console.error(e.stack); else if (e && typeof e !== 'string') console.error(e); shutdown(1); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One check: `n` is its id (C1-C15). */
function check(n, what, ok, detail = '') {
  const name = `${n}. ${what}`;
  if (ok) log(`ok   ${name}`);
  else { failures.push(name); log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
  return !!ok;
}
async function finish() {
  if (finishing) return;
  finishing = true;
  log(failures.length ? `${failures.length} check(s) failed:\n  ${failures.join('\n  ')}` : 'all checks passed');
  console.log(`shots: ${SHOTS}`);
  await shutdown(failures.length && !REPORT_ONLY ? 1 : 0);
}
const scratch = async (prefix) => { const d = await mkdtemp(path.join(tmpdir(), prefix)); made.push(d); return d; };

// ---- the step titles, read from the guide's own source (its TITLES table), never retyped here.
const TITLES = {};
{
  const src = await readFile(path.join(ROOT, 'ui/public/setup-assistant/guide.mjs'), 'utf8');
  const block = /const TITLES = Object\.freeze\(\{([\s\S]*?)\n\}\);/.exec(src);
  for (const m of (block ? block[1] : '').matchAll(/^\s*(\w+): \['((?:[^'\\]|\\.)*)'/gm)) TITLES[m[1]] = m[2].replace(/\\(.)/g, '$1');
}

// ---- the home: fresh (no project, no run, welcomeSeen unset). HOME holds settings.json, WORCA_HOME/.worca-cc the DB.
const SHOTS = process.env.SETUP_GUIDE_SHOTS ? path.resolve(process.env.SETUP_GUIDE_SHOTS) : await mkdtemp(path.join(tmpdir(), 'worca-sg-shots-'));
await mkdir(SHOTS, { recursive: true });
const home = await scratch('worca-sg-home-');
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = path.join(home, 'w');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
// /api/proxy/status and the model sources read these: none may leak in from the shell.
for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY']) { delete process.env[k]; delete process.env[k.toLowerCase()]; }
for (const k of ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY', 'E2B_API_KEY']) delete process.env[k];

const { server, _testing } = await import(fromRoot('ui/server.mjs'));
srv = server;
// The detect probes: every key set (a missing one reads "Couldn't check this."). Claude installed and signed in; git
// ok, gh missing, direct ok, Docker down; Claude Code and Codex ready, Cursor needs a sign-in, the rest missing; no
// proxy, no Ollama, no API key, no E2B key, no team setup.
const fast = (v) => async () => v;
const engine = (name, label, ready, cause) => ({ name, label, ready, reason: ready ? null : cause === 'signin' ? 'not signed in' : 'not installed', ...(cause ? { cause } : {}) });
_testing.setSetupProbes({
  claude: fast({ ready: true, bin: 'claude', hint: null, auth: 'signed-in', connected: true }),
  git: fast({ available: true, version: '2.47.0', reason: 'ok' }),
  gh: fast({ installed: false, signedIn: false }),
  sourceEnv: () => ({}),
  processEnv: () => ({}),
  direct: fast(true),
  engines: fast([engine('claude', 'Claude Code', true), engine('codex', 'OpenAI Codex', true), engine('cursor', 'Cursor', false, 'signin'),
    ...[['copilot', 'GitHub Copilot'], ['gemini', 'Antigravity'], ['goose', 'Goose'], ['opencode', 'OpenCode'], ['qwen', 'Qwen Code']]
      .map(([n, l]) => engine(n, l, false, 'missing'))]),
  ollama: fast(null),
  teamSetup: () => ({ found: false, path: path.join(home, '.worca-cc', 'team-setup.json') }),
  docker: fast({ state: 'down', server: 'Docker on this machine (context default)' }),
  e2b: fast({ keySet: false, installed: false, server: 'E2B Cloud' }),
});
// The role test waits until the walk releases it, so the Applying rows stay on screen; then every test answers ok.
let released = false; const held = []; const tested = [];
release = () => { released = true; while (held.length) held.shift()(); };
_testing.setSetupDeps({ testModel: (id) => { tested.push(id); return released ? { ok: true } : new Promise((r) => held.push(() => r({ ok: true }))); } });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
// The answering server is this process's and the home is fresh.
{
  const r = await (await fetch(`${base}/api/onboarding`)).json();
  if (r.fresh !== true) { console.error(`the home is not fresh: ${JSON.stringify(r)}`); await shutdown(1); }
}
log(`server ${base} (root ${ROOT})`);

// ---- chrome + cdp
const profile = await scratch('worca-sg-profile-');
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900',
  '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', 'about:blank'], { stdio: 'ignore', detached: true });
let wsUrl = null;
for (const end = Date.now() + 60_000; !wsUrl && Date.now() < end;) {
  try {
    const port = (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim();
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) wsUrl = page.webSocketDebuggerUrl; else await sleep(200);
  } catch { await sleep(250); }
}
if (!wsUrl) { console.error('no devtools target after 60s'); await shutdown(1); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0; const pending = new Map(); const errors = [];
let applyRequest = null;   // the requestId of the guide's POST /api/setup/apply that answered 202
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Network.responseReceived' && /\/api\/setup\/apply$/.test(m.params.response.url) && m.params.response.status === 202) applyRequest = m.params.requestId;
};
function cdp(method, params = {}, ms = 20000) {
  const id = ++msgId;
  return new Promise((res, rej) => {
    const to = setTimeout(() => { pending.delete(id); rej(new Error(`CDP TIMEOUT ${method}`)); }, ms);
    pending.set(id, { res: (v) => { clearTimeout(to); res(v); }, rej: (er) => { clearTimeout(to); rej(er); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`EVAL: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n${expr}`);
  return r.result.value;
}
async function waitFor(expr, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return true; await sleep(120); }
  throw new Error(`timed out waiting for ${what}`);
}
const tryWait = (expr, ms = 15000) => waitFor(expr, '', ms).then(() => true, () => false);
const settle = () => ev('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(true), 60))))');
const q = (css) => `document.querySelector(${JSON.stringify(css)})`;
/** A real click (mouse moved, pressed, released) at the middle of the element `expr` evaluates to. */
async function click(expr) {
  const p = await ev(`(() => { const e = ${expr}; if (!e) return null; e.scrollIntoView({ block: 'center' });
    const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!p) throw new Error(`nothing to click: ${expr}`);
  await clickAt(p.x, p.y);
}
async function clickAt(x, y) {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  await settle();
}
async function press(key, code, vk, modifiers = 0) {
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers });
  await settle();
}
const clearToasts = async () => { await ev("document.getElementById('toasts')?.replaceChildren();0"); await settle(); };
async function shot(name) {
  await clearToasts();
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  const file = path.join(SHOTS, `${name}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  log(`shot ${file}`);
}
async function scheme(dark) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
}
async function size(w, h) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 760 });
  await settle();
}
const W = { wide: [1440, 900], narrow: [390, 844] };

const CARD = '#setup-modal .sg-card';
const stepNow = () => ev(`${q('#setup-modal .sg-body')}?.dataset.step ?? null`);
/** The step is on screen with its answers loaded and nothing out (the nav is enabled again). */
const onStep = (id, ms = 15000) => tryWait(`(() => { const b = ${q('#setup-modal .sg-body')}; return !!b && b.dataset.step === ${JSON.stringify(id)}
  && !b.querySelector('.sg-load') && [...document.querySelectorAll('#setup-modal .sg-nav-step')].every((n) => !n.disabled); })()`, ms);
const navTo = async (id) => { await click(`${q('#setup-modal .sg-nav')}.querySelector('[data-step="${id}"]')`); return onStep(id); };
const primary = () => click(q('#setup-modal .sg-foot .sg-primary'));
const BUTTON_AUDIT = `(${auditButtons})(${q(CARD)}, ${JSON.stringify(BUTTON_SPEC)}, null)`;
const TYPE_AUDIT = `(${auditType})(${q(CARD)}, ${JSON.stringify(TYPE_SPEC)}, null)`;

await cdp('Page.enable'); await cdp('Runtime.enable'); await cdp('Network.enable');
await scheme(false);
await size(...W.wide);

// ---- C1, C4, C6, C7: the card, overflow, the foot buttons, the audits.
async function cardFits(at) {
  const g = await ev(`(() => { const c = ${q(CARD)}; if (!c) return null; const m = c.parentElement; const r = c.getBoundingClientRect(); const ms = getComputedStyle(m);
    const inner = m.clientWidth - parseFloat(ms.paddingLeft) - parseFloat(ms.paddingRight) - parseFloat(getComputedStyle(c).marginLeft) - parseFloat(getComputedStyle(c).marginRight);
    return { w: r.width, left: r.left, right: r.right, vw: innerWidth, inner }; })()`);
  const ok = !!g && (at === 1440 ? Math.abs(g.w - 920) <= 1
    : g.left >= -0.5 && g.right <= g.vw + 0.5 && Math.abs(g.w - Math.min(920, g.inner)) <= 1 && g.w < g.vw + 0.5);
  check('C1', `${at}px: the card is ${at === 1440 ? '920px wide' : 'the viewport minus its margins'}`, ok, JSON.stringify(g));
}
async function noOverflow(at, where) {
  const o = await ev(`(() => { const b = ${q('#setup-modal .sg-body')}; const f = ${q('#setup-modal .sg-foot')}; if (!b || !f) return null;
    const one = (e) => ({ sw: e.scrollWidth, cw: e.clientWidth }); return { body: one(b), scroller: one(b.parentElement), foot: one(f) }; })()`);
  check('C4', `${where}, ${at}px: no horizontal overflow in .sg-body, its scroller or the foot`,
    !!o && Object.values(o).every((x) => x.sw <= x.cw), JSON.stringify(o));
}
async function footButtons(at, where) {
  await clearToasts();
  const ids = await ev(`[...document.querySelectorAll('#setup-modal .sg-foot button')].filter((b) => b.getClientRects().length).map((b, i) => (b.dataset.sgProof = String(i)))`);
  const hits = [];
  for (const id of ids) {
    hits.push(await ev(`(() => { const b = document.querySelector('#setup-modal .sg-foot [data-sg-proof="${id}"]'); b.scrollIntoView({ block: 'nearest' });
      const r = b.getBoundingClientRect(); const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { text: b.textContent, r: [r.left, r.top, r.right, r.bottom], hit: !!h && (h === b || b.contains(h)) }; })()`));
  }
  const overlap = hits.some((a, i) => hits.some((b, j) => j > i && a.r[0] < b.r[2] - 0.5 && b.r[0] < a.r[2] - 0.5 && a.r[1] < b.r[3] - 0.5 && b.r[1] < a.r[3] - 0.5));
  check('C6', `${where}, ${at}px: the foot buttons never overlap, each is the hit at its centre`,
    hits.length > 0 && !overlap && hits.every((h) => h.hit), JSON.stringify(hits.map((h) => [h.text, h.hit, h.r.map(Math.round)])));
}
async function audits(at, where) {
  await clearToasts();
  const has = await ev(`!!${q(CARD)} && ${q(CARD)}.querySelectorAll('button').length > 0`);
  const b = has ? await ev(BUTTON_AUDIT) : null; const t = has ? await ev(TYPE_AUDIT) : null;
  check('C7', `${where}, ${at}px: auditButtons and auditType report nothing in the card`, has && b.length === 0 && t.length === 0,
    JSON.stringify({ buttons: (b || []).slice(0, 6), type: (t || []).slice(0, 6) }));
}

// ---- C2, C3: the nav and the title.
let navButtons = 6;   // a direct first start needs no Network answer, so its nav leaves Network out; Run setup shows all 7
async function navAndTitle(id, at, name) {
  const n = await ev(`(() => { const s = [...document.querySelectorAll('#setup-modal nav.sg-nav button.sg-nav-step')].filter((b) => b.getClientRects().length);
    return { n: s.length, tops: [...new Set(s.map((b) => Math.round(b.getBoundingClientRect().top)))], current: s.filter((b) => b.getAttribute('aria-current') === 'step').map((b) => b.dataset.step),
      title: ${q('#setup-modal h2#setup-title')}?.textContent ?? null }; })()`);
  check('C2', `${id}, ${at}px: the nav holds ${navButtons} buttons on one row; "${id}" has aria-current="step"`,
    n.n === navButtons && n.tops.length === 1 && JSON.stringify(n.current) === JSON.stringify([id]), JSON.stringify(n));
  const want = (TITLES[id] || '').replace('{name}', name);
  check('C3', `${id}, ${at}px: h2#setup-title is "${want}"`, !!TITLES[id] && n.title === want, JSON.stringify({ got: n.title, want }));
}

// ---- C8: a real Tab lands on a control with a visible :focus-visible outline.
async function tabRing(id, at) {
  await press('Tab', 'Tab', 9);
  const f = await ev(`(() => { const a = document.activeElement; const cs = getComputedStyle(a);
    return { inCard: !!a && a !== ${q(CARD)} && ${q(CARD)}.contains(a), tag: a.tagName + '.' + [...a.classList].join('.'), visible: a.matches(':focus-visible'),
      style: cs.outlineStyle, w: parseFloat(cs.outlineWidth) }; })()`);
  check('C8', `${id}, ${at}px: Tab moves focus to a control in the card with a visible :focus-visible outline`,
    f.inCard && f.visible && f.style !== 'none' && f.w > 0, JSON.stringify(f));
}

// ---- C9: Escape after an edit asks "Discard changes?"; Keep editing returns to the step.
const DISCARD = `[...document.querySelectorAll('dialog.discard-modal')].find((d) => d.open && d.querySelector('h2')?.textContent === 'Discard changes?')`;
async function discardKeep(id, at) {
  await press('Escape', 'Escape', 27);
  const ask = await tryWait(`!!(${DISCARD})`, 5000);
  if (ask) await click(`(${DISCARD}).querySelector('.discard-keep')`);
  const back = ask && await tryWait(`!(${DISCARD}) && !!${q(CARD)} && ${q('#setup-modal .sg-body')}?.dataset.step === ${JSON.stringify(id)}`, 5000);
  check('C9', `${id}, ${at}px: Escape after an edit opens "Discard changes?"; Keep editing returns`, ask && back, JSON.stringify({ ask, back, step: await stepNow() }));
}

// ---- C10: Welcome's needs-a-look rows, Harness's cards and its missing row stay inside the card at 390.
async function insideCard(id, sel, what) {
  const r = await ev(`(() => { const c = ${q(CARD)}.getBoundingClientRect(); const s = [...document.querySelectorAll(${JSON.stringify(`#setup-modal ${sel}`)})].filter((e) => e.getClientRects().length);
    return { n: s.length, out: s.filter((e) => { const r = e.getBoundingClientRect(); return r.left < c.left - 0.5 || r.right > c.right + 0.5; }).map((e) => e.textContent.slice(0, 30)) }; })()`);
  check('C10', `${id}, 390px: ${what} stay inside the card`, r.n > 0 && r.out.length === 0, JSON.stringify(r));
}

// ---- C11: Quick jobs' picker menu opens inside the viewport; with `pick`, another model is picked.
const QUICK = `${q('#setup-modal')}.querySelector('button.sg-role-pick[data-value="claude.quick"]')`;
const MENU = `[...document.querySelectorAll('.mdl-pick-pop[role="menu"]')].find((m) => m.getClientRects().length)`;
async function rolePicker(at, { pick = false } = {}) {
  // The role menus belong to the third choice.
  if (!(await ev(`!!${QUICK}`))) { await click(q('#setup-modal input.sg-opt-radio[value="each"]')); await settle(); }
  await click(QUICK);
  const open = await tryWait(`!!(${MENU})`, 5000);
  const m = open ? await ev(`(() => { const r = (${MENU}).getBoundingClientRect(); return { r: [r.left, r.top, r.right, r.bottom].map(Math.round), vw: innerWidth, vh: innerHeight }; })()`) : null;
  check('C11', `roles, ${at}px: the Quick jobs picker menu opens and stays inside the viewport`,
    open && m.r[0] >= 0 && m.r[1] >= 0 && m.r[2] <= m.vw && m.r[3] <= m.vh, JSON.stringify(m));
  if (!open) return null;
  if (!pick) {
    await click(QUICK);   // the trigger again toggles it closed (an Escape here could reach a clean guide)
    if (!(await tryWait(`!(${MENU})`, 3000))) await clickAt(4, 4);
    return null;
  }
  // Another model: one no role card names yet, so Review can show the pick by its label.
  const used = await ev(`[...document.querySelectorAll('#setup-modal .sg-role-pick .sg-role-model')].map((e) => e.textContent)`);
  const target = await ev(`(() => { const used = ${JSON.stringify(used)};
    const items = [...(${MENU}).querySelectorAll('[role="menuitem"]')].filter((b) => b.getClientRects().length && !b.disabled && b.getAttribute('aria-disabled') !== 'true'
      && !b.hasAttribute('data-ticked') && b.classList.contains('ask-model-item') && !/^(No model|Let )/.test(b.textContent.trim()) && !used.some((u) => b.textContent.includes(u)));
    if (!items.length) return null; items[0].dataset.sgProof = 'pick'; return items[0].textContent.trim(); })()`);
  if (!target) { check('C11', `roles, ${at}px: the menu offers another model`, false, JSON.stringify(used)); return null; }
  await click(`(${MENU}).querySelector('[data-sg-proof="pick"]')`);
  await tryWait(`!(${MENU})`, 3000);
  const label = await ev(`${QUICK}?.querySelector('.sg-role-model')?.textContent ?? null`);
  check('C11', `roles, ${at}px: picking "${target}" sets Quick jobs to it`, !!label && label !== used[2] && target.includes(label), JSON.stringify({ used, target, label }));
  return label;
}

// ---- every step: the checks at 1440, then at 390 (resized in place), then back to 1440.
const visited = [];
async function stepChecks(id, name) {
  visited.push(id);
  for (const at of [1440, 390]) {
    await size(...(at === 1440 ? W.wide : W.narrow));
    await cardFits(at);
    await navAndTitle(id, at, name);
    await noOverflow(at, id);
    if (id === 'models') {
      const c = await ev(`(() => { const l = ${q('#setup-modal .sg-provs')}; if (!l) return null; const r = l.getBoundingClientRect();
        return { w: Math.round(r.width), heads: [...l.querySelectorAll('.sg-src')].map((h) => { const x = h.getBoundingClientRect(); return [Math.round(x.left), Math.round(x.right)]; }), box: [Math.round(r.left), Math.round(r.right)] }; })()`);
      check('C5', `models, ${at}px: each provider row fills the list`, !!c && c.heads.length > 0 && c.heads.every((h) => h[0] >= c.box[0] && h[1] <= c.box[1] && h[1] - h[0] >= c.w - 3), JSON.stringify(c));
    }
    await footButtons(at, id);
    await audits(at, id);
    await tabRing(id, at);
    await discardKeep(id, at);
    if (at === 390 && id === 'welcome') await insideCard(id, '.sg-look-card', 'the needs-a-look rows');
    if (at === 390 && id === 'harness') await insideCard(id, ':is(.sg-hc,.sg-missing)', 'the harness cards and the missing row');
    if (id === 'roles') await rolePicker(at);
    await ev(`${q('#setup-modal .sg-body')}.parentElement.scrollTop = 0;0`);
    await shot(`${id}-${at}`);
  }
  await size(...W.wide);
}

// ================================ the first start ================================
// #new on a fresh home: the app opens the guide by itself (entry 'first').
await cdp('Page.navigate', { url: `${base}/?p=1#new` });
if (!check('C0', '#new on a fresh home opens the guide on Welcome', await onStep('welcome', 30000), JSON.stringify(await ev(`({ hash: location.hash, modal: !!${q('#setup-modal')} })`)))) await finish();
const name = await ev(`import('/setup-assistant/answers.mjs').then((m) => m.harnessName('claude'))`);
const steps = await ev(`import('/setup-assistant/answers.mjs').then((m) => m.GUIDE_STEPS.map((s) => s.id))`);

// The edit first (the walk's C11 pick), so every step's Escape has a change to discard: Roles, the picker at 1440,
// then at 390 the pick of another Quick jobs model.
await navTo('roles');
await rolePicker(1440);
await size(...W.narrow);
const picked = await rolePicker(390, { pick: true });
await size(...W.wide);
await navTo('welcome');

// The walk: Welcome, Start (a direct network on a first start goes on to Harness, and the nav leaves Network out), then
// Continue through to Review. Network is checked from Run setup below.
await stepChecks('welcome', name);
await primary();
const afterStart = await onStep('harness') ? 'harness' : await stepNow();
for (const id of ['harness', 'models', 'roles', 'prefs', 'review']) {
  if (!(await onStep(id))) { check('C12', `Continue reaches ${id}`, false, String(await stepNow())); break; }
  await stepChecks(id, name);
  if (id !== 'review') await primary();
}
const reviewRoles = await ev(`[...document.querySelectorAll('#setup-modal table.sg-review tr[data-step="roles"]')].map((r) => r.textContent).join(' | ')`);
check('C12', `the walk Start → … → Review reaches every step and keeps the Quick jobs pick "${picked}"`,
  afterStart === 'harness' && JSON.stringify([...new Set(visited)].sort()) === JSON.stringify(steps.filter((s) => s !== 'network').sort()) && !!picked && reviewRoles.includes(picked),
  JSON.stringify({ afterStart, visited, steps, picked, reviewRoles }));

// ================================ Apply, Applying, Ready ================================
{
  const sw = await ev(`${q('#setup-modal input.sg-test-roles')}?.checked ?? null`);
  const label = await ev(`${q('#setup-modal .sg-foot .sg-primary')}?.textContent ?? null`);
  await primary();
  const applying = await tryWait(`${q('#setup-modal .sg-body')}?.dataset.step === 'apply' && document.querySelectorAll('#setup-modal ul.sg-apply li.sg-row').length > 0`, 15000);
  await tryWait(`!!${q('#setup-modal ul.sg-apply li.sg-row:first-child[data-state="running"] .mk-phase-spin')}`, 10000);
  let jobSteps = null;
  if (applyRequest) { try { jobSteps = JSON.parse((await cdp('Network.getResponseBody', { requestId: applyRequest })).body).steps; } catch { jobSteps = null; } }
  const rows = await ev(`[...document.querySelectorAll('#setup-modal ul.sg-apply li.sg-row')].map((li) => ({ step: li.dataset.step, state: li.dataset.state, spin: !!li.querySelector('.mk-phase-spin') }))`);
  check('C13', 'Apply (with "Test models after applying" on) shows one li.sg-row per job step, a spinner on the first, while the role test is held',
    sw === true && label === 'Apply' && applying && Array.isArray(jobSteps) && jobSteps.length > 0 && rows.length === jobSteps.length
    && JSON.stringify(rows.map((r) => r.step)) === JSON.stringify(jobSteps.map((s) => s.id)) && rows[0].spin && rows[0].state === 'running' && held.length > 0,
    JSON.stringify({ sw, label, jobSteps, rows, held: held.length }));
  for (const at of [1440, 390]) {
    await size(...(at === 1440 ? W.wide : W.narrow));
    await cardFits(at); await noOverflow(at, 'applying'); await audits(at, 'applying');
    await shot(`applying-${at}`);
  }
  await size(...W.wide);
  release();
  const ready = await tryWait(`${q('#setup-modal .sg-body')}?.dataset.step === 'ready'`, 20000);
  const foot = await ev(`[...document.querySelectorAll('#setup-modal .sg-foot .btn-primary')].filter((b) => b.getClientRects().length).map((b) => b.textContent)`);
  check('C13', 'once released the guide reaches Ready, whose foot has exactly one .btn-primary, "Finish"', ready && JSON.stringify(foot) === '["Finish"]',
    JSON.stringify({ ready, foot, tested }));
  for (const at of [1440, 390]) {
    await size(...(at === 1440 ? W.wide : W.narrow));
    await cardFits(at); await noOverflow(at, 'ready'); await footButtons(at, 'ready'); await audits(at, 'ready');
    await shot(`ready-${at}`);
  }
  await size(...W.wide);
}

// ================================ Finish ================================
{
  await click(q('#setup-modal .sg-foot .sg-finish'));
  const done = await tryWait(`location.hash === '#chat' && !${q('#setup-modal')}`, 10000);
  check('C14', 'Finish lands on #chat and #setup-modal is gone', done, JSON.stringify(await ev(`({ hash: location.hash, modal: !!${q('#setup-modal')} })`)));
}

// ================================ Settings › Run setup ================================
{
  await ev("location.hash = '#settings';0");
  await tryWait(`!!${q('#setupRunAgain')} && ${q('#setupRunAgain')}.getClientRects().length > 0`, 15000);
  await click(q('#setupRunAgain'));
  const opened = await onStep('welcome', 15000);
  const tag = await ev(`${q('#setup-modal .sg-entry-tag')}?.textContent ?? null`);
  check('C15', 'Settings › Run setup opens the guide, with no entry tag', opened && tag === null, JSON.stringify({ opened, tag }));
  // Network, with the proxy form open (an edit, so its Escape has a change to discard).
  if (opened) {
    navButtons = 7;
    await navTo('network');
    await click(`[...document.querySelectorAll('#setup-modal .sg-net-mode .seg button')].find((b) => /proxy/i.test(b.textContent))`);
    await stepChecks('network', name);
  }
  // One dark shot set (no check: a person compares it with the boards).
  if (opened) {
    await scheme(true);
    for (const id of steps) { if (await navTo(id)) await shot(`${id}-1440-dark`); }
    await scheme(false);
    await click(q('#setup-modal .sg-foot .sg-later'));
  }
}

check('C16', 'no page errors or exceptions', errors.length === 0, errors.slice(0, 4).join(' | '));
await finish();
