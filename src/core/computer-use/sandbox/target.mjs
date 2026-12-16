// src/core/computer-use/sandbox/target.mjs
// The unattended computer-use target: one disposable Docker or E2B desktop sandbox per session, with the Linux
// runtime inside it reached through a port forward. This is the hook the control plane calls in preflight step 8
// (controller.mjs defaultResolveTarget). No host credential is ever sent in: the session's secret travels on the
// runtime's stdin (the hello line) only, never on an argv, in an env or in a log line.
import { readFileSync } from 'node:fs';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { getExecBackend } from '../../exec-env/registry.mjs';
import { acquireSandboxSlot } from '../../exec-env/slots.mjs';
import { PortForward } from '../../exec-env/port-forward.mjs';
import { HELPER_USER } from '../../exec-env/backends/docker.mjs';
import { e2bConnection } from '../../exec-env/e2b-config.mjs';
import { SANDBOX_TIMEOUT_MS, HEARTBEAT_MS, instanceTag } from '../../exec-env/policy.mjs';
import { execEnvLimit } from '../../settings.mjs';
import { worcaHome } from '../../projects.mjs';
import { createRedactor } from '../../redact.mjs';
import { desktopEnvironment, desktopImageName } from './desktop-image.mjs';
import { CU_SANDBOX_MESSAGES } from './messages.mjs';

export const CU_SANDBOX_CODES = Object.freeze(['unattendedMissing', 'sandboxImage', 'sandboxStart', 'sandboxDesktop', 'sandboxRuntime', 'sandboxPlatform']);
export const CU_PROVIDER_HOSTS = Object.freeze({
  'gemini-live': Object.freeze(['generativelanguage.googleapis.com']),
  'openai-realtime': Object.freeze(['api.openai.com']),
});

const ERROR_CLASS = { unattendedMissing: 'config', sandboxImage: 'config', sandboxStart: 'transient', sandboxDesktop: 'transient', sandboxRuntime: 'transient', sandboxPlatform: 'policy' };
const DESKTOP_CMD = 'worca-cu desktop start --display :99 --size 1280x800 --browser chromium --json';
const RUNTIME_CMD = 'worca-cu serve --stdio-hello';
const FORWARD_PATH = '/run/worca/cu-forward.mjs';   // inside the sandbox; a box's pathPrefix is '' everywhere but the loopback fakes
const DESKTOP_TIMEOUT_MS = 45_000;
const RUNTIME_TIMEOUT_MS = 15_000;
const E2B_HELPER = 'worca';
const FORWARD_SCRIPT = new URL('../../exec-env/sandbox-forward.mjs', import.meta.url);

export class CuSandboxError extends Error {
  /** @param {string} code one of CU_SANDBOX_CODES @param {object} [details] what the message names @param {string} [errorClass] */
  constructor(code, details = {}, errorClass = ERROR_CLASS[code]) {
    super(CU_SANDBOX_MESSAGES[code](details));
    this.name = 'CuSandboxError'; this.code = code; this.errorClass = errorClass;
  }
}

/** First match wins: the card's own pick, the run's own sandbox, Docker, E2B, none. `configured`: `{docker, e2b}` booleans. */
export function selectSandboxBackend({ sandbox = null, runExecEnvKind = null, configured = {} } = {}) {
  if (sandbox) {
    if (!configured[sandbox]) throw new CuSandboxError('unattendedMissing', { backend: sandbox });
    return sandbox;
  }
  if (runExecEnvKind === 'docker' || runExecEnvKind === 'e2b') return runExecEnvKind;
  if (configured.docker) return 'docker';
  if (configured.e2b) return 'e2b';
  return null;
}

const abortError = (signal) => {
  if (signal?.reason instanceof Error) return signal.reason;
  const e = new Error('aborted'); e.name = 'AbortError'; return e;
};

