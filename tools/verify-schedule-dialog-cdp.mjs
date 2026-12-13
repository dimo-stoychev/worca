#!/usr/bin/env node
// tools/verify-schedule-dialog-cdp.mjs — headless-Chrome proof of the New schedule dialog (docs/scheduled-runs.md; the
// new schedule dialog plan, Task 8). One scratch home is seeded in process with every kind of schedule, the server runs
// in this process, and raw CDP drives Chrome at 720 (boards 6-8: 720x880, 720x1060, 720x860), 1440x900 and 390x844 in
// the light scheme, then once in dark for the shots. Each of the plan's 20 checks prints ok/FAIL; the tool exits 1 on
// any failure. It writes the shots a person compares with boards 6-8 of "Schedules, reimagined" to
// SCHEDULE_DIALOG_SHOTS (default a mkdtemp folder, printed). The proof checks the plan's values, not pixels.
// NOT part of `npm test`: it needs Chrome. CI's cdp job does not run it.
// Run: npm run verify:schedule-dialog [-- --root DIR] [--report-only]
//   --root DIR     the tree whose server and store are used and whose ui/public is served (default: this repo)
//   --report-only  print the failed checks but exit 0 (the "before" pass on the checkpoint)
import { spawn, execFileSync } from 'node:child_process';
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
async function shutdown(code) {
  try { if (chrome) process.kill(-chrome.pid, 'SIGKILL'); } catch { /* gone */ }
  try { if (srv) await new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }); } catch { /* closed */ }
  for (const d of made) { try { await rm(d, { recursive: true, force: true }); } catch { /* kept */ } }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) {
  process.on(sig, (e) => { if (e && e.stack) console.error(e.stack); else if (e && typeof e !== 'string') console.error(e); shutdown(1); });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** One of the plan's checks: `n` is its number (1-20). */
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

// ---- the home: HOME holds settings.json, WORCA_HOME/.worca-cc the DB.
const SHOTS = process.env.SCHEDULE_DIALOG_SHOTS ? path.resolve(process.env.SCHEDULE_DIALOG_SHOTS) : await mkdtemp(path.join(tmpdir(), 'worca-ns-shots-'));
await mkdir(SHOTS, { recursive: true });
const home = await scratch('worca-ns-home-');
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = path.join(home, 'w');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
const code = path.join(home, 'code');
const PROJ = {};
for (const name of ['nimbus-crm', 'nimbus-web', 'lumen-docs']) {
  const dir = path.join(code, name);
  await mkdir(dir, { recursive: true });
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 'proof@worca.local'], ['config', 'user.name', 'proof']]) execFileSync('git', a, { cwd: dir });
  await writeFile(path.join(dir, 'README.md'), `# ${name}\n`);
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  PROJ[name] = dir;
}

const { server } = await import(fromRoot('ui/server.mjs'));
const db = await import(fromRoot('src/core/db.mjs'));
const { projectKey } = await import(fromRoot('src/core/store.mjs'));
const sched = await import(fromRoot('src/core/scheduler.mjs'));
srv = server;
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

// ---- time words, computed here from the local clock (Chrome runs in the same zone), never from the page's modules.
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const civil = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const ahead = (ms, now) => civil(ms) - civil(now);
const atLocal = (now, days, hh, mm) => { const d = new Date(now); d.setDate(d.getDate() + days); d.setHours(hh, mm, 0, 0); return d.getTime(); };

