#!/usr/bin/env node
// tools/verify-chat-layout-cdp.mjs — headless-Chrome proof of the Chat layout rules (#959): one column edge for every
// card, no part of a card outside the text column (a graph well is as wide as its card), no horizontal page overflow,
// every graph inside its well, the run card's dot centred on its title line, one centre for the column, the
// composer and Jump to latest, nothing under the composer, and the run proposal card's branch line (plan 05, 05-2b: a
// `main` source shown whole when named, picked and checked out, one row, the feature's tail inside the card, its
// tooltip; the card at the column's left edge, at most as wide), and the proposed workflow card's well: a graph that fits
// is drawn whole, one still wider than its well at the 0.3 floor opens at its start edge, and no well is taller than
// its placed graph needs. The transcript never scrolls sideways, its gutter is --chat-scrollbar-w with the dock fade
// stopping at it, scrollers inside it keep the page's scrollbar-color (native bars), and its thumb (read from pixels)
// is at least --chat-thumb-min long, proportional above that, inset at rest and wider on hover. A chat with two widgets
// that follows two runs (plan 02, 02-3; chat flow C10-C12): the column takes 320px, the chat head and the conversation's scrollbar run on past it, a chat following one working and one
// finished run shows two run groups above the widgets, the working one first, the conversation keeps 480px, and the
// head's Widgets button folds it to the chip above the composer and back. Two widgets docked under the finished run
// (the tighter cards, 2026-12-11), in dark and in a light pass: every card is 288px wide and has no height floor, a long
// name takes two lines, a one-line name sits where the design puts it, a docked card's left edge is its run card's, 6px
// inside a run with nothing between the cards, 32px between groups with a 1px --line-2 hairline measured in its middle
// (and in the sheet), 40px buttons, a 50px folded pill; and at 1440 a gallery of board 3's states, painted by the real
// painters into a fixture column.
// The Chat home: the heading's top at 22% of the home's own height (22–28% of the content area), the stack top-aligned
// and still across the feature tabs, no stacking context or containing block on the home, the same band at #design (the
// home with Your designs open), the composer's menu fitting under it at its cap, and no home stack in the 360/440 px side column. The feature
// row: fewer than five cards sit in the middle, five fill it, the foot's button is on the block's centre on every tab,
// and Your designs (twelve seeded designs) opens five tiles a row on the cards' columns with its search at the right
// edge (two a row and a full-width search at 390, both themes at 1440). Mock mode:
// `worca ui start --mock` as a child on a free port, with a scratch HOME and WORCA_HOME, at 1024 and 1440 px, dark theme. NOT part of `npm test`.
// Run: npm run verify:chat-layout [-- --root DIR] [--label before|after] [--report-only]
//   --root DIR    the tree whose CLI is started and whose store seeds the chats (default: this repo)
//   --label NAME  the screenshot prefix (default after); shots go to $CHAT_LAYOUT_SHOTS or <tmp>/worca-chat-layout-shots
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
const WIDTHS = [1024, 1440];
const SHOTS = process.env.CHAT_LAYOUT_SHOTS || path.join(tmpdir(), 'worca-chat-layout-shots');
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
  home = await mkdtemp(path.join(tmpdir(), 'worca-chatlayout-home-'));
  const WH = path.join(home, '.worca-cc');
  await mkdir(WH, { recursive: true });
  const REAL_ENV = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };   // Chrome keeps the real HOME, as verify-ask-forms does
  Object.assign(process.env, { HOME: home, USERPROFILE: home, WORCA_HOME: WH, WORCA_TEST_ALLOW_HOME_FALLBACK: '1' });
  // Twelve designs for the Chat home's Your designs (ten tiles, More designs and the search), seeded before the server
  // starts, so only one process runs the first migration (as verify-design-stage-cdp.mjs does).
  const { createDesign } = await import(pathToFileURL(path.join(ROOT, 'src/core/design/store.mjs')).href);
  const KINDS = ['web', 'presentation', 'pitch', 'video', 'document'];
  for (let i = 0; i < 12; i += 1) createDesign({ kind: KINDS[i % KINDS.length], title: `Proof design ${i + 1}` });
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

  // ---- seed: settings, a git project, a live mock run, the chats
  await api('/api/settings', { uiLevel: 'expert' });
  await api('/api/onboarding', { welcomeSeen: true });
  proj =realpathSync(await mkdtemp(path.join(tmpdir(), 'worca-chatlayout-proj-')));
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: proj });
  execFileSync('git', ['-c', 'user.email=proof@worca.local', '-c', 'user.name=proof', 'commit', '-q', '--allow-empty', '-m', 'init'], { cwd: proj });
  await api('/api/projects', { name: 'proj', path: proj });
  const started = await api('/api/run', { projectDir: proj, prompt: 'Fix the login bug', workflowId: 'wf_default', mock: true });
  const runId = started && started.runId;
  if (!runId) { console.error(`the mock run did not start: ${JSON.stringify(started)}\n${cliLog}`); await shutdown(1); }
  let pipelineId = null;
  for (let i = 0; i < 200 && !pipelineId; i += 1) {
    const r = await api(`/api/runs?projectDir=${encodeURIComponent(proj)}`).catch(() => null);
    const e = r && Array.isArray(r.live) ? r.live.find((x) => x.runId === runId) : null;
    if (e && e.id && e.id !== runId) pipelineId = e.id; else await sleep(150);
  }
  if (!pipelineId) { console.error(`the mock run never got a pipeline id\n${cliLog}`); await shutdown(1); }

  const store = await import(pathToFileURL(path.join(ROOT, 'src/core/ask/store.mjs')).href);
  const { validateProposal } = await import(pathToFileURL(path.join(ROOT, 'src/core/ask/proposal.mjs')).href);
  const { projectKey } = await import(pathToFileURL(path.join(ROOT, 'src/core/store.mjs')).href);
  const key = projectKey(proj);
  const LOREM = 'The login form posts to /api/session and the handler compares the hash. '.repeat(6);
  // Chat A — every message card kind next to text: the run's line (chat flow C18), a command card, a files card, an applied change
  // and a stub; enough text rows above them that the transcript scrolls at 1440 × 900 (Jump to latest needs a scroll).
  const a = store.createThread({ title: 'Layout: cards' });
  for (let i = 0; i < 6; i += 1) {
    store.appendMessage(a.id, { role: 'user', text: `Question ${i + 1}: why does the login fail?` });
    store.appendMessage(a.id, { role: 'assistant', status: 'done', text: LOREM });
  }
  store.appendMessage(a.id, { role: 'user', text: 'Fix the login bug and show me the screens.' });
  const rcId = store.newAskId('card');
  store.appendMessage(a.id, { role: 'assistant', status: 'done', text: 'Started a run for it:', blocks: [
    { kind: 'card', id: rcId, state: 'tracked', card: { type: 'progress', pipelineId, runId, projectKey: key, workspaceId: null, title: 'Fix the login bug', label: 'proj', status: 'running' } }] });
  store.linkRun(a.id, { runId, cardId: rcId, pipelineId });
  store.appendMessage(a.id, { role: 'assistant', status: 'done', text: 'Running the tests:', blocks: [
    { kind: 'card', id: store.newAskId('card'), state: 'command', card: { type: 'command', blockId: 't-0000000001:1', sessionId: 't-0000000001', seq: 1, command: 'npm test', folder: 'proj · main', cwd: proj, warning: null } },
    { kind: 'card', id: store.newAskId('card'), state: 'shown', card: { type: 'files', title: 'Screens', caption: 'Screens', items: [{ attId: 'att_00000001', name: 'home.png', kind: 'image', mime: 'image/png', bytes: 2048, width: 640, height: 480 }] } },
    { kind: 'card', id: store.newAskId('card'), state: 'applied', card: { type: 'receipt', kind: 'setting', label: 'Theme', target: { settingId: 'theme', scope: 'user' }, before: 'System (default)', after: 'Dark', raw: { before: null, after: 'dark' }, revertible: true } },
    { kind: 'card', id: store.newAskId('card'), state: 'dismissed', card: { title: 'Add a docs page' } }] });
  // Chat B — the run proposal, with tags and a branch longer than its column.
  const b = store.createThread({ title: 'Layout: proposal' });
  const BRANCH = 'worca/paginate-the-search-endpoint-with-a-cursor-and-keep-all';
  const v = await validateProposal({ projectKey: key, workflowId: 'wf_default', title: 'Paginate the search endpoint',
    brief: 'GET /contacts reads every row; page it with a cursor.', tags: ['client:acme'], featureBranch: BRANCH }, { cardId: 'card_rp000001' });
  if (!v.ok) throw new Error(`proposal: ${v.errors.join('; ')}`);
  // validateProposal may drop fields it does not own; the card is what the panel renders, so pin them on it.
  const rp = { ...v.card, tags: ['client:acme'], featureBranch: BRANCH };
  store.appendMessage(b.id, { role: 'user', text: 'Propose a run to page the contacts search.' });
  // A second one that names its source (pinned on the card: this process never probes git, so validateProposal would
  // refuse a named branch). The first names none: "Chat runs: source branch" set to Chat asks me (`require`, set on the
  // project before the widths below; the default, Auto (HEAD), shows the checked-out branch) shows Pick a branch.
  const rpMain = { ...rp, sourceBranch: 'main' };
  store.appendMessage(b.id, { role: 'assistant', status: 'done', text: 'Here is a run for it:', blocks: [{ kind: 'card', id: 'card_rp000001', state: 'proposed', card: rp },
    { kind: 'card', id: 'card_rp000002', state: 'proposed', card: rpMain }] });
  // Chat C — two proposed workflow cards, built the way turn.mjs _onWorkflowResult builds one: a 2-agent shape that fits
  // its well, and a 9-agent one still wider than its well at the 0.3 floor (it pans, and must open at its Task node).
  const { revalidateWorkflowProposal } = await import(pathToFileURL(path.join(ROOT, 'src/core/ask/workflow-deps.mjs')).href);
  const wfCard = async (note, stages) => {
    const r = await revalidateWorkflowProposal({ shape: { name: note, taskKind: 'prompt', reasoning: note, size: 'medium', signals: [], stages }, projectKey: key });
    return { kind: 'card', id: store.newAskId('card'), state: 'proposed', card: { type: 'workflow', mode: 'shape', projectKey: key, projectName: 'proj',
      workspaceId: null, workspaceName: null, note, thenRun: false, shape: r.shape, summary: r.summary, ...r.proposal } };
  };
  const c = store.createThread({ title: 'Layout: workflows' });
  store.appendMessage(c.id, { role: 'user', text: 'Propose a small workflow and a big one.' });
  store.appendMessage(c.id, { role: 'assistant', status: 'done', text: 'Two workflows:', blocks: [
    await wfCard('Small', [{ agent: 'implementer' }, { agent: 'reviewer' }]),
    await wfCard('Big', [{ agent: 'clarify' }, { agent: 'planner' }, { agent: 'planReviewer' }, { agent: 'refiner', selfLoop: true }, { agent: 'decomposer' },
      { agent: 'implementer', fanOut: true }, { agent: 'reviewer' }, { agent: 'manualTestsChecklist' }, { agent: 'manualWebUiTesting' }]),
  ] });

  // Chat D — an answer wider than the column: a 7-column table of long words, an inline-code path and a bare URL with
  // nowhere to break.
  const wide = store.createThread({ title: 'Layout: wide answer' });
  const row = (cells) => `| ${cells.join(' | ')} |`;
  const TABLE = [row(['Authentication', 'Responsibility', 'Configuration', 'Observability', 'Compatibility', 'Maintainability', 'Characteristics']),
    row(Array(7).fill('---')),
    ...Array(3).fill(row(['internationalisation', 'containerisation', 'interoperability', 'parameterisation', 'synchronisation', 'instrumentation', 'misconfiguration']))].join('\n');
  const LONG_PATH = `src/core/${'session_authentication_handler_'.repeat(5)}test.mjs`;
  const LONG_URL = `https://example.com/docs/${'authentication_session_reference_'.repeat(5)}index.html`;
  store.appendMessage(wide.id, { role: 'user', text: 'Compare the parts and point me to the handler.' });
  store.appendMessage(wide.id, { role: 'assistant', status: 'done', text: `Here is the comparison:\n\n${TABLE}\n\nThe handler is \`${LONG_PATH}\` and the reference is ${LONG_URL} for the details.` });
  // Chat E — a thread so long that a proportional thumb would be far under the minimum.
  const long = store.createThread({ title: 'Layout: long thread' });
  for (let i = 0; i < 300; i += 1) {
    store.appendMessage(long.id, { role: 'user', text: `Question ${i + 1}: why does the login fail?` });
    store.appendMessage(long.id, { role: 'assistant', status: 'done', text: LOREM });
  }
  // Chat F — two widgets beside the conversation (plan 02, 02-3), stored as set_widgets stores them. The thread must
  // exist first: the list is a column of the chat.
  const { writeWidgetList, readWidgetDoc } = await import(pathToFileURL(path.join(ROOT, 'src/core/chat-widgets/store.mjs')).href);
  const { checkWidgetInput } = await import(pathToFileURL(path.join(ROOT, 'src/shared/chat-widgets/check.mjs')).href);
  const wg = store.createThread({ title: 'Layout: widgets' });
  store.appendMessage(wg.id, { role: 'user', text: 'Keep the plan beside the chat.' });
  store.appendMessage(wg.id, { role: 'assistant', status: 'done', text: 'Two cards beside the chat.' });
  const WG_LOOSE = [
    { id: 'plan', title: 'Plan', rows: [{ label: 'Split the work', state: 'done' }, { label: 'Review the split', state: 'ask' }] },
    { id: 'notes', title: 'Notes', rows: [{ label: 'Keep the API stable' }, { label: 'Page with a cursor', value: 'later' }] },
  ];
  const wgIn = checkWidgetInput({ widgets: WG_LOOSE });
  if (wgIn.ok) writeWidgetList(wg.id, wgIn.widgets);
  const wgDoc = readWidgetDoc(wg.id);
  // The loose ones: the two widgets docked under the finished run come in a second write, once that run's id exists.
  const wgCount = wgDoc && Array.isArray(wgDoc.widgets) ? wgDoc.widgets.filter((x) => !x.about).length : 0;
  check('the widget chat holds two widgets', wgCount === 2, JSON.stringify(wgDoc));
  if (wgCount < 2) await shutdown(1);
  // The widget chat also follows two runs (chat flow C10-C12), each its own run group above the widgets: the mock run
  // above, which waits at Clarify (working), and a second one, answered here, which runs to its end (finished). A
  // saved workflow asks at Clarify whatever the human-in-the-loop switch says (only an Auto run reads it), so the proof
  // answers, as verify-run-page-cdp.mjs does. The server is a child process here: the waiting question is read from
  // its hello frame. A run that ended stays in `live` with its end status. The follows route reads the links and the
  // runs' stored rows.
  const finished = await api('/api/run', { projectDir: proj, prompt: 'Tidy the login copy', workflowId: 'wf_default', mock: true });
  const helloRuns = () => new Promise((resolve) => {
    const s = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const done = (v) => { clearTimeout(t); try { s.close(); } catch { /* closed */ } resolve(v); };
    const t = setTimeout(() => done([]), 5000);
    s.addEventListener('message', (m) => { let f = null; try { f = JSON.parse(String(m.data)); } catch { /* not a frame */ } if (f && f.type === 'hello') done(Array.isArray(f.runs) ? f.runs : []); });
    s.addEventListener('error', () => done([]));
  });
  let donePid = null;
  const answered = new Set();
  for (let i = 0; i < 400 && !donePid && finished && finished.runId; i += 1) {
    const r = await api(`/api/runs?projectDir=${encodeURIComponent(proj)}`).catch(() => null);
    const live = r && Array.isArray(r.live) ? r.live.find((x) => x.runId === finished.runId) : null;
    const over = !live || live.status === 'done';
    const row = over && r && Array.isArray(r.pipelines) ? r.pipelines.find((p) => p.id !== pipelineId && p.status === 'done') : null;
    if (row) { donePid = row.id; break; }
    if (!over && i % 4 === 0) {
      const q = ((await helloRuns()).find((x) => x.runId === finished.runId) || {}).pendingQuestion;
      if (q && q.id && !answered.has(q.id)) {
        answered.add(q.id);
        await api('/api/answer', { runId: finished.runId, id: q.id, payload: { answers: (q.questions || []).map((x) => ({ id: x.id, text: 'yes' })) } });
      }
    }
    await sleep(150);
  }
  check('a chat following one working and one finished run: the finished mock run ended', !!donePid, JSON.stringify(finished));
  if (!donePid) await shutdown(1);
  store.linkRun(wg.id, { runId, pipelineId, status: 'running' });
  store.linkRun(wg.id, { runId: finished.runId, pipelineId: donePid, status: 'done' });
  // Two widgets about the finished run (chat widgets fixes D11-D12): the column docks them under its card, 20px in and
  // joined to it by one line, and they stay shown though the run's end folded its card. The first one's name is longer
  // than its line (two lines, D10). The loose two are written again with them: the list is written whole.
  const DOCKED_LONG = 'Check the login copy on every error page';
  const wgDocked = checkWidgetInput({ widgets: [...WG_LOOSE,
    { id: 'copy', title: DOCKED_LONG, about: { run: donePid }, rows: [{ label: 'Wrong password', state: 'done' }, { label: 'Locked account', state: 'ask' }] },
    { id: 'follow-up', title: 'Follow-ups', about: { run: donePid }, rows: [{ label: 'Ship the copy', value: 'next' }, { label: 'Tell support', value: 'later' }] },
  ] });
  if (wgDocked.ok) writeWidgetList(wg.id, wgDocked.widgets);
  const wgDoc2 = readWidgetDoc(wg.id);
  const wgDockedCount = wgDoc2 && Array.isArray(wgDoc2.widgets) ? wgDoc2.widgets.filter((x) => x.about && x.about.run === donePid).length : 0;
  check('the widget chat holds two widgets docked under the finished run', wgDocked.ok && wgDockedCount === 2, JSON.stringify(wgDocked.ok ? wgDoc2 : wgDocked.errors));
  if (wgDockedCount < 2) await shutdown(1);

  // ---- chrome + cdp (verify-run-monitor-cdp.mjs). Scrollbars stay drawn: the proof measures classic ones.
  profile = await mkdtemp(path.join(tmpdir(), 'worca-chatlayout-profile-'));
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
  const settle = async (tag = '') => {
    await ev('window.__rafHit=0;requestAnimationFrame(()=>{window.__rafHit=1;});0');
    for (let i = 0; i < 10; i += 1) { if (await ev('window.__rafHit')) return; await kick(); }
    throw new Error(`no animation frame after 10 forced frames (${tag})`);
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

  // The thumb, read from pixels (no DOM API gives a scrollbar part's box): a strip one pixel thick, decoded in the page.
  // Its last pixel is bare track (the transcript is at its top), so the longest run unlike it is the thumb.
  const thumbSpan = async ({ x, y, w, h }) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x, y, width: w, height: h, scale: 1 } }, 30000);
    return ev(`new Promise((res, rej) => { const img = new Image(); img.onerror = () => rej(new Error('strip did not decode')); img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, img.width, img.height).data, len = d.length / 4, ref = (len - 1) * 4;
      let cur = 0, run = 0;
      for (let p = 0; p < len; p += 1) { const diff = Math.max(...[0, 1, 2].map((k) => Math.abs(d[p * 4 + k] - d[ref + k]))); cur = diff > 12 ? cur + 1 : 0; run = Math.max(run, cur); }
      res({ run, len }); }; img.src = 'data:image/png;base64,${data}'; })`);
  };
  const pointer = async (x, y, tag) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await settle(tag); await sleep(250); await settle(tag);
  };

  // The proof forces classic 15 px scrollbars: headless Chrome draws overlay scrollbars, which hide the gutter bug.
  // On the Chat page the transcript's own (more specific) scrollbar rules win over this stand-in: the real bar is measured.
  const CLASSIC = `(() => { const s = document.createElement('style'); s.textContent = '.ask-transcript::-webkit-scrollbar{width:15px}.ask-transcript::-webkit-scrollbar-thumb{background:#888}'; document.head.appendChild(s); return 1; })()`;
  const MEASURE = `(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; };
    const page = document.querySelector('[data-chat-page]');
    const col = R(page.querySelector('.ask-transcript-col'));
    const tr = page.querySelector('.ask-transcript');
    const fade = parseFloat(getComputedStyle(page.querySelector('.chat-convo')).getPropertyValue('--chat-dock-fade')) || 0;
    const jumpEl = page.querySelector('.chat-dock > .ask-jump');
    const out = { col, fade, cards: [], wells: [], spill: [], head: null, overflowX: document.documentElement.scrollWidth - innerWidth, composer: R(page.querySelector('.chat-dock .ask-composer-box')),
      dock: R(page.querySelector('.chat-dock')), last: null, radii: [],
      jump: jumpEl && !jumpEl.hidden ? R(jumpEl) : null };
    const CARDS = '.ask-transcript-col > .ask-msg > :is(.ask-card,.ask-card-stub,.ask-ccard,.rpc-card)';
    for (const c of page.querySelectorAll(CARDS)) out.cards.push({ cls: c.className, raised: c.matches('.rpc-card'), ...R(c) });
    // No part of a card leaves the text column: each descendant's box, cut by the ancestors that clip it (a graph well
    // clips its panned graph, a scroller its wide output), lies within the column.
    for (const c of page.querySelectorAll(CARDS)) {
      for (const e of c.querySelectorAll('*')) {
        const b = e.getBoundingClientRect(); if (!b.width && !b.height) continue;
        let l = b.left, r = b.right;
        for (let p = e.parentElement; p && p !== c.parentElement; p = p.parentElement) {
          if (getComputedStyle(p).overflowX === 'visible') continue;
          const pb = p.getBoundingClientRect(); l = Math.max(l, pb.left); r = Math.min(r, pb.right);
        }
        if (r > l && (l < col.l - 0.5 || r > col.r + 0.5)) out.spill.push(((typeof e.className === 'string' && e.className) || e.tagName) + ' ' + Math.round(l) + '..' + Math.round(r));
      }
    }
    // A proposal well (.ask-wfcard) PANS by design when its graph is still wider than the span left of the nav cluster
    // (proposal-host NAV_INSET 54) at the 0.3 floor: then it opens at its start edge. Its height is the placed graph's
    // (the world's drawn content, nodes, wires and their pills, at its zoom) plus the padding, clamped 220..480; view.bounds
    // also lets a pill hang 12 px below its wire, so the check allows that much.
    for (const w of page.querySelectorAll('.ask-transcript-col .gv-well')) {
      const nodes = [...w.querySelectorAll('.gv-world .node')].filter((n) => n.offsetParent).map(R);
      const world = w.querySelector('.gv-world');
      const z = world ? new DOMMatrix(getComputedStyle(world).transform).a || 1 : 1;
      const drawn = world ? [...world.querySelectorAll('.node, svg path, .wbadge')].map(R).filter((x) => x.w || x.h) : [];
      const l = Math.min(...nodes.map((n) => n.l)), r = Math.max(...nodes.map((n) => n.r));
      const wf = !!w.closest('.ask-wfcard');
      const host = w.closest('.ask-card,.ask-card-stub,.ask-ccard'), hs = getComputedStyle(host), hb = host.getBoundingClientRect();
      const inner = { l: hb.left + parseFloat(hs.borderLeftWidth) + parseFloat(hs.paddingLeft), r: hb.right - parseFloat(hs.borderRightWidth) - parseFloat(hs.paddingRight) };
      out.wells.push({ well: R(w), inner, l, r, n: nodes.length, z, wf, first: nodes.length ? nodes.reduce((a, x) => (x.l < a.l ? x : a)) : null,
        pans: wf && z <= 0.3 + 1e-6 && r - l + 2 * 24 * z > R(w).w - 54 + 1,
        graphH: drawn.length ? Math.max(...drawn.map((x) => x.b)) - Math.min(...drawn.map((x) => x.t)) : 0 });
    }
    // A run in the conversation is one line (chat flow C18): its dot on the title's line, and no large run card anywhere.
    const dot = page.querySelector('.rpc-run-line .rpc-line > .status-dot'), ttl = page.querySelector('.rpc-run-line .rpc-line > .rpc-line-title');
    if (dot && ttl) out.head = { dot: R(dot).cy, title: R(ttl).cy, old: !!page.querySelector('.chat-rc, .ask-rc') };
    const msgs = page.querySelectorAll('.ask-transcript-col > .ask-msg');
    if (msgs.length) out.last = R(msgs[msgs.length - 1]);
    // Corners inside a card: none past the card's own 8px, none a pill (radius ≥ half the short side on a non-square box
    // at least 12px tall: a control or a chip; a thinner box is a bar or a track, such as .run-chain-track at 6px with
    // a 4px token corner, and is not a pill). Round dots/knobs (square boxes) and
    // the shared .switch track are allowed.
    for (const card of page.querySelectorAll(CARDS)) {
      const cap = 8;
      for (const e of card.querySelectorAll('*')) {
        if (e.closest('.switch')) continue;
        // A graph node is drawn in the zoomed .gv-world: its box is scaled, so its corner is too.
        const world = e.closest('.gv-world'); const z = world ? new DOMMatrix(getComputedStyle(world).transform).a || 1 : 1;
        const cs = getComputedStyle(e); const r = z * Math.max(...['TopLeft', 'TopRight', 'BottomLeft', 'BottomRight'].map((k) => parseFloat(cs['border' + k + 'Radius']) || 0));
        if (!r) continue;
        const b = R(e); if (!b.w || !b.h) continue;
        const square = Math.abs(b.w - b.h) < 1;
        const pill = !square && Math.min(b.w, b.h) >= 12 && r >= Math.min(b.w, b.h) / 2 - 0.5;
        if (pill || (!square && r > cap + 0.01)) out.radii.push((typeof e.className === 'string' && e.className ? e.className : e.tagName) + ' ' + r + 'px');
      }
    }
    const ts = getComputedStyle(tr), borders = parseFloat(ts.borderLeftWidth) + parseFloat(ts.borderRightWidth);
    const bar = { trX: tr.scrollWidth - tr.clientWidth, gutter: (tr.offsetWidth - tr.clientWidth - borders) / 2,
      token: parseFloat(ts.getPropertyValue('--chat-scrollbar-w')),
      fadeL: parseFloat(getComputedStyle(page.querySelector('.chat-dock'), '::before').left),
      box: R(tr), scrollTop: tr.scrollTop, clientH: tr.clientHeight, scrollH: tr.scrollHeight, natural: tr.clientHeight * tr.clientHeight / tr.scrollHeight };
    // scrollbar-color inherits: anything inside the transcript that lost the page's value draws a custom bar.
    const pageColor = getComputedStyle(document.documentElement).scrollbarColor;
    bar.recoloured = [...tr.querySelectorAll('*')].filter((e) => getComputedStyle(e).scrollbarColor !== pageColor)
      .map((e) => e.tagName + '.' + e.getAttribute('class') + ' ' + getComputedStyle(e).scrollbarColor);
    return { ...out, ...bar, scrollGap: tr.scrollHeight - tr.clientHeight - tr.scrollTop };
  })()`;
  // The run proposal card's branches (plan 05, 05-2b; chat flow C9b), one entry per card: the source on its row, the
  // run's branch on the row under it (two 20px rows, run-proposal-card.css), beside one drawing. The source of one
  // project is a button that opens the branch picker; it reads Pick a branch (is-needed) while the run waits for one.
  // The source is whole only when its content box holds its text: Chrome paints an ellipsis for any shortfall, and an
  // integer clientWidth/scrollWidth pair rounds a sub-pixel loss away, so a Range measures the text.
  const RPC = `(() => [...document.querySelectorAll('[data-chat-page] .rpc-card')].map((card) => {
    const line = card.querySelector('.rpc-branch');
    if (!line) return { id: card.dataset.cardId, line: false };
    const lb = line.getBoundingClientRect(), cb = card.getBoundingClientRect();
    const from = line.querySelector('.rpc-branch-from, .rpc-pick-branch');
    const cs = getComputedStyle(from), fb = from.getBoundingClientRect();
    const inner = fb.width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + (parseFloat(cs[k]) || 0), 0);
    const rg = document.createRange(); rg.selectNodeContents(from);
    const tail = line.querySelector('.rpc-branch-tail');
    const rows = [...line.querySelectorAll('.rpc-branch-row')].map((r) => r.getBoundingClientRect()).filter((r) => r.height > 0);
    return { id: card.dataset.cardId, line: true, from: from.textContent, pick: from.matches('.rpc-pick-branch'), needed: from.matches('.is-needed'),
      fromWhole: inner >= rg.getBoundingClientRect().width - 0.01,
      twoRows: rows.length === 2 && rows.every((r) => r.height <= 20.5) && rows[0].bottom <= rows[1].top + 0.5,
      tailIn: !tail || tail.getBoundingClientRect().right <= lb.right + 0.5, inCard: lb.left >= cb.left - 0.5 && lb.right <= cb.right + 0.5,
      title: line.title };
  }))()`;
  const branchOk = (b, from) => !!b && b.line && b.from === from && b.fromWhole && b.twoRows && b.tailIn && b.inCard && b.title.includes('paginate');
  const patchProject = (body) => fetch(`${base}/api/projects/${encodeURIComponent(key)}/settings`, { method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) }).then((r) => r.ok);
  // The proposal chat measures Pick a branch: "Chat runs: source branch" Chat asks me (#1820 made Auto (HEAD) the default).
  if (!(await patchProject({ 'chat.sourceBranch': 'require' }))) throw new Error('could not set chat.sourceBranch to require');

  const near = (x, y, tol) => Math.abs(x - y) <= tol;
  const THREADS = [['cards', a.id, '.rpc-run-line .rpc-line[data-line="started"] .rpc-line-title'], ['proposal', b.id, '.rpc-card .rpc-pick-branch'],
    ['workflows', c.id, '.ask-wfcard .gv-well .gv-world .node'], ['wide', wide.id, '.ask-md table'],
    ['long', long.id, '.ask-transcript-col > .ask-msg:last-child'], ['widgets', wg.id, '[data-chat-page] > .chat-widgets > .chat-run-group + .chat-run-group']];
  const CARDLESS = ['wide', 'long', 'widgets'];
  // The widgets column and the chip (plan 02, 02-3): the column's and the conversation's widths, the chip's place.
  const TOGGLE = '.chat-widgets-toggle';
  const WIDGETS = `(() => {
    const page = document.querySelector('[data-chat-page]'); const R = (e) => (e ? e.getBoundingClientRect() : null);
    const col = R(page.querySelector(':scope > .chat-widgets')), convo = R(page.querySelector(':scope > .chat-convo'));
    const chip = page.querySelector('.chat-dock .ask-composer > .chat-widgets-chip'), box = R(page.querySelector('.chat-dock .ask-composer-box'));
    const cb = chip && !chip.hidden ? R(chip) : null;
    const groups = [...page.querySelectorAll(':scope > .chat-widgets > .chat-run-group')];
    const aside = page.querySelector(':scope > .chat-widgets'), tr = page.querySelector('.chat-convo > .ask-transcript');
    const pr = R(page), hr = R(page.querySelector('.chat-convo > .chat-head')), trr = R(tr), tc = R(page.querySelector('.ask-transcript-col'));
    // What the column takes: its box and its right margin (the scrollbar's gutter). The bar is one of the scrollport's
    // two gutters (scrollbar-gutter: stable both-edges).
    const take = col ? col.width + (parseFloat(getComputedStyle(aside).marginRight) || 0) : 0;
    const reach = { page: pr.right, head: hr ? hr.right : 0, headB: hr ? hr.bottom : 0, port: trr ? trr.right : 0, col: col ? col.right : 0,
      colT: col ? col.top : 0, bar: tr ? (tr.offsetWidth - tr.clientWidth) / 2 : 0, textCx: tc ? tc.left + tc.width / 2 : 0,
      convoCx: convo ? convo.left + convo.width / 2 : 0,
      hit: col ? (document.elementFromPoint(col.left + col.width / 2, col.top + 40)?.closest('.chat-widgets, .ask-transcript')?.className || '') : '' };
    return { mode: page.dataset.widgets, colW: col ? col.width : 0, take, reach, convoW: convo ? convo.width : 0,
      cards: page.querySelectorAll(':scope > .chat-widgets > section.chat-widget').length,
      groups: groups.map((g) => ({ folded: g.dataset.folded === 'true', first: g === page.querySelector(':scope > .chat-widgets').firstElementChild,
        card: !!g.querySelector(':scope > section.chat-run-card:not([hidden])') })),
      chip: cb && cb.height > 0 ? { t: cb.top, b: cb.bottom, l: cb.left, r: cb.right } : null, box: box ? { t: box.top, l: box.left, r: box.right } : null };
  })()`;
  const pressToggle = async () => {
    const at = await ev(`(() => { const b = document.querySelector('[data-chat-page] ' + ${JSON.stringify(TOGGLE)}); if (!b || b.hidden) return null;
      const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    if (!at) return false;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
    return true;
  };
  // The cards beside a chat (the tighter cards): each card's box, floor, corner, name and shown buttons; each run group's
  // box, its run card and its docked cards; the loose cards' boxes.
  const STACK = `(() => {
    const col = document.querySelector('[data-chat-page] > .chat-widgets');
    if (!col) return null;
    const px = (v) => parseFloat(v) || 0;
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const shown = (e) => !e.hidden && e.getClientRects().length > 0;
    const card = (e) => {
      const name = e.querySelector(':scope > :is(.chat-run-top, .chat-widget-head) :is(.chat-run-name, .chat-widget-name)');
      const b = R(e), nb = name ? R(name) : null, lh = name ? px(getComputedStyle(name).lineHeight) : 0, cs = getComputedStyle(e);
      const btns = [...e.querySelectorAll('.chat-run-acts > .chat-run-act, .chat-widget-btns > .btn')].filter(shown).map((x) => R(x).h);
      return { kind: e.matches('.chat-run-card') ? 'run' : 'widget', folded: e.hasAttribute('data-folded'), empty: e.hasAttribute('data-empty'),
        minH: cs.minHeight, corner: px(cs.borderTopLeftRadius), btns,
        name: name ? name.textContent : '', nameTop: nb ? nb.t - b.t : null, lines: nb && lh ? Math.round(nb.h / lh) : 0, ...b };
    };
    const groups = [...col.querySelectorAll(':scope > .chat-run-group')].filter(shown).map((g) => {
      const rc = g.querySelector(':scope > section.chat-run-card');
      return { ...R(g), card: rc ? card(rc) : null,
        docked: [...g.querySelectorAll(':scope > section.chat-widget')].filter(shown).map(card) };
    });
    return { mode: document.querySelector('[data-chat-page]').dataset.widgets, scheme: getComputedStyle(document.documentElement).colorScheme,
      bar: col.offsetWidth - col.clientWidth,
      cards: [...col.querySelectorAll('section.chat-run-card, section.chat-widget')].filter(shown).map(card),
      loose: [...col.querySelectorAll(':scope > section.chat-widget')].filter(shown).map(R), groups };
  })()`;
  // Every shown card has its facts and a box: a run card with no facts yet is still being painted.
  const STACK_READY = `(() => { const col = document.querySelector('[data-chat-page] > .chat-widgets'); if (!col) return false;
    const cards = [...col.querySelectorAll('section.chat-run-card, section.chat-widget')].filter((e) => !e.hidden && e.getClientRects().length);
    return cards.length > 0 && cards.every((e) => !e.hasAttribute('data-empty') && e.getBoundingClientRect().height > 0); })()`;
  // Where a one-line name's top sits in its card (board 1): the card's 1px line and its padding, the name at the top of
  // its line. A widget card's 14px (open or folded), an open run card's 16px; a folded run's 20px line is centred in
  // its 50px pill (15px).
  const NAME_TOP = { open: 15, run: 17 };
  const nameTopOf = (c) => (c.kind === 'run' && !c.folded ? NAME_TOP.run : NAME_TOP.open);
  // The hairline between groups (variant B, tight cards, loose groups, 2026-12-11): each shown child of the column with a
  // shown one before it draws a 1px --line-2 line as its ::before. jsdom has no pseudo box, and one computed from the
  // pseudo's own top and left is arithmetic: here the line is MEASURED, its pseudo node's box from the box model
  // (DOM.getBoxModel), as the column's children's are. A box Chrome cannot give is null (a pseudo node with no box is a
  // box of NaN: there, and failing every measure); every check fails on either, never skips.
  const COLUMN = '[data-chat-page] > .chat-widgets';
  const quadRect = (q) => ({ l: Math.min(q[0], q[2], q[4], q[6]), r: Math.max(q[0], q[2], q[4], q[6]), t: Math.min(q[1], q[3], q[5], q[7]), b: Math.max(q[1], q[3], q[5], q[7]) });
  const boxOf = async (nodeId) => { try { return quadRect((await send('DOM.getBoxModel', { nodeId })).model.border); } catch { return null; } };
  const NO_BOX = { l: NaN, r: NaN, t: NaN, b: NaN };
  const hairlines = async () => {
    const { root } = await send('DOM.getDocument', { depth: -1, pierce: true });
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: COLUMN });
    const find = (n) => { if (n.nodeId === nodeId) return n; for (const k of n.children || []) { const f = find(k); if (f) return f; } return null; };
    const col = nodeId ? find(root) : null;
    if (!col) return null;
    const attrs = (n) => { const a = n.attributes || [], o = {}; for (let i = 0; i < a.length; i += 2) o[a[i]] = a[i + 1]; return o; };
    const is = (n, c) => !!n && ` ${attrs(n).class || ''} `.includes(` ${c} `);
    const kids = (n) => (n.children || []).filter((k) => k.nodeType === 1);
    const pseudo = (n, type) => (n && n.pseudoElements || []).find((p) => p.pseudoType === type) || null;
    const lineOf = async (n, type) => { const p = pseudo(n, type); return p ? (await boxOf(p.nodeId)) || NO_BOX : null; };
    const items = [], docked = [];
    for (const n of kids(col)) {
      const kind = is(n, 'chat-run-group') ? 'group' : is(n, 'chat-widget') ? 'card' : 'other';
      const box = await boxOf(n.nodeId);
      // The cards' edges: a group's run card, a loose card's own box.
      const edge = kind === 'group' ? kids(n).find((k) => k.localName === 'section' && is(k, 'chat-run-card')) : kind === 'card' ? n : null;
      const eb = !edge ? null : edge === n ? box : await boxOf(edge.nodeId);
      items.push({ kind, hidden: 'hidden' in attrs(n), box, cardL: eb ? eb.l : null, cardR: eb ? eb.r : null,
        before: await lineOf(n, 'before'), after: await lineOf(n, 'after') });
      for (const d of kind === 'group' ? kids(n).filter((k) => k.localName === 'section' && is(k, 'chat-widget')) : []) {
        const head = kids(d).find((k) => is(k, 'chat-widget-head'));
        docked.push({ before: !!pseudo(d, 'before'), after: !!pseudo(d, 'after'), headBefore: !!pseudo(head, 'before'), headAfter: !!pseudo(head, 'after') });
      }
    }
    // The box model and getBoundingClientRect must agree before a box is pressed with elementFromPoint.
    const rects = await ev(`[...document.querySelector(${JSON.stringify(COLUMN)}).children].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top]; })`);
    const domVsRect = Math.max(0, ...items.map((it, i) => (it.hidden ? 0 : !it.box || !rects[i] ? Infinity
      : Math.max(Math.abs(it.box.l - rects[i][0]), Math.abs(it.box.t - rects[i][1])))));
    return { items, docked, domVsRect };
  };
  // In the page: --line-2 in the current theme (a scratch div in the column, removed at once) and each child's ::before
  // colour.
  const LINE_COLOURS = `(() => {
    const col = document.querySelector(${JSON.stringify(COLUMN)}); if (!col) return null;
    const probe = document.createElement('div'); probe.style.background = 'var(--line-2)'; col.append(probe);
    const line2 = getComputedStyle(probe).backgroundColor; probe.remove();
    return { line2, colours: [...col.children].map((e) => getComputedStyle(e, '::before').backgroundColor) };
  })()`;
  // What a press on each line's middle reaches: the column, never the line (pointer-events:none). The column scrolls, so
  // each holder is brought to the column's middle and its line measured again there; the column's scroll comes back.
  const lineHits = async (h) => {
    const hits = [];
    const top = await ev(`document.querySelector(${JSON.stringify(COLUMN)})?.scrollTop ?? 0`);
    try {
      for (let i = 0; i < h.items.length; i += 1) {
        if (h.items[i].hidden || !h.items[i].before) continue;
        await ev(`(() => { const col = document.querySelector(${JSON.stringify(COLUMN)}); const e = col && col.children[${i}]; if (!e) return 0;
          col.scrollTop += e.getBoundingClientRect().top - (col.getBoundingClientRect().top + col.clientHeight / 2); return 1; })()`);
        await settle('hairline hit');
        const again = await hairlines();
        const b = again && again.items[i] ? again.items[i].before : null;
        const x = b ? (b.l + b.r) / 2 : NaN, y = b ? (b.t + b.b) / 2 : NaN;
        // The scrolled read's box model must still agree with getBoundingClientRect before its box is pressed.
        hits.push(Number.isFinite(x) && Number.isFinite(y) && again.domVsRect <= 0.5
          && await ev(`document.elementFromPoint(${x}, ${y}) === document.querySelector(${JSON.stringify(COLUMN)})`));
      }
    } finally {
      await ev(`(() => { const col = document.querySelector(${JSON.stringify(COLUMN)}); if (col) col.scrollTop = ${Number(top) || 0}; return 1; })()`);
      await settle('hairline hit back');
    }
    return hits;
  };
  /** One verdict over a hairline read, for the column and the sheet: `lines` is how many shown items hold a line. */
  const lineVerdict = (h, reads, hits) => {
    const shown = h.items.map((it, i) => ({ ...it, i })).filter((it) => !it.hidden);
    const holders = shown.slice(1);
    const one = (b) => !!b && near(b.b - b.t, 1, 0.01);
    return { lines: holders.length,
      count: shown.length >= 2 && shown[0].before === null && holders.every((it) => one(it.before)) && h.items.every((it) => it.after === null) && h.domVsRect <= 0.5,
      centred: holders.length > 0 && holders.every((it, k) => one(it.before) && !!shown[k].box && !!it.box
        && near(it.before.t - shown[k].box.b, 16, 0.5) && near(it.box.t - it.before.b, 15, 0.5)),
      wide: holders.length > 0 && holders.every((it) => one(it.before) && it.cardL != null && it.cardR != null
        && near(it.before.l, it.cardL, 0.5) && near(it.before.r, it.cardR, 0.5)),
      colour: !!reads && holders.length > 0 && holders.every((it) => reads.colours[it.i] === reads.line2),
      pointer: holders.length > 0 && hits.length === holders.length && hits.every((x) => x === true) };
  };
  /** Measure the hairlines where the column is now; null with no column. */
  const lineRead = async () => {
    const h = await hairlines();
    if (!h) return null;
    const reads = await ev(LINE_COLOURS);
    const hits = await lineHits(h);
    return { h, v: lineVerdict(h, reads, hits), detail: JSON.stringify({ items: h.items, domVsRect: h.domVsRect, reads, hits }) };
  };
  const FIRST_GROUP = `document.querySelector(${JSON.stringify(COLUMN + ' > .chat-run-group')})`;
  const stackChecks = async (w, theme) => {
    const tag = `${w}px widgets, ${theme}`;
    await until(STACK_READY, 10000);
    const s = await ev(STACK);
    if (!s) { check(`${tag}: the widgets column is drawn`, false, 'no .chat-widgets'); return; }
    check(`${tag}: the column stays in column mode`, s.mode === 'column', JSON.stringify({ mode: s.mode }));
    if (theme === 'light') check(`${tag}: the light pass draws in light`, s.scheme === 'light', s.scheme);
    // 288px is the column's 306px less 9px at each side. The column scrolls on its own and has no gutter: where its bar
    // takes room (a classic bar: 15px in the CI's Chrome on Linux; none with a Mac's overlay bars) it takes it from
    // every card alike, so the measure is the card with the column's own bar (the column has no border).
    check(`${tag}: every card is 288px wide: the run cards, the docked cards and the loose cards`,
      s.cards.length >= 5 && s.bar >= 0 && s.bar <= 20 && s.cards.every((c) => near(c.w + s.bar, 288, 0.5)),
      JSON.stringify({ bar: s.bar, cards: s.cards.map((c) => ({ name: c.name, w: c.w })) }));
    const open = s.cards.filter((c) => !c.folded && !c.empty);
    check(`${tag}: no open card has a height floor`, open.length >= 3 && open.every((c) => c.minH === 'auto' || parseFloat(c.minH) === 0),
      JSON.stringify(open.map((c) => ({ name: c.name, minH: c.minH, h: c.h }))));
    const long = s.cards.find((c) => c.name === DOCKED_LONG);
    check(`${tag}: a long name shows two lines`, !!long && long.lines === 2, JSON.stringify(long || s.cards.map((c) => c.name)));
    const off = s.cards.filter((c) => c.lines === 1).map((c) => ({ name: c.name, at: c.nameTop, want: nameTopOf(c), h: c.h }));
    check(`${tag}: a one-line name's top is where the design puts it`, off.length >= 3 && off.every((c) => near(c.at, c.want, 0.5)),
      JSON.stringify(off.filter((c) => !near(c.at, c.want, 0.5))));
    const btns = s.cards.flatMap((c) => c.btns);
    check(`${tag}: every card button is 40px high`, btns.length >= 1 && btns.every((h) => near(h, 40, 0.5)), JSON.stringify(btns));
    const pills = s.cards.filter((c) => c.kind === 'run' && c.folded);
    check(`${tag}: the folded run is a 50px pill`, pills.length >= 1 && pills.every((c) => near(c.h, 50, 0.5) && c.corner >= c.h / 2),
      JSON.stringify(pills.map((c) => ({ name: c.name, h: c.h, corner: c.corner }))));
    const g = s.groups.find((x) => x.docked.length === 2);
    check(`${tag}: the finished run's group holds its two docked cards, the working run's none`,
      s.groups.length === 2 && !!g && s.groups.filter((x) => x.docked.length).length === 1, JSON.stringify(s.groups.map((x) => ({ card: x.card && x.card.name, docked: x.docked.map((d) => d.name) }))));
    if (!g || !g.card) return;
    const [d0, d1] = g.docked;
    check(`${tag}: a docked card's left edge is its run card's left edge`, g.docked.every((d) => near(d.l, g.card.l, 0.5) && near(d.r, g.card.r, 0.5)),
      JSON.stringify({ card: [g.card.l, g.card.r], docked: g.docked.map((d) => [d.l, d.r]) }));
    // Groups by space: 32px between two groups (run and run, run and loose card, two loose cards), 6px inside a run.
    const [g0, g1] = s.groups;
    const gaps = { runs: g1.t - g0.b, toLoose: s.loose.length ? s.loose[0].t - g1.b : null, loose: s.loose.length > 1 ? s.loose[1].t - s.loose[0].b : null,
      inRun: [d0.t - g.card.b, d1.t - d0.b] };
    check(`${tag}: the space between two groups is 32px, inside a run 6px`, near(gaps.runs, 32, 0.5) && gaps.toLoose != null && near(gaps.toLoose, 32, 0.5)
      && gaps.loose != null && near(gaps.loose, 32, 0.5) && gaps.inRun.every((x) => near(x, 6, 0.5)), JSON.stringify(gaps));
    const r = await lineRead();
    if (!r) { check(`${tag}: the hairlines are measured`, false, 'no .chat-widgets'); return; }
    // Nothing is drawn inside a run: no docked card and no head of one has a pseudo node.
    check(`${tag}: no tie: no docked card or its head draws a ::before or ::after`,
      r.h.docked.length >= 2 && r.h.docked.every((d) => !d.before && !d.after && !d.headBefore && !d.headAfter), JSON.stringify(r.h.docked));
    // The seed's four shown items (the two run groups, the loose Plan and Notes) hold three lines.
    check(`${tag}: one 1px hairline between each two shown groups, none above the first or below the last`, r.v.count && r.v.lines === 3, r.detail);
    check(`${tag}: each hairline is centred in the 32px: 16px under the group above, 15px over the next`, r.v.centred, r.detail);
    check(`${tag}: each hairline is as wide as the cards, in --line-2`, r.v.wide && r.v.colour, r.detail);
    check(`${tag}: a hairline never takes the pointer`, r.v.pointer, r.detail);
    // A hidden first item draws nothing and takes no gap, and the first SHOWN item then draws no line. The column never
    // writes a group's hidden (widgets-column.mjs), so nothing undoes the probe before it is put back.
    let hid = null;
    try {
      await ev(`(() => { const g = ${FIRST_GROUP}; if (g) g.hidden = true; return 1; })()`);
      await settle(`${tag} first group hidden`);
      hid = await hairlines();
    } finally {
      await ev(`(() => { const g = ${FIRST_GROUP}; if (g) g.hidden = false; return 1; })()`);
      await settle(`${tag} first group shown`);
    }
    const left = hid ? hid.items.filter((it) => !it.hidden) : [];
    check(`${tag}: with the first group hidden, the next shown group draws no hairline`, !!hid && hid.items[0].hidden && left.length === 3
      && left[0].kind === 'group' && left[0].before === null && left.slice(1).every((it) => it.kind === 'card' && !!it.before && near(it.before.b - it.before.t, 1, 0.01)),
      JSON.stringify(hid));
  };
  // Board 3's states (the tighter cards), at 1440 in dark and in light: the real painters (chat/run-card-view.mjs,
  // chat/widget-card.mjs) paint fixture cards into a fixture column the real stylesheet styles, three columns side by side.
  const GALLERY = `(async () => {
    document.getElementById('cdp-gallery')?.remove();
    const { paintRunCard } = await import('/chat/run-card-view.mjs');
    const { paintWidget } = await import('/chat/widget-card.mjs');
    const host = document.createElement('div');
    host.id = 'cdp-gallery';
    host.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;gap:24px;padding:16px;overflow:auto;background:var(--panel)';
    const column = () => {
      const page = document.createElement('div');
      page.className = 'chat-page';
      page.dataset.widgets = 'column';
      page.style.cssText = 'position:static;display:block;height:auto;min-height:0;width:auto;flex:none;background:none';
      const aside = document.createElement('aside');
      aside.className = 'chat-widgets';
      aside.style.cssText = 'margin:0;overflow:visible';
      page.append(aside);
      host.append(page);
      return aside;
    };
    const FILE = '10-12-26-tracker-runs-chat-outside-review.md';
    const run = (aside, card, opts = {}) => {
      const g = document.createElement('div');
      g.className = 'chat-run-group';
      const el = paintRunCard(document, null, card, {}, { now: Date.now(), width: 250, title: opts.title || 'Tracker runs mark the chat as outside', ...opts });
      el.dataset.fixture = opts.fixture;
      g.append(el);
      aside.append(g);
      return g;
    };
    const ROWS = [['Plan the change', 'done'], ['Write the tests', 'done'], ['Build the change', 'work'], ['Review', 'todo'], ['Ship', 'todo']];
    const cols = [column(), column(), column()];
    run(cols[0], { state: 'merged', word: 'Merged into feat/chat-flow', short: 'Merged', sub: 'PR #1913', prRef: 'PR #1913',
      changes: { files: 14, added: 684, removed: 20 }, clock: { ms: 1862000 }, line: null,
      file: { path: 'docs/' + FILE, name: FILE, more: 2 }, result: { act: { id: 'view-pr', label: 'View PR', href: 'https://example.invalid/pull/1913' } } },
    { fixture: 'merged' });
    run(cols[0], { state: 'done', word: 'Done', short: 'Done', sub: 'all 3 steps passed', clock: { ms: 905000 }, line: null }, { fixture: 'done' });
    run(cols[0], { state: 'ready', word: 'Ready to ship', short: 'Ready', sub: 'all 3 steps passed', changes: { files: 9, added: 412, removed: 88 },
      clock: { ms: 1204000 }, line: null, result: { act: { id: 'create-pr', label: 'Create PR' } } }, { fixture: 'ready' });
    run(cols[1], { state: 'failed', word: 'Failed at Review', short: 'Failed', sub: 'task 3 of 5', clock: { ms: 2412000 }, line: null,
      wait: { kind: 'failed', title: 'npm test exited 1', text: '3 tests failed in test/login.test.mjs', act: { id: 'open', label: 'Open' } } }, { fixture: 'failed' });
    run(cols[1], { state: 'needs-you', word: 'Waiting for your answer', short: 'Needs you', sub: '1 question', clock: { ms: 312000, since: Date.now() }, line: null,
      wait: { kind: 'ask', title: 'Plan asks', text: 'Which database should the sessions use?', act: { id: 'answer', label: 'Answer' } } }, { fixture: 'ask' });
    // A 40-character branch: the detail goes whole to its own line and gives way there.
    run(cols[1], { state: 'merged', word: 'Merged into feature/the-tracker-runs-mark-chat-outside', short: 'Merged', sub: '', line: null }, { fixture: 'long' });
    const tasks = run(cols[2], { state: 'working', word: 'Building', short: 'Working', sub: 'task 3 of 5', clock: { ms: 0, since: Date.now() - 95000 }, line: null },
      { fixture: 'working' });
    const view = (id, title, rows, extra = {}) => ({ id, title, sub: '', folded: false, rows, more: 0, moreOpens: null, buttons: [], ...extra });
    const tasksView = view('tasks', 'Tasks', ROWS.map(([text, mark]) => ({ mark, text, end: '', child: false, opens: null, piece: null })), { hero: { kind: 'count', done: 2, total: 5, segs: ['done', 'done', 'work', 'todo', 'todo'] } });
    const t = paintWidget(document, null, tasksView, {});
    t.dataset.fixture = 'tasks';
    tasks.append(t);
    const filesView = view('files', 'Files', [FILE, 'notes-on-the-tracker.md'].map((text) => ({ mark: 'file', text, end: '', child: false,
      opens: { file: 'docs/' + text }, piece: null })), { hero: { kind: 'files', n: 2 } });
    const fw = paintWidget(document, null, filesView, {});
    fw.dataset.fixture = 'files';
    tasks.append(fw);
    const folded = run(cols[2], { state: 'merged', word: 'Merged into main', short: 'Merged', sub: '', line: null }, { fixture: 'folded', folded: true, hides: 1, title: 'Folded run with a long name that does not fit its pill' });
    const kept = paintWidget(document, null, view('ship', 'Ship the copy', [{ mark: 'done', text: 'Copy written', end: '', child: false, opens: null, piece: null }],
      { folded: true, buttons: [{ id: 'ship', label: 'Ship it', state: 'ready' }] }), {});
    kept.dataset.fixture = 'kept';
    folded.append(kept);
    document.body.append(host);
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const shown = (e) => !!e && !e.hidden && e.getClientRects().length > 0;
    const out = {};
    for (const el of host.querySelectorAll('[data-fixture]')) {
      const word = el.querySelector('.chat-run-word'), sub = el.querySelector('.chat-run-sub'), facts = el.querySelector('.chat-run-change');
      const tail = el.querySelector('.chat-run-file-tail, .chat-widget-text-tail');
      out[el.dataset.fixture] = { ...R(el),
        word: shown(word) ? { ...R(word), size: getComputedStyle(word).fontSize } : null, sub: shown(sub) ? { ...R(sub), sw: sub.scrollWidth, cw: sub.clientWidth, text: sub.textContent } : null,
        facts: shown(facts) ? R(facts) : null,
        tail: shown(tail) ? { text: tail.textContent, sw: tail.scrollWidth, cw: tail.clientWidth, ...R(tail) } : null,
        btns: [...el.querySelectorAll('.chat-run-acts > .chat-run-act, .chat-widget-btns > .btn')].filter(shown).map((b) => R(b).h),
        segs: [...el.querySelectorAll('.chat-widget-seg')].filter(shown).map((x) => R(x).h) };
    }
    return out;
  })()`;
  const galleryChecks = async (w, theme) => {
    const tag = `${w}px widget states (board 3), ${theme}`;
    const g = await ev(GALLERY);
    const all = Object.entries(g || {});
    check(`${tag}: every fixture card is drawn`, all.length === 11, JSON.stringify(Object.keys(g || {})));
    check(`${tag}: every card is 288px wide`, all.length > 0 && all.every(([, c]) => near(c.w, 288, 0.5)), JSON.stringify(all.map(([k, c]) => [k, c.w])));
    // One line: the detail stands right of the word, inside the word's 28px line box (the two share a baseline, so their
    // tops are about 8px apart).
    const line = ['merged', 'done', 'failed'].map((k) => [k, g[k]]);
    check(`${tag}: the word is 22px and on one line with its detail (merged, done, failed)`,
      line.every(([k, c]) => c && c.word && c.word.size === '22px' && near(c.word.h, 28, 0.5) && c.sub && c.sub.t >= c.word.t - 0.5 && c.sub.b <= c.word.b + 0.5 && c.sub.l > c.word.r),
      JSON.stringify(line));
    const long = g.long;
    check(`${tag}: a 40-character branch: the detail is on its own line and ends in an ellipsis`,
      !!long && !!long.word && !!long.sub && long.sub.t >= long.word.b - 0.5 && long.sub.sw > long.sub.cw && long.h < 200, JSON.stringify(long));
    const facts = ['merged', 'ready'].map((k) => [k, g[k] && g[k].facts]);
    check(`${tag}: the facts line is one 18px line`, facts.every(([, f]) => f && near(f.h, 18, 0.5)), JSON.stringify(facts));
    const tails = ['merged', 'files'].map((k) => [k, g[k] && g[k].tail]);
    check(`${tag}: the file tail "-review.md" is wholly visible`, tails.every(([, t]) => t && t.text === '-review.md' && t.sw === t.cw), JSON.stringify(tails));
    const btns = all.flatMap(([, c]) => c.btns);
    check(`${tag}: buttons are 40px`, btns.length >= 4 && btns.every((h) => near(h, 40, 0.5)), JSON.stringify(all.map(([k, c]) => [k, c.btns])));
    check(`${tag}: the folded run is 50px high`, !!g.folded && near(g.folded.h, 50, 0.5), JSON.stringify(g.folded));
    check(`${tag}: segs are 4px`, !!g.tasks && g.tasks.segs.length === 5 && g.tasks.segs.every((h) => near(h, 4, 0.01)) && g.files.segs.length === 0,
      JSON.stringify({ tasks: g.tasks && g.tasks.segs, files: g.files && g.files.segs }));
    await shot(`${LABEL}-widget-states-${theme}.png`);
    await ev(`document.getElementById('cdp-gallery')?.remove(); 1`);
  };
  let n = 0;
  for (const w of WIDTHS) {
    for (const [t, id, ready] of THREADS) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: false });
      n += 1;
      await send('Page.navigate', { url: `${base}/?r=${n}#chat/${id}` });
      await until(`document.readyState === 'complete' && !!document.querySelector('[data-chat-page]')`);
      await ev(`document.documentElement.setAttribute('data-theme','dark'); 1`);
      await ev(CLASSIC);
      const shown = await until(`!!document.querySelector(${JSON.stringify(ready)})`, t === 'long' ? 40000 : 20000);
      check(`${w}px ${t}: the thread renders (${ready})`, shown);
      if (!shown) { await shot(`${LABEL}-${t}-${w}.png`); continue; }
      await settle(`${w} ${t}`); await sleep(400); await settle(`${w} ${t}`);
      const m = await ev(MEASURE);
      // A raised card (.rpc-card, 560px at most) keeps the left edge and ends at the right edge or inside it.
      const edged = (c) => near(c.l, m.col.l, 0.5) && (c.raised ? c.r <= m.col.r + 0.5 : near(c.r, m.col.r, 0.5));
      check(`${w}px ${t}: every card's left and right edge is the text column's`, (CARDLESS.includes(t) || m.cards.length > 0) && m.cards.every(edged), JSON.stringify(m.cards.filter((c) => !edged(c))));
      check(`${w}px ${t}: no part of a card leaves the text column`, m.spill.length === 0, `col ${Math.round(m.col.l)}..${Math.round(m.col.r)}: ` + m.spill.slice(0, 8).join(', '));
      check(`${w}px ${t}: every graph well is as wide as its card's content`, m.wells.every((x) => near(x.well.l, x.inner.l, 0.5) && near(x.well.r, x.inner.r, 0.5)), JSON.stringify(m.wells.map((x) => ({ well: [x.well.l, x.well.r], card: [x.inner.l, x.inner.r] }))));
      check(`${w}px ${t}: the page has no horizontal overflow`, m.overflowX <= 0, `scrollWidth - innerWidth = ${m.overflowX}`);
      check(`${w}px ${t}: the transcript never scrolls sideways`, m.trX <= 0, `scrollWidth - clientWidth = ${m.trX}`);
      check(`${w}px ${t}: the transcript's gutter is --chat-scrollbar-w and the dock fade stops at it`,
        near(m.gutter, m.token, 0.5) && near(m.fadeL, m.token, 0.5), JSON.stringify({ gutter: m.gutter, token: m.token, fadeL: m.fadeL }));
      check(`${w}px ${t}: scrollers inside the transcript stay native`, m.recoloured.length === 0, `${m.recoloured.length}: ` + m.recoloured.slice(0, 4).join(', '));
      const fits = m.wells.filter((x) => !x.pans);
      check(`${w}px ${t}: no graph wider than its well`, fits.every((x) => x.n && x.l >= x.well.l - 1 && x.r <= x.well.r + 1), JSON.stringify(fits));
      if (t === 'workflows') {
        const wf = m.wells.filter((x) => x.wf);
        check(`${w}px ${t}: both workflow cards host a graph, and the 9-agent one pans at the floor`, wf.length === 2 && wf.filter((x) => x.pans).length === 1, JSON.stringify(wf.map((x) => ({ n: x.n, z: x.z, pans: x.pans }))));
        check(`${w}px ${t}: a graph that does not fit opens at 0.3x at its start edge, its first node wholly inside the well`,
          wf.filter((x) => x.pans).every((x) => near(x.z, 0.3, 1e-3) && x.first.l >= x.well.l - 0.5 && x.first.l <= x.well.l + 24), JSON.stringify(wf.filter((x) => x.pans).map((x) => ({ z: x.z, first: x.first.l, well: x.well.l }))));
        check(`${w}px ${t}: no well taller than its placed graph plus padding (within 220..480)`,
          wf.every((x) => x.well.h <= Math.min(480, Math.max(220, Math.ceil(x.graphH + (2 * 24 + 12) * x.z))) + 1), JSON.stringify(wf.map((x) => ({ h: x.well.h, graphH: x.graphH, z: x.z }))));
      }
      check(`${w}px ${t}: every well is centred on the column`, m.wells.every((x) => near(x.well.cx, m.col.cx, 0.5)), JSON.stringify(m.wells.map((x) => x.well.cx)) + ` vs ${m.col.cx}`);
      if (t === 'cards') check(`${w}px ${t}: the run is one line, and no large run card is drawn`, !!m.head && !m.head.old);
      if (m.head) check(`${w}px ${t}: the run line's dot is centred on its title line (≤1px)`, near(m.head.dot, m.head.title, 1), `${m.head.dot} vs ${m.head.title}`);
      check(`${w}px ${t}: the composer and the column share one centre`, near(m.composer.cx, m.col.cx, 0.5), `${m.composer.cx} vs ${m.col.cx}`);
      check(`${w}px ${t}: nothing under the composer at the pinned bottom`, m.scrollGap > 1 || m.last.b <= m.dock.t - m.fade + 1, `${m.last.b} > ${m.dock.t - m.fade}`);
      check(`${w}px ${t}: no pill and no corner past the card's inside a chat card`, m.radii.length === 0, m.radii.join(', '));
      await shot(`${LABEL}-${t}-${w}.png`);
      if (t === 'proposal') {
        // Named: the card that names main. Pick a branch: the other one, then main picked from its branch picker.
        const lines = await ev(RPC);
        const byId = (xs, id) => xs.find((x) => x.id === id);
        check(`${w}px ${t}: run proposal card: main named shows whole on its own row, the run's branch under it, its tail inside the card`,
          m.cards.some((c) => c.raised) && branchOk(byId(lines, 'card_rp000002'), 'main') && !byId(lines, 'card_rp000002').needed, JSON.stringify(lines));
        const pickAt = await ev(`(() => { const b = document.querySelector('[data-card-id="card_rp000001"] .rpc-pick-branch'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        check(`${w}px ${t}: run proposal card: a card naming no branch offers Pick a branch`, !!pickAt && byId(lines, 'card_rp000001')?.pick === true
          && byId(lines, 'card_rp000001').needed && byId(lines, 'card_rp000001').from === 'Pick a branch', JSON.stringify(lines));
        if (pickAt) {
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pickAt.x, y: pickAt.y, button: 'left', clickCount: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pickAt.x, y: pickAt.y, button: 'left', clickCount: 1 });
          // The picker is the branch tree (chat/branch-tree.mjs): Local is open, with the project's branches under it.
          const LEAF = '.rpc-tree-pop .rpc-tree-leaf[data-from="local"][data-name="main"]';
          const menu = await until(`!!document.querySelector(${JSON.stringify(LEAF)})`);
          if (menu) await ev(`document.querySelector(${JSON.stringify(LEAF)}).click(); 1`);
          await until(`document.querySelector('[data-card-id="card_rp000001"] .rpc-pick-branch')?.textContent === 'main'`);
          await settle(`${w} ${t} picked`);
          const picked = byId(await ev(RPC), 'card_rp000001');
          check(`${w}px ${t}: run proposal card: main picked shows whole on its own row, the run's branch under it, its tail inside the card`,
            !!menu && branchOk(picked, 'main') && picked.pick && !picked.needed, JSON.stringify(picked));
          await shot(`${LABEL}-${t}-${w}-picked.png`);
        }
        // Checked out: "Chat runs: source branch" Current, so the card shows the project's checked-out branch (main).
        const set = await patchProject({ 'chat.sourceBranch': 'current' });
        n += 1;
        await send('Page.navigate', { url: `${base}/?r=${n}#chat/${id}` });
        await until(`document.readyState === 'complete' && !!document.querySelector('[data-chat-page]')`);
        await ev(`document.documentElement.setAttribute('data-theme','dark'); 1`);
        await until(`document.querySelector('[data-card-id="card_rp000001"] :is(.rpc-branch-from, .rpc-pick-branch)')?.textContent === 'main'`);
        await settle(`${w} ${t} checked out`);
        const out = byId(await ev(RPC), 'card_rp000001');
        check(`${w}px ${t}: run proposal card: main checked out shows whole on its own row, the run's branch under it, its tail inside the card`,
          set && branchOk(out, 'main') && !out.needed, JSON.stringify(out));
        await shot(`${LABEL}-${t}-${w}-checked-out.png`);
        await patchProject({ 'chat.sourceBranch': 'require' });   // back to Chat asks me for the next width
      }
      if (t === 'widgets') {
        const w0 = await ev(WIDGETS);
        check(`${w}px ${t}: the widgets column shows both cards`, w0.mode === 'column' && w0.cards === 2, JSON.stringify(w0));
        check(`${w}px ${t}: the widgets column takes 320px`, near(w0.take, 320, 0.5), JSON.stringify(w0));
        const rc = w0.reach;
        check(`${w}px ${t}: the chat head runs on over the widgets, to the page's right edge`, near(rc.head, rc.page, 0.5) && rc.colT >= rc.headB - 0.5, JSON.stringify(rc));
        check(`${w}px ${t}: the conversation's scrollbar sits right of the widgets, at the page's right edge`,
          near(rc.port, rc.page, 0.5) && rc.bar > 0 && rc.col <= rc.page - rc.bar + 0.5, JSON.stringify(rc));
        check(`${w}px ${t}: beside the widgets the text column stays centred on the conversation`, near(rc.textCx, rc.convoCx, 0.5), JSON.stringify(rc));
        check(`${w}px ${t}: a press on a widget reaches the widgets, not the scrollport under them`, /chat-widgets/.test(rc.hit), JSON.stringify(rc));
        check(`${w}px ${t}: a chat following one working and one finished run shows two run groups first, the working one open, the finished one folded`,
          w0.groups.length === 2 && w0.groups[0].first && w0.groups.every((g) => g.card) && !w0.groups[0].folded && w0.groups[1].folded, JSON.stringify(w0.groups));
        check(`${w}px ${t}: the conversation keeps at least 480px beside the widgets`, w0.convoW >= 480, JSON.stringify(w0));
        await stackChecks(w, 'dark');
        if (w === 1440) await galleryChecks(w, 'dark');
        const pressed = await pressToggle();
        const folded = pressed && await until(`document.querySelector('[data-chat-page]').dataset.widgets === 'chip'`);
        await settle(`${w} ${t} chip`);
        const w1 = await ev(WIDGETS);
        check(`${w}px ${t}: a press on the head's Widgets button folds the column to the chip`, !!folded && w1.mode === 'chip', JSON.stringify(w1));
        check(`${w}px ${t}: the chip sits above the composer, inside its column`, !!w1.chip && !!w1.box && w1.chip.b <= w1.box.t + 0.5
          && w1.chip.l >= w1.box.l - 0.5 && w1.chip.r <= w1.box.r + 0.5, JSON.stringify(w1));
        const w1m = await ev(MEASURE);
        check(`${w}px ${t}: the page has no horizontal overflow with the chip`, w1m.overflowX <= 0, `scrollWidth - innerWidth = ${w1m.overflowX}`);
        // A row at work breathes in the column (a compositor animation). The frame in which the column's layers leave can
        // be captured before the composer under it is drawn again, so the shot waits that frame out.
        await sleep(250); await settle(`${w} ${t} chip`);
        await shot(`${LABEL}-${t}-${w}-chip.png`);
        // The sheet (C11, D14): the chip's press opens the same aside over the page (min(320px, 88%) wide), and its
        // hairlines follow its cards there; Escape closes it (the panel's onDocKeydown) and the chip stays.
        const chipAt = await ev(`(() => { const b = document.querySelector('[data-chat-page] .chat-widgets-chip-open'); if (!b || !b.getClientRects().length) return null;
          const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (chipAt) {
          await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: chipAt.x, y: chipAt.y, button: 'left', clickCount: 1 });
          await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: chipAt.x, y: chipAt.y, button: 'left', clickCount: 1 });
        }
        const sheetOpen = !!chipAt && await until(`document.querySelector('[data-chat-page]').dataset.widgetsSheet === 'open'`);
        await settle(`${w} ${t} sheet`); await sleep(250); await settle(`${w} ${t} sheet`);
        const sr = sheetOpen ? await lineRead() : null;
        check(`${w}px ${t}: in the sheet, one hairline between each two shown groups, as wide as the cards`,
          !!sr && sr.v.count && sr.v.lines === 3 && sr.v.centred && sr.v.wide && sr.v.colour && sr.v.pointer, sr ? sr.detail : JSON.stringify({ chipAt, sheetOpen }));
        await shot(`${LABEL}-${t}-${w}-sheet.png`);
        for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 });
        const sheetShut = await until(`!document.querySelector('[data-chat-page]').dataset.widgetsSheet`);
        await settle(`${w} ${t} sheet closed`);
        check(`${w}px ${t}: Escape closes the sheet`, sheetOpen && sheetShut, JSON.stringify({ sheetOpen, sheetShut }));
        const back = await pressToggle() && await until(`document.querySelector('[data-chat-page]').dataset.widgets === 'column'`);
        await settle(`${w} ${t} column`);
        const w2 = await ev(WIDGETS);
        check(`${w}px ${t}: a second press brings the column back`, !!back && w2.mode === 'column' && near(w2.take, 320, 0.5) && !w2.chip, JSON.stringify(w2));
        // The light pass: the same cards, the same rules, drawn in light (the hairline is --line-2 in both).
        await ev(`document.documentElement.setAttribute('data-theme','light'); 1`);
        await settle(`${w} ${t} light`); await sleep(250); await settle(`${w} ${t} light`);
        await stackChecks(w, 'light');
        await shot(`${LABEL}-${t}-${w}-light.png`);
        if (w === 1440) await galleryChecks(w, 'light');
        await ev(`document.documentElement.setAttribute('data-theme','dark'); 1`);
      }
      if (t === 'cards') {
        // Scroll up the way a reader does (a wheel over the transcript), so the panel unpins and shows the pill.
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(m.col.cx), y: 300, deltaX: 0, deltaY: -4000 });
        await settle('scrolled'); await sleep(250); await settle('scrolled');
        const s = await ev(MEASURE);
        const j = s.jump;
        check(`${w}px ${t}: Jump to latest sits in the band above the dock, on the column's centre`,
          !!j && j.b <= s.dock.t + 1 && j.t >= s.dock.t - s.fade - 1 && near(j.cx, s.col.cx, 0.5), JSON.stringify({ j, dock: s.dock.t, fade: s.fade, col: s.col.cx }));
        await shot(`${LABEL}-${t}-${w}-scrolled.png`);
        // The run's line itself, in view.
        await ev(`document.querySelector('.rpc-run-line').scrollIntoView({ block: 'start' }); 1`);
        await settle('card'); await sleep(250);
        await shot(`${LABEL}-${t}-${w}-card.png`);
      }
      if (t === 'long' || t === 'cards') {
        // A wheel first, the way a reader unpins the panel: a bare scrollTop write is pulled back to the bottom.
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Math.round(m.col.cx), y: 300, deltaX: 0, deltaY: -4000 });
        await settle(`${w} ${t} unpin`); await sleep(250);
        await ev(`document.querySelector('[data-chat-page] .ask-transcript').scrollTop = 0; 1`);
        await pointer(1, 1, `${w} ${t} thumb`);
        const top = await ev(MEASURE);
        // On a tree without the token (the "before" pass) the strips follow the gutter that is there.
        const gw = top.token || top.gutter, mid = top.box.r - gw / 2;
        const down = await thumbSpan({ x: Math.floor(mid), y: top.box.t, w: 1, h: top.clientH });
        const read = JSON.stringify({ run: down.run, natural: top.natural, scrollHeight: top.scrollH, scrollTop: top.scrollTop });
        check(`${w}px ${t}: the thumb is read with the transcript at its top`, top.scrollTop === 0, read);
        if (t === 'cards') check(`${w}px ${t}: above the minimum the thumb stays proportional`, top.natural <= 48 || near(down.run, top.natural, 2), read);
        else {
          check(`${w}px ${t}: the transcript thumb is at least --chat-thumb-min (48px) long`, top.natural < 48 && down.run >= 47, read);
          const across = { x: top.box.r - gw, y: Math.floor(top.box.t + down.run / 2), w: gw, h: 1 };
          const rest = await thumbSpan(across);
          check(`${w}px ${t}: the resting thumb is inset (narrower than its gutter)`, rest.run >= 4 && rest.run <= 8, JSON.stringify({ rest, gutter: top.gutter }));
          await pointer(mid, top.box.t + down.run / 2, `${w} ${t} hover`);
          const hover = await thumbSpan(across);
          const hovered = await ev(MEASURE);
          check(`${w}px ${t}: the hovered thumb fills out, the gutter does not move`, hover.run >= rest.run + 3 && hovered.gutter === top.gutter,
            JSON.stringify({ rest: rest.run, hover: hover.run, gutter: [top.gutter, hovered.gutter] }));
          await shot(`${LABEL}-${t}-${w}-thumb.png`);
        }
      }
    }
  }
  // ---- the Chat home stack (the optical centre): the heading's top is 22% of the home's own height (48px at least),
  // the stack starts at the top, the heading, composer and tab strip stay put across the feature tabs, with a stable
  // gutter under classic scrollbars, and the home adds no stacking context and no containing block. #design (the home
  // with Your designs open) keeps the rule; the composer's downward menu fits under it at its cap; the side column never shows the stack.
  // 600 wide puts the feature block (538px with classic bars) under its 600px container rule: 2 cards per row, so Build
  // has 3 rows and Review 2. At 700 wide it is still 638px and keeps 5 per row. 390 is a phone.
  // The feature row (D10): wide, a tab with fewer than five cards shows them in the middle (equal free space left and
  // right) and the Design tab's five fill the row; the foot's button (More actions, or Your designs on Design) sits on
  // the block's centre on every tab. Your designs stays closed here (the stored open state is cleared first).
  const HOME_SIZES = [[1440, 900], [1440, 1970], [600, 900], [600, 1970], [390, 900], [1440, 900, 'light']];
  const HOME_SCOPE = '.chat-page > .chat-convo > .chat-home';
  // Classic 15px bars on the home (Chrome ignores ::-webkit-scrollbar while scrollbar-color applies, and style.css sets
  // it on html, which inherits), then the scroller is rebuilt once so the bar takes.
  const HOME_CLASSIC = (scopeSel) => `(() => { const s = document.createElement('style');
    s.textContent = '.chat-home{scrollbar-color:auto!important;scrollbar-width:auto!important}.chat-home::-webkit-scrollbar{width:15px}';
    document.head.appendChild(s);
    const h = document.querySelector(${JSON.stringify(scopeSel)}); if (h) { h.style.display = 'none'; void h.offsetWidth; h.style.display = ''; }
    return 1; })()`;
  const HOME_MEASURE = (scopeSel) => `(() => {
    const home = document.querySelector(${JSON.stringify(scopeSel)});
    if (!home) return null;
    const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { t: r.top, b: r.bottom, l: r.left, w: r.width }; };
    const cs = getComputedStyle(home), hb = home.getBoundingClientRect();
    const panel = home.querySelector('.chat-feat-panel');
    return {
      home: { t: hb.top, b: hb.bottom, h: home.clientHeight, contentH: home.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) },
      top: document.querySelector('.topnav').getBoundingClientRect().bottom,
      title: R(home.querySelector('.chat-home-title')),
      composer: R(home.querySelector('.ask-composer-box')),
      tabs: R(home.querySelector('.chat-feat-tabs')),
      perRow: panel ? (() => { const tops = [...panel.children].filter((c) => c.getClientRects().length).map((c) => c.getBoundingClientRect().top);
        return tops.filter((t) => Math.abs(t - tops[0]) <= 1).length; })() : null,   // cards on the first row (the panel is a wrapping flex row)
      gutter: cs.scrollbarGutter, justify: cs.justifyContent, inner: innerHeight, overflow: home.scrollHeight > home.clientHeight,
    };
  })()`;
  // The feature block's boxes: the block, its shown cards, the foot's shown button (More actions or Your designs), the
  // designs list's tiles and its search field.
  const FEAT_MEASURE = (scopeSel) => `(() => {
    const feat = document.querySelector(${JSON.stringify(`${scopeSel} .chat-feat`)});
    if (!feat) return null;
    const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, cx: r.left + r.width / 2 }; };
    const shown = (sel) => [...feat.querySelectorAll(sel)].filter((e) => e.getClientRects().length && e.getBoundingClientRect().width > 0).map(R);
    const foot = feat.querySelector('.chat-feat-foot:not([hidden]) > .chat-feat-designs-btn:not([hidden])');
    const more = feat.querySelector('.chat-feat-more:not([hidden])'), tl = feat.querySelector('.chat-feat-tabs');
    const region = feat.querySelector('.chat-feat-designs');
    return { block: R(feat), narrow: feat.clientWidth <= 600, cards: shown('.chat-feat-panel > .chat-feat-card'),
      foot: R(foot), footKind: foot ? foot.className : null, footHidden: feat.querySelector('.chat-feat-foot')?.hidden ?? null,
      head: R(feat.querySelector('.chat-feat-head')), more: R(more), tablist: R(tl), tablistScroll: tl ? tl.scrollWidth : 0, panel: R(feat.querySelector('.chat-feat-panel')),
      btn: R(feat.querySelector('.chat-feat-designs-btn:not([hidden])')),
      expanded: feat.querySelector('.chat-feat-designs-btn')?.getAttribute('aria-expanded') ?? null,
      region: !!region && !region.hidden, tiles: shown('.chat-feat-designs a.dz-tile'),
      find: R([...feat.querySelectorAll('.chat-feat-find .dz-find')].find((e) => !e.hidden && e.getBoundingClientRect().width > 0)) };
  })()`;
  // The boxes of one row: those on the first box's line (tops within 1px).
  const firstRow = (boxes) => boxes.filter((b) => boxes.length && near(b.t, boxes[0].t, 1));
  const r1 = (x) => Math.round(x * 10) / 10;
  // The two band checks: the heading's top against the home's own height, and against the content area under the top bar.
  const bandChecks = (tag, m) => {
    const want = Math.max(48, 0.22 * m.home.contentH), got = m.title.t - m.home.t;
    check(`${tag}: the heading's top is 22% of the home (the optical centre)`, near(got, want, 1),
      `heading ${r1(got)}px into the home, expected ${r1(want)}px (max(48, 0.22 x ${r1(m.home.contentH)})); ${r1(100 * got / m.home.h)}% of the home's ${m.home.h}px`);
    const ratio = (m.title.t - m.top) / (m.inner - m.top);
    check(`${tag}: the heading's top is 22–28% of the content area`, ratio >= 0.22 && ratio <= 0.28,
      `${r1(100 * ratio)}% (heading at ${r1(m.title.t)}, top bar ends at ${r1(m.top)}, window ${m.inner}px tall)`);
  };
  const homeLoad = async (hash, ready, scopeSel) => {
    n += 1;
    await send('Page.navigate', { url: `${base}/?r=${n}#${hash}` });
    await until(`document.readyState === 'complete' && !!document.querySelector('[data-chat-page]')`);
    await ev(`document.documentElement.setAttribute('data-theme','dark'); 1`);
    const shown = await until(`!!document.querySelector(${JSON.stringify(ready)})`);
    if (shown) { await ev(HOME_CLASSIC(scopeSel)); await settle(hash); await sleep(400); await settle(hash); }
    return shown;
  };
  const READY_HOME = `${HOME_SCOPE} .chat-feat-tab[data-tab="build"]`;
  for (const [w, h, theme = 'dark'] of HOME_SIZES) {
    const tag = theme === 'dark' ? `home ${w}x${h}` : `home ${w}x${h} ${theme}`;
    const sfx = theme === 'dark' ? '' : `-${theme}`;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await ev(`localStorage.removeItem('worca-cc.chat.designsOpen'); 1`);   // Your designs closed: the stack is measured bare
    const shown = await homeLoad('chat/new', READY_HOME, HOME_SCOPE);
    if (shown && theme !== 'dark') await ev(`document.documentElement.setAttribute('data-theme',${JSON.stringify(theme)}); 1`);
    check(`${tag}: the home shows its heading, composer and tabs`, shown);
    if (!shown) { await shot(`${LABEL}-home-${w}x${h}${sfx}.png`); continue; }
    const tabClick = async (t) => {
      const ok = await ev(`(() => { const b = document.querySelector(${JSON.stringify(`${HOME_SCOPE} .chat-feat-tab[data-tab="${t}"]`)}); if (!b) return false; b.click(); return true; })()`);
      await settle(`${tag} ${t}`); await sleep(200); await settle(`${tag} ${t}`);
      return ok;
    };
    await tabClick('build');
    const m = await ev(HOME_MEASURE(HOME_SCOPE));
    bandChecks(`${tag}`, m);
    check(`${tag}: the stack starts at the top: no centring`, m.justify === 'normal' || m.justify === 'flex-start', `justify-content: ${m.justify}`);
    check(`${tag}: the home keeps a stable gutter on both edges`, m.gutter === 'stable both-edges', `scrollbar-gutter: ${m.gutter}`);
    await shot(`${LABEL}-home-${w}x${h}${sfx}.png`);
    const reads = [];
    const missing = [];
    const feats = [];
    for (const t of ['build', 'review', 'design', 'automate', 'build']) {
      if (!(await tabClick(t))) { missing.push(t); continue; }
      const x = await ev(HOME_MEASURE(HOME_SCOPE));
      reads.push({ tab: t, title: [r1(x.title.t), r1(x.title.l)], composer: [r1(x.composer.t), r1(x.composer.l)], tabs: x.tabs ? [r1(x.tabs.t), r1(x.tabs.l)] : null, overflow: x.overflow, raw: x });
      if (t === 'review' && reads.length === 2) await shot(`${LABEL}-home-${w}x${h}${sfx}-review.png`);
      const f = await ev(FEAT_MEASURE(HOME_SCOPE));
      if (f) feats.push({ tab: t, f });
      if (t === 'design' && f && !f.narrow) {
        const row = firstRow(f.cards);
        check(`${tag}: on Design five cards fill the row`,
          f.cards.length === 5 && row.length === 5 && near(row[0].l, f.block.l, 1) && near(row[4].r, f.block.r, 1),
          `${f.cards.length} cards, ${row.length} in the first row; ${row.length ? `${r1(row[0].l)}..${r1(row[row.length - 1].r)}` : '-'} in the block ${r1(f.block.l)}..${r1(f.block.r)}`);
      }
    }
    const byTab = (t) => feats.find((x) => x.tab === t)?.f;
    const rows = feats.slice(0, 4);
    check(`${tag}: ⋯ sits at the tab row's right end on Build, Review and Automate, hidden on Design`,
      !missing.length && ['build', 'review', 'automate'].every((t) => { const f = byTab(t);
        return !!f && !!f.more && !!f.head && near(f.more.r, f.block.r, 1) && near((f.more.t + f.more.b) / 2, (f.head.t + f.head.b) / 2, 1); }) && !!byTab('design') && !byTab('design').more,
      JSON.stringify(feats.map(({ tab, f }) => ({ tab, more: f.more && [r1(f.more.l), r1(f.more.r), r1(f.more.t)], head: f.head && [r1(f.head.t), r1(f.head.b)], block: [r1(f.block.l), r1(f.block.r)] }))));
    check(`${tag}: no foot row on Build, Review and Automate; Your designs on the block's centre on Design`,
      !missing.length && ['build', 'review', 'automate'].every((t) => byTab(t) && byTab(t).footHidden === true && !byTab(t).foot)
        && !!byTab('design') && !!byTab('design').foot && near(byTab('design').foot.cx, byTab('design').block.cx, 1),
      JSON.stringify(feats.map(({ tab, f }) => ({ tab, footHidden: f.footHidden, foot: f.foot && r1(f.foot.cx), block: r1(f.block.cx) }))));
    if (feats.length && !feats[0].f.narrow) {
      check(`${tag}: wide: the first card starts at the block's left edge on every tab`,
        rows.length === 4 && rows.every(({ f }) => { const row = firstRow(f.cards); return row.length > 0 && near(row[0].l, f.block.l, 1); }),
        JSON.stringify(rows.map(({ tab, f }) => ({ tab, first: f.cards[0] && r1(f.cards[0].l), block: r1(f.block.l) }))));
      check(`${tag}: wide: the card row has the same height on every tab`,
        rows.length === 4 && rows.every(({ f }) => near(f.panel.b - f.panel.t, rows[0].f.panel.b - rows[0].f.panel.t, 0.5)),
        JSON.stringify(rows.map(({ tab, f }) => ({ tab, h: r1(f.panel.b - f.panel.t) }))));
      const bh = (x) => x.f.block.b - x.f.block.t;
      const design = rows.find((x) => x.tab === 'design');
      check(`${tag}: wide: Build, Review and Automate give the block the same height; Design is taller by its foot only`,
        rows.length === 4 && ['review', 'automate'].every((t) => near(bh(rows.find((x) => x.tab === t)), bh(rows[0]), 0.5))
          && !!design && !!design.f.foot && near(bh(design) - (design.f.foot.b - design.f.foot.t) - 14, bh(rows[0]), 1),
        JSON.stringify(rows.map((x) => ({ tab: x.tab, h: r1(bh(x)) }))));
    }
    if (feats.length && feats[0].f.narrow) {
      const mv = await ev(`(() => { const t = document.querySelector(${JSON.stringify(`${HOME_SCOPE} .chat-feat-tabs`)}); t.scrollLeft = t.scrollWidth;
        const m = document.querySelector(${JSON.stringify(`${HOME_SCOPE} .chat-feat-more`)}).getBoundingClientRect(); const tr = t.getBoundingClientRect();
        return { ml: m.left, mr: m.right, tr: tr.right }; })()`);
      const f0 = byTab('build');
      check(`${tag}: narrow: ⋯ stays at the right and covers no tab`,
        !!f0 && !!f0.more && f0.tablist.r <= f0.more.l + 0.5 && near(mv.ml, f0.more.l, 0.5) && near(mv.mr, f0.block.r, 1),
        JSON.stringify({ tablistR: f0 && f0.tablist && r1(f0.tablist.r), more: f0 && f0.more && [r1(f0.more.l), r1(f0.more.r)], scrolled: mv }));
    }
    const first = reads[0]?.raw;
    const same = (a, b) => !!a && !!b && near(a.t, b.t, 0.5) && near(a.l, b.l, 0.5);
    check(`${tag}: heading, composer and tabs stay put across the tabs`,
      !missing.length && reads.length === 5 && reads.every((x) => same(x.raw.title, first.title) && same(x.raw.composer, first.composer) && same(x.raw.tabs, first.tabs)),
      `${m.perRow} cards per row; missing tabs [${missing.join(',')}]; ` + JSON.stringify(reads.map(({ raw, ...x }) => x)));
    // Containing block: a fixed child of the home must be placed by the window, not by the home.
    const fixedAt = await ev(`(() => { const home = document.querySelector(${JSON.stringify(HOME_SCOPE)});
      const d = document.createElement('div'); d.style.cssText = 'position:fixed;top:0;left:0;width:4px;height:4px;';
      home.appendChild(d); const r = d.getBoundingClientRect(); d.remove(); return { l: r.left, t: r.top }; })()`);
    check(`${tag}: a fixed child of the home is placed by the window`, fixedAt.l === 0 && fixedAt.t === 0, JSON.stringify(fixedAt));
    // Stacking context: a z 45 node inside the home must reach above a z 44 node at body level (the guide ring and scrim).
    const zHit = await ev(`(() => { const home = document.querySelector(${JSON.stringify(HOME_SCOPE)});
      const c = home.querySelector('.ask-composer-box').getBoundingClientRect();
      const box = (z) => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:' + (c.left + 2) + 'px;top:' + (c.top + 2) + 'px;width:8px;height:8px;z-index:' + z + ';'; return d; };
      const inner = box(45), outer = box(44); home.appendChild(inner); document.body.appendChild(outer);
      const hit = document.elementFromPoint(c.left + 6, c.top + 6);
      const res = hit === inner ? 'inner' : hit === outer ? 'outer' : (hit ? hit.tagName + '.' + hit.className : 'none');
      inner.remove(); outer.remove(); return res; })()`);
    check(`${tag}: nothing on the home traps a z-index`, zHit === 'inner', `elementFromPoint hit ${zHit}`);
  }

  // Your designs on the Chat home: the Design tab's foot button opens the designs list under the cards. Wide (both
  // themes): five tiles a row with their left edges on the cards' left edges, the button's centre (and More actions'
  // on Build) on the block's centre, the search's right edge on the block's. At 390: two tiles a row, and the button
  // above a full-width search. The stored open state is cleared before and after, so no other check meets an open list.
  for (const [w, h, theme] of [[1440, 900, 'dark'], [1440, 900, 'light'], [390, 900, 'dark']]) {
    const tag = `home ${w}x${h} ${theme}, Your designs open`;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await ev(`localStorage.removeItem('worca-cc.chat.designsOpen'); 1`);
    const shown = await homeLoad('chat/new', READY_HOME, HOME_SCOPE);
    if (!shown) { check(`${tag}: the home shows`, false); continue; }
    await ev(`document.documentElement.setAttribute('data-theme',${JSON.stringify(theme)}); 1`);
    const press = async (sel) => {
      const ok = await ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b || b.hidden) return false; b.click(); return true; })()`);
      await settle(tag); await sleep(200); await settle(tag);
      return ok;
    };
    await press(`${HOME_SCOPE} .chat-feat-tab[data-tab="build"]`);
    const tab = await press(`${HOME_SCOPE} .chat-feat-tab[data-tab="design"]`);
    const opened = tab && await press(`${HOME_SCOPE} .chat-feat-designs-btn`);
    const listed = opened && await until(`document.querySelectorAll(${JSON.stringify(`${HOME_SCOPE} .chat-feat-designs a.dz-tile`)}).length >= 10`, 10000);
    if (listed) { await settle(tag); await sleep(300); await settle(tag); }
    const f = listed ? await ev(FEAT_MEASURE(HOME_SCOPE)) : null;
    check(`${tag}: the button opens the list under the cards: ten tiles and the search`,
      !!f && f.expanded === 'true' && f.region && f.tiles.length === 10 && !!f.find && f.tiles[0].t >= f.foot.b,
      f ? JSON.stringify({ expanded: f.expanded, region: f.region, tiles: f.tiles.length, find: !!f.find }) : `not listed (Design tab ${tab}, button ${opened})`);
    await shot(`${LABEL}-home-designs-${w}x${h}-${theme}.png`);
    if (f && !f.narrow) {
      const row = firstRow(f.tiles), cards = firstRow(f.cards);
      check(`${tag}: five tiles a row, their left edges on the cards' left edges`,
        row.length === 5 && cards.length === 5 && row.every((t, i) => near(t.l, cards[i].l, 1)),
        `tiles ${row.map((t) => r1(t.l)).join(',')}; cards ${cards.map((c) => r1(c.l)).join(',')}`);
      check(`${tag}: the button's centre is the block's`,
        !!f.btn && near(f.btn.cx, f.block.cx, 1),
        `button ${f.btn ? r1(f.btn.cx) : '-'}, block ${r1(f.block.cx)}`);
      check(`${tag}: the search's right edge is the block's`, !!f.find && near(f.find.r, f.block.r, 1),
        `search ${f.find ? `${r1(f.find.l)}..${r1(f.find.r)}` : '-'}, block ${r1(f.block.l)}..${r1(f.block.r)}`);
    } else if (f) {
      const row = firstRow(f.tiles);
      check(`${tag}: two tiles a row`, row.length === 2, `${row.length} tiles in the first row`);
      check(`${tag}: the button above a full-width search`,
        !!f.btn && !!f.find && f.btn.b <= f.find.t + 0.5 && near(f.find.l, f.block.l, 1) && near(f.find.r, f.block.r, 1) && near(f.btn.cx, f.block.cx, 1),
        `button ${f.btn ? JSON.stringify(f.btn) : '-'}, search ${f.find ? JSON.stringify(f.find) : '-'}, block ${r1(f.block.l)}..${r1(f.block.r)}`);
    }
    await ev(`localStorage.removeItem('worca-cc.chat.designsOpen'); 1`);
  }

  // #design has no page of its own: it is the Chat home (#chat) with the Design tab in front and Your designs open,
  // the heading still on the home's band. The stored open state is cleared before and after.
  for (const [w, h] of [[1440, 900], [1440, 1970]]) {
    const tag = `#design ${w}x${h}`;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await ev(`localStorage.removeItem('worca-cc.chat.designsOpen'); 1`);
    const shown = await homeLoad('design', `${HOME_SCOPE} .chat-feat-designs a.dz-tile`, HOME_SCOPE);
    const at = await ev(`({ hash: location.hash,
      tab: document.querySelector(${JSON.stringify(`${HOME_SCOPE} .chat-feat-tab[aria-selected="true"]`)})?.dataset.tab ?? null })`);
    const f = shown ? await ev(FEAT_MEASURE(HOME_SCOPE)) : null;
    check(`${tag}: the Chat home, the Design tab in front, Your designs open with ten tiles`,
      shown && at.hash === '#chat' && at.tab === 'design' && !!f && f.expanded === 'true' && f.region && f.tiles.length === 10,
      JSON.stringify({ shown, ...at, expanded: f && f.expanded, region: f && f.region, tiles: f ? f.tiles.length : 0 }));
    if (shown) bandChecks(tag, await ev(HOME_MEASURE(HOME_SCOPE)));
    await shot(`${LABEL}-design-${w}x${h}.png`);
    await ev(`localStorage.removeItem('worca-cc.chat.designsOpen'); 1`);
  }

  // The composer's menus open downward on home: at its cap, the scope menu still ends inside the window.
  for (const [w, h] of [[1440, 900], [1440, 700]]) {
    const tag = `home ${w}x${h}`;
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    const shown = await homeLoad('chat/new', READY_HOME, HOME_SCOPE);
    const opened = shown && await ev(`(() => { const b = document.querySelector('${HOME_SCOPE} .chat-hero-slot .ask-scope-btn'); if (!b) return false; b.click(); return true; })()`);
    const pop = opened && await until(`!!document.querySelector('${HOME_SCOPE} .chat-hero-slot .ask-pop.ask-pop-scope')`, 5000)
      ? await ev(`(() => { const p = document.querySelector('${HOME_SCOPE} .chat-hero-slot .ask-pop.ask-pop-scope'), r = p.getBoundingClientRect();
          const c = document.querySelector('${HOME_SCOPE} .ask-composer-box').getBoundingClientRect();
          return { t: r.top, h: r.height, cap: parseFloat(getComputedStyle(p).maxHeight), composerB: c.bottom, inner: innerHeight }; })()`)
      : null;
    check(`${tag}: the composer menu fits under the composer at its cap`, !!pop && pop.t >= pop.composerB && pop.t + pop.cap <= pop.inner,
      pop ? `menu top ${r1(pop.t)} (composer ends ${r1(pop.composerB)}), cap ${r1(pop.cap)}px, ends at ${r1(pop.t + pop.cap)} of ${pop.inner}` : `the scope menu did not open (home ${shown}, button ${opened})`);
    if (pop) await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }).then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }));
  }

  // A format armed on the home puts the design gear in the bar, between the model button and the mic (the composer's
  // add-on end slot), and its panel opens up, end-aligned to it. placeFlyout clamps every mode into the window, so only
  // the right edge tells a lost mode 'up-end'.
  {
    const tag = 'home 1440x900, a format armed';
    const GEAR = `${HOME_SCOPE} [data-chat-composer-end] .dz-set`;
    const TAB = `${HOME_SCOPE} .chat-feat-tab[data-tab="design"]:not([hidden])`;
    const CARD = `${HOME_SCOPE} .chat-feat-card[data-card="web"]`;
    const key = (k, code, vk) => send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk })
      .then(() => send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }));
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const shown = await homeLoad('chat/new', READY_HOME, HOME_SCOPE);
    const tab = shown && await until(`!!document.querySelector(${JSON.stringify(TAB)})`, 5000);
    if (tab) { await ev(`document.querySelector(${JSON.stringify(TAB)}).click(); 1`); await settle(tag); await sleep(200); await settle(tag); }
    const carded = tab && await until(`!!document.querySelector(${JSON.stringify(CARD)})`, 5000);
    if (carded) await ev(`document.querySelector(${JSON.stringify(CARD)}).click(); 1`);
    const armed = carded && await until(`!!document.querySelector(${JSON.stringify(`${GEAR} .dz-set-btn`)})`, 5000);
    if (armed) { await settle(tag); await sleep(300); await settle(tag); }
    const BOXES = `(() => { const R = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect();
        return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
      return { model: R(${JSON.stringify(`${HOME_SCOPE} [data-ask-model-btn]`)}), gear: R(${JSON.stringify(GEAR)}), mic: R(${JSON.stringify(`${HOME_SCOPE} [data-ask-mic]`)}),
        pop: R(${JSON.stringify(`${GEAR} .dz-set-pop:not([hidden])`)}), vw: innerWidth, vh: innerHeight }; })()`;
    const row = armed ? await ev(BOXES) : null;
    const inRow = (a, b) => !!a && !!b && a.t < b.b && a.b > b.t;
    check(`${tag}: the gear sits in the bar between the model button and the mic`,
      !!row && !!row.model && !!row.gear && !!row.mic && row.model.w > 0 && row.gear.w > 0 && row.mic.w > 0
        && row.model.r <= row.gear.l + 0.5 && row.gear.r <= row.mic.l + 0.5 && inRow(row.gear, row.model) && inRow(row.gear, row.mic),
      row ? JSON.stringify(row) : `no gear in the bar (home ${shown}, Design tab ${tab}, card ${carded})`);
    if (row && row.gear) {
      const at = await ev(`(() => { const b = document.querySelector(${JSON.stringify(`${GEAR} .dz-set-btn`)}); if (!b) return null;
        const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (at) {
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: at.x, y: at.y, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: at.x, y: at.y, button: 'left', clickCount: 1 });
      }
      const open = !!at && await until(`!!document.querySelector(${JSON.stringify(`${GEAR} .dz-set-pop:not([hidden])`)})`, 5000);
      if (open) { await settle(tag); await sleep(400); await settle(tag); }   // onOpen reloads Pictures and places the panel again
      const p = open ? await ev(BOXES) : null;
      check(`${tag}: the gear's panel opens up, its right edge on the gear's`,
        !!p && !!p.pop && !!p.gear && near(p.pop.r, p.gear.r, 1) && p.pop.b <= p.gear.t + 0.5,
        p && p.pop ? `panel ${JSON.stringify(p.pop)}, gear ${JSON.stringify(p.gear)}` : 'the panel did not open');
      check(`${tag}: the gear's panel lies inside the window`,
        !!p && !!p.pop && p.pop.l >= -0.5 && p.pop.t >= -0.5 && p.pop.r <= p.vw + 0.5 && p.pop.b <= p.vh + 0.5,
        p && p.pop ? `panel ${JSON.stringify(p.pop)} in ${p.vw}x${p.vh}` : 'the panel did not open');
      await shot(`${LABEL}-home-gear.png`);
      if (open) { await key('Escape', 'Escape', 27); await settle(tag); }
      const closed = await ev(`!document.querySelector(${JSON.stringify(`${GEAR} .dz-set-pop:not([hidden])`)})`);
      await ev(`(() => { const x = document.querySelector(${JSON.stringify(`${HOME_SCOPE} .chat-design-format .chat-intent-x`)}); if (x) x.click(); return 1; })()`);
      await settle(tag);
      const gone = await ev(`(() => { const s = document.querySelector(${JSON.stringify(`${HOME_SCOPE} [data-chat-composer-end]`)});
        return !!s && s.hidden && !s.childElementCount && !document.querySelector(${JSON.stringify(`${HOME_SCOPE} .dz-set`)}); })()`);
      check(`${tag}: Escape closes the panel and clearing the format takes the gear out of the bar`, closed && gone, JSON.stringify({ closed, gone }));
    }
  }

  // The side column (360 and 440 px) keeps its own empty state: the home stack never shows there.
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const sw of [360, 440]) {
    const tag = `side column ${sw}`;
    // The threads above left a chat in worca-cc.ask.thread: the column would reopen it as a thread.
    await ev(`localStorage.removeItem('worca-cc.ask.thread'); localStorage.setItem('worca-cc.askSide.width', '${sw}'); localStorage.setItem('worca-cc.askSide.open', '0'); 1`);
    n += 1;
    await send('Page.navigate', { url: `${base}/?r=${n}#runs` });
    await until(`document.readyState === 'complete' && !!document.querySelector('#topnav-ask:not([hidden])')`);
    await ev(`document.documentElement.setAttribute('data-theme','dark'); document.getElementById('topnav-ask').click(); 1`);
    const docked = await until(`!!document.querySelector('.chat-page[data-host="dock"][data-view="home"]')`);
    await settle(tag); await sleep(400); await settle(tag);
    const s = await ev(`(() => { const page = document.querySelector('.chat-page[data-host="dock"]');
      if (!page) return null;
      const homes = [...page.querySelectorAll('.chat-home')].map((e) => getComputedStyle(e).display);
      const empty = page.querySelector('.ask-side-empty'), es = empty ? getComputedStyle(empty) : null;
      return { view: page.dataset.view, homes, empty: es ? es.display : null, padTop: es ? es.paddingTop : null, w: page.getBoundingClientRect().width }; })()`);
    check(`${tag}: the home stack never shows`, docked && !!s && s.view === 'home' && s.homes.length > 0 && s.homes.every((d) => d === 'none'), JSON.stringify(s));
    check(`${tag}: its empty state keeps its 28px top`, !!s && s.empty && s.empty !== 'none' && s.padTop === '28px', JSON.stringify(s));
    await shot(`${LABEL}-side-${sw}.png`);
    await ev(`localStorage.setItem('worca-cc.askSide.open', '0'); 1`);
  }
  console.log(failures.length ? `${failures.length} failed` : 'all ok');
  console.log(`shots: ${SHOTS}`);
  await shutdown(failures.length && !REPORT_ONLY ? 1 : 0);
} catch (e) {
  console.error(e);
  await shutdown(1);
}
