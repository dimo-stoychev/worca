// test/helpers/next-dev-rule.mjs — a stand-in for Next 16's dev-server cross-site rule, so the preview proxy's rows
// meet the real refusal shape. It mirrors `blockCrossSiteDEV` in Next's
// packages/next/src/server/lib/router-utils/block-cross-site-dev.ts: a no-cors cross-site request to a dev asset needs a
// loopback Referer, and any other request that names an Origin needs a loopback one.
import http from 'node:http';

const MEDIA_RE = /\.(?:png|jpe?g|gif|webp|avif|ico|svg|mp4|webm)$/i;
const loopbackHost = (h) => h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1' || h.endsWith('.localhost');
const hostOf = (v) => { try { return new URL(String(v)).hostname; } catch { return null; } };

/** null when Next's dev server would answer, else why it refuses: 'cross-site' or 'origin'. */
export function nextDevRefusal(url, headers = {}) {
  const path = String(url).split('?')[0];
  if (!(path.startsWith('/_next') || path.startsWith('/__nextjs'))) return null;
  if (path.startsWith('/_next/image') || MEDIA_RE.test(path)) return null;
  if (headers['sec-fetch-mode'] === 'no-cors' && headers['sec-fetch-site'] === 'cross-site') {
    const h = headers.referer ? hostOf(headers.referer) : null;
    return h && loopbackHost(h) ? null : 'cross-site';
  }
  if (headers.origin && headers.origin !== 'null') {
    const h = hostOf(headers.origin);
    return h && loopbackHost(h) ? null : 'origin';
  }
  return null;
}

/** A loopback server applying that rule. `pages`: { [path]: { type, body } }. Every request lands in `seen`; a refused one
 *  is answered 403 and also lands in `refused`. */
export async function startNextDevStub({ pages = {} } = {}) {
  const seen = [];
  const refused = [];
  const srv = http.createServer((req, res) => {
    const why = nextDevRefusal(req.url, req.headers);
    const rec = { url: req.url, headers: req.headers, status: why ? 403 : 200 };
    seen.push(rec);
    if (why) { refused.push(rec); res.writeHead(403, { 'content-type': 'text/plain' }); return res.end(`Blocked (${why})`); }
    const page = pages[req.url.split('?')[0]];
    res.writeHead(200, { 'content-type': page ? page.type : 'text/plain' });
    res.end(page ? page.body : '');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return {
    port: srv.address().port, seen, refused,
    close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }),
  };
}
