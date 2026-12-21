// test/ui-chat-home-app.test.mjs — the Chat home inside the booted app: the feature block mounts in P1's [data-chat-home],
// its cards arm the composer's intent / design-format add-ons (each registered once, before the page is built), a
// design send starts a design through POST /api/design, and More actions reads the switches the app fetched.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runPageOn } from './helpers/run-page-boot.mjs';
import { composerAddons } from '../ui/public/chat/extensions.mjs';
import { useSharedApp } from './helpers/shared-app-boot.mjs';
import { applyFlags } from '../ui/public/flags.mjs';
import { takeStart } from '../ui/public/design/library.mjs';
import { _resetDesignStartSettings } from '../ui/public/design/start-settings.mjs';

const app = useSharedApp({ before, beforeEach, after });
const openRunPage = runPageOn(app);
// The run-page ctx, off Chat: the test's own go('chat/new') is then a new visit of the home, which reads every loader.
const bootApp = async (opts) => {
  const ctx = await openRunPage(opts);
  ctx.go('runs');
  await ctx.settle(3);
  return ctx;
};

const ok = (body) => Promise.resolve({ ok: true, status: 200, json: async () => body });
const HROW = (o) => ({ id: 'aaaa0001', title: 'T', status: 'done', startedAt: '2026-10-10T10:00:00.000Z', pauseReason: null, runEngine: 'claude',
  totalCostUsd: 0.5, totalActiveMs: 60000, mtime: Date.parse('2026-10-10T11:00:00.000Z'), projectKey: 'k1', projectName: 'Proj A', projectDir: '/tmp/p', ...o });

