// src/shared/graph/agent-icon.mjs
// The pure validators behind agent icons, used by the server AND the browser so
// both refuse the same things with the same words. Two kinds of icon exist: a
// glyph (an SVG *fragment*, the inner elements of a 24×24 viewBox, vetted by
// `sanitizeIcon`) and an uploaded image (PNG/SVG, stored as a data URL in
// `iconImage`). Pasted markup is NORMALISED into a glyph; an uploaded file is
// only ever accepted or refused whole. No DOM parser exists server-side, so the
// SVG scan is a tag/attribute tokenizer in the style of `sanitizeIcon`'s.
// Hashing needs Node `crypto`, so the store does it over `canonicalIconContent`.
import { sanitizeIcon } from './icon-sanitize.mjs';   // not manifest.mjs: that closes an import cycle

export const ICON_IMAGE_MAX_BYTES = 102400;
/** An uploaded PNG may be this large; the picker redraws it to fit ICON_IMAGE_EDGE square before it is stored. */
export const ICON_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
/** The longest side a stored PNG keeps: a 26px tile at 4x and more. */
export const ICON_IMAGE_EDGE = 128;
export const ICON_NAME_MAX = 40;
const ICON_FRAGMENT_MAX = 2048;
const IMAGE_PREFIXES = Object.freeze({ 'image/png': 'data:image/png;base64,', 'image/svg+xml': 'data:image/svg+xml;base64,' });
const LONGEST_PREFIX = Math.max(...Object.values(IMAGE_PREFIXES).map((p) => p.length));
/** base64 of the byte cap plus the longest prefix: the cheap length gate. */
export const ICON_IMAGE_URL_MAX = Math.ceil(ICON_IMAGE_MAX_BYTES / 3) * 4 + LONGEST_PREFIX;
export const ICON_ID_RE = /^ci_[0-9a-f]{12}$/;

/** The exact user-visible text per refusal code. */
const MESSAGES = Object.freeze({
  ICON_TYPE: 'Only PNG and SVG images can be used as icons.',
  ICON_TOO_BIG: 'That file is larger than 100 KB. Choose a smaller image.',
  ICON_SOURCE_TOO_BIG: 'That file is larger than 5 MB. Choose a smaller image.',
  ICON_ANIMATED: 'Only still images are accepted — this one is animated.',
  ICON_UNREADABLE_MARKUP: 'The markup could not be read.',
  ICON_UNREADABLE_FILE: 'That file could not be read as an image.',
  ICON_TOO_COMPLEX: 'This drawing is too detailed to be a tinted icon. Upload it as an image instead.',
  NAME_REQUIRED: 'Give the icon a name before adding it.',
});
const unsafeMessage = (what) => `This icon contains something that is not allowed (${what}), so it was not added.`;
const refuse = (code, message = MESSAGES[code]) => ({ ok: false, code, message });
const unsafe = (what) => refuse('ICON_UNSAFE', unsafeMessage(what));
const unreadable = (file) => refuse('ICON_UNREADABLE', file ? MESSAGES.ICON_UNREADABLE_FILE : MESSAGES.ICON_UNREADABLE_MARKUP);

