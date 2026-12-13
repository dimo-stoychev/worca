// test/helpers/no-real-claude/preload.mjs
// The in-process half of the real-claude guard. tools/test.mjs puts this module in NODE_OPTIONS (`--import=<url>`, the
// log path in the URL's query), so every node process of a suite loads it first: each test file's process, and every
// node child that keeps NODE_OPTIONS (a server or the CLI a test starts). It wraps node:child_process and, when the
// command is `claude` with anything but the three commands the shim answers (`--version`, `--help`, `auth status`):
//   - appends the attempt to the suite's log, synchronously, at the call: the env the child gets does not matter (a chat
//     turn's is scrubbed to a short allow-list, so the shim never sees WORCA_NO_REAL_CLAUDE_LOG), and neither does the
//     child's fate (forceExit ends the file's process and engines/spawn.mjs SIGKILLs the claude group at exit, often
//     before the shim's own write);
//   - runs refuse.mjs in its place (exit 97, like the shim), so no real claude runs even when the command would reach
//     one: a PATH without the guard dir, an absolute path to an install, Windows (the shim there is a sh script). The
//     three answered commands are answered by refuse.mjs too when they would reach a real install (not logged).
// A `claude` that resolves to a test's own fake (a file under the temp folders or the repo's test folders) is legal and
// left alone, as is one that resolves to nothing (that spawn fails with ENOENT). The PATH shim stays the backstop for
// what this cannot see: a shell line (`sh -c "claude …"`), sudo, a node child started without NODE_OPTIONS, other
// programs. Imported without the query (a unit test, tools/test.mjs), it installs nothing.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { accessSync, appendFileSync, constants, mkdirSync, realpathSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..', '..');
export const REFUSE = join(HERE, 'refuse.mjs');
const TOKEN = /(^|\s)--import=\S*no-real-claude\/preload\.mjs\S*/g;

/**
 * The NODE_OPTIONS token that loads the guard: `log` is the file the attempts go to, `tmp` an extra temp root, `test` the
 * test file whose process (or child) it is. One base64url query value: no `&`, space or quote a shell or cmd.exe that
 * meets NODE_OPTIONS could split on.
 */
export function preloadImport({ log, tmp = null, test = null }) {
  const g = Buffer.from(JSON.stringify({ log, ...(tmp ? { tmp } : {}), ...(test ? { test } : {}) })).toString('base64url');
  return `--import=${pathToFileURL(fileURLToPath(import.meta.url)).href}?g=${g}`;
}

/** The settings a guard token carries (preloadImport), or null. */
export function preloadSettings(url) {
  try {
    const v = JSON.parse(Buffer.from(new URL(url).searchParams.get('g') || '', 'base64url').toString('utf8'));
    return v && typeof v === 'object' && typeof v.log === 'string' && v.log ? v : null;
  } catch { return null; }
}

/** `opts` without any guard token: a suite started inside a test loads its own guard, never the outer one too. */
export function withoutPreload(opts) {
  return String(opts ?? '').replace(TOKEN, '').trim();
}

/** The three commands the shim answers (by the first words, as the shim reads them). */
export function answered(args) {
  const a = Array.isArray(args) ? args.map(String) : [];
  return a[0] === '--version' || a[0] === '--help' || (a[0] === 'auth' && a[1] === 'status');
}

export function isClaudeName(file) {
  return /^claude(\.(exe|cmd|bat|com|ps1))?$/i.test(String(file ?? '').split(/[\\/]/).pop());
}

const realOr = (p) => { try { return realpathSync(p); } catch { return p; } };
const inside = (p, root) => { const r = relative(root, p); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };

function runnable(p, win) {
  try {
    if (!statSync(p).isFile()) return false;
    if (!win) accessSync(p, constants.X_OK);
    return true;
  } catch { return false; }
}

/** What `file` runs as child_process would look it up (options.env's PATH, else /usr/bin:/bin; process.env's without
 *  env), or null when nothing does. */
export function resolveCommand(file, { env = null, cwd = null, platform = process.platform } = {}) {
  const win = platform === 'win32';
  const base = cwd ? String(cwd instanceof URL ? fileURLToPath(cwd) : cwd) : process.cwd();
  const name = String(file);
  const exts = win && !/\.[^\\/.]+$/.test(name) ? ['', '.exe', '.com', '.cmd', '.bat'] : [''];
  const hit = (p) => { for (const e of exts) if (runnable(p + e, win)) return p + e; return null; };
  if (/[\\/]/.test(name)) return hit(resolve(base, name));
  const from = env || process.env;
  const key = Object.keys(from).find((k) => (win ? k.toUpperCase() === 'PATH' : k === 'PATH'));
  const path = key !== undefined ? from[key] : (env && !win ? '/usr/bin:/bin' : process.env.PATH);
  for (const dir of String(path ?? '').split(win ? ';' : ':')) {
    if (!dir) continue;
    const p = hit(resolve(base, dir, name));
    if (p) return p;
  }
  return null;
}

/** Where a test's own fake may live: the temp folders and the repo's test folders. */
export function defaultRoots(extra = []) {
  const roots = [tmpdir(), join(ROOT, 'test'), join(ROOT, '.worca-cc-test'), ...extra];
  if (process.platform !== 'win32') roots.push('/tmp');
  return [...new Set(roots.filter(Boolean).map(realOr))];
}

/**
 * null for a spawn the guard leaves alone, else `{ target, kind, answered }`: `guard` when the command reaches the guard
 * shim (a `no-real-claude` folder: the repo's, a suite's own, a copy), `real` when it reaches a file outside every root.
 * An answered command is an attempt only when it would reach a real install (`answered: true`): refuse.mjs answers it
 * as the shim would, so even `claude --version` never starts a real binary.
 */
