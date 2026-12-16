// test/ui-run-overview-page.test.mjs — run page restyle, runs 06 to 08 (plan 2): the Overview's cards on both run
// screens. `.rd-sheet.rov` holds Progress (`.rov-lead`: the headline, the numerals, plan 1's line in `.rov-line`, the old
// bar for a stepless line and the row that needs you), the pair (Now or Result beside Where the work is), the Details
// strip and the nav (the blocks the canvas does not draw, the live graph last). One app for the whole file (the line
// cache lives as long): every case has its own run and pipeline ids.
// jsdom has no layout: cases read the tree, classes, attributes and text; the stylesheet rows read the assembled sheet.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { runPageOn, helloRun } from './helpers/run-page-boot.mjs';
import { detailOn, historyFetch, ok, KEY, ROW, DETAIL, retainedRow } from './helpers/history-detail-boot.mjs';
import { at, moment, pipeline } from './helpers/run-line-fixtures.mjs';
import { readStyleCss } from '../src/core/read-style-css.mjs';
import { cssRules } from './helpers/css-rules.mjs';
import { applyFlags } from '../ui/public/flags.mjs';

const app = useSharedApp({ before, beforeEach, after }, { fetchHandler: historyFetch() });
const openRunPage = runPageOn(app);
const openSavedPage = detailOn(app).detail;

// Registered after the helper's before(): every case ends with no page error.
const errors = [];
before(() => { app.window.addEventListener('error', (e) => { errors.push(e.message); }); });
const noErrors = () => assert.deepEqual(errors.splice(0), []);

const NARROW = '@container rd (max-width: 759.98px)';
const liveScreen = () => app.document.querySelector('#run-detail');
const savedScreen = () => app.document.querySelector('#hist-detail');
const classesOf = (el) => [...el.children].map((c) => c.className);
/** The rules of the assembled stylesheet whose selector is exactly `sel`, in `media` ('' for none). */
const rulesOf = (sel, media = '') => cssRules(readStyleCss()).filter((r) => r.sel === sel && r.media === media);

/** A live screen: no History row (a finished run would hand off to the saved screen), `runData` the saved states,
 *  `arms` the test's own answers first. */
async function openLive({ runData = {}, arms = null } = {}) {
  return openRunPage({
    fetchHandler: (url, opts) => {
      const mine = arms ? arms(url, opts) : null;
      if (mine) return mine;
      if (url.endsWith('/api/history')) return ok({ pipelines: [], ghAvailable: false });
      const m = /^\/api\/runs\/([^/?]+)\?/.exec(url);
      if (m && runData[m[1]]) return ok(runData[m[1]]);
      return null;
    },
  });
}

/** The live screen of a fresh run that got `state` as its frame. `run`: more hello fields; `level`: the UI level. */
async function live(state, { run = {}, runData = {}, arms = null, level = null } = {}) {
  const pid = app.uid('p');
  const runId = app.uid('r');
  const ctx = await openLive({ runData: typeof runData === 'function' ? runData(pid) : runData, arms });
  if (level) app.document.documentElement.dataset.level = level;
  helloRun(ctx, { runId, pipelineId: pid, ...run });
  if (state) ctx.dispatch({ type: 'state', runId, id: pid, ...state });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  return { ctx, runId, pid, screen: liveScreen() };
}

/** The saved screen of a fresh pipeline whose detail state is `state` (over DETAIL's). `row`: more History row fields;
 *  `arms`: the test's own answers first; `gh`: History says gh is there (the PR cases); `level`: the UI level; `flags`:
 *  flags to turn on for this page (after the app's reset). */
async function saved(state, row = {}, { detail: more = {}, arms = null, gh = false, level = null, flags = null } = {}) {
  const pid = app.uid('p');
  const url = `/api/history/${KEY}/${pid}`;
  const detail = { ...DETAIL, ...more, state: { ...DETAIL.state, id: pid, ...state } };
  const rec = { ...ROW, id: pid, status: state.status, ...row };
  // A copy per answer: the app writes into a History row's pr (patchHistoryPr).
  const rows = (box) => box.rows.map((x) => ({ ...x, ...(x.pr ? { pr: { ...x.pr } } : {}) }));
  const ctx = await openSavedPage({ rows: [rec], detail, arms: (u, o, box) => (arms && arms(u, o, box))
    || (gh && u.endsWith('/api/history') ? ok({ pipelines: rows(box), ghAvailable: true }) : null)
    || (u.split('?')[0].endsWith(url) ? ok(detail) : null) });
  if (level) app.document.documentElement.dataset.level = level;
  if (flags) applyFlags(flags, app.document);
  app.go(`history/${KEY}/${pid}/details/overview`);
  await app.settle(10);
  return { ctx, pid, rec, detail, screen: savedScreen() };
}

/** An Auto run still choosing its workflow: a v2 manifest whose line has no steps (R1 keeps the old bar). */
const CHOOSING = { version: 2, graph: { nodes: [], wires: [] }, auto: { status: 'deciding' },
  steps: [{ kind: 'preflight', nodes: [{ id: 'preflight', label: 'Preflight' }] }, { kind: 'done', nodes: [{ id: 'done', label: 'Done' }] }] };

// ── T8: the template and the bar's host ─────────────────────────────────────────────────────────────────────────────

test('live, page: the Progress card leads the Overview and holds the line', async () => {
  // Plan 1's old slot is gone: neither template holds an `rl-` host of its own (the line's parts are painted).
  const RL = '[class^="rl-"], [class*=" rl-"], .rl';
  for (const id of ['run-detail-tpl', 'hist-detail-tpl']) {
    assert.equal(app.document.getElementById(id).content.querySelector(RL), null, `#${id}: no line host but .rov-line`);
  }
  const { ctx, runId, pid, screen } = await live(moment(3));
  const sheet = screen.querySelector('.rd-glance > .rd-sheet.rov');
  assert.ok(sheet, 'the card is .rd-sheet.rov');
  assert.deepEqual(classesOf(sheet), ['rov-card rov-lead', 'rov-pair', 'rd-kv rov-strip', 'rd-sheet-nav'],
    'Progress, the pair, the Details strip, then the undrawn blocks and the graph (C1)');
  const lead = sheet.querySelector(':scope > .rov-lead');
  assert.equal(lead.tagName, 'SECTION');
  assert.equal(lead.getAttribute('aria-label'), 'Progress');
  assert.deepEqual(classesOf(lead), ['rov-head', 'rov-line', 'run-prog rov-oldbar', 'rov-need']);
  assert.equal(lead.querySelector(':scope > .rov-need').hidden, true, 'no row needs you');
  const host = lead.querySelector(':scope > .rov-line');
  assert.equal(host.hidden, false, 'a line with steps shows');
  assert.ok(host.querySelector(':scope > .rl'), 'plan 1\'s line is painted into .rov-line');
  assert.equal(screen.querySelectorAll('.rl').length, 1, 'one line on the screen');
  assert.ok([...screen.querySelectorAll(RL)].every((el) => el.closest('.rov-lead > .rov-line > .rl')), 'every line part is in it');
  const nav = sheet.querySelector(':scope > .rd-sheet-nav');
  const side = nav.querySelector(':scope > .hd-ov');
  assert.ok(side, 'the Overview\'s short facts are in the nav');
  assert.equal(nav.lastElementChild, side, 'the short facts end the nav (run page restyle 12: no graphic in it)');
  const glance = screen.querySelector('.rd-glance');
  assert.ok(glance.lastElementChild.matches('section.rov-card.rwf'), 'the Live workflow card is the glance\'s last card');

  // A tab rebuild (the run turns out to work on a folder) adopts the card again: the graph stays last.
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3), workMode: 'folder', branch: { workMode: 'folder', copyDir: '/tmp/worca/runs/x/repos/tax' } });
  await ctx.settle(8);
  const side2 = nav.querySelector(':scope > .hd-ov');
  assert.ok(side2 && side2 !== side, 'the Overview was rebuilt');
  assert.equal(nav.querySelectorAll(':scope > .hd-ov').length, 1);
  assert.equal(nav.lastElementChild, side2, 'after a rebuild the short facts still end the nav');
  assert.ok(glance.lastElementChild.matches('.rwf'), 'and the Live workflow card is still the glance\'s last card');

  // A line with no steps (R1): the old bar keeps the progress, the card's host stays hidden.
  const legacy = await live({ status: 'running', stepper: CHOOSING, steps: [], active: [] });
  const lHost = legacy.screen.querySelector('.rd-sheet.rov > .rov-lead > .rov-line');
  assert.equal(lHost.hidden, true, 'a legacy line keeps the host hidden');
  assert.equal(lHost.querySelector('.rl'), null);

  // The saved page: the same card; its short facts are appended last (it has no live graph).
  const old = await saved(moment(7));
  const sSheet = old.screen.querySelector('.hd-glance > .rd-sheet.rov');
  assert.deepEqual(classesOf(sSheet), ['rov-card rov-lead', 'rov-pair', 'rd-kv rov-strip', 'rd-sheet-nav']);
  assert.ok(sSheet.querySelector(':scope > .rov-lead > .rov-line:not([hidden]) > .rl'), 'the saved line in .rov-line');
  assert.equal(old.screen.querySelectorAll('.rl').length, 1);
  const sNav = sSheet.querySelector(':scope > .rd-sheet-nav');
  assert.ok(sNav, 'the saved nav is the sheet\'s last child');
  assert.ok(old.screen.querySelector('.hd-glance').lastElementChild.matches('section.rov-card.rwf'), 'the saved glance ends with the card too');
  assert.ok(sNav.lastElementChild.matches('.hd-ov'), 'the saved page appends its short facts last');

  // 14px between the head row and the line on a narrow card (18px wide).
  assert.ok(rulesOf('.rov-line', NARROW).some((r) => /(^|;)\s*margin-top:14px\s*(;|$)/.test(r.body)), 'the narrow 14px');
  const has = (rules, decl) => rules.some((r) => new RegExp(`(^|;)\\s*${decl}\\s*(;|$)`).test(r.body));
  // The nav hides only when it holds nothing: the short facts (.hd-ov) keep it shown (I16). The live .hd-ov keeps its
  // hidden .rd-run-agents, so it counts only with a shown child. The Now list, the Local copy (C1) and the live graphic
  // (run page restyle 12) left it.
  const navHide = cssRules(readStyleCss()).filter((r) => r.media === '' && r.sel.startsWith('.rd-sheet-nav:not(:has('));
  assert.equal(navHide.length, 1, 'one rule hides an empty nav');
  assert.ok(has(navHide, 'display:none'));
  assert.ok(navHide[0].sel.includes('> .hd-ov > :not([hidden])'), 'a nav with a shown short fact shows');
  assert.equal(navHide[0].sel.split(', >').length, 1, `the nav rule keeps exactly its one clause: ${navHide[0].sel}`);
  assert.doesNotMatch(navHide[0].sel, /rd-nowlist|rd-result|rd-live/);
  noErrors();
});

test('stylesheet: every selector balances its parentheses and none nests :has() inside :has() (browsers drop the whole rule)', () => {
  /** True when every `)` closes an open `(` and none is left open. */
  const balanced = (sel) => {
    let depth = 0;
    for (const ch of sel) {
      if (ch === '(') depth++;
      else if (ch === ')' && --depth < 0) return false;
    }
    return depth === 0;
  };
  assert.equal(balanced('.a:not(:has(> .b > :not([hidden])))'), true, 'a closed selector balances');
  assert.equal(balanced('.a:not(:has(> .b > :not([hidden]))))'), false, 'the check sees one ")" too many');
  assert.equal(balanced('.a:not(:has(> .b'), false, 'and one left open');
  assert.deepEqual(cssRules(readStyleCss()).filter((r) => !balanced(r.sel) || !balanced(r.media)).map((r) => r.sel), []);
  /** True when a `:has(` argument holds another `:has(`. */
  const nested = (sel) => {
    for (let i = sel.indexOf(':has('); i >= 0; i = sel.indexOf(':has(', i + 1)) {
      let depth = 0;
      let j = i + 4;
      for (; j < sel.length; j++) {
        if (sel[j] === '(') depth++;
        else if (sel[j] === ')' && --depth === 0) break;
      }
      if (sel.slice(i + 5, j).includes(':has(')) return true;
    }
    return false;
  };
  assert.equal(nested('.a:not(:has(> .b:has(> .c)))'), true, 'the check sees a nested :has()');
  assert.equal(nested('.a:not(:has(> .b > .c, > .d:not([hidden]))):has(.e)'), false, 'two flat :has() are fine');
  assert.deepEqual(cssRules(readStyleCss()).filter((r) => nested(r.sel)).map((r) => r.sel), []);
});

test('stylesheet: the nav hide rules apply — a nav with nothing shown matches them, one with a shown block does not', () => {
  // The rules' own text, matched on a built tree (jsdom throws on a selector a browser would drop).
  const sels = (prefix) => cssRules(readStyleCss()).filter((r) => r.media === '' && r.sel.startsWith(prefix));
  const navHide = sels('.rd-sheet-nav:not(:has(');
  const simpleHide = sels(':root[data-level="simple"] .rov > .rd-sheet-nav:not(:has(');
  assert.equal(navHide.length, 1);
  assert.equal(simpleHide.length, 1);
  // Its own document: the Simple rule reads :root, and the shared app's level stays as it is.
  const doc = app.document.implementation.createHTMLDocument('');
  const el = (tag, cls, parent) => { const n = doc.createElement(tag); if (cls) n.className = cls; parent.append(n); return n; };
  const sheet = el('div', 'rd-sheet rov', doc.body);
  const nav = el('div', 'rd-sheet-nav', sheet);
  const ov = el('div', 'hd-ov', nav);
  const agents = el('div', 'rd-run-agents', ov);
  const hides = (rule) => nav.matches(rule[0].sel);

  assert.equal(hides(navHide), false, 'a shown block keeps it');
  agents.hidden = true;
  assert.equal(hides(navHide), true, 'a nav whose blocks are all hidden hides');
  const facts = el('div', 'rd-ov-state', ov);
  assert.equal(hides(navHide), false, 'a shown short fact keeps it');

  doc.documentElement.dataset.level = 'simple';
  facts.dataset.minLevel = 'advanced';
  assert.equal(hides(simpleHide), true, 'at Simple a nav holding only a level-hidden block hides');
  delete facts.dataset.minLevel;
  assert.equal(hides(simpleHide), false, 'a block shown at Simple keeps it');
  facts.remove();
  assert.equal(hides(simpleHide), true, 'at Simple a nav with nothing shown hides too');
  doc.documentElement.dataset.level = 'advanced';
  facts.dataset.minLevel = 'advanced';
  ov.append(facts);
  assert.equal(hides(simpleHide), false, 'the Simple rule is for Simple only');
});

