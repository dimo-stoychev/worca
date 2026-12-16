// The one shape of the run icon (ui/public/icons.mjs runIcon), asserted the same way by every test.
import assert from 'node:assert/strict';

export const RUN_PATH = 'M6 4l14 8-14 8V4Z';

/** `btn` leads with the one filled 14px run icon, holds no other drawing, and still reads `label`.
 *  `allowHidden`: another svg may stay when it is `hidden` (#start-btn keeps its schedule clock). */
export function assertRunIcon(btn, label, { allowHidden = false } = {}) {
  assert.ok(btn, 'the button is rendered');
  const first = btn.firstElementChild;
  assert.ok(first && first.matches('[data-run-icon]'), `the run icon leads: ${btn.outerHTML}`);
  assert.equal(btn.querySelectorAll('[data-run-icon]').length, 1, 'one run icon');
  const svg = first.querySelector('svg');
  assert.equal(svg.getAttribute('width'), '14');
  const path = svg.querySelector('path');
  assert.equal(path.getAttribute('d'), RUN_PATH);
  assert.equal(path.getAttribute('fill'), 'currentColor');
  const others = [...btn.querySelectorAll('svg')].filter((s) => s !== svg && !(allowHidden && s.hasAttribute('hidden')));
  assert.deepEqual(others.map((s) => s.outerHTML), [], 'no other icon');
  assert.equal(btn.textContent.trim(), label);
}

export function assertNoRunIcon(btn) {
  assert.ok(btn, 'the button is rendered');
  assert.equal(btn.querySelector('[data-run-icon]'), null, `no run icon: ${btn.outerHTML}`);
}

/** A menu row (workflows/menu.mjs): the same glyph in the menu's own 16px leading slot. */
export function assertRunMenuIcon(row) {
  assert.ok(row, 'the menu row is rendered');
  const slot = row.firstElementChild;
  assert.ok(slot && slot.matches('.wfv-menu-ic'), `the icon leads the row: ${row.outerHTML}`);
  assert.equal(slot.querySelector('svg').getAttribute('width'), '16');
  const path = slot.querySelector('path');
  assert.equal(path.getAttribute('d'), RUN_PATH);
  assert.equal(path.getAttribute('fill'), 'currentColor');
}
