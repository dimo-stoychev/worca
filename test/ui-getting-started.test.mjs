// test/ui-getting-started.test.mjs
// ui/public/getting-started.mjs — the tile shelf, the sidebar pill and the
// welcome bindings, driven in jsdom with no app.js boot (pure DOM module).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import {
  GETTING_STARTED_STEPS, renderGettingStarted, renderGettingStartedPill, bindWelcome, doneCount, allStepsDone,
  laterSteps, gsPillText,
} from '../ui/public/getting-started.mjs';
import { checkRows } from './helpers/rows.mjs';
import { backdropClick, dragOut } from './helpers/popups.mjs';

const dom = () => new JSDOM('<!doctype html><body><div id="host"></div><div id="pill"></div></body>', { url: 'http://localhost/' });
const status = (done = [], extra = {}) => ({
  steps: Object.fromEntries(GETTING_STARTED_STEPS.map((s) => [s.id, done.includes(s.id)])),
  hidden: false, welcomeSeen: false, setupFinished: true, ...extra,
});
const textOf = (n) => n.textContent.replace(/\s+/g, ' ').trim();
const click = (win, node) => node.dispatchEvent(new win.Event('click', { bubbles: true, cancelable: true }));

test('the shelf (nine tiles in order, progress, Hide, done tiles re-summon) and the pill (count, opens, gone when hidden/complete)', async () => {
  await checkRows([
    { name: 'the shelf: nine tiles in arc order, progress, Hide; done tiles marked and still clickable', run: () => {
      const { window } = dom();
      const host = window.document.getElementById('host');
      const stepped = [];
      let hid = 0;
      renderGettingStarted(host, status(['claude', 'project']), { onStep: (id) => stepped.push(id), onHide: () => hid++ });
      assert.equal(host.hidden, false);
      const card = host.querySelector('section.card.gs-card');
      assert.ok(card, 'a card, on the app\'s own .card');
      assert.equal(card.getAttribute('role'), 'complementary');
      assert.equal(card.querySelector('.gs-head h2').textContent, 'Your progress');
      assert.equal(card.querySelector('.gs-progress').textContent, '2 of 9');
      const tiles = [...card.querySelectorAll('.gs-tile')];
      assert.equal(tiles.length, 9);
      assert.deepEqual(tiles.map((t) => t.dataset.step), GETTING_STARTED_STEPS.map((s) => s.id));
      assert.deepEqual(tiles.map((t) => t.classList.contains('done')), [true, true, false, false, false, false, false, false, false]);
      for (const t of tiles) {
        assert.equal(t.tagName, 'BUTTON');
        assert.equal(t.getAttribute('type'), 'button');
        assert.ok(t.querySelector('.gs-mark'), 'a check mark');
        assert.ok(t.querySelector('.gs-vig svg'), 'a vignette');
        assert.ok(t.querySelector('.gs-label').textContent.length > 8, 'a label');
      }
      // A finished vignette is painted still; an unfinished one plays.
      assert.ok(tiles[0].querySelector('.gs-vig svg').classList.contains('static'));
      assert.ok(tiles[2].querySelector('.gs-vig svg').classList.contains('play'));
      // Done tiles reveal faster than unfinished ones: strictly increasing delays.
      const delays = tiles.map((t) => parseFloat(t.style.getPropertyValue('--tile-delay')));
      for (let i = 1; i < delays.length; i++) assert.ok(delays[i] > delays[i - 1], `tile ${i} arrives after tile ${i - 1}`);
      assert.ok(delays[2] - delays[1] < delays[3] - delays[2], 'a done tile holds the sequence for less than an unfinished one');

      click(window, tiles[0]);
      click(window, tiles[4]);
      assert.deepEqual(stepped, ['claude', 'realRun'], 'done or not, a tile re-summons its guide');
      click(window, card.querySelector('.gs-hide'));
      assert.equal(hid, 1);
    } },
    { name: 'the pill: Finish setup, opens on click, gone when hidden or complete', run: () => {
      const { window } = dom();
      const pill = window.document.getElementById('pill');
      let opened = 0;
      renderGettingStartedPill(pill, status(['claude', 'project', 'run']), () => opened++);
      assert.equal(pill.hidden, false);
      const btn = pill.querySelector('button.gs-pill');
      assert.ok(btn);
      assert.equal(btn.getAttribute('type'), 'button');
      assert.equal(btn.hasAttribute('data-nav'), false, 'not a nav route: app.js binds .nav button[data-nav] only');
      assert.equal(textOf(btn), 'Finish setup');
      assert.equal(btn.getAttribute('aria-label'), 'Getting started: Finish setup');
      assert.equal(btn.querySelector('.nav-count'), null);
      assert.equal(btn.querySelector('.gs-pill-count'), null);
      click(window, btn);
      assert.equal(opened, 1);
      renderGettingStartedPill(pill, status([], { hidden: true }), () => opened++);
      assert.equal(pill.hidden, true);
      assert.equal(pill.children.length, 0);
      renderGettingStartedPill(pill, status(GETTING_STARTED_STEPS.map((s) => s.id)), () => opened++);
      assert.equal(pill.hidden, true, 'nothing left to nag about');
    } },
  ]);
});