// ---- seed (all times relative to the real now). Pipelines rows: a copy of seedPipelineRow's shape
// (test/helpers/db-seed.mjs; tools never import test/).
function seedPipelineRow(row) {
  const { id, projectKey: pk, title = null, status = 'done', startedAt = null, updatedAt = startedAt, elapsedMs = 0, prompt = null } = row;
  db.tx(() => {
    db.getDb().prepare(`
      INSERT INTO pipelines (id, project_key, workspace_key, target, title, base_name,
        date_prefix, status, phase, cycle, started_at, updated_at, total_cost_usd,
        total_active_ms, prompt, branch, workspace_meta, stepper, tools,
        owner_pid, owner_host, heartbeat_at, elapsed_ms, elapsed_since)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(id, pk, null, 'project', title, null, null, status, status, 0, startedAt, updatedAt, 0, elapsedMs, prompt,
      null, null, null, null, null, null, null, elapsedMs, null);
  });
}
const iso = (ms) => new Date(ms).toISOString();
const request = (dir, prompt) => ({ prompt, projectDir: dir, workflowId: 'wf_default' });
let pidSeq = 0;
const newPid = () => `ns${String(++pidSeq).padStart(6, '0')}`;
/** A pipeline of `dir` that started at `at` and is `status` (done ones finished `ms` later). */
function pipeline({ dir, title, at, ms = 12 * MIN, status = 'done' }) {
  const id = newPid();
  seedPipelineRow({ id, projectKey: projectKey(dir), title, status, startedAt: iso(at), updatedAt: iso(status === 'done' ? at + ms : at), elapsedMs: status === 'done' ? ms : 0, prompt: title });
  return id;
}
/** A ticket that fired at `at` into a new pipeline row of status `status`. */
function fired(t, { dir, at, ms = 12 * MIN, status }) {
  const pid = pipeline({ dir, title: t.title, at: at + 5000, ms, status });
  sched.markTicketFired(t.id, { pipelineId: pid, now: at });
  if (status === 'done') sched.recordOutcome(t.id, { status: 'done', pipelineId: pid, now: at + ms + 6000 });
  return pid;
}
const setMissed = (id, reason, at) => db.getDb().prepare("UPDATE scheduled_runs SET status = 'missed', fail_reason = ?, updated_at = ? WHERE id = ?").run(reason, iso(at), id);
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const NOW = Date.now();
const anchor = dayKey(NOW);
const LONG = 'Normaliseeverycustomerrecordimportedfromthelegacybillingexportbeforethecutoverwithoutbreak';   // 90, no spaces or hyphens
const MIDDLE = []; const HIDDEN = [];
const seed = {};
{
  const crm = PROJ['nimbus-crm']; const web = PROJ['nimbus-web'];
  // A line of 12 on nimbus-crm: runs 1-2 done, run 3 running, runs 4-12 waiting; each starts on the previous run's branch.
  const first = NOW - 9 * HOUR;
  let prev = sched.createTicket({ title: 'Draft the import plan', projectDir: crm, request: request(crm, 'Draft the import plan.'), runAtMs: first, now: first - HOUR });
  fired(prev, { dir: crm, at: first, ms: 40 * MIN, status: 'done' });
  MIDDLE.push(prev.title);
  for (let i = 2; i <= 12; i++) {
    const title = i === 12 ? 'Update changelog' : `Import step ${i}`;
    const t = sched.createTicket({ title, projectDir: crm, request: request(crm, `${title}.`), after: { kind: 'ticket', id: prev.id }, afterPolicy: 'done', sourceFromPrevious: true, now: first - HOUR + i * 1000 });
    if (i === 2) fired(t, { dir: crm, at: first + HOUR, ms: 50 * MIN, status: 'done' });
    if (i === 3) fired(t, { dir: crm, at: NOW - 30 * MIN, status: 'running' });
    if (i < 12) MIDDLE.push(title);
    prev = t;
  }
  // A line of 5 whose head is timed in 6 h 40 min.
  seed.lockfileAt = NOW + 6 * HOUR + 40 * MIN;
  prev = sched.createTicket({ title: 'Upgrade the test runner', projectDir: crm, request: request(crm, 'Upgrade the test runner.'), runAtMs: seed.lockfileAt, now: NOW - 2 * MIN });
  MIDDLE.push(prev.title);
  for (const title of ['Fix the broken specs', 'Update the CI matrix', 'Drop the old shims', 'Rebuild lockfile']) {
    prev = sched.createTicket({ title, projectDir: crm, request: request(crm, `${title}.`), after: { kind: 'ticket', id: prev.id }, afterPolicy: 'done', sourceFromPrevious: true, now: NOW - MIN });
    if (title !== 'Rebuild lockfile') MIDDLE.push(title);
  }
  // Finished runs: 2 h ago (shown), the long title 3 h ago (shown), 9 days ago and archived (never shown).
  pipeline({ dir: crm, title: 'Fix flaky checkout test', at: NOW - 2 * HOUR - 15 * MIN, ms: 15 * MIN });
  pipeline({ dir: crm, title: LONG, at: NOW - 3 * HOUR - 10 * MIN, ms: 10 * MIN });
  pipeline({ dir: crm, title: 'Rename the billing tables', at: NOW - 9 * DAY, ms: 20 * MIN });
  HIDDEN.push('Rename the billing tables');
  const arch = pipeline({ dir: crm, title: 'Archived cleanup run', at: NOW - 70 * MIN, ms: 10 * MIN });
  db.getDb().prepare('UPDATE pipelines SET archived_at = ? WHERE id = ?').run(iso(NOW - 30 * MIN), arch);
  HIDDEN.push('Archived cleanup run');
  // A series, a missed one-off.
  seed.nightly = sched.createSchedule({ title: 'Nightly dependency audit', projectDir: crm, request: request(crm, 'Audit the dependencies.'),
    rule: { freq: 'daily', time: '02:00', tz, anchor }, overlap: 'skip', maxFailures: 3 }).schedule;
  const missed = sched.createTicket({ title: 'Migrate settings page', projectDir: crm, request: request(crm, 'Migrate the settings page.'), runAtMs: NOW - 7 * HOUR, now: NOW - 8 * HOUR });
  setMissed(missed.id, 'Worca was not running.', NOW - 25 * MIN);
  // On nimbus-web (so they do not sit above the plan's first three options on nimbus-crm): a one-off in 1 h 40 min,
  // a paused run and an interrupted run with a resume point.
  seed.oneOff = sched.createTicket({ title: 'Release notes draft', projectDir: web, request: request(web, 'Draft the release notes.'), runAtMs: NOW + HOUR + 40 * MIN });
  pipeline({ dir: web, title: 'Paused landing page run', at: NOW - 3 * HOUR, status: 'paused' });
  const intr = pipeline({ dir: web, title: 'Interrupted SEO pass', at: NOW - 4 * HOUR, status: 'interrupted' });
  db.getDb().prepare('UPDATE pipelines SET resume_point = ? WHERE id = ?').run(JSON.stringify({ node: 'n_implement', reason: 'host restart' }), intr);
}
// The answering server is this process's: it lists what was just seeded (before any write through it).
{
  const r = await (await fetch(`${base}/api/schedules`)).json();
  const titles = (r.schedules || []).map((s) => s.title);
  if (!titles.includes('Nightly dependency audit')) { console.error(`the server at ${base} is not this proof's: ${JSON.stringify(titles)}`); await shutdown(1); }
  for (const [url, body] of [['/api/settings', { uiLevel: 'expert' }], ['/api/onboarding', { welcomeSeen: true, hidden: true }],
    ...Object.entries(PROJ).map(([name, dir]) => ['/api/projects', { name, path: dir }])]) {
    const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`POST ${url}: HTTP ${res.status} ${await res.text()}`);
  }
}
log(`server ${base} (root ${ROOT})`);

// ---- chrome + cdp
const profile = await scratch('worca-ns-profile-');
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
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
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
/** Real typing into the focused field. */
async function type(text) { await cdp('Input.insertText', { text }); await settle(); }
/** A select's pick (a native popup takes no CDP mouse input): set the value and send the events a pick sends. */
const pickOption = (sel, value) => ev(`(() => { const s = ${q(sel)}; if (!s) return false; s.value = ${JSON.stringify(value)};
  s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === ${JSON.stringify(value)}; })()`).then(async (ok) => { await settle(); return ok; });
async function shot(name) {
  // One-time notices (a toast about model defaults) would cover the boards' parts.
  await ev("document.getElementById('toasts')?.replaceChildren();0");
  await settle();
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  const file = path.join(SHOTS, `${name}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  log(`shot ${file}`);
}
/** A token resolved on :root through a scratch element, as the property `prop` computes it. */
const token = (prop, name) => ev(`(() => { const d = document.createElement('div'); d.style.setProperty(${JSON.stringify(prop)}, 'var(${name})');
  document.documentElement.append(d); const v = getComputedStyle(d).getPropertyValue(${JSON.stringify(prop)}); d.remove(); return v; })()`);
let nav = 0;
async function open(hash, ready) {
  await cdp('Page.navigate', { url: `${base}/?p=${++nav}#${hash}` });
  const ok = await tryWait(ready, 20000);
  await ev("document.getElementById('welcome-modal')?.remove();0");
  await settle();
  return ok;
}
const DLG = "!!document.querySelector('#schedule-dialog .sx-ns')";
const openDialog = () => open('new/schedule', DLG);
async function scheme(dark) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
}
async function size(w, h) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 760 });
  await settle();
}
const projectValue = (name) => ev(`[...(${q('#sx-ns-project')})?.options || []].find((o) => o.textContent === ${JSON.stringify(name)})?.value || null`);
async function pickProject(name) {
  const v = await projectValue(name);
  return v ? pickOption('#sx-ns-project', v) : false;
}
const preset = (key) => click(`${q('#schedule-dialog')}.querySelector('[data-preset="${key}"]')`);
const sentence = () => ev(`${q('#schedule-dialog .sx-ns-sentence b')}?.textContent ?? null`);
const fine = () => ev(`${q('#schedule-dialog .sx-ns-fine-text')}?.textContent ?? null`);
const optionsNow = () => ev(`[...document.querySelectorAll('#schedule-dialog .sx-ns-opt')].map((o) => ({ key: o.dataset.key,
  title: o.querySelector('.sx-ns-opt-title')?.textContent, state: o.querySelector('.sx-ns-opt-state')?.textContent,
  h: o.getBoundingClientRect().height, on: o.classList.contains('is-on'), border: getComputedStyle(o).borderTopColor, bg: getComputedStyle(o).backgroundColor }))`);
