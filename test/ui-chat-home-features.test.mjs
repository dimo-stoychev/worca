// test/ui-chat-home-features.test.mjs — the Chat home's feature block: tabs, cards, run pickers, More actions, and the
// Design tab's Your designs (the designs list under the cards, designs-grid.mjs, loaded only while it shows).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { fakeClock } from './helpers/design-clock.mjs';
import {
  FEATURE_TABS, FEATURE_CARDS, FEATURE_TAB_KEY, DESIGNS_OPEN_KEY, STARTER_PROMPTS, PICKER_MAX, createFeatureBlock, readFeatureTab, runMention,
  moreActionItems, shownCards, BUILD_MAX,
} from '../ui/public/chat/home-features.mjs';
import { homeIcon } from '../ui/public/chat/home-icons.mjs';

const trackDom = useDomRelease(afterEach);
const made = [];
afterEach(() => { while (made.length) made.pop().destroy(); });

const mapStorage = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };
const throwing = { getItem() { throw new Error('off'); }, setItem() { throw new Error('off'); } };
const flush = async () => { for (let i = 0; i < 3; i += 1) await new Promise((r) => setImmediate(r)); };
const many = (n) => Array.from({ length: n }, (_, i) => ({ id: `d_${String(i + 1).padStart(12, '0')}`, title: `Design ${i + 1}`,
  kind: 'web', status: 'done', updatedAt: '2026-11-05T10:00:00Z', costUsd: 0, costKnown: true, thumb: null }));

// rows: what GET /api/design answers (gets() counts it); hold() keeps the next GET until the returned release runs.
// The block's timers are a fakeClock (`clock`): the grid's 300 ms loading line and its 200 ms reload run on it.
function setup({ storage = mapStorage(), designOn = true, level = 'expert', runs = { live: [], finished: [] }, project = 'demo', rows = [] } = {}) {
  const dom = trackDom(new JSDOM('<!doctype html><body><div id="host"></div></body>', { pretendToBeVisual: true }));
  const doc = dom.window.document;
  const calls = [];
  const rec = (n) => (...a) => { calls.push([n, ...a]); };
  let listed = 0;
  let holding = null;
  const opened = [];
  const deps = {
    setIntent: rec('setIntent'), prefill: rec('prefill'), focusComposer: rec('focusComposer'),
    setDesignFormat: (k) => { calls.push(['setDesignFormat', k]); return designOn; },
    designOn: () => designOn, level: () => level, addProject: rec('addProject'), readinessCheck: rec('readinessCheck'), project: () => project,
    async fetch(url, init = {}) {
      if (String(init.method ?? 'GET').toUpperCase() !== 'GET' || url !== '/api/design') return { ok: false, status: 404, json: async () => ({}) };
      listed += 1;
      const held = holding;
      holding = null;
      if (held) await held;
      return { ok: true, status: 200, json: async () => rows };
    },
    openDesign: (hash) => opened.push(hash),
  };
  const clock = fakeClock();
  const block = createFeatureBlock({ doc, deps, getRuns: () => runs, storage, timers: { setTimeout: clock.set, clearTimeout: clock.clear } });
  made.push(block);
  doc.getElementById('host').append(block.el);
  const click = (el) => el.dispatchEvent(new dom.window.Event('click', { bubbles: true }));
  const key = (el, k) => el.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const card = (id) => block.el.querySelector(`[data-card="${id}"]`);
  const menuItems = () => [...doc.querySelectorAll('.menu [role=menuitem]')].map((b) => b.textContent);
  const q = (sel) => block.el.querySelector(sel);
  const designsBtn = () => q('.chat-feat-foot > .chat-feat-designs-btn');
  const region = () => q('#chat-feat-designs');
  const findHold = () => q('.chat-feat-foot > .chat-feat-find');
  const tiles = () => [...block.el.querySelectorAll('#chat-feat-designs a.dz-tile')];
  const hold = () => { let release; holding = new Promise((r) => { release = r; }); return () => release(); };
  return { dom, doc, block, calls, click, key, card, menuItems, deps, clock, gets: () => listed, opened, hold, q, designsBtn, region, findHold, tiles,
    tab: (t) => block.el.querySelector(`#chat-feat-tab-${t}`) };
}
const tabsText = (s) => [...s.block.el.querySelectorAll('[role=tab]:not([hidden])')].map((t) => t.textContent);

