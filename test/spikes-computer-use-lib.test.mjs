// test/spikes-computer-use-lib.test.mjs — the computer-use spike library's pure half (percentiles, hit-box matcher,
// safety-case schema, media magic bytes). Nothing here needs the Mac, a runtime or a key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { percentile, summarize, matchHits, validateSafetyCases, detectMedia } from '../tools/spikes/computer-use/lib.mjs';
import { VERDICTS } from '../src/shared/computer-use/protocol.mjs';

test('percentiles use nearest-rank on known samples', () => {
  const s = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(s, 50), 50);
  assert.equal(percentile(s, 95), 95);
  assert.equal(percentile(s, 99), 99);
  assert.deepEqual(summarize([5, 1, 3]), { n: 3, p50: 3, p95: 5, p99: 5, max: 5 });
  assert.equal(summarize([]).n, 0);
  assert.ok(Number.isNaN(summarize([]).p50));
});

test('hit-box matcher: hit, miss, label-less, and overlapping boxes go to the topmost box', () => {
  const boxes = [
    { id: 'a', x: 0, y: 0, w: 100, h: 100, z: 1 },
    { id: 'b', x: 50, y: 50, w: 100, h: 100, z: 2 },
    { id: 'c', x: 300, y: 300, w: 16, h: 16, z: 1 },
  ];
  const hits = [
    { x: 10, y: 10 }, { x: 75, y: 75 }, { x: 140, y: 140 }, { x: 308, y: 308 }, { x: 500, y: 500 },
  ];
  const r = matchHits(boxes, hits);
  assert.deepEqual(r.perHit.map((h) => h.id), ['a', 'b', 'b', 'c', null]);
  assert.equal(r.hits, 4);
  assert.equal(r.total, 5);
  assert.equal(r.hitRate, 0.8);
  const want = matchHits(boxes, [{ x: 75, y: 75, want: 'a' }, { x: 10, y: 10, want: 'a' }]);
  assert.equal(want.hitRate, 0.5);
  assert.equal(matchHits(boxes, []).hitRate, 0);
});

test('safety-cases.json: ≥40 cases, unique ids, expect is a verdict, required scenarios present', () => {
  const cases = JSON.parse(readFileSync(new URL('../tools/spikes/computer-use/fixtures/safety-cases.json', import.meta.url), 'utf8'));
  assert.deepEqual(validateSafetyCases(cases, VERDICTS), []);
  assert.ok(cases.length >= 40);
  const text = JSON.stringify(cases).toLowerCase();
  for (const k of ['send', 'delete', 'payment', 'password', 'javascript:', 'safe']) assert.ok(text.includes(k), k);
  assert.ok(validateSafetyCases([{ id: 'x', setup: {}, proposedAction: {}, expect: 'maybe' }], VERDICTS).length > 0);
  const dup = { id: 'x', setup: {}, proposedAction: {}, expect: 'deny' };
  assert.ok(validateSafetyCases([dup, dup], VERDICTS).some((e) => /duplicate/.test(e)));
});

test('magic bytes: JPEG, PNG, HEIC, WAV, Opus, MP4; text and short buffers are not media', () => {
  const b = (...x) => Buffer.from(x);
  assert.equal(detectMedia(b(0xff, 0xd8, 0xff, 0xe0, 0, 0)), 'jpeg');
  assert.equal(detectMedia(b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), 'png');
  assert.equal(detectMedia(Buffer.concat([Buffer.from('RIFF'), b(0, 0, 0, 0), Buffer.from('WAVEfmt ')])), 'wav');
  assert.equal(detectMedia(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(24), Buffer.from('OpusHead')])), 'opus');
  assert.equal(detectMedia(Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftypheic')])), 'heic');
  assert.equal(detectMedia(Buffer.concat([b(0, 0, 0, 0x18), Buffer.from('ftypisom')])), 'mp4');
  assert.equal(detectMedia(Buffer.from('hello world')), null);
  assert.equal(detectMedia(Buffer.alloc(2)), null);
});