// ── T9: the live screen ─────────────────────────────────────────────────────────────────────────────────────────────
/** [id, label, value, href] of every Progress numeral. A value is the `data-text` of its dd, or of its link (Changes). */
const numsOf = (screen) => [...screen.querySelectorAll('.rd-sheet.rov > .rov-lead > .rov-head > .rov-nums > .rov-num')].map((n) => {
  const dd = n.querySelector(':scope > dd.rov-num-v');
  const link = dd.querySelector(':scope > a.rov-num-link');
  return [n.dataset.num, n.querySelector(':scope > dt').textContent, (link || dd).dataset.text, link ? link.getAttribute('href') : null];
});
const headlineOf = (screen) => [screen.querySelector('.rov-lead .rov-headline').textContent, screen.querySelector('.rov-lead .rov-sub')];
const stateLineOf = (screen) => screen.querySelector('.rd-header > .run-state-line');

test('live, page: Time and Cost are numerals and no .rd-stats is left', async () => {
  const realNow = Date.now;
  const t0 = realNow();
  Date.now = () => t0;
  try {
    const { ctx, runId, screen } = await live({ ...moment(3), totalCostUsd: 1.5, elapsedMs: 83_000, elapsedSince: t0,
      runEngine: 'claude', runEngines: ['claude', 'cursor'] }, { run: { tags: ['team:core'] } });
    assert.equal(screen.querySelector('.rd-stats'), null, 'no tiles on the run page');
    assert.equal(screen.querySelector('.rd-facts'), null, 'no tile row');
    // The headline is the line's: a running step with tasks says its stage's verb, then the task.
    const [title, sub] = headlineOf(screen);
    assert.equal(title, 'Building');
    assert.equal(sub.hidden, false);
    assert.equal(sub.textContent, 'task 3 of 8');
    const lead = screen.querySelector('.rov-lead');
    assert.equal(lead.dataset.tone, 'running');
    assert.equal(lead.dataset.state, 'working');
    // Time and Cost; the cost note joins the Cost label; no Changes while the run works.
    assert.deepEqual(numsOf(screen), [['time', 'Time', '1m 23s', null], ['cost', 'Cost · cost partly unknown', '$1.50', null]]);
    // The one ticker moves the Time numeral, as number and unit spans.
    const time = () => screen.querySelector('.rov-lead .rov-num[data-num="time"] > dd.rov-num-v');
    assert.ok(time().classList.contains('rov-time'), 'the ticker\'s target');
    Date.now = () => t0 + 1000;
    ctx.window.__np.timerTick();
    assert.equal(time().dataset.text, '1m 24s', 'the tick moved it');
    assert.ok(time().querySelector(':scope > .rov-num-n') && time().querySelector(':scope > .rov-num-u'), 'still number and unit spans');
    // The tags are the tag line's, not a strip cell.
    assert.equal(screen.querySelector('.rd-kv [data-fact="tags"], .rd-kv [data-fact="labels"]'), null);
    // A pause: the reason is the state line's; the card has no status block (D6).
    ctx.dispatch({ type: 'done', runId, status: 'paused', reason: 'cost_pipeline' });
    await ctx.settle(6);
    assert.match(stateLineOf(screen).textContent, /^Paused · .*cost limit/);
    assert.equal(screen.querySelector('.rd-sheet .run-status'), null, 'no status block on the run page');
  } finally { Date.now = realNow; }


  // A legacy line (R1): the headline is the page model's word, with no sub and no tone.
  const legacy = await live({ status: 'running', stepper: CHOOSING, steps: [], active: [] });
  const [lTitle, lSub] = headlineOf(legacy.screen);
  assert.equal(lTitle, legacy.screen.querySelector('.rd-header .run-state-word').textContent);
  assert.ok(lTitle && lTitle !== 'Choosing the workflow', `the model's word, never the stepless line's own: ${lTitle}`);
  assert.equal(lSub.hidden, true);
  assert.equal(legacy.screen.querySelector('.rov-lead').dataset.tone, undefined);

  // A waiting question: the state line is the way to it.
  const asking = await live(moment(3), { run: { pendingQuestion: { id: 'q1', kind: 'clarify', questions: [{ id: 'a', question: 'Which one?' }] } } });
  const sl = stateLineOf(asking.screen);
  assert.equal(sl.getAttribute('role'), 'button');
  assert.ok(sl.classList.contains('is-link'));
  assert.equal(asking.screen.querySelector('.rd-now-top'), null, 'no status block');
  const proto = asking.ctx.window.Element.prototype;
  const had = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  let jumps = 0;
  proto.scrollIntoView = function () { if (asking.screen.querySelector('.rd-questions')?.contains(this)) jumps += 1; };
  try {
    sl.dispatchEvent(new asking.ctx.window.Event('click', { bubbles: true }));
    assert.equal(jumps, 1, 'the state line jumps to the question');
  } finally { if (had) Object.defineProperty(proto, 'scrollIntoView', had); else delete proto.scrollIntoView; }

  // A run that finished its work adds Changes: git (never deleted files) to the Diff tab, Folder to the Changes tab.
  const summary = { filesNew: 1, filesChanged: 1, filesDeleted: 5, linesAdded: 12, linesRemoved: 3 };
  const doneState = (pid) => ({ state: { id: pid, status: 'done', steps: [], totalCostUsd: 2, elapsedMs: 83_000 }, results: { summary } });
  const git = await live(null, { run: { status: 'done', projectDir: '/tmp/p' }, runData: (pid) => ({ [pid]: doneState(pid) }) });
  // An ended run seen only through hello reads its saved facts (rdGlanceRun): the saved clock and cost.
  assert.deepEqual(numsOf(git.screen), [['time', 'Time', '1m 23s', null], ['cost', 'Cost', '$2.00', null],
    ['changes', 'Changes', '2 files', `#running/${git.runId}/details/diff`]]);
  const stopped = await live(null, { run: { status: 'stopped', projectDir: '/tmp/p' }, runData: (pid) => ({ [pid]: { ...doneState(pid), state: { ...doneState(pid).state, status: 'stopped' } } }) });
  assert.deepEqual(numsOf(stopped.screen).map(([id]) => id), ['time', 'cost'], 'a stopped run shows no Changes');
  const folderState = (pid) => ({ state: { id: pid, status: 'done', workMode: 'folder', branch: { workMode: 'folder' }, steps: [],
    changes: { state: 'pending', counts: { added: 9, modified: 4, deleted: 1 } } }, results: null });
  const folder = await live(null, { run: { status: 'done', workMode: 'folder', projectDir: '/tmp/tax' }, runData: (pid) => ({ [pid]: folderState(pid) }) });
  assert.deepEqual(numsOf(folder.screen).at(-1), ['changes', 'Changes', '14 files', `#running/${folder.runId}/details/changes`]);
  noErrors();
});

// ── T10: the saved screen ───────────────────────────────────────────────────────────────────────────────────────────
test('saved, finished: Time, Cost and Changes are numerals', async () => {
  const summary = { filesNew: 3, filesChanged: 2, filesDeleted: 4, linesAdded: 10, linesRemoved: 1 };
  const hash = (pid, tab) => `#history/${KEY}/${pid}/details/${tab}`;
  // A finished git run whose agents worked in parallel: the summed time (3m 20s) is not shown.
  const done = await saved({ status: 'done', totalActiveMs: 200_000, elapsedMs: 83_000, totalCostUsd: 2.5 }, {},
    { detail: { results: { summary } } });
  assert.equal(done.screen.querySelector('.rd-stats'), null, 'no tiles on the saved page');
  assert.equal(done.screen.querySelector('.rd-facts'), null, 'no tile row');
  assert.deepEqual(numsOf(done.screen), [['time', 'Time', '1m 23s', null], ['cost', 'Cost', '$2.50', null],
    ['changes', 'Changes', '5 files', hash(done.pid, 'diff')]]);
  const time = done.screen.querySelector('.rov-lead .rov-num[data-num="time"]');
  assert.equal(time.hasAttribute('title'), false, 'no agent time tooltip');
  assert.equal(time.querySelector('dd.rov-num-v').classList.contains('rov-time'), false, 'a saved run does not tick');
  // A stopped run did not finish its work: no Changes (the Diff tab's badge has the count).
  const stopped = await saved({ status: 'stopped', totalCostUsd: 1 }, {}, { detail: { results: { summary } } });
  assert.deepEqual(numsOf(stopped.screen).map(([id]) => id), ['time', 'cost']);
  // A Folder run: the copy's changes, the History row's first (hdChangesOf), to the Changes tab.
  const counts = (added, modified, deleted) => ({ state: 'pending', counts: { added, modified, deleted } });
  const folder = await saved({ status: 'done', workMode: 'folder', branch: { workMode: 'folder' }, changes: counts(9, 4, 1) },
    { workMode: 'folder', changes: counts(2, 1, 0) });
  assert.deepEqual(numsOf(folder.screen).at(-1), ['changes', 'Changes', '3 files', hash(folder.pid, 'changes')]);

  // The tag line survives a repaint (a History broadcast): one button, the chips kept.
  const tagged = await saved({ status: 'done', tags: ['team:web'] });
  const line = () => tagged.screen.querySelector('.tag-line');
  assert.deepEqual([...line().querySelectorAll('.tag-kv')].map((c) => c.title), ['team:web']);
  tagged.ctx.box.rows = [{ ...tagged.rec, title: 'Renamed' }];
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  assert.equal(line().querySelectorAll('.tag-line-btn').length, 1);
  noErrors();
});

// ── Run 08: Now, the pair and the card's anatomy (plan 2, pull request 4) ─────────────────────────────────────────────
const nowOf = (screen) => screen.querySelector('.rd-sheet.rov > .rov-pair > .rov-now');
const whereOf = (screen) => screen.querySelector('.rd-sheet.rov > .rov-pair > .rov-where');
const rowsOf = (card) => [...card.querySelectorAll(':scope > .rov-rows > li > .rov-row')];
const ruleSels = (prefix) => cssRules(readStyleCss()).filter((r) => r.media === '' && r.sel.startsWith(prefix));
const declared = (rules, decl) => rules.some((r) => new RegExp(`(^|;)\\s*${decl.replace(/[()[\]]/g, '\\$&')}\\s*(;|$)`).test(r.body));

test('live: one running step shows a Now row with its model', async () => {
  const np = app.window.__np;
  np._setModels([{ id: 'claude-opus-4-5', label: 'Opus 4.5' }]);
  try {
    const st = moment(1);
    st.stepper.graph.nodes.find((n) => n.id === 'n_refiner').model = 'claude-opus-4-5';
    const { screen } = await live(st);
    const now = nowOf(screen);
    assert.equal(now.hidden, false);
    assert.equal(now.querySelector(':scope > .rov-card-head > .rov-title').textContent, 'Now');
    const rows = rowsOf(now);
    assert.equal(rows.length, 1, 'one execution in flight');
    assert.ok(rows[0].matches('button.row-btn[data-rd-tab="workflow"]'), 'a row opens the Workflow tab');
    assert.equal(rows[0].querySelector('.rov-row-title').textContent, 'Refine Plan');
    assert.equal(rows[0].querySelector('.rov-row-sub').textContent, 'Opus 4.5', 'the catalogue label of the node\'s model (D9)');
    // A node with no model of its own: the tool decides, in stepModelPillHtml's words without "Default · ".
    const tool = moment(1);
    tool.stepper.graph.nodes.find((n) => n.id === 'n_refiner').modelSource = 'tool';
    const t = await live(tool);
    assert.equal(rowsOf(nowOf(t.screen))[0].querySelector('.rov-row-sub').textContent, 'Claude Code decides');
  } finally { np._setModels([]); }
  // The page model's role rows (A12) close the card: here the Refine line of a role review with an open finding.
  const roles = { ...moment(4), progressFacts: { roleReview: { nodeId: 'n_roles', round: 1 } },
    roleReviews: { rounds: [{ node: 'n_roles', round: 1, roles: [{ key: 'security', label: 'Security', findings: [{ severity: 'major', status: 'open' }] }] }] } };
  const r = await live(roles);
  const last = nowOf(r.screen).querySelector(':scope > .rov-rows').lastElementChild;
  assert.ok(last.matches('li.rov-role.rov-refine'));
  assert.equal(last.textContent, 'Fixing 1 finding from Security');
  noErrors();
});

test('live, three tasks: after two ticks one second apart the step time moved by one second', async () => {
  const realNow = Date.now;
  const t0 = realNow();
  try {
    const st = moment(3);
    for (const r of st.steps) {
      if (/^x:n_implementer:1:p1t[123]$/.test(r.executionId)) Object.assign(r, { status: 'start', runningSince: t0 - 5000, activeMs: 0 });
    }
    const { ctx, screen } = await live(st);
    const now = nowOf(screen);
    assert.equal(rowsOf(now).length, 3, 'three tasks in flight');
    const times = () => [...now.querySelectorAll('[data-step-time]')].map((el) => [el.dataset.stepTime, el.textContent]);
    assert.equal(times().length, 3, 'each row\'s time is the ticker\'s while the run works');
    Date.now = () => t0 + 1000;
    ctx.window.__np.timerTick();
    assert.deepEqual(times(), Array(3).fill(['n_implementer', '6s']));
    Date.now = () => t0 + 2000;
    ctx.window.__np.timerTick();
    assert.deepEqual(times(), Array(3).fill(['n_implementer', '7s']), 'the step time moved by one second');
  } finally { Date.now = realNow; }
  noErrors();
});

/** The Now card as read: hidden, or its title, [count, count hidden] and [title, sub, word, ticks] per row. */
const nowFacts = (screen) => {
  const n = nowOf(screen);
  if (n.hidden) return { hidden: true };
  const head = n.querySelector(':scope > .rov-card-head');
  const count = head.querySelector('.rov-count');
  return { title: head.querySelector('.rov-title').textContent, count: [count.textContent, count.hidden],
    rows: rowsOf(n).map((b) => [b.querySelector('.rov-row-title').textContent, b.querySelector('.rov-row-sub')?.textContent ?? null,
      b.querySelector('.rov-row-word')?.textContent ?? null, !!b.querySelector('[data-step-time]')]) };
};