test('four tabs in order, one selected, roving tabindex', () => {
  const s = setup();
  assert.deepEqual(tabsText(s), ['Build', 'Review', 'Design', 'Automate']);
  const sel = [...s.block.el.querySelectorAll('[role=tab]')].filter((t) => t.getAttribute('aria-selected') === 'true');
  assert.equal(sel.length, 1);
  assert.equal(sel[0].dataset.tab, 'build');
  assert.deepEqual([...s.block.el.querySelectorAll('[role=tab]')].map((t) => t.tabIndex), [0, -1, -1, -1]);
  assert.equal(s.block.el.getAttribute('aria-label'), 'Start something');
  assert.equal(s.block.el.querySelector('[role=tablist]').getAttribute('aria-label'), 'Start something');
  assert.equal(s.block.el.querySelector('#chat-feat-tab-build').getAttribute('aria-controls'), 'chat-feat-panel');
  assert.equal(s.block.el.querySelector('#chat-feat-panel').getAttribute('role'), 'tabpanel');
});

test('arrows wrap, Home / End jump; a key selects, focuses and writes storage', () => {
  const s = setup();
  const t = (n) => s.block.el.querySelector(`#chat-feat-tab-${n}`);
  s.key(t('build'), 'ArrowLeft');
  assert.equal(s.block.tab(), 'automate');
  assert.equal(s.doc.activeElement, t('automate'));
  s.key(t('automate'), 'ArrowRight');
  assert.equal(s.block.tab(), 'build');
  s.key(t('build'), 'End');
  assert.equal(s.block.tab(), 'automate');
  s.key(t('automate'), 'Home');
  assert.equal(s.block.tab(), 'build');
});

test('remembered tab: none → build; review stored → review; garbage → build; throwing storage → build and a click still switches', () => {
  assert.equal(readFeatureTab(mapStorage()), 'build');
  assert.equal(readFeatureTab(mapStorage({ [FEATURE_TAB_KEY]: 'review' })), 'review');
  assert.equal(readFeatureTab(mapStorage({ [FEATURE_TAB_KEY]: 'nope' })), 'build');
  assert.equal(readFeatureTab(throwing), 'build');
  const st = mapStorage();
  const s = setup({ storage: st });
  s.click(s.block.el.querySelector('#chat-feat-tab-review'));
  assert.equal(st.m.get(FEATURE_TAB_KEY), 'review');
  const s2 = setup({ storage: st });
  assert.equal(s2.block.tab(), 'review');
  const s3 = setup({ storage: throwing });
  s3.click(s3.block.el.querySelector('#chat-feat-tab-automate'));
  assert.equal(s3.block.tab(), 'automate');
  assert.ok(s3.card('track'));
});

test('design off: no Design tab; a stored design reads build and is not overwritten; turning it on shows it', () => {
  const st = mapStorage({ [FEATURE_TAB_KEY]: 'design' });
  assert.equal(readFeatureTab(st, { designOn: false }), 'build');
  const s = setup({ storage: st, designOn: false });
  assert.deepEqual(tabsText(s), ['Build', 'Review', 'Automate']);
  assert.equal(s.block.tab(), 'build');
  assert.equal(st.m.get(FEATURE_TAB_KEY), 'design');
  s.block.select('design');
  assert.equal(s.block.tab(), 'build');
  s.block.setDesignOn(true);
  assert.deepEqual(tabsText(s), ['Build', 'Review', 'Design', 'Automate']);
  assert.equal(s.block.tab(), 'design');
  s.block.setDesignOn(false);
  assert.equal(s.block.tab(), 'build');
});

test("each tab's cards: exact label, hint and order; one .chat-ic each; no img, no badge", () => {
  const s = setup();
  for (const t of FEATURE_TABS) {
    s.block.select(t);
    const cards = [...s.block.el.querySelectorAll('.chat-feat-card')];
    const want = shownCards(t, { flags: {} });
    assert.deepEqual(cards.map((c) => c.dataset.card), want.map((c) => c.id));
    cards.forEach((c, i) => {
      assert.equal(c.querySelector('.chat-feat-card-l').textContent, want[i].label);
      assert.equal(c.querySelector('.chat-feat-card-h').textContent, want[i].hint);
      assert.equal(c.querySelectorAll('.chat-ic').length, 1);
      assert.ok(c.querySelector('.chat-ic svg'));
    });
    assert.equal(s.block.el.querySelectorAll('img, .badge, .chat-home-act-badge').length, 0);
  }
  assert.deepEqual(FEATURE_CARDS.build.map((c) => c.label), ['New run', 'Build workflow', 'Fix an issue', 'Research', 'Write a script']);
  assert.equal(FEATURE_CARDS.build.at(-1).hint, 'Automate a check');
  assert.deepEqual(FEATURE_CARDS.automate.map((c) => c.hint), ['Nightly or on a timer', 'Start after another', 'Review new PRs hourly', 'Follow it live', 'Answers while you’re out']);
});

test('never says Shaper (the whole block, every tab, and the menu)', () => {
  const s = setup();
  for (const t of FEATURE_TABS) { s.block.select(t); assert.ok(!/Shaper/.test(s.block.el.textContent), t); }
  s.click(s.block.el.querySelector('.chat-feat-more'));
  assert.ok(!s.menuItems().some((l) => /Shaper/.test(l)));
});

