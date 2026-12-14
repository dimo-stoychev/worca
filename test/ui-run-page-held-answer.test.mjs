// test/ui-run-page-held-answer.test.mjs — Shaper small runs, slice 8 (R-po-5: G11, G12): the styles of a held answer.
// The run page's held answer (one receipt line, the held head, the still stage bar) left with the old Shaper in plan
// 08, slice 08-7b, and the receipt panel's look (data-held, set only by ui/public/shape/step-card.mjs) with 08-12a.
// What stays: the reduced-motion rule of the bar's fill, which every run's bar keeps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cssRules } from './helpers/css-rules.mjs';

const sheet = (name) => cssRules(readFileSync(new URL(`../ui/public/runs/${name}`, import.meta.url), 'utf8'));

test('M5: no .qpanel[data-held] rule is left (nothing sets data-held since step-card.mjs went)', () => {
  assert.deepEqual(sheet('questions-panel.css').filter((r) => /data-held/.test(r.sel)).map((r) => r.sel), []);
});

test('G11 styles: no still bar is left; under reduced motion the fill stays still', () => {
  const rules = sheet('running-detail-bar.css');
  assert.equal(rules.find((r) => /data-still/.test(r.sel)), undefined, '08-7b: no data-still rule');
  const reduced = rules.find((r) => /prefers-reduced-motion:\s*reduce/.test(r.media) && r.sel.split(',').some((s) => s.trim() === '.run-prog-fill'));
  assert.ok(reduced, 'the reduced-motion rule still lists .run-prog-fill');
  assert.match(reduced.body, /transition\s*:\s*none/);
});
