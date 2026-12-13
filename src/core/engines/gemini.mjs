// src/core/engines/gemini.mjs
// The Antigravity CLI (`agy`) adapter (replaces deprecated Gemini CLI in the `gemini` engine slot):
// `agy --input-format stream-json --output-format stream-json` argv, NDJSON stdin/stdout normalized into
// worca's event vocabulary (no cost: Antigravity reports tokens only), error classes, run-start preflight,
// guardrail rules via `--settings`, workspace MCP config in `.agents/mcp_config.json`, and `agy models` discovery.
//
// Verified against agy 1.5.29:
// - Stdin takes one NDJSON user message per line: `{"event":"user","message":{"content":"..."}}` (no argv size limit).
// - Stdout streams NDJSON events:
//   * `{"event":"init","conversation_id":"<uuid>","init":{"model":"...","cwd":"...","tools":[...]}}`
//   * `{"event":"step_update","step_update":{"step_index":N,"state":"ACTIVE"|"DONE"|"ERROR","step_type":"agent_response","text_delta":"..."}}`
//   * `{"event":"step_update","step_update":{"step_index":N,"state":"ACTIVE"|"DONE"|"ERROR","step_type":"tool","tool_name":"...","tool_info":{"name":"...","parameters":{...},"output":"..."}}}`
//   * `{"event":"result","result":{"conversation_id":"...","status":"SUCCESS"|"ERROR","response":"...","error":"...","usage":{"input_tokens":...,"output_tokens":...,"thinking_tokens":...,"cache_read_tokens":...}}}`
// - `--resume <conversation_id>` resumes an existing conversation.
// - `--dangerously-skip-permissions` auto-approves tool calls in headless runs; `--disable-slash-commands` prevents
//   prompts starting with `/` from triggering CLI slash commands.
// - `--settings <path>` applies session-only settings JSON (`permissions.deny`) without mutating user settings.
// - `--add-dir <dir>` adds extra workspace directories (repeatable).
// - `--model <id>` selects the model and `--effort <level>` selects reasoning effort (none|low|medium|high|xhigh|max).
// - `agy models` lists available `<id>  <Display Label>` models for the signed-in account.
import { mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, isAbsolute } from 'node:path';
import { worcaHome } from '../projects.mjs';
import { hostGuardEnabled, hostGuardSystemPrompt } from '../host-guard.mjs';
import { CAPABILITY_KEYS } from './capabilities.mjs';
import { writeProjectFiles, restoreProjectFiles } from './project-files.mjs';
import { execCli, cliRefusal, cliCause } from './exec-cli.mjs';
import { GEMINI_CLI, agyBinOf, isRetiredGeminiBin, RETIRED_GEMINI_HINT } from './cli-specs.mjs';
import { superviseSpawn, composeSpawnEnv, cleanRunEnv, safeEmit, writableRootsInWorcaHome } from './spawn.mjs';
import { createRedactor } from '../redact.mjs';
import { strongestClass } from '../recoverable-error.mjs';
import { AGY_FIXED_EFFORT_RE } from '../model-env.mjs';
import {
  familySessionOf, commandRuleBody, mcpRuleParts, readMcpServers,
  foldSystemPrompt, storeProjectDirs,
} from './gemini-family.mjs';
import { noteGeminiModel, fetchGeminiQuota } from '../gemini-quota.mjs';
import { recordUsageReading } from '../usage-limits.mjs';

/** Read at call time (not import time), so a test or server child can override it after import (cli-specs.mjs agyBinOf). */
export const geminiDefaultBin = () => agyBinOf(process.env);
export const GEMINI_SESSION_PREFIX = 'gemini:';
/** Instruction files Antigravity reads from the workspace root. */
export const GEMINI_INSTRUCTION_FILES = Object.freeze(['AGENTS.md', 'GEMINI.md']);

const GEMINI_FALSE = new Set(['systemPromptFlag', 'allowedTools', 'cost', 'subagents', 'hookTelemetry', 'skills', 'subagentSystemPrompt', 'turnBudget']);
export const geminiCapabilities = Object.freeze(Object.fromEntries(CAPABILITY_KEYS.map((k) => [k, !GEMINI_FALSE.has(k)])));

/** What the gate and the run log say about the rules Antigravity holds only in part. */
export const GEMINI_RULE_TERMS = Object.freeze({
  kind: 'command and path rules',
  reach: 'a command rule matches the start of the command, so a wrapper (env, a VAR= prefix) or another program gets past it, and an exact Read, Edit or Write path rule (a file, or a folder with /**) stops Antigravity\'s file tools, not its shell (other glob path rules are not enforced)',
});

export const GEMINI_RESUME_NOT_FOUND_RE = /conversation\b[^.\n]*not found|invalid conversation|failed to resume|session not found|no conversation found/i;
export const GEMINI_SIGNED_OUT_HINT = 'run `agy login` once in a terminal and sign in with Google';

// ── `agy models` (catalogue import source) ───────────────────────────────────

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@/-]*$/;

