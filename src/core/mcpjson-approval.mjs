// src/core/mcpjson-approval.mjs
// A project's committed `.mcp.json` (and Antigravity's `.agents/mcp_config.json`) servers as Worca sees them
// on every engine: each one approved, unapproved or disabled by the rules a run uses (run-context.mjs mcpjsonApproval).
// Codex, Copilot and Cursor attach only the approved ones; a Claude spawn names the rest in disabledMcpjsonServers
// (unapprovedMcpjsonNames); Antigravity starts every server in `.agents/mcp_config.json` on its own, so Worca refuses
// an Antigravity run while `.agents/mcp_config.json` names any unapproved or disabled server (unapprovedAgyMcpStatus).
// The Approve action names a server in the project's own `.claude/settings.local.json`, the file Claude Code keeps
// for local answers. That file only counts while git does not track it, so Approve refuses a tracked one and keeps
// a new one out of git.

import { readFileSync } from 'node:fs';
import { readFile, appendFile, lstat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { readMcpFile, mcpjsonApproval } from './run-context.mjs';
import { projectFileOwned } from './engines/project-files.mjs';
import { writeJsonAtomic } from './json-atomic.mjs';
import { gitAvailable, gitMissingError } from './git-available.mjs';
import { guardedGitEnvSync } from './git-guard.mjs';

const LOCAL = join('.claude', 'settings.local.json');
const AGY_MCP_REL = join('.agents', 'mcp_config.json');

function cerr(message, code) {
  return Object.assign(new Error(message), { code });
}

function git(projectDir, args) {
  if (!gitAvailable()) throw gitMissingError();
  return execFileSync('git', args, { cwd: projectDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: guardedGitEnvSync(projectDir) });
}

/** Whether git tracks the project's `.claude/settings.local.json`. Not a repository, not tracked, or git missing (the
 *  decided flip: Approve may then write it): false; any other failure counts as tracked, so Approve never writes a
 *  file a repository might ship. */
export function localSettingsTracked(projectDir) {
  if (!gitAvailable()) return false;
  try {
    git(projectDir, ['ls-files', '--error-unmatch', '--', LOCAL]);
    return true;
  } catch (err) {
    return !(err?.status === 1 || err?.status === 128);
  }
}

/** Keep `.claude/settings.local.json` out of git through the repository's own `info/exclude`, unless git already
 *  ignores it. Best-effort: outside a repository there is nothing to do. */
function keepOutOfGit(projectDir) {
  if (!gitAvailable()) return;
  try {
    git(projectDir, ['check-ignore', '-q', '--', LOCAL]);
    return;                                                  // already ignored
  } catch (err) {
    if (err?.status !== 1) return;                           // 128: no repository
  }
  try {
    const exclude = resolve(projectDir, git(projectDir, ['rev-parse', '--git-path', 'info/exclude']).trim());
    const prefix = git(projectDir, ['rev-parse', '--show-prefix']).trim();
    return appendFile(exclude, `\n# worca: Claude Code local settings\n/${prefix}${LOCAL.split('\\').join('/')}\n`);
  } catch { /* best-effort */ }
}

/**
 * Read a project's own `.agents/mcp_config.json` (Antigravity CLI's workspace MCP config), skipping files Worca
 * wrote itself (projectFileOwned) and refusing symlinks on `.agents` or `.agents/mcp_config.json`.
 * @returns {Promise<{present:boolean, servers:string[]|null, error:string|null}>}
 */
async function readAgyRepoMcp(dir) {
  if (!dir) return { present: false, servers: null, error: null };
  const agyDir = join(dir, '.agents');
  try {
    if ((await lstat(agyDir)).isSymbolicLink()) {
      return { present: true, servers: null, error: '.agents is a symlink; it may point outside the checkout' };
    }
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { present: false, servers: null, error: null };
    return { present: true, servers: null, error: err?.code || 'read error' };
  }
  const file = join(dir, AGY_MCP_REL);
  try {
    const st = await lstat(file);
    if (st.isSymbolicLink()) {
      return { present: true, servers: null, error: '.agents/mcp_config.json is a symlink; it may point outside the checkout' };
    }
    if (!st.isFile()) return { present: true, servers: null, error: 'not a regular file' };
  } catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { present: false, servers: null, error: null };
    return { present: true, servers: null, error: err?.code || 'read error' };
  }
  if (projectFileOwned('gemini', file)) return { present: false, servers: null, error: null };
  let text;
  try { text = await readFile(file, 'utf8'); }
  catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { present: false, servers: null, error: null };
    return { present: true, servers: null, error: err?.code || err?.message || 'read failed' };
  }
  let doc;
  try { doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); }
  catch (err) { return { present: true, servers: null, error: err?.message || 'invalid JSON' }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return { present: true, servers: null, error: 'not a JSON object' };
  }
  if (doc.mcpServers === undefined || doc.mcpServers === null) return { present: true, servers: [], error: null };
  if (typeof doc.mcpServers !== 'object' || Array.isArray(doc.mcpServers)) {
    return { present: true, servers: null, error: 'mcpServers is not an object' };
  }
  return { present: true, servers: Object.keys(doc.mcpServers).sort(), error: null };
}