const optExpr = (title) => `[...document.querySelectorAll('#schedule-dialog .sx-ns-opt')].find((o) => o.querySelector('.sx-ns-opt-title')?.textContent === ${JSON.stringify(title)})`;
const waitOptions = () => tryWait(`document.querySelectorAll('#schedule-dialog .sx-ns-opt').length > 0 || !!${q('#schedule-dialog .sx-ns-opts-msg')}?.textContent`, 10000);
const BUTTON_AUDIT = `(${auditButtons})(document.querySelector('#schedule-dialog'), ${JSON.stringify(BUTTON_SPEC)}, null)`;
const TYPE_AUDIT = `(${auditType})(document.querySelector('#schedule-dialog'), ${JSON.stringify(TYPE_SPEC)}, null)`;
const audits = { buttons: [], type: [] };
async function audit(where) {
  for (const x of await ev(BUTTON_AUDIT)) audits.buttons.push({ where, ...x });
  for (const x of await ev(TYPE_AUDIT)) audits.type.push({ where, ...x });
}
const api = async () => (await fetch(`${base}/api/schedules`)).json();

await cdp('Page.enable'); await cdp('Runtime.enable');
await scheme(false);

// ================================ 720: board 6 (Once) ================================
await size(720, 880);
{
  // 1. #new/schedule lands on #new with the dialog shown.
  const landed = await openDialog();
  const h1 = await ev(`(() => { const m = ${q('#schedule-dialog')}; const h = m && m.querySelector('h1'); if (!h) return { hash: location.hash };
    const cs = getComputedStyle(h); return { hash: location.hash, shown: m.getClientRects().length > 0 && !m.hidden, text: h.textContent, size: cs.fontSize, weight: String(cs.fontWeight) }; })()`);
  if (!check(1, '#new/schedule lands on #new with #schedule-dialog shown and the h1 "New schedule" at 22px/600',
    landed && h1.hash === '#new' && h1.shown && h1.text === 'New schedule' && h1.size === '22px' && h1.weight === '600', JSON.stringify(h1))) await finish();
}
const ink = await token('background-color', '--ink');
const inkColor = await token('color', '--ink');
const field = await token('background-color', '--field');
const rlg = await token('border-top-left-radius', '--r-lg');
const pill = await token('border-top-left-radius', '--r-pill');
/** 2. The card, its head, body and foot. */
async function geometry(at) {
  const g = await ev(`(() => { const c = ${q('#schedule-dialog .sx-ns')}; if (!c) return null; const cs = getComputedStyle(c); const r = c.getBoundingClientRect();
    const part = (s) => { const e = c.querySelector(':scope > ' + s); if (!e) return null; const x = getComputedStyle(e);
      return { pad: x.paddingTop + ' ' + x.paddingRight + ' ' + x.paddingBottom + ' ' + x.paddingLeft, gap: x.rowGap, bt: x.borderTopWidth }; };
    return { w: r.width, left: r.left, right: innerWidth - r.right, radius: cs.borderTopLeftRadius, shadow: cs.boxShadow,
      head: part('.dlg-head'), body: part('.dlg-body'), foot: part('.dlg-foot') }; })()`);
  check(2, `${at}: the card is 640px, centred, --r-lg corners with a shadow; head 20/28/4, body 12/28/24 gap 26, foot 16/28/24 with a 1px top`,
    !!g && Math.abs(g.w - 640) <= 1 && Math.abs(g.left - g.right) <= 1 && g.radius === rlg && g.shadow !== 'none'
    && g.head?.pad === '20px 28px 4px 28px' && g.body?.pad === '12px 28px 24px 28px' && g.body?.gap === '26px'
    && g.foot?.pad === '16px 28px 24px 28px' && g.foot?.bt === '1px', JSON.stringify({ g, rlg }));
}
await geometry('720px');
{
  // 3. Step heads.
  const s = await ev(`[...document.querySelectorAll('#schedule-dialog .sx-ns-step')].map((h) => { const n = h.querySelector('.sx-ns-num'); const cs = getComputedStyle(h);
    const nr = n.getBoundingClientRect(); return { words: [...h.childNodes].filter((x) => x !== n).map((x) => x.textContent).join(''), size: cs.fontSize, weight: String(cs.fontWeight),
      badge: Math.round(nr.width) + 'x' + Math.round(nr.height), bg: getComputedStyle(n).backgroundColor }; })`);
  check(3, '720px: the step heads read What should run? / When? / Check at 15px/600, each badge 24x24 on --ink',
    JSON.stringify(s.map((x) => x.words)) === JSON.stringify(['What should run?', 'When?', 'Check'])
    && s.every((x) => x.size === '15px' && x.weight === '600' && x.badge === '24x24' && x.bg === ink), JSON.stringify({ s, ink }));
  // 4. The task field.
  const t = await ev(`(() => { const e = ${q('#sx-ns-task')}; if (!e) return null; const cs = getComputedStyle(e); return { minH: cs.minHeight, r: cs.borderTopLeftRadius, bg: cs.backgroundColor, focused: document.activeElement === e }; })()`);
  // The task has the focus at open; its look at rest is read with the focus moved off it.
  await ev(`${q('#sx-ns-task')}?.blur();0`);
  const rest = await ev(`getComputedStyle(${q('#sx-ns-task')}).backgroundColor`);
  check(4, '720px: the task field is min-height 84px, 12px corners, --field', !!t && t.minH === '84px' && t.r === '12px' && rest === field, JSON.stringify({ t, rest, field }));
}
/** 5. Project and Workflow. */
async function pickers(at, narrow) {
  const p = await ev(`(() => { const a = ${q('#sx-ns-project')}; const b = ${q('#sx-ns-workflow')}; if (!a || !b) return null; const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect();
    return { ha: ra.height, hb: rb.height, ta: ra.top, tb: rb.top, ba: ra.bottom, first: b.options[0]?.textContent }; })()`);
  check(5, `${at}: Project and Workflow are 32px tall, ${narrow ? 'Workflow below Project' : 'on one line'}; Workflow's first option is "Auto, Worca picks"`,
    !!p && Math.round(p.ha) === 32 && Math.round(p.hb) === 32 && (narrow ? p.tb >= p.ba : Math.abs(p.ta - p.tb) <= 0.5) && p.first === 'Auto, Worca picks', JSON.stringify(p));
}
await pickers('720px', false);
{
  // 6. The presets.
  const tonight = [0, 1].map((d) => atLocal(NOW, d, 2, 0)).find((t) => t > Date.now());
  const daysToMonday = ((8 - new Date(NOW).getDay()) % 7) || 7;
  const want = [['hour', Math.ceil((Date.now() + HOUR) / MIN) * MIN], ['tonight', tonight], ['tomorrow', atLocal(NOW, 1, 9, 0)], ['monday', atLocal(NOW, daysToMonday, 9, 0)]]
    .filter((p, i, all) => !all.slice(0, i).some((x) => x[1] === p[1])).sort((a, b) => a[1] - b[1]).map((p) => p[0]);
  const pr = await ev(`(() => { const m = ${q('#schedule-dialog')}; const chips = [...m.querySelectorAll('.sx-ns-presets [data-preset]')];
    const once = chips.find((c) => c.dataset.preset === 'once'); const ocs = once ? getComputedStyle(once) : null;
    const next = m.querySelector('.sx-ns-next');
    return { keys: chips.map((c) => c.dataset.preset), labels: chips.map((c) => c.textContent), hs: chips.map((c) => Math.round(c.getBoundingClientRect().height)),
      radius: [...new Set(chips.map((c) => getComputedStyle(c).borderTopLeftRadius))], once: once && once.getAttribute('aria-pressed'),
      onceBorder: ocs && ocs.borderTopColor, onceBg: ocs && ocs.backgroundColor,
      quick: [...m.querySelectorAll('.sx-ns-quick [data-quick]')].map((c) => [c.dataset.quick, c.getAttribute('aria-pressed')]),
      date: m.querySelector('#sx-ns-date')?.value, time: m.querySelector('#sx-ns-date-time')?.value, next: !!next && next.getClientRects().length > 0 }; })()`);
  const s = await sentence(); const f = await fine();
  check(6, '720px: six 40px pill presets in board order, Once pressed (--ink edge on --field); quick picks soonest first with Tonight at 02:00 pressed and the fields on it; the sentence, the fine print; no First starts',
    JSON.stringify(pr.keys) === JSON.stringify(['once', 'after', 'daily', 'weekdays', 'weekly', 'monthly'])
    && JSON.stringify(pr.labels) === JSON.stringify(['Once', 'After a run', 'Every day', 'Weekdays', 'Weekly', 'Monthly'])
    && pr.hs.every((h) => h === 40) && pr.radius.length === 1 && pr.radius[0] === pill
    && pr.once === 'true' && pr.onceBorder === inkColor && pr.onceBg === field
    && JSON.stringify(pr.quick.map((x) => x[0])) === JSON.stringify(want) && JSON.stringify(pr.quick.filter((x) => x[1] === 'true').map((x) => x[0])) === '["tonight"]'
    && pr.date === dayKey(tonight) && pr.time === '02:00' && /^once, on \w{3}, \w{3} \d{1,2} at 02:00$/.test(s || '')
    && f === 'Late start if Worca was off: up to 6 h' && !pr.next, JSON.stringify({ pr, want, s, f, inkColor, field, pill }));
}
await shot('board6-720');
await audit('board 6, 720');
// 13 (ring). A real Tab onto a preset shows a 2px --ink outline.
{
  await ev(`${q('#sx-ns-workflow')}.focus();0`);
  await press('Tab', 'Tab', 9);
  const ring = await ev(`(() => { const a = document.activeElement; const cs = getComputedStyle(a);
    return { preset: a.dataset.preset || null, visible: a.matches(':focus-visible'), w: cs.outlineWidth, style: cs.outlineStyle, color: cs.outlineColor }; })()`);
  check(13, 'a real Tab onto a preset shows a 2px --ink outline', ring.preset === 'once' && ring.visible && ring.w === '2px' && ring.style === 'solid' && ring.color === inkColor,
    JSON.stringify({ ring, inkColor }));
}
// 10. Change opens the rules; Skip it.
{
  await click(q('#schedule-dialog .sx-ns-change'));
  const ch = await ev(`({ exp: ${q('#schedule-dialog .sx-ns-change')}.getAttribute('aria-expanded'), shown: ${q('#sx-ns-rules')}.getClientRects().length > 0 })`);
  await audit('rules open, 720');
  await pickOption('#sx-ns-missed', 'skip');
  const f = await fine();
  check(10, 'Change sets aria-expanded true and shows the panel; Skip it gives "Skipped if Worca was off"', ch.exp === 'true' && ch.shown && f === 'Skipped if Worca was off', JSON.stringify({ ch, f }));
  await pickOption('#sx-ns-missed', 'run');
  await click(q('#schedule-dialog .sx-ns-change'));
}

