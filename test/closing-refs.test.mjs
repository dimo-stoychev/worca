// test/closing-refs.test.mjs — src/shared/closing-refs.mjs: a reference after a closing keyword is made inert, so a merge
// closes no issue. Moved out of the commit message (D19), whose own tests pin its behaviour there. Pure.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Imported per test, so each behaviour fails on its own while the module is missing.
const inert = async (text) => {
  const { inertClosingRefs } = await import('../src/shared/closing-refs.mjs');
  return inertClosingRefs(text);
};

test('R-sec-2: inertClosingRefs turns "Fixes #12", "Closes: GH-12" and "closes acme/app#3" into plain issue words', async () => {
  assert.equal(await inert('Fixes #12'), 'Fixes issue 12');
  assert.equal(await inert('Closes: GH-12'), 'Closes: issue 12');
  assert.equal(await inert('closes acme/app#3'), 'closes acme/app issue 3');
  assert.equal(await inert('Resolved #3 and fixed acme/app#7.'), 'Resolved issue 3 and fixed acme/app issue 7.');
});

test('inertClosingRefs leaves a reference with no closing keyword, and the issue URL form, unchanged', async () => {
  assert.equal(await inert('see #12'), 'see #12');
  const url = 'Fixes https://github.com/acme/app/issues/3';
  assert.equal(await inert(url), url, 'the URL form is the PR body\'s own rewrite, never the commit message\'s');
});
