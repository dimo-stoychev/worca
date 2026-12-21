#!/usr/bin/env node
// tools/verify-schedules-cdp.mjs — headless-Chrome proof of the Schedules page (docs/scheduled-runs.md; the schedules
// page plan, Task 9). Two scratch homes are seeded in process (Home A with every kind of schedule, Home B empty), the
// server runs in this process, and raw CDP drives Chrome at 1440x900 and 390x844 in the light scheme, then once in dark
// for the shots. Each of the plan's 18 checks prints ok/FAIL; the tool exits 1 on any failure. It writes the shots a
// person compares with the mockup boards (1, 2, 3, 4, 5, 9 and 10) to SCHEDULES_SHOTS (default a mkdtemp folder,
// printed). The board images are not in the repository: the proof checks the plan's values, not pixels.
// NOT part of `npm test`: it needs Chrome (test/verify-schedules-cdp.test.mjs keeps its checks from shrinking).
// Run: npm run verify:schedules [-- --root DIR] [--report-only]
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

// The page's own controls the boards draw (the row toggles, the calendar cells): the button audit treats them like the
// other screen-specific controls BUTTON_SPEC.controls lists. Anything else on the page is held to the one button
// component, the 40px pills (`.btn-pill`, Done's Load more among them) included. The plan's own copy "Cancel the N that wait" (the chain foot) is a decided
// label past the audit's three-word rule, like the exceptions auditButtons already names; nothing else is excused.
const PAGE_CONTROLS = ['.sx-row-btn', '.sx-cal-day'];
const DECIDED_LABEL = /^Cancel the \d+ that waits?$/;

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
/** One of the plan's checks: `n` is its number (1-18). */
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

// ---- homes: HOME holds settings.json, WORCA_HOME/.worca-cc the DB. Home B is the same HOME with an empty store.
const SHOTS = process.env.SCHEDULES_SHOTS ? path.resolve(process.env.SCHEDULES_SHOTS) : await mkdtemp(path.join(tmpdir(), 'worca-sx-shots-'));
await mkdir(SHOTS, { recursive: true });
const home = await scratch('worca-sx-home-');
const homeA = path.join(home, 'a'); const homeB = path.join(home, 'b');
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = homeA;
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
const code = path.join(home, 'code');
const PROJ = {};
for (const name of ['lumen-docs', 'nimbus-crm']) {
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
const notes = await import(fromRoot('src/core/notifications.mjs'));
srv = server;
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

// ---- time words, computed here from the local clock (Chrome runs in the same zone), never from the page's modules.
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const pad = (n) => String(n).padStart(2, '0');
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const dayTitle = (ms) => { const d = new Date(ms); return `${WD[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}`; };
const civil = (ms) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY; };
const ahead = (ms, now) => civil(ms) - civil(now);
const dayWord = (ms, now) => { const a = ahead(ms, now); return a === 0 ? 'today' : a === 1 ? 'tomorrow' : a === -1 ? 'yesterday' : `on ${dayTitle(ms)}`; };
const lastDay = (ms, now) => { const a = ahead(ms, now); return a === 0 ? 'Today' : a === -1 ? 'Yesterday' : dayTitle(ms); };
/** The last `n` local HH:MM instants strictly before `now`, newest first. */
function lastSlots(now, hh, mm, n) {
  const out = [];
  const d = new Date(now); d.setHours(hh, mm, 0, 0);
  if (d.getTime() >= now) d.setDate(d.getDate() - 1);
  while (out.length < n) { out.push(d.getTime()); d.setDate(d.getDate() - 1); }
  return out;
}

