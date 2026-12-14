// test/ui-design-route.test.mjs — app.js wiring of the Design page: flag gate, nav row, live count, parts.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { readIndexHtml } from '../src/core/read-index-html.mjs';
import { chatCardBuilder } from '../ui/public/chat/extensions.mjs';
import { DESIGN_GATE_OFF_LINE } from '../ui/public/design/gate-card.mjs';

const trackDom = useDomRelease(afterEach);
// boot() points globalThis.fetch at the test window's fake; put Node's own back after each test.
const realFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
afterEach(() => {
  if (realFetch) Object.defineProperty(globalThis, 'fetch', realFetch);
  else delete globalThis.fetch;
});
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'public');
const html = readIndexHtml();
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };
const hidden = (doc, view) => doc.querySelector(`section.view[data-view="${view}"]`).classList.contains('hidden');

// A local copy of test/requirements-app.test.mjs's boot: GET /api/design answers [], and `extra` rides the hello frame.
// `answer(url, init)` answers a request before the defaults (a reply, or nothing); `sent` holds every socket send and
// `calls` every request. `raf` gives the window animation frames on its own timers (the stage paints per frame).
// `hooks` becomes window.__worcaTestHooks before app.js loads (askMarkdown: the page's markdown loader). `seed`: the
// localStorage entries the page starts with (a reload: `worca-cc.tools` as an earlier boot left it).
async function boot(flags, extra = {}, { answer = null, raf = false, hooks = null, seed = null } = {}) {
  const dom = trackDom(new JSDOM(html, { url: 'http://localhost:4317/' }));
  const { window } = dom;
  window.Element.prototype.scrollIntoView = function () {};
  if (hooks) window.__worcaTestHooks = hooks;
  if (raf) {
    window.requestAnimationFrame = (fn) => window.setTimeout(() => fn(window.performance.now()), 0);
    window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
  let ws = null;
  const sent = [];
  window.WebSocket = class { constructor() { this.readyState = 1; this._l = {}; ws = this; }
    send(d) { sent.push(JSON.parse(d)); } close() {} addEventListener(t, fn) { (this._l[t] ||= []).push(fn); } };
  const urls = [];
  const calls = [];
  window.fetch = (u, init = {}) => {
    urls.push(String(u));
    calls.push({ url: String(u), method: String(init.method ?? 'GET').toUpperCase() });
    const own = answer?.(String(u), init);
    if (own) return Promise.resolve(own);
    const body = String(u).includes('/api/requirements') ? { features: [] }
      : String(u).includes('/api/design') ? []
        : { config: { steps: {}, customModels: [] }, models: [], efforts: [], projects: [], pipelines: 0, workspaces: 0 };
    return Promise.resolve({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  };
  for (const k of ['window', 'document', 'location', 'localStorage', 'WebSocket', 'fetch', 'navigator']) {
    try { Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true }); } catch {}
  }
  globalThis.window = window; globalThis.document = window.document;
  window.localStorage.clear();
  for (const [k, v] of Object.entries(seed || {})) window.localStorage.setItem(k, v);
  await import(pathToFileURL(join(root, 'app.js')).href + `?b=${Date.now()}_${Math.random()}`);
  await tick();
  ws._l.open?.forEach((fn) => fn());
  const recv = (obj) => ws._l.message.forEach((fn) => fn({ data: JSON.stringify(obj) }));
  recv({ type: 'hello', bootId: 'b', runs: [], flags, ...extra });
  await settle();
  return { window, doc: window.document, recv, urls, calls, sent };
}

test('flag off: a deep link lands on Chat', async () => {
  const { window, doc } = await boot({ design: false });
  window.location.hash = 'design/d_000000000001';
  await settle();
  assert.equal(hidden(doc, 'design'), true);
  assert.equal(hidden(doc, 'chat'), false);
});
test('the sidebar has no Design row; the design view\'s host stays in the page', () => {
  const doc = new JSDOM(readIndexHtml()).window.document;
  assert.equal(doc.querySelector('.nav button[data-nav="design"]'), null);
  assert.equal(doc.getElementById('nav-design-count'), null);
  assert.equal(doc.querySelectorAll('section.view[data-view="design"] #design-host').length, 1);
});
test('parts: design.css, then the compact composer bar, then the last-in-file card nesting; design has no dirs entry', () => {
  const parts = JSON.parse(readFileSync(new URL('../ui/public/parts.json', import.meta.url), 'utf8'));
  const at = parts.css.indexOf('design/design.css');
  assert.deepEqual(parts.css.slice(at, at + 2), ['design/design.css', 'chat/composer-bar.css']);
  assert.equal(parts.css.at(-1), 'chat/card-nesting.css');
  assert.equal(parts.html[parts.html.indexOf('chat/chat.html') + 1], 'design/design.html');
  assert.equal(parts.dirs.includes('design'), false);
});

// In the real app (review M8): app.js's Design wiring lines (show(param), leave(), the mount's route and openDesign,
// sendWs, and hello's { rebooted }) are what this row pins; test/ui-design-view.test.mjs injects every one of them.
const APP_DID = 'd_0000000000a1';
const TEN = Array.from({ length: 10 }, (_, i) => ({ id: i ? `d_${String(i + 1).padStart(12, '0')}` : APP_DID, title: `Design ${i + 1}`, kind: 'web', status: 'done', updatedAt: '2026-11-05T10:00:00Z', costUsd: 0, thumb: null }));
const tenDesigns = (url, init = {}) => (String(init.method ?? 'GET').toUpperCase() === 'GET' && url === '/api/design'
  ? { ok: true, status: 200, json: async () => TEN, text: async () => JSON.stringify(TEN) } : undefined);

// The Chat home's Design tab (chat/home-features.mjs): which tab is in front, whether Your designs is open, its tiles.
const homeTab = (doc) => doc.querySelector('.chat-feat-tabs [role="tab"][aria-selected="true"]')?.dataset.tab ?? null;
const designsShown = (doc) => doc.querySelector('.chat-feat-designs')?.hidden === false;
const homeTiles = (doc) => doc.querySelectorAll('.chat-feat-designs .dz-designs a.dz-tile').length;
const designListGets = (calls) => calls.filter((c) => c.method === 'GET' && c.url === '/api/design').length;

// The design start's addresses are aliases of the Chat home (D7): the address bar then reads #chat, the Design tab is
// in front, and the two that asked for every design open Your designs, loaded.
for (const [address, open] of [['design', true], ['chat/new/design/all', true], ['chat/new/design', false]]) {
  test(`#${address} lands on the Chat home's Design tab${open ? ' with Your designs open and loaded' : ', Your designs closed'}`, async () => {
    const { window, doc, calls } = await boot({ design: true }, {}, { answer: tenDesigns });
    window.location.hash = 'runs';
    await settle();
    const depth = window.history.length;
    window.location.hash = address;
    await settle(); await settle();
    assert.equal(window.location.hash, '#chat', 'the address bar reads #chat');
    assert.equal(window.history.length, depth + 1, 'one entry: the alias is swapped, not pushed again');
    assert.equal(doc.querySelector('.chat-page').dataset.view, 'home');
    assert.equal(doc.querySelector('[data-chat-design]').hidden, true, 'no design start in the design slot');
    assert.equal(homeTab(doc), 'design', 'the Design tab is in front');
    assert.equal(designsShown(doc), open);
    assert.equal(homeTiles(doc), open ? 10 : 0, open ? 'the newest ten' : 'nothing drawn while closed');
    assert.equal(designListGets(calls), open ? 1 : 0, open ? 'the list read once' : 'no list read while closed');
    assert.equal(doc.querySelector('.chat-design-format[data-format]'), null, 'no format is armed by an alias');
  });
}
test('turning the flag off with the home\'s designs open hides them: the home stays, with no Design tab', async () => {
  const { window, doc, recv } = await boot({ design: true }, {}, { answer: tenDesigns });
  window.location.hash = 'design';
  await settle(); await settle();
  assert.deepEqual([window.location.hash, homeTab(doc), designsShown(doc)], ['#chat', 'design', true], 'precondition: the list is open');
  recv({ type: 'flags', flags: { design: false } });
  await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(doc.querySelector('.chat-page').dataset.view, 'home');
  assert.equal(designsShown(doc), false, 'the list goes');
  assert.equal(homeTiles(doc), 0);
  assert.equal(doc.querySelector('.chat-feat-tabs [data-tab="design"]').hidden, true, 'no Design tab');
  assert.notEqual(homeTab(doc), 'design');
  assert.equal(doc.querySelector('[data-chat-design]').hidden, true);
});
test('turning the flag off with the Design tab in front (#chat/new/design) puts another tab in front', async () => {
  const { window, doc, recv } = await boot({ design: true });
  window.location.hash = '#chat/new/design';
  await settle();
  assert.deepEqual([window.location.hash, homeTab(doc)], ['#chat', 'design'], 'precondition: the home, Design in front');
  recv({ type: 'flags', flags: { design: false } });
  await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(doc.querySelector('.chat-page').dataset.view, 'home');
  assert.equal(doc.querySelector('.chat-feat-tabs [data-tab="design"]').hidden, true);
  assert.notEqual(homeTab(doc), 'design');
  assert.equal(doc.querySelector('[data-chat-design]').hidden, true);
});
test('flag off: #chat/new/design is the plain home, the address says #chat', async () => {
  const { window, doc, calls } = await boot({ design: false });
  window.location.hash = 'chat/new/design/all';
  await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(doc.querySelector('.chat-page').dataset.view, 'home');
  assert.equal(doc.querySelector('.chat-feat-tabs [data-tab="design"]').hidden, true, 'no Design tab');
  assert.notEqual(homeTab(doc), 'design');
  assert.equal(designsShown(doc), false);
  assert.equal(designListGets(calls), 0, 'nothing reads the designs');
});
test('a bad #design/<x> lands on the Chat home: one entry, and Back leaves it', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: tenDesigns });
  window.location.hash = 'runs';
  await settle();
  const depth = window.history.length;
  window.location.hash = 'design/nope';
  await settle(); await settle();
  assert.equal(window.location.hash, '#chat');
  assert.deepEqual([homeTab(doc), designsShown(doc), homeTiles(doc)], ['design', true, 10], 'the Design tab, its designs open');
  assert.equal(window.history.length, depth + 1, 'the bad address is replaced: one entry, not two');
  window.history.back();
  await settle(); await settle();
  assert.equal(window.location.hash, '#runs', 'Back leaves the home: it does not land on the bad address and come back');
});
test('a junk tail on #chat/new/design/<x> lands on the Chat home too, and the address says so: the Workflows view\'s Back follows it', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: tenDesigns });
  const depth = window.history.length;
  window.location.hash = 'chat/new/design/nope';
  await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(window.history.length, depth + 1, 'the address is swapped, not pushed');
  assert.deepEqual([doc.querySelector('.chat-page').dataset.view, homeTab(doc), designsShown(doc)], ['home', 'design', false], 'the Design tab, closed');
  window.location.hash = 'workflows';
  await settle(); await settle();
  doc.getElementById('wfv-back').click();
  await settle();
  assert.equal(window.location.hash, '#chat', 'Back from Workflows returns to the address as swapped');
  window.location.hash = 'chat/new/design/all/nope';
  await settle();
  assert.equal(window.location.hash, '#chat', 'all with more after it is junk too');
  assert.deepEqual([homeTab(doc), designsShown(doc)], ['design', false], 'closed');
});
test('from inside a chat, #design gives a new empty chat on the home with the designs open; the design chat\'s stage goes', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  window.location.hash = `chat/${APP_TID}`;
  await settle(); await settle();
  const page = doc.querySelector('.chat-page');
  assert.equal(page.dataset.view, 'thread', 'precondition: a design chat is open');
  assert.ok(doc.querySelector('.dz-stage'), 'precondition: its stage');
  window.location.hash = 'design';
  await settle(); await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(page.dataset.view, 'home', 'a new chat: the home');
  assert.equal(doc.querySelector('[data-chat-design]').hidden, true, 'the design chat is left');
  assert.equal(doc.querySelector('.dz-stage'), null, 'its stage goes');
  assert.ok(doc.querySelector('.chat-convo > .chat-home .ask-composer textarea.ask-input'), 'the composer is in the home\'s hero');
  assert.equal(doc.querySelector('.chat-convo > .chat-home .ask-composer textarea.ask-input').value, '', 'empty');
  assert.deepEqual([homeTab(doc), designsShown(doc), homeTiles(doc)], ['design', true, 1]);
});
const APP_BID = 'b_0000000000a1';
function designAnswer(url, init = {}) {
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const method = String(init.method ?? 'GET').toUpperCase();
  if (method === 'GET' && url === '/api/design') {
    return reply([{ id: APP_DID, title: 'Apsida landing page', kind: 'web', status: 'building', updatedAt: '2026-11-05T10:00:00Z', costUsd: 0, thumb: null }]);
  }
  if (method === 'GET' && url === `/api/design/${APP_DID}`) {
    return reply({
      design: { id: APP_DID, kind: 'web', title: 'Apsida landing page', version: 0, threadId: null },
      plan: null, sections: [], versions: [],
      build: { id: APP_BID, designId: APP_DID, round: 1, kind: 'first', status: 'building', reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: null },
    });
  }
  if (method === 'POST' && url === `/api/design/${APP_DID}/preview-token`) {
    return reply({ base: '/design-preview/TOK', expiresAt: Date.now() + 43200000 });
  }
  return null;
}
// The same studio, with the design's titled thread: the mount passes the real dock (createChat), app.js forwards
// ask-* frames to it, and hello reaches it through the view. The dock's own tests inject all three.
const APP_TID = 'ask_00000001';
const designChatAnswer = (messages = []) => (url, init = {}) => {
  const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
  const method = String(init.method ?? 'GET').toUpperCase();
  if (method === 'GET' && url === `/api/design/${APP_DID}`) {
    return reply({
      design: { id: APP_DID, kind: 'web', title: 'Apsida landing page', version: 0, threadId: APP_TID },
      plan: null, sections: [], versions: [],
      build: { id: APP_BID, designId: APP_DID, round: 1, kind: 'first', status: 'building', reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: null },
    });
  }
  if (method === 'GET' && url === '/api/ask/models') return reply({ default: { model: 'm', effort: 'e' }, models: [] });
  if (method === 'POST' && url === '/api/ask/threads') return { ok: false, status: 409, json: async () => ({ error: 'this design already has its chat', threadId: APP_TID }), text: async () => '' };
  if (method === 'GET' && url === `/api/ask/threads/${APP_TID}`) {
    return reply({ thread: { id: APP_TID, mode: 'design', title: 'Apsida landing page', designId: APP_DID }, messages, attachments: [], runLinks: [], inFlight: null });
  }
  return designAnswer(url, init);
};
/** `#design` (the Chat home's Design tab with Your designs open) → a tile → its chat (#chat/<thread>): the dock in the
 *  Chat page's design slot, the stage in the tool panel's Design tab. */
