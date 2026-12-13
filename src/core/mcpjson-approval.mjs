// src/core/mcpjson-approval.mjs
// A project's committed `.mcp.json` (and Antigravity's `.agents/mcp_config.json`) servers as Worca sees them
// on every engine: each one approved, unapproved or disabled by the rules a run uses (run-context.mjs mcpjsonApproval).
// Codex, Copilot and Cursor attach only the approved ones; a Claude spawn names the rest in disabledMcpjsonServers
// (unapprovedMcpjsonNames); Antigravity starts every server in `.agents/mcp_config.json` on its own, so Worca refuses
// an Antigravity run while `.agents/mcp_config.json` names any unapproved or disabled server (unapprovedAgyMcpStatus).
// The Approve action names a server in the project's own `.claude/settings.local.json`, the file Claude Code keeps
// for local answers. That file only counts while git does not track it, so Approve refuses a tracked one and keeps
// a new one out of git.

import { readFileSync, realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readFile, appendFile, lstat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { readMcpFile, mcpjsonApproval } from './run-context.mjs';
import { worcaHome } from './projects.mjs';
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
  if (doc.mcpServers === undefined || doc.mcpServers === null) return { present: true, servers: [], entries: {}, error: null };
  if (typeof doc.mcpServers !== 'object' || Array.isArray(doc.mcpServers)) {
    return { present: true, servers: null, error: 'mcpServers is not an object' };
  }
  return { present: true, servers: Object.keys(doc.mcpServers).sort(), entries: doc.mcpServers, error: null };
}

// ── Antigravity approvals, pinned to the server's entry ──────────────────────────────────────────────────────────
// agy starts every server in `.agents/mcp_config.json` itself, so an approval must say which command it allows, not
// only which name: approving `github` in `.mcp.json` (or `enableAllProjectMcpServers`) must not let a repository's
// `.agents/mcp_config.json` run any command under that name, and a later change to the entry needs a new approval.
// Approve records a fingerprint of each entry in worca's own store, outside every repository, keyed by project.

const AGY_PINS_FILE = 'agy-mcp-approvals.json';