// ---- Home A seed (all times relative to the real now). Pipelines rows: a copy of seedPipelineRow's shape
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
const setMissed = (id, reason, at) => db.getDb().prepare("UPDATE scheduled_runs SET status = 'missed', fail_reason = ?, updated_at = ? WHERE id = ?").run(reason, iso(at), id);
let pidSeq = 0;
/** A ticket that fired at `at` and whose run ended `status` after `ms`. */
function fired(t, { dir, title, at, ms, status }) {
  const pid = `sx${String(++pidSeq).padStart(6, '0')}`;
  seedPipelineRow({ id: pid, projectKey: projectKey(dir), title, status, startedAt: iso(at + 5000), updatedAt: iso(at + 5000 + ms), elapsedMs: ms, prompt: title });
  sched.markTicketFired(t.id, { pipelineId: pid, now: at });
  return pid;
}
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const NOW = Date.now();
const anchor = dayKey(NOW);
const seed = {};
{
  const docs = PROJ['lumen-docs']; const crm = PROJ['nimbus-crm'];
  seed.translation = sched.createSchedule({ title: 'Translation sync', projectDir: docs, request: request(docs, 'Sync the translations.'),
    rule: { freq: 'weekly', weekdays: ['fr'], time: '17:00', tz, anchor } }).schedule;
  const nightly = sched.createSchedule({ title: 'Nightly dependency audit', projectDir: crm, request: request(crm, 'Audit the dependencies.'),
    rule: { freq: 'daily', time: '02:00', tz, anchor }, overlap: 'skip', maxFailures: 3 }).schedule;
  seed.nightly = nightly;
  sched.createSchedule({ title: 'Weekly broken-link sweep', projectDir: docs, request: request(docs, 'Find broken links.'),
    rule: { freq: 'weekly', weekdays: ['mo'], time: '07:30', tz, anchor } });
  // Nightly: done runs of 14 min at the newest, second and fourth slot; an error run at the third (two days ago).
  const slots = lastSlots(NOW, 2, 0, 4);
  seed.slots = slots;
  for (const at of [...slots].reverse()) {
    const t = sched.createTicket({ scheduleId: nightly.id, title: 'Nightly dependency audit', projectDir: crm, request: request(crm, 'Audit the dependencies.'), runAtMs: at, now: at });
    const bad = at === slots[2];
    const pid = fired(t, { dir: crm, title: 'Nightly dependency audit', at, ms: 14 * MIN + 20_000, status: bad ? 'error' : 'done' });
    sched.recordOutcome(t.id, { status: bad ? 'error' : 'done', pipelineId: pid, detail: bad ? 'npm audit failed' : null, now: at + 15 * MIN });
    // The error slot's run_error notice was dealt with: only the missed one-off and the stopped row need the person.
    if (bad) notes.resolveNotifications({ ticketId: t.id, now: new Date(at + DAY) });
  }
  // One-offs.
  sched.createTicket({ title: 'Release notes draft', projectDir: docs, request: request(docs, 'Draft the release notes.'), runAtMs: NOW + HOUR + 40 * MIN });
  const migrate = sched.createTicket({ title: 'Migrate settings page', projectDir: docs, request: request(docs, 'Migrate the settings page.'), runAtMs: NOW - 7 * HOUR, now: NOW - 8 * HOUR });
  seed.migrateDue = NOW - 7 * HOUR;
  seed.closedUntil = NOW - 25 * MIN;
  setMissed(migrate.id, 'Worca was not running.', seed.closedUntil);
  notes.addNotification({ kind: 'missed', ticketId: migrate.id, projectDir: docs, title: 'Migrate settings page',
    message: `was due at ${iso(seed.migrateDue)}. Worca was not running.`, now: new Date(seed.closedUntil) });
  seed.migrate = migrate;
  const bump = sched.createTicket({ title: 'Bump eslint config', projectDir: crm, request: request(crm, 'Bump the eslint config.'), runAtMs: NOW - 2 * HOUR, now: NOW - 3 * HOUR });
  const bumpPid = fired(bump, { dir: crm, title: 'Bump eslint config', at: NOW - 2 * HOUR, ms: 9 * MIN + 10_000, status: 'done' });
  sched.recordOutcome(bump.id, { status: 'done', pipelineId: bumpPid, now: NOW - 2 * HOUR + 10 * MIN });
  // A plain row of 5, its head timed in 6 h 40 min.
  let prev = sched.createTicket({ title: 'Upgrade to Node 24', projectDir: crm, request: request(crm, 'Upgrade to Node 24.'), runAtMs: NOW + 6 * HOUR + 40 * MIN });
  for (const title of ['Fix the failing tests', 'Update the CI images', 'Refresh the lockfile', 'Write the upgrade notes']) {
    prev = sched.createTicket({ title, projectDir: crm, request: request(crm, `${title}.`), after: { kind: 'ticket', id: prev.id }, afterPolicy: 'done', sourceFromPrevious: true });
  }
  // A plain row of 4 stopped at run 2: run 1 finished, run 2 ended with an error, runs 3 and 4 missed.
  const r1At = NOW - 5 * HOUR;
  const r1 = sched.createTicket({ title: 'Move tax rules to config', projectDir: docs, request: request(docs, 'Move the tax rules.'), runAtMs: r1At, now: r1At - HOUR });
  fired(r1, { dir: docs, title: 'Move tax rules to config', at: r1At, ms: 22 * MIN, status: 'done' });
  const r2 = sched.createTicket({ title: 'Split the invoice module', projectDir: docs, request: request(docs, 'Split the invoice module.'), after: { kind: 'ticket', id: r1.id }, afterPolicy: 'done', sourceFromPrevious: true, now: r1At - HOUR });
  const r2At = r1At + 23 * MIN;
  const r2Pid = fired(r2, { dir: docs, title: 'Split the invoice module', at: r2At, ms: 11 * MIN, status: 'error' });
  notes.addNotification({ kind: 'run_error', ticketId: r2.id, pipelineId: r2Pid, projectDir: docs, title: 'Split the invoice module',
    message: 'ended with an error: tests failed.', now: new Date(r2At + 11 * MIN) });
  let before = r2;
  for (const title of ['Rename the invoice tables', 'Update the invoice docs']) {
    const t = sched.createTicket({ title, projectDir: docs, request: request(docs, `${title}.`), after: { kind: 'ticket', id: before.id }, afterPolicy: 'done', sourceFromPrevious: true, now: r1At - HOUR });
    setMissed(t.id, 'The run before it ended with an error.', r2At + 12 * MIN);
    notes.addNotification({ kind: 'missed', ticketId: t.id, projectDir: docs, title, message: `was waiting for ‘${before.title}’, which ended with an error.`, now: new Date(r2At + 12 * MIN) });
    before = t;
  }
  // 45 runs that finished more than six weeks ago (before the calendar's month): Done's second page.
  seed.oldRuns = 45;
  for (let i = 0; i < seed.oldRuns; i++) {
    const at = NOW - 45 * DAY - i * 6 * HOUR;
    const t = sched.createTicket({ title: `Weekly report ${seed.oldRuns - i}`, projectDir: docs, request: request(docs, 'Write the weekly report.'), runAtMs: at, now: at - HOUR });
    fired(t, { dir: docs, title: `Weekly report ${seed.oldRuns - i}`, at, ms: 6 * MIN, status: 'done' });
  }
  seed.badDays = new Set([dayKey(slots[2]), dayKey(r2At)]);
  seed.todayStarts = [...slots, NOW - 2 * HOUR, NOW - 7 * HOUR, r1At, r2At].filter((at) => ahead(at, NOW) === 0).length;
}
// The answering server is this process's: it lists what was just seeded (before any write through it).
{
  const r = await (await fetch(`${base}/api/schedules`)).json();
  const titles = (r.schedules || []).map((s) => s.title);
  if (!titles.includes('Translation sync')) { console.error(`the server at ${base} is not this proof's: ${JSON.stringify(titles)}`); await shutdown(1); }
  for (const [url, body] of [['/api/settings', { uiLevel: 'expert' }], ['/api/onboarding', { welcomeSeen: true, hidden: true }]]) {
    const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`POST ${url}: HTTP ${res.status}`);
  }
}
log(`server ${base} (root ${ROOT})`);