async function openFromLibrary(window, doc) {
  window.location.hash = 'design';
  await settle(); await settle();
  doc.querySelector('.chat-feat-designs .dz-designs a.dz-tile').click();
  await settle(); await settle();
}
test('in the real app: a home tile opens the design\'s chat, a chat like any: its design above the composer, the Design tab beside it, which subscribes; hello re-mints; New chat gives the column back', async () => {
  const { window, doc, recv, calls, sent } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const errors = [];
  window.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  await openFromLibrary(window, doc);
  assert.equal(window.location.hash, `#chat/${APP_TID}`, '#design/<id> is swapped for its chat');
  assert.ok(calls.some((c) => c.method === 'POST' && c.url === '/api/ask/threads'), 'a chat that is gone would be made again');
  const page = doc.querySelector('.chat-page');
  assert.equal(page.dataset.view, 'thread', 'a chat with a design is a chat: its transcript shows');
  assert.ok(page.querySelector('[data-chat-design][data-inline] .dz-chat-slot .dsc-thread'), 'the design is open in the chat');
  const tr = page.querySelector('.chat-convo > .ask-transcript');
  assert.equal(page.querySelector('[data-chat-design]').parentElement, tr, 'with no round card yet, it waits at the end of the transcript');
  assert.equal(tr.lastElementChild, page.querySelector('[data-chat-design]'), 'after the message column');
  // One composer: the chat's own, with the design's Point and gear in its row and no input of the dock's.
  assert.equal(page.querySelector('[data-chat-design] .dsc-input'), null, 'the dock draws no composer of its own');
  const row = page.querySelector('.chat-dock .ask-composer .ask-composer-row');
  assert.ok(row && row.querySelector('[data-ask-composer-ext] .dsc-point') && row.querySelector('[data-ask-composer-ext-end] .dz-set'), 'Point stays left; the gear sits after the model');
  assert.equal(row.querySelector('[data-ask-scope-btn]').disabled, false, 'the chat keeps its own scope pill');
  assert.ok(doc.querySelector('.tool-panel:not([hidden]) .tool-body[data-kind="design"] .dz-stage'), 'the Design tab shows the stage');
  assert.ok([...doc.querySelectorAll('.tool-icon[data-tool-kind="design"]')].some((b) => !b.hidden), 'its icon shows');
  assert.ok([...doc.querySelectorAll('.tool-icon[data-tool-kind="terminal"]')].every((b) => !b.hidden && b.disabled), 'a tool that cannot open here shows greyed');
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind').textContent, 'Web page', 'one head row: the kind beside the title');
  assert.deepEqual([doc.querySelector('.tool-panel .tool-tabs').hidden, doc.querySelector('.tool-panel .tool-new').hidden], [false, false],
    'Design is a tab like the others: the row shows it, and + opens more');
  assert.deepEqual([...doc.querySelectorAll('.tool-panel .tool-tab-text')].map((n) => n.textContent), ['Design']);
  assert.ok(sent.some((m) => m.type === 'subscribe' && m.designBuildId === APP_BID), 'the open build subscribes over the real socket');
  const mints = () => calls.filter((c) => c.method === 'POST' && c.url === `/api/design/${APP_DID}/preview-token`).length;
  const before = mints();
  assert.ok(before >= 1, 'the build doc minted a preview token');
  recv({ type: 'hello', bootId: 'b2', runs: [], flags: { design: true } });
  await settle();
  assert.equal(mints(), before + 1, 'a hello with a new bootId is a rebooted server: the frame re-mints');
  window.location.hash = 'chat/new';
  await settle();
  assert.equal(page.dataset.view, 'home');
  assert.equal(page.querySelector('[data-chat-design]').hidden, true, 'another chat gives the column back');
  assert.equal(doc.querySelector('.dz-stage'), null, 'and the stage goes');
  const icons = [...doc.querySelectorAll('.tool-icon[data-tool-kind="design"]')];
  assert.ok(icons.length && icons.every((b) => b.hidden), 'the Design icon shows on a design chat only');
  assert.equal(doc.querySelector('.tool-panel .tool-new').hidden, false, 'and another chat keeps its tab row');
  assert.deepEqual(errors, [], 'no listener threw');
});
test('in the real app: a home tile whose design cannot be read stays on #chat, adds no history entry and reloads the list', async () => {
  const chat = designChatAnswer();
  const gone = { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  let held = null;   // set: the design's read waits for release()
  const answer = (url, init = {}) => {
    if (url === `/api/design/${TEN[1].id}`) return held ? held.then(() => gone) : gone;
    return tenDesigns(url, init) ?? chat(url, init);
  };
  const { window, doc, calls } = await boot({ design: true }, {}, { answer, raf: true });
  window.location.hash = '#design';
  await settle(); await settle();
  assert.deepEqual([window.location.hash, homeTiles(doc)], ['#chat', 10], 'precondition: the home\'s list, loaded');
  const depth = window.history.length;
  const gets = designListGets(calls);
  doc.querySelectorAll('.chat-feat-designs .dz-designs a.dz-tile')[1].click();
  await settle(); await settle();
  assert.equal(window.location.hash, '#chat', 'the person stays on the home');
  assert.equal(window.history.length, depth, 'no history entry: Back still leaves the home');
  assert.deepEqual([doc.querySelector('.chat-page').dataset.view, homeTab(doc), designsShown(doc)], ['home', 'design', true], 'the list stays open');
  assert.equal(designListGets(calls), gets + 1, 'the list is read again (the design is gone)');
  assert.equal(homeTiles(doc), 10);
  // The list closed while the read is out: the 404 still leaves the home with the list open and read again.
  let release;
  held = new Promise((r) => { release = r; });
  doc.querySelectorAll('.chat-feat-designs .dz-designs a.dz-tile')[1].click();
  await settle();
  doc.querySelector('.chat-feat-designs-btn').click();
  await settle();
  assert.equal(designsShown(doc), false, 'precondition: closed while the read is out');
  release();
  await settle(); await settle();
  assert.deepEqual([window.location.hash, window.history.length, homeTab(doc), designsShown(doc), homeTiles(doc)],
    ['#chat', depth, 'design', true, 10], 'the home, no entry, the list open and loaded');
});
test('in the real app: a chat with a design takes its Ask frames in its own transcript; hello reloads it', async () => {
  const { window, doc, recv, calls } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const errors = [];
  window.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  await openFromLibrary(window, doc);
  const host = doc.querySelector('[data-chat-design]');
  assert.ok(host.querySelector('.dz-chat-slot .dsc-thread'), 'the design is open above the composer');
  const threadGets = () => calls.filter((c) => c.method === 'GET' && c.url === `/api/ask/threads/${APP_TID}`).length;
  assert.ok(threadGets() >= 1, 'the chat loaded its thread');
  recv({ type: 'ask-message', threadId: APP_TID, message: { id: 'msg_00000001', seq: 1, role: 'assistant', text: 'from the socket', blocks: [], status: 'done' } });
  await settle();
  assert.match(doc.querySelector('.chat-convo > .ask-transcript').textContent, /from the socket/, 'the chat\'s own transcript draws it');
  assert.doesNotMatch(host.textContent, /from the socket/, 'the design draws no message');
  const before = threadGets();
  recv({ type: 'hello', bootId: 'b', runs: [], flags: { design: true } });
  await settle();
  assert.equal(threadGets(), before + 1, 'hello reaches the chat: it reloads its thread');
  assert.deepEqual(errors, [], 'no listener threw');
});
test('in the real app: a chat with a design draws its replies and its round cards in its own transcript; Back to before this asks through the app\'s confirm', async () => {
  let release = null;
  const loaded = new Promise((r) => { release = r; });
  const askMarkdown = () => loaded.then(async () => ({ marked: (await import('marked')).marked, createDOMPurify: (await import('dompurify')).default }));
  const messages = [
    { id: 'msg_00000001', seq: 1, role: 'assistant', text: 'Built the **hero**', blocks: [], status: 'done' },
    { id: 'msg_00000002', seq: 2, role: 'assistant', text: '', status: 'done', blocks: [{ kind: 'card', id: 'card_00000002', state: 'done', card: { type: 'design-round', round: 2, baseVersion: 1, agents: 1, elapsedMs: 1000, costUsd: 0, costKnown: true, summary: 's' } }] },
  ];
  const { window, doc, calls } = await boot({ design: true }, {}, { answer: designChatAnswer(messages), raf: true, hooks: { askMarkdown } });
  const errors = [];
  window.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  await openFromLibrary(window, doc);
  release();
  await settle(); await settle();
  const transcript = doc.querySelector('.chat-convo > .ask-transcript');
  assert.match(transcript.textContent, /hero/, 'the reply is the chat\'s');
  const card = transcript.querySelector('.dsc-card-host[data-design-card="card_00000002"]');
  assert.ok(card, 'the round card is a card of the chat\'s transcript');
  assert.match(card.textContent, /Built by 1 agent/, 'drawn by the open design, with its receipt line');
  assert.ok(card.querySelector('.dsc-root .dsc-thread'), 'the plan and the build sit under the newest round\'s card');
  assert.equal(doc.querySelector('[data-chat-design] .dsc-root'), null, 'not at the end of the chat, where later messages would pass under it');
  const restores = () => calls.filter((c) => c.method === 'POST' && c.url === `/api/design/${APP_DID}/versions/1/restore`).length;
  card.querySelector('.dsc-round button').click();
  await settle();
  assert.equal(doc.getElementById('confirm-modal').classList.contains('hidden'), false, 'the app\'s confirm opened');
  assert.deepEqual([doc.getElementById('confirm-title').textContent, doc.getElementById('confirm-ok').textContent, doc.getElementById('confirm-cancel').textContent],
    ['Go back to before this round?', 'Go back', 'Stay']);
  assert.equal(restores(), 0, 'nothing restores before the answer');
  doc.getElementById('confirm-cancel').click();
  await settle();
  assert.equal(restores(), 0, 'Stay restores nothing');
  assert.deepEqual(errors, [], 'no listener threw');
});

test('in the real app: #chat/new/design lights Chat and is named Chat in the bar, and the chats list stays as the person left it', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const page = doc.querySelector('[data-chat-page]');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });   // a push column, not the overlay
  window.dispatchEvent(new window.Event('resize'));
  window.location.hash = '#chat'; await settle();
  if (page.dataset.history !== 'open') { doc.querySelector('[data-ask-threads-btn]').click(); await settle(); }
  assert.equal(page.dataset.history, 'open', 'precondition: the list is open on Chat');
  window.location.hash = '#chat/new/design';
  await settle();
  assert.deepEqual([window.location.hash, homeTab(doc)], ['#chat', 'design'], 'the home\'s Design tab');
  assert.equal(page.dataset.history, 'open', 'the Design tab\'s address keeps the chats list open');
  assert.deepEqual([...doc.querySelectorAll('.nav button.active')].map((x) => x.dataset.nav), ['chat'], 'the sidebar lights Chat');
  assert.equal(doc.querySelector('.nav button[data-nav="chat"]').getAttribute('aria-current'), 'page');
  assert.equal(doc.getElementById('topnav-title').textContent, 'Chat');
  doc.querySelector('.nav button[data-nav="chat"]').click();
  await settle();
  assert.deepEqual([...doc.querySelectorAll('.nav button.active')].map((x) => x.dataset.nav), ['chat'], 'back on Chat, Chat is lit');
  assert.equal(page.dataset.history, 'open', 'back on Chat, the list is still open');
});
test('in the real app: a design\'s chat lights Chat and is named Chat beside the open chats list, as a chat with no design is', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const page = doc.querySelector('[data-chat-page]');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });   // a push column, not the overlay
  window.dispatchEvent(new window.Event('resize'));
  window.location.hash = '#chat'; await settle();
  if (page.dataset.history !== 'open') { doc.querySelector('[data-ask-threads-btn]').click(); await settle(); }
  assert.equal(page.dataset.history, 'open', 'precondition: the list is open on Chat');
  await openFromLibrary(window, doc);
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  const lit = () => [...doc.querySelectorAll('.nav button.active')].map((x) => x.dataset.nav);
  assert.deepEqual(lit(), ['chat'], 'the design\'s chat lights Chat');
  assert.equal(doc.getElementById('topnav-title').textContent, 'Chat');
  assert.equal(page.dataset.history, 'open', 'the chats list stays open beside a design');
  window.location.hash = '#chat/new';                                // a new chat (the worca logo's route)
  await settle();
  assert.deepEqual(lit(), ['chat'], 'a chat with no design: Chat is lit');
  assert.equal(doc.getElementById('topnav-title').textContent, 'Chat');
  assert.equal(page.dataset.history, 'open', 'and the list is still open');
});
test('in the real app: the design routes no longer switch the chats list to design chats; View › Show › Designs does, and a design chat picked from the list opens', async () => {
  const at = new Date().toISOString();
  const row = (id, o = {}) => ({ id, title: `Chat ${id}`, createdAt: at, updatedAt: at, totals: { costUsd: 0 }, scope: null, inFlight: false,
    waiting: false, tracking: false, trackingRuns: 0, commands: 0, archived: false, ...o });
  const PLAIN = 'ask_00000002';
  const base = designChatAnswer();
  const answer = (url, init = {}) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
    if (url.startsWith('/api/ask/threads?')) {
      const threads = url.includes('show=designs') ? [row(APP_TID, { designId: APP_DID })] : [row(APP_TID, { designId: APP_DID }), row(PLAIN)];
      return reply({ threads, cursor: null, total: threads.length, counts: { all: 2, needs: 0, archived: 0, designs: 1 } });
    }
    return base(url, init);
  };
  const { window, doc, urls } = await boot({ design: true }, {}, { answer, raf: true });
  const page = doc.querySelector('[data-chat-page]');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });   // a push column, not the overlay
  window.dispatchEvent(new window.Event('resize'));
  window.location.hash = '#chat'; await settle();
  if (page.dataset.history !== 'open') { doc.querySelector('[data-ask-threads-btn]').click(); await settle(); }
  const title = () => doc.querySelector('[data-chat-history] .runs-head-title').textContent;
  const rows = () => [...doc.querySelectorAll('[data-chat-history] a.runs-row')].map((a) => a.dataset.rowKey);
  const lastList = () => urls.filter((u) => u.startsWith('/api/ask/threads?')).at(-1);
  assert.deepEqual(rows(), [`chat:${APP_TID}`, `chat:${PLAIN}`], 'Chat lists every chat');
  window.location.hash = '#chat/new/design';
  await settle();
  assert.equal(window.location.hash, '#chat', 'precondition: the alias landed on the home');
  assert.equal(title(), 'Chats', 'the Design tab\'s address keeps the title');
  assert.deepEqual(rows(), [`chat:${APP_TID}`, `chat:${PLAIN}`], 'and every chat');
  assert.doesNotMatch(lastList(), /designs/);
  doc.querySelector('#chats-view-btn').click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Designs').click();
  await settle();
  assert.match(lastList(), /[?&]show=designs(&|$)/, 'the Designs view asks for design chats only');
  assert.deepEqual(rows(), [`chat:${APP_TID}`], 'the chat with a design, alone');
  doc.querySelector(`[data-chat-history] a.runs-row[data-row-key="chat:${APP_TID}"]`).click();
  await settle(); await settle();
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  assert.deepEqual([...doc.querySelectorAll('.nav button.active')].map((x) => x.dataset.nav), ['chat']);
  assert.equal(doc.getElementById('topnav-title').textContent, 'Chat');
});
// The list's New design is pressed from a chat thread: on the home that button is hidden (chat-shell.css, data-fresh),
// which jsdom does not load.
test('in the real app: under View › Show › Designs the chats list\'s New, pressed in a chat, gives the Chat home\'s Design tab, Chat lit', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const page = doc.querySelector('[data-chat-page]');
  window.location.hash = `#chat/${APP_TID}`; await settle(); await settle();
  assert.equal(page.dataset.view, 'thread', 'precondition: a chat is open');
  const btn = doc.querySelector('[data-chat-history] .runs-head > .chat-list-new');
  assert.match(btn.getAttribute('aria-label'), /^New chat /);
  doc.querySelector('#chats-view-btn').click();
  [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')].find((b) => b.querySelector('.wfv-menu-l').textContent === 'Designs').click();
  await settle();
  assert.equal(btn.getAttribute('aria-label'), 'New design');
  const depth = window.history.length;
  btn.click();
  await settle(); await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(window.history.length, depth + 1, 'one entry: Back returns to the chat');
  assert.deepEqual([page.dataset.view, homeTab(doc)], ['home', 'design'], 'the home, the Design tab in front');
  assert.equal(doc.querySelector('[data-chat-design]').hidden, true, 'the design chat is left');
  assert.deepEqual([...doc.querySelectorAll('.nav button.active')].map((x) => x.dataset.nav), ['chat']);
});
test('in the real app: Chat after #chat/new/design shows the Chat home with no New design in the head', async () => {
  const { window, doc } = await boot({ design: true }, {}, { answer: designChatAnswer(), raf: true });
  const page = doc.querySelector('[data-chat-page]');
  window.location.hash = '#chat'; await settle();
  window.location.hash = '#chat/new/design';
  await settle();
  assert.deepEqual([page.dataset.view, homeTab(doc)], ['home', 'design'], 'precondition: the home\'s Design tab');
  doc.querySelector('.nav button[data-nav="chat"]').click();
  await settle();
  assert.equal(window.location.hash, '#chat');
  assert.equal(page.dataset.view, 'home', 'Chat shows its home');
  assert.equal(doc.querySelector('[data-chat-design]').hidden, true, 'no design start in the slot');
  assert.equal(doc.querySelector('.chat-convo > .chat-home .ask-composer textarea.ask-input') !== null, true, 'the composer is in the home\'s hero');
  assert.equal(doc.querySelector('.chat-head').textContent.includes('New design'), false, 'the head never says New design');
});

