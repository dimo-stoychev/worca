#!/usr/bin/env node
// src/core/mcp/api-bridge.mjs
// The API bridge (plans/api-servers-plan.md): the stdio MCP server every `api` registry copy runs, through the launcher
// (launch.mjs) like any stdio copy. It serves an API server definition's tools and turns each call into one HTTP
// request to the base URL's origin.
//   node api-bridge.mjs --def <WORCA_HOME>/mcp-api/<digest>.json --digest <digest>
// Env (declared by materializeCopy, handed over by the launcher): WORCA_API_URL the base URL; WORCA_API_H<n> one
// "Name: value" header each (the sign-in); WORCA_API_BASIC `user:password` for Basic; WORCA_API_OAUTH_ID and
// WORCA_API_OAUTH_SECRET for OAuth client credentials (the token URL and scopes are in the definition: the bridge
// fetches the access token, keeps it in memory only, renews it before it expires and once after a 401). Secrets
// arrive there and nowhere else: never in argv, never on stdout or stderr (every error text has them replaced by ••••).
//
// Newline-delimited JSON-RPC on stdio, no SDK (the pattern of mock-connector.mjs), so it starts in well under Ask's
// 60 s. Imports nothing from worca that reads WORCA_HOME or settings: the launcher gives it only the keep-list env.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listedApiTool } from './api-definition.mjs';
import { applyKeep, capText, AGENT_TEXT_MAX } from './api-trim.mjs';
import { useEnvProxy } from '../env-proxy.mjs';

export const API_BRIDGE_PATH = fileURLToPath(import.meta.url);
export const CALL_TIMEOUT_MS = 30_000;
export const RAW_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const ERROR_EXCERPT = 500;
export const MASK = '••••';
export const TOKEN_MAX_BYTES = 64 * 1024;
export const TOKEN_DEFAULT_LIFE_S = 3600;   // a token answer without expires_in
export const TOKEN_RENEW_MAX_MS = 60_000;   // renewed this long before it expires (at most a tenth of its life)
const PROTOCOLS = Object.freeze(['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25']);
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });

/** argv → { def, digest }. */
export function parseBridgeArgs(argv) {
  const out = { def: '', digest: '' };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if ((k === '--def' || k === '--digest') && i + 1 < argv.length) { out[k.slice(2)] = argv[i + 1]; i += 1; }
  }
  return out;
}

/** The definition in `text`, when its sha256 is `digest`; else throws. */
export function readDefinition(text, digest) {
  if (createHash('sha256').update(text).digest('hex') !== digest) throw new Error('the definition file does not match its digest; start it again from worca');
  const def = JSON.parse(text);
  if (!isObj(def) || def.type !== 'api' || !Array.isArray(def.tools)) throw new Error('not an API server definition');
  return def;
}

/**
 * The base URL and sign-in from the bridge's env: { base: URL, headers: [[name, value]], secrets: string[] }.
 * `secrets` = every value an error text must never show: each header value (and its part after a scheme word such as
 * Bearer), and each query value and password of the base URL. Throws on a base URL that is not https (http only for
 * loopback), as the resolver already checked.
 */
