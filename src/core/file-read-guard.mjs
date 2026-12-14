// src/core/file-read-guard.mjs
// The file-read guard (plans/requirements-a8-design.md D3, D15): a PreToolUse hook that confines one Requirements file
// read, or one question about a file, to the single copy in its read folder. The engine reads a path its allow list does
// not name (Ask's measured `unmatched => allow`, src/core/ask/spawn.mjs), so the call's allow rule is intent; this hook
// is the enforcement. It runs on every tool (matcher '*'): Read may open only the copy, every other tool is refused.
// Unlike the host guard (host-guard.mjs) it is fail-CLOSED: its CLI (file-read-guard-cli.mjs) exits 2, which blocks the
// call, unless it explicitly allows. Each decision is appended to a log the server names, so the caller can tell that
// every tool call of a read was decided by the guard (guardDecisionsCover) rather than trusting that the hook ran.
//
// The read scope (guardrail key `confineReads`, guardrails.mjs) is the same guard given folders instead of one file:
// `readGuardHookEntry({ allowedDirs })` runs on the read and search tools and on the tools that read around a path
// check (READ_SCOPE_MATCHER): it refuses a path outside every folder and every call of the latter (evaluateScopedRead).
// It keeps no decision log, and every other tool is left to the run's rules.
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Forward slashes, JSON-quoted: the host guard's form (its comment says why).
const q = (s) => JSON.stringify(String(s).replaceAll('\\', '/'));

/** The CLI by its real path: a symlinked install (or --preserve-symlinks-main) can never point the hook elsewhere. */
function cliPath() {
  const p = fileURLToPath(new URL('./file-read-guard-cli.mjs', import.meta.url));
  try { return realpathSync.native(p); } catch { return p; }
}

/** The PreToolUse entry of one read: the CLI, run with the server's own node, given the copy's absolute path and, when
 *  the server names one, the absolute path of the decision log. */
export function readGuardHookEntry(allowedPath, { log = null } = {}) {
  if (allowedPath && typeof allowedPath === 'object') return readScopeHookEntry(allowedPath);
  if (typeof allowedPath !== 'string' || !path.isAbsolute(allowedPath)) throw new Error('readGuardHookEntry: the allowed file must be an absolute path');
  if (log != null && (typeof log !== 'string' || !path.isAbsolute(log))) throw new Error('readGuardHookEntry: the decision log must be an absolute path');
  const args = [process.execPath, cliPath(), allowedPath, ...(log ? [log] : [])];
  return { matcher: '*', hooks: [{ type: 'command', command: args.map(q).join(' ') }] };
}

// The read and search tools of Claude Code that take a path: the hook decides each call by that path.
const SCOPE_READ_TOOLS = ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'];
// Tools that read around a path check (a command line, a skill's own files, a `file://` fetch, any MCP tool). The hook
// runs on them too and refuses every call (evaluateScopedRead decides the read tools only).
const SCOPE_REFUSED_TOOLS = ['Bash', 'BashOutput', 'Skill', 'WebFetch', 'mcp__.*'];
export const READ_SCOPE_MATCHER = [...SCOPE_READ_TOOLS, ...SCOPE_REFUSED_TOOLS].join('|');
// Tools that read no file by themselves: left to the run's rules. A sub-agent's own calls pass the same hook.
const SCOPE_OTHER_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Task', 'Agent', 'TodoWrite'];

/** Whether an agent may be given this tool (a name, or a rule such as `Read(x)`) under the read scope: only the tools
 *  the hook decides by path and the ones that read nothing. Any other name is one the scope cannot hold. */
