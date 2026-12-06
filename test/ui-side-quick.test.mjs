// test/ui-side-quick.test.mjs — the sidebar's quick strip (ui/public/side-quick.mjs): shown once the main menu has
// scrolled out of #side-scroll; its badges and names mirror the menu's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { quickStripShown, mountSideQuick } from '../ui/public/side-quick.mjs';

test('quickStripShown boundaries (equal, ±1, non-finite)', () => {
  assert.equal(quickStripShown({ scrollTop: 100, menuBottom: 100 }), true, 'the menu bottom at the scroll top');
  assert.equal(quickStripShown({ scrollTop: 99, menuBottom: 100 }), true, 'one pixel of slack');
  assert.equal(quickStripShown({ scrollTop: 98, menuBottom: 100 }), false);
  assert.equal(quickStripShown({ scrollTop: 101, menuBottom: 100 }), true);
  assert.equal(quickStripShown({ scrollTop: 0, menuBottom: 0 }), true);
  for (const bad of [NaN, Infinity, undefined, null, 'x']) {
    assert.equal(quickStripShown({ scrollTop: bad, menuBottom: 10 }), false, String(bad));
    assert.equal(quickStripShown({ scrollTop: 10, menuBottom: bad }), false, String(bad));
  }
});

function rig() {
  const doc = new JSDOM(`<!doctype html><aside>
    <div id="side-quick" hidden>
      <button class="side-quick-btn" data-nav="chat"><span class="nav-count nav-dot" data-mirror="nav-chat-unread" hidden></span></button>
      <button class="side-quick-btn" data-nav="runs"><span class="nav-count" data-mirror="nav-needs-count" hidden></span><span class="nav-count" data-mirror="nav-running-count" hidden></span></button>
      <button class="side-quick-btn" data-nav="workflows"><span class="nav-count" data-mirror="nav-gone" hidden>7</span></button>
    </div>
    <div id="side-scroll"><nav class="nav">
      <button data-nav="chat"><span>Chat</span><span id="nav-chat-unread" hidden></span></button>
      <button data-nav="runs"><span>Runs</span><span id="nav-needs-count" hidden>0</span><span id="nav-running-count" hidden>0</span></button>
    </nav></div></aside>`).window.document;
  const strip = doc.getElementById('side-quick');
  const scroller = doc.getElementById('side-scroll');
  const menu = doc.querySelector('.nav');
  // As in a browser: the band starts under the 48px logo row (plus the 36px strip once it shows), and the menu's
  // offsetTop counts from <body>, not from the band (neither is positioned). Only the boxes tell the menu's place.
  const bandTop = () => 48 + (strip.hidden ? 0 : 36);
  Object.defineProperty(menu, 'offsetTop', { get: () => bandTop() });
  Object.defineProperty(menu, 'offsetHeight', { value: 180 });
  scroller.getBoundingClientRect = () => ({ top: bandTop(), bottom: bandTop() + 600 });
  menu.getBoundingClientRect = () => ({ top: bandTop() - scroller.scrollTop, bottom: bandTop() - scroller.scrollTop + 180 });
  return { doc, strip, scroller, menu, q: mountSideQuick({ doc, strip, scroller, menu }) };
}

test('paint shows on scroll past the menu and hides on scroll back', () => {
  const { strip, scroller, q } = rig();
  q.paint();
  assert.equal(strip.hidden, true, 'at the top the menu shows');
  scroller.scrollTop = 120;
  q.paint();
  assert.equal(strip.hidden, true, 'part of the menu still shows');
  scroller.scrollTop = 180;
  q.paint();
  assert.equal(strip.hidden, false);
  scroller.scrollTop = 40;
  q.paint();
  assert.equal(strip.hidden, true);
});

test('paint measures the menu inside the band: shown 10px past its bottom and still shown on the next paint (the strip\'s own height never hides it); hidden 10px before', () => {
  const { strip, scroller, q } = rig();
  scroller.scrollTop = 190;
  q.paint();
  assert.equal(strip.hidden, false, 'the logo row above the band does not count');
  q.paint();
  q.paint();
  assert.equal(strip.hidden, false, 'no flip once the strip shows');
  scroller.scrollTop = 170;
  q.paint();
  assert.equal(strip.hidden, true);
  q.paint();
  assert.equal(strip.hidden, true);
});

test('sync mirrors hidden/text, copies and clears aria-label', () => {
  const { doc, strip, q } = rig();
  const needs = doc.getElementById('nav-needs-count');
  needs.hidden = false;
  needs.textContent = '2';
  doc.getElementById('nav-chat-unread').hidden = false;
  doc.querySelector('.nav button[data-nav="runs"]').setAttribute('aria-label', 'Runs: 2 need you, 0 live');
  doc.querySelector('.nav button[data-nav="runs"]').title = 'Runs: 2 need you, 0 live';
  q.sync();
  const m = (id) => strip.querySelector(`[data-mirror="${id}"]`);
  assert.deepEqual([m('nav-needs-count').hidden, m('nav-needs-count').textContent], [false, '2']);
  assert.equal(m('nav-running-count').hidden, true);
  assert.equal(m('nav-chat-unread').hidden, false);
  const runsQ = strip.querySelector('[data-nav="runs"]');
  assert.equal(runsQ.getAttribute('aria-label'), 'Runs: 2 need you, 0 live');
  assert.equal(runsQ.title, 'Runs: 2 need you, 0 live');
  needs.hidden = true;
  needs.textContent = '0';
  doc.querySelector('.nav button[data-nav="runs"]').removeAttribute('aria-label');
  doc.querySelector('.nav button[data-nav="runs"]').removeAttribute('title');
  q.sync();
  assert.deepEqual([m('nav-needs-count').hidden, m('nav-needs-count').textContent], [true, '0']);
  assert.equal(runsQ.hasAttribute('aria-label'), false, 'a cleared name clears the copy');
  assert.equal(runsQ.hasAttribute('title'), false);
});

test('sync skips a missing source', () => {
  const { strip, q } = rig();
  q.sync();
  const gone = strip.querySelector('[data-mirror="nav-gone"]');
  assert.deepEqual([gone.hidden, gone.textContent], [true, '7'], 'untouched');
  assert.equal(strip.querySelector('[data-nav="workflows"]').hasAttribute('aria-label'), false, 'no nav row: nothing copied');
});
