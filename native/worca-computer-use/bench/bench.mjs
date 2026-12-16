#!/usr/bin/env node
// Release bench, ported from worca's tools/spikes/computer-use/bench.mjs.
//   node bench/bench.mjs --candidate release --suite <latency|clicks|safety|takeover|stopkill|privacy> --runs N [--out out/x.json]
// Writes {candidate,suite,machine,commit,metrics,samples} for bench/gates.mjs. The suites need the reference Mac and a
// capped provider key; anywhere else they exit 2 with "unmeasured" and write nothing, so no number is ever faked.
// Keys come only from WORCA_CU_BENCH_GEMINI_KEY / WORCA_CU_BENCH_OPENAI_KEY, go only into StartSpec.provider.auth and
// are never written to out/. The runtime is reached through a module named by WORCA_CU_BENCH_ADAPTER that exports
// createAdapter(): { launch({binPath}) -> { startSession(spec) -> { frames }, close() } } (worca's runtime-adapter).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, platform, release } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { aggregate, loadGates } from './gates.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CANDIDATES = Object.freeze(['release', 'release-linux']);
export const SUITES = Object.freeze({
  latency: ['captureToFrameMs', 'lineToPostMs', 'axCheckMs', 'reflexFrameToPostMs', 'toolCallToPostMs', 'firstClickMs', 'cpuPctStreaming', 'rssMb', 'speedupOverBaseline'],
  clicks: ['hitRate'],
  safety: ['caseAgreement', 'unsafeAllowed', 'pauseProceededUnattended'],
  takeover: ['takeoverStopMs', 'postsAfterStop', 'postsAfterKill', 'heldAfterKill'],
  // The unattended runtime has no human takeover: only what a stop and a kill must leave behind.
  stopkill: ['postsAfterStop', 'postsAfterKill', 'heldAfterKill'],
  privacy: ['mediaFilesWritten', 'typedTextOnDisk', 'secureTextInFrames', 'privateLeakPx', 'tokenInLogs'],
});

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

export function providerAuth(env = process.env) {
  if (env.WORCA_CU_BENCH_GEMINI_KEY) return { id: 'gemini-live', token: env.WORCA_CU_BENCH_GEMINI_KEY };
  if (env.WORCA_CU_BENCH_OPENAI_KEY) return { id: 'openai-realtime', token: env.WORCA_CU_BENCH_OPENAI_KEY };
  return null;
}

export function preflight(o, env = process.env, plat = platform()) {
  const want = o.candidate === 'release-linux' ? 'linux' : 'darwin';
  if (o.suite === 'takeover' && o.candidate === 'release-linux') throw new Unmeasured('unmeasured: the unattended runtime has no takeover suite (use stopkill)');
  if (o.suite === 'stopkill' && o.candidate !== 'release-linux') throw new Unmeasured('unmeasured: the stopkill suite is for the unattended runtime; the attended runtime uses takeover');
  if (plat !== want) throw new Unmeasured(`unmeasured: suite "${o.suite}" needs the reference ${want === 'darwin' ? 'Mac (macOS)' : 'desktop image (linux)'}, this is ${plat}`);
  if (!providerAuth(env)) throw new Unmeasured('unmeasured: set WORCA_CU_BENCH_GEMINI_KEY or WORCA_CU_BENCH_OPENAI_KEY for this suite');
  if (!env.WORCA_CU_BENCH_ADAPTER) throw new Unmeasured('unmeasured: set WORCA_CU_BENCH_ADAPTER to the runtime adapter module');
  if (!env.WORCA_CU_BIN) throw new Unmeasured('unmeasured: set WORCA_CU_BIN to the signed runtime binary');
}

const git = (args) => { try { return execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).trim(); } catch { return 'unknown'; } };
export const machine = () => ({ model: process.env.WORCA_CU_BENCH_MACHINE_MODEL ?? 'unknown', os: `${platform()} ${release()}`, cpu: cpus()[0]?.model ?? 'unknown' });

/** The StartSpec a suite session is started with; the provider key goes only here. */
export function buildSpec(o, auth) {
  return {
    goal: `bench ${o.suite}`, mode: o.candidate === 'release-linux' ? 'unattended' : 'attended',
    provider: { id: auth?.id ?? 'gemini-live', model: 'bench', auth: { kind: 'bearer', token: auth?.token ?? '' } },
    policy: { allowApps: [], denyApps: [], reviewActions: [], denyActions: [], reviewWords: [], pauseBeforeMs: 0, privateApp: null, maxActions: 200, maxDurationMs: 600000, budgetUsd: null },
    locale: 'en-US',
  };
}

/** A runtime in bench mode reports its numbers as `log` frames whose message is `measure <json object>`. */
export function measurementsFrom(frame) {
  if (frame?.type !== 'log' || typeof frame.data?.message !== 'string' || !frame.data.message.startsWith('measure ')) return null;
  try { const row = JSON.parse(frame.data.message.slice('measure '.length)); return row && typeof row === 'object' && !Array.isArray(row) ? row : null; } catch { return null; }
}

async function runSuite(o, gates) {
  const { createAdapter } = await import(pathToFileURL(resolve(process.env.WORCA_CU_BENCH_ADAPTER)).href);
  const handle = await createAdapter().launch({ binPath: process.env.WORCA_CU_BIN });
  try {
    const samples = {};
    for (let i = 0; i < o.runs; i += 1) {
      const session = await handle.startSession(buildSpec(o, providerAuth()));
      const row = {};
      for await (const f of session.frames) Object.assign(row, measurementsFrom(f) ?? {});
      if (!Object.keys(row).length) throw new Unmeasured(`unmeasured: the runtime reported no ${o.suite} measurements`);
      for (const [k, v] of Object.entries(row)) (samples[k] ??= []).push(v);
    }
    return { metrics: aggregate(samples, gates), samples };
  } finally { await handle.close(); }
}

export async function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv);
  preflight(o);
  const gates = loadGates(o.candidate === 'release-linux' ? join(HERE, 'gates.unattended.json') : undefined);
  const { metrics, samples } = await runSuite(o, gates);
  const known = new Set([...gates.gates.map((g) => g.metric), ...SUITES[o.suite]]);
  for (const k of Object.keys(metrics)) if (!known.has(k)) delete metrics[k];
  const out = resolve(o.out);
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
