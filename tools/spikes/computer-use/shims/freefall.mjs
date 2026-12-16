// Spike-only ComputerUseRuntime that runs `freefall serve` and translates its protocol to and from wire v1:
// session.create → StartSpec, commands → action.*, confirm.request → review.request, computer.input.nack → error(input).
// Reference baseline only (decision D0): Freefall is a library for us, never the runtime, so this can never be the verdict.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const KINDS = { click: 'click', move: 'move', drag: 'drag', scroll: 'scroll', type: 'type', key: 'key' };

/** Freefall → v1 frame body (no sid/seq/ts); null for messages with no v1 meaning. */
export function toV1(msg) {
  switch (msg?.type) {
    case 'commands': return (msg.commands ?? []).filter((c) => KINDS[c.kind]).map((c) => ({ type: 'action.proposed', data: { kind: KINDS[c.kind], ...c.args, source: 'model' } }));
    case 'confirm.request': return [{ type: 'review.request', data: { actionId: msg.id, reason: msg.reason ?? 'freefall asked to confirm' } }];
    case 'computer.input.nack': return [{ type: 'error', data: { kind: 'input', message: msg.reason ?? 'input refused', fatal: false } }];
    default: return [];
  }
}

/** v1 StartSpec → Freefall session.create. */
export function sessionCreate(spec) {
  return { type: 'session.create', goal: spec.goal, mode: spec.mode, provider: spec.provider.id, model: spec.provider.model };
}

/** @returns {import('../../../../src/core/computer-use/runtime-adapter.mjs').ComputerUseRuntime} */
export function createFreefallShim({ bin = process.env.WORCA_SPIKE_FREEFALL_BIN || 'freefall' } = {}) {
  return {
    name: 'freefall-shim',
    label: 'Freefall (spike baseline)',
    async launch({ env = {}, timeoutMs = 15000 } = {}) {
      const child = spawn(bin, ['serve'], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
      child.on('error', () => {});
      const frames = [];
      createInterface({ input: child.stdout }).on('line', (line) => {
        try { frames.push(...toV1(JSON.parse(line))); } catch { /* not JSON: ignore */ }
      });
      const exited = new Promise((r) => { child.once('exit', r); child.once('error', r); });
      return {
        info: { apiVersion: 1, runtime: { name: 'freefall', version: 'spike', language: 'python' }, platform: 'macos', capabilities: [], permissions: {}, providers: [] },
        frames, timeoutMs,
        async health() { return { ok: child.exitCode === null, apiVersion: 1 }; },
        async startSession(spec) { child.stdin.write(`${JSON.stringify(sessionCreate(spec))}\n`); return { sid: 'freefall-1', frames }; },
        async kill() { child.kill('SIGKILL'); await exited; },
        async close() { child.kill('SIGTERM'); await exited; },
      };
    },
    async attach() { throw new Error('freefall shim: attach is not supported (launch only)'); },
  };
}