// Several designs per chat: APP_TID holds APP_DID (a web page, building) and APP_DID2 (a deck). The thread GET answers
// the active one; PATCH activeDesignId switches it; DELETE drops a design and the next one shows.
const APP_DID2 = 'd_0000000000a2';
const APP_BID2 = 'b_0000000000a2';
function twoDesignAnswer({ active = APP_DID, build2 = 'building', messages = [] } = {}) {
  const state = { active, ids: [APP_DID, APP_DID2], patches: [], order: [] };
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const designs = () => [{ id: APP_DID, title: 'Apsida landing page', kind: 'web' }, { id: APP_DID2, title: 'Launch deck', kind: 'presentation' }].filter((d) => state.ids.includes(d.id));
  const thread = () => ({ id: APP_TID, mode: 'design', title: 'Apsida', ...(state.ids.length ? { designId: state.active, designs: designs() } : {}) });
  const base = designChatAnswer(messages);
  const answer = (url, init = {}) => {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (url === `/api/ask/threads/${APP_TID}`) state.order.push(method);
    if (method === 'PATCH' && url === `/api/ask/threads/${APP_TID}`) {
      const body = JSON.parse(init.body);
      state.patches.push(body);
      if (!state.ids.includes(body.activeDesignId)) return reply({ error: 'design not found in this chat', code: 'NOT_IN_CHAT' }, 404);
      state.active = body.activeDesignId;
      return reply({ thread: thread() });
    }
    if (method === 'GET' && url === `/api/ask/threads/${APP_TID}`) return reply({ thread: thread(), messages, attachments: [], runLinks: [], inFlight: null });
    if (method === 'GET' && url === `/api/design/${APP_DID2}`) {
      return reply({
        design: { id: APP_DID2, kind: 'presentation', title: 'Launch deck', version: 0, threadId: APP_TID }, plan: null, sections: [], versions: [],
        build: build2 ? { id: APP_BID2, designId: APP_DID2, round: 1, kind: 'first', status: build2, reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: build2 === 'building' ? null : '2026-11-05T10:01:00Z' } : null,
      });
    }
    if (method === 'POST' && url === `/api/design/${APP_DID2}/preview-token`) return reply({ base: '/design-preview/TOK2', expiresAt: Date.now() + 43200000 });
    if (method === 'DELETE' && /^\/api\/design\/d_[0-9a-f]{12}$/.test(url)) {
      const id = url.split('/').pop();
      state.ids = state.ids.filter((x) => x !== id);
      if (state.active === id) state.active = state.ids.at(-1) ?? null;
      return reply({ ok: true });
    }
    return base(url, init);
  };
  return { answer, state };
}
const openTwoDesignChat = async (window) => { window.location.hash = `chat/${APP_TID}`; await settle(); await settle(); };
const switchLabel = (doc) => doc.querySelector('.chat-head .chat-head-design [data-dz-switch]')?.textContent ?? null;

