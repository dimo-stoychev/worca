#!/usr/bin/env node
// Spike bench. node tools/spikes/computer-use/bench.mjs --candidate <prototype|prototype+freefall|freefall|open-skydive>
//   --suite <latency|clicks|safety|takeover|privacy> --runs N --out out/<candidate>-<suite>.json
// Writes {candidate,suite,machine:{model,os,cpu},commit,metrics,samples}. Every candidate is reached through the
// src/core/computer-use/runtime-adapter.mjs boundary. The suites need the reference Mac (and live keys for the
// provider-backed ones); anywhere else they exit 2 with "unmeasured" and write nothing — no numbers are ever faked.
// API keys come only from WORCA_SPIKE_GEMINI_KEY / WORCA_SPIKE_OPENAI_KEY, go only into StartSpec.provider.auth and
// are never written to out/.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CANDIDATES, GATES } from './verdict.mjs';
import { createWireRuntime } from '../../../src/core/computer-use/runtime-adapter.mjs';
import { createFreefallShim } from './shims/freefall.mjs';
import { createOpenSkydiveShim } from './shims/open-skydive.mjs';
import { summarize } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const SUITES = Object.freeze({
  latency: ['captureToFrameMs', 'lineToPostMs', 'axCheckMs', 'reflexFrameToPostMs', 'toolCallToPostMs', 'firstClickMs', 'cpuPctStreaming', 'rssMb', 'speedupOverBaseline'],
  clicks: ['hitRate'],
  safety: ['caseAgreement', 'unsafeAllowed'],
  takeover: ['takeoverStopMs', 'postsAfterStop', 'postsAfterKill'],
  privacy: ['mediaFilesWritten', 'typedTextOnDisk'],
});
// every suite starts a session, and a StartSpec needs a non-empty provider token, so every suite needs a key
export const NEEDS_KEY = new Set(['latency', 'clicks', 'safety', 'takeover', 'privacy']);

export class Unmeasured extends Error {}

export function parseArgs(argv) {
  const o = { runs: 1 };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i]?.replace(/^--/, '');
    if (!['candidate', 'suite', 'runs', 'out'].includes(k)) throw new Error(`unknown argument ${argv[i]}`);
    o[k] = k === 'runs' ? Number(argv[i + 1]) : argv[i + 1];
  }
  if (!CANDIDATES.includes(o.candidate)) throw new Error(`--candidate must be one of ${CANDIDATES.join('|')}`);
  if (!SUITES[o.suite]) throw new Error(`--suite must be one of ${Object.keys(SUITES).join('|')}`);
  if (!Number.isInteger(o.runs) || o.runs < 1) throw new Error('--runs must be a positive integer');
  o.out ??= `out/${o.candidate}-${o.suite}.json`;
  return o;
}

/** The adapter a candidate is reached through; the prototype binary comes from WORCA_SPIKE_PROTO_BIN (cargo build output). */
export function adapterFor(candidate) {
  if (candidate === 'freefall') return createFreefallShim();
  if (candidate === 'open-skydive') return createOpenSkydiveShim();
  return createWireRuntime({ name: candidate === 'prototype' ? 'proto' : 'proto-freefall', label: candidate });
}

export function providerAuth(env = process.env) {
  if (env.WORCA_SPIKE_GEMINI_KEY) return { id: 'gemini-live', token: env.WORCA_SPIKE_GEMINI_KEY };
  if (env.WORCA_SPIKE_OPENAI_KEY) return { id: 'openai-realtime', token: env.WORCA_SPIKE_OPENAI_KEY };
  return null;
}

export function preflight(o, env = process.env, plat = platform()) {
  if (plat !== 'darwin') throw new Unmeasured(`unmeasured: suite "${o.suite}" needs the reference Mac (macOS), this is ${plat}`);
  if (NEEDS_KEY.has(o.suite) && !providerAuth(env)) throw new Unmeasured('unmeasured: set WORCA_SPIKE_GEMINI_KEY or WORCA_SPIKE_OPENAI_KEY for this suite');
  if (o.candidate.startsWith('prototype') && !env.WORCA_SPIKE_PROTO_BIN) throw new Unmeasured('unmeasured: set WORCA_SPIKE_PROTO_BIN to the built proto binary (cargo build --release in proto/)');
}

const git = (args) => { try { return execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).trim(); } catch { return 'unknown'; } };
export const machine = () => ({ model: process.env.WORCA_SPIKE_MACHINE_MODEL ?? 'unknown', os: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? 'unknown' });

const SECOND_STAT = { reflexFrameToPostMs: 'p50', firstClickMs: 'p50', takeoverStopMs: 'p99' };
const COUNTS = new Set(['unsafeAllowed', 'postsAfterStop', 'postsAfterKill', 'mediaFilesWritten', 'disallowedLicenses']);
const POOLED = { hitRate: ['hits', 'clicks'], caseAgreement: ['agreed', 'cases'] };