const SITE = { key: 'site-00000001', name: 'site', path: '/w/p/site', displayPath: '/w/p/site', exists: true, vcs: 'none' };
function arms({ history = [], threads = [], settings = { chat: { scriptTools: false } }, sources = [], workflows = [], create = false, design = null, gear = false } = {}) {
  return (url, opts = {}) => {
    if (create && url === '/api/projects/create') {
      const b = JSON.parse(opts.body || '{}');
      if (b.dryRun) return ok({ ok: true, root: '/w/p', rootDisplay: '/w/p' });
      const p = { ...SITE, key: `${b.name}-00000001`, name: b.name, path: `/w/p/${b.name}`, displayPath: `/w/p/${b.name}` };
      return Promise.resolve({ ok: true, status: 201, json: async () => ({ project: p, projects: [p], root: '/w/p', rootDisplay: '/w/p' }) });
    }
    if (design && url === '/api/design' && String(opts.method || 'GET').toUpperCase() === 'POST') return design(opts);
    if (gear && url.startsWith('/api/design/models')) return ok({ engine: 'claude', label: 'Claude Code', efforts: [], models: [{ id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [] }, { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', efforts: [] }],
      picks: {}, defaults: { lead: { model: 'claude-opus-5-5', effort: '', source: 'default' }, builder: { model: 'claude-opus-5-5', effort: '', source: 'default' } } });
    if (gear && url === '/api/images') return ok({ configured: true, model: 'img-1' });
    if (url === '/api/history') return ok({ pipelines: history, ghAvailable: false, prHosts: {} });
    if (url.startsWith('/api/ask/threads?limit=')) return ok({ threads, total: threads.length });
    if (url === '/api/settings') return ok(settings);
    if (url === '/api/sources') return ok({ sources });
    if (url === '/api/workflows') return ok({ workflows });
    return null;
  };
}
const bootChat = async (o = {}, { designOn = null } = {}) => {
  const ctx = await bootApp({ fetchHandler: arms(o) });
  if (designOn != null) applyFlags({ design: designOn }, ctx.window.document);
  ctx.go('chat/new');                           // P1: #chat/new is always the home (a bare #chat from another page reopens the last chat)
  await ctx.settle(6);
  return ctx;
};
const card = (doc, id) => doc.querySelector(`[data-chat-home] [data-card="${id}"]`);
const pickTab = (doc, t) => doc.querySelector(`[data-chat-home] .chat-feat-tab[data-tab="${t}"]`).click();
const moreLabels = (doc) => {
  doc.querySelector('[data-chat-home] .chat-feat-more').click();
  return [...doc.querySelectorAll('.wfv-menu .wfv-menu-l')].map((n) => n.textContent);
};
const pressMore = (doc, label) => [...doc.querySelectorAll('.wfv-menu .wfv-menu-l')].find((n) => n.textContent === label).click();

test('the feature block mounts in [data-chat-home]: four tabs, four Build cards; the add-ons are registered once and a card arms the composer', async () => {
  const ctx = await bootChat({}, { designOn: true });
  const doc = ctx.window.document;
  const home = doc.querySelector('[data-chat-page] [data-chat-home]');
  assert.ok(home, 'P1 page');
  assert.equal(home.querySelector('.chat-home-title').getAttribute('aria-label'), 'What should worca do?');
  assert.deepEqual([...home.querySelectorAll('[role=tab]:not([hidden])')].map((t) => t.textContent), ['Build', 'Review', 'Design', 'Automate']);
  assert.equal(home.querySelectorAll('.chat-feat-card').length, 4, 'four Build cards (scripts off)');
  assert.equal(home.querySelector('[data-card="script"]'), null);
  assert.equal(home.querySelector('.chat-home-promos, .chat-home-actions, .chat-home-tabs'), null);
  assert.equal(composerAddons().filter((a) => a.id === 'intent').length, 1);
  assert.equal(composerAddons().filter((a) => a.id === 'design-format').length, 1);
  const ids = composerAddons().map((a) => a.id);
  assert.ok(ids.indexOf('design-format') === ids.indexOf('intent') + 1, 'registered right after the intent chip');
  const lead = doc.querySelector('[data-chat-page] [data-chat-composer-lead]');
  assert.equal(lead.querySelector('.chat-intent'), null, 'no chip until a card arms one');
  card(doc, 'run').click();
  const chip = lead.querySelector('.chat-intent');
  assert.ok(chip, 'the chip lives in the composer lead row');
  assert.equal(chip.querySelector('.chat-intent-l').textContent, 'New run');
  assert.equal(doc.querySelector('[data-chat-page] .ask-input').placeholder, 'Describe the task…');
  assert.equal(home.querySelector('[data-card="shape"]'), null, 'no Shape a plan card (plan 08, 08-4)');
  assert.ok(!/Shaper/.test(home.textContent + lead.textContent), 'no "Shaper" on the home');
  assert.ok(!home.classList.contains('is-centred'));
});

test('scripts on: five Build cards, Write a script last, and the menu does not repeat it', async () => {
  const ctx = await bootChat({ settings: { chat: { scriptTools: true } } });
  const doc = ctx.window.document;
  const ids = [...doc.querySelectorAll('[data-chat-home] .chat-feat-card')].map((c) => c.dataset.card);
  assert.equal(ids.length, 5);
  assert.equal(ids.at(-1), 'script');
  assert.ok(!moreLabels(doc).includes('Write a script'));
});

test('a prefill card fills and focuses the real composer; a draft is kept', async () => {
  const ctx = await bootChat();
  const doc = ctx.window.document;
  const input = doc.querySelector('[data-chat-page] .ask-input');
  card(doc, 'fix').click();
  assert.equal(input.value, 'Fix this issue: ');
  assert.equal(doc.activeElement, input);
  input.value = 'my draft';
  input.blur();
  card(doc, 'research').click();
  assert.equal(input.value, 'my draft\nResearch this and write a report:', 'the prompt goes on a new line under the draft');
  assert.equal(doc.activeElement, input);
});

test('a Pitch deck card starts a design: chip, verb and placeholder, then POST /api/design and #design/<id>, no chat message', async () => {
  const bodies = [];
  const ctx = await bootChat({ design: (opts) => { bodies.push(JSON.parse(opts.body)); return Promise.resolve({ ok: true, status: 201, json: async () => ({ design: { id: 'd_x' }, threadId: null }) }); } }, { designOn: true });
  const doc = ctx.window.document;
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  const lead = doc.querySelector('[data-chat-page] [data-chat-composer-lead]');
  assert.equal(lead.querySelector('.chat-design-format').dataset.format, 'pitch');
  assert.equal(doc.querySelector('[data-chat-home] .chat-home-title').getAttribute('aria-label'), 'What should worca design?');
  const input = doc.querySelector('[data-chat-page] .ask-input');
  assert.equal(input.placeholder, 'Who is the deck for, and what should it ask for?');
  input.value = 'Seed round deck';
  const hashes = [];
  ctx.window.addEventListener('hashchange', (e) => hashes.push(String(e.newURL || '')));
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].kind, 'pitch');
  assert.equal(bodies[0].title, 'Seed round deck');
  assert.ok(hashes.some((u) => u.endsWith('#design/d_x')), `the route moved to #design/d_x (saw ${hashes.join(', ')})`);
  assert.equal(ctx.calls.some((c) => /\/messages$/.test(c.url) && String(c.opts?.method || '').toUpperCase() === 'POST'), false, 'no chat message was posted');
  assert.equal(lead.querySelector('.chat-design-format'), null, 'the chip is spent');
});