const ACTIONS = [
  ['run', [['setIntent', 'run']]], ['workflow', [['setIntent', 'workflow']]],
  ['fix', [['prefill', STARTER_PROMPTS.fix], ['focusComposer']]], ['research', [['prefill', STARTER_PROMPTS.research], ['focusComposer']]],
  ['review-pr', [['prefill', STARTER_PROMPTS.reviewPr], ['focusComposer']]], ['security', [['prefill', STARTER_PROMPTS.security], ['focusComposer']]],
  ['review-doc', [['prefill', STARTER_PROMPTS.reviewDoc], ['focusComposer']]],
  ['web', [['setDesignFormat', 'web']]], ['presentation', [['setDesignFormat', 'presentation']]], ['pitch', [['setDesignFormat', 'pitch']]],
  ['video', [['setDesignFormat', 'video']]], ['document', [['setDesignFormat', 'document']]],
  ['script', [['setIntent', 'script']]], ['schedule', [['setIntent', 'schedule']]], ['chain', [['prefill', STARTER_PROMPTS.chain], ['focusComposer']]], ['watch', [['prefill', STARTER_PROMPTS.watch], ['focusComposer']]],
  ['away', [['setIntent', 'away'], ['prefill', "I'm away now"]]],
];
test("each card's action: the deps calls and their arguments", () => {
  for (const [id, want] of ACTIONS) {
    const s = setup();
    const tab = FEATURE_TABS.find((t) => FEATURE_CARDS[t].some((c) => c.id === id));
    s.block.select(tab);
    s.click(s.card(id));
    assert.deepEqual(s.calls, want, id);
  }
  for (const text of Object.values(STARTER_PROMPTS)) assert.ok(text.endsWith(' '), text);
  const s = setup({ designOn: false });
  s.block.select('automate');
  assert.ok(s.card('away'));
});

test('track: the picker lists at most 8 live runs and an empty row; a pick prefills runMention; setIntent(track,{focus:false}) comes first', () => {
  const live = Array.from({ length: 10 }, (_, i) => ({ title: `Run ${i}`, project: 'p', pipelineId: `pl${i}` }));
  const s = setup({ runs: { live, finished: [] } });
  s.block.select('automate');
  s.click(s.card('track'));
  assert.deepEqual(s.calls[0], ['setIntent', 'track', { focus: false }]);
  assert.equal(s.menuItems().length, PICKER_MAX);
  assert.equal(s.card('track').getAttribute('aria-expanded'), 'true');
  s.click(s.doc.querySelector('.menu [role=menuitem]'));
  assert.deepEqual(s.calls.at(-1), ['prefill', runMention(live[0])]);
  assert.equal(runMention({ title: ' x ', runId: 'r1' }), '“x” (#r1)');
  assert.equal(runMention({}), '“Run”');
  const e = setup();
  e.block.select('automate');
  e.click(e.card('track'));
  assert.deepEqual(e.menuItems(), ['Nothing running']);
});

test('diff: the Finished picker, the same as track', () => {
  const finished = [{ title: 'Done', pipelineId: 'pl1' }];
  const s = setup({ runs: { live: [], finished } });
  s.block.select('review');
  s.click(s.card('diff'));
  assert.deepEqual(s.calls[0], ['setIntent', 'diff', { focus: false }]);
  assert.deepEqual(s.menuItems(), ['Done']);
  assert.equal(s.doc.querySelector('.menu').textContent.includes('Finished'), true);
  const e = setup();
  e.block.select('review');
  e.click(e.card('diff'));
  assert.deepEqual(e.menuItems(), ['No finished runs']);
});

test('Escape on a picker with only the disabled row closes it', () => {
  const s = setup();
  s.block.select('automate');
  s.click(s.card('track'));
  assert.ok(s.doc.querySelector('.menu'));
  s.key(s.card('track'), 'Escape');
  assert.equal(s.doc.querySelector('.menu'), null);
});

test('closeMenu returns focus to the anchor only when focus was inside', () => {
  const live = [{ title: 'R', pipelineId: 'p1' }];
  const s = setup({ runs: { live, finished: [] } });
  s.block.select('automate');
  s.click(s.card('track'));
  s.doc.querySelector('.menu [role=menuitem]').focus();
  s.block.closeMenu();
  assert.equal(s.doc.activeElement, s.card('track'));
  s.click(s.card('track'));
  const outside = s.doc.createElement('button');
  s.doc.body.append(outside);
  outside.focus();
  s.block.closeMenu();
  assert.equal(s.doc.activeElement, outside);
});

