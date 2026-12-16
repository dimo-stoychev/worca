// The setup guide's real-browser proof (tools/verify-setup-guide-cdp.mjs) needs Chrome, so it is not part of `npm test`.
// This needle test pins that npm runs it in the house form and that CI's cdp job runs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('npm run verify:setup-guide runs it, in the house form', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['verify:setup-guide'], 'node --disable-warning=ExperimentalWarning tools/verify-setup-guide-cdp.mjs');
});

test('CI runs it in the cdp job', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /proofs: "[^"\n]*\bverify:setup-guide\b[^"\n]*"/);
});
