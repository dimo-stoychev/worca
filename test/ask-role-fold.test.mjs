// test/ask-role-fold.test.mjs — the role fold (ui/public/ask/role-fold.mjs), moved out of ui/public/shape/role-rows.mjs
// (plan 08, slice 08-2): one check row per role with its fixed / disputed / open counts, Show over its findings. Cases
// cut from test/ui-shape-role-rows.test.mjs. jsdom, in-process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildRoleFold } from '../ui/public/ask/role-fold.mjs';

const doc = new JSDOM('<!doctype html><body></body>').window.document;

const f = (id, status, extra = {}) => ({ id, severity: 'major', title: id, section: 'Rollout', fix: `fix ${id}`, status, ...extra });
const role = (key, label, findings) => ({ key, label, skipped: false, checklist: [], findings });
const REVIEWS = { rounds: [{ pass: 1, round: 1, plan: 'p', roles: [
  role('security', 'Security', [f('security-1-1', 'fixed', { fixedIn: 2 }), f('security-1-2', 'fixed', { fixedIn: 2 }),
    f('security-1-3', 'disputed', { reason: 'The plan already gates it behind a flag.' }), f('security-1-4', 'open')]),
  role('ux', 'UX', [f('ux-1-1', 'disputed', { reason: 'conflict, left to the person' })]),
  role('qa', 'QA', []),
] }] };

test('buildRoleFold returns null without a review', () => {
  assert.equal(buildRoleFold(doc, null), null);
  assert.equal(buildRoleFold(doc, { rounds: [] }), null);
});

test('one row per role, each count once', () => {
  const { line, rows } = buildRoleFold(doc, REVIEWS);
  assert.ok(line.classList.contains('plan-role-line'));
  assert.ok(rows.classList.contains('plan-roles'));
  assert.equal(line.querySelector('.plan-fold-text').textContent, 'Reviewed by 3 roles · 1 open');
  const list = [...rows.querySelectorAll('.plan-check-row')];
  assert.equal(list.length, 3);
  const labels = list.map((r) => r.querySelector('.plan-check-label').textContent);
  assert.deepEqual(labels, ['Security · 2 fixed · 1 disputed · 1 open', 'UX · 1 disputed', 'QA · no findings']);
  for (const word of ['fixed', 'disputed', 'open']) assert.equal(labels[0].split(word).length - 1, 1, word);
  assert.equal(list[0].querySelector('.plan-check-mark').textContent, '!', 'an open major');
  assert.equal(list[1].querySelector('.plan-check-mark').textContent, '', 'a disputed finding is not open');
  assert.equal(rows.querySelectorAll('.plan-check-show').length, 2, 'no Show without findings');
});

test('a disputed finding shows its reason and a disputed status chip; fixed says its version', () => {
  const { rows } = buildRoleFold(doc, REVIEWS);
  const show = rows.querySelector('.plan-check-show');
  const list = rows.querySelector('.plan-findings');
  assert.equal(list.hidden, true);
  show.click();
  assert.equal(list.hidden, false);
  assert.equal(show.textContent, 'Hide');
  const items = [...list.querySelectorAll('.plan-finding')];
  assert.deepEqual(items.map((li) => li.querySelector('.plan-finding-status').textContent), ['fixed in v2', 'fixed in v2', 'disputed', 'open']);
  const disputed = items[2];
  assert.ok(disputed.querySelector('.plan-finding-status').classList.contains('disputed'));
  assert.equal(disputed.querySelector('.plan-finding-reason').textContent, 'The plan already gates it behind a flag.');
  assert.equal(items[3].querySelector('.plan-finding-reason'), null);
  assert.ok(items[0].querySelector('.plan-finding-status').classList.contains('fixed'));
});

test('a finding without a section reads the fallback', () => {
  const rr = { rounds: [{ pass: 1, round: 1, plan: 'p', roles: [role('qa', 'QA', [f('qa-1-1', 'open', { section: '' })])] }] };
  const { rows } = buildRoleFold(doc, rr, { sectionFallback: 'Plan' });
  assert.equal(rows.querySelector('.plan-finding-section').textContent, 'Plan');
});