test('the shelf paints nothing when hidden/foreign, replaces never stacks; all nine done reads All set and the count helpers agree', async () => {
  await checkRows([
    { name: 'the shelf paints nothing when hidden or when the status is not ours', run: () => {
      const { window } = dom();
      const host = window.document.getElementById('host');
      renderGettingStarted(host, status([], { hidden: true }));
      assert.equal(host.children.length, 0);
      assert.equal(host.hidden, true);
      renderGettingStarted(host, { pipelines: 0, projects: 0 });   // the boot tests' generic stub
      assert.equal(host.children.length, 0);
      renderGettingStarted(host, null);
      assert.equal(host.children.length, 0);
      renderGettingStarted(host, status(['claude']));
      assert.equal(host.hidden, false);
      assert.equal(host.children.length, 1, 'painting again replaces, never stacks');
      renderGettingStarted(host, status(['claude']));
      assert.equal(host.children.length, 1);
    } },
    { name: 'all nine done reads "All set" and the count helpers agree', run: () => {
      const all = status(GETTING_STARTED_STEPS.map((s) => s.id));
      assert.equal(doneCount(all), 9);
      assert.equal(allStepsDone(all), true);
      assert.equal(allStepsDone(status(['run'])), false);
      const { window } = dom();
      const host = window.document.getElementById('host');
      renderGettingStarted(host, all);
      assert.equal(host.querySelector('.gs-head h2').textContent, 'All set');
      assert.equal(host.querySelectorAll('.gs-tile.done').length, 9);
    } },
  ]);
});

test('welcome bindings: doors hand over their step, Skip / backdrop / Esc skip', () => {
  const { window } = dom();
  const doc = window.document;
  doc.body.innerHTML = `
    <div id="welcome-modal" class="viewer-modal">
      <div class="card"><button type="button" data-door="project">a</button><button type="button" data-door="run">b</button>
      <button type="button" class="ob-skip">Skip</button></div>
    </div>`;
  const modal = doc.getElementById('welcome-modal');
  const doors = []; let skips = 0;
  const unbind = bindWelcome(modal, { win: window, onDoor: (d) => doors.push(d), onSkip: () => skips++ });
  click(window, modal.querySelector('[data-door="run"]'));
  assert.deepEqual(doors, ['run']);
  click(window, modal.querySelector('.ob-skip'));
  backdropClick(window, modal);                           // press and release on the backdrop
  click(window, modal.querySelector('.card'));            // the card is not the backdrop
  dragOut(window, modal.querySelector('.card'), modal);   // a press inside released on the backdrop is not one
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(skips, 3);
  unbind();
  doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(skips, 3, 'unbound');
});

test('welcome bindings: a second bind after an unbind leaves each door with one listener (A6)', () => {
  const { window } = dom();
  const doc = window.document;
  doc.body.innerHTML = `
    <div id="welcome-modal" class="viewer-modal">
      <div class="card"><button type="button" data-door="project">a</button><button type="button" class="ob-skip">Skip</button></div>
    </div>`;
  const modal = doc.getElementById('welcome-modal');
  const doors = []; let skips = 0;
  const h = { onDoor: (d) => doors.push(d), onSkip: () => skips++ };
  bindWelcome(modal, h)();
  const unbind = bindWelcome(modal, h);
  click(window, modal.querySelector('[data-door="project"]'));
  click(window, modal.querySelector('.ob-skip'));
  assert.deepEqual(doors, ['project'], 'one call per door click');
  assert.equal(skips, 1);
  unbind();
  click(window, modal.querySelector('[data-door="project"]'));
  assert.deepEqual(doors, ['project'], 'unbound doors are silent');
});

/* ------------------------------------------------- step 0, sections, pill, team visibility */

test('laterSteps: always the three later steps, whatever is done', () => {
  const ids = (st) => laterSteps(st).map((s) => s.id);
  assert.deepEqual(ids(status()), ['workspace', 'teamMetrics', 'teamPolicy']);
  assert.deepEqual(ids(status(['workspace', 'teamMetrics', 'teamPolicy'])), ['workspace', 'teamMetrics', 'teamPolicy']);
  assert.ok(laterSteps(status()).every((s) => s.later === true && s.helps === undefined));
});