/** Does the E2B server list `name` as a template? true/false, or null when it cannot be told (no catalog to read). */
async function e2bHasTemplate(client, name, { mock, env }) {
  const base = String(name).split(':')[0];
  const match = (t) => (t.aliases || []).includes(base) || (t.names || []).some((n) => n === base || n.endsWith(`/${base}`)) || t.name === base;
  try {
    if (typeof client.listTemplates === 'function') return (await client.listTemplates()).some(match);
    const { loadE2b } = await import('../../exec-env/e2b-sdk.mjs');
    const sdk = await loadE2b({ mock });
    if (typeof sdk.ApiClient !== 'function') return null;
    const conn = e2bConnection(env);
    const api = new sdk.ApiClient(new sdk.ConnectionConfig({ ...conn.opts, requestTimeoutMs: 30_000 }));
    const res = await api.api.GET('/templates');
    return Array.isArray(res?.data) ? res.data.some(match) : null;
  } catch { return null; }
}

const realDeps = () => ({
  getExecBackend, acquireSandboxSlot, randomBytes: nodeRandomBytes, now: Date.now,
  forwardScript: () => readFileSync(FORWARD_SCRIPT), runtimeCmd: RUNTIME_CMD, desktopCmd: DESKTOP_CMD,
});

/** Parses the one `{t:'desktop-ready', ...}` line a foreground `worca-cu desktop start --json` printed. */
function desktopReady(stdout) {
  for (const line of String(stdout || '').split('\n')) {
    let f; try { f = JSON.parse(line); } catch { continue; }
    if (f?.t === 'desktop-ready' && typeof f.a11yBus === 'string' && f.a11yBus) return f;
  }
  return null;
}

/**
 * @param {object} runCtx { runId, projectKey, executionId, sandbox, runExecEnvKind, projectExecConfig, provider, maxMinutes, signal, mock, log, onPhase }
 * @param {object} [deps] test seam: getExecBackend, acquireSandboxSlot, randomBytes, now, forwardScript, runtimeCmd, desktopCmd
 *   (and listTemplates, platform, env, desktopTimeoutMs, runtimeTimeoutMs, setInterval for the tests)
 * @returns {Promise<{kind: 'attach', baseUrl: string, secret: string, dispose: (reason?: string) => Promise<void>, sandbox: object}|null>}
 */