/**
 * Whether `<cwd>/.agents/mcp_config.json` (not written by Worca) blocks an Antigravity (`agy`) spawn.
 * Antigravity starts every server in `.agents/mcp_config.json` automatically with no opt-out flag, so any
 * server not approved for `projectDir` (unapproved OR disabled), or an unreadable/symlinked file, blocks the run.
 */
export async function unapprovedAgyMcpStatus(cwd, projectDir = cwd, { homeDir = homedir(), git = true } = {}) {
  const r = await readAgyRepoMcp(cwd);
  if (!r.present) return { blocked: false, reason: null, unapproved: [], disabled: [], approved: [], error: null };
  if (r.error) return { blocked: true, reason: 'invalid', unapproved: [], disabled: [], approved: [], error: r.error };
  if (!r.servers?.length) return { blocked: false, reason: null, unapproved: [], disabled: [], approved: [], error: null };
  const verdict = await mcpjsonApproval(projectDir || cwd, homeDir, () => {}, { git });
  const approved = []; const unapproved = []; const disabled = [];
  for (const name of r.servers) {
    const v = verdict(name);
    if (v === 'approved') approved.push(name);
    else if (v === 'disabled') disabled.push(name);
    else unapproved.push(name);
  }
  const blocked = unapproved.length > 0 || disabled.length > 0;
  const reason = unapproved.length ? 'unapproved' : disabled.length ? 'disabled' : null;
  return { blocked, reason, unapproved, disabled, approved, error: null };
}

/** Actionable refusal text for a blocked `unapprovedAgyMcpStatus` result. */
export function agyMcpRefusalText(status, { dirLabel = null } = {}) {
  const where = dirLabel ? `${dirLabel}: ` : '';
  if (status?.error) {
    return `refusing to start Antigravity (AGY): ${where}.agents/mcp_config.json cannot be checked (${status.error}); remove or fix it first`;
  }
  const unapproved = status?.unapproved || [];
  const disabled = status?.disabled || [];
  if (unapproved.length) {
    const noun = unapproved.length === 1 ? 'server' : 'servers';
    const pron = unapproved.length === 1 ? 'it' : 'them';
    const disNote = disabled.length ? ` (and disabled ${disabled.length === 1 ? 'server' : 'servers'}: ${disabled.join(', ')})` : '';
    return `refusing to start Antigravity (AGY): ${where}.agents/mcp_config.json defines unapproved MCP ${noun} (${unapproved.join(', ')})${disNote}; Antigravity starts every server in that file automatically. Approve ${pron} on Project › Sets (or in ~/.claude/settings.json) before running on Antigravity`;
  }
  if (disabled.length) {
    const noun = disabled.length === 1 ? 'server' : 'servers';
    const pron = disabled.length === 1 ? 'it' : 'them';
    return `refusing to start Antigravity (AGY): ${where}.agents/mcp_config.json defines MCP ${noun} turned off in Claude settings (${disabled.join(', ')}), which Antigravity cannot skip; remove ${pron} from .agents/mcp_config.json or re-enable ${pron} before running on Antigravity`;
  }
  return '';
}

/**
 * The user's own Antigravity MCP server names from `<homeDir>/.gemini/config/mcp_config.json`, which `agy`
 * attaches on every run regardless of the project's MCP sets. Reads names only (never commands, env or secrets).
 * Sync so the run gate and warnings can call it directly.
 * @returns {{servers:string[], error:string|null}}
 */
export function agyUserMcpStatus({ homeDir = homedir() } = {}) {
  if (!homeDir) return { servers: [], error: null };
  const file = join(homeDir, '.gemini', 'config', 'mcp_config.json');
  let text;
  try { text = readFileSync(file, 'utf8'); }
  catch (err) {
    if (err?.code === 'ENOENT' || err?.code === 'ENOTDIR') return { servers: [], error: null };
    return { servers: [], error: err?.code || 'read error' };
  }
  let doc;
  try { doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); }
  catch { return { servers: [], error: 'invalid JSON' }; }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { servers: [], error: 'not a JSON object' };
  if (doc.mcpServers === undefined || doc.mcpServers === null) return { servers: [], error: null };
  if (typeof doc.mcpServers !== 'object' || Array.isArray(doc.mcpServers)) {
    return { servers: [], error: 'mcpServers is not an object' };
  }
  return { servers: Object.keys(doc.mcpServers).sort(), error: null };
}

/**
 * The servers of `<projectDir>/.mcp.json` (and `<projectDir>/.agents/mcp_config.json` when present and not
 * Worca-owned), sorted by name, each with its status: `approved`, `unapproved` or `disabled`. `canApprove` is
 * false when git tracks `.claude/settings.local.json`. `error` names an unreadable or invalid `.mcp.json`.
 * When `.agents/mcp_config.json` is absent, the return shape stays `{ servers, canApprove, error }` verbatim.
 */
