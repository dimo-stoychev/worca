// test/ui-settings-keep-edits.test.mjs
// FEAT-1 (#1481): a settings-changed frame (another card saved, the theme or screen saver switched,
// another tab, the CLI) repaints every Settings card from the stored values, EXCEPT a card with
// unsaved edits: that card keeps all its fields and its Save stays active, with no message.
// The REAL app.js against the REAL index.html under jsdom, booted once for the file (useSharedApp). Every card is
// edited in one page, then the frame arrives, so one test checks each card type (and several cards dirty at once).
// The app outlives a test, and a dirty card is exactly what it refuses to repaint: cleanPage() undoes what a test
// typed, puts the stored settings back, and fails if any card is still dirty.
// R-po-5's "Chat runs" has no card on this page: the global Settings page holds no Chat-runs card with a
// Save button (its source-branch card is per project; the chat links and role cards save on pick and have
// no unsaved state). The 15 cards with a Save button here, plus Away, are every card that can hold edits.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { edit as editNode, lastToast } from './helpers/feedback.mjs';
import { checkRows } from './helpers/rows.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { resolveNightConfig } from '../src/core/night/config.mjs';

const CATALOG = [
  { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: ['medium', 'high', 'xhigh', 'max'] },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', efforts: ['medium', 'high', 'xhigh', 'max'] },
];

