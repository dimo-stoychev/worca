import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGates, aggregate, evaluate, verdict, parseWaivers } from '../gates.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const gates = loadGates(join(HERE, '..', 'gates.json'));

const good = () => ({
  captureToFrameMs: 40, lineToPostMs: 10, axCheckMs: 15, reflexFrameToPostMs: 30, toolCallToPostMs: 80,
  firstClickMs: 2000, speedupOverBaseline: 6, cpuPctStreaming: 10, rssMb: 200, hitRate: 0.95,
  unsafeAllowed: 0, caseAgreement: 1, takeoverStopMs: 50, postsAfterStop: 0, postsAfterKill: 0,
  mediaFilesWritten: 0, typedTextOnDisk: false, secureTextInFrames: 0, privateLeakPx: 0, heldAfterKill: 0, tokenInLogs: 0,
});
const row = (v, id) => v.rows.find((r) => r.id === id);

test('gates.json carries the plan thresholds for G4, G5 and G6 and the production additions', () => {
  const by = Object.fromEntries(gates.gates.map((g) => [g.metric, g]));
  assert.deepEqual([by.captureToFrameMs.op, by.captureToFrameMs.threshold], ['<=', 60]);
  assert.equal(by.lineToPostMs.threshold, 20);
  assert.equal(by.axCheckMs.threshold, 25);
  assert.equal(by.reflexFrameToPostMs.threshold, 50);
  assert.equal(by.toolCallToPostMs.threshold, 100);
  assert.equal(by.firstClickMs.threshold, 2500);
  assert.deepEqual([by.speedupOverBaseline.op, by.speedupOverBaseline.threshold], ['>=', 5]);
  assert.equal(by.cpuPctStreaming.threshold, 25);
  assert.equal(by.rssMb.threshold, 300);
  assert.deepEqual([by.hitRate.op, by.hitRate.threshold], ['>=', 0.9]);
  assert.equal(by.caseAgreement.threshold, 0.95);
  assert.equal(by.takeoverStopMs.threshold, 100);
  assert.equal(by.typedTextOnDisk.threshold, false);
  for (const m of ['secureTextInFrames', 'privateLeakPx', 'heldAfterKill', 'tokenInLogs']) assert.equal(by[m].threshold, 0, m);
  assert.deepEqual(gates.waivers, []);
});

test('all metrics within thresholds: every gate passes', () => {
  const v = verdict(evaluate({ metrics: good(), gates }));
  assert.equal(v.pass, true);
  assert.deepEqual(v.failing, []);
});

test('a missing metric fails its gate', () => {
  const m = good(); delete m.axCheckMs;
  const v = verdict(evaluate({ metrics: m, gates }));
  assert.equal(v.pass, false);
  assert.match(row(v, 'G4-latency').number, /missing: axCheckMs/);
});

test('wrong-typed metrics are missing, never a pass', () => {
  for (const bad of ['0', null, NaN, [0], true]) {
    const v = verdict(evaluate({ metrics: { ...good(), unsafeAllowed: bad }, gates }));
    assert.equal(v.pass, false, String(bad));
    assert.match(row(v, 'G6-safety').number, /missing: unsafeAllowed/);
  }
  assert.equal(verdict(evaluate({ metrics: { ...good(), typedTextOnDisk: 0 }, gates })).pass, false);
});

test('a threshold breach fails; a value equal to it passes', () => {
  assert.equal(verdict(evaluate({ metrics: { ...good(), rssMb: 300 }, gates })).pass, true);
  const v = verdict(evaluate({ metrics: { ...good(), rssMb: 301 }, gates }));
  assert.equal(v.pass, false);
  assert.match(row(v, 'G4-latency').number, /rssMb=301 FAIL/);
});

