// The Chat composer's drafts: one per chat and one for New chat. Text and attached Requirements features persist under
// one storage key; files and the quote stay in memory, so a reload loses them. Every write re-reads storage first, so
// two tabs editing different chats never wipe each other's drafts. No DOM.
import { normalizeAttached } from '../requirements-attach/store.mjs';

export const DRAFTS_KEY = 'worca-cc.ask.drafts';
export const NEW_CHAT = 'new';            // thread ids are ask_<8 hex>, so this cannot collide with one
export const MAX_DRAFTS = 50;

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRecord = (v) => isMap(v) && typeof v.text === 'string';

export function createComposerDrafts({ storage, key = DRAFTS_KEY, max = MAX_DRAFTS, now = Date.now }) {
  const memory = new Map();    // chatKey → { files, quote }
  const unsaved = new Map();   // chatKey → record, or null (removed): what storage has not taken (full, blocked)

  /** The stored records, or null when storage cannot be read. */
  function readStored() {
    let raw;
    try { raw = storage.getItem(key); } catch { return null; }
    const out = new Map();
    try {
      const parsed = JSON.parse(raw);
      if (isMap(parsed)) for (const [k, v] of Object.entries(parsed)) if (isRecord(v)) out.set(k, v);
    } catch { /* corrupt: the next write replaces it */ }
    return out;
  }

  function withUnsaved(records) {
    for (const [k, rec] of unsaved) { if (rec) records.set(k, rec); else records.delete(k); }
    return records;
  }
  const records = () => withUnsaved(readStored() || new Map());

  /** One read-modify-write. `changes`: chatKey → its record, or null to remove it. */
  function write(changes) {
    for (const [k, rec] of changes) unsaved.set(k, rec);
    const stored = readStored();
    if (!stored) return;                  // unreadable: writing now would wipe what is there
    const next = withUnsaved(stored);
    const evicted = [...next]
      .filter(([k]) => !changes.has(k))
      .sort((a, b) => (a[1].at || 0) - (b[1].at || 0))
      .slice(0, Math.max(0, next.size - max))
      .map(([k]) => k);
    for (const k of evicted) next.delete(k);
    try {
      storage.setItem(key, JSON.stringify(Object.fromEntries(next)));
    } catch {
      return;                             // quota, private mode: memory still drives the open tab
    }
    unsaved.clear();
    for (const k of evicted) memory.delete(k);
  }

  function get(chatKey) {
    const rec = chatKey ? records().get(chatKey) : null;
    const kept = chatKey ? memory.get(chatKey) : null;
    return {
      text: rec ? rec.text : '',
      features: normalizeAttached(rec?.features),
      files: kept ? [...kept.files] : [],
      quote: kept ? kept.quote : null,    // the same object: a send knows its own quote by identity
    };
  }

  /** `ids`: chat keys; null = every one but New chat's. */
  function dropMany(ids) {
    const gone = ids || [...new Set([...records().keys(), ...memory.keys()])].filter((k) => k !== NEW_CHAT);
    for (const k of gone) memory.delete(k);
    write(new Map(gone.map((k) => [k, null])));
  }
  const drop = (chatKey) => dropMany([chatKey]);

  function put(chatKey, { text, features, files, quote }) {
    const { items, scope } = normalizeAttached(features);
    if (!text.trim() && !items.length && !files.length && !quote) { drop(chatKey); return; }
    memory.set(chatKey, { files: [...files], quote });
    write(new Map([[chatKey, { text, ...(items.length ? { features: { items, scope } } : {}), at: now() }]]));
  }

  function move(fromKey, toKey) {
    const rec = records().get(fromKey);
    const kept = memory.get(fromKey);
    memory.delete(fromKey);
    if (kept) memory.set(toKey, kept); else memory.delete(toKey);
    write(new Map([[fromKey, null], [toKey, rec ? { ...rec, at: now() } : null]]));
  }

  return { get, put, move, drop, dropMany };
}