test('saved: a parked run reads Paused here with its count, a failed one Where it stopped with none, a step its model label', async () => {
  // Paused: the two tasks the pause caught, each with its count and no ticking time (D10).
  const paused = at(pipeline(), 'x:n_implementer:1:p1t3', { row: 'paused', status: 'paused', active: [] });
  paused.steps.find((r) => r.executionId === 'x:n_implementer:1:p1t2').status = 'paused';
  const p = await saved(paused);
  assert.deepEqual(nowFacts(p.screen), { title: 'Paused here', count: ['2 agents', false],
    rows: [['Implementation', null, 'Paused', false], ['Implementation', null, 'Paused', false]] });
  // Failed: where it stopped, no count (I19).
  const f = await saved(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [] }));
  assert.deepEqual(nowFacts(f.screen), { title: 'Where it stopped', count: ['', true], rows: [['Implementation', null, 'Failed', false]] });
  // The step's model: the catalogue label of the saved stepper node's model (D9).
  const np = app.window.__np;
  np._setModels([{ id: 'claude-opus-4-5', label: 'Opus 4.5' }]);
  try {
    const st = at(pipeline(), 'x:n_refiner:1', { row: 'paused', status: 'paused', active: [] });
    st.stepper.graph.nodes.find((n) => n.id === 'n_refiner').model = 'claude-opus-4-5';
    const m = await saved(st);
    assert.deepEqual(nowFacts(m.screen).rows, [['Refine Plan', 'Opus 4.5', 'Paused', false]]);
  } finally { np._setModels([]); }
  noErrors();
});

test('live: a waiting question marks its row Asking, and a held gate gets a row of its own', async () => {
  const st = moment(3);
  for (const r of st.steps) if (/^x:n_implementer:1:p1t[123]$/.test(r.executionId)) r.status = 'start';
  const q = await live(st, { run: { pendingQuestion: { id: 'q1', kind: 'clarify', nodeId: 'n_implementer',
    executionId: 'x:n_implementer:1:p1t2', questions: [{ id: 'a', question: 'Which port?' }] } } });
  const facts = nowFacts(q.screen);
  assert.equal(facts.title, 'Now');
  assert.deepEqual(facts.count, ['3 agents', false]);
  assert.deepEqual(facts.rows.map((r) => r[2]), [null, 'Asking', null], 'only the asking task reads Asking');
  assert.ok(facts.rows.every((r) => r[3] === false), 'a question stops the step time');
  // A held loop gate: its step has no row in flight, so the ask has its own row (C12).
  const gate = await live(at(pipeline(), 'x:n_reviewer:1', { row: 'done', active: [] }), { run: { pendingQuestion: {
    id: 'gate-n_reviewer-1', kind: 'gate', nodeId: 'n_reviewer', wireId: 'w8', deliveryNo: 1,
    issues: [{ severity: 'major', title: 'Missing test', detail: 'x' }] } } });
  assert.deepEqual(nowFacts(gate.screen), { title: 'Now', count: ['', true], rows: [['Review Implementation', null, 'Asking', false]] });
  noErrors();
});

test('live, page: the anatomy of C1', async () => {
  const { screen } = await live(moment(3));
  const sheet = screen.querySelector('.rd-glance > .rd-sheet.rov');
  const pair = sheet.querySelector(':scope > .rov-pair');
  assert.deepEqual(classesOf(pair), ['rov-card rov-now', 'rov-card rov-result', 'rov-card rov-where']);
  assert.equal(pair.querySelector(':scope > .rov-result').hidden, true, 'no Result while the run works');
  const where = whereOf(screen);
  assert.deepEqual(classesOf(where), ['rov-title', 'rd-sheet-main']);
  assert.equal(where.querySelector(':scope > .rov-title').textContent, 'Where the work is');
  const main = where.querySelector(':scope > .rd-sheet-main');
  assert.deepEqual([...main.children].map((c) => c.classList[0]), ['rd-sheet-head', 'rd-route', 'rd-result']);
  // Run page restyle 10 (C6): the head keeps the branch's buttons' host, empty; the PR slot is the header group's.
  const acts = main.querySelector(':scope > .rd-sheet-head > .rd-head-acts');
  assert.ok(acts, 'the Where card head keeps .rd-head-acts');
  assert.equal(acts.children.length, 0, 'empty');
  assert.equal(main.querySelector('.rd-pr-slot'), null, 'no PR slot in the card');
  assert.ok(screen.querySelector('.rd-header .rd-bar-end > .rd-bar-result > .rd-pr-slot'), 'the slot is in the header');
  // The Details strip is a direct child of the sheet, after the pair.
  const strip = sheet.querySelector(':scope > .rd-kv.rov-strip');
  assert.equal(strip.previousElementSibling, pair);
  assert.equal(strip.getAttribute('aria-label'), 'Details');
  assert.deepEqual([...strip.children].map((c) => c.dataset.fact), ['group', 'sandbox', 'rerun'], 'no Project cell (run page restyle 09, S17)');
  const nav = sheet.querySelector(':scope > .rd-sheet-nav');
  assert.equal(nav.previousElementSibling, strip);
  assert.ok(nav.lastElementChild.matches('.hd-ov'), 'the short facts are the nav\'s last child');
  assert.ok(screen.querySelector('.rd-glance').lastElementChild.matches('.rwf'), 'the Live workflow card ends the glance');
  for (const gone of ['.rov-rest', '.rd-now-top', '.run-status', '.rd-nowlist', '.rd-stats', '.rd-banners', '.rd-facts', '.rd-exec-line', '.rd-live']) {
    assert.equal(screen.querySelector(gone), null, `no ${gone}`);
  }
  // Sandbox: the run's execution environment, a cell of its own; a Local run has none to name, so its cell hides (#1805).
  const sandbox = strip.querySelector('[data-fact="sandbox"]');
  assert.equal(sandbox.hidden, true);
  assert.equal(sandbox.querySelector('.rd-kv-k').textContent, 'Sandbox');
  assert.equal(sandbox.querySelector('.rd-kv-v').textContent, '');

  // The saved page: the same anatomy, with the saved head's Publish and branch lines in the Where card.
  const old = await saved({ status: 'done' });
  const sMain = whereOf(old.screen).querySelector(':scope > .rd-sheet-main');
  assert.deepEqual([...sMain.children].map((c) => c.classList[0]), ['rd-sheet-head', 'rd-route', 'hd-published', 'hd-base-check', 'rd-result']);
  assert.ok(sMain.querySelector(':scope > .rd-sheet-head > .hd-publish'));
  assert.ok(sMain.querySelector(':scope > .hd-base-check > .hd-base-members'), 'the base check keeps its list');
  assert.ok(sMain.querySelector(':scope > .rd-result.hd-result'));
  const sStrip = old.screen.querySelector('.hd-glance > .rd-sheet.rov > .rd-kv.rov-strip');
  assert.deepEqual([...sStrip.children].map((c) => c.dataset.fact), ['group', 'sandbox', 'rerun', 'worktree']);
  assert.equal(old.screen.querySelector('.run-status'), null);
  assert.equal(sStrip.querySelector('[data-fact="sandbox"]').hidden, true, 'a saved Local run has no Sandbox cell either');
  noErrors();
});

test('saved, a No-project run keeps its strip', async () => {
  const { screen } = await saved({ status: 'done', workMode: 'none', branch: { workMode: 'none', runRootMode: 'detached' } }, { workMode: 'none' });
  const where = whereOf(screen);
  assert.equal(where.querySelector('.rd-route').hidden, true, 'no route');
  assert.equal(where.querySelector('.rd-head-acts .btn:not([hidden])'), null, 'no buttons');
  const hide = ruleSels('.rov-where:not(:has(');
  assert.equal(hide.length, 1);
  assert.ok(where.matches(hide[0].sel), 'the Where card matches its hide rule');
  const strip = screen.querySelector('.rd-kv.rov-strip');
  assert.equal(strip.querySelector('[data-fact="tags"]'), null, 'the strip has no tags cell');
  noErrors();
});

// Run page restyle 10 (C2, C6): a failed run with no route had Report as the Where card's only button. Report is the
// header group's now, so the Where card has nothing and hides, as a done one's does.
test('saved, a failed No-project run: Report in the header group; the Where card matches its hide rule', async () => {
  const { screen } = await saved({ status: 'error', workMode: 'none', branch: { workMode: 'none', runRootMode: 'detached' } }, { workMode: 'none' });
  assert.match(screen.querySelector('.hd-header > .run-state-line').dataset.text, /^Failed/);
  const group = screen.querySelector('.hd-header .rd-bar-end > .rd-bar-result');
  assert.equal(group.hidden, false);
  const report = group.querySelector(':scope > [data-head="report"]');
  assert.ok(report, 'Report in the header');
  assert.equal(report.title, 'Report this run');
  assert.equal(report.classList.contains('btn-primary'), false, 'never primary');
  const where = whereOf(screen);
  assert.equal(where.querySelector('.rd-route').hidden, true, 'no route');
  assert.equal(where.querySelector('[data-head]'), null, 'no button in the Where card');
  assert.ok(where.matches(ruleSels('.rov-where:not(:has(')[0].sel), 'the Where card matches its hide rule');
  noErrors();
});

test('saved, a stopped workspace run with no route keeps its Publish branch: the Where card and the pair show', async () => {
  const branches = { 'api-00000001': { source: 'dev', feature: 'worca/ws-x' } };
  const publishGet = (u, o) => /\/api\/runs\/[^/]+\/publish\?/.test(u) && (!o || !o.method || o.method === 'GET');
  const { screen } = await saved({ status: 'stopped', target: 'workspace', branches,
    projects: [{ projectKey: 'api-00000001', projectName: 'api' }] }, { target: 'workspace' }, {
    arms: (u, o) => (publishGet(u, o) ? ok({ ok: true, members: [{ memberKey: 'api-00000001', name: 'api', branch: 'worca/ws-x',
      remote: null, state: 'unpublished', published: null }] }) : null) });
  const where = whereOf(screen);
  const publish = where.querySelector(':scope > .rd-sheet-main > .rd-sheet-head > .hd-publish');
  assert.equal(publish.hidden, false, 'a workspace\'s Publish shows on a stopped run');
  assert.equal(publish.dataset.scope, 'workspace');
  assert.equal(where.querySelector('.rd-route').hidden, true, 'no route on a stopped run with no kept work');
  assert.equal(where.querySelector('.rd-head-acts .btn:not([hidden])'), null, 'no head buttons');
  const whereHide = ruleSels('.rov-where:not(:has(')[0].sel;
  const pairHide = ruleSels('.rov-pair:not(:has(')[0].sel;
  const pair = screen.querySelector('.rd-sheet.rov > .rov-pair');
  assert.equal(where.matches(whereHide), false, 'the Where card shows: Publish is its only action');
  assert.equal(where.querySelector('.rd-sheet-head').matches('.rov-where .rd-sheet-head:not(:has(> .rd-head-acts:not([hidden]) .btn:not([hidden]), > .hd-publish:not([hidden]):not([data-scope="run"])))'), false, 'and its head');
  // The pair shows for Where alone too, with Now and Result hidden.
  const now = nowOf(screen);
  const wasHidden = now.hidden;
  now.hidden = true;
  try {
    assert.equal(resultOf(screen).hidden, true, 'a stopped run shows no Result');
    assert.equal(pair.matches(pairHide), false, 'the pair keeps the Where card');
  } finally { now.hidden = wasHidden; }
  // A single run's Publish (data-scope="run") counts for neither: its words ride the route.
  publish.dataset.scope = 'run';
  assert.equal(where.matches(whereHide), true);
  noErrors();
});

test('a line with no steps shows the old bar in the Progress card, with its focus stop live', async () => {
  const { ctx, runId, pid, screen } = await live({ status: 'running', stepper: CHOOSING, steps: [], active: [] });
  const bar = () => screen.querySelector('.rd-sheet.rov > .rov-lead > .run-prog.rov-oldbar');
  assert.equal(bar().previousElementSibling, screen.querySelector('.rov-lead > .rov-line'), 'right after the line\'s host');
  assert.equal(bar().hidden, false, 'R1: a stepless line keeps the old bar');
  assert.equal(bar().dataset.mode, 'stages');
  assert.equal(bar().getAttribute('tabindex'), '0', 'the live page\'s focus stop');
  assert.equal(bar().getAttribute('aria-label'), 'Run progress');
  assert.ok(bar().querySelector(':scope > .run-prog-detail'), 'its breakdown, opened from the keyboard');
  // Every head repaint keeps the stop (a frame repaints the head, the PR feed's paintRdHead among them).
  ctx.dispatch({ type: 'pipelines-changed' });
  ctx.dispatch({ type: 'state', runId, id: pid, status: 'running', stepper: CHOOSING, steps: [], active: [] });
  await ctx.settle(6);
  assert.equal(bar().hidden, false);
  assert.equal(bar().getAttribute('tabindex'), '0');
  // Once the line has steps it shows and the old bar hides, with nothing in it taking the focus (I16).
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3) });
  await ctx.settle(6);
  assert.equal(screen.querySelector('.rov-lead > .rov-line').hidden, false);
  assert.equal(bar().hidden, true);
  assert.equal(bar().getAttribute('tabindex'), null);
  assert.equal(bar().getAttribute('aria-label'), null);
  // The saved page shows the old bar for a stepless line too, never as a focus stop.
  const old = await saved({ status: 'paused', stepper: CHOOSING, steps: [] });
  const sBar = old.screen.querySelector('.rov-lead > .rov-oldbar');
  assert.equal(sBar.hidden, false);
  assert.equal(sBar.getAttribute('tabindex'), null);
  noErrors();
});

