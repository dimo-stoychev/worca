// test/computer-use-record.test.mjs — the ActionRecord schema and the args scrubber.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CU_RECORD_VERSION, isValidActionRecord, actionRecordError, scrubRecordArgs, CU_GUARDRAIL_DEFAULTS, CU_CREDENTIAL_APPS, CU_MESSAGES } from '../src/shared/computer-use/control.mjs';

const rec = (o = {}) => ({
  v: 1, sid: 's1', actionId: 'a1', n: 1, kind: 'click', source: 'model',
  app: { id: 'com.apple.Notes', name: 'Notes' }, element: { role: 'button', name: 'Save' }, point: { x: 1, y: 2 },
  args: { button: 'left', count: 1 }, verdict: 'confirm', decidedBy: 'person', rule: 'pause-word', reason: 'send',
  review: { reviewId: 'r1', reason: 'send', countdownMs: 3000, onTimeout: 'cancel', outcome: 'proceed', by: 'me', waitedMs: 1200 },
  outcome: 'done', axCheck: 'match', durationMs: 40, error: null,
  proposedAt: '2026-10-18T09:00:00.000Z', endedAt: '2026-10-18T09:00:01.000Z', ...o,
});

test('a full record is valid; so is one with every nullable null', () => {
  assert.equal(CU_RECORD_VERSION, 1);
  assert.equal(actionRecordError(rec()), null);
  assert.ok(isValidActionRecord(rec({ app: null, element: null, point: null, verdict: null, decidedBy: null,
    rule: null, reason: null, review: null, axCheck: null, durationMs: null, endedAt: null, outcome: 'not-run' })));
});

test('an unknown field, an over-long string and a base64 blob each name the field', () => {
  assert.match(actionRecordError(rec({ extra: 1 })), /extra/);
  assert.match(actionRecordError(rec({ sid: 'x'.repeat(4001) })), /sid/);
  assert.match(actionRecordError(rec({ args: { text: 'A'.repeat(600), length: 600 } })), /args/);
  assert.match(actionRecordError(rec({ reason: 'data:image/png;base64,AAAA' })), /reason/);
  assert.match(actionRecordError(rec({ kind: 'nope' })), /kind/);
  assert.match(actionRecordError(rec({ rule: 'r'.repeat(121) })), /rule/);
  assert.match(actionRecordError(rec({ error: { kind: 'input', message: 'm'.repeat(501) } })), /error/);
  assert.match(actionRecordError(rec({ proposedAt: 'yesterday' })), /proposedAt/);
  assert.ok(actionRecordError(null));
});

test('scrubRecordArgs keeps no text for a private app, a redacted type, or a secret', () => {
  const ctx = { privateAppId: 'com.x.Private', appId: 'com.x.Private', redact: (t) => t };
  assert.deepEqual(scrubRecordArgs('type', { text: 'hello', length: 5 }, ctx), { length: 5, redacted: true });
  assert.deepEqual(scrubRecordArgs('type', { length: 5, redacted: true }, { redact: (t) => t }), { length: 5, redacted: true });
  const red = (t) => t.replace(/sk-\w+/g, '[x]');
  assert.deepEqual(scrubRecordArgs('type', { text: 'sk-abcdefgh12', length: 13 }, { appId: 'a', redact: red }), { length: 13, redacted: true });
  assert.deepEqual(scrubRecordArgs('type', { text: 'hi', length: 2 }, { appId: 'a', redact: red }), { text: 'hi', length: 2 });
});

test('scrubRecordArgs drops the query and fragment of open-url and leaves other kinds', () => {
  assert.deepEqual(scrubRecordArgs('open-url', { url: 'https://x.test/a?token=1#f' }, {}), { url: 'https://x.test/a' });
  assert.deepEqual(scrubRecordArgs('click', { button: 'left', count: 1 }, {}), { button: 'left', count: 1 });
});

test('defaults and messages are frozen and complete', () => {
  assert.ok(Object.isFrozen(CU_GUARDRAIL_DEFAULTS) && Object.isFrozen(CU_GUARDRAIL_DEFAULTS.pauseWords));
  assert.deepEqual(CU_GUARDRAIL_DEFAULTS.denyApps, CU_CREDENTIAL_APPS);
  assert.equal(CU_GUARDRAIL_DEFAULTS.realDesktop, false);
  assert.equal(Object.keys(CU_MESSAGES).length, 14);
  assert.match(CU_MESSAGES.permission, /<list>/);
});