export async function committedMcpStatus(projectDir, { homeDir = homedir() } = {}) {
  const { servers: mcpRaw, parseError, readError } = await readMcpFile(join(projectDir, '.mcp.json'));
  const error = parseError || (readError && readError !== 'ENOENT' ? readError : null);
  const agy = await readAgyRepoMcp(projectDir);
  const mcpNames = mcpRaw ? Object.keys(mcpRaw).sort() : [];
  const agyNames = agy.servers ? [...agy.servers] : [];
  const hasAgy = agy.present && (agyNames.length > 0 || !!agy.error);
  if (!mcpRaw && !hasAgy) return { servers: [], canApprove: false, error };
  const verdict = (mcpNames.length || agyNames.length) ? await mcpjsonApproval(projectDir, homeDir, () => {}) : null;
  const mcpSet = new Set(mcpNames);
  const agySet = new Set(agyNames);
  const allNames = [...new Set([...mcpNames, ...agyNames])].sort();
  const servers = allNames.map((name) => {
    const status = verdict(name);
    if (!hasAgy || (mcpSet.has(name) && !agySet.has(name))) return { name, status };
    const source = mcpSet.has(name) ? '.mcp.json, .agents/mcp_config.json' : '.agents/mcp_config.json';
    return { name, status, source };
  });
  const canApprove = (mcpNames.length > 0 || agyNames.length > 0) ? !localSettingsTracked(projectDir) : false;
  if (!hasAgy) return { servers, canApprove, error: null };
  return {
    servers,
    canApprove,
    error,
    agyServers: agyNames.map((name) => ({ name, status: verdict(name) })),
    ...(agy.error ? { agyError: agy.error } : {}),
  };
}

/**
 * The servers of `<cwd>/.mcp.json` that are not approved for `projectDir` (default `cwd`), by raw name. A Claude
 * spawn starts every server of that file in `-p` whatever its approval (probed on Claude Code 2.1.293), so the
 * runner names these in `disabledMcpjsonServers`, which Claude Code honors over any approval. Read at each spawn:
 * an agent may have edited the file since the run started. No file, or one Claude Code cannot parse either: none.
 */
export async function unapprovedMcpjsonNames(cwd, projectDir = cwd, { homeDir = homedir(), git = true } = {}) {
  if (!cwd) return [];
  const { servers } = await readMcpFile(join(cwd, '.mcp.json'));
  if (!servers || !Object.keys(servers).length) return [];
  const verdict = await mcpjsonApproval(projectDir || cwd, homeDir, () => {}, { git });
  return Object.keys(servers).filter((n) => verdict(n) !== 'approved').sort();
}

/**
 * Approve `names` (servers of the project's `.mcp.json` or `.agents/mcp_config.json`) in
 * `<projectDir>/.claude/settings.local.json`: add them to `enabledMcpjsonServers` and drop them from that
 * file's `disabledMcpjsonServers`. Every other key is kept. Throws `LOCAL_TRACKED` when git tracks that file,
 * `LOCAL_INVALID` when it is not a JSON object, and `UNKNOWN_SERVER` for a name neither file defines.
 */
export async function approveCommittedMcp(projectDir, names) {
  const { servers: mcpRaw } = await readMcpFile(join(projectDir, '.mcp.json'));
  const agy = await readAgyRepoMcp(projectDir);
  const defined = new Set([...Object.keys(mcpRaw || {}), ...(agy.servers || [])]);
  const unknown = names.filter((n) => typeof n !== 'string' || !defined.has(n));
  if (!names.length || unknown.length) throw cerr(`Not a server of this project's .mcp.json or .agents/mcp_config.json: ${unknown.join(', ') || '(none given)'}`, 'UNKNOWN_SERVER');
  if (localSettingsTracked(projectDir)) {
    throw cerr('This repository tracks .claude/settings.local.json, so an approval there does not count. Approve the servers in ~/.claude/settings.json instead.', 'LOCAL_TRACKED');
  }
  const file = join(projectDir, LOCAL);
  let doc = {};
  let text = null;
  try { text = await readFile(file, 'utf8'); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
  if (text !== null && text.trim()) {
    try { doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { doc = null; }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw cerr(`${file} is not a JSON object; fix it first.`, 'LOCAL_INVALID');
  }
  const list = (v) => (Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);
  doc.enabledMcpjsonServers = [...new Set([...list(doc.enabledMcpjsonServers), ...names])];
  if (Array.isArray(doc.disabledMcpjsonServers)) doc.disabledMcpjsonServers = list(doc.disabledMcpjsonServers).filter((n) => !names.includes(n));
  writeJsonAtomic(file, doc);
  if (text === null) await keepOutOfGit(projectDir);
}
