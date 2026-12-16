// test/computer-use-sandbox.test.mjs — the unattended computer-use target (src/core/computer-use/sandbox/target.mjs):
// Docker on the fake docker CLI, E2B on the loopback fake, the fake Linux runtime inside, real forward over real stdin.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unattendedRuntimeTarget, selectSandboxBackend, sandboxReadiness, CuSandboxError, CU_SANDBOX_CODES, CU_PROVIDER_HOSTS } from '../src/core/computer-use/sandbox/target.mjs';
import { CU_SANDBOX_MESSAGES } from '../src/core/computer-use/sandbox/messages.mjs';
import { createFakeDocker } from '../src/core/exec-env/backends/docker-fake.mjs';
import { _setDockerRunnerForTests } from '../src/core/exec-env/backends/docker.mjs';
import { createFakeE2b } from '../src/core/exec-env/e2b-fake.mjs';
import { _setE2bForTests } from '../src/core/exec-env/e2b-sdk.mjs';
import { getExecBackend } from '../src/core/exec-env/registry.mjs';
import { _resetSlotsForTests, slotWaiters } from '../src/core/exec-env/slots.mjs';
import { SANDBOX_TIMEOUT_MS, HEARTBEAT_MS } from '../src/core/exec-env/policy.mjs';
import { createWireRuntime } from '../src/core/computer-use/runtime-adapter.mjs';
import { useTempHome } from './helpers/temp-home.mjs';
import { tmpDir } from './helpers/tmp.mjs';

useTempHome(after, 'worca-cu-sandbox-home-');
const POSIX = { skip: process.platform === 'win32' ? 'the sandbox runs POSIX shell' : false };
const scratch = []; after(() => scratch.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p) => { const d = tmpDir(p); scratch.push(d); return d; };
const FAKE_RUNTIME = fileURLToPath(new URL('./helpers/fake-cu-runtime.mjs', import.meta.url));
const READY = JSON.stringify({ t: 'desktop-ready', display: ':99', a11yBus: 'unix:path=/run/worca-cu/a11y-bus' });
const dyld = process.env.DYLD_FALLBACK_LIBRARY_PATH ? `DYLD_FALLBACK_LIBRARY_PATH=${process.env.DYLD_FALLBACK_LIBRARY_PATH} ` : '';   // a SIP shell drops it from the fake sandbox's node
const deps0 = {
  runtimeCmd: `${process.env.DYLD_FALLBACK_LIBRARY_PATH ? `DYLD_FALLBACK_LIBRARY_PATH=${process.env.DYLD_FALLBACK_LIBRARY_PATH} ` : ''}WORCA_CU_FAKE_PLATFORM=linux ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_RUNTIME)} serve --stdio-hello`,
  desktopCmd: `printf '%s\\n' '${READY}'`,
};
const HOST_SECRETS = { GH_TOKEN: 'ghp_hostsecret0123456789abcdef', ANTHROPIC_API_KEY: 'sk-ant-hostsecret0123456789abc', E2B_API_KEY: 'e2b_hostsecret0123456789abcdef', WORCA_DOCKER_X: 'dockerhostsecret0123456789' };

beforeEach(() => _resetSlotsForTests());
after(() => { _setDockerRunnerForTests(null); _setE2bForTests(null); });

/** Taps every spawned docker CLI: argv, the per-call env, and every byte written to stdin. */
function tapRunner(runner) {
  const rec = { argv: [], env: [], stdin: [] };
  return { rec, runner: { ...runner, spawn(args, o = {}) {
    rec.argv.push(args.join(' ')); rec.env.push(JSON.stringify(o.env || {}));
    const child = runner.spawn(args, o);
    if (child.stdin) for (const m of ['write', 'end']) { const f = child.stdin[m].bind(child.stdin); child.stdin[m] = (d, ...r) => { if (d) rec.stdin.push(String(d)); return f(d, ...r); }; }
    return child;
  } } };
}

function dockerRig() {
  const root = tmp('worca-cu-docker-');
  const fake = createFakeDocker({ root });
  const { runner, rec } = tapRunner(fake.runner);
  _setDockerRunnerForTests(runner);
  return { fake, rec, root };
}
function e2bRig({ templates = ['worca-cu-desktop'] } = {}) {
  const root = tmp('worca-cu-e2b-');
  const sdk = createFakeE2b({ root });
  _setE2bForTests(sdk);
  return { sdk, root, templates };
}

