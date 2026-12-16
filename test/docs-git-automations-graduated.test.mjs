// test/docs-git-automations-graduated.test.mjs — the docs say Git event automations are out of Labs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const doc = (p) => readFileSync(new URL(`../docs/${p}`, import.meta.url), 'utf8');

test('feature-flags.md notes the graduation and has no gitAutomations row', () => {
  const s = doc('feature-flags.md');
  assert.match(s, /`gitAutomations` has graduated: Git event automations are always on/);
  assert.doesNotMatch(s, /\| `gitAutomations` \|/);
});

test('the automation docs name no flag, Labs or flag-off 404 for it', () => {
  const ga = doc('git-automations.md');
  assert.doesNotMatch(ga, /while the flag is off|need the flag|Settings › Labs|flag `gitAutomations`/);
  assert.doesNotMatch(doc('README.md'), /Auto-handle \(Labs\)/);
  assert.doesNotMatch(doc('projects.md'), /Git event automations\*\* is on in Settings › Labs/);
  assert.doesNotMatch(doc('ui-levels.md'), /flag gitAutomations/);
});

test('unreleased.md carries the changelog entry', () => {
  assert.match(doc('changelog/unreleased.md'), /^## Git event automations are out of Labs$/m);
});