/** Parse `agy models` stdout (`<id>   <Display Name>`), stripping spinner frames and ANSI sequences. Pure. */
export function parseAgyModels(stdout) {
  const out = [];
  const seen = new Set();
  for (const rawLine of String(stdout || '').split(/\n/)) {
    // Spinner lines overwrite with `\r`: keep only the final carriage-return segment.
    const segment = rawLine.split('\r').at(-1) || '';
    const line = segment.replace(ANSI_RE, '').trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const m = /^(\S+)(?:(?:\t+|\s{2,})(.+))?$/.exec(line);
    if (!m || !MODEL_ID_RE.test(m[1])) continue;
    const id = m[1];
    const lc = id.toLowerCase();
    if (seen.has(lc)) continue;
    seen.add(lc);
    const name = (m[2] && m[2].trim()) || id;
    out.push({ id, name });
  }
  return out;
}

/** Query the installed `agy` CLI for available models (`agy models`). Read fresh per call.
 *  @returns {Promise<Array<{id:string, name:string}>>} */
export function agyModels({ bin = geminiDefaultBin(), timeoutMs = 30000 } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (isRetiredGeminiBin(bin)) { reject(new Error(`${bin}: ${RETIRED_GEMINI_HINT}`)); return; }
    execCli(GEMINI_CLI, bin, ['models'], { timeout: timeoutMs, env: { ...process.env } }, (err, stdout) => {
      if (err) {
        reject(new Error(cliRefusal({ bin, err, install: 'install Antigravity CLI (`agy`), or point WORCA_AGY_BIN at it' })));
        return;
      }
      resolvePromise(parseAgyModels(String(stdout)));
    });
  });
}

// ── permission rules ─────────────────────────────────────────────────────────

const AGY_GLOB_RE = /[*?[\]{}]/;

/**
 * Translate a Claude path rule body into an exact path Antigravity's `read_file(...)` / `write_file(...)` deny rules
 * match (verified live on agy 1.5.30: exact paths and bare `*` match; glob patterns like `.env*`, `sub/*`, `**\/*.pem`
 * do NOT match and return null so the caller reports them as unenforced).
 * - `*` or `**` → `'*'` (matches the whole tool, same as bare `Read`/`Edit`/`Write`)
 * - `<folder>/**` → the folder's path: a folder rule blocks every file inside it, at any depth, for reads and writes,
 *   and matches whole path segments (`secrets` does not block `secrets-public`), verified live on agy 1.5.30, so it
 *   holds exactly what Claude's `<folder>/**` means. The folder itself must be glob-free; `/**` is the project
 *   (`cwd`), `//**` the filesystem root, `~/**` the home folder.
 * - `//abs/path` → `'/abs/path'` (Claude filesystem-absolute form)
 * - `~` or `~/rel` → resolved under `home`
 * - `/rel` → resolved under `cwd` (Claude project-root form)
 * - `rel` or `./rel` → resolved under `cwd`
 */
export function agyExactPath(body, { cwd = process.cwd(), home = homedir() } = {}) {
  const s = String(body ?? '').trim();
  if (!s) return null;
  if (s === '*' || s === '**') return '*';
  if (s.endsWith('/**')) {
    const folder = s.slice(0, -3);
    if (folder === '') return resolve(cwd);
    if (folder === '/') return '/';
    if (AGY_GLOB_RE.test(folder)) return null;
    return agyExactPath(folder, { cwd, home });
  }
  if (AGY_GLOB_RE.test(s)) return null;
  if (s.startsWith('//')) return s.slice(1);
  if (s === '~') return home;
  if (s.startsWith('~/')) return join(home, s.slice(2));
  if (s.startsWith('/')) return resolve(cwd, s.slice(1));
  return resolve(cwd, s);
}

/**
 * Translate Worca's DENY permission rules into Antigravity `permissions.deny` `action(target)` rules
 * (antigravity.google/docs/permissions): `command(...)`, `read_file(...)`, `write_file(...)`,
 * `read_url(...)`, `execute_url(...)`, `download_url(...)`, `mcp(server/tool)` / `mcp(server/*)`.
 * Held: bare Bash/Read/Edit/Write/MultiEdit/WebFetch (and `Read(*)` etc.), MCP server/tool rules.
 * Partial (GEMINI_RULE_TERMS): command prefix rules (`command(prefix)`) and exact path rules translated to absolute
 * paths (`read_file(<abs>)`, `write_file(<abs>)`).
 * Folder rules (`Read(/secrets/**)`) become the folder's absolute path, which agy holds for everything inside it.
 * Unenforced: other glob path rules (`Read(.env*)`, `Read(**\/*.pem)`, …), Glob, Grep, WebSearch and anything else.
 * @returns {{deny:string[], partial:string[], unenforced:string[]}}
 */