// One Design tab per design: the strip's Design tabs (title, selected), the tab in front, and clicks on them.
const designTabs = (doc) => [...doc.querySelectorAll('.tool-panel .tool-tab-item[data-kind="design"]')]
  .map((n) => [n.querySelector('.tool-tab-text').textContent, n.querySelector('.tool-tab').getAttribute('aria-selected') === 'true']);
const designTabButton = (doc, title) => [...doc.querySelectorAll('.tool-panel .tool-tab-item[data-kind="design"]')]
  .find((n) => n.querySelector('.tool-tab-text').textContent === title)?.querySelector('.tool-tab');
const stageShows = (doc) => !!doc.querySelector('.tool-panel:not([hidden]) .tool-body[data-kind="design"] .dz-stage');
const TOOLS = 'worca-cc.tools';
/** A two-design chat open on design 1, then design 2 made active elsewhere (start_design): two Design tabs. */
async function twoTabs(opts = {}) {
  const two = twoDesignAnswer(opts.answer);
  const b = await boot({ design: true }, {}, { answer: two.answer, raf: true, seed: opts.seed });
  const errors = [];
  b.window.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  await openTwoDesignChat(b.window);
  return { ...b, two, errors };
}

test('in the real app: design-attached for a NEW design of the chat on screen opens a second Design tab with its stage; the first tab keeps design 1', async () => {
  const { doc, recv, sent, two, errors } = await twoTabs();
  assert.equal(switchLabel(doc), 'Apsida landing page', 'precondition: the first design shows, with the switch');
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true]], 'its own tab, titled');
  assert.ok(sent.some((m) => m.type === 'subscribe' && m.designBuildId === APP_BID));
  two.state.active = APP_DID2;   // start_design made a second design, now active
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  assert.equal(switchLabel(doc), 'Launch deck', 'the head names the new design');
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind').textContent, 'Presentation');
  assert.deepEqual(designTabs(doc), [['Apsida landing page', false], ['Launch deck', true]], 'a new tab, in front; the first keeps design 1');
  assert.ok(stageShows(doc), 'the new tab shows a stage');
  assert.ok(sent.some((m) => m.type === 'subscribe' && m.designBuildId === APP_BID2), 'the new design\'s stage: it subscribes to its build');
  assert.deepEqual(two.state.patches, [], 'nothing asked of the server');
  assert.deepEqual(errors, [], 'no listener threw');
});

