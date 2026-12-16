// src/core/mcp/api-curl.mjs
// Candidate tools from pasted curl calls (plans/api-servers-plan.md, part 2): the same { base, auth, operations } shape
// as operationsOf in api-import.mjs, for draftDefinition. Each call's literal values become typed inputs, never
// stored values: a sign-in header, a user:password or a secret-named query parameter becomes the sign-in (an empty
// secret field), and its value is dropped. Pure; nothing is run.

import { QUERY_SECRET_RE, SECRET_NAME_RE } from '../mcp-secrets.mjs';
import { cleanText, draftFrom, toolNameFor } from './api-import.mjs';
import { defaultChangesData, API_PARAM_MAX, API_TOOL_MAX } from './api-definition.mjs';

export const CURL_MAX_CALLS = 100;
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD']);
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;
const HEADER_NAME_RE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const DROPPED_HEADERS = new Set(['accept', 'content-type', 'content-length', 'host', 'user-agent', 'connection', 'accept-encoding', 'cookie', 'proxy-authorization']);
// Options that take a value worca has no use for: their value is skipped with them.
const VALUE_OPTIONS = new Set(['-o', '--output', '-A', '--user-agent', '-e', '--referer', '-b', '--cookie', '-c', '--cookie-jar',
  '-m', '--max-time', '--connect-timeout', '-x', '--proxy', '--cacert', '--cert', '--key', '-w', '--write-out', '--retry', '-K', '--config']);

/** Shell words of one command line: '…' literal, "…" with \" \\ \$ escapes, \ escapes outside quotes. */
export function shellWords(line) {
  const words = [];
  let cur = '';
  let inWord = false;
  let q = null;
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i];
    if (q === "'") { if (c === "'") q = null; else cur += c; continue; }
    if (q === '"') {
      if (c === '"') q = null;
      else if (c === '\\' && /["\\$`]/.test(line[i + 1] ?? '')) cur += line[++i];
      else cur += c;
      continue;
    }
    if (c === "'" || c === '"') { q = c; inWord = true; continue; }
    if (c === '\\') { if (i + 1 < line.length) { cur += line[++i]; inWord = true; } continue; }
    if (/\s/.test(c)) { if (inWord) { words.push(cur); cur = ''; inWord = false; } continue; }
    cur += c;
    inWord = true;
  }
  if (inWord) words.push(cur);
  return words;
}

/** The curl commands in pasted text: lines joined at a trailing \ (or ^ / ` of Windows shells), one command per `curl`. */
export function curlCommands(text) {
  const joined = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\\^`]\n/g, ' ');
  return joined.split('\n').map((l) => l.trim().replace(/^\$\s+/, '')).filter((l) => /^curl(\.exe)?\s/.test(l)).slice(0, CURL_MAX_CALLS);
}

/** One curl command as { method, url, headers: [[name, value]], data, user } or { error }. */
export function parseCurl(words) {
  const out = { method: '', url: '', headers: [], data: null, user: null, get: false };
  for (let i = 1; i < words.length; i += 1) {
    const w = words[i];
    const next = () => words[++i] ?? '';
    if (w === '-X' || w === '--request') out.method = next().toUpperCase();
    else if (w.startsWith('-X') && w.length > 2) out.method = w.slice(2).toUpperCase();
    else if (w === '-H' || w === '--header') {
      const h = next();
      const at = h.indexOf(':');
      if (at > 0) out.headers.push([h.slice(0, at).trim(), h.slice(at + 1).trim()]);
    } else if (['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--json'].includes(w)) {
      const d = next();
      out.data = out.data === null ? d : `${out.data}&${d}`;
      if (w === '--json') out.headers.push(['Content-Type', 'application/json']);
    } else if (w === '--data-urlencode') { const d = next(); out.data = out.data === null ? d : `${out.data}&${d}`; }
    else if (w === '-u' || w === '--user') out.user = next();
    else if (w === '-G' || w === '--get') out.get = true;
    else if (w === '-I' || w === '--head') out.method = 'HEAD';
    else if (w === '--url') out.url = next();
    else if (VALUE_OPTIONS.has(w)) next();
    else if (w.startsWith('-')) continue;
    else if (!out.url) out.url = w;
  }
  if (!out.url) return { error: 'no URL' };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(out.url)) { if (!/^https?:\/\//i.test(out.url)) return { error: 'only http(s) URLs can be tools' }; }
  else out.url = `https://${out.url}`;   // curl's own default for a bare host
  try { out.url = new URL(out.url); } catch { return { error: 'not a valid URL' }; }
  if (!out.method) out.method = out.data !== null && !out.get ? 'POST' : 'GET';
  if (!METHODS.has(out.method)) return { error: `method ${cleanText(out.method, 10)} is not one worca sends` };
  return out;
}