export function bridgeConfig(env) {
  const raw = String(env.WORCA_API_URL ?? '');
  let base;
  try { base = new URL(raw); } catch { throw new Error('WORCA_API_URL is not a URL'); }
  if (!(base.protocol === 'https:' || (base.protocol === 'http:' && LOOPBACK.has(base.hostname)))) throw new Error('the base URL must be https (http only for localhost)');
  const headers = [];
  const secrets = new Set();
  for (let i = 0; Object.hasOwn(env, `WORCA_API_H${i}`); i += 1) {
    const line = String(env[`WORCA_API_H${i}`]);
    const at = line.indexOf(': ');
    if (at < 1) continue;
    const value = line.slice(at + 2);
    headers.push([line.slice(0, at), value]);
    secrets.add(value);
    const word = value.indexOf(' ');
    if (word > 0) secrets.add(value.slice(word + 1));
  }
  // A Basic sign-in arrives as `user:password` and is encoded here, after any header of the same name.
  if (Object.hasOwn(env, 'WORCA_API_BASIC')) {
    const pair = String(env.WORCA_API_BASIC);
    const encoded = Buffer.from(pair, 'utf8').toString('base64');
    for (let i = headers.length - 1; i >= 0; i -= 1) if (headers[i][0].toLowerCase() === 'authorization') headers.splice(i, 1);
    headers.push(['Authorization', `Basic ${encoded}`]);
    secrets.add(encoded);
    secrets.add(pair);
    const colon = pair.indexOf(':');
    if (colon >= 0) secrets.add(pair.slice(colon + 1));
  }
  let oauth = null;
  if (Object.hasOwn(env, 'WORCA_API_OAUTH_ID') && Object.hasOwn(env, 'WORCA_API_OAUTH_SECRET')) {
    oauth = { clientId: String(env.WORCA_API_OAUTH_ID), clientSecret: String(env.WORCA_API_OAUTH_SECRET) };
    secrets.add(oauth.clientSecret);
    secrets.add(Buffer.from(`${encodeURIComponent(oauth.clientId)}:${encodeURIComponent(oauth.clientSecret)}`).toString('base64'));
  }
  for (const [, v] of base.searchParams) secrets.add(v);
  if (base.password) { secrets.add(base.password); secrets.add(decodeURIComponent(base.password)); }
  return { base, headers, ...(oauth ? { oauth } : {}), secrets: [...secrets].filter((s) => s.length >= 4).sort((a, b) => b.length - a.length) };
}

/**
 * OAuth 2.0 client credentials (RFC 6749 §4.4): `token()` answers { value } or { error, rejected? }. One token is kept
 * in memory and shared by concurrent calls; it is fetched again once it is within TOKEN_RENEW_MAX_MS (at most a tenth
 * of its life) of expiring, or after `invalidate()` (the API answered 401). The client authenticates with HTTP Basic;
 * a 400 or 401 to that is tried once more with the client ID and secret in the form body (client_secret_post).
 * Redirects are not followed, so the secret never leaves the token URL. `onToken(value)` sees each new token (masking).
 * @param {{ oauth: { tokenUrl: string, scopes?: string[] }, creds: { clientId: string, clientSecret: string },
 *   fetchImpl?: Function, timeoutMs?: number, now?: () => number, onToken?: (t: string) => void }} o
 */
export function createTokenSource({ oauth, creds, fetchImpl = globalThis.fetch, timeoutMs = CALL_TIMEOUT_MS, now = Date.now, onToken = () => {} }) {
  let cached = null;
  let pending = null;
  const host = (() => { try { return new URL(oauth.tokenUrl).host; } catch { return 'the token URL'; } })();
  const form = { grant_type: 'client_credentials', ...(oauth.scopes?.length ? { scope: oauth.scopes.join(' ') } : {}) };
  const basic = Buffer.from(`${encodeURIComponent(creds.clientId)}:${encodeURIComponent(creds.clientSecret)}`).toString('base64');
  const post = (inBody) => fetchImpl(oauth.tokenUrl, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', ...(inBody ? {} : { authorization: `Basic ${basic}` }) },
    body: new URLSearchParams(inBody ? { ...form, client_id: creds.clientId, client_secret: creds.clientSecret } : form).toString(),
  });
  const fetchToken = async () => {
    let res;
    try {
      res = await post(false);
      if (res.status === 400 || res.status === 401) {
        try { await res.body?.cancel(); } catch { /* gone */ }
        res = await post(true);
      }
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return { error: `sign-in failed: no answer from ${host} within ${Math.round(timeoutMs / 1000)} s` };
      return { error: `sign-in failed: the request to ${host} failed: ${err?.cause?.message || err?.message || err}` };
    }
    if (res.status >= 300 && res.status < 400) return { error: `sign-in failed: the token endpoint redirected (HTTP ${res.status}); not followed` };
    let text = '';
    try { ({ text } = await readCapped(res, TOKEN_MAX_BYTES)); } catch { /* an empty answer */ }
    if (res.status < 200 || res.status > 299) {
      return { error: `sign-in failed: the token endpoint answered HTTP ${res.status}`, ...([400, 401, 403].includes(res.status) ? { rejected: true } : {}) };
    }
    let j = null;
    try { j = JSON.parse(text); } catch { /* below */ }
    if (!isObj(j) || typeof j.access_token !== 'string' || !j.access_token) return { error: 'sign-in failed: the token endpoint sent no access_token' };
    if (j.token_type !== undefined && String(j.token_type).toLowerCase() !== 'bearer') return { error: `sign-in failed: the token type is ${String(j.token_type).slice(0, 20)}, not Bearer` };
    const life = Number(j.expires_in) > 0 ? Number(j.expires_in) * 1000 : TOKEN_DEFAULT_LIFE_S * 1000;
    onToken(j.access_token);
    cached = { value: j.access_token, renewAt: now() + life - Math.min(TOKEN_RENEW_MAX_MS, life / 10) };
    return { value: cached.value };
  };
  return {
    token() {
      if (cached && now() < cached.renewAt) return Promise.resolve({ value: cached.value });
      pending ??= fetchToken().finally(() => { pending = null; });
      return pending;
    },
    invalidate() { cached = null; },
  };
}

