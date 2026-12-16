import test from 'node:test';
import assert from 'node:assert/strict';
import { compileStartPolicy, computerUsePolicyOf } from '../src/core/computer-use/policy.mjs';
import { unattendedStartPolicy, UNATTENDED_RULES } from '../src/core/computer-use/sandbox/policy.mjs';
import { cuTakeoverAllowed, CU_SANDBOX_LABELS, unattendedPanelLine, CU_UNATTENDED_TAKEOVER_ERROR } from '../src/shared/computer-use/sandbox.mjs';
import { startSpecError } from '../src/shared/computer-use/protocol.mjs';

const base = () => compileStartPolicy({ guardrail: computerUsePolicyOf({}), step: { app: 'com.x.y' } }).policy;
const specOf = (policy) => ({ goal: 'g', mode: 'unattended', provider: { id: 'openai-realtime', model: 'm', auth: { kind: 'bearer', token: 'tok-1234' } }, policy });

test('both timeouts cancel and the result validates', () => {
  const out = unattendedStartPolicy(base());
  assert.equal(out.pauseOnTimeout, 'cancel');
  assert.equal(out.reviewOnTimeout, 'cancel');
  assert.deepEqual(out.privateApp, { id: 'com.x.y' });
  assert.equal(startSpecError(specOf(out)), null);
  assert.equal(UNATTENDED_RULES.minPauseMs, 15000);
});

test('pause is raised to 15 s, follows the review timeout, and is capped at 30 s', () => {
  assert.equal(unattendedStartPolicy({ ...base(), pauseBeforeMs: 3000, reviewTimeoutMs: 0 }).pauseBeforeMs, 15000);
  assert.equal(unattendedStartPolicy({ ...base(), pauseBeforeMs: 3000, reviewTimeoutMs: 20000 }).pauseBeforeMs, 20000);
  assert.equal(unattendedStartPolicy({ ...base(), pauseBeforeMs: 3000, reviewTimeoutMs: 90000 }).pauseBeforeMs, 30000);
  assert.equal(unattendedStartPolicy({ ...base(), pauseBeforeMs: 25000, reviewTimeoutMs: 0 }).pauseBeforeMs, 25000);
});

test('input is not mutated; the rules are frozen', () => {
  const p = base();
  const copy = structuredClone(p);
  const out = unattendedStartPolicy(p);
  assert.deepEqual(p, copy);
  assert.notEqual(out, p);
  assert.throws(() => { 'use strict'; UNATTENDED_RULES.minPauseMs = 1; });
});

test('takeover is refused only for unattended snapshots', () => {
  assert.equal(cuTakeoverAllowed({ mode: 'unattended' }), false);
  assert.equal(cuTakeoverAllowed({ mode: 'attended' }), true);
  assert.equal(CU_UNATTENDED_TAKEOVER_ERROR.error, 'unattended');
});

test('panel line names the backend and the seconds', () => {
  const line = unattendedPanelLine({ mode: 'unattended', sandbox: { backend: 'e2b' }, pauseBeforeMs: 15000 });
  assert.equal(line, 'Runs in a E2B sandbox · nobody can take over · reviews cancel if not answered in 15 s');
  assert.match(unattendedPanelLine({ sandbox: { backend: 'docker' }, pauseBeforeMs: 20000 }), /Docker sandbox.*20 s/);
  assert.equal(CU_SANDBOX_LABELS.docker, 'Docker');
});
