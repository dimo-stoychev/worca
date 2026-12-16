// test/computer-use-protocol.test.mjs
// Wire contract v1 (src/shared/computer-use/protocol.mjs): fixtures drive the validators.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../src/shared/computer-use/protocol.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'fixtures/computer-use/protocol');
const load = (sub) => fs.readdirSync(path.join(dir, sub)).filter((f) => f.endsWith('.json')).sort()
  .map((f) => ({ file: f, ...JSON.parse(fs.readFileSync(path.join(dir, sub, f), 'utf8')) }));

const REST = { startSpec: [P.isValidStartSpec, P.startSpecError], info: [P.isValidInfo], status: [P.isValidStatus], result: [P.isValidResult] };
const check = (fx) => (fx.direction === 'rest' ? REST[fx.kind][0](fx.message) : P.isValidFrame(fx.direction, fx.message));

test('every valid fixture passes its validator', () => {
  const fixtures = load('valid');
  for (const fx of fixtures) {
    assert.ok(check(fx), `${fx.file}: ${fx.direction === 'rest' ? '' : P.frameError(fx.direction, fx.message)}`);
    if (fx.direction !== 'rest') assert.equal(P.frameError(fx.direction, fx.message), null);
  }
  const seen = (d) => new Set(fixtures.filter((f) => f.direction === d).map((f) => f.message.type));
  for (const t of P.RUNTIME_FRAMES) assert.ok(seen('runtime->worca').has(t), `no valid fixture for runtime frame ${t}`);
  for (const t of P.WORCA_FRAMES) assert.ok(seen('worca->runtime').has(t), `no valid fixture for worca frame ${t}`);
  for (const k of Object.keys(REST)) assert.ok(fixtures.some((f) => f.kind === k), `no valid fixture for rest ${k}`);
});

test('every invalid fixture fails, with a plain-words error for frames', () => {
  const fixtures = load('invalid');
  assert.ok(fixtures.length >= 10);
  for (const fx of fixtures) {
    assert.ok(fx.why, `${fx.file} needs a why`);
    assert.equal(check(fx), false, `${fx.file} should be invalid (${fx.why})`);
    if (fx.direction !== 'rest') assert.equal(typeof P.frameError(fx.direction, fx.message), 'string', fx.file);
  }
  const start = fixtures.find((f) => f.name === 'startspec-no-policy');
  assert.match(P.startSpecError(start.message), /policy/);
});

test('frameError names the offending field', () => {
  const fx = load('invalid').find((f) => f.name === 'target-point-x-nan-string');
  assert.equal(P.frameError(fx.direction, fx.message), 'action.proposed: data.target.point.x must be a finite number');
  const cd = load('invalid').find((f) => f.name === 'countdown-too-long');
  assert.match(P.frameError(cd.direction, cd.message), /data\.countdownMs/);
});

test('decodeFrame rejects binary, oversize, non-JSON; encodeFrame throws on invalid or oversize', () => {
  const ok = load('valid').find((f) => f.name === 'pong');
  assert.equal(P.decodeFrame('runtime->worca', Buffer.from('{}')).ok, false);
  assert.equal(P.decodeFrame('runtime->worca', new Uint8Array(3)).ok, false);
  assert.equal(P.decodeFrame('runtime->worca', 'not json').ok, false);
  const big = { ...ok.message, type: 'say', data: { text: 'x'.repeat(2000), role: 'model' } };
  assert.ok(JSON.stringify(big).length < P.MAX_FRAME_BYTES);
  assert.equal(P.decodeFrame('runtime->worca', ' '.repeat(P.MAX_FRAME_BYTES) + JSON.stringify(ok.message)).ok, false);
  assert.throws(() => P.encodeFrame({ ...ok.message, data: { nonce: 1 } }), /nonce/);
  assert.throws(() => P.encodeFrame({ ...ok.message, type: 'nope' }), /unknown frame type/);
  const rejected = P.decodeFrame('runtime->worca', JSON.stringify({ ...ok.message, extra: 1 }));
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /extra/);
});

test('encodeFrame -> decodeFrame round-trips every valid frame', () => {
  for (const fx of load('valid').filter((f) => f.direction !== 'rest')) {
    const back = P.decodeFrame(fx.direction, P.encodeFrame(fx.message));
    assert.equal(back.ok, true, fx.file);
    assert.deepEqual(back.frame, fx.message);
  }
});

test('enums are frozen and unique; versions and constants are consistent', () => {
  const enums = ['REALTIME_PROVIDERS', 'SESSION_MODES', 'RUNTIME_PHASES', 'END_STATUSES', 'ACTION_KINDS', 'ACTION_SOURCES', 'VERDICTS',
    'DECIDED_BY', 'AX_CHECK', 'TAKEOVER_CAUSES', 'ERROR_KINDS', 'PERMISSIONS', 'PERMISSION_STATES', 'RUNTIME_FRAMES', 'WORCA_FRAMES', 'CU_PROTOCOL_VERSIONS'];
  for (const n of enums) {
    assert.ok(Object.isFrozen(P[n]), `${n} frozen`);
    assert.equal(new Set(P[n]).size, P[n].length, `${n} unique`);
  }
  assert.ok(P.CU_PROTOCOL_VERSIONS.includes(P.CU_PROTOCOL_VERSION));
  assert.equal(P.CU_WS_SUBPROTOCOL, 'worca-cu.v1');
  assert.equal(P.MAX_FRAME_BYTES, 65536);
});

test('protocol.mjs has no import lines (it is served to the browser)', () => {
  const src = fs.readFileSync(path.join(here, '../src/shared/computer-use/protocol.mjs'), 'utf8');
  assert.doesNotMatch(src, /^\s*import[\s({'"]/m);
  assert.doesNotMatch(src, /\brequire\(|\bimport\(/);
});
