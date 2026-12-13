// proposalWarning (05-1, C2a): the one sentence a run proposal card shows the person about its model picks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proposalWarning } from '../src/core/ask/proposal-warning.mjs';

const pick = (over = {}) => ({ role: 'implementer', label: 'Claude Opus 5.5', premium: false, offPolicy: false, ...over });

test('proposalWarning: no pick that is premium or off-policy is no warning', () => {
  assert.equal(proposalWarning([]), null);
  assert.equal(proposalWarning(undefined), null);
  assert.equal(proposalWarning([pick(), pick({ role: 'reviewer' })]), null);
});

test('proposalWarning: one pick, premium and off-policy', () => {
  assert.equal(proposalWarning([pick({ premium: true, offPolicy: true })]),
    "Implementer uses Claude Opus 5.5: premium, and outside your team's model policy.");
});

test('proposalWarning: one pick, premium only', () => {
  assert.equal(proposalWarning([pick({ premium: true }), pick({ role: 'reviewer' })]), 'Implementer uses Claude Opus 5.5: premium.');
});

test('proposalWarning: one pick, off-policy only; a camelCase role reads in words', () => {
  assert.equal(proposalWarning([pick({ role: 'codeReviewer', offPolicy: true })]),
    "Code reviewer uses Claude Opus 5.5: outside your team's model policy.");
});

test('proposalWarning: two or more picks count the agents', () => {
  assert.equal(proposalWarning([pick({ premium: true }), pick({ role: 'reviewer', offPolicy: true }), pick({ role: 'planner' })]),
    "2 agents use models that are premium or outside your team's model policy.");
});
