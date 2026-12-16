// The "How it works" explainer copy and the area registry (static data, no DOM):
// coverage of every sidebar area, length rules, tour ids, samples, label pins and routes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { GUIDE_AREA_IDS } from '../src/shared/how-it-works/areas.mjs';
import { GETTING_STARTED_STEPS } from '../ui/public/getting-started.mjs';
import { AREA_GUIDES, guideFor, areaOfRoute } from '../ui/public/how-it-works/area-guides.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const GUIDE_FILES = [
  'ui/public/how-it-works/guides/work.mjs',
  'ui/public/how-it-works/guides/build.mjs',
  'ui/public/how-it-works/guides/manage.mjs',
];
const RUNS_SUB_ROUTES = ['running', 'history', 'feature', 'group'];
const EXPECTED_TOURS = {
  chat: 'ask', new: 'run', 'team-metrics': 'teamMetrics', workflows: 'workflows',
  projects: 'project', 'team-policy': 'teamPolicy', workspaces: 'workspace',
};
const newIds = GUIDE_AREA_IDS.filter((id) => id !== 'workspaces');

const screenText = (step) => [
  step.title, ...step.paras,
  ...(step.art && step.art.kind === 'sample' ? [step.art.caption, ...step.art.items] : []),
].join(' ');
const guideText = (g) => g.steps.map(screenText).join(' ');
// A label found only in a comment is not a control: drop HTML comments, block comments, whole-line and trailing // comments.
const withoutComments = (src) => src
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/\s.*$/, '')).join('\n');
const words = (s) => s.split(/\s+/).filter(Boolean).length;