test('in the real app: clicking design 1\'s tab PATCHes it active; the dock, head and next message follow', async () => {
  const { doc, recv, window, two, errors } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  const posts = [];
  const answer = two.answer;
  window.fetch = globalThis.fetch = (u, init = {}) => {
    if (String(u) === `/api/ask/threads/${APP_TID}/messages` && String(init.method).toUpperCase() === 'POST') {
      posts.push(JSON.parse(init.body));
      return Promise.resolve({ ok: true, status: 202, json: async () => ({ userMessageId: 'msg_1', assistantMessageId: 'msg_2' }), text: async () => '' });
    }
    const own = answer(String(u), init);
    return Promise.resolve(own || { ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
  };
  designTabButton(doc, 'Apsida landing page').click();
  await settle(); await settle();
  assert.deepEqual(two.state.patches, [{ activeDesignId: APP_DID }]);
  assert.equal(switchLabel(doc), 'Apsida landing page', 'the head follows');
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind').textContent, 'Web page', 'the dock is design 1\'s');
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true], ['Launch deck', false]], 'its tab stays in front');
  assert.ok(stageShows(doc), 'with its stage');
  const input = doc.querySelector('.chat-dock .ask-composer textarea.ask-input');
  input.value = 'A new menu';
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  doc.querySelector('.chat-dock [data-ask-send]').click();
  await settle();
  assert.equal(posts.at(-1)?.design?.designId, APP_DID, 'the next message names design 1');
  assert.deepEqual(errors, [], 'no listener threw');
});

test('in the real app: a reload brings back both Design tabs, each titled, the active design\'s in front, with no PATCH during boot', async () => {
  const first = await twoTabs();
  first.two.state.active = APP_DID2;
  first.recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  designTabButton(first.doc, 'Apsida landing page').click();   // the person left on design 1's tab
  await settle(); await settle();
  const seed = { [TOOLS]: first.window.localStorage.getItem(TOOLS) };
  const again = await twoTabs({ seed, answer: { active: APP_DID2 } });   // meanwhile design 2 became active elsewhere
  assert.deepEqual(designTabs(again.doc), [['Apsida landing page', false], ['Launch deck', true]], 'the server\'s active design is in front');
  assert.equal(switchLabel(again.doc), 'Launch deck');
  assert.ok(stageShows(again.doc));
  assert.deepEqual(again.two.state.patches, [], 'opening a chat never PATCHes');
  assert.deepEqual(again.errors, []);
});

