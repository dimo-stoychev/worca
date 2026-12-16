// test/ui-tool-design.test.mjs — the tool panel's Design tab (ui/public/tool-design.mjs): where it opens, how it lends
// its host to the design chat's studio, and the tab the panel mounted before the studio existed (ready).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { createDesignKind, DESIGN_GONE, DESIGN_ONLY } from '../ui/public/tool-design.mjs';

const trackDom = useDomRelease(afterEach);
const page = () => trackDom(new JSDOM('<!doctype html><html><body><div id="h"></div></body></html>')).window.document;
const fakeStudio = (designId, title) => {
  const s = { attached: [], detached: 0, designId, ...(title ? { title } : {}) };
  s.attachStage = (host) => { s.attached.push(host); host.append(host.ownerDocument.createElement('section')); return Promise.resolve(); };
  s.detachStage = () => { s.detached += 1; };
  return s;
};

test('it opens on its design chat only, with or without a project; its icon shows only there', () => {
  const doc = page();
  const studio = fakeStudio();
  const kind = createDesignKind({ doc, studioFor: (id) => (id === 'ask_1' ? studio : null) });
  assert.deepEqual([kind.strip, kind.onlyWhenAvailable, kind.folderless], [true, true, true]);
  assert.equal(kind.unavailable({ side: { type: 'chat', id: 'ask_1' } }), null);
  assert.equal(kind.unavailable({ side: { type: 'chat', id: 'ask_2' } }), DESIGN_ONLY);
  assert.equal(kind.unavailable({ side: { type: 'run', id: 'ask_1' } }), DESIGN_ONLY);
  assert.equal(kind.unavailable({ project: 'p', side: null }), DESIGN_ONLY);
});

test('mount lends the tab to the studio\'s stage; unmount takes it back', async () => {
  const doc = page();
  const studio = fakeStudio();
  const kind = createDesignKind({ doc, studioFor: () => studio });
  const host = doc.getElementById('h');
  const tab = { id: 'tab_1', kind: 'design', scope: { type: 'chat', id: 'ask_1' } };
  await kind.mount(tab, host);
  assert.deepEqual([studio.attached.length, studio.attached[0] === host], [1, true]);
  kind.unmount(tab);
  assert.equal(studio.detached, 1);
});

test('a tab mounted before its chat\'s studio waits, and ready gives it the stage (another chat\'s ready does not)', () => {
  const doc = page();
  const studio = fakeStudio();
  let current = null;
  const kind = createDesignKind({ doc, studioFor: (id) => (id === 'ask_1' ? current : null) });
  const host = doc.getElementById('h');
  const tab = { id: 'tab_1', kind: 'design', scope: { type: 'chat', id: 'ask_1' } };
  kind.mount(tab, host);
  assert.match(host.textContent, /No design here/);
  current = studio;
  kind.ready('ask_2');
  assert.equal(studio.attached.length, 0);
  kind.ready('ask_1');
  assert.deepEqual([studio.attached.length, /No design here/.test(host.textContent)], [1, false]);
  kind.ready('ask_1');
  assert.equal(studio.attached.length, 1, 'once');
  kind.mount(tab, host);
  kind.unmount(tab);
  current = null;
  kind.ready('ask_1');
  assert.equal(studio.attached.length, 2, 'an unmounted tab waits for nothing');
});

// One Design tab per design: a tab holds `state.designId` (and its title); it shows the chat's studio only when that is its
// design, and bringing another design's tab forward asks the chat to make it the active one (onFocus).
const A = 'd_00000000000a';
const B = 'd_00000000000b';
const flush = async () => { for (let i = 0; i < 4; i += 1) await Promise.resolve(); };
/** An api as the panel's kindApi: setTabState merges into the tab's state. */
const apiFor = (tabs) => ({ setTabState: (id, patch) => { const t = tabs.find((x) => x.id === id); t.state = { ...t.state, ...patch }; } });
const tabOf = (id, state) => ({ id, kind: 'design', scope: { type: 'chat', id: 'ask_1' }, ...(state ? { state } : {}) });