export function claudeAttempt(file, args, { env = null, cwd = null, platform = process.platform, roots = defaultRoots() } = {}) {
  if (!isClaudeName(file)) return null;
  const target = resolveCommand(file, { env, cwd, platform });
  if (!target) return null;
  const real = realOr(target);
  const guard = /^no-real-claude$/.test(dirname(real).split(/[\\/]/).pop());
  const fake = !guard && roots.some((r) => inside(real, r));
  if (answered(args)) return guard || fake ? null : { target, kind: 'real', answered: true };
  if (fake) return null;
  return { target, kind: guard ? 'guard' : 'real', answered: false };
}

/** The first word of a shell line and the words after it (plain splitting: a quoted first word loses its quotes). */
export function shellWords(line) {
  const words = String(line ?? '').trim().split(/\s+/).filter(Boolean);
  if (words[0]) words[0] = words[0].replace(/^(["'])(.*)\1$/, '$2');
  return words;
}

const SETTINGS = preloadSettings(import.meta.url);
const LOG = SETTINGS?.log ?? null;

if (LOG) {
  try { install(); } catch { /* a guard that cannot install must not break the test: the PATH shim still logs */ }
}

function install() {
  const extra = typeof SETTINGS.tmp === 'string' ? [SETTINGS.tmp] : [];
  const roots = defaultRoots(extra);
  let test = typeof SETTINGS.test === 'string' ? SETTINGS.test : null;
  // A test file's own process (node:test marks it): its children name it in their lines too.
  if (!test && process.env.NODE_TEST_CONTEXT && process.argv[1]) {
    test = process.argv[1];
    process.env.NODE_OPTIONS = `${withoutPreload(process.env.NODE_OPTIONS)} ${preloadImport({ log: LOG, tmp: extra[0], test })}`.trim();
  }
  const shown = (p) => { const r = relative(ROOT, p); return r && !r.startsWith('..') && !isAbsolute(r) ? r : p; };
  const record = (via, file, args, opts, hit) => {
    const words = args.map(String).join(' ').replace(/\r?\n/g, '\\n');
    const line = [new Date().toISOString(), `test=${test ? shown(test) : `(${shown(process.argv[1] || '?')})`}`,
      `pid=${process.pid}`, `ppid=${process.ppid}`, `via=preload:${via}`, `cwd=${opts?.cwd ?? process.cwd()}`,
      ...(hit.kind === 'real' ? [`REAL=${hit.target}`] : []),
      `args=${words.length > 400 ? `${words.slice(0, 400)}…` : words}`].join('\t');
    try { mkdirSync(dirname(LOG), { recursive: true }); appendFileSync(LOG, line + '\n'); } catch { /* the refusal still stands */ }
  };
  const check = (file, args, opts) => {
    const hit = claudeAttempt(file, args, { env: opts?.env || null, cwd: opts?.cwd || null, roots });
    // A spawn of the shim that names a log of its own is a test of the guard itself (test/no-real-claude-guard.test.mjs):
    // the shim writes there and the test reads it. Never for a real binary.
    const own = opts?.env?.WORCA_NO_REAL_CLAUDE_LOG;
    return hit && hit.kind === 'guard' && typeof own === 'string' && own && own !== LOG ? null : hit;
  };
  // (file, args?, options?, callback?) → the call as made, or the refusal in its place (same options, same callback).
  const argvForm = (via, a) => {
    if (typeof a[0] !== 'string' && !(a[0] instanceof URL)) return a;
    const file = String(a[0] instanceof URL ? fileURLToPath(a[0]) : a[0]);
    const args = Array.isArray(a[1]) ? a[1] : [];
    const i = Array.isArray(a[1]) || (a.length > 1 && a[1] == null) ? 2 : 1;   // the options slot
    const o = a[i] && typeof a[i] === 'object' ? a[i] : null;
    const words = o?.shell ? shellWords([file, ...args].join(' ')) : [file, ...args];
    const hit = check(words[0], words.slice(1), o);
    if (!hit) return a;
    if (!hit.answered) record(via, words[0], words.slice(1), o, hit);
    const rest = a.slice(o || (a.length > i && a[i] == null) ? i + 1 : i);
    return [process.execPath, [REFUSE, ...words.slice(1).map(String)], { ...(o || {}), shell: false }, ...rest];
  };
  // exec / execSync: (command, options?, callback?), a shell line.
  const shellForm = (via, a) => {
    if (typeof a[0] !== 'string') return a;
    const o = a[1] && typeof a[1] === 'object' ? a[1] : null;
    const words = shellWords(a[0]);
    const hit = check(words[0], words.slice(1), o);
    if (!hit) return a;
    if (!hit.answered) record(via, words[0], words.slice(1), o, hit);
    return [`"${process.execPath}" "${REFUSE}" ${words.slice(1).map((w) => (/^[\w./:=@-]+$/.test(w) ? w : '')).join(' ')}`.trim(), ...a.slice(1)];
  };
  const wrap = (name, form) => {
    const orig = childProcess[name];
    if (typeof orig !== 'function') return;
    const guarded = function (...a) { return orig.apply(this, form(name, a)); };
    const custom = orig[promisify.custom];
    if (typeof custom === 'function') {
      Object.defineProperty(guarded, promisify.custom, { value: function (...a) { return custom.apply(this, form(name, a)); }, enumerable: false, configurable: true, writable: true });
    }
    Object.defineProperty(guarded, 'name', { value: orig.name });
    childProcess[name] = guarded;
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) wrap(name, argvForm);
  for (const name of ['exec', 'execSync']) wrap(name, shellForm);
  syncBuiltinESMExports();
}