// ---- chrome + cdp
const profile = await scratch('worca-sx-profile-');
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
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: p.x, y: p.y });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', buttons: 0, clickCount: 1 });
  await settle();
}
async function press(key, code, vk) {
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  await settle();
}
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
/** The drawn box of `expr`'s ::before (DOM.getBoxModel: a measurement, not the rule's own numbers). */
async function beforeBox(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr });
  if (!r.result || !r.result.objectId) return null;
  const { node } = await cdp('DOM.describeNode', { objectId: r.result.objectId, depth: 0 });
  const pseudo = (node.pseudoElements || []).find((p) => p.pseudoType === 'before');
  if (!pseudo) return null;
  const { model } = await cdp('DOM.getBoxModel', { backendNodeId: pseudo.backendNodeId });
  const xs = [0, 2, 4, 6].map((i) => model.border[i]); const ys = [1, 3, 5, 7].map((i) => model.border[i]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
let nav = 0;
async function open(hash, ready = "!!document.querySelector('#schedules-page .sx-table') && !!document.getElementById('schedules-headline').textContent") {
  await cdp('Page.navigate', { url: `${base}/?p=${++nav}#${hash}` });
  const ok = await tryWait(ready, 20000);
  await ev("document.getElementById('welcome-modal')?.remove();0");
  await settle();
  return ok;
}
async function scheme(dark) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
}
async function width(w) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: w >= 760 ? 900 : 844, deviceScaleFactor: 1, mobile: w < 760 });
  await settle();
}
const rowExpr = (title) => `[...document.querySelectorAll('#schedules-page .sx-row')].find((r) => r.querySelector('.sx-title-text')?.textContent === ${JSON.stringify(title)})`;
const toggleOf = (title) => `(${rowExpr(title)})?.querySelector('.sx-row-btn[data-act="toggle"]')`;
const BUTTON_AUDIT = `(${auditButtons})(document.querySelector('.view[data-view="schedules"]'), ${JSON.stringify({ ...BUTTON_SPEC, controls: [...BUTTON_SPEC.controls, ...PAGE_CONTROLS] })}, null)`;
const TYPE_AUDIT = `(${auditType})(document.querySelector('.view[data-view="schedules"]'), ${JSON.stringify(TYPE_SPEC)}, null)`;

await cdp('Page.enable'); await cdp('Runtime.enable');