test('the stylesheet: the Where head, the empty pair, the old bar and the Simple nav', () => {
  const head = rulesOf('.rov-where .rd-sheet-head:not(.is-bare)');
  for (const d of ['display:flex', 'flex-wrap:wrap', 'justify-content:flex-end', 'align-items:center', 'gap:8px']) {
    assert.ok(declared(head, d), `the Where head: ${d}`);
  }
  const acts = rulesOf('.rov-where .rd-sheet-head > :is(.rd-head-acts,.hd-publish)');
  for (const d of ['grid-area:auto', 'margin:0', 'align-self:center']) assert.ok(declared(acts, d), `its buttons: ${d}`);
  const headHide = ruleSels('.rov-where .rd-sheet-head:not(:has(');
  assert.equal(headHide.length, 1, 'one rule hides a Where head with nothing to show');
  assert.ok(declared(headHide, 'display:none'));
  for (const keep of ['> .rd-head-acts:not([hidden]) .btn:not([hidden])', '> .hd-publish:not([hidden]):not([data-scope="run"])']) {
    assert.ok(headHide[0].sel.includes(keep), `a head with ${keep} shows`);
  }
  const pair = ruleSels('.rov-pair:not(:has(');
  assert.equal(pair.length, 1, 'one rule hides an empty pair');
  assert.ok(declared(pair, 'display:none'));
  for (const keep of ['> .rov-now:not([hidden])', '> .rov-result:not([hidden])', '> .rov-where .rd-route:not([hidden])',
    '> .rov-where .rd-head-acts:not([hidden]) .btn:not([hidden])', '> .rov-where .hd-publish:not([hidden]):not([data-scope="run"])',
    '> .rov-where .rd-result:not([hidden]) .rd-srow', '> .rov-where .hd-published:not([hidden]):not(:empty)',
    '> .rov-where .hd-base-check:not([hidden]):not(:empty)']) {
    assert.ok(pair[0].sel.includes(keep), `a pair with ${keep} shows`);
  }
  // The Where card's own show list names the same blocks: a workspace's Publish keeps it (a stopped run has no route).
  const whereHide = ruleSels('.rov-where:not(:has(');
  assert.equal(whereHide.length, 1, 'one rule hides an empty Where card');
  for (const keep of ['.rd-route:not([hidden])', '.rd-head-acts:not([hidden]) .btn:not([hidden])',
    '.hd-publish:not([hidden]):not([data-scope="run"])', '.rd-result:not([hidden]) .rd-srow',
    '.hd-published:not([hidden]):not(:empty)', '.hd-base-check:not([hidden]):not(:empty)']) {
    assert.ok(whereHide[0].sel.includes(keep), `a Where card with ${keep} shows`);
  }
  assert.ok(declared(rulesOf('.rov-lead > .rov-oldbar'), 'margin-top:18px'), 'the old bar 18px under the head');
  assert.ok(declared(rulesOf('.rov-lead > .rov-oldbar', NARROW), 'margin-top:14px'), '14px on a narrow card');
  const simple = ruleSels(':root[data-level="simple"] .rov > .rd-sheet-nav:not(:has(');
  assert.equal(simple.length, 1, 'at Simple a nav holding only level-hidden blocks hides');
  assert.ok(declared(simple, 'display:none'));
  assert.ok(simple[0].sel.includes('> .hd-ov > :not([hidden]):not([data-min-level])'));
  assert.deepEqual(rulesOf('.rov-rest'), [], 'no .rov-rest rules left');
});

// ── Run 08: Result (C7) ─────────────────────────────────────────────────────────────────────────────────────────────
const resultOf = (screen) => screen.querySelector('.rd-sheet.rov > .rov-pair > .rov-result');
/** [tab, words, level] of every Result row. */
const resultRows = (screen) => rowsOf(resultOf(screen)).map((el) => [el.dataset.rdTab || '', el.querySelector('.rov-row-title').textContent, el.dataset.minLevel || '']);
const taskRow = (taskId, status = 'done') => ({ executionId: `x:n_impl:1:${taskId}`, nodeId: 'n_impl', kind: 'task', taskId, ordinal: 1, status });
const SUMMARY = { filesNew: 2, filesChanged: 3, filesDeleted: 4, linesAdded: 1234, linesRemoved: 56 };
const FINDING = { title: 'The retry loop never backs off', severity: 'medium', detail: 'Add a delay.' };
const ARTIFACTS = [{ kind: 'work', relPath: 'work/a.md' }, { kind: 'work', relPath: 'work/b.md' }, { kind: 'live-log', relPath: 'live-log.ndjson' }];

test('saved, finished: Result with its verdict', async () => {
  const { screen } = await saved({ status: 'done', steps: [taskRow('p1t1'), taskRow('p1t2'), taskRow('p2t1')] }, {},
    { detail: { results: { summary: SUMMARY, keyThingsToCheck: [FINDING] }, artifacts: ARTIFACTS } });
  assert.equal(nowOf(screen).hidden, true, 'no Now once the run finished its work');
  const card = resultOf(screen);
  assert.equal(card.hidden, false);
  assert.equal(card.querySelector(':scope > .rov-card-head > .rov-title').textContent, 'Result');
  // The verdict first (a plain row), then the tasks, the files (new and changed, never deleted) and the artifacts.
  assert.deepEqual(resultRows(screen), [['', '1 thing to check', ''], ['workflow', '3 tasks done', ''], ['diff', '5 files changed', ''],
    ['artifacts', '2 artifacts', 'advanced']]);
  const files = rowsOf(card)[2];
  assert.deepEqual([files.querySelector('.rov-row-add').textContent, files.querySelector('.rov-row-del').textContent], ['+1,234', '−56']);
  assert.equal(rowsOf(card)[0].querySelector('.hd-ov-chip').textContent, '1');
  // The verdict box is gone (C5); the findings stay a list.
  assert.equal(screen.querySelector('.hd-ov-verdict'), null);
  assert.ok([...screen.querySelectorAll('.issues .issue-title')].some((t) => t.textContent === FINDING.title), 'the findings are listed');
  // A clean review says so.
  const clean = await saved({ status: 'done' }, {}, { detail: { results: { summary: SUMMARY, keyThingsToCheck: [] } } });
  assert.deepEqual(resultRows(clean.screen)[0], ['', 'No blocking issues flagged', '']);
  assert.equal(rowsOf(resultOf(clean.screen))[0].querySelector('.hd-ov-chip').textContent, 'Clean');
  noErrors();
});

test('a role review is not a task done', async () => {
  // p1t2 ran twice (a retry: its own execution id), and is one task.
  const retry = { ...taskRow('p1t2'), executionId: 'x:n_impl:2:p1t2', ordinal: 2 };
  const { screen } = await saved({ status: 'done', steps: [taskRow('p1t1'), taskRow('p1t2'), retry, taskRow('p1t3', 'error'),
    taskRow('role-security'), taskRow('role-ux')] });
  assert.deepEqual(resultRows(screen), [['workflow', '2 tasks done', '']], 'distinct done tasks, no role review');
  noErrors();
});

test('a done run with nothing to list shows no Result card', async () => {
  const { screen } = await saved({ status: 'done' }, {}, { detail: { results: null, artifacts: [] } });
  assert.equal(resultOf(screen).hidden, true);
  assert.equal(nowOf(screen).hidden, true);
  // The sentence for a run with no review results is gone (Q9).
  assert.ok(!screen.textContent.includes('No review results captured'));
  const stopped = await saved({ status: 'stopped', steps: [taskRow('p1t1')] }, {}, { detail: { results: { summary: SUMMARY, keyThingsToCheck: [FINDING] } } });
  assert.equal(resultOf(stopped.screen).hidden, true, 'a stopped run did not finish its work');
  noErrors();
});

test('git off: no files row', async () => {
  const root = app.document.documentElement;
  try {
    root.dataset.git = 'off';
    const { screen } = await saved({ status: 'done' }, {}, { detail: { results: { summary: SUMMARY, keyThingsToCheck: [] } } });
    assert.deepEqual(resultRows(screen).map(([tab]) => tab), [''], 'the verdict alone: the Diff tab needs git');
    // The live page reads the same gate once the run's saved results land.
    const done = (pid) => ({ [pid]: { state: { id: pid, status: 'done', steps: [] }, results: { summary: SUMMARY, keyThingsToCheck: [] } } });
    const one = await live(null, { run: { status: 'done', projectDir: '/tmp/p' }, runData: done });
    assert.deepEqual(resultRows(one.screen).map(([tab]) => tab), [''], 'live: the verdict alone');
    delete root.dataset.git;
    const two = await live(null, { run: { status: 'done', projectDir: '/tmp/p' }, runData: done });
    assert.deepEqual(resultRows(two.screen).map(([tab, words]) => [tab, words]), [['', 'No blocking issues flagged'], ['diff', '5 files changed']],
      'with git, the files row');
  } finally { delete root.dataset.git; }
  noErrors();
});

test('a Folder run\'s Result row opens Changes', async () => {
  const counts = (added, modified, deleted) => ({ state: 'pending', counts: { added, modified, deleted } });
  const { screen } = await saved({ status: 'done', workMode: 'folder', branch: { workMode: 'folder' }, changes: counts(9, 4, 1) },
    { workMode: 'folder', changes: counts(2, 1, 0) }, { detail: { results: { summary: SUMMARY, keyThingsToCheck: [] } } });
  assert.deepEqual(resultRows(screen), [['', 'No blocking issues flagged', ''], ['changes', '3 files changed', '']]);
  // The live page: the copy's counts from the run's saved state.
  const done = (pid) => ({ [pid]: { state: { id: pid, status: 'done', steps: [], workMode: 'folder', changes: counts(5, 1, 1) },
    results: { summary: SUMMARY, keyThingsToCheck: [] } } });
  const one = await live(null, { run: { status: 'done', workMode: 'folder', projectDir: '/tmp/f' }, runData: done });
  assert.deepEqual(resultRows(one.screen).map(([tab, words]) => [tab, words]), [['', 'No blocking issues flagged'], ['changes', '7 files changed']]);
  noErrors();
});

test('a No-project run\'s artifacts row has no level', async () => {
  const { screen } = await saved({ status: 'done', workMode: 'none', branch: { workMode: 'none', runRootMode: 'detached' } }, { workMode: 'none' },
    { detail: { artifacts: [{ kind: 'work', relPath: 'work/deck.html' }] } });
  assert.deepEqual(resultRows(screen), [['artifacts', '1 artifact', '']], 'its Artifacts tab is Simple and first');
  // The live page: the run's artifacts as they are written; Advanced for a git run, no level without a project.
  for (const [run, level] of [[{ workMode: 'none', projectDir: '/tmp/np' }, ''], [{ projectDir: '/tmp/p' }, 'advanced']]) {
    const one = await live(null, { run: { status: 'done', ...run } });
    one.ctx.dispatch({ type: 'artifact', runId: one.runId, kind: 'work', path: `${run.projectDir}/work/deck.html` });
    one.ctx.dispatch({ type: 'state', runId: one.runId, id: one.pid, status: 'done', steps: [] });
    await one.ctx.settle(6);
    assert.deepEqual(resultRows(one.screen).filter(([tab]) => tab === 'artifacts'), [['artifacts', '1 artifact', level]], run.workMode || 'git');
  }
  noErrors();
});

test('live: a run that ends paints Result once its data lands', async () => {
  const hold = holder();
  const summary = { filesNew: 1, filesChanged: 1, filesDeleted: 0, linesAdded: 7, linesRemoved: 2 };
  const { ctx, runId, pid, screen } = await live(moment(6), { arms: (u) => {
    const m = /^\/api\/runs\/([^/?]+)\?/.exec(u);
    return m ? hold.gate.then(() => ok({ state: { id: m[1], status: 'done', steps: [] }, results: { summary, keyThingsToCheck: [] } })) : null;
  } });
  assert.equal(resultOf(screen).hidden, true, 'no Result while the run works');
  assert.equal(nowOf(screen).hidden, false);
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(7) });
  ctx.dispatch({ type: 'done', runId, status: 'done' });
  await ctx.settle(6);
  assert.equal(nowOf(screen).hidden, true);
  assert.equal(resultOf(screen).hidden, false, 'the tasks row shows at once');
  assert.ok(!resultRows(screen).some(([, words]) => /blocking|to check/.test(words)), 'no verdict row while the results are not loaded');
  assert.ok(!resultRows(screen).some(([tab]) => tab === 'diff'));
  hold.release();
  await ctx.settle(8);
  assert.deepEqual(resultRows(screen).map(([tab, words]) => [tab, words]).filter(([tab]) => tab !== 'artifacts'),
    [['', 'No blocking issues flagged'], ['workflow', '8 tasks done'], ['diff', '2 files changed']]);
  // A row opens its tab, on the page.
  click(rowsOf(resultOf(screen)).find((el) => el.dataset.rdTab === 'diff'));
  await ctx.settle(4);
  assert.match(app.window.location.hash, new RegExp(`^#running/${runId}/details/diff`));
  noErrors();
});

// ── Run 08: Where the work is (C8) ──────────────────────────────────────────────────────────────────────────────────
/** The route's Pull request stop (no pull request yet) and its second line. */
const prStopOf = (root) => [...root.querySelectorAll('.rov-where .rd-route-row')].find((r) => r.querySelector('.rd-route-place')?.textContent === 'Pull request') || null;
const prStopText = (root) => prStopOf(root).querySelector('.rd-route-second').textContent;
const POLICY = /^\/api\/pipelines\/[^/?]+\/pr-auto$/;

