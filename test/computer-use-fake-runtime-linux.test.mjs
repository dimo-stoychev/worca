// The fake runtime's WORCA_CU_FAKE_PLATFORM=linux mode: /v1/info and `info --json` report a linux sandbox runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERMISSIONS, isValidInfo } from '../src/shared/computer-use/protocol.mjs';

const FAKE = fileURLToPath(new URL('./helpers/fake-cu-runtime.mjs', import.meta.url));
const LINUX_CAPS = ['ax-check', 'reflex', 'judge', 'private-app', 'gemini-live', 'openai-realtime'];

function envWith(extra) {
  const env = { ...process.env };
  delete env.WORCA_CU_FAKE_PLATFORM;
  return { ...env, ...extra };
}

// Spawn `serve --stdio-hello`, send the hello line, return the ready line, /v1/info, and a stop().
async function serve(extraEnv) {
  const child = spawn(process.execPath, [FAKE, 'serve', '--stdio-hello'], { env: envWith(extraEnv), stdio: ['pipe', 'pipe', 'inherit'] });
  const ready = await new Promise((resolve, reject) => {
    let buf = '';
    child.stdout.on('data', (c) => {
      buf += c;
      const nl = buf.indexOf('\n');
      if (nl >= 0) resolve(JSON.parse(buf.slice(0, nl)));
    });
    child.on('error', reject);
    child.stdin.write(`${JSON.stringify({ apiVersions: [1], secret: 's3cret', bind: '127.0.0.1', port: 0 })}\n`);
  });
  const res = await fetch(`http://127.0.0.1:${ready.port}/v1/info`, { headers: { authorization: 'Bearer s3cret' } });
  const info = await res.json();
  const stop = () => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
  return { ready, info, stop };
}

test('serve --stdio-hello prints the ready line', async () => {
  const s = await serve({});
  try {
    assert.equal(s.ready.t, 'ready');
    assert.equal(s.ready.apiVersion, 1);
    assert.ok(Number.isInteger(s.ready.port) && s.ready.port > 0);
  } finally { await s.stop(); }
});

test('with WORCA_CU_FAKE_PLATFORM=linux /v1/info reports linux, not-applicable permissions and linux capabilities', async () => {
  const s = await serve({ WORCA_CU_FAKE_PLATFORM: 'linux' });
  try {
    assert.equal(s.info.platform, 'linux');
    assert.deepEqual(Object.keys(s.info.permissions).sort(), [...PERMISSIONS].sort());
    for (const p of PERMISSIONS) assert.equal(s.info.permissions[p], 'not-applicable', p);
    assert.deepEqual([...s.info.capabilities].sort(), [...LINUX_CAPS].sort());
    assert.ok(isValidInfo(s.info));
  } finally { await s.stop(); }
});

test('without the env var /v1/info is unchanged', async () => {
  const s = await serve({});
  try {
    assert.equal(s.info.platform, 'linux');
    assert.deepEqual(s.info.capabilities, []);
    assert.deepEqual(s.info.permissions, {});
  } finally { await s.stop(); }
});

test('`info --json` follows the env var, and stays macos without it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fake-cu-'));
  try {
    const run = (extra) => JSON.parse(execFileSync(process.execPath, [FAKE, 'info', '--json'], { env: envWith(extra), encoding: 'utf8' }));
    const linux = run({ WORCA_CU_FAKE_PLATFORM: 'linux' });
    assert.equal(linux.platform, 'linux');
    for (const p of PERMISSIONS) assert.equal(linux.permissions[p], 'not-applicable', p);
    assert.deepEqual([...linux.capabilities].sort(), [...LINUX_CAPS].sort());
    assert.equal(run({}).platform, 'macos');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