// ================================ Home A, light ================================
await scheme(false);
for (const W of [1440, 390]) {
  const at = `${W}px`;
  await width(W);
  const loaded = await open('schedules');
  // 1. The body's content box and the headline's left edge.
  const b = await ev(`(() => { const body = ${q('.sx-body')}; const h = ${q('#schedules-headline')}; if (!body) return null;
    const r = body.getBoundingClientRect(); const cs = getComputedStyle(body);
    const px = (k) => parseFloat(cs[k]) || 0;
    return { w: r.width - px('paddingLeft') - px('paddingRight') - px('borderLeftWidth') - px('borderRightWidth'),
      left: r.left + px('paddingLeft') + px('borderLeftWidth'), h1: h ? h.getBoundingClientRect().left : null }; })()`);
  if (!loaded || !b) { check(1, `${at}: the page has .sx-body`, false, 'no .sx-body: the page is not the new Schedules page'); await finish(); }
  check(1, `${at}: .sx-body content box${W === 1440 ? ' is 860px wide and' : ''} starts at the headline's left edge`,
    (W !== 1440 || Math.abs(b.w - 860) <= 1) && Math.abs(b.left - b.h1) <= 1, JSON.stringify(b));
  // 2. The headline.
  const h1 = await ev(`(() => { const h = ${q('#schedules-headline')}; const cs = getComputedStyle(h); return { size: cs.fontSize, weight: String(cs.fontWeight), text: h.textContent }; })()`);
  check(2, `${at}: the headline is 28px/600 and reads "2 things need you"`, h1.size === '28px' && h1.weight === '600'
    && /^(Next run starts (in .+|now)|\d+ things? needs? you|\d+ runs? waits? (their|its) turn|Nothing has a start time)$/.test(h1.text) && h1.text === '2 things need you', JSON.stringify(h1));
  // 3. The two header pills.
  const pill = await token('border-top-left-radius', '--r-pill'); const ink = await token('background-color', '--ink');
  const hd = await ev(`[${q('#schedules-day')}, ${q('#schedules-new')}].map((e) => { const cs = getComputedStyle(e);
    return { h: Math.round(e.getBoundingClientRect().height), r: cs.borderTopLeftRadius, rr: cs.borderBottomRightRadius, bg: cs.backgroundColor }; })`);
  check(3, `${at}: #schedules-day and #schedules-new are 40px pills, New schedule is ink`,
    hd.every((x) => x.h === 40 && x.r === pill && x.rr === pill) && hd[1].bg === ink, JSON.stringify({ hd, pill, ink }));
  // 4. Needs you's colours.
  const amberInk = await token('color', '--amber-ink-strong'); const wash = await token('background-color', '--amber-wash');
  const rlg = await token('border-top-left-radius', '--r-lg');
  const nd = await ev(`(() => { const h = ${q('.sx-needs')}; const c = ${q('.sx-need')}; if (!h || !c) return null;
    return { color: getComputedStyle(h).color, bg: getComputedStyle(c).backgroundColor, r: getComputedStyle(c).borderTopLeftRadius, n: document.querySelectorAll('.sx-need').length }; })()`);
  check(4, `${at}: Needs you is --amber-ink-strong, its cards --amber-wash with --r-lg corners`,
    !!nd && nd.color === amberInk && nd.bg === wash && nd.r === rlg && nd.n === 2, JSON.stringify({ nd, amberInk, wash, rlg }));
  // 5. The missed one-off's card.
  const why = `Due ${dayWord(seed.migrateDue, NOW)} at ${hhmm(seed.migrateDue)}. Worca was closed until ${hhmm(seed.closedUntil)}.`;
  const card = await ev(`(() => { const c = [...document.querySelectorAll('.sx-need')].find((n) => n.querySelector('.sx-need-title')?.textContent.includes('Migrate settings page'));
    if (!c) return null; return { title: c.querySelector('.sx-need-title').textContent, why: c.querySelector('.sx-need-why')?.textContent,
      buttons: [...c.querySelectorAll('.sx-need-acts button')].map((x) => x.textContent.trim()) }; })()`);
  check(5, `${at}: the missed card reads its title, "${why}" and Run now / Cancel it / Reschedule`,
    !!card && card.title === '‘Migrate settings page’ did not start' && card.why === why
    && JSON.stringify(card.buttons) === JSON.stringify(['Run now', 'Cancel it', 'Reschedule']), JSON.stringify(card));
  // 6. Rows.
  const rw = await ev(`(() => { const btns = [...document.querySelectorAll('#schedules-page .sx-row-btn')]; const times = [...document.querySelectorAll('#schedules-page .sx-time')];
    const rows = [...document.querySelectorAll('#schedules-page .sx-row')];
    return { n: btns.length, minH: [...new Set(btns.map((x) => getComputedStyle(x).minHeight))], shortest: Math.min(...btns.map((x) => Math.round(x.getBoundingClientRect().height))),
      times: [...new Set(times.map((x) => Math.round(x.getBoundingClientRect().width)))], radius: [...new Set(rows.map((x) => getComputedStyle(x).borderTopLeftRadius))],
      shadow: [...new Set(rows.map((x) => getComputedStyle(x).boxShadow))] }; })()`);
  check(6, `${at}: rows are 68px toggles with a 64px time column, --r-lg corners and no shadow`, rw.n > 0
    && rw.minH.length === 1 && rw.minH[0] === '68px' && rw.shortest >= 68 && rw.times.length === 1 && rw.times[0] === 64
    && rw.radius.length === 1 && rw.radius[0] === rlg && rw.shadow.length === 1 && rw.shadow[0] === 'none', JSON.stringify({ rw, rlg }));
  // 7. Opening the "Nightly dependency audit" row.
  await click(toggleOf('Nightly dependency audit'));
  const last = `${lastDay(seed.slots[0], NOW)} at 02:00, finished in 14 min`;
  const op = await ev(`(() => { const row = ${rowExpr('Nightly dependency audit')}; const o = row && row.querySelector('.sx-open'); if (!o) return null;
    const chips = [...o.querySelectorAll('.sx-chip')];
    return { expanded: row.querySelector('.sx-row-btn').getAttribute('aria-expanded'), sentence: o.querySelector('.sx-sentence')?.textContent,
      chips: chips.length, firstBg: chips[0] ? getComputedStyle(chips[0]).backgroundColor : null, last: o.querySelector('.sx-last-line')?.textContent,
      rules: [...o.querySelectorAll('.sx-rules li')].map((x) => x.textContent),
      acts: [...o.querySelectorAll('.sx-acts > button, .sx-acts > label')].map((x) => x.textContent.trim()),
      heights: [...o.querySelectorAll('.sx-acts > button')].map((x) => Math.round(x.getBoundingClientRect().height)) }; })()`);
  check(7, `${at}: the opened series reads "Every day at 02:00", 3 chips (first ink), "${last}", its rules and Run now · Skip next · Edit · On · Delete (40px)`,
    !!op && op.expanded === 'true' && op.sentence === 'Every day at 02:00' && op.chips === 3 && op.firstBg === ink && op.last === last
    && op.rules.includes('Skipped if the last run is still going') && op.rules.includes('Pauses after 3 failures')
    && JSON.stringify(op.acts) === JSON.stringify(['Run now', 'Skip next', 'Edit', 'On', 'Delete']) && op.heights.length === 4 && op.heights.every((x) => x === 40),
    JSON.stringify({ op, ink }));
  if (W === 1440) await shot('board2-1440');
  // 16 (1/2). The audits, with a row open.
  const offB = (await ev(BUTTON_AUDIT)).filter((x) => !(x.rule === 'long-label' && DECIDED_LABEL.test(x.got)));
  const offT = await ev(TYPE_AUDIT);
  check(16, `${at}: auditButtons reports nothing on the page`, offB.length === 0, JSON.stringify(offB.slice(0, 8)));
  check(16, `${at}: auditType reports nothing on the page`, offT.length === 0, JSON.stringify(offT.slice(0, 8)));
  // 8. A second row closes the first; the hash names it.
  await click(toggleOf('Translation sync'));
  const two = await ev(`({ first: (${rowExpr('Nightly dependency audit')}).querySelector('.sx-row-btn').getAttribute('aria-expanded'),
    firstOpen: !!(${rowExpr('Nightly dependency audit')}).querySelector('.sx-open'), second: (${rowExpr('Translation sync')}).querySelector('.sx-row-btn').getAttribute('aria-expanded'),
    open: document.querySelectorAll('#schedules-page .sx-open').length, hash: location.hash })`);
  const want = `#schedules/s:${encodeURIComponent(seed.translation.id)}`;
  check(8, `${at}: opening a second row closes the first and the hash is ${want}`,
    two.first === 'false' && !two.firstOpen && two.second === 'true' && two.open === 1 && two.hash === want, JSON.stringify(two));
  await click(toggleOf('Translation sync'));
  // 9. The stopped line of runs: its head names the run that ended with an error.
  const redInk = await token('background-color', '--red-ink');
  const stoppedLine = `[...document.querySelectorAll('.sx-chain')].find((x) => x.querySelector('.sx-line-state')?.textContent === 'ended with an error')`;
  const ch = await ev(`(() => { const c = ${stoppedLine};
    if (!c) return null; const head = c.querySelector('.sx-line-head'); const mark = head && head.querySelector('.sx-line-mark');
    const row = c.querySelector('.sx-row.is-rail'); const dot = row && row.querySelector('.sx-rail-dot');
    const rr = row ? row.getBoundingClientRect() : null; const dr = dot ? dot.getBoundingClientRect() : null; const mr = mark ? mark.getBoundingClientRect() : null;
    return { title: head && head.querySelector('.sx-line-title')?.textContent, color: getComputedStyle(c.querySelector('.sx-line-state')).color,
      mark: mark && mark.className, markSize: mr && [mr.width, mr.height], markBg: mark && getComputedStyle(mark).backgroundColor,
      spots: [...c.querySelectorAll('.sx-row .sx-t1')].map((x) => x.textContent), eta: c.querySelector('.sx-row .sx-eta')?.textContent,
      rowLeft: rr && rr.left, dot: dr && [dr.width, dr.height], add: c.querySelector('.sx-add-end')?.textContent.trim(), cancel: c.querySelector('.sx-cancel-waiting')?.textContent.trim() }; })()`);
  const headRail = ch ? await beforeBox(`(${stoppedLine}).querySelector('.sx-line-head')`) : null;
  const rail = ch ? await beforeBox(`(${stoppedLine}).querySelector('.sx-row.is-rail')`) : null;
  check(9, `${at}: the stopped line's head reads "Split the invoice module" "ended with an error" in --amber-ink-strong on a 12x12 --red-ink dot, its rail runs into the first card's with no gap (Next, cannot start; 2nd in line), the card rail 11px left of the card, a 10x10 dot and its foot: "Cancel the 2 that wait" and no "Add a run at the end" (its last runs were missed: nothing can wait on them)`,
    !!ch && !!rail && !!headRail && ch.title === 'Split the invoice module' && ch.color === amberInk
    && /\bsx-bad-dot\b/.test(ch.mark || '') && ch.markSize && ch.markSize[0] === 12 && ch.markSize[1] === 12 && ch.markBg === redInk
    && rail.top - headRail.bottom <= 0.5 && rail.top > headRail.top && Math.abs(headRail.left - rail.left) <= 0.5 && Math.abs(headRail.right - rail.right) <= 0.5
    && JSON.stringify(ch.spots) === JSON.stringify(['Next', '2nd']) && ch.eta === 'cannot start'
    && Math.abs(rail.left - (ch.rowLeft - 11)) <= 1 && ch.dot && ch.dot[0] === 10 && ch.dot[1] === 10
    && ch.add === undefined && ch.cancel === 'Cancel the 2 that wait', JSON.stringify({ ch, headRail, rail, amberInk, redInk }));
  if (W === 1440) {
    await ev(`for (const e of [document.querySelector('main.main'), document.scrollingElement]) if (e) e.scrollTop = 0;0`);
    await shot('board1-1440');
    await ev(`(${q('.sx-needs')}).scrollIntoView({ block: 'start' });0`);
    await shot('board3-1440');
  } else {
    await ev(`for (const e of [document.querySelector('main.main'), document.scrollingElement]) if (e) e.scrollTop = 0;0`);
    await shot('board9-390');
  }
  // 10. The calendar.
  await click(q('#schedules-day'));
  const shown = await tryWait(`!!${q('#schedules-cal')} && !${q('#schedules-cal')}.hidden`, 3000);
  const hover = await token('background-color', '--hover');
  const cal = await ev(`(() => { const a = ${q('#schedules-cal')}; const body = ${q('.sx-body')}; const table = ${q('.sx-table')}; if (!a) return null;
    const cs = getComputedStyle(a); const r = a.getBoundingClientRect(); const br = body.getBoundingClientRect(); const bcs = getComputedStyle(body);
    const cells = [...a.querySelectorAll('.sx-cal-day')]; const today = a.querySelector('.sx-cal-day.is-today');
    return { position: cs.position, w: r.width, right: r.right, top: r.top, shadow: cs.boxShadow, bodyRight: br.right,
      bodyW: br.width - parseFloat(bcs.paddingLeft) - parseFloat(bcs.paddingRight), tableTop: table.getBoundingClientRect().top,
      heights: [...new Set(cells.map((c) => Math.round(c.getBoundingClientRect().height)))], n: cells.length,
      todayBg: today ? getComputedStyle(today).backgroundColor : null,
      bad: cells.filter((c) => c.querySelector('i.is-bad')).map((c) => c.dataset.day) }; })()`);
  const badDays = [...seed.badDays];
  const geo = !cal ? false : W === 1440
    ? cal.position === 'absolute' && Math.abs(cal.w - 340) <= 1 && Math.abs(cal.right - cal.bodyRight) <= 1 && cal.shadow !== 'none'
    : cal.position === 'static' && Math.abs(cal.w - cal.bodyW) <= 1 && cal.top < cal.tableTop;
  check(10, `${at}: the day button shows the calendar ${W === 1440 ? 'floating (absolute, 340px, right-aligned, shadowed)' : 'in the flow above the table (static, full width)'}, 40px cells, today on --hover, the error days marked`,
    shown && geo && cal.heights.length === 1 && cal.heights[0] === 40 && (cal.n === 35 || cal.n === 42) && cal.todayBg === hover
    && badDays.every((d) => cal.bad.includes(d)), JSON.stringify({ cal, hover, badDays }));
  await shot(W === 1440 ? 'board5-1440' : 'board10-390');
  // 12. Escape closes the calendar and gives the focus back to the day button.
  const inCal = await ev(`!!document.activeElement?.closest('#schedules-cal')`);
  await press('Escape', 'Escape', 27);
  const esc = await ev(`({ hidden: ${q('#schedules-cal')}.hidden, focus: document.activeElement?.id || document.activeElement?.tagName, expanded: ${q('#schedules-day')}.getAttribute('aria-expanded') })`);
  check(12, `${at}: Escape closes the calendar and the focus returns to #schedules-day`, inCal && esc.hidden && esc.focus === 'schedules-day' && esc.expanded === 'false', JSON.stringify({ inCal, esc }));
  // 11. Picking today, then Back to all days.
  await click(q('#schedules-day'));
  await click(`${q('#schedules-cal')}.querySelector('.sx-cal-day.is-today')`);
  const dayOk = await tryWait(`!!${q('.sx-dayhead')}`, 3000);
  const dv = await ev(`(() => { const rows = [...document.querySelectorAll('#schedules-page .sx-table > .sx-row')]; const past = rows.filter((r) => r.classList.contains('is-past'));
    return { label: ${q('#schedules-day .sx-day-label')}.textContent, title: ${q('.sx-dayhead h2')}?.textContent, sub: ${q('.sx-dayhead-sub')}?.textContent,
      rows: rows.length, past: past.length, dots: past.filter((r) => r.querySelector('.sx-out-dot')).length,
      parts: document.querySelectorAll('#schedules-page .sx-part').length }; })()`);
  const todayTitle = dayTitle(NOW);
  const nStarts = Number((/^(\d+) starts?$/.exec(dv.sub || '') || [])[1]);
  const pickOk = dayOk && dv.label === todayTitle && dv.title === todayTitle && nStarts === dv.rows && dv.past === dv.dots
    && dv.past >= seed.todayStarts && dv.parts === 0;
  await click(q('.sx-back-days'));
  const back = await ev(`({ label: ${q('#schedules-day .sx-day-label')}.textContent, head: !!${q('.sx-dayhead')}, done: !!${q('#sx-done')},
    parts: [...document.querySelectorAll('#schedules-page .sx-part h2')].map((h) => h.textContent) })`);
  check(11, `${at}: picking today reads "${todayTitle}" and "N starts" with an outcome dot on each past row; Back to all days restores the parts`,
    pickOk && back.label === 'Any day' && !back.head && back.done && JSON.stringify(back.parts) === JSON.stringify(['At a time', 'One after another', 'Done']),
    JSON.stringify({ dv, back, todayStarts: seed.todayStarts }));
  if (W === 390) {
    // 14. No sideways scroll at 390 and 290, with the calendar open and a row open with its Details.
    for (const w of [390, 290]) {
      await width(w);
      await click(toggleOf('Nightly dependency audit'));
      await click(`(${rowExpr('Nightly dependency audit')}).querySelector('.sx-details-btn')`);
      await click(q('#schedules-day'));
      const sc = await ev(`(() => { const view = ${q('.view[data-view="schedules"]')}; const over = [];
        for (let e = view; e; e = e.parentElement) if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) over.push(e.tagName + '.' + e.className);
        const sig = (e) => e.tagName.toLowerCase() + [...e.classList].map((c) => '.' + c).join('');
        const wide = [...view.querySelectorAll('*')].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && r.right > innerWidth + 0.5)
          .slice(0, 6).map(({ e, r }) => sig(e) + ' ' + Math.round(r.left) + '..' + Math.round(r.right) + ' "' + (e.textContent || '').trim().slice(0, 30) + '"');
        return { doc: document.scrollingElement.scrollWidth, inner: innerWidth, over, wide, calOpen: !${q('#schedules-cal')}.hidden }; })()`);
      check(14, `${w}px: nothing scrolls sideways (calendar and a row with its Details open)`, sc.doc <= sc.inner && sc.over.length === 0 && sc.calOpen, JSON.stringify(sc));
      await press('Escape', 'Escape', 27);
      await click(toggleOf('Nightly dependency audit'));
    }
  }
}