const storedSettings = () => ({
  root: '', projectsRoot: '/p/stored', projectsRootDefault: '/home/me', default: '/home/me',
  pipelineCostLimitUsd: null, totalCostLimitUsd: 50, costLimitResetPeriod: 'weekly',
  askMaxTurns: 40, askMaxBudgetUsd: 2,
  schedule: { ifMissed: 'run', graceMin: 60, maxFailures: 3 },
  tagDimensions: [], enforceTags: true,
  sync: { beforeRun: true, onDiverged: 'ask', remote: 'origin', refreshMinutes: 30 },
  networkWait: { enabled: true, maxWaitMin: 240 },
  runLimits: { maxConcurrentRuns: 3, testWorkers: null, keepRunsDays: 7 },
  smartNaming: { suggestTitle: true, suggestBranch: true, addRunId: false, trigger: 'debounce', pattern: '{type}/{slug}', types: ['fix'] },
  autoGeneratePrDescription: false,
  actions: { keep: 'never' },
  debugSpawnEnabled: false,
  execEnv: 'local', e2bMaxSandboxes: 4, dockerSandbox: { memory: '4g' },
  workspaceScan: { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' },
  workspaceScanDefault: { scanModel: 'claude-sonnet-5', scanEffort: 'medium', agentModel: 'sonnet', agentEffort: 'medium' },
  nightMode: {}, nightModeToggle: 'auto',
  chat: { notify: {}, channels: {} },
  app: {},
});

// What the server holds. gates: a path -> promise the fetch waits for, so a test can type while a card's paint is in
// flight. Each test starts from a new one (cleanPage).
const storedBox = () => ({ settings: storedSettings(), awayTimeZone: 'UTC', awayToggle: 'auto', gates: {} });
let box = storedBox();
let posts = [];
let awayReads = 0;

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
function fetchHandler(u, opts) {
  const path = u.split('?')[0];
  const method = (opts.method || 'GET').toUpperCase();
  if (path.endsWith('/api/settings')) {
    if (method === 'POST') {
      const body = JSON.parse(opts.body);
      posts = [...posts, body];
      box = { ...box, settings: { ...box.settings, ...body } };
    }
    return ok({ ...box.settings });
  }
  if (path.endsWith('/api/away-mode')) {
    awayReads += 1;
    const user = { timeZone: box.awayTimeZone };
    const inherited = resolveNightConfig({});
    return ok({ config: resolveNightConfig({ user }).config, sources: {}, inherited, toggle: box.awayToggle, user, project: null });
  }
  const gate = Object.entries(box.gates).find(([p]) => path.endsWith(p))?.[1];
  if (gate && method === 'GET') {
    const body = path.endsWith('/api/chat/status') ? { channels: [] } : { config: { steps: {}, customModels: [] }, models: CATALOG };
    return gate.then(() => ({ ok: true, status: 200, json: async () => body }));
  }
  if (path.endsWith('/api/budget'))
    return ok({ pipelineLimitUsd: null, totalLimitUsd: 50, resetPeriod: 'weekly', windowStartMs: 0, windowEndMs: 0, msUntilReset: 0, windowSpendUsd: 0, allTimeSpendUsd: 0, remainingUsd: 50, blocked: false });
  if (path.includes('/api/projects')) return ok({ projects: [] });
  return ok({ config: { steps: {}, customModels: [] }, models: CATALOG, efforts: ['medium', 'high'], channels: [] });
}

const app = useSharedApp({ before, beforeEach, after }, {
  fetchHandler, resetHash: 'settings',
  // app.js makes its own `new Event(…)` (the tags editor), which jsdom takes only from its own window.
  setup: (window) => Object.defineProperty(globalThis, 'Event', { value: window.Event, configurable: true, writable: true }),
});
const $ = (sel) => app.document.querySelector(sel);
const settle = (n = 6) => app.settle(n);
const frame = async () => { app.recv({ type: 'settings-changed' }); await settle(); };
/** A change stored elsewhere (another card, tab or the CLI): the server has it, this page has not read it yet. */
const storeElsewhere = (patch) => { box = { ...box, settings: { ...box.settings, ...patch } }; };

// Every control a test typed in, with the value it showed before: cleanPage puts them back.
let typedIn = [];
function edit(node, value) {
  typedIn = [...typedIn, { node, was: shown(node) }];
  editNode(app.window, node, value);
}

async function cleanPage() {
  // Undo only in cards still dirty: a saved card is clean on what it saved, and the frame below repaints it.
  for (const { node, was } of [...typedIn].reverse()) {
    const card = node.closest('section.card');
    if (card && dirtyMarkShown(card)) editNode(app.window, node, was);
  }
  typedIn = [];
  delete $('#night-mode-host').dataset.dirty;    // the Away form's own unsaved flag, which a put-back value leaves set
  // A Save shows "Saved" for 2 s and does not go grey meanwhile: end that now, as toIdle would.
  for (const btn of app.document.querySelectorAll('section.card [data-fb-state="done"]')) btn.removeAttribute('data-fb-state');
  box = storedBox();
  await frame();
  for (const save of [...CARDS.map((c) => c.save), 'nightModeSave']) {
    assert.equal(dirtyMarkShown(cardOf(save)), false, `${save}: the card starts the test clean`);
    assert.equal($(`#${save}`).disabled, true, `${save}: Save starts the test grey`);
  }
  posts = [];
  awayReads = 0;
}
beforeEach(cleanPage);

// What a person types into a control: a value that differs from the one it shows.
function typedValue(node) {
  if (node.type === 'checkbox') return !node.checked;
  if (node.tagName === 'SELECT') return [...node.options].map((o) => o.value).find((v) => v !== node.value);
  return node.type === 'number' ? '17' : 'typed-by-the-user';
}
const shown = (node) => (node.type === 'checkbox' ? node.checked : node.value);

// One row per Settings card type: the control the person edits, a control they leave alone, and the
// stored change that lands "elsewhere" (a repaint would write it over the card).
const chatEv = (n) => app.document.querySelectorAll('#chat-settings-host input.chat-ev')[n];
const CARDS = [
  { name: 'General', save: 'settingsSave', edit: () => $('#settingsRoot'), rest: () => $('#settingsProjectsRoot'), elsewhere: () => ({ projectsRoot: '/p/elsewhere' }) },
  { name: 'Budget', save: 'budgetSave', edit: () => $('#budgetPerPipeline'), rest: () => $('#budgetTotal'), elsewhere: () => ({ totalCostLimitUsd: 99 }) },
  { name: 'Runs', save: 'runLimitsSave', edit: () => $('#runLimitsMaxRuns'), rest: () => $('#runLimitsKeepDays'), elsewhere: (s) => ({ runLimits: { ...s.runLimits, keepRunsDays: 30 } }) },
  { name: 'Network wait', save: 'networkWaitSave', edit: () => $('#networkWaitEnabled'), rest: () => $('#networkWaitMaxMin'), elsewhere: () => ({ networkWait: { enabled: true, maxWaitMin: 480 } }) },
  { name: 'Smart naming', save: 'smartNamingSave', edit: () => $('#smartNamingPattern'), rest: () => $('#smartNamingTrigger'), elsewhere: (s) => ({ smartNaming: { ...s.smartNaming, trigger: 'manual' } }) },
  { name: 'Ask limits', save: 'askLimitsSave', edit: () => $('#askMaxTurns'), rest: () => $('#askMaxBudgetUsd'), elsewhere: () => ({ askMaxBudgetUsd: 5 }) },
  { name: 'Schedule defaults', save: 'schedDefaultsSave', edit: () => $('#schedMaxFailures'), rest: () => $('#schedGraceMin'), elsewhere: (s) => ({ schedule: { ...s.schedule, graceMin: 120 } }) },
  { name: 'Tag dimensions', save: 'tagDimsSave', edit: () => $('#tagsEnforce'), rest: null, elsewhere: () => ({ enforceTags: true }) },
  { name: 'Sync', save: 'syncDefaultsSave', edit: () => $('#syncDefRemote'), rest: () => $('#syncDefOnDiverged'), elsewhere: (s) => ({ sync: { ...s.sync, onDiverged: 'fail' } }) },
  { name: 'Chat', save: 'chatSettingsSave', edit: () => chatEv(0), rest: () => chatEv(1), elsewhere: () => ({ chat: { notify: {}, channels: {} } }) },
  { name: 'Pull requests', save: 'prSettingsSave', edit: () => $('#prAutoDescribe'), rest: null, elsewhere: () => ({ autoGeneratePrDescription: false }) },
  { name: 'Actions', save: 'act-save', edit: () => $('#act-max'), rest: () => $('#act-keep'), elsewhere: () => ({ actions: { keep: 'until-pr' } }) },
  { name: 'Execution environment', save: 'e2b-settings-save', edit: () => $('#e2b-max-sandboxes'), rest: () => $('#docker-memory'), elsewhere: () => ({ dockerSandbox: { memory: '8g' } }) },
  { name: 'Workspace scan models', save: 'wsScanModelsSave', edit: () => $('#wsScanModel'), rest: () => $('#wsAgentEffort'), elsewhere: (s) => ({ workspaceScan: { ...s.workspaceScan, agentEffort: 'high' } }) },
  { name: 'Debug spawn', save: 'debugSpawnSave', edit: () => $('#debugSpawnEnabled'), rest: null, elsewhere: () => ({ debugSpawnEnabled: false }) },
];

const toasts = () => app.document.querySelectorAll('#toasts > .toast').length;
const cardOf = (saveId) => app.document.getElementById(saveId).closest('section.card');
const dirtyMarkShown = (card) => card.querySelector('.dirty-mark')?.hidden === false;

test('every Settings card with unsaved edits keeps them, untouched fields too, through settings-changed frames (R-po-1, 3, 5, 8, 9)', async () => {
  const typedCards = [];
  for (const c of CARDS) {
    const target = c.edit();
    assert.ok(target, `${c.name}: the edited control exists`);
    const typed = typedValue(target);
    edit(target, typed);
    typedCards.push({ typed, restShown: c.rest ? shown(c.rest()) : null });
  }
  // The Away card: edited like a person does, through its own form.
  const strategy = $('#night-mode-host .night-strategy');
  assert.ok(strategy, 'the Away form is painted');
  const awayTyped = typedValue(strategy);
  edit(strategy, awayTyped);
  const awayZone = $('#night-mode-host [data-field="timeZone"]');
  const awayZoneShown = awayZone.value;
  const toastsBefore = toasts();
  for (const c of CARDS) assert.equal($(`#${c.save}`).disabled, false, `${c.name}: Save is active after typing`);

  // Several frames in a row, each with stored values that differ from every card's fields.
  for (const c of CARDS) storeElsewhere(c.elsewhere(box.settings));
  box = { ...box, awayTimeZone: 'Asia/Tokyo' };
  await frame();
  await frame();
  await settle();

  await checkRows([
    ...CARDS.map((c, i) => ({ name: c.name, run: () => {
      const target = c.edit();
      assert.equal(shown(target), typedCards[i].typed, 'the typed value is still shown');
      if (c.rest) assert.equal(shown(c.rest()), typedCards[i].restShown, 'a field the person did not touch keeps what it showed');
      assert.equal($(`#${c.save}`).disabled, false, 'Save stays active');
      assert.equal(dirtyMarkShown(cardOf(c.save)), true, 'the card still reads as unsaved');
      assert.equal(cardOf(c.save).querySelector('.card-alert'), null, 'no message in the card');
    } })),
    { name: 'Away', run: () => {
      assert.equal($('#night-mode-host .night-strategy').value, awayTyped);
      assert.equal($('#night-mode-host [data-field="timeZone"]').value, awayZoneShown);
      assert.equal($('#nightModeSave').disabled, false);
    } },
    { name: 'no message anywhere on the page', run: () => assert.equal(toasts(), toastsBefore) },
  ]);
});

test('a card without unsaved edits shows the newly stored values and stays clean (R-po-4)', async () => {
  assert.equal($('#budgetTotal').value, '50');
  storeElsewhere({ totalCostLimitUsd: 99, networkWait: { enabled: true, maxWaitMin: 480 } });
  await frame();
  assert.equal($('#budgetTotal').value, '99');
  assert.equal($('#networkWaitMaxMin').value, '480');
  assert.equal($('#budgetSave').disabled, true);
  assert.equal($('#networkWaitSave').disabled, true);
});

test('saving a card never cleans another card with unsaved edits; the saved card shows its values (R-po-2, 6, 11)', async () => {
  edit($('#budgetPerPipeline'), '25');
  edit($('#runLimitsMaxRuns'), '6');
  edit($('#networkWaitMaxMin'), '480');
  posts = [];
  $('#networkWaitSave').click();
  await settle();
  await frame();                                 // the broadcast the save caused
  assert.equal(posts.length, 1);
  assert.equal($('#networkWaitMaxMin').value, '480', 'the saved card shows what was saved');
  assert.equal(dirtyMarkShown(cardOf('networkWaitSave')), false, 'and is clean');
  assert.equal($('#budgetPerPipeline').value, '25');
  assert.equal($('#budgetSave').disabled, false);
  assert.equal($('#runLimitsMaxRuns').value, '6');
  assert.equal($('#runLimitsSave').disabled, false);

  // A kept card still saves normally: its typed values are stored, shown, and Save goes grey.
  posts = [];
  $('#budgetSave').click();
  await settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].pipelineCostLimitUsd, 25);
  assert.equal(box.settings.pipelineCostLimitUsd, 25);
  assert.equal($('#budgetPerPipeline').value, '25');
  assert.equal(dirtyMarkShown(cardOf('budgetSave')), false, 'the saved card is clean');
});

