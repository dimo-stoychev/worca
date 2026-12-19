import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEWER_STOP_WORDS, endSentence, reviewReasonLine, reviewReasonShown, reviewReasonText, reviewerStopSentence } from '../src/shared/reviewer-stop-words.mjs';

test('the sentence names the reviewer and ends in one full stop', () => {
  assert.equal(REVIEWER_STOP_WORDS, 'Stopped by the reviewer');
  assert.equal(reviewerStopSentence('the plan said stop'), 'Stopped by the reviewer: the plan said stop.');
  assert.equal(reviewerStopSentence('why. . '), 'Stopped by the reviewer: why.');
});

test('a non-string reason gives an empty text', () => {
  assert.equal(reviewReasonText(undefined), '');
  assert.equal(reviewReasonText(4), '');
  assert.equal(reviewReasonText('  '), '');
});

test('max cuts the reason with an ellipsis', () => {
  const s = reviewerStopSentence('x'.repeat(500), { max: 200 });
  assert.equal(s, `Stopped by the reviewer: ${'x'.repeat(199)}…`);
});

test('markup comes back verbatim as text', () => {
  assert.equal(reviewerStopSentence('<b>x</b>'), 'Stopped by the reviewer: <b>x</b>.');
});

test('reviewReasonLine: line breaks and runs of spaces become one space, closing full stops go, a non-string is empty', () => {
  assert.equal(reviewReasonLine('the plan\n said  stop.\n'), 'the plan said stop');
  assert.equal(reviewReasonLine(undefined), '');
});

test('reviewReasonShown cuts to 500 by default, whole with max Infinity', () => {
  const long = 'y'.repeat(1200);
  const cut = reviewReasonShown(long);
  assert.equal(cut.length, 500);
  assert.ok(cut.endsWith('…'));
  assert.equal(reviewReasonShown(long, { max: Infinity }).length, 1200);
  assert.equal(reviewReasonShown(7), '');
});

test('the sentence of a long or already cut reason never ends in "…."', () => {
  const s = reviewerStopSentence('y'.repeat(1200));
  assert.equal(s.length, 'Stopped by the reviewer: '.length + 500);
  assert.ok(s.endsWith('…') && !s.endsWith('….'));
  assert.ok(reviewerStopSentence(`${'y'.repeat(499)}…`).endsWith('y…'));
  assert.equal(reviewerStopSentence('the plan said stop.'), 'Stopped by the reviewer: the plan said stop.');
});

test('endSentence: empty stays empty, a cut text is left alone', () => {
  assert.equal(endSentence(''), '');
  assert.equal(endSentence('a'), 'a.');
  assert.equal(endSentence('a…'), 'a…');
});