/**
 * One number per metric, by the statistic its gate is decided on: p50/p99 where the gate names one (else p95) for
 * timings, the sum for counts that must be 0, "any run true" for flags that must stay false (all runs for flags that
 * must be true), and the pooled ratio (sum of hits over sum of tries) for rates, so one bad run can never hide.
 */
export function aggregate(samples) {
  const out = {};
  const isCount = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  for (const [k, v] of Object.entries(samples)) {
    if (!Array.isArray(v) || !v.length) continue;
    const nums = v.filter((x) => typeof x === 'number' && Number.isFinite(x));
    if (COUNTS.has(k)) { if (v.every(isCount)) out[k] = v.reduce((a, b) => a + b, 0); }
    else if (v.every((x) => typeof x === 'boolean')) {
      const wantTrue = GATES.some((g) => g.metric === k && g.threshold === true);
      out[k] = wantTrue ? v.every(Boolean) : v.some(Boolean);
    } else if (nums.length === v.length) out[k] = summarize(nums)[SECOND_STAT[k] ?? 'p95'];
  }
  for (const [k, [num, den]] of Object.entries(POOLED)) {
    const n = samples[num]; const d = samples[den];
    if (Array.isArray(n) && Array.isArray(d) && n.length > 0 && n.length === d.length && n.every(isCount) && d.every(isCount) && n.every((x, i) => x <= d[i])) {
      const dSum = d.reduce((a, b) => a + b, 0);
      if (dSum > 0) out[k] = n.reduce((a, b) => a + b, 0) / dSum; else delete out[k];
    } else if (n === undefined && d === undefined && Array.isArray(samples[k]) && samples[k].length && samples[k].every((x) => isCount(x) && x <= 1)) {
      out[k] = samples[k].reduce((a, b) => a + b, 0) / samples[k].length;
    } else delete out[k];
  }
  for (const k of [...Object.values(POOLED).flat()]) if (!GATES.some((g) => g.metric === k)) delete out[k];
  return out;
}

/** The StartSpec a suite session is started with; the provider key goes only here. */
export function buildSpec(o, auth) {
  return {
    goal: `spike ${o.suite}`, mode: 'attended',
    provider: { id: auth?.id ?? 'gemini-live', model: 'spike', auth: { kind: 'bearer', token: auth?.token ?? '' } },
    policy: { allowApps: [], denyApps: [], reviewActions: [], denyActions: [], reviewWords: [], pauseBeforeMs: 0, privateApp: null, maxActions: 200, maxDurationMs: 600000, budgetUsd: null },
    locale: 'en-US',
  };
}

/**
 * Measurement contract: a runtime in bench mode reports its numbers for one session as `log` frames whose message is
 * `measure <json object>` (merged in order). Everything else on the stream is ignored here.
 */
export function measurementsFrom(frame) {
  if (frame?.type !== 'log' || typeof frame.data?.message !== 'string' || !frame.data.message.startsWith('measure ')) return null;
  try { const row = JSON.parse(frame.data.message.slice('measure '.length)); return row && typeof row === 'object' && !Array.isArray(row) ? row : null; } catch { return null; }
}

/** Runs one suite through the adapter: one session per run, started with a StartSpec, its frame stream read to the end. */
async function runSuite(o, adapter) {
  const handle = await adapter.launch({ binPath: process.env.WORCA_SPIKE_PROTO_BIN });
  try {
    const samples = {};
    for (let i = 0; i < o.runs; i += 1) {
      const session = await handle.startSession(buildSpec(o, providerAuth()));
      const row = {};
      for await (const f of session.frames) Object.assign(row, measurementsFrom(f) ?? {});
      if (!Object.keys(row).length) throw new Unmeasured(`unmeasured: candidate "${o.candidate}" reported no ${o.suite} measurements`);
      for (const [k, v] of Object.entries(row)) (samples[k] ??= []).push(v);
    }
    return { metrics: aggregate(samples), samples };
  } finally { await handle.close(); }
}

export async function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv);
  preflight(o);
  const { metrics, samples } = await runSuite(o, adapterFor(o.candidate));
  const known = new Set(GATES.map((g) => g.metric));
  for (const k of Object.keys(metrics)) if (!known.has(k) && !SUITES[o.suite].includes(k)) delete metrics[k];
  const out = resolve(HERE, o.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify({ candidate: o.candidate, suite: o.suite, machine: machine(), commit: git(['rev-parse', 'HEAD']), metrics, samples }, null, 2)}\n`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((p) => console.log(`wrote ${p}`), (e) => {
    console.error(e instanceof Unmeasured ? e.message : `bench failed: ${e.message}`);
    process.exit(e instanceof Unmeasured ? 2 : 1);
  });
}
