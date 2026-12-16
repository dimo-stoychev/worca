// ui/public/fetch-dedup.mjs — one in-flight request per read-only list the page asks for several times at once.
//
// A page load asks for /api/projects, /api/workflows, /api/guardrails and /api/workspaces about five times each and
// for /api/run-defaults about four times (every view that needs the list fetches it on its own). On a Windows server
// each of those answers costs git process spawns, so the copies cost real seconds. dedupeFetch() lets a GET of one of
// those URLs that is asked while the same URL is already on its way share that request's answer: each caller gets its
// own clone of the one Response, so each can read the body once as before. Nothing is cached: a request asked after the
// answer arrived goes to the server, and a write (a non-GET request to /api/: when it starts and when it settles) or a
// server push that something changed (dedupInvalidate) lets the next GET start afresh, so a list re-read after a
// change never gets an answer that was asked before the change landed.

/** The read-only lists whose concurrent GETs share one request (the path, any query). */
export const DEDUP_PATHS = Object.freeze(['/api/projects', '/api/workflows', '/api/guardrails', '/api/workspaces', '/api/run-defaults']);

const methodOf = (input, init) => String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
const urlOf = (input) => (typeof input === 'string' ? input : input instanceof URL ? input.href : typeof input?.url === 'string' ? input.url : null);

/** `url`'s same-origin path and query when its path is one of DEDUP_PATHS, else null. */
export function dedupKey(url, origin = 'http://localhost') {
  if (typeof url !== 'string') return null;
  let u;
  try { u = new URL(url, origin); } catch { return null; }
  if (u.origin !== new URL(origin).origin) return null;
  return DEDUP_PATHS.includes(u.pathname) ? u.pathname + u.search : null;
}

/**
 * `fetchFn` wrapped so concurrent GETs of a DEDUP_PATHS URL share one request. A call that names a body, a signal,
 * headers, a non-default cache mode or a Request object is never shared (its caller asked for something of its own).
 * @param {typeof fetch} fetchFn
 * @param {{origin?: string}} [opts] the page's origin (relative URLs resolve against it)
 */
export function dedupeFetch(fetchFn, { origin = globalThis.location?.origin || 'http://localhost' } = {}) {
  const inflight = new Map();   // key -> { promise: Promise<Response>, epoch }
  let shared = 0;
  // Bumped when a write starts and again when it settles, and by invalidate() (a server push that something changed):
  // a GET joins only a request started in the same epoch, so a read asked after a write (or a change frame) never
  // takes an answer that was asked before it, nor one asked while the write was still running.
  let epoch = 0;
  const invalidate = () => { epoch += 1; inflight.clear(); };
  const wrapped = function dedupedFetch(input, init) {
    const method = methodOf(input, init);
    const url = urlOf(input);
    if (method !== 'GET' && method !== 'HEAD') {
      let api = false;
      try { api = !!url && new URL(url, origin).pathname.startsWith('/api/'); } catch { /* not a URL */ }
      if (!api) return fetchFn.call(this, input, init);
      invalidate();
      const w = Promise.resolve().then(() => fetchFn.call(this, input, init));
      w.then(invalidate, invalidate);
      return w;
    }
    const plain = typeof input === 'string' || input instanceof URL;
    const own = init && (init.body != null || init.signal || init.headers || (init.cache && init.cache !== 'default'));
    const key = method === 'GET' && plain && !own ? dedupKey(url, origin) : null;
    if (!key) return fetchFn.call(this, input, init);
    const running = inflight.get(key);
    if (running && running.epoch === epoch) {
      shared += 1;
      // A response that cannot be cloned (a test double) is no answer to share: ask on our own.
      return running.promise.then((r) => (typeof r?.clone === 'function' ? r.clone() : fetchFn.call(this, input, init)));
    }
    const p = Promise.resolve().then(() => fetchFn.call(this, input, init));
    const entry = { promise: p, epoch };
    inflight.set(key, entry);
    const drop = () => { if (inflight.get(key) === entry) inflight.delete(key); };
    p.then(drop, drop);
    // The first caller gets a clone too, so the original stays unread for the callers that join after it.
    return p.then((r) => (typeof r?.clone === 'function' ? r.clone() : r));
  };
  wrapped.dedupStats = () => ({ shared, inflight: inflight.size });
  /** Something changed on the server (a `*-changed` push): the next GET of each list asks afresh. */
  wrapped.dedupInvalidate = invalidate;
  return wrapped;
}

/** Wrap `win.fetch` once (idempotent). */
export function installFetchDedup(win = globalThis) {
  const f = win?.fetch;
  if (typeof f !== 'function' || f.dedupStats) return;
  win.fetch = dedupeFetch(f.bind(win), { origin: win.location?.origin || 'http://localhost' });
}