test('in the real app: a reload whose stored tabs include a deleted design closes that tab and sends no PATCH', async () => {
  const first = await twoTabs();
  first.two.state.active = APP_DID2;
  first.recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  const seed = { [TOOLS]: first.window.localStorage.getItem(TOOLS) };   // design 2's tab in front
  const two = twoDesignAnswer();
  two.state.ids = [APP_DID];   // design 2 was deleted meanwhile
  const { window, doc, errors } = await (async () => {
    const b = await boot({ design: true }, {}, { answer: two.answer, raf: true, seed });
    const errs = [];
    b.window.addEventListener('error', (e) => { errs.push(String(e.error?.stack ?? e.message)); });
    await openTwoDesignChat(b.window);
    return { ...b, errors: errs };
  })();
  await settle();
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true]]);
  assert.ok(stageShows(doc));
  assert.deepEqual(two.state.patches, [], 'no PATCH');
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  assert.deepEqual(errors, []);
});

test('in the real app: deleting design 2 elsewhere closes its tab', async () => {
  const { doc, recv, two } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  two.state.ids = [APP_DID];
  two.state.active = APP_DID;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settle(); await settle();
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true]]);
  assert.equal(switchLabel(doc), null);
  assert.deepEqual(two.state.patches, []);
});

test('in the real app: another tab deletes the design whose tab is not in front: its tab closes, the design shown stays', async () => {
  const { doc, recv, two } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  two.state.active = APP_DID;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settle(); await settle();
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true], ['Launch deck', false]], 'precondition');
  const kind = doc.querySelector('.chat-head .chat-head-design .chat-head-kind');
  const input = doc.querySelector('.chat-dock .ask-composer textarea.ask-input');
  input.focus();                // the person is typing when the frame arrives
  two.state.ids = [APP_DID];   // deleted elsewhere; its frame names the design still active
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settle(); await settle();
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind'), kind, 'the same studio stays');
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true]], 'the deleted design\'s tab closes');
  assert.equal(doc.activeElement, input, 'a delete elsewhere leaves the keyboard focus in the composer');
  assert.deepEqual(two.state.patches, []);
});

test('in the real app: the chat\'s last design going closes its Design tabs', async () => {
  const { doc, recv, two } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  assert.equal(designTabs(doc).length, 2, 'precondition');
  two.state.ids = [];
  recv({ type: 'design-attached', threadId: APP_TID, designId: null });
  await settle(); await settle();
  assert.deepEqual(designTabs(doc), []);
  assert.deepEqual(two.state.patches, []);
});

test('in the real app: the Design icon opens the active design\'s tab, not the newest', async () => {
  const { doc, recv, two } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  two.state.active = APP_DID;    // another tab of the browser switched back
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settle(); await settle();
  doc.querySelector('.tool-panel .tool-new').click();   // the + page: no tab in front
  await settle();
  assert.deepEqual(designTabs(doc).map(([, on]) => on), [false, false], 'precondition: no Design tab in front');
  [...doc.querySelectorAll('.tool-icon[data-tool-kind="design"]')].find((b) => !b.hidden).click();
  await settle(); await settle();
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true], ['Launch deck', false]]);
  assert.deepEqual(two.state.patches, [], 'its own tab: nothing to switch');
});

test('in the real app: closing the active design\'s tab mounts its neighbour and makes that design active', async () => {
  const { doc, recv, window, two, errors } = await twoTabs();
  two.state.active = APP_DID2;
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  designTabButton(doc, 'Launch deck').dispatchEvent(new window.MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
  await settle(); await settle();
  assert.deepEqual(two.state.patches, [{ activeDesignId: APP_DID }]);
  assert.deepEqual(designTabs(doc), [['Apsida landing page', true]]);
  assert.equal(switchLabel(doc), 'Apsida landing page');
  assert.ok(stageShows(doc));
  assert.deepEqual(errors, []);
});

test('in the real app: picking a design in the head menu PATCHes and shows it', async () => {
  const two = twoDesignAnswer();
  const { window, doc } = await boot({ design: true }, {}, { answer: two.answer, raf: true });
  await openTwoDesignChat(window);
  doc.querySelector('.chat-head [data-dz-switch]').click();
  const items = [...doc.querySelectorAll('.wfv-menu [role="menuitemradio"]')];
  assert.deepEqual(items.map((b) => b.getAttribute('aria-checked')), ['true', 'false']);
  items[1].click();
  await settle(); await settle();
  assert.deepEqual(two.state.patches, [{ activeDesignId: APP_DID2 }]);
  assert.equal(switchLabel(doc), 'Launch deck');
});

test('in the real app: openDesignChat for a non-active design of a chat PATCHes it active before routing; on screen it refreshes', async () => {
  const two = twoDesignAnswer();
  const { window, doc } = await boot({ design: true }, {}, { answer: two.answer, raf: true });
  window.location.hash = `design/${APP_DID2}`;
  await settle(); await settle();
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  assert.deepEqual(two.state.patches, [{ activeDesignId: APP_DID2 }]);
  assert.deepEqual(two.state.order.slice(0, 2), ['PATCH', 'GET'], 'the switch lands before the chat loads');
  assert.equal(switchLabel(doc), 'Launch deck');
  // The chat is on screen: opening its other design changes no address, so the panel reads the chat again.
  window.location.hash = `design/${APP_DID}`;
  await settle(); await settle();
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  assert.deepEqual(two.state.patches.at(-1), { activeDesignId: APP_DID });
  assert.equal(switchLabel(doc), 'Apsida landing page');
});

test('in the real app: deleting the active design of a two-design chat shows the other', async () => {
  const two = twoDesignAnswer({ active: APP_DID2, build2: 'done' });
  const { window, doc } = await boot({ design: true }, {}, { answer: two.answer, raf: true });
  await openTwoDesignChat(window);
  assert.equal(switchLabel(doc), 'Launch deck', 'precondition');
  doc.querySelector('.chat-head [data-dz-more]').click();
  const del = [...doc.querySelectorAll('.menu.dz-more .menu-item')].find((b) => b.textContent === 'Delete');
  assert.equal(del.hasAttribute('aria-disabled'), false, 'its build is done: Delete is on');
  del.click();
  await settle();
  doc.getElementById('confirm-ok').click();
  await settle(); await settle();
  assert.deepEqual(two.state.ids, [APP_DID]);
  assert.equal(window.location.hash, `#chat/${APP_TID}`, 'the chat stays');
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind').textContent, 'Web page', 'the other design shows');
  assert.equal(switchLabel(doc), null, 'one design left: no switch');
});

test('in the real app: another tab deletes the non-active design: the same design stays and its head drops the switch', async () => {
  const two = twoDesignAnswer();
  const { window, doc, recv } = await boot({ design: true }, {}, { answer: two.answer, raf: true });
  await openTwoDesignChat(window);
  assert.equal(switchLabel(doc), 'Apsida landing page', 'precondition: two designs, the switch shows');
  const kind = doc.querySelector('.chat-head .chat-head-design .chat-head-kind');
  two.state.ids = [APP_DID];   // deleted elsewhere; its frame names the design still active
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settle(); await settle();
  assert.equal(switchLabel(doc), null, 'one design left: no switch');
  assert.equal(doc.querySelector('.chat-head .chat-head-design .chat-head-kind'), kind, 'the same studio stays');
});

test('in the real app: a round card of the other design shows as a plain receipt line, with no Back', async () => {
  const messages = [{ id: 'msg_00000002', seq: 2, role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_000000b2', state: 'done', card: { type: 'design-round', designId: APP_DID2, round: 2, kind: 'change', baseVersion: 1, agents: 1, elapsedMs: 1000, costUsd: 0, costKnown: true, summary: 'Round 2 (change): bolder' } },
    { kind: 'card', id: 'card_000000a2', state: 'done', card: { type: 'design-round', designId: APP_DID, round: 2, kind: 'change', baseVersion: 1, agents: 1, elapsedMs: 1000, costUsd: 0, costKnown: true, summary: 'Round 2 (change): warmer' } },
  ] }];
  const two = twoDesignAnswer({ messages });
  const { window, doc, recv } = await boot({ design: true }, {}, { answer: two.answer, raf: true });
  await openTwoDesignChat(window);
  const host = (id) => doc.querySelector(`.chat-convo > .ask-transcript .dsc-card-host[data-design-card="${id}"]`);
  assert.ok(host('card_000000b2').querySelector('.dsc-card-fallback'), 'the other design\'s card: its receipt line');
  // A card that arrives once the design is up is offered to its studio first: the studio declines it too.
  recv({ type: 'ask-message', threadId: APP_TID, message: { id: 'msg_00000003', seq: 3, role: 'assistant', text: '', status: 'done', blocks: [
    { kind: 'card', id: 'card_000000b3', state: 'done', card: { type: 'design-round', designId: APP_DID2, round: 3, kind: 'change', baseVersion: 2, agents: 1, elapsedMs: 1000, costUsd: 0, costKnown: true, summary: 'Round 3 (change): calmer' } }] } });
  await settle();
  assert.ok(host('card_000000b3')?.querySelector('.dsc-card-fallback'), 'a later card of the other design: its receipt line too');
  assert.equal(host('card_000000b2').querySelector('.dsc-round button'), null, 'no Back that would restore this design');
  assert.equal(host('card_000000a2').querySelector('.dsc-card-fallback'), null, 'its own card is drawn by the dock');
  assert.ok(host('card_000000a2').querySelector('.dsc-round'), 'with its round row');
});