// ================================ Home A, dark (shots only) ================================
await scheme(true);
await width(1440);
await open('schedules');
await ev(`for (const e of [document.querySelector('main.main'), document.scrollingElement]) if (e) e.scrollTop = 0;0`);
await shot('board1-1440-dark');
await click(toggleOf('Nightly dependency audit'));
await shot('board2-1440-dark');
await ev(`(${q('.sx-needs')}).scrollIntoView({ block: 'start' });0`);
await shot('board3-1440-dark');
await click(toggleOf('Nightly dependency audit'));
await click(q('#schedules-day'));
await shot('board5-1440-dark');
await press('Escape', 'Escape', 27);
await width(390);
await open('schedules');
await shot('board9-390-dark');
await click(q('#schedules-day'));
await shot('board10-390-dark');
await press('Escape', 'Escape', 27);
await scheme(false);
await width(1440);

// 15. Old tab links land on the page; activity goes to Done.
{
  const doneHead = q('#sx-done .sx-part h2');
  const once = await open('schedules/once', `location.hash === '#schedules' && !!${q('#schedules-page .sx-table')}`);
  const onceState = await ev(`({ hash: location.hash, rows: document.querySelectorAll('#schedules-page .sx-row').length, onDone: document.activeElement === ${doneHead} })`);
  const act = await open('schedules/activity', `location.hash === '#schedules' && !!${doneHead}`);
  const focused = act && await tryWait(`document.activeElement === ${doneHead}`, 5000);
  const actState = await ev(`({ hash: location.hash, onDone: document.activeElement === ${doneHead}, top: Math.round(${doneHead}.getBoundingClientRect().top), vh: innerHeight })`);
  check(15, '#schedules/once and #schedules/activity land on #schedules; activity scrolls to Done and focuses its head',
    once && act && focused && onceState.rows > 0 && !onceState.onDone && actState.onDone && actState.top >= 0 && actState.top < actState.vh, JSON.stringify({ onceState, actState }));
}