/** Real backends that report themselves configured, with a spy on the client (setTimeouts, removes, writes). */
function rigDeps(extra = {}) {
  const seen = { setTimeouts: [], removes: [], runs: [], writes: [] };
  const getExecBackend = (kind) => {
    const real = getExecBackend_(kind);
    return { ...real, configured: () => true, async open(o) {
      const c = await real.open(o);
      return { ...c,
        setTimeout: (box, ms) => { seen.setTimeouts.push(ms); return c.setTimeout(box, ms); },
        remove: (id) => { seen.removes.push(id); return (extra.removeFails ? Promise.reject(new Error('remove failed')) : c.remove(id)); },
        run: (box, cmd, o) => { seen.runs.push({ cmd, user: o?.user, env: o?.env }); return c.run(box, cmd.startsWith('node ') ? `${dyld}${cmd}` : cmd, o); },
        writeFile: (box, p, data, o) => { seen.writes.push({ p, user: o?.user }); return c.writeFile(box, p, data, o); },
      };
    } };
  };
  return { seen, deps: { ...deps0, getExecBackend, env: { ...process.env }, listTemplates: async () => ['worca-cu-desktop'], ...extra.deps } };
}
const getExecBackend_ = getExecBackend;

const ctx = (o = {}) => ({ runId: 'run-1', projectKey: 'proj-1', executionId: 'ex-1', sandbox: null, runExecEnvKind: null,
  projectExecConfig: () => ({}), provider: 'gemini-live', maxMinutes: 10, signal: null, mock: false, log: () => {}, onPhase: () => {}, ...o });

async function attachOk(t) {
  const h = await createWireRuntime().attach({ baseUrl: t.baseUrl, secret: t.secret });
  assert.equal(h.info.platform, 'linux');
  assert.ok(Object.values(h.info.permissions).every((v) => v === 'not-applicable'));
  await h.close();
}