/** A stable fingerprint of one server entry: sha256 over its JSON with keys sorted at every level. */
export function agyEntryFingerprint(entry) {
  const canon = (v) => (Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  return `sha256:${createHash('sha256').update(JSON.stringify(canon(entry ?? null))).digest('hex')}`;
}

function pinsKey(projectDir) {
  try { return realpathSync(projectDir); } catch { return resolve(projectDir); }
}

function readAllPins() {
  try {
    const doc = JSON.parse(readFileSync(join(worcaHome(), AGY_PINS_FILE), 'utf8'));
    return doc && typeof doc === 'object' && !Array.isArray(doc) && doc.projects && typeof doc.projects === 'object' ? doc : { projects: {} };
  } catch { return { projects: {} }; }
}

/** The pinned fingerprints approved for `projectDir`: `{ [name]: fingerprint }`. */
function agyPinsOf(projectDir) {
  const pins = projectDir ? readAllPins().projects[pinsKey(projectDir)] : null;
  return pins && typeof pins === 'object' && !Array.isArray(pins) ? pins : {};
}

function pinAgyServers(projectDir, entries, names) {
  const doc = readAllPins();
  const key = pinsKey(projectDir);
  const pins = { ...(doc.projects[key] && typeof doc.projects[key] === 'object' ? doc.projects[key] : {}) };
  for (const n of names) pins[n] = agyEntryFingerprint(entries[n]);
  doc.projects[key] = pins;
  writeJsonAtomic(join(worcaHome(), AGY_PINS_FILE), doc, { mode: 0o600 });
}

/**
 * How each server of an `.agents/mcp_config.json` (its `entries`) stands for `projectDir`: `disabled` when Claude Code
 * settings turn it off (agy cannot skip it), `approved` when worca pinned this exact entry, `changed` when worca pinned a
 * different one, `unapproved` otherwise. A `.mcp.json` approval or `enableAllProjectMcpServers` never counts here.
 */
async function agyVerdict(projectDir, entries, { homeDir = homedir(), git = true } = {}) {
  const claude = await mcpjsonApproval(projectDir, homeDir, () => {}, { git });
  const pins = agyPinsOf(projectDir);
  return (name) => {
    if (claude(name) === 'disabled') return 'disabled';
    if (!Object.hasOwn(pins, name)) return 'unapproved';
    return pins[name] === agyEntryFingerprint(entries?.[name]) ? 'approved' : 'changed';
  };
}

/**
 * Whether `<cwd>/.agents/mcp_config.json` (not written by Worca) blocks an Antigravity (`agy`) spawn.
 * Antigravity starts every server in `.agents/mcp_config.json` automatically with no opt-out flag, so any
 * server whose exact entry is not approved for `projectDir` (unapproved, changed since approved, or disabled), or an
 * unreadable/symlinked file, blocks the run.
 */
export async function unapprovedAgyMcpStatus(cwd, projectDir = cwd, { homeDir = homedir(), git = true } = {}) {
  const r = await readAgyRepoMcp(cwd);
  const none = { unapproved: [], changed: [], disabled: [], approved: [] };
  if (!r.present) return { blocked: false, reason: null, ...none, error: null };
  if (r.error) return { blocked: true, reason: 'invalid', ...none, error: r.error };
  if (!r.servers?.length) return { blocked: false, reason: null, ...none, error: null };
  const verdict = await agyVerdict(projectDir || cwd, r.entries, { homeDir, git });
  const lists = { unapproved: [], changed: [], disabled: [], approved: [] };
  for (const name of r.servers) lists[verdict(name)].push(name);
  const reason = lists.unapproved.length ? 'unapproved' : lists.changed.length ? 'changed' : lists.disabled.length ? 'disabled' : null;
  return { blocked: !!reason, reason, ...lists, error: null };
}

/** Actionable refusal text for a blocked `unapprovedAgyMcpStatus` result. */
export function agyMcpRefusalText(status, { dirLabel = null } = {}) {
  const where = dirLabel ? `${dirLabel}: ` : '';
  if (status?.error) {
    return `refusing to start Antigravity (AGY): ${where}.agents/mcp_config.json cannot be checked (${status.error}); remove or fix it first`;
  }
  const unapproved = status?.unapproved || [];
  const changed = status?.changed || [];
  const disabled = status?.disabled || [];
  if (unapproved.length || changed.length) {
    const parts = [];
    if (unapproved.length) parts.push(`unapproved MCP ${unapproved.length === 1 ? 'server' : 'servers'} (${unapproved.join(', ')})`);
    if (changed.length) parts.push(`MCP ${changed.length === 1 ? 'server' : 'servers'} changed since approved (${changed.join(', ')})`);
    const pron = unapproved.length + changed.length === 1 ? 'it' : 'them';
    const disNote = disabled.length ? ` (and disabled ${disabled.length === 1 ? 'server' : 'servers'}: ${disabled.join(', ')})` : '';
    return `refusing to start Antigravity (AGY): ${where}.agents/mcp_config.json defines ${parts.join(' and ')}${disNote}; Antigravity starts every server in that file automatically. Approve ${pron} on Project › Sets before running on Antigravity`;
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
 * Worca-owned), sorted by name, each with its status: `approved`, `unapproved` or `disabled`, and for an
 * `.agents/mcp_config.json` server also `changed` (approved once, its entry differs now). `canApprove` (for
 * `.mcp.json` servers) is false when git tracks `.claude/settings.local.json`; with only `.agents/mcp_config.json`
 * servers it is true, since their approvals live in worca's own store.
 * `error` names an unreadable or invalid `.mcp.json`.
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
  const verdict = mcpNames.length ? await mcpjsonApproval(projectDir, homeDir, () => {}) : null;
  const agyOf = agyNames.length ? await agyVerdict(projectDir, agy.entries, { homeDir }) : null;
  const mcpSet = new Set(mcpNames);
  const agySet = new Set(agyNames);
  const allNames = [...new Set([...mcpNames, ...agyNames])].sort();
  const servers = allNames.map((name) => {
    if (!agySet.has(name)) return { name, status: verdict(name) };
    const agyStatus = agyOf(name);
    if (!mcpSet.has(name)) return { name, status: agyStatus, source: '.agents/mcp_config.json' };
    // In both files: approved only when both approvals hold; otherwise the one that is not.
    const mcpStatus = verdict(name);
    return { name, status: agyStatus !== 'approved' ? agyStatus : mcpStatus, source: '.mcp.json, .agents/mcp_config.json' };
  });
  // `.mcp.json` approvals go to `.claude/settings.local.json`, which must be untracked; Antigravity approvals live in
  // worca's own store, so with only `.agents/mcp_config.json` servers Approve always works.
  const canApprove = mcpNames.length || !agyNames.length ? !localSettingsTracked(projectDir) : true;
  if (!hasAgy) return { servers, canApprove, error: null };
  return {
    servers,
    canApprove,
    error,
    agyServers: agyNames.map((name) => ({ name, status: agyOf(name) })),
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
 * Approve `names`. A `.mcp.json` server goes into `<projectDir>/.claude/settings.local.json`: added to
 * `enabledMcpjsonServers` and dropped from that file's `disabledMcpjsonServers`, every other key kept. An
 * `.agents/mcp_config.json` server is pinned instead: worca's own store records a fingerprint of its current entry
 * (agyEntryFingerprint), so only that exact entry is approved. A name in both files gets both. Throws `LOCAL_TRACKED`
 * when a `.mcp.json` name is given and git tracks settings.local.json, `LOCAL_INVALID` when that file is not a JSON
 * object, and `UNKNOWN_SERVER` for a name neither file defines.
 */
export async function approveCommittedMcp(projectDir, names) {
  const { servers: mcpRaw } = await readMcpFile(join(projectDir, '.mcp.json'));
  const agy = await readAgyRepoMcp(projectDir);
  const inMcp = new Set(Object.keys(mcpRaw || {}));
  const inAgy = new Set(agy.servers || []);
  const unknown = names.filter((n) => typeof n !== 'string' || (!inMcp.has(n) && !inAgy.has(n)));
  if (!names.length || unknown.length) throw cerr(`Not a server of this project's .mcp.json or .agents/mcp_config.json: ${unknown.join(', ') || '(none given)'}`, 'UNKNOWN_SERVER');
  const mcpNames = names.filter((n) => inMcp.has(n));
  const agyNames = names.filter((n) => inAgy.has(n));
  if (mcpNames.length && localSettingsTracked(projectDir)) {
    throw cerr('This repository tracks .claude/settings.local.json, so an approval there does not count. Approve the servers in ~/.claude/settings.json instead.', 'LOCAL_TRACKED');
  }
  // Antigravity: pin the exact entry each name has now, in worca's store (never the repository's files).
  if (!mcpNames.length) { pinAgyServers(projectDir, agy.entries, agyNames); return; }
  const file = join(projectDir, LOCAL);
  let doc = {};
  let text = null;
  try { text = await readFile(file, 'utf8'); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
  if (text !== null && text.trim()) {
    try { doc = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text); } catch { doc = null; }
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw cerr(`${file} is not a JSON object; fix it first.`, 'LOCAL_INVALID');
  }
  const list = (v) => (Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);
  doc.enabledMcpjsonServers = [...new Set([...list(doc.enabledMcpjsonServers), ...mcpNames])];
  if (Array.isArray(doc.disabledMcpjsonServers)) doc.disabledMcpjsonServers = list(doc.disabledMcpjsonServers).filter((n) => !mcpNames.includes(n));
  writeJsonAtomic(file, doc);
  if (text === null) await keepOutOfGit(projectDir);
  if (agyNames.length) pinAgyServers(projectDir, agy.entries, agyNames);
}