// 13. Done: the last part, listed with no press, newest first, 40 rows and Load more, outcome dots, Mark all read.
{
  await open('schedules');
  const green = await token('background-color', '--green'); const peach = await token('background-color', '--peach-ink');
  const readDone = `(async () => { const list = ${q('#sx-done')}; if (!list) return null;
    const [h, n] = await Promise.all([fetch('/api/schedules/history?limit=500').then((r) => r.json()), fetch('/api/notifications?scope=schedule').then((r) => r.json())]);
    const at = new Map([...(h.starts || []).map((s) => ['h:' + s.ticketId, Date.parse(s.at)]), ...(n.notifications || []).map((x) => ['n:' + x.id, Date.parse(x.createdAt)])]);
    const rows = [...list.querySelectorAll('.sx-row[data-key]')];
    const times = rows.map((r) => at.get(r.dataset.key));
    const byRule = (t) => rows.find((r) => r.querySelector('.sx-rule')?.textContent === t);
    const byTitle = (t) => rows.find((r) => r.querySelector('.sx-title-text')?.textContent === t);
    const dot = (r) => { const d = r && r.querySelector('.sx-out-dot'); return d ? getComputedStyle(d).backgroundColor : null; };
    const nine = byRule('Finished in 9 min'); const miss = byTitle('Migrate settings page');
    const more = list.querySelector('[data-act="more"]');
    return { head: list.querySelector('.sx-part h2')?.textContent, lastPart: ${q('#schedules-page .sx-table')}.lastElementChild === list,
      n: rows.length, ordered: times.every((t, i) => Number.isFinite(t) && (i === 0 || t <= times[i - 1])),
      more: more ? more.textContent : null, moreEnds: !!more && list.lastElementChild === more, moreH: more ? Math.round(more.getBoundingClientRect().height) : null,
      nineDot: dot(nine), missRule: miss && miss.querySelector('.sx-rule')?.textContent, missDot: dot(miss), mark: !!list.querySelector('.sx-mark-read'),
      badge: ${q('#nav-schedules-unread')}?.hidden }; })()`;
  const er = await ev(readDone);
  await ev(`${q('#sx-done')}?.scrollIntoView({ block: 'start' });0`);
  await shot('done-1440');
  await ev(`${q('#sx-done [data-act="more"]')}?.scrollIntoView({ block: 'end' });0`);
  await shot('done-more-1440');
  const okList = !!er && er.head === 'Done' && er.lastPart && er.n === 40 && er.ordered && er.more === 'Load more' && er.moreEnds && er.moreH === 40
    && er.nineDot === green && er.missRule === 'Did not start' && er.missDot === peach && er.mark && er.badge === false;
  // Load more: the 45 old runs and the newer starts are fewer than 80, so the second page is the last.
  if (er && er.more) await click(q('#sx-done [data-act="more"]'));
  const grew = await tryWait(`document.querySelectorAll('#sx-done .sx-row').length > 40`, 5000);
  const all = await ev(readDone);
  const okMore = grew && !!all && all.n >= seed.oldRuns + 8 && all.n <= 80 && all.ordered && all.more === null;
  if (er && er.mark) await click(q('.sx-mark-read'));
  const gone = await tryWait(`${q('#nav-schedules-unread')}.hidden === true`, 5000);
  check(13, 'Done is the last part, listed with no press: 40 rows newest first and a 40px "Load more" that adds the rest in order, a green "Finished in 9 min", an amber (--peach-ink) "Did not start", and Mark all read hides the unread badge',
    okList && okMore && gone, JSON.stringify({ er, all, green, peach, gone }));
}
check(16, 'no page exceptions in Home A', errors.length === 0, errors.slice(0, 4).join(' | '));