/** `text` with every secret replaced by ••••, also percent-encoded (a token echoed back in a URL). */
export function scrubber(secrets) {
  const forms = [...new Set(secrets.flatMap((s) => [s, encodeURIComponent(s)]))].sort((a, b) => b.length - a.length);
  return (text) => {
    let out = String(text ?? '');
    for (const s of forms) out = out.split(s).join(MASK);
    return out;
  };
}

/** Why an argument does not fit its input, or null. */
function argProblem(name, p, v) {
  const want = p.type;
  const ok = want === 'string' ? typeof v === 'string' || typeof v === 'number'
    : want === 'number' ? typeof v === 'number' && Number.isFinite(v)
      : want === 'integer' ? Number.isInteger(v)
        : want === 'boolean' ? typeof v === 'boolean'
          : want === 'array' ? Array.isArray(v)
            : isObj(v);
  if (!ok) return `${name} must be ${want === 'integer' ? 'an integer' : want === 'array' || want === 'object' ? `an ${want}` : `a ${want}`}`;
  if (p.enum && !p.enum.includes(v)) return `${name} must be one of ${p.enum.map((x) => JSON.stringify(x)).join(', ')}`;
  if (want === 'array' && p.in === 'query' && v.some((x) => x !== null && typeof x === 'object')) return `${name}: a query list holds texts, numbers or booleans`;
  return null;
}

/**
 * The HTTP request for one call: { method, url, headers, body } or { error }.
 * @param {object} tool  a definition tool
 * @param {object} args  the call's arguments
 * @param {{ base: URL, headers: Array<[string, string]> }} cfg
 */