test('docker: happy path, users, hello, attach, dispose', POSIX, async () => {
  const { fake, rec } = dockerRig();
  const { deps, seen } = rigDeps();
  const phases = []; const logs = [];
  const t = await unattendedRuntimeTarget(ctx({ sandbox: 'docker', onPhase: (p) => phases.push(p), log: (l) => logs.push(l) }), deps);
  assert.equal(t.kind, 'attach');
  assert.match(t.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(t.sandbox.backend, 'docker');
  assert.match(t.sandbox.image, /^worca-cu-desktop:/);
  assert.ok(fake.runs[0].includes('worca.worcaCu=1') && fake.runs[0].includes('worca.worcaCuExec=ex-1') && fake.runs[0].includes('worca.worcaRunId=run-1'));
  const execs = rec.argv.filter((a) => a.startsWith('exec'));
  assert.ok(execs.some((a) => a.includes('-u 1000:1000') && a.includes('desktop-ready')), 'desktop runs as 1000');
  assert.ok(execs.some((a) => a.includes('-u 990:990') && a.includes('fake-cu-runtime')), 'runtime runs as 990');
  assert.ok(execs.some((a) => a.includes('-u 990:990') && a.includes('cu-forward.mjs')), 'forward runs as 990');
  assert.deepEqual(seen.writes.map((w) => w.p.endsWith('/run/worca/cu-forward.mjs')), [true]);
  assert.equal(rec.stdin.filter((s) => s.includes('"apiVersions":[1]')).length, 1);
  assert.ok(phases.includes('sandbox-start') && phases.at(-1) === null);
  assert.ok(logs.some((l) => /^Computer use sandbox: Local sandbox \(Docker\) \S+, image worca-cu-desktop:\w+, network open\.$/.test(l)));
  await attachOk(t);
  const id = t.sandbox.id;
  await t.dispose('done');
  assert.equal(fake.containers.has(id), false);
  assert.ok(logs.some((l) => l === `Computer use sandbox ${id} removed (done).`));
  await t.dispose('again');
});

test('e2b: happy path tags the sandbox with worcaCu metadata', POSIX, async () => {
  const { sdk } = e2bRig();
  const { deps } = rigDeps();
  const t = await unattendedRuntimeTarget(ctx({ sandbox: 'e2b' }), deps);
  assert.equal(t.sandbox.backend, 'e2b');
  assert.equal(t.sandbox.image, 'worca-cu-desktop');
  const created = sdk.events.find((e) => e.type === 'create');
  assert.equal(created.metadata.worcaCu, '1'); assert.equal(created.metadata.worcaCuExec, 'ex-1'); assert.equal(created.metadata.worcaProject, 'proj-1');
  assert.ok(sdk.events.some((e) => e.type === 'command' && e.user === 'worca'), 'helper runs as worca');
  assert.ok(sdk.events.some((e) => e.type === 'command' && e.user === 'user'), 'desktop runs as user');
  await attachOk(t);
  await t.dispose('done');
  assert.equal(sdk.live.size, 0);
});

test('backend choice: the five rules', () => {
  const both = { docker: true, e2b: true };
  assert.equal(selectSandboxBackend({ sandbox: 'e2b', runExecEnvKind: 'docker', configured: both }), 'e2b');
  assert.throws(() => selectSandboxBackend({ sandbox: 'e2b', configured: { docker: true, e2b: false } }), (e) => e instanceof CuSandboxError && e.code === 'unattendedMissing' && /asked for e2b/.test(e.message));
  assert.equal(selectSandboxBackend({ runExecEnvKind: 'e2b', configured: both }), 'e2b');
  assert.equal(selectSandboxBackend({ configured: both }), 'docker');
  assert.equal(selectSandboxBackend({ configured: { e2b: true } }), 'e2b');
  assert.equal(selectSandboxBackend({ configured: {} }), null);
});

test('messages and codes', () => {
  assert.deepEqual(CU_SANDBOX_CODES, ['unattendedMissing', 'sandboxImage', 'sandboxStart', 'sandboxDesktop', 'sandboxRuntime', 'sandboxPlatform']);
  for (const c of CU_SANDBOX_CODES) assert.equal(typeof CU_SANDBOX_MESSAGES[c]({}), 'string');
  assert.equal(CU_SANDBOX_MESSAGES.sandboxStart({ why: 'boom\nsecond' }), 'The computer-use sandbox did not start: boom.');
  assert.deepEqual(CU_PROVIDER_HOSTS['openai-realtime'], ['api.openai.com']);
});

test('no configured sandbox: the hook returns null; a win32 host is refused', async () => {
  const none = { ...deps0, getExecBackend: (k) => ({ ...getExecBackend_(k), configured: () => false }), env: {} };
  assert.equal(await unattendedRuntimeTarget(ctx(), none), null);
  const { deps } = rigDeps({ deps: { platform: 'win32' } });
  await assert.rejects(unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps), (e) => e.code === 'sandboxPlatform' && e.errorClass === 'policy');
});

test('e2b template missing: sandboxImage, nothing created', POSIX, async () => {
  const { sdk } = e2bRig();
  const { deps } = rigDeps({ deps: { listTemplates: async () => ['worca-agent'] } });
  await assert.rejects(unattendedRuntimeTarget(ctx({ sandbox: 'e2b' }), deps),
    (e) => e.code === 'sandboxImage' && e.errorClass === 'config' && /npm run e2b:build-desktop/.test(e.message));
  assert.equal(sdk.events.filter((e) => e.type === 'create').length, 0);
});

test('desktop timeout: sandboxDesktop and the box is removed', POSIX, async () => {
  const { fake } = dockerRig();
  const { deps } = rigDeps({ deps: { desktopCmd: 'sleep 30', desktopTimeoutMs: 300 } });
  await assert.rejects(unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps), (e) => e.code === 'sandboxDesktop' && e.errorClass === 'transient');
  assert.equal(fake.containers.size, 0);
});

test('runtime silent: sandboxRuntime and the box is removed', POSIX, async () => {
  const { fake } = dockerRig();
  const { deps } = rigDeps({ deps: { runtimeCmd: 'cat >/dev/null', runtimeTimeoutMs: 300 } });
  await assert.rejects(unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps), (e) => e.code === 'sandboxRuntime');
  assert.equal(fake.containers.size, 0);
});

