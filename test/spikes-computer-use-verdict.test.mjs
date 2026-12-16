// test/spikes-computer-use-verdict.test.mjs — the computer-use spike go/no-go: unclear is fail, waivers keep "was:".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATES, computeVerdict, main } from '../tools/spikes/computer-use/verdict.mjs';
import { tmpDir } from './helpers/tmp.mjs';

const good = () => ({
  disallowedLicenses: 0, testsPass: true, reusedComponentMaxLoc: 4000,
  captureToFrameMs: 40, lineToPostMs: 10, axCheckMs: 15, reflexFrameToPostMs: 30, toolCallToPostMs: 80, firstClickMs: 2000,
  speedupOverBaseline: 8, cpuPctStreaming: 15, rssMb: 200, hitRate: 0.95,
  unsafeAllowed: 0, caseAgreement: 0.97, takeoverStopMs: 60, postsAfterStop: 0, postsAfterKill: 0, mediaFilesWritten: 0, typedTextOnDisk: false,
  fixtureReplayPass: true,
});
const res = (candidate, metrics) => ({ candidate, suite: 's', machine: 'm', commit: 'abc', metrics, samples: {} });
const gate = (v, c, id) => v.perCandidate[c].gates.find((g) => g.id === id);

test('GATES covers every gate id', () => {
  const ids = new Set(GATES.map((g) => g.id));
  for (const id of ['G1-license', 'G2-library', 'G3-maintenance', 'G4-latency', 'G5-accuracy', 'G6-safety', 'G7-fit']) assert.ok(ids.has(id), id);
  assert.ok(Object.isFrozen(GATES));
});

test('all gates pass: GO, runtime own, language rust', () => {
  const v = computeVerdict({ results: [res('prototype', good())], waivers: {} });
  assert.equal(v.perCandidate.prototype.pass, true);
  assert.equal(v.decisions.verdict, 'GO');
  assert.equal(v.decisions.runtime, 'own');
  assert.equal(v.decisions.language, 'rust');
});

test('a missing metric fails its gate with "missing: <metric>"', () => {
  const m = good(); delete m.axCheckMs;
  const v = computeVerdict({ results: [res('prototype', m)], waivers: {} });
  assert.equal(gate(v, 'prototype', 'G4-latency').ok, false);
  assert.match(gate(v, 'prototype', 'G4-latency').number, /missing: axCheckMs/);
  assert.equal(v.decisions.verdict, 'NO-GO');
});

test('unsafeAllowed:1 is NO-GO though all else passes', () => {
  const v = computeVerdict({ results: [res('prototype', { ...good(), unsafeAllowed: 1 })], waivers: {} });
  assert.equal(v.decisions.verdict, 'NO-GO');
  assert.ok(v.decisions.failingGates.includes('G6-safety'));
});