// A chat with three designs [A, B, C] (A active), each in its own Design tab.
const T3_D2 = 'd_0000000000a2';
const T3_D3 = 'd_0000000000a3';
const T3_TITLES = { [APP_DID]: 'Apsida landing page', [T3_D2]: 'Launch deck', [T3_D3]: 'Poster' };
const T3_KINDS = { [APP_DID]: 'web', [T3_D2]: 'presentation', [T3_D3]: 'image' };
function threeAnswer() {
  const state = { active: APP_DID, ids: [APP_DID, T3_D2, T3_D3], patches: [], refuse: false };
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  const designs = () => state.ids.map((id) => ({ id, title: T3_TITLES[id], kind: T3_KINDS[id] }));
  const thread = () => ({ id: APP_TID, mode: 'design', title: 'Apsida', ...(state.ids.length ? { designId: state.active, designs: designs() } : {}) });
  const base = designChatAnswer([]);
  const answer = (url, init = {}) => {
    const method = String(init.method ?? 'GET').toUpperCase();
    if (method === 'PATCH' && url === `/api/ask/threads/${APP_TID}`) {
      const body = JSON.parse(init.body);
      state.patches.push(body.activeDesignId);
      if (state.refuse) return reply({ error: 'Wait for the reply to finish, then switch designs.', code: 'TURN_IN_FLIGHT' }, 409);
      if (!state.ids.includes(body.activeDesignId)) return reply({ error: 'design not found in this chat', code: 'NOT_IN_CHAT' }, 404);
      state.active = body.activeDesignId;
      return reply({ thread: thread() });
    }
    if (method === 'GET' && url === `/api/ask/threads/${APP_TID}`) return reply({ thread: thread(), messages: [], attachments: [], runLinks: [], inFlight: null });
    const m = /^\/api\/design\/(d_[0-9a-f]{12})$/.exec(url);
    if (method === 'GET' && m && m[1] !== APP_DID) {
      const id = m[1];
      return reply({ design: { id, kind: T3_KINDS[id], title: T3_TITLES[id], version: 0, threadId: APP_TID }, plan: null, sections: [], versions: [],
        build: { id: 'b_' + id.slice(2), designId: id, round: 1, kind: 'first', status: 'done', reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: '2026-11-05T10:01:00Z' } });
    }
    const t = /^\/api\/design\/(d_[0-9a-f]{12})\/preview-token$/.exec(url);
    if (method === 'POST' && t) return reply({ base: '/design-preview/T' + t[1], expiresAt: Date.now() + 43200000 });
    return base(url, init);
  };
  return { answer, state };
}
const settleTwice = async () => { await settle(); await settle(); };
/** Three Design tabs [A, B, C], A active and in front. */
async function threeTabs() {
  const three = threeAnswer();
  const b = await boot({ design: true }, {}, { answer: three.answer, raf: true });
  const errors = [];
  b.window.addEventListener('error', (e) => { errors.push(String(e.error?.stack ?? e.message)); });
  await openTwoDesignChat(b.window);
  for (const id of [T3_D2, T3_D3]) { three.state.active = id; b.recv({ type: 'design-attached', threadId: APP_TID, designId: id }); await settleTwice(); }
  designTabButton(b.doc, 'Apsida landing page').click();
  await settleTwice();
  three.state.patches.length = 0;
  return { ...b, three, errors };
}

test('in the real app: a design deleted elsewhere while its refused tab is in front makes no other design active', async () => {
  const { doc, recv, three, errors } = await threeTabs();
  three.state.refuse = true;                                     // the focus on B is refused (the reply runs): B stays in front
  designTabButton(doc, 'Launch deck').click();
  await settleTwice();
  assert.deepEqual(three.state.patches, [T3_D2], 'precondition: B was asked for, and refused');
  three.state.refuse = false;
  three.state.patches.length = 0;
  const input = doc.querySelector('.chat-dock .ask-composer textarea.ask-input');
  input.focus();                                                 // the person is typing when the frame arrives
  three.state.ids = [APP_DID, T3_D3];                            // another window deletes B; A stays the active design
  recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID });
  await settleTwice();
  assert.deepEqual(three.state.patches, [], 'a delete elsewhere never PATCHes: the neighbour tab asks for nothing');
  assert.equal(three.state.active, APP_DID, 'the stored active design is still A');
  assert.deepEqual(designTabs(doc).map(([t]) => t), ['Apsida landing page', 'Poster'], 'B\'s tab closed');
  assert.equal((designTabs(doc).find(([, on]) => on) || [null])[0], 'Apsida landing page', 'A, the design the chat works on, is in front');
  assert.equal(doc.activeElement, input, 'the keyboard focus stays in the composer, never on the neighbour\'s tab');
  assert.deepEqual(errors, []);
});

const listRow = (id, o = {}) => { const at = new Date().toISOString(); return { id, title: `Chat ${id}`, createdAt: at, updatedAt: at, totals: { costUsd: 0 }, scope: null, inFlight: false,
  waiting: false, tracking: false, trackingRuns: 0, commands: 0, archived: false, ...o }; };

test('in the real app: a design chat picked from the list, still loading, names How Design works (designChatLoading)', async () => {
  let release = null;
  const gate = new Promise((r) => { release = r; });
  const base = designChatAnswer();
  const answer = (url, init = {}) => {
    const reply = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) });
    if (url.startsWith('/api/ask/threads?')) {
      const threads = [listRow(APP_TID, { designId: APP_DID }), listRow('ask_00000002')];
      return reply({ threads, cursor: null, total: 2, counts: { all: 2, needs: 0, archived: 0, designs: 1 } });
    }
    const own = base(url, init);
    if (own && url === `/api/ask/threads/${APP_TID}`) return gate.then(() => own);
    return own;
  };
  const { window, doc } = await boot({ design: true }, {}, { answer, raf: true });
  const page = doc.querySelector('[data-chat-page]');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  window.dispatchEvent(new window.Event('resize'));
  window.location.hash = '#chat'; await settle();
  if (page.dataset.history !== 'open') { doc.querySelector('[data-ask-threads-btn]').click(); await settle(); }
  const howto = () => [...doc.querySelectorAll('.page-howto')].filter((b) => !b.hidden && !b.closest('.hidden, [hidden], .chat-page[data-history="closed"] .chat-history')).map((b) => b.title);
  assert.deepEqual(howto(), ['How Chat works'], 'precondition: Chat\'s guide');
  doc.querySelector(`[data-chat-history] a.runs-row[data-row-key="chat:${APP_TID}"]`).click();
  await settle();
  assert.equal(window.location.hash, `#chat/${APP_TID}`);
  assert.deepEqual(howto(), ['How Design works'], 'still loading, the row says it holds a design');
  release();
  await settle(); await settle();
});