export function buildRequest(tool, args, cfg) {
  const input = tool.input ?? {};
  const a = isObj(args) ? args : {};
  const unknown = Object.keys(a).filter((k) => !Object.hasOwn(input, k));
  if (unknown.length) return { error: `unknown input${unknown.length > 1 ? 's' : ''}: ${unknown.join(', ')}` };
  const missing = Object.entries(input).filter(([n, p]) => p.required && (a[n] === undefined || a[n] === null || a[n] === '')).map(([n]) => n);
  if (missing.length) return { error: `missing input${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}` };
  for (const [n, v] of Object.entries(a)) {
    if (v === undefined || v === null) continue;
    const bad = argProblem(n, input[n], v);
    if (bad) return { error: bad };
  }
  let path = tool.path;
  for (const [n, p] of Object.entries(input)) {
    if (p.in !== 'path') continue;
    const v = String(a[n]);
    if (v === '.' || v === '..') return { error: `${n} may not be . or ..` };
    path = path.split(`{${n}}`).join(encodeURIComponent(v));
  }
  const url = new URL(cfg.base.href);
  url.hash = '';
  url.pathname = `${cfg.base.pathname.replace(/\/+$/, '')}${path}`;
  const headers = { accept: 'application/json, text/plain;q=0.9, */*;q=0.5' };
  for (const [k, v] of cfg.headers) headers[k.toLowerCase()] = v;
  const body = {};
  let hasBody = false;
  for (const [n, p] of Object.entries(input)) {
    const v = a[n];
    if (v === undefined || v === null) continue;
    if (p.in === 'query') {
      for (const x of Array.isArray(v) ? v : [v]) url.searchParams.append(n, String(x));
    } else if (p.in === 'header') headers[n.toLowerCase()] = String(v);
    else if (p.in === 'body') { body[n] = v; hasBody = true; }
  }
  // One body input named "body" that is an object or a list is the whole body (an OpenAPI requestBody).
  const keys = Object.keys(body);
  const whole = keys.length === 1 && keys[0] === 'body' && input.body.in === 'body' && (input.body.type === 'object' || input.body.type === 'array');
  const payload = hasBody ? JSON.stringify(whole ? body.body : body) : undefined;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return { method: tool.method, url, headers, body: payload };
}

/** The body of `res`, at most `max` bytes: { text, cut }. */
async function readCapped(res, max) {
  if (!res.body) return { text: '', cut: false };
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > max) {
      chunks.push(value.subarray(0, max - size));
      size = max;
      cut = true;
      try { await reader.cancel(); } catch { /* gone */ }
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  return { text: Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString('utf8'), cut };
}

/** Send `req`, following at most MAX_REDIRECTS redirects on the same origin; a redirect to another origin is an error,
 *  so the sign-in never leaves the API's host. Returns the final Response. */
async function send(req, { fetchImpl, signal }) {
  let { method, url, body } = req;
  const headers = { ...req.headers };
  for (let hop = 0; ; hop += 1) {
    const res = await fetchImpl(url, { method, headers, body, redirect: 'manual', signal });
    if (![301, 302, 303, 307, 308].includes(res.status)) return res;
    const loc = res.headers.get('location');
    if (!loc) return res;
    try { await res.body?.cancel(); } catch { /* gone */ }
    const next = new URL(loc, url);
    if (next.origin !== url.origin) throw Object.assign(new Error(`the API redirected to another host (${next.host}); not followed, so the sign-in stays with ${url.host}`), { redirect: true });
    if (hop + 1 > MAX_REDIRECTS) throw new Error(`more than ${MAX_REDIRECTS} redirects`);
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method !== 'GET' && method !== 'HEAD')) {
      method = 'GET'; body = undefined; delete headers['content-type'];
    }
    url = next;
  }
}