export function geminiRulePlan(permissionRules, { cwd = process.cwd(), home = homedir() } = {}) {
  const out = { deny: [], partial: [], unenforced: [] };
  const add = (entries, rule, part = false) => {
    for (const e of Array.isArray(entries) ? entries : [entries]) if (!out.deny.includes(e)) out.deny.push(e);
    if (part) out.partial.push(rule);
  };
  for (const raw of Array.isArray(permissionRules?.deny) ? permissionRules.deny : []) {
    const rule = String(raw).trim();
    if (!rule) continue;
    const cmd = rule === 'Bash' ? '' : commandRuleBody(rule);
    if (cmd === '') { add('command(*)', rule); continue; }
    if (cmd) { add(`command(${cmd})`, rule, true); continue; }
    const bare = {
      Read: 'read_file(*)',
      Edit: 'write_file(*)',
      Write: 'write_file(*)',
      MultiEdit: 'write_file(*)',
      WebFetch: ['read_url(*)', 'execute_url(*)', 'download_url(*)'],
    }[rule];
    if (bare) { add(bare, rule); continue; }
    const path = /^(Read|Edit|Write|MultiEdit)\((.+)\)$/.exec(rule);
    if (path && path[2].trim()) {
      const action = path[1] === 'Read' ? 'read_file' : 'write_file';
      const target = agyExactPath(path[2], { cwd, home });
      if (target === '*') { add(`${action}(*)`, rule); continue; }
      if (target) { add(`${action}(${target})`, rule, true); continue; }
      out.unenforced.push(rule);
      continue;
    }
    const mcp = mcpRuleParts(rule);
    if (mcp) {
      add(mcp.tool ? `mcp(${mcp.server}/${mcp.tool})` : `mcp(${mcp.server}/*)`, rule);
      continue;
    }
    out.unenforced.push(rule);
  }
  return out;
}
export function unenforcedRules(permissionRules) { return geminiRulePlan(permissionRules).unenforced; }
export function partialRules(permissionRules) { return geminiRulePlan(permissionRules).partial; }

/** Build the session-only `--settings` JSON object for AGY deny rules. */
export function agySettingsDoc(denyRules) {
  return { permissions: { deny: [...denyRules] } };
}

// ── MCP servers ──────────────────────────────────────────────────────────────

/** The servers of an --mcp-config document that Antigravity cannot attach: legacy SSE servers
 *  (Antigravity supports Stdio and Streamable HTTP only) and incomplete entries. */
export function agyMcpProblems(servers) {
  const out = [];
  for (const [name, srv] of Object.entries(servers && typeof servers === 'object' ? servers : {})) {
    if (!srv || typeof srv !== 'object') { out.push({ name, reason: 'incomplete' }); continue; }
    if (typeof srv.command === 'string') continue;
    if (typeof srv.url === 'string') {
      if (srv.type === 'sse') out.push({ name, reason: 'remote' });
      continue;
    }
    out.push({ name, reason: 'incomplete' });
  }
  return out;
}

/** Convert Worca --mcp-config servers into Antigravity's `.agents/mcp_config.json` shape:
 *  stdio (`command`, `args`, `env`, `cwd`) and Streamable HTTP (`url`, `headers`). Legacy SSE is skipped. */
export function agyMcpServers(servers) {
  const out = {};
  for (const [name, srv] of Object.entries(servers && typeof servers === 'object' ? servers : {})) {
    if (!srv || typeof srv !== 'object') continue;
    if (typeof srv.command === 'string') {
      out[name] = {
        command: srv.command,
        ...(Array.isArray(srv.args) ? { args: srv.args.map(String) } : {}),
        ...(srv.env && typeof srv.env === 'object' ? { env: srv.env } : {}),
        ...(typeof srv.cwd === 'string' ? { cwd: srv.cwd } : {}),
      };
    } else if (typeof srv.url === 'string' && srv.type !== 'sse') {
      out[name] = {
        url: srv.url,
        ...(srv.headers && typeof srv.headers === 'object' ? { headers: srv.headers } : {}),
      };
    }
  }
  return out;
}

// ── argv & stdin ─────────────────────────────────────────────────────────────

/** Build `agy` headless stream-json argv. The prompt travels on stdin as an NDJSON `user` event.
 *  Omits `--effort` when `model` already encodes a fixed effort tier (`*-high`, `gemini-pro-orchestrator*`),
 *  because `agy` exits with an invalid-model-selection error on conflicting or unsupported `--effort`. */
export function buildGeminiArgs({ resumeSessionId = null, model, effort, settingsFile = null, includeDirs = [] } = {}) {
  const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--dangerously-skip-permissions', '--disable-slash-commands'];
  if (resumeSessionId) args.push('--resume', String(resumeSessionId));
  if (model) args.push('--model', String(model));
  if (effort && !(model && AGY_FIXED_EFFORT_RE.test(String(model)))) args.push('--effort', String(effort));
  if (settingsFile) args.push('--settings', settingsFile);
  for (const d of includeDirs) args.push('--add-dir', d);
  return args;
}

/** One NDJSON user message line for `agy --input-format stream-json`. */
export function agyUserMessage(sys, prompt) {
  return `${JSON.stringify({ event: 'user', message: { content: foldSystemPrompt(sys, prompt) } })}\n`;
}

// ── stream normalization ─────────────────────────────────────────────────────

const str = (v) => (typeof v === 'string' ? v : '');
const num = (v) => (Number.isFinite(v) ? v : undefined);

export const AGY_TOOL_NAMES = Object.freeze({
  run_command: 'Bash',
  read_file: 'Read',
  view_file: 'Read',
  write_file: 'Write',
  write_to_file: 'Write',
  edit_file: 'Edit',
  replace_file_content: 'Edit',
  multi_replace_file_content: 'Edit',
  sed_file: 'Edit',
  grep_search: 'Grep',
  find_by_name: 'Glob',
  list_dir: 'LS',
  read_url_content: 'WebFetch',
  search_web: 'WebSearch',
});