// ================================ 720: board 7 (After a run) ================================
await size(720, 1060);
const crmPicked = await pickProject('nimbus-crm');
await preset('after');
await waitOptions();
{
  // 7. The options.
  const o = await optionsNow();
  const starts = ahead(seed.lockfileAt, NOW) === 0 ? `starts ${hhmm(seed.lockfileAt)}` : `starts tomorrow at ${hhmm(seed.lockfileAt)}`;
  const want = [['Update changelog', 'End of a row of 12 · run 3 going'], ['Rebuild lockfile', `End of a row of 5 · ${starts}`], ['Fix flaky checkout test', 'Finished 2 hours ago']];
  const titles = o.map((x) => x.title);
  const box = await ev(`${q('#sx-ns-branch')}?.checked ?? null`);
  const s = await sentence(); const f = await fine();
  check(7, '720px: After a run lists the row of 12, the row of 5 and the run finished 2 hours ago first; no middle, 9-day-old or archived run; 56px+ rows; the pick on --ink/--field; the branch box checked; its sentence and fine print',
    crmPicked && JSON.stringify(o.slice(0, 3).map((x) => [x.title, x.state])) === JSON.stringify(want)
    && ![...MIDDLE, ...HIDDEN].some((t) => titles.includes(t)) && o.every((x) => x.h >= 56)
    && o[0]?.on && o[0].border === inkColor && o[0].bg === field && o.filter((x) => x.on).length === 1 && box === true
    && s === 'when ‘Update changelog’ finishes, as run 13 of that row' && f === 'Stops if a run before it fails',
    JSON.stringify({ o: o.map((x) => [x.title, x.state, Math.round(x.h), x.on]), want, box, s, f }));
  await click(optExpr('Fix flaky checkout test'));
  const s2 = await sentence();
  check(7, 'picking the finished run gives "now, because ‘Fix flaky checkout test’ has already finished"', s2 === 'now, because ‘Fix flaky checkout test’ has already finished', JSON.stringify(s2));
  // 12. The long title wraps inside its option.
  const lg = await ev(`(() => { const o = ${optExpr(LONG)}; const c = ${q('#schedule-dialog .sx-ns')}; if (!o) return null; const t = o.querySelector('.sx-ns-opt-title');
    const r = o.getBoundingClientRect(); return { right: r.right, card: c.getBoundingClientRect().right, lines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight || '20')),
      over: t.scrollWidth - t.clientWidth, dialog: ${q('#schedule-dialog')}.scrollWidth - ${q('#schedule-dialog')}.clientWidth }; })()`);
  check(12, 'the 90-character title with no spaces wraps inside its option (its right edge within the card)',
    !!lg && lg.right <= lg.card + 0.5 && lg.over <= 0 && lg.dialog <= 0 && lg.lines >= 2, JSON.stringify(lg));
  await click(optExpr('Update changelog'));
}
await ev(`${q('#schedule-dialog .sx-ns')}.scrollIntoView({ block: 'start' });0`);
await shot('board7-720');
await audit('board 7, 720');