export async function unattendedRuntimeTarget(runCtx, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const env = d.env ?? process.env;
  const { signal = null, mock = false } = runCtx;
  const log = typeof runCtx.log === 'function' ? runCtx.log : () => {};
  const onPhase = typeof runCtx.onPhase === 'function' ? runCtx.onPhase : () => {};
  const guard = () => { if (signal?.aborted) throw abortError(signal); };
  const abortable = (p) => {
    if (!signal) return p;
    return new Promise((res, rej) => {
      const on = () => rej(abortError(signal));
      if (signal.aborted) return on();
      signal.addEventListener('abort', on, { once: true });
      p.then(res, rej).finally(() => signal.removeEventListener('abort', on));
    });
  };

  const configured = Object.fromEntries(['docker', 'e2b'].map((k) => [k, mock || !!d.getExecBackend(k)?.configured?.(env)]));
  const kind = selectSandboxBackend({ sandbox: runCtx.sandbox ?? null, runExecEnvKind: runCtx.runExecEnvKind ?? null, configured });
  if (!kind) return null;
  if ((d.platform ?? process.platform) === 'win32') throw new CuSandboxError('sandboxPlatform');
  guard();

  const backend = d.getExecBackend(kind);
  const client = await abortable(backend.open({ mock }));
  const environment = desktopEnvironment(kind, env);
  if (kind === 'e2b') {
    const has = d.listTemplates ? (await d.listTemplates(client)).some((t) => t === environment.name || t?.name === environment.name)
      : await e2bHasTemplate(client, environment.name, { mock, env });
    if (has === false) throw new CuSandboxError('sandboxImage', { name: environment.name });
  }

  const release = await d.acquireSandboxSlot({
    pool: kind, cap: execEnvLimit(backend, 'maxConcurrent'), signal,
    countRunning: client.countRunning ? () => client.countRunning() : null,
    onWait: ({ inUse, cap }) => {
      onPhase('sandbox-wait');
      log(`Computer use: waiting for a free ${backend.label} slot (${inUse} running, cap ${cap}).`);
    },
  });
  onPhase(null);

  // From here on the sandbox exists or is being made: every failure disposes what was made.
  const state = { box: null, creating: null, hb: null, fw: null, runtime: null, disposed: null };
  const step = async (what, fn) => { try { await fn(); } catch (err) { log(`Computer use sandbox: ${what} failed: ${String(err?.message || err).split('\n')[0]}`); } };
  const dispose = (reason = 'session ended') => (state.disposed ||= (async () => {
    if (state.hb) { clearInterval(state.hb); state.hb = null; }
    await step('stopping the forward', async () => { await state.fw?.stop(); });
    await step('stopping the runtime', async () => { await state.runtime?.kill(); });
    await step('removing the sandbox', async () => { if (state.box) await client.remove(state.box.id); });
    if (!state.box && state.creating) {
      // The run stopped while `create` was still running (it takes no signal): the box that appears later is removed
      // before its slot is freed, without making the stop wait for it.
      state.creating.then((late) => (late ? client.remove(late.id) : null))
        .catch((err) => log(`Computer use sandbox: removing a late sandbox failed: ${String(err?.message || err).split('\n')[0]}`))
        .finally(() => { try { release(); } catch { /* slot already free */ } });
    } else {
      await step('releasing the slot', async () => { release(); });
    }
    if (state.box) log(`Computer use sandbox ${state.box.id} removed (${reason}).`);
  })());

  try {
    const network = backend.network?.({ config: runCtx.projectExecConfig?.(kind) ?? {}, env }) ?? null;
    let net = network;
    if (network?.allowOut) {
      const hosts = [...(CU_PROVIDER_HOSTS[runCtx.provider] || []), ...(CU_PROVIDER_HOSTS[runCtx.judgeProvider] || [])];
      net = { ...network, allowOut: [...new Set([...network.allowOut, ...hosts])] };
    }
    const tags = { worca: '1', worcaInstance: instanceTag(worcaHome()), worcaRunId: runCtx.runId, worcaProject: runCtx.projectKey,
      worcaCu: '1', worcaCuExec: runCtx.executionId };

    guard();
    onPhase('sandbox-start');
    let box;
    try {
      state.creating = Promise.resolve(client.create({ environment: environment.name, tags, timeoutMs: SANDBOX_TIMEOUT_MS, network: net, onLog: log, onPhase }));
      state.creating.catch(() => {});
      box = await abortable(state.creating);
      state.creating = null;
    } catch (err) {
      if (signal?.aborted) throw err;
      state.creating = null; // create itself failed: there is no late box to remove
      throw new CuSandboxError('sandboxStart', { why: err?.message || String(err) }, err?.errorClass === 'config' ? 'config' : undefined);
    } finally { onPhase(null); }
    state.box = box;
    log(`Computer use sandbox: ${backend.label} ${box.id}, image ${environment.name}, network ${net?.allowOut ? net.allowOut.join(', ') : 'open'}.`);

    // The provider ends the sandbox on its own timeout; a heartbeat keeps it alive while the session lives, never
    // past the hard backstop of the card's own time limit plus five minutes.
    const startedAt = d.now();
    const hardEnd = startedAt + ((Number(runCtx.maxMinutes) || 0) + 5) * 60_000;
    let lost = false;
    const markLost = () => { if (!lost) { lost = true; log('The computer-use sandbox was removed while the session ran.'); } };
    const extend = async () => {
      const ms = Math.max(1, Math.min(SANDBOX_TIMEOUT_MS, hardEnd - d.now()));
      try { await client.setTimeout(box.box ?? box, ms); } catch (err) { if (client.classifyError?.(err) === 'gone') markLost(); }
    };
    await extend();
    state.hb = (d.setInterval ?? setInterval)(() => { extend(); }, HEARTBEAT_MS);
    state.hb.unref?.();

    guard();
    const raw = box.box ?? box;
    let ready;
    try {
      const r = await abortable(client.run(raw, d.desktopCmd, { user: 'user', timeoutMs: d.desktopTimeoutMs ?? DESKTOP_TIMEOUT_MS }));
      ready = desktopReady(r?.stdout);
    } catch (err) {
      if (signal?.aborted) throw err;
      ready = null;
    }
    if (!ready) throw new CuSandboxError('sandboxDesktop');

    const forwardPath = `${box.pathPrefix || ''}${FORWARD_PATH}`;
    const helper = kind === 'docker' ? HELPER_USER : E2B_HELPER;
    await abortable(client.writeFile(raw, forwardPath, Buffer.from(d.forwardScript()), { user: helper }));

    const secret = d.randomBytes(32).toString('hex');
    const redact = createRedactor([secret]);
    let outBuf = ''; let onReady = null;
    const readyP = new Promise((res) => { onReady = res; });
    const onStdout = (chunk) => {
      outBuf += String(chunk);
      let i;
      while ((i = outBuf.indexOf('\n')) >= 0) {
        const line = outBuf.slice(0, i); outBuf = outBuf.slice(i + 1);
        let f; try { f = JSON.parse(line); } catch { continue; }
        if (f?.t === 'ready' && Number.isInteger(f.port)) onReady(f);
      }
    };
    const onStderr = (chunk) => { for (const l of String(chunk).split('\n')) if (l.trim()) log(`computer-use runtime: ${redact.text(l.trim()).slice(0, 300)}`, 'debug'); };
    const handle = state.runtime = await abortable(client.run(raw, d.runtimeCmd, {
      background: true, stdin: true, timeoutMs: 0, user: helper,
      env: { DISPLAY: ready.display || ':99', WORCA_CU_A11Y_BUS: ready.a11yBus, WORCA_CU_MODE: 'unattended' }, onStdout, onStderr,
    }));
    Promise.resolve().then(() => handle.wait()).catch(() => {});
    await handle.sendStdin(`${JSON.stringify({ apiVersions: [1], secret, bind: '127.0.0.1', port: 0 })}\n`);
    let timer;
    const up = await abortable(Promise.race([
      readyP,
      new Promise((res) => { timer = setTimeout(() => res(null), d.runtimeTimeoutMs ?? RUNTIME_TIMEOUT_MS); }),
    ])).finally(() => clearTimeout(timer));
    if (!up) throw new CuSandboxError('sandboxRuntime');

    guard();
    const fw = state.fw = new PortForward({ client, box: raw, scriptPath: forwardPath, targetPort: up.port, user: helper,
      log: (level, msg) => log(`computer-use forward: ${msg}`, level) });
    await abortable(fw.start());
    fw.onExit(() => markLost());

    return { kind: 'attach', baseUrl: `http://127.0.0.1:${fw.port}`, secret, dispose,
      sandbox: { backend: kind, id: box.id, image: environment.name } };
  } catch (err) {
    await dispose(signal?.aborted ? 'run stopped' : 'start failed');
    throw err;
  }
}