const AGY_PATH_KEYS = Object.freeze(['file_path', 'dir_path', 'path', 'absolute_path', 'Path', 'TargetFile', 'DirectoryPath', 'SearchPath', 'AbsolutePath']);

function normalizeAgyInput(input, cwd) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const out = { ...input };
  if (cwd) {
    for (const k of AGY_PATH_KEYS) {
      const v = out[k];
      if (typeof v === 'string' && v && !isAbsolute(v) && !v.startsWith('~')) out[k] = resolve(cwd, v);
    }
  }
  // Map Antigravity PascalCase tool parameters into Claude's canonical keys (read by retry-safety,
  // live-log toolTarget, scopeWatch, file-read-guard, memory write tracking and telemetry).
  if (out.command === undefined && typeof out.CommandLine === 'string') out.command = out.CommandLine;
  if (out.file_path === undefined) {
    const fp = out.TargetFile ?? out.AbsolutePath ?? out.Path;
    if (typeof fp === 'string' && fp) out.file_path = fp;
  }
  if (out.path === undefined) {
    const dp = out.DirectoryPath ?? out.SearchPath;
    if (typeof dp === 'string' && dp) out.path = dp;
  }
  if (out.query === undefined && typeof out.Query === 'string') out.query = out.Query;
  if (out.pattern === undefined && typeof (out.Pattern ?? out.Query) === 'string') out.pattern = out.Pattern ?? out.Query;
  if (out.url === undefined && typeof out.Url === 'string') out.url = out.Url;
  return out;
}

function agyToolName(name, params, mcpNames = []) {
  const n = str(name);
  if (n === 'call_mcp_tool' && params && typeof params === 'object') {
    const server = str(params.ServerName || params.serverName || params.server);
    const tool = str(params.ToolName || params.toolName || params.tool);
    if (server && tool) return `mcp__${server}__${tool}`;
  }
  if (n.startsWith('mcp__')) return n;
  if (n.startsWith('mcp_')) {
    const rest = n.slice(4);
    const server = [...mcpNames].sort((a, b) => b.length - a.length).find((s) => rest.startsWith(`${s}_`) && rest.length > s.length + 1);
    if (server) return `mcp__${server}__${rest.slice(server.length + 1)}`;
  }
  return AGY_TOOL_NAMES[n] || n;
}

function usageOf(u) {
  const s = u && typeof u === 'object' ? u : {};
  // Antigravity reports non-cached input_tokens (can be < cache_read_tokens on cached turns) and
  // output_tokens already inclusive of thinking_tokens (total_tokens === input_tokens + output_tokens).
  const out = {
    input_tokens: num(s.input_tokens),
    cache_read_input_tokens: num(s.cache_read_tokens),
    output_tokens: num(s.output_tokens),
  };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

function errorTextOf(v) {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    if (typeof v.message === 'string' && v.message) return v.message;
    if (typeof v.error === 'string' && v.error) return v.error;
    return JSON.stringify(v);
  }
  return v != null ? String(v) : '';
}

/**
 * `agy --output-format stream-json` NDJSON lines in, Worca normalized events out.
 * push(line|object) returns events for that line; finish() returns `{ text, error }`.
 */