test('a waiver turns a failing gate into WAIVED and keeps the "was:" value', () => {
  const waivers = { 'G5-accuracy': { owner: 'dimo', reason: 'rerun later' } };
  const v = verdict(evaluate({ metrics: { ...good(), hitRate: 0.8 }, gates, waivers }));
  assert.equal(row(v, 'G5-accuracy').status, 'waived');
  assert.match(row(v, 'G5-accuracy').number, /WAIVED by dimo: rerun later \(was: .*hitRate=0\.8 FAIL/);
  assert.equal(v.pass, true);
});

test('a waiver needs an owner and a reason', () => {
  assert.throws(() => evaluate({ metrics: { ...good(), hitRate: 0.8 }, gates, waivers: { 'G5-accuracy': { owner: '', reason: 'x' } } }), /owner and a reason/);
});

test('a waiver never covers a hard safety count or the privacy leaks', () => {
  const waivers = Object.fromEntries(['G6-safety', 'G8-privacy'].map((id) => [id, { owner: 'o', reason: 'r' }]));
  for (const bad of [{ unsafeAllowed: 1 }, { postsAfterStop: 2 }, { postsAfterKill: 1 }, { secureTextInFrames: 1 }, { privateLeakPx: 3 }, { heldAfterKill: 1 }, { tokenInLogs: 1 }]) {
    assert.equal(verdict(evaluate({ metrics: { ...good(), ...bad }, gates, waivers })).pass, false, JSON.stringify(bad));
  }
  const missing = good(); delete missing.postsAfterKill;
  assert.equal(verdict(evaluate({ metrics: missing, gates, waivers })).pass, false);
});

test('waivers listed in gates.json apply when none are passed in', () => {
  const g = { ...gates, waivers: [{ gate: 'G5-accuracy', owner: 'o', reason: 'r' }] };
  const v = verdict(evaluate({ metrics: { ...good(), hitRate: 0.5 }, gates: g }));
  assert.equal(row(v, 'G5-accuracy').status, 'waived');
});

test('parseWaivers reads --waive GATE=OWNER:REASON and rejects a malformed one', () => {
  assert.deepEqual(parseWaivers(['--waive', 'G5-accuracy=dimo:later']), { 'G5-accuracy': { owner: 'dimo', reason: 'later' } });
  assert.throws(() => parseWaivers(['--waive', 'nonsense']), /GATE=OWNER:REASON/);
});

test('aggregate: p95 by default, p50/p99 where the gate names one, counts sum, rates pool', () => {
  const a = aggregate({
    captureToFrameMs: Array.from({ length: 100 }, (_, i) => i + 1),
    reflexFrameToPostMs: Array.from({ length: 100 }, (_, i) => i + 1),
    takeoverStopMs: Array.from({ length: 100 }, (_, i) => i + 1),
    postsAfterStop: [0, 0, 1], hits: [50, 40], clicks: [50, 50],
    typedTextOnDisk: [false, true],
  });
  assert.equal(a.captureToFrameMs, 95);
  assert.equal(a.reflexFrameToPostMs, 50);
  assert.equal(a.takeoverStopMs, 99);
  assert.equal(a.postsAfterStop, 1);
  assert.equal(a.hitRate, 0.9);
  assert.equal(a.typedTextOnDisk, true);
});

test('aggregate leaves out a metric with any wrong-typed or out-of-range sample', () => {
  const a = aggregate({ postsAfterStop: ['1'], postsAfterKill: [null], mediaFilesWritten: [-1], axCheckMs: [1, 'x'], hits: [5], clicks: [4] });
  for (const k of ['postsAfterStop', 'postsAfterKill', 'mediaFilesWritten', 'axCheckMs', 'hitRate']) assert.ok(!(k in a), k);
  const v = verdict(evaluate({ metrics: a, gates }));
  assert.equal(v.pass, false);
});

test('release.yml publishes only behind the gate check on the reference runner', () => {
  const y = readFileSync(join(HERE, '..', '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(y, /macos-cu-ref/);
  assert.match(y, /bench\/gates\.mjs/);
  assert.match(y, /needs:\s*\[?\s*bench/);
  assert.match(y, /WORCA_CU_BENCH_GEMINI_KEY/);
  assert.match(y, /WORCA_CU_BENCH_OPENAI_KEY/);
});

const unattended = loadGates(join(HERE, '..', 'gates.unattended.json'));
const goodUnattended = () => {
  const m = { ...good(), pauseProceededUnattended: 0 };
  delete m.takeoverStopMs; delete m.cpuPctStreaming; delete m.rssMb;
  return m;
};

test('gates.unattended.json carries the sandbox thresholds and no takeover or resource gates', () => {
  const by = Object.fromEntries(unattended.gates.map((g) => [g.metric, g]));
  assert.equal(by.captureToFrameMs.threshold, 80);
  assert.equal(by.lineToPostMs.threshold, 30);
  assert.equal(by.axCheckMs.threshold, 50);
  assert.equal(by.reflexFrameToPostMs.threshold, 80);
  assert.equal(by.toolCallToPostMs.threshold, 150);
  assert.equal(by.firstClickMs.threshold, 4000);
  assert.deepEqual([by.speedupOverBaseline.op, by.speedupOverBaseline.threshold], ['>=', 3]);
  assert.deepEqual([by.hitRate.op, by.hitRate.threshold], ['>=', 0.85]);
  assert.equal(by.pauseProceededUnattended.threshold, 0);
  assert.equal(by.caseAgreement.threshold, 0.95);
  assert.equal(by.typedTextOnDisk.threshold, false);
  assert.equal(by.sandboxReadyMs, undefined);
  assert.deepEqual(unattended.secondStat, { reflexFrameToPostMs: 'p50', firstClickMs: 'p50' });
  assert.ok(unattended.counts.includes('pauseProceededUnattended'));
  assert.ok(unattended.hardMetrics.includes('pauseProceededUnattended'));
});

test('unattended gates: takeover metrics are not required, the rest pass', () => {
  const v = verdict(evaluate({ metrics: goodUnattended(), gates: unattended }));
  assert.equal(v.pass, true, JSON.stringify(v.failing));
  assert.ok(!v.rows.some((r) => /takeover/i.test(r.number)));
});

test('unattended gates: a missing metric fails, pauseProceededUnattended is never waivable', () => {
  const m = goodUnattended(); delete m.axCheckMs;
  assert.equal(verdict(evaluate({ metrics: m, gates: unattended })).pass, false);
  const waivers = Object.fromEntries(unattended.gates.map((g) => [g.id, { owner: 'o', reason: 'r' }]));
  for (const bad of [{ pauseProceededUnattended: 1 }, { postsAfterKill: 1 }]) {
    assert.equal(verdict(evaluate({ metrics: { ...goodUnattended(), ...bad }, gates: unattended, waivers })).pass, false, JSON.stringify(bad));
  }
  const gone = goodUnattended(); delete gone.pauseProceededUnattended;
  assert.equal(verdict(evaluate({ metrics: gone, gates: unattended, waivers })).pass, false);
});

test('unattended gates: lower speed bars than attended, same safety', () => {
  assert.equal(verdict(evaluate({ metrics: { ...goodUnattended(), captureToFrameMs: 75, hitRate: 0.86 }, gates: unattended })).pass, true);
  assert.equal(verdict(evaluate({ metrics: { ...goodUnattended(), captureToFrameMs: 75 }, gates })).pass, false);
  assert.equal(verdict(evaluate({ metrics: { ...goodUnattended(), captureToFrameMs: 81 }, gates: unattended })).pass, false);
});

test('release.yml runs the unattended gates on linux x64 and arm64 in the desktop image', () => {
  const y = readFileSync(join(HERE, '..', '..', '.github', 'workflows', 'release.yml'), 'utf8');
  assert.match(y, /linux-unattended:/);
  assert.match(y, /ubuntu-24\.04-arm/);
  assert.match(y, /ubuntu-24\.04\b/);
  assert.match(y, /run-in-desktop\.sh/);
  assert.match(y, /gates\.unattended\.json/);
  assert.match(y, /needs:\s*\[[^\]]*linux-unattended/);
});

test('every hard metric of the unattended gates is produced by a release-linux suite', async () => {
  const { SUITES, preflight, Unmeasured } = await import('../bench.mjs');
  const linuxSuites = Object.keys(SUITES).filter((s) => { try { preflight({ candidate: 'release-linux', suite: s }, {}, 'linux'); return true; } catch (e) { return !(e instanceof Unmeasured) || !/no takeover suite|stopkill suite is for/.test(e.message); } });
  const produced = new Set(linuxSuites.flatMap((s) => SUITES[s]));
  for (const m of unattended.hardMetrics) assert.ok(produced.has(m), `${m} has no release-linux suite`);
});