test('a mounted Design tab of A keeps A\'s line when the studio becomes B (no take-over)', async () => {
  const doc = page();
  const first = fakeStudio(A);
  const second = fakeStudio(B);
  let current = first;
  const focus = [];
  const kind = createDesignKind({ doc, studioFor: (id) => (id === 'ask_1' ? current : null), onFocus: async (tid, id) => { focus.push([tid, id]); return { ok: true }; } });
  const host = doc.getElementById('h');
  const tab = tabOf('tab_1', { designId: A, title: 'Page' });
  await kind.mount(tab, host, apiFor([tab]));
  assert.equal(first.attached.length, 1);
  current = second;                    // the chat's active design is B now (its own tab shows it)
  kind.ready('ask_2');
  kind.ready('ask_1');
  await flush();
  assert.equal(second.attached.length, 0, 'B never takes A\'s tab');
  assert.match(host.textContent, /Opening Page…/);
  assert.deepEqual(focus, [], 'ready requests nothing');
  kind.unmount(tab);
  assert.equal(second.detached, 0);
  current = first;
  kind.ready('ask_1');
  assert.equal(first.attached.length, 1, 'an unmounted tab takes nothing');
});

test('an unstamped tab is stamped with the studio\'s design and title; a matching tab attaches; title() reads the state', async () => {
  const doc = page();
  const studio = fakeStudio(A, 'Page');
  const kind = createDesignKind({ doc, studioFor: () => studio, onFocus: async () => ({ ok: true }) });
  const tab = tabOf('tab_1');
  await kind.mount(tab, doc.getElementById('h'), apiFor([tab]));
  assert.deepEqual(tab.state, { designId: A, title: 'Page' });
  assert.equal(studio.attached.length, 1);
  assert.equal(kind.title(tab), 'Page');
  assert.equal(kind.title(tabOf('tab_2')), 'Design');
  assert.equal(kind.title(tabOf('tab_3', { designId: B })), 'Design');
  kind.unmount(tab);
  const same = tabOf('tab_4', { designId: A, title: 'Page' });
  await kind.mount(same, doc.getElementById('h'));
  assert.equal(studio.attached.length, 2, 'its own design attaches');
});

test('another design\'s tab paints Opening and asks onFocus once, after mount returned; unmounted before the microtask, never', async () => {
  const doc = page();
  const studio = fakeStudio(A);
  const focus = [];
  const kind = createDesignKind({ doc, studioFor: () => studio, onFocus: async (tid, id) => { focus.push([tid, id]); return { ok: true }; } });
  const host = doc.getElementById('h');
  const tab = tabOf('tab_2', { designId: B, title: 'Deck' });
  kind.mount(tab, host);
  assert.deepEqual(focus, [], 'not inside mount');
  assert.match(host.textContent, /Opening Deck…/);
  assert.equal(studio.attached.length, 0, 'never A\'s stage');
  await flush();
  assert.deepEqual(focus, [['ask_1', B]]);
  await flush();
  assert.equal(focus.length, 1, 'once');
  const gone = tabOf('tab_3', { designId: B, title: 'Deck' });
  kind.mount(gone, host);
  kind.unmount(gone);
  await flush();
  assert.equal(focus.length, 1, 'a tab that left before its microtask asks nothing');
  const moved = tabOf('tab_4', { designId: B });
  kind.mount(moved, host);
  kind.mount(tabOf('tab_5', { designId: A }), host);   // the panel showed another tab in the same task
  await flush();
  assert.equal(focus.length, 1, 'only the tab still waiting asks');
});