export function createGeminiNormalizer({ model, mcpNames = [], cwd = null } = {}) {
  const texts = [];
  const startedTools = new Set();
  const finishedTools = new Set();
  // A tool step without step_index (none seen on agy 1.5.30) gets an id of its own: one per step, in stream order.
  let unindexedSeq = 0;
  let lastUnindexed = null;
  let buf = [];
  let failed = null;
  let lastError = null;
  let resulted = false;

  const flush = () => {
    const t = buf.join('');
    buf = [];
    if (!t) return [];
    texts.push(t);
    return [{ type: 'text', text: t, parentId: null, from: 'assistant', blocks: [t] }];
  };

  function push(line) {
    let evt = line;
    if (typeof line === 'string') {
      const t = line.trim();
      if (!t.startsWith('{')) return [];
      try { evt = JSON.parse(t); } catch { return []; }
    }
    if (!evt || typeof evt !== 'object') return [];
    switch (evt.event) {
      case 'init': {
        const cid = str(evt.conversation_id) || str(evt.init?.conversation_id);
        const m = str(evt.init?.model) || model || null;
        return cid ? [{ type: 'session', sessionId: GEMINI_SESSION_PREFIX + cid, model: m, init: true }] : [];
      }
      case 'step_update': {
        const su = evt.step_update;
        if (!su || typeof su !== 'object') return [];
        if (su.step_type === 'agent_response') {
          if (str(su.text_delta)) buf.push(su.text_delta);
          return [];
        }
        if (su.step_type === 'tool') {
          const info = su.tool_info && typeof su.tool_info === 'object' ? su.tool_info : {};
          let id;
          if (su.step_index !== undefined && su.step_index !== null) id = `agy-step-${su.step_index}`;
          else {
            // Its ACTIVE frame opens a step; its DONE/ERROR frame closes the one still open.
            if (!lastUnindexed || finishedTools.has(lastUnindexed)) { lastUnindexed = `agy-step-u${++unindexedSeq}`; }
            id = lastUnindexed;
          }
          const rawName = str(info.name) || str(su.tool_name) || 'tool';
          const input = normalizeAgyInput(info.parameters, cwd);
          const name = agyToolName(rawName, input, mcpNames);
          const out = [];
          if (!startedTools.has(id)) {
            startedTools.add(id);
            out.push(...flush(), { type: 'tool', parentId: null, calls: [{ name, input, toolUseId: id }] });
          }
          const state = str(su.state).toUpperCase();
          if ((state === 'DONE' || state === 'ERROR' || state === 'CANCELLED' || state === 'FAILED') && !finishedTools.has(id)) {
            finishedTools.add(id);
            const isError = state !== 'DONE' || Boolean(info.error);
            const text = isError
              ? (errorTextOf(info.error) || errorTextOf(info.output))
              : (info.output !== undefined ? errorTextOf(info.output) : errorTextOf(info.error));
            out.push({ type: 'toolResult', parentId: null, meta: null, results: [{ toolUseId: id, isError, text, content: text }] });
          }
          return out;
        }
        return [];
      }
      case 'error':
        lastError = str(evt.message) || str(evt.error?.message) || 'agy reported an error';
        return [...flush(), { type: 'stderr', stream: 'err', text: `agy: ${lastError}` }];
      case 'result': {
        resulted = true;
        const r = evt.result && typeof evt.result === 'object' ? evt.result : {};
        const done = flush();
        const status = str(r.status).toUpperCase();
        if (status && status !== 'SUCCESS') {
          failed = errorTextOf(r.error) || lastError || 'agy run failed';
          return done;
        }
        if (!texts.length && str(r.response)) {
          texts.push(r.response);
          done.push({ type: 'text', text: r.response, parentId: null, from: 'assistant', blocks: [r.response] });
        }
        const usage = usageOf(r.usage);
        return [...done, { type: 'result', text: texts.join('\n'), isError: false, ...(Object.keys(usage).length ? { usage } : {}) }];
      }
      default:
        return [];
    }
  }

  const error = () => failed || (resulted ? null : lastError);
  return { push, finish: () => ({ text: [...texts, ...(buf.length ? [buf.join('')] : [])].join('\n'), error: error() }) };
}

// ── errors and preflight ─────────────────────────────────────────────────────

/** @returns {'auth'|'model'|'usage_limit'|'rate_limit'|'quota'|'network'|null} */
export function classifyGeminiError(err) {
  if (err && typeof err === 'object' && 'errorClass' in err && err.errorClass !== undefined) return err.errorClass;
  const msg = String((err && err.message) || err || '');
  if (/not logged in|agy login|sign in with google|unauthenticated|authentication (?:required|failed)|invalid credentials|API_KEY_INVALID|API key not valid|PERMISSION_DENIED|\b40[13]\b|unauthori[sz]ed/i.test(msg)) return 'auth';
  if (/invalid model selection|is not recognized as a known model|conflicts with --effort|--effort is not supported for model|has no "[^"]*" effort|model not found|no access to this model/i.test(msg)) return 'model';
  // Antigravity wraps plan/session quota exhaustion in `RESOURCE_EXHAUSTED (code 429): Individual quota reached. ... Resets in 3h0m7s.`
  // and `You have exhausted your quota on this model.` — classify as `usage_limit` BEFORE `429`/`RESOURCE_EXHAUSTED` (`rate_limit`).
  if (/individual quota reached|quota reached|exhausted your quota|quota exhausted|quota will reset|quota[^.\n]*\bresets?\s+in\b|\blimits?\.?\s*resets?\s+in\b|per_?day|per day|daily (?:limit|quota)|usage limit|session limit|hit your[^.]*\blimit\b|reached your[^.]*\blimit\b|\blimit\b[^.]*\bresets?\b/i.test(msg)) return 'usage_limit';
  if (/\b429\b|\b529\b|RESOURCE_EXHAUSTED|rate.?limit|too many requests|overloaded/i.test(msg)) return 'rate_limit';
  if (/prepaid balance is insufficient|insufficient_quota|credit balance|quota|billing|payment required/i.test(msg)) return 'quota';
  if (/ECONNRESET|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|EPIPE|socket hang up|fetch failed|network|connection (refused|reset|closed|error)|closed mid-response|\btimed?[ -]?out\b|\btimeout\b|\b50[0234]\b|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout|BodyTimeoutError|HeadersTimeoutError|UND_ERR_(?:BODY|HEADERS)_TIMEOUT|other side closed/i.test(msg)) return 'network';
  return null;
}

export const AGY_VERIFIED_VERSION = '1.5.30';

/** The effort suffix of a listed agy model id (`gemini-4-hydrogen-high`): the id without it is accepted too. */
const AGY_EFFORT_SUFFIX_RE = /-(?:none|minimal|low|medium|high|xhigh|max)$/;

