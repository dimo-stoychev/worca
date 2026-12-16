// src/core/automation-images.mjs — the pictures of an issue and its comments, for an automation's run
// (docs/git-automations.md "Pictures in issues").
//
// GitHub serves an attachment of a PRIVATE repository only through a short-lived signed URL: the issue's `body_html`
// (asked for with `Accept: application/vnd.github.full+json`) carries it, the markdown `body` does not. The link
// expires within minutes, so Worca downloads the pictures as it reads the issue, before the run starts, and hands them
// to the run as attached files (agents never get a GitHub credential, and could not open the link later anyway).
//
// Pure apart from the injected `fetch`: the server passes its own (held to the instance's proxy variables) and the
// instance's outbound policy (`allowHost`). Nothing here throws: a picture that cannot be read is left out and named.
import { createHash } from 'node:crypto';

/** Hosts a picture of an issue may come from: GitHub's attachment hosts. Anything else in the HTML (a picture the
 *  author linked from elsewhere) is never fetched by Worca. */
export const IMAGE_HOSTS = Object.freeze(['private-user-images.githubusercontent.com', 'user-images.githubusercontent.com',
  'github.com', 'objects.githubusercontent.com', 'camo.githubusercontent.com']);
/** github.com serves attachments under this path only. */
const GITHUB_ATTACHMENT_PATH = /^\/user-attachments\/assets\//;
export const IMAGE_LIMITS = Object.freeze({ maxImages: 10, maxBytes: 5 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024, timeoutMs: 15_000, maxRedirects: 3 });
const TYPES = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' });

const decodeEntities = (s) => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/** Is this URL a GitHub attachment Worca may download (https, an attachment host, no credentials in it)? */
export function isAttachmentUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  if (!IMAGE_HOSTS.includes(host)) return false;
  return host !== 'github.com' || GITHUB_ATTACHMENT_PATH.test(u.pathname);
}

/** The picture URLs in one `body_html`, in order, each once: `<img src>` and a link to an attachment around it. */
export function imageUrlsFromHtml(html) {
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    const url = decodeEntities(raw).trim();
    if (!isAttachmentUrl(url)) return;
    const key = url.replace(/[?#].*$/, '');   // the same picture with another signature is one picture
    if (seen.has(key)) return;
    seen.add(key); out.push(url);
  };
  for (const m of String(html || '').matchAll(/<img\b[^>]*?\bsrc\s*=\s*("([^"]*)"|'([^']*)')/gi)) add(m[2] ?? m[3] ?? '');
  // GitHub wraps a private picture in a link to the same signed URL; data-canonical-src is the camo original.
  for (const m of String(html || '').matchAll(/<a\b[^>]*?\bhref\s*=\s*("([^"]*)"|'([^']*)')[^>]*>\s*<img\b/gi)) add(m[2] ?? m[3] ?? '');
  return out;
}

/** The picture type of `bytes` from its first bytes, never from a header alone. */
export function sniffImage(bytes) {
  const b = bytes || new Uint8Array(0);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

/** Read a body up to `max` bytes; null past it. */
async function readCapped(res, max) {
  const len = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > max) return null;
  if (!res.body || typeof res.body.getReader !== 'function') {
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > max ? null : buf;
  }
  const reader = res.body.getReader();
  const parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { try { await reader.cancel(); } catch { /* gone */ } return null; }
    parts.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * Download the pictures of an issue and its comments for a run. `sources` is [{ from, html }] (`from` names where it was:
 * "the issue", "a comment by @carol"). → { images: [{ name, mime, bytes, from, sha256 }], skipped: [{ from, why }] }.
 *   fetch       the server's fetch
 *   allowHost   (host) → boolean: the instance's outbound policy; a refused host is never contacted
 *   limits      IMAGE_LIMITS by default
 * Redirects are followed by hand, at most `maxRedirects`, and only to attachment hosts the policy allows.
 */
export async function downloadIssueImages(sources = [], { fetch: doFetch = globalThis.fetch, allowHost = () => true, limits = IMAGE_LIMITS } = {}) {
  const images = []; const skipped = [];
  let total = 0; const seen = new Set();
  const wanted = [];
  for (const s of sources || []) for (const url of imageUrlsFromHtml(s?.html)) {
    const key = url.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key); wanted.push({ url, from: s.from || 'the issue' });
  }
  for (const w of wanted) {
    if (images.length >= limits.maxImages) { skipped.push({ from: w.from, why: `more than ${limits.maxImages} pictures` }); continue; }
    const got = await fetchOne(w.url, { doFetch, allowHost, limits, room: limits.maxTotalBytes - total });
    if (!got.ok) { skipped.push({ from: w.from, why: got.why }); continue; }
    total += got.bytes.length;
    const ext = TYPES[got.mime];
    images.push({ name: `issue-image-${images.length + 1}.${ext}`, mime: got.mime, bytes: got.bytes, from: w.from,
      sha256: createHash('sha256').update(got.bytes).digest('hex') });
  }
  return { images, skipped };
}

async function fetchOne(start, { doFetch, allowHost, limits, room }) {
  if (room <= 0) return { ok: false, why: 'the pictures together are too large' };
  let url = start;
  for (let hop = 0; hop <= limits.maxRedirects; hop++) {
    if (!isAttachmentUrl(url)) return { ok: false, why: 'it is not a GitHub attachment' };
    const host = new URL(url).hostname;
    let allowed = false;
    try { allowed = !!allowHost(host); } catch { allowed = false; }
    if (!allowed) return { ok: false, why: `the outbound network policy does not allow ${host}` };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), limits.timeoutMs);
    try {
      let res;
      try { res = await doFetch(url, { redirect: 'manual', signal: ctl.signal, headers: { accept: 'image/*' } }); }
      catch { return { ok: false, why: 'it could not be downloaded' }; }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers?.get?.('location');
        if (!loc) return { ok: false, why: 'it could not be downloaded' };
        try { url = new URL(loc, url).toString(); } catch { return { ok: false, why: 'it could not be downloaded' }; }
        continue;
      }
      // An expired signature answers 403/404: the link was only valid for a few minutes.
      if (res.status === 403 || res.status === 404) return { ok: false, why: 'its link expired or is not available' };
      if (!res.ok) return { ok: false, why: `the host answered ${res.status}` };
      const bytes = await readCapped(res, Math.min(limits.maxBytes, room));
      if (!bytes) return { ok: false, why: bytes === null && room < limits.maxBytes ? 'the pictures together are too large' : `it is larger than ${Math.round(limits.maxBytes / 1048576)} MB` };
      const mime = sniffImage(bytes);
      if (!mime) return { ok: false, why: 'it is not a PNG, JPEG, GIF or WebP picture' };
      return { ok: true, bytes, mime };
    } catch { return { ok: false, why: 'it could not be downloaded' }; }
    finally { clearTimeout(timer); }
  }
  return { ok: false, why: 'too many redirects' };
}
