import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateCriteria } from '../plugins/pr-review/gate/criteria.mjs';
import { validateEvidenceConfig } from '../plugins/pr-review/ci/evidence/config.mjs';
import { matchesAny } from '../plugins/pr-review/gate/glob.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../.worca/pr-review/${f}`, import.meta.url), 'utf8'));

test('evidence.json is a valid evidence config that starts the mock UI on the given port', () => {
  const r = validateEvidenceConfig(read('evidence.json'));
  assert.deepEqual(r.errors || [], []);
  assert.equal(r.ok, true);
  assert.match(r.value.start, /ui start --port \$PORT --mock/);
  assert.ok(r.value.routes.length >= 3);
});

test('gate.json passes the criteria validator and treats ui/public as live-check', () => {
  const r = validateCriteria('gate.json', read('gate.json'));
  assert.deepEqual(r.errors || [], []);
  const { paths, ignore } = r.value.liveCheck;
  const live = (p) => matchesAny(p, paths) && !matchesAny(p, ignore);
  assert.equal(live('ui/public/x.css'), true);
  assert.equal(live('ui/public/app.js'), true);
  assert.equal(live('docs/guide.md'), false);
  assert.equal(live('test/a.test.mjs'), false);
});