test('a refused focus says so: the server\'s text and Show this design (asks again); NOT_IN_CHAT says the design is gone', async () => {
  const doc = page();
  const studio = fakeStudio(A);
  const answers = [{ ok: false, code: 'TURN_IN_FLIGHT', error: 'Wait for the reply to finish, then switch designs.' }, { ok: false }, { ok: false, code: 'NOT_IN_CHAT', error: 'x' }];
  const focus = [];
  const kind = createDesignKind({ doc, studioFor: () => studio, onFocus: async (tid, id) => { focus.push(id); return answers.shift(); } });
  const host = doc.getElementById('h');
  const tab = tabOf('tab_2', { designId: B, title: 'Deck' });
  kind.mount(tab, host);
  await flush();
  assert.match(host.textContent, /Wait for the reply to finish, then switch designs\./);
  const again = [...host.querySelectorAll('button')].find((x) => x.textContent === 'Show this design');
  assert.ok(again, 'a Show this design button');
  again.click();
  await flush();
  assert.deepEqual(focus, [B, B]);
  assert.match(host.textContent, /Could not open this design\./);
  [...host.querySelectorAll('button')].find((x) => x.textContent === 'Show this design').click();
  await flush();
  assert.equal(host.textContent.includes(DESIGN_GONE), true);
  assert.equal(DESIGN_GONE, 'This design is no longer in this chat.');
  assert.equal(studio.attached.length, 0);
});

test('pick: the studio\'s own tab, else an unstamped one, else fresh; null with no studio', () => {
  const doc = page();
  let current = fakeStudio(A);
  const kind = createDesignKind({ doc, studioFor: (id) => (id === 'ask_1' ? current : null) });
  const exact = tabOf('tab_a', { designId: A });
  const other = tabOf('tab_b', { designId: B });
  const plain = tabOf('tab_c');
  assert.equal(kind.pick([other, plain, exact]), exact);
  assert.equal(kind.pick([other, plain]), plain);
  assert.equal(kind.pick([other]), 'fresh');
  current = null;
  assert.equal(kind.pick([other, plain]), null);
  assert.equal(kind.pick([]), null);
});

test('unmount detaches only the studio the tab held: never for a tab that held no stage; the OLD studio after a rebuild', async () => {
  const doc = page();
  const first = fakeStudio(A);
  const second = fakeStudio(B);
  let current = first;
  const kind = createDesignKind({ doc, studioFor: () => current, onFocus: async () => ({ ok: true }) });
  const host = doc.getElementById('h');
  const waitingTab = tabOf('tab_w', { designId: B });
  kind.mount(waitingTab, host);
  kind.unmount(waitingTab);
  assert.equal(first.detached, 0, 'it held no stage');
  const tab = tabOf('tab_1', { designId: A });
  await kind.mount(tab, host);
  current = second;                    // rebuilt before the panel unmounts
  kind.unmount(tab);
  assert.deepEqual([first.detached, second.detached], [1, 0]);
});

test('ready attaches only a matching or an unstamped tab (stamped then)', async () => {
  const doc = page();
  let current = null;
  const kind = createDesignKind({ doc, studioFor: () => current, onFocus: async () => ({ ok: true }) });
  const host = doc.getElementById('h');
  const tabs = [tabOf('tab_1'), tabOf('tab_2', { designId: B, title: 'Deck' }), tabOf('tab_3', { designId: A })];
  const api = apiFor(tabs);
  kind.mount(tabs[0], host, api);
  current = fakeStudio(A, 'Page');
  kind.ready('ask_1');
  assert.equal(current.attached.length, 1, 'an unstamped waiting tab takes the stage');
  assert.deepEqual(tabs[0].state, { designId: A, title: 'Page' });
  kind.unmount(tabs[0]);
  current = null;
  kind.mount(tabs[1], host);
  current = fakeStudio(A);
  kind.ready('ask_1');
  await flush();
  assert.equal(current.attached.length, 0, 'another design\'s tab waits');
  assert.match(host.textContent, /Opening Deck…/);
  kind.unmount(tabs[1]);
  current = null;
  kind.mount(tabs[2], host);
  current = fakeStudio(A);
  kind.ready('ask_1');
  assert.equal(current.attached.length, 1, 'its own design attaches');
});