test('More actions: D11 order at expert with flags on; simple drops the advanced items; scripts / tasks flags; away never', () => {
  const s = setup();
  s.block.setFlags({ scripts: true, tasks: true });
  s.click(s.block.el.querySelector('.chat-feat-more'));
  assert.deepEqual(s.menuItems(), ['Add project', 'Readiness check', 'Tidy memory', 'Team metrics', 'Add a model', 'New workspace', 'Remember something', 'Find tasks'], 'Build shows the card');
  const f = s.block.el.querySelector('.chat-feat-more');
  assert.equal(f.getAttribute('aria-haspopup'), 'menu');
  for (const t of ['review', 'automate']) {
    s.block.select(t);
    s.click(s.block.el.querySelector('.chat-feat-more'));
    assert.deepEqual(s.menuItems(), ['Write a script', 'Add project', 'Readiness check', 'Tidy memory', 'Team metrics', 'Add a model', 'New workspace', 'Remember something', 'Find tasks'], t);
  }
  const simple = setup({ level: 'simple' });
  simple.block.setFlags({ scripts: true, tasks: true });
  simple.click(simple.block.el.querySelector('.chat-feat-more'));
  assert.deepEqual(simple.menuItems(), ['Add project', 'Readiness check', 'Tidy memory']);
  simple.block.select('review');
  simple.click(simple.block.el.querySelector('.chat-feat-more'));
  assert.deepEqual(simple.menuItems(), ['Write a script', 'Add project', 'Readiness check', 'Tidy memory']);
  const off = setup();
  off.block.setFlags({ scripts: false, tasks: false });
  off.click(off.block.el.querySelector('.chat-feat-more'));
  assert.ok(!off.menuItems().includes('Write a script') && !off.menuItems().includes('Find tasks'));
  assert.ok(!off.menuItems().includes('Step away'));
});

test('More actions: Pinned lists visible pins; a pin arms run with the workflow; items call deps', () => {
  const s = setup();
  s.block.setPins({ pins: ['wf_pay'], workflows: [{ id: 'wf_pay', name: 'Payroll close' }] });
  s.click(s.block.el.querySelector('.chat-feat-more'));
  const labels = s.menuItems();
  assert.deepEqual(labels.slice(-1), ['Payroll close']);
  assert.ok(s.doc.querySelector('.menu').textContent.includes('Pinned'));
  assert.ok(!labels.includes('Shaper'));
  s.click([...s.doc.querySelectorAll('.menu [role=menuitem]')].at(-1));
  assert.deepEqual(s.calls.at(-1), ['setIntent', 'run', { workflow: { id: 'wf_pay', name: 'Payroll close' } }]);
  const t = setup();
  t.click(t.block.el.querySelector('.chat-feat-more'));
  const byLabel = (l) => [...t.doc.querySelectorAll('.menu [role=menuitem]')].find((b) => b.textContent === l);
  t.click(byLabel('Add project'));
  t.click(t.block.el.querySelector('.chat-feat-more'));
  t.click(byLabel('Readiness check'));
  assert.deepEqual(t.calls.map((c) => c[0]), ['addProject', 'readinessCheck']);
});

test('Tidy memory: with a project → prefill names it and arms run; without → no "on"', () => {
  for (const [project, text] of [['demo', 'Run Memory defragment on demo'], ['', 'Run Memory defragment']]) {
    const calls = [];
    const deps = { setIntent: (...a) => calls.push(['setIntent', ...a]), prefill: (t) => calls.push(['prefill', t]) };
    const items = moreActionItems({ level: 'expert', flags: {}, project, deps });
    items.find((i) => i.label === 'Tidy memory').onSelect();
    assert.deepEqual(calls, [['setIntent', 'run'], ['prefill', text]]);
  }
});

test('level and git markers', () => {
  const s = setup();
  const all = FEATURE_TABS.flatMap((t) => FEATURE_CARDS[t]);
  const adv = all.filter((c) => c.min === 'advanced').map((c) => c.id).sort();
  assert.deepEqual(adv, ['chain', 'diff', 'schedule', 'watch']);
  s.block.select('review');
  assert.equal(s.card('diff').dataset.minLevel, 'advanced');
  assert.ok('needsGit' in s.card('diff').dataset);
  assert.ok(!('needsGit' in s.card('security').dataset));
  assert.equal(s.card('security').dataset.minLevel, 'simple');
  const sc = FEATURE_CARDS.build.find((c) => c.id === 'script');
  assert.deepEqual([sc.min, sc.flag, 'needsGit' in sc], ['simple', 'scripts', false]);
  assert.deepEqual(all.filter((c) => c.needsGit).map((c) => c.id), ['diff']);
});

const shown = (el) => !!el && !el.hidden;
const chevron = (s) => s.designsBtn().lastElementChild.innerHTML;
const iconHtml = (s, name, size) => homeIcon(s.doc, name, size).innerHTML;