test('create fails: sandboxStart names the first line only', POSIX, async () => {
  dockerRig();
  const { deps } = rigDeps();
  const base = deps.getExecBackend;
  deps.getExecBackend = (k) => ({ ...base(k), async open(o) { const c = await base(k).open(o); return { ...c, create: async () => { throw new Error('no room\nsecond line sk-ant-leak'); } }; } });
  await assert.rejects(unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps), (e) => e.code === 'sandboxStart' && e.message === 'The computer-use sandbox did not start: no room.');
});

test('abort during the slot wait rethrows and creates nothing', POSIX, async () => {
  const { fake } = dockerRig();
  const { deps } = rigDeps({ deps: { acquireSandboxSlot: (o) => new Promise((_, rej) => { o.onWait({ inUse: 2, cap: 2 }); o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))); }) } });
  const ac = new AbortController(); const logs = []; const phases = [];
  const p = unattendedRuntimeTarget(ctx({ sandbox: 'docker', signal: ac.signal, log: (l) => logs.push(l), onPhase: (x) => phases.push(x) }), deps);
  await new Promise((r) => setTimeout(r, 20)); ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(fake.runs.length, 0);
  assert.ok(logs.includes('Computer use: waiting for a free Local sandbox (Docker) slot (2 running, cap 2).'));
  assert.ok(phases.includes('sandbox-wait'));
  assert.equal(slotWaiters('docker'), 0);
});

test('abort after create removes the box', POSIX, async () => {
  const { fake } = dockerRig();
  const ac = new AbortController();
  const { deps } = rigDeps({ deps: { desktopCmd: 'sleep 30' } });
  const p = unattendedRuntimeTarget(ctx({ sandbox: 'docker', signal: ac.signal }), deps);
  while (!fake.containers.size) await new Promise((r) => setTimeout(r, 10));
  ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(fake.containers.size, 0);
});

test('abort during create: the box that appears later is removed, then the slot is freed', POSIX, async () => {
  const { fake } = dockerRig();
  const { deps, seen } = rigDeps();
  const base = deps.getExecBackend;
  let finishCreate; const gate = new Promise((r) => { finishCreate = r; });
  deps.getExecBackend = (k) => ({ ...base(k), async open(o) { const c = await base(k).open(o); return { ...c, create: async (x) => { await gate; return c.create(x); } }; } });
  const ac = new AbortController();
  const p = unattendedRuntimeTarget(ctx({ sandbox: 'docker', signal: ac.signal }), deps);
  await new Promise((r) => setTimeout(r, 30)); ac.abort();
  await assert.rejects(p, (e) => e.name === 'AbortError');
  assert.equal(fake.containers.size, 0);
  finishCreate();
  while (fake.containers.size || !seen.removes.length) await new Promise((r) => setTimeout(r, 10));
  assert.equal(fake.containers.size, 0);
  assert.equal(seen.removes.length, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(slotWaiters('docker'), 0);
});

test('network: an allow list gets the provider host, open stays null', POSIX, async () => {
  dockerRig();
  const seen = [];
  const mk = (net) => {
    const { deps } = rigDeps();
    const base = deps.getExecBackend;
    deps.getExecBackend = (k) => ({ ...base(k), network: () => net, async open(o) { const c = await base(k).open(o); return { ...c, create: async (a) => { seen.push(a.network); return c.create(a); } }; } });
    return deps;
  };
  const t1 = await unattendedRuntimeTarget(ctx({ sandbox: 'docker', provider: 'openai-realtime', judgeProvider: 'gemini-live' }), mk({ allowOut: ['example.com'], denyOut: ['0.0.0.0/0'] }));
  assert.deepEqual(seen[0], { allowOut: ['example.com', 'api.openai.com', 'generativelanguage.googleapis.com'], denyOut: ['0.0.0.0/0'] });
  await t1.dispose('x');
  const t2 = await unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), mk(null));
  assert.equal(seen[1], null);
  await t2.dispose('x');
});

test('dispose is idempotent and never throws when remove rejects', POSIX, async () => {
  dockerRig();
  const { deps, seen } = rigDeps({ removeFails: true });
  const logs = [];
  const t = await unattendedRuntimeTarget(ctx({ sandbox: 'docker', log: (l) => logs.push(l) }), deps);
  await t.dispose('a'); await t.dispose('b');
  assert.equal(seen.removes.length, 1);
  assert.ok(logs.some((l) => /removing the sandbox failed/.test(l)));
});