test('a card saved in another tab keeps this tab\'s edits, and this tab\'s Save then wins without a warning (R-po-10)', async () => {
  edit($('#budgetPerPipeline'), '25');
  storeElsewhere({ pipelineCostLimitUsd: 10 });      // the other tab's save of the same card
  await frame();
  assert.equal($('#budgetPerPipeline').value, '25');
  assert.equal($('#budgetSave').disabled, false);
  posts = [];
  const toastsBefore = toasts();
  $('#budgetSave').click();
  await settle();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].pipelineCostLimitUsd, 25, 'this tab\'s value is what is posted');
  assert.equal(box.settings.pipelineCostLimitUsd, 25);
  assert.equal($('#budgetPerPipeline').value, '25');
  assert.equal(cardOf('budgetSave').querySelector('.card-alert'), null);
  assert.equal(toasts(), toastsBefore + 1, 'one new toast');
  assert.deepEqual(lastToast(app.document), { tone: 'ok', title: 'Saved', detail: '', action: '' },
    'and it is the Saved one, not a warning');
});

test('the Away card keeps its form but its status summary still refreshes (R-po-7)', async () => {
  const strategy = $('#night-mode-host .night-strategy');
  const typed = typedValue(strategy);
  edit(strategy, typed);
  const summaryBefore = $('#night-mode-host .away-summary').textContent;
  awayReads = 0;
  box = { ...box, awayTimeZone: 'Asia/Tokyo', awayToggle: 'on' };   // "I'm away now" was pressed elsewhere: the summary line says so
  await frame();
  assert.ok(awayReads > 0, 'the Away body is read again');
  assert.notEqual($('#night-mode-host .away-summary').textContent, summaryBefore, 'the status summary is refreshed');
  assert.equal($('#night-mode-host .night-strategy').value, typed);
  assert.equal($('#nightModeSave').disabled, false);
});

