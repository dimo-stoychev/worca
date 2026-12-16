#!/usr/bin/env node
// tools/computer-use/sandbox-bench.mjs — not shipped (outside package.json "files"); run by hand for the PR.
// Drives unattendedRuntimeTarget against the real Docker backend and prints JSON:
//   { sandboxReadyMs: { cold, warm: [..], warmP50 }, disposeMs: [..], gate: { sandboxReadyMsP50: 20000, pass } }
// Gate: sandboxReadyMs p50 <= 20 s on Docker with a warm image. The desktop image should carry the scripted
// (test-hooks) runtime build: set WORCA_DOCKER_CU_IMAGE to it. Usage: node tools/computer-use/sandbox-bench.mjs [--runs N]
import { pathToFileURL } from 'node:url';

export const GATE_P50_MS = 20_000;

export const p50 = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

const usage = 'usage: node tools/computer-use/sandbox-bench.mjs [--runs N]  (needs a running Docker; set WORCA_DOCKER_CU_IMAGE to the test-hooks desktop image)';

async function one(runId, target) {
  const t0 = Date.now();
  const t = await target({ runId, projectKey: 'bench', executionId: `bench-${runId}`, sandbox: 'docker', maxMinutes: 5, provider: 'gemini-live', log: () => {} });
  const ready = Date.now() - t0;
  const t1 = Date.now();
  await t.dispose('bench');
  return { ready, dispose: Date.now() - t1 };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const i = argv.indexOf('--runs');
  const runs = i >= 0 ? Number(argv[i + 1]) : 5;
  if (argv.includes('--help') || !Number.isInteger(runs) || runs < 1) { console.log(usage); return 0; }
  const { getExecBackend } = await import('../../src/core/exec-env/registry.mjs');
  if (!getExecBackend('docker')?.configured?.(env)) { console.log(`skipped: Docker is not available. ${usage}`); return 0; }
  const { unattendedRuntimeTarget } = await import('../../src/core/computer-use/sandbox/target.mjs');
  const target = (ctx) => unattendedRuntimeTarget(ctx, { env });
  const cold = await one('cold', target);   // first start may build the image
  const warm = [];
  const dispose = [cold.dispose];
  for (let n = 0; n < runs; n++) { const r = await one(`warm-${n}`, target); warm.push(r.ready); dispose.push(r.dispose); }
  const warmP50 = p50(warm);
  console.log(JSON.stringify({ sandboxReadyMs: { cold: cold.ready, warm, warmP50 }, disposeMs: dispose,
    gate: { sandboxReadyMsP50: GATE_P50_MS, pass: warmP50 !== null && warmP50 <= GATE_P50_MS } }, null, 2));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().then((c) => process.exit(c), (e) => { console.error(String(e?.message || e)); process.exit(1); });
