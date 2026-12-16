// test/away-answers-question.test.mjs — awayAnswersQuestion (plan 06 C15, D8): Away mode owns a run's open question
// when describeRun reads `now` or `after` for it; then the chat is not woken for it. Pure, with fakes for the settings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayAnswersQuestion } from '../src/core/ask/away-deps.mjs';

const NOW = Date.parse('2026-12-04T12:00:00Z');
const OPENED = new Date(NOW - 60_000).toISOString();

/** A runs-Map entry with a live orchestrator whose state carries `night` (run-harness _nightSnapshot's shape). */
function entryWith(night, { owner = 'ada' } = {}) {
  return { projectDir: '/p/app', orch: { state: night === undefined ? {} : { night }, awayOwner: () => owner } };
}
const fakes = ({ config = { enabled: false, window: null, graceMinutes: null }, toggle = 'auto', seen = [] } = {}) => ({
  now: NOW,
  effective: (dir) => { seen.push(['effective', dir]); return { config }; },
  toggleFor: (who) => { seen.push(['toggle', who]); return toggle; },
  hereSinceFor: (who) => { seen.push(['hereSince', who]); return null; },
});

test('awayAnswersQuestion: now and after are true; wait and never are false; no night state is false', () => {
  const night = (over = {}) => ({ optIn: false, override: 'auto', openedAt: OPENED, ...over });
  const seen = [];
  assert.equal(awayAnswersQuestion(entryWith(night()), fakes({ toggle: 'on', seen })), true, '"I\'m away now": now');
  assert.deepEqual(seen, [['effective', '/p/app'], ['toggle', 'ada'], ['hereSince', 'ada']], 'the run\'s project and its owner are read');
  assert.equal(awayAnswersQuestion(entryWith(night({ override: 'on' })), fakes()), true, '"Answer for me now": now');
  assert.equal(awayAnswersQuestion(entryWith(night({ optIn: true })), fakes({ config: { enabled: false, window: null, graceMinutes: 30 } })), true,
    'a marked run with a grace delay: after');
  assert.equal(awayAnswersQuestion(entryWith(night()), fakes()), false, 'an unmarked run outside away hours: wait');
  assert.equal(awayAnswersQuestion(entryWith(night({ openedAt: null })), fakes({ toggle: 'on' })), false, 'a question Away never answers: wait');
  assert.equal(awayAnswersQuestion(entryWith(night({ override: 'off' })), fakes({ toggle: 'on' })), false, '"Never on this run": never');
  assert.equal(awayAnswersQuestion(entryWith(undefined), fakes({ toggle: 'on' })), false, 'no night state');
  assert.equal(awayAnswersQuestion(entryWith(null), fakes({ toggle: 'on' })), false, 'a null night state');
  assert.equal(awayAnswersQuestion(null, fakes({ toggle: 'on' })), false, 'no entry');
  assert.equal(awayAnswersQuestion({ projectDir: '/p', orch: { state: { night: night() } } }, fakes({ toggle: 'on' })), true,
    'an orchestrator with no awayOwner reads the instance default (owner null)');
});
