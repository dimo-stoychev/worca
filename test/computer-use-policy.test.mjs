// test/computer-use-policy.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computerUsePolicyOf, checkComputerUseAllowed, compileStartPolicy } from '../src/core/computer-use/policy.mjs';
import { CU_GUARDRAIL_DEFAULTS, CU_CREDENTIAL_APPS } from '../src/shared/computer-use/control.mjs';
import { startSpecError } from '../src/shared/computer-use/protocol.mjs';

const OK = { flagOn: true, teamEnabled: true, halted: false, guardrail: { ...CU_GUARDRAIL_DEFAULTS, realDesktop: true }, setName: 'Mine', mode: 'attended', machine: { realDesktop: true } };

test('computerUsePolicyOf lays the block over the defaults', () => {
  assert.deepEqual(computerUsePolicyOf({}), CU_GUARDRAIL_DEFAULTS);
  const g = computerUsePolicyOf({ computerUse: { maxActions: 5 } });
  assert.equal(g.maxActions, 5);
  assert.deepEqual(g.denyApps, [...CU_CREDENTIAL_APPS]);
  g.denyApps.push('x');
  assert.equal(CU_GUARDRAIL_DEFAULTS.denyApps.includes('x'), false);
});

test('checkComputerUseAllowed: first failure wins, in order', () => {
  assert.deepEqual(checkComputerUseAllowed(OK), { ok: true });
  const bad = { ...OK, flagOn: false, teamEnabled: false, halted: true, guardrail: { ...OK.guardrail, allowed: false, realDesktop: false }, machine: {} };
  const order = [['flagOff', {}], ['teamOff', { flagOn: true }], ['halted', { teamEnabled: true }], ['notAllowed', { halted: false }],
    ['realDesktopOff', { guardrail: { ...OK.guardrail, allowed: true, realDesktop: false } }], ['realDesktopSet', { machine: { realDesktop: true } }]];
  let cur = bad;
  for (const [code, patch] of order) {
    cur = { ...cur, ...patch };
    const r = checkComputerUseAllowed(cur);
    assert.equal(r.ok, false);
    assert.equal(r.code, code);
  }
  assert.match(checkComputerUseAllowed({ ...OK, guardrail: { ...OK.guardrail, allowed: false } }).message, /"Mine"/);
  assert.equal(checkComputerUseAllowed({ ...OK, mode: 'unattended', machine: {}, guardrail: { ...OK.guardrail, realDesktop: false } }).ok, true);
});

test('compileStartPolicy: values, narrowing and the additive fields', () => {
  const g = computerUsePolicyOf({ computerUse: { pauseWords: ['send'], allowApps: ['a'], reviewApps: ['r'], maxActions: 100, maxMinutes: 10, budgetUsd: 2 } });
  const r = compileStartPolicy({ guardrail: g, step: { app: 'a', maxActions: 50, maxMinutes: 20, budgetUsd: 5 }, remainingRunBudgetUsd: 1.5 });
  assert.equal(r.ok, true);
  const p = r.policy;
  assert.deepEqual(p.reviewWords, g.pauseWords);
  assert.deepEqual(p.privateApp, { id: 'a' });
  assert.equal(p.maxActions, 50);
  assert.equal(p.maxDurationMs, 600000);
  assert.equal(p.budgetUsd, 1.5);
  assert.deepEqual(p.reviewApps, ['r']);
  assert.deepEqual([p.reviewTimeoutMs, p.reviewOnTimeout, p.pauseOnTimeout, p.redactSecureFields], [30000, 'cancel', 'proceed', true]);
  const base = compileStartPolicy({ guardrail: computerUsePolicyOf({}), step: {} }).policy;
  assert.equal(base.budgetUsd, 2, 'never null');
  assert.equal(base.privateApp, null);
  assert.equal(base.maxActions, 200);
  assert.equal(base.maxDurationMs, 15 * 60000);
});

test('compileStartPolicy: a step may only narrow', () => {
  const g = computerUsePolicyOf({ computerUse: { allowApps: ['a'] } });
  assert.equal(compileStartPolicy({ guardrail: g, step: { app: 'b' } }).code, 'notAllowed');
  const d = computerUsePolicyOf({});
  assert.equal(compileStartPolicy({ guardrail: d, step: { app: CU_CREDENTIAL_APPS[0] } }).code, 'notAllowed');
  const priv = compileStartPolicy({ guardrail: computerUsePolicyOf({ computerUse: { privateAppRequired: true } }), step: {}, setName: 'S' });
  assert.equal(priv.ok, false);
  assert.equal(priv.code, 'privateRequired');
  assert.match(priv.message, /"S"/);
});

test('compileStartPolicy output, additive fields included, validates against the protocol', () => {
  const { policy } = compileStartPolicy({ guardrail: computerUsePolicyOf({}), step: { app: 'com.x.y' } });
  const spec = { goal: 'g', mode: 'unattended', provider: { id: 'openai-realtime', model: 'm', auth: { kind: 'bearer', token: 'tok-1234' } }, policy };
  assert.equal(startSpecError(spec), null);
});