// ================================ 720: board 8 (Weekdays, Weekly, Monthly) ================================
await size(720, 860);
{
  await preset('weekdays');
  const s = await sentence();
  const nx = await ev(`(() => { const n = ${q('#schedule-dialog .sx-ns-next')}; if (!n) return null; const pills = [...n.querySelectorAll('.sx-ns-pill')];
    return { shown: n.getClientRects().length > 0, n: pills.length, first: pills[0] ? getComputedStyle(pills[0]).backgroundColor : null, firstIs: pills[0]?.classList.contains('is-first') }; })()`);
  check(8, '720px: Weekdays reads "every weekday at 02:00" with three First starts pills, the first on --ink',
    s === 'every weekday at 02:00' && !!nx && nx.shown && nx.n === 3 && nx.firstIs && nx.first === ink, JSON.stringify({ s, nx, ink }));
  await ev(`${q('#schedule-dialog .sx-ns')}.scrollIntoView({ block: 'start' });0`);
  await shot('board8-720');
  await audit('board 8, 720');
  await preset('weekly');
  const days = await ev(`[...document.querySelectorAll('#schedule-dialog .sx-ns-day')].map((d) => ({ d: d.dataset.day, wh: Math.round(d.getBoundingClientRect().width) + 'x' + Math.round(d.getBoundingClientRect().height), on: d.getAttribute('aria-pressed') }))`);
  const day = (d) => `${q('#schedule-dialog')}.querySelector('.sx-ns-day[data-day="${d}"]')`;
  await click(day('we')); await click(day('fr'));
  const s3 = await sentence();
  await click(day('we')); await click(day('fr')); await click(day('mo'));
  const keep = await ev(`[...document.querySelectorAll('#schedule-dialog .sx-ns-day[aria-pressed="true"]')].map((d) => d.dataset.day)`);
  check(8, 'Weekly: seven 40x40 day chips with Monday pressed; We and Fr give "every Mon, Wed and Fri at 02:00"; pressing the last pressed day keeps it',
    days.length === 7 && days.every((x) => x.wh === '40x40') && JSON.stringify(days.filter((x) => x.on === 'true').map((x) => x.d)) === '["mo"]'
    && s3 === 'every Mon, Wed and Fri at 02:00' && JSON.stringify(keep) === '["mo"]', JSON.stringify({ days, s3, keep }));
  await preset('monthly');
  const md = await ev(`[...(${q('#sx-ns-mday')})?.options || []].map((o) => o.textContent)`);
  await pickOption('#sx-ns-mday', 'last');
  const s4 = await sentence();
  check(8, 'Monthly: the 1st / the 15th / the last day; the last day gives "every month on the last day at 02:00"',
    JSON.stringify(md) === JSON.stringify(['the 1st', 'the 15th', 'the last day']) && s4 === 'every month on the last day at 02:00', JSON.stringify({ md, s4 }));
}
/** 9. More than once a day: every 15 minutes between 09:00 and 18:00 on weekdays. */
async function subDaily(at, narrow) {
  await preset('weekdays');
  await click(q('#schedule-dialog .sx-ns-more'));
  const sub = await ev(`${q('#schedule-dialog .sx-ns-sub')}?.getClientRects().length > 0`);
  await pickOption('#sx-ns-plan', 'step');
  if (await ev(`${q('#sx-ns-step')}.value !== '15'`)) { await click(q('#sx-ns-step')); await ev(`${q('#sx-ns-step')}.select();0`); await type('15'); }
  if (!(await ev(`${q('#sx-ns-between')}.checked`))) await click(q('#sx-ns-between'));
  const s = await sentence();
  const rg = await ev(`(() => { const r = ${q('#schedule-dialog .sx-ns-range')}; const c = ${q('#schedule-dialog .sx-ns')}; const from = ${q('#sx-ns-from')}; const to = ${q('#sx-ns-to')};
    return { over: r.scrollWidth - r.clientWidth, right: Math.max(...[...r.children].filter((e) => e.getClientRects().length).map((e) => e.getBoundingClientRect().right)),
      card: c.getBoundingClientRect().right, from: from.value, to: to.value, shown: from.getClientRects().length > 0 && to.getClientRects().length > 0 }; })()`);
  check(9, `${at}: More than once a day shows the sub-daily controls; every 15 minutes between 09:00 and 18:00 reads "every 15 minutes, 09:00–18:00, weekdays"${narrow ? ' and the range row does not overflow' : ''}`,
    sub && s === 'every 15 minutes, 09:00–18:00, weekdays' && rg.from === '09:00' && rg.to === '18:00' && rg.shown && (!narrow || (rg.over <= 0 && rg.right <= rg.card + 0.5)),
    JSON.stringify({ sub, s, rg }));
  return s;
}
await subDaily('720px', false);
await audit('sub-daily, 720');
await click(q('#schedule-dialog .sx-ns-more'));
// 11. A project with nothing to wait for.
{
  await pickProject('lumen-docs');
  await preset('after');
  await tryWait(`${q('#schedule-dialog .sx-ns-opts-msg')}?.textContent === 'Nothing is running or scheduled for this project.'`, 10000);
  const em = await ev(`({ msg: ${q('#schedule-dialog .sx-ns-opts-msg')}?.textContent, shown: ${q('#schedule-dialog .sx-ns-opts-msg')}?.getClientRects().length > 0,
    opts: document.querySelectorAll('#schedule-dialog .sx-ns-opt').length, disabled: ${q('#schedule-dialog .sx-ns-ok')}.disabled })`);
  check(11, 'lumen-docs: After a run reads "Nothing is running or scheduled for this project." and Schedule is disabled',
    em.msg === 'Nothing is running or scheduled for this project.' && em.shown && em.opts === 0 && em.disabled, JSON.stringify(em));
}
// 13 (keys and clicks).
{
  await openDialog();
  await press('Escape', 'Escape', 27);
  const gone = await tryWait(`!${q('#schedule-dialog')} && location.hash === '#schedules'`, 8000);
  const after1 = await ev(`({ hash: location.hash, dialog: !!${q('#schedule-dialog')} })`);
  check(13, 'a real Escape on the untouched dialog closes it and lands on #schedules', gone, JSON.stringify(after1));
  await openDialog();
  await click(q('#sx-ns-task'));
  await type('Tidy the README');
  await press('Escape', 'Escape', 27);
  const ask = await tryWait(`[...document.querySelectorAll('h2')].some((h) => h.textContent === 'Discard changes?' && h.getClientRects().length > 0)`, 5000);
  const still = await ev(`!!${q('#schedule-dialog')}`);
  check(13, 'after typing in the task, Escape asks "Discard changes?"', ask && still, JSON.stringify({ ask, still }));
  if (ask) await click(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Keep editing')`);
  const p = await ev(`(() => { const c = ${q('#schedule-dialog .sx-ns')}.getBoundingClientRect(); return { x: Math.max(4, c.left / 2), y: Math.round(innerHeight / 2) }; })()`);
  const hit = await ev(`document.elementFromPoint(${p.x}, ${p.y})?.id || ''`);
  await clickAt(p.x, p.y);
  await sleep(200);
  const kept = await ev(`({ dialog: !!${q('#schedule-dialog')}, task: ${q('#sx-ns-task')}?.value, ask: [...document.querySelectorAll('h2')].some((h) => h.textContent === 'Discard changes?' && h.getClientRects().length > 0) })`);
  check(13, 'a backdrop click never closes the dialog', hit === 'schedule-dialog' && kept.dialog && kept.task === 'Tidy the README' && !kept.ask, JSON.stringify({ p, hit, kept }));
  await click(q('#schedule-dialog .sx-ns-cancel'));
}
// 14. Schedule lands on the new item, one per press.
{
  const before = await api();
  await openDialog();
  await click(q('#sx-ns-task')); await type('Proof: weekday audit');
  await pickProject('nimbus-crm');
  await preset('weekdays');
  await click(q('#schedule-dialog .sx-ns-ok'));
  const landed = await tryWait(`location.hash.startsWith('#schedules/s:') && !!${q('#schedules-page .sx-row-btn[aria-expanded="true"]')}`, 10000);
  const mid = await api();
  const hash1 = await ev('location.hash');
  const added = (mid.schedules || []).filter((s) => !(before.schedules || []).some((b) => b.id === s.id));
  const id1 = decodeURIComponent(hash1.slice('#schedules/s:'.length));
  check(14, 'Schedule with Weekdays lands on #schedules/s:<id> with that row open; exactly one new schedule',
    landed && added.length === 1 && added[0].id === id1 && added[0].title === 'Proof: weekday audit', JSON.stringify({ hash1, added: added.map((s) => [s.id, s.title]) }));
  await openDialog();
  await click(q('#sx-ns-task')); await type('Proof: one-off tidy');
  await pickProject('nimbus-crm');
  await click(q('#schedule-dialog .sx-ns-ok'));
  const landed2 = await tryWait(`location.hash.startsWith('#schedules/t:') && !!${q('#schedules-page .sx-row-btn[aria-expanded="true"]')}`, 10000);
  const end = await api();
  const hash2 = await ev('location.hash');
  const oneShot = (r) => (r.tickets || []).filter((t) => !t.scheduleId && t.title === 'Proof: one-off tidy');
  const tAdded = oneShot(end).filter((t) => !oneShot(mid).some((b) => b.id === t.id));
  check(14, 'Schedule with Once lands on #schedules/t:<id> with that row open; exactly one new one-off and no new schedule',
    landed2 && tAdded.length === 1 && tAdded[0].id === decodeURIComponent(hash2.slice('#schedules/t:'.length)) && (end.schedules || []).length === (mid.schedules || []).length,
    JSON.stringify({ hash2, tAdded: tAdded.map((t) => t.id), schedules: [(mid.schedules || []).length, (end.schedules || []).length] }));
}
const rowExpr = (title) => `[...document.querySelectorAll('#schedules-page .sx-row')].find((r) => r.querySelector('.sx-title-text')?.textContent === ${JSON.stringify(title)})`;
const toggleOf = (title) => `(${rowExpr(title)})?.querySelector('.sx-row-btn[data-act="toggle"]')`;
const PAGE = "!!document.querySelector('#schedules-page .sx-table')";
// 15. A series' Edit opens the dialog in edit mode; Save PATCHes and the row follows.
{
  await open('schedules', PAGE);
  await click(toggleOf('Nightly dependency audit'));
  await click(`(${rowExpr('Nightly dependency audit')}).querySelector('[data-act="edit"]')`);
  await tryWait(DLG, 8000);
  const ed = await ev(`(() => { const m = ${q('#schedule-dialog')}; if (!m) return null; return { h1: m.querySelector('h1')?.textContent,
    keys: [...m.querySelectorAll('.sx-ns-presets [data-preset]')].map((c) => c.dataset.preset), pressed: m.querySelector('.sx-ns-presets [aria-pressed="true"]')?.dataset.preset,
    task: !!m.querySelector('#sx-ns-task'), ok: m.querySelector('.sx-ns-ok')?.textContent }; })()`);
  const s = await sentence();
  await audit('edit, 720');
  await preset('weekdays');
  await click(q('#schedule-dialog .sx-ns-ok'));
  const closed = await tryWait(`!${q('#schedule-dialog')}`, 8000);
  const rule = ((await api()).schedules || []).find((x) => x.id === seed.nightly.id)?.rule || null;
  let row = await tryWait(`(${rowExpr('Nightly dependency audit')})?.querySelector('.sx-sentence')?.textContent === 'Every weekday at 02:00'`, 5000);
  if (!row) { await click(toggleOf('Nightly dependency audit')); row = await tryWait(`(${rowExpr('Nightly dependency audit')})?.querySelector('.sx-sentence')?.textContent === 'Every weekday at 02:00'`, 5000); }
  check(15, 'the series row\'s Edit opens "Edit schedule" with no Once or After a run and the rule shown; Save PATCHes it and the row reads "Every weekday at 02:00"',
    !!ed && ed.h1 === 'Edit schedule' && JSON.stringify(ed.keys) === '["daily","weekdays","weekly","monthly"]' && ed.pressed === 'daily' && !ed.task && ed.ok === 'Save'
    && s === 'every day at 02:00' && closed && !!rule && JSON.stringify(rule.weekdays) === '["mo","tu","we","th","fr"]' && row, JSON.stringify({ ed, s, closed, rule, row }));
}
// 16. A one-off's Change time opens the sheet.
{
  await open('schedules', PAGE);
  await click(toggleOf('Release notes draft'));
  await click(`(${rowExpr('Release notes draft')}).querySelector('[data-act="change"]')`);
  const sheet = await tryWait(`!!${q('#schedule-modal')} && ${q('#schedule-modal')}.getClientRects().length > 0`, 8000);
  const dlg = await ev(`!!${q('#schedule-dialog')}`);
  check(16, "a one-off's Change time opens #schedule-modal (the sheet), never #schedule-dialog", sheet && !dlg, JSON.stringify({ sheet, dlg }));
  await press('Escape', 'Escape', 27);
}
// 17. New run's Schedule… opens "Schedule this run"; Set time puts the badge on the form.
{
  await open('new', `!!${q('#start-more')} && ${q('#start-more')}.getClientRects().length > 0`);
  await click(q('#start-more'));
  await click(q('#start-menu-schedule'));
  await tryWait(DLG, 8000);
  const w = await ev(`(() => { const m = ${q('#schedule-dialog')}; if (!m) return null; return { h1: m.querySelector('h1')?.textContent,
    steps: [...m.querySelectorAll('.sx-ns-step')].map((h) => h.querySelector('.sx-ns-num')?.textContent), task: !!m.querySelector('#sx-ns-task'), ok: m.querySelector('.sx-ns-ok')?.textContent }; })()`);
  await audit('when, 720');
  await click(q('#schedule-dialog .sx-ns-ok'));
  const badge = await tryWait(`!${q('#schedule-dialog')} && !${q('#new-sched')}.hidden`, 5000);
  const b = await ev(`({ badge: ${q('#new-sched-badge')}?.textContent, text: ${q('#new-sched-text')}?.textContent })`);
  check(17, 'New run\'s Schedule… opens "Schedule this run" with two numbered steps and no task field; Set time puts the badge on the form',
    !!w && w.h1 === 'Schedule this run' && JSON.stringify(w.steps) === '["1","2"]' && !w.task && w.ok === 'Set time' && badge && b.badge === 'Scheduled' && /^Starts /.test(b.text || ''),
    JSON.stringify({ w, b }));
}

// ================================ 1440 ================================
await size(1440, 900);
await openDialog();
await geometry('1440px');
await shot('board6-1440');

// ================================ 390 ================================
await size(390, 844);
{
  await openDialog();
  const m = await ev(`(() => { const c = ${q('#schedule-dialog .sx-ns')}; const cs = getComputedStyle(c); const r = c.getBoundingClientRect();
    const body = c.querySelector(':scope > .dlg-body'); const foot = c.querySelector(':scope > .dlg-foot'); const fr = foot.getBoundingClientRect(); const fcs = getComputedStyle(foot);
    const cancel = foot.querySelector('.sx-ns-cancel').getBoundingClientRect(); const ok = foot.querySelector('.sx-ns-ok').getBoundingClientRect();
    const dlg = ${q('#schedule-dialog')};
    return { rect: [r.left, r.top, r.width, r.height], radius: cs.borderTopLeftRadius, shadow: cs.boxShadow,
      foot: [fr.top, fr.bottom], body: { sh: body.scrollHeight, ch: body.clientHeight, oy: getComputedStyle(body).overflowY },
      buttons: [cancel.width, ok.width, Math.abs(cancel.top - ok.top)], footInner: fr.width - parseFloat(fcs.paddingLeft) - parseFloat(fcs.paddingRight), gap: parseFloat(fcs.columnGap) || 0,
      dlg: dlg.scrollWidth - dlg.clientWidth, card: c.scrollWidth - c.clientWidth, page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, h: innerHeight }; })()`);
  check(18, '390px: the card fills the viewport (0,0,390,844), radius 0, no shadow; the foot sits at the bottom and the body scrolls; Cancel and Schedule share the foot; nothing scrolls sideways',
    Math.abs(m.rect[0]) <= 1 && Math.abs(m.rect[1]) <= 1 && Math.abs(m.rect[2] - 390) <= 1 && Math.abs(m.rect[3] - 844) <= 1 && m.radius === '0px' && m.shadow === 'none'
    && m.foot[1] <= m.h + 0.5 && m.foot[1] >= m.h - 1 && m.foot[0] < m.h && m.body.sh > m.body.ch && /auto|scroll/.test(m.body.oy)
    && Math.abs(m.buttons[0] - m.buttons[1]) <= 1 && m.buttons[2] <= 1 && Math.abs(m.buttons[0] + m.buttons[1] + m.gap - m.footInner) <= 1
    && m.dlg <= 0 && m.card <= 0 && m.page <= 0, JSON.stringify(m));
  await pickers('390px', true);
  await shot('board6-390');
  await audit('board 6, 390');
  await pickProject('nimbus-crm');
  await preset('after');
  await waitOptions();
  await shot('board7-390');
  await audit('board 7, 390');
  await preset('weekdays');
  await shot('board8-390');
  await subDaily('390px', true);
  const sw = await ev(`({ dlg: ${q('#schedule-dialog')}.scrollWidth - ${q('#schedule-dialog')}.clientWidth, page: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth })`);
  check(18, '390px: nothing scrolls sideways with the sub-daily range open', sw.dlg <= 0 && sw.page <= 0, JSON.stringify(sw));
  await audit('sub-daily, 390');
}

// 19. The audits, every state above.
check(19, 'auditButtons reports nothing in #schedule-dialog', audits.buttons.length === 0, JSON.stringify(audits.buttons.slice(0, 8)));
check(19, 'auditType reports nothing in #schedule-dialog', audits.type.length === 0, JSON.stringify(audits.type.slice(0, 8)));

// ================================ dark (shots only) ================================
await scheme(true);
await size(720, 880);
await openDialog();
await shot('board6-720-dark');
await size(720, 1060);
await pickProject('nimbus-crm');
await preset('after');
await waitOptions();
await shot('board7-720-dark');
await size(720, 860);
await preset('weekdays');
await shot('board8-720-dark');
await scheme(false);

// 20. Memory defragment picked: the Memory row's two chips on one line, each at least 40 px tall, no task box, and the
// button audit clean in that state.
{
  await size(720, 880);
  await openDialog();
  const picked = await pickOption('#sx-ns-workflow', 'wf_memory_defrag');
  await tryWait(`!${q('#schedule-dialog .sx-ns-scope')}?.hidden`, 5000);
  const s = await ev(`(() => { const d = ${q('#schedule-dialog')}; const chips = [...d.querySelectorAll('.sx-ns-scopes [data-scope]')].map((b) => b.getBoundingClientRect());
    const task = d.querySelector('#sx-ns-task');
    return { chips: chips.map((r) => [Math.round(r.top), Math.round(r.height)]), task: task ? task.getClientRects().length : -1,
      row: d.querySelector('.sx-ns-scope').getClientRects().length }; })()`);
  const found = await ev(BUTTON_AUDIT);
  check(20, 'Memory defragment: both scope chips sit on one line, each at least 40px tall; the task box has no layout box; auditButtons reports nothing',
    picked && s.row > 0 && s.chips.length === 2 && Math.abs(s.chips[0][0] - s.chips[1][0]) <= 1 && s.chips.every((c) => c[1] >= 40)
    && s.task === 0 && found.length === 0, JSON.stringify({ picked, s, found: found.slice(0, 4) }));
  await shot('defrag-720');
}

check(21, 'no page errors or exceptions', errors.length === 0, errors.slice(0, 4).join(' | '));
await finish();