test('the foot: Your designs on the Design tab and no More actions; More actions on the others; the arrow keys repaint it; no #chat/new/design link', () => {
  const s = setup();
  assert.deepEqual([...s.block.el.children].map((c) => c.className), ['chat-feat-head', 'chat-feat-panel', 'chat-feat-foot', 'chat-feat-designs'], 'the mock\'s order');
  assert.deepEqual([...s.q('.chat-feat-foot').children].map((c) => c.className), ['btn chat-feat-designs-btn', 'chat-feat-find']);
  const b = s.designsBtn();
  assert.deepEqual([b.tagName, b.type, b.getAttribute('aria-expanded'), b.getAttribute('aria-controls')], ['BUTTON', 'button', 'false', 'chat-feat-designs']);
  assert.deepEqual([...b.children].map((c) => `${c.tagName} ${c.className}`), ['SPAN chat-ic', 'SPAN ', 'SPAN chat-ic']);
  assert.equal(b.children[1].textContent, 'Your designs');
  assert.equal(b.textContent, 'Your designs');
  assert.equal(b.firstElementChild.innerHTML, iconHtml(s, 'widgets', 14));
  assert.equal(chevron(s), iconHtml(s, 'chevron-down', 12), 'closed: the chevron points down');
  assert.equal(s.findHold().firstElementChild.innerHTML, iconHtml(s, 'search', 14));
  assert.equal(s.region().id, 'chat-feat-designs');
  const foot = (t) => [shown(s.q('.chat-feat-more')), shown(s.designsBtn()), shown(s.findHold()), shown(s.region()), t];
  for (const t of ['build', 'review', 'automate']) {
    s.block.select(t);
    assert.deepEqual(foot(t), [true, false, false, false, t]);
  }
  s.block.select('design');
  assert.deepEqual(foot('design'), [false, true, false, false, 'design'], 'never both; the list stays closed');
  s.key(s.tab('design'), 'ArrowRight');
  assert.deepEqual(foot(s.block.tab()), [true, false, false, false, 'automate'], 'an arrow key repaints the foot');
  s.key(s.tab('automate'), 'ArrowLeft');
  assert.deepEqual(foot(s.block.tab()), [false, true, false, false, 'design']);
  for (const t of FEATURE_TABS) {
    s.block.select(t);
    assert.equal(s.block.el.querySelector('a[href*="design"]'), null, t);
    assert.ok([...s.q('#chat-feat-panel').children].every((c) => c.classList.contains('chat-feat-card')), `${t}: the panel holds the cards only`);
  }
  s.block.select('design');
  s.block.setDesignOn(false);
  assert.deepEqual(foot(s.block.tab()), [true, false, false, false, 'build'], 'flag off: no button');
  // More actions open on Build when the flag comes back on with Design the picked tab: the menu goes with its button.
  s.click(s.q('.chat-feat-more'));
  assert.ok(s.menuItems().length > 0, 'precondition: the More menu is open');
  s.block.setDesignOn(true);
  assert.deepEqual(foot(s.block.tab()), [false, true, false, false, 'design'], 'flag on: Design in front again');
  assert.deepEqual(s.menuItems(), [], 'no More menu left open without its button');
  assert.equal(s.gets(), 0, 'building and painting the block fetches nothing');
});

test('Your designs: a click opens the list under the cards, asks /api/design once and stores it; a second click closes, resets and stores', async () => {
  const st = mapStorage();
  const s = setup({ storage: st, rows: many(25) });
  s.click(s.tab('design'));
  assert.equal(s.gets(), 0, 'the tab pick alone loads nothing while the list is closed');
  s.click(s.designsBtn());
  assert.deepEqual([shown(s.region()), s.designsBtn().getAttribute('aria-expanded'), st.m.get(DESIGNS_OPEN_KEY), s.gets()], [true, 'true', '1', 1]);
  assert.equal(chevron(s), iconHtml(s, 'chevron-up', 12), 'open: the chevron points up');
  await flush();
  assert.equal(s.tiles().length, 10);
  assert.ok(s.region().querySelector(':scope > .dz-designs > .dz-lib-body > .dz-grid'), 'the grid sits in the region');
  const field = s.findHold().querySelector('input.dz-find');
  assert.deepEqual([shown(s.findHold()), shown(field), s.findHold().children.length], [true, true, 2], 'more than ten designs: Search designs at the right end of the foot');
  s.click(s.q('[data-dz-more-designs]'));
  assert.equal(s.tiles().length, 20);
  field.value = 'design 2';
  field.dispatchEvent(new s.dom.window.Event('input', { bubbles: true }));
  s.click(s.designsBtn());
  assert.deepEqual([shown(s.region()), shown(s.findHold()), s.designsBtn().getAttribute('aria-expanded'), st.m.get(DESIGNS_OPEN_KEY), s.gets()], [false, false, 'false', '0', 1]);
  assert.equal(chevron(s), iconHtml(s, 'chevron-down', 12));
  assert.deepEqual([s.tiles().length, field.value], [10, ''], 'closing reset the list at once: ten, no query');
  s.click(s.designsBtn());
  assert.deepEqual([s.gets(), s.tiles().length], [2, 10], 'opening again loads again, from ten');
});