/** What the model reads from a finished response. */
export function answerText(tool, { status, statusText, contentType, text, cut }, max = AGENT_TEXT_MAX) {
  if (tool.method === 'HEAD') return `HTTP ${status}${statusText ? ` ${statusText}` : ''}`;
  const looksJson = /json/i.test(contentType || '') || /^\s*[[{]/.test(text);
  if (looksJson && !cut) {
    try {
      const kept = applyKeep(JSON.parse(text), tool.keep);
      return capText(JSON.stringify(kept), max);
    } catch { /* not JSON after all: the text as it came */ }
  }
  const note = cut ? `\n… [the response was over ${RAW_MAX_BYTES / 1024 / 1024} MB; only its start was read]` : '';
  return capText(text, max) + note;
}

/**
 * The JSON-RPC handler: one message in, its answer out (a Promise; null for a notification).
 * @param {{ def: object, cfg: object, fetchImpl?: Function, timeoutMs?: number }} o
 */
export function createApiHandler({ def, cfg, fetchImpl = globalThis.fetch, timeoutMs = CALL_TIMEOUT_MS, now = Date.now }) {
  const tools = def.tools.filter((t) => !t.off);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const listed = tools.map(listedApiTool);
  const secrets = [...(cfg.secrets ?? [])];
  let scrub = scrubber(secrets);
  const tokens = def.oauth && cfg.oauth ? createTokenSource({ oauth: def.oauth, creds: cfg.oauth, fetchImpl, timeoutMs, now,
    onToken: (t) => { if (t.length >= 4 && !secrets.includes(t)) { secrets.push(t); scrub = scrubber(secrets); } } }) : null;
  const call = async (tool, args) => {
    const req = buildRequest(tool, args, cfg);
    if (req.error) return fail(req.error);
    let res;
    for (let attempt = 0; ; attempt += 1) {
      if (tokens) {
        const t = await tokens.token();
        if (t.error) return fail(scrub(t.error));
        req.headers.authorization = `Bearer ${t.value}`;
      }
      try {
        res = await send(req, { fetchImpl, signal: AbortSignal.timeout(timeoutMs) });
      } catch (err) {
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return fail(`no answer from ${req.url.host} within ${Math.round(timeoutMs / 1000)} s`);
        return fail(scrub(err?.redirect ? err.message : `the request to ${req.url.host} failed: ${err?.cause?.message || err?.message || err}`));
      }
      // A 401 with an OAuth token: the token may have been revoked or expired early. Fetch a new one and try once more.
      if (!(tokens && res.status === 401 && attempt === 0)) break;
      try { await res.body?.cancel(); } catch { /* gone */ }
      tokens.invalidate();
    }
    let body;
    try { body = await readCapped(res, RAW_MAX_BYTES); } catch (err) { return fail(scrub(`reading the answer failed: ${err?.message || err}`)); }
    if (res.status < 200 || res.status > 299) {
      const excerpt = body.text.replace(/\s+/g, ' ').trim().slice(0, ERROR_EXCERPT);
      return fail(scrub(`HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}${excerpt ? `: ${excerpt}` : ''}`));
    }
    return { content: [{ type: 'text', text: scrub(answerText(tool, { status: res.status, statusText: res.statusText, contentType: res.headers.get('content-type'), ...body })) }] };
  };
  return async (m) => {
    if (!isObj(m) || typeof m.method !== 'string') return null;
    if (m.id === undefined || m.id === null) return null;   // notifications/* are never answered
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') {
      const asked = isObj(m.params) && typeof m.params.protocolVersion === 'string' ? m.params.protocolVersion : '';
      return ok({ protocolVersion: PROTOCOLS.includes(asked) ? asked : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'worca-api-bridge', version: '1' } });
    }
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools: listed });
    if (m.method === 'tools/call') {
      const name = isObj(m.params) && typeof m.params.name === 'string' ? m.params.name : '';
      const tool = byName.get(name);
      if (!tool) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `unknown tool ${JSON.stringify(name.slice(0, 64))}` } };
      return ok(await call(tool, m.params.arguments));
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `method not found: ${String(m.method).slice(0, 64)}` } };
  };
}

function serve(argv = process.argv.slice(2), env = process.env) {
  const say = (msg) => process.stderr.write(`worca API bridge: ${msg}\n`);
  const a = parseBridgeArgs(argv);
  let def;
  let cfg;
  try {
    def = readDefinition(readFileSync(a.def, 'utf8'), a.digest);
    cfg = bridgeConfig(env);
  } catch (err) {
    say(err.code === 'ENOENT' ? `definition file missing (${a.def}); open Connectors and run Test to write it again` : err.message);
    process.exitCode = 1;
    return;
  }
  useEnvProxy({ env });
  const handle = createApiHandler({ def, cfg });
  const write = (r) => { if (r) process.stdout.write(`${JSON.stringify(r)}\n`); };
  createInterface({ input: process.stdin }).on('line', (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    for (const one of Array.isArray(m) ? m : [m]) {
      handle(one).then(write, (err) => say(`a call failed: ${scrubber(cfg.secrets)(err?.message || err)}`));
    }
  });
}

const isMain = () => { try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; } };
if (process.argv[1] && isMain()) serve();