test('GETTING_STARTED_STEPS: entries 7-9 are later, the first label is Connect a model', () => {
  assert.equal(GETTING_STARTED_STEPS[0].label, 'Connect a model');
  assert.deepEqual(GETTING_STARTED_STEPS.filter((s) => s.later).map((s) => s.id), ['workspace', 'teamMetrics', 'teamPolicy']);
});

test('gsPillText: Finish setup while any step is open, null when all done or with no status', () => {
  for (const n of [0, 5, 8]) {
    const done = GETTING_STARTED_STEPS.slice(0, n).map((s) => s.id);
    for (const setupFinished of [true, false]) assert.equal(gsPillText(status(done, { setupFinished })), 'Finish setup', `${n} done, setupFinished ${setupFinished}`);
  }
  assert.equal(gsPillText(status(GETTING_STARTED_STEPS.map((s) => s.id))), null);
  assert.equal(gsPillText(null), null);
});

test('the pill paints gsPillText and never a count badge', () => {
  const { window } = dom();
  const pill = window.document.getElementById('pill');
  renderGettingStartedPill(pill, status(['claude', 'project', 'run', 'ask']), () => {});
  assert.equal(textOf(pill), 'Finish setup');
  assert.equal(pill.querySelector('.gs-pill-count'), null);
});

test('step 0 shows only when setup is not finished, first, and calls onStep("setup")', () => {
  const { window } = dom();
  const host = window.document.getElementById('host');
  const stepped = [];
  renderGettingStarted(host, status([], { setupFinished: false }), { onStep: (id) => stepped.push(id) });
  const first = host.querySelector('.gs-tiles .gs-setup-tile');
  assert.ok(first, 'a Finish setup tile');
  assert.equal(textOf(first.querySelector('.gs-label')), 'Finish setup');
  const all = [...host.querySelectorAll('.gs-setup-tile, .gs-tile')];
  assert.equal(all[0], first, 'first in the card');
  click(window, first);
  assert.deepEqual(stepped, ['setup']);
  assert.equal(doneCount(status([], { setupFinished: false })), 0, 'step 0 never counts');
  renderGettingStarted(host, status([]), {});
  assert.equal(host.querySelector('.gs-setup-tile'), null);
});

test('the shelf: First steps holds steps 1-6, Later holds all three later steps, no counter, tag or fold', () => {
  const { window } = dom();
  const host = window.document.getElementById('host');
  renderGettingStarted(host, status(['claude']));
  const secs = [...host.querySelectorAll('.gs-section')];
  assert.deepEqual(secs.map((s) => textOf(s.querySelector('.gs-section-title'))), ['First steps', 'Later']);
  assert.deepEqual([...secs[0].querySelectorAll('.gs-tile')].map((t) => t.dataset.step), ['claude', 'project', 'run', 'ask', 'realRun', 'workflows']);
  assert.deepEqual([...secs[1].querySelectorAll('.gs-tile')].map((t) => t.dataset.step), ['workspace', 'teamMetrics', 'teamPolicy']);
  for (const sel of ['.gs-counter', '.gs-helps', '.gs-fold', '.gs-later-list', '.gs-level-line']) assert.equal(host.querySelector(sel), null, sel);
});

test('the team steps are listed at every mode, solo or not', () => {
  const { window } = dom();
  const host = window.document.getElementById('host');
  renderGettingStarted(host, status([], { setupFinished: false }), { level: 'simple' });
  assert.equal(host.querySelectorAll('.gs-tile').length, 10, 'nine steps plus the setup tile');
  assert.ok(host.querySelector('.gs-tile[data-step="teamMetrics"]'));
  assert.ok(host.querySelector('.gs-tile[data-step="teamPolicy"]'));
});

test('VIEW_MIN_LEVEL for team pages unchanged (R-po-37)', () => {
  const src = readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
  assert.match(src, /'team-metrics': 'expert', 'team-policy': 'expert'/);
});

test('app wiring: the shelf opens setup for step 0', () => {
  const app = readFileSync(new URL('../ui/public/app.js', import.meta.url), 'utf8');
  assert.match(app, /id === 'setup'\s*\?\s*openSetup\(\{ entry: 'first' \}\)/);
});

test('docs keep "Skip all"', () => {
  assert.match(readFileSync(new URL('../docs/getting-started.md', import.meta.url), 'utf8'), /Skip all/);
});
