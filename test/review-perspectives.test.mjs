import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PERSPECTIVES, SECTIONS, splitSections, blankFences, normalizePerspectives, FIT_KEY, FIT_RULES, perspectiveByKey,
} from '../src/shared/review/perspectives.mjs';
import { DEFAULT_PERSPECTIVES } from '../src/shared/review/perspectives.mjs';
import { roleBriefBlock } from '../src/shared/review/role-review.mjs';

// The old Shaper's plan sections and its Perspectives prompt block (sectionsFor, missingSections, ownersOf,
// perspectivesBlock, withProjectFit, chipsHiddenFor) left in plan 08 (08-12a); the role list and its keys stay.
const KEYS = PERSPECTIVES.map((p) => p.key);

test('every perspective but Devil\'s advocate has at least one section, and every section key is known', () => {
  const keys = new Set(SECTIONS.map((s) => s.key));
  for (const p of PERSPECTIVES) {
    assert.ok(p.sections.length > 0 || p.key === 'devil', p.key);
    for (const s of p.sections) assert.ok(keys.has(s), `${p.key} → ${s}`);
  }
});

test('every perspective but Product and Devil\'s advocate has a unique checklist prefix', () => {
  const prefixes = PERSPECTIVES.filter((p) => p.key !== 'product' && p.key !== 'devil').map((p) => p.checklist);
  assert.ok(prefixes.every((p) => /^[a-z]+$/.test(p)));
  assert.equal(new Set(prefixes).size, prefixes.length);
  assert.equal(PERSPECTIVES.find((p) => p.key === 'product').checklist, undefined);
});

test('splitSections: keys by title, numbers optional, fenced headings ignored', () => {
  const s = splitSections('# T\n## 1. Problem and goal\nx\n```\n## Testing\n```\n## testing\ny\n');
  assert.deepEqual(s.map((x) => x.key), [null, 'problem', 'testing']);
  assert.equal(blankFences('a\n```\nb\n```\nc'), 'a\n\n\n\nc');
});

test('the nine perspectives keep their labels', () => {
  assert.deepEqual(PERSPECTIVES.map((p) => p.label), ['Product', 'Architect', 'QA', 'UX', 'Security', 'DevOps and infrastructure', 'Release', 'Project fit', "Devil's advocate"]);
});

test('fit: the Fit section and the five R-fit rules', () => {
  const fit = perspectiveByKey(FIT_KEY);
  assert.equal(FIT_KEY, 'fit');
  assert.equal(fit.label, 'Project fit');
  assert.equal(fit.checklist, 'fit');
  assert.deepEqual(fit.sections, ['fit']);
  assert.equal(fit.rules, FIT_RULES);
  assert.equal(FIT_RULES.length, 5);
  assert.match(FIT_RULES[0], /^No second component where one exists/);
  assert.match(FIT_RULES[1], /^No new engine state unless an open spec names it/);
  assert.match(FIT_RULES[2], /^Wording matches the existing surfaces/);
  assert.match(FIT_RULES[3], /^No known bug/);
  assert.match(FIT_RULES[4], /^No conflict with an open spec/);
});

test('normalizePerspectives: PERSPECTIVES order, Product first, duplicates collapsed', () => {
  assert.deepEqual(normalizePerspectives(['qa', 'product', 'qa']), { ok: true, perspectives: ['product', 'qa'] });
  assert.deepEqual(normalizePerspectives([]), { ok: true, perspectives: ['product'] });
});

test('normalizePerspectives rejects an unknown key, naming it and the known keys, and a non-array', () => {
  const bad = normalizePerspectives(['ops']);
  assert.equal(bad.ok, false);
  assert.match(bad.error, /ops/);
  for (const k of KEYS) assert.ok(bad.error.includes(k), k);
  assert.equal(normalizePerspectives('qa').ok, false);
  assert.equal(normalizePerspectives(undefined).ok, false);
});

/** Product's brief before Devil's advocate existed (roleRule must not change it). */
const PRODUCT_BRIEF = "## Your role: Product\n\nYou review this plan as **Product** only. Problem, goal, users, success criteria, out of scope. Your role has no checklist: judge \"Problem and goal\" and \"Out of scope\".\n\nFind what is wrong; do NOT rewrite the plan. You do not see the other roles' reviews.\n\nIn the review JSON, every issue carries `severity`, `title`, `section` (the plan section) and `fix` (one concrete change). Add `\"checklist\": [{ \"id\": \"R-\u2026\", \"status\": \"met\" | \"unmet\" | \"na\", \"evidence\": \"\u2026\" }]`, one entry per item above.\n\n";

test('Devil\'s advocate: not a default; picked, it adds no plan section and no checklist; its brief carries its rule', () => {
  assert.deepEqual([...DEFAULT_PERSPECTIVES], ['product', 'architect', 'qa']);
  assert.deepEqual(normalizePerspectives(['devil']), { ok: true, perspectives: ['product', 'devil'] });
  assert.deepEqual(perspectiveByKey('devil').sections, [], 'no plan section');
  assert.equal(perspectiveByKey('devil').checklist, undefined, 'no checklist');
  const brief = roleBriefBlock('devil', '');
  assert.match(brief, /^## Your role: Devil's advocate\n/);
  assert.ok(brief.includes(perspectiveByKey('devil').roleRule), 'the brief carries roleRule');
  assert.ok(!brief.includes('judge "Problem and goal"'), 'not Product\'s rule');
  assert.equal(roleBriefBlock('product', ''), PRODUCT_BRIEF, 'Product\'s brief is byte-identical');
});

// Small runs B3: Compliance is a perspective only under the flag; a stored list keeps it.
test('perspectivesFor: off deep-equals PERSPECTIVES; on lists Compliance once, after DevOps, and keeps Release', async () => {
  const { perspectivesFor } = await import('../src/shared/review/perspectives.mjs');
  assert.deepEqual(perspectivesFor({ smallRuns: false }), PERSPECTIVES);
  assert.deepEqual(perspectivesFor(), PERSPECTIVES);
  assert.equal(PERSPECTIVES.some((p) => p.key === 'compliance'), false);
  const on = perspectivesFor({ smallRuns: true }).map((p) => p.key);
  assert.equal(on.filter((k) => k === 'compliance').length, 1);
  assert.equal(on.indexOf('compliance'), on.indexOf('devops') + 1);
  assert.ok(on.includes('release'));
  assert.equal(perspectiveByKey('compliance').label, 'Compliance');
});

test('normalizePerspectives refuses compliance off and keeps it on', () => {
  const off = normalizePerspectives(['compliance']);
  assert.equal(off.ok, false);
  assert.match(off.error, /unknown perspective\(s\): compliance/);
  assert.deepEqual(normalizePerspectives(['compliance'], { smallRuns: true }), { ok: true, perspectives: ['product', 'compliance'] });
});