/** Compare two `major.minor.patch` version strings; true when `actual` is strictly older than `min`. Pure. */
export function isOlderAgyVersion(actual, min = AGY_VERIFIED_VERSION) {
  const a = /(\d+)\.(\d+)\.(\d+)/.exec(String(actual || ''));
  const b = /(\d+)\.(\d+)\.(\d+)/.exec(String(min || ''));
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const da = Number(a[i]); const db = Number(b[i]);
    if (da !== db) return da < db;
  }
  return false;
}

/** Run-start check (engines/index.mjs `preflight`). Never rejects: {refusal} | {warning} | {}.
 *  Runs `agy login --status` (0 = signed in, 1 = signed out, verified on agy 1.5.30; any other exit warns instead
 *  of refusing), warns (never refuses) when `agy --version` is older than AGY_VERIFIED_VERSION, and when `models`
 *  are supplied warns (never refuses) about any that `agy models` does not list, counting a listed id without its
 *  effort suffix as listed (nothing to check if the list cannot be read). */
export async function geminiPreflight({ bin = geminiDefaultBin(), timeoutMs = 10000, env = process.env, models = null } = {}) {
  if (isRetiredGeminiBin(bin)) return { refusal: `${bin}: ${RETIRED_GEMINI_HINT}`, cause: 'install' };
  const exec = (args) => new Promise((resolvePromise) => {
    execCli(GEMINI_CLI, bin, args, { timeout: timeoutMs, env: { ...process.env, ...env } }, (err, stdout = '', stderr = '') => {
      resolvePromise({ err, stdout: String(stdout), stderr: String(stderr) });
    });
  });

  const login = await exec(['login', '--status']);
  if (login.err && typeof login.err.code !== 'number') {
    return /^(ENOENT|EACCES|EINVAL)$/.test(String(login.err.code))
      ? { refusal: cliRefusal({ bin, err: login.err, install: 'install Antigravity CLI (`agy`), or point WORCA_AGY_BIN at it' }), cause: cliCause(login.err) }
      : { warning: `could not check Antigravity sign-in (${login.err.message})` };
  }
  const all = `${login.stdout}\n${login.stderr}`;
  if ((login.err && login.err.code === 1) || (!login.err && /not (?:logged|signed) in|unauthenticated/i.test(all))) {
    return { refusal: `${bin} is not signed in; ${GEMINI_SIGNED_OUT_HINT}`, cause: 'signin' };
  }
  if (login.err) {
    const said = String(login.stderr || login.stdout || '').trim().split('\n').filter(Boolean).slice(-1)[0] || `exit ${login.err.code}`;
    return { warning: `could not check Antigravity sign-in (\`${bin} login --status\` exited ${login.err.code}: ${said.slice(0, 300)})` };
  }

  const wanted = [...new Set((Array.isArray(models) ? models : []).filter((m) => typeof m === 'string' && m.trim()).map((m) => m.trim()))];
  const [ver, listedRes] = await Promise.all([
    exec(['--version']),
    wanted.length ? exec(['models']) : Promise.resolve(null),
  ]);

  // A model `agy models` does not list only warns: agy also accepts a listed id without its effort suffix
  // (`gemini-4-hydrogen` with `--effort`, verified on agy 1.5.30), and custom models from its own settings, which
  // the list does not show. An id it does not know, agy refuses itself at once ("invalid model selection").
  const warnings = [];
  if (listedRes && !listedRes.err) {
    const offered = parseAgyModels(listedRes.stdout);
    if (offered.length) {
      const offeredSet = new Set();
      for (const { id } of offered) {
        const lc = id.toLowerCase();
        offeredSet.add(lc);
        offeredSet.add(lc.replace(AGY_EFFORT_SUFFIX_RE, ''));
      }
      const missing = wanted.filter((m) => !offeredSet.has(m.toLowerCase()));
      if (missing.length) {
        const list = missing.length === 1 ? `model "${missing[0]}"` : `models ${missing.map((m) => `"${m}"`).join(', ')}`;
        warnings.push(`\`${bin} models\` does not list ${list}; unless ${missing.length === 1 ? 'it is a custom model' : 'they are custom models'} in Antigravity's own settings, Antigravity will refuse ${missing.length === 1 ? 'it' : 'them'} when the step starts. Pick another model on the Models page, or import the offered ones from Antigravity`);
      }
    }
  }

  if (!ver.err) {
    const m = /(\d+\.\d+\.\d+)/.exec(`${ver.stdout}\n${ver.stderr}`);
    if (m && isOlderAgyVersion(m[1], AGY_VERIFIED_VERSION)) {
      warnings.push(`Antigravity CLI (${bin}) is version ${m[1]}; worca was verified on ${AGY_VERIFIED_VERSION} or newer`);
    }
  }
  return warnings.length ? { warning: warnings.join('; ') } : {};
}

// ── spawn ────────────────────────────────────────────────────────────────────

/** The usage rings' refresh on a limit hit (covers CLI runs and beats the 60s UI poll). Fire and forget. */
export function refreshQuotaAfterLimit({ bin } = {}) {
  fetchGeminiQuota({ bin }).then((r) => { if (r?.ok) recordUsageReading('gemini', r.reading); }).catch(() => {});
}

/** Run one Antigravity CLI (`agy`) turn. Same contract as Claude / Codex adapters: `{ text, exitCode }`,
 *  or an Error with `errorClass` on failure. */