test('the PR stop says nothing while the policy is unread, never "Opens when the changes are done", and the late answer repaints without moving the focus', async () => {
  // Live, running, git: the read is held, then answers 500.
  const hold = holder();
  const fail = { ok: false, status: 500, json: async () => ({ error: 'boom' }) };
  const one = await live(moment(3), { arms: (u) => (POLICY.test(u) ? hold.gate.then(() => fail) : null) });
  const asked = () => gets(new RegExp(`^/api/pipelines/${one.pid}/pr-auto$`)).length;
  assert.equal(prStopText(one.screen), '', 'unread: nothing');
  one.ctx.dispatch({ type: 'state', runId: one.runId, id: one.pid, ...moment(3) });
  await one.ctx.settle(4);
  assert.equal(asked(), 1, 'one read in flight, however many head paints');
  hold.release();
  await one.ctx.settle(4);
  assert.equal(prStopText(one.screen), '', 'a failed read says nothing either');
  one.ctx.dispatch({ type: 'pipelines-changed' });
  one.ctx.dispatch({ type: 'state', runId: one.runId, id: one.pid, ...moment(3) });
  await one.ctx.settle(4);
  assert.equal(asked(), 2, 'the next head paint asks again');
  assert.ok(!one.screen.querySelector('.rov-where').textContent.includes('Opens when the changes are done'));
  // The route is the Where card's: its title names the card and the list (C8).
  const where = whereOf(one.screen);
  const title = where.querySelector(':scope > .rov-title');
  assert.match(title.id, /^rd-route-label-\d+$/);
  assert.equal(where.getAttribute('aria-labelledby'), title.id);
  assert.equal(where.querySelector('.rd-route-list').getAttribute('aria-labelledby'), title.id);
  assert.equal(where.querySelector('.rd-route-label, .rd-route-toggle'), null, 'no route label and no Show route');
  assert.equal(where.querySelector('.rd-route-dot > .ic').style.width, '14px');

  // Saved, finished, no PR: today's words until the policy lands; the late answer repaints and Create PR keeps the focus.
  const held = holder();
  const NONE = { prAuto: { open: 'none', source: { open: 'default' } } };
  const s = await saved({ status: 'done' }, { pr: null }, { gh: true, arms: (u) => (POLICY.test(u) ? held.gate.then(() => ok(NONE)) : null) });
  assert.equal(prStopText(s.screen), 'Not opened yet', 'unread on a finished run: today\'s words');
  const create = s.screen.querySelector('.rd-bar-result .rd-pr-slot [data-rd-cta]');
  assert.equal(create.textContent, 'Create PR');
  create.focus();
  held.release();
  await app.settle(6);
  assert.equal(prStopText(s.screen), 'Not opened by this run · Worca default');
  assert.equal(app.document.activeElement, create, 'the same Create PR button keeps the focus');
  // A finished run's saved outcome reaches the stop through the page's facts (headFactsOf's prOutcome).
  const FAILED = { prAuto: { open: 'ready', source: { open: 'default' }, outcome: { status: 'failed', reason: 'gh refused' } } };
  const f = await saved({ status: 'done' }, { pr: null }, { gh: true, arms: (u) => (POLICY.test(u) ? ok(FAILED) : null) });
  assert.equal(prStopText(f.screen), 'Not opened: gh refused', 'the outcome, not "Not opened yet"');

  // The same held answer released after the page moved to another run, in the same app: the old run's head is not
  // repainted (a fresh app would drop the held read, so both runs are served by one page). The other run's policy reads
  // differently, so a repaint of the old head with the page's current record would show.
  const late = holder();
  const t = app.uid('p');
  const o = app.uid('p');
  const det = (pid) => ({ ...DETAIL, state: { ...DETAIL.state, id: pid, status: 'done' } });
  const rows = [{ ...ROW, id: t, status: 'done', pr: null }, { ...ROW, id: o, status: 'done', pr: null }];
  await openSavedPage({ rows, detail: det(t), arms: (u) => {
    const path = u.split('?')[0];
    if (path === `/api/pipelines/${t}/pr-auto`) return late.gate.then(() => ok(NONE));
    if (path === `/api/pipelines/${o}/pr-auto`) return ok(NONE);
    if (path.endsWith('/api/history')) return ok({ pipelines: rows.map((x) => ({ ...x })), ghAvailable: true });
    if (path.endsWith(`/api/history/${KEY}/${t}`)) return ok(det(t));
    if (path.endsWith(`/api/history/${KEY}/${o}`)) return ok(det(o));
    return null;
  } });
  app.go(`history/${KEY}/${t}/details/overview`);
  await app.settle(10);
  const oldRoute = savedScreen().querySelector('.rov-where .rd-route');
  assert.equal(prStopText(oldRoute.parentElement), 'Not opened yet');
  app.go(`history/${KEY}/${o}/details/overview`);
  await app.settle(10);
  assert.notEqual(savedScreen().querySelector('.rov-where .rd-route'), oldRoute, 'another run\'s page');
  assert.equal(prStopText(savedScreen().querySelector('.rov-where')), 'Not opened by this run · Worca default', 'the other run\'s policy');
  late.release();
  await app.settle(6);
  assert.ok(gets(new RegExp(`^/api/pipelines/${t}/pr-auto$`)).length > 0, 'the old run\'s read was out');
  assert.equal(prStopText(oldRoute.parentElement), 'Not opened yet', 'the answer of a run no longer shown paints nothing');
  // The same on the live page: a running run's held answer lands after the page moved to another run.
  const held2 = holder();
  const ra = app.uid('r');
  const rb = app.uid('r');
  const pa = app.uid('p');
  const two = await openLive({ arms: (u) => (u.split('?')[0] === `/api/pipelines/${pa}/pr-auto` ? held2.gate.then(() => ok(NONE)) : null) });
  helloRun(two, { runId: ra, pipelineId: pa });
  helloRun(two, { runId: rb, pipelineId: app.uid('p') });
  two.dispatch({ type: 'state', runId: ra, id: pa, ...moment(3) });
  two.go(`running/${ra}`);
  await two.settle(8);
  const aRoute = liveScreen().querySelector('.rov-where .rd-route');
  assert.equal(prStopText(aRoute.parentElement), '');
  two.go(`running/${rb}`);
  await two.settle(8);
  assert.notEqual(liveScreen().querySelector('.rov-where .rd-route'), aRoute, 'another run\'s page');
  held2.release();
  await two.settle(6);
  assert.equal(prStopText(aRoute.parentElement), '', 'live: the answer of a run no longer shown paints nothing');
  noErrors();
});

test('a policy answer the page already shows adds no head paint, live and saved', async () => {
  // Every head paint writes the state line's title (an equal write is still a mutation record), so its records count the
  // paints. A failed read never repaints: the page with a known answer must paint the head as often as that one.
  const titleWrites = async (root, act) => {
    const line = root.closest('#run-detail, #hist-detail').querySelector('.run-state-line');
    let n = 0;
    const mo = new app.window.MutationObserver((recs) => { n += recs.length; });
    mo.observe(line, { attributes: true, attributeFilter: ['title'] });
    await act();
    mo.disconnect();
    return n;
  };
  const fail = () => Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'boom' }) });
  const KNOWN = ok({ prAuto: { open: 'ready', source: { open: 'default' } } });
  const frame = (one) => async () => { one.ctx.dispatch({ type: 'state', runId: one.runId, id: one.pid, ...moment(3) }); await one.ctx.settle(6); };
  const unread = await live(moment(3), { arms: (u) => (POLICY.test(u) ? fail() : null) });
  const a = await titleWrites(unread.screen, frame(unread));
  const known = await live(moment(3), { arms: (u) => (POLICY.test(u) ? KNOWN : null) });
  assert.equal(prStopText(known.screen), 'Opens when the changes are done · Worca default');
  const b = await titleWrites(known.screen, frame(known));
  assert.ok(a > 0, 'a frame paints the head');
  assert.equal(b, a, 'live: the same answer again paints nothing more');
  // The saved page: a History broadcast repaints its glance (refreshHdFromRow), which reads the policy again.
  const broadcast = async () => { app.dispatch({ type: 'pipelines-changed' }); await app.settle(10); };
  const sUnread = await saved({ status: 'done' }, { pr: null }, { arms: (u) => (POLICY.test(u) ? fail() : null) });
  const c = await titleWrites(sUnread.screen, broadcast);
  const sKnown = await saved({ status: 'done' }, { pr: null }, { arms: (u) => (POLICY.test(u) ? KNOWN : null) });
  const d = await titleWrites(sKnown.screen, broadcast);
  assert.ok(c > 0, 'a broadcast paints the head');
  assert.equal(d, c, 'saved: the same answer again paints nothing more');
  noErrors();
});

// ── Run 08: the Details strip and the blocks under it (C9, D22) ─────────────────────────────────────────────────────
const MEMORY = { changes: [{ nodeId: 'n', agentKey: 'implementer', added: [{ scope: 'project', name: 'lesson' }], modified: [], deleted: [], rejected: [] }] };
const SKILLS = { base: '/w/skills', plugins: [{ setId: 'general', setName: 'General', pluginName: 'general', renamedPlugin: false, skills: ['graphify'] }],
  skipped: [], layer: { blocked: null, text: null } };
/** The cell's parts: its label, the text of its value without the control, the control's tag and class. */
const cellOf = (strip, fact) => strip.querySelector(`:scope > .rd-kv-row[data-fact="${fact}"]`);

test('saved, finished: the strip\'s cells, each with its label over its value and its control last', async () => {
  // A sandboxed run: a Local one has no Sandbox cell (#1805).
  const { screen } = await saved({ status: 'done', labels: [], execEnv: 'docker' }, {}, { level: 'expert', flags: { runLabels: true },
    detail: { results: { summary: SUMMARY, keyThingsToCheck: [FINDING] }, skillMount: SKILLS, memory: MEMORY } });
  {
    const strip = screen.querySelector('.rd-sheet.rov > .rd-kv.rov-strip');
    assert.deepEqual([...strip.children].map((c) => c.dataset.fact), ['group', 'sandbox', 'rerun', 'worktree']);
    // Each cell: the label (dt) first, the value (dd) after it, the control the dd's last element.
    const shown = [...strip.children].filter((c) => !c.hidden);
    assert.deepEqual(shown.map((c) => c.dataset.fact), ['group', 'sandbox', 'worktree']);
    for (const c of shown) assert.deepEqual([...c.children].map((x) => x.tagName), ['DT', 'DD'], c.dataset.fact);
    const last = (fact) => cellOf(strip, fact).querySelector('.rd-kv-v').querySelectorAll('button, a, .hint');
    // Group (Advanced): "None", then Add.
    const group = cellOf(strip, 'group').querySelector('.rd-kv-v');
    assert.deepEqual([...group.children].map((x) => x.className), ['rd-kv-none', 'btn btn-sm btn-quiet rd-group-add']);
    assert.equal(group.querySelector('.rd-kv-none').textContent, 'None');
    const add = group.querySelector('button.rd-group-add');
    assert.equal(add.textContent, 'Add');
    assert.equal(add.getAttribute('aria-label'), 'Add to group');
    assert.equal(last('sandbox').length, 0, 'Sandbox: its words, no control');
    assert.equal(cellOf(strip, 'sandbox').querySelector('.rd-kv-v').textContent, 'Docker');
    // Worktree (Expert, git): bare words, then the note.
    const wt = cellOf(strip, 'worktree');
    assert.equal(wt.dataset.minLevel, 'expert');
    assert.ok(wt.hasAttribute('data-needs-git'));
    assert.equal(wt.querySelector('.rd-kv-k').textContent, 'Worktree');
    const wv = wt.querySelector('.rd-kv-v');
    assert.equal(wv.firstChild.nodeType, 3, 'the word is a bare text node');
    assert.equal(wv.firstChild.textContent, 'Released');
    assert.ok(wv.lastElementChild.matches('p.hint'));
    assert.equal(wv.lastElementChild.textContent, 'Removed when the run ended');
    // The undrawn blocks: in the nav's .hd-ov, each in the card shell; nothing under the card (its Memory changes are the
    // Memory tab, run page restyle 11).
    const side = screen.querySelector('.rd-sheet.rov > .rd-sheet-nav > .hd-ov');
    const findings = side.querySelector(':scope > .rov-card.rov-extra:has(> .issues)');
    assert.ok(findings, 'the findings shell');
    assert.equal(findings.querySelector(':scope > header.rov-card-head > h2.rov-title').textContent, 'Findings');
    assert.equal(findings.querySelector(':scope > ul.issues .issue-title').textContent, FINDING.title);
    const skills = side.querySelector(':scope > .hd-ov-skills-host');
    assert.ok(skills.classList.contains('rov-card') && skills.classList.contains('rov-extra'), 'the skills shell');
    assert.equal(skills.dataset.minLevel, 'advanced');
    assert.ok(skills.querySelector('.hd-ov-skills'));
    assert.equal(screen.querySelector('.hd-ov-verdict, .hd-ov-wt'), null, 'no verdict box, no worktree box');
    const below = screen.querySelector('.rd-glance > .hd-ov-below');
    assert.equal(below.children.length, 0, '.hd-ov-below is empty');
    assert.ok(screen.closest('#hist-detail').querySelector('.hd-tab[data-sec="memory"]'), 'the same memory is the Memory tab');
    // The CSS: the shells' gap and the switched-off boxes.
    assert.ok(declared(rulesOf('.rov .rd-sheet-nav > .hd-ov'), 'gap:16px'));
    const off = cssRules(readStyleCss()).find((r) => r.media === '' && r.sel.startsWith('.rov-extra :is('));
    for (const cls of ['.hd-ov-skills', '.hd-ag-group', '.rd-ag-group']) assert.ok(off.sel.includes(cls), cls);
    assert.ok(declared([off], 'border:0'));
  }
  // Git goes missing, then comes back: refreshHdFromRow paints the glance (its rows synced) BEFORE it rebuilds the
  // Overview, which fills the Worktree cell again, so the Overview syncs the rows itself.
  const { screen: s2 } = await saved({ status: 'done' }, {}, { level: 'expert' });
  const wtOf = () => cellOf(s2.querySelector('.rov-strip'), 'worktree');
  assert.equal(wtOf().hidden, false);
  try {
    app.dispatch({ type: 'git', git: { available: false, version: null } });
    await app.settle(4);
    assert.equal(wtOf().hidden, true, 'git off: an empty cell, hidden');
    app.dispatch({ type: 'git', git: { available: true, version: '2.47.0' } });
    await app.settle(4);
    assert.equal(wtOf().hidden, false, 'git back: the cell shows again');
    assert.equal(wtOf().querySelector('.rd-kv-v').firstChild.textContent, 'Released');
  } finally { delete app.document.documentElement.dataset.git; }
  noErrors();
});

test('hand-off: a run that ends on the live page lands on the saved page with the same card order', async () => {
  const pid = app.uid('p');
  const runId = app.uid('r');
  const order = (root) => [...root.querySelector('.rd-sheet.rov').children].map((c) => c.className);
  const box = { rows: [] };
  const detail = { ...DETAIL, state: { ...DETAIL.state, id: pid, status: 'done' } };
  const ctx = await openRunPage({ fetchHandler: (u) => {
    if (u.endsWith('/api/history')) return ok({ pipelines: box.rows.map((x) => ({ ...x })), ghAvailable: false });
    if (u.split('?')[0].endsWith(`/api/history/${KEY}/${pid}`)) return ok(detail);
    return null;
  } });
  helloRun(ctx, { runId, pipelineId: pid, projectDir: ROW.projectDir });
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(6) });
  ctx.go(`running/${runId}`);
  await ctx.settle(8);
  const live = order(liveScreen());
  assert.deepEqual(live, ['rov-card rov-lead', 'rov-pair', 'rd-kv rov-strip', 'rd-sheet-nav']);
  box.rows = [{ ...ROW, id: pid, status: 'done' }];
  ctx.dispatch({ type: 'state', runId, id: pid, ...moment(7) });
  ctx.dispatch({ type: 'done', runId, status: 'done' });
  ctx.dispatch({ type: 'pipelines-changed' });
  await ctx.settle(12);
  assert.match(app.window.location.hash, new RegExp(`^#history/[^/]+/${pid}`), 'the finished run hands off to its saved page');
  assert.deepEqual(order(savedScreen()), live, 'the same card order');
  noErrors();
});

