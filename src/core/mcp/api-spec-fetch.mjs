// src/core/mcp/api-spec-fetch.mjs — fetch an OpenAPI / Swagger spec from a URL for the API server import
// (plans/api-servers-plan.md, PR 2). https only (plain http only to this machine), 20 s, 5 MB, at most 3
// redirects and each one checked again, through the process fetch (useEnvProxy routes it through the proxy).
// No credentials are sent: a spec behind a sign-in is uploaded as a file instead.
import { SPEC_MAX_BYTES } from './api-import.mjs';

export const SPEC_FETCH_TIMEOUT_MS = 20_000;
export const SPEC_MAX_REDIRECTS = 3;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** null when `raw` may be fetched, else the reason. */
export function specUrlProblem(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return 'not a valid URL'; }
  if (u.username || u.password) return 'the URL must not hold a user name or password';
  if (u.protocol === 'https:') return null;
  if (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) return null;
  return 'the URL must start with https:// (plain http only for this machine)';
}

class SpecFetchError extends Error {}

async function readCapped(res, max) {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > max) throw new SpecFetchError(`the spec is larger than ${max / 1024 / 1024} MB`);
  if (!res.body) return '';
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > max) throw new SpecFetchError(`the spec is larger than ${max / 1024 / 1024} MB`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Fetch the spec text. Never throws.
 * @returns {Promise<{ ok: true, text: string, url: string } | { ok: false, error: string }>}
 */
export async function fetchSpec(url, { fetchImpl = fetch, timeoutMs = SPEC_FETCH_TIMEOUT_MS, maxBytes = SPEC_MAX_BYTES } = {}) {
  const first = specUrlProblem(url);
  if (first) return { ok: false, error: first };
  const signal = AbortSignal.timeout(timeoutMs);
  let current = new URL(url).href;
  try {
    for (let hop = 0; ; hop++) {
      const res = await fetchImpl(current, { redirect: 'manual', signal, headers: { accept: 'application/json, application/yaml, text/yaml, */*;q=0.5' } });
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        await res.body?.cancel?.();
        if (hop >= SPEC_MAX_REDIRECTS) return { ok: false, error: `more than ${SPEC_MAX_REDIRECTS} redirects` };
        const next = new URL(res.headers.get('location'), current).href;
        const problem = specUrlProblem(next);
        if (problem) return { ok: false, error: `a redirect went to a URL that is not allowed (${problem})` };
        current = next;
        continue;
      }
      if (!res.ok) { await res.body?.cancel?.(); return { ok: false, error: `the server answered ${res.status}` }; }
      return { ok: true, text: await readCapped(res, maxBytes), url: current };
    }
  } catch (err) {
    if (err instanceof SpecFetchError) return { ok: false, error: err.message };
    if (err?.name === 'TimeoutError' || signal.aborted) return { ok: false, error: `no answer within ${Math.round(timeoutMs / 1000)} s` };
    return { ok: false, error: `the spec could not be fetched (${err?.cause?.code || err?.code || 'network error'})` };
  }
}