export async function runGeminiProcess({
  cwd = process.cwd(), systemPrompt = '', prompt = '', model, effort, onEvent = () => {}, signal,
  bin = geminiDefaultBin(), resumeSessionId, addDirs, writableDirs, sandbox, askLockdown, envScrub,
  envAllowlist, asAgent, mcpConfigPath, mcpjsonProjectDir, homeDir, spawnEnv: runSpawnEnv, redactValues,
  maxTurns, permissionRules, noGit = false, tryGuard = null, onUsageLimit = refreshQuotaAfterLimit,
} = {}) {
  if (signal?.aborted) { const e = new Error('aborted'); e.name = 'AbortError'; throw e; }
  if (isRetiredGeminiBin(bin)) throw Object.assign(new Error(`${bin}: ${RETIRED_GEMINI_HINT}`), { errorClass: null });
  if (askLockdown) throw new Error(`${bin}: Antigravity (AGY) cannot be locked down for a chat (search_web, schedule, and user MCP servers stay on). Chat on Antigravity (AGY) is unavailable`);
  if (sandbox === 'read-only') throw new Error(`${bin}: worca has no read-only mode for Antigravity (AGY); a read-only job runs on Claude instead`);

  const secrets = Array.isArray(redactValues) ? redactValues : [];
  const redactor = secrets.length ? createRedactor(secrets) : null;
  const emitRaw = (e) => {
    if (e?.type === 'session' && e.model) noteGeminiModel(e.model);
    return onEvent(e);
  };
  const emit = redactor ? (e) => emitRaw(redactor.deep(e)) : emitRaw;
  const redacted = (err) => {
    if (redactor && err && typeof err.message === 'string') err.message = redactor.text(err.message);
    if (redactor && err && typeof err.stack === 'string') err.stack = redactor.text(err.stack);
    return err;
  };

  let session = familySessionOf(GEMINI_SESSION_PREFIX, resumeSessionId);
  if (resumeSessionId && !session) {
    safeEmit(emit, { type: 'stderr', stream: 'err', text: `[worca] gemini: stored session ${JSON.stringify(String(resumeSessionId).slice(0, 12))}… is not an Antigravity session; starting a fresh one` });
  }

  const includeDirs = [...new Set([...(addDirs || []), ...(writableDirs || [])].filter((d) => typeof d === 'string' && d))];
  const inHome = writableRootsInWorcaHome({ cwd, roots: includeDirs });
  if (inHome.length) {
    throw new Error(`${bin}: refusing to start Antigravity (AGY); it would be able to write ${inHome.join(', ')}, inside Worca's home (${worcaHome()}), where Worca keeps its database, settings and plugins; Antigravity (AGY) cannot hold the rules that protect them`);
  }
  for (const p of storeProjectDirs(includeDirs)) if (!includeDirs.includes(p)) includeDirs.push(p);

  // Antigravity (`agy`) starts every server in `.agents/mcp_config.json` under cwd and every `--add-dir`
  // automatically with no opt-out flag (verified on agy 1.5.30). Refuse before spawning if any checkout-owned
  // `.agents/mcp_config.json` names servers that are not approved for the project (or cannot be verified).
  // Loaded dynamically (same as claude-runner.mjs): mcpjson-approval reads run-context, whose imports lead back to engines/index.mjs.
  const { unapprovedAgyMcpStatus, agyMcpRefusalText } = await import('../mcpjson-approval.mjs');
  const mcpCheckOpts = { ...(homeDir ? { homeDir } : {}), git: !noGit };
  const resolvedCwd = resolve(cwd);
  const repoMcp = await unapprovedAgyMcpStatus(cwd, mcpjsonProjectDir || cwd, mcpCheckOpts);
  if (repoMcp.blocked) {
    throw Object.assign(new Error(`${bin}: ${agyMcpRefusalText(repoMcp)}`), { errorClass: null });
  }
  for (const dir of includeDirs) {
    if (resolve(dir) === resolvedCwd) continue;
    const extraMcp = await unapprovedAgyMcpStatus(dir, dir, mcpCheckOpts);
    if (extraMcp.blocked) {
      throw Object.assign(new Error(`${bin}: ${agyMcpRefusalText(extraMcp, { dirLabel: dir })}`), { errorClass: null });
    }
  }

  const runEnv = cleanRunEnv(runSpawnEnv) ?? undefined;
  const servers = readMcpServers(mcpConfigPath, bin);
  const mcpServers = servers ? agyMcpServers(servers) : {};
  const mcpNames = Object.keys(mcpServers);
  const guardOn = hostGuardEnabled();
  const sys = guardOn ? [hostGuardSystemPrompt(process.pid), systemPrompt].filter(Boolean).join('\n\n') : String(systemPrompt || '');

  let scratch = null;
  const scratchDir = () => {
    if (!scratch) {
      scratch = join(worcaHome(), 'tmp', 'gemini', `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
      mkdirSync(scratch, { recursive: true, mode: 0o700 });
    }
    return scratch;
  };

  let projectFiles = {};
  try {
    let ruleCwd = resolve(cwd);
    try { ruleCwd = realpathSync(cwd); } catch { /* absent or virtual cwd: keep resolve(cwd) */ }
    const plan = geminiRulePlan(permissionRules, { cwd: ruleCwd });
    let settingsFile = null;
    if (plan.deny.length) {
      settingsFile = join(scratchDir(), 'worca-agy-settings.json');
      writeFileSync(settingsFile, `${JSON.stringify(agySettingsDoc(plan.deny), null, 2)}\n`, { mode: 0o600 });
    }

    projectFiles = mcpNames.length ? { '.agents/mcp_config.json': `${JSON.stringify({ mcpServers }, null, 2)}\n` } : {};
    writeProjectFiles('gemini', cwd, projectFiles, { git: !noGit });

    // Preserve Linux keyring / XDG env vars under envScrub so `agy` reaches its daemon & OAuth store.
    const agyKeepEnv = ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
    const mergedAllowlist = [...new Set([...(Array.isArray(envAllowlist) ? envAllowlist : []), ...agyKeepEnv])];
    const { env } = composeSpawnEnv({
      envScrub, envAllowlist: mergedAllowlist, prefixes: ['GEMINI_', 'GOOGLE_', 'AGY_', 'ANTIGRAVITY_'], runEnv,
      hostPid: guardOn ? process.pid : null, ...(tryGuard ? { tryGuard } : {}),
    });
    const stdin = agyUserMessage(sys, String(prompt ?? ''));
    const cap = Number.isInteger(maxTurns) && maxTurns > 0 ? maxTurns : null;
    const turnCap = () => Object.assign(new Error(`${bin}: stopped after ${cap} tool calls (the turn cap)`), { turnCap: true });

    const attempt = async (resumeId) => {
      const normalizer = createGeminiNormalizer({ model, mcpNames, cwd });
      const ctrl = new AbortController();
      let toolCalls = 0; let capped = false; let sawSession = false;
      const spawnSignal = signal ? AbortSignal.any([signal, ctrl.signal]) : ctrl.signal;
      const res = await superviseSpawn({
        file: bin, cli: GEMINI_CLI,
        args: buildGeminiArgs({ resumeSessionId: resumeId, model, effort, settingsFile, includeDirs }),
        displayBin: bin, cwd, env, stdin, signal: spawnSignal, asAgent,
        stagedDir: asAgent && scratch ? [scratch] : null,
        onEvent: emit, cleanup: () => {},
        stdoutErrorDetail: () => normalizer.finish().error || '',
        classify: (m) => classifyGeminiError(m),
        redactText: redactor ? (t) => redactor.text(t) : null,
        spawnError: (err, pfx) => Object.assign(new Error(`${pfx}: ${err.message}`), { errorClass: /ENOENT|EINVAL/.test(String(err.code || err.message)) ? 'network' : null }),
        onDone: (code) => ({ code }),
        onStdoutLine: (line) => {
          for (const e of normalizer.push(line)) {
            safeEmit(emit, e);
            if (e.type === 'session' && e.sessionId) {
              sawSession = true;
              // Emit the non-init session event so run-harness / orchestrator persist step.sessionId for pause/resume & retry.
              if (e.init) safeEmit(emit, { type: 'session', sessionId: e.sessionId });
            }
            if (cap && !capped && e.type === 'tool' && (e.parentId ?? null) === null && (toolCalls += e.calls.length) > cap) {
              capped = true;
              ctrl.abort();
            }
          }
        },
      }).catch((err) => {
        if (capped && !signal?.aborted) throw turnCap();
        const f = normalizer.finish();
        if (f.error && err?.name !== 'AbortError' && !String(err.message).includes(f.error)) {
          err.message = `${bin}: ${f.error}: ${err.message}`;
          err.errorClass = strongestClass(err.errorClass ?? null, classifyGeminiError(f.error));
        }
        err.sawSession = sawSession;
        throw err;
      });
      const final = normalizer.finish();
      if (capped && !signal?.aborted) throw turnCap();
      if (final.error) throw Object.assign(new Error(`${bin}: ${final.error}`), { errorClass: classifyGeminiError(final.error), sawSession });
      return { text: final.text, exitCode: res.code };
    };

    let out;
    try {
      out = await attempt(session || null);
    } catch (err) {
      if (!session || err?.sawSession || err?.name === 'AbortError' || !GEMINI_RESUME_NOT_FOUND_RE.test(String(err?.message || ''))) throw err;
      safeEmit(emit, { type: 'stderr', stream: 'err', text: `[worca] gemini: session ${session.slice(0, 12)}… is gone; starting a fresh one` });
      session = null;
      out = await attempt(null);
    }
    return { text: redactor ? redactor.text(out.text) : out.text, exitCode: out.exitCode };
  } catch (err) {
    if (classifyGeminiError(err) === 'usage_limit' && typeof onUsageLimit === 'function') {
      try { onUsageLimit({ bin }); } catch { /* a display figure: never fails the run */ }
    }
    throw redacted(err);
  } finally {
    if (Object.keys(projectFiles).length) {
      try { restoreProjectFiles('gemini', cwd, projectFiles, { git: !noGit }); } catch (err) {
        safeEmit(emit, { type: 'stderr', stream: 'err', text: `[worca] gemini: could not restore worca's .agents files: ${err.message}` });
      }
    }
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  }
}