// ── Run 07: the row that needs you (plan 2, pull request 3) ──────────────────────────────────────────────────────────
const needOf = (screen) => screen.querySelector('.rd-sheet.rov > .rov-lead > .rov-need');
const needText = (screen) => needOf(screen).querySelector('.rov-need-text').textContent;
const act = (screen, id) => [...needOf(screen).querySelectorAll('[data-act]')].find((el) => el.dataset.act === id) || null;
const click = (el) => el.dispatchEvent(new app.window.Event('click', { bubbles: true }));
const posts = (re) => app.calls.filter((c) => re.test(c.url) && String((c.opts && c.opts.method) || 'GET').toUpperCase() === 'POST');
const gets = (re) => app.calls.filter((c) => re.test(c.url) && String((c.opts && c.opts.method) || 'GET').toUpperCase() === 'GET');
const setLevel = (lv) => { app.document.documentElement.dataset.level = lv; app.document.dispatchEvent(new app.window.Event('worca:level')); };
/** An answer the test releases by hand. */
function holder() { let release; const gate = new Promise((r) => { release = r; }); return { gate, release }; }
const PR = { url: 'https://github.com/acme/app/pull/7', number: 7, state: 'OPEN' };
/** GET /api/pr/checks: the watch the test holds in `box.watch` when the request is asked; `box.hold` holds the answer,
 *  `box.fail` answers with a failed read. */
const checksArm = (box) => (u) => {
  if (!u.startsWith('/api/pr/checks')) return null;
  if (box.fail) return Promise.resolve({ ok: false, status: 500, json: async () => ({ error: 'gh failed' }) });
  const body = { checks: box.checks || null, mergeable: box.mergeable || 'MERGEABLE', base: 'main', status: null, watch: box.watch };
  return box.hold ? box.hold.gate.then(() => ok(body)) : ok(body);
};

test('live, cost pause: the row is case 3; a frame with the same figures keeps its button, which resumes past the cap', async () => {
  const { ctx, runId, pid, screen } = await live({ status: 'paused', totalCostUsd: 1.5 }, { run: { status: 'paused', pauseReason: 'cost_pipeline' } });
  const row = needOf(screen);
  assert.equal(row.hidden, false);
  assert.equal(row.dataset.need, 'cost');
  assert.equal(needText(screen), 'Pipeline cost limit reached');
  assert.match(row.querySelector('.rov-need-text').title, /hit \$1\.50 of its/, 'the figures are the tooltip');
  assert.ok(act(screen, 'open-settings'), 'Open Settings');
  const btn = act(screen, 'cost-override');
  assert.equal(btn.disabled, false);
  ctx.dispatch({ type: 'state', runId, id: pid, status: 'paused', totalCostUsd: 1.5 });
  await ctx.settle(6);
  assert.equal(act(screen, 'cost-override'), btn, 'the same node (I2)');
  click(btn);
  await ctx.settle(2);
  app.document.querySelector('#confirm-ok').click();
  await ctx.settle(6);
  const sent = posts(/\/api\/resume$/);
  assert.equal(sent.length, 1, 'one resume');
  assert.equal(JSON.parse(sent[0].opts.body).ignoreCostCap, true);
  // An interrupted run reads the same case, but continuing needs a paused run (D23).
  const halted = await live(null, { run: { status: 'interrupted', pauseReason: 'cost_pipeline' } });
  const hb = act(halted.screen, 'cost-override');
  assert.equal(needOf(halted.screen).dataset.need, 'cost');
  assert.equal(hb.disabled, true);
  assert.equal(hb.title, 'Possible once the run has paused');
  noErrors();
});

test('saved, team cap: Continue past team cap asks in the cap\'s own words, then resumes with pastTeamCap and the reason', async () => {
  for (const [reason, title] of [['cost_total_policy', 'Continue past the team\'s total cap this month?'],
    ['cost_pipeline_policy', 'Continue past the team cap?']]) {
    const arms = (u) => (u === '/api/resume' ? ok({ runId: app.uid('r'), pipelineId: 'unused' }) : null);
    const { pid, screen } = await saved({ status: 'paused', pauseReason: reason }, { pauseReason: reason }, { arms });
    assert.equal(needOf(screen).dataset.need, 'cost', reason);
    const btn = act(screen, 'past-team-cap');
    assert.equal(btn.disabled, false, 'a saved paused run continues at once');
    click(btn);
    await app.settle(2);
    assert.equal(app.document.getElementById('confirm-modal').classList.contains('hidden'), false, `${reason}: the prompt opens first`);
    assert.equal(app.document.getElementById('confirm-title').textContent, title);
    const field = app.document.querySelector('#confirm-fields input');
    field.value = 'release hotfix';
    field.dispatchEvent(new app.window.Event('input', { bubbles: true }));
    app.document.getElementById('confirm-ok').click();
    await app.settle(8);
    const sent = posts(/\/api\/resume$/);
    assert.equal(sent.length, 1, `${reason}: one resume`);
    assert.deepEqual(JSON.parse(sent[0].opts.body), { pipelineId: pid, baseCheck: true, pastTeamCap: true, policyReason: 'release hotfix' });
  }
  noErrors();
});