const createdGated = (bodies) => (opts) => {
  bodies.push(JSON.parse(opts.body));
  if (bodies.length === 1) return Promise.resolve({ ok: false, status: 409, json: async () => ({ error: 'x', code: 'engine-gated', overridable: true, engine: 'codex', label: 'OpenAI Codex', reasons: ['x'], notes: [] }) });
  return Promise.resolve({ ok: true, status: 201, json: async () => ({ design: { id: 'd_x' }, threadId: null }) });
};
const created = (bodies) => (opts) => { bodies.push(JSON.parse(opts.body)); return Promise.resolve({ ok: true, status: 201, json: async () => ({ design: { id: 'd_x' }, threadId: null }) }); };

test('a gated Pitch deck card opens the allow dialog in place; Allow re-posts with allowUnguarded and the engine; Cancel keeps the chip and the text', async () => {
  const bodies = [];
  const gate = { error: 'Codex runs unguarded.', code: 'engine-gated', overridable: true, engine: 'codex', label: 'OpenAI Codex', reasons: ['Codex runs unguarded.'], notes: [] };
  const ctx = await bootChat({ design: (opts) => {
    bodies.push(JSON.parse(opts.body));
    if (bodies.length < 3) return Promise.resolve({ ok: false, status: 409, json: async () => gate });
    return Promise.resolve({ ok: true, status: 201, json: async () => ({ design: { id: 'd_x' }, threadId: null }) });
  } }, { designOn: true });
  const doc = ctx.window.document;
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  const input = doc.querySelector('[data-chat-page] .ask-input');
  input.value = 'Seed round deck';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  const dialog = () => doc.querySelector('.dz-gate-modal');
  assert.ok(dialog(), 'the allow dialog opens in place');
  assert.equal(bodies.length, 1);
  [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Cancel').click();
  await ctx.settle(6);
  assert.equal(dialog(), null);
  assert.ok(doc.querySelector('[data-chat-page] [data-chat-composer-lead] .chat-design-format'), 'the chip stays');
  assert.equal(input.value, 'Seed round deck', 'and the text');
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  [...dialog().querySelectorAll('button')].find((b) => b.textContent === 'Allow unguarded').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 3);
  assert.deepEqual([bodies[2].allowUnguarded, bodies[2].engine], [true, 'codex']);
});

test('an armed card shows the gear beside the model, its panel opening up and end-aligned; Build fast off reaches POST /api/design as fast:false', async () => {
  _resetDesignStartSettings();
  const bodies = [];
  const ctx = await bootChat({ design: created(bodies) }, { designOn: true });
  const doc = ctx.window.document;
  const end = () => doc.querySelector('[data-chat-page] [data-chat-composer-end]');
  const lead = () => doc.querySelector('[data-chat-page] [data-chat-composer-lead]');
  assert.equal(end().querySelector('.dz-set'), null, 'no gear before a format is armed');
  assert.equal(end().hidden, true);
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  const gear = end().querySelector(':scope > .dz-set');
  assert.ok(gear, 'the gear sits in the bar\'s end slot, beside the model');
  assert.equal(end().hidden, false);
  assert.equal(lead().querySelector('.dz-set'), null, 'not in the chip');
  const btn = gear.querySelector('.dz-set-btn');
  assert.deepEqual([typeof btn.dataset.tip, btn.hasAttribute('title')], ['string', false], 'the bar\'s styled tip, no native title');
  // up-end: the panel's right edge is the gear's (jsdom lays nothing out: the boxes are given).
  btn.getBoundingClientRect = () => ({ left: 600, right: 632, top: 700, bottom: 732, width: 32, height: 32, x: 600, y: 700 });
  Object.defineProperty(gear.querySelector('.dz-set-pop'), 'offsetWidth', { configurable: true, get: () => 264 });
  btn.click();
  assert.equal(gear.querySelector('.dz-set-pop').style.left, `${632 - 264}px`, 'the panel opens end-aligned (mode up-end)');
  btn.click();
  const fast = end().querySelector('.dz-fast-input');
  assert.equal(fast.checked, true);
  fast.click();
  doc.querySelector('[data-chat-page] .ask-input').value = 'Seed round deck';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].fast, false);
  assert.deepEqual([...doc.querySelectorAll('[data-chat-page] .dz-set')].filter((g) => !g.closest('[data-ask-composer-ext-end]')), [],
    'the gear goes with the chip (a design chat\'s own gear lives in the lent end slot)');
  assert.deepEqual([end().childElementCount, end().hidden], [0, true], 'and the slot hides again');
  _resetDesignStartSettings();
});