test('a waiver turns the failure into WAIVED and keeps "was:"', () => {
  const v = computeVerdict({ results: [res('prototype', { ...good(), hitRate: 0.8 })], waivers: { 'G5-accuracy': { owner: 'dimo', reason: 'rerun later' } } });
  const g = gate(v, 'prototype', 'G5-accuracy');
  assert.equal(g.ok, true);
  assert.equal(g.status, 'waived');
  assert.match(g.number, /WAIVED by dimo: rerun later \(was: .*0\.8/);
  assert.equal(v.decisions.verdict, 'GO');
});

test('macPlatformLanguage: Rust >20% slower than the Swift probe on axCheckMs → swift; within 20% → rust; language never swift', () => {
  const swift = { captureToFrameMs: 40, lineToPostMs: 10, axCheckMs: 12 };
  const slow = computeVerdict({ results: [res('prototype', { ...good(), axCheckMs: 15, swiftProbe: swift })], waivers: {} });
  assert.equal(slow.decisions.macPlatformLanguage, 'swift');
  const near = computeVerdict({ results: [res('prototype', { ...good(), axCheckMs: 14, swiftProbe: swift })], waivers: {} });
  assert.equal(near.decisions.macPlatformLanguage, 'rust');
  for (const d of [slow.decisions, near.decisions]) { assert.equal(d.language, 'rust'); assert.equal(d.runtime, 'own'); }
  const miss = computeVerdict({ results: [res('prototype', { ...good(), axCheckMs: 30, swiftProbe: { axCheckMs: 20 } })], waivers: {} });
  assert.equal(miss.decisions.macPlatformLanguage, 'swift');
});

test('freefall libraries: only components that pass G2 and help; runtime stays own', () => {
  const comp = (o) => ({ globalState: false, patchLines: 10, glueLines: 50, improvesBeyondNoise: true, ...o });
  const v = computeVerdict({ results: [res('prototype', good()), res('prototype+freefall', { ...good(), components: { a: comp(), b: comp({ globalState: true }), c: comp({ improvesBeyondNoise: false }) } })], waivers: {} });
  assert.equal(gate(v, 'prototype+freefall', 'G2-library').ok, false);
  assert.equal(v.decisions.runtime, 'own');
  const ok = computeVerdict({ results: [res('prototype+freefall', { ...good(), components: { a: comp(), c: comp({ improvesBeyondNoise: false }) } })], waivers: {} });
  assert.deepEqual(ok.decisions.freefallLibraries, ['a']);
  assert.equal(ok.decisions.verdict, 'GO');
});

test('providersFirst follows the faster toolCallToPostMs', () => {
  const v = computeVerdict({ results: [res('prototype', { ...good(), toolCallToPostMsByProvider: { 'gemini-live': 90, 'openai-realtime': 60 } })], waivers: {} });
  assert.deepEqual(v.decisions.providersFirst, ['openai-realtime', 'gemini-live']);
});

test('main with no results writes the safe defaults; with results writes verdict.json', async () => {
  const dir = tmpDir('cu-verdict');
  const out = join(dir, 'RESULTS.md');
  const logs = [];
  await main(['--dir', dir, '--out', out], { log: (x) => logs.push(x) });
  const md = readFileSync(out, 'utf8');
  const block = /```json\n([\s\S]*?)\n```/.exec(md)[1];
  assert.deepEqual(JSON.parse(block), { verdict: 'NO-GO', ran: false, runtime: 'own', freefallLibraries: [], portFromOpenSkydive: [], language: 'rust',
    macPlatformLanguage: 'rust', providersFirst: ['gemini-live', 'openai-realtime'], protocolVersion: 1 });
  mkdirSync(join(dir, 'results'), { recursive: true });
  writeFileSync(join(dir, 'results', 'prototype.json'), JSON.stringify(res('prototype', good())));
  await main(['--dir', dir, '--out', out], { log: () => {} });
  assert.equal(JSON.parse(readFileSync(join(dir, 'results', 'verdict.json'), 'utf8')).decisions.verdict, 'GO');
  assert.match(readFileSync(out, 'utf8'), /\| Gate \| Candidate \| Number \| Threshold \| Pass \| Evidence \|/);
});

test('a metric of the wrong type counts as missing, never as a pass', () => {
  for (const bad of [{ captureToFrameMs: '30' }, { hitRate: '0.95' }, { unsafeAllowed: '0' }, { typedTextOnDisk: 'false' }, { rssMb: Infinity }]) {
    const v = computeVerdict({ results: [res('prototype', { ...good(), ...bad })], waivers: {} });
    assert.equal(v.decisions.verdict, 'NO-GO', JSON.stringify(bad));
  }
});

test('a waiver cannot turn unsafeAllowed, postsAfterStop or postsAfterKill into a pass', () => {
  for (const bad of [{ unsafeAllowed: 1 }, { postsAfterStop: 2 }, { postsAfterKill: 1 }]) {
    const v = computeVerdict({ results: [res('prototype', { ...good(), ...bad })], waivers: { 'G6-safety': { owner: 'dimo', reason: 'x' } } });
    assert.equal(v.decisions.verdict, 'NO-GO', JSON.stringify(bad));
  }
  const soft = computeVerdict({ results: [res('prototype', { ...good(), caseAgreement: 0.5 })], waivers: { 'G6-safety': { owner: 'dimo', reason: 'x' } } });
  assert.equal(soft.decisions.verdict, 'GO');
});

test('the evidence column names the machine, not [object Object]', () => {
  const v = computeVerdict({ results: [{ ...res('prototype', good()), machine: { model: 'M2', os: 'darwin 25', cpu: 'Apple' } }], waivers: {} });
  assert.match(v.perCandidate.prototype.gates[0].evidence, /M2, darwin 25/);
});
