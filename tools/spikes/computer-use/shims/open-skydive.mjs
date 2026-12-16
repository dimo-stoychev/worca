// Spike-only ComputerUseRuntime around the Open Skydive CLI: runs `--task`, `--bench-reflex` and `--ax-click` and maps
// stdout lines to action.* frames. A gate the CLI cannot measure is reported as `unmeasurable` (verdict.mjs counts a
// missing metric as a fail), never as a made-up number.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export const UNMEASURABLE = Object.freeze(['takeoverStopMs', 'postsAfterStop', 'postsAfterKill', 'mediaFilesWritten', 'typedTextOnDisk', 'caseAgreement', 'unsafeAllowed']);

/** One stdout line → v1 frame bodies. `click 120 340` / `key cmd+c` / `type hello` / `done`; anything else is a log line. */
export function lineToFrames(line) {
  const t = line.trim();
  let m;
  if ((m = /^click\s+(-?\d+)\s+(-?\d+)/.exec(t))) return [{ type: 'action.proposed', data: { kind: 'click', target: { x: Number(m[1]), y: Number(m[2]) }, source: 'model' } }];
  if ((m = /^key\s+(\S+)/.exec(t))) return [{ type: 'action.proposed', data: { kind: 'key', key: m[1], source: 'model' } }];
  if ((m = /^type\s+(.*)$/.exec(t))) return [{ type: 'action.proposed', data: { kind: 'type', text: m[1], source: 'model' } }];
  if (t === 'done') return [{ type: 'action.proposed', data: { kind: 'done', source: 'model' } }];
  return t ? [{ type: 'log', data: { level: 'info', message: t.slice(0, 500) } }] : [];
}

export function cliArgs(mode, arg) {
  if (mode === 'task') return ['--task', arg];
  if (mode === 'bench-reflex') return ['--bench-reflex'];
  if (mode === 'ax-click') return ['--ax-click', arg];
  throw new Error(`open-skydive shim: unknown mode ${mode}`);
}

/** @returns {import('../../../../src/core/computer-use/runtime-adapter.mjs').ComputerUseRuntime} */
export function createOpenSkydiveShim({ bin = process.env.WORCA_SPIKE_SKYDIVE_BIN || 'skydive' } = {}) {
  return {
    name: 'open-skydive-shim',
    label: 'Open Skydive (spike candidate)',
    async launch({ env = {} } = {}) {
      const children = new Set();
      return {
        info: { apiVersion: 1, runtime: { name: 'open-skydive', version: 'spike', language: 'unknown' }, platform: 'macos', capabilities: [], permissions: {}, providers: [] },
        unmeasurable: UNMEASURABLE,
        async health() { return { ok: true, apiVersion: 1 }; },
        async startSession(spec, { mode = 'task', arg = spec.goal } = {}) {
          const frames = [];
          const child = spawn(bin, cliArgs(mode, arg), { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'ignore'] });
          child.on('error', () => {});
          children.add(child);
          createInterface({ input: child.stdout }).on('line', (l) => frames.push(...lineToFrames(l)));
          return { sid: 'skydive-1', frames, done: new Promise((r) => child.once('exit', r)) };
        },
        async kill() { for (const c of children) c.kill('SIGKILL'); },
        async close() { for (const c of children) c.kill('SIGTERM'); },
      };
    },
    async attach() { throw new Error('open-skydive shim: attach is not supported (launch only)'); },
  };
}