test('saved, open PR: a click on a Fix conflicts the row is about to replace runs once; the focus lands on the new row', async () => {
  const box = { watch: { watching: false, status: 'idle' }, mergeable: 'CONFLICTING' };
  // POST /api/pr/resolve answers the watch it started.
  const arms = (u) => checksArm(box)(u) || (u === '/api/pr/resolve' ? ok({ watching: true, status: 'fixing', activePipelineId: 'pfix1' }) : null);
  const { pid, screen } = await saved({ status: 'done' }, { pr: { ...PR, mergeable: 'CONFLICTING' } },
    { arms, gh: true, level: 'expert' });
  assert.equal(needOf(screen).dataset.need, 'conflicts');
  assert.match(needText(screen), /^This branch conflicts with main\. The pull request cannot merge/);
  const fix = act(screen, 'fix-conflicts');
  assert.ok(fix, 'case 11 offers Fix conflicts while no watch is fixing it');
  assert.ok(fix.querySelector(':scope > .run-ic'), 'with the run icon (D21)');
  fix.focus();
  box.watch = { watching: true, status: 'fixing', activePipelineId: 'pfix1' };
  box.hold = holder();
  const hold = box.hold;
  app.dispatch({ type: 'pr-watch-changed', projectKey: KEY, pipelineId: pid });
  await app.settle(8);
  assert.equal(act(screen, 'fix-conflicts'), fix, 'while the read is out the row keeps its button');
  box.hold = null;
  hold.release();
  await app.settle(10);
  assert.equal(needOf(screen).dataset.need, 'fixing');
  const fixRun = act(screen, 'fix-run');
  assert.equal(fixRun.getAttribute('href'), `#history/${KEY}/pfix1`);
  assert.equal(app.document.activeElement, fixRun, 'the focus is on the new row\'s first control');
  click(fix);
  await app.settle(6);
  assert.equal(posts(/\/api\/pr\/resolve$/).length, 1, 'the click on the old node runs once');
  // View fix run is a link; while the fix run is live in this tab, its click opens the live page (the head's onFixRun).
  app.dispatch({ type: 'hello', runs: [{ runId: 'rfix1', pipelineId: 'pfix1', title: 'Fix', projectDir: '/tmp/p', status: 'running', kind: 'run', startedAt: '2026-01-01T00:00:00Z' }] });
  await app.settle(4);
  const fixLink = act(screen, 'fix-run');
  fixLink.dispatchEvent(new app.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  await app.settle(4);
  assert.equal(app.window.location.hash, '#running/rfix1', 'the live fix run');
  noErrors();
});

test('saved, open PR: while a PR status re-read is out, a head paint keeps the PR\'s facts, so Fix conflicts stays mid-request', async () => {
  // The server announces the watch (pr-watch-changed) before it answers POST /api/pr/resolve, and the fix run's start
  // brings a pipelines-changed frame: a whole head paint while the PR status is read again. The PR's base (main) is
  // not the run's source branch (ROW.sourceBranch), and the branch's own base check conflicts too.
  const box = { watch: { watching: false, status: 'idle' }, mergeable: 'CONFLICTING' };
  const resolve = holder();
  const arms = (u) => checksArm(box)(u)
    || (u === '/api/pr/resolve' ? resolve.gate.then(() => ok({ watching: true, status: 'fixing', activePipelineId: 'pfix2' })) : null);
  const CONFLICTS = { status: 'conflicts', base: 'main', fileCount: 1, files: ['a.js'], at: new Date().toISOString() };
  const { pid, screen } = await saved({ status: 'done', branch: { ...DETAIL.state.branch, baseCheck: CONFLICTS } },
    { pr: { ...PR, mergeable: 'CONFLICTING' } }, { arms, gh: true, level: 'expert' });
  assert.notEqual(ROW.sourceBranch, 'main');
  const terminal = () => screen.querySelectorAll('[data-head="base-terminal"]').length;
  assert.equal(needOf(screen).dataset.need, 'conflicts');
  assert.match(needText(screen), /^This branch conflicts with main\./);
  assert.equal(terminal(), 0, 'the row\'s menu carries Fix in terminal: the head does not');
  const fix = act(screen, 'fix-conflicts');
  click(fix);
  await app.settle(2);
  assert.equal(fix.disabled, true, 'mid-request');
  box.hold = holder();
  const hold = box.hold;
  app.dispatch({ type: 'pr-watch-changed', projectKey: KEY, pipelineId: pid });
  await app.settle(4);
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  const inWindow = (when) => {
    assert.equal(act(screen, 'fix-conflicts'), fix, `${when}: the same Fix conflicts`);
    assert.equal(fix.disabled, true, `${when}: still mid-request`);
    assert.match(needText(screen), /^This branch conflicts with main\./, `${when}: the PR's base, never the source branch`);
    assert.equal(terminal(), 0, `${when}: Fix in terminal stays in one place`);
  };
  inWindow('while the read is out');
  box.hold = null;
  hold.release();                                            // the re-read answers what the page already shows
  await app.settle(10);
  inWindow('after the read');
  resolve.release();
  await app.settle(10);
  assert.equal(posts(/\/api\/pr\/resolve$/).length, 1, 'one resolve');
  assert.equal(needOf(screen).dataset.need, 'fixing');
  noErrors();
});

test('live, question: the card above the tabs keeps the one primary; the row sums it up and leads to it', async () => {
  const notice = { nodeId: 'n_implementer', executionId: 'x:n_implementer:1', count: 1, cross: false, notable: [{ path: '/etc/hosts', tool: 'Read' }] };
  const pq = { id: 'q1', kind: 'clarify', questions: [{ id: 'a', question: 'Which database should it use?' }, { id: 'b', question: 'Which port?' }] };
  const { ctx, runId, screen } = await live({ ...moment(3), scopeNotices: [notice] }, { run: { pendingQuestion: pq } });
  const row = needOf(screen);
  assert.equal(row.dataset.need, 'question');
  assert.match(needText(screen), /"Which database should it use\?"$/);
  assert.equal(row.querySelector('.rov-need-more').textContent, '+1 more');
  const ask = screen.querySelector('.rd-questions');
  assert.ok(ask && !ask.hidden, 'the question card shows');
  assert.ok(ask.compareDocumentPosition(screen.querySelector('.rd-tabs')) & app.window.Node.DOCUMENT_POSITION_FOLLOWING, 'above the tabs');
  const answer = act(screen, 'answer');
  assert.equal(answer.className, 'btn', 'the row\'s Answer is plain (S12)');
  const primaries = [...screen.querySelectorAll('.btn-primary')].filter((b) => !b.closest('[hidden], .hidden'));
  assert.ok(primaries.length >= 1 && primaries.every((b) => ask.contains(b)), 'the card holds the only primary');
  const proto = ctx.window.Element.prototype;
  const had = Object.getOwnPropertyDescriptor(proto, 'scrollIntoView');
  let jumps = 0;
  proto.scrollIntoView = function () { if (ask.contains(this)) jumps += 1; };
  try {
    click(answer);
    assert.equal(jumps, 1, 'Answer goes to the card');
    assert.ok(ask.contains(app.document.activeElement), 'and the focus is inside it');
  } finally { if (had) Object.defineProperty(proto, 'scrollIntoView', had); else delete proto.scrollIntoView; }
  ctx.dispatch({ type: 'question-resolved', runId, id: 'q1' });
  await ctx.settle(8);
  assert.equal(row.dataset.need, 'scope', 'the scope notice shows once the question is gone');
  assert.equal(needText(screen), '1 step touched 1 file outside the checkout');
  noErrors();
});

test('live, usage limit: Resume at keeps its node and its focus; the minute tick stops once the run resumes', async () => {
  const MIN = 60_000;
  const set = globalThis.setInterval;
  const clear = globalThis.clearInterval;
  const made = [];
  const cleared = new Set();
  const realNow = Date.now;
  globalThis.setInterval = (fn, ms, ...rest) => { const id = set(fn, ms, ...rest); if (ms === 60_000) made.push({ id, fn }); return id; };
  globalThis.clearInterval = (id) => { cleared.add(id); return clear(id); };
  try {
    const t0 = realNow();
    const box = { hold: null };
    const arms = (u) => {
      if (!u.includes('/api/schedules/resume')) return null;
      const answer = () => ok({ runId: 'ticket-1', status: 'scheduled', scheduledFor: new Date(t0 + 125 * MIN).toISOString() });
      return box.hold ? box.hold.gate.then(answer) : answer();
    };
    const { ctx, runId, pid, screen } = await live(moment(3), { arms });
    const before = new Set(made.map((m) => m.id));
    ctx.dispatch({ type: 'done', runId, status: 'paused', reason: 'usage_limit', detail: 'Claude hit its session limit', limitEngine: 'claude',
      limitResetAt: new Date(t0 + 2 * 60 * MIN).toISOString() });
    await ctx.settle(8);
    const row = needOf(screen);
    assert.equal(row.dataset.need, 'usage-limit');
    assert.match(needText(screen), /It resets at/);
    const resume = () => row.querySelector('.limit-resume');
    assert.match(resume().textContent, /^Resume at \d\d:\d\d/);
    assert.equal(resume().dataset.act, 'limit-resume');
    const mine = made.filter((m) => !before.has(m.id));
    assert.equal(mine.length, 1, 'one minute tick while the notice counts down');
    // A minute later the words move on (the reset passed, the one-click time is still ahead): the focus stays on Resume at.
    resume().focus();
    Date.now = () => t0 + 2 * 60 * MIN + MIN;
    mine[0].fn();
    assert.match(needText(screen), /It reset at/);
    assert.equal(app.document.activeElement, resume(), 'the focus is back on Resume at');
    // A click holds the request; a frame meanwhile keeps the same disabled node (I2).
    box.hold = holder();
    const btn = resume();
    click(btn);
    await ctx.settle(2);
    assert.equal(btn.disabled, true);
    ctx.dispatch({ type: 'state', runId, id: pid, status: 'paused' });
    await ctx.settle(6);
    assert.equal(resume(), btn, 'the same node');
    assert.equal(btn.disabled, true, 'still busy');
    box.hold.release();
    await ctx.settle(8);
    assert.equal(posts(/\/api\/schedules\/resume$/).length, 1);
    // The run resumes: the row leaves the notice and the tick stops.
    ctx.dispatch({ type: 'state', runId, id: pid, ...moment(3), status: 'running' });
    await ctx.settle(8);
    assert.notEqual(row.dataset.need, 'usage-limit');
    assert.ok(cleared.has(mine[0].id), 'the minute interval is cleared');
  } finally {
    Date.now = realNow;
    for (const m of made) clear(m.id);
    globalThis.setInterval = set;
    globalThis.clearInterval = clear;
  }
  noErrors();
});

test('saved, kept work: the row is case 2 and the head keeps neither Discard nor Apply to branch', async () => {
  const { screen } = await saved({ status: 'done' }, { retainedWork: retainedRow().retainedWork },
    { detail: { artifacts: [{ kind: 'retained-work-patch', relPath: 'retained-work.patch' }] } });
  assert.equal(needOf(screen).dataset.need, 'kept');
  assert.equal(needText(screen), 'The changes could not be committed.');
  assert.deepEqual([...needOf(screen).querySelectorAll('.rov-need-acts [data-act]')].map((el) => [el.dataset.act, el.className]),
    [['patch', 'rov-link'], ['discard-kept', 'btn'], ['apply-kept', 'btn btn-primary']]);
  assert.equal(screen.querySelector('[data-head="discard-kept"], [data-head="apply-kept"]'), null, 'not in the head (S16)');
  assert.match(screen.querySelector('.rd-route').textContent, /Changes not committed/);
  noErrors();
});

test('failed: Open logs opens the Logs tab; on the saved page only where the Logs tab exists', async () => {
  // Live: case 7's only control, at Advanced (rdGoDetails).
  const run = await live(null, { run: { status: 'error' }, level: 'advanced' });
  assert.equal(needOf(run.screen).dataset.need, 'failed');
  const liveLogs = act(run.screen, 'open-logs');
  assert.equal(liveLogs.dataset.minLevel, 'advanced');
  click(liveLogs);
  await run.ctx.settle(6);
  assert.equal(app.window.location.hash, `#running/${run.runId}/details/logs`, 'the live run\'s Logs tab');
  assert.equal(run.screen.querySelector('.rd-tab.active').dataset.sec, 'logs');
  // Saved: at Expert, and only with a `live-log` artifact (hdGoDetails).
  const bare = await saved({ status: 'error' }, {}, { level: 'expert' });
  assert.equal(needOf(bare.screen).dataset.need, 'failed');
  assert.match(needText(bare.screen), /^The run failed\./);
  assert.equal(act(bare.screen, 'open-logs'), null, 'no Logs tab, no link');
  const logged = await saved({ status: 'error' }, {}, { level: 'expert', detail: { artifacts: [{ kind: 'live-log', relPath: 'live-log.ndjson' }] } });
  assert.ok(act(logged.screen, 'open-logs'), 'a run with a log gets Open logs');
  assert.equal(act(logged.screen, 'open-logs').dataset.minLevel, 'expert');
  click(act(logged.screen, 'open-logs'));
  await app.settle(6);
  assert.equal(app.window.location.hash, `#history/${KEY}/${logged.pid}/details/logs`, 'the saved run\'s Logs tab');
  assert.equal(logged.screen.querySelector('.hd-tab.active').dataset.sec, 'logs');
  noErrors();
});

test('saved, sandbox review: the files to review are case 13, listed under Details', async () => {
  const { screen } = await saved({ status: 'done', execEnv: 'e2b', execEnvReview: [{ path: 'package.json', why: 'npm scripts' }, { nope: 1 }] });
  assert.equal(needOf(screen).dataset.need, 'sandbox-review');
  assert.match(needText(screen), /changed 1 file that run on this machine/);
  click(act(screen, 'details'));
  assert.deepEqual([...needOf(screen).querySelectorAll('.rov-need-details li')].map((li) => li.textContent), ['package.json: npm scripts']);
  noErrors();
});

test('saved, away: the stored answers are case 15, with no night-decisions read', async () => {
  const awayAnswers = [{ questionId: 'c-1', kind: 'clarify', choice: 'S', strategy: 'weights', flagged: true, rationale: 'r',
    questions: [{ id: 'size', question: 'Which size?', choice: 'S' }] }];
  const { screen } = await saved({ status: 'done' }, {}, { detail: { awayAnswers } });
  assert.equal(needOf(screen).dataset.need, 'away');
  assert.match(needText(screen), /^Away mode: /);
  assert.ok(act(screen, 'away-answers'));
  assert.equal(gets(/\/api\/night-decisions/).length, 0);
  assert.equal(screen.querySelector('.rd-away-note'), null, 'no Away note of its own');
  noErrors();
});

test('saved, open PR: failing checks show the Watch switch, which posts; a failed read keeps the words and no switch', async () => {
  const box = { watch: { watching: false, status: 'idle' }, checks: { state: 'failing', total: 3, failed: 1, pending: 0 } };
  const failing = { ...PR, checks: { state: 'failing', total: 3, failed: 1, pending: 0 } };
  const { screen } = await saved({ status: 'done' }, { pr: failing }, { arms: checksArm(box), gh: true });
  assert.equal(needOf(screen).dataset.need, 'checks-failing');
  assert.equal(needText(screen), 'Checks are failing on acme/app#7. With Watch on, Worca fixes them in a fix run.');
  const sw = act(screen, 'watch');
  assert.equal(sw.getAttribute('role'), 'switch');
  click(sw);
  await app.settle(6);
  assert.equal(posts(/\/api\/pr\/watch$/).length, 1);
  const broken = await saved({ status: 'done' }, { pr: failing }, { arms: checksArm({ fail: true }), gh: true });
  assert.equal(needText(broken.screen), 'Checks are failing on acme/app#7.');
  assert.equal(act(broken.screen, 'watch'), null);
  noErrors();
});

/** The chat that follows the saved run, as findFollowingThread reads it: the chat list, then that chat's run links
 *  (the History row's pipeline). */
const CHAT_LIST = '/api/ask/threads?limit=50';
const followArm = (threadId) => (u, _o, box) => (u === CHAT_LIST ? ok({ threads: [{ id: threadId, runLinks: 1 }] })
  : u === `/api/ask/threads/${threadId}` ? ok({ runLinks: ((box && box.rows) || []).map((r) => ({ pipelineId: r.id })) }) : null);

test('saved, watch stopped: Ask for changes posts to the run\'s chat, then opens it', async () => {
  const stopped = { watching: true, status: 'needs-person', reason: 'cap', fixRuns: 2 };
  const box = { watch: stopped, changes: 201 };
  const arms = (u, o, b) => checksArm(box)(u) || followArm('ask_0000abcd')(u, o, b)
    || (/^\/api\/ask\/threads\/ask_0000abcd\/changes$/.test(u)
      ? Promise.resolve({ ok: box.changes < 300, status: box.changes, json: async () => (box.changes < 300 ? { message: {} } : { error: 'a reply is still being written' }) }) : null);
  const { pid, screen } = await saved({ status: 'done' }, { pr: PR }, { arms, gh: true });
  assert.equal(needOf(screen).dataset.need, 'watch-stopped');
  assert.equal(needText(screen), 'Watch stopped after 2 fix runs. Checks still failing.');
  // C13: the page's model reads Needs you from the stopped watch (History rows never carry one).
  assert.equal(screen.querySelector('.hd-header > .run-state-line .run-state-word, .hd-header .run-state-word').textContent, 'Needs you');
  const ask = act(screen, 'ask-changes');
  assert.equal(ask.disabled, false);
  assert.equal(ask.className, 'btn btn-primary');
  click(ask);
  const field = () => needOf(screen).querySelector('.rov-need-details > .ask-changes');
  assert.ok(field(), 'the field opens under the row');
  const input = field().querySelector('input');
  assert.equal(app.document.activeElement, input);
  // A second click while the field is open only focuses it.
  input.blur();
  click(ask);
  assert.equal(field().querySelector('input'), input, 'the same field');
  assert.equal(app.document.activeElement, input);
  // Escape in the field is the field's: the page stays.
  const hash = app.window.location.hash;
  input.value = 'Rename the flag';
  input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  // In the slide layout the History arm sends Escape to the list: the field is exempt.
  const shell = app.document.getElementById('runs-shell');
  const layout = shell.dataset.layout;
  shell.dataset.layout = 'slide';
  try {
    input.dispatchEvent(new app.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await app.settle(2);
  } finally { if (layout === undefined) delete shell.dataset.layout; else shell.dataset.layout = layout; }
  assert.equal(app.window.location.hash, hash, 'Escape keeps the page');
  assert.equal(input.value, 'Rename the flag', 'and the text');
  // A refusal keeps the text and says why.
  box.changes = 409;
  click(field().querySelector('.ask-changes-send'));
  await app.settle(6);
  assert.match(field().querySelector('.ask-changes-err').textContent, /^Not sent: a reply is still being written/);
  assert.equal(input.value, 'Rename the flag');
  box.changes = 201;
  click(field().querySelector('.ask-changes-send'));
  await app.settle(8);
  const sent = posts(/\/api\/ask\/threads\/ask_0000abcd\/changes$/);
  assert.equal(sent.length, 2);
  assert.deepEqual(JSON.parse(sent[1].opts.body), { pipelineId: pid, text: 'Rename the flag' });
  const side = app.document.querySelector('#ask-side');
  assert.ok(app.window.location.hash === '#chat/ask_0000abcd' || (side && !side.hidden), 'the chat opens');

  // No chat follows the run: disabled, and the read is asked once across frames.
  const lone = await saved({ status: 'done' }, { pr: PR }, { arms: (u) => checksArm({ watch: stopped })(u)
    || (u === CHAT_LIST ? ok({ threads: [] }) : null), gh: true });
  const off = act(lone.screen, 'ask-changes');
  assert.equal(off.disabled, true);
  assert.equal(off.title, 'No chat follows this run');
  for (let i = 0; i < 3; i += 1) { app.dispatch({ type: 'pipelines-changed' }); await app.settle(6); }
  const sliceReads = () => gets(/^\/api\/ask\/threads\?limit=50$/).length;   // opening the page emptied app.calls
  assert.equal(sliceReads(), 1, 'one read of the chat list');
  // Opening the run screen again asks again (a chat may follow it by now).
  app.go('new');
  await app.settle(4);
  app.go(`history/${KEY}/${lone.pid}/details/overview`);
  await app.settle(10);
  assert.equal(sliceReads(), 2, 'a null is dropped when a run screen opens again');
  noErrors();
});

test('saved, Ask for changes: half-typed words survive a History reload and a watch change', async () => {
  const stopped = { watching: true, status: 'needs-person', reason: 'cap', fixRuns: 1 };
  const box = { watch: stopped };
  const arms = (u, o, b) => checksArm(box)(u) || followArm('ask_0000abce')(u, o, b);
  const { pid, screen } = await saved({ status: 'done' }, { pr: PR }, { arms, gh: true });
  click(act(screen, 'ask-changes'));
  const input = needOf(screen).querySelector('.ask-changes input');
  input.value = 'half-typ';
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  box.hold = holder();
  const hold = box.hold;
  app.dispatch({ type: 'pr-watch-changed', projectKey: KEY, pipelineId: pid });
  await app.settle(6);
  app.dispatch({ type: 'pipelines-changed' });               // a whole head paint while the PR status is read again
  await app.settle(10);
  // The row keeps the watch the page showed: hidden, it would take the field (and in a browser its focus) with it.
  assert.equal(needOf(screen).hidden, false, 'the row stays while the read is out');
  assert.equal(needOf(screen).dataset.need, 'watch-stopped');
  assert.equal(screen.querySelector('.hd-header .run-state-word').textContent, 'Needs you', 'the page model keeps the watch too (C13)');
  app.dispatch({ type: 'state', runId: app.uid('r'), id: app.uid('p'), status: 'running' });
  await app.settle(6);
  box.hold = null;
  hold.release();
  await app.settle(10);
  assert.ok(input.isConnected, 'the field stays');
  assert.equal(input.value, 'half-typ');
  assert.equal(app.document.activeElement, input);
  noErrors();
});

test('levels: the Watch switch shows at Simple; Fix in terminal never does', async () => {
  const box = { watch: { watching: false, status: 'idle' } };
  const failing = { ...PR, checks: { state: 'failing', total: 3, failed: 1, pending: 0 } };
  const simple = await saved({ status: 'done' }, { pr: failing }, { arms: checksArm(box), gh: true, level: 'simple' });
  assert.ok(act(simple.screen, 'watch'), 'the row\'s Watch switch is Simple (D5)');
  const CONFLICTS = { status: 'conflicts', base: 'feat/log-ux', fileCount: 2, files: ['a.js', 'b.js'], at: new Date().toISOString() };
  const branch = { ...DETAIL.state.branch, baseCheck: CONFLICTS };
  for (const row of [{ pr: { ...PR, mergeable: 'CONFLICTING' } }, {}]) {
    const { screen } = await saved({ status: 'done', branch }, row, { arms: checksArm(box), gh: true, level: 'simple' });
    // Neither a button nor a split's menu that would hold it (the row's and the head's carets).
    const terminal = [...screen.querySelectorAll('[data-act="base-terminal"], [data-head="base-terminal"], [data-act$="-more"], [data-head$="-more"]')];
    assert.deepEqual(terminal.map((el) => el.dataset.act || el.dataset.head), [], `no Fix in terminal at Simple (${row.pr ? 'with' : 'without'} a PR)`);
    if (row.pr) assert.ok(act(screen, 'fix-conflicts'), 'the PR\'s Fix conflicts is the row\'s');
  }
  noErrors();
});

test('saved, base conflict and no PR: a level change shows and hides the conflicts row', async () => {
  const CONFLICTS = { status: 'conflicts', base: 'feat/log-ux', fileCount: 2, files: ['a.js', 'b.js'], at: new Date().toISOString() };
  const { screen } = await saved({ status: 'done', branch: { ...DETAIL.state.branch, baseCheck: CONFLICTS } }, {}, { level: 'simple' });
  assert.notEqual(needOf(screen).dataset.need, 'conflicts', 'Simple offers no fix');
  setLevel('advanced');
  await app.settle(4);
  assert.equal(needOf(screen).dataset.need, 'conflicts');
  assert.equal(needText(screen), 'This branch conflicts with feat/log-ux.');
  assert.ok(act(screen, 'base-pipeline').querySelector(':scope > .run-ic'), 'Fix conflicts keeps the run icon (D21)');
  assert.ok(act(screen, 'base-pipeline-more'));
  setLevel('simple');
  await app.settle(4);
  assert.notEqual(needOf(screen).dataset.need, 'conflicts');
  noErrors();
});

test('saved, quiescent: a v2 run that drained without End says so in the row (case 16); the Overview has no note of its own', async () => {
  const quiet = await saved({ ...moment(7), status: 'done', endReached: false });
  assert.equal(needOf(quiet.screen).dataset.need, 'warnings');
  assert.equal(needText(quiet.screen), 'finished at quiescence: End not reached');
  assert.equal(quiet.screen.querySelector('.hd-ov-note'), null, 'the quiescence note went into the row');
  const ended = await saved(moment(7));
  assert.notEqual(needOf(ended.screen).dataset.need, 'warnings', 'a run that reached End has no warning');
  noErrors();
});

test('live, away: answers stored before the page opened land in the row when their read answers', async () => {
  const box = { hold: holder() };
  const decisions = [{ questionId: 'c-1', kind: 'clarify', choice: 'S', strategy: 'weights', flagged: false, rationale: 'r' }];
  const arms = (u) => (u.startsWith('/api/night-decisions') ? box.hold.gate.then(() => ok({ decisions })) : null);
  const { ctx, screen } = await live(moment(3), { arms });
  assert.notEqual(needOf(screen).dataset.need, 'away', 'nothing read yet');
  box.hold.release();
  await ctx.settle(6);
  assert.equal(needOf(screen).dataset.need, 'away');
  assert.match(needText(screen), /^Away mode: 1 answer while you were away/);
  noErrors();
});

test('the row\'s words for the states the canvas does not draw (C12), and the gates its controls keep', async () => {
  // Interrupted with no reason: case 6's own words, never the plain pause's.
  const halted = await live(null, { run: { status: 'interrupted' } });
  assert.equal(needOf(halted.screen).dataset.need, 'paused');
  assert.equal(needText(halted.screen), 'Interrupted mid-step. Resume continues from here.');
  // A failed run names the stepper's label of its last failed row, never the raw id.
  const failed = await saved(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [] }));
  assert.equal(needOf(failed.screen).dataset.need, 'failed');
  assert.equal(needText(failed.screen), 'Implementation failed.', 'its rows carry no end time: no Finished at');
  // A step's own stop is answered on its card only: the row's summary has no Answer.
  const stop = await live(moment(3), { run: { pendingQuestion: { id: 'q9', kind: 'clarify', stop: true, questions: [{ id: 'a', question: 'Go on?' }] } } });
  assert.equal(needOf(stop.screen).dataset.need, 'question');
  assert.equal(act(stop.screen, 'answer'), null);
  // A usage limit on a run that is not paused (interrupted): the words, but no Resume at and no engine switch.
  const reset = new Date(Date.now() + 2 * 3600_000).toISOString();
  const notPaused = await live(null, { run: { status: 'interrupted', pauseReason: 'usage_limit', pauseDetail: 'Codex hit its session limit',
    limitEngine: 'codex', limitResetAt: reset } });
  assert.equal(needOf(notPaused.screen).dataset.need, 'usage-limit');
  assert.match(needText(notPaused.screen), /^Paused: /);
  assert.equal(needOf(notPaused.screen).querySelector('.limit-resume, .rd-ov-switch, .rd-ov-model'), null);
  // The saved page: a usage-limit pause that cannot resume (archived) shows the words and no Resume at.
  const archived = await saved({ status: 'paused', pauseReason: 'usage_limit', pauseDetail: 'Claude hit its session limit', limitEngine: 'claude',
    limitResetAt: reset, archivedAt: '2026-08-18T00:00:00Z' }, { pauseReason: 'usage_limit' });
  assert.equal(needOf(archived.screen).dataset.need, 'usage-limit');
  assert.equal(needOf(archived.screen).querySelector('.limit-resume'), null, 'an archived run cannot resume');
  noErrors();
});