test('the gear\'s Lead model and Pictures reach POST /api/design through app.js\'s startDesign forward', async () => {
  _resetDesignStartSettings();
  const bodies = [];
  const ctx = await bootChat({ design: created(bodies), gear: true }, { designOn: true });
  const doc = ctx.window.document;
  const gear = () => doc.querySelector('[data-chat-page] [data-chat-composer-end] .dz-set');
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  await ctx.settle(8);
  gear().querySelector('.dz-set-btn').click();
  gear().querySelector('.dz-model-btn[data-role="lead"]').click();
  const menu = doc.querySelector('.ask-pop-model:not([hidden])');
  assert.ok(menu, 'the model menu opens');
  [...menu.querySelectorAll('.ask-model-item')].find((b) => b.textContent.trim() === 'Sonnet 5.5').click();
  await ctx.settle(6);
  const pics = gear().querySelector('.dz-pics-input');
  assert.ok(pics, 'the Pictures switch is shown');
  pics.click();
  doc.querySelector('[data-chat-page] .ask-input').value = 'Seed round deck';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].pictures, false, 'Pictures off');
  assert.equal(bodies[0].models.lead.model, 'claude-sonnet-5-5', 'the Lead pick');
  _resetDesignStartSettings();
});

test('the gear\'s engine reaches the gate: Use Claude keeps the Lead pick when the picks were made on Claude', async () => {
  _resetDesignStartSettings();
  const bodies = [];
  const ctx = await bootChat({ design: createdGated(bodies), gear: true }, { designOn: true });
  const doc = ctx.window.document;
  const gear = () => doc.querySelector('[data-chat-page] [data-chat-composer-end] .dz-set');
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  await ctx.settle(8);
  gear().querySelector('.dz-set-btn').click();
  gear().querySelector('.dz-model-btn[data-role="lead"]').click();
  [...doc.querySelector('.ask-pop-model:not([hidden])').querySelectorAll('.ask-model-item')].find((b) => b.textContent.trim() === 'Sonnet 5.5').click();
  await ctx.settle(6);
  doc.querySelector('[data-chat-page] .ask-input').value = 'Seed round deck';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  [...doc.querySelectorAll('.dz-gate-modal button')].find((b) => b.textContent === 'Use Claude').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].engine, 'claude');
  assert.equal(bodies[1].models?.lead?.model, 'claude-sonnet-5-5', 'the picks were made on claude: they stay');
  _resetDesignStartSettings();
});

test('a plain chat (no format) has no gear in the composer; leaving Chat or the Design flag going off takes an armed one out', async () => {
  _resetDesignStartSettings();
  const ctx = await bootChat({}, { designOn: true });
  const doc = ctx.window.document;
  const composerGear = () => doc.querySelector('[data-chat-page] .ask-composer .dz-set');
  const end = () => doc.querySelector('[data-chat-page] [data-chat-composer-end]');
  assert.equal(composerGear(), null, 'no format: no gear');
  assert.deepEqual([end().hidden, end().childElementCount], [true, 0]);
  pickTab(doc, 'design');
  card(doc, 'web').click();
  assert.ok(end().querySelector('.dz-set'), 'precondition: armed, the gear shows');
  ctx.window.location.hash = '#runs';
  await ctx.settle(6);
  ctx.window.location.hash = '#chat';
  await ctx.settle(6);
  assert.equal(composerGear(), null, 'leaving Chat took the gear');
  assert.deepEqual([end().hidden, end().childElementCount], [true, 0]);
  ctx.go('chat/new');
  await ctx.settle(6);
  pickTab(doc, 'design');
  card(doc, 'web').click();
  assert.ok(end().querySelector('.dz-set'), 'precondition: armed again');
  applyFlags({ design: false }, doc);
  await ctx.settle(3);
  assert.equal(composerGear(), null, 'the flag off took the gear');
  assert.deepEqual([end().hidden, end().childElementCount], [true, 0]);
  applyFlags({ design: true }, doc);
  _resetDesignStartSettings();
});

