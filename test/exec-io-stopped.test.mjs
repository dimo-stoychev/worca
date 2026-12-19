// test/exec-io-stopped.test.mjs — readVerdict keeps a valid `stopped`, flags a malformed one,
// and checkVerdict turns the flag into a warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from './helpers/tmp.mjs';
import { readVerdict, checkVerdict } from '../src/core/graph/exec-io.mjs';

async function read(body) {
  const dir = await tmpDir('exec-io-stopped-');
  try {
    const p = join(dir, 'v.json');
    await writeFile(p, JSON.stringify(body));
    return { p, review: await readVerdict(p) };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('a valid stopped field is kept and raises no warning', async () => {
  const { p, review } = await read({ issues: [], stopped: { reason: 'base check failed' } });
  assert.deepEqual(review.stopped, { reason: 'base check failed' });
  assert.equal(review.stoppedIgnored, undefined);
  const warnings = [];
  checkVerdict({ nodeId: 'n_review' }, p, review, warnings);
  assert.deepEqual(warnings, []);
});

test('a malformed stopped field is ignored with a warning', async () => {
  for (const bad of [true, {}, { reason: '' }, 'x']) {
    const { p, review } = await read({ issues: [], stopped: bad });
    assert.equal(review.stopped, undefined);
    assert.equal(review.stoppedIgnored, true);
    const warnings = [];
    checkVerdict({ nodeId: 'n_review' }, p, review, warnings);
    assert.deepEqual(warnings, ['n_review: verdict "stopped" needs a reason (one or two sentences); ignored']);
  }
});

test('null, false and absent are no stop and no warning; an ordinary verdict has neither flag', async () => {
  for (const body of [{ issues: [] }, { issues: [], stopped: null }, { issues: [], stopped: false }]) {
    const { p, review } = await read(body);
    assert.equal(review.stopped, undefined);
    assert.equal(review.stoppedIgnored, undefined);
    const warnings = [];
    checkVerdict({ nodeId: 'n' }, p, review, warnings);
    assert.deepEqual(warnings, []);
  }
});