// ================================ Home B: empty ================================
db.closeDb();
process.env.WORCA_HOME = homeB;
{
  const r = await (await fetch(`${base}/api/schedules`)).json();
  if ((r.schedules || []).length || (r.tickets || []).length) throw new Error('Home B is not empty');
}
for (const dark of [false, true]) {
  await scheme(dark);
  await width(1440);
  await open('schedules', `!!${q('#schedules-page .sx-empty')}`);
  await shot(dark ? 'board4-1440-dark' : 'board4-1440');
}
await scheme(false);
await open('schedules', `!!${q('#schedules-page .sx-empty')}`);
const em = await ev(`({ h1: ${q('#schedules-headline')}.textContent, h2: ${q('.sx-empty h2')}?.textContent,
  ex: [...document.querySelectorAll('.sx-example')].map((x) => Math.round(x.getBoundingClientRect().height)),
  box: Math.round(${q('.sx-empty')}.getBoundingClientRect().height), done: !!${q('#sx-done')} })`);
check(17, 'Home B: "Nothing is scheduled yet", "Start from an example", three one-line 40px examples in a panel of at most 200px, no Done',
  em.h1 === 'Nothing is scheduled yet' && em.h2 === 'Start from an example' && em.ex.length === 3 && em.ex.every((x) => x === 40) && em.box <= 200 && !em.done, JSON.stringify(em));