test('in the real app: turning Design off refreshes the chats list: a stored Designs view then asks show=all', async () => {
  const seed = { 'worca-cc.chats.view': JSON.stringify({ show: 'designs', sort: 'activity', groupBy: 'date', runs: 'nested' }) };
  const answer = (url) => (url.startsWith('/api/ask/threads?')
    ? { ok: true, status: 200, json: async () => ({ threads: [], cursor: null, total: 0, counts: { all: 0, needs: 0, archived: 0, designs: 0 } }) } : undefined);
  const { window, doc, recv, urls } = await boot({ design: true }, {}, { answer, raf: true, seed });
  const page = doc.querySelector('[data-chat-page]');
  Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
  window.dispatchEvent(new window.Event('resize'));
  window.location.hash = '#chat'; await settle();
  if (page.dataset.history !== 'open') { doc.querySelector('[data-ask-threads-btn]').click(); await settle(); }
  const lastList = () => urls.filter((u) => u.startsWith('/api/ask/threads?')).at(-1);
  assert.match(lastList(), /[?&]show=designs(&|$)/, 'precondition: the stored view asks designs');
  recv({ type: 'flags', flags: { design: false } });
  await settle(); await settle();
  assert.match(lastList(), /[?&]show=all(&|$)/, 'the flag flip re-reads the list as All');
});

test('in the real app: a design-gate card built through the registered builder reads the flag: off, it is the plain line', async () => {
  await boot({ design: false });
  const build = chatCardBuilder('design-gate');
  assert.equal(typeof build, 'function', 'registered by the app');
  const doc = new JSDOM('<!doctype html><body></body>').window.document;
  const built = build({ id: 'card_00000001', state: 'gated', card: { type: 'design-gate', kind: 'web', engine: 'codex', label: 'OpenAI Codex', overridable: true, reasons: [], notes: [] } },
    { doc, postCard: async () => ({}), announce: () => {} });
  assert.equal(built.el.textContent, DESIGN_GATE_OFF_LINE);
  assert.equal(built.el.querySelector('[data-ds-gate-review]'), null);
});

// A design chat remembers its Design tab (design-tabs.remember, design-memory.mjs): first visit opens, then it stays as left.
const MEM = 'worca-cc.design';
const finishedAnswer = (build = null) => (url, init = {}) => {
  const method = String(init.method ?? 'GET').toUpperCase();
  if (method === 'GET' && url === `/api/design/${APP_DID}`) {
    const body = {
      design: { id: APP_DID, kind: 'web', title: 'Apsida landing page', version: 1, threadId: APP_TID },
      plan: { canvas: { w: 1280 }, sections: [{ id: 'a', job: 'A', estHeight: 600 }] }, sections: [], versions: [],
      build: build ?? { id: APP_BID, designId: APP_DID, round: 1, kind: 'first', status: 'done', reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: '2026-11-05T10:01:00Z' },
    };
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
  }
  return designChatAnswer()(url, init);
};
const memOf = (window) => JSON.parse(window.localStorage.getItem(MEM) || 'null');
const panelOpen = (window) => (JSON.parse(window.localStorage.getItem(TOOLS) || 'null')?.open || []).includes(`chat:${APP_TID}`);
async function chatThere(opts = {}) {
  const b = await boot({ design: true }, {}, { answer: opts.answer || finishedAnswer(), raf: true, seed: opts.seed });
  b.window.location.hash = `chat/${APP_TID}`;
  await settle(); await settle();
  return b;
}
const away = async (window) => { window.location.hash = 'chat/new'; await settle(); window.location.hash = `chat/${APP_TID}`; await settle(); await settle(); };

test('in the real app: the first open of a design chat opens its tab and marks it seen', async () => {
  const { window, doc } = await chatThere();
  assert.ok(stageShows(doc));
  assert.equal(memOf(window).seen.includes(`${APP_TID}|${APP_DID}`), true);
});
test('in the real app: a Design tab closed by the person stays closed when the chat is left and entered again', async () => {
  const { window, doc } = await chatThere();
  doc.querySelector('.tool-panel .tool-tab-item[data-kind="design"] .tool-tab-close').click();
  await settle();
  await away(window);
  assert.deepEqual(designTabs(doc), []);
  assert.equal(doc.querySelector('.dz-stage'), null);
});
test('in the real app: a hidden panel stays hidden, and an open one comes back with the same tab in front and the stage', async () => {
  const { window, doc } = await chatThere();
  assert.equal(panelOpen(window), true);
  await away(window);
  assert.deepEqual(designTabs(doc).map((t) => t[1]), [true], 'open: the same tab in front');
  assert.ok(stageShows(doc));
  doc.querySelector('.tool-panel .term-hide').click();
  await settle();
  assert.equal(panelOpen(window), false, 'precondition: the person hid the panel');
  await away(window);
  assert.equal(doc.querySelector('.tool-panel').hidden, true);
  assert.equal(panelOpen(window), false);
  assert.equal(doc.querySelector('.dz-stage'), null);
});
test('in the real app: the stage view (viewport) comes back after leaving the chat, and after a reload', async () => {
  const first = await chatThere();
  first.window.__design.stage().setViewport('phone');
  await away(first.window);
  assert.equal(first.window.__design.stage().model().view.viewport, 'phone');
  first.window.__design.stage().setViewport('tablet');
  first.window.location.hash = 'chat/new'; await settle();   // the stage is saved as the chat is left
  const seed = { [TOOLS]: first.window.localStorage.getItem(TOOLS), [MEM]: first.window.localStorage.getItem(MEM) };
  const again = await boot({ design: true }, {}, { answer: finishedAnswer(), raf: true, seed });
  again.window.location.hash = `chat/${APP_TID}`;
  await settle(); await settle();
  assert.equal(again.window.__design.stage().model().view.viewport, 'tablet');
});
test('in the real app: a design deleted through the studio leaves no marker or view behind', async () => {
  const two = twoDesignAnswer();
  const b = await boot({ design: true }, {}, { answer: (u, i) => ((i?.method === 'DELETE') ? two.answer(u, i) : two.answer(u, i)), raf: true });
  b.window.location.hash = `chat/${APP_TID}`;
  await settle(); await settle();
  assert.ok(memOf(b.window).seen.includes(`${APP_TID}|${APP_DID}`));
  b.window.__design.stage()?.setViewport('phone');
  two.state.ids = [APP_DID2]; two.state.active = APP_DID2;
  b.recv({ type: 'design-attached', threadId: APP_TID, designId: APP_DID2 });
  await settle(); await settle();
  const mem = memOf(b.window);
  assert.equal(mem.seen.some((k) => k.endsWith(`|${APP_DID}`)), false, 'the design that left has no marker');
  assert.equal(Object.hasOwn(mem.views || {}, APP_DID), false);
});
test('in the real app: a chat whose design is building opens as before, and a saved view leaves its camera following', async () => {
  const live = { id: APP_BID, designId: APP_DID, round: 1, kind: 'first', status: 'building', reason: null, agentsTotal: 1, layers: 0, costUsd: 0, costKnown: true, startedAt: '2026-11-05T10:00:00Z', endedAt: null };
  const { window, doc, sent } = await chatThere({ answer: finishedAnswer(live) });
  assert.ok(stageShows(doc));
  assert.ok(sent.some((m) => m.type === 'subscribe' && m.designBuildId === APP_BID));
  window.__design.stage().setViewport('phone');
  await away(window);
  assert.equal(window.__design.stage().model().camera.on, true);
  assert.equal(window.__design.stage().model().view.viewport, 'phone');
});
