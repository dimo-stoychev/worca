// Headless Chrome over raw CDP, with Node's global WebSocket: no browser library, no dependency.
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const LINUX_CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];

// CHROME_BIN first, then the Linux paths, then the macOS app path.
export function chromeCandidates(env = process.env, platform = process.platform) {
  const list = [...(env.CHROME_BIN ? [env.CHROME_BIN] : []), ...LINUX_CHROME, MAC_CHROME];
  return platform === 'linux' ? list.filter((p) => p !== MAC_CHROME || env.CHROME_BIN === p) : list;
}

export function findChrome(env = process.env, exists = existsSync, platform = process.platform) {
  return chromeCandidates(env, platform).find((p) => exists(p)) ?? null;
}

export function chromeArgs({ userDataDir, uid = process.getuid?.(), env = process.env }) {
  const noSandbox = uid === 0 || env.CHROME_NO_SANDBOX === '1';
  return [
    '--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--disable-extensions',
    '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`,
    ...(noSandbox ? ['--no-sandbox', '--disable-dev-shm-usage'] : []),
  ];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchChrome({ chrome, spawn = nodeSpawn, userDataDir, env = process.env, uid, timeoutMs = 20000 }) {
  const dir = userDataDir ?? mkdtempSync(join(tmpdir(), 'pr-review-chrome-'));
  const child = spawn(chrome, chromeArgs({ userDataDir: dir, uid, env }), { stdio: 'ignore' });
  const close = () => {
    try { child.kill?.('SIGKILL'); } catch { /* already gone */ }
    if (!userDataDir) rmSync(dir, { recursive: true, force: true });
  };
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    try {
      const [port, path] = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n');
      if (/^\d+$/.test(port) && path) return { wsUrl: `ws://127.0.0.1:${port}${path.trim()}`, close };
    } catch { /* not written yet */ }
    await sleep(50);
  }
  close();
  throw new Error('Chrome did not open its debugging port');
}

export async function connect(wsUrl, { WebSocketImpl = globalThis.WebSocket, sendTimeoutMs = 30000 } = {}) {
  const ws = new WebSocketImpl(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('CDP connection failed')), { once: true });
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
    if (msg.id !== undefined && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`CDP ${p.method} failed: ${msg.error.message ?? 'error'}`));
      else p.resolve(msg.result ?? {});
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) ?? []) fn(msg.params ?? {}, msg.sessionId);
    }
  });
  return {
    send(method, params = {}, sessionId) {
      return new Promise((resolve, reject) => {
        const n = ++id;
        const timer = setTimeout(() => {
          pending.delete(n);
          reject(new Error(`CDP ${method} timed out`));
        }, sendTimeoutMs);
        pending.set(n, { resolve, reject, timer, method });
        ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event).delete(fn);
    },
    close() {
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      try { ws.close(); } catch { /* closed */ }
    },
  };
}