test('saved, open PR: a Watch flip in flight ignores a second click', async () => {
  const box = { watch: { watching: false, status: 'idle' } };
  const hold = holder();
  const failing = { ...PR, checks: { state: 'failing', total: 3, failed: 1, pending: 0 } };
  const arms = (u, o) => checksArm(box)(u) || (u === '/api/pr/watch' ? hold.gate.then(() => ok({ watching: true, status: 'idle' })) : null);
  const { screen } = await saved({ status: 'done' }, { pr: failing }, { arms, gh: true });
  const sw = act(screen, 'watch');
  click(sw);
  await app.settle(2);
  assert.equal(sw.getAttribute('aria-disabled'), 'true', 'busy');
  click(sw);
  await app.settle(2);
  hold.release();
  await app.settle(6);
  assert.equal(posts(/\/api\/pr\/watch$/).length, 1, 'one POST');
  noErrors();
});

test('live, an ended run seen only through hello: the row reads its end step, warnings and scope from the saved state (S15)', async () => {
  // The hello carries no stepper and no ledger; the saved /api/runs/:pid state (rdLoadData) has both, and the notices.
  const savedAs = (state) => (pid) => ({ [pid]: { state: { id: pid, ...state }, results: null } });
  const failed = await live(null, { run: { status: 'error', projectDir: '/tmp/p' },
    runData: savedAs(at(pipeline(), 'x:n_implementer:1:p1t2', { row: 'error', status: 'error', active: [] })) });
  assert.equal(needOf(failed.screen).dataset.need, 'failed');
  assert.equal(needText(failed.screen), 'Implementation failed.', 'the saved ledger\'s failed step, by its stepper label');
  assert.deepEqual(nowFacts(failed.screen), { title: 'Where it stopped', count: ['', true], rows: [['Implementation', null, 'Failed', false]] },
    'Now reads the saved ledger too');
  const warned = await live(null, { run: { status: 'done', projectDir: '/tmp/p' },
    runData: savedAs({ ...moment(7), warnings: ['The reviewer skipped two files.'] }) });
  assert.equal(needOf(warned.screen).dataset.need, 'warnings');
  assert.equal(needText(warned.screen), 'The reviewer skipped two files.');
  assert.deepEqual(resultRows(warned.screen), [['workflow', '8 tasks done', '']], 'Result counts the saved ledger\'s tasks');
  const notice = { nodeId: 'n_implementer', executionId: 'x:n_implementer:1', count: 1, cross: false, notable: [{ path: '/etc/hosts', tool: 'Read' }] };
  const scoped = await live(null, { run: { status: 'done', projectDir: '/tmp/p' }, runData: savedAs({ ...moment(7), scopeNotices: [notice] }) });
  assert.equal(needOf(scoped.screen).dataset.need, 'scope');
  assert.equal(needText(scoped.screen), '1 step touched 1 file outside the checkout');
  noErrors();
});

test('saved, a run in this tab fresher than its History row: the row follows the tab\'s run', async () => {
  // History still says running; the run failed in this tab (its done frame came before pipelines-changed).
  const { pid, screen } = await saved(at(pipeline(), 'x:n_implementer:1:p1t2'));
  const runId = app.uid('r');
  app.dispatch({ type: 'hello', runs: [{ runId, pipelineId: pid, title: 'Demo run', projectDir: '/tmp/proj', status: 'running', kind: 'run',
    startedAt: '2026-01-01T00:00:00Z' }] });
  await app.settle(6);
  assert.equal(needOf(screen).hidden, true, 'a working run needs nothing');
  app.dispatch({ type: 'done', runId, status: 'error' });
  await app.settle(8);
  assert.equal(needOf(screen).dataset.need, 'failed', 'the tab\'s run, not the row\'s running');
  assert.match(needText(screen), /^The run failed\./);
  // A whole repaint (the row still says running): Now reads the status the page shows, the tab's run's end.
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(8);
  assert.equal(nowFacts(screen).title, 'Where it stopped', 'Now follows the tab\'s run, not the loaded running');
  noErrors();
});

test('saved, a run in this tab: Now and Result follow the run the head reads, and its end loads the detail again', async () => {
  // The page loaded while the run refined; the tab's run moved on to building, then finished. The head reads the tab's
  // run, so the cards do too; once the row says done the detail is loaded again for the results.
  const late = { pid: '', detail: null };
  const { ctx, pid, rec } = await saved(moment(1), {}, {
    arms: (u) => (late.detail && u.split('?')[0] === `/api/history/${KEY}/${late.pid}` ? ok(late.detail) : null) });
  late.pid = pid;
  const detailGets = () => gets(new RegExp(`^/api/history/${KEY}/${pid}(\\?|$)`)).length;
  assert.equal(detailGets(), 1);
  assert.deepEqual(nowFacts(savedScreen()).rows.map((r) => r[0]), ['Refine Plan'], 'the load\'s step');
  const runId = app.uid('r');
  app.dispatch({ type: 'hello', runs: [{ runId, pipelineId: pid, title: 'Demo run', projectDir: '/tmp/proj', status: 'running', kind: 'run',
    startedAt: '2026-01-01T00:00:00Z' }] });
  app.dispatch({ type: 'state', runId, id: pid, ...moment(3) });
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  assert.equal(headlineOf(savedScreen())[0], 'Building', 'the head reads the tab\'s run');
  assert.deepEqual(nowFacts(savedScreen()).rows.map((r) => r[0]), ['Implementation'], 'Now reads it too');
  // The run ends in this tab before its row catches up: Now hides and Result counts the tab's run's tasks (no results yet).
  app.dispatch({ type: 'state', runId, id: pid, ...moment(7) });
  app.dispatch({ type: 'done', runId, status: 'done' });
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  assert.equal(detailGets(), 1, 'the row still says running');
  assert.equal(nowOf(savedScreen()).hidden, true, 'the tab\'s run finished its work');
  assert.deepEqual(resultRows(savedScreen()), [['workflow', '8 tasks done', '']]);
  // The row catches up: the detail is loaded again, and Result shows the verdict and the files.
  ctx.box.rows = [{ ...rec, status: 'done' }];
  late.detail = { ...DETAIL, results: { summary: SUMMARY, keyThingsToCheck: [] }, state: { ...DETAIL.state, id: pid, ...moment(7) } };
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(12);
  assert.equal(detailGets(), 2, 'a working load met a finished row: loaded again');
  assert.equal(nowOf(savedScreen()).hidden, true);
  assert.deepEqual(resultRows(savedScreen()), [['', 'No blocking issues flagged', ''], ['workflow', '8 tasks done', ''], ['diff', '5 files changed', '']]);
  noErrors();
});

test('saved, a parked run in this tab under a row that ended: Now reads the row\'s end', async () => {
  // A stop from another tab or the CLI reaches only the row; the tab's paused run never hears of it (hdShownStatus).
  const paused = at(pipeline(), 'x:n_implementer:1:p1t3', { row: 'paused', status: 'paused', active: [] });
  const late = { pid: '', detail: null };
  const { ctx, pid, rec } = await saved(paused, {}, {
    arms: (u) => (late.detail && u.split('?')[0] === `/api/history/${KEY}/${late.pid}` ? ok(late.detail) : null) });
  late.pid = pid;
  const runId = app.uid('r');
  app.dispatch({ type: 'hello', runs: [{ runId, pipelineId: pid, title: 'Demo run', projectDir: '/tmp/proj', status: 'paused', kind: 'run',
    startedAt: '2026-01-01T00:00:00Z' }] });
  app.dispatch({ type: 'state', runId, id: pid, ...paused });
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(10);
  assert.deepEqual(nowFacts(savedScreen()), { title: 'Paused here', count: ['1 agent', false], rows: [['Implementation', null, 'Paused', false]] });
  ctx.box.rows = [{ ...rec, status: 'stopped' }];
  late.detail = { ...DETAIL, state: { ...DETAIL.state, id: pid, ...paused, status: 'stopped' } };
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(12);
  assert.equal(app.window.__np.getRun(runId).status, 'paused', 'the tab\'s run never heard of the stop');
  assert.deepEqual(nowFacts(savedScreen()), { title: 'Where it stopped', count: ['', true], rows: [['Implementation', null, 'Stopped', false]] });
  noErrors();
});

test('saved, live in this tab: a waiting question is case 1, and its plain Answer opens the run\'s live page', async () => {
  // The History route never hands a live pipeline to #running: the saved page shows its live run (paintHdLive).
  const { pid, screen } = await saved({ status: 'running' });
  const runId = app.uid('r');
  const pq = { id: 'q1', kind: 'clarify', questions: [{ id: 'a', question: 'Which database should it use?' }] };
  app.dispatch({ type: 'hello', runs: [{ runId, pipelineId: pid, title: 'Demo run', projectDir: '/tmp/proj', status: 'running', kind: 'run',
    startedAt: '2026-01-01T00:00:00Z', pendingQuestion: pq }] });
  await app.settle(8);
  assert.equal(app.window.location.hash, `#history/${KEY}/${pid}/details/overview`, 'still the saved page');
  assert.equal(needOf(screen).dataset.need, 'question');
  assert.match(needText(screen), /"Which database should it use\?"$/);
  // Now reads the tab's run and its question (a saved state has none): the step in flight is the one asking.
  app.dispatch({ type: 'state', runId, id: pid, ...moment(1) });
  app.dispatch({ type: 'pipelines-changed' });
  await app.settle(8);
  assert.deepEqual(nowFacts(savedScreen()).rows, [['Refine Plan', null, 'Asking', false]]);
  const answer = act(savedScreen(), 'answer');
  assert.equal(answer.className, 'btn', 'a plain Answer (S12)');
  click(answer);
  assert.equal(app.window.location.hash, `#running/${runId}`, 'the run\'s live page (rdHash)');
  await app.settle(6);
  noErrors();
});