test('a stored open list with Design in front shows the region on build and asks nothing until loadDesigns()', async () => {
  const s = setup({ storage: mapStorage({ [FEATURE_TAB_KEY]: 'design', [DESIGNS_OPEN_KEY]: '1' }), rows: many(3) });
  assert.deepEqual([s.block.tab(), shown(s.region()), s.designsBtn().getAttribute('aria-expanded')], ['design', true, 'true']);
  await flush();
  assert.equal(s.gets(), 0, 'building never loads');
  assert.equal(shown(s.findHold()), false, 'no list yet: no search glyph without its field');
  s.block.loadDesigns();
  await flush();
  assert.deepEqual([s.gets(), s.tiles().length], [1, 3]);
  assert.equal(shown(s.findHold().querySelector('input.dz-find')), false, 'three designs: no search');
  for (const v of ['true', '0', '', 'open']) {
    const o = setup({ storage: mapStorage({ [FEATURE_TAB_KEY]: 'design', [DESIGNS_OPEN_KEY]: v }) });
    assert.deepEqual([shown(o.region()), o.designsBtn().getAttribute('aria-expanded')], [false, 'false'], `${v}: only '1' is open`);
  }
});

test('open on Design, then Build, then Design again: one more load; a stored open list with Build in front loads on the first Design pick; a select() of code loads nothing', async () => {
  const s = setup({ rows: many(3) });
  s.click(s.tab('design'));
  s.click(s.designsBtn());
  assert.equal(s.gets(), 1);
  s.click(s.tab('build'));
  assert.deepEqual([shown(s.region()), s.gets()], [false, 1]);
  s.click(s.tab('design'));
  assert.deepEqual([shown(s.region()), s.gets()], [true, 2], 'a person\'s pick brings the list back, loaded');
  s.click(s.tab('design'));
  assert.equal(s.gets(), 2, 'a click on Design while it is in front loads nothing more');
  s.key(s.tab('design'), 'ArrowRight');
  s.key(s.tab('automate'), 'ArrowLeft');
  assert.deepEqual([s.block.tab(), s.gets()], ['design', 3], 'the arrow keys too');
  s.block.select('review');
  s.block.select('design');
  assert.equal(s.gets(), 3, 'a select() of code is not a person\'s pick');
  const b = setup({ storage: mapStorage({ [DESIGNS_OPEN_KEY]: '1' }), rows: many(3) });
  assert.deepEqual([b.block.tab(), shown(b.region()), b.gets()], ['build', false, 0]);
  b.click(b.tab('design'));
  assert.deepEqual([shown(b.region()), b.gets()], [true, 1]);
  await flush();
  assert.equal(b.tiles().length, 3);
});

test('a throwing storage reads closed and still toggles for this page load', () => {
  const s = setup({ storage: throwing, rows: many(3) });
  s.click(s.tab('design'));
  assert.equal(s.designsBtn().getAttribute('aria-expanded'), 'false');
  s.click(s.designsBtn());
  assert.deepEqual([s.designsBtn().getAttribute('aria-expanded'), shown(s.region()), s.gets()], ['true', true, 1]);
  s.click(s.tab('build'));
  s.click(s.tab('design'));
  assert.deepEqual([shown(s.region()), s.gets()], [true, 2], 'the open state outlived the failed write');
  s.click(s.designsBtn());
  assert.deepEqual([s.designsBtn().getAttribute('aria-expanded'), shown(s.region())], ['false', false]);
});

test('closed, or on another tab: a round-end frame and loadDesigns() ask nothing, and the search stays hidden', async () => {
  const s = setup({ rows: many(12) });
  s.click(s.tab('design'));
  s.click(s.designsBtn());
  await flush();
  assert.equal(s.gets(), 1);
  const end = { type: 'design-build', designId: many(12)[0].id, status: 'done', stats: {} };
  s.block.pushDesignFrame(end);
  s.clock.tick(200); await flush();
  assert.equal(s.gets(), 2, 'shown: a round end reloads the list (precondition)');
  s.block.pushDesignFrame(end);   // queued while shown, then Build is picked: it stays home
  s.click(s.tab('build'));
  s.block.pushDesignFrame(end);
  s.block.loadDesigns();
  s.clock.tick(1000); await flush();
  assert.deepEqual([s.gets(), shown(s.findHold())], [2, false], 'another tab: nothing reaches the grid');
  s.click(s.tab('design'));
  assert.equal(s.gets(), 3);
  s.block.pushDesignFrame(end);   // queued while shown, then the list is closed: it stays home
  s.click(s.designsBtn());
  s.block.pushDesignFrame(end);
  s.block.loadDesigns();
  s.clock.tick(1000); await flush();
  assert.deepEqual([s.gets(), shown(s.findHold())], [3, false], 'closed: nothing reaches the grid');
  assert.equal(s.clock.pending(), 0);
});