// ── the allowlist a glyph is held to (mirrors sanitizeIcon's tables) ──────────
const GLYPH_TAGS = Object.freeze(['path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'g']);
const PRESENTATION_ATTRS = Object.freeze(['opacity', 'fill', 'fill-rule', 'fill-opacity', 'stroke', 'stroke-width',
  'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-dashoffset',
  'stroke-miterlimit', 'vector-effect', 'clip-rule']);
const GLYPH_ATTRS = Object.freeze(['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height',
  'points', 'transform', ...PRESENTATION_ATTRS]);
const PAINT_ATTRS = Object.freeze(['fill', 'stroke']);

const ANIMATION_TAGS = Object.freeze(['animate', 'animatetransform', 'animatemotion', 'set']);
const UNSAFE_TAGS = Object.freeze(['script', 'foreignobject', 'iframe', 'embed', 'object', 'audio', 'video']);

// Unambiguous at every position (the bare class excludes the quotes), so neither
// can backtrack quadratically on hostile input.
const TAG_RE = /<\s*(\/?)\s*([a-zA-Z_][\w.:-]*)((?:[^<>"']|"[^"]*"|'[^']*')*)>/g;
const ATTR_RE = /([^\s"'<>/=]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+)/g;
const COMMENT_RE = /<!--[\s\S]*?-->/g;
const PROLOG_RE = /^(?:\s+|﻿|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE(?:[^>[]|\[[\s\S]*?\])*>)+/i;
const JAVASCRIPT_RE = /j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/i;
const SAFE_HREF_RE = /^(?:#|data:image\/(?:png|jpeg|svg\+xml)[;,])/i;
const IMAGE_URL_RE = /^data:image\/(?:png|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const localName = (name) => name.slice(name.lastIndexOf(':') + 1).toLowerCase();
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** `[{ name, value }]` for the attributes in a tag's raw attribute text. */
function attrsOf(rawAttrs) {
  const out = [];
  const text = rawAttrs.replace(/\/\s*$/, '');
  for (const m of text.matchAll(ATTR_RE)) {
    const v = m[2];
    out.push({ name: m[1].toLowerCase(), value: /^["']/.test(v) ? v.slice(1, -1) : v });
  }
  return out;
}

// ── uploaded files ───────────────────────────────────────────────────────────
function walkPng(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const typeAt = (at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  let pos = PNG_SIGNATURE.length;
  let width = 0;
  let height = 0;
  let seenData = false;
  for (let first = true; pos + 12 <= bytes.length; first = false) {
    const len = dv.getUint32(pos);
    const type = typeAt(pos + 4);
    if (len > bytes.length - pos - 12) return unreadable(true);
    if (first) {
      if (type !== 'IHDR' || len !== 13) return unreadable(true);
      width = dv.getUint32(pos + 8);
      height = dv.getUint32(pos + 12);
      if (!width || !height) return unreadable(true);
    } else if (type === 'acTL' && !seenData) return refuse('ICON_ANIMATED');
    else if (type === 'IDAT') seenData = true;
    pos += 12 + len;
    if (type === 'IEND') return pos === bytes.length ? { ok: true, mime: 'image/png', kind: 'image', width, height } : unreadable(true);
  }
  return unreadable(true);
}

function scanSvg(text) {
  if (/<!ENTITY/i.test(text) || /<!DOCTYPE[^>]*\[/i.test(text)) return unsafe('an entity declaration');
  const body = text.replace(COMMENT_RE, '');
  if (JAVASCRIPT_RE.test(body)) return unsafe('a javascript: link');
  if (/@import/i.test(body)) return unsafe('a stylesheet link');
  for (const m of body.matchAll(/url\(\s*(['"]?)([^)]*?)\1\s*\)/gi)) {
    if (!/^(?:#|data:)/i.test(m[2].trim())) return unsafe('a link to an outside resource');
  }
  let animated = /<style\b[^>]*>[\s\S]*?(?:@keyframes|animation)[\s\S]*?<\/style\s*>/i.test(body);
  for (const m of body.matchAll(TAG_RE)) {
    const name = localName(m[2]);
    if (UNSAFE_TAGS.includes(name)) return unsafe(`<${name}>`);
    if (m[1]) continue;
    if (ANIMATION_TAGS.includes(name)) animated = true;
    for (const { name: attr, value } of attrsOf(m[3])) {
      if (/^on[a-z]/.test(attr)) return unsafe(`the ${attr} attribute`);
      if (localName(attr) === 'href' && !SAFE_HREF_RE.test(value.trim())) return unsafe('a link to an outside resource');
      if (attr === 'style' && /@keyframes|animation/i.test(value)) animated = true;
    }
  }
  return animated ? refuse('ICON_ANIMATED') : null;
}

function checkSvgFile(bytes) {
  const text = new TextDecoder('utf-8').decode(bytes);
  const body = text.replace(PROLOG_RE, '');
  if (!/^<svg(?=[\s/>])/i.test(body)) return null;
  const closed = /<\/\s*(?:[\w.-]+:)?svg\s*>\s*$/i.test(body)
    || /^<svg(?:[^<>"']|"[^"]*"|'[^']*')*\/>\s*$/i.test(body);
  if (!closed) return unreadable(true);
  return scanSvg(text) || { ok: true, mime: 'image/svg+xml', kind: 'image' };
}

/**
 * Accept or refuse an uploaded file. The type comes from the CONTENT only: a
 * renamed file, or a lying `declaredMime`, changes nothing.
 * `maxBytes` raises the cap for an original the picker will shrink (ICON_SOURCE_MAX_BYTES); what is stored keeps the default.
 * @param {{bytes:Uint8Array, maxBytes?:number, fileName?:string, declaredMime?:string}} file
 */
export function checkIconFile({ bytes, maxBytes = ICON_IMAGE_MAX_BYTES } = {}) {
  if (!(bytes instanceof Uint8Array)) return unreadable(true);
  if (bytes.length > maxBytes) return refuse(maxBytes === ICON_SOURCE_MAX_BYTES ? 'ICON_SOURCE_TOO_BIG' : 'ICON_TOO_BIG');
  if (bytes.length === 0) return unreadable(true);
  if (PNG_SIGNATURE.every((b, i) => bytes[i] === b)) return walkPng(bytes);
  return checkSvgFile(bytes) || refuse('ICON_TYPE');
}

// ── pasted markup ────────────────────────────────────────────────────────────
const fmt = (n) => String(Math.round(n * 10000) / 10000);

/** The `<g transform>` that fits a non-24 viewBox into 24×24 (centred), or ''. */
function viewBoxTransform(viewBox) {
  if (typeof viewBox !== 'string') return '';
  const n = viewBox.trim().split(/[\s,]+/).map(Number);
  if (n.length !== 4 || !n.every(Number.isFinite)) return '';
  const [minX, minY, w, h] = n;
  if (w <= 0 || h <= 0 || (minX === 0 && minY === 0 && w === 24 && h === 24)) return '';
  const s = Math.min(24 / w, 24 / h);
  const tx = (24 - w * s) / 2 - minX * s;
  const ty = (24 - h * s) / 2 - minY * s;
  const parts = [];
  if (Math.round(tx * 10000) || Math.round(ty * 10000)) parts.push(`translate(${fmt(tx)} ${fmt(ty)})`);
  if (Math.round(s * 10000) !== 10000) parts.push(`scale(${fmt(s)})`);
  return parts.join(' ');
}

function paintOf(value) {
  const v = value.trim().toLowerCase();
  return v === 'none' || v === 'transparent' ? 'none' : 'currentColor';
}

/** The allowlisted, paint-normalised attributes of one tag, first occurrence wins. */
function cleanAttrs(rawAttrs, allowed) {
  const seen = [];
  const out = [];
  for (const { name, value } of attrsOf(rawAttrs)) {
    if (!allowed.includes(name) || seen.includes(name) || /[<&"]/.test(value)) continue;
    seen.push(name);
    const v = PAINT_ATTRS.includes(name) ? paintOf(value) : value.trim().replace(/\s+/g, ' ');
    out.push(`${name}="${v}"`);
  }
  return out;
}

/**
 * Normalise pasted markup into a clean glyph fragment. A non-allowlisted TAG is
 * refused (never silently dropped: a dropped <image> would paste as a blank icon).
 */
export function checkPastedMarkup(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return unreadable(false);
  if (/<!ENTITY/i.test(raw) || /<!DOCTYPE[^>]*\[/i.test(raw)) return unsafe('an entity declaration');
  const src = raw
    .replace(COMMENT_RE, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<(title|desc|metadata)\b[^>]*?(?:\/>|>[\s\S]*?<\/\1\s*>)/gi, '');
  const out = [];
  const stack = [];
  let cursor = 0;
  let root = null;
  let rootClosed = false;
  let tags = 0;
  for (const m of src.matchAll(TAG_RE)) {
    if (src.slice(cursor, m.index).trim()) return unreadable(false);
    cursor = m.index + m[0].length;
    const closing = Boolean(m[1]);
    const name = localName(m[2]);
    const selfClosing = /\/\s*$/.test(m[3]);
    if (!closing && ANIMATION_TAGS.includes(name)) return refuse('ICON_ANIMATED');
    if (rootClosed) return unreadable(false);
    tags++;
    if (name === 'svg') {
      if (closing) {
        if (stack.pop() !== 'svg' || stack.length) return unreadable(false);
        rootClosed = true;
      } else {
        if (tags > 1) return unsafe('<svg>');
        if (selfClosing) return unreadable(false);
        stack.push('svg');
        root = m[3];
      }
      continue;
    }
    if (!GLYPH_TAGS.includes(name)) return unsafe(`<${name}>`);
    if (closing) {
      if (stack.pop() !== name) return unreadable(false);
      out.push(`</${name}>`);
      continue;
    }
    const attrs = cleanAttrs(m[3], GLYPH_ATTRS);
    out.push(`<${name}${attrs.length ? ` ${attrs.join(' ')}` : ''}${selfClosing ? '/' : ''}>`);
    if (!selfClosing) stack.push(name);
  }
  if (!tags || src.slice(cursor).trim() || stack.length) return unreadable(false);

  let svg = out.join('');
  if (!svg) return unreadable(false);
  if (root !== null) {
    const rootAttrs = attrsOf(root);
    const viewBox = rootAttrs.find((a) => a.name === 'viewbox');
    const transform = viewBoxTransform(viewBox?.value);
    const presentation = cleanAttrs(root, PRESENTATION_ATTRS);
    // the unwrapped root's SVG defaults (fill black, stroke none) must not fall to the tile's outline style
    if (!rootAttrs.some((a) => a.name === 'stroke')) presentation.unshift('stroke="none"');
    if (!rootAttrs.some((a) => a.name === 'fill')) presentation.unshift('fill="currentColor"');
    const wrapper = [...(transform ? [`transform="${transform}"`] : []), ...presentation];
    if (wrapper.length) svg = `<g ${wrapper.join(' ')}>${svg}</g>`;
  }
  if (svg.length > ICON_FRAGMENT_MAX || sanitizeIcon(svg) !== svg) return refuse('ICON_TOO_COMPLEX');
  return { ok: true, svg };
}

/** A usable glyph from whatever was stored, or '' — never throws. */
export function coerceAgentIcon(raw) {
  try {
    if (typeof raw !== 'string' || !raw) return '';
    if (sanitizeIcon(raw) === raw) return raw;
    const r = checkPastedMarkup(raw);
    return r.ok ? r.svg : '';
  } catch {
    return '';
  }
}

/** A shallow copy of an agent draft whose `icon` is coerced and whose `iconImage` is gone
 *  (a model never authors an image). Never mutates the argument. */
export function coerceDraftIcon(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
  const out = { ...meta };
  if (hasOwn(out, 'icon')) {
    const icon = coerceAgentIcon(out.icon);
    if (icon) out.icon = icon; else delete out.icon;
  }
  delete out.iconImage;
  return out;
}

// ── names ────────────────────────────────────────────────────────────────────
export function fileNameToIconName(fileName) {
  if (typeof fileName !== 'string') return '';
  const base = fileName.slice(Math.max(fileName.lastIndexOf('/'), fileName.lastIndexOf('\\')) + 1);
  const dot = base.lastIndexOf('.');
  return (dot > 0 ? base.slice(0, dot) : base).trim().slice(0, ICON_NAME_MAX);
}

export function checkIconName(name) {
  const clean = typeof name === 'string'
    // eslint-disable-next-line no-control-regex
    ? name.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, ICON_NAME_MAX).trim()
    : '';
  return clean ? { ok: true, name: clean } : refuse('NAME_REQUIRED');
}

// ── image data URLs ──────────────────────────────────────────────────────────
export function imageDataUrl(mime, bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `${IMAGE_PREFIXES[mime] || `data:${mime};base64,`}${btoa(binary)}`;
}

/** The cheap shape check: exact prefix, base64 alphabet, within the length cap. */
export function isIconImageUrl(raw) {
  return typeof raw === 'string' && raw.length <= ICON_IMAGE_URL_MAX && IMAGE_URL_RE.test(raw);
}

function decodeBase64(b64) {
  if (!BASE64_RE.test(b64) || b64.length % 4) return null;
  try {
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The deep check: the shape, AND the decoded bytes pass `checkIconFile` as the mime the prefix claims. */
export function sanitizeIconImage(raw) {
  if (!isIconImageUrl(raw)) return '';
  const comma = raw.indexOf(',');
  const mime = raw.slice(5, raw.indexOf(';'));
  const bytes = decodeBase64(raw.slice(comma + 1));
  if (!bytes) return '';
  const r = checkIconFile({ bytes });
  return r.ok && r.mime === mime ? raw : '';
}

/** The string the store hashes: the normalised fragment for a glyph, the data URL for an image. */
export function canonicalIconContent(entry) {
  if (!entry || typeof entry !== 'object') return '';
  return entry.kind === 'image'
    ? (typeof entry.dataUrl === 'string' ? entry.dataUrl : '')
    : coerceAgentIcon(entry.svg);
}