const typeOf = (v) => (typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number')
  : Array.isArray(v) ? 'array' : v && typeof v === 'object' ? 'object' : 'string');
/** A literal query value's type: digits read as an integer, true/false as a boolean, else text. */
const queryType = (v) => (/^-?\d{1,15}$/.test(v) ? 'integer' : /^(true|false)$/.test(v) ? 'boolean' : 'string');

/**
 * Candidate tools from pasted curl calls, in the shape draftDefinition takes.
 * @returns {{ ok: boolean, errors?: string[], base, auth, operations, warnings }}
 */
export function curlOperations(text) {
  const commands = curlCommands(text);
  if (!commands.length) return { ok: false, errors: ['no curl command found (each starts with "curl")'] };
  const warnings = [];
  const warn = (m) => { if (!warnings.includes(m)) warnings.push(m); };
  let origin = null;
  let basePath = null;
  let auth = null;
  const calls = [];
  commands.forEach((line, n) => {
    const c = parseCurl(shellWords(line));
    if (c.error) { warn(`call ${n + 1}: ${c.error}; left out`); return; }
    if (!(c.url.protocol === 'https:' || (c.url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(c.url.hostname)))) {
      warn(`call ${n + 1}: ${c.url.protocol}//${c.url.host} is not https; left out`); return;
    }
    if (origin && c.url.origin !== origin) { warn(`call ${n + 1}: another host (${c.url.host}) than the first call's; left out`); return; }
    origin ??= c.url.origin;
    const segs = c.url.pathname.split('/').filter(Boolean);
    basePath = basePath === null ? segs : basePath.slice(0, basePath.findIndex((s, i) => segs[i] !== s) < 0 ? basePath.length : basePath.findIndex((s, i) => segs[i] !== s));
    calls.push({ c, segs, n });
  });
  if (!calls.length) return { ok: false, errors: warnings.length ? warnings : ['no usable curl command'] };
  // A one-call paste keeps its whole path as the tool's; the shared prefix of several is the base URL's path.
  if (calls.length === 1) basePath = [];

  // The sign-in, in importSpec's shape: { fields, headers, query: [[param, key]], basic }. One Authorization (Bearer or
  // Basic) plus any number of secret-named headers and query parameters, each its own secret field.
  const kinds = new Set();
  const keyFor = (base) => {
    let k = base;
    for (let i = 2; auth.fields.some((f) => f.key === k); i += 1) k = `${base}${i}`;
    return k;
  };
  const signIn = (kind, add) => {
    if (kinds.has(kind)) return;
    if ((kind === 'basic' && kinds.has('bearer')) || (kind === 'bearer' && kinds.has('basic'))) { warn('the calls sign in in different ways; only the first is kept'); return; }
    kinds.add(kind);
    auth ??= { fields: [], headers: {}, query: [], basic: null };
    add();
  };
  const basicIn = () => signIn('basic', () => {
    const user = keyFor('username');
    const password = keyFor('password');
    auth.fields.push({ key: user, label: 'User', required: true }, { key: password, label: 'Password', secret: true, required: true });
    auth.basic = { user: { field: user }, password: { field: password } };
  });
  const operations = calls.map(({ c, segs, n }) => {
    const path = `/${segs.slice(basePath.length).join('/')}`;
    const input = {};
    for (const [k, v] of c.url.searchParams) {
      if (QUERY_SECRET_RE.test(k)) {
        signIn(`query:${k}`, () => { const key = keyFor('key'); auth.fields.push({ key, label: cleanText(k, 40), secret: true, required: true }); auth.query.push([k, key]); });
        continue;
      }
      if (!PARAM_NAME_RE.test(k) || Object.hasOwn(input, k)) continue;
      input[k] = { in: 'query', type: queryType(v) };
    }
    if (c.user !== null) basicIn();
    for (const [name, value] of c.headers) {
      const lower = name.toLowerCase();
      if (lower === 'authorization') {
        const scheme = value.split(' ')[0].toLowerCase();
        if (scheme === 'basic') basicIn();
        else {
          signIn('bearer', () => {
            const key = keyFor('token');
            auth.fields.push({ key, label: 'Bearer token', secret: true, required: true });
            auth.headers.Authorization = { field: key, prefix: `${scheme === 'token' ? 'Token' : 'Bearer'} ` };
          });
        }
        continue;
      }
      if (DROPPED_HEADERS.has(lower) || !HEADER_NAME_RE.test(name)) continue;
      if (SECRET_NAME_RE.test(name)) {
        signIn(`header:${lower}`, () => { const key = keyFor('key'); auth.fields.push({ key, label: cleanText(name, 40), secret: true, required: true }); auth.headers[name] = { field: key }; });
        continue;
      }
      if (PARAM_NAME_RE.test(name) && !Object.hasOwn(input, name)) input[name] = { in: 'header', type: 'string' };
    }
    if (c.data !== null && c.method !== 'GET' && c.method !== 'HEAD') {
      let body;
      try { body = JSON.parse(c.data); } catch { body = undefined; }
      if (body && typeof body === 'object' && !Array.isArray(body)) {
        for (const [k, v] of Object.entries(body).slice(0, API_PARAM_MAX)) {
          if (PARAM_NAME_RE.test(k) && !Object.hasOwn(input, k)) input[k] = { in: 'body', type: typeOf(v) };
        }
      } else if (Array.isArray(body)) input.body = { in: 'body', type: 'array', required: true, description: 'The request body, as JSON.' };
      else warn(`call ${n + 1}: its body is not JSON, which worca does not send; the body was left out`);
    }
    // A number in the path (an id) becomes an input, so the tool works for any id.
    let idCount = 0;
    const templ = path.split('/').map((seg) => {
      if (!/^\d+$|^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return seg;
      idCount += 1;
      const name = idCount === 1 ? 'id' : `id${idCount}`;
      input[name] = { in: 'path', type: 'string', required: true };
      return `{${name}}`;
    }).join('/');
    return {
      id: `${c.method} ${templ}`, method: c.method, path: templ === '/' ? '/' : templ.replace(/\/$/, ''),
      name: toolNameFor({ method: c.method.toLowerCase(), path: templ }),
      description: `${c.method} ${templ}`, tag: '', deprecated: false, changesData: defaultChangesData(c.method), input,
    };
  });
  // Two calls of the same method and path (different ids) are one tool.
  const seen = new Set();
  const unique = operations.filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)));
  const names = new Map();
  for (const o of unique) {
    const k = o.name;
    const i = (names.get(k) ?? 0) + 1;
    names.set(k, i);
    if (i > 1) o.name = `${k.slice(0, 45)}_${i}`;
  }
  if (auth) warn('the sign-in value was not kept: fill it in on each set');
  const url = `${origin}${basePath.length ? `/${basePath.join('/')}` : ''}`;
  return { ok: true, base: { url, fields: [] }, auth, operations: unique, warnings, kind: auth ? [...kinds][0] : null };
}

/** A whole curl import, in importSpec's shape: the calls, then a draft with `picked` (default: the default picks). */
export function importCurl(text, { name = 'api', picked: chosen } = {}) {
  const r = curlOperations(text);
  if (!r.ok) return r;
  const { base, auth, operations, warnings } = r;
  const host = new URL(base.url).host;
  const { picked, draft } = draftFrom({ name, description: `${host} (from curl calls)`, base, auth, operations }, chosen);
  return { ok: true, version: 'curl', title: host, base, auth, operations, warnings, picked, draft, limit: API_TOOL_MAX };
}