test('the 300 ms loading line runs on the timers the block was given', async () => {
  const s = setup({ rows: many(2) });
  s.click(s.tab('design'));
  const release = s.hold();
  s.click(s.designsBtn());
  s.clock.tick(299);
  assert.equal(s.region().querySelector('.dz-lib-load'), null);
  s.clock.tick(1);
  assert.equal(s.region().querySelector('.dz-lib-load').textContent, 'Loading designs…');
  release(); await flush();
  assert.deepEqual([s.region().querySelector('.dz-lib-load'), s.tiles().length, s.clock.pending()], [null, 2, 0]);
});

test('destroy() takes the list down with the block: its timers go, and a held answer paints nothing', async () => {
  const s = setup({ rows: many(2) });
  s.click(s.tab('design'));
  const release = s.hold();
  s.click(s.designsBtn());
  assert.ok(s.clock.pending() > 0, 'precondition: the loading line waits');
  s.block.destroy();
  assert.equal(s.clock.pending(), 0, 'the grid went with the block');
  release(); await flush();
  assert.equal(s.tiles().length, 0);
});

test('showDesign: Design in front, and with designs the list open, neither stored, nothing fetched; a no-op with the flag off', async () => {
  const st = mapStorage();
  const s = setup({ storage: st, rows: many(3) });
  s.block.showDesign();
  assert.deepEqual([s.block.tab(), shown(s.region()), s.designsBtn().getAttribute('aria-expanded')], ['design', false, 'false']);
  s.block.select('build');
  s.block.showDesign({ designs: true });
  await flush();
  assert.deepEqual([s.block.tab(), shown(s.region()), s.designsBtn().getAttribute('aria-expanded')], ['design', true, 'true']);
  assert.deepEqual([st.m.has(FEATURE_TAB_KEY), st.m.has(DESIGNS_OPEN_KEY), s.gets()], [false, false, 0], 'not stored, not loaded: the home decides');
  s.block.loadDesigns();
  assert.equal(s.gets(), 1);
  const off = setup({ designOn: false });
  off.block.showDesign({ designs: true });
  assert.deepEqual([off.block.tab(), shown(off.region()), shown(off.designsBtn())], ['build', false, false]);
  off.block.setDesignOn(true);
  off.click(off.tab('design'));
  assert.deepEqual([off.designsBtn().getAttribute('aria-expanded'), shown(off.region()), off.gets()], ['false', false, 0],
    'the flag-off showDesign left nothing open for later');
});

test('flag off destroys the list and takes its field out of the foot; flag on, open: one search field again; setDesignOn(true) loads nothing by itself', async () => {
  const st = mapStorage();
  const s = setup({ storage: st, rows: many(12) });
  s.click(s.tab('design'));
  s.click(s.designsBtn());
  await flush();
  assert.equal(s.findHold().querySelectorAll('input.dz-find').length, 1);
  s.block.setDesignOn(false);
  assert.deepEqual([s.block.tab(), shown(s.designsBtn()), shown(s.region()), shown(s.findHold())], ['build', false, false, false]);
  assert.deepEqual([s.findHold().querySelector('input'), s.region().children.length], [null, 0], 'the grid and its field are gone');
  assert.equal(st.m.get(DESIGNS_OPEN_KEY), '1', 'the open state stays as stored');
  const n = s.gets();
  s.block.setDesignOn(true);
  assert.deepEqual([s.block.tab(), shown(s.region()), s.gets()], ['design', true, n]);
  s.block.loadDesigns();
  await flush();
  assert.deepEqual([s.gets(), s.block.el.querySelectorAll('input.dz-find').length, s.tiles().length], [n + 1, 1, 10]);
});

