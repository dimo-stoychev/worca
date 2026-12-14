// test/ui-runs-line.test.mjs — the line of runs painter (ui/public/runs-line.mjs, group card plan Task 4).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { useDomRelease } from './helpers/jsdom-release.mjs';
import { paintRunsLine } from '../ui/public/runs-line.mjs';

const trackDom = useDomRelease(afterEach);
const host = () => trackDom(new JSDOM('<!doctype html><body><div id="h"></div></body>')).window.document.getElementById('h');
const line = (total, current, tone = 'working', extra = {}) => ({ total, current, tone, name: 'Heading and first lines', word: '', aria: `Run ${current} of ${total}`, ...extra });
const nums = (h) => [...h.querySelectorAll('.rl-runs-num')].filter((n) => !n.hidden).map((n) => Number(n.textContent));

test('N = 5, current 3: dot positions, fill, current dot, aria', () => {
  const h = host();
  paintRunsLine(h, line(5, 3, 'working', { aria: 'Run 3 of 5 is working. Runs 1 to 2 are done.' }));
  const root = h.querySelector('.rl-runs');
  assert.deepEqual([...h.querySelectorAll('.rl-runs-dot')].map((d) => d.style.left), ['10%', '30%', '50%', '70%', '90%']);
  assert.equal(h.querySelector('.rl-runs-fill').style.width, '50%');
  assert.equal(h.querySelector('.rl-runs-bubble').style.getPropertyValue('--at'), '50%', 'the bubble is placed by a custom property, which needs setProperty');
  assert.deepEqual([...h.querySelectorAll('.rl-runs-dot')].map((d) => d.classList.contains('is-cur')), [false, false, true, false, false]);
  assert.deepEqual([...h.querySelectorAll('.rl-runs-dot')].map((d) => d.classList.contains('is-done')), [true, true, false, false, false]);
  assert.equal(root.getAttribute('role'), 'img');
  assert.equal(root.getAttribute('aria-label'), 'Run 3 of 5 is working. Runs 1 to 2 are done.');
  assert.equal(h.querySelector('.rl-runs-name').textContent, 'Heading and first lines');
  assert.equal(h.querySelector('.rl-runs-badge').textContent, '3');
});

test('the bubble aligns to its edge: run 1 start, run N end, others centre', () => {
  const align = (c) => { const h = host(); paintRunsLine(h, line(5, c)); return h.querySelector('.rl-runs-bubble').dataset.align; };
  assert.deepEqual([align(1), align(5), align(3)], ['start', 'end', 'center']);
  const h = host();
  paintRunsLine(h, line(1, 1));
  assert.equal(h.querySelector('.rl-runs-bubble').dataset.align, 'center', 'one run has no edge to hug');
});

test('the numbers thin out when a slot is under 22px', () => {
  const h = host();
  paintRunsLine(h, line(20, 12), { width: 316 });
  assert.deepEqual(nums(h), [1, 5, 10, 12, 15, 20]);
  assert.equal(h.querySelectorAll('.rl-runs-dot').length, 20, 'every dot is still drawn');
  assert.ok(h.querySelector('.rl-runs').hasAttribute('data-thin'));
  paintRunsLine(h, line(20, 12), { width: 900 });
  assert.equal(nums(h).length, 20);
  assert.equal(h.querySelector('.rl-runs').hasAttribute('data-thin'), false);
});

test('tones and the state word', () => {
  for (const [tone, word] of [['working', ''], ['asks', 'asks'], ['failed', 'failed'], ['stopped', 'stopped'], ['paused', 'paused']]) {
    const h = host();
    paintRunsLine(h, line(5, 3, tone, { word }));
    assert.equal(h.querySelector('.rl-runs').dataset.tone, tone);
    const w = h.querySelector('.rl-runs-word');
    assert.equal(w.textContent, word);
    assert.equal(w.hidden, !word);
  }
});

test('done, review and merged: no bubble, a full fill', () => {
  for (const tone of ['done', 'review', 'merged']) {
    const h = host();
    paintRunsLine(h, line(5, 0, tone, { name: '' }));
    assert.equal(h.querySelector('.rl-runs-bubble').hidden, true, tone);
    assert.equal(h.querySelector('.rl-runs').dataset.bubble, 'off');
    assert.equal(h.querySelector('.rl-runs-fill').style.width, '100%');
    assert.equal(h.querySelectorAll('.rl-runs-dot.is-cur').length, 0);
    assert.equal(h.querySelectorAll('.rl-runs-dot.is-done').length, 5);
  }
});

test('a repaint with the same line keeps every node and writes nothing', () => {
  const h = host();
  paintRunsLine(h, line(5, 3));
  const before = [...h.querySelectorAll('*')];
  const seen = [];
  const mo = new (h.ownerDocument.defaultView.MutationObserver)((rs) => seen.push(...rs));
  mo.observe(h, { subtree: true, attributes: true, childList: true, characterData: true });
  paintRunsLine(h, line(5, 3));
  const records = mo.takeRecords();
  assert.deepEqual([...h.querySelectorAll('*')].map((n, i) => n.isSameNode(before[i])), before.map(() => true));
  assert.equal(records.length + seen.length, 0);
  paintRunsLine(h, line(5, 4));
  assert.ok(h.querySelectorAll('.rl-runs-dot')[3].classList.contains('is-cur'), 'a new current repaints in place');
});

test('mini size: four dots, no numbers, no bubble', () => {
  const h = host();
  paintRunsLine(h, { total: 4, current: 2, tone: 'working' }, { size: 'mini' });
  assert.equal(h.querySelectorAll('.rl-runs-dot').length, 4);
  assert.equal(h.querySelectorAll('.rl-runs-num, .rl-runs-bubble').length, 0);
  assert.equal(h.querySelector('.rl-runs').dataset.size, 'mini');
});

test('a null line hides the host', () => {
  const h = host();
  paintRunsLine(h, line(3, 1));
  paintRunsLine(h, null);
  assert.equal(h.hidden, true);
});

test('chat isolation: every selector holds .rl-runs, and the chat line stylesheet is untouched', () => {
  const css = readFileSync(new URL('../ui/public/runs/runs-line.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const sels = [...css.matchAll(/(?:^|})\s*([^{}@]+)\{/g)].map((m) => m[1].trim()).filter(Boolean);
  assert.ok(sels.length > 20);
  for (const sel of sels) for (const part of sel.split(',')) assert.match(part, /\.rl-runs/, part);
  const here = readFileSync(new URL('../ui/public/runs/run-line.css', import.meta.url), 'utf8');
  let base = null;
  try { base = execFileSync('git', ['show', '16f4b5474:ui/public/runs/run-line.css'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', maxBuffer: 1 << 24 }); } catch { /* no history in a bare copy */ }
  if (base != null) assert.equal(here, base);
});