/**
 * Whether an unattended session could start now (Setup shows it). Never builds an image or a template.
 * @returns {Promise<{backend: 'docker'|'e2b'|null, image: string|null, ready: boolean, hint: string}>}
 */
export async function sandboxReadiness({ env = process.env, mock = false } = {}, deps = {}) {
  const get = deps.getExecBackend ?? getExecBackend;
  const kind = ['docker', 'e2b'].find((k) => mock || get(k)?.configured?.(env)) ?? null;
  if (!kind) return { backend: null, image: null, ready: false, hint: 'Start Docker, or set up E2B (docs/e2b.md).' };
  const image = kind === 'docker' ? desktopEnvironment('docker', env).name : desktopEnvironment('e2b', env).name;
  if (mock) return { backend: kind, image, ready: true, hint: 'Mock mode: the loopback sandbox needs no image.' };
  try {
    if (kind === 'docker') {
      const client = await get('docker').open({ mock, env });
      const present = typeof client.imageId === 'function' ? !!(await client.imageId(desktopImageName()))
        : (deps.imageExists ?? ((name) => spawnSync(env.WORCA_DOCKER_BIN || 'docker', ['image', 'inspect', '--format', '{{.Id}}', name], { encoding: 'utf8', env }).status === 0))(image);
      return { backend: kind, image, ready: present, hint: present ? 'The desktop image is built.' : 'The desktop image is built the first time a session needs it (a few minutes).' };
    }
    const client = await get('e2b').open({ mock, env });
    const has = deps.listTemplates ? (await deps.listTemplates(client)).some((t) => t === image || t?.name === image)
      : await e2bHasTemplate(client, image, { mock, env });
    const ready = has !== false;
    return { backend: kind, image, ready, hint: ready ? 'The desktop template is on the E2B server.' : 'Build it once with: npm run e2b:build-desktop' };
  } catch (err) {
    return { backend: kind, image, ready: false, hint: `The ${kind === 'docker' ? 'Docker' : 'E2B'} server did not answer: ${String(err?.message || err).split('\n')[0]}` };
  }
}
