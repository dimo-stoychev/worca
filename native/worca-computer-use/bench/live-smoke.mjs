#!/usr/bin/env node
// Live smoke test for both realtime providers. Reference Mac, capped keys only.
// Usage: GEMINI_API_KEY=... OPENAI_API_KEY=... node bench/live-smoke.mjs [gemini-live|openai-realtime]
// It runs the sidecar binary once per provider on a fixed one-step goal and checks
// that a tool call came back. Keys are read from the environment and never printed.
import { spawnSync } from 'node:child_process';

const BIN = process.env.WORCA_CU_BIN || 'target/release/worca-cu';
const PROVIDERS = {
  'gemini-live': 'GEMINI_API_KEY',
  'openai-realtime': 'OPENAI_API_KEY',
};
const only = process.argv[2];
let failed = 0;

for (const [id, envKey] of Object.entries(PROVIDERS)) {
  if (only && only !== id) continue;
  if (!process.env[envKey]) {
    console.error(`${id}: skipped (${envKey} not set)`);
    continue;
  }
  const r = spawnSync(BIN, ['--live-smoke', id], {
    env: { ...process.env, WORCA_CU_PROVIDER_TOKEN: process.env[envKey] },
    encoding: 'utf8',
    timeout: 120_000,
  });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  if (out.includes(process.env[envKey])) {
    console.error(`${id}: FAIL (token appeared in output)`);
    failed++;
  } else if (r.status !== 0) {
    console.error(`${id}: FAIL (exit ${r.status})`);
    failed++;
  } else {
    console.log(`${id}: ok`);
  }
}
process.exit(failed ? 1 : 0);