test('every sidebar area (plus new, settings and design) has a guide', () => {
  const sidebar = read('ui/public/shell/sidebar.html');
  const navIds = [...sidebar.matchAll(/data-nav="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(!navIds.includes('design'), 'the sidebar has no Design row: the Chat home\'s Design tab is the way in');
  // Design keeps its guide (a design chat's ? opens it) though it has no sidebar row.
  const fromPage = new Set([...navIds.filter((id) => !RUNS_SUB_ROUTES.includes(id)), 'new', 'settings', 'design']);
  assert.deepEqual([...fromPage].sort(), [...GUIDE_AREA_IDS].sort());
  for (const id of GUIDE_AREA_IDS) assert.ok(guideFor(id), `guide for ${id}`);
  assert.equal(guideFor('nope'), null);
});

test('new guides respect the length rules', () => {
  for (const id of newIds) {
    const g = guideFor(id);
    assert.ok(g.title.length > 0, `${id} title`);
    assert.ok(g.steps.length >= 3 && g.steps.length <= 5, `${id} steps`);
    for (const s of g.steps) {
      assert.ok(s.paras.length >= 1 && s.paras.length <= 3, `${id}/${s.id} paras`);
      assert.ok(words(screenText(s)) <= 100, `${id}/${s.id} has ${words(screenText(s))} words`);
    }
    assert.equal(new Set(g.steps.map((s) => s.id)).size, g.steps.length, `${id} unique step ids`);
  }
});

test('tours are null or a Getting started step, and match the agreed map', () => {
  const stepIds = new Set(GETTING_STARTED_STEPS.map((s) => s.id));
  const actual = {};
  for (const id of GUIDE_AREA_IDS) {
    const { tour } = guideFor(id);
    if (tour === null) continue;
    assert.ok(stepIds.has(tour), `${id} tour ${tour}`);
    actual[id] = tour;
  }
  assert.deepEqual(actual, EXPECTED_TOURS);
});

test('samples are labelled as made up and hold 2 to 5 items', () => {
  for (const id of newIds) {
    for (const s of guideFor(id).steps) {
      if (!s.art) continue;
      assert.equal(s.art.kind, 'sample');
      assert.match(s.art.caption, /made-up/i);
      assert.ok(s.art.items.length >= 2 && s.art.items.length <= 5, `${id}/${s.id} items`);
    }
  }
});

test('guide files import nothing', () => {
  for (const f of GUIDE_FILES) assert.doesNotMatch(read(f), /^\s*import[\s{(]/m, f);
});

test('every named control appears in its source file and in the guide copy', () => {
  for (const id of newIds) {
    const g = guideFor(id);
    const text = guideText(g);
    for (const c of g.controls) {
      const needle = c.find ?? c.label;
      assert.ok(withoutComments(read(c.file)).includes(needle), `${id}: "${needle}" missing from ${c.file} outside comments`);
      assert.ok(text.includes(c.label), `${id}: "${c.label}" missing from the copy`);
    }
  }
});

test('the button CSS targets stable classes, never the title, and nothing in the top bar', () => {
  const css = read('ui/public/how-it-works/how-it-works.css');
  assert.doesNotMatch(css, /\[title=/);
  assert.doesNotMatch(css, /topnav-howto/, 'the top-bar button is gone, its phone tier with it');
  assert.match(css, /\.page-howto[^{]*\{[^}]*position:relative/, 'the mark sits on the page button');
  assert.match(css, /\.howto-slot:empty\{display:none;?\}/, 'an unfilled slot takes no room and no gap');
});

test('the room a row leaves the button fits a touch screen\'s 40px icon button too', () => {
  // The reason for the numbers below: on a touch screen every icon button is at least 40px wide.
  assert.match(read('ui/public/design-system/buttons-component.css'), /@media \(pointer:coarse\)\{[^}]*\}\.btn-icon\{min-width:40px;?\}\}/);
  const css = read('ui/public/how-it-works/how-it-works.css');
  assert.match(css, /@media \(max-width:760px\)\{\.mdl-head > \.mv-head-actions:has\(\+ \.howto-slot\)\{flex-basis:calc\(100% - 40px\);?\}\}/, 'Models on a phone: a 32px button and the 8px gap');
  assert.match(css, /@media \(max-width:760px\) and \(pointer:coarse\)\{\.mdl-head > \.mv-head-actions:has\(\+ \.howto-slot\)\{flex-basis:calc\(100% - 48px\);?\}\}/,
    'Models on a touch phone: More, Add model and the 40px button share one line');
  assert.match(css, /\.view\[data-view="new"\] \.topbar\{[^}]*padding-inline:36px/, 'New run: room for the 28px button on both sides');
  assert.match(css, /@media \(pointer:coarse\)\{\.view\[data-view="new"\] \.topbar\{padding-inline:44px;?\}\}/, 'New run on touch: the centred intro clear of the 40px button');
  assert.match(css, /\.chat-head > \.page-howto\{flex:none;?\}/, 'the chat head\'s button keeps its size beside a long title, as the head\'s other buttons do');
});

test('Schedules on a narrow phone: the intro takes a line of its own, the pair wraps under it and keeps to the right', () => {
  // At 290px the row holds 258px; Any day, New schedule and the button need 315px, so they also wrap among themselves
  // (scheduled-runs/schedules-page.css; tools/verify-theme-cdp.mjs and npm run verify:schedules measure it at 290px).
  const css = read('ui/public/how-it-works/how-it-works.css');
  const at = css.indexOf('@media (max-width:360px){');
  assert.ok(at >= 0, 'the narrow tier (the same 360px as chat-shell.css)');
  const tier = css.slice(at, css.indexOf('\n}', at));
  assert.match(tier, /\.view\[data-view="schedules"\] \.topbar\{[^}]*flex-wrap:wrap/, 'the row wraps');
  assert.match(tier, /\.view\[data-view="schedules"\] \.topbar > div:first-child\{flex:1 1 100%;min-width:0;?\}/, 'the intro takes the first line');
  assert.match(tier, /\.view\[data-view="schedules"\] \.topbar > \.topbar-actions\{margin-left:auto;?\}/, 'the pair keeps to the right: the button stays in the corner');
});

test('the Design guide starts at the Chat home\'s Your designs, and its kinds are the home\'s format cards', () => {
  const g = guideFor('design');
  const first = screenText(g.steps[0]);
  for (const label of ['Your designs', 'More designs', 'Search designs']) assert.ok(first.includes(label), `the first step names ${label}`);
  assert.doesNotMatch(guideText(g), /What should we design\?/, 'no design start page any more');
  assert.deepEqual(g.controls.map((c) => [c.label, c.file]), [
    ['Your designs', 'ui/public/chat/home-features.mjs'],
    ['More designs', 'ui/public/design/designs-grid.mjs'],
    ['Search designs', 'ui/public/design/designs-grid.mjs'],
    ['Rename', 'ui/public/design/library.mjs'],
    ['Delete', 'ui/public/design/library.mjs'],
  ]);
  const kinds = screenText(g.steps.find((s) => s.id === 'kinds'));
  for (const label of ['Page', 'Presentation', 'Pitch deck', 'Video', 'Document']) assert.ok(kinds.includes(label), `the kinds step names ${label}`);
});

test('copy never names Stillhet-only areas', () => {
  for (const id of newIds) assert.doesNotMatch(guideText(guideFor(id)), /\b(Insights|Tasks)\b/, id);
});

test('workspaces reuses the existing walkthrough', () => {
  const g = guideFor('workspaces');
  assert.equal(g.tour, 'workspace');
  assert.equal(g.title, 'How workspaces work');
  assert.deepEqual(g.controls, []);
  assert.equal(AREA_GUIDES.workspaces, g);
});

test('areaOfRoute maps routes to areas', () => {
  for (const r of RUNS_SUB_ROUTES) assert.equal(areaOfRoute(r), 'runs');
  for (const id of GUIDE_AREA_IDS) assert.equal(areaOfRoute(id), id);
  for (const r of ['getting-started', 'profile', 'workspace-create', 'unknown']) assert.equal(areaOfRoute(r), null);
});

test('the guides are frozen', () => {
  assert.ok(Object.isFrozen(AREA_GUIDES));
  assert.ok(Object.isFrozen(guideFor('chat')));
  assert.ok(Object.isFrozen(guideFor('chat').steps[0].paras));
});