test('heartbeat extends the deadline; the hard cap is never passed', POSIX, async () => {
  dockerRig();
  let now = 1_000_000; let tick = null;
  const { deps, seen } = rigDeps({ deps: { now: () => now, setInterval: (fn) => { tick = fn; return { unref() {} }; } } });
  const t = await unattendedRuntimeTarget(ctx({ sandbox: 'docker', maxMinutes: 40 }), deps);
  assert.equal(seen.setTimeouts[0], SANDBOX_TIMEOUT_MS);
  try {
    now += 10 * 60_000; tick(); await new Promise((r) => setTimeout(r, 300));
    assert.equal(seen.setTimeouts.at(-1), SANDBOX_TIMEOUT_MS, 'a heartbeat renews the full window while the cap allows');
    now += 30 * 60_000; tick(); await new Promise((r) => setTimeout(r, 300));
    assert.equal(seen.setTimeouts.at(-1), 5 * 60_000, 'only the five minutes past maxMinutes remain');
    assert.ok(HEARTBEAT_MS > 0 && seen.setTimeouts.every((ms) => ms <= SANDBOX_TIMEOUT_MS));
  } finally {
    await t.dispose('x');
  }
});

test('credentials: no host secret reaches the sandbox', POSIX, async () => {
  const saved = Object.fromEntries(Object.keys(HOST_SECRETS).map((k) => [k, process.env[k]]));
  Object.assign(process.env, HOST_SECRETS);
  try {
    const { fake, rec, root } = dockerRig();
    const { deps } = rigDeps({ deps: { env: { ...process.env } } });
    const t = await unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps);
    const hello = rec.stdin.filter((s) => s.includes(t.secret));
    assert.equal(hello.length, 1); assert.match(hello[0], /"apiVersions":\[1\]/);
    const files = walk(root);
    const hay = [rec.argv.join('\n'), rec.env.join('\n'), ...files.map((f) => readFileSync(f, 'latin1')), ...rec.stdin.filter((s) => !s.includes(t.secret))].join('\n');
    for (const v of Object.values(HOST_SECRETS)) assert.equal(hay.includes(v), false, `${v} leaked`);
    assert.equal(hay.includes(t.secret), false, 'the session secret is only in the hello line');
    assert.ok(files.every((f) => !/\/(work|repo|project)\//.test(f)), 'no repo files written');
    await t.dispose('x');
    assert.equal(fake.containers.size, 0);
  } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});

const magic = (buf) => (buf.length >= 4 && ((buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)
  || (buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG')
  || buf.toString('latin1', 0, 4) === 'OggS' || buf.toString('latin1', 0, 4) === 'RIFF'
  || (buf.length >= 8 && buf.toString('latin1', 4, 8) === 'ftyp')));
function walk(dir, out = []) {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else out.push(p); }
  return out;
}
test('privacy: no media written by worca', POSIX, async () => {
  const { root } = dockerRig();
  const { deps } = rigDeps();
  const t = await unattendedRuntimeTarget(ctx({ sandbox: 'docker' }), deps);
  for (const f of [...walk(root), ...walk(process.env.WORCA_HOME)]) assert.equal(magic(readFileSync(f)), false, `${f} holds image or audio bytes`);
  await t.dispose('x');
});

test('sandboxReadiness: never builds; says what is missing', async () => {
  const none = await sandboxReadiness({ env: {}, mock: false }, { getExecBackend: (k) => ({ ...getExecBackend_(k), configured: () => false }) });
  assert.equal(none.backend, null); assert.equal(none.ready, false);
  const mock = await sandboxReadiness({ env: {}, mock: true });
  assert.deepEqual([mock.backend, mock.ready], ['docker', true]);
  const e2b = await sandboxReadiness({ env: {}, mock: false }, { getExecBackend: (k) => ({ ...getExecBackend_(k), configured: () => k === 'e2b', open: async () => ({}) }), listTemplates: async () => [] });
  assert.deepEqual([e2b.backend, e2b.ready], ['e2b', false]);
  assert.match(e2b.hint, /e2b:build-desktop/);
});
