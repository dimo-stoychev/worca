// test/home-pins.test.mjs — the Chat home's pinned workflow list (src/shared/home-pins.mjs), pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HOME_PINS, HOME_PINS_MAX, normalizePins, storedPins, isPinned,
  pinWorkflow, unpinWorkflow, visiblePins, splitPins,
} from '../src/shared/home-pins.mjs';

const WF = [{ id: 'wf_default', name: 'Default' }, { id: 'wf_pay', name: 'Payroll close' }, { id: 'wf_post', name: 'Social post' }];

test('no default pin (plan 08, 08-4): never set = []; a stored [] stays empty', () => {
  assert.deepEqual([...DEFAULT_HOME_PINS], []);
  assert.ok(Object.isFrozen(DEFAULT_HOME_PINS));
  assert.deepEqual(storedPins(undefined), []);
  assert.deepEqual(storedPins(null), []);
  assert.deepEqual(storedPins([]), []);
  assert.deepEqual(storedPins(['wf_pay', 'wf_pay', ' wf_post ']), ['wf_pay', 'wf_post']);
});

test('add appends in pin order, never twice; remove keeps the order of the rest', () => {
  let pins = pinWorkflow(['wf_default'], 'wf_pay');
  pins = pinWorkflow(pins, 'wf_post');
  assert.deepEqual(pins, ['wf_default', 'wf_pay', 'wf_post']);
  assert.deepEqual(pinWorkflow(pins, 'wf_pay'), pins, 'already pinned: unchanged');
  assert.deepEqual(unpinWorkflow(pins, 'wf_default'), ['wf_pay', 'wf_post']);
  assert.deepEqual(unpinWorkflow(pins, 'wf_none'), pins);
  assert.equal(isPinned(pins, 'wf_post'), true);
  assert.equal(isPinned(null, 'wf_post'), false);
});

test('normalizePins rejects a non-list, a non-string id and more than the cap', () => {
  assert.deepEqual(normalizePins('wf_pay').errors, ['pins must be a list of workflow ids']);
  assert.deepEqual(normalizePins([42]).errors, ['each pin must be a workflow id']);
  const many = Array.from({ length: HOME_PINS_MAX + 1 }, (_, i) => `wf_${i}`);
  assert.deepEqual(normalizePins(many).errors, [`at most ${HOME_PINS_MAX} pins`]);
  assert.equal(pinWorkflow(many.slice(0, HOME_PINS_MAX), 'wf_x').length, HOME_PINS_MAX, 'a full list refuses a new pin');
});

test('a deleted workflow simply does not show; order follows the pins, not the list', () => {
  const v = visiblePins({ pins: ['wf_gone', 'wf_post', 'wf_pay'], workflows: WF });
  assert.deepEqual(v.map((p) => p.id), ['wf_post', 'wf_pay']);
  assert.deepEqual(v[0], { id: 'wf_post', name: 'Social post' });
});

test('a stored wf_shape pin is a pin like any other: it shows nothing unless the list has it (plan 08, 08-4)', () => {
  assert.deepEqual(visiblePins({ pins: ['wf_shape'], workflows: WF }), []);
  assert.deepEqual(visiblePins({ pins: ['wf_shape'], workflows: null }), []);
  assert.deepEqual(visiblePins({ pins: ['wf_shape', 'wf_pay'], workflows: WF }), [{ id: 'wf_pay', name: 'Payroll close' }]);
  assert.deepEqual(visiblePins({ pins: ['wf_pay'], workflows: null }), [], 'list not loaded yet');
});

test('splitPins: one inline slot, the rest overflow in order', () => {
  const v = visiblePins({ pins: ['wf_default', 'wf_pay', 'wf_post'], workflows: WF });
  const { inline, overflow } = splitPins(v);
  assert.deepEqual(inline.map((p) => p.id), ['wf_default']);
  assert.deepEqual(overflow.map((p) => p.id), ['wf_pay', 'wf_post']);
  assert.deepEqual(splitPins([]), { inline: [], overflow: [] });
});
