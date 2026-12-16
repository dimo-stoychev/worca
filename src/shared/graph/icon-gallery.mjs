// src/shared/graph/icon-gallery.mjs
// The icon picker's gallery (agent-icon plan §4.1): the built-in agents' own icons,
// a wider GENERAL set, and the shared CUSTOM icons. Built-ins are derived from the
// registry on every call and general ones are a shipped constant — neither is ever
// stored. Pure: only frozen constants, no module-level state. Every general fragment
// is a stroke icon on a 24×24 box with no paint attribute (the tile sets the colour)
// and passes manifest.mjs's sanitizeIcon unchanged (pinned). The general icons are
// drawn for Worca, like script-icons.mjs, not taken from an icon set.
import { SCRIPT_ICONS } from './script-icons.mjs';

const EXTRA_ICONS = [
  { name: 'rocket', svg: '<path d="M12 3c3.5 2.5 5 6 5 10l-2.5 3h-5L7 13c0-4 1.5-7.5 5-10z"/><circle cx="12" cy="10" r="1.5"/><path d="M7 14l-3 3v3l4-2M17 14l3 3v3l-4-2M10 19l2 2 2-2"/>' },
  { name: 'star', svg: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>' },
  { name: 'heart', svg: '<path d="M12 20s-8-4.8-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.2 12 20 12 20z"/>' },
  { name: 'key', svg: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/>' },
  { name: 'bell', svg: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4z"/><path d="M10 21a2 2 0 0 0 4 0"/>' },
  { name: 'bookmark', svg: '<path d="M6 3h12v18l-6-4-6 4z"/>' },
  { name: 'camera', svg: '<path d="M4 8h3l2-3h6l2 3h3v12H4z"/><circle cx="12" cy="13.5" r="3.5"/>' },
  { name: 'compass', svg: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>' },
  { name: 'flag', svg: '<path d="M5 21V4"/><path d="M5 4h13l-2.5 4 2.5 4H5"/>' },
  { name: 'folder', svg: '<path d="M3 6h6l2 2h10v11H3z"/><path d="M3 10h18"/>' },
  { name: 'home', svg: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>' },
  { name: 'image', svg: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M3 17l5-5 4 4 3-3 6 6"/>' },
  { name: 'layers', svg: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12l9 5 9-5"/><path d="M3 16l9 5 9-5"/>' },
  { name: 'link', svg: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>' },
  { name: 'map-pin', svg: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>' },
  { name: 'message', svg: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12h5"/>' },
  { name: 'music', svg: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>' },
  { name: 'pencil', svg: '<path d="M4 20l1-5L16 4l4 4L9 19z"/><path d="M14 6l4 4"/>' },
  { name: 'puzzle', svg: '<path d="M4 8h4a2 2 0 1 1 4 0h4v4a2 2 0 1 1 0 4v4H4z"/>' },
  { name: 'sparkles', svg: '<path d="M10 4l1.8 4.2L16 10l-4.2 1.8L10 16l-1.8-4.2L4 10l4.2-1.8z"/><path d="M18 14l.9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9z"/>' },
  { name: 'target', svg: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>' },
  { name: 'trophy', svg: '<path d="M8 4h8v6a4 4 0 0 1-8 0z"/><path d="M8 6H4v2a3 3 0 0 0 4 2.8M16 6h4v2a3 3 0 0 1-4 2.8"/><path d="M12 14v4M8 20h8"/>' },
  { name: 'user', svg: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/>' },
  { name: 'wand', svg: '<path d="M5 19L16 8"/><path d="M15 5l4 4"/><path d="M18 3v2M17 4h2M7 5v2M6 6h2M20 14v2M19 15h2"/>' },
];

/** The wider general set: the twenty script icons plus the named stroke fragments above, frozen. */
export const GENERAL_ICONS = Object.freeze([...SCRIPT_ICONS, ...EXTRA_ICONS].map((i) => Object.freeze({ name: i.name, svg: i.svg })));

const text = (v) => (typeof v === 'string' ? v.trim() : '');

/**
 * @param {{agents?: object[], custom?: {id:string,name:string,svg?:string,image?:string,usedBy?:number}[]}} src
 *   the registry meta list; the shared custom icons as stored
 * @returns {{id:string,name:string,kind:'builtin'|'general'|'custom',svg?:string,image?:string,removable:boolean,usedBy?:number}[]}
 *   built-ins (deduped by fragment, the first in registry order keeps the name), then general, then custom
 */
export function buildGallery({ agents, custom } = {}) {
  const out = [];
  const seen = new Set();
  for (const meta of Array.isArray(agents) ? agents : []) {
    const svg = text(meta?.icon);
    if (meta?.origin !== 'builtin' || !svg || seen.has(svg)) continue;
    seen.add(svg);
    const key = text(meta.key);
    out.push({ id: `agent:${key}`, name: text(meta.displayName) || text(meta.name) || key, kind: 'builtin', svg, removable: false });
  }
  for (const { name, svg } of GENERAL_ICONS) out.push({ id: `gen:${name}`, name, kind: 'general', svg, removable: false });
  for (const c of Array.isArray(custom) ? custom : []) {
    const entry = { id: c.id, name: c.name, kind: 'custom', removable: true };
    if (c.svg !== undefined) entry.svg = c.svg;
    if (c.image !== undefined) entry.image = c.image;
    if (c.usedBy !== undefined) entry.usedBy = c.usedBy;
    out.push(entry);
  }
  return out;
}

/** Case-insensitive substring match over the name; an empty query keeps every entry. */
export function filterGallery(entries, query) {
  const q = text(query).toLowerCase();
  const list = Array.isArray(entries) ? entries : [];
  return q ? list.filter((e) => String(e?.name ?? '').toLowerCase().includes(q)) : list.slice();
}
