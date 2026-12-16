// src/core/agent-icon-store.mjs
// The one installation-wide gallery of custom agent icons: <worcaHome()>/agent-icons/index.json.
// Agents are user-layer and installation-wide (no project concept), so "shared" means everyone who
// reaches this server. Built-in and general icons are never stored here. The server is the
// authority on what an icon may be: it decodes the upload itself and runs the shared validators.
// Removing an icon never edits an agent sidecar: an agent that uses it keeps drawing it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadAgentRegistry, vetIconImage } from './agent-registry.mjs';
import { writeJsonAtomic } from './json-atomic.mjs';
import { worcaHome } from './projects.mjs';
import {
  ICON_ID_RE, canonicalIconContent, checkIconFile, checkIconName, checkPastedMarkup, imageDataUrl,
} from '../shared/graph/agent-icon.mjs';
import { GENERAL_ICONS } from '../shared/graph/icon-gallery.mjs';
import { sanitizeIcon } from '../shared/graph/manifest.mjs';

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function err(message, code) { return Object.assign(new Error(message), { code }); }
const refusal = (r) => err(r.message, r.code);

const indexFile = () => join(worcaHome(), 'agent-icons', 'index.json');

/** The stored entries as written (any shape), or [] for a missing / unreadable / malformed file. */
function readEntries() {
  try {
    const parsed = JSON.parse(readFileSync(indexFile(), 'utf8'));
    return Array.isArray(parsed?.icons) ? parsed.icons.filter((e) => e && typeof e === 'object') : [];
  } catch {
    return [];
  }
}

const writeEntries = (icons) => writeJsonAtomic(indexFile(), { version: 1, icons });

const isUsable = (e) => ICON_ID_RE.test(String(e.id))
  && (e.kind === 'image' ? Boolean(vetIconImage(e.dataUrl)) : e.kind === 'glyph' && Boolean(sanitizeIcon(e.svg)));

/** Custom icons only, in the order they were added. Never throws. */
export function listIcons() {
  return readEntries().filter(isUsable);
}

/** One read-modify-write at a time: two simultaneous adds of the same icon cannot both pass the dedup. */
let queue = Promise.resolve();
function serialised(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

const hashOf = (entry) => createHash('sha256').update(`${entry.kind}\n${canonicalIconContent(entry)}`).digest('hex');

function decodeBase64(raw) {
  if (typeof raw !== 'string' || !BASE64_RE.test(raw) || raw.length % 4) return null;
  return new Uint8Array(Buffer.from(raw, 'base64'));
}

/** The validated { kind, svg | dataUrl } of an add request, or a thrown refusal. */
function vetContent({ markup, file }) {
  if (typeof markup === 'string' && markup.trim()) {
    const r = checkPastedMarkup(markup);
    if (!r.ok) throw refusal(r);
    return { kind: 'glyph', svg: r.svg };
  }
  if (file && typeof file === 'object') {
    const bytes = decodeBase64(file.dataBase64);
    const r = checkIconFile({ bytes: bytes || undefined, fileName: file.fileName, declaredMime: file.mime });
    if (!r.ok) throw refusal(r);
    return { kind: 'image', dataUrl: imageDataUrl(r.mime, bytes) };
  }
  throw refusal(checkPastedMarkup(''));
}

/** The general or built-in icon whose drawing equals this glyph, as a gallery-shaped entry, or null. */
function sharedGlyph(svg) {
  const general = GENERAL_ICONS.find((g) => g.svg === svg);
  if (general) return { source: 'general', icon: { id: `gen:${general.name}`, name: general.name, kind: 'general', svg: general.svg } };
  for (const meta of Object.values(loadAgentRegistry())) {
    if (meta.origin === 'builtin' && typeof meta.icon === 'string' && meta.icon.trim() === svg) {
      return { source: 'builtin', icon: { id: `agent:${meta.key}`, name: meta.displayName || meta.key, kind: 'builtin', svg } };
    }
  }
  return null;
}

/**
 * @param {{name:string, markup?:string, file?:{fileName?:string, mime?:string, dataBase64:string}, addedBy?:string}} req
 * @returns {Promise<{entry:object, duplicate:boolean, source:'custom'|'builtin'|'general'}>}
 * Throws err(message, code) for a refusal; a refusal changes nothing.
 */
export function addIcon({ name, markup, file, addedBy } = {}) {
  return serialised(() => {
    const content = vetContent({ markup, file });
    const named = checkIconName(name);
    if (!named.ok) throw refusal(named);
    const candidate = { ...content, name: named.name };
    const hash = hashOf(candidate);

    const existing = readEntries().find((e) => isUsable(e) && e.hash === hash);
    if (existing) return { entry: existing, duplicate: true, source: 'custom' };
    const shared = content.kind === 'glyph' ? sharedGlyph(content.svg) : null;
    if (shared) return { entry: shared.icon, duplicate: true, source: shared.source };

    const entry = {
      id: `ci_${hash.slice(0, 12)}`, hash, name: named.name, kind: content.kind,
      ...(content.kind === 'glyph' ? { svg: content.svg } : { dataUrl: content.dataUrl }),
      addedBy: typeof addedBy === 'string' && addedBy ? addedBy : 'local', addedAt: new Date().toISOString(),
    };
    writeEntries([...readEntries(), entry]);
    return { entry, duplicate: false, source: 'custom' };
  });
}

/** Removes a custom icon from the shared gallery; any agent using it is left as it is. */
export function removeIcon(id) {
  return serialised(() => {
    if (typeof id === 'string' && (id.startsWith('agent:') || id.startsWith('gen:'))) {
      throw err('Built-in and general icons cannot be removed.', 'ICON_BUILTIN');
    }
    const entries = readEntries();
    const kept = typeof id === 'string' && ICON_ID_RE.test(id) ? entries.filter((e) => e.id !== id) : entries;
    if (kept.length === entries.length) throw err('That icon is already gone.', 'NOT_FOUND');
    writeEntries(kept);
    return { removed: true };
  });
}

/** How many of these agents draw this icon (as their glyph or their image). */
export function usageOf(entry, agents) {
  const content = canonicalIconContent(entry);
  if (!content) return 0;
  const key = entry.kind === 'image' ? 'iconImage' : 'icon';
  return (Array.isArray(agents) ? agents : []).filter((a) => a && typeof a[key] === 'string' && a[key].trim() === content).length;
}