test('a Pitch deck send with a file: POST /api/design, the file is kept for the design\'s first message, the composer\'s chips go, no message in the home chat', async () => {
  const bodies = [];
  const ctx = await bootChat({ design: created(bodies) }, { designOn: true });
  const win = ctx.window;
  const doc = win.document;
  pickTab(doc, 'design');
  card(doc, 'pitch').click();
  const fileInput = doc.querySelector('[data-chat-page] input[type="file"]');
  Object.defineProperty(fileInput, 'files', { value: [new win.File(['brand notes'], 'brand.md', { type: 'text/markdown' })], configurable: true });
  fileInput.dispatchEvent(new win.Event('change'));
  await ctx.settle(8);
  assert.deepEqual([...doc.querySelectorAll('[data-chat-page] .ask-chip-name')].map((n) => n.textContent), ['brand.md']);
  doc.querySelector('[data-chat-page] .ask-input').value = 'Seed round deck';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  assert.equal(bodies.length, 1);
  const kept = takeStart('d_x');
  assert.equal(kept.text, 'Seed round deck');
  assert.deepEqual(kept.files.map((f) => f.name), ['brand.md']);
  assert.equal(Buffer.from(kept.files[0].dataBase64, 'base64').toString(), 'brand notes');
  assert.deepEqual([...doc.querySelectorAll('[data-chat-page] .ask-chip-name')], [], 'the chips went with the send');
  assert.equal(ctx.calls.some((c) => /\/messages$/.test(c.url) && String(c.opts?.method || '').toUpperCase() === 'POST'), false, 'no message in the home chat');
});

test('setting a format clears the intent and the reverse', async () => {
  const ctx = await bootChat({}, { designOn: true });
  const doc = ctx.window.document;
  const lead = doc.querySelector('[data-chat-page] [data-chat-composer-lead]');
  card(doc, 'run').click();
  assert.ok(lead.querySelector('.chat-intent[data-intent]'));
  pickTab(doc, 'design');
  card(doc, 'web').click();
  assert.equal(lead.querySelector('.chat-intent[data-intent]'), null, 'the intent chip is gone');
  assert.ok(lead.querySelector('.chat-design-format'));
  pickTab(doc, 'build');
  card(doc, 'workflow').click();
  assert.equal(lead.querySelector('.chat-design-format'), null, 'the format chip is gone');
  assert.equal(lead.querySelector('.chat-intent[data-intent]').dataset.intent, 'workflow');
  assert.equal(doc.querySelector('[data-chat-home] .chat-home-title').getAttribute('aria-label'), 'What should worca do?', 'the verb is back');
});

test('leaving Chat drops an armed design format: Runs and back shows no chip, and New chat drops it too', async () => {
  const ctx = await bootChat({}, { designOn: true });
  const doc = ctx.window.document;
  const lead = doc.querySelector('[data-chat-page] [data-chat-composer-lead]');
  pickTab(doc, 'design');
  card(doc, 'web').click();
  assert.ok(lead.querySelector('.chat-design-format'), 'precondition: the format is armed');
  ctx.window.location.hash = '#runs';
  await ctx.settle(6);
  ctx.window.location.hash = '#chat';
  await ctx.settle(6);
  assert.equal(lead.querySelector('.chat-design-format'), null, 'the chip did not survive the trip');
  assert.equal(doc.querySelector('[data-chat-home] .chat-home-title').getAttribute('aria-label'), 'What should worca do?', 'the verb is back');
  pickTab(doc, 'design');
  card(doc, 'web').click();
  assert.ok(lead.querySelector('.chat-design-format'), 'precondition: armed again');
  const newBtn = doc.querySelector('[data-chat-page] [data-ask-new-btn]');
  assert.ok(newBtn, 'precondition: the New chat button exists');
  newBtn.dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.equal(lead.querySelector('.chat-design-format'), null, 'New chat drops the format');
});

// Your designs (the Design tab's foot): the list opens under the cards, on the home. The shared app builds the home
// once per file and fresh() clears storage but not the block's open state. The design sends above land on #design/d_x,
// which no design answers, so the app goes on to #design: the list opens. Each case closes it first, and settles and
// closes it in a finally.
const TWELVE = Array.from({ length: 12 }, (_, i) => ({ id: `d_${String(i + 1).padStart(12, '0')}`, title: `Design ${i + 1}`, kind: 'web', status: 'done', updatedAt: '2026-11-05T10:00:00Z', costUsd: 0, thumb: null }));
const designsArms = (list) => (url, opts = {}) => (String(opts.method || 'GET').toUpperCase() === 'GET' && url === '/api/design'
  ? Promise.resolve({ ok: true, status: 200, json: async () => list, text: async () => JSON.stringify(list) }) : arms({})(url, opts));
