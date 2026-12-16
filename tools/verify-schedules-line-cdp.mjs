#!/usr/bin/env node
// tools/verify-schedules-line-cdp.mjs — headless-Chrome proof of the Schedules page's "runs wait in line" (the
// schedules-runs-wait-in-line plan, section 5.9; docs/scheduled-runs.md). Seven scratch homes, one per mockup state
// (s1-s7), are seeded in process through the real store functions; the server runs in this process and raw CDP drives
// Chrome in the light scheme: s1 at 960 px, s2-s7 at 720 px, and every state again at 390 px (board 8 is s3 at 390).
// Each named check prints ok/FAIL; the tool exits 1 on any failure. The page shots (page-<state>-<width>.png) go to
// --out (default $SCHEDULES_LINE_SHOTS, else a mkdtemp folder, printed). With --boards, compare-<state>.html puts each
// mockup board beside its page shot, with a CDP screenshot of it (compare-<state>.png).
// NOT part of `npm test`: it needs Chrome (test/verify-schedules-line-cdp.test.mjs keeps its source from shrinking).
// Run: npm run verify:schedules-line [-- --root DIR] [--out DIR] [--boards DIR] [--report-only]
//   --root DIR     the tree whose server and store are used and whose ui/public is served (default: this repo)
//   --out DIR      where the page shots and compare pages go
//   --boards DIR   the folder holding the mockup boards (board<N>-*.png)
//   --report-only  print the failed checks but exit 0
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir, readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = (k, d = null) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const ROOT = path.resolve(arg('--root', fileURLToPath(new URL('..', import.meta.url))));
const REPORT_ONLY = process.argv.includes('--report-only');
const BOARDS = arg('--boards') ? path.resolve(arg('--boards')) : null;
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
/** One named check: `n` is its number in the plan's list (1-10; 0 is the seed itself; 11 came with review cycle 1). */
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
  console.log(`shots: ${OUT}`);
  await shutdown(failures.length && !REPORT_ONLY ? 1 : 0);
}
const scratch = async (prefix) => { const d = await mkdtemp(path.join(tmpdir(), prefix)); made.push(d); return d; };

// ---- homes: HOME holds settings.json; each state's WORCA_HOME/.worca-cc holds its own DB.
const OUT = arg('--out') ? path.resolve(arg('--out'))
  : process.env.SCHEDULES_LINE_SHOTS ? path.resolve(process.env.SCHEDULES_LINE_SHOTS) : await mkdtemp(path.join(tmpdir(), 'worca-sxl-shots-'));
await mkdir(OUT, { recursive: true });
const home = await scratch('worca-sxl-home-');
const homeOf = (id) => path.join(home, id);
process.env.HOME = home; process.env.USERPROFILE = home;
process.env.WORCA_HOME = homeOf('s1');
process.env.WORCA_TEST_ALLOW_HOME_FALLBACK = '1';
process.env.WORCA_MOCK = '1';
// The project the boards name: a repository folder called "worca".
const DIR = path.join(home, 'code', 'worca');
await mkdir(DIR, { recursive: true });
for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 'proof@worca.local'], ['config', 'user.name', 'proof']]) execFileSync('git', a, { cwd: DIR });
await writeFile(path.join(DIR, 'README.md'), '# worca\n');
execFileSync('git', ['add', '-A'], { cwd: DIR });
execFileSync('git', ['commit', '-qm', 'init'], { cwd: DIR });

const { server } = await import(fromRoot('ui/server.mjs'));
const db = await import(fromRoot('src/core/db.mjs'));
const { projectKey } = await import(fromRoot('src/core/store.mjs'));
const sched = await import(fromRoot('src/core/scheduler.mjs'));
const seqs = await import(fromRoot('src/core/run-sequences.mjs'));
srv = server;
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
log(`server ${base} (root ${ROOT})`);

// ---- seeding through the real store functions; every time is relative to the real now.
const MIN = 60_000; const HOUR = 60 * MIN;
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayKey = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const iso = (ms) => new Date(ms).toISOString();
const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
const KEY = projectKey(DIR);
const request = (prompt) => ({ prompt, projectDir: DIR, workflowId: 'wf_default' });
let pidSeq = 0;
const liveRuns = [];   // the seeded running rows: boot maintenance must not have settled them before a shot
/** A pipelines row (seedPipelineRow's shape; tools never import test/). A running row carries its run clock
 *  (elapsed_since = its start) and a live owner (this process, a fresh heartbeat), as a working run does. */