export function readScopeHolds(tool) {
  const name = String(tool ?? '').replace(/\(.*$/s, '').trim();
  return SCOPE_READ_TOOLS.includes(name) || SCOPE_OTHER_TOOLS.includes(name);
}

/** The `readGuard` spawn option of the read scope over `dirs` (folders, or one file by its own path): what every confined
 *  spawn carries, a node's (phases.mjs runOpts) and the run's helper spawns that read files (the Away decider, the Auto
 *  classifier). Their tool lists are narrowed with readScopeHolds. */
export function readScopeOver(dirs) {
  return { allowedDirs: [...new Set((Array.isArray(dirs) ? dirs : []).filter((d) => typeof d === 'string' && d))] };
}

/** The PreToolUse entry of the read scope: the CLI in its `--within` form, given every allowed folder. Throws unless
 *  `allowedDirs` is a non-empty array of absolute paths, none of them the file system root, so a caller can never ship
 *  an entry that guards nothing.
 *  `$` and backtick are escaped and ` || exit 2` turns a hook that cannot launch into a refusal, as the Design write
 *  guard does (design/write-guard.mjs writeGuardHookEntry says why). */
function readScopeHookEntry({ allowedDirs }) {
  const usable = (d) => typeof d === 'string' && path.isAbsolute(d) && lexicalPath(d) !== null && !/^([a-z]:)?\/$/.test(lexicalPath(d));
  if (!Array.isArray(allowedDirs) || !allowedDirs.length || !allowedDirs.every(usable)) {
    throw new Error('readGuardHookEntry: allowedDirs must be a non-empty array of absolute paths, none of them the root');
  }
  const qq = (s) => q(s).replace(/[$`]/g, '\\$&');
  return { matcher: READ_SCOPE_MATCHER, hooks: [{ type: 'command', command: `${[process.execPath, cliPath(), '--within', ...allowedDirs].map(qq).join(' ')} || exit 2` }] };
}

const defaultReal = (p) => realpathSync.native(p);
const ONLY = 'file-read guard: this read may open only the attached file.';

/** A path's lexical form, decided on the string alone: an absolute path (Windows: a drive letter, `/c/…` read as
 *  `c:/…`), `.` and doubled separators collapsed, forward slashes, lower-cased on Windows. Null for anything else —
 *  relative, rooted without a drive, UNC, `\\?\` and `\\.\` device paths, a NUL, or any `..` step — so such a path is
 *  refused without ever reaching the file system (no lookup a share or a pipe could answer). */
export function lexicalPath(p, { platform = process.platform } = {}) {
  if (typeof p !== 'string' || !p || p.includes('\0')) return null;
  if (platform === 'win32') {
    let s = p.replaceAll('\\', '/');
    if (/^\/[a-zA-Z]\//.test(s)) s = `${s[1]}:${s.slice(2)}`;
    if (!/^[a-zA-Z]:\//.test(s) || s.split('/').includes('..')) return null;
    return path.win32.normalize(s).replaceAll('\\', '/').toLowerCase();
  }
  if (!p.startsWith('/') || p.split('/').includes('..')) return null;
  return path.posix.normalize(p);
}

/** The path a lexically matching candidate is looked up by: Git Bash's `/c/…` as `c:/…` on Windows, else itself. */
export const nativeOf = (p, platform) => (platform === 'win32' && /^[/\\][a-zA-Z][/\\]/.test(p) ? `${p[1]}:${p.slice(2)}` : p);

/**
 * The pure decision: null allows; a string denies, and is what the model reads. Lexical first: the candidate must be,
 * as a string, the copy's path or the copy's real path (both chosen by the server); only then is the candidate's own
 * real path taken, to confirm it is the same file. A path that does not match is never looked up.
 */
export function evaluateFileRead(payload, allowedPath, { platform = process.platform, real = defaultReal } = {}) {
  const tool = payload && typeof payload.tool_name === 'string' ? payload.tool_name : '';
  if (tool !== 'Read') return `file-read guard: only Read of the attached file is allowed here (${tool || 'an unknown tool'} refused).`;
  const fp = payload.tool_input && payload.tool_input.file_path;
  const candidate = lexicalPath(fp, { platform });
  const allowed = lexicalPath(allowedPath, { platform });
  if (!candidate || !allowed) return ONLY;
  let allowedReal;
  try { allowedReal = lexicalPath(real(allowedPath), { platform }); } catch { return ONLY; }
  if (!allowedReal || (candidate !== allowed && candidate !== allowedReal)) return ONLY;
  let candidateReal;
  try { candidateReal = lexicalPath(real(nativeOf(fp, platform)), { platform }); } catch { return ONLY; }
  return candidateReal && candidateReal === allowedReal ? null : ONLY;
}

/** The lexical real path a call lands on: walk up with `lstat` to the deepest component that exists, take its real path
 *  and add the missing tail. Null when `real` throws (a dangling link passes `lstat` and throws here) or `lstat` fails with
 *  anything but ENOENT/ENOTDIR. */
export function realTarget(fp, { platform, real, lstat }) {
  const P = platform === 'win32' ? path.win32 : path.posix;
  let at = nativeOf(fp, platform);
  const tail = [];
  for (;;) {
    try { lstat(at); break; } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return null;
    }
    const up = P.dirname(at);
    if (up === at) return null;
    tail.unshift(P.basename(at));
    at = up;
  }
  let base;
  try { base = real(at); } catch { return null; }
  return lexicalPath(tail.length ? P.join(base, ...tail) : base, { platform });
}

// The path field of each read tool. A search tool with no path searches the working folder.
const SCOPE_PATH_FIELD = { Read: 'file_path', NotebookRead: 'notebook_path', LS: 'path', Grep: 'path', Glob: 'path' };
const SCOPE_CWD_DEFAULT = new Set(['LS', 'Grep', 'Glob']);
// A file pattern: Glob's is required, Grep's is optional. Claude Code searches the folder an absolute pattern names.
const SCOPE_PATTERN_FIELD = { Glob: 'pattern', Grep: 'glob' };
const hasDotDot = (p) => /(^|[\\/{,])\.\.([\\/},]|$)/.test(p);
const patternOk = (p) => typeof p === 'string' && p !== '' && !p.includes('\0') && !/^([\\/~]|[a-zA-Z]:)/.test(p) && !hasDotDot(p);
const within = (p, dir) => p === dir || p.startsWith(dir.endsWith('/') ? dir : `${dir}/`);

/** Every absolute reading of a tool's path, or null when it has none: an absolute path is itself, a relative one is
 *  joined to the working folder, and `~` is both the home folder and a folder of that name in the working folder (the
 *  engine decides which, so both must pass). A `..` step, `~name` and a NUL have no reading. */
function scopeReadings(p, cwd, { platform, home }) {
  if (typeof p !== 'string' || !p.trim() || p.includes('\0') || hasDotDot(p)) return null;
  const P = platform === 'win32' ? path.win32 : path.posix;
  if (lexicalPath(p, { platform })) return [p];
  const out = [];
  if (p[0] === '~') {
    if ((p.length > 1 && p[1] !== '/' && p[1] !== '\\') || typeof home !== 'string' || !lexicalPath(home, { platform })) return null;
    out.push(P.join(home, p.slice(1)));
  } else if (P.isAbsolute(p)) return null;   // rooted, yet no lexical form: UNC, a device path, no drive
  if (!cwd) return null;
  out.push(P.join(cwd, p));
  return out;
}

/**
 * The read scope's decision: null allows; a string refuses, and is what the model reads. A read or search tool only,
 * and only when its path (the working folder when a search names none) is, as a string, inside an allowed folder by
 * its server or its real spelling, and the real path it lands on (symlinks resolved) is inside an allowed folder's real
 * path. A path that fails the string checks is never looked up.
 */
export function evaluateScopedRead(payload, allowedDirs, { platform = process.platform, real = defaultReal, lstat = lstatSync, home = homedir() } = {}) {
  const tool = payload && typeof payload === 'object' && typeof payload.tool_name === 'string' ? payload.tool_name : '';
  const field = Object.hasOwn(SCOPE_PATH_FIELD, tool) ? SCOPE_PATH_FIELD[tool] : null;
  if (!field) return `read scope: this run's file reads stay inside its own folders, so ${tool || 'an unknown tool'} is refused here. Use ${SCOPE_READ_TOOLS.slice(0, 3).join(', ')}.`;
  const names = Array.isArray(allowedDirs) ? allowedDirs.filter((d) => typeof d === 'string' && d) : [];
  const no = names.length
    ? `read scope: this run may read and search only inside ${names.join(', ')}. Use a path inside one of them, with no ".." step, and a relative file pattern.`
    : 'read scope: no folder is open for reading here, so this call is refused.';
  const input = payload.tool_input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return no;
  const dirs = [];
  for (const d of names) {
    const server = lexicalPath(d, { platform });
    if (!server) continue;
    try { const realDir = lexicalPath(real(d), { platform }); if (realDir) dirs.push({ server, realDir }); } catch { /* a folder that is not there allows nothing */ }
  }
  if (!dirs.length) return no;
  const pattern = SCOPE_PATTERN_FIELD[tool];
  if (pattern && (tool === 'Glob' || input[pattern] != null) && !patternOk(input[pattern])) return no;
  const cwd = lexicalPath(payload.cwd, { platform }) ? payload.cwd : null;
  let p = input[field];
  if ((p == null || p === '') && SCOPE_CWD_DEFAULT.has(tool)) p = cwd;
  const readings = scopeReadings(p, cwd, { platform, home });
  if (!readings) return no;
  for (const r of readings) {
    const candidate = lexicalPath(r, { platform });
    if (!candidate || !dirs.some((d) => within(candidate, d.server) || within(candidate, d.realDir))) return no;
    const target = realTarget(r, { platform, real, lstat });
    if (!target || !dirs.some((d) => within(target, d.realDir))) return no;
  }
  return null;
}

const str = (v) => (typeof v === 'string' ? v : null);

/** One log line of the CLI: the tool, the Read path, the decision and the tool call's id when the payload has one. */
export function decisionEntry(payload, reason) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const id = str(p.tool_use_id);
  return { tool: str(p.tool_name), path: str(p.tool_input && p.tool_input.file_path), decision: reason ? 'deny' : 'allow', ...(id ? { id } : {}) };
}

const parseDecision = (l) => {
  if (l && typeof l === 'object') return l;
  try { const d = JSON.parse(String(l)); return d && typeof d === 'object' ? d : null; } catch { return null; }
};

/** The decisions a guard logged, oldest first; [] when there is no log. A line that is not one is left out. */
export function readGuardDecisions(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  return text.split('\n').filter((l) => l.trim()).map(parseDecision).filter(Boolean);
}

/** Every tool call of a stream: raw stream-json frames, the runner's `{ type, raw }` envelopes, or normalized `tool`
 *  events (engines/claude-events.mjs), as `{ name, input, id }`. */
export function toolCalls(events) {
  const out = [];
  for (const e of Array.isArray(events) ? events : []) {
    if (!e || typeof e !== 'object') continue;
    if (e.type === 'tool' && Array.isArray(e.calls)) {
      for (const c of e.calls) out.push({ name: c && c.name, input: c && c.input, id: c && c.toolUseId });
      continue;
    }
    const raw = e.raw && typeof e.raw === 'object' ? e.raw : e;
    if (raw.type !== 'assistant' || !raw.message || !Array.isArray(raw.message.content)) continue;
    for (const c of raw.message.content) if (c && c.type === 'tool_use') out.push({ name: c.name, input: c.input, id: c.id });
  }
  return out;
}

/**
 * True only when every tool call of a read's stream has its own guard decision in the log (by tool call id when both
 * carry one, else by tool and Read path; one decision covers one call). A read whose calls are not all covered ran
 * with a guard that did not decide them, so its result is not to be trusted (the read job discards it).
 */
export function guardDecisionsCover(events, logLines) {
  const decisions = (Array.isArray(logLines) ? logLines : []).map(parseDecision).filter(Boolean);
  const used = new Set();
  for (const call of toolCalls(events)) {
    const path_ = call.input && typeof call.input.file_path === 'string' ? call.input.file_path : null;
    const i = decisions.findIndex((d, k) => !used.has(k) && typeof call.name === 'string' && d.tool === call.name
      && (d.id && call.id ? d.id === call.id : (d.path ?? null) === path_));
    if (i < 0) return false;
    used.add(i);
  }
  return true;
}