const designGets = (ctx) => ctx.calls.filter((c) => c.url === '/api/design' && String(c.opts?.method || 'GET').toUpperCase() === 'GET').length;
const designsBtn = (doc) => doc.querySelector('[data-chat-home] .chat-feat-foot > .chat-feat-designs-btn');
const closeDesigns = (doc) => { const b = designsBtn(doc); if (b && b.getAttribute('aria-expanded') === 'true') b.click(); };
const homeTiles = (doc) => [...doc.querySelectorAll('[data-chat-home] #chat-feat-designs a.dz-tile')];

test('Your designs opens the list under the cards: the address, the history and the home stay, ten tiles show; a design-thumb frame repaints a tile; a hello reloads', async () => {
  const ctx = await bootApp({ fetchHandler: designsArms(TWELVE) });
  const doc = ctx.window.document;
  try {
    applyFlags({ design: true }, doc);
    ctx.go('chat/new');
    await ctx.settle(6);
    pickTab(doc, 'design');
    closeDesigns(doc);
    pickTab(doc, 'build');
    const base = designGets(ctx);
    pickTab(doc, 'design');
    assert.equal(designGets(ctx), base, 'closed: the tab asks nothing');
    const btn = designsBtn(doc);
    assert.deepEqual([btn.textContent, btn.getAttribute('aria-expanded'), btn.hidden], ['Your designs', 'false', false]);
    assert.equal(doc.querySelector('[data-chat-home] .chat-feat-more').hidden, true, 'no More actions on the Design tab');
    assert.equal(doc.querySelector('[data-chat-home] a[href^="#chat/new/design"]'), null, 'no #chat/new/design link');
    const [depth, hash] = [ctx.window.history.length, ctx.window.location.hash];
    btn.click();
    await ctx.settle(6);
    assert.deepEqual([ctx.window.location.hash, doc.querySelector('[data-chat-page]').dataset.view, ctx.window.history.length], [hash, 'home', depth]);
    assert.equal(doc.querySelector('[data-chat-home] #chat-feat-designs').hidden, false);
    assert.equal(doc.querySelectorAll('[data-chat-home] .chat-feat-card').length, 5, 'the cards stay above the list');
    assert.equal(homeTiles(doc).length, 10);
    assert.equal(designGets(ctx), base + 1);
    assert.equal(doc.querySelector('[data-chat-home] .chat-feat-find input.dz-find').hidden, false, 'twelve designs: Search designs');
    ctx.dispatch({ type: 'design-thumb', designId: TWELVE[0].id, thumb: '/api/design/d_000000000001/thumb?v=2' });
    assert.equal(homeTiles(doc)[0].querySelector('.dz-thumb img').getAttribute('src'), '/api/design/d_000000000001/thumb?v=2', 'the frame reached the home\'s grid');
    ctx.dispatch({ type: 'hello', runs: [] });
    await ctx.settle(6);
    assert.equal(designGets(ctx), base + 2, 'a hello reloads the list');
    // A tile opens its design's chat through app.js's design navigation (openDesignChat reads the design first).
    const read = () => ctx.calls.filter((c) => c.url === `/api/design/${TWELVE[0].id}`).length;
    assert.equal(read(), 0, 'precondition: the design was not read');
    homeTiles(doc)[0].dispatchEvent(new ctx.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    assert.equal(read(), 1, 'the tile opens its design');
    await ctx.settle(6);   // no design answers the read: the home stays with the list open (D12), closed below
  } finally {
    closeDesigns(doc);
  }
});

test('the Design flag off with the list open hides the button and the list, and a hello then asks nothing; back on, the open list loads again', async () => {
  const ctx = await bootApp({ fetchHandler: designsArms(TWELVE) });
  const doc = ctx.window.document;
  try {
    applyFlags({ design: true }, doc);
    ctx.go('chat/new');
    await ctx.settle(6);
    pickTab(doc, 'design');
    closeDesigns(doc);
    designsBtn(doc).click();
    await ctx.settle(6);
    assert.equal(designsBtn(doc).getAttribute('aria-expanded'), 'true', 'precondition: open');
    assert.equal(homeTiles(doc).length, 10, 'precondition: open and loaded');
    applyFlags({ design: false }, doc);
    await ctx.settle(3);
    assert.deepEqual([designsBtn(doc).hidden, doc.querySelector('[data-chat-home] #chat-feat-designs').hidden, homeTiles(doc).length], [true, true, 0]);
    assert.equal(doc.querySelector('[data-chat-home] input.dz-find'), null, 'the search field went with the list');
    const n = designGets(ctx);
    ctx.dispatch({ type: 'hello', runs: [] });
    ctx.dispatch({ type: 'design-build', designId: TWELVE[0].id, status: 'done', stats: {} });
    await ctx.settle(6);
    assert.equal(designGets(ctx), n, 'flag off: nothing asks /api/design');
    applyFlags({ design: true }, doc);
    await ctx.settle(6);
    assert.equal(designGets(ctx), n + 1, 'the flag back on: the open list on the Design tab loads');
    assert.equal(doc.querySelectorAll('[data-chat-home] input.dz-find').length, 1, 'one search field');
  } finally {
    applyFlags({ design: true }, doc);
    closeDesigns(doc);
  }
});

test('design flag off: no Design tab', async () => {
  const ctx = await bootChat({}, { designOn: false });
  const doc = ctx.window.document;
  assert.deepEqual([...doc.querySelectorAll('[data-chat-home] [role=tab]:not([hidden])')].map((t) => t.textContent), ['Build', 'Review', 'Automate']);
});

test('Readiness check opens the most recent project\'s readiness card', async () => {
  const ctx = await bootChat({ history: [HROW({ projectKey: 'k1' })] });
  const doc = ctx.window.document;
  await ctx.settle(4);
  assert.ok(moreLabels(doc).includes('Readiness check'));
  pressMore(doc, 'Readiness check');
  await ctx.settle(4);
  assert.equal(ctx.window.location.hash, '#projects/k1/settings');
});

test('More actions: a plugin task source brings Find tasks; a prompt source does not; script tools off; Simple lists the Simple items', async () => {
  const ctx = await bootChat({ sources: [{ type: 'plugin', plugin: 'jira', sourceId: 'issues' }] });
  assert.ok(moreLabels(ctx.window.document).includes('Find tasks'));
  const none = await bootChat({ sources: [{ type: 'prompt' }] });
  const items = moreLabels(none.window.document);
  assert.ok(items.includes('Add project'), 'the menu is open');
  assert.equal(items.includes('Find tasks'), false);
  assert.equal(items.includes('Write a script'), false, 'GET /api/settings chat.scriptTools:false');
  assert.equal(items.includes('Step away'), false, 'Away mode is a card');
  const simple = await bootChat({ sources: [{ type: 'plugin', plugin: 'jira', sourceId: 'issues' }] });
  simple.window.document.documentElement.dataset.level = 'simple';
  assert.deepEqual(moreLabels(simple.window.document), ['Add project', 'Readiness check', 'Tidy memory']);
});

test('Add project: the More item and the scope menu\'s entry open the dialog on New; the created project becomes the chat\'s scope', async () => {
  const ctx = await bootChat({ create: true });
  const doc = ctx.window.document;
  const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
  moreLabels(doc);
  pressMore(doc, 'Add project'); await flush();
  assert.equal(doc.getElementById('project-add-modal').classList.contains('hidden'), false);
  assert.equal(doc.getElementById('proj-add-tab-new').getAttribute('aria-selected'), 'true');
  const name = doc.getElementById('proj-add-name');
  name.value = 'site'; name.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
  doc.getElementById('proj-add-save').click(); await flush();
  assert.equal(doc.getElementById('project-add-modal').classList.contains('hidden'), true);
  assert.equal(doc.querySelector('[data-chat-page] [data-ask-scope-btn] .ask-scope-label').textContent, 'site', 'askPanel.setScope (P4b)');
  ctx.window.__projects.openAddProject(); await flush();        // what the scope menu's Add project… calls
  assert.equal(doc.getElementById('project-add-modal').classList.contains('hidden'), false);
  assert.equal(doc.getElementById('proj-add-tab-new').getAttribute('aria-selected'), 'true');
  name.value = 'docs'; name.dispatchEvent(new ctx.window.Event('input', { bubbles: true }));
  doc.getElementById('proj-add-save').click(); await flush();
  assert.equal(doc.querySelector('[data-chat-page] [data-ask-scope-btn] .ask-scope-label').textContent, 'docs', 'the scope menu path scopes the chat too (S-P2-5)');
});

// A child that boots app.js onto the Chat home under jsdom and never closes its window — as several app-booting suites
// do (test/ui-history-workspace-pr.test.mjs). An interval created through the jsdom window is never unref'd, so the child
// (and `npm test`, which waits for every test file to exit) would hang for ever.
const CHILD = `
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';
const root = process.cwd();
const { readIndexHtml } = await import(pathToFileURL(root + '/src/core/read-index-html.mjs').href);
const dom = new JSDOM(readIndexHtml(), { url: 'http://localhost:4317/' });
const { window } = dom;
window.Element.prototype.scrollIntoView = function () {};
window.WebSocket = class { constructor() { this.readyState = 1; } send() {} close() {} addEventListener() {} };
window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ projects: [], config: { steps: {}, customModels: [] }, models: [], efforts: [] }) });
for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
  try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
}
await import(pathToFileURL(root + '/ui/public/app.js').href);
await new Promise((r) => setTimeout(r, 1500));
console.log(window.document.querySelector('[data-chat-home] .chat-home-title') ? 'HOME' : 'NOHOME');
`;

test('a booted app keeps nothing alive: a child that boots onto the Chat home and never closes its window exits by itself', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', CHILD], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.error && r.error.code, undefined, 'the child hung: a timer keeps its event loop alive (unref it, like app.js _timerTick)');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^HOME$/m, 'the home was mounted and visited (its tick and the intent rotation were running)');
});