function runRow({ title, status, startMs, ms = 0 }) {
  const id = `sxl${String(++pidSeq).padStart(6, '0')}`;
  const live = status === 'running';
  db.tx(() => {
    db.getDb().prepare(`
      INSERT INTO pipelines (id, project_key, workspace_key, target, title, base_name,
        date_prefix, status, phase, cycle, started_at, updated_at, total_cost_usd,
        total_active_ms, prompt, branch, workspace_meta, stepper, tools,
        owner_pid, owner_host, heartbeat_at, elapsed_ms, elapsed_since)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(id, KEY, null, 'project', title, null, null, status, status, 0, iso(startMs), iso(live ? Date.now() : startMs + ms), 0, ms, title,
      null, null, null, null, live ? process.pid : null, live ? hostname() : null, live ? iso(Date.now()) : null, live ? 0 : ms, live ? startMs : null);
  });
  if (live) liveRuns.push(id);
  return id;
}
/** The ticket `t` fired at `at` into a run that is `status` (running, done after `ms`, error after `ms`). */
function fire(t, { at, status, ms = 0, member = false }) {
  const pid = runRow({ title: t.title, status, startMs: at + 5000, ms });
  sched.markTicketFired(t.id, { pipelineId: pid, now: at });
  if (member) seqs.noteMemberPipeline(t.id, pid);
  if (status === 'done') sched.recordOutcome(t.id, { status: 'done', pipelineId: pid, now: at + 5000 + ms });
  return pid;
}
const PLAN = 'Plan: Schedule memory defragment runs';
const GROWN = ['Defragment: store', 'Defragment: scheduler', 'Defragment: settings'];
/** The growing sequence "Schedule memory defragment runs": its planning run (`plan`: running, or done in 34 min), then,
 *  once grown, its three members as growLocked step 5 writes them (member 2 due at once, the others held after it). */
function memorySequence(now, { plan, grown = false, planAgo = 50 }) {
  const id = seqs.newSequenceId();
  const planAt = now - (plan === 'running' ? 7 : planAgo) * MIN;
  const grow = { v: 1, workflowId: 'wf_default', shared: {}, state: grown ? 'done' : 'pending', ...(grown ? { plans: GROWN.length, at: iso(planAt + 35 * MIN) } : {}) };
  const s = seqs.createRunSequence({ id, title: 'Schedule memory defragment runs', projectKey: KEY, projectDir: DIR, sourceBranch: 'main',
    members: [{ title: PLAN, request: request('Plan the memory defragment runs.') }], grow: grown ? { ...grow, state: 'pending' } : grow, now: planAt });
  const t1 = sched.getTicket(s.members[0].ticketId);
  fire(t1, { at: planAt, status: plan, ms: 34 * MIN, member: true });
  if (!grown) return { id, tickets: [] };
  const growAt = planAt + 35 * MIN;
  const tickets = [];
  db.tx(() => {
    const insert = db.getDb().prepare(`INSERT INTO run_sequence_members (sequence_id, position, title, depends_on, request, ticket_id)
      VALUES (?, ?, ?, ?, ?, ?)`);
    let before = null;
    GROWN.forEach((title, i) => {
      const k = i + 2;
      const req = request(`${title}.`);
      const t = sched.createTicket({ title, projectDir: DIR, request: req, now: growAt,
        ...(k === 2 ? { runAtMs: growAt } : { after: { kind: 'ticket', id: before }, afterPolicy: 'hold', sourceFromPrevious: true }) });
      insert.run(id, k, title, '[]', JSON.stringify(req), t.id);   // independent plans: a stop can start the next anyway (board 6)
      tickets.push(t);
      before = t.id;
    });
    db.getDb().prepare('UPDATE run_sequences SET grow = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(grow), iso(growAt), id);
  });
  return { id, tickets };
}
/** A plain row of runs: `titles[0]` at `runAtMs`, each next one after the one before (done policy, from its branch). */
function plainChain(titles, { runAtMs, now }) {
  const out = [];
  for (const title of titles) {
    const before = out[out.length - 1];
    out.push(sched.createTicket({ title, projectDir: DIR, request: request(`${title}.`), now,
      ...(before ? { after: { kind: 'ticket', id: before.id }, afterPolicy: 'done', sourceFromPrevious: true } : { runAtMs }) }));
  }
  return out;
}

// ---- the states (section 2 of the plan): what each seeds and what its page must read.
const RUNNING = (lo, hi) => new RegExp(`^running now · (${Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).join('|')}) min$`);
const row = (t1, title, rule, eta = '') => ({ t1, t2: 'in line', title, rule, project: 'worca', eta });
/** "Next", "2nd", "3rd", "4th" … "11th", "12th": a card's place in line, written out here (never from the page's modules). */
const spot = (i) => { const n = i + 1; return i === 0 ? 'Next' : `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th'}`; };
let s5At = 0;   // s5's timed head (its seed sets it)
const D8 = 'Decision D8: a run sequence’s line has no “Add a run at the end” (the board draws one).';
const STATES = [
  { id: 's1', board: 1, width: 960,
    seed(now) {
      sched.createTicket({ title: 'Release notes draft', projectDir: DIR, request: request('Draft the release notes.'), runAtMs: now + 2 * HOUR + 45_000, now });
      sched.createSchedule({ title: 'Dependency check', projectDir: DIR, request: request('Check the dependencies.'),
        rule: { freq: 'weekly', weekdays: ['mo', 'tu', 'we', 'th', 'fr'], time: hhmm(now + 5 * HOUR), tz, anchor: dayKey(now) }, now });
      const sq = memorySequence(now, { plan: 'done', grown: true });
      fire(sq.tickets[0], { at: now - 12 * MIN - 5000, status: 'running', member: true });
      const [page] = plainChain(['Statistics page', 'Statistics filters'], { runAtMs: now - 64 * MIN - 5000, now: now - 70 * MIN });
      fire(page, { at: now - 64 * MIN - 5000, status: 'running' });
    },
    headline: /^Next run starts in (1 h 59 min|2 h)$/,
    lines: {
      'Defragment: store': { state: RUNNING(12, 15), mark: 'sx-live-dot', warn: false, rail: true, open: true,
        rows: [row('Next', 'Defragment: scheduler', 'After ‘Defragment: store’'), row('2nd', 'Defragment: settings', 'After ‘Defragment: scheduler’')],
        add: undefined, cancel: 'Cancel the 2 that wait' },
      'Statistics page': { state: /^running now · 1 h [4-7] min$/, mark: 'sx-live-dot', warn: false, rail: true, open: true,
        rows: [row('Next', 'Statistics filters', 'After ‘Statistics page’')], add: 'Add a run at the end', cancel: 'Cancel the 1 that waits' },
    },
    timed: [['Release notes draft', /^in (1 h 59 min|2 h)$/], ['Dependency check', /^in /]],
    needs: [],
    done: [['Defragment: store', 'Running now'], ['Statistics page', 'Running now'], [PLAN, 'Finished in 34 min']],
    caption: `${D8} The lines keep today’s order: plain rows of runs before run sequences (I7).` },
  { id: 's2', board: 2, width: 720,
    seed(now) { memorySequence(now, { plan: 'running' }); },
    headline: 'Nothing is scheduled', lines: {}, timed: [], needs: [], empty: true,
    done: [[PLAN, 'Running now']] },
  { id: 's3', board: 3, width: 720,
    seed(now) {
      const sq = memorySequence(now, { plan: 'done', grown: true });
      fire(sq.tickets[0], { at: now - 1 * MIN - 5000, status: 'running', member: true });
    },
    headline: '2 runs wait their turn',
    lines: { 'Defragment: store': { state: RUNNING(1, 4), mark: 'sx-live-dot', warn: false, rail: true, open: true,
      rows: [row('Next', 'Defragment: scheduler', 'After ‘Defragment: store’'), row('2nd', 'Defragment: settings', 'After ‘Defragment: scheduler’')],
      add: undefined, cancel: 'Cancel the 2 that wait' } },
    timed: [], needs: [], done: [['Defragment: store', 'Running now'], [PLAN, 'Finished in 34 min']], caption: D8 },
  { id: 's4', board: 4, width: 720,
    seed(now) {
      const sq = memorySequence(now, { plan: 'done', grown: true });
      fire(sq.tickets[0], { at: now - 14 * MIN, status: 'done', ms: 10 * MIN, member: true });
      fire(sq.tickets[1], { at: now - 3 * MIN - 5000, status: 'running', member: true });
    },
    headline: '1 run waits its turn',
    lines: { 'Defragment: scheduler': { state: RUNNING(3, 6), mark: 'sx-live-dot', warn: false, rail: true, open: true,
      rows: [row('Next', 'Defragment: settings', 'After ‘Defragment: scheduler’')], add: undefined, cancel: 'Cancel the 1 that waits' } },
    timed: [], needs: [], done: [['Defragment: scheduler', 'Running now'], ['Defragment: store', 'Finished in 10 min']], caption: D8 },
  { id: 's5', board: 5, width: 720,
    seed(now) { s5At = now + 7 * HOUR + 45_000; plainChain(['Nightly cleanup', 'Rebuild the search index', 'Warm the caches'], { runAtMs: s5At, now }); },
    headline: /^Next run starts in (6 h 59 min|7 h)$/,
    lines: { 'Nightly cleanup': { state: () => new RegExp(`^(today|tomorrow) at ${hhmm(s5At)}$`), mark: 'sx-time-mark', warn: false, rail: true, open: false,
      rows: [row('Next', 'Rebuild the search index', 'After ‘Nightly cleanup’'), row('2nd', 'Warm the caches', 'After ‘Rebuild the search index’')],
      add: 'Add a run at the end', cancel: 'Cancel the 3 that wait' } },
    timed: [['Nightly cleanup', /^in (6 h 59 min|7 h)$/]], needs: [], done: [],
    caption: 'The foot’s count includes the timed head that has not started (“Cancel the 3 that wait”; the board reads 2).' },
  { id: 's6', board: 6, width: 720,
    seed(now) {
      const sq = memorySequence(now, { plan: 'done', grown: true, planAgo: 90 });
      fire(sq.tickets[0], { at: now - 45 * MIN, status: 'error', ms: 41 * MIN, member: true });
    },
    headline: '1 thing needs you',
    lines: { 'Defragment: store': { state: 'ended with an error', mark: 'sx-bad-dot', warn: true, rail: true, open: true,
      rows: [row('Next', 'Defragment: scheduler', 'After ‘Defragment: store’', 'cannot start'), row('2nd', 'Defragment: settings', 'After ‘Defragment: scheduler’')],
      add: undefined, cancel: 'Cancel the 2 that wait' } },
    timed: [],
    needs: [{ title: '‘Defragment: store’ ended with an error', why: '2 runs wait behind it', buttons: ['Start the next anyway', 'Open run'] }],
    done: [['Defragment: store', 'Ended with an error'], [PLAN, 'Finished in 34 min']],
    caption: `${D8} Done is not redrawn here (plan section 1): its error row reads “Ended with an error” with no duration.` },
  { id: 's7', board: 7, width: 720,
    seed(now) {
      // Board 7 draws "Add a run at the end": a plain row of thirteen runs, the first one working.
      const at = now - 48 * MIN - 5000;
      const [first] = plainChain(['Line groundwork', ...Array.from({ length: 12 }, (_, i) => `Line step ${i + 1}`)], { runAtMs: at, now: at - MIN });
      fire(first, { at, status: 'running' });
    },
    headline: '12 runs wait their turn',
    lines: { 'Line groundwork': { state: RUNNING(48, 51), mark: 'sx-live-dot', warn: false, rail: true, open: true,
      rows: Array.from({ length: 12 }, (_, i) => row(spot(i), `Line step ${i + 1}`, `After ‘${i === 0 ? 'Line groundwork' : `Line step ${i}`}’`)),
      add: 'Add a run at the end', cancel: 'Cancel the 12 that wait' } },
    timed: [], needs: [], done: [['Line groundwork', 'Running now']] },
];
// Board 8 is s3 at 390 px.
const COMPARE = [...STATES.map((s) => ({ id: s.id, board: s.board, shot: `page-${s.id}-${s.width}.png`, caption: s.caption || '' })),
  { id: 's8', board: 8, shot: 'page-s3-390.png', caption: D8 }];

/** Open state `st`'s own home and seed it; then the server must answer what was seeded, its runs still running. */
async function enter(st) {
  db.closeDb();
  process.env.WORCA_HOME = homeOf(st.id);
  await mkdir(homeOf(st.id), { recursive: true });
  liveRuns.length = 0;
  st.seed(Date.now());
  for (const [url, body] of [['/api/settings', { uiLevel: 'expert' }], ['/api/onboarding', { welcomeSeen: true, hidden: true }]]) {
    const res = await fetch(`${base}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`POST ${url}: HTTP ${res.status}`);
  }
}
/** The deep `runningSince` numbers a server answer carries. */
const sinceIn = (v, out = []) => {
  if (Array.isArray(v)) v.forEach((x) => sinceIn(x, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { if (k === 'runningSince' && Number.isFinite(x)) out.push(x); else sinceIn(x, out); }
  return out;
};
async function stillRunning(st) {
  const rows = liveRuns.map((id) => db.getDb().prepare('SELECT status FROM pipelines WHERE id = ?').get(id)?.status);
  const schedules = await (await fetch(`${base}/api/schedules`)).json();
  const groups = await (await fetch(`${base}/api/run-groups`)).json();
  const clocks = sinceIn([schedules, groups]).length;
  check(0, `${st.id}: the seeded runs still run, and the server sends their run clock`,
    rows.every((s) => s === 'running') && (liveRuns.length === 0 || clocks > 0), JSON.stringify({ rows, clocks }));
}

// ---- chrome + cdp
const profile = await scratch('worca-sxl-profile-');
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--window-size=1440,900',
  '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', '--allow-file-access-from-files', 'about:blank'],
{ stdio: 'ignore', detached: true });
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
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(`console.error: ${(m.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`);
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
/** Light scheme and the motion preference, in ONE call (setEmulatedMedia replaces the whole feature list). */
async function media(motion) {
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: motion }] });
  await settle();
}
async function size(w, h) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 760 });
  await settle();
}
let nav = 0;
async function open(ready) {
  await cdp('Page.navigate', { url: `${base}/?p=${++nav}#schedules` });
  const ok = await tryWait(ready, 20000);
  await ev("document.getElementById('welcome-modal')?.remove();0");
  await settle();
  return ok;
}
/** Grow the viewport to the page's whole height, so one shot holds it all (a scroller inside the shell included). */
async function fitHeight(w) {
  for (let i = 0; i < 3; i++) {
    const need = await ev(`(() => { let extra = 0; let el = ${q('#schedules-page')};
      while (el) { const cs = getComputedStyle(el); if (/(auto|scroll)/.test(cs.overflowY)) extra = Math.max(extra, el.scrollHeight - el.clientHeight); el = el.parentElement; }
      const d = document.scrollingElement; extra = Math.max(extra, d.scrollHeight - d.clientHeight); return Math.ceil(innerHeight + extra); })()`);
    const cur = await ev('innerHeight');
    if (need <= cur) return;
    await size(w, Math.min(need, 6000));
  }
}
/** The running mark's halo stands at one moment, so every shot shows the same ring. */
const freezeHalo = () => ev(`(() => { for (const a of document.getAnimations()) if (a.animationName === 'sx-live-halo') { a.pause(); a.currentTime = 700; } return 0; })()`);
async function shot(name) {
  await ev("document.getElementById('toasts')?.replaceChildren();0");
  await settle();
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, `${name}.png`);
  await writeFile(file, Buffer.from(data, 'base64'));
  log(`shot ${file}`);
}

// What the page shows, read from the live DOM.
const READ = `(() => {
  const txt = (e) => (e ? e.textContent.trim() : undefined);
  const page = ${q('#schedules-page')};
  if (!page) return { headline: null, lines: [], timed: [], needs: [], done: [], empty: false };
  const lines = [...page.querySelectorAll('.sx-chain')].map((c) => { const h = c.querySelector('.sx-line-head');
    const mark = h && h.querySelector('.sx-line-mark'); const st = h && h.querySelector('.sx-line-state');
    return { title: h ? txt(h.querySelector('.sx-line-title')) : null, state: txt(st) ?? null, warn: !!(st && st.classList.contains('is-warn')),
      mark: mark ? [...mark.classList].find((k) => k !== 'sx-line-mark') : null, rail: !!(h && h.classList.contains('has-rail')),
      open: !!(h && h.querySelector('.sx-line-open')),
      rows: [...c.querySelectorAll('.sx-row.is-rail')].map((r) => ({ t1: txt(r.querySelector('.sx-t1')), t2: txt(r.querySelector('.sx-t2')),
        title: txt(r.querySelector('.sx-title-text')), rule: txt(r.querySelector('.sx-rule')) || '', project: txt(r.querySelector('.sx-project')) || '',
        eta: txt(r.querySelector('.sx-eta')) || '' })),
      add: txt(c.querySelector('.sx-add-end')), cancel: txt(c.querySelector('.sx-cancel-waiting')) }; });
  const timed = [...page.querySelectorAll('.sx-row')].filter((r) => !r.closest('.sx-chain') && !r.closest('#sx-done'))
    .map((r) => [txt(r.querySelector('.sx-title-text')), txt(r.querySelector('.sx-eta')) || '']);
  const needs = [...page.querySelectorAll('.sx-need')].map((n) => ({ title: txt(n.querySelector('.sx-need-title')), why: txt(n.querySelector('.sx-need-why')),
    buttons: [...n.querySelectorAll('.sx-need-acts button')].map((b) => b.getAttribute('aria-label') && !b.textContent.trim() ? b.getAttribute('aria-label') : txt(b)) }));
  // A Done row: its title and how the start went (its rule line); its end says "Open run".
  const done = [...page.querySelectorAll('#sx-done .sx-row')].map((r) => [txt(r.querySelector('.sx-title-text')), txt(r.querySelector('.sx-rule')) || '',
    txt(r.querySelector('.sx-eta')) || '']);
  return { headline: txt(${q('#schedules-headline')}), lines, timed, needs, done, empty: !!page.querySelector('.sx-empty') };
})()`;
/** `actual` fits `expected`: a RegExp tests a string, an array or object fits key by key, anything else is equal. */
function fits(actual, expected) {
  if (typeof expected === 'function') return fits(actual, expected());
  if (expected instanceof RegExp) return typeof actual === 'string' && expected.test(actual);
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((x, i) => fits(actual[i], x));
  if (expected && typeof expected === 'object') return !!actual && typeof actual === 'object' && Object.keys(expected).every((k) => fits(actual[k], expected[k]));
  return actual === expected;
}

await cdp('Page.enable'); await cdp('Runtime.enable');

for (const st of STATES) {
  await enter(st);
  await stillRunning(st);
  const nLines = Object.keys(st.lines).length;
  const ready = `(() => { const p = ${q('#schedules-page')}; return !!p && !!p.querySelector('.sx-table') && !!${q('#schedules-headline')}.textContent
    && p.querySelectorAll('.sx-chain').length === ${nLines}${st.empty ? " && !!p.querySelector('.sx-empty')" : ''}
    && p.querySelectorAll('#sx-done .sx-row').length >= ${st.done.length}; })()`;
  for (const W of [st.width, 390]) {
    const at = `${st.id} at ${W}px`;
    await size(W, 900);
    await media('no-preference');
    const loaded = await open(ready);
    const seen = await ev(READ);
    if (!loaded) log(`${at}: the page did not reach its seeded state: ${JSON.stringify(seen)}`);

    // 1. Words (section 2): headline, every head and card, the foot, Needs you and Done.
    if (W === st.width) {
      const byTitle = Object.fromEntries(seen.lines.map((l) => [l.title, l]));
      const linesOk = seen.lines.length === nLines && Object.entries(st.lines).every(([t, exp]) => fits(byTitle[t], exp));
      const timedOk = st.timed.every(([t, eta]) => seen.timed.some(([tt, e]) => tt === t && fits(e, eta)));
      const doneOk = st.done.every(([t, how]) => seen.done.some(([tt, h, end]) => tt === t && h === how && end === 'Open run'));
      check(1, `${at}: the words of board ${st.board} (headline, line heads, cards, foot, Needs you, Done)`,
        loaded && fits(seen.headline, st.headline) && linesOk && timedOk && fits(seen.needs, st.needs) && doneOk, JSON.stringify(seen));
    }
    // 2. Board 2: a planning-only sequence draws no line; the examples box shows and Done holds the planning run.
    if (st.empty) {
      check(2, `${at}: board 2 draws no line, shows the examples box, and Done holds "Running now"`,
        seen.lines.length === 0 && seen.empty && seen.done.some(([, e]) => e === 'Running now'), JSON.stringify(seen));
    }
    await fitHeight(W);
    // 3. The head's rail runs into the first card's rail: no gap between them, on the same x.
    for (let k = 0; k < nLines; k++) {
      const chain = `document.querySelectorAll('#schedules-page .sx-chain')[${k}]`;
      if (!(await ev(`!!${chain}.querySelector('.sx-line-head.has-rail')`))) continue;
      const headRail = await beforeBox(`${chain}.querySelector('.sx-line-head')`);
      const rail = await beforeBox(`${chain}.querySelector('.sx-row.is-rail')`);
      check(3, `${at}: line ${k + 1}'s head rail meets its first card's rail (no gap, same x)`,
        !!headRail && !!rail && rail.top <= headRail.bottom + 0.5 && rail.top >= headRail.top
        && Math.abs(rail.left - headRail.left) <= 0.5 && Math.abs(rail.right - headRail.right) <= 0.5, JSON.stringify({ headRail, rail }));
    }
    // 4. Every head's mark lies inside the viewport and inside every ancestor that clips.
    if (nLines) {
      const marks = await ev(`[...document.querySelectorAll('#schedules-page .sx-line-mark')].map((m) => { const r = m.getBoundingClientRect();
        const clips = []; for (let a = m.parentElement; a; a = a.parentElement) { const cs = getComputedStyle(a);
          if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') { const b = a.getBoundingClientRect(); clips.push({ l: b.left, r: b.right, x: cs.overflowX }); } }
        return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, vw: innerWidth, vh: innerHeight,
          inside: r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
            && clips.every((c) => r.left >= c.l - 0.5 && r.right <= c.r + 0.5) }; })`);
      check(4, `${at}: every line's mark sits inside the viewport and every clipping ancestor`, marks.length === nLines && marks.every((m) => m.inside), JSON.stringify(marks));
    }
    // 5. The running mark sends out its halo, and stands still under reduced motion.
    if (Object.values(st.lines).some((l) => l.mark === 'sx-live-dot')) {
      const anim = () => ev(`[...document.querySelectorAll('#schedules-page .sx-live-dot')].map((d) => getComputedStyle(d).animationName)`);
      const moving = await anim();
      await media('reduce');
      const still = await anim();
      await media('no-preference');
      check(5, `${at}: the running mark's animation is sx-live-halo, and none under prefers-reduced-motion: reduce`,
        moving.length > 0 && moving.every((n) => n === 'sx-live-halo') && still.length === moving.length && still.every((n) => n === 'none'), JSON.stringify({ moving, still }));
    }
    // 6. The cards keep the At a time rows' left edge.
    if (st.timed.length && nLines) {
      const al = await ev(`(() => { const p = ${q('#schedules-page')};
        const card = p.querySelector('.sx-chain .sx-row.is-rail'); const timed = [...p.querySelectorAll('.sx-row')].find((r) => !r.closest('.sx-chain') && !r.closest('#sx-done'));
        return card && timed ? { card: card.getBoundingClientRect().left, timed: timed.getBoundingClientRect().left } : null; })()`);
      check(6, `${at}: the cards keep the At a time rows' left edge`, !!al && Math.abs(al.card - al.timed) <= 0.5, JSON.stringify(al));
    }
    if (W === 390) {
      // 7. Nothing scrolls sideways on a phone.
      const wide = await ev(`(() => { const out = []; for (let el = ${q('#schedules-page')}; el; el = el.parentElement) out.push({ tag: el.tagName, cls: String(el.className).slice(0, 40), sw: el.scrollWidth, cw: el.clientWidth });
        const d = document.scrollingElement; out.push({ tag: 'scrollingElement', sw: d.scrollWidth, cw: d.clientWidth }); return out; })()`);
      check(7, `${at}: nothing scrolls sideways`, wide.every((x) => x.sw <= x.cw + 1), JSON.stringify(wide.filter((x) => x.sw > x.cw + 1)));
      // 8. A foot with both actions puts "Cancel the N that wait" on its own line, below "Add a run at the end".
      const feet = await ev(`[...document.querySelectorAll('#schedules-page .sx-chain-foot')].filter((f) => f.querySelector('.sx-add-end') && f.querySelector('.sx-cancel-waiting'))
        .map((f) => { const a = f.querySelector('.sx-add-end').getBoundingClientRect(); const c = f.querySelector('.sx-cancel-waiting').getBoundingClientRect();
          return { addBottom: a.bottom, cancelTop: c.top, foot: f.getBoundingClientRect().right, cancelRight: c.right }; })`);
      const wantFeet = Object.values(st.lines).filter((l) => l.add && l.cancel).length;
      if (wantFeet) {
        check(8, `${at}: the foot's cancel wraps below "Add a run at the end"`, feet.length === wantFeet
          && feet.every((f) => f.cancelTop >= f.addBottom - 0.5 && f.cancelRight <= f.foot + 0.5), JSON.stringify(feet));
      }
      // 11. A card with no eta (board 8) keeps its chevron beside its title and meta: it never wraps onto a line of its
      //     own below them (the empty eta span once kept its gap in .sx-end and pushed it down). A card that shows an
      //     eta ('cannot start') puts its end on its own line at this width, as a Done row's Open run does.
      const chevs = await ev(`[...document.querySelectorAll('#schedules-page .sx-chain .sx-row-btn')].map((b) => {
        const c = b.querySelector('.sx-chev'); const m = b.querySelector('.sx-meta'); const e = b.querySelector('.sx-eta');
        if (!c || !m || (e && e.textContent)) return null;
        const cr = c.getBoundingClientRect(); const mr = m.getBoundingClientRect(); const br = b.getBoundingClientRect();
        return { title: b.querySelector('.sx-title-text').textContent, chevTop: cr.top, metaBottom: mr.bottom, chevRight: cr.right, rowRight: br.right }; }).filter(Boolean)`);
      if (nLines) {
        check(11, `${at}: every card with no eta keeps its chevron above its meta's bottom edge, inside the card`,
          chevs.length > 0 && chevs.every((c) => c.chevTop < c.metaBottom && c.chevRight <= c.rowRight + 0.5), JSON.stringify(chevs));
      }
    }
    // 9. Each head's Open run is a real click target: the button is what a press at its centre lands on.
    const opens = await ev(`document.querySelectorAll('#schedules-page .sx-line-open').length`);
    for (let k = 0; k < opens; k++) {
      const hit = await ev(`(() => { const b = document.querySelectorAll('#schedules-page .sx-line-open')[${k}]; b.scrollIntoView({ block: 'center' });
        const r = b.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { hit: !!e && (e === b || b.contains(e)), w: r.width, h: r.height, at: e ? e.className : null }; })()`);
      check(9, `${at}: Open run ${k + 1} answers a press at its centre (elementFromPoint)`, hit.hit && hit.h >= 20, JSON.stringify(hit));
    }
    await ev(`(() => { let el = ${q('#schedules-page')}; while (el) { el.scrollTop = 0; el = el.parentElement; } scrollTo(0, 0); return 0; })()`);
    await freezeHalo();
    await shot(`page-${st.id}-${W}`);
  }
}

// ---- the compare pages: each board beside its page shot.
const pngSize = async (f) => { const b = await readFile(f); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
if (BOARDS) {
  const names = await readdir(BOARDS);
  for (const c of COMPARE) {
    const name = names.find((n) => n.startsWith(`board${c.board}-`) && n.endsWith('.png'));
    if (!name) { log(`no board${c.board}-*.png in ${BOARDS}: compare-${c.id} skipped`); continue; }
    const boardFile = path.join(BOARDS, name); const pageFile = path.join(OUT, c.shot);
    const bs = await pngSize(boardFile); const ps = await pngSize(pageFile);
    const html = `<!doctype html><meta charset="utf-8"><title>compare ${c.id}</title>
<style>body{margin:0;padding:16px;font:13px/1.4 system-ui,sans-serif;background:#eceae6;color:#222}
.note{margin:0 0 12px;max-width:${bs.w + ps.w + 16}px}.row{display:flex;gap:16px;align-items:flex-start}
figure{margin:0}figcaption{margin:0 0 6px;font-weight:600}img{display:block;border:1px solid #bbb;background:#fff}</style>
<p class="note">${esc(c.caption || 'No known difference.')}</p>
<div class="row"><figure><figcaption>Board ${c.board} (${esc(name)})</figcaption><img src="${pathToFileURL(boardFile).href}" width="${bs.w}" height="${bs.h}"></figure>
<figure><figcaption>The page (${esc(c.shot)})</figcaption><img src="${pathToFileURL(pageFile).href}" width="${ps.w}" height="${ps.h}"></figure></div>`;
    const htmlFile = path.join(OUT, `compare-${c.id}.html`);
    await writeFile(htmlFile, html);
    const W = 16 + bs.w + 2 + 16 + ps.w + 2 + 16;
    await size(W, 900);
    await cdp('Page.navigate', { url: pathToFileURL(htmlFile).href });
    await tryWait(`document.readyState === 'complete' && [...document.images].every((i) => i.complete && i.naturalWidth > 0)`, 10000);
    const H = await ev('document.documentElement.scrollHeight');
    await size(W, Math.min(H, 6000));
    await shot(`compare-${c.id}`);
  }
}

// 10. No page exceptions or console errors, in any state.
check(10, 'no page exceptions or console errors', errors.length === 0, errors.slice(0, 4).join(' | '));
await finish();