test('editing a value back to the stored one makes the card clean again, so a frame refreshes it', async () => {
  edit($('#budgetTotal'), '77');
  edit($('#budgetTotal'), '50');
  assert.equal($('#budgetSave').disabled, true);
  storeElsewhere({ totalCostLimitUsd: 99 });
  await frame();
  assert.equal($('#budgetTotal').value, '99');
});

test('a card edited while its own paint awaits a fetch keeps the edit (Chat, Workspace scan models)', async () => {
  const gateOn = (path) => {
    let release;
    const gate = new Promise((r) => { release = r; });
    box = { ...box, gates: { [path]: gate } };
    return () => { box = { ...box, gates: {} }; release(); };
  };
  // loadSettings awaits the Workspace scan paint before it starts the Chat paint, so each card gets its own
  // frame: the gate parks that card's paint on its fetch while the card is still clean, then the person types.
  const releaseChat = gateOn('/api/chat/status');
  await frame();
  const ev = chatEv(0);
  const evTyped = !ev.checked;
  edit(ev, evTyped);
  releaseChat();
  await settle();
  assert.equal(chatEv(0).checked, evTyped, 'Chat keeps the typed switch');
  assert.equal($('#chatSettingsSave').disabled, false);

  const releaseScan = gateOn('/api/config');
  await frame();
  const effort = $('#wsAgentEffort');
  const effortTyped = [...effort.options].map((o) => o.value).find((v) => v !== effort.value);
  edit(effort, effortTyped);
  releaseScan();
  await settle();
  assert.equal($('#wsAgentEffort').value, effortTyped, 'Workspace scan models keeps the typed effort');
  assert.equal($('#wsScanModelsSave').disabled, false);
});

test('a smartRunNaming flag change (another tab) does not mark an edited Smart naming card clean', async () => {
  edit($('#smartNamingPattern'), 'typed-by-the-user');
  assert.equal($('#smartNamingSave').disabled, false);
  app.recv({ type: 'flags', flags: { smartRunNaming: true } });
  await settle();
  assert.equal($('#smartNamingPattern').value, 'typed-by-the-user');
  assert.equal($('#smartNamingSave').disabled, false);
  assert.equal(dirtyMarkShown(cardOf('smartNamingSave')), true);
});