test('a tile click opens its design through deps.openDesign; built without fetch or openDesign the block still builds and picks every tab', async () => {
  const s = setup({ rows: many(3) });
  s.click(s.tab('design'));
  s.click(s.designsBtn());
  await flush();
  s.tiles()[1].dispatchEvent(new s.dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  assert.deepEqual(s.opened, ['#design/d_000000000002']);
  const dom = trackDom(new JSDOM('<!doctype html><body></body>'));
  const bare = createFeatureBlock({ doc: dom.window.document, deps: { setIntent() {} } });
  made.push(bare);
  for (const t of FEATURE_TABS) bare.select(t, { user: true });
  bare.loadDesigns();
  assert.equal(bare.tab(), 'automate');
});

test('⋯ More actions sits in the tab row, outside the tablist', () => {
  const s = setup();
  const head = s.q('.chat-feat-head');
  assert.deepEqual([...head.children].map((c) => c.className), ['chat-feat-tabs tabs', 'btn btn-quiet btn-icon chat-feat-more']);
  const more = s.q('.chat-feat-more');
  assert.equal(more.closest('[role=tablist]'), null);
  assert.deepEqual([more.title, more.getAttribute('aria-label'), more.getAttribute('aria-haspopup'), more.textContent], ['More actions', 'More actions', 'menu', '']);
  assert.equal(more.querySelector('.chat-ic svg').outerHTML, homeIcon(s.doc, 'more', 16).querySelector('svg').outerHTML);
});

test('the arrow keys never reach ⋯; it is hidden on Design while the tablist stays first', () => {
  const s = setup();
  const more = s.q('.chat-feat-more');
  const seen = [];
  for (let i = 0; i < 4; i += 1) { s.key(s.tab(s.block.tab()), 'ArrowRight'); seen.push(s.block.tab()); }
  assert.deepEqual(seen, ['review', 'design', 'automate', 'build']);
  assert.equal(more.tabIndex, 0);
  s.key(more, 'ArrowRight');
  assert.equal(s.block.tab(), 'build');
  s.block.select('design');
  assert.equal(more.hidden, true);
  assert.equal(s.q('.chat-feat-head').firstElementChild.className, 'chat-feat-tabs tabs');
});

test('no foot row on Build / Review / Automate; on Design it holds Your designs and the search', () => {
  const s = setup();
  for (const t of ['build', 'review', 'automate']) { s.block.select(t); assert.equal(s.q('.chat-feat-foot').hidden, true, t); }
  s.block.select('design');
  assert.equal(s.q('.chat-feat-foot').hidden, false);
});

test('the menu: opened by ⋯, aria-expanded in step, Escape returns focus, another tab closes it', () => {
  const s = setup();
  const more = s.q('.chat-feat-more');
  s.click(more);
  assert.equal(more.getAttribute('aria-expanded'), 'true');
  s.doc.querySelector('.menu').dispatchEvent(new s.doc.defaultView.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  assert.equal(s.doc.querySelector('.menu'), null);
  assert.equal(s.doc.activeElement, more);
  s.click(more);
  s.click(s.tab('review'));
  assert.equal(s.doc.querySelector('.menu'), null);
  assert.equal(more.getAttribute('aria-expanded'), 'false');
});

test('scripts off: four Build cards, no Write a script in the menu; shownCards caps Build at five', () => {
  const s = setup();
  assert.equal(s.block.el.querySelectorAll('.chat-feat-card').length, 5);
  s.block.setFlags({ scripts: false });
  assert.deepEqual([...s.block.el.querySelectorAll('.chat-feat-card')].map((c) => c.dataset.card), ['run', 'workflow', 'fix', 'research']);
  s.click(s.q('.chat-feat-more'));
  assert.ok(!s.menuItems().includes('Write a script'));
  const mk = (id) => ({ id, flag: undefined });
  const stub = { build: [mk('a'), mk('b'), mk('c'), mk('d'), mk('e'), { id: 'script', flag: 'scripts' }] };
  assert.deepEqual(shownCards('build', { flags: {} }, stub).map((c) => c.id), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(BUILD_MAX, 5);
  assert.equal(shownCards('build', { flags: {} }).at(-1).id, 'script');
});

test('moreActionItems scriptCard drops only Write a script', () => {
  const deps = { setIntent() {}, prefill() {} };
  const a = moreActionItems({ flags: {}, deps }).map((i) => i.label);
  const b = moreActionItems({ flags: {}, scriptCard: true, deps }).map((i) => i.label);
  assert.deepEqual(a.filter((l) => l !== 'Write a script'), b);
  assert.ok(a.includes('Write a script') && !b.includes('Write a script'));
});

test('late flags repaint Build and keep focus', () => {
  const s = setup();
  s.card('run').focus();
  s.block.setFlags({ scripts: false });
  assert.equal(s.card('script'), null);
  assert.equal(s.doc.activeElement, s.card('run'));
  s.block.setFlags({ scripts: true });
  const same = s.card('script');
  s.block.setFlags({ scripts: true });
  assert.equal(s.card('script'), same, 'unchanged scripts builds no new nodes');
  same.focus();
  s.block.setFlags({ scripts: false });
  assert.equal(s.doc.activeElement, s.tab('build'));
  s.block.setFlags({ scripts: true });
  s.click(s.q('.chat-feat-more'));
  assert.ok(s.menuItems().length > 0);
  s.block.setFlags({ scripts: false });
  assert.deepEqual(s.menuItems(), []);
});