test('an intent riding a send in flight never follows the logo to a new chat: the next message goes out as typed', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const base = arms();
  const ids = ['ask_0000000a', 'ask_0000000b'];
  const THREAD = (id) => ({ id, title: null, createdAt: 't', updatedAt: 't', model: null, effort: null, sessionId: null, context: null, totals: {} });
  const res = (body, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => body });
  const ctx = await bootApp({ fetchHandler: (url, opts) => {
    const method = String(opts.method || 'GET').toUpperCase();
    if (url === '/api/ask/threads' && method === 'POST') return res({ thread: THREAD(ids.shift()) }, 201);
    if (/^\/api\/ask\/threads\/ask_[0-9a-f]{8}\/messages$/.test(url) && method === 'POST') {
      return held.then(() => ({ ok: true, status: 202, json: async () => ({ userMessageId: 'askm_00000001', attachments: [], contexts: [] }) }));
    }
    const one = /^\/api\/ask\/threads\/(ask_[0-9a-f]{8})$/.exec(url);
    if (one) return res({ thread: THREAD(one[1]), messages: [], attachments: [], runLinks: [], inFlight: null });
    return base(url, opts);
  } });
  ctx.go('chat/new');
  await ctx.settle(6);
  const doc = ctx.window.document;
  doc.querySelector('[data-chat-home] [data-card="run"]').click();
  const input = doc.querySelector('[data-chat-page] .ask-input');
  input.value = 'fix the upload test';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(8);
  assert.equal(ctx.window.location.hash, '#chat/ask_0000000a', 'the send made its chat; its message POST is still out');
  ctx.go('chat/new');                                               // the worca logo
  await ctx.settle(8);
  assert.equal(doc.querySelector('[data-chat-page] .chat-intent'), null, 'the intent stayed with the chat its send created');
  release();
  await ctx.settle(10);
  input.value = 'what time is it';
  doc.querySelector('[data-chat-page] [data-ask-send]').click();
  await ctx.settle(10);
  const sent = ctx.calls.filter((c) => /\/messages$/.test(c.url) && String(c.opts.method || '').toUpperCase() === 'POST')
    .map((c) => JSON.parse(c.opts.body).text);
  assert.deepEqual(sent, ['Propose a pipeline run for this task.\n\nfix the upload test', 'what time is it']);
});

test('the head\'s New chat + is a trip to a new chat: an intent set on the home is dropped', async () => {
  const ctx = await bootChat();
  const doc = ctx.window.document;
  doc.querySelector('[data-chat-home] [data-card="run"]').click();
  assert.ok(doc.querySelector('[data-chat-page] .chat-intent'), 'armed');
  doc.querySelector('[data-chat-page] .chat-head [data-ask-new-btn]').click();
  await ctx.settle(4);
  assert.equal(doc.querySelector('[data-chat-page] .chat-intent'), null, 'the intent add-on\'s capture listener saw [data-ask-new-btn]');
  assert.equal(ctx.window.location.hash, '#chat');
});