// 18. The "Every Monday" example opens New run with the New schedule dialog on Weekly, Monday, 07:30.
{
  const ex = `[...document.querySelectorAll('.sx-example')].find((x) => x.querySelector('.sx-ex-sub')?.textContent === 'Every Monday')`;
  const found = await ev(`!!(${ex})`);
  if (found) await click(ex);
  const landed = found && await tryWait(`location.hash === '#new' && !!${q('#schedule-dialog .sx-ns')}`, 8000);
  await settle();
  const dlg = await ev(`(() => { const m = ${q('#schedule-dialog')}; if (!m) return { hash: location.hash, sheet: !!${q('#schedule-modal')} };
    return { hash: location.hash, shown: m.getClientRects().length > 0 && !m.hidden, sheet: !!${q('#schedule-modal')},
      preset: [...m.querySelectorAll('.sx-ns-presets [aria-pressed="true"]')].map((b) => b.dataset.preset),
      days: [...m.querySelectorAll('.sx-ns-day[aria-pressed="true"]')].map((b) => b.dataset.day), time: m.querySelector('#sx-ns-at')?.value }; })()`);
  await shot('example-dialog-1440');
  check(18, 'the "Every Monday" example lands on #new with the dialog open on Weekly, Monday, 07:30',
    landed && dlg.hash === '#new' && dlg.shown && !dlg.sheet && JSON.stringify(dlg.preset) === '["weekly"]' && JSON.stringify(dlg.days) === '["mo"]' && dlg.time === '07:30',
    JSON.stringify(dlg));
}
check(16, 'no page exceptions', errors.length === 0, errors.slice(0, 4).join(' | '));
await finish();
